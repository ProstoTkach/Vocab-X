/**
 * Thresholds of the LLM-generated gap tasks (docs/LLM_TASKS_PLAN.md, "Criteria"). Symbols follow
 * the thesis notation (wᵢ, Q_min, δ, θ, N_min, K). Starting values; Q_min and w are tuned in T3.
 */
export interface TaskWeights {
  /** C5a: share of the sentence's words at or below the target level. */
  c5a: number;
  /** C6: plausible distractors (close frequency rank, not a synonym). */
  c6: number;
  /** C7: the judge's grammar score. */
  c7: number;
}

export interface TaskRetireParams {
  /** A task whose r_pb is below this tells strong and weak learners apart badly. */
  minRpb: number;
  /** P_adj below this: probably a wrong key or two right answers. */
  minPAdj: number;
  /** P_adj above this: everyone answers it, it tells nothing. */
  maxPAdj: number;
}

export interface TaskParams {
  /** wᵢ of Q = Σ wᵢcᵢ; they add up to 1. */
  weights: TaskWeights;
  /** Q_min: a task with every hard criterion passed is accepted when Q ≥ this. */
  qMin: number;
  /** δ: a distractor's frequency rank may differ from the answer's by |ln(rank ratio)| ≤ δ. */
  rankDelta: number;
  /** θ: a word of the sentence counts as known (C5b) when the learner recalls it with R ≥ θ. */
  theta: number;
  /** N_min: answers a task needs before the retire rule applies. */
  nMin: number;
  retire: TaskRetireParams;
  /** K: generation attempts per lemma (the first one and the retries with feedback). */
  maxAttempts: number;
  /** m: options of a task (the answer and the distractors); the guessing rate g = 1/m. */
  options: number;
  /** A sentence of fewer words than this is too short to give the word a context (C5a = 0). */
  minWords: number;
}

export const TASK_PARAMS: TaskParams = {
  weights: { c5a: 0.4, c6: 0.3, c7: 0.3 },
  qMin: 0.7,
  // Within a factor of 3 either way ("achieve" #900 takes distractors from #300 to #2700).
  rankDelta: Math.log(3),
  theta: 0.8,
  nMin: 30,
  retire: { minRpb: 0.1, minPAdj: 0.2, maxPAdj: 0.95 },
  maxAttempts: 3,
  options: 4,
  minWords: 4,
};
