// pnpm tasks:experiment <command> — the thesis experiment (docs/LLM_TASKS_PLAN.md, row T6).
//   run [--limit N] [--dry-run] [--provider mock]  generate the combinations (resumable: rerun the
//                                                   same command after exit code 3, next day)
//   shadow                                          ask the same-family solver (ablation; resumable)
//   csv [--force]                                   write the experts' sheets
//   import --sheet tasks|c5b --expert <name> --file <csv|json>   read one expert's filled sheet
//   report [--from-logs]                            write docs/TASKS_EXPERIMENT.md
//   from-logs                                       T6b: results and the report from the pool's
//                                                   generation logs (no new run) → logs-results.json
//   csv --from-logs [--size 100]                    the experts' sheet from those results
//   recheck [--apply]                               ask the 120b solver again about the pool tasks
//                                                   another solver checked → recheck.json
// Files: tools/task-gen/experiment/ (results.json, experts/, ratings/); with --provider mock all
// of it goes to tools/task-gen/out/experiment/ instead. --config <file> replaces ../config.json and
// --dir <folder> the folder (both for a smoke test on other models; the report then goes there too).
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { adapterFor, builtinCatalog, loadLexicon } from '@vocabx/content';
import {
  CEFR_LEVELS,
  type Cefr,
  type GapTask,
  TASK_PARAMS,
  parseBlocklist,
  systemClock,
  translationIndex,
} from '@vocabx/core';
import { z } from 'zod';
import { type Cache, fileCache, noCache } from '../cache';
import type { RoleClient } from '../client';
import { ROLES, type Role, loadConfig, mockConfig } from '../config';
import { loadEnv } from '../env';
import { QuotaExhausted, dayIn, fileUsageStore, memoryUsageStore } from '../limiter';
import { fileLogger } from '../log';
import { loadFeedback, loadTemplates } from '../prompts';
import { clientFactory, limiterPool } from '../runtime';
import { PROFILE_PARAMS, c5bItems, pickOfItem, profileStudy, usableByLemma } from './c5b';
import {
  type C5bItem,
  type TaskItem,
  attemptOf,
  c5bCsv,
  logTaskItems,
  parseC5bRatings,
  parseC5bRatingsJson,
  parseTaskRatings,
  parseTaskRatingsJson,
  taskItems,
  tasksCsv,
} from './experts';
import { type LogsResult, resultsFromLogs } from './logs';
import {
  RECHECK_MODEL,
  type RecheckFile,
  recheckPass,
  recheckSummary,
  recheckVerdict,
  toRecheck,
} from './recheck';
import { experimentReport } from './report';
import { type ComboResult, runExperiment } from './run';
import { type ShadowFile, shadowPass, withShadow } from './shadow';
import { sampleCombos } from './sample';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    limit: { type: 'string' },
    'dry-run': { type: 'boolean', default: false },
    provider: { type: 'string' },
    config: { type: 'string' },
    dir: { type: 'string' },
    force: { type: 'boolean', default: false },
    sheet: { type: 'string' },
    expert: { type: 'string' },
    file: { type: 'string' },
    'from-logs': { type: 'boolean', default: false },
    size: { type: 'string' },
    apply: { type: 'boolean', default: false },
  },
});

const fail = (message: string, code = 1): never => {
  console.error(`tasks:experiment: ${message}`);
  process.exit(code);
};

const command =
  positionals[0] ?? fail('a command: run, shadow, csv, import, report, from-logs or recheck');
const mock = values.provider === 'mock';
if (values.provider !== undefined && !mock) fail('--provider takes only "mock"');

const root = fileURLToPath(new URL('../../../../', import.meta.url));
const home = join(root, 'tools/task-gen');
const custom = values.dir !== undefined;
const dir = custom
  ? resolve(values.dir!)
  : mock
    ? join(home, 'out/experiment')
    : join(home, 'experiment');
const files = {
  results: join(dir, 'results.json'),
  logsResults: join(dir, 'logs-results.json'),
  recheck: join(dir, 'recheck.json'),
  shadow: join(dir, 'shadow.json'),
  tasksCsv: join(dir, 'experts/tasks.csv'),
  tasksItems: join(dir, 'experts/tasks.items.json'),
  c5bCsv: join(dir, 'experts/c5b.csv'),
  c5bItems: join(dir, 'experts/c5b.items.json'),
  ratings: join(dir, 'ratings'),
  report:
    mock || custom ? join(dir, 'TASKS_EXPERIMENT.md') : join(root, 'docs/TASKS_EXPERIMENT.md'),
};

const roleSchema = z.object({
  provider: z.enum(['gemini', 'groq', 'openrouter', 'mock']),
  model: z.string(),
  temperature: z.number().default(0),
  maxTokens: z.number().int().positive(),
  extra: z.record(z.string(), z.unknown()).default({}),
});
const xConfig = z
  .object({
    size: z.number().int().positive(),
    seed: z.string(),
    spread: z.number().int().min(0),
    perLemma: z.number().int().positive(),
    chunk: z.number().int().positive(),
    shadow: roleSchema.nullable(),
    c5b: z.object({
      profiles: z.number().int().positive(),
      levels: z.array(z.enum(CEFR_LEVELS)),
      perLevel: z.number().int().positive(),
    }),
    prices: z.record(z.string(), z.object({ in: z.number(), out: z.number() }).nullable()),
    pricesNote: z.string(),
  })
  .parse(JSON.parse(readFileSync(join(home, 'experiment/config.json'), 'utf8')));

const base = loadConfig(values.config ?? join(home, 'config.json'));
const config = mock ? mockConfig(base) : base;
const shadowRole =
  xConfig.shadow &&
  (mock ? { ...xConfig.shadow, provider: 'mock' as const, model: 'mock-shadow' } : xConfig.shadow);
const lexicon = (await loadLexicon('en')) ?? fail('no word data for "en"');
const adapter = adapterFor('en');
const words = builtinCatalog().words.filter((w) => w.lang === 'en');
const combos = sampleCombos(words, xConfig);

const readJson = <T>(file: string): T => JSON.parse(readFileSync(file, 'utf8')) as T;
const writeJson = (file: string, data: unknown) => {
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, `${JSON.stringify(data, null, 1)}\n`);
};

interface ResultsFile {
  updated: string;
  size: number;
  models: { generator: string; judge: string; solver: string; shadow: string | null };
  maxAttempts: number;
  solverRuns: number;
  results: ComboResult[];
  /** T6b (logs-results.json only): where the results come from. */
  source?: 'logs';
  logs?: { files: number; lines: number; attempts: number; poolTasks: number; poolFound: number };
}
/** The clock and the rate limiters (the day's usage is shared with `tasks:generate`). */
function limits() {
  const clock = systemClock;
  const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
  const store = mock ? memoryUsageStore() : fileUsageStore(join(home, 'cache/usage.json'));
  return { clock, sleep, store, limiterOf: limiterPool(config, { clock, sleep, store }) };
}

/** The model clients, the resume cache and the log `log/<date>-<tag>-<time>.jsonl`. */
function clientsFor(tag: string) {
  const l = limits();
  const env = mock ? {} : loadEnv(join(home, '.env.local'));
  const cache: Cache = mock ? noCache : fileCache(join(home, 'cache/requests'));
  const runId = new Date(l.clock.now()).toISOString().slice(11, 19).replace(/:/g, '');
  const logFile = join(
    home,
    'log',
    `${dayIn(l.clock.now(), 'UTC')}-${tag}-${runId}${mock ? '-mock' : ''}.jsonl`,
  );
  const log = fileLogger(logFile, l.clock);
  const makeClient = clientFactory({ config, ...l, env, mockData: { words, lexicon }, cache, log });
  return { ...l, makeClient, log, logFile };
}

const readResults = (): ResultsFile =>
  existsSync(files.results)
    ? readJson<ResultsFile>(files.results)
    : fail(`no ${files.results}: run first`);
const readLogsResults = (): ResultsFile =>
  existsSync(files.logsResults)
    ? readJson<ResultsFile>(files.logsResults)
    : fail(`no ${files.logsResults}: run "from-logs" first`);

if (command === 'run') {
  const limit = values.limit === undefined ? combos.length : Number(values.limit);
  if (!Number.isInteger(limit) || limit < 1) fail('--limit must be a whole number ≥ 1');
  const todo = combos.slice(0, limit);
  const by = Object.fromEntries(
    CEFR_LEVELS.map((l) => [l, todo.filter((c) => c.level === l).length]),
  );
  console.log(
    `tasks:experiment: ${todo.length} of ${combos.length} combinations (${CEFR_LEVELS.map((l) => `${l} ${by[l]}`).join(', ')}; ` +
      `${todo.filter((c) => c.level === c.cardLevel).length} at the card's level)`,
  );
  const { clock, limiterOf } = limits();
  if (values['dry-run']) {
    // Calls a combination costs at least: generator + judge on attempt 1, Ns solver runs each.
    const ns = config.solverRuns;
    console.log(
      `dry run: ≥ ${todo.length} generator, ${todo.length} judge, ${todo.length * ns} solver calls (attempt 1 only; retries add more); "shadow" then asks ${todo.length * ns}`,
    );
    const roles = [
      ...ROLES.map((r) => [r, config.roles[r]] as const),
      ...(shadowRole ? [['shadow', shadowRole] as const] : []),
    ];
    for (const [role, r] of roles) {
      const left = limiterOf(r).left();
      console.log(
        `dry run: ${role} ${r.provider}:${r.model}: today ${left.requests} requests, ${left.tokens} tokens left`,
      );
    }
    process.exit(0);
  }
  const { makeClient, log, logFile } = clientsFor('experiment');
  const clients = {} as Record<Role, RoleClient>;
  try {
    for (const role of ROLES) clients[role] = makeClient(role, config.roles[role]);
  } catch (e) {
    fail((e as Error).message);
  }
  log({
    type: 'run',
    experiment: 'T6',
    combos: todo.length,
    roles: config.roles,
    params: TASK_PARAMS,
  });
  const models = {
    generator: config.roles.generator.model,
    judge: config.roles.judge.model,
    solver: config.roles.solver.model,
    shadow: shadowRole?.model ?? null,
  };
  const save = (results: ComboResult[]) =>
    writeJson(files.results, {
      updated: new Date(clock.now()).toISOString(),
      size: combos.length,
      models,
      maxAttempts: TASK_PARAMS.maxAttempts,
      solverRuns: config.solverRuns,
      results,
    } satisfies ResultsFile);
  let saved: ComboResult[] = [];
  try {
    const { results, summaries } = await runExperiment(todo, {
      words,
      base: {
        adapter,
        lexicon,
        translations: translationIndex(words),
        blocklist: parseBlocklist(readFileSync(join(home, 'blocklist.txt'), 'utf8')),
        templates: loadTemplates(),
        feedback: loadFeedback(),
        clients,
        // One task a call: no task's reply depends on its neighbours in a batch.
        batch: { generator: 1, judge: 1, solver: 1 },
        solverRuns: config.solverRuns,
        clock,
      },
      log,
      chunk: xConfig.chunk,
      onChunk: (r) => {
        saved = r;
        save(r);
        console.log(
          `tasks:experiment: ${r.length}/${todo.length} done, ${r.filter((x) => x.accepted).length} accepted`,
        );
      },
    });
    const live = summaries.reduce(
      (s, x) =>
        s +
        ROLES.reduce((t, r) => t + x.calls[r].live, 0) +
        (x.extra ? x.extra.judge.live + x.extra.solver.live : 0),
      0,
    );
    console.log(
      `tasks:experiment: finished, ${results.filter((x) => x.accepted).length}/${results.length} accepted, ${live} live calls; ${files.results}; log ${logFile}`,
    );
  } catch (e) {
    if (e instanceof QuotaExhausted) {
      log({ type: 'summary', stopped: e.message });
      fail(
        `${e.message}; ${saved.length} combinations saved, rerun the same command tomorrow (the cache replays them)`,
        3,
      );
    }
    fail((e as Error).stack ?? String(e));
  }
} else if (command === 'shadow') {
  if (!shadowRole) fail('no "shadow" solver in experiment/config.json');
  const r = readResults();
  const { makeClient, log } = clientsFor('shadow');
  let client: RoleClient;
  try {
    client = makeClient('solver', shadowRole!);
  } catch (e) {
    fail((e as Error).message);
  }
  const shadow = existsSync(files.shadow) ? readJson<ShadowFile>(files.shadow) : {};
  log({ type: 'run', experiment: 'T6 shadow', model: shadowRole!.model });
  try {
    const pass = await shadowPass(r.results, shadow, {
      client: client!,
      templates: loadTemplates(),
      solverRuns: r.solverRuns,
      save: (s) => writeJson(files.shadow, s),
    });
    const merged = withShadow(r.results, shadow, r.solverRuns);
    const missing = merged.filter((x) => x.attempts[0]?.task && !x.attempts[0].shadow).length;
    console.log(
      `tasks:experiment: shadow ${shadowRole!.model}: asked ${pass.asked}, answered ${pass.answered}; ${missing} combinations without all runs (run again for them)`,
    );
  } catch (e) {
    if (e instanceof QuotaExhausted) fail(`${e.message}; saved, run again tomorrow`, 3);
    fail((e as Error).stack ?? String(e));
  }
} else if (command === 'csv') {
  const fromLogs = values['from-logs'];
  const r = fromLogs ? readLogsResults() : readResults();
  if (!fromLogs && r.results.length < r.size && !values.force)
    fail(`the run has ${r.results.length} of ${r.size} combinations; finish it or pass --force`);
  const size = values.size === undefined ? 100 : Number(values.size);
  if (!Number.isInteger(size) || size < 1) fail('--size must be a whole number ≥ 1');
  const items = fromLogs
    ? logTaskItems(r.results, xConfig.seed, size)
    : taskItems(r.results, xConfig.seed);
  writeJson(files.tasksItems, items);
  mkdirSync(join(files.tasksCsv, '..'), { recursive: true });
  writeFileSync(files.tasksCsv, tasksCsv(items));
  const { byLemma, pool } = poolOf();
  const c5 = c5bItems(byLemma, xConfig.c5b.levels, xConfig.c5b.perLevel, xConfig.seed);
  writeJson(files.c5bItems, c5);
  writeFileSync(files.c5bCsv, c5bCsv(c5));
  const byCombo = new Map(r.results.map((x) => [x.key, x]));
  const accepted = items.filter((i) => attemptOf(byCombo.get(i.combo), i)?.accepted).length;
  console.log(
    `tasks:experiment: ${items.length} tasks (${CEFR_LEVELS.map((l) => `${l} ${items.filter((i) => i.level === l).length}`).join(', ')}; ${accepted} accepted, ${items.length - accepted} rejected) → ${files.tasksCsv}; ${c5.length} words → ${files.c5bCsv} (pool ${pool.size})`,
  );
} else if (command === 'import') {
  const sheet =
    values.sheet === 'tasks' || values.sheet === 'c5b'
      ? values.sheet
      : fail('--sheet tasks or c5b');
  const expert = values.expert?.trim();
  if (!expert || !/^[\p{L}\p{N}_-]+$/u.test(expert))
    fail('--expert <name> (letters, digits, - or _)');
  const file = values.file ?? fail('--file <csv or json>');
  const text = readFileSync(file, 'utf8');
  const asJson = file.toLowerCase().endsWith('.json');
  const parsed =
    sheet === 'tasks'
      ? (asJson ? parseTaskRatingsJson : parseTaskRatings)(
          text,
          readJson<TaskItem[]>(files.tasksItems),
        )
      : (asJson ? parseC5bRatingsJson : parseC5bRatings)(text, readJson<C5bItem[]>(files.c5bItems));
  if (parsed.errors.length)
    fail(
      `${parsed.errors.length} problems, nothing imported:\n  ${parsed.errors.slice(0, 30).join('\n  ')}`,
    );
  writeJson(join(files.ratings, `${sheet}-${expert}.json`), parsed.ratings);
  console.log(
    `tasks:experiment: ${expert}: ${parsed.ratings.length} ${sheet} ratings imported, ${parsed.blank.length} blank`,
  );
} else if (command === 'report') {
  writeReport(values['from-logs'] ? readLogsResults() : readResults());
} else if (command === 'from-logs') {
  const { all } = poolOf();
  const logDir = join(home, 'log');
  const found: LogsResult = resultsFromLogs(
    readdirSync(logDir)
      .filter((f) => f.endsWith('.jsonl'))
      .map((name) => ({ name, text: readFileSync(join(logDir, name), 'utf8') })),
    new Set(all.map((t) => t.id)),
    new Map(words.map((w) => [w.lemma, w.id])),
  );
  console.log(`tasks:experiment: logs taken (${found.used.length}):`);
  for (const n of found.used) console.log(`  + ${n}`);
  console.log(`tasks:experiment: logs left out (${found.skipped.length}):`);
  for (const k of found.skipped) console.log(`  - ${k.name}: ${k.why}`);
  console.log(
    `tasks:experiment: ${found.lines} attempt lines → ${found.attempts} attempts in ${found.results.length} slots; ${found.poolFound} of ${all.length} pool tasks found${found.poolMissing.length ? ` (missing: ${found.poolMissing.slice(0, 5).join(', ')}…)` : ''}`,
  );
  const r: ResultsFile = {
    updated: new Date(systemClock.now()).toISOString(),
    size: found.results.length,
    models: modelsOf(found.results),
    maxAttempts: TASK_PARAMS.maxAttempts,
    solverRuns: config.solverRuns,
    results: found.results,
    source: 'logs',
    logs: {
      files: found.used.length,
      lines: found.lines,
      attempts: found.attempts,
      poolTasks: all.length,
      poolFound: found.poolFound,
    },
  };
  writeJson(files.logsResults, r);
  writeReport(r);
} else if (command === 'recheck') {
  const { all } = poolOf();
  const todo = toRecheck(all);
  const file: RecheckFile = existsSync(files.recheck)
    ? readJson<RecheckFile>(files.recheck)
    : {
        updated: '',
        model: RECHECK_MODEL,
        solverRuns: config.solverRuns,
        tokens: { in: 0, out: 0 },
        tasks: {},
      };
  if (values.apply) {
    if (!existsSync(files.recheck)) fail('no recheck.json: run "recheck" first');
    const open = Object.values(file.tasks).filter(
      (t) => recheckVerdict(t, file.solverRuns) === null,
    ).length;
    if (open > 0) fail(`${open} tasks are not decided yet: run "recheck" until none is open`);
    applyRecheck(file);
  } else {
    if (!mock && config.roles.solver.model !== RECHECK_MODEL)
      fail(`the solver in config.json is ${config.roles.solver.model}, not ${RECHECK_MODEL}`);
    console.log(
      `tasks:experiment: recheck: ${todo.length} pool tasks were not solved by ${RECHECK_MODEL}`,
    );
    if (todo.length) {
      const { makeClient, log } = clientsFor('recheck');
      let client: RoleClient;
      try {
        client = makeClient('solver', config.roles.solver);
      } catch (e) {
        fail((e as Error).message);
      }
      log({ type: 'run', experiment: 'T6b recheck', model: RECHECK_MODEL, tasks: todo.length });
      const save = (f: RecheckFile) => {
        f.updated = new Date(systemClock.now()).toISOString();
        writeJson(files.recheck, f);
      };
      try {
        await recheckPass(todo, file, {
          client: client!,
          templates: loadTemplates(),
          solverRuns: file.solverRuns,
          batch: config.batch.solver,
          save,
        });
      } catch (e) {
        if (e instanceof QuotaExhausted)
          fail(
            `${e.message}; progress saved in ${files.recheck}. The daily quota is renewed at 00:00 UTC: run the same command again after that`,
            3,
          );
        fail((e as Error).stack ?? String(e));
      }
    }
    const s = recheckSummary(todo, file, file.solverRuns);
    console.log(
      `tasks:experiment: recheck by ${RECHECK_MODEL}: passed ${s.passed} of ${s.total}, failed ${s.failed}, open ${s.open}${s.open ? ' (run again for them)' : ''}; ${files.recheck}`,
    );
    for (const l of CEFR_LEVELS) {
      const ts = todo.filter((t) => t.cefr === l);
      if (ts.length)
        console.log(
          `  ${l}: ${ts.filter((t) => recheckVerdict(file.tasks[t.id], file.solverRuns) === true).length} of ${ts.length} passed`,
        );
    }
    console.log(
      'tasks:experiment: the pool is unchanged; "recheck --apply" changes it, after the owner has seen these numbers',
    );
  }
} else fail(`unknown command "${command}"`);

/** The app's pool (packages/content/src/tasks/en), retired tasks left out of the usable ones. */
function poolOf() {
  const tasksDir = join(root, 'packages/content/src/tasks');
  const all: GapTask[] = CEFR_LEVELS.flatMap((l: Cefr) => {
    const f = join(tasksDir, 'en', `${l}.json`);
    return existsSync(f) ? readJson<GapTask[]>(f) : [];
  });
  const retired = new Set(readJson<string[]>(join(tasksDir, 'retired.json')));
  return {
    all: all.filter((t) => !retired.has(t.id)),
    byLemma: usableByLemma(all, retired, { adapter, lexicon }),
    pool: new Map(all.map((t) => [t.id, t])),
    size: all.filter((t) => !retired.has(t.id)).length,
  };
}

/** The models the data name, by role: one id, or each with the number of attempts it answered. */
function modelsOf(results: readonly ComboResult[]): ResultsFile['models'] {
  const of = (role: Role) => {
    const n = new Map<string, number>();
    for (const r of results)
      for (const a of r.attempts) {
        const m = a.models[role];
        if (m) n.set(m, (n.get(m) ?? 0) + 1);
      }
    const list = [...n.entries()].sort((a, b) => b[1] - a[1]);
    return list.length === 1
      ? `\`${list[0]![0]}\``
      : list.map(([m, c]) => `\`${m}\` (${c} attempts)`).join(', ') || '—';
  };
  return { generator: of('generator'), judge: of('judge'), solver: of('solver'), shadow: null };
}

/** The Markdown report from a results file (the T6 run's or the logs'), with what else is on disk. */
function writeReport(r: ResultsFile) {
  const { byLemma, pool, size } = poolOf();
  const ctx = { adapter, lexicon };
  const rows = xConfig.c5b.levels.map((level) =>
    profileStudy(byLemma, level, ctx, { profiles: xConfig.c5b.profiles, seed: xConfig.seed }),
  );
  const ratingsOf = <T>(sheet: string) =>
    Object.fromEntries(
      (existsSync(files.ratings) ? readdirSync(files.ratings) : [])
        .filter((f) => f.startsWith(`${sheet}-`) && f.endsWith('.json'))
        .map((f) => [f.slice(sheet.length + 1, -5), readJson<T[]>(join(files.ratings, f))]),
    );
  const c5Items = existsSync(files.c5bItems) ? readJson<C5bItem[]>(files.c5bItems) : null;
  const fromLogs = r.source === 'logs';
  const recheck = existsSync(files.recheck) ? readJson<RecheckFile>(files.recheck) : null;
  const md = experimentReport({
    source: fromLogs ? 'logs' : 'run',
    ...(r.logs ? { logs: r.logs } : {}),
    recheck: recheck
      ? {
          model: recheck.model,
          solverRuns: recheck.solverRuns,
          rows: Object.values(recheck.tasks).map((t) => ({
            level: t.level,
            was: t.was,
            verdict: recheckVerdict(t, recheck.solverRuns),
          })),
        }
      : null,
    date: dayIn(systemClock.now(), 'UTC'),
    size: r.size,
    maxAttempts: r.maxAttempts,
    solverRuns: r.solverRuns,
    models: r.models,
    results: fromLogs
      ? r.results
      : withShadow(
          r.results,
          existsSync(files.shadow) ? readJson<ShadowFile>(files.shadow) : {},
          r.solverRuns,
        ),
    items: existsSync(files.tasksItems) ? readJson<TaskItem[]>(files.tasksItems) : null,
    ratings: ratingsOf('tasks'),
    c5b: {
      rows,
      params: PROFILE_PARAMS,
      theta: TASK_PARAMS.theta,
      items: c5Items,
      ratings: ratingsOf('c5b'),
      picks: new Map((c5Items ?? []).map((i) => [i.item, pickOfItem(i, pool, ctx, xConfig.seed)])),
    },
    prices: xConfig.prices,
    pricesNote: xConfig.pricesNote,
    poolSize: size,
  });
  mkdirSync(join(files.report, '..'), { recursive: true });
  writeFileSync(files.report, `${md}\n`);
  console.log(
    `tasks:experiment: report → ${files.report} (${r.results.length}${fromLogs ? ' slots' : `/${r.size} combinations`})`,
  );
}

/** The pool after the recheck: the passed keep the 120b as their solver, the failed go. */
function applyRecheck(file: RecheckFile) {
  const tasksDir = join(root, 'packages/content/src/tasks/en');
  let passed = 0;
  let removed = 0;
  const changed: string[] = [];
  for (const l of CEFR_LEVELS) {
    const f = join(tasksDir, `${l}.json`);
    if (!existsSync(f)) continue;
    const tasks = readJson<GapTask[]>(f);
    const kept: GapTask[] = [];
    for (const t of tasks) {
      const rec = file.tasks[t.id];
      const v =
        rec && t.meta.solver !== RECHECK_MODEL ? recheckVerdict(rec, file.solverRuns) : null;
      if (v === false) removed++;
      else {
        if (v === true) {
          t.meta.solver = RECHECK_MODEL;
          passed++;
        }
        kept.push(t);
      }
    }
    if (kept.length !== tasks.length || passed > 0) {
      writeFileSync(f, `${JSON.stringify(kept, null, 2)}\n`);
      changed.push(f);
    }
  }
  console.log(
    `tasks:experiment: applied: ${passed} tasks now carry ${RECHECK_MODEL}, ${removed} removed from the pool. Next: pnpm exec prettier --write on ${changed.length} pool files`,
  );
}
