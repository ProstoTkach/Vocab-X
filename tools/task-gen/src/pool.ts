// The task pool: packages/content/src/tasks/<lang>/<cefr>.json, an array of GapTask.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { type Cefr, type GapTask, type Word, baseNormalize, gapTaskSchema } from '@vocabx/core';
import { format, resolveConfig } from 'prettier';
import { z } from 'zod';

const poolSchema = z.array(gapTaskSchema);

export function readPool(file: string): GapTask[] {
  if (!existsSync(file)) return [];
  return poolSchema.parse(JSON.parse(readFileSync(file, 'utf8'))) as GapTask[];
}

/** The old tasks and the new ones, each id once (the newer wins), by lemma and then id. */
export function mergePool(old: readonly GapTask[], added: readonly GapTask[]): GapTask[] {
  const byId = new Map<string, GapTask>();
  for (const t of [...old, ...added]) byId.set(t.id, t);
  return [...byId.values()].sort(
    (a, b) => a.lemma.localeCompare(b.lemma) || a.id.localeCompare(b.id),
  );
}

/** The fields of a task in the order of `GapTask`, whoever built the object. */
const canonical = (t: GapTask): GapTask => ({
  id: t.id,
  lang: t.lang,
  lemma: t.lemma,
  pos: t.pos,
  cefr: t.cefr,
  sentence: t.sentence,
  answer: t.answer,
  distractors: t.distractors,
  ...(t.translation ? { translation: t.translation } : {}),
  scores: { c5a: t.scores.c5a, c6: t.scores.c6, c7: t.scores.c7, q: t.scores.q },
  meta: {
    generator: t.meta.generator,
    solver: t.meta.solver,
    judge: t.meta.judge,
    attempts: t.meta.attempts,
    date: t.meta.date,
  },
});

/** Pool JSON as Prettier formats it, so that `format:check` passes without a second step. */
export async function poolJson(tasks: readonly GapTask[], file?: string): Promise<string> {
  poolSchema.parse(tasks);
  const options = (file ? await resolveConfig(file) : null) ?? { printWidth: 100 };
  return format(JSON.stringify(tasks.map(canonical)), { ...options, parser: 'json' });
}

export async function writePool(file: string, tasks: readonly GapTask[]): Promise<void> {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, await poolJson(tasks, file));
}

/**
 * The built-in English words of a level that still need tasks: the card level is `level`, fewer
 * than `variants` tasks in the pool; by lemma; the first `limit` (or only `lemma`).
 */
export function wordsToDo(
  words: readonly Word[],
  pool: readonly GapTask[],
  opts: { level: Cefr; variants: number; limit: number; lemma?: string },
): Word[] {
  const norm = (s: string) => baseNormalize(s, 'en');
  const have = new Map<string, number>();
  for (const t of pool) have.set(norm(t.lemma), (have.get(norm(t.lemma)) ?? 0) + 1);
  return words
    .filter((w) => w.lang === 'en' && w.cefr === opts.level)
    .filter((w) => opts.lemma === undefined || norm(w.lemma) === norm(opts.lemma))
    .filter((w) => (have.get(norm(w.lemma)) ?? 0) < opts.variants)
    .sort((a, b) => a.lemma.localeCompare(b.lemma))
    .slice(0, opts.limit);
}
