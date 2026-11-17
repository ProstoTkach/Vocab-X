// XP for finishing a library text: a fixed sum by the promised reading time, once per text, at
// most READING_XP.dailyCap a day, nothing for a tap-through. Own texts earn nothing (a learner
// could paste any amount of text).
import { READING_XP } from '../config/params';
import type { ReadingXp } from '../model';

export interface ReadingXpInput {
  /** Reading time the text promises, minutes. */
  minutes: number;
  /** How long the reader was open, ms. */
  readMs: number;
  /** The text was finished before (its record has `finishedAt`). */
  finishedBefore: boolean;
  /** Own text. */
  own: boolean;
  /** Local date YYYY-MM-DD. */
  day: string;
}

/** The XP this finish earns and the reading XP kept after it. */
export function awardReadingXp(
  kept: Readonly<ReadingXp> | undefined,
  input: ReadingXpInput,
  p: typeof READING_XP = READING_XP,
): { gained: number; next: ReadingXp } {
  const today = kept && kept.day === input.day ? kept.today : 0;
  const before: ReadingXp = { total: kept?.total ?? 0, day: input.day, today };
  if (input.own || input.finishedBefore) return { gained: 0, next: before };
  if (input.readMs < input.minutes * 60_000 * p.minTimeShare) return { gained: 0, next: before };
  const gained = Math.max(0, Math.min(Math.round(input.minutes * p.perMinute), p.dailyCap - today));
  return { gained, next: { total: before.total + gained, day: input.day, today: today + gained } };
}
