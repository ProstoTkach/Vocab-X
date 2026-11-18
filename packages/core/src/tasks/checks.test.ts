import { describe, expect, test } from 'vitest';
import { TASK_PARAMS } from '../config/tasks';
import {
  blockedWords,
  checkTarget,
  contextLemmas,
  distractorScore,
  isFormOf,
  levelScore,
  parseBlocklist,
  translationIndex,
} from './checks';
import { adapter, lexicon, task, word } from './test-fixtures';

const achieve = word('achieve');

describe('C2 checkTarget', () => {
  test('a good task passes', () => {
    expect(checkTarget(task(), achieve, adapter)).toEqual([]);
  });

  test('exactly one gap of three underscores', () => {
    expect(checkTarget(task({ sentence: 'She finally achieved it.' }), achieve, adapter)).toContain(
      'gapCount',
    );
    expect(checkTarget(task({ sentence: 'She ___ her ___.' }), achieve, adapter)).toContain(
      'gapCount',
    );
    expect(checkTarget(task({ sentence: 'She ____ her goal.' }), achieve, adapter)).toContain(
      'gapCount',
    );
  });

  test('the answer must be a form of the card word', () => {
    expect(checkTarget(task({ answer: 'reached' }), achieve, adapter)).toContain('answerNotWord');
  });

  test('isFormOf: by the lemmatizer (irregular) or by clozeOf (regular endings)', () => {
    expect(isFormOf('Went', word('go'), adapter)).toBe(true);
    // "achieving" is not in the form table: clozeOf's endings find it.
    expect(isFormOf('achieving', achieve, adapter)).toBe(true);
    expect(isFormOf('achievement', achieve, adapter)).toBe(false);
    expect(isFormOf('achieved it', achieve, adapter)).toBe(false);
  });

  test('the word may not be in the sentence besides the gap', () => {
    const t = task({ sentence: 'She ___ her goal and achieved more.' });
    expect(checkTarget(t, achieve, adapter)).toContain('wordInSentence');
    // Irregular: only the lemmatizer knows "went" is "go".
    const go = task({
      lemma: 'go',
      sentence: 'He went home and she ___ too.',
      answer: 'goes',
      distractors: ['red', 'big', 'dog'],
    });
    expect(checkTarget(go, word('go'), adapter)).toEqual(['wordInSentence']);
  });

  test('options must all differ, and no distractor may be the word', () => {
    const repeat = task({ distractors: ['avoided', 'Avoided', 'delayed'] });
    expect(checkTarget(repeat, achieve, adapter)).toEqual(['distractorRepeat']);
    const same = task({ distractors: ['achieved', 'avoided', 'delayed'] });
    expect(checkTarget(same, achieve, adapter)).toEqual(['distractorRepeat']);
    const form = task({ distractors: ['achieving', 'avoided', 'delayed'] });
    expect(checkTarget(form, achieve, adapter)).toEqual(['distractorIsWord']);
  });
});

describe('C3 block list', () => {
  test('parseBlocklist skips comments and blank lines, lower-cases', () => {
    expect(parseBlocklist('# violence\nKill\n\n  blow up  # phrase\r\n')).toEqual([
      'kill',
      'blow up',
    ]);
  });

  test('a word matches as written or by its lemma, in the sentence or an option', () => {
    const list = ['kill'];
    expect(blockedWords(task({ sentence: 'She ___ her goal, it kills.' }), list, adapter)).toEqual([
      'kill',
    ]);
    expect(
      blockedWords(task({ distractors: ['kills', 'ignored', 'delayed'] }), list, adapter),
    ).toEqual(['kill']);
    expect(blockedWords(task(), list, adapter)).toEqual([]);
  });

  test('a phrase matches only its words in a row', () => {
    const list = parseBlocklist('blow up');
    expect(blockedWords(task({ sentence: 'We ___ the goal up and blow.' }), list, adapter)).toEqual(
      [],
    );
    expect(blockedWords(task({ sentence: 'We ___ it, then blow up.' }), list, adapter)).toEqual([
      'blow up',
    ]);
  });
});

describe('C5a level', () => {
  test('context lemmas leave out the target word and names, each lemma once', () => {
    const t = task({ sentence: 'Tom said she ___ her goal, her big goal.' });
    const lemmas = contextLemmas(t, { adapter, lexicon }).lemmas.map((l) => l.lemma);
    expect(lemmas).not.toContain('achieve');
    expect(lemmas).not.toContain('tom');
    expect(lemmas.filter((l) => l === 'goal')).toHaveLength(1);
  });

  test('share of context lemmas at or below the task level', () => {
    // she, finally (A2), her, goal (A2): at A1 two of four, at A2 all.
    expect(levelScore(task({ cefr: 'A2' }), { adapter, lexicon }).score).toBe(1);
    const a1 = levelScore(task({ cefr: 'A1' }), { adapter, lexicon });
    expect(a1.share).toBe(0.5);
    expect(a1.score).toBe(0.5);
    // One B2 word among five context lemmas at B1.
    const b2 = task({ sentence: 'She finally ___ her tenant goal.' });
    expect(levelScore(b2, { adapter, lexicon }).score).toBeCloseTo(0.8);
  });

  test('a sentence too short or too long for its level scores 0', () => {
    const short = levelScore(task({ sentence: 'She ___ it.' }), { adapter, lexicon });
    expect(short.words).toBe(3);
    expect(short.score).toBe(0);
    const long = task({
      cefr: 'A1',
      sentence: 'She ___ the dog and he went home and she went home and he went home too.',
    });
    const v = levelScore(long, { adapter, lexicon });
    expect(v.maxWords).toBe(12);
    expect(v.words).toBeGreaterThan(12);
    expect(v.score).toBe(0);
    expect(v.share).toBe(1);
  });
});

describe('C6 distractors', () => {
  const translations = translationIndex([
    { lang: 'en', lemma: 'achieve', translations: { uk: ['досягати'], de: ['erreichen'] } },
    { lang: 'en', lemma: 'reach', translations: { uk: ['Досягати '] } },
    { lang: 'en', lemma: 'avoid', translations: { uk: ['уникати'] } },
  ]);
  const ctx = { adapter, lexicon, translations };

  test('translationIndex keys translations by language, normalized, merged per lemma', () => {
    const more = translationIndex([
      { lang: 'en', lemma: 'Reach', translations: { uk: ['досягати'] } },
      { lang: 'en', lemma: 'reach', translations: { de: ['erreichen'] } },
    ]);
    expect([...more.get('reach')!]).toEqual(['uk:досягати', 'de:erreichen']);
  });

  test('rank within a factor e^δ (δ = ln 3) of the answer: 900 takes 300 … 2700', () => {
    const s = distractorScore(task({ distractors: ['delayed', 'postponed', 'zz5000'] }), {
      ...ctx,
      delta: Math.log(3),
    }).distractors;
    expect(s.map((d) => d.rank)).toEqual([2700, 2701, 0]);
    expect(s.map((d) => d.rankOk)).toEqual([true, false, false]);
    expect(s[0]!.logRatio).toBeCloseTo(Math.log(3));
    expect(s[2]!.logRatio).toBe(Infinity);
  });

  test('a distractor sharing a translation is a synonym; score = share of good ones', () => {
    const r = distractorScore(task({ distractors: ['reached', 'avoided', 'postponed'] }), {
      ...ctx,
      delta: Math.log(3),
    });
    expect(r.answerRank).toBe(900);
    expect(r.distractors.map((d) => d.synonym)).toEqual([true, false, false]);
    // reached: synonym; avoided: good; postponed: rank too far.
    expect(r.score).toBeCloseTo(1 / 3);
    expect(distractorScore(task(), ctx).score).toBe(1);
  });

  test('an answer outside the list: distractors count when unlisted or from the rarer third', () => {
    const rare = distractorScore(
      { lemma: 'zzrare', distractors: ['delayed', 'zzother', 'avoided'] },
      ctx,
    ).distractors;
    expect(rare.map((d) => d.rankOk)).toEqual([false, true, false]);
  });

  test('a distractor easier than the answer fails the level check (same level or harder passes)', () => {
    // achieve is B1; reach is A2 (rank 300, inside δ), avoid B1, postpone B2.
    const plain = { ...ctx, translations: new Map(), delta: Math.log(5), levelSlack: 0 };
    const r = distractorScore(task({ distractors: ['reach', 'avoided', 'postponed'] }), plain);
    expect(r.answerBand).toBe(3);
    expect(r.distractors.map((d) => d.band)).toEqual([2, 3, 4]);
    expect(r.distractors.map((d) => d.levelOk)).toEqual([false, true, true]);
    expect(r.score).toBeCloseTo(2 / 3);
    const slack = distractorScore(task({ distractors: ['reach', 'avoided', 'postponed'] }), {
      ...plain,
      levelSlack: 1,
    });
    expect(slack.score).toBe(1);
    // The default tolerates one level (CEFR tags are noisy) but not two: "adequate" (B2) vs A1.
    expect(TASK_PARAMS.levelSlack).toBe(1);
  });

  test('an answer off the list: no level comparison', () => {
    const r = distractorScore({ lemma: 'zzrare', distractors: ['zzother', 'a', 'b'] }, ctx);
    expect(r.distractors[0]!.levelOk).toBe(true);
  });

  test('δ is a parameter', () => {
    const t = task({ distractors: ['avoided', 'ignored', 'delayed'] });
    // ln(1200/900) ≈ 0.29, ln(900/800) ≈ 0.12, ln 3 ≈ 1.10
    expect(distractorScore(t, { ...ctx, delta: 0.2 }).score).toBeCloseTo(1 / 3);
  });
});
