// The library's manifest (reading/<lang>/manifest.<hash>.json): one entry per text, enough for
// the shelves, search and coverage without opening the text. Written by `pnpm reading:validate`.
import type { LangCode } from '../language';
import type { Cefr } from '../model';

export const TEXT_FORMATS = [
  'story',
  'serial',
  'dialogue',
  'chat',
  'letter',
  'diary',
  'howto',
  'essay',
] as const;
export type TextFormat = (typeof TEXT_FORMATS)[number];

export interface TextSeries {
  id: string;
  episode: number;
  of: number;
}

export interface ManifestEntry {
  id: string;
  /** File name of the text next to the manifest (with its content hash). */
  file: string;
  cefr: Cefr;
  minutes: number;
  /** Word tokens of the text. */
  words: number;
  format: TextFormat;
  title: string;
  titleI18n: Partial<Record<LangCode, string>>;
  summaryI18n: Partial<Record<LangCode, string>>;
  topics: string[];
  keywords: string[];
  series: TextSeries | null;
  deckId: string | null;
  /** Ranks of the unique lemmas, ascending; one 0 for each lemma off the list. Names left out. */
  lemmas: number[];
  /** Tokens of each lemma, aligned with `lemmas` (coverage is a share of tokens). */
  counts: number[];
}

export interface Manifest {
  lang: LangCode;
  texts: ManifestEntry[];
}
