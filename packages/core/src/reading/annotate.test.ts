import { describe, expect, test } from 'vitest';
import { annotateSentences, type WordPart } from './annotate';
import { knownSet } from './known';
import { adapter, lexicon } from './test-lexicon';

const known = (words: string[], placement: 'A2' | null = null) =>
  knownSet(
    {
      lang: 'en',
      words: words.map((term, i) => ({ id: `w${i}`, lang: 'en', term, lemma: term })),
      withProgress: new Set(words.map((_, i) => `w${i}`)),
      decks: [],
      placement,
    },
    lexicon,
  );
const words = (parts: ReturnType<typeof annotateSentences>[number]) =>
  parts.filter((p): p is WordPart => p.kind === 'word');

describe('annotateSentences', () => {
  test('words and the text between them join back into the sentence', () => {
    const s = 'Hello, Tom! He went home at 7pm.';
    const [parts] = annotateSentences([s], { adapter, lexicon, known: known([]) });
    expect(parts!.map((p) => p.text).join('')).toBe(s);
  });

  test('lemma, band and known per word; names are not words to learn', () => {
    const [parts] = annotateSentences(['He went home to meet Tom.'], {
      adapter,
      lexicon,
      known: known(['go']),
    });
    const w = words(parts!);
    const went = w.find((x) => x.text === 'went')!;
    expect(went).toMatchObject({ lemma: 'go', band: 1, known: true, name: false });
    expect(w.find((x) => x.text === 'home')).toMatchObject({ known: false });
    expect(w.find((x) => x.text === 'Tom')).toMatchObject({ name: true });
  });

  test('a placement level makes the easier words known', () => {
    const [parts] = annotateSentences(['The stranger had a sock.'], {
      adapter,
      lexicon,
      known: known([], 'A2'),
    });
    const w = words(parts!);
    expect(w.find((x) => x.text === 'The')?.known).toBe(true);
    expect(w.find((x) => x.text === 'sock')?.known).toBe(false);
    expect(w.find((x) => x.text === 'stranger')?.known).toBe(false);
  });

  test('speakers of a dialogue are names even in lower case position', () => {
    const [parts] = annotateSentences(['Said Milo.'], {
      adapter,
      lexicon,
      known: known([]),
      names: ['Milo'],
    });
    expect(words(parts!).find((x) => x.text === 'Milo')?.name).toBe(true);
  });
});
