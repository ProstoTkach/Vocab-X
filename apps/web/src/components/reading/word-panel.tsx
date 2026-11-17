'use client';

import {
  addWord,
  cefrOfBand,
  ensurePersonalDeck,
  type FlatSentence,
  type LangCode,
  type ReadingText,
  type WordPart,
} from '@vocabx/core';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { inputClass } from '@/components/ui/field';
import { useToast } from '@/components/ui/toast';
import { useClock } from '@/lib/clock';
import { newId } from '@/lib/ids';
import { useLexicon } from '@/lib/lexicon/use-lexicon';
import { useRepos } from '@/lib/repos';

export interface WordPanelProps {
  word: WordPart;
  sentence: FlatSentence;
  text: Pick<ReadingText, 'id'>;
  lang: LangCode;
  nativeLang: LangCode;
  /** The lemma is already one of the learner's words. */
  saved: boolean;
  onAdded: () => void;
}

/** The inside of the popover of a tapped word: what it is, its sentence, and "add". */
export function WordPanel({
  word,
  sentence,
  text,
  lang,
  nativeLang,
  saved,
  onAdded,
}: WordPanelProps) {
  const t = useTranslations('reading.word');
  const words = useTranslations('words');
  const repos = useRepos();
  const { clock } = useClock();
  const toast = useToast();
  const lexicon = useLexicon();
  const [value, setValue] = useState('');
  const [options, setOptions] = useState<string[]>([]);
  /** The word whose suggestions have come (or failed): until then the lookup is running. */
  const [looked, setLooked] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const cefr = cefrOfBand(word.band);
  const own = sentence.translations[nativeLang];
  const offer = !saved && !word.known;
  const loading = offer && looked !== word.lemma;

  useEffect(() => {
    if (!offer) return;
    const ctrl = new AbortController();
    void lexicon.translations
      .translate({ text: word.lemma, from: lang, to: nativeLang, signal: ctrl.signal })
      .then((found) => {
        if (ctrl.signal.aborted) return;
        setOptions(found.slice(0, 4));
        setValue((v) => v || found[0] || '');
      })
      .catch(() => {})
      .finally(() => {
        if (!ctrl.signal.aborted) setLooked(word.lemma);
      });
    return () => ctrl.abort();
    // The lookup belongs to the word; `lexicon` is rebuilt only when a limit message changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [word.lemma, lang, nativeLang, offer]);

  const add = async () => {
    const translation = value.trim();
    if (!translation) return setTried(true);
    setBusy(true);
    try {
      const ctx = { now: clock.now(), newId };
      const deck = await ensurePersonalDeck(repos, lang, words('personalDeck'), ctx);
      await addWord(
        repos,
        deck,
        {
          term: word.lemma,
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
      toast({ title: t('added', { word: word.lemma }), tone: 'success' });
      onAdded();
    } finally {
      setBusy(false);
    }
  };

  const missing = tried && !value.trim();
  return (
    <div className="flex flex-col gap-3" data-testid="word-panel">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-display text-lg font-bold">{word.text}</span>
        <Badge tone={cefr ? 'accent' : 'neutral'}>
          {cefr ? t('level', { cefr }) : t('levelRare')}
        </Badge>
      </div>
      {word.lemma !== word.text.toLowerCase() && (
        <p className="text-sm text-fg-muted">{t('baseForm', { lemma: word.lemma })}</p>
      )}
      <div className="text-sm">
        <p className="font-semibold">{t('sentence')}</p>
        <p className="text-pretty">{sentence.text}</p>
        {own && <p className="mt-1 text-fg-muted text-pretty">{own}</p>}
      </div>
      {saved && <p className="text-sm font-semibold text-success">{t('saved')}</p>}
      {!saved && word.known && <p className="text-sm font-semibold text-success">{t('known')}</p>}
      {offer && (
        <>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="reader-translation" className="text-sm font-semibold">
              {t('translationLabel')}
            </label>
            <input
              id="reader-translation"
              className={inputClass}
              value={value}
              onChange={(e) => setValue(e.target.value)}
              aria-describedby="reader-translation-hint"
            />
            <p
              id="reader-translation-hint"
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
          <Button onClick={() => void add()} disabled={busy}>
            {t('add')}
          </Button>
        </>
      )}
    </div>
  );
}
