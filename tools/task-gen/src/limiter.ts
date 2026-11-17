// Keeps the calls of one model inside its free tier: RPM and TPM over a sliding minute, RPD and
// TPD per day (counted in a file, so that a rerun on the same day knows what is left).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Clock } from '@vocabx/core';
import type { Limits } from './config';

const MINUTE = 60_000;

/** The day's quota of a model is used up; rerun the same command the next day. */
export class QuotaExhausted extends Error {
  override name = 'QuotaExhausted';
  constructor(
    readonly key: string,
    readonly what: string,
  ) {
    super(`${key}: the day's ${what} quota is used up`);
  }
}

export interface DayUsage {
  day: string;
  requests: number;
  tokens: number;
  /** A 429 named the day's quota: nothing more today, whatever the counters say. */
  exhausted?: boolean;
}

export interface UsageStore {
  get(key: string): DayUsage | undefined;
  set(key: string, usage: DayUsage): void;
}

export function memoryUsageStore(): UsageStore {
  const m = new Map<string, DayUsage>();
  return { get: (k) => m.get(k), set: (k, u) => void m.set(k, u) };
}

/** `cache/usage.json`: { "provider:model": { day, requests, tokens } }. */
export function fileUsageStore(file: string): UsageStore {
  const data: Record<string, DayUsage> = existsSync(file)
    ? (JSON.parse(readFileSync(file, 'utf8')) as Record<string, DayUsage>)
    : {};
  return {
    get: (k) => data[k],
    set: (k, u) => {
      data[k] = u;
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);
    },
  };
}

/** The calendar day of `ms` in a time zone, YYYY-MM-DD. */
export const dayIn = (ms: number, timeZone: string) =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(ms);

export interface LimiterDeps {
  clock: Clock;
  sleep: (ms: number) => Promise<void>;
  store: UsageStore;
}

export interface Reservation {
  /** Puts the call's real token count in place of the estimate. */
  settle(tokens: number): void;
}

export class RateLimiter {
  private window: { t: number; tokens: number }[] = [];

  constructor(
    readonly key: string,
    readonly limits: Limits,
    private readonly deps: LimiterDeps,
  ) {}

  /** What is left of today's quota (Infinity where there is no daily limit). */
  left(): { requests: number; tokens: number } {
    const u = this.today();
    if (u.exhausted) return { requests: 0, tokens: 0 };
    return {
      requests: (this.limits.rpd ?? Infinity) - u.requests,
      tokens: (this.limits.tpd ?? Infinity) - u.tokens,
    };
  }

  /**
   * Waits until a call of about `tokens` tokens fits the minute, then counts it. Throws
   * QuotaExhausted when it does not fit the day.
   */
  async acquire(tokens: number): Promise<Reservation> {
    const { rpm, tpm, rpd, tpd } = this.limits;
    const est = Math.min(tokens, tpm ?? Infinity);
    const day = this.today();
    if (day.exhausted) throw new QuotaExhausted(this.key, 'daily');
    if (rpd !== undefined && day.requests + 1 > rpd) throw new QuotaExhausted(this.key, 'request');
    if (tpd !== undefined && day.tokens + est > tpd) throw new QuotaExhausted(this.key, 'token');
    for (;;) {
      const now = this.deps.clock.now();
      this.window = this.window.filter((e) => e.t > now - MINUTE);
      const used = this.window.reduce((s, e) => s + e.tokens, 0);
      const fits = this.window.length < rpm && (tpm === undefined || used + est <= tpm);
      if (fits) break;
      // The oldest call leaves the window first; wait for it (and a little more).
      await this.deps.sleep(Math.max(1, this.window[0]!.t + MINUTE - now) + 10);
    }
    const entry = { t: this.deps.clock.now(), tokens: est };
    this.window.push(entry);
    this.count(1, est);
    return {
      settle: (real) => {
        this.count(0, real - entry.tokens);
        entry.tokens = real;
      },
    };
  }

  /** Marks today as used up (a 429 that named the day's quota). */
  exhaust(): void {
    this.deps.store.set(this.key, { ...this.today(), exhausted: true });
  }

  private today(): DayUsage {
    const day = dayIn(this.deps.clock.now(), this.limits.resetTz);
    const u = this.deps.store.get(this.key);
    return u && u.day === day ? u : { day, requests: 0, tokens: 0 };
  }

  private count(requests: number, tokens: number) {
    const u = this.today();
    this.deps.store.set(this.key, {
      ...u,
      requests: u.requests + requests,
      tokens: u.tokens + tokens,
    });
  }
}
