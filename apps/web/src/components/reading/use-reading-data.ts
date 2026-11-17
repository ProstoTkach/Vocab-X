'use client';

import { adapterFor, loadLexicon } from '@vocabx/content';
import {
  knownSet,
  type Deck,
  type KnownSet,
  type LangCode,
  type LanguageAdapter,
  type Lexicon,
  type Profile,
  type ReadingRecords,
} from '@vocabx/core';
import { useEffect, useState } from 'react';
import { useClock } from '@/lib/clock';
import { useRepos } from '@/lib/repos';

export interface ReadingData {
  profile: Profile;
  lang: LangCode;
  adapter: LanguageAdapter;
  lexicon: Lexicon;
  known: KnownSet;
  /** Lemmas of every word the learner has saved, studied or not. */
  saved: ReadonlySet<string>;
  records: ReadingRecords;
  /** Ranks of the lemmas of the learner's words that are due for review now. */
  dueRanks: ReadonlySet<number>;
  /** The learner's decks of this language (the deck of a text among them). */
  decks: Deck[];
}

/**
 * What the reading pages need about the learner and the language: word data, the lemmas the
 * learner knows or has saved, and where they stopped in each text. `missing` when the studied
 * language has no word data; null while loading. `version` reloads it (after a word is added).
 */
export function useReadingData(version = 0): ReadingData | 'missing' | null {
  const repos = useRepos();
  const { clock } = useClock();
  const [data, setData] = useState<ReadingData | 'missing' | null>(null);

  useEffect(() => {
    const ctrl = new AbortController();
    const stale = () => ctrl.signal.aborted;
    void (async () => {
      const profile = await repos.profile.get();
      if (!profile) return;
      const lang = profile.activeTargetLang;
      const lexicon = await loadLexicon(lang);
      if (stale()) return;
      if (!lexicon) return setData('missing');
      const [words, progress, decks, records] = await Promise.all([
        repos.words.listByLang(lang),
        repos.progress.listByLang(lang),
        repos.decks.list({ lang, includeArchived: true }),
        repos.reading.get(),
      ]);
      if (stale()) return;
      const known = knownSet(
        {
          lang,
          words,
          withProgress: new Set(progress.map((p) => p.wordId)),
          decks,
          placement: null,
        },
        lexicon,
      );
      const saved = new Set<string>();
      for (const w of words)
        saved.add(/\s/.test(w.term.trim()) ? w.term.trim().toLowerCase() : lexicon.lemma(w.term));
      const now = clock.now();
      const dueIds = new Set(progress.filter((p) => p.dueAt <= now).map((p) => p.wordId));
      const dueRanks = new Set<number>();
      for (const w of words) {
        if (!dueIds.has(w.id) || /\s/.test(w.term.trim())) continue;
        const rank = lexicon.rank(lexicon.lemma(w.term));
        if (rank > 0) dueRanks.add(rank);
      }
      setData({
        profile,
        lang,
        adapter: adapterFor(lang),
        lexicon,
        known,
        saved,
        records,
        dueRanks,
        decks,
      });
    })();
    return () => ctrl.abort();
  }, [repos, clock, version]);

  return data;
}
