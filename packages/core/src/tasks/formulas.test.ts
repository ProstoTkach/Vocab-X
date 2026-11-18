import { describe, expect, test } from 'vitest';
import { TASK_PARAMS } from '../config/tasks';
import { expectedAttempts, pFail } from './attempts';
import { checkStructure, fillGap, gapTaskSchema, taskId } from './model';
import { accept, qualityScore } from './quality';
import { task } from './test-fixtures';

describe('C1 structure', () => {
  const generated = {
    lemma: 'achieve',
    pos: 'verb',
    sentence: 'She finally ___ her goal.',
    answer: 'achieved',
    distractors: ['avoided', 'ignored', 'delayed'],
    translation: { uk: 'Вона нарешті досягла своєї мети.' },
  };

  test("the generator's JSON parses", () => {
    expect(checkStructure(generated)).toEqual({ ok: true, task: generated });
  });

  test('a wrong shape lists the issues by path', () => {
    const r = checkStructure({ ...generated, pos: 'verbish', distractors: ['a', 'b'] });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.issues.some((i) => i.startsWith('pos:'))).toBe(true);
      expect(r.issues.some((i) => i.startsWith('distractors'))).toBe(true);
    }
    expect(checkStructure('not json').ok).toBe(false);
    expect(checkStructure({ ...generated, answer: '  ' }).ok).toBe(false);
  });

  test('a pool task parses with the schema', () => {
    expect(gapTaskSchema.parse(task())).toEqual(task());
    expect(gapTaskSchema.safeParse(task({ cefr: 'D1' as never })).success).toBe(false);
    expect(
      gapTaskSchema.safeParse(task({ scores: { c5a: 1.2, c6: 1, c7: 1, q: 1 } })).success,
    ).toBe(false);
  });

  test('taskId is stable, ignores case and spaces, and changes with the answer', () => {
    const id = taskId(task());
    expect(id).toMatch(/^t[0-9a-f]{16}$/);
    expect(taskId(task({ sentence: 'she  finally ___ her goal.' }))).toBe(id);
    expect(taskId(task({ answer: 'reached' }))).not.toBe(id);
  });

  test('fillGap puts the answer in the gap', () => {
    expect(fillGap('She ___ it.', 'did')).toBe('She did it.');
  });
});

describe('Q and accept', () => {
  test('Q = Σ wᵢcᵢ with w = 0.4 / 0.3 / 0.3', () => {
    expect(TASK_PARAMS.weights).toEqual({ c5a: 0.4, c6: 0.3, c7: 0.3 });
    expect(qualityScore({ c5a: 1, c6: 0.5, c7: 0.8 })).toBeCloseTo(0.4 + 0.15 + 0.24);
    expect(qualityScore({ c5a: 2, c6: -1, c7: 1 })).toBeCloseTo(0.7);
    expect(qualityScore({ c5a: 1, c6: 0, c7: 0 }, { c5a: 0.5, c6: 0.25, c7: 0.25 })).toBe(0.5);
  });

  test('accepted: no hard failure and Q ≥ Q_min (the bound itself passes)', () => {
    expect(accept([], { c5a: 1, c6: 1, c7: 0 }, { qMin: 0.7 })).toMatchObject({
      accepted: true,
      lowQuality: false,
    });
    expect(accept([], { c5a: 1, c6: 0.5, c7: 0.4 }, { qMin: 0.7 })).toMatchObject({
      accepted: false,
      lowQuality: true,
    });
    expect(accept(['gapCount'], { c5a: 1, c6: 1, c7: 1 })).toMatchObject({
      accepted: false,
      lowQuality: false,
      failed: ['gapCount'],
      q: 1,
    });
    expect(accept([], { c5a: 1, c6: 0.5, c7: 0.4 }, { qMin: 0.6 }).accepted).toBe(true);
  });
});

describe('attempts', () => {
  test("the article's numbers: π 0.6, K 3 → 0.064 and 1.56; π 0.4 → 0.216", () => {
    expect(pFail(0.6, 3)).toBeCloseTo(0.064, 12);
    expect(expectedAttempts(0.6, 3)).toBeCloseTo(1.56, 12);
    expect(pFail(0.4, 3)).toBeCloseTo(0.216, 12);
    expect(TASK_PARAMS.maxAttempts).toBe(3);
    expect(pFail(0.6)).toBeCloseTo(0.064, 12);
  });

  test('E[attempts] is the sum of (1 − π)^(k−1) over k = 1 … K', () => {
    for (const pi of [0.1, 0.4, 0.75])
      for (const k of [1, 2, 5]) {
        let sum = 0;
        for (let i = 1; i <= k; i++) sum += (1 - pi) ** (i - 1);
        expect(expectedAttempts(pi, k)).toBeCloseTo(sum, 12);
      }
  });

  test('edges: π = 1 takes one attempt, π = 0 takes all K; bad input throws', () => {
    expect(pFail(1, 3)).toBe(0);
    expect(expectedAttempts(1, 3)).toBe(1);
    expect(pFail(0, 3)).toBe(1);
    expect(expectedAttempts(0, 3)).toBe(3);
    expect(() => pFail(1.2, 3)).toThrow(RangeError);
    expect(() => expectedAttempts(0.5, 0)).toThrow(RangeError);
    expect(() => pFail(Number.NaN, 3)).toThrow(RangeError);
  });
});
