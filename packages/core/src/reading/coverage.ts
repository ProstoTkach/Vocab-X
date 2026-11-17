// "You know 94% of this text": the share of a text's tokens the learner knows, and the lemmas
// they do not. Works on a full profile (the reader) or on the manifest entry (the shelves).
import { type Band, FALLBACK_RANKS, type Lexicon, bandOfRank } from './lexicon';
import { type KnownSet, isKnown } from './known';
import type { TextProfile } from './profile';

export interface CoverageItem {
  /** May be empty for a manifest entry whose lemma is off the list (rank 0). */
  lemma: string;
  rank: number;
  band: Band;
  count: number;
}

export interface Coverage {
  /** Share of tokens known, 0…1; 1 for a text without words (nothing to stop the learner). */
  share: number;
  knownTokens: number;
  tokens: number;
  /** Lemmas not known, the most frequent in the text first, then the most common in the language. */
  unknown: CoverageItem[];
}

export function coverageOf(items: readonly CoverageItem[], known: KnownSet): Coverage {
  let tokens = 0;
  let knownTokens = 0;
  const unknown: CoverageItem[] = [];
  for (const it of items) {
    tokens += it.count;
    if (isKnown(known, it.lemma, it.band)) knownTokens += it.count;
    else unknown.push(it);
  }
  unknown.sort(
    (a, b) =>
      b.count - a.count || (a.rank || Infinity) - (b.rank || Infinity) || cmp(a.lemma, b.lemma),
  );
  return { share: tokens ? knownTokens / tokens : 1, knownTokens, tokens, unknown };
}

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export function coverageOfProfile(p: TextProfile, known: KnownSet): Coverage {
  return coverageOf(p.lemmas, known);
}

/**
 * Coverage from a manifest entry: `lemmas` are ranks (0 = off the list), `counts` the tokens of
 * each (missing: 1 each, which turns it into a share of unique lemmas).
 */
export function coverageOfRanks(
  entry: { lemmas: readonly number[]; counts?: readonly number[] | undefined },
  known: KnownSet,
  lexicon: Lexicon,
  fallback: readonly number[] = FALLBACK_RANKS,
): Coverage {
  return coverageOf(
    entry.lemmas.map((rank, i) => ({
      lemma: rank > 0 ? (lexicon.lemmaAt(rank) ?? '') : '',
      rank,
      band: bandOfRank(lexicon, rank, fallback),
      count: entry.counts?.[i] ?? 1,
    })),
    known,
  );
}
