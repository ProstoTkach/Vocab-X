// The verdict on a task: the hard criteria must all pass and the soft ones add up to Q ≥ Q_min.
import { TASK_PARAMS, type TaskWeights } from '../config/tasks';

export type SoftScores = Readonly<Record<keyof TaskWeights, number>>;

/** Q = Σ wᵢcᵢ over the soft criteria (each cᵢ clamped to [0, 1]). */
export function qualityScore(scores: SoftScores, weights: TaskWeights = TASK_PARAMS.weights) {
  let q = 0;
  for (const k of Object.keys(weights) as (keyof TaskWeights)[])
    q += weights[k] * Math.min(1, Math.max(0, scores[k]));
  return q;
}

export interface TaskVerdict {
  accepted: boolean;
  q: number;
  /** The hard criteria that failed, as given. */
  failed: readonly string[];
  /** Every hard criterion passed but Q < Q_min. */
  lowQuality: boolean;
}

/** Accepted when no hard criterion failed and Q ≥ Q_min. */
export function accept(
  failed: readonly string[],
  scores: SoftScores,
  params: { weights?: TaskWeights; qMin?: number } = {},
): TaskVerdict {
  const q = qualityScore(scores, params.weights);
  const qMin = params.qMin ?? TASK_PARAMS.qMin;
  // The epsilon keeps 0.4 + 0.3 = 0.7000000000000001 vs 0.7 from deciding anything.
  const enough = q >= qMin - 1e-9;
  return {
    accepted: failed.length === 0 && enough,
    q,
    failed,
    lowQuality: failed.length === 0 && !enough,
  };
}
