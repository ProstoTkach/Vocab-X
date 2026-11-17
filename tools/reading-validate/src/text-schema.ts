// Schema of a library text: packages/content/src/texts/<lang>/<slug>.json (docs/READING_PLAN.md,
// "File formats"). Unknown keys are rejected: a misspelt field must not pass silently.
import { CEFR_LEVELS, TEXT_FORMATS } from '@vocabx/core';
import { z } from 'zod';

const text = z.string().trim().min(1);

const sentenceSchema = z.strictObject({
  text,
  translations: z.object({ uk: text }).catchall(text),
});

const paragraphSchema = z.strictObject({
  speaker: text.optional(),
  sentences: z.array(sentenceSchema).min(1),
});

export const textFileSchema = z.strictObject({
  id: z.string().regex(/^text:[a-z0-9]+(?:-[a-z0-9]+)*$/),
  lang: z.string().regex(/^[a-z]{2,3}$/),
  cefr: z.enum(CEFR_LEVELS),
  minutes: z.union([z.literal(1), z.literal(3), z.literal(5), z.literal(8)]),
  format: z.enum(TEXT_FORMATS),
  title: text,
  titleI18n: z.object({ uk: text }).catchall(text),
  /** One line on the card; must not give the ending away. */
  summaryI18n: z.object({ uk: text, en: text }).catchall(text),
  topics: z.array(z.string()).min(1).max(3),
  keywords: z.array(z.string()).min(5).max(8),
  series: z
    .strictObject({
      id: z.string().regex(/^series:[a-z0-9]+(?:-[a-z0-9]+)*$/),
      episode: z.int().min(1),
      of: z.int().min(5).max(8),
    })
    .optional(),
  deckId: z.string().min(1).optional(),
  paragraphs: z.array(paragraphSchema).min(1),
});

export type TextFile = z.infer<typeof textFileSchema>;

/** Sentences in reading order: a sentence is addressed by its index here. */
export const sentencesOf = (t: Pick<TextFile, 'paragraphs'>) =>
  t.paragraphs.flatMap((p) => p.sentences.map((s) => s.text));
