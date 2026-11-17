import type { ProviderName } from '../config';
import { geminiProvider } from './gemini';
import { type MockOptions, mockProvider } from './mock';
import { chatProvider } from './openai-compatible';
import type { FetchLike, Provider } from './types';

/** The environment variable of each provider's key (tools/task-gen/.env.local). */
export const KEY_VARS: Record<Exclude<ProviderName, 'mock'>, string> = {
  gemini: 'GEMINI_API_KEY',
  groq: 'GROQ_API_KEY',
  openrouter: 'OPENROUTER_API_KEY',
};

export interface ProviderDeps {
  env: Readonly<Record<string, string | undefined>>;
  mock?: () => Provider;
  fetch?: FetchLike;
}

export function createProvider(name: ProviderName, model: string, deps: ProviderDeps): Provider {
  if (name === 'mock') {
    if (!deps.mock) throw new Error('the mock provider needs its words');
    return deps.mock();
  }
  const key = deps.env[KEY_VARS[name]];
  if (!key) throw new Error(`${KEY_VARS[name]} is not set in tools/task-gen/.env.local`);
  return name === 'gemini'
    ? geminiProvider(model, key, deps.fetch)
    : chatProvider(name, model, key, deps.fetch);
}

export { mockProvider, type MockOptions };
