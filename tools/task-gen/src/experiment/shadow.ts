// T6 ablation: a second solver, of the generator's family, asked the very questions the
// cross-family solver got on attempt 1 (the same option letters, recorded in the results). Kept
// apart from the run (experiment/shadow.json) so that a slow or busy model does not hold up the
// pipeline; a question with no readable answer is asked again on the next pass.
import type { RoleClient } from '../client';
import { ParseError, parseSolverReply } from '../parse';
import { type Templates, solverPrompt } from '../prompts';
import { ProviderError } from '../providers/types';
import { solverRunsOf } from './report';
import type { ComboResult, SolverRunRecord } from './run';

export interface ShadowRecord {
  solver: (SolverRunRecord | null)[];
  tokens: { in: number; out: number };
  model?: string;
}

/** By combination key. */
export type ShadowFile = Record<string, ShadowRecord>;

export interface ShadowPass {
  asked: number;
  answered: number;
}

/** Asks what is missing; calls `save` every `every` questions and at the end. */
export async function shadowPass(
  results: readonly ComboResult[],
  shadow: ShadowFile,
  deps: {
    client: RoleClient;
    templates: Templates;
    solverRuns: number;
    every?: number;
    save: (s: ShadowFile) => void;
  },
): Promise<ShadowPass> {
  const pass: ShadowPass = { asked: 0, answered: 0 };
  for (const r of results) {
    const a = r.attempts[0];
    if (!a?.task) continue;
    const runs = solverRunsOf(a);
    const rec = (shadow[r.key] ??= { solver: [], tokens: { in: 0, out: 0 } });
    for (let i = 0; i < deps.solverRuns; i++) {
      if (rec.solver[i]?.chose) continue;
      const letters = runs[i]?.letters;
      if (!letters) continue;
      const items = [{ n: 1, cefr: r.level, sentence: a.task.sentence, options: letters }];
      pass.asked++;
      let chose: string | null = null;
      try {
        const res = await deps.client.call(
          solverPrompt(deps.templates.solver, items as Parameters<typeof solverPrompt>[1]),
          parseSolverReply,
          { items: 1, input: items },
        );
        chose = res.value[1] ?? null;
        rec.tokens = { in: rec.tokens.in + res.usage.in, out: rec.tokens.out + res.usage.out };
        rec.model = res.model;
      } catch (e) {
        if (!(e instanceof ParseError || e instanceof ProviderError)) throw e;
      }
      if (chose) pass.answered++;
      rec.solver[i] = { letters, chose };
      if (pass.asked % (deps.every ?? 10) === 0) deps.save(shadow);
    }
  }
  deps.save(shadow);
  return pass;
}

/** The results with each combination's shadow runs, where all Ns of them were answered. */
export function withShadow(
  results: readonly ComboResult[],
  shadow: ShadowFile,
  solverRuns: number,
): ComboResult[] {
  return results.map((r) => {
    const s = shadow[r.key];
    const first = r.attempts[0];
    const runs = s?.solver.slice(0, solverRuns) ?? [];
    if (!first || runs.length < solverRuns || runs.some((x) => !x?.chose)) return r;
    const solver = runs as SolverRunRecord[];
    return {
      ...r,
      attempts: [
        {
          ...first,
          shadow: { solver, tokens: s!.tokens, ...(s!.model ? { model: s!.model } : {}) },
        },
        ...r.attempts.slice(1),
      ],
    };
  });
}
