// The model clients of a run, shared by `tasks:generate` and `tasks:experiment`: one rate limiter
// and one provider per "provider:model", one client per role.
import type { Clock, Lexicon, Word } from '@vocabx/core';
import type { Cache } from './cache';
import { type RoleClient, roleClient } from './client';
import { type Config, type Role, type RoleConfig, limitsFor } from './config';
import { RateLimiter, type UsageStore } from './limiter';
import type { Logger } from './log';
import { createProvider, mockProvider } from './providers/index';
import type { Provider } from './providers/types';

export interface LimiterDeps {
  clock: Clock;
  sleep: (ms: number) => Promise<void>;
  store: UsageStore;
}

/** One limiter a model, shared by the roles it plays. */
export function limiterPool(config: Config, deps: LimiterDeps) {
  const limiters = new Map<string, RateLimiter>();
  return (r: Pick<RoleConfig, 'provider' | 'model'>) => {
    const key = `${r.provider}:${r.model}`;
    let l = limiters.get(key);
    if (!l)
      limiters.set(key, (l = new RateLimiter(key, limitsFor(config, r.provider, r.model), deps)));
    return l;
  };
}

export interface ClientDeps extends LimiterDeps {
  config: Config;
  limiterOf: ReturnType<typeof limiterPool>;
  env: Readonly<Record<string, string | undefined>>;
  /** The decks and the lexicon, for the mock provider. */
  mockData: { words: readonly Word[]; lexicon: Lexicon };
  cache: Cache;
  log: Logger;
}

/** Makes the client of a role; throws when a provider's key is missing. */
export function clientFactory(deps: ClientDeps) {
  const providers = new Map<string, Provider>();
  let mockInstance: Provider | undefined;
  return (role: Role, r: RoleConfig): RoleClient => {
    const key = `${r.provider}:${r.model}`;
    let provider = providers.get(key);
    if (!provider) {
      provider = createProvider(r.provider, r.model, {
        env: deps.env,
        mock: () => (mockInstance ??= mockProvider(deps.mockData)),
      });
      providers.set(key, provider);
    }
    return roleClient(role, r, {
      provider,
      limiter: deps.limiterOf(r),
      cache: deps.cache,
      clock: deps.clock,
      sleep: deps.sleep,
      log: deps.log,
      retry: deps.config.retry,
    });
  };
}
