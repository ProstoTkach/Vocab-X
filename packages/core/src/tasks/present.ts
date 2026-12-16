// A picked task as the sentence mode shows it: a cloze and the four options.
import type { Id } from '../model';
import type { QuizOption } from '../quiz';
import type { Rng } from '../rng';
import type { Cloze } from '../sentence';
import { GAP, type GapTask } from './model';

/** The task's sentence as a cloze (one gap), so the screens treat it like an example's. */
export function clozeOfTask(task: Pick<GapTask, 'sentence' | 'answer' | 'translation'>): Cloze {
  const parts = task.sentence.split(GAP);
  const text = parts.join(task.answer);
  return {
    parts: [parts[0] ?? '', parts.slice(1).join(GAP)],
    answers: [task.answer],
    answer: task.answer,
    example: { text, ...(task.translation ? { translations: task.translation } : {}) },
  };
}

/** The answer and the distractors in random order (the same for the same seed). */
export function taskOptions(
  task: Pick<GapTask, 'answer' | 'distractors'>,
  wordId: Id,
  rng: Rng,
): QuizOption[] {
  const list: QuizOption[] = [
    { text: task.answer, correct: true, wordId },
    ...task.distractors.map((text) => ({ text, correct: false, wordId: `${wordId}:${text}` })),
  ];
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [list[i], list[j]] = [list[j]!, list[i]!];
  }
  return list;
}

/** Recall probability rounded to 0.05 for the statistics; null when the card is new. */
export const roundRecall = (r: number | null): number | null =>
  r === null ? null : Math.round(r * 20) / 20;
