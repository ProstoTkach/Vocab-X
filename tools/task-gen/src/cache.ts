// The resume cache: a request's parsed result by the hash of the request. The raw reply text is
// never kept, only what the pipeline read from it.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Usage } from './providers/types';

export interface CacheEntry {
  value: unknown;
  usage: Usage;
  /** The model that answered. */
  model: string;
}

export interface Cache {
  get(hash: string): CacheEntry | undefined;
  set(hash: string, entry: CacheEntry): void;
}

export const requestHash = (request: unknown) =>
  createHash('sha256').update(JSON.stringify(request)).digest('hex');

export function memoryCache(): Cache & { size(): number } {
  const m = new Map<string, CacheEntry>();
  return { get: (h) => m.get(h), set: (h, e) => void m.set(h, e), size: () => m.size };
}

/** One file a request: `<dir>/<hash[0..2]>/<hash>.json`. */
export function fileCache(dir: string): Cache {
  const path = (h: string) => join(dir, h.slice(0, 2), `${h}.json`);
  return {
    get: (h) =>
      existsSync(path(h)) ? (JSON.parse(readFileSync(path(h), 'utf8')) as CacheEntry) : undefined,
    set: (h, e) => {
      mkdirSync(join(dir, h.slice(0, 2)), { recursive: true });
      writeFileSync(path(h), JSON.stringify(e));
    },
  };
}

/** A cache that remembers nothing (`--no-cache`). */
export const noCache: Cache = { get: () => undefined, set: () => undefined };
