// tools/task-gen/config.json: which model plays which role, and each model's free-tier limits.
import { readFileSync } from 'node:fs';
import { z } from 'zod';

export const PROVIDERS = ['gemini', 'groq', 'openrouter', 'mock'] as const;
export type ProviderName = (typeof PROVIDERS)[number];
export const ROLES = ['generator', 'judge', 'solver'] as const;
export type Role = (typeof ROLES)[number];

const count = z.number().int().positive();

const limitsSchema = z.object({
  rpm: count,
  rpd: count.optional(),
  tpm: count.optional(),
  tpd: count.optional(),
  /** The time zone whose midnight starts a new day of RPD/TPD (Gemini: Pacific time). */
  resetTz: z.string().default('UTC'),
});
export type Limits = z.infer<typeof limitsSchema>;

const roleSchema = z.object({
  provider: z.enum(PROVIDERS),
  model: z.string().min(1),
  temperature: z.number().min(0).max(2).default(0),
  maxTokens: count,
  /** Merged into the request body (Gemini: into generationConfig). */
  extra: z.record(z.string(), z.unknown()).default({}),
});
export type RoleConfig = z.infer<typeof roleSchema>;

export const configSchema = z.object({
  roles: z.object({ generator: roleSchema, judge: roleSchema, solver: roleSchema }),
  /** By "provider:model"; "provider:*" covers that provider's other models. */
  limits: z.record(z.string(), limitsSchema),
  batch: z.object({ generator: count, judge: count, solver: count }),
  /** V: tasks per lemma. */
  variants: count,
  /** Ns: solver runs per task, with the options shuffled differently. */
  solverRuns: count,
  retry: z.object({ max: z.number().int().min(0), baseDelayMs: count }),
});
export type Config = z.infer<typeof configSchema>;

export function parseConfig(json: unknown): Config {
  return configSchema.parse(json);
}

export const loadConfig = (file: string) => parseConfig(JSON.parse(readFileSync(file, 'utf8')));

/** The limits of a model; a mock or an unlisted model gets a generous default. */
export function limitsFor(config: Config, provider: ProviderName, model: string): Limits {
  const l = config.limits[`${provider}:${model}`] ?? config.limits[`${provider}:*`];
  return l ?? { rpm: provider === 'mock' ? 1_000_000 : 10, resetTz: 'UTC' };
}

/** The same config with every role played by the mock provider. */
export function mockConfig(config: Config): Config {
  const mock = (r: RoleConfig): RoleConfig => ({
    ...r,
    provider: 'mock',
    model: 'mock',
    extra: {},
  });
  const { generator, judge, solver } = config.roles;
  return {
    ...config,
    roles: { generator: mock(generator), judge: mock(judge), solver: mock(solver) },
  };
}
