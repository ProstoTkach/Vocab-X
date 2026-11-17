// One role's calls: the cache first, then the rate limiter, the API with retries, and the reply
// parsed. Every call writes a `call` line to the log.
import type { Clock } from '@vocabx/core';
import { type Cache, requestHash } from './cache';
import type { Role, RoleConfig } from './config';
import { QuotaExhausted, type RateLimiter } from './limiter';
import type { LogLine } from './log';
import { ParseError } from './parse';
import {
  type CompletionRequest,
  type Provider,
  ProviderError,
  type Usage,
} from './providers/types';

export interface CallResult<T> {
  value: T;
  usage: Usage;
  model: string;
  latencyMs: number;
  cached: boolean;
}

export interface RoleClient {
  role: Role;
  /** The configured model id ("gemini-3.5-flash"). */
  model: string;
  call<T>(
    prompt: { system: string; user: string },
    parse: (text: string) => T,
    meta: { items: number; input?: unknown },
  ): Promise<CallResult<T>>;
}

export interface ClientDeps {
  provider: Provider;
  limiter: RateLimiter;
  cache: Cache;
  clock: Clock;
  sleep: (ms: number) => Promise<void>;
  log: (line: LogLine) => void;
  retry: { max: number; baseDelayMs: number };
}

/** Rough token count of a prompt: characters / 4 (an estimate, settled by the real usage). */
export const estimateTokens = (text: string) => Math.ceil(text.length / 4);

export function roleClient(role: Role, config: RoleConfig, deps: ClientDeps): RoleClient {
  const { provider, limiter, cache, clock, sleep, log, retry } = deps;
  return {
    role,
    model: config.model,
    async call(prompt, parse, meta) {
      const req: CompletionRequest = {
        role,
        system: prompt.system,
        user: prompt.user,
        json: role !== 'solver',
        temperature: config.temperature,
        maxTokens: config.maxTokens,
        extra: config.extra,
        ...(meta.input === undefined ? {} : { input: meta.input }),
      };
      const hash = requestHash({
        provider: provider.name,
        model: config.model,
        temperature: req.temperature,
        maxTokens: req.maxTokens,
        extra: req.extra,
        system: req.system,
        user: req.user,
      });
      const hit = cache.get(hash);
      if (hit) {
        log({
          type: 'call',
          role,
          model: hit.model,
          items: meta.items,
          cached: true,
          ...tokens(hit.usage),
          latencyMs: 0,
        });
        return {
          value: hit.value as ReturnType<typeof parse>,
          usage: hit.usage,
          model: hit.model,
          latencyMs: 0,
          cached: true,
        };
      }

      // A reply that cannot be read is asked once more (the same prompt; the model may vary).
      let parseFailures = 0;
      for (let attempt = 0; ; attempt++) {
        const reservation = await limiter.acquire(
          estimateTokens(req.system + req.user) + req.maxTokens,
        );
        const started = clock.now();
        try {
          const res = await provider.complete(req);
          const latencyMs = clock.now() - started;
          reservation.settle(res.usage.in + res.usage.out);
          const base = {
            type: 'call',
            role,
            model: res.model,
            items: meta.items,
            cached: false,
            ...tokens(res.usage),
            latencyMs,
            ...(res.limits ? { limits: res.limits } : {}),
          } as const;
          let value: ReturnType<typeof parse>;
          try {
            value = parse(res.text);
          } catch (e) {
            if (!(e instanceof ParseError)) throw e;
            log({ ...base, error: `parse: ${e.message}` });
            if (++parseFailures > 1) throw e;
            continue;
          }
          log(base);
          cache.set(hash, { value, usage: res.usage, model: res.model });
          return { value, usage: res.usage, model: res.model, latencyMs, cached: false };
        } catch (e) {
          if (!(e instanceof ProviderError)) throw e;
          reservation.settle(0);
          log({
            type: 'call',
            role,
            model: config.model,
            items: meta.items,
            cached: false,
            tokensIn: 0,
            tokensOut: 0,
            latencyMs: clock.now() - started,
            error: e.message,
          });
          if (e.daily) {
            limiter.exhaust();
            throw new QuotaExhausted(limiter.key, 'daily');
          }
          if (!e.retryable || attempt >= retry.max) throw e;
          await sleep(e.retryAfterMs ?? retry.baseDelayMs * 2 ** attempt);
        }
      }
    },
  };
}

const tokens = (u: Usage) => ({ tokensIn: u.in, tokensOut: u.out });
