import { describe, expect, test } from 'vitest';
import { geminiProvider } from './providers/gemini';
import { chatProvider } from './providers/openai-compatible';
import {
  type CompletionRequest,
  type FetchLike,
  ProviderError,
  parseDuration,
} from './providers/types';

const req: CompletionRequest = {
  role: 'generator',
  system: 'sys',
  user: 'usr',
  json: true,
  temperature: 0.5,
  maxTokens: 100,
  extra: { thinkingConfig: { thinkingLevel: 'low' } },
};

function fake(status: number, body: unknown, headers: Record<string, string> = {}) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fn: FetchLike = async (url, init) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(body), { status, headers });
  };
  return { fn, calls };
}

const bodyOf = (init: RequestInit) => JSON.parse(init.body as string) as Record<string, unknown>;

describe('gemini', () => {
  test('sends system, user, JSON mode and extra; counts thinking as output', async () => {
    const f = fake(200, {
      candidates: [
        { content: { parts: [{ text: 'thinking', thought: true }, { text: '{"ok":1}' }] } },
      ],
      usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, thoughtsTokenCount: 20 },
      modelVersion: 'gemini-3.6-flash',
    });
    const r = await geminiProvider('gemini-3.5-flash', 'KEY', f.fn).complete(req);
    expect(r).toEqual({ text: '{"ok":1}', usage: { in: 10, out: 25 }, model: 'gemini-3.6-flash' });
    const call = f.calls[0]!;
    expect(call.url).toContain('/models/gemini-3.5-flash:generateContent');
    expect((call.init.headers as Record<string, string>)['x-goog-api-key']).toBe('KEY');
    expect(call.url).not.toContain('KEY');
    expect(bodyOf(call.init)).toMatchObject({
      systemInstruction: { parts: [{ text: 'sys' }] },
      contents: [{ role: 'user', parts: [{ text: 'usr' }] }],
      generationConfig: {
        temperature: 0.5,
        maxOutputTokens: 100,
        responseMimeType: 'application/json',
        thinkingConfig: { thinkingLevel: 'low' },
      },
    });
  });

  test('a per-minute 429 is retryable with its delay; a per-day one is not', async () => {
    const minute = fake(429, {
      error: {
        message: 'quota',
        details: [
          {
            '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
            violations: [{ quotaId: 'GenerateRequestsPerMinutePerProjectPerModel-FreeTier' }],
          },
          { '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '12s' },
        ],
      },
    });
    const e1 = await geminiProvider('m', 'k', minute.fn)
      .complete(req)
      .catch((e: unknown) => e);
    expect(e1).toBeInstanceOf(ProviderError);
    expect(e1).toMatchObject({ status: 429, retryable: true, daily: false, retryAfterMs: 12_000 });

    const day = fake(429, {
      error: {
        details: [
          {
            '@type': 'x.QuotaFailure',
            violations: [{ quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier' }],
          },
        ],
      },
    });
    const e2 = await geminiProvider('m', 'k', day.fn)
      .complete(req)
      .catch((e: unknown) => e);
    expect(e2).toMatchObject({ retryable: false, daily: true });

    const busy = fake(503, { error: { message: 'high demand' } });
    expect(
      await geminiProvider('m', 'k', busy.fn)
        .complete(req)
        .catch((e: unknown) => e),
    ).toMatchObject({ retryable: true, daily: false });
    const bad = fake(400, { error: { message: 'bad' } });
    expect(
      await geminiProvider('m', 'k', bad.fn)
        .complete(req)
        .catch((e: unknown) => e),
    ).toMatchObject({ retryable: false });
  });
});

describe('groq and openrouter', () => {
  test('groq: bearer key, max_completion_tokens, JSON mode, rate-limit headers', async () => {
    const f = fake(
      200,
      {
        choices: [{ message: { content: '1: B' } }],
        usage: { prompt_tokens: 7, completion_tokens: 3 },
        model: 'openai/gpt-oss-120b',
      },
      { 'x-ratelimit-limit-tokens': '8000', 'x-ratelimit-remaining-requests': '999' },
    );
    const r = await chatProvider('groq', 'openai/gpt-oss-120b', 'KEY', f.fn).complete({
      ...req,
      extra: { reasoning_effort: 'low' },
    });
    expect(r).toEqual({
      text: '1: B',
      usage: { in: 7, out: 3 },
      model: 'openai/gpt-oss-120b',
      limits: { 'limit-tokens': '8000', 'remaining-requests': '999' },
    });
    const call = f.calls[0]!;
    expect(call.url).toBe('https://api.groq.com/openai/v1/chat/completions');
    expect((call.init.headers as Record<string, string>).authorization).toBe('Bearer KEY');
    expect(bodyOf(call.init)).toMatchObject({
      model: 'openai/gpt-oss-120b',
      messages: [
        { role: 'system', content: 'sys' },
        { role: 'user', content: 'usr' },
      ],
      max_completion_tokens: 100,
      response_format: { type: 'json_object' },
      reasoning_effort: 'low',
    });
  });

  test('a daily 429 stops; a minute one waits for retry-after', async () => {
    const day = fake(429, {
      error: { message: 'Rate limit reached for model on tokens per day (TPD): Limit 200000' },
    });
    expect(
      await chatProvider('groq', 'm', 'k', day.fn)
        .complete(req)
        .catch((e: unknown) => e),
    ).toMatchObject({ daily: true, retryable: false });
    const minute = fake(
      429,
      { error: { message: 'tokens per minute (TPM)' } },
      { 'retry-after': '3' },
    );
    expect(
      await chatProvider('groq', 'm', 'k', minute.fn)
        .complete(req)
        .catch((e: unknown) => e),
    ).toMatchObject({ daily: false, retryable: true, retryAfterMs: 3000 });
    const or = fake(429, { error: { message: 'Rate limit exceeded: free-models-per-day' } });
    expect(
      await chatProvider('openrouter', 'm', 'k', or.fn)
        .complete(req)
        .catch((e: unknown) => e),
    ).toMatchObject({ daily: true });
  });

  test('openrouter keeps max_tokens', async () => {
    const f = fake(200, { choices: [{ message: { content: 'x' } }] });
    await chatProvider('openrouter', 'some/model:free', 'k', f.fn).complete({
      ...req,
      json: false,
    });
    const body = bodyOf(f.calls[0]!.init);
    expect(body.max_tokens).toBe(100);
    expect(body.response_format).toBeUndefined();
  });
});

test('parseDuration reads seconds and Go-style durations', () => {
  expect(parseDuration('3')).toBe(3000);
  expect(parseDuration('12s')).toBe(12_000);
  expect(parseDuration('1m26.4s')).toBe(86_400);
  expect(parseDuration('250ms')).toBe(250);
  expect(parseDuration(null)).toBeUndefined();
  expect(parseDuration('soon')).toBeUndefined();
});
