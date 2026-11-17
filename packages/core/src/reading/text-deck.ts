// Candidates for the deck of a text: the words of the text the learner does not know yet, the
// most useful first. R4 shows them in the add / skip picker.
import type { Cefr } from '../model';
import { OFF_LIST, bandOfCefr } from './lexicon';
import { type KnownSet, isKnown } from './known';
import type { LemmaStat, TextProfile } from './profile';

export interface TextDeckOptions {
  /** Level of the text: words up to it come first, harder ones after. */
  cefr: Cefr;
  /** Lemmas the learner already has as words (even not studied yet): never offered again. */
  have?: ReadonlySet<string>;
  /** Lemmas never worth a card (function words of the language); none by default. */
  stop?: ReadonlySet<string>;
  /** At most this many; all by default. */
  max?: number;
}

/**
 * Order: words at the text's level or below, then harder ones, then words off the list; inside a
 * group the ones used more often in the text, then the more common ones in the language, then
 * reading order. Single letters are left out.
 */
export function textDeckCandidates(
  p: TextProfile,
  known: KnownSet,
  o: TextDeckOptions,
): LemmaStat[] {
  const level = bandOfCefr(o.cefr);
  const group = (s: LemmaStat) => (s.band === OFF_LIST ? 2 : s.band <= level ? 0 : 1);
  const out = p.lemmas.filter(
    (s) =>
      s.lemma.length > 1 &&
      !isKnown(known, s.lemma, s.band) &&
      !o.have?.has(s.lemma) &&
      !o.stop?.has(s.lemma),
  );
  out.sort(
    (a, b) =>
      group(a) - group(b) ||
      b.count - a.count ||
      (a.rank || Infinity) - (b.rank || Infinity) ||
      a.sentence - b.sentence,
  );
  return o.max === undefined ? out : out.slice(0, o.max);
}
