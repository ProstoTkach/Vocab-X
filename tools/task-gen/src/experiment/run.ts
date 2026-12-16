// T6: runs the pipeline on the experiment's combinations, one task a call, and keeps every
// attempt. Each combination is independent: its own pipeline call with an empty pool, so no
// combination sees another's sentences. Chunks of combinations run one after another and the
// results are handed out after each, so a stopped run keeps what it finished (a rerun replays the
// cache and goes on).
import type { Cefr, GapTask, Word } from '@vocabx/core';
import type { LogLine, Logger } from '../log';
import { type PipelineContext, type RunSummary, runPipeline } from '../pipeline';
import type { Combo } from './sample';

/** One option order and the letter a solver chose (null: no readable reply). */
export interface SolverRunRecord {
  letters: Record<string, string>;
  chose: string | null;
}

export interface JudgeRecord {
  letters: Record<string, string>;
  verdict: {
    options: Record<string, { fits: boolean; pos: string; same: string[] }>;
    grammar: number;
    levelOk: boolean;
    unsafe: boolean;
  };
}

type Tokens = { in: number; out: number };

/** An `attempt` line of the log (the fields the report reads). */
export interface AttemptRecord {
  attempt: number;
  accepted: boolean;
  failed: string[];
  early?: boolean;
  task: { sentence: string; answer: string; distractors: string[]; pos: string } | null;
  scores: { c5a: number; c6: number; c7: number; q: number };
  judge?: JudgeRecord;
  solver?: SolverRunRecord[];
  probe?: {
    judge?: JudgeRecord | null;
    solver: SolverRunRecord[];
    tokens: Partial<Record<string, Tokens>>;
  };
  /** Merged in from experiment/shadow.json by the report, when every run was answered. */
  shadow?: { solver: SolverRunRecord[]; tokens: Tokens; model?: string };
  tokens: Partial<Record<string, Tokens>>;
  models: Partial<Record<string, string>>;
  id?: string;
}

export interface ComboResult extends Combo {
  attempts: AttemptRecord[];
  /** Accepted at some attempt ≤ K. */
  accepted: boolean;
}

export interface ExperimentDeps {
  words: readonly Word[];
  /** The pipeline's context without the per-run parts. */
  base: Omit<PipelineContext, 'level' | 'log' | 'onAccepted' | 'variants' | 'probe'>;
  log: Logger;
  chunk: number;
  /** Called after every chunk with all results so far. */
  onChunk?: (results: ComboResult[], summaries: RunSummary[]) => void | Promise<void>;
}

/** Runs the combinations; returns one result each, in their order. */
export async function runExperiment(
  combos: readonly Combo[],
  deps: ExperimentDeps,
): Promise<{ results: ComboResult[]; summaries: RunSummary[] }> {
  const byId = new Map(deps.words.map((w) => [w.id, w]));
  const results: ComboResult[] = [];
  const summaries: RunSummary[] = [];
  for (let i = 0; i < combos.length; i += deps.chunk) {
    const chunk = combos.slice(i, i + deps.chunk);
    const done = new Map<string, AttemptRecord[]>(chunk.map((c) => [c.key, []]));
    for (const combo of chunk) {
      const word = byId.get(combo.wordId);
      if (!word) throw new Error(`no word ${combo.wordId}`);
      const level: Cefr = combo.level;
      const log: Logger = (line: LogLine) => {
        deps.log(line);
        if (line.type === 'attempt') {
          const { type: _t, level: _l, lemma: _x, pos: _p, variant: _v, ...rest } = line;
          done.get(combo.key)!.push(rest as unknown as AttemptRecord);
        }
      };
      // One combination a pipeline call: an empty pool, its own "write a different one" list.
      const summary = await runPipeline([word], [] as GapTask[], {
        ...deps.base,
        level,
        variants: 1,
        log,
        onAccepted: () => undefined,
        probe: { attempts: [1] },
      });
      summaries.push(summary);
    }
    for (const c of chunk) {
      const attempts = done.get(c.key)!;
      results.push({ ...c, attempts, accepted: attempts.some((a) => a.accepted) });
    }
    await deps.onChunk?.(results, summaries);
  }
  return { results, summaries };
}
