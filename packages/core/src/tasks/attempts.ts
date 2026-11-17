// The cost of generation with retries: a lemma passes an attempt with probability π, up to K.
import { TASK_PARAMS } from '../config/tasks';

function check(pi: number, k: number) {
  if (!(pi >= 0 && pi <= 1)) throw new RangeError(`π must be in [0, 1], got ${pi}`);
  if (!Number.isInteger(k) || k < 1) throw new RangeError(`K must be a whole number ≥ 1, got ${k}`);
}

/** P_fail = (1 − π)^K: share of lemmas left without a task after K attempts. */
export function pFail(pi: number, k = TASK_PARAMS.maxAttempts): number {
  check(pi, k);
  return (1 - pi) ** k;
}

/**
 * E[attempts] = (1 − (1 − π)^K)/π: the mean of attempts made, the failed lemmas counted at K.
 * For π = 0 every lemma takes all K.
 */
export function expectedAttempts(pi: number, k = TASK_PARAMS.maxAttempts): number {
  check(pi, k);
  return pi === 0 ? k : (1 - (1 - pi) ** k) / pi;
}
