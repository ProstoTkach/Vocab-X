'use client';

import {
  addWord,
  cefrOfBand,
  ensureTextDeck,
  type Cefr,
  type FlatSentence,
  type LangCode,
  type LemmaStat,
} from '@vocabx/core';
import { CircleCheck, Plus, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button, buttonClass } from '@/components/ui/button';
import { inputClass } from '@/components/ui/field';
import { ProgressBar } from '@/components/ui/progress-bar';
import { useToast } from '@/components/ui/toast';
import { HighlightedText } from '@/components/words/highlighted-text';
import { Link } from '@/i18n/navigation';
import { useClock } from '@/lib/clock';
import { newId } from '@/lib/ids';
import { useLexicon } from '@/lib/lexicon/use-lexicon';
import { useRepos } from '@/lib/repos';

export interface TextWordPickerProps {
  text: { id: string; title: string; cefr: Cefr };
  lang: LangCode;
  nativeLang: LangCode;
  sentences: readonly FlatSentence[];
  /** The words to go through, most useful first (`textDeckCandidates`). */
  candidates: readonly LemmaStat[];
  /** Called when the learner leaves: with how many words were added in this run. */
  onClose: (added: number) => void;
}

/**
 * The warm-up before reading: the new words of the text one by one, each with its sentence and a
 * translation to check; "Add" puts the word in the deck of the text, "Skip" leaves it out.
 * Every choice is saved at once, so the picker can be left at any moment.
 */
export function TextWordPicker({
  text,
  lang,
  nativeLang,
  sentences,
  candidates,
  onClose,
}: TextWordPickerProps) {
  const t = useTranslations('reading.pick');
  const repos = useRepos();
  const { clock } = useClock();
  const toast = useToast();
  const lexicon = useLexicon();
  const [index, setIndex] = useState(0);
  const [added, setAdded] = useState(0);
  const [skipped, setSkipped] = useState(0);
  const [busy, setBusy] = useState(false);
  const [finished, setFinished] = useState(false);
  const [deckId, setDeckId] = useState<string | null>(null);
  const [value, setValue] = useState('');
  const [options, setOptions] = useState<string[]>([]);
  const [looked, setLooked] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  const stat = candidates[index];
  const sentence = stat ? sentences[stat.sentence] : undefined;
  const lemma = stat?.lemma;

  // The suggestions of the word on the card; the field is the learner's to correct.
  useEffect(() => {
    if (!lemma) return;
    const ctrl = new AbortController();
    void lexicon.translations
      .translate({ text: lemma, from: lang, to: nativeLang, signal: ctrl.signal })
      .then((found) => {
        if (ctrl.signal.aborted) return;
        setOptions(found.slice(0, 4));
        setValue((v) => v || found[0] || '');
      })
      .catch(() => {})
      .finally(() => {
        if (!ctrl.signal.aborted) setLooked(lemma);
      });
    return () => ctrl.abort();
    // One lookup per word; `lexicon` is rebuilt only when a limit message changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lemma, lang, nativeLang]);

  const next = () => {
    setValue('');
    setOptions([]);
    setTried(false);
    if (index + 1 >= candidates.length) setFinished(true);
    setIndex(index + 1);
  };

  const add = async () => {
    if (!stat || !sentence || busy) return;
    const translation = value.trim();
    if (!translation) return setTried(true);
    setBusy(true);
    try {
      const ctx = { now: clock.now(), newId };
      const deck = await ensureTextDeck(
        repos,
        { id: text.id, title: text.title, lang, cefr: text.cefr },
        ctx,
      );
      const own = sentence.translations[nativeLang];
      await addWord(
        repos,
        deck,
        {
          term: stat.lemma,
          translations: { [nativeLang]: [translation] },
          examples: [
            {
              text: sentence.text,
              ...(own ? { translations: { [nativeLang]: own } } : {}),
              from: { textId: text.id, sentence: sentence.index },
            },
          ],
          source: 'public_deck',
        },
        ctx,
      );
      setDeckId(deck.id);
      setAdded((n) => n + 1);
      next();
    } catch {
      toast({ title: t('saveError'), tone: 'danger' });
    } finally {
      setBusy(false);
    }
  };

  const skip = () => {
    if (!stat || busy) return;
    setSkipped((n) => n + 1);
    next();
  };

  if (finished || !stat || !sentence) {
    return (
      <section
        aria-labelledby="text-pick-summary"
        className="mx-auto mt-8 flex w-full max-w-md flex-col items-center gap-4 rounded-card border border-line/70 bg-surface p-6 text-center shadow-card sm:p-8"
        data-testid="text-pick-summary"
      >
        <span className="inline-flex size-16 items-center justify-center rounded-full bg-success text-on-success">
          <CircleCheck aria-hidden className="size-8" />
        </span>
        <h1 id="text-pick-summary" className="font-display text-display font-bold">
          {t('summaryTitle', { count: added })}
        </h1>
        {added > 0 && <p className="text-fg-muted">{t('summaryText')}</p>}
        <div className="flex flex-wrap justify-center gap-2">
          <Button onClick={() => onClose(added)} data-testid="text-pick-read">
            {t('toText')}
          </Button>
          {deckId && (
            <Link href={`/decks/${deckId}`} className={buttonClass('secondary')}>
              {t('toDeck')}
            </Link>
          )}
        </div>
      </section>
    );
  }

  const cefr = cefrOfBand(stat.band);
  const own = sentence.translations[nativeLang];
  const missing = tried && !value.trim();
  const loading = looked !== stat.lemma;
  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-4 pb-10" data-testid="text-pick">
      <header className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-3">
          <h1 className="font-display text-title font-semibold">{t('title')}</h1>
          <Button variant="ghost" size="sm" onClick={() => setFinished(true)}>
            {t('done')}
          </Button>
        </div>
        <ProgressBar
          value={index}
          max={candidates.length}
          label={t('progress', { current: index + 1, total: candidates.length })}
        />
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-sm">
          <p className="text-fg-muted">{t('hint')}</p>
          <p className="flex gap-3 font-medium tabular-nums" aria-live="polite">
            <span className="inline-flex items-center gap-1 text-success">
              <Plus aria-hidden className="size-4" />
              {t('addedCount', { count: added })}
            </span>
            <span className="inline-flex items-center gap-1 text-fg-muted">
              <X aria-hidden className="size-4" />
              {t('skippedCount', { count: skipped })}
            </span>
          </p>
        </div>
      </header>

      <section
        aria-label={stat.lemma}
        className="flex flex-col gap-4 rounded-card border border-line/70 bg-surface p-5 shadow-card sm:p-6"
        data-testid="text-pick-card"
      >
        <div className="flex flex-wrap items-center gap-2">
          <span lang={lang} className="font-display text-display font-bold">
            {stat.lemma}
          </span>
          <Badge tone={cefr ? 'accent' : 'neutral'}>
            {cefr ? t('level', { cefr }) : t('levelRare')}
          </Badge>
          {stat.count > 1 && <Badge>{t('times', { count: stat.count })}</Badge>}
        </div>
        <div className="rounded-control bg-surface-2 px-4 py-3">
          <p lang={lang} className="text-pretty">
            <HighlightedText text={sentence.text} term={stat.form} lang={lang} />
          </p>
          {own && <p className="mt-1 text-sm text-fg-muted text-pretty">{own}</p>}
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="text-pick-translation" className="text-sm font-semibold">
            {t('translationLabel')}
          </label>
          <input
            id="text-pick-translation"
            className={inputClass}
            value={value}
            lang={nativeLang}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && void add()}
            aria-describedby="text-pick-hint"
          />
          <p
            id="text-pick-hint"
            className={missing ? 'text-sm text-danger' : 'text-sm text-fg-muted'}
          >
            {loading ? t('suggesting') : missing ? t('needTranslation') : t('translationHint')}
          </p>
          {options.length > 1 && (
            <div className="flex flex-wrap gap-1.5">
              {options.map((o) => (
                <button
                  key={o}
                  type="button"
                  onClick={() => setValue(o)}
                  className="min-h-8 rounded-full bg-surface-3 px-3 text-sm hover:bg-surface-2"
                >
                  {o}
                </button>
              ))}
            </div>
          )}
        </div>
      </section>

      <div className="grid grid-cols-2 gap-3">
        <Button variant="secondary" size="lg" className="justify-center" onClick={skip}>
          <X aria-hidden className="size-5" />
          {t('skip')}
        </Button>
        <Button
          size="lg"
          className="justify-center"
          onClick={() => void add()}
          disabled={busy}
          data-testid="text-pick-add"
        >
          <Plus aria-hidden className="size-5" />
          {t('add')}
        </Button>
      </div>
    </div>
  );
}
