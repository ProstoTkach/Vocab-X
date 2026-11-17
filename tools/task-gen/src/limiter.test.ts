import { manualClock } from '@vocabx/core';
import { describe, expect, test } from 'vitest';
import { QuotaExhausted, RateLimiter, dayIn, memoryUsageStore } from './limiter';

function setup(
  limits: ConstructorParameters<typeof RateLimiter>[1],
  start = Date.UTC(2026, 10, 17, 12),
) {
  const clock = manualClock(start);
  const waits: number[] = [];
  const store = memoryUsageStore();
  const sleep = async (ms: number) => {
    waits.push(ms);
    clock.advance(ms);
  };
  return { clock, waits, store, limiter: new RateLimiter('p:m', limits, { clock, sleep, store }) };
}

describe('RateLimiter', () => {
  test('RPM: the call after the limit waits for the oldest to leave the minute', async () => {
    const { limiter, waits, clock } = setup({ rpm: 2, resetTz: 'UTC' });
    await limiter.acquire(1);
    clock.advance(10_000);
    await limiter.acquire(1);
    expect(waits).toEqual([]);
    await limiter.acquire(1);
    expect(waits).toHaveLength(1);
    expect(waits[0]).toBeGreaterThanOrEqual(50_000);
    expect(waits[0]).toBeLessThan(51_000);
  });

  test('TPM: waits until the tokens fit; settle replaces the estimate', async () => {
    const { limiter, waits } = setup({ rpm: 100, tpm: 1000, resetTz: 'UTC' });
    const r = await limiter.acquire(900);
    r.settle(200);
    await limiter.acquire(700);
    expect(waits).toEqual([]);
    await limiter.acquire(500);
    expect(waits).toHaveLength(1);
  });

  test('RPD and TPD: a call over the day throws QuotaExhausted; the next day starts fresh', async () => {
    const { limiter, clock } = setup({ rpm: 100, rpd: 2, tpd: 1000, resetTz: 'UTC' });
    await limiter.acquire(10);
    await limiter.acquire(10);
    await expect(limiter.acquire(10)).rejects.toBeInstanceOf(QuotaExhausted);
    clock.advance(24 * 3_600_000);
    await limiter.acquire(10);
    expect(limiter.left()).toEqual({ requests: 1, tokens: 990 });
    await expect(limiter.acquire(2000)).rejects.toThrow(/token/);
  });

  test('exhaust() blocks the rest of the day, even without a daily limit', async () => {
    const { limiter, clock } = setup({ rpm: 100, resetTz: 'UTC' });
    limiter.exhaust();
    await expect(limiter.acquire(1)).rejects.toBeInstanceOf(QuotaExhausted);
    expect(limiter.left()).toEqual({ requests: 0, tokens: 0 });
    clock.advance(24 * 3_600_000);
    await limiter.acquire(1);
  });

  test('the day ends at midnight of the configured time zone', () => {
    // 07:30 UTC on the 18th is still the 17th in Los Angeles (UTC−8 in November).
    const t = Date.UTC(2026, 10, 18, 7, 30);
    expect(dayIn(t, 'UTC')).toBe('2026-11-18');
    expect(dayIn(t, 'America/Los_Angeles')).toBe('2026-11-17');
  });
});
