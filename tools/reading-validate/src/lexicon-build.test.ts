import { createLexicon } from '@vocabx/content';
import { describe, expect, test } from 'vitest';
import { buildLexicon } from './lexicon-build';

const cefrj = `headword,pos,CEFR,CoreInventory 1,CoreInventory 2,Threshold
be,be-verb,A1,,,
is,be-verb,A1,,,
see,verb,A1,,,
saw,noun,A1,,,
saw,verb,B2,,,
left,adjective,A1,,,
leave,verb,A1,,,
color/colour,noun,A1,,,
short/shorts,noun,A2,,,
a.m./A.M./am/AM,adverb,A1,,,
Mr./Mr,noun,A1,,,
glass,noun,A1,"Objects, rooms",,
glasses,noun,A1,,,
T-shirt/tee-shirt,noun,A1,,,
honor,noun,B1,,,
`;
const octanove = `headword,pos,CEFR,notes
serendipity,noun,C2,
`;
const frequency = `you 100
is 90
saw 50
see 40
left 30
don 30
t 30
's 30
color 20
be 10
honor 10
mr. 8
leave 5
glass 4
glasses 3
colour 2
t-shirts 2
friday 2
honour 1
`;
const agid = `be V: was, wast 2 | were | been | being | am | are, art 2 | is | are
see V: saw | seen | seeing | sees
saw N: saws
saw V: sawed | sawed, sawn 1 | sawing | saws
leave V: left | leaving | leaves
left N: lefts
color N: colors
colour N: colours
honor N: honors
honour N: honours
glass N: glasses
do V: did | done | doing | does
Fridays? N: Fridayses?
Friday N: Fridays
`;

// 13 lemmas have counts; the list keeps 12 of them.
const { data, stats } = buildLexicon({ cefrj, octanove, frequency, agid }, 12);
const lex = createLexicon(data);

describe('buildLexicon', () => {
  test('ranks lemmas by the counts of all their forms', () => {
    // be = is 90 + be 10, you 100: a tie is alphabetical.
    expect([1, 2, 3].map((r) => lex.lemmaAt(r))).toEqual(['be', 'you', 'see']);
    // "don" (of don't) counts for "do"; "t" and "'s" are dropped; "mr." is "mr".
    expect(lex.rank('do')).toBeGreaterThan(0);
    expect(lex.rank('t')).toBe(0);
    expect(lex.rank('mr')).toBeGreaterThan(0);
  });

  test('tagged lemmas beyond the list come after it', () => {
    expect(lex.rank('serendipity')).toBeGreaterThan(12);
    expect(lex.tagAt(lex.rank('serendipity'))).toBe('C2');
    expect(lex.tagAt(lex.rank('you'))).toBeUndefined();
    // "friday" and "t-shirt" tie at 2: "friday" is the 12th; "t-shirt" is tagged, so it follows.
    expect(lex.rank('friday')).toBe(12);
    expect(lex.rank('t-shirt')).toBeGreaterThan(12);
    expect(stats.extraTagged).toBe(lex.size - 12);
    // "is" and "saw" are CEFR headwords but forms of "be" and "see": not lemmas of their own.
    expect(lex.rank('is')).toBe(0);
    expect(lex.rank('saw')).toBe(0);
  });

  test('the lemma of a form with several readings', () => {
    expect(lex.lemma('saw')).toBe('see');
    expect(lex.lemma('is')).toBe('be');
    expect(lex.lemma('am')).toBe('be');
    expect(lex.lemma('left')).toBe('left');
    expect(lex.lemma('glasses')).toBe('glasses');
    expect(lex.lemma('shorts')).toBe('shorts');
    expect(lex.lemma('short')).toBe('short');
  });

  test('British spelling: CEFR-J variants and the US → GB rules', () => {
    expect(['color', 'colors', 'colours'].map((w) => lex.lemma(w))).toEqual([
      'colour',
      'colour',
      'colour',
    ]);
    expect(lex.lemma('honors')).toBe('honour');
    expect(lex.tagAt(lex.rank('honour'))).toBe('B1');
    expect(lex.lemma('tee-shirt')).toBe('t-shirt');
  });

  test('a form missing from AGID goes to a known word by the rules; proper nouns in lower case', () => {
    expect(lex.lemma('T-shirts')).toBe('t-shirt');
    expect(lex.lemma('Fridays')).toBe('friday');
  });

  test('the stored forms and the rules agree on every form', () => {
    expect(stats.mismatches).toBe(0);
    expect(data.forms.saw).toBe(lex.rank('see'));
    expect(data.forms.stopped).toBeUndefined();
    expect(data.tags).toHaveLength(lex.size);
  });

  test('empty sources give an empty lexicon', () => {
    const empty = buildLexicon({ cefrj: '', octanove: '', frequency: '', agid: '' }, 10);
    expect(empty.stats).toMatchObject({ lemmas: 0, forms: 0, mismatches: 0 });
    expect(createLexicon(empty.data).lemma("Tom's")).toBe('tom');
  });
});
