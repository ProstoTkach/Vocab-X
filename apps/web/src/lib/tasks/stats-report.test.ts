import { addAnswer, EMPTY_SUMS, type GapTask, type TaskSums } from '@vocabx/core';
import { describe, expect, test } from 'vitest';
import { taskStatsReport } from './stats-report';

const task = (id: string, cefr: GapTask['cefr'], lemma = id) =>
  ({ id, cefr, lemma }) as unknown as GapTask;

/** Sums of answers given as [right, predicted R] pairs. */
const sumsOf = (answers: [boolean, number][]): TaskSums =>
  answers.reduce((s, [x, y]) => addAnswer(s, x, y), EMPTY_SUMS);
const repeat = <T>(n: number, f: (i: number) => T) => Array.from({ length: n }, (_, i) => f(i));

// 40 answers each: a good task (right when R is high), one everybody answers, one too few answers.
const good = sumsOf(repeat(40, (i) => [i % 2 === 0, i % 2 === 0 ? 0.9 : 0.3]));
const easy = sumsOf(repeat(40, (i) => [true, i % 2 ? 0.9 : 0.5]));
const few = sumsOf(repeat(5, () => [false, 0.5]));
const pool = [task('g', 'A1', 'cat'), task('e', 'A1', 'dog'), task('f', 'B2'), task('z', 'C1')];

describe('taskStatsReport', () => {
  const sums = new Map([
    ['g', good],
    ['e', easy],
    ['f', few],
    ['gone', sumsOf([[true, 0.5]])],
  ]);
  const r = taskStatsReport(sums, pool, ['old'], '2026-11-18');

  test('retires by the rule, keeps the old list, never the ones below N_min', () => {
    expect(r.newlyRetired).toEqual(['e']);
    expect(r.retired).toEqual(['e', 'old']);
    const g = r.rows.find((x) => x.id === 'g')!.stats;
    expect(g).toMatchObject({ n: 40, p: 0.5, retire: false });
    expect(g.rpb).toBeCloseTo(1);
    expect(r.rows.find((x) => x.id === 'f')!.stats.retire).toBe(false);
  });

  test('rows by level, then by n; ids not in the pool last', () => {
    expect(r.rows.map((x) => x.id)).toEqual(['e', 'g', 'f', 'gone']);
    expect(r.rows.at(-1)!.cefr).toBeNull();
  });

  test('the Markdown has a row per level and per task', () => {
    expect(r.markdown).toContain('| A1 | 2 | 2 | 80 | 2 | 0.75 | 0.67 |');
    expect(r.markdown).toContain('| C1 | 1 | 0 | 0 | 0 | — | — | — | 0 |');
    expect(r.markdown).toContain('| not in pool | 0 | 1 | 1 |');
    expect(r.markdown).toContain('| `e` | dog | A1 | 40 | 1.00 | 1.00 | — | pAdjHigh |');
    expect(r.markdown).toContain('| `f` | f | B2 | 5 | 0.00 | -0.33 | — | n < 30 |');
  });

  test('no answers: an empty table, nothing retired', () => {
    const empty = taskStatsReport(new Map(), pool, [], '2026-11-18');
    expect(empty.retired).toEqual([]);
    expect(empty.markdown).toContain('Tasks with answers: 0 of 4');
  });
});
