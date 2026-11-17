'use client';

import type { TextFormat } from '@vocabx/core';
import { useTranslations } from 'next-intl';

/** Topics of the library that have a name in the messages (anything else shows its id). */
export const TOPIC_IDS = [
  'food',
  'social',
  'home',
  'education',
  'tech',
  'sport',
  'travel',
  'health',
  'work',
  'emotions',
  'money',
  'ai',
  'climate',
  'career',
  'society',
] as const;
type TopicId = (typeof TOPIC_IDS)[number];

const isTopic = (id: string): id is TopicId => (TOPIC_IDS as readonly string[]).includes(id);

/** The name of a topic in the interface language. */
export function useTopicLabel(): (id: string) => string {
  const t = useTranslations('reading.topics');
  return (id) => (isTopic(id) ? t(id) : id);
}

/** The name of a text format in the interface language. */
export function useFormatLabel(): (format: TextFormat) => string {
  const t = useTranslations('reading.formats');
  return (format) => t(format);
}
