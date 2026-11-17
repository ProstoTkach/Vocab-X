'use client';

import { textSlug, type LangCode, type ManifestEntry } from '@vocabx/core';
import { useLocale, useTranslations } from 'next-intl';
import { Badge } from '@/components/ui/badge';
import { Link } from '@/i18n/navigation';
import { cx } from '@/lib/cx';

export type TextState = 'new' | 'started' | 'finished';

/** One text of the library: level, time, format, how much of it the learner knows, and its state. */
export function TextCard({
  entry,
  share,
  state,
  className,
}: {
  entry: ManifestEntry;
  /** Share of the text's words the learner knows, 0…1. */
  share: number;
  state: TextState;
  className?: string;
}) {
  const t = useTranslations('reading');
  const locale = useLocale() as LangCode;
  const title = entry.titleI18n[locale] ?? entry.title;
  return (
    <Link
      href={`/reading/${textSlug(entry.id)}`}
      className={cx(
        'flex h-full flex-col gap-2 rounded-card border border-line/70 bg-surface p-4 shadow-card transition-colors motion-fast hover:border-accent focus-visible:border-accent',
        className,
      )}
    >
      <span className="flex flex-wrap items-center gap-2">
        <Badge tone="accent">{entry.cefr}</Badge>
        <Badge>{t('minutes', { count: entry.minutes })}</Badge>
        {entry.series ? (
          <Badge>{t('card.episode', { episode: entry.series.episode, of: entry.series.of })}</Badge>
        ) : (
          <Badge>{t(`formats.${entry.format}`)}</Badge>
        )}
        {state === 'finished' && <Badge tone="success">{t('finished')}</Badge>}
        {state === 'started' && <Badge tone="info">{t('card.started')}</Badge>}
      </span>
      <span className="font-display text-lg font-bold text-balance">{title}</span>
      <span className="text-sm text-fg-muted text-pretty">
        {entry.summaryI18n[locale] ?? entry.summaryI18n.en}
      </span>
      <span className="mt-auto text-sm text-fg-muted">
        {t('coverage', { percent: Math.round(share * 100) })}
      </span>
    </Link>
  );
}
