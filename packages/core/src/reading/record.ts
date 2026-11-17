// What the device keeps about the texts the learner opened: where they stopped, when they
// finished. Local only (key `reading`), at most READING_RECORD_MAX texts, the oldest dropped.
import type { ReadingRecord } from './rank';

export const READING_RECORD_MAX = 200;

export type ReadingRecords = Record<string, ReadingRecord>;

/** The record of a text after the learner opened it or moved on; the others stay as they are. */
export function touchReading(
  records: Readonly<ReadingRecords>,
  textId: string,
  patch: Partial<Omit<ReadingRecord, 'openedAt'>>,
  now: number,
): ReadingRecords {
  const before = records[textId];
  const next: ReadingRecords = {
    ...records,
    [textId]: { ...(before ?? { sentence: 0 }), ...patch, openedAt: now },
  };
  const ids = Object.keys(next);
  if (ids.length <= READING_RECORD_MAX) return next;
  const keep = ids
    .sort((a, b) => next[b]!.openedAt - next[a]!.openedAt)
    .slice(0, READING_RECORD_MAX);
  return Object.fromEntries(keep.map((id) => [id, next[id]!]));
}
