// Groq and OpenRouter: both speak the OpenAI chat-completions format.
import type { ProviderName } from '../config';
import {
  type Completion,
  type CompletionRequest,
  type FetchLike,
  type Provider,
  ProviderError,
  parseDuration,
  readJson,
  retryableStatus,
  networkSafe,
} from './types';

interface ChatReply {
  choices?: { message?: { content?: string | null } }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number };
  model?: string;
  error?: { message?: string; code?: string | number };
}

interface ChatApi {
  name: ProviderName;
  url: string;
  /** Groq names the reply cap max_completion_tokens; OpenRouter keeps max_tokens. */
  maxTokensField: string;
  /** Words of a 429 message that mean the day's quota, not the minute's. */
  daily: RegExp;
}

const APIS = {
  groq: {
    name: 'groq',
    url: 'https://api.groq.com/openai/v1/chat/completions',
    maxTokensField: 'max_completion_tokens',
    // "Rate limit reached … on tokens per day (TPD)", "… requests per day (RPD)".
    daily: /per day|\bTPD\b|\bRPD\b/i,
  },
  openrouter: {
    name: 'openrouter',
    url: 'https://openrouter.ai/api/v1/chat/completions',
    maxTokensField: 'max_tokens',
    // "Rate limit exceeded: free-models-per-day".
    daily: /per-day|per day/i,
  },
} satisfies Record<string, ChatApi>;

export function chatProvider(
  api: keyof typeof APIS,
  model: string,
  apiKey: string,
  rawFetch: FetchLike = fetch,
): Provider {
  const a: ChatApi = APIS[api];
  const fetchFn = networkSafe(rawFetch);
  return {
    name: a.name,
    model,
    async complete(req: CompletionRequest): Promise<Completion> {
      const body = {
        model,
        messages: [
          { role: 'system', content: req.system },
          { role: 'user', content: req.user },
        ],
        temperature: req.temperature,
        [a.maxTokensField]: req.maxTokens,
        ...(req.json ? { response_format: { type: 'json_object' } } : {}),
        ...req.extra,
      };
      const res = await fetchFn(a.url, {
        method: 'POST',
        headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      const limits: Record<string, string> = {};
      res.headers.forEach((v, k) => {
        if (k.startsWith('x-ratelimit-')) limits[k.slice('x-ratelimit-'.length)] = v;
      });
      const json = (await readJson(res)) as ChatReply;
      if (!res.ok) {
        const message = `${a.name} ${res.status}: ${json.error?.message ?? 'no message'}`;
        const daily = res.status === 429 && a.daily.test(message);
        throw new ProviderError(
          message.slice(0, 300),
          res.status,
          retryableStatus(res.status) && !daily,
          daily,
          parseDuration(res.headers.get('retry-after')),
        );
      }
      return {
        text: json.choices?.[0]?.message?.content ?? '',
        usage: { in: json.usage?.prompt_tokens ?? 0, out: json.usage?.completion_tokens ?? 0 },
        model: json.model ?? model,
        ...(Object.keys(limits).length ? { limits } : {}),
      };
    },
  };
}
