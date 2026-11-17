// A library text as the reader gets it (the file `reading/<lang>/<slug>.<hash>.json`), and the
// sentences of it in reading order. The file format is described in docs/READING_PLAN.md.
import type { LangCode } from '../language';
import type { Cefr } from '../model';
import type { TextFormat, TextSeries } from './manifest';

export interface ReadingSentence {
  text: string;
  translations: Partial<Record<LangCode, string>>;
}

export interface ReadingParagraph {
  speaker?: string | undefined;
  sentences: ReadingSentence[];
}

export interface ReadingText {
  id: string;
  lang: LangCode;
  cefr: Cefr;
  minutes: number;
  format: TextFormat;
  title: string;
  titleI18n: Partial<Record<LangCode, string>>;
  summaryI18n: Partial<Record<LangCode, string>>;
  topics: string[];
  keywords: string[];
  series?: TextSeries | undefined;
  deckId?: string | undefined;
  paragraphs: ReadingParagraph[];
}

export interface FlatSentence extends ReadingSentence {
  /** Number in reading order through the whole text, from 0. */
  index: number;
  paragraph: number;
  /** Set on the first sentence of a paragraph that has a speaker. */
  speaker?: string | undefined;
  /** First sentence of its paragraph. */
  starts: boolean;
}

export function flattenText(text: Pick<ReadingText, 'paragraphs'>): FlatSentence[] {
  const out: FlatSentence[] = [];
  text.paragraphs.forEach((p, paragraph) =>
    p.sentences.forEach((s, i) =>
      out.push({
        ...s,
        index: out.length,
        paragraph,
        speaker: i === 0 ? p.speaker : undefined,
        starts: i === 0,
      }),
    ),
  );
  return out;
}

/** The text id without its `text:` prefix: the address of the reader page. */
export const textSlug = (id: string) => id.replace(/^text:/, '');
export const textIdOfSlug = (slug: string) => `text:${slug}`;
