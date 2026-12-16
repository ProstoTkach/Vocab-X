// C5b: among the validated variants of a word, the one whose sentence this learner can read best.
import { TASK_PARAMS } from '../config/tasks';
import type { Cefr } from '../model';
import { bandOfCefr } from '../reading/lexicon';
import type { LemmaStat } from '../reading/profile';
import type { Rng } from '../rng';
import { contextLemmas, distractorsFit, type TaskTextContext } from './checks';
import type { GapTask } from './model';

/** The learner's recall probability R of a lemma now, undefined when they have no card of it. */
export type RecallOf = (lemma: string) => number | undefined;

/**
 * C5b: share of the context lemmas the learner recalls with R ≥ θ or that are at or below their
 * level (no level: only the recalled ones). 0 for a sentence with no context words.
 */
export function personalAccessibility(
  lemmas: readonly Pick<LemmaStat, 'lemma' | 'band'>[],
  recallOf: RecallOf,
  learnerCefr: Cefr | null,
  theta = TASK_PARAMS.theta,
): number {
  if (!lemmas.length) return 0;
  const band = learnerCefr ? bandOfCefr(learnerCefr) : 0;
  const known = lemmas.filter((l) => l.band <= band || (recallOf(l.lemma) ?? 0) >= theta);
  return known.length / lemmas.length;
}

export interface PickedTask<T> {
  task: T;
  c5b: number;
}

/**
 * The variant with the highest C5b; among equal ones a random one by `rng` (called only on a
 * tie). Variants whose distractors are too easy for the answer (`distractorsFit`) are left out.
 * Null when there are no usable variants: the caller falls back to the card's own example.
 */
export function pickTask<
  T extends Pick<GapTask, 'lemma' | 'sentence' | 'answer'> & Partial<Pick<GapTask, 'distractors'>>,
>(
  variants: readonly T[],
  recallOf: RecallOf,
  learnerCefr: Cefr | null,
  theta: number,
  rng: Rng,
  ctx: TaskTextContext,
): PickedTask<T> | null {
  let best: PickedTask<T>[] = [];
  for (const task of variants) {
    // T4: a variant with a distractor far below the answer's level is skipped.
    if (
      task.distractors &&
      !distractorsFit({ lemma: task.lemma, distractors: task.distractors }, ctx.lexicon)
    )
      continue;
    const lemmas = contextLemmas(task, ctx).lemmas;
    const c5b = personalAccessibility(lemmas, recallOf, learnerCefr, theta);
    const top = best[0]?.c5b ?? -1;
    if (c5b > top + 1e-9) best = [{ task, c5b }];
    else if (Math.abs(c5b - top) <= 1e-9) best.push({ task, c5b });
  }
  if (best.length <= 1) return best[0] ?? null;
  return best[Math.min(best.length - 1, Math.floor(rng() * best.length))]!;
}
