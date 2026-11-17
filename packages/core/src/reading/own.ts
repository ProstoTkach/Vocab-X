// The learner's own texts (pasted, a `.txt` file, or shared from another app): kept on the device
// as plain text, split into sentences here, and handed to the same reader as a library text.
import { READING_LEVELS } from '../config/params';
import type { LangCode, LanguageAdapter } from '../language';
import type { Cefr } from '../model';
import { measureLevel } from './level';
import type { Lexicon } from './lexicon';
import type { ManifestEntry } from './manifest';
import { profileText } from './profile';
import type { ReadingParagraph, ReadingText } from './text';

/** Limits of the own texts: what one text may be and how much the device keeps in all. */
export const OWN_LIMITS = {
  /** Characters of one text. About 5 000 words: a long article, not a book. */
  chars: 30_000,
  /** Texts kept; adding past it asks the learner to delete one (nothing is dropped silently). */
  texts: 30,
  /** Characters of all own texts together: about 0.5 MB in localStorage (2 bytes a char). */
  totalChars: 250_000,
  title: 80,
} as const;

export interface OwnText {
  /** `own-<base36 time>`: the slug of the reader page, so the text id is `text:own-…`. */
  id: string;
  lang: LangCode;
  title: string;
  body: string;
  createdAt: number;
}

export type OwnTexts = Record<string, OwnText>;

export const OWN_PREFIX = 'own-';

export const isOwnSlug = (slug: string) => slug.startsWith(OWN_PREFIX);

/** Reading speed for a text of one's own, words a minute (the middle of the library's range). */
const OWN_WORDS_PER_MINUTE = 130;

/** Tidy raw text: one kind of line break, no BOM or odd spaces, no runs of blank lines. */
export function cleanOwnBody(raw: string): string {
  return raw
    .replace(/^\p{Cf}+/u, '')
    .replace(/\r\n?/g, '\n')
    .replace(/[^\S\n]+/g, ' ')
    .replace(/\p{Cf}/gu, '')
    .replace(/ +\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const ABBREVIATIONS = new Set([
  'mr',
  'mrs',
  'ms',
  'dr',
  'prof',
  'st',
  'vs',
  'etc',
  'e.g',
  'i.e',
  'no',
  'jr',
  'sr',
]);

// A sentence ends at . ! ? … (with closing quotes or brackets) before a space.
const BOUNDARY = /([.!?…]+["'”’)\]]*)(\s+)/g;

/** Splits one paragraph into sentences; an abbreviation ("Mr.") or a lower-case start (`"Fine!" he said`) is no end. */
export function splitSentences(paragraph: string): string[] {
  const out: string[] = [];
  let from = 0;
  for (const m of paragraph.matchAll(BOUNDARY)) {
    const end = m.index + m[1]!.length;
    const next = paragraph[m.index + m[0].length] ?? '';
    const lastWord =
      /(\p{L}+(?:\.\p{L}+)*)\.+["'”’)\]]*$/u.exec(paragraph.slice(from, end))?.[1] ?? '';
    const abbreviation = m[1]!.startsWith('.') && ABBREVIATIONS.has(lastWord.toLowerCase());
    if (abbreviation || /^\p{Ll}/u.test(next)) continue;
    out.push(paragraph.slice(from, end).trim());
    from = m.index + m[0].length;
  }
  const rest = paragraph.slice(from).trim();
  if (rest) out.push(rest);
  return out.filter((s) => /[\p{L}\p{N}]/u.test(s));
}

/** Paragraphs are separated by a line break; each holds its sentences. */
export function splitOwnBody(body: string): ReadingParagraph[] {
  return cleanOwnBody(body)
    .split(/\n+/)
    .map((line) => splitSentences(line.replace(/\s+/g, ' ').trim()))
    .filter((s) => s.length > 0)
    .map((sentences) => ({ sentences: sentences.map((text) => ({ text, translations: {} })) }));
}

/** A title from the first words when the learner gave none. */
export function titleFromBody(body: string, max: number = OWN_LIMITS.title): string {
  const first = cleanOwnBody(body).split('\n')[0] ?? '';
  const flat = first.replace(/\s+/g, ' ').trim();
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max - 1);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), max / 2)).trimEnd()}…`;
}

export type OwnRejection = 'empty' | 'tooLong' | 'full' | 'noRoom';

export type OwnCheck = { ok: true; body: string } | { ok: false; reason: OwnRejection };

/** Is this text allowed in, given what the device already keeps? Nothing is cut: it is all or no. */
export function checkOwnText(raw: string, existing: Readonly<OwnTexts>): OwnCheck {
  const body = cleanOwnBody(raw);
  if (!/[\p{L}]/u.test(body)) return { ok: false, reason: 'empty' };
  if (body.length > OWN_LIMITS.chars) return { ok: false, reason: 'tooLong' };
  const all = Object.values(existing);
  if (all.length >= OWN_LIMITS.texts) return { ok: false, reason: 'full' };
  const used = all.reduce((n, t) => n + t.body.length, 0);
  if (used + body.length > OWN_LIMITS.totalChars) return { ok: false, reason: 'noRoom' };
  return { ok: true, body };
}

/** A free id for a text made at `now`. */
export function newOwnId(existing: Readonly<OwnTexts>, now: number): string {
  let n = now;
  while (existing[`${OWN_PREFIX}${n.toString(36)}`]) n++;
  return `${OWN_PREFIX}${n.toString(36)}`;
}

/** The lowest level at which the text is read with 95% of its words at that level or below. */
export function estimateCefr(atOrBelow: (c: Cefr) => number): Cefr {
  const levels = Object.keys(READING_LEVELS) as Cefr[];
  return levels.find((c) => atOrBelow(c) >= 0.95) ?? 'C2';
}

export interface OwnContext {
  adapter: Pick<LanguageAdapter, 'tokenize'>;
  lexicon: Lexicon;
}

/** The reader's two inputs for an own text: the text itself and the entry coverage reads. */
export function buildOwnText(
  own: OwnText,
  ctx: OwnContext,
): { text: ReadingText; entry: ManifestEntry } {
  const paragraphs = splitOwnBody(own.body);
  const sentences = paragraphs.flatMap((p) => p.sentences.map((s) => s.text));
  const profile = profileText(sentences, ctx);
  const cefr = estimateCefr((c) => measureLevel(profile, c).atOrBelow);
  const minutes = Math.max(1, Math.round(profile.tokens / OWN_WORDS_PER_MINUTE));
  const text: ReadingText = {
    id: `text:${own.id}`,
    lang: own.lang,
    cefr,
    minutes,
    format: 'essay',
    title: own.title,
    titleI18n: {},
    summaryI18n: {},
    topics: [],
    keywords: [],
    paragraphs,
  };
  const lemmas = [...profile.lemmas].sort((a, b) => a.rank - b.rank);
  const entry: ManifestEntry = {
    id: text.id,
    file: '',
    cefr,
    minutes,
    words: profile.tokens,
    format: 'essay',
    title: own.title,
    titleI18n: {},
    summaryI18n: {},
    topics: [],
    keywords: [],
    series: null,
    deckId: null,
    lemmas: lemmas.map((l) => l.rank),
    counts: lemmas.map((l) => l.count),
  };
  return { text, entry };
}
