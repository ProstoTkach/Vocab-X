// The words of a sentence for the reader: every word with its dictionary form, level and whether
// the learner knows it, and the text between the words (spaces, punctuation, numbers) as is.
import type { LanguageAdapter } from '../language';
import { type Band, FALLBACK_RANKS, type Lexicon, bandOfLemma } from './lexicon';
import { type KnownSet, isKnown } from './known';
import { profileText } from './profile';

export interface WordPart {
  kind: 'word';
  /** As written in the text. */
  text: string;
  lemma: string;
  band: Band;
  rank: number;
  /** A name or a speaker: not tinted, not offered for learning. */
  name: boolean;
  known: boolean;
}
export interface GapPart {
  kind: 'gap';
  text: string;
}
export type SentencePart = WordPart | GapPart;

const WORD = /[\p{L}\p{M}]+(?:['‘’‛ʼʹ`´-][\p{L}\p{M}]+)*/gu;
const NUMBER = /\p{N}+[\p{L}\p{M}]*/gu;
const CAPITAL = /^\p{Lu}/u;

export interface AnnotateContext {
  adapter: Pick<LanguageAdapter, 'tokenize'>;
  lexicon: Lexicon;
  known: KnownSet;
  fallback?: readonly number[];
  /** Speakers of a dialogue or chat. */
  names?: readonly string[];
}

/** Parts of every sentence, aligned with `sentences`. Names are found as the level check does. */
export function annotateSentences(
  sentences: readonly string[],
  ctx: AnnotateContext,
): SentencePart[][] {
  const { adapter, lexicon, known } = ctx;
  const fallback = ctx.fallback ?? FALLBACK_RANKS;
  const profile = profileText(sentences, {
    adapter,
    lexicon,
    fallback,
    ...(ctx.names ? { names: ctx.names } : {}),
  });
  const names = new Set(profile.names);
  return sentences.map((sentence) => {
    const masked = sentence.replace(NUMBER, (m) => ' '.repeat(m.length));
    const parts: SentencePart[] = [];
    let at = 0;
    for (const m of masked.matchAll(WORD)) {
      const start = m.index;
      if (start > at) parts.push({ kind: 'gap', text: sentence.slice(at, start) });
      const text = sentence.slice(start, start + m[0].length);
      const token = adapter.tokenize(text)[0] || text;
      const lemma = lexicon.lemma(token);
      const band = bandOfLemma(lexicon, lemma, fallback);
      const capital = CAPITAL.test(text) && (text.length === 1 || text !== text.toUpperCase());
      parts.push({
        kind: 'word',
        text,
        lemma,
        band,
        rank: lexicon.rank(lemma),
        name: capital && names.has(lemma),
        known: isKnown(known, lemma, band),
      });
      at = start + m[0].length;
    }
    if (at < sentence.length) parts.push({ kind: 'gap', text: sentence.slice(at) });
    return parts;
  });
}
