// Google AI Studio (Gemini API), generateContent over REST.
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

const BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

interface GeminiReply {
  candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[];
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    thoughtsTokenCount?: number;
  };
  modelVersion?: string;
  error?: {
    message?: string;
    details?: { '@type'?: string; retryDelay?: string; violations?: { quotaId?: string }[] }[];
  };
}

export function geminiProvider(
  model: string,
  apiKey: string,
  rawFetch: FetchLike = fetch,
): Provider {
  const fetchFn = networkSafe(rawFetch);
  return {
    name: 'gemini',
    model,
    async complete(req: CompletionRequest): Promise<Completion> {
      const body = {
        systemInstruction: { parts: [{ text: req.system }] },
        contents: [{ role: 'user', parts: [{ text: req.user }] }],
        generationConfig: {
          temperature: req.temperature,
          maxOutputTokens: req.maxTokens,
          ...(req.json ? { responseMimeType: 'application/json' } : {}),
          ...req.extra,
        },
      };
      const res = await fetchFn(`${BASE}/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST',
        headers: { 'x-goog-api-key': apiKey, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      const json = (await readJson(res)) as GeminiReply;
      if (!res.ok) throw geminiError(res.status, json);
      const parts = json.candidates?.[0]?.content?.parts ?? [];
      const u = json.usageMetadata ?? {};
      return {
        text: parts
          .filter((p) => !p.thought)
          .map((p) => p.text ?? '')
          .join(''),
        usage: {
          in: u.promptTokenCount ?? 0,
          out: (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0),
        },
        model: json.modelVersion ?? model,
      };
    },
  };
}

function geminiError(status: number, json: GeminiReply): ProviderError {
  const details = json.error?.details ?? [];
  const retry = details.find((d) => d['@type']?.endsWith('RetryInfo'))?.retryDelay;
  // A daily quota names itself in the violation: "GenerateRequestsPerDayPerProjectPerModel-…".
  const daily = details.some((d) => d.violations?.some((v) => /PerDay/i.test(v.quotaId ?? '')));
  const message = `gemini ${status}: ${json.error?.message ?? 'no message'}`.slice(0, 700);
  return new ProviderError(
    message,
    status,
    retryableStatus(status) && !daily,
    daily,
    parseDuration(retry),
  );
}
