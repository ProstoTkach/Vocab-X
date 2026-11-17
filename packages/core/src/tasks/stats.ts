// Item statistics of a task from the learners' answers, kept as five running sums and nothing
// else (docs/LLM_TASKS_PLAN.md, "Storage of the behaviour data"): x = 1 for a right answer,
// y = the FSRS recall R predicted when it was given. As x² = x, the sums give both P and r_pb.
import { TASK_PARAMS, type TaskRetireParams } from '../config/tasks';

export interface TaskSums {
  n: number;
  /** Σx: right answers. */
  sx: number;
  /** Σy. */
  sy: number;
  /** Σy². */
  syy: number;
  /** Σxy. */
  sxy: number;
}

export const EMPTY_SUMS: TaskSums = Object.freeze({ n: 0, sx: 0, sy: 0, syy: 0, sxy: 0 });

/**
 * The sums with one more answer. A predicted R outside [0, 1] is clamped; one that is not a
 * number (a broken event) leaves the sums as they were, so one bad row cannot spoil a task.
 */
export function addAnswer(s: TaskSums, correct: boolean, predicted: number): TaskSums {
  if (!Number.isFinite(predicted)) return s;
  const x = correct ? 1 : 0;
  const y = Math.min(1, Math.max(0, predicted));
  return { n: s.n + 1, sx: s.sx + x, sy: s.sy + y, syy: s.syy + y * y, sxy: s.sxy + x * y };
}

/** Sums of two sets of answers together (the day's sums added to the sheet's). */
export const mergeSums = (a: TaskSums, b: TaskSums): TaskSums => ({
  n: a.n + b.n,
  sx: a.sx + b.sx,
  sy: a.sy + b.sy,
  syy: a.syy + b.syy,
  sxy: a.sxy + b.sxy,
});

export type RetireReason = 'rpb' | 'pAdjLow' | 'pAdjHigh';

export interface ItemStats {
  n: number;
  /** P: share of right answers; null with no answers. */
  p: number | null;
  /** P_adj = (P − g)/(1 − g), g = 1/m: P corrected for guessing (below 0: worse than chance). */
  pAdj: number | null;
  /**
   * r_pb: correlation of right/wrong with the predicted R. Null when it is undefined (fewer than
   * two answers, all right or all wrong, or the same R every time).
   */
  rpb: number | null;
  retire: boolean;
  reasons: RetireReason[];
}

export interface ItemStatsParams {
  /** m: options of the task. */
  options?: number;
  nMin?: number;
  retire?: TaskRetireParams;
}

/**
 * P, P_adj, r_pb and the retire rule: n ≥ N_min and (r_pb < 0.1 or P_adj < 0.2 or P_adj > 0.95).
 * r_pb = (nΣxy − ΣxΣy) / √((nΣx − (Σx)²)(nΣy² − (Σy)²)).
 */
export function itemStats(s: TaskSums, params: ItemStatsParams = {}): ItemStats {
  const m = params.options ?? TASK_PARAMS.options;
  const nMin = params.nMin ?? TASK_PARAMS.nMin;
  const rule = params.retire ?? TASK_PARAMS.retire;
  const g = 1 / m;
  const p = s.n > 0 ? s.sx / s.n : null;
  const pAdj = p === null ? null : (p - g) / (1 - g);
  const vx = s.n * s.sx - s.sx * s.sx;
  const vy = s.n * s.syy - s.sy * s.sy;
  // Rounding of the sums can leave a tiny positive variance where the true one is 0.
  const eps = 1e-9 * Math.max(1, s.n * s.n);
  const rpb = vx > eps && vy > eps ? (s.n * s.sxy - s.sx * s.sy) / Math.sqrt(vx * vy) : null;

  const reasons: RetireReason[] = [];
  if (s.n >= nMin) {
    if (rpb !== null && rpb < rule.minRpb) reasons.push('rpb');
    if (pAdj !== null && pAdj < rule.minPAdj) reasons.push('pAdjLow');
    if (pAdj !== null && pAdj > rule.maxPAdj) reasons.push('pAdjHigh');
  }
  return { n: s.n, p, pAdj, rpb, retire: reasons.length > 0, reasons };
}
