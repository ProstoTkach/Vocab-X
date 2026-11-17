// Reading the models' replies into data. A reply that cannot be read throws ParseError; a reply
// that leaves an item out simply has no entry for it. The results are plain JSON (the cache
// keeps them).
import { posSchema } from '@vocabx/core';
import { z } from 'zod';
import { LETTERS, type Letter, type NONE } from './prompts';

export class ParseError extends Error {
  override name = 'ParseError';
}

/** The JSON value of a reply, also when the model wrapped it in a ``` fence or added words. */
export function extractJson(text: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(text)?.[1];
  const body = (fenced ?? text).trim();
  try {
    return JSON.parse(body) as unknown;
  } catch {
    const start = body.indexOf('{');
    const end = body.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(body.slice(start, end + 1)) as unknown;
      } catch {
        // Falls through to the error below.
      }
    }
    throw new ParseError(`not JSON: ${body.slice(0, 80)}`);
  }
}

const tasksOf = (json: unknown): unknown[] => {
  const tasks = (json as { tasks?: unknown } | null)?.tasks;
  if (!Array.isArray(tasks)) throw new ParseError('no "tasks" array');
  return tasks;
};

/** The generator's tasks by item id, each still unchecked (C1 runs on it). */
export function parseGeneratorReply(text: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const t of tasksOf(extractJson(text))) {
    if (typeof t !== 'object' || t === null) continue;
    const { id, ...task } = t as { id?: unknown };
    const key = typeof id === 'number' ? String(id) : id;
    if (typeof key === 'string' && !(key in out)) out[key] = task;
  }
  return out;
}

// A model may write the part of speech in its own words ("Verb", "adj"); unknown → "other".
const pos = z.preprocess((v) => {
  const s = typeof v === 'string' ? v.trim().toLowerCase() : v;
  const alias: Record<string, string> = { adj: 'adjective', adv: 'adverb', prep: 'preposition' };
  const name = typeof s === 'string' ? (alias[s] ?? s) : s;
  return posSchema.safeParse(name).success ? name : 'other';
}, posSchema);

const optionVerdict = z.object({
  fits: z.boolean(),
  pos,
  same: z
    .array(z.string())
    .default([])
    .transform((l) =>
      l
        .map((x) => x.trim().toUpperCase())
        .filter((x): x is Letter => (LETTERS as readonly string[]).includes(x)),
    ),
});

const judgeItem = z.object({
  n: z.coerce.number().int(),
  options: z.object({ A: optionVerdict, B: optionVerdict, C: optionVerdict, D: optionVerdict }),
  grammar: z.coerce.number().min(0).max(1),
  levelOk: z.boolean(),
  unsafe: z.boolean(),
});
export type JudgeVerdict = z.infer<typeof judgeItem>;

/** The judge's verdicts by question number; a malformed item is left out. */
export function parseJudgeReply(text: string): Record<number, JudgeVerdict> {
  const out: Record<number, JudgeVerdict> = {};
  for (const t of tasksOf(extractJson(text))) {
    const r = judgeItem.safeParse(t);
    if (r.success && !(r.data.n in out)) out[r.data.n] = r.data;
  }
  return out;
}

export type SolverLetter = Letter | typeof NONE;

/** "3: B" lines (also "3. B", "3) B", "**3**: B") → letter by question number. */
export function parseSolverReply(text: string): Record<number, SolverLetter> {
  const out: Record<number, SolverLetter> = {};
  for (const line of text.split(/\r?\n/)) {
    const m = /^\W*(\d+)\W*[:.)-]\W*([A-E])\b/i.exec(line.trim());
    if (!m) continue;
    const n = Number(m[1]);
    if (!(n in out)) out[n] = m[2]!.toUpperCase() as SolverLetter;
  }
  if (!Object.keys(out).length) throw new ParseError(`no "n: letter" lines: ${text.slice(0, 80)}`);
  return out;
}
