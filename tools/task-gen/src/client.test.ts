import { manualClock } from '@vocabx/core';
import { describe, expect, test } from 'vitest';
import { memoryCache } from './cache';
import { roleClient } from './client';
import type { RoleConfig } from './config';
import { QuotaExhausted, RateLimiter, memoryUsageStore } from './limiter';
import { memoryLogger } from './log';
import { ParseError } from './parse';
import { type Completion, type Provider, ProviderError } from './providers/types';

const config: RoleConfig = {
  provider: 'groq',
  model: 'm',
  temperature: 0,
  maxTokens: 50,
  extra: {},
};

function setup(replies: (Completion | ProviderError)[]) {
  const clock = manualClock(Date.UTC(2026, 10, 17));
  const sleeps: number[] = [];
  const sleep = async (ms: number) => {
    sleeps.push(ms);
    clock.advance(ms);
  };
  let calls = 0;
  const provider: Provider = {
    name: 'groq',
    model: 'm',
    complete: async () => {
      const r = replies[Math.min(calls++, replies.length - 1)]!;
      if (r instanceof ProviderError) throw r;
      return r;
    },
  };
  const limiter = new RateLimiter(
    'groq:m',
    { rpm: 100, resetTz: 'UTC' },
    { clock, sleep, store: memoryUsageStore() },
  );
  const cache = memoryCache();
  const log = memoryLogger();
  const client = roleClient('solver', config, {
    provider,
    limiter,
    cache,
    clock,
    sleep,
    log,
    retry: { max: 2, baseDelayMs: 1000 },
  });
  return { client, cache, log, sleeps, limiter, calls: () => calls };
}

const ok = (text: string): Completion => ({ text, usage: { in: 10, out: 2 }, model: 'm-1' });
const parse = (t: string) => {
  if (!/^\d/.test(t)) throw new ParseError('bad');
  return t;
};
const prompt = { system: 's', user: 'u' };

describe('roleClient', () => {
  test('the second identical call comes from the cache, without the provider', async () => {
    const s = setup([ok('1: A')]);
    const a = await s.client.call(prompt, parse, { items: 1 });
    const b = await s.client.call(prompt, parse, { items: 1 });
    expect(a).toMatchObject({ value: '1: A', cached: false, model: 'm-1' });
    expect(b).toMatchObject({ value: '1: A', cached: true, usage: { in: 10, out: 2 } });
    expect(s.calls()).toBe(1);
    expect(s.log.lines.map((l) => l.type === 'call' && l.cached)).toEqual([false, true]);
  });

  test('a reply that cannot be read is asked once more, then the ParseError goes up', async () => {
    const s = setup([ok('junk'), ok('2: B')]);
    expect((await s.client.call(prompt, parse, { items: 1 })).value).toBe('2: B');
    const t = setup([ok('junk')]);
    await expect(t.client.call(prompt, parse, { items: 1 })).rejects.toBeInstanceOf(ParseError);
    expect(t.calls()).toBe(2);
    expect(t.cache.size()).toBe(0);
  });

  test('a retryable error waits (its delay, else a backoff) and tries again', async () => {
    const s = setup([
      new ProviderError('busy', 503, true),
      new ProviderError('rpm', 429, true, false, 7000),
      ok('1: C'),
    ]);
    expect((await s.client.call(prompt, parse, { items: 1 })).value).toBe('1: C');
    expect(s.sleeps).toEqual([1000, 7000]);
  });

  test('retries give up after retry.max; a non-retryable error is not retried', async () => {
    const s = setup([new ProviderError('busy', 503, true)]);
    await expect(s.client.call(prompt, parse, { items: 1 })).rejects.toBeInstanceOf(ProviderError);
    expect(s.calls()).toBe(3);
    const t = setup([new ProviderError('bad', 400, false)]);
    await expect(t.client.call(prompt, parse, { items: 1 })).rejects.toBeInstanceOf(ProviderError);
    expect(t.calls()).toBe(1);
  });

  test('a daily 429 marks the day used up and stops with QuotaExhausted', async () => {
    const s = setup([new ProviderError('per day', 429, false, true)]);
    await expect(s.client.call(prompt, parse, { items: 1 })).rejects.toBeInstanceOf(QuotaExhausted);
    await expect(s.limiter.acquire(1)).rejects.toBeInstanceOf(QuotaExhausted);
  });
});
