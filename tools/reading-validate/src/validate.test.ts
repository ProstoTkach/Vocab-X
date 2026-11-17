import { readFileSync, readdirSync } from 'node:fs';
import { DECK_FILES, adapterFor, loadLexicon } from '@vocabx/content';
import { describe, expect, test } from 'vitest';
import { type SourceFile, type ValidateContext, manifestEntry, validateTexts } from './validate';

const dir = new URL('../../../packages/content/src/texts/en/', import.meta.url);
const pilots: SourceFile[] = readdirSync(dir)
  .filter((n) => n.endsWith('.json'))
  .map((name) => ({ name, content: readFileSync(new URL(name, dir), 'utf8') }));
const a1 = JSON.parse(pilots.find((f) => f.name === 'en-a1-wrong-bag.json')!.content) as Record<
  string,
  unknown
>;

const ctx: ValidateContext = {
  lang: 'en',
  lexicon: (await loadLexicon('en'))!,
  adapter: adapterFor('en'),
  topics: new Set(DECK_FILES.flatMap((d) => (d.topic ? [d.topic] : []))),
  decks: DECK_FILES,
};

/** The A1 pilot with some fields changed, as a file of the given name. */
function variant(o: Record<string, unknown>, name = 'en-a1-wrong-bag.json'): SourceFile {
  return { name, content: JSON.stringify({ ...a1, ...o }) };
}
const check = (...files: SourceFile[]) => validateTexts(files, ctx);
const errors = (...files: SourceFile[]) => check(...files).flatMap((r) => r.errors);

describe('the library texts', () => {
  const reports = check(...pilots);

  test('every text passes; the complete night-bus series has all its episodes', () => {
    expect(reports.length).toBeGreaterThanOrEqual(6);
    expect(reports.flatMap((r) => r.errors)).toEqual([]);
    const bus = reports.find((r) => r.file === 'en-b1-night-bus-1.json')!;
    expect(bus.warnings).toEqual([]);
  });

  test('manifest entry: ranks ascending with their counts, names left out', () => {
    const r = reports.find((x) => x.file === 'en-a1-wrong-bag.json')!;
    const e = manifestEntry(r.text!, r.profile!, 'en-a1-wrong-bag.abc123.json');
    expect(e).toMatchObject({ id: 'text:en-a1-wrong-bag', cefr: 'A1', series: null, deckId: null });
    expect(e.words).toBe(r.profile!.tokens);
    expect(e.lemmas).toEqual([...e.lemmas].sort((x, y) => x - y));
    expect(e.counts).toHaveLength(e.lemmas.length);
    expect(e.counts.reduce((x, y) => x + y, 0)).toBe(r.profile!.counted);
    expect(e.lemmas).not.toContain(ctx.lexicon.rank('tom'));
  });
});

describe('validateTexts', () => {
  test('no files, no reports', () => {
    expect(check()).toEqual([]);
  });

  test('broken JSON and the schema', () => {
    expect(errors({ name: 'x.json', content: '{' })[0]).toMatch(/^not JSON/);
    expect(errors(variant({ colour: 'red' }))).toEqual([
      expect.stringContaining('Unrecognized key'),
    ]);
    const noUk = structuredClone(a1) as { paragraphs: { sentences: { translations: object }[] }[] };
    noUk.paragraphs[0]!.sentences[0]!.translations = {};
    expect(errors({ name: 'en-a1-wrong-bag.json', content: JSON.stringify(noUk) })[0]).toMatch(
      /^paragraphs\.0\.sentences\.0\.translations\.uk/,
    );
    expect(errors(variant({ minutes: 2 }))[0]).toMatch(/^minutes/);
  });

  test('id, language, topics', () => {
    expect(errors(variant({}, 'en-a1-other.json'))).toEqual(['id must be "text:en-a1-other"']);
    expect(errors(variant({ lang: 'de' }))).toEqual(['lang "de" in the folder of "en"']);
    expect(errors(variant({ topics: ['travel', 'spaceships'] }))).toEqual([
      'topic "spaceships" is not a topic of the built-in decks',
    ]);
  });

  test('keywords: lower case, one word, lemmas, once', () => {
    const r = check(
      variant({ keywords: ['Airport', 'bags', 'bag', 'bag', 'phone call', 'qwzx'] }),
    )[0]!;
    expect(r.errors).toEqual([
      'keyword "Airport" must be one word in lower case',
      'keyword "bags" is not a lemma (use "bag")',
      'keyword "bag" twice',
      'keyword "phone call" must be one word in lower case',
    ]);
    expect(r.warnings).toContain('keyword "qwzx" is not in the word list');
    // Apostrophes and hyphens are fine in a lemma.
    expect(
      errors(variant({ keywords: ["o'clock", 't-shirt', 'bag', 'phone', 'mistake'] })),
    ).toEqual([]);
  });

  test('formats: serial needs a series, essay is C1–C2, dialogue needs speakers', () => {
    expect(errors(variant({ format: 'serial' }))).toEqual([
      'a serial needs "series", and only a serial has it',
    ]);
    expect(errors(variant({ format: 'essay' }))).toEqual(['an essay is for C1–C2 only']);
    expect(errors(variant({ format: 'dialogue' }))).toEqual([
      'every paragraph of a dialogue needs a speaker',
    ]);
  });

  test('series: one level and length, each episode once', () => {
    const ep = (n: number, o: Record<string, unknown> = {}) =>
      variant(
        {
          id: `text:en-a1-bag-${n}`,
          format: 'serial',
          series: { id: 'series:en-a1-bag', episode: n, of: 5 },
          ...o,
        },
        `en-a1-bag-${n}.json`,
      );
    const reports = check(ep(1), ep(2), ep(3), ep(4), ep(5));
    expect(reports.flatMap((r) => [...r.errors, ...r.warnings])).toEqual([]);
    const bad = check(ep(1), ep(2, { minutes: 3 }), ep(2, { id: 'text:en-a1-bag-2b' }));
    expect(bad.flatMap((r) => r.errors)).toEqual(
      expect.arrayContaining([
        'series:en-a1-bag: every episode has the same level and length',
        'series:en-a1-bag: episode 2 twice',
      ]),
    );
    expect(bad[0]!.warnings).toContain('series:en-a1-bag: episodes 3, 4, 5 missing');
  });

  test('two files with one id', () => {
    const twice = check(variant({}), variant({}, 'en-a1-wrong-bag-copy.json'));
    // Files are checked in name order: "-copy" sorts before ".json".
    expect(twice.flatMap((r) => r.errors)).toEqual([
      'id must be "text:en-a1-wrong-bag-copy"',
      'id text:en-a1-wrong-bag also in en-a1-wrong-bag-copy.json',
    ]);
  });

  test('a text built on a deck uses enough of its words', () => {
    expect(errors(variant({ deckId: 'builtin:nope' }))).toEqual([
      'deckId "builtin:nope" is not a built-in deck',
    ]);
    expect(errors(variant({ deckId: 'builtin:en-topic-travel' }))[0]).toMatch(
      /^uses \d words of builtin:en-topic-travel, at least 8 needed$/,
    );
  });

  test('the level: the A1 pilot is too easy for B1, and too short', () => {
    expect(errors(variant({ cefr: 'B1' }))).toEqual([
      'unique lemmas at the level or harder 0.0% < 3.0% (too easy)',
      '64 words < 94',
    ]);
  });
});
