import { describe, expect, test } from 'vitest';
import { addAnswer, EMPTY_SUMS, itemStats, mergeSums, type TaskSums } from './stats';

type Row = readonly [boolean, number];
const sumsOf = (rows: readonly Row[], from: TaskSums = EMPTY_SUMS) =>
  rows.reduce((s, [x, y]) => addAnswer(s, x, y), from);

/** Pearson's r of x (0/1) and y computed directly from the rows. */
function directR(rows: readonly Row[]): number {
  const xs = rows.map(([x]) => (x ? 1 : 0));
  const ys = rows.map(([, y]) => y);
  const mean = (a: number[]) => a.reduce((s, v) => s + v, 0) / a.length;
  const mx = mean(xs);
  const my = mean(ys);
  let cov = 0;
  let vx = 0;
  let vy = 0;
  for (let i = 0; i < rows.length; i++) {
    cov += (xs[i]! - mx) * (ys[i]! - my);
    vx += (xs[i]! - mx) ** 2;
    vy += (ys[i]! - my) ** 2;
  }
  return cov / Math.sqrt(vx * vy);
}

const ROWS: readonly Row[] = [
  [true, 0.9],
  [true, 0.8],
  [false, 0.3],
  [true, 0.6],
  [false, 0.5],
  [false, 0.7],
  [true, 0.95],
];

describe('running sums', () => {
  test('addAnswer adds x, y, y², xy', () => {
    const s = sumsOf([
      [true, 0.5],
      [false, 0.2],
    ]);
    expect(s.n).toBe(2);
    expect(s.sx).toBe(1);
    expect(s.sy).toBeCloseTo(0.7);
    expect(s.syy).toBeCloseTo(0.29);
    expect(s.sxy).toBeCloseTo(0.5);
  });

  test('R outside [0, 1] is clamped; a broken R leaves the sums as they were', () => {
    expect(addAnswer(EMPTY_SUMS, true, 1.4).sy).toBe(1);
    expect(addAnswer(EMPTY_SUMS, false, -2).sy).toBe(0);
    expect(addAnswer(EMPTY_SUMS, true, Number.NaN)).toBe(EMPTY_SUMS);
  });

  test('mergeSums equals adding the answers one by one', () => {
    const all = sumsOf(ROWS);
    const merged = mergeSums(sumsOf(ROWS.slice(0, 3)), sumsOf(ROWS.slice(3)));
    expect(merged.n).toBe(all.n);
    for (const k of ['sx', 'sy', 'syy', 'sxy'] as const) expect(merged[k]).toBeCloseTo(all[k]);
  });
});

describe('itemStats', () => {
  test('r_pb from the five sums equals the direct calculation', () => {
    const s = itemStats(sumsOf(ROWS));
    expect(s.rpb).toBeCloseTo(directR(ROWS), 12);
    expect(s.rpb).toBeCloseTo(0.7241, 4);
  });

  test('P and P_adj = (P − g)/(1 − g) with g = 1/m', () => {
    const s = itemStats(sumsOf(ROWS));
    expect(s.p).toBeCloseTo(4 / 7);
    expect(s.pAdj).toBeCloseTo((4 / 7 - 0.25) / 0.75);
    // At chance P_adj is 0; all right is 1; m is a parameter.
    const chance = sumsOf([
      [true, 0.5],
      [false, 0.5],
      [false, 0.5],
      [false, 0.5],
    ]);
    expect(itemStats(chance).pAdj).toBe(0);
    expect(itemStats(chance, { options: 2 }).pAdj).toBeCloseTo(-0.5);
    expect(itemStats(sumsOf([[true, 0.4]])).pAdj).toBe(1);
  });

  test('no answers, all right, or the same R: r_pb is undefined (null)', () => {
    expect(itemStats(EMPTY_SUMS)).toMatchObject({ n: 0, p: null, pAdj: null, rpb: null });
    expect(
      itemStats(
        sumsOf([
          [true, 0.3],
          [true, 0.9],
        ]),
      ).rpb,
    ).toBeNull();
    expect(
      itemStats(
        sumsOf([
          [true, 0.7],
          [false, 0.7],
        ]),
      ).rpb,
    ).toBeNull();
  });

  const repeat = (rows: readonly Row[], times: number) =>
    Array.from({ length: times }, () => rows).flat();

  test('retire rule: only from N_min answers', () => {
    // r_pb negative: the learners who know the words get it wrong.
    const bad: Row[] = [
      [false, 0.9],
      [true, 0.3],
      [true, 0.5],
      [false, 0.8],
      [true, 0.6],
    ];
    expect(itemStats(sumsOf(repeat(bad, 5))).retire).toBe(false); // n = 25 < 30
    const r = itemStats(sumsOf(repeat(bad, 6))); // n = 30
    expect(r.rpb).toBeLessThan(0.1);
    expect(r).toMatchObject({ retire: true, reasons: ['rpb'] });
    expect(itemStats(sumsOf(repeat(bad, 5)), { nMin: 25 }).retire).toBe(true);
  });

  test('retire rule: P_adj too low or too high', () => {
    const tooHard: Row[] = [
      [true, 0.9],
      [false, 0.8],
      [false, 0.5],
      [false, 0.4],
      [false, 0.3],
    ];
    // P = 0.2 is below chance: P_adj < 0 < 0.2 (a wrong key?).
    expect(itemStats(sumsOf(repeat(tooHard, 6))).reasons).toEqual(['pAdjLow']);
    // Everyone right: P_adj = 1 > 0.95, r_pb undefined (no reason by itself).
    const easy: Row[] = [
      [true, 0.9],
      [true, 0.4],
    ];
    expect(itemStats(sumsOf(repeat(easy, 15))).reasons).toEqual(['pAdjHigh']);
  });

  test('a good task stays', () => {
    const r = itemStats(sumsOf(repeat(ROWS, 5)));
    expect(r.n).toBe(35);
    expect(r).toMatchObject({ retire: false, reasons: [] });
  });
});
