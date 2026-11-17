// Word data of a language (frequency rank, CEFR tag, form → lemma), loaded on demand: the JSON
// is a separate chunk, never part of the main bundle. See LICENSE.md next to the data files.
import type { LangCode, Lexicon } from '@vocabx/core';
import { setEnglishLexicon } from '../adapters/en';
import { type LexiconData, createLexicon } from './lexicon';

export { type LexiconData, createLexicon } from './lexicon';
export { regularCandidates } from './rules';

const LOADERS: Partial<Record<LangCode, () => Promise<LexiconData>>> = {
  en: async () => (await import('./en.json')).default as LexiconData,
};

const loaded = new Map<LangCode, Promise<Lexicon>>();

/** Languages that have word data. */
export const hasLexicon = (lang: LangCode) => lang in LOADERS;

/**
 * Loads the word data of a language once; null for a language without it. Loading English also
 * makes `en.lemmatize` use the table.
 */
export function loadLexicon(lang: LangCode): Promise<Lexicon | null> {
  const loader = LOADERS[lang];
  if (!loader) return Promise.resolve(null);
  let p = loaded.get(lang);
  if (!p) {
    p = loader().then((data) => {
      const lexicon = createLexicon(data);
      if (lang === 'en') setEnglishLexicon(lexicon);
      return lexicon;
    });
    p.catch(() => loaded.delete(lang));
    loaded.set(lang, p);
  }
  return p;
}
