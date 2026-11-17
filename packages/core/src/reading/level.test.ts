import { describe, expect, test } from 'vitest';
import { READING_LEVELS } from '../config/params';
import { judgeLevel, targetWords } from './level';
import { type TextProfile, profileText } from './profile';
import { adapter, lexicon } from './test-lexicon';

/** A profile with the given tokens by band (index 1–7) and the same number of unique lemmas. */
function fake(bands: number[], o: Partial<TextProfile> = {}): TextProfile {
  const bandTokens = [0, ...bands];
  const counted = bands.reduce((a, b) => a + b, 0);
  const lemmas = bands.flatMap((n, i) =>
    Array.from({ length: n }, (_, k) => ({
      lemma: `w${i}-${k}`,
      rank: 1,
      band: (i + 1) as 1,
      count: 1,
      form: 'w',
      sentence: 0,
    })),
  );
  return {
    tokens: counted,
    names: [],
    counted,
    lemmas,
    bandTokens,
    bandLemmas: bandTokens,
    sentenceWords: [counted],
    meanSentence: 6,
    longestSentence: 10,
    ...o,
  };
}

describe('judgeLevel', () => {
  test('a text inside every bound passes', () => {
    const v = judgeLevel(fake([72, 6, 2, 0, 0, 0, 0]), { cefr: 'A2', minutes: 1 });
    expect(v.ok).toBe(true);
    expect(v.errors).toEqual([]);
    expect(v.measures).toMatchObject({ atOrBelow: 0.975, hard: 0, atOrAbove: 0.1, words: 80 });
  });

  test('too many tokens above the level and too many hard ones fail', () => {
    const v = judgeLevel(fake([80, 10, 6, 4, 0, 0, 0]), { cefr: 'A2' });
    expect(v.errors.map((e) => e.check)).toEqual(['atOrBelow', 'hard']);
    expect(v.errors[1]).toEqual({ check: 'hard', value: 0.04, limit: READING_LEVELS.A2.maxHard });
  });

  test('too easy for the level fails; C1 and C2 count words off the list as hard', () => {
    expect(judgeLevel(fake([100, 0, 0, 0, 0, 0, 0]), { cefr: 'B1' }).errors).toEqual([
      { check: 'atOrAbove', value: 0, limit: READING_LEVELS.B1.minAtOrAbove },
    ]);
    const c1 = judgeLevel(fake([80, 5, 5, 4, 4, 0, 2]), { cefr: 'C1' });
    expect(c1.measures.hard).toBeCloseTo(0.02);
    expect(c1.ok).toBe(true);
    expect(judgeLevel(fake([80, 5, 5, 4, 0, 0, 6]), { cefr: 'C2' }).errors[0]?.check).toBe('hard');
  });

  test('a long mean or a long sentence fails, a short mean only warns (less so in dialogue)', () => {
    const p = fake([100, 0, 0, 0, 0, 0, 0], { meanSentence: 9, longestSentence: 13 });
    expect(judgeLevel(p, { cefr: 'A1' }).errors.map((e) => e.check)).toEqual([
      'meanHigh',
      'longest',
    ]);
    const short = fake([100, 0, 0, 0, 0, 0, 0], { meanSentence: 4 });
    expect(judgeLevel(short, { cefr: 'A1' })).toMatchObject({ ok: true });
    expect(judgeLevel(short, { cefr: 'A1' }).warnings).toEqual([
      { check: 'meanLow', value: 4, limit: 5 },
    ]);
    expect(judgeLevel(short, { cefr: 'A1', format: 'dialogue' }).warnings).toEqual([]);
    expect(judgeLevel(short, { cefr: 'A1', format: 'chat' }).warnings).toEqual([]);
  });

  test('length: minutes × the rate of the level, ±15%', () => {
    expect(targetWords('B1', 3)).toBe(330);
    const words = (n: number) => fake([n, 0, 0, 0, 0, 0, 0]);
    expect(judgeLevel(words(51), { cefr: 'A1', minutes: 1 }).ok).toBe(true);
    expect(judgeLevel(words(69), { cefr: 'A1', minutes: 1 }).ok).toBe(true);
    expect(judgeLevel(words(50), { cefr: 'A1', minutes: 1 }).errors).toEqual([
      { check: 'tooShort', value: 50, limit: 51 },
    ]);
    expect(judgeLevel(words(70), { cefr: 'A1', minutes: 1 }).errors).toEqual([
      { check: 'tooLong', value: 70, limit: 69 },
    ]);
  });

  test('an empty text fails its shares and its length, with no NaN', () => {
    const p = profileText([], { adapter, lexicon });
    const v = judgeLevel(p, { cefr: 'A1', minutes: 1 });
    expect(v.errors.map((e) => e.check)).toEqual(['atOrBelow', 'tooShort']);
    expect(Number.isNaN(v.measures.atOrBelow)).toBe(false);
  });

  test('names do not make a text harder', () => {
    const p = profileText(['Tom is at the airport.', 'Hello, Tom.'], { adapter, lexicon });
    expect(judgeLevel(p, { cefr: 'A1' }).measures.atOrBelow).toBe(1);
  });
});
