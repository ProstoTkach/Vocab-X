// Score of a text for the shelves of the reading tab: coverage close to the target, the
// learner's due words in it, their topics, not read yet, and the next episode of a started series.
import { READING_RANK_WEIGHTS, type ReadingRankWeight } from '../config/params';
import type { Rng } from '../rng';
import type { ManifestEntry } from './manifest';

/** What the device keeps about a text the learner opened (key `vocabx:v1:reading`). */
export interface ReadingRecord {
  sentence: number;
  openedAt: number;
  finishedAt?: number;
  quizAt?: number;
}

export interface ShelfContext {
  /** Share of the text the learner knows (coverage.ts). */
  coverage: (entry: ManifestEntry) => number;
  targetCoverage: number;
  /** Ranks of the lemmas of the learner's words that are due now. */
  dueRanks: ReadonlySet<number>;
  /** Topics the learner picked. */
  topics: readonly string[];
  records: Readonly<Record<string, ReadingRecord | undefined>>;
  /** Spreads texts with close scores; pass a seeded one for a stable order. */
  rng: Rng;
  weights?: Readonly<Record<ReadingRankWeight, number>>;
}

export interface RankedText {
  entry: ManifestEntry;
  score: number;
}

/** Highest finished episode of each series the learner has started. */
function seriesProgress(
  entries: readonly ManifestEntry[],
  records: ShelfContext['records'],
): Map<string, number> {
  const done = new Map<string, number>();
  for (const e of entries) {
    if (!e.series || records[e.id]?.finishedAt === undefined) continue;
    done.set(e.series.id, Math.max(done.get(e.series.id) ?? 0, e.series.episode));
  }
  return done;
}

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

export function scoreText(
  entry: ManifestEntry,
  ctx: ShelfContext,
  progress: ReadonlyMap<string, number>,
): number {
  const w = ctx.weights ?? READING_RANK_WEIGHTS;
  const record = ctx.records[entry.id];
  const closeness = 1 - Math.abs(ctx.coverage(entry) - ctx.targetCoverage) / w.coverageSpread;
  let due = 0;
  for (const r of entry.lemmas) if (r > 0 && ctx.dueRanks.has(r)) due++;
  let score =
    w.coverage *
      (closeness >= 0 ? Math.min(1, closeness) : Math.max(-1, closeness * w.coverageTail)) +
    w.due * clamp01(due / w.dueSaturation) +
    (entry.topics.some((t) => ctx.topics.includes(t)) ? w.topic : 0);
  if (!record) score += w.unread;
  if (record?.finishedAt !== undefined) score += w.finished;
  if (entry.series) {
    const last = progress.get(entry.series.id);
    if (last !== undefined && entry.series.episode === last + 1 && record?.finishedAt === undefined)
      score += w.nextEpisode;
  }
  return score + w.jitter * ctx.rng();
}

/** Every text with its score, best first. */
export function rankTexts(entries: readonly ManifestEntry[], ctx: ShelfContext): RankedText[] {
  const progress = seriesProgress(entries, ctx.records);
  return entries
    .map((entry) => ({ entry, score: scoreText(entry, ctx, progress) }))
    .sort((a, b) => b.score - a.score);
}
