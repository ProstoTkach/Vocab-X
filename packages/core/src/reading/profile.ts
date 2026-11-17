// Profile of a text: what level its words are and how long its sentences are. The input of the
// level check (level.ts), coverage (coverage.ts) and the deck of a text (text-deck.ts).
import type { LanguageAdapter } from '../language';
import { type Band, FALLBACK_RANKS, type Lexicon, bandOfLemma, isTagged } from './lexicon';

export interface LemmaStat {
  lemma: string;
  /** 0 when the lemma is not in the list. */
  rank: number;
  band: Band;
  /** Tokens of this lemma in the text. */
  count: number;
  /** The token as first written in the text. */
  form: string;
  /** Number of the sentence it first appears in (reading order, from 0). */
  sentence: number;
}

export interface TextProfile {
  /** Word tokens of the text, names included: the length of the text. */
  tokens: number;
  /** Names left out of the shares (lower case, in order of appearance). */
  names: string[];
  /** Tokens the shares are counted on: all but the names. */
  counted: number;
  /** Unique lemmas of the counted tokens, in order of first appearance. */
  lemmas: LemmaStat[];
  /** Counted tokens by band; index = band, index 0 unused. */
  bandTokens: readonly number[];
  /** Unique lemmas by band; index = band, index 0 unused. */
  bandLemmas: readonly number[];
  /** Word tokens of each sentence, names included. */
  sentenceWords: readonly number[];
  /** Mean of sentenceWords over non-empty sentences; 0 for an empty text. */
  meanSentence: number;
  longestSentence: number;
}

export interface ProfileContext {
  adapter: Pick<LanguageAdapter, 'tokenize'>;
  lexicon: Lexicon;
  fallback?: readonly number[];
  /** Names known in advance (the speakers of a dialogue): names wherever capitalized. */
  names?: readonly string[];
}

// "20th", "3pm": a number with letters glued to it is a number, not a word "th".
const NUMBER = /\p{N}+[\p{L}\p{M}]*/gu;
const CAPITAL = /^\p{Lu}/u;

interface Token {
  text: string;
  lemma: string;
  sentence: number;
  first: boolean;
  capital: boolean;
}

/**
 * Names are capitalized words no CEFR list has: one not first in its sentence, or one the list
 * does not know at all ("Milo" opening a sentence). Two capitalized words in a row inside a
 * sentence are a name even when the list has them ("Mill Road"). Once a word is a name, it is a
 * name wherever it is capitalized ("Tom" opening a sentence after "Hello, Tom").
 */
function findNames(tokens: readonly Token[], lexicon: Lexicon, known: Iterable<string>) {
  const names = new Set<string>(known);
  const inner = (t: Token | undefined, sentence: number) =>
    t !== undefined && t.sentence === sentence && t.capital && !t.first && t.text !== 'I';
  tokens.forEach((t, i) => {
    if (!t.capital || names.has(t.lemma) || t.text === 'I') return;
    const pair =
      inner(t, t.sentence) &&
      (inner(tokens[i - 1], t.sentence) || inner(tokens[i + 1], t.sentence));
    if (pair) names.add(t.lemma);
    else if (isTagged(lexicon, t.lemma)) return;
    else if (!t.first || lexicon.rank(t.lemma) === 0) names.add(t.lemma);
  });
  return names;
}

export function profileText(sentences: readonly string[], ctx: ProfileContext): TextProfile {
  const { adapter, lexicon } = ctx;
  const fallback = ctx.fallback ?? FALLBACK_RANKS;
  const tokens: Token[] = [];
  const sentenceWords = sentences.map((s, sentence) => {
    const words = adapter.tokenize(s.replace(NUMBER, ' '));
    words.forEach((text, i) =>
      tokens.push({
        text,
        lemma: lexicon.lemma(text),
        sentence,
        first: i === 0,
        // "NOT" in capitals is emphasis, not a name.
        capital: CAPITAL.test(text) && (text.length === 1 || text !== text.toUpperCase()),
      }),
    );
    return words.length;
  });

  const names = findNames(
    tokens,
    lexicon,
    (ctx.names ?? []).flatMap((n) => adapter.tokenize(n).map((w) => lexicon.lemma(w))),
  );
  const stats = new Map<string, LemmaStat>();
  const bandTokens = [0, 0, 0, 0, 0, 0, 0, 0];
  const nameOrder = new Set<string>();
  let counted = 0;
  for (const t of tokens) {
    if (t.capital && names.has(t.lemma)) {
      nameOrder.add(t.lemma);
      continue;
    }
    counted++;
    let stat = stats.get(t.lemma);
    if (!stat) {
      stat = {
        lemma: t.lemma,
        rank: lexicon.rank(t.lemma),
        band: bandOfLemma(lexicon, t.lemma, fallback),
        count: 0,
        form: t.text,
        sentence: t.sentence,
      };
      stats.set(t.lemma, stat);
    }
    stat.count++;
    bandTokens[stat.band]!++;
  }
  const lemmas = [...stats.values()];
  const bandLemmas = [0, 0, 0, 0, 0, 0, 0, 0];
  for (const l of lemmas) bandLemmas[l.band]!++;

  const nonEmpty = sentenceWords.filter((n) => n > 0);
  return {
    tokens: tokens.length,
    names: [...nameOrder],
    counted,
    lemmas,
    bandTokens,
    bandLemmas,
    sentenceWords,
    meanSentence: nonEmpty.length ? tokens.length / nonEmpty.length : 0,
    longestSentence: Math.max(0, ...sentenceWords),
  };
}

const sum = (xs: readonly number[], from: number, to: number) => {
  let s = 0;
  for (let b = from; b <= to; b++) s += xs[b] ?? 0;
  return s;
};

/** Share of counted tokens in bands from…to (inclusive); 0 for a text with none. */
export function tokenShare(p: TextProfile, from: number, to: number): number {
  return p.counted ? sum(p.bandTokens, from, to) / p.counted : 0;
}

/** Share of unique lemmas in bands from…to (inclusive); 0 for a text with none. */
export function lemmaShare(p: TextProfile, from: number, to: number): number {
  return p.lemmas.length ? sum(p.bandLemmas, from, to) / p.lemmas.length : 0;
}
