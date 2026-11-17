// Which lemmas the learner knows, derived on the device and never stored: the words they have
// studied, the "learned" deck, and every word below their placement level.
import type { LangCode } from '../language';
import type { Cefr, Deck, Id, Word } from '../model';
import { type Band, FALLBACK_RANKS, type Lexicon, bandOfCefr, bandOfLemma } from './lexicon';

export interface KnownSet {
  /** Lemmas of the learner's words (lower case). */
  readonly lemmas: ReadonlySet<string>;
  /** Every lemma of this band or easier counts as known; 0: none. */
  readonly upToBand: number;
}

export interface KnownInput {
  lang: LangCode;
  words: readonly Pick<Word, 'id' | 'lang' | 'term' | 'lemma'>[];
  /** Ids of the words that have progress (reviewed at least once, or marked known). */
  withProgress: ReadonlySet<Id>;
  decks: readonly Pick<Deck, 'lang' | 'learned' | 'wordIds'>[];
  /** Level the placement test put the learner at; the levels below it count as known. */
  placement: Cefr | null;
}

/** Lemma of a word of the learner: one token goes through the lexicon, a phrase stays as typed. */
function lemmaOfWord(w: Pick<Word, 'term' | 'lemma'>, lexicon: Lexicon): string[] {
  const out = new Set<string>();
  for (const s of [w.lemma, w.term]) {
    const t = s.trim();
    if (!t) continue;
    out.add(/\s/.test(t) ? t.toLowerCase() : lexicon.lemma(t));
  }
  return [...out];
}

export function knownSet(input: KnownInput, lexicon: Lexicon): KnownSet {
  const learned = new Set<Id>();
  for (const d of input.decks)
    if (d.learned && d.lang === input.lang) for (const id of d.wordIds) learned.add(id);
  const lemmas = new Set<string>();
  for (const w of input.words) {
    if (w.lang !== input.lang) continue;
    if (input.withProgress.has(w.id) || learned.has(w.id))
      for (const l of lemmaOfWord(w, lexicon)) lemmas.add(l);
  }
  const upToBand = input.placement ? bandOfCefr(input.placement) - 1 : 0;
  return { lemmas, upToBand };
}

/** Whether the learner knows a lemma whose band is already known (or computes it). */
export function isKnown(known: KnownSet, lemma: string, band: Band): boolean {
  return known.lemmas.has(lemma) || band <= known.upToBand;
}

/** The same for a lemma given only as a string. */
export function knowsLemma(
  known: KnownSet,
  lemma: string,
  lexicon: Lexicon,
  fallback: readonly number[] = FALLBACK_RANKS,
): boolean {
  return isKnown(known, lemma, bandOfLemma(lexicon, lemma, fallback));
}
