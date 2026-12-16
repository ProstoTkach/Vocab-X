// T6b: a second look at the pool tasks the solver of the pool run (gpt-oss-20b, after the Groq daily
// quota of 120b ran out) did not check with the intended 120b model. The solver is asked as in the
// pipeline: Ns runs, batches, its own option order in every run, a task that failed once gets no
// further run. Kept apart from the pool (experiment/recheck.json): the pool changes only with
// `recheck --apply`, after the owner has seen the numbers.
import { type GapTask, seededRng } from '@vocabx/core';
import type { RoleClient } from '../client';
import { ParseError, parseSolverReply } from '../parse';
import { type QuestionItem, type Templates, solverPrompt } from '../prompts';
import { ProviderError } from '../providers/types';
import { chunks, lettered, shuffle } from '../pipeline';
import type { SolverRunRecord } from './run';

/** The model the pool was meant to be checked with. */
export const RECHECK_MODEL = 'openai/gpt-oss-120b';

export interface RecheckRecord {
  id: string;
  level: GapTask['cefr'];
  lemma: string;
  answer: string;
  /** `meta.solver` of the task in the pool. */
  was: string;
  runs: SolverRunRecord[];
}

export interface RecheckFile {
  updated: string;
  model: string;
  solverRuns: number;
  tokens: { in: number; out: number };
  /** By task id. */
  tasks: Record<string, RecheckRecord>;
}

/** Pool tasks that were not solved by the model. */
export const toRecheck = (pool: readonly GapTask[], model = RECHECK_MODEL) =>
  pool.filter((t) => t.meta.solver !== model);

const letterOf = (r: SolverRunRecord, answer: string) =>
  Object.keys(r.letters).find((l) => r.letters[l] === answer);

/** true: every run chose the key; false: some run did not; null: runs still missing. */
export function recheckVerdict(rec: RecheckRecord | undefined, solverRuns: number): boolean | null {
  const runs = rec?.runs ?? [];
  if (runs.some((r) => r.chose !== letterOf(r, rec!.answer))) return false;
  return runs.length >= solverRuns ? true : null;
}

export interface RecheckPass {
  asked: number;
  answered: number;
}

export async function recheckPass(
  tasks: readonly GapTask[],
  file: RecheckFile,
  deps: {
    client: RoleClient;
    templates: Templates;
    solverRuns: number;
    batch: number;
    save: (f: RecheckFile) => void;
  },
): Promise<RecheckPass> {
  const pass: RecheckPass = { asked: 0, answered: 0 };
  for (const t of tasks)
    file.tasks[t.id] ??= {
      id: t.id,
      level: t.cefr,
      lemma: t.lemma,
      answer: t.answer,
      was: t.meta.solver,
      runs: [],
    };
  for (let run = 1; run <= deps.solverRuns; run++) {
    // Tasks with the earlier runs all right and this one not yet made.
    const pending = tasks.filter((t) => {
      const rec = file.tasks[t.id]!;
      return rec.runs.length === run - 1 && recheckVerdict(rec, deps.solverRuns) !== false;
    });
    const order = shuffle(pending, seededRng(`recheck|solver|${run}`));
    for (const batch of chunks(order, deps.batch)) {
      const letters = batch.map((t) => lettered(t, `${t.id}|recheck|solver|${run}`));
      const items: QuestionItem[] = batch.map((t, i) => ({
        n: i + 1,
        cefr: t.cefr,
        sentence: t.sentence,
        options: letters[i]!,
      }));
      pass.asked += batch.length;
      let reply: Record<number, string> | null = null;
      try {
        const res = await deps.client.call(
          solverPrompt(deps.templates.solver, items),
          parseSolverReply,
          {
            items: batch.length,
            input: items,
          },
        );
        reply = res.value;
        file.tokens = { in: file.tokens.in + res.usage.in, out: file.tokens.out + res.usage.out };
      } catch (e) {
        if (!(e instanceof ParseError || e instanceof ProviderError)) throw e;
      }
      batch.forEach((t, i) => {
        const chose = reply?.[i + 1];
        // No readable answer is no evidence: the task is asked again on the next pass.
        if (!chose) return;
        pass.answered++;
        file.tasks[t.id]!.runs.push({ letters: letters[i]!, chose });
      });
      deps.save(file);
    }
  }
  return pass;
}

export interface RecheckSummary {
  total: number;
  passed: number;
  failed: number;
  /** Not decided (runs missing): ask again. */
  open: number;
}

export function recheckSummary(
  tasks: readonly GapTask[],
  file: RecheckFile,
  solverRuns: number,
): RecheckSummary {
  const s: RecheckSummary = { total: tasks.length, passed: 0, failed: 0, open: 0 };
  for (const t of tasks) {
    const v = recheckVerdict(file.tasks[t.id], solverRuns);
    if (v === true) s.passed++;
    else if (v === false) s.failed++;
    else s.open++;
  }
  return s;
}
