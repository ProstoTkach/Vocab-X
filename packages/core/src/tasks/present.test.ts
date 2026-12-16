import { describe, expect, test } from 'vitest';
import { seededRng } from '../rng';
import { clozeOfTask, roundRecall, taskOptions } from './present';
import { task } from './test-fixtures';

describe('presenting a task', () => {
  test('the cloze has one gap and the full sentence as its example', () => {
    const c = clozeOfTask(task());
    expect(c.parts).toEqual(['She finally ', ' her goal.']);
    expect(c.answers).toEqual(['achieved']);
    expect(c.example.text).toBe('She finally achieved her goal.');
  });

  test('four options, one right, the same order for the same seed', () => {
    const a = taskOptions(task(), 'w1', seededRng('x'));
    const b = taskOptions(task(), 'w1', seededRng('x'));
    expect(a).toEqual(b);
    expect(a).toHaveLength(4);
    expect(a.filter((o) => o.correct).map((o) => o.text)).toEqual(['achieved']);
    expect(new Set(a.map((o) => o.wordId)).size).toBe(4);
  });

  test('recall is rounded to 0.05', () => {
    expect(roundRecall(0.87)).toBe(0.85);
    expect(roundRecall(0.9)).toBe(0.9);
    expect(roundRecall(null)).toBeNull();
  });
});
