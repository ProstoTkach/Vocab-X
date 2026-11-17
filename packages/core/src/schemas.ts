// Runtime schemas for data crossing a trust boundary: imported files now, sync payloads in
// phase B. They mirror model.ts; unknown fields are stripped.
import { FRAME_FILLS, FRAME_MOODS, FRAME_RINGS, type FrameRing } from './league';
import { z } from 'zod';

const id = z.string().min(1).max(200);
const lang = z.string().regex(/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/);
/** The year 3000 in ms: far past any real date, and still a date the database can store. */
export const MAX_TIME_MS = 32_503_680_000_000;
const time = z.number().nonnegative().max(MAX_TIME_MS);
const langMap = <T extends z.ZodType>(v: T) => z.record(lang, v);

export const cefrSchema = z.enum(['A1', 'A2', 'B1', 'B2', 'C1', 'C2']);
export const posSchema = z.enum([
  'noun',
  'verb',
  'adjective',
  'adverb',
  'pronoun',
  'preposition',
  'conjunction',
  'interjection',
  'phrase',
  'other',
]);

export const exampleSchema = z.object({
  text: z.string().max(1000),
  from: z
    .object({ textId: z.string().max(100), sentence: z.number().int().nonnegative() })
    .optional(),
  credit: z
    .object({
      id: z.number().int().nonnegative(),
      by: z.string().max(100),
      license: z.string().max(40),
    })
    .optional(),
  translations: langMap(z.string().max(1000)).optional(),
});

export const wordSchema = z.object({
  id,
  lang,
  term: z.string().min(1).max(200),
  lemma: z.string().min(1).max(200),
  pos: posSchema.optional(),
  cefr: cefrSchema.optional(),
  translations: langMap(z.array(z.string().max(300)).max(20)),
  variants: z.array(z.string().max(200)).max(20).optional(),
  examples: z.array(exampleSchema).max(20),
  imageUrl: z.url().optional(),
  source: z.enum(['builtin', 'manual', 'public_deck', 'video', 'import']),
  video: z.object({ id: z.string().max(64), timeS: time }).optional(),
  createdAt: time,
  updatedAt: time,
});

export const deckSchema = z.object({
  id,
  title: z.string().max(200),
  titleI18n: langMap(z.string().max(200)).optional(),
  description: z.string().max(2000).optional(),
  descriptionI18n: langMap(z.string().max(2000)).optional(),
  cefr: cefrSchema.optional(),
  lang,
  wordIds: z.array(id).max(100_000),
  origin: z.enum(['own', 'builtin']),
  builtinId: id.optional(),
  textId: z.string().max(100).optional(),
  skippedIds: z.array(id).max(100_000).optional(),
  pickSummary: z
    .object({
      added: z.number().int().min(0).max(100_000),
      skipped: z.number().int().min(0).max(100_000),
      doneAt: time,
    })
    .optional(),
  personal: z.boolean().optional(),
  learned: z.boolean().optional(),
  archived: z.boolean(),
  createdAt: time,
  updatedAt: time,
});

export const profileSchema = z.object({
  id,
  displayName: z.string().max(100),
  uiLocale: lang,
  nativeLang: lang,
  targetLangs: z.array(lang).min(1).max(20),
  activeTargetLang: lang,
  onboardedAt: time.nullable(),
  createdAt: time,
});

export const studySettingsSchema = z.object({
  retention: z.number().min(0.5).max(0.99),
  newPerDay: z.number().int().min(0).max(1000).nullable(),
  reviewsPerDay: z.number().int().min(0).max(10_000).nullable(),
  twoGrades: z.boolean(),
  typing: z.boolean(),
  autoSpeak: z.boolean(),
  animationSpeed: z.number().min(0).max(4),
  cardFontScale: z.number().min(0.5).max(3),
  swipeLayout: z.enum(['default', 'mirrored']),
  dailyGoalXp: z.number().int().min(1).max(10_000),
  gradeButtonsOnPhone: z.boolean(),
});

/** Stored settings are partial: missing fields fall back to defaults. */
export const settingsPatchSchema = z.object({
  themeId: z.string().max(64).optional(),
  fontScale: z.number().min(0.75).max(1.5).optional(),
  study: studySettingsSchema.partial().optional(),
  gamification: z.enum(['off', 'medium', 'max']).optional(),
  timeOffsetMs: z.number().optional(),
  devTools: z.boolean().optional(),
  devUnlocked: z.boolean().optional(),
  quizMode: z.boolean().optional(),
  sentenceMode: z.boolean().optional(),
  mixedMode: z.boolean().optional(),
  leagueJoined: z.boolean().optional(),
  tipsSeen: z.array(z.string().max(64)).max(100).optional(),
  levelSeen: z.number().int().min(1).optional(),
  xpBonus: z.number().int().nonnegative().optional(),
  readingXp: z
    .object({
      total: z.number().int().nonnegative(),
      day: z.string().max(10),
      today: z.number().int().nonnegative(),
    })
    .optional(),
  reading: z
    .object({
      topics: z.array(z.string().max(32)).max(40),
      targetCoverage: z.number().min(0.5).max(1),
      tint: z.boolean(),
      voice: z.string().max(16).optional(),
      rate: z.number().min(0.5).max(1.5).optional(),
    })
    .optional(),
});

export const cardStateSchema = z.object({
  stability: z.number().positive(),
  difficulty: z.number().min(1).max(10),
  lastReviewAt: time,
  level: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
  levelStreak: z.number().int().nonnegative(),
  lapses: z.number().int().nonnegative(),
  reps: z.number().int().nonnegative(),
  streak: z.number().int().nonnegative().optional(),
  mix: z.number().int().min(0).max(5).optional(),
  misses: z.number().int().nonnegative().optional(),
});

export const cardProgressSchema = z.object({
  wordId: id,
  lang,
  card: cardStateSchema,
  dueAt: time,
  lastEventId: id,
});

export const dailyStatsSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  reviews: z.number().int(),
  newCards: z.number().int(),
  correct: z.number().int(),
  xp: z.number().int(),
});

export const frameSchema = z.object({
  bg: z.enum(FRAME_FILLS),
  ring: z.enum(FRAME_RINGS as unknown as [FrameRing, ...FrameRing[]]),
  mood: z.enum(FRAME_MOODS).optional(),
});

export const gamificationSchema = z.object({
  xpTotal: z.number().int().nonnegative(),
  streakDays: z.number().int().nonnegative(),
  streakFreezes: z.number().int().nonnegative(),
  lastGoalDate: z.string().nullable(),
  achievements: z.record(id, time),
  inventory: z.array(id),
  equipped: z.record(z.string(), id),
  wardrobeSeen: z.array(id),
  avatarFrame: frameSchema.optional(),
});
