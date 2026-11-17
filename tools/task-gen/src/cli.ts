// pnpm tasks:generate --level B1 [--limit 20] [--variants 3] [--lemma achieve] [--dry-run]
//                     [--provider mock] [--out <folder>] [--no-cache] [--config <file>]
// Writes gap tasks for the built-in English words of a level and keeps the accepted ones in
// packages/content/src/tasks/en/<level>.json (docs/LLM_TASKS_PLAN.md, "T2 design").
// Exit codes: 1 error, 3 a day's quota is used up (rerun the same command tomorrow).
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { adapterFor, builtinCatalog, loadLexicon } from '@vocabx/content';
import {
  type GapTask,
  READING_LEVELS,
  TASK_PARAMS,
  cefrSchema,
  parseBlocklist,
  systemClock,
  translationIndex,
} from '@vocabx/core';
import { type Cache, fileCache, noCache } from './cache';
import { type RoleClient, estimateTokens, roleClient } from './client';
import { ROLES, type Role, limitsFor, loadConfig, mockConfig } from './config';
import { loadEnv } from './env';
import { QuotaExhausted, RateLimiter, dayIn, fileUsageStore, memoryUsageStore } from './limiter';
import { fileLogger } from './log';
import { runPipeline } from './pipeline';
import { type GeneratorItem, generatorPrompt, loadFeedback, loadTemplates } from './prompts';
import { createProvider, mockProvider } from './providers/index';
import type { Provider } from './providers/types';
import { mergePool, readPool, wordsToDo, writePool } from './pool';

const { values } = parseArgs({
  options: {
    level: { type: 'string' },
    limit: { type: 'string', default: '20' },
    variants: { type: 'string' },
    lemma: { type: 'string' },
    'dry-run': { type: 'boolean', default: false },
    provider: { type: 'string' },
    out: { type: 'string' },
    'no-cache': { type: 'boolean', default: false },
    config: { type: 'string' },
  },
});

const fail = (message: string, code = 1): never => {
  console.error(`tasks: ${message}`);
  process.exit(code);
};

const level = cefrSchema.safeParse(values.level).data ?? fail('--level A1…C2 is required');
const limit = Number(values.limit);
if (!Number.isInteger(limit) || limit < 1) fail('--limit must be a whole number ≥ 1');
if (values.provider !== undefined && values.provider !== 'mock')
  fail('--provider takes only "mock"; the real providers are set per role in config.json');
const mock = values.provider === 'mock';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const home = join(root, 'tools/task-gen');
const base = loadConfig(values.config ?? join(home, 'config.json'));
const config = mock ? mockConfig(base) : base;
const variants = values.variants === undefined ? config.variants : Number(values.variants);
if (!Number.isInteger(variants) || variants < 1) fail('--variants must be a whole number ≥ 1');

const lexicon = (await loadLexicon('en')) ?? fail('no word data for "en"');
const adapter = adapterFor('en');
const words = builtinCatalog().words.filter((w) => w.lang === 'en');
const outDir =
  values.out ?? (mock ? join(home, 'out') : join(root, 'packages/content/src/tasks/en'));
const poolFile = join(outDir, `${level}.json`);
let pool: GapTask[] = readPool(poolFile);
const todo = wordsToDo(words, pool, {
  level,
  variants,
  limit,
  ...(values.lemma ? { lemma: values.lemma } : {}),
});
const templates = loadTemplates();
const clock = systemClock;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const store = mock ? memoryUsageStore() : fileUsageStore(join(home, 'cache/usage.json'));

const have = (lemma: string) => pool.filter((t) => t.lemma === lemma).length;
const slots = todo.reduce((s, w) => s + variants - have(w.lemma), 0);
console.log(
  `tasks: ${level}, ${todo.length} lemmas, ${slots} slots (V = ${variants}, K = ${TASK_PARAMS.maxAttempts}) → ${poolFile}`,
);

const limiters = new Map<string, RateLimiter>();
const limiterOf = (role: Role) => {
  const r = config.roles[role];
  const key = `${r.provider}:${r.model}`;
  let l = limiters.get(key);
  if (!l)
    limiters.set(
      key,
      (l = new RateLimiter(key, limitsFor(config, r.provider, r.model), { clock, sleep, store })),
    );
  return l;
};

if (values['dry-run']) {
  // The first wave's generator prompts, without calling anything.
  const items = todo.map((w, i): GeneratorItem => ({
    id: String((i % config.batch.generator) + 1),
    lemma: w.lemma,
    pos: w.pos ?? 'other',
    cefr: level,
    meaning: w.translations.uk ?? [],
    minWords: TASK_PARAMS.minWords,
    maxWords: READING_LEVELS[level].longestSentence,
    avoid: w.examples.map((e) => e.text),
  }));
  let tokens = 0;
  let calls = 0;
  for (let i = 0; i < items.length; i += config.batch.generator) {
    const p = generatorPrompt(templates.generator, items.slice(i, i + config.batch.generator));
    tokens += estimateTokens(p.system + p.user);
    calls++;
  }
  console.log(`dry run: lemmas ${todo.map((w) => w.lemma).join(', ') || '—'}`);
  console.log(
    `dry run: first wave ${calls} generator calls, ≈ ${tokens} prompt tokens (estimate: characters / 4)`,
  );
  for (const role of ROLES) {
    const l = limiterOf(role);
    const left = l.left();
    console.log(
      `dry run: ${role} ${l.key}: today ${left.requests} requests, ${left.tokens} tokens left`,
    );
  }
  process.exit(0);
}

const env = mock ? {} : loadEnv(join(home, '.env.local'));
let mockInstance: Provider | undefined;
const providers = new Map<string, Provider>();
const cache: Cache = mock || values['no-cache'] ? noCache : fileCache(join(home, 'cache/requests'));
const runId = new Date(clock.now()).toISOString().slice(11, 19).replace(/:/g, '');
const logFile = join(
  home,
  'log',
  `${dayIn(clock.now(), 'UTC')}-${level}-${runId}${mock ? '-mock' : ''}.jsonl`,
);
const log = fileLogger(logFile, clock);

const clients = {} as Record<Role, RoleClient>;
for (const role of ROLES) {
  const r = config.roles[role];
  const key = `${r.provider}:${r.model}`;
  let provider = providers.get(key);
  if (!provider) {
    try {
      provider = createProvider(r.provider, r.model, {
        env,
        mock: () => (mockInstance ??= mockProvider({ words, lexicon })),
      });
    } catch (e) {
      fail((e as Error).message);
    }
    providers.set(key, provider!);
  }
  clients[role] = roleClient(role, r, {
    provider: provider!,
    limiter: limiterOf(role),
    cache,
    clock,
    sleep,
    log,
    retry: config.retry,
  });
}

const sha = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 8);
log({
  type: 'run',
  level,
  limit,
  variants,
  lemmas: todo.map((w) => w.lemma),
  roles: config.roles,
  params: TASK_PARAMS,
  batch: config.batch,
  solverRuns: config.solverRuns,
  prompts: Object.fromEntries(ROLES.map((r) => [r, sha(templates[r].system + templates[r].user)])),
});

try {
  const summary = await runPipeline(todo, pool, {
    level,
    adapter,
    lexicon,
    translations: translationIndex(words),
    blocklist: parseBlocklist(readFileSync(join(home, 'blocklist.txt'), 'utf8')),
    templates,
    feedback: loadFeedback(),
    clients,
    batch: config.batch,
    variants,
    solverRuns: config.solverRuns,
    clock,
    log,
    onAccepted: async (tasks) => {
      pool = mergePool(pool, tasks);
      await writePool(poolFile, pool);
    },
  });
  log({ type: 'summary', ...summary });
  const firstTry = summary.slots ? summary.acceptedAt[0]! / summary.slots : 0;
  console.log(
    `tasks: accepted ${summary.accepted} of ${summary.slots} slots (fallback ${summary.fallback}), ` +
      `${summary.attempts} attempts, by attempt ${summary.acceptedAt.join(' / ')}, ` +
      `first-attempt acceptance ${(firstTry * 100).toFixed(1)}%`,
  );
  const fails = Object.entries(summary.failures).sort((a, b) => b[1] - a[1]);
  console.log(`tasks: failed criteria ${fails.map(([k, n]) => `${k} ${n}`).join(', ') || '—'}`);
  for (const role of ROLES) {
    const c = summary.calls[role];
    console.log(
      `tasks: ${role} ${config.roles[role].model}: ${c.live} calls (+${c.cached} cached), ${c.tokensIn} in / ${c.tokensOut} out tokens`,
    );
  }
  console.log(`tasks: pool ${pool.length} tasks; log ${logFile}`);
} catch (e) {
  if (e instanceof QuotaExhausted) {
    log({ type: 'summary', stopped: e.message });
    fail(`${e.message}; the pool is saved, rerun the same command tomorrow`, 3);
  }
  log({ type: 'summary', error: (e as Error).message });
  fail((e as Error).message);
}
