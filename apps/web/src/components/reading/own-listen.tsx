'use client';

import { getLanguage } from '@vocabx/content';
import type { LangCode } from '@vocabx/core';
import { Square, Volume2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { SelectField } from '@/components/ui/field';
import { Segmented } from '@/components/ui/segmented';
import { useSpeech } from '@/lib/speech';

const RATES = [0.75, 1, 1.25] as const;
const RATE_KEYS = { 0.75: 'slow', 1: 'normal', 1.25: 'fast' } as const;
const DEFAULT_ACCENT = '';

/**
 * Reads a text of the learner's own aloud with the voice of the device: the accent (among the
 * voices the device has) and the speed are chosen here and kept in the reading settings. No audio
 * is stored, nothing is highlighted: it is the device's voice, sentence after sentence.
 */
export function OwnListen({
  sentences,
  lang,
  voice,
  rate,
  onChange,
}: {
  sentences: readonly string[];
  lang: LangCode;
  /** Accent kept in the settings ("en-GB"), if the learner chose one. */
  voice: string | undefined;
  rate: number | undefined;
  onChange: (next: { voice?: string; rate?: number }) => void;
}) {
  const t = useTranslations('reading');
  const speech = useSpeech();
  const base = getLanguage(lang)?.speechLang ?? lang;
  const baseLang = base.split('-')[0]!;
  const accents = speech.accents(baseLang);
  // A kept accent the device does not have (another phone) falls back to the language's own.
  const accent = voice && accents.includes(voice) ? voice : DEFAULT_ACCENT;
  const speechLang = accent || base;
  const speed = RATES.find((r) => r === rate) ?? 1;
  const [playing, setPlaying] = useState(false);
  // Each start or stop makes a new run; a loop that is no longer the current run ends.
  const run = useRef(0);

  const stop = useCallback(() => {
    run.current++;
    speech.stop();
    setPlaying(false);
  }, [speech]);
  useEffect(
    () => () => {
      run.current++;
    },
    [],
  );

  const play = async () => {
    const mine = ++run.current;
    setPlaying(true);
    for (const text of sentences) {
      await speech.speak(text, speechLang, { rate: speed });
      if (run.current !== mine) return;
    }
    setPlaying(false);
  };

  if (!speech.canSpeak(base)) return <p className="text-sm text-fg-muted">{t('listen.noVoice')}</p>;
  return (
    <section
      aria-label={t('listen.title')}
      className="mb-6 flex flex-col gap-4 rounded-card border border-line/70 bg-surface p-4"
      data-testid="own-listen"
    >
      <div className="flex flex-wrap items-center gap-3">
        {playing ? (
          <Button variant="secondary" onClick={stop}>
            <Square aria-hidden className="size-4" />
            {t('listen.stop')}
          </Button>
        ) : (
          <Button onClick={() => void play()} data-testid="own-play">
            <Volume2 aria-hidden className="size-4" />
            {t('listen.play')}
          </Button>
        )}
      </div>
      {accents.length > 1 && (
        <SelectField
          label={t('listen.accent')}
          value={accent}
          options={[
            { value: DEFAULT_ACCENT, label: t('listen.accentDefault') },
            ...accents.map((a) => ({ value: a, label: a })),
          ]}
          onChange={(e) => {
            stop();
            onChange({
              ...(e.target.value ? { voice: e.target.value } : {}),
              ...(rate ? { rate } : {}),
            });
          }}
        />
      )}
      <Segmented
        label={t('listen.speed')}
        value={`${speed}`}
        options={RATES.map((r) => ({ value: `${r}`, label: t(`listen.${RATE_KEYS[r]}`) }))}
        onChange={(v) => {
          stop();
          onChange({ ...(voice ? { voice } : {}), rate: Number(v) });
        }}
      />
      <p className="text-xs text-fg-muted">{t('listen.hint')}</p>
    </section>
  );
}
