import { describe, expect, test, vi } from 'vitest';
import { personalAccessibility, pickTask } from './pick';
import { adapter, lexicon, task } from './test-fixtures';

const ctx = { adapter, lexicon };
const lemmas = [
  { lemma: 'she', band: 1 },
  { lemma: 'goal', band: 2 },
  { lemma: 'tenant', band: 4 },
  { lemma: 'kill', band: 3 },
] as const;

describe('C5b personalAccessibility', () => {
  test('a word counts when at or below the level, or recalled with R ≥ θ', () => {
    const recall = (l: string) => ({ tenant: 0.85, kill: 0.5 })[l];
    expect(personalAccessibility(lemmas, recall, 'A2', 0.8)).toBe(0.75);
    expect(personalAccessibility(lemmas, recall, 'A2', 0.9)).toBe(0.5);
    expect(personalAccessibility(lemmas, recall, 'B2', 0.8)).toBe(1);
  });

  test('no level: only the recalled words; no words: 0', () => {
    expect(personalAccessibility(lemmas, () => 0.8, null, 0.8)).toBe(1);
    expect(personalAccessibility(lemmas, () => undefined, null, 0.8)).toBe(0);
    expect(personalAccessibility([], () => 1, 'C2', 0.8)).toBe(0);
  });
});

describe('pickTask', () => {
  const easy = task({ id: 'easy', sentence: 'She ___ her goal.' });
  const hard = task({ id: 'hard', sentence: 'The tenant ___ her goal.' });
  const twin = task({ id: 'twin', sentence: 'She ___ the goal.' });

  test('the variant with the highest C5b wins; rng is not used without a tie', () => {
    const rng = vi.fn(() => 0.5);
    const r = pickTask([hard, easy], () => undefined, 'A2', 0.8, rng, ctx);
    expect(r?.task.id).toBe('easy');
    expect(r?.c5b).toBe(1);
    expect(rng).not.toHaveBeenCalled();
  });

  test('the learner recalling "tenant" makes the harder variant as good: a tie', () => {
    const recall = (l: string) => (l === 'tenant' ? 0.95 : undefined);
    const first = pickTask([hard, easy], recall, 'A2', 0.8, () => 0, ctx);
    const last = pickTask([hard, easy], recall, 'A2', 0.8, () => 0.999, ctx);
    expect(first?.task.id).toBe('hard');
    expect(last?.task.id).toBe('easy');
  });

  test('ties among several go by rng', () => {
    const ids = [0, 0.4, 0.8].map(
      (x) =>
        pickTask(
          [easy, twin, hard],
          () => undefined,
          'A2',
          0.8,
          () => x,
          ctx,
        )?.task.id,
    );
    expect(ids).toEqual(['easy', 'easy', 'twin']);
  });

  test('a variant whose distractors are far below the answer level is skipped', () => {
    const tooEasy = task({ id: 'easy-d', distractors: ['go', 'home', 'dog'] });
    const ok = task({ id: 'ok', sentence: 'The tenant ___ her goal.' });
    const r = pickTask(
      [tooEasy, ok],
      () => undefined,
      'A2',
      0.8,
      () => 0,
      ctx,
    );
    expect(r?.task.id).toBe('ok');
    expect(
      pickTask(
        [tooEasy],
        () => 1,
        'A2',
        0.8,
        () => 0,
        ctx,
      ),
    ).toBeNull();
  });

  test('no variants: null (the caller falls back to the card example)', () => {
    expect(
      pickTask(
        [],
        () => 1,
        'B1',
        0.8,
        () => 0,
        ctx,
      ),
    ).toBeNull();
  });
});
