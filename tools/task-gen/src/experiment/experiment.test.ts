import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { adapterFor, builtinCatalog, loadLexicon } from '@vocabx/content';
import {
  CEFR_LEVELS,
  type GapTask,
  manualClock,
  parseBlocklist,
  translationIndex,
} from '@vocabx/core';
import { describe, expect, test } from 'vitest';
import { memoryCache } from '../cache';
import { type RoleClient, roleClient } from '../client';
import { ROLES, type Role, loadConfig, mockConfig } from '../config';
import { RateLimiter, memoryUsageStore } from '../limiter';
import { memoryLogger } from '../log';
import { loadFeedback, loadTemplates } from '../prompts';
import { mockProvider } from '../providers/mock';
import {
  PROFILE_PARAMS,
  c5bItems,
  pickOfItem,
  profileStudy,
  syntheticRecall,
  usableByLemma,
} from './c5b';
import {
  attemptOf,
  c5bCsv,
  logTaskItems,
  parseC5bRatings,
  parseC5bRatingsJson,
  parseCsv,
  parseTaskRatings,
  parseTaskRatingsJson,
  taskItems,
  tasksCsv,
} from './experts';
import { ParseError } from '../parse';
import { resultsFromLogs } from './logs';
import { RECHECK_MODEL, type RecheckFile, recheckPass, recheckSummary, toRecheck } from './recheck';
import { experimentReport, judgeOk, shadowOk, solverOk, solverRunsOf } from './report';
import { type ShadowFile, shadowPass, withShadow } from './shadow';
import { runExperiment } from './run';
import { levelQuotas, sampleCombos } from './sample';
import { cohenKappa, confusion, detection, wilson } from './stats';

const lexicon = (await loadLexicon('en'))!;
const adapter = adapterFor('en');
const words = builtinCatalog().words.filter((w) => w.lang === 'en');
const sample = { size: 400, seed: 'T6', spread: 1, perLemma: 2 };

describe('sampleCombos', () => {
  const combos = sampleCombos(words, sample);
  test('400 distinct combinations, levels within one of the card, a lemma at most twice', () => {
    expect(combos).toHaveLength(400);
    expect(new Set(combos.map((c) => c.key)).size).toBe(400);
    for (const c of combos)
      expect(
        Math.abs(CEFR_LEVELS.indexOf(c.level) - CEFR_LEVELS.indexOf(c.cardLevel)),
      ).toBeLessThanOrEqual(1);
    const uses = new Map<string, number>();
    for (const c of combos) uses.set(c.lemma, (uses.get(c.lemma) ?? 0) + 1);
    expect(Math.max(...uses.values())).toBeLessThanOrEqual(2);
  });
  test('equal shares where the words allow (C2 has only C1 and C2 words)', () => {
    const by = Object.fromEntries(
      CEFR_LEVELS.map((l) => [l, combos.filter((c) => c.level === l).length]),
    );
    expect(by).toEqual({ A1: 68, A2: 68, B1: 68, B2: 68, C1: 68, C2: 60 });
  });
  test('the same seed gives the same sample, another seed another order', () => {
    expect(sampleCombos(words, sample)).toEqual(combos);
    expect(sampleCombos(words, { ...sample, seed: 'x' }).map((c) => c.key)).not.toEqual(
      combos.map((c) => c.key),
    );
  });
  test('levelQuotas caps a scarce level and gives the rest to the others', () => {
    expect(levelQuotas({ A1: 100, A2: 100, B1: 5, B2: 0, C1: 100, C2: 100 }, 45)).toEqual({
      A1: 10,
      A2: 10,
      B1: 5,
      B2: 0,
      C1: 10,
      C2: 10,
    });
  });
});

describe('statistics', () => {
  test("Cohen's κ: a textbook case and the edge cases", () => {
    // 50 items: both yes 20, a yes b no 5, a no b yes 10, both no 15 → p_o 0.7, p_e 0.5, κ 0.4.
    const a = [...(Array(25).fill('y') as string[]), ...(Array(25).fill('n') as string[])];
    const b = [
      ...(Array(20).fill('y') as string[]),
      ...(Array(5).fill('n') as string[]),
      ...(Array(10).fill('y') as string[]),
      ...(Array(15).fill('n') as string[]),
    ];
    expect(cohenKappa(a, b)).toBeCloseTo(0.4, 10);
    expect(cohenKappa([], [])).toBeNull();
    expect(cohenKappa(['x', 'x'], ['x', 'x'])).toBe(1);
    expect(() => cohenKappa(['x'], [])).toThrow();
  });
  test('Wilson interval and the detection figures', () => {
    const [lo, hi] = wilson(60, 100);
    expect(lo).toBeCloseTo(0.502, 3);
    expect(hi).toBeCloseTo(0.691, 3);
    expect(wilson(0, 0)).toEqual([0, 1]);
    const c = confusion([
      { bad: true, flagged: true },
      { bad: true, flagged: false },
      { bad: false, flagged: true },
      { bad: false, flagged: false },
      { bad: false, flagged: false },
    ]);
    expect(c).toEqual({ tp: 1, fp: 1, fn: 1, tn: 2 });
    expect(detection(c)).toMatchObject({ precision: 0.5, recall: 0.5, passedGood: 2 / 3, n: 5 });
  });
});

describe('the experts sheets', () => {
  test('CSV: quotes, ";" from Excel, a BOM', () => {
    expect(parseCsv('﻿a;b\r\n"x; ""y""";2\r\n')).toEqual([
      ['a', 'b'],
      ['x; "y"', '2'],
    ]);
    expect(parseCsv('a,b\n1,"two\nlines"\n')).toEqual([
      ['a', 'b'],
      ['1', 'two\nlines'],
    ]);
  });
});

/** The mock pipeline on a few combinations, then the shadow solver. */
async function mockRun(n: number) {
  const config = mockConfig(
    loadConfig(fileURLToPath(new URL('../../config.json', import.meta.url))),
  );
  const clock = manualClock(Date.UTC(2026, 10, 18, 12));
  const sleep = async (ms: number) => clock.advance(ms);
  const log = memoryLogger();
  const provider = mockProvider({ words, lexicon });
  const cache = memoryCache();
  const store = memoryUsageStore();
  const make = (role: Role, model = 'mock') =>
    roleClient(
      role,
      { ...config.roles[role], model },
      {
        provider,
        limiter: new RateLimiter(
          `${role}${model}`,
          { rpm: 100000, resetTz: 'UTC' },
          { clock, sleep, store },
        ),
        cache,
        clock,
        sleep,
        log,
        retry: config.retry,
      },
    );
  const clients = Object.fromEntries(ROLES.map((r) => [r, make(r)])) as Record<Role, RoleClient>;
  const combos = sampleCombos(words, sample).slice(0, n);
  const { results } = await runExperiment(combos, {
    words,
    base: {
      adapter,
      lexicon,
      translations: translationIndex(words),
      blocklist: parseBlocklist(
        readFileSync(new URL('../../blocklist.txt', import.meta.url), 'utf8'),
      ),
      templates: loadTemplates(),
      feedback: loadFeedback(),
      clients,
      batch: { generator: 1, judge: 1, solver: 1 },
      solverRuns: 2,
      clock,
    },
    log,
    chunk: 4,
  });
  // The ablation pass, as `tasks:experiment shadow` runs it; the first answer of each task is
  // lost once, to see that a second pass asks only for it.
  const shadowClient = make('solver', 'mock-shadow');
  let lost = 0;
  const flaky: RoleClient = {
    ...shadowClient,
    call: (prompt, parse, meta) =>
      lost++ % 3 === 0
        ? Promise.reject(new ParseError('lost'))
        : shadowClient.call(prompt, parse, meta),
  };
  const shadow: ShadowFile = {};
  const deps = { templates: loadTemplates(), solverRuns: 2, save: () => undefined };
  const first = await shadowPass(results, shadow, { ...deps, client: flaky });
  const second = await shadowPass(results, shadow, { ...deps, client: shadowClient });
  return { results: withShadow(results, shadow, 2), log, first, second };
}

describe('runExperiment (mock)', async () => {
  const { results, log, first, second } = await mockRun(12);
  test('one result a combination; every first attempt with a task has the judge and both solvers', () => {
    expect(results).toHaveLength(12);
    for (const r of results) {
      const a = r.attempts[0]!;
      expect(r.attempts.length).toBeGreaterThanOrEqual(1);
      expect(r.attempts.length).toBeLessThanOrEqual(3);
      if (!a.task) continue;
      expect(judgeOk(a)).not.toBeNull();
      expect(solverOk(a, 2)).not.toBeNull();
      expect(shadowOk(a, 2)).not.toBeNull();
      // The shadow solver got the very option orders of the cross-family one.
      expect(a.shadow!.solver.map((s) => s.letters)).toEqual(solverRunsOf(a).map((s) => s.letters));
    }
  });
  test('a second shadow pass asks only what the first could not read', () => {
    expect(first.answered).toBeLessThan(first.asked);
    expect(second.asked).toBe(first.asked - first.answered);
    expect(second.answered).toBe(second.asked);
  });
  test('one item a call, and the probe does not change what is accepted', async () => {
    const calls = log.lines.filter((l) => l.type === 'call');
    for (const c of calls) expect(c.items).toBe(1);
    for (const r of results) {
      expect(r.accepted).toBe(r.attempts.some((a) => a.accepted));
      // A task the cheap checks failed is never accepted, whatever the probe's judge said.
      for (const a of r.attempts) if (a.failed.length) expect(a.accepted).toBe(false);
    }
  });
  test('the report runs on the results with two experts, and κ / C4 are filled', () => {
    const items = taskItems(results, 'T6');
    expect(items.length).toBe(results.filter((r) => r.attempts[0]?.task).length);
    const csv = tasksCsv(items);
    const fill = (verdict: (i: number) => string) =>
      csv
        .split('\r\n')
        .map((line, i) =>
          i === 0 || !line ? line : line.replace(/,,,,$/, `,${verdict(i)},yes,так,`),
        )
        .join('\r\n');
    const one = parseTaskRatings(
      fill(() => 'fits'),
      items,
    );
    const two = parseTaskRatings(
      fill((i) => (i % 3 ? 'fits' : 'ambiguous')),
      items,
    );
    expect(one.errors).toEqual([]);
    expect(two.ratings.filter((r) => r.verdict === 'ambiguous').length).toBeGreaterThan(0);
    expect(
      parseTaskRatings(
        fill(() => 'maybe'),
        items,
      ).errors[0],
    ).toMatch(/verdict 'maybe'/);

    // The same sheet as JSON gives the same ratings; the checks of the CSV hold for it too.
    const rows = items.map((it, i) => ({
      item: it.item,
      verdict: i % 3 ? 'fits' : 'ambiguous',
      level_ok: true,
      grammar_ok: true,
      comment: '',
    }));
    const fromJson = parseTaskRatingsJson(JSON.stringify(rows), items);
    expect(fromJson.errors).toEqual([]);
    expect(fromJson.ratings.length).toBe(items.length);
    const bad = (patch: (r: (typeof rows)[number][]) => unknown) =>
      parseTaskRatingsJson(JSON.stringify(patch(structuredClone(rows))), items).errors.join('|');
    expect(bad((r) => [...r, { ...r[0]!, item: 'T999' }])).toMatch(/unknown item 'T999'/);
    expect(bad((r) => [...r, r[0]])).toMatch(/twice/);
    expect(bad((r) => r.map((x, i) => (i ? x : { ...x, verdict: 'maybe' })))).toMatch(
      /verdict 'maybe'/,
    );
    expect(bad((r) => r.map((x, i) => (i ? x : { ...x, level_ok: '' })))).toMatch(/level_ok ''/);
    expect(bad((r) => r.map((x, i) => (i ? x : { ...x, verdict: '' })))).toMatch(/verdict ''/);
    expect(bad(() => ({ not: 'an array' }))).toMatch(/array/);
    expect(parseTaskRatingsJson('{oops', items).errors[0]).toMatch(/not JSON/);

    const byLemma = usableByLemma(pool, new Set(), { adapter, lexicon });
    const c5 = c5bItems(byLemma, ['B1'], 3, 'T6');
    const c5json = c5.map((i, n) => ({ item: i.item, easiest: (n % 3) + 1 }));
    expect(parseC5bRatingsJson(JSON.stringify(c5json), c5).errors).toEqual([]);
    expect(
      parseC5bRatingsJson(JSON.stringify([{ item: c5[0]!.item, easiest: 4 }]), c5).errors[0],
    ).toMatch(/easiest '4'/);
    const c5csv = c5bCsv(c5).replace(/,,\r\n/g, ',2,\r\n');
    const c5r = parseC5bRatings(c5csv, c5);
    expect(c5r.errors).toEqual([]);
    const md = experimentReport({
      date: '2026-11-18',
      size: 400,
      maxAttempts: 3,
      solverRuns: 2,
      models: { generator: 'g', judge: 'j', solver: 's', shadow: 'sh' },
      results,
      items,
      ratings: { e1: one.ratings, e2: two.ratings },
      c5b: {
        rows: [],
        params: PROFILE_PARAMS,
        theta: 0.8,
        items: c5,
        ratings: { e1: c5r.ratings, e2: c5r.ratings },
        picks: new Map(
          c5.map((i) => [
            i.item,
            pickOfItem(i, new Map(pool.map((t) => [t.id, t])), { adapter, lexicon }, 'T6'),
          ]),
        ),
      },
      prices: { g: { in: 1, out: 2 }, j: { in: 1, out: 2 } },
      pricesNote: '',
      poolSize: 1185,
    });
    expect(md).toContain("Cohen's κ");
    expect(md).toContain('**C4** = judge ∧ cross-family solver');
    expect(md).toContain('the run is not finished');
    expect(md).toMatch(/Agreement between the experts .*: 1\.00/);
  });
});

const pool: GapTask[] = CEFR_LEVELS.flatMap(
  (l) =>
    JSON.parse(
      readFileSync(
        new URL(`../../../../packages/content/src/tasks/en/${l}.json`, import.meta.url),
        'utf8',
      ),
    ) as GapTask[],
);

describe('C5b offline', () => {
  const ctx = { adapter, lexicon };
  test('a synthetic learner: nothing at or below the level, the same R for the same seed', () => {
    const a = syntheticRecall(ctx, 'B1', 's');
    const b = syntheticRecall(ctx, 'B1', 's');
    expect(a('family')).toBeUndefined();
    const hard = ['ubiquitous', 'meticulous', 'ambiguous', 'reluctant', 'inevitable', 'scrutiny'];
    expect(hard.map(a)).toEqual(hard.map(b));
    for (const r of hard.map(a)) if (r !== undefined) expect(r > 0 && r <= 1).toBe(true);
  });
  test('pickTask never reads worse than a random variant', () => {
    const row = profileStudy(usableByLemma(pool, new Set(), ctx), 'B1', ctx, {
      profiles: 3,
      seed: 't',
    });
    expect(row.words).toBeGreaterThan(10);
    expect(row.meanGain).toBeGreaterThanOrEqual(0);
    expect(row.c5bPick).toBeGreaterThanOrEqual(row.c5bRandom);
    expect(row.beatsRandom).toBeGreaterThanOrEqual(0);
  });
});

// --- T6b: the logs, the sheet from them, the recheck -----------------------------------------------

const line = (o: object) => JSON.stringify({ t: 'x', type: 'attempt', ...o });
const att = (
  level: string,
  lemma: string,
  variant: number,
  attempt: number,
  o: { id?: string; sentence?: string; accepted?: boolean; judge?: boolean } = {},
) =>
  line({
    level,
    lemma,
    pos: 'noun',
    variant,
    attempt,
    accepted: o.accepted ?? false,
    failed: o.accepted ? [] : ['lowQuality'],
    task: {
      lemma,
      pos: 'noun',
      sentence: o.sentence ?? `A ___ of ${lemma} ${variant}.`,
      answer: lemma,
      distractors: ['x1', 'x2', 'x3'],
    },
    scores: { c5a: 1, c6: 1, c7: 1, q: 1 },
    ...(o.judge === false
      ? {}
      : {
          judge: {
            letters: { A: lemma, B: 'x1', C: 'x2', D: 'x3' },
            verdict: {
              options: {
                A: { fits: true, pos: 'noun', same: [] },
                B: { fits: false, pos: 'noun', same: [] },
                C: { fits: false, pos: 'noun', same: [] },
                D: { fits: false, pos: 'noun', same: [] },
              },
              grammar: 1,
              levelOk: true,
              unsafe: false,
            },
          },
        }),
    tokens: { generator: { in: 10, out: 5 } },
    models: { generator: 'g', judge: 'j', solver: 's' },
    ...(o.id ? { id: o.id } : {}),
  });

describe('resultsFromLogs', () => {
  const pool = new Set(['id-a', 'id-b', 'id-c']);
  const logs = [
    {
      name: '2026-11-17-B1-100000.jsonl',
      text: att('B1', 'pilot', 1, 1, { accepted: true, id: 'id-a' }),
    },
    {
      name: '2026-11-18-B1-100000-mock.jsonl',
      text: att('B1', 'mock', 1, 1, { accepted: true, id: 'id-b' }),
    },
    {
      name: '2026-11-18-experiment-100000.jsonl',
      text: att('B1', 'exp', 1, 1, { accepted: true, id: 'id-b' }),
    },
    // A run whose accepted tasks are not in the pool.
    {
      name: '2026-11-18-B1-110000.jsonl',
      text: att('B1', 'lost', 1, 1, { accepted: true, id: 'zzz' }),
    },
    // The pool run: a slot of two attempts; the last line was cut by a stopped process.
    {
      name: '2026-11-18-B1-120000.jsonl',
      text: [
        att('B1', 'cat', 1, 1, { sentence: 'first', judge: false }),
        att('B1', 'cat', 1, 2, { accepted: true, id: 'id-a', sentence: 'second' }),
        att('B1', 'dog', 1, 1, { accepted: true, id: 'id-b' }),
        '{"type":"attempt","lev',
      ].join('\n'),
    },
    // The rerun after exit code 3: the same lines again, the first one now with a judge verdict.
    {
      name: '2026-11-18-B1-130000.jsonl',
      text: [
        att('B1', 'cat', 1, 1, { sentence: 'first' }),
        att('B1', 'cat', 1, 2, { accepted: true, id: 'id-a', sentence: 'second' }),
        att('B1', 'dog', 1, 1, { accepted: true, id: 'id-b' }),
      ].join('\n'),
    },
    {
      name: '2026-11-18-A1-090000.jsonl',
      text: att('A1', 'cat', 1, 1, { accepted: true, id: 'id-c' }),
    },
    // An earlier pilot of the same lemma and variant that wrote another sentence: its own slot.
    {
      name: '2026-11-18-B1-140000.jsonl',
      text: att('B1', 'cat', 1, 1, { accepted: true, id: 'id-c', sentence: 'pilot' }),
    },
  ];
  const r = resultsFromLogs(logs, pool, new Map([['cat', 'w-cat']]));
  test('only the logs the pool was built from; pilots, experiment, mock and foreign runs stay out', () => {
    expect(r.used).toEqual([
      '2026-11-18-A1-090000.jsonl',
      '2026-11-18-B1-120000.jsonl',
      '2026-11-18-B1-130000.jsonl',
      '2026-11-18-B1-140000.jsonl',
    ]);
    expect(r.skipped.map((k) => k.name).sort()).toEqual([
      '2026-11-17-B1-100000.jsonl',
      '2026-11-18-B1-100000-mock.jsonl',
      '2026-11-18-B1-110000.jsonl',
      '2026-11-18-experiment-100000.jsonl',
    ]);
  });
  test('the rerun after exit code 3 folds into one slot, the last record wins', () => {
    const cat = r.results.find((x) => x.key === 'B1|cat|1')!;
    expect(cat.attempts.map((a) => a.attempt)).toEqual([1, 2]);
    expect(cat.accepted).toBe(true);
    expect(cat.attempts[0]!.judge).toBeDefined();
    expect(cat.wordId).toBe('w-cat');
    expect(cat.cardLevel).toBe('B1');
    expect(r.results.find((x) => x.key === 'B1|dog|1')!.attempts).toHaveLength(1);
    expect(r.lines).toBe(1 + 1 + 3 + 3);
  });
  test('a chain that starts with another sentence is a slot of its own; every pool task is found', () => {
    expect(r.results.find((x) => x.key === 'B1|cat|1#2')!.attempts[0]!.task!.sentence).toBe(
      'pilot',
    );
    expect(r.poolFound).toBe(3);
    expect(r.poolMissing).toEqual([]);
    expect(r.results.map((x) => x.level)).toEqual(['A1', 'B1', 'B1', 'B1']);
  });
});

/** Slots for the sheet: per level [accepted, rejected after the judge, rejected before it]. */
function slots(levels: Record<string, [number, number, number]>) {
  const text: string[] = [];
  const ids = new Set<string>();
  for (const [level, [n, m, k]] of Object.entries(levels)) {
    for (let i = 0; i < n; i++) {
      ids.add(`${level}a${i}`);
      text.push(att(level, `${level}a${i}`, 1, 1, { accepted: true, id: `${level}a${i}` }));
    }
    for (let i = 0; i < m; i++) text.push(att(level, `${level}r${i}`, 1, 1));
    for (let i = 0; i < k; i++) text.push(att(level, `${level}u${i}`, 1, 1, { judge: false }));
  }
  return resultsFromLogs([{ name: '2026-11-18-B1-1.jsonl', text: text.join('\n') }], ids).results;
}

describe('logTaskItems', () => {
  const results = slots({
    A1: [30, 30, 5],
    A2: [30, 30, 5],
    B1: [30, 30, 5],
    B2: [30, 30, 5],
    C1: [30, 30, 5],
    C2: [3, 3, 5],
  });
  const items = logTaskItems(results, 'T6', 100);
  const byCombo = new Map(results.map((x) => [x.key, x]));
  test('100 items, equal shares of the levels as far as they reach, half accepted', () => {
    expect(items).toHaveLength(100);
    const by = (l: string) => items.filter((i) => i.level === l).length;
    for (const l of ['A1', 'A2', 'B1', 'B2', 'C1']) expect([18, 19]).toContain(by(l));
    expect(by('C2')).toBe(6);
    const acc = items.filter((i) => attemptOf(byCombo.get(i.combo), i)?.accepted).length;
    expect(acc).toBeGreaterThanOrEqual(44);
    expect(acc).toBeLessThanOrEqual(56);
    expect(new Set(items.map((i) => i.combo)).size).toBe(100);
  });
  test('a rejected item always has a judge verdict; the key is the answer; the order is seeded', () => {
    for (const i of items) {
      const a = attemptOf(byCombo.get(i.combo), i)!;
      if (!a.accepted) expect(judgeOk(a)).not.toBeNull();
      expect(i.options[i.key]).toBe(a.task!.answer);
    }
    expect(logTaskItems(results, 'T6', 100)).toEqual(items);
    expect(logTaskItems(results, 'other', 100).map((i) => i.combo)).not.toEqual(
      items.map((i) => i.combo),
    );
    expect(items.map((i) => i.item)).toEqual(
      items.map((_, k) => `T${String(k + 1).padStart(3, '0')}`),
    );
  });
  test('a level short of accepted tasks is filled with rejected ones; the report reads the items', () => {
    const few = slots({ B1: [2, 20, 0] });
    const got = logTaskItems(few, 'T6', 10);
    expect(got).toHaveLength(10);
    const accepted = got.filter(
      (i) =>
        attemptOf(
          few.find((x) => x.key === i.combo),
          i,
        )?.accepted,
    );
    expect(accepted).toHaveLength(2);
    const md = experimentReport({
      source: 'logs',
      logs: { files: 1, lines: 22, attempts: 22, poolTasks: 2, poolFound: 2 },
      date: '2026-11-18',
      size: few.length,
      maxAttempts: 3,
      solverRuns: 2,
      models: { generator: 'g', judge: 'j', solver: 's', shadow: null },
      results: few,
      items: got,
      ratings: {
        e1: got.map((i) => ({
          item: i.item,
          verdict: 'fits' as const,
          levelOk: true,
          grammarOk: true,
        })),
      },
      c5b: {
        rows: [],
        params: PROFILE_PARAMS,
        theta: 0.8,
        items: null,
        ratings: {},
        picks: new Map(),
      },
      prices: {},
      pricesNote: '',
      poolSize: 2,
      recheck: {
        model: RECHECK_MODEL,
        solverRuns: 2,
        rows: [
          { level: 'C1', was: 'openai/gpt-oss-20b', verdict: true },
          { level: 'C2', was: 'openai/gpt-oss-20b', verdict: false },
        ],
      },
    });
    expect(md).toContain('the generation logs of the pool');
    expect(md).toContain('future work');
    expect(md).not.toContain('same family');
    expect(md).not.toContain('The two solvers');
    expect(md).toContain('passed 1 of 2');
  });
});

describe('recheckPass', () => {
  const task = (id: string, solver: string, level: 'C1' | 'C2' = 'C1'): GapTask => ({
    id,
    lang: 'en',
    lemma: id,
    pos: 'noun',
    cefr: level,
    sentence: `The ___ is ${id}.`,
    answer: id,
    distractors: ['d1', 'd2', 'd3'],
    scores: { c5a: 1, c6: 1, c7: 1, q: 1 },
    meta: { generator: 'g', solver, judge: 'j', attempts: 1, date: '2026-11-18' },
  });
  const tasks = [
    task('good', 'openai/gpt-oss-20b'),
    task('bad', 'openai/gpt-oss-20b', 'C2'),
    task('flaky', 'openai/gpt-oss-20b'),
    task('done', RECHECK_MODEL),
  ];
  // A solver that knows the key, except for "bad" (always a wrong letter) and for "flaky", whose
  // first answer is lost once.
  let lostFlaky = false;
  const asked: number[] = [];
  const client: RoleClient = {
    role: 'solver',
    model: RECHECK_MODEL,
    call: async (_prompt, _parse, meta) => {
      const items = meta.input as {
        n: number;
        sentence: string;
        options: Record<string, string>;
      }[];
      asked.push(items.length);
      const reply: Record<number, string> = {};
      for (const it of items) {
        const key = /is (\w+)\./.exec(it.sentence)![1]!;
        const letter = Object.keys(it.options).find((l) => it.options[l] === key)!;
        if (key === 'flaky' && !lostFlaky) {
          lostFlaky = true;
          continue;
        }
        reply[it.n] = key === 'bad' ? (letter === 'A' ? 'B' : 'A') : letter;
      }
      return {
        value: reply as never,
        usage: { in: 10, out: 2 },
        model: RECHECK_MODEL,
        latencyMs: 0,
        cached: false,
      };
    },
  };
  const file: RecheckFile = {
    updated: '',
    model: RECHECK_MODEL,
    solverRuns: 2,
    tokens: { in: 0, out: 0 },
    tasks: {},
  };
  const deps = {
    client,
    templates: loadTemplates(),
    solverRuns: 2,
    batch: 10,
    save: () => undefined,
  };
  test('only the tasks another solver checked; Ns runs; a failed task gets no second run', async () => {
    const todo = toRecheck(tasks);
    expect(todo.map((t) => t.id)).toEqual(['good', 'bad', 'flaky']);
    await recheckPass(todo, file, deps);
    expect(file.tasks.good!.runs).toHaveLength(2);
    expect(file.tasks.bad!.runs).toHaveLength(1);
    // Every run has its own option order (the letters are seeded by task and run).
    expect(JSON.stringify(file.tasks.good!.runs[0]!.letters)).not.toBe(
      JSON.stringify(file.tasks.good!.runs[1]!.letters),
    );
    expect(recheckSummary(todo, file, 2)).toEqual({ total: 3, passed: 1, failed: 1, open: 1 });
  });
  test('an unreadable answer leaves the task open; the next pass asks only for it', async () => {
    asked.length = 0;
    await recheckPass(toRecheck(tasks), file, deps);
    expect(asked).toEqual([1, 1]);
    expect(recheckSummary(toRecheck(tasks), file, 2)).toEqual({
      total: 3,
      passed: 2,
      failed: 1,
      open: 0,
    });
  });
});
