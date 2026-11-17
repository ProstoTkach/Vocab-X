// A tiny hand-written lexicon for the tests of core/reading (the real data is in @vocabx/content).
import { baseNormalize } from '../language';
import type { Cefr } from '../model';
import type { Lexicon } from './lexicon';
import type { ManifestEntry } from './manifest';

/** [lemma, tag]: rank = position + 1. */
export type TestWord = readonly [string, Cefr | null];

export function testLexicon(
  words: readonly TestWord[],
  forms: Readonly<Record<string, string>> = {},
): Lexicon {
  const ranks = new Map(words.map(([l], i) => [l, i + 1]));
  const lemma = (token: string): string => {
    const w = baseNormalize(token, 'en');
    if (forms[w]) return forms[w];
    if (ranks.has(w)) return w;
    const clitic = /^(.+?)(n't|'s|'m|'re|')$/.exec(w);
    if (clitic) return lemma(clitic[1]!);
    if (w.includes('-')) return w.split('-').map(lemma).join('-');
    if (w.endsWith('s') && ranks.has(w.slice(0, -1))) return w.slice(0, -1);
    return w;
  };
  return {
    lang: 'en',
    size: words.length,
    lemma,
    rank: (l) => ranks.get(l) ?? 0,
    lemmaAt: (r) => words[r - 1]?.[0],
    tagAt: (r) => words[r - 1]?.[1] ?? undefined,
  };
}

/** Enough words for short sentences; ranks follow the order (all within the A1 fallback). */
export const WORDS: readonly TestWord[] = [
  ['the', 'A1'],
  ['be', 'A1'],
  ['a', 'A1'],
  ['he', 'A1'],
  ['she', 'A1'],
  ['i', 'A1'],
  ['do', 'A1'],
  ['not', 'A1'],
  ['at', 'A1'],
  ['and', 'A1'],
  ['go', 'A1'],
  ['home', 'A1'],
  ['bag', 'A1'],
  ['open', 'A1'],
  ['red', 'A1'],
  ['dog', 'A1'],
  ['toy', 'A1'],
  ['hello', 'A1'],
  ['say', 'A1'],
  ['road', 'A1'],
  ['tom', null],
  ['mill', 'B2'],
  ['airport', 'A1'],
  ['tired', 'A1'],
  ['sock', 'A2'],
  ['stranger', 'B1'],
  ['tenant', 'B2'],
  ['wallpaper', null],
  ['inquisitive', 'C2'],
  ['curiosity', 'C1'],
];

export const lexicon = testLexicon(WORDS, {
  is: 'be',
  does: 'do',
  went: 'go',
  said: 'say',
  opens: 'open',
});

/** A tokenizer like the English adapter's. */
export const adapter = {
  tokenize: (s: string) =>
    s.replace(/[‘’]/g, "'").match(/[\p{L}\p{M}]+(?:['-][\p{L}\p{M}]+)*/gu) ?? [],
};

/** A manifest entry with defaults. */
export function entry(id: string, o: Partial<ManifestEntry> = {}): ManifestEntry {
  return {
    id: `text:${id}`,
    file: `${id}.abc123.json`,
    cefr: 'A1',
    minutes: 1,
    words: 60,
    format: 'story',
    title: id,
    titleI18n: {},
    summaryI18n: {},
    topics: [],
    keywords: [],
    series: null,
    deckId: null,
    lemmas: [],
    counts: [],
    ...o,
  };
}
