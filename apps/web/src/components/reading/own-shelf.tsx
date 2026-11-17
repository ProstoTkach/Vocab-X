'use client';

import { OWN_LIMITS, type LangCode, type OwnText } from '@vocabx/core';
import { Plus, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { Button, buttonClass } from '@/components/ui/button';
import { useToast } from '@/components/ui/toast';
import { Link } from '@/i18n/navigation';
import { useRepos } from '@/lib/repos';

const wordsIn = (body: string) => body.split(/\s+/).filter(Boolean).length;

/** The learner's own texts of the language studied, with the way to add one. Works offline. */
export function OwnShelf({ lang }: { lang: LangCode }) {
  const t = useTranslations('reading');
  const repos = useRepos();
  const toast = useToast();
  const [texts, setTexts] = useState<OwnText[] | null>(null);
  const [all, setAll] = useState<Record<string, OwnText>>({});

  useEffect(() => {
    let live = true;
    void repos.ownTexts.get().then((own) => {
      if (!live) return;
      setAll(own);
      setTexts(
        Object.values(own)
          .filter((o) => o.lang === lang)
          .sort((a, b) => b.createdAt - a.createdAt),
      );
    });
    return () => {
      live = false;
    };
  }, [repos, lang]);

  const remove = async (own: OwnText) => {
    const { [own.id]: _gone, ...rest } = all;
    await repos.ownTexts.save(rest);
    const records = await repos.reading.get();
    const { [`text:${own.id}`]: _record, ...keep } = records;
    await repos.reading.save(keep);
    setAll(rest);
    setTexts((list) => list?.filter((o) => o.id !== own.id) ?? null);
    toast({ title: t('own.deleted') });
  };

  if (texts === null) return null;
  const full = Object.keys(all).length >= OWN_LIMITS.texts;
  return (
    <section aria-label={t('own.shelf')} className="flex flex-col gap-3" data-testid="own-shelf">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-display text-lg font-semibold">{t('own.shelf')}</h2>
        {!full && (
          <Link
            href="/reading/new"
            className={buttonClass('secondary', 'sm')}
            data-testid="own-add"
          >
            <Plus aria-hidden className="size-4" />
            {t('own.add')}
          </Link>
        )}
      </div>
      {full && <p className="text-sm text-fg-muted">{t('own.full', { max: OWN_LIMITS.texts })}</p>}
      {texts.length === 0 ? (
        <p className="text-sm text-fg-muted text-pretty">{t('own.shelfHint')}</p>
      ) : (
        <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {texts.map((o) => (
            <li
              key={o.id}
              className="flex items-stretch gap-2 rounded-card border border-line/70 bg-surface shadow-card"
            >
              <Link
                href={`/reading/${o.id}`}
                className="flex min-w-0 flex-1 flex-col gap-1 rounded-card p-4 transition-colors motion-fast hover:text-accent focus-visible:text-accent"
              >
                <span className="truncate font-display text-lg font-bold">{o.title}</span>
                <span className="text-sm text-fg-muted">
                  {t('words', { count: wordsIn(o.body) })}
                </span>
              </Link>
              <Button
                variant="ghost"
                size="icon"
                aria-label={t('own.delete', { title: o.title })}
                className="m-2 self-start"
                onClick={() => void remove(o)}
              >
                <Trash2 aria-hidden className="size-4" />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
