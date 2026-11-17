// What the reading logic needs to know about the words of a language: their dictionary form,
// frequency rank and CEFR tag. The data lives in @vocabx/content (loaded lazily); this module
// only describes it, so everything here can be tested with a small hand-written lexicon.
import { READING_LEVELS, READING_PARAMS } from '../config/params';
import type { LangCode } from '../language';
import type { Cefr } from '../model';

export const CEFR_LEVELS = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'] as const satisfies readonly Cefr[];

/** A word's level as a number: 1–6 for A1–C2, 7 for a word outside the list. */
export type Band = 1 | 2 | 3 | 4 | 5 | 6 | 7;
export const OFF_LIST = 7 as const;

export const bandOfCefr = (cefr: Cefr): Band => (CEFR_LEVELS.indexOf(cefr) + 1) as Band;
export const cefrOfBand = (band: Band): Cefr | null => CEFR_LEVELS[band - 1] ?? null;

export interface Lexicon {
  readonly lang: LangCode;
  /** Ranked lemmas: 1 … size, the most frequent first. */
  readonly size: number;
  /** Dictionary form of one token, lower case ("went" → "go", "Tom's" → "tom"). */
  lemma(token: string): string;
  /** Rank of a lemma, 0 when it is not in the list. */
  rank(lemma: string): number;
  lemmaAt(rank: number): string | undefined;
  /** CEFR tag of the lemma at this rank, when a CEFR list has it. */
  tagAt(rank: number): Cefr | undefined;
}

/** Fallback rank of each level, A1 first. */
export const FALLBACK_RANKS: readonly number[] = CEFR_LEVELS.map(
  (c) => READING_LEVELS[c].fallbackRank,
);

/**
 * Band of a ranked lemma: its CEFR tag, or with no tag the first level whose fallback rank
 * covers its rank. A lemma ranked beyond the list (or not ranked: 0) is off the list.
 */
export function bandOfRank(
  lexicon: Lexicon,
  rank: number,
  fallback: readonly number[] = FALLBACK_RANKS,
): Band {
  if (rank <= 0) return OFF_LIST;
  const tag = lexicon.tagAt(rank);
  if (tag) return bandOfCefr(tag);
  if (rank > READING_PARAMS.listSize) return OFF_LIST;
  const i = fallback.findIndex((max) => rank <= max);
  return i < 0 ? OFF_LIST : ((i + 1) as Band);
}

/**
 * Band of a lemma. A hyphenated lemma not in the list ("half-open") is as hard as its hardest
 * part; a part that is not a word of the list makes the whole off the list.
 */
export function bandOfLemma(
  lexicon: Lexicon,
  lemma: string,
  fallback: readonly number[] = FALLBACK_RANKS,
): Band {
  const rank = lexicon.rank(lemma);
  if (rank > 0 || !lemma.includes('-')) return bandOfRank(lexicon, rank, fallback);
  const parts = lemma.split('-').filter(Boolean);
  if (parts.length === 0) return OFF_LIST;
  let band: Band = 1;
  for (const part of parts) {
    const b = bandOfRank(lexicon, lexicon.rank(lexicon.lemma(part)), fallback);
    if (b > band) band = b;
  }
  return band;
}

/** Whether a CEFR list tags the lemma (a hyphenated one: every part). Names are words without. */
export function isTagged(lexicon: Lexicon, lemma: string): boolean {
  const rank = lexicon.rank(lemma);
  if (rank > 0) return lexicon.tagAt(rank) !== undefined;
  if (!lemma.includes('-')) return false;
  const parts = lemma.split('-').filter(Boolean);
  return (
    parts.length > 0 &&
    parts.every((p) => {
      const r = lexicon.rank(lexicon.lemma(p));
      return r > 0 && lexicon.tagAt(r) !== undefined;
    })
  );
}
