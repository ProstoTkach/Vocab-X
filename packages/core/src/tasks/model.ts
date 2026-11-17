// A gap task written by a language model: a sentence with one gap and four options (C1).
import { z } from 'zod';
import { baseNormalize, type LangCode } from '../language';
import type { Cefr, PartOfSpeech } from '../model';
import { hashString } from '../rng';
import { cefrSchema, posSchema } from '../schemas';

/** The gap as a task writes it. */
export const GAP = '___';

export interface GapTaskScores {
  c5a: number;
  c6: number;
  c7: number;
  /** Q = Σ wᵢcᵢ. */
  q: number;
}

export interface GapTaskMeta {
  /** Model ids: "gemini-2.5-flash", "llama-3.3-70b"… */
  generator: string;
  solver: string;
  judge: string;
  /** The attempt that was accepted (1 … K). */
  attempts: number;
  /** Day of generation, YYYY-MM-DD. */
  date: string;
}

export interface GapTask {
  /** Stable hash of (lemma, pos, sentence, answer): `taskId`. */
  id: string;
  lang: LangCode;
  lemma: string;
  pos: PartOfSpeech;
  /** The level the task was made for. */
  cefr: Cefr;
  /** With exactly one GAP. */
  sentence: string;
  /** The form in the gap ("achieved"). */
  answer: string;
  distractors: [string, string, string];
  /** The sentence translated, for the feedback after answering. */
  translation?: Partial<Record<LangCode, string>>;
  scores: GapTaskScores;
  meta: GapTaskMeta;
}

const lang = z.string().regex(/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/);
const option = z.string().trim().min(1).max(60);
const share = z.number().min(0).max(1);

/** What the generator returns for one lemma: the task without the fields the pipeline adds. */
export const generatedTaskSchema = z.object({
  lemma: z.string().trim().min(1).max(60),
  pos: posSchema,
  sentence: z.string().trim().min(1).max(400),
  answer: option,
  distractors: z.tuple([option, option, option]),
  translation: z.record(lang, z.string().trim().min(1).max(400)).optional(),
});
export type GeneratedTask = z.infer<typeof generatedTaskSchema>;

/** A task of the pool (`packages/content/src/tasks/<lang>/<cefr>.json`). */
export const gapTaskSchema = generatedTaskSchema.extend({
  id: z.string().min(1).max(40),
  lang,
  cefr: cefrSchema,
  scores: z.object({ c5a: share, c6: share, c7: share, q: share }),
  meta: z.object({
    generator: z.string().min(1).max(100),
    solver: z.string().min(1).max(100),
    judge: z.string().min(1).max(100),
    attempts: z.number().int().min(1).max(20),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  }),
});

export type StructureResult = { ok: true; task: GeneratedTask } | { ok: false; issues: string[] };

/** C1: the generator's JSON has the shape of a task. Issues name the path ("distractors.2: …"). */
export function checkStructure(json: unknown): StructureResult {
  const r = generatedTaskSchema.safeParse(json);
  if (r.success) return { ok: true, task: r.data };
  return {
    ok: false,
    issues: r.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`),
  };
}

/**
 * Stable id of a task: two 32-bit FNV-1a hashes of its normalized key (the second with a prefix),
 * so that ≈ 1 200 tasks have no realistic chance of a collision. The same task twice: the same id.
 */
export function taskId(t: Pick<GapTask, 'lemma' | 'pos' | 'sentence' | 'answer'>, lang = 'en') {
  const key = [t.lemma, t.pos, t.sentence, t.answer].map((s) => baseNormalize(s, lang)).join('\n');
  const hex = (n: number) => n.toString(16).padStart(8, '0');
  return `t${hex(hashString(key))}${hex(hashString(`#${key}`))}`;
}

/** The sentence with the answer put in the gap. */
export const fillGap = (sentence: string, answer: string) => sentence.replace(GAP, answer);
