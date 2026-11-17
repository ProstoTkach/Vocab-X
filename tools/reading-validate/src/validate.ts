// Checks library texts and builds the manifest entries. Pure: the CLI (cli.ts) reads the files
// and writes the output.
import {
  type Deviation,
  type LanguageAdapter,
  type LevelMeasures,
  type Lexicon,
  type ManifestEntry,
  type TextProfile,
  judgeLevel,
  profileText,
} from '@vocabx/core';
import type { DeckFile } from '@vocabx/content';
import { type TextFile, sentencesOf, textFileSchema } from './text-schema';

export interface SourceFile {
  /** File name without the folder, e.g. "en-a1-wrong-bag.json". */
  name: string;
  content: string;
}

export interface TextReport {
  file: string;
  text?: TextFile;
  profile?: TextProfile;
  measures?: LevelMeasures;
  errors: string[];
  warnings: string[];
}

export interface ValidateContext {
  lang: string;
  lexicon: Lexicon;
  adapter: Pick<LanguageAdapter, 'tokenize'>;
  /** `topic` values of the built-in topic decks. */
  topics: ReadonlySet<string>;
  decks: readonly DeckFile[];
}

/** A text built on a deck uses at least this many of the deck's words (rule 11 for authors). */
export const MIN_DECK_WORDS = 8;

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;

export function describeDeviation(d: Deviation): string {
  switch (d.check) {
    case 'atOrBelow':
      return `tokens at the level or below ${pct(d.value)} < ${pct(d.limit)}`;
    case 'hard':
      return `hard tokens ${pct(d.value)} > ${pct(d.limit)}`;
    case 'atOrAbove':
      return `unique lemmas at the level or harder ${pct(d.value)} < ${pct(d.limit)} (too easy)`;
    case 'meanHigh':
      return `mean sentence ${d.value.toFixed(1)} words > ${d.limit}`;
    case 'meanLow':
      return `mean sentence ${d.value.toFixed(1)} words < ${d.limit.toFixed(1)}`;
    case 'longest':
      return `longest sentence ${d.value} words > ${d.limit}`;
    case 'tooShort':
      return `${d.value} words < ${d.limit}`;
    case 'tooLong':
      return `${d.value} words > ${d.limit}`;
  }
}

function checkKeywords(t: TextFile, lexicon: Lexicon, r: TextReport) {
  const seen = new Set<string>();
  for (const k of t.keywords) {
    if (seen.has(k)) r.errors.push(`keyword "${k}" twice`);
    seen.add(k);
    if (k !== k.toLowerCase() || /\s/.test(k)) {
      r.errors.push(`keyword "${k}" must be one word in lower case`);
      continue;
    }
    const lemma = lexicon.lemma(k);
    if (lemma !== k) r.errors.push(`keyword "${k}" is not a lemma (use "${lemma}")`);
    else if (lexicon.rank(k) === 0) r.warnings.push(`keyword "${k}" is not in the word list`);
  }
}

function checkDeck(t: TextFile, p: TextProfile, ctx: ValidateContext, r: TextReport) {
  if (!t.deckId) return;
  const deck = ctx.decks.find((d) => d.id === t.deckId);
  if (!deck) {
    r.errors.push(`deckId "${t.deckId}" is not a built-in deck`);
    return;
  }
  const lemmas = new Set(p.lemmas.map((l) => l.lemma));
  const whole = ` ${sentencesOf(t).join(' ').toLowerCase()} `;
  const used = deck.words.filter((w) => {
    const term = (w.lemma ?? w.term).trim();
    return /\s/.test(term)
      ? whole.includes(` ${term.toLowerCase()} `)
      : lemmas.has(ctx.lexicon.lemma(term));
  });
  if (used.length < MIN_DECK_WORDS)
    r.errors.push(`uses ${used.length} words of ${t.deckId}, at least ${MIN_DECK_WORDS} needed`);
}

function checkOne(file: SourceFile, ctx: ValidateContext): TextReport {
  const r: TextReport = { file: file.name, errors: [], warnings: [] };
  let json: unknown;
  try {
    json = JSON.parse(file.content);
  } catch (e) {
    r.errors.push(`not JSON: ${(e as Error).message}`);
    return r;
  }
  const parsed = textFileSchema.safeParse(json);
  if (!parsed.success) {
    for (const i of parsed.error.issues)
      r.errors.push(`${i.path.join('.') || '(root)'}: ${i.message}`);
    return r;
  }
  const t = parsed.data;
  r.text = t;
  const slug = file.name.replace(/\.json$/, '');
  if (t.id !== `text:${slug}`) r.errors.push(`id must be "text:${slug}"`);
  if (t.lang !== ctx.lang) r.errors.push(`lang "${t.lang}" in the folder of "${ctx.lang}"`);
  for (const topic of t.topics)
    if (!ctx.topics.has(topic))
      r.errors.push(`topic "${topic}" is not a topic of the built-in decks`);
  checkKeywords(t, ctx.lexicon, r);
  if ((t.format === 'serial') !== Boolean(t.series))
    r.errors.push('a serial needs "series", and only a serial has it');
  if (t.format === 'essay' && t.cefr !== 'C1' && t.cefr !== 'C2')
    r.errors.push('an essay is for C1–C2 only');
  if ((t.format === 'dialogue' || t.format === 'chat') && t.paragraphs.some((p) => !p.speaker))
    r.errors.push(`every paragraph of a ${t.format} needs a speaker`);

  const profile = profileText(sentencesOf(t), {
    adapter: ctx.adapter,
    lexicon: ctx.lexicon,
    names: t.paragraphs.flatMap((p) => (p.speaker ? [p.speaker] : [])),
  });
  r.profile = profile;
  const verdict = judgeLevel(profile, { cefr: t.cefr, format: t.format, minutes: t.minutes });
  r.measures = verdict.measures;
  r.errors.push(...verdict.errors.map(describeDeviation));
  r.warnings.push(...verdict.warnings.map(describeDeviation));
  checkDeck(t, profile, ctx, r);
  return r;
}

/** Series: one level and length, episodes 1…of each once; a missing episode only warns. */
function checkSeries(reports: readonly TextReport[]) {
  const bySeries = new Map<string, TextReport[]>();
  for (const r of reports) {
    const s = r.text?.series;
    if (s) (bySeries.get(s.id) ?? bySeries.set(s.id, []).get(s.id)!).push(r);
  }
  for (const [id, list] of bySeries) {
    const first = list[0]!.text!;
    const of = first.series!.of;
    const episodes = new Set<number>();
    for (const r of list) {
      const t = r.text!;
      if (t.series!.of !== of)
        r.errors.push(`${id}: "of" ${t.series!.of}, another episode says ${of}`);
      if (t.cefr !== first.cefr || t.minutes !== first.minutes)
        r.errors.push(`${id}: every episode has the same level and length`);
      if (t.series!.episode > of) r.errors.push(`${id}: episode ${t.series!.episode} of ${of}`);
      if (episodes.has(t.series!.episode))
        r.errors.push(`${id}: episode ${t.series!.episode} twice`);
      episodes.add(t.series!.episode);
    }
    const missing = Array.from({ length: of }, (_, i) => i + 1).filter((e) => !episodes.has(e));
    if (missing.length) list[0]!.warnings.push(`${id}: episodes ${missing.join(', ')} missing`);
  }
}

export function validateTexts(files: readonly SourceFile[], ctx: ValidateContext): TextReport[] {
  const reports = [...files]
    .sort((a, b) => (a.name < b.name ? -1 : 1))
    .map((f) => checkOne(f, ctx));
  const ids = new Map<string, string>();
  for (const r of reports) {
    if (!r.text) continue;
    const other = ids.get(r.text.id);
    if (other) r.errors.push(`id ${r.text.id} also in ${other}`);
    ids.set(r.text.id, r.file);
  }
  checkSeries(reports);
  return reports;
}

/** Manifest entry of a checked text; `file` is the name it is published under. */
export function manifestEntry(t: TextFile, p: TextProfile, file: string): ManifestEntry {
  const lemmas = [...p.lemmas].sort((a, b) => a.rank - b.rank);
  return {
    id: t.id,
    file,
    cefr: t.cefr,
    minutes: t.minutes,
    words: p.tokens,
    format: t.format,
    title: t.title,
    titleI18n: t.titleI18n,
    summaryI18n: t.summaryI18n,
    topics: t.topics,
    keywords: t.keywords,
    series: t.series ?? null,
    deckId: t.deckId ?? null,
    lemmas: lemmas.map((l) => l.rank),
    counts: lemmas.map((l) => l.count),
  };
}
