import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { adapterFor, builtinCatalog, loadLexicon } from '@vocabx/content';
import {
  type GapTask,
  gapTaskSchema,
  hashString,
  manualClock,
  parseBlocklist,
  translationIndex,
} from '@vocabx/core';
import { describe, expect, test } from 'vitest';
import { type Cache, memoryCache } from './cache';
import { type RoleClient, roleClient } from './client';
import { ROLES, type Role, loadConfig, mockConfig } from './config';
import { RateLimiter, memoryUsageStore } from './limiter';
import { type LogLine, memoryLogger } from './log';
import { type PipelineContext, runPipeline } from './pipeline';
import { loadFeedback, loadTemplates } from './prompts';
import { type MockOptions, mockProvider } from './providers/mock';
import type { CompletionRequest, Provider } from './providers/types';

const lexicon = (await loadLexicon('en'))!;
const words = builtinCatalog().words.filter((w) => w.lang === 'en');
const b1 = words.filter((w) => w.cefr === 'B1').sort((a, b) => a.lemma.localeCompare(b.lemma));
const config = mockConfig(loadConfig(fileURLToPath(new URL('../config.json', import.meta.url))));
const blocklist = parseBlocklist(
  readFileSync(new URL('../blocklist.txt', import.meta.url), 'utf8'),
);
const templates = loadTemplates();
const feedback = loadFeedback();

/** A provider that records its requests and may rewrite the replies. */
function spy(
  inner: Provider,
  rewrite?: (req: CompletionRequest, text: string, n: number) => string,
) {
  const requests: CompletionRequest[] = [];
  const provider: Provider = {
    ...inner,
    complete: async (req) => {
      requests.push(req);
      const r = await inner.complete(req);
      const n = requests.filter((q) => q.role === req.role).length;
      return rewrite ? { ...r, text: rewrite(req, r.text, n) } : r;
    },
  };
  return { provider, requests, of: (role: Role) => requests.filter((r) => r.role === role) };
}

function build(provider: Provider, opts: { cache?: Cache; variants?: number } = {}) {
  const clock = manualClock(Date.UTC(2026, 10, 17, 12));
  const sleep = async (ms: number) => clock.advance(ms);
  const log = memoryLogger();
  const cache = opts.cache ?? memoryCache();
  const store = memoryUsageStore();
  const clients = Object.fromEntries(
    ROLES.map((role) => [
      role,
      roleClient(role, config.roles[role], {
        provider,
        limiter: new RateLimiter(role, { rpm: 1000, resetTz: 'UTC' }, { clock, sleep, store }),
        cache,
        clock,
        sleep,
        log,
        retry: config.retry,
      }),
    ]),
  ) as Record<Role, RoleClient>;
  const accepted: GapTask[] = [];
  const ctx: PipelineContext = {
    level: 'B1',
    adapter: adapterFor('en'),
    lexicon,
    translations: translationIndex(words),
    blocklist,
    templates,
    feedback,
    clients,
    batch: config.batch,
    variants: opts.variants ?? 1,
    solverRuns: config.solverRuns,
    clock,
    log,
    onAccepted: (t) => void accepted.push(...t),
  };
  return { ctx, log, accepted };
}

const mock = (o: Partial<MockOptions> = {}) => mockProvider({ words, lexicon, ...o });
const attempts = (lines: LogLine[]) =>
  lines.filter((l) => l.type === 'attempt') as (LogLine & Record<string, unknown>)[];

describe('runPipeline with the mock provider', () => {
  test('accepts valid tasks; a failed first attempt is retried with the feedback', async () => {
    const s = spy(mock());
    const { ctx, log, accepted } = build(s.provider, { variants: 2 });
    const todo = b1.slice(0, 8);
    const summary = await runPipeline(todo, [], ctx);

    expect(summary.slots).toBe(16);
    expect(summary.accepted + summary.fallback).toBe(16);
    expect(accepted.length).toBe(summary.accepted);
    expect(summary.accepted).toBeGreaterThanOrEqual(14);
    for (const t of accepted) expect(gapTaskSchema.safeParse(t).success).toBe(true);
    expect(new Set(accepted.map((t) => t.id)).size).toBe(accepted.length);

    // The mock spoils the first attempt of every fourth lemma.
    const spoiled = todo.find((w) => hashString(w.lemma) % 4 === 0)!;
    const lines = attempts(log.lines).filter((l) => l.lemma === spoiled.lemma && l.variant === 1);
    expect(lines.map((l) => [l.attempt, l.failed])).toEqual([
      [1, ['answerNotWord']],
      [2, []],
    ]);
    const retry = s.of('generator').find((r) => r.user.includes(feedback.answerNotWord!));
    expect(retry?.user).toContain(`"lemma":"${spoiled.lemma}"`);

    // Batches as configured: 5 lemmas a generator call, 10 tasks a judge or solver call.
    for (const r of s.of('generator')) expect((r.input as unknown[]).length).toBeLessThanOrEqual(5);
    for (const r of [...s.of('judge'), ...s.of('solver')])
      expect((r.input as unknown[]).length).toBeLessThanOrEqual(10);
    // Ns = 2: every accepted task was solved twice.
    for (const l of attempts(log.lines).filter((x) => x.accepted)) expect(l.solver).toHaveLength(2);
  });

  test('the solver and the judge never see the key or the lemma', async () => {
    const s = spy(mock());
    const { ctx } = build(s.provider);
    await runPipeline(b1.slice(0, 5), [], ctx);
    for (const r of [...s.of('judge'), ...s.of('solver')]) {
      expect(r.user).not.toMatch(/answer|lemma|correct/i);
      expect(r.user).not.toContain('"id"');
    }
  });

  test('a lemma that fails K times falls back', async () => {
    const lemma = b1[1]!.lemma;
    const { ctx, log } = build(mock({ alwaysFail: [lemma] }));
    const summary = await runPipeline([b1[1]!], [], ctx);
    expect(summary).toMatchObject({ accepted: 0, fallback: 1, attempts: 3 });
    expect(log.lines.filter((l) => l.type === 'fallback')).toEqual([
      { type: 'fallback', level: 'B1', lemma, variant: 1, failed: ['answerNotWord'] },
    ]);
  });

  test('a rerun with the same cache asks no provider and accepts the same tasks', async () => {
    const cache = memoryCache();
    const first = build(mock(), { cache });
    await runPipeline(b1.slice(0, 6), [], first.ctx);
    const s = spy(mock());
    const again = build(s.provider, { cache });
    await runPipeline(b1.slice(0, 6), [], again.ctx);
    expect(s.requests).toHaveLength(0);
    expect(again.accepted.map((t) => t.id)).toEqual(first.accepted.map((t) => t.id));
  });

  test('a pool that already has V tasks of a lemma gets no slot for it; the pool is avoided', async () => {
    const first = build(mock());
    await runPipeline(b1.slice(2, 3), [], first.ctx);
    expect(first.accepted).toHaveLength(1);
    const s = spy(mock());
    const second = build(s.provider, { variants: 2 });
    const summary = await runPipeline(b1.slice(2, 3), first.accepted, second.ctx);
    expect(summary.slots).toBe(1);
    const t = first.accepted[0]!;
    expect(s.of('generator')[0]!.user).toContain(
      JSON.stringify(t.sentence.replace('___', t.answer)),
    );
  });
});

describe('the judge and the cheap checks decide', () => {
  test('a distractor the judge finds fitting fails C4 and is fed back', async () => {
    const s = spy(mock(), (req, text, n) => {
      if (req.role !== 'judge' || n > 1) return text;
      const j = JSON.parse(text) as { tasks: { options: Record<string, { fits: boolean }> }[] };
      for (const t of j.tasks) for (const o of Object.values(t.options)) o.fits = true;
      return JSON.stringify(j);
    });
    const word = b1.find((w) => hashString(w.lemma) % 4 !== 0)!;
    const { ctx, log } = build(s.provider);
    await runPipeline([word], [], ctx);
    const lines = attempts(log.lines);
    expect(lines[0]).toMatchObject({ attempt: 1, failed: ['distractorFits'] });
    expect(lines[0]!.solver).toBeUndefined();
    expect(s.of('generator')[1]!.user).toContain(feedback.distractorFits!);
  });

  test('a sentence too long for the level stops before the judge (Q < Q_min even with C7 = 1)', async () => {
    const long = Array.from({ length: 30 }, () => 'very').join(' ');
    const s = spy(mock(), (req, text) => {
      if (req.role !== 'generator') return text;
      const j = JSON.parse(text) as { tasks: { sentence: string }[] };
      for (const t of j.tasks) t.sentence = `${t.sentence} ${long}`;
      return JSON.stringify(j);
    });
    const word = b1.find((w) => hashString(w.lemma) % 4 !== 0)!;
    const { ctx, log } = build(s.provider);
    const summary = await runPipeline([word], [], ctx);
    expect(s.of('judge')).toHaveLength(0);
    expect(summary.fallback).toBe(1);
    const first = attempts(log.lines)[0]!;
    expect(first).toMatchObject({ early: true, failed: ['lowQuality'], low: ['c5a'] });
    expect(s.of('generator')[1]!.user).toContain(feedback['low.c5a']!.replace(/;$/, ''));
  });
});
