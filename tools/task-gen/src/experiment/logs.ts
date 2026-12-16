// T6b: the experiment's data taken from the generation logs of the pool (`log/*.jsonl`) instead of a
// new run. Pure: the CLI reads the files, this turns their text into `ComboResult`s.
//
// A log belongs to the pool when an accepted attempt of it has an id that is in the pool. The
// pilots of 2026-11-17, the T6 runs (`-experiment-`), the ablation (`-shadow-`) and the mock runs
// (`-mock`) are left out whatever they hold.
//
// A rerun after exit code 3 replays the cache and writes its lines again, so a slot (level, lemma,
// variant) is read per "lineage": the chains of attempts that start with the same sentence are one
// lineage, and for the same attempt number the later record wins. A chain that starts with another
// sentence is another generation of the slot (an earlier pilot of the same lemma and variant); it
// stays, as its own slot with `#2`, `#3` ... after the key, so that no accepted task is lost.
import type { Cefr } from '@vocabx/core';
import type { AttemptRecord, ComboResult } from './run';

export interface LogFile {
  name: string;
  text: string;
}

export interface LogsResult {
  results: ComboResult[];
  /** Names of the logs taken, and why the others were not. */
  used: string[];
  skipped: { name: string; why: string }[];
  /** Attempt lines read and attempts kept after the duplicates were folded. */
  lines: number;
  attempts: number;
  /** Ids of accepted attempts found in the pool / of the pool's tasks left without an attempt. */
  poolFound: number;
  poolMissing: string[];
}

const EXCLUDED = /-experiment-|-shadow-|-mock/;
const PILOT_DAY = /^2026-11-17-/;

type Line = AttemptRecord & {
  type: 'attempt';
  level: Cefr;
  lemma: string;
  variant: number;
  pos?: string;
};

const parseLines = (text: string): Line[] =>
  text
    .split('\n')
    .filter((l) => l.trim())
    .flatMap((l) => {
      try {
        const o = JSON.parse(l) as { type?: string };
        return o.type === 'attempt' ? [o as Line] : [];
      } catch {
        return []; // a line cut by a stopped process
      }
    });

/** `wordIds`: the word id by lemma (the combination's `wordId`); missing lemmas get ''. */
export function resultsFromLogs(
  files: readonly LogFile[],
  poolIds: ReadonlySet<string>,
  wordIds: ReadonlyMap<string, string> = new Map(),
): LogsResult {
  const used: string[] = [];
  const skipped: LogsResult['skipped'] = [];
  const lineages = new Map<string, { sig: string | null; byAttempt: Map<number, Line> }[]>();
  let lines = 0;
  for (const f of [...files].sort((a, b) => (a.name < b.name ? -1 : 1))) {
    if (EXCLUDED.test(f.name) || PILOT_DAY.test(f.name)) {
      skipped.push({ name: f.name, why: 'pilot, experiment, ablation or mock' });
      continue;
    }
    const attempts = parseLines(f.text);
    if (!attempts.some((a) => a.accepted && a.id && poolIds.has(a.id))) {
      skipped.push({ name: f.name, why: 'no accepted task of the pool' });
      continue;
    }
    used.push(f.name);
    lines += attempts.length;
    const chains = new Map<string, Line[]>();
    for (const a of attempts) {
      const key = `${a.level}|${a.lemma}|${a.variant}`;
      const chain = chains.get(key) ?? [];
      chain.push(a);
      chains.set(key, chain);
    }
    for (const [key, chain] of chains) {
      const sig = chain.find((a) => a.attempt === 1)?.task?.sentence ?? null;
      const list = lineages.get(key) ?? [];
      let lineage = list.find((l) => l.sig === sig);
      if (!lineage) list.push((lineage = { sig, byAttempt: new Map() }));
      lineages.set(key, list);
      for (const a of chain) lineage.byAttempt.set(a.attempt, a);
    }
  }
  const results: ComboResult[] = [];
  let kept = 0;
  const found = new Set<string>();
  for (const [key, list] of lineages) {
    list.forEach((lineage, i) => {
      const attempts = [...lineage.byAttempt.values()]
        .sort((a, b) => a.attempt - b.attempt)
        .map((a): AttemptRecord => {
          const { type: _t, level: _l, lemma: _x, pos: _p, variant: _v, ...rest } = a;
          return rest;
        });
      kept += attempts.length;
      for (const a of attempts) if (a.accepted && a.id && poolIds.has(a.id)) found.add(a.id);
      const [level, lemma] = key.split('|') as [Cefr, string];
      results.push({
        key: i === 0 ? key : `${key}#${i + 1}`,
        wordId: wordIds.get(lemma) ?? '',
        lemma,
        level,
        cardLevel: level,
        attempts,
        accepted: attempts.some((a) => a.accepted),
      });
    });
  }
  const order = (r: ComboResult) => `${'ABC'.indexOf(r.level[0]!)}${r.level[1]}|${r.key}`;
  results.sort((a, b) => (order(a) < order(b) ? -1 : 1));
  return {
    results,
    used,
    skipped,
    lines,
    attempts: kept,
    poolFound: found.size,
    poolMissing: [...poolIds].filter((id) => !found.has(id)),
  };
}
