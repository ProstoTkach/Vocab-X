import { describe, expect, test } from 'vitest';
import { OFF_LIST, bandOfLemma, bandOfRank, isTagged } from './lexicon';
import { lemmaShare, profileText, tokenShare } from './profile';
import { adapter, lexicon, testLexicon } from './test-lexicon';

const profile = (sentences: string[], names?: string[]) =>
  profileText(sentences, { adapter, lexicon, ...(names ? { names } : {}) });

describe('bands', () => {
  test('a CEFR tag wins over the rank; with no tag the fallback ranks decide', () => {
    const lex = testLexicon([
      ['a', 'C1'],
      ['b', null],
    ]);
    expect(bandOfRank(lex, 1)).toBe(5);
    expect(bandOfRank(lex, 2)).toBe(1);
    expect(bandOfRank(lex, 2, [1, 2, 3, 4, 5, 6])).toBe(2);
    expect(bandOfRank(lex, 0)).toBe(OFF_LIST);
    expect(bandOfRank(lex, 20_001)).toBe(OFF_LIST);
  });

  test('a hyphenated word not in the list is as hard as its hardest part', () => {
    expect(bandOfLemma(lexicon, 'toy-dog')).toBe(1);
    expect(bandOfLemma(lexicon, 'toy-sock')).toBe(2);
    expect(bandOfLemma(lexicon, 'toy-zzz')).toBe(OFF_LIST);
    expect(bandOfLemma(lexicon, '-')).toBe(OFF_LIST);
    expect(isTagged(lexicon, 'toy-dog')).toBe(true);
    expect(isTagged(lexicon, 'tom-dog')).toBe(false);
  });
});

describe('profileText', () => {
  test('an empty text has no tokens and no NaN', () => {
    const p = profile([]);
    expect(p).toMatchObject({ tokens: 0, counted: 0, meanSentence: 0, longestSentence: 0 });
    expect(p.lemmas).toEqual([]);
    expect(tokenShare(p, 1, 6)).toBe(0);
    expect(lemmaShare(p, 1, 6)).toBe(0);
    expect(profile(['', '“…”']).tokens).toBe(0);
  });

  test('counts tokens, unique lemmas, bands and sentence lengths', () => {
    const p = profile(['He opens the bag.', 'The bag is red and the sock is red.']);
    expect(p.tokens).toBe(13);
    expect(p.sentenceWords).toEqual([4, 9]);
    expect(p.meanSentence).toBe(6.5);
    expect(p.longestSentence).toBe(9);
    expect(p.lemmas.map((l) => l.lemma)).toEqual([
      'he',
      'open',
      'the',
      'bag',
      'be',
      'red',
      'and',
      'sock',
    ]);
    expect(p.lemmas.find((l) => l.lemma === 'red')).toMatchObject({
      count: 2,
      sentence: 1,
      band: 1,
    });
    expect(p.lemmas.find((l) => l.lemma === 'open')).toMatchObject({ form: 'opens' });
    expect(p.bandTokens[2]).toBe(1);
    expect(tokenShare(p, 1, 1)).toBeCloseTo(12 / 13);
    expect(lemmaShare(p, 2, 7)).toBeCloseTo(1 / 8);
  });

  test('names: capitalized and untagged, left out of the shares', () => {
    // "Tom" opens the first sentence; "Hello, Tom" makes it a name everywhere it is capitalized.
    const p = profile(['Tom is tired.', '“Hello, Tom,” she said.', 'Milo is a dog.']);
    expect(p.names).toEqual(['tom', 'milo']);
    expect(p.tokens).toBe(11);
    expect(p.counted).toBe(8);
    expect(p.lemmas.some((l) => l.lemma === 'tom' || l.lemma === 'milo')).toBe(false);
  });

  test('a tagged word opening a sentence is a word; a lower-case use is never a name', () => {
    const p = profile(['Hello.', 'The tom is a dog.']);
    expect(p.names).toEqual([]);
    expect(p.lemmas.map((l) => l.lemma)).toContain('tom');
  });

  test('two capitalized words inside a sentence are a name; capitals for emphasis are not', () => {
    const p = profile(['He went to Mill Road.', 'Do NOT open the bag.']);
    expect(p.names).toEqual(['mill', 'road']);
    expect(p.lemmas.map((l) => l.lemma)).toEqual(
      expect.arrayContaining(['go', 'do', 'not', 'open']),
    );
  });

  test('speakers of a dialogue are names even opening a sentence', () => {
    const p = profile(['Priya is at home.'], ['Priya']);
    expect(p.names).toEqual(['priya']);
    expect(p.counted).toBe(3);
  });

  test('apostrophes: possessive, contractions, curly quotes', () => {
    const p = profile(['Tom’s bag is at home.', "She doesn't go.", 'I’m tired, Tom.']);
    expect(p.names).toEqual(['tom']);
    const lemmas = p.lemmas.map((l) => l.lemma);
    expect(lemmas).toEqual(expect.arrayContaining(['bag', 'do', 'i', 'tired']));
    expect(lemmas).not.toContain("tom's");
    expect(p.tokens).toBe(11);
  });

  test('hyphens: one token, banded by its parts', () => {
    const p = profile(['A toy-dog and a toy-sock.']);
    expect(p.tokens).toBe(5);
    expect(p.lemmas.find((l) => l.lemma === 'toy-sock')).toMatchObject({ rank: 0, band: 2 });
    expect(p.lemmas.find((l) => l.lemma === 'toy-dog')).toMatchObject({ band: 1 });
  });

  test('numbers, also glued to letters, are not words', () => {
    const p = profile(['He went home at 7pm on the 20th, 3 times.']);
    expect(p.tokens).toBe(7);
    expect(p.lemmas.map((l) => l.lemma)).not.toContain('pm');
  });
});
