import { describe, expect, test } from 'vitest';
import { coverageOf, coverageOfProfile, coverageOfRanks } from './coverage';
import { isKnown, knownSet, knowsLemma } from './known';
import { profileText } from './profile';
import { adapter, lexicon } from './test-lexicon';

const word = (id: string, term: string, lang = 'en') => ({ id, lang, term, lemma: term });

describe('knownSet', () => {
  test('words with progress and words of the learned deck; other languages ignored', () => {
    const k = knownSet(
      {
        lang: 'en',
        words: [
          word('w1', 'Bags'),
          word('w2', 'sock'),
          word('w3', 'airport'),
          word('w4', 'tenant', 'de'),
          word('w5', 'look after'),
          word('w6', 'toy-dog'),
        ],
        withProgress: new Set(['w1', 'w4', 'w5']),
        decks: [
          { lang: 'en', learned: true, wordIds: ['w2', 'w6'] },
          { lang: 'en', wordIds: ['w3'] },
          { lang: 'de', learned: true, wordIds: ['w3'] },
        ],
        placement: null,
      },
      lexicon,
    );
    expect([...k.lemmas].sort()).toEqual(['bag', 'look after', 'sock', 'toy-dog']);
    expect(k.upToBand).toBe(0);
  });

  test('placement: the levels below it are known', () => {
    const k = knownSet(
      { lang: 'en', words: [], withProgress: new Set(), decks: [], placement: 'B1' },
      lexicon,
    );
    expect(k.upToBand).toBe(2);
    expect(knowsLemma(k, 'sock', lexicon)).toBe(true);
    expect(knowsLemma(k, 'stranger', lexicon)).toBe(false);
    expect(knowsLemma(k, 'toy-sock', lexicon)).toBe(true);
    expect(knowsLemma(k, 'zzz', lexicon)).toBe(false);
    expect(isKnown({ lemmas: new Set(), upToBand: 0 }, 'the', 1)).toBe(false);
  });

  test('a learner with nothing knows nothing', () => {
    const k = knownSet(
      { lang: 'en', words: [], withProgress: new Set(), decks: [], placement: 'A1' },
      lexicon,
    );
    expect(k).toEqual({ lemmas: new Set(), upToBand: 0 });
  });
});

describe('coverage', () => {
  const none = { lemmas: new Set<string>(), upToBand: 0 };

  test('an empty text is fully covered; nothing is unknown', () => {
    expect(coverageOf([], none)).toEqual({ share: 1, knownTokens: 0, tokens: 0, unknown: [] });
    expect(coverageOfRanks({ lemmas: [] }, none, lexicon).share).toBe(1);
  });

  test('share of tokens; names are not counted; unknown sorted by count then rank', () => {
    const p = profileText(
      ['Tom’s stranger and the tenant’s sock.', 'The stranger, Tom, is tired.'],
      { adapter, lexicon },
    );
    const c = coverageOfProfile(p, { lemmas: new Set(['tired']), upToBand: 1 });
    // Counted: stranger ×2, and, the ×2, tenant, sock, be, tired = 9; unknown: stranger, sock, tenant.
    expect(c.tokens).toBe(9);
    expect(c.knownTokens).toBe(5);
    expect(c.share).toBeCloseTo(5 / 9);
    expect(c.unknown.map((u) => u.lemma)).toEqual(['stranger', 'sock', 'tenant']);
  });

  test('from manifest ranks: counts weigh the share, rank 0 is never known', () => {
    const r = (l: string) => lexicon.rank(l);
    const entry = { lemmas: [0, r('the'), r('sock'), r('tenant')], counts: [1, 6, 2, 1] };
    const c = coverageOfRanks(entry, { lemmas: new Set(['tenant']), upToBand: 2 }, lexicon);
    expect(c.share).toBeCloseTo(9 / 10);
    expect(c.unknown).toEqual([{ lemma: '', rank: 0, band: 7, count: 1 }]);
    expect(coverageOfRanks({ lemmas: entry.lemmas }, none, lexicon).share).toBe(0);
  });
});
