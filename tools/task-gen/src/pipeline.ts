// The generation pipeline (docs/LLM_TASKS_PLAN.md, "T2 design"): slots of (lemma, variant), waves
// of attempts with feedback, the cheap checks first, then the judge and the solver.
import {
  type Cefr,
  type Clock,
  type DistractorScore,
  type GapTask,
  type GeneratedTask,
  type LevelScore,
  type Lexicon,
  type Rng,
  type TaskAdapter,
  type Word,
  READING_LEVELS,
  TASK_PARAMS,
  accept,
  baseNormalize,
  blockedWords,
  checkStructure,
  checkTarget,
  distractorScore,
  fillGap,
  levelScore,
  qualityScore,
  seededRng,
  taskId,
} from '@vocabx/core';
import type { RoleClient } from './client';
import { ProviderError } from './providers/types';
import type { Config, Role } from './config';
import { dayIn } from './limiter';
import type { Logger } from './log';
import {
  type JudgeVerdict,
  ParseError,
  type SolverLetter,
  parseGeneratorReply,
  parseJudgeReply,
  parseSolverReply,
} from './parse';
import {
  type FeedbackText,
  type GeneratorItem,
  LETTERS,
  type Letter,
  type QuestionItem,
  type Templates,
  feedbackLines,
  generatorPrompt,
  judgePrompt,
  solverPrompt,
} from './prompts';

export interface PipelineContext {
  level: Cefr;
  adapter: TaskAdapter;
  lexicon: Lexicon;
  /** From `translationIndex` over the built-in decks. */
  translations: ReadonlyMap<string, ReadonlySet<string>>;
  blocklist: readonly string[];
  templates: Templates;
  feedback: FeedbackText;
  clients: Record<Role, RoleClient>;
  batch: Config['batch'];
  variants: number;
  solverRuns: number;
  maxAttempts?: number;
  qMin?: number;
  clock: Clock;
  log: Logger;
  /** Called with the tasks accepted in a wave (the CLI writes the pool). */
  onAccepted: (tasks: GapTask[]) => void | Promise<void>;
  /**
   * T6 experiment: on these attempts every written task also gets the judge and the Ns solver
   * runs it did not get on the normal path (logged as `probe`), so that each has a C4 verdict.
   * The probe never decides: acceptance and feedback stay the normal path's.
   */
  probe?: { attempts: readonly number[] };
}

interface Slot {
  word: Word;
  variant: number;
  attempt: number;
  feedback: string[];
}

type Tokens = { in: number; out: number };

interface Work {
  slot: Slot;
  seed: string;
  task?: GeneratedTask;
  failed: string[];
  /** Specifics for the feedback: the blocked words, the distractors that fit. */
  notes: string[];
  c5a?: LevelScore;
  c6det?: DistractorScore;
  c6?: number;
  c7?: number;
  judge?: { letters: Record<Letter, string>; verdict: JudgeVerdict };
  solver: { letters: Record<Letter, string>; chose: SolverLetter | null }[];
  tokens: Partial<Record<Role, Tokens>>;
  latencyMs: Partial<Record<Role, number>>;
  models: Partial<Record<Role, string>>;
  /** Q could not reach Q_min whatever the judge said: the models were not asked. */
  early?: boolean;
  /** T6: the verdicts the normal path did not ask for. */
  probe?: {
    /** Null: the judge was asked and gave no readable verdict. */
    judge?: { letters: Record<Letter, string>; verdict: JudgeVerdict } | null;
    solver: SolverRun[];
    tokens: Partial<Record<Role, Tokens>>;
  };
}

type SolverRun = { letters: Record<Letter, string>; chose: SolverLetter | null };

/** Calls of the experiment, kept apart from the pipeline's own. */
export interface ExtraCalls {
  live: number;
  cached: number;
  tokensIn: number;
  tokensOut: number;
}

export interface RunSummary {
  lemmas: number;
  slots: number;
  accepted: number;
  fallback: number;
  /** Accepted slots by the attempt that was accepted (index 0 = attempt 1). */
  acceptedAt: number[];
  /** Attempts in all (the generator's tasks written). */
  attempts: number;
  /** How often each criterion failed, over all attempts. */
  failures: Record<string, number>;
  calls: Record<Role, { live: number; cached: number; tokensIn: number; tokensOut: number }>;
  /** T6 only: the probe's judge and solver calls. */
  extra?: { judge: ExtraCalls; solver: ExtraCalls };
}

export const shuffle = <T>(list: readonly T[], rng: Rng): T[] => {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
};

export const chunks = <T>(list: readonly T[], size: number): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
};

const round3 = (x: number) => Math.round(x * 1000) / 1000;

/** The four options of a task in a seeded order, as letters A–D. */
export function lettered(
  task: Pick<GeneratedTask, 'answer' | 'distractors'>,
  seed: string,
): Record<Letter, string> {
  const order = shuffle([task.answer, ...task.distractors], seededRng(seed));
  return Object.fromEntries(LETTERS.map((l, i) => [l, order[i]!])) as Record<Letter, string>;
}

const letterOf = (letters: Record<Letter, string>, text: string) =>
  LETTERS.find((l) => letters[l] === text)!;

/** The soft scores that pulled Q down, for the feedback. */
const lowParts = (w: Work, qMin: number) =>
  (['c5a', 'c6', 'c7'] as const).filter((k) => {
    const v = k === 'c5a' ? w.c5a?.score : k === 'c6' ? w.c6 : w.c7;
    return v !== undefined && v < qMin;
  });

export async function runPipeline(
  words: readonly Word[],
  existing: readonly GapTask[],
  ctx: PipelineContext,
): Promise<RunSummary> {
  const K = ctx.maxAttempts ?? TASK_PARAMS.maxAttempts;
  const qMin = ctx.qMin ?? TASK_PARAMS.qMin;
  const norm = (s: string) => baseNormalize(s, 'en');
  const ids = new Set(existing.map((t) => t.id));
  const count = new Map<string, number>();
  const avoid = new Map<string, string[]>();
  for (const t of existing) {
    count.set(norm(t.lemma), (count.get(norm(t.lemma)) ?? 0) + 1);
    avoid.set(norm(t.lemma), [...(avoid.get(norm(t.lemma)) ?? []), fillGap(t.sentence, t.answer)]);
  }
  const summary: RunSummary = {
    lemmas: words.length,
    slots: 0,
    accepted: 0,
    fallback: 0,
    acceptedAt: Array.from({ length: K }, () => 0),
    attempts: 0,
    failures: {},
    calls: {
      generator: { live: 0, cached: 0, tokensIn: 0, tokensOut: 0 },
      judge: { live: 0, cached: 0, tokensIn: 0, tokensOut: 0 },
      solver: { live: 0, cached: 0, tokensIn: 0, tokensOut: 0 },
    },
  };
  const { minWords } = TASK_PARAMS;
  const maxWords = READING_LEVELS[ctx.level].longestSentence;

  /** One model call; its tokens and latency are shared evenly by the items. */
  async function call<T>(
    role: Role,
    prompt: { system: string; user: string },
    parse: (text: string) => T,
    batch: readonly Work[],
    input: unknown,
  ): Promise<T | null> {
    try {
      const r = await ctx.clients[role].call(prompt, parse, { items: batch.length, input });
      const s = summary.calls[role];
      if (r.cached) s.cached++;
      else s.live++;
      s.tokensIn += r.usage.in;
      s.tokensOut += r.usage.out;
      for (const w of batch) {
        const t = w.tokens[role] ?? { in: 0, out: 0 };
        w.tokens[role] = {
          in: t.in + r.usage.in / batch.length,
          out: t.out + r.usage.out / batch.length,
        };
        w.latencyMs[role] = (w.latencyMs[role] ?? 0) + r.latencyMs / batch.length;
        w.models[role] = r.model;
      }
      return r.value;
    } catch (e) {
      if (e instanceof ParseError) return null;
      throw e;
    }
  }

  /**
   * A T6 probe call (one question), counted apart from the pipeline's own. A provider error
   * reads as no reply rather than stopping the run; a daily quota (thrown by the client as
   * QuotaExhausted) still stops it.
   */
  async function probeCall<T>(
    role: 'judge' | 'solver',
    prompt: { system: string; user: string },
    parse: (text: string) => T,
    w: Work,
    input: unknown,
  ): Promise<T | null> {
    summary.extra ??= {
      judge: { live: 0, cached: 0, tokensIn: 0, tokensOut: 0 },
      solver: { live: 0, cached: 0, tokensIn: 0, tokensOut: 0 },
    };
    const books = summary.extra[role];
    try {
      const r = await ctx.clients[role].call(prompt, parse, { items: 1, input });
      if (r.cached) books.cached++;
      else books.live++;
      books.tokensIn += r.usage.in;
      books.tokensOut += r.usage.out;
      const p = (w.probe ??= { solver: [], tokens: {} });
      const t = p.tokens[role] ?? { in: 0, out: 0 };
      p.tokens[role] = { in: t.in + r.usage.in, out: t.out + r.usage.out };
      w.models[role] ??= r.model;
      return r.value;
    } catch (e) {
      if (e instanceof ParseError || e instanceof ProviderError) return null;
      throw e;
    }
  }

  async function generate(slots: readonly Slot[]): Promise<Work[]> {
    const works: Work[] = [];
    for (const batch of chunks(slots, ctx.batch.generator)) {
      const items: GeneratorItem[] = batch.map((s, i) => ({
        id: String(i + 1),
        lemma: s.word.lemma,
        pos: s.word.pos ?? 'other',
        cefr: ctx.level,
        meaning: s.word.translations.uk ?? [],
        minWords,
        maxWords,
        avoid: [...s.word.examples.map((e) => e.text), ...(avoid.get(norm(s.word.lemma)) ?? [])],
        ...(s.feedback.length ? { feedback: s.feedback } : {}),
      }));
      const batchWorks = batch.map((slot): Work => ({
        slot,
        seed: `${ctx.level}|${slot.word.lemma}|v${slot.variant}|a${slot.attempt}`,
        failed: [],
        notes: [],
        solver: [],
        tokens: {},
        latencyMs: {},
        models: {},
      }));
      const reply = await call(
        'generator',
        generatorPrompt(ctx.templates.generator, items),
        parseGeneratorReply,
        batchWorks,
        items,
      );
      batchWorks.forEach((w, i) => {
        const raw = reply?.[items[i]!.id];
        const s = raw === undefined ? null : checkStructure(raw);
        if (!s?.ok) {
          w.failed.push('structure');
          return;
        }
        w.task = s.task;
        localChecks(w);
      });
      works.push(...batchWorks);
    }
    return works;
  }

  /** C1 identity, C2, C3 (list), C5a, C6 (rank, translation), the duplicate check. */
  function localChecks(w: Work) {
    const task = w.task!;
    const word = w.slot.word;
    if (norm(task.lemma) !== norm(word.lemma)) w.failed.push('lemmaMismatch');
    if (word.pos && task.pos !== word.pos) w.failed.push('posMismatch');
    const text = {
      lemma: word.lemma,
      sentence: task.sentence,
      answer: task.answer,
      distractors: task.distractors,
    };
    w.failed.push(...checkTarget(text, word, ctx.adapter));
    const blocked = blockedWords(text, ctx.blocklist, ctx.adapter);
    if (blocked.length) {
      w.failed.push('blocked');
      w.notes.push(`Not allowed: ${blocked.join(', ')}. Do not use these words or their forms.`);
    }
    if (ids.has(taskId({ ...text, pos: word.pos ?? task.pos }))) w.failed.push('duplicate');
    w.c5a = levelScore(
      { ...text, cefr: ctx.level },
      { adapter: ctx.adapter, lexicon: ctx.lexicon },
    );
    w.c6det = distractorScore(text, {
      adapter: ctx.adapter,
      lexicon: ctx.lexicon,
      translations: ctx.translations,
    });
    if (
      !w.failed.length &&
      qualityScore({ c5a: w.c5a.score, c6: w.c6det.score, c7: 1 }) < qMin - 1e-9
    ) {
      w.early = true;
      w.c6 = w.c6det.score;
    }
  }

  const question = (w: Work, n: number, letters: Record<Letter, string>): QuestionItem => ({
    n,
    cefr: ctx.level,
    sentence: w.task!.sentence,
    options: letters,
  });

  async function judge(works: readonly Work[], waveSeed: string) {
    const order = shuffle(works, seededRng(`${waveSeed}|judge`));
    for (const batch of chunks(order, ctx.batch.judge)) {
      const letters = batch.map((w) => lettered(w.task!, `${w.seed}|judge`));
      const items = batch.map((w, i) => question(w, i + 1, letters[i]!));
      const reply = await call(
        'judge',
        judgePrompt(ctx.templates.judge, items),
        parseJudgeReply,
        batch,
        items,
      );
      batch.forEach((w, i) => {
        const verdict = reply?.[i + 1];
        if (!verdict) {
          w.failed.push('judgeError');
          return;
        }
        const l = letters[i]!;
        w.judge = { letters: l, verdict };
        const task = w.task!;
        const a = letterOf(l, task.answer);
        const opt = verdict.options;
        if (verdict.unsafe) w.failed.push('unsafe');
        if (!opt[a].fits) w.failed.push('answerUnfit');
        const fitting = task.distractors.filter((d) => opt[letterOf(l, d)].fits);
        if (fitting.length) {
          w.failed.push('distractorFits');
          w.notes.push(`These distractors fit the gap and must go: ${fitting.join(', ')}.`);
        }
        const pos = w.slot.word.pos ?? task.pos;
        const good = task.distractors.filter((d, k) => {
          const x = letterOf(l, d);
          const det = w.c6det!.distractors[k]!;
          const synonym = opt[a].same.includes(x) || opt[x].same.includes(a);
          return det.rankOk && det.levelOk && !det.synonym && !synonym && opt[x].pos === pos;
        }).length;
        w.c6 = good / task.distractors.length;
        w.c7 = verdict.grammar;
      });
    }
  }

  async function solve(works: readonly Work[], waveSeed: string) {
    let pending = [...works];
    for (let run = 1; run <= ctx.solverRuns && pending.length; run++) {
      const order = shuffle(pending, seededRng(`${waveSeed}|solver|${run}`));
      for (const batch of chunks(order, ctx.batch.solver)) {
        const letters = batch.map((w) => lettered(w.task!, `${w.seed}|solver|${run}`));
        const items = batch.map((w, i) => question(w, i + 1, letters[i]!));
        const reply = await call(
          'solver',
          solverPrompt(ctx.templates.solver, items),
          parseSolverReply,
          batch,
          items,
        );
        batch.forEach((w, i) => {
          const chose = reply?.[i + 1] ?? null;
          w.solver.push({ letters: letters[i]!, chose });
          if (chose === null) w.failed.push('solverError');
          else if (chose !== letterOf(letters[i]!, w.task!.answer)) w.failed.push('solverWrong');
        });
      }
      // A task the solver got wrong once has failed C4: no second run for it.
      pending = pending.filter((w) => !w.failed.length);
    }
  }

  /**
   * T6: the judge for the tasks the normal path did not judge and the solver runs it did not
   * make. The seeds are the normal path's, so a probe question equal to a normal one comes from
   * the cache, and the option orders are the ones a second solver can be asked later.
   */
  async function probe(works: readonly Work[]) {
    for (const w of works) w.probe ??= { solver: [], tokens: {} };
    for (const w of works.filter((x) => !x.judge)) {
      const letters = lettered(w.task!, `${w.seed}|judge`);
      const items = [question(w, 1, letters)];
      const prompt = judgePrompt(ctx.templates.judge, items);
      const reply = await probeCall('judge', prompt, parseJudgeReply, w, items);
      w.probe!.judge = reply?.[1] ? { letters, verdict: reply[1] } : null;
    }
    for (let run = 1; run <= ctx.solverRuns; run++)
      for (const w of works) {
        if (w.solver.length + w.probe!.solver.length >= run) continue;
        const letters = lettered(w.task!, `${w.seed}|solver|${run}`);
        const items = [question(w, 1, letters)];
        const prompt = solverPrompt(ctx.templates.solver, items);
        const reply = await probeCall('solver', prompt, parseSolverReply, w, items);
        w.probe!.solver.push({ letters, chose: reply?.[1] ?? null });
      }
  }

  function finish(w: Work): {
    accepted: GapTask | null;
    failed: string[];
    low: string[];
    notes: string[];
  } {
    const scores = { c5a: w.c5a?.score ?? 0, c6: w.c6 ?? 0, c7: w.c7 ?? 0 };
    const failed = [...new Set(w.failed)];
    const v = accept(failed, scores, { qMin });
    // An early stop is low quality whatever the judge might have said (Q < Q_min even with C7 = 1).
    const lowQuality = v.lowQuality || (w.early === true && !failed.length);
    const accepted = v.accepted && !w.early;
    const all = lowQuality ? [...failed, 'lowQuality'] : failed;
    const low = lowQuality ? lowParts(w, qMin) : [];
    const task = w.task;
    const word = w.slot.word;
    let gap: GapTask | null = null;
    if (accepted && task) {
      const pos = word.pos ?? task.pos;
      gap = {
        id: taskId({ lemma: word.lemma, pos, sentence: task.sentence, answer: task.answer }),
        lang: 'en',
        lemma: word.lemma,
        pos,
        cefr: ctx.level,
        sentence: task.sentence,
        answer: task.answer,
        distractors: task.distractors,
        ...(task.translation ? { translation: task.translation } : {}),
        scores: {
          c5a: round3(scores.c5a),
          c6: round3(scores.c6),
          c7: round3(scores.c7),
          q: round3(v.q),
        },
        meta: {
          generator: w.models.generator ?? ctx.clients.generator.model,
          solver: w.models.solver ?? ctx.clients.solver.model,
          judge: w.models.judge ?? ctx.clients.judge.model,
          attempts: w.slot.attempt,
          date: dayIn(ctx.clock.now(), 'UTC'),
        },
      };
    }
    const r = (t: Tokens | undefined) => t && { in: Math.round(t.in), out: Math.round(t.out) };
    ctx.log({
      type: 'attempt',
      level: ctx.level,
      lemma: word.lemma,
      pos: word.pos,
      variant: w.slot.variant,
      attempt: w.slot.attempt,
      accepted,
      failed: all,
      ...(low.length ? { low } : {}),
      task: task ?? null,
      scores: { ...scores, q: round3(qualityScore(scores)) },
      ...(w.c5a
        ? { c5a: { share: round3(w.c5a.share), words: w.c5a.words, maxWords: w.c5a.maxWords } }
        : {}),
      ...(w.c6det
        ? {
            c6: w.c6det.distractors.map((d) => ({
              text: d.text,
              rank: d.rank,
              logRatio: Number.isFinite(d.logRatio) ? round3(d.logRatio) : null,
              rankOk: d.rankOk,
              levelOk: d.levelOk,
              synonym: d.synonym,
            })),
            answerRank: w.c6det.answerRank,
          }
        : {}),
      ...(w.early ? { early: true } : {}),
      ...(w.judge ? { judge: w.judge } : {}),
      ...(w.solver.length ? { solver: w.solver } : {}),
      ...(w.probe
        ? {
            probe: {
              ...(w.probe.judge !== undefined ? { judge: w.probe.judge } : {}),
              solver: w.probe.solver,
              tokens: Object.fromEntries(Object.entries(w.probe.tokens).map(([k, t]) => [k, r(t)])),
            },
          }
        : {}),
      tokens: Object.fromEntries(Object.entries(w.tokens).map(([k, t]) => [k, r(t)])),
      latencyMs: Object.fromEntries(
        Object.entries(w.latencyMs).map(([k, ms]) => [k, Math.round(ms)]),
      ),
      models: w.models,
      ...(gap ? { id: gap.id } : {}),
    });
    for (const f of all) summary.failures[f] = (summary.failures[f] ?? 0) + 1;
    return { accepted: gap, failed: all, low, notes: w.notes };
  }

  const initial = new Map(words.map((w) => [w.id, count.get(norm(w.lemma)) ?? 0]));
  const rounds = Math.max(0, ...words.map((w) => ctx.variants - initial.get(w.id)!));
  for (let round = 1; round <= rounds; round++) {
    let slots: Slot[] = words
      .filter((w) => ctx.variants - initial.get(w.id)! >= round)
      .map((word) => ({ word, variant: initial.get(word.id)! + round, attempt: 1, feedback: [] }));
    summary.slots += slots.length;
    for (let attempt = 1; attempt <= K && slots.length; attempt++) {
      const waveSeed = `${ctx.level}|r${round}|a${attempt}`;
      const works = await generate(slots);
      summary.attempts += works.length;
      await judge(
        works.filter((w) => !w.failed.length && !w.early),
        waveSeed,
      );
      await solve(
        works.filter(
          (w) =>
            !w.failed.length &&
            !w.early &&
            accept([], { c5a: w.c5a!.score, c6: w.c6!, c7: w.c7! }, { qMin }).accepted,
        ),
        waveSeed,
      );
      if (ctx.probe?.attempts.includes(attempt)) await probe(works.filter((w) => w.task));
      const next: Slot[] = [];
      const accepted: GapTask[] = [];
      for (const w of works) {
        const r = finish(w);
        if (r.accepted) {
          accepted.push(r.accepted);
          ids.add(r.accepted.id);
          const key = norm(r.accepted.lemma);
          avoid.set(key, [
            ...(avoid.get(key) ?? []),
            fillGap(r.accepted.sentence, r.accepted.answer),
          ]);
          summary.accepted++;
          summary.acceptedAt[attempt - 1]!++;
        } else if (attempt < K) {
          next.push({
            ...w.slot,
            attempt: attempt + 1,
            feedback: [
              ...feedbackLines(r.failed, r.low, ctx.feedback),
              ...r.notes,
              ...(w.task
                ? [`The rejected sentence was: "${w.task.sentence}". Write a different one.`]
                : []),
            ],
          });
        } else {
          summary.fallback++;
          ctx.log({
            type: 'fallback',
            level: ctx.level,
            lemma: w.slot.word.lemma,
            variant: w.slot.variant,
            failed: r.failed,
          });
        }
      }
      if (accepted.length) await ctx.onAccepted(accepted);
      slots = next;
    }
  }
  return summary;
}
