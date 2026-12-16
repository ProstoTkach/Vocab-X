// The behavioural validation of the generated tasks (docs/LLM_TASKS_PLAN.md, T5): from the five
// sums per task of the tab "Завдання", the item statistics, the retired ids and a Markdown report.
// Pure: `scripts/tasks-stats.ts` reads the tab and the pool and writes the files.
import {
  EMPTY_SUMS,
  itemStats,
  mergeSums,
  TASK_PARAMS,
  type Cefr,
  type GapTask,
  type ItemStats,
  type TaskSums,
} from '@vocabx/core';

const LEVELS: readonly Cefr[] = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'];

export interface TaskStatsRow {
  id: string;
  lemma: string;
  /** Null: the id is in the tab but not in the pool (a task removed since). */
  cefr: Cefr | null;
  stats: ItemStats;
}

export interface TaskStatsResult {
  rows: TaskStatsRow[];
  /** The retired ids: those of before and the newly retired ones, sorted. Never un-retired. */
  retired: string[];
  /** Retired by this run. */
  newlyRetired: string[];
  markdown: string;
}

const fmt = (v: number | null) => (v === null ? '—' : v.toFixed(2));

/**
 * Item statistics of every task with answers and the retire rule (n ≥ N_min and r_pb < 0.1 or
 * P_adj outside [0.2, 0.95]). A retired task is no longer served, so its sums stop growing and
 * it stays retired; the old list is kept as it is.
 */
export function taskStatsReport(
  sums: ReadonlyMap<string, TaskSums>,
  pool: readonly GapTask[],
  retiredBefore: readonly string[],
  day: string,
): TaskStatsResult {
  const byId = new Map(pool.map((t) => [t.id, t]));
  const rows: TaskStatsRow[] = [...sums]
    .filter(([, s]) => s.n > 0)
    .map(([id, s]) => {
      const t = byId.get(id);
      return { id, lemma: t?.lemma ?? '', cefr: t?.cefr ?? null, stats: itemStats(s) };
    })
    .sort((a, b) => {
      const la = a.cefr ? LEVELS.indexOf(a.cefr) : LEVELS.length;
      const lb = b.cefr ? LEVELS.indexOf(b.cefr) : LEVELS.length;
      return la - lb || b.stats.n - a.stats.n || (a.id < b.id ? -1 : 1);
    });
  const before = new Set(retiredBefore);
  const newlyRetired = rows
    .filter((r) => r.stats.retire && !before.has(r.id))
    .map((r) => r.id)
    .sort();
  const retired = [...new Set([...retiredBefore, ...newlyRetired])].sort();

  const { nMin, options, retire } = TASK_PARAMS;
  const out: string[] = [
    '# VocabX — item statistics of the generated tasks',
    '',
    `Built by \`pnpm tasks:stats\` on ${day} from the tab "Завдання" (five sums per task, ` +
      'docs/LLM_TASKS_PLAN.md, T5). P: share of right answers; P_adj = (P − g)/(1 − g), ' +
      `g = 1/${options}; r_pb: point-biserial correlation of right/wrong with the FSRS R ` +
      `predicted at answer time. Retire rule: n ≥ ${nMin} and (r_pb < ${retire.minRpb} or ` +
      `P_adj < ${retire.minPAdj} or P_adj > ${retire.maxPAdj}).`,
    '',
    `Tasks with answers: ${rows.length} of ${pool.length} in the pool; with n ≥ ${nMin}: ` +
      `${rows.filter((r) => r.stats.n >= nMin).length}. Retired: ${retired.length} ` +
      `(${newlyRetired.length} by this run).`,
    '',
    '## By level',
    '',
    'Pooled over the answers of the level (the sums added up), so P and r_pb are those of all its answers.',
    '',
    '| Level | Pool | With answers | n | n ≥ N_min | P | P_adj | r_pb | Retired |',
    '| ----- | ---- | ------------ | - | --------- | - | ----- | ---- | ------- |',
  ];
  for (const level of [...LEVELS, null]) {
    const of = rows.filter((r) => r.cefr === level);
    const inPool = pool.filter((t) => t.cefr === level).length;
    if (level === null && of.length === 0) continue;
    const total = of.reduce((s, r) => mergeSums(s, sums.get(r.id)!), EMPTY_SUMS);
    const st = itemStats(total, { nMin: Infinity });
    const ret = of.filter((r) => retired.includes(r.id)).length;
    out.push(
      `| ${level ?? 'not in pool'} | ${inPool} | ${of.length} | ${total.n} | ` +
        `${of.filter((r) => r.stats.n >= nMin).length} | ${fmt(st.p)} | ${fmt(st.pAdj)} | ` +
        `${fmt(st.rpb)} | ${ret} |`,
    );
  }
  out.push(
    '',
    '## By task',
    '',
    '| Task | Word | Level | n | P | P_adj | r_pb | Retire |',
    '| ---- | ---- | ----- | - | - | ----- | ---- | ------ |',
  );
  for (const r of rows) {
    const s = r.stats;
    const mark = s.retire ? s.reasons.join(', ') : s.n < nMin ? `n < ${nMin}` : '';
    out.push(
      `| \`${r.id}\` | ${r.lemma || '—'} | ${r.cefr ?? '—'} | ${s.n} | ${fmt(s.p)} | ` +
        `${fmt(s.pAdj)} | ${fmt(s.rpb)} | ${mark} |`,
    );
  }
  if (rows.length === 0) out.push('| — | — | — | 0 | — | — | — | |');
  return { rows, retired, newlyRetired, markdown: out.join('\n') + '\n' };
}
