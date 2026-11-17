import { describe, expect, test } from 'vitest';
import { profileText } from './profile';
import { adapter, lexicon } from './test-lexicon';
import { textDeckCandidates } from './text-deck';

const none = { lemmas: new Set<string>(), upToBand: 0 };
const lemmas = (xs: { lemma: string }[]) => xs.map((x) => x.lemma);

describe('textDeckCandidates', () => {
  test('an empty text has no candidates', () => {
    const p = profileText([], { adapter, lexicon });
    expect(textDeckCandidates(p, none, { cefr: 'B1' })).toEqual([]);
  });

  test('level first, then use in the text, then rank; names, known and single letters out', () => {
    const p = profileText(
      [
        'Tom’s tenant met a stranger with inquisitive curiosity.',
        'The tenant’s sock and the toy-dog.',
        'Hello, Tom.',
      ],
      { adapter, lexicon },
    );
    const out = textDeckCandidates(p, { lemmas: new Set(['sock']), upToBand: 1 }, { cefr: 'B2' });
    // B2 or easier: tenant (×2), stranger; harder, by rank: inquisitive, curiosity; off: met, with.
    expect(lemmas(out)).toEqual(['tenant', 'stranger', 'inquisitive', 'curiosity', 'met', 'with']);
    expect(out[0]).toMatchObject({ count: 2, sentence: 0 });
    expect(lemmas(out)).not.toContain('tom');
    expect(lemmas(out)).not.toContain('toy-dog');
  });

  test('words the learner already has, stop words and the limit', () => {
    const p = profileText(['The stranger and the tenant with curiosity.'], { adapter, lexicon });
    const out = textDeckCandidates(p, none, {
      cefr: 'B2',
      have: new Set(['tenant']),
      stop: new Set(['the', 'and', 'with']),
      max: 2,
    });
    expect(lemmas(out)).toEqual(['stranger', 'curiosity']);
  });
});
