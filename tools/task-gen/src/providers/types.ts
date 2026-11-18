// One interface for every model API the generator talks to.
import type { ProviderName, Role } from '../config';

export interface CompletionRequest {
  role: Role;
  system: string;
  user: string;
  /** Ask for a JSON reply (the API's JSON mode where it has one). */
  json: boolean;
  temperature: number;
  maxTokens: number;
  extra: Readonly<Record<string, unknown>>;
  /** The structured input the prompt was rendered from; only the mock provider reads it. */
  input?: unknown;
}

export interface Usage {
  /** Prompt tokens. */
  in: number;
  /** Reply tokens, the model's thinking included (it counts against the quota). */
  out: number;
}

export interface Completion {
  text: string;
  usage: Usage;
  /** The model that answered as the API reports it (an alias may resolve to another version). */
  model: string;
  /** Rate-limit headers, when the API sends them (Groq: x-ratelimit-*). */
  limits?: Record<string, string>;
}

export interface Provider {
  name: ProviderName;
  model: string;
  complete(req: CompletionRequest): Promise<Completion>;
}

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

/** A dropped connection ("fetch failed", a reset) is a retryable error, not a crash of the run. */
export function networkSafe(fetchFn: FetchLike): FetchLike {
  return async (url, init) => {
    try {
      return await fetchFn(url, init);
    } catch (e) {
      const cause = (e as { cause?: { code?: string } }).cause?.code;
      throw new ProviderError(
        `network: ${(e as Error).message}${cause ? ` (${cause})` : ''}`,
        0,
        true,
      );
    }
  };
}

/** An API error; `retryable` ones are tried again after `retryAfterMs` (or a backoff). */
export class ProviderError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly retryable: boolean,
    /** The day's quota is used up: stop and resume tomorrow. */
    readonly daily = false,
    readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = 'ProviderError';
  }
}

/** "12s", "1.5s", "2m3.5s" → milliseconds. */
export function parseDuration(s: string | null | undefined): number | undefined {
  if (!s) return undefined;
  if (/^\d+(\.\d+)?$/.test(s)) return Math.round(Number(s) * 1000);
  let ms = 0;
  let matched = false;
  for (const [, n, unit] of s.matchAll(/(\d+(?:\.\d+)?)(ms|h|m|s)/g)) {
    matched = true;
    const k = unit === 'h' ? 3_600_000 : unit === 'm' ? 60_000 : unit === 's' ? 1000 : 1;
    ms += Number(n) * k;
  }
  return matched ? Math.round(ms) : undefined;
}

/** An HTTP status that is worth another try: rate limits and server-side trouble. */
export const retryableStatus = (s: number) => s === 429 || s === 408 || s >= 500;

/** Reads a JSON body without failing on a body that is not JSON. */
export async function readJson(res: Response): Promise<unknown> {
  const text = await res.text();
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return { error: { message: text.slice(0, 300) } };
  }
}
