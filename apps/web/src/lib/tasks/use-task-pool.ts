'use client';

import { adapterFor, loadLexicon, loadTasks } from '@vocabx/content';
import {
  bandOfLemma,
  cefrOfBand,
  type Cefr,
  type GapTask,
  type Lexicon,
  type TaskTextContext,
  type Word,
} from '@vocabx/core';
import { useEffect, useState } from 'react';

/** The generated gap tasks of the words of one review, by the word's lemma. */
export interface TaskPool {
  ctx: TaskTextContext;
  /** Level of the word (its lemma's CEFR band), null when it is off the lists. */
  cefrOf(word: Word): Cefr | null;
  /** The tasks made for the word, none retired; empty when there are none. */
  tasksOf(word: Word): readonly GapTask[];
}

const lemmaKey = (word: Word, lexicon: Lexicon) =>
  (/\s/.test(word.term.trim()) ? word.term.trim() : lexicon.lemma(word.term)).toLowerCase();

/**
 * Loads, when the sentence mode is on, only the level chunks of the pool the review's words
 * need (each chunk is a separate file, fetched once). Null until loaded and for a language with
 * no pool; the caller then falls back to the example sentences.
 */
export function useTaskPool(words: readonly Word[] | null, enabled: boolean): TaskPool | null {
  const [pool, setPool] = useState<TaskPool | null>(null);
  useEffect(() => {
    if (!enabled || !words?.length) return;
    const ctrl = new AbortController();
    const stopped = () => ctrl.signal.aborted;
    void (async () => {
      const lang = words[0]!.lang;
      const lexicon = await loadLexicon(lang);
      if (!lexicon || stopped()) return;
      const cefrOf = (w: Word) => cefrOfBand(bandOfLemma(lexicon, lemmaKey(w, lexicon)));
      const levels = new Set<Cefr>();
      for (const w of words) {
        const c = cefrOf(w);
        if (c) levels.add(c);
      }
      const chunks = await Promise.all([...levels].map((c) => loadTasks(lang, c)));
      // (the effect may have been cleaned up while the chunks were loading)
      if (stopped()) return;
      const byLemma = new Map<string, GapTask[]>();
      for (const t of chunks.flat()) {
        const key = t.lemma.toLowerCase();
        const list = byLemma.get(key);
        if (list) list.push(t);
        else byLemma.set(key, [t]);
      }
      if (!byLemma.size) return;
      setPool({
        ctx: { adapter: adapterFor(lang), lexicon },
        cefrOf,
        tasksOf: (w) => byLemma.get(lemmaKey(w, lexicon)) ?? [],
      });
    })().catch(() => {});
    return () => ctrl.abort();
  }, [words, enabled]);
  return pool;
}
