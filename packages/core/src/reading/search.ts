// Search of the library on the device: the query becomes lemmas, a text matches when every
// lemma is in its title, keywords or words; filters narrow by topic, format, level and length.
import type { Cefr } from '../model';
import type { Lexicon } from './lexicon';
import type { ManifestEntry, TextFormat } from './manifest';

export interface SearchFilters {
  topics?: readonly string[];
  formats?: readonly TextFormat[];
  levels?: readonly Cefr[];
  minutes?: readonly number[];
}

export interface SearchContext {
  lexicon: Lexicon;
  tokenize: (text: string) => string[];
  /** Lower-cases titles in other languages (Ukrainian titles are matched as typed). */
  normalize: (text: string) => string;
}

export interface SearchHit {
  entry: ManifestEntry;
  score: number;
}

/** Points for a query lemma found in each place; the best place of each lemma counts. */
export const SEARCH_POINTS = { title: 3, keyword: 2, text: 1 } as const;

const passes = (e: ManifestEntry, f: SearchFilters) =>
  (!f.topics?.length || e.topics.some((t) => f.topics!.includes(t))) &&
  (!f.formats?.length || f.formats.includes(e.format)) &&
  (!f.levels?.length || f.levels.includes(e.cefr)) &&
  (!f.minutes?.length || f.minutes.includes(e.minutes));

/**
 * Texts that pass the filters and match the query, best first (ties keep manifest order). An
 * empty query returns every text that passes the filters. The last word of the query also
 * matches as a prefix of a title word or keyword, so results appear while typing; a query that
 * has no word in the list still finds texts by their titles in any language.
 */
export function searchTexts(
  entries: readonly ManifestEntry[],
  query: string,
  filters: SearchFilters,
  ctx: SearchContext,
): SearchHit[] {
  const { lexicon } = ctx;
  const words = ctx.tokenize(query);
  const lemmas = words.map((w) => lexicon.lemma(w));
  const prefix = words.length ? ctx.normalize(words[words.length - 1]!) : '';
  const phrase = ctx.normalize(query);
  const hits: SearchHit[] = [];
  for (const entry of entries) {
    if (!passes(entry, filters)) continue;
    if (lemmas.length === 0) {
      if (!phrase) hits.push({ entry, score: 0 });
      continue;
    }
    const titleLemmas = new Set(ctx.tokenize(entry.title).map((w) => lexicon.lemma(w)));
    const titleWords = ctx.tokenize(entry.title).map(ctx.normalize);
    const ranks = new Set(entry.lemmas);
    let score = 0;
    let all = true;
    for (const [i, lemma] of lemmas.entries()) {
      const last = i === lemmas.length - 1 && prefix.length >= 2;
      const rank = lexicon.rank(lemma);
      let best = 0;
      if (titleLemmas.has(lemma) || (last && titleWords.some((w) => w.startsWith(prefix))))
        best = SEARCH_POINTS.title;
      else if (
        entry.keywords.includes(lemma) ||
        (last && entry.keywords.some((k) => k.startsWith(prefix)))
      )
        best = SEARCH_POINTS.keyword;
      else if (rank > 0 && ranks.has(rank)) best = SEARCH_POINTS.text;
      if (best === 0) all = false;
      score += best;
    }
    if (!all) {
      // A title in another language ("автобус"), typed whole or in part.
      const other = Object.values(entry.titleI18n).some(
        (t) => t !== undefined && ctx.normalize(t).includes(phrase),
      );
      if (!other) continue;
      score = SEARCH_POINTS.title;
    }
    hits.push({ entry, score });
  }
  return hits
    .map((h, i) => ({ h, i }))
    .sort((a, b) => b.h.score - a.h.score || a.i - b.i)
    .map(({ h }) => h);
}
