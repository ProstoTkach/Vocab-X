'use client';

import {
  annotateSentences,
  awardReadingXp,
  buildOwnText,
  isOwnSlug,
  coverageOfRanks,
  flattenText,
  profileText,
  textDeckCandidates,
  textDeckOf,
  textIdOfSlug,
  touchReading,
  type FlatSentence,
  type LangCode,
  type ManifestEntry,
  type OwnText,
  type ReadingText,
  type SentencePart,
  type WordPart,
} from '@vocabx/core';
import { useLocale, useTranslations } from 'next-intl';
import { Play, Sparkles } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useRef, useState, type ComponentProps } from 'react';
import { BackLink } from '@/components/back-link';
import { Badge } from '@/components/ui/badge';
import { Button, buttonClass } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Switch } from '@/components/ui/switch';
import { useToast } from '@/components/ui/toast';
import { Link } from '@/i18n/navigation';
import { track } from '@/lib/analytics';
import { useClock } from '@/lib/clock';
import { cx } from '@/lib/cx';
import { loadManifest, loadText } from '@/lib/reading/library';
import { useRepos } from '@/lib/repos';
import { OwnListen } from './own-listen';
import { TextWordPicker } from './text-word-picker';
import { useReadingData } from './use-reading-data';
import { useReadingSettings } from './use-reading-settings';
import { WordPanel } from './word-panel';

type Loaded =
  | { state: 'loading' }
  | { state: 'failed' }
  | { state: 'missing' }
  | { state: 'own'; own: OwnText }
  | { state: 'ready'; entry: ManifestEntry; text: ReadingText };

/** Waits for a pause in scrolling before the place in the text is saved. */
const SAVE_DELAY_MS = 800;

/** Words offered in the warm-up at most, so it stays a minute's job. */
const WARMUP_MAX = 30;

interface Picked {
  sentence: number;
  part: number;
}

export function Reader({ slug }: { slug: string }) {
  const t = useTranslations('reading');
  const locale = useLocale() as LangCode;
  const repos = useRepos();
  const { clock, dayOf } = useClock();
  const toast = useToast();
  const startAt = Number(useSearchParams().get('s'));
  const [version, setVersion] = useState(0);
  const data = useReadingData(version);
  const lang = data && data !== 'missing' ? data.lang : null;
  const [result, setResult] = useState<{ key: string; value: Loaded } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [showTranslation, setShowTranslation] = useState(false);
  // The switch of this visit wins; until it is touched, the reading settings decide.
  const [tintChoice, setTint] = useState<boolean | null>(null);
  const [readingSettings, saveReadingSettings] = useReadingSettings();
  const tint = tintChoice ?? readingSettings?.settings.tint ?? true;
  const [picked, setPicked] = useState<Picked | null>(null);
  const [farthest, setFarthest] = useState(0);
  const [warmup, setWarmup] = useState(false);
  const textId = textIdOfSlug(slug);

  // The text of this address: what arrived for another address (or an earlier try) is not it.
  const key = `${lang ?? ''}|${textId}|${attempt}`;
  const fetched = useMemo<Loaded>(
    () => (result?.key === key ? result.value : { state: 'loading' }),
    [result, key],
  );
  // A text of the learner's own is split and measured here, with the word data of the language.
  const loaded = useMemo<Loaded>(() => {
    if (fetched.state !== 'own') return fetched;
    if (!data || data === 'missing') return { state: 'loading' };
    const { text, entry } = buildOwnText(fetched.own, {
      adapter: data.adapter,
      lexicon: data.lexicon,
    });
    return { state: 'ready', entry, text };
  }, [fetched, data]);
  const isOwn = isOwnSlug(slug);
  useEffect(() => {
    if (!lang) return;
    const ctrl = new AbortController();
    const arrive = (value: Loaded) => {
      if (!ctrl.signal.aborted) setResult({ key, value });
    };
    void (async () => {
      try {
        if (isOwnSlug(slug)) {
          const own = (await repos.ownTexts.get())[slug];
          return arrive(own && own.lang === lang ? { state: 'own', own } : { state: 'missing' });
        }
        const manifest = await loadManifest(lang);
        const entry = manifest.texts.find((e) => e.id === textId);
        if (!entry) return arrive({ state: 'missing' });
        arrive({ state: 'ready', entry, text: await loadText(lang, entry.file) });
      } catch {
        arrive({ state: 'failed' });
      }
    })();
    return () => ctrl.abort();
  }, [lang, textId, key, slug, repos]);

  const sentences = useMemo(
    () => (loaded.state === 'ready' ? flattenText(loaded.text) : []),
    [loaded],
  );
  const parts = useMemo<SentencePart[][]>(() => {
    if (loaded.state !== 'ready' || !data || data === 'missing') return [];
    const speakers = loaded.text.paragraphs.flatMap((p) => (p.speaker ? [p.speaker] : []));
    return annotateSentences(
      sentences.map((s) => s.text),
      { adapter: data.adapter, lexicon: data.lexicon, known: data.known, names: speakers },
    );
  }, [loaded, sentences, data]);

  // The new words of the text for the warm-up, most useful first; words already saved are left out.
  const candidates = useMemo(() => {
    if (loaded.state !== 'ready' || !data || data === 'missing' || sentences.length === 0)
      return [];
    const speakers = loaded.text.paragraphs.flatMap((p) => (p.speaker ? [p.speaker] : []));
    const profile = profileText(
      sentences.map((s) => s.text),
      { adapter: data.adapter, lexicon: data.lexicon, names: speakers },
    );
    return textDeckCandidates(profile, data.known, {
      cefr: loaded.text.cefr,
      have: data.saved,
      max: WARMUP_MAX,
    });
  }, [loaded, sentences, data]);

  const record = data && data !== 'missing' ? data.records[textId] : undefined;
  const recordRef = useRef(record);
  useEffect(() => {
    recordRef.current = record;
  }, [record]);
  const ready = loaded.state === 'ready' && parts.length > 0;

  // Opening a text: note it, and go back to the sentence the learner stopped at (or the one a
  // saved word points to, `?s=`). Once per text, not each time the word data reloads.
  const opened = useRef<string | null>(null);
  const openedAtMs = useRef(0);
  useEffect(() => {
    if (!ready || opened.current === textId) return;
    opened.current = textId;
    openedAtMs.current = clock.now();
    track('reading_open', {
      source: isOwn ? 'own' : textId,
      to: loaded.text.cefr,
      own: isOwn,
      resumed: (recordRef.current?.sentence ?? 0) > 0,
    });
    const at =
      Number.isInteger(startAt) && startAt > 0 ? startAt : (recordRef.current?.sentence ?? 0);
    setFarthest(at);
    void repos.reading
      .get()
      .then((all) => repos.reading.save(touchReading(all, textId, { sentence: at }, clock.now())));
    if (at > 0)
      document
        .querySelector(`[data-sentence="${at}"]`)
        ?.scrollIntoView({ block: 'center', behavior: 'instant' });
  }, [ready, textId, startAt, repos, clock, isOwn, loaded]);

  // The place in the text follows the scrolling: the last sentence that has come into view.
  useEffect(() => {
    if (!ready) return;
    const seen = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        const n = Number((e.target as HTMLElement).dataset.sentence);
        setFarthest((f) => Math.max(f, n));
      }
    });
    document.querySelectorAll('[data-sentence]').forEach((el) => seen.observe(el));
    return () => seen.disconnect();
  }, [ready, showTranslation]);

  useEffect(() => {
    if (!ready || opened.current !== textId || farthest <= (recordRef.current?.sentence ?? 0))
      return;
    const timer = setTimeout(() => {
      void repos.reading
        .get()
        .then((all) =>
          repos.reading.save(touchReading(all, textId, { sentence: farthest }, clock.now())),
        );
    }, SAVE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [farthest, ready, textId, repos, clock]);

  const finish = async () => {
    const all = await repos.reading.get();
    const finishedBefore = all[textId]?.finishedAt !== undefined;
    // Reading XP: once per library text, capped per day (core/reading/xp.ts).
    let gained = 0;
    if (loaded.state === 'ready' && !isOwn && farthest >= sentences.length - 1) {
      const settings = await repos.settings.get();
      const award = awardReadingXp(settings.readingXp, {
        minutes: loaded.entry.minutes,
        readMs: clock.now() - openedAtMs.current,
        finishedBefore,
        own: isOwn,
        day: dayOf(clock.now()),
      });
      gained = award.gained;
      await repos.settings.update({ readingXp: award.next });
    }
    track('reading_finish', {
      source: isOwn ? 'own' : textId,
      to: loaded.state === 'ready' ? loaded.text.cefr : null,
      own: isOwn,
      repeat: finishedBefore,
      count: sentences.length,
      xp: gained,
    });
    await repos.reading.save(
      touchReading(
        all,
        textId,
        { sentence: Math.max(sentences.length - 1, 0), finishedAt: clock.now() },
        clock.now(),
      ),
    );
    toast({
      title: gained > 0 ? t('finishedXpToast', { xp: gained }) : t('finishedToast'),
      tone: 'success',
    });
    setVersion((v) => v + 1);
  };

  // The quiz is the review of the deck of the text: note that the learner went to it.
  const markQuiz = async () => {
    const all = await repos.reading.get();
    track('reading_quiz', { source: isOwn ? 'own' : textId, count: deckWords });
    await repos.reading.save(touchReading(all, textId, { quizAt: clock.now() }, clock.now()));
  };

  const back = <BackLink href="/reading" label={t('back')} />;
  if (data === 'missing' || loaded.state === 'missing')
    return (
      <>
        {back}
        <p className="text-fg-muted">{t('notFound')}</p>
      </>
    );
  if (loaded.state === 'failed')
    return (
      <>
        {back}
        <div className="flex flex-col items-start gap-3">
          <p className="text-fg-muted">{t('loadFailed')}</p>
          <Button variant="secondary" onClick={() => setAttempt((n) => n + 1)}>
            {t('retry')}
          </Button>
        </div>
      </>
    );
  if (!data || loaded.state !== 'ready' || !ready)
    return (
      <>
        {back}
        <p className="text-fg-muted">{t('loading')}</p>
      </>
    );

  const { entry, text } = loaded;
  const title = text.titleI18n[locale] ?? text.title;
  if (warmup)
    return (
      <>
        {back}
        <TextWordPicker
          text={{ id: text.id, title, cefr: text.cefr }}
          lang={data.lang}
          nativeLang={data.profile.nativeLang}
          sentences={sentences}
          candidates={candidates}
          onClose={() => {
            setWarmup(false);
            setVersion((v) => v + 1);
          }}
        />
      </>
    );
  const textDeck = textDeckOf(data.decks, text.id);
  const deckWords = textDeck?.wordIds.length ?? 0;
  const coverage = coverageOfRanks(entry, data.known, data.lexicon);
  const done = record?.finishedAt !== undefined;
  // The accent and speed replace the kept ones (an empty choice means "the device's own").
  const saveVoice = (next: { voice?: string; rate?: number }) => {
    if (!readingSettings) return;
    const { voice: _voice, rate: _rate, ...rest } = readingSettings.settings;
    saveReadingSettings({ ...rest, ...next });
  };

  return (
    <article className="mx-auto max-w-prose pb-16" data-testid="reader">
      {back}
      <header className="mb-6">
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <Badge tone="accent">{t('levelBadge', { cefr: text.cefr })}</Badge>
          <Badge>{t('minutes', { count: text.minutes })}</Badge>
          {done && <Badge tone="success">{t('finished')}</Badge>}
        </div>
        <h1 className="font-display text-display font-bold text-balance">{title}</h1>
        <p className="mt-2 text-fg-muted" data-testid="reader-coverage">
          {t('coverage', { percent: Math.round(coverage.share * 100) })} ·{' '}
          {t('unknownWords', { count: coverage.unknown.length })}
        </p>
      </header>

      {candidates.length > 0 && (
        <section
          aria-label={t('pick.warmupTitle')}
          className="mb-6 flex flex-col items-start gap-3 rounded-card border border-line/70 bg-surface p-4"
          data-testid="reader-warmup"
        >
          <p className="text-fg-muted">{t('pick.warmupText')}</p>
          <Button variant="secondary" onClick={() => setWarmup(true)}>
            <Sparkles aria-hidden className="size-4" />
            {t('pick.warmup', { count: candidates.length })}
          </Button>
        </section>
      )}

      <section
        aria-label={t('options')}
        className="mb-6 rounded-card border border-line/70 bg-surface px-4"
      >
        {!isOwn && (
          <Switch
            label={t('showTranslation')}
            checked={showTranslation}
            onCheckedChange={setShowTranslation}
          />
        )}
        <Switch label={t('showTint')} checked={tint} onCheckedChange={setTint} />
      </section>

      {isOwn && readingSettings && (
        <OwnListen
          sentences={sentences.map((s) => s.text)}
          lang={data.lang}
          voice={readingSettings.settings.voice}
          rate={readingSettings.settings.rate}
          onChange={saveVoice}
        />
      )}

      <div className="flex flex-col gap-4 text-lg leading-relaxed">
        {text.paragraphs.map((p, pi) => (
          <p key={pi} className={cx(showTranslation && 'flex flex-col gap-3')}>
            {sentences
              .filter((s) => s.paragraph === pi)
              .map((s) => (
                <SentenceView
                  key={s.index}
                  sentence={s}
                  parts={parts[s.index] ?? []}
                  nativeLang={data.profile.nativeLang}
                  showTranslation={showTranslation}
                  tint={tint}
                  saved={data.saved}
                  picked={picked?.sentence === s.index ? picked.part : null}
                  onPick={(part) => setPicked(part === null ? null : { sentence: s.index, part })}
                  textId={text.id}
                  lang={data.lang}
                  onAdded={() => setVersion((v) => v + 1)}
                />
              ))}
          </p>
        ))}
      </div>

      <footer className="mt-10 flex flex-col items-start gap-3">
        <p className="text-sm text-fg-muted">
          {t('progress', {
            done: Math.min(farthest + 1, sentences.length),
            total: sentences.length,
          })}
        </p>
        {!done && (
          <Button onClick={() => void finish()} data-testid="reader-finish">
            {t('finish')}
          </Button>
        )}
        {done && textDeck && deckWords > 0 && (
          <div className="flex flex-col items-start gap-2" data-testid="reader-quiz">
            <p className="text-fg-muted">{t('pick.quizText', { count: deckWords })}</p>
            <Link
              href={`/review?deck=${encodeURIComponent(textDeck.id)}`}
              className={buttonClass('primary')}
              onClick={() => void markQuiz()}
            >
              <Play aria-hidden className="size-4" />
              {t('pick.quiz')}
            </Link>
          </div>
        )}
      </footer>
    </article>
  );
}

interface SentenceViewProps {
  sentence: FlatSentence;
  parts: SentencePart[];
  nativeLang: LangCode;
  lang: LangCode;
  textId: string;
  showTranslation: boolean;
  tint: boolean;
  saved: ReadonlySet<string>;
  /** Index of the tapped word in this sentence. */
  picked: number | null;
  onPick: (part: number | null) => void;
  onAdded: () => void;
}

function SentenceView({
  sentence,
  parts,
  nativeLang,
  lang,
  textId,
  showTranslation,
  tint,
  saved,
  picked,
  onPick,
  onAdded,
}: SentenceViewProps) {
  const t = useTranslations('reading');
  const translation = sentence.translations[nativeLang];
  return (
    <span data-sentence={sentence.index} className={cx(showTranslation && 'block')}>
      {sentence.speaker && (
        <strong className="me-2">{t('speaker', { name: sentence.speaker })}</strong>
      )}
      {parts.map((part, i) => {
        if (part.kind === 'gap' || part.name) return <span key={i}>{part.text}</span>;
        const isSaved = saved.has(part.lemma);
        const button = (
          <WordButton
            word={part}
            state={part.known ? 'known' : isSaved ? 'saved' : 'new'}
            tint={tint}
            onClick={() => onPick(picked === i ? null : i)}
          />
        );
        if (picked !== i) return <span key={i}>{button}</span>;
        return (
          <Popover key={i} open onOpenChange={(open) => !open && onPick(null)}>
            <PopoverTrigger asChild>{button}</PopoverTrigger>
            <PopoverContent label={t('word.title')} className="w-[min(22rem,calc(100vw-1.5rem))]">
              <WordPanel
                word={part}
                sentence={sentence}
                text={{ id: textId }}
                lang={lang}
                nativeLang={nativeLang}
                saved={isSaved}
                onAdded={() => {
                  onPick(null);
                  onAdded();
                }}
              />
            </PopoverContent>
          </Popover>
        );
      })}
      {showTranslation && translation && (
        <span className="mt-1 block text-base text-fg-muted text-pretty">{translation}</span>
      )}{' '}
    </span>
  );
}

function WordButton({
  word,
  state,
  tint,
  onClick,
  ...rest
}: {
  word: WordPart;
  state: 'known' | 'saved' | 'new';
  tint: boolean;
  onClick: () => void;
} & Omit<ComponentProps<'button'>, 'onClick' | 'children' | 'className'>) {
  // `rest` carries the props Radix's trigger adds (aria-*, data-state, ref handlers).
  return (
    <button
      {...rest}
      type="button"
      onClick={onClick}
      data-word={word.lemma}
      data-known={state}
      className={cx(
        'rounded-sm px-0.5 outline-none transition-colors motion-fast focus-visible:ring-2 focus-visible:ring-accent',
        'hover:bg-surface-3',
        tint && state === 'new' && 'bg-accent/15 underline decoration-accent/60 underline-offset-4',
        tint &&
          state === 'saved' &&
          'underline decoration-dotted decoration-accent underline-offset-4',
      )}
    >
      {word.text}
    </button>
  );
}
