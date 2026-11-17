'use client';

import {
  buildShelves,
  coverageOfRanks,
  CEFR_LEVELS,
  rankTexts,
  READING_PARAMS,
  searchTexts,
  seededRng,
  TEXT_FORMATS,
  topicsOf,
  type Cefr,
  type Manifest,
  type ManifestEntry,
  type ReadingSettings,
  type Shelf,
  type TextFormat,
} from '@vocabx/core';
import { Search, SlidersHorizontal } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { CheckMenu } from '@/components/ui/check-menu';
import { ChipGroup } from '@/components/ui/chips';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { inputClass } from '@/components/ui/field';
import { Segmented } from '@/components/ui/segmented';
import { Switch } from '@/components/ui/switch';
import { useClock } from '@/lib/clock';
import { cx } from '@/lib/cx';
import { loadManifest } from '@/lib/reading/library';
import { OwnShelf } from './own-shelf';
import { TextCard, type TextState } from './text-card';
import { useFormatLabel, useTopicLabel } from './topic-label';
import { TopicPicker } from './topic-picker';
import { useReadingData, type ReadingData } from './use-reading-data';
import { useReadingSettings } from './use-reading-settings';

const TARGET_KEYS = ['targetHard', 'targetBalanced', 'targetEasy'] as const;

/**
 * The reading tab: topics on the first visit, then shelves over the library (continue, for you,
 * your topics, short, read) or, once the learner searches or filters, a list of matches.
 */
export function ReadingTab() {
  const t = useTranslations('reading');
  const data = useReadingData();
  const [settings, saveSettings] = useReadingSettings();
  const [manifest, setManifest] = useState<Manifest | 'failed' | null>(null);
  const [attempt, setAttempt] = useState(0);
  const lang = data && data !== 'missing' ? data.lang : null;

  useEffect(() => {
    if (!lang) return;
    let live = true;
    void loadManifest(lang).then(
      (m) => live && setManifest(m),
      () => live && setManifest('failed'),
    );
    return () => {
      live = false;
    };
  }, [lang, attempt]);

  if (data === 'missing') return <p className="text-fg-muted">{t('listEmpty')}</p>;
  // Own texts live on the device: they are there whether or not the library loads.
  const own = data && lang ? <OwnShelf lang={lang} /> : null;
  if (manifest === 'failed')
    return (
      <div className="flex flex-col gap-6">
        {own}
        <div className="flex flex-col items-start gap-3">
          <p className="text-fg-muted">{t('listFailed')}</p>
          <Button
            variant="secondary"
            onClick={() => {
              setManifest(null);
              setAttempt((n) => n + 1);
            }}
          >
            {t('retry')}
          </Button>
        </div>
      </div>
    );
  if (!data || !manifest || !settings) return <p className="text-fg-muted">{t('loading')}</p>;
  if (manifest.texts.length === 0)
    return (
      <div className="flex flex-col gap-6">
        {own}
        <p className="text-fg-muted">{t('listEmpty')}</p>
      </div>
    );
  if (!settings.chosen)
    return (
      <TopicPicker
        topics={topicsOf(manifest.texts)}
        onDone={(topics) => saveSettings({ ...settings.settings, topics })}
      />
    );
  return (
    <div className="flex flex-col gap-6">
      {own}
      <Library
        data={data}
        manifest={manifest}
        settings={settings.settings}
        onSettings={saveSettings}
      />
    </div>
  );
}

interface Filters {
  levels: Cefr[];
  minutes: string[];
  formats: TextFormat[];
  topics: string[];
}
const NO_FILTERS: Filters = { levels: [], minutes: [], formats: [], topics: [] };

function Library({
  data,
  manifest,
  settings,
  onSettings,
}: {
  data: ReadingData;
  manifest: Manifest;
  settings: ReadingSettings;
  onSettings: (next: ReadingSettings) => void;
}) {
  const t = useTranslations('reading');
  const { clock, dayOf } = useClock();
  const topicLabel = useTopicLabel();
  const formatLabel = useFormatLabel();
  const [query, setQuery] = useState('');
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const { lexicon, adapter, known, records, dueRanks } = data;
  const today = dayOf(clock.now());

  const shares = useMemo(
    () =>
      new Map(manifest.texts.map((e) => [e.id, coverageOfRanks(e, known, lexicon).share] as const)),
    [manifest, known, lexicon],
  );
  const shelfCtx = useMemo(
    () => ({
      coverage: (e: ManifestEntry) => shares.get(e.id) ?? 0,
      targetCoverage: settings.targetCoverage,
      dueRanks,
      topics: settings.topics,
      records,
      // One order for the whole day, a new one tomorrow.
      rng: seededRng(`shelf:${today}`),
    }),
    [shares, settings.targetCoverage, settings.topics, dueRanks, records, today],
  );
  const shelves = useMemo(() => buildShelves(manifest.texts, shelfCtx), [manifest, shelfCtx]);
  const filtering =
    query.trim() !== '' ||
    filters.levels.length +
      filters.minutes.length +
      filters.formats.length +
      filters.topics.length >
      0;
  const results = useMemo(() => {
    if (!filtering) return [];
    const order = new Map(
      rankTexts(manifest.texts, { ...shelfCtx, rng: seededRng(`shelf:${today}`) }).map(
        (r, i) => [r.entry.id, i] as const,
      ),
    );
    const hits = searchTexts(
      manifest.texts,
      query,
      {
        levels: filters.levels,
        minutes: filters.minutes.map(Number),
        formats: filters.formats,
        topics: filters.topics,
      },
      {
        lexicon,
        tokenize: (s) => adapter.tokenize(s),
        normalize: (s) => s.normalize('NFC').toLowerCase(),
      },
    );
    // Better matches first; among equals, the texts the shelves would put first.
    return hits
      .sort((a, b) => b.score - a.score || order.get(a.entry.id)! - order.get(b.entry.id)!)
      .map((h) => h.entry);
  }, [filtering, manifest, shelfCtx, today, query, filters, lexicon, adapter]);

  const stateOf = (e: ManifestEntry): TextState => {
    const r = records[e.id];
    return !r ? 'new' : r.finishedAt !== undefined ? 'finished' : 'started';
  };
  const card = (e: ManifestEntry, className?: string) => (
    <TextCard
      entry={e}
      share={shares.get(e.id) ?? 0}
      state={stateOf(e)}
      {...(className ? { className } : {})}
    />
  );
  const clear = () => {
    setQuery('');
    setFilters(NO_FILTERS);
  };
  const levelsInLibrary = CEFR_LEVELS.filter((c) => manifest.texts.some((e) => e.cefr === c));
  const topicsInLibrary = topicsOf(manifest.texts);
  const formatsInLibrary = TEXT_FORMATS.filter((f) => manifest.texts.some((e) => e.format === f));

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-3">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-[minmax(0,1fr)_repeat(4,auto)]">
          <div className="relative col-span-2 lg:col-span-1">
            <Search
              aria-hidden
              className="pointer-events-none absolute start-3.5 top-1/2 size-4 -translate-y-1/2 text-fg-muted"
            />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label={t('search')}
              placeholder={t('search')}
              className={cx(inputClass, 'ps-10')}
            />
          </div>
          <CheckMenu
            label={t('filterLevel')}
            options={levelsInLibrary.map((c) => ({ value: c, label: c }))}
            selected={filters.levels}
            onChange={(levels) => setFilters({ ...filters, levels })}
            className="lg:w-36"
          />
          <CheckMenu
            label={t('filterLength')}
            options={READING_PARAMS.minutes.map((m) => ({
              value: `${m}`,
              label: t('minutes', { count: m }),
            }))}
            selected={filters.minutes}
            onChange={(minutes) => setFilters({ ...filters, minutes })}
            className="lg:w-36"
          />
          <CheckMenu
            label={t('filterFormat')}
            options={formatsInLibrary.map((f) => ({ value: f, label: formatLabel(f) }))}
            selected={filters.formats}
            onChange={(formats) => setFilters({ ...filters, formats })}
            className="lg:w-40"
          />
          <CheckMenu
            label={t('filterTopic')}
            options={topicsInLibrary.map((id) => ({ value: id, label: topicLabel(id) }))}
            selected={filters.topics}
            onChange={(topics) => setFilters({ ...filters, topics })}
            className="lg:w-40"
          />
        </div>

        <Collapsible open={settingsOpen} onOpenChange={setSettingsOpen}>
          <CollapsibleTrigger className="justify-start" data-testid="reading-settings-toggle">
            <SlidersHorizontal aria-hidden className="size-4" />
            <span className="me-auto">{t('settings.title')}</span>
          </CollapsibleTrigger>
          <CollapsibleContent>
            <Card className="flex flex-col gap-4" data-testid="reading-settings">
              <ChipGroup
                label={t('settings.topics')}
                hint={t('settings.topicsHint')}
                value={settings.topics}
                options={topicsInLibrary.map((id) => ({ value: id, label: topicLabel(id) }))}
                onChange={(topics) => onSettings({ ...settings, topics })}
              />
              <Segmented
                label={t('settings.target')}
                value={`${settings.targetCoverage}`}
                options={READING_PARAMS.coverageTargets.map((c, i) => ({
                  value: `${c}`,
                  label: t(`settings.${TARGET_KEYS[i]!}`, { percent: Math.round(c * 100) }),
                }))}
                onChange={(v) => onSettings({ ...settings, targetCoverage: Number(v) })}
              />
              <p className="-mt-2 text-xs text-fg-muted">{t('settings.targetHint')}</p>
              <Switch
                label={t('showTint')}
                checked={settings.tint}
                onCheckedChange={(tint) => onSettings({ ...settings, tint })}
              />
            </Card>
          </CollapsibleContent>
        </Collapsible>
      </div>

      {filtering ? (
        <section aria-live="polite" className="flex flex-col gap-3" data-testid="reading-results">
          <div className="flex items-center justify-between gap-3">
            <p className="text-sm text-fg-muted">{t('results', { count: results.length })}</p>
            <Button variant="secondary" size="sm" onClick={clear}>
              {t('clearFilters')}
            </Button>
          </div>
          {results.length === 0 ? (
            <p className="text-fg-muted">{t('noMatches')}</p>
          ) : (
            <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {results.map((e) => (
                <li key={e.id}>{card(e)}</li>
              ))}
            </ul>
          )}
        </section>
      ) : (
        <div className="flex flex-col gap-6" data-testid="reading-list">
          {shelves.map((s) => (
            <ShelfRow key={s.id + (s.topic ?? '')} shelf={s} card={card} />
          ))}
        </div>
      )}
    </div>
  );
}

function ShelfRow({
  shelf,
  card,
}: {
  shelf: Shelf;
  card: (e: ManifestEntry, className?: string) => React.ReactNode;
}) {
  const t = useTranslations('reading.shelves');
  const topicLabel = useTopicLabel();
  const title =
    shelf.id === 'topic' ? t('topic', { topic: topicLabel(shelf.topic ?? '') }) : t(shelf.id);
  return (
    <section aria-label={title} data-shelf={shelf.id} className="flex flex-col gap-3">
      <h2 className="font-display text-lg font-semibold">{title}</h2>
      {/* A row that scrolls sideways, card by card; on a wide screen the cards are larger. */}
      <ul className="flex snap-x snap-mandatory gap-3 overflow-x-auto pb-2">
        {shelf.texts.map((e) => (
          <li key={e.id} className="w-72 shrink-0 snap-start md:w-80">
            {card(e)}
          </li>
        ))}
      </ul>
    </section>
  );
}
