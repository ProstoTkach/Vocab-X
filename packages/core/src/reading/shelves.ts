// The shelves of the reading tab, built from the ranked library: what to continue, what suits the
// learner now, one shelf per topic they picked, short texts, and what they have read.
import { READING_PARAMS } from '../config/params';
import type { ReadingSettings } from '../model';
import type { ManifestEntry } from './manifest';
import { rankTexts, type ShelfContext } from './rank';

export type ShelfId = 'continue' | 'forYou' | 'topic' | 'quick' | 'finished';

export interface Shelf {
  id: ShelfId;
  /** The topic of a `topic` shelf. */
  topic?: string;
  texts: ManifestEntry[];
}

/** Settings as the shelves need them; a learner who has not chosen yet gets the defaults. */
export function readingSettingsOf(s: { reading?: ReadingSettings | undefined }): ReadingSettings {
  return {
    topics: s.reading?.topics ?? [],
    targetCoverage: s.reading?.targetCoverage ?? READING_PARAMS.targetCoverage,
    tint: s.reading?.tint ?? true,
    ...(s.reading?.voice !== undefined ? { voice: s.reading.voice } : {}),
    ...(s.reading?.rate !== undefined ? { rate: s.reading.rate } : {}),
  };
}

/** Topics of the library, the most common first (ties alphabetical). */
export function topicsOf(entries: readonly ManifestEntry[]): string[] {
  const count = new Map<string, number>();
  for (const e of entries) for (const t of e.topics) count.set(t, (count.get(t) ?? 0) + 1);
  return [...count].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([t]) => t);
}

/**
 * Shelves in the order shown; an empty shelf is left out. A text sits on one shelf only, except
 * that "read" lists finished texts, which no other shelf offers.
 */
export function buildShelves(
  entries: readonly ManifestEntry[],
  ctx: ShelfContext,
  size: number = READING_PARAMS.shelfSize,
): Shelf[] {
  const records = ctx.records;
  const finished = (e: ManifestEntry) => records[e.id]?.finishedAt !== undefined;
  const shelves: Shelf[] = [];
  const used = new Set<string>();
  const take = (texts: ManifestEntry[]) => {
    const out = texts.slice(0, size);
    for (const e of out) used.add(e.id);
    return out;
  };

  const started = entries
    .filter((e) => records[e.id] && !finished(e))
    .sort((a, b) => records[b.id]!.openedAt - records[a.id]!.openedAt);
  if (started.length) shelves.push({ id: 'continue', texts: take(started) });

  const ranked = rankTexts(entries, ctx)
    .map((r) => r.entry)
    .filter((e) => !finished(e));
  const open = () => ranked.filter((e) => !used.has(e.id));

  const forYou = take(open());
  if (forYou.length) shelves.push({ id: 'forYou', texts: forYou });

  for (const topic of ctx.topics) {
    const texts = take(open().filter((e) => e.topics.includes(topic)));
    if (texts.length) shelves.push({ id: 'topic', topic, texts });
  }

  const quick = take(open().filter((e) => e.minutes <= READING_PARAMS.quickMinutes));
  if (quick.length) shelves.push({ id: 'quick', texts: quick });

  const done = entries
    .filter(finished)
    .sort((a, b) => records[b.id]!.finishedAt! - records[a.id]!.finishedAt!)
    .slice(0, size);
  if (done.length) shelves.push({ id: 'finished', texts: done });
  return shelves;
}
