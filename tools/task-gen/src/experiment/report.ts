// T6: the thesis report, docs/TASKS_EXPERIMENT.md, from the experiment's results, the experts'
// ratings and the offline C5b study. Pure: the CLI reads the files and writes the Markdown.
import { CEFR_LEVELS, expectedAttempts, pFail } from '@vocabx/core';
import {
  type C5bItem,
  type C5bRating,
  type TaskItem,
  type TaskRating,
  type Verdict,
  attemptOf,
} from './experts';
import type { ProfileParams, ProfileRow } from './c5b';
import type { AttemptRecord, ComboResult, JudgeRecord, SolverRunRecord } from './run';
import { type Confusion, cohenKappa, confusion, detection, kappaWord, wilson } from './stats';

/** The article's assumption about the first-attempt pass rate. */
export const PI_ARTICLE = 0.6;

export interface Price {
  /** USD per 1M tokens. */
  in: number;
  out: number;
}

/** One pool task looked at again by the 120b solver (`recheck`). */
export interface RecheckRow {
  level: string;
  /** `meta.solver` of the task in the pool. */
  was: string;
  /** true: passed, false: failed, null: not decided yet. */
  verdict: boolean | null;
}

export interface ReportInput {
  /** `run`: the T6 combinations, one task a call; `logs`: the generation logs of the pool. */
  source?: 'run' | 'logs';
  /** For `logs`: what was read. */
  logs?: { files: number; lines: number; attempts: number; poolTasks: number; poolFound: number };
  /** The recheck of the tasks the pool's solver was not the 120b model (null: not run). */
  recheck?: { model: string; solverRuns: number; rows: readonly RecheckRow[] } | null;
  date: string;
  size: number;
  /** K and Ns of the run. */
  maxAttempts: number;
  solverRuns: number;
  models: { generator: string; judge: string; solver: string; shadow: string | null };
  results: readonly ComboResult[];
  items: readonly TaskItem[] | null;
  /** By expert name. */
  ratings: Readonly<Record<string, readonly TaskRating[]>>;
  c5b: {
    rows: readonly ProfileRow[];
    params: ProfileParams;
    theta: number;
    items: readonly C5bItem[] | null;
    ratings: Readonly<Record<string, readonly C5bRating[]>>;
    /** pickTask's best set and served index of each C5b item. */
    picks: ReadonlyMap<string, { best: number[]; served: number }>;
  };
  /** By model id (a reported model counts by the longest id it starts with); null: no paid tier. */
  prices: Readonly<Record<string, Price | null>>;
  pricesNote: string;
  /** Tasks in the app's pool, for the cost of the whole pool. */
  poolSize: number;
}

const pct = (x: number | null | undefined, digits = 1) =>
  x === null || x === undefined || Number.isNaN(x) ? '—' : `${(x * 100).toFixed(digits)}%`;
const fix = (x: number | null | undefined, digits = 2) =>
  x === null || x === undefined || Number.isNaN(x) ? '—' : x.toFixed(digits);
const ci = ([lo, hi]: [number, number]) => `${pct(lo)}–${pct(hi)}`;
const usd = (x: number | null) => (x === null ? '—' : `$${x < 0.01 ? x.toFixed(4) : x.toFixed(2)}`);
const table = (head: readonly string[], rows: readonly (readonly string[])[]) =>
  [
    `| ${head.join(' | ')} |`,
    `| ${head.map(() => '---').join(' | ')} |`,
    ...rows.map((r) => `| ${r.join(' | ')} |`),
  ].join('\n');

// --- The verdicts of a task, from its attempt record --------------------------------------------

const letterOf = (letters: Record<string, string>, text: string) =>
  Object.keys(letters).find((l) => letters[l] === text);

export const judgeOf = (a: AttemptRecord): JudgeRecord | null => a.judge ?? a.probe?.judge ?? null;

/** The judge's half of C4: the answer fits, no distractor does. Null: no verdict. */
export function judgeOk(a: AttemptRecord): boolean | null {
  const j = judgeOf(a);
  if (!j || !a.task) return null;
  const fits = (text: string) => j.verdict.options[letterOf(j.letters, text) ?? '']?.fits === true;
  return fits(a.task.answer) && !a.task.distractors.some(fits);
}

const runsOk = (runs: readonly SolverRunRecord[], answer: string, ns: number): boolean | null => {
  if (runs.length < ns)
    return runs.some((r) => r.chose !== letterOf(r.letters, answer)) ? false : null;
  return runs
    .slice(0, ns)
    .every((r) => r.chose !== null && r.chose === letterOf(r.letters, answer));
};

export const solverRunsOf = (a: AttemptRecord) => [...(a.solver ?? []), ...(a.probe?.solver ?? [])];

/** The solver's half of C4 (every one of Ns runs picks the answer). Null: not asked. */
export const solverOk = (a: AttemptRecord, ns: number) =>
  a.task ? runsOk(solverRunsOf(a), a.task.answer, ns) : null;

export const shadowOk = (a: AttemptRecord, ns: number) =>
  a.task && a.shadow ? runsOk(a.shadow.solver, a.task.answer, ns) : null;

const and = (x: boolean | null, y: boolean | null) =>
  x === false || y === false ? false : x === null || y === null ? null : true;

// --- π, P_fail, E[N] -------------------------------------------------------------------------------

interface Attempts {
  combos: number;
  firstPass: number;
  fallback: number;
  attempts: number;
  accepted: number;
  /** Reached and passed at attempt k (index 0 = attempt 1). */
  reached: number[];
  passed: number[];
}

function attemptStats(results: readonly ComboResult[], k: number): Attempts {
  const s: Attempts = {
    combos: results.length,
    firstPass: 0,
    fallback: 0,
    attempts: 0,
    accepted: 0,
    reached: Array.from({ length: k }, () => 0),
    passed: Array.from({ length: k }, () => 0),
  };
  for (const r of results) {
    s.attempts += r.attempts.length;
    r.attempts.forEach((a, i) => {
      if (i < k) {
        s.reached[i]!++;
        if (a.accepted) s.passed[i]!++;
      }
    });
    if (r.attempts[0]?.accepted) s.firstPass++;
    if (r.accepted) s.accepted++;
    else s.fallback++;
  }
  return s;
}

function attemptRow(label: string, s: Attempts, k: number): string[] {
  const pi1 = s.combos ? s.firstPass / s.combos : 0;
  const piPooled = s.attempts ? s.accepted / s.attempts : 0;
  const pf = s.combos ? s.fallback / s.combos : 0;
  const en = s.combos ? s.attempts / s.combos : 0;
  return [
    label,
    String(s.combos),
    `${pct(pi1)} (${ci(wilson(s.firstPass, s.combos))})`,
    pct(piPooled),
    `${pct(pf)} (${ci(wilson(s.fallback, s.combos))})`,
    pct(pFail(piPooled, k)),
    fix(en),
    fix(expectedAttempts(piPooled, k)),
  ];
}

// --- Experts --------------------------------------------------------------------------------------

type Gold = { item: TaskItem; verdict: Verdict; levelOk: boolean; grammarOk: boolean };

/** The items all experts rated, with the label they agree on (verdict); disagreements left out. */
function goldOf(
  items: readonly TaskItem[],
  ratings: Readonly<Record<string, readonly TaskRating[]>>,
) {
  const experts = Object.keys(ratings).sort();
  const by = experts.map((e) => new Map(ratings[e]!.map((r) => [r.item, r])));
  const both: { item: TaskItem; rs: TaskRating[] }[] = [];
  for (const item of items) {
    const rs = by.map((m) => m.get(item.item));
    if (rs.every((r) => r)) both.push({ item, rs: rs as TaskRating[] });
  }
  const gold: Gold[] = [];
  for (const { item, rs } of both) {
    if (rs.every((r) => r.verdict === rs[0]!.verdict))
      gold.push({
        item,
        verdict: rs[0]!.verdict,
        levelOk: rs.every((r) => r.levelOk),
        grammarOk: rs.every((r) => r.grammarOk),
      });
  }
  return { experts, both, gold };
}

// --- Cost -----------------------------------------------------------------------------------------

type Usage = Map<string, { calls: number; in: number; out: number }>;

function addUsage(u: Usage, key: string, t: { in: number; out: number } | undefined) {
  if (!t) return;
  const v = u.get(key) ?? { calls: 0, in: 0, out: 0 };
  u.set(key, { calls: v.calls + 1, in: v.in + t.in, out: v.out + t.out });
}

function priceOf(prices: ReportInput['prices'], model: string): Price | null | undefined {
  const keys = Object.keys(prices)
    .filter((k) => model.startsWith(k))
    .sort((a, b) => b.length - a.length);
  return keys.length ? prices[keys[0]!] : undefined;
}

const costOf = (p: Price | null | undefined, t: { in: number; out: number }) =>
  p ? (t.in * p.in + t.out * p.out) / 1e6 : null;

// --- The report -----------------------------------------------------------------------------------

export function experimentReport(x: ReportInput): string {
  const K = x.maxAttempts;
  const Ns = x.solverRuns;
  const out: string[] = [];
  // Every paragraph and table its own block (a table right after a paragraph would not render).
  const push = (...blocks: string[]) => {
    for (const b of blocks) out.push(b, '');
  };
  const done = x.results.length;
  const fromLogs = x.source === 'logs';
  const unit = fromLogs ? 'slots' : 'combinations';

  push(
    '# VocabX — T6: the experiment on the generated gap tasks',
    fromLogs
      ? `Generated by \`pnpm tasks:experiment from-logs\` on ${x.date} (docs/LLM_TASKS_PLAN.md, rows T6 and T6b): the figures come from the generation logs of the pool, not from a new run. Do not edit by hand.`
      : `Generated by \`pnpm tasks:experiment report\` on ${x.date} (docs/LLM_TASKS_PLAN.md, row T6). Do not edit by hand.`,
  );
  const hasShadow = x.results.some((r) => r.attempts.some((a) => a.shadow));
  push(
    '## Setup',
    ...(fromLogs
      ? [
          `- Source: the generation logs of the pool (${x.logs?.files ?? '?'} log files, ${x.logs?.lines ?? '?'} attempt lines, ${x.logs?.attempts ?? '?'} attempts left after the replays of a stopped run were folded; ${x.logs?.poolFound ?? '?'} of the ${x.logs?.poolTasks ?? '?'} tasks of the app's pool are among them). No new run was made for this report.`,
          `- Slots (lemma × level × variant): ${done}. Each level's task is written for the level of the word's card; the pipeline ran on a whole level at once, tasks in batches of 5–10 a call (generator 5, judge and solver 10), so a task's tokens are an even share of its call.`,
          `- Models, as the data say: generator ${x.models.generator}, judge ${x.models.judge}, solver (cross-family, decides) ${x.models.solver}.`,
          `- K = ${K} attempts, Ns = ${Ns} solver runs. A task that failed a cheap check (C1, C2, C3, C5a, C6 or the quality score) never reached the judge or the solver, and a task the solver got wrong once got no second run, so the judge and solver columns below count only the tasks that were asked.`,
        ]
      : [
          `- Combinations (lemma × target level): ${done} of ${x.size} run${done < x.size ? ' — **the run is not finished**, figures are partial' : ''}. A lemma is written for its card level or one level away (at most twice), the levels get equal shares as far as the words allow; each combination is its own pipeline call with an empty pool, one task a model call (no batching), so no task sees another.`,
          `- Models: generator \`${x.models.generator}\`, judge \`${x.models.judge}\`, solver (cross-family, decides) \`${x.models.solver}\`${hasShadow ? `, shadow solver (same family as the generator, ablation only) \`${x.models.shadow ?? '—'}\`` : ''}.`,
          `- K = ${K} attempts, Ns = ${Ns} solver runs. On attempt 1 every written task also got the judge and all solver runs it did not get on the normal path ("probe"), so that every task the experts rate has a C4 verdict; the probe never decides.`,
        ]),
    `- π here is the share of attempts that pass every criterion; the article assumed π = ${PI_ARTICLE}.`,
    ...(hasShadow
      ? []
      : [
          "The comparison with a solver of the generator's own family is not part of this report; it is listed under future work.",
        ]),
  );

  // π, P_fail, E[N]
  const all = attemptStats(x.results, K);
  const rows = [attemptRow('all', all, K)];
  for (const l of CEFR_LEVELS) {
    const r = x.results.filter((c) => c.level === l);
    if (r.length) rows.push(attemptRow(l, attemptStats(r, K), K));
  }
  const on = x.results.filter((c) => c.level === c.cardLevel);
  const off = x.results.filter((c) => c.level !== c.cardLevel);
  if (on.length && off.length) rows.push(attemptRow('level = card level', attemptStats(on, K), K));
  if (off.length) rows.push(attemptRow('level ≠ card level', attemptStats(off, K), K));
  push(
    '## π, P_fail and E[N]: measured against the formulas',
    'π₁: passed on the first attempt (95% Wilson interval). π̂: passed attempts / all attempts (the estimate of a constant π under the model P_fail = (1 − π)^K). The formula columns use π̂.',
    table(
      [
        '',
        unit,
        'π₁',
        'π̂',
        'P_fail measured',
        'P_fail = (1 − π̂)^K',
        'E[N] measured',
        'E[N] formula',
      ],
      rows,
    ),
    `With the article's π = ${PI_ARTICLE}: P_fail = ${pct(pFail(PI_ARTICLE, K))}, E[N] = ${fix(expectedAttempts(PI_ARTICLE, K))}.`,
    `Pass rate by attempt (does feedback help? the formula assumes the same π each time): ${all.reached
      .map(
        (n, i) => `attempt ${i + 1}: ${all.passed[i]}/${n} = ${pct(n ? all.passed[i]! / n : null)}`,
      )
      .join('; ')}.`,
  );

  // Failures
  const fails = new Map<string, number>();
  let attemptsN = 0;
  for (const r of x.results)
    for (const a of r.attempts) {
      attemptsN++;
      for (const f of new Set(a.failed)) fails.set(f, (fails.get(f) ?? 0) + 1);
    }
  push(
    '## Failed criteria (share of all attempts)',
    table(
      ['criterion', 'attempts', 'share'],
      [...fails.entries()]
        .sort((a, b) => b[1] - a[1])
        .map(([f, n]) => [f, String(n), pct(n / attemptsN)]),
    ),
  );

  // Experts
  const byCombo = new Map(x.results.map((r) => [r.key, r]));
  const first = (item: TaskItem) => attemptOf(byCombo.get(item.combo), item);
  const experts = Object.keys(x.ratings).sort();
  if (!x.items) {
    push(
      '## Experts',
      fromLogs
        ? '_No sheet given out yet: `pnpm tasks:experiment csv --from-logs`._'
        : '_No sheet given out yet: `pnpm tasks:experiment csv` when the run is finished._',
    );
  } else if (experts.length === 0) {
    push(
      '## Experts',
      `_The sheet (${x.items.length} tasks) is out; no ratings imported yet (\`pnpm tasks:experiment import\`)._`,
    );
  } else {
    const { both, gold } = goldOf(x.items, x.ratings);
    const kRows: string[][] = [];
    if (experts.length >= 2) {
      const [a, b] = [0, 1];
      const col = <T>(f: (r: TaskRating) => T) =>
        [both.map((p) => f(p.rs[a]!)), both.map((p) => f(p.rs[b]!))] as const;
      for (const [name, f] of [
        ['verdict (fits / ambiguous / wrong)', (r: TaskRating) => r.verdict],
        ['fits vs not', (r: TaskRating) => r.verdict === 'fits'],
        ['level ok', (r: TaskRating) => r.levelOk],
        ['grammar ok', (r: TaskRating) => r.grammarOk],
      ] as const) {
        const [ca, cb] = col(f as (r: TaskRating) => unknown);
        const k = cohenKappa(ca, cb);
        const agree = ca.filter((v, i) => v === cb[i]).length;
        kRows.push([
          name,
          String(ca.length),
          pct(ca.length ? agree / ca.length : null),
          fix(k),
          kappaWord(k),
        ]);
      }
    }
    const dist = experts.map((e) => {
      const rs = x.ratings[e]!;
      const n = rs.length;
      const c = (v: Verdict) => rs.filter((r) => r.verdict === v).length;
      return [
        e,
        String(n),
        pct(c('fits') / n),
        pct(c('ambiguous') / n),
        pct(c('wrong') / n),
        pct(rs.filter((r) => r.levelOk).length / n),
        pct(rs.filter((r) => r.grammarOk).length / n),
      ];
    });
    push(
      '## Experts',
      fromLogs
        ? `Sheet: ${x.items.length} tasks taken from the logs, equal shares of the levels as far as they reach, about half accepted and half rejected (a rejected task reached the judge, so C4 has a verdict on it). The mix is chosen, not natural: precision and recall below are counted on this sample. Rated by ${experts.join(', ')}.`
        : `Sheet: ${x.items.length} tasks (the first attempt of every combination that wrote one, whatever the pipeline said). Rated by ${experts.join(', ')}.`,
      table(['expert', 'rated', 'fits', 'ambiguous', 'wrong', 'level ok', 'grammar ok'], dist),
      experts.length >= 2
        ? table(['agreement', 'items', 'raw agreement', "Cohen's κ", 'reading'], kRows)
        : '_One expert so far: κ needs two._',
      `Gold label: the verdict ${experts.length >= 2 ? 'both experts gave' : 'of the one expert'}; ${both.length - gold.length} of ${both.length} items where they disagree are left out of the tables below.`,
    );

    // C4 and the ablation against the gold label
    const det = (flag: (a: AttemptRecord) => boolean | null) => {
      const items = gold.flatMap((g) => {
        const a = first(g.item);
        const ok = a ? flag(a) : null;
        return ok === null ? [] : [{ bad: g.verdict !== 'fits', flagged: !ok }];
      });
      const c: Confusion = confusion(items);
      const d = detection(c);
      return [
        String(d.n),
        `${c.tp}/${c.fp}/${c.fn}/${c.tn}`,
        pct(d.precision),
        pct(d.recall),
        fix(d.f1),
        pct(d.passedGood),
      ];
    };
    push(
      hasShadow
        ? '## C4 against the experts (and the solver ablation)'
        : '## C4 against the experts',
      'A check "flags" a task it fails; a task is bad when the experts call it ambiguous or wrong. Precision: of the flagged, the share bad; recall: of the bad, the share flagged; "passed good": of the passed, the share the experts call fits. TP/FP/FN/TN are counts.',
      table(
        ['check', 'items', 'TP/FP/FN/TN', 'precision', 'recall', 'F1', 'passed good'],
        [
          ['judge only', ...det((a) => judgeOk(a))],
          [`solver only, cross-family (${x.models.solver})`, ...det((a) => solverOk(a, Ns))],
          ...(hasShadow
            ? [
                [
                  `solver only, same family (${x.models.shadow ?? '—'})`,
                  ...det((a) => shadowOk(a, Ns)),
                ],
              ]
            : []),
          ['**C4** = judge ∧ cross-family solver', ...det((a) => and(judgeOk(a), solverOk(a, Ns)))],
          ...(hasShadow
            ? [['C4 with the same-family solver', ...det((a) => and(judgeOk(a), shadowOk(a, Ns)))]]
            : []),
          [
            fromLogs ? 'whole pipeline (accepted)' : 'whole pipeline (accepted on attempt 1)',
            ...det((a) => a.accepted),
          ],
        ],
      ),
    );

    // By level
    const lv = CEFR_LEVELS.flatMap((l) => {
      const g = gold.filter((q) => q.item.level === l);
      if (!g.length) return [];
      const fitsN = g.filter((q) => q.verdict === 'fits').length;
      const acc = g.filter((q) => first(q.item)?.accepted);
      const accGood = acc.filter((q) => q.verdict === 'fits').length;
      const bad = g.filter((q) => q.verdict !== 'fits');
      const caught = bad.filter((q) => {
        const a = first(q.item);
        return a ? and(judgeOk(a), solverOk(a, Ns)) === false : false;
      }).length;
      return [
        [
          l,
          String(g.length),
          pct(fitsN / g.length),
          pct(g.filter((q) => q.levelOk).length / g.length),
          pct(g.filter((q) => q.grammarOk).length / g.length),
          `${accGood}/${acc.length} = ${pct(acc.length ? accGood / acc.length : null)}`,
          `${caught}/${bad.length}`,
        ],
      ];
    });
    push(
      '## Results by level (experts)',
      table(
        [
          'level',
          'gold items',
          'fits',
          'level ok',
          'grammar ok',
          'accepted that fit',
          'bad caught by C4',
        ],
        lv,
      ),
    );
  }

  // The solvers without experts
  const firsts = x.results.flatMap((r) => (r.attempts[0]?.task ? [r.attempts[0]] : []));
  const solverTable = () => {
    const both = firsts.filter(
      (a) => a.shadow && solverRunsOf(a).length >= Ns && a.shadow.solver.length >= Ns,
    );
    let agree = 0;
    let runs = 0;
    const key = { cross: 0, same: 0 };
    const none = { cross: 0, same: 0 };
    for (const a of both)
      for (let i = 0; i < Ns; i++) {
        const c = solverRunsOf(a)[i]!;
        const s = a.shadow!.solver[i]!;
        runs++;
        const text = (r: SolverRunRecord) =>
          r.chose && r.chose in r.letters ? r.letters[r.chose] : r.chose;
        if (text(c) === text(s)) agree++;
        if (c.chose === letterOf(c.letters, a.task!.answer)) key.cross++;
        if (s.chose === letterOf(s.letters, a.task!.answer)) key.same++;
        if (c.chose === 'E') none.cross++;
        if (s.chose === 'E') none.same++;
      }
    const pass = (f: (a: AttemptRecord) => boolean | null) =>
      both.filter((a) => f(a) === true).length;
    return [
      `Tasks of attempt 1 answered by both solvers: ${both.length}; runs: ${runs}. The same option chosen: ${pct(runs ? agree / runs : null)}.`,
      table(
        [
          'solver',
          'runs choosing the key',
          'runs choosing E (none / several)',
          'tasks passing all Ns runs',
        ],
        [
          [
            `cross-family ${x.models.solver}`,
            pct(runs ? key.cross / runs : null),
            pct(runs ? none.cross / runs : null),
            `${pass((a) => solverOk(a, Ns))}/${both.length}`,
          ],
          [
            `same family ${x.models.shadow ?? '—'}`,
            pct(runs ? key.same / runs : null),
            pct(runs ? none.same / runs : null),
            `${pass((a) => shadowOk(a, Ns))}/${both.length}`,
          ],
        ],
      ),
      "The hypothesis behind a cross-family solver: a model of the generator's family shares its blind spots and passes more of its ambiguous tasks (higher pass rate, lower recall above).",
    ];
  };
  if (hasShadow) push('## The two solvers (attempt 1, all written tasks)', ...solverTable());

  // Tokens and cost
  const prod: Usage = new Map();
  const extra: Usage = new Map();
  for (const r of x.results)
    for (const a of r.attempts) {
      for (const [role, t] of Object.entries(a.tokens))
        addUsage(prod, `${role}|${a.models[role] ?? '?'}`, t);
      if (a.probe)
        for (const [role, t] of Object.entries(a.probe.tokens))
          addUsage(
            extra,
            `probe ${role}|${a.models[role] ?? (role === 'judge' ? x.models.judge : x.models.solver)}`,
            t,
          );
      if (a.shadow)
        addUsage(
          extra,
          `shadow solver|${a.shadow.model ?? x.models.shadow ?? '?'}`,
          a.shadow.tokens,
        );
    }
  const costRows = (u: Usage) =>
    [...u.entries()].sort().map(([k, v]) => {
      const [role, model] = k.split('|') as [string, string];
      const p = priceOf(x.prices, model);
      return { role, model, v, cost: costOf(p, v), priced: p !== undefined && p !== null };
    });
  const prodRows = costRows(prod);
  const extraRows = costRows(extra);
  const sum = (rs: { cost: number | null }[]) => rs.reduce((s, r) => s + (r.cost ?? 0), 0);
  const prodCost = sum(prodRows);
  const accepted = x.results.filter((r) => r.accepted).length;
  const fmt = (rs: typeof prodRows) =>
    rs.map((r) => [
      r.role,
      `\`${r.model}\``,
      String(r.v.calls),
      String(Math.round(r.v.in)),
      String(Math.round(r.v.out)),
      r.priced ? usd(r.cost) : 'no paid price',
    ]);
  push(
    '## Tokens and the cost at paid prices',
    `Every call ran on a free tier: the real cost is $0. The cost below is what the same tokens would cost on the paid tier. ${x.pricesNote}`,
    '**The pipeline itself** (what generating the pool costs):',
    table(['role', 'model', 'tasks asked', 'tokens in', 'tokens out', 'cost'], fmt(prodRows)),
    `Total ${usd(prodCost)} for ${done} ${unit}: ${usd(done ? prodCost / done : null)} a ${fromLogs ? 'slot' : 'combination'}, ${usd(accepted ? prodCost / accepted : null)} an accepted task; the app's pool of ${x.poolSize} tasks would cost ≈ ${usd(accepted ? (prodCost / accepted) * x.poolSize : null)} ${fromLogs ? '(the tokens of the real batched calls, as logged).' : '(one task a call; the real generation batched 5–10 a call, which shares the instructions and costs less).'}`,
    ...(extraRows.length
      ? [
          "**The experiment's extra calls** (probe and shadow solver; not part of the pipeline):",
          table(
            ['role', 'model', 'tasks asked', 'tokens in', 'tokens out', 'cost'],
            fmt(extraRows),
          ),
        ]
      : []),
  );

  // The recheck of the tasks the pool's solver was not the 120b model
  if (x.recheck) {
    const rc = x.recheck;
    const cnt = (rows: readonly RecheckRow[]) => ({
      y: rows.filter((r) => r.verdict === true).length,
      n: rows.filter((r) => r.verdict === false).length,
      open: rows.filter((r) => r.verdict === null).length,
    });
    const all = cnt(rc.rows);
    const line = (label: string, rows: readonly RecheckRow[]) => {
      const c = cnt(rows);
      return [
        label,
        String(rows.length),
        String(c.y),
        String(c.n),
        String(c.open),
        pct(rows.length ? c.y / rows.length : null),
      ];
    };
    const levels = CEFR_LEVELS.filter((l) => rc.rows.some((r) => r.level === l));
    const was = [...new Set(rc.rows.map((r) => r.was))].sort();
    push(
      `## Recheck of the tasks the 120b solver did not see: passed ${all.y} of ${rc.rows.length}`,
      `After the daily quota of the main solver ran out, the tasks of some levels were solved by another model (rows "solved by"). Each of them was asked again of \`${rc.model}\`, Ns = ${rc.solverRuns} runs, the options in a new order each run: a task passes when every run chooses the key. Failed: ${all.n}; not decided yet: ${all.open}.`,
      table(
        ['', 'tasks', 'passed', 'failed', 'open', 'pass rate'],
        [
          ...levels.map((l) =>
            line(
              l,
              rc.rows.filter((r) => r.level === l),
            ),
          ),
          ...(was.length > 1
            ? was.map((w) =>
                line(
                  `solved by ${w}`,
                  rc.rows.filter((r) => r.was === w),
                ),
              )
            : []),
          line('all', rc.rows),
        ],
      ),
    );
  }

  // C5b
  const p = x.c5b.params;
  push(
    '## C5b offline: synthetic learners',
    `A synthetic learner of level L counts every word at or below L as known (as C5b does); a word d levels above L is a card with chance ${p.cardChance
      .slice(0, 3)
      .map((c, i) => `${c} (d = ${i + 1}${i === 2 ? '+' : ''})`)
      .join(
        ', ',
      )}, ${p.cardChance[3]} off the list; a card's stability S is log-uniform in ${p.stability[0]}–${p.stability[1]} days, the time since its last review S × u with u uniform in 0–${p.overdue}, and R is FSRS's R(t, S). θ = ${x.c5b.theta}. These are assumptions, not measured learners. Words: those of level L with two or more usable variants (not retired, distractors fit), learner level = word level as in the app.`,
    table(
      [
        'level',
        'profiles',
        'words',
        'P(random variant reads worse)',
        'mean C5b gain',
        'mean gain when > 0',
        'cards change the best set',
        'C5b pick / random',
      ],
      x.c5b.rows.map((r) => [
        r.level,
        String(r.profiles),
        String(r.words),
        pct(r.beatsRandom),
        fix(r.meanGain, 3),
        fix(r.meanGainWhenAny, 3),
        pct(r.profileMatters),
        `${fix(r.c5bPick, 3)} / ${fix(r.c5bRandom, 3)}`,
      ]),
    ),
  );

  const c5bExperts = Object.keys(x.c5b.ratings).sort();
  if (!x.c5b.items) push('## C5b: the experts', '_No sheet given out yet._');
  else if (!c5bExperts.length)
    push(
      '## C5b: the experts',
      `_The sheet (${x.c5b.items.length} words) is out; no ratings imported yet._`,
    );
  else {
    const rowsC: string[][] = [];
    for (const e of c5bExperts) {
      const rs = x.c5b.ratings[e]!;
      let inBest = 0;
      let served = 0;
      let chance = 0;
      for (const r of rs) {
        const pk = x.c5b.picks.get(r.item);
        if (!pk) continue;
        if (pk.best.includes(r.easiest - 1)) inBest++;
        if (pk.served === r.easiest - 1) served++;
        chance += pk.best.length / 3;
      }
      const n = rs.length;
      rowsC.push([
        e,
        String(n),
        pct(n ? served / n : null),
        pct(n ? inBest / n : null),
        pct(n ? chance / n : null),
      ]);
    }
    let kappa = '—';
    if (c5bExperts.length >= 2) {
      const [a, b] = c5bExperts.map(
        (e) => new Map(x.c5b.ratings[e]!.map((r) => [r.item, r.easiest])),
      );
      const common = [...a!.keys()].filter((k) => b!.has(k));
      const k = cohenKappa(
        common.map((c) => a!.get(c)),
        common.map((c) => b!.get(c)),
      );
      kappa = `${fix(k)} (${kappaWord(k)}, ${common.length} words)`;
    }
    push(
      '## C5b: the experts',
      `Each expert chose the easiest of a word's three sentences for a learner of the word's level. pickTask for that learner with no cards (C5b = the share of the sentence's words at or below the level). "Served": the expert's choice is the variant pickTask serves (ties broken by its seeded rng); "in the best set": it is among the variants of the highest C5b; chance: the share a random choice would hit the best set.`,
      table(['expert', 'words', 'served', 'in the best set', 'chance (best set)'], rowsC),
      `Agreement between the experts (κ over the three choices): ${kappa}.`,
    );
  }
  return out.join('\n');
}
