// The deterministic criteria of a gap task: C2 (target word), C3 (block list), C5a (level), C6
// (distractors by rank and translation). The model-judged parts (C4, C7, the judge's flags) are
// added by the pipeline (tools/task-gen).
import { READING_LEVELS, READING_PARAMS } from '../config/params';
import { TASK_PARAMS } from '../config/tasks';
import { baseNormalize, type LanguageAdapter } from '../language';
import type { Word } from '../model';
import { bandOfCefr, bandOfLemma, OFF_LIST, type Lexicon } from '../reading/lexicon';
import { type LemmaStat, profileText } from '../reading/profile';
import { clozeOf } from '../sentence';
import { fillGap, GAP, type GapTask } from './model';

export type TaskAdapter = Pick<LanguageAdapter, 'tokenize' | 'lemmatize'>;
export type TaskWord = Pick<Word, 'lang' | 'term' | 'lemma' | 'variants'>;
type TaskText = Pick<GapTask, 'lemma' | 'sentence' | 'answer' | 'distractors'>;

/** Why a task failed C2. */
export type TargetFailure =
  /** Not exactly one GAP (or a run of underscores of another length). */
  | 'gapCount'
  /** The answer is not a form of the card's word. */
  | 'answerNotWord'
  /** The word (or a form of it) is in the sentence besides the gap: the answer is given away. */
  | 'wordInSentence'
  /** Two options are the same. */
  | 'distractorRepeat'
  /** A distractor is the answer or another form of the card's word. */
  | 'distractorIsWord';

const lemmaOfPhrase = (text: string, adapter: TaskAdapter) =>
  adapter
    .tokenize(text)
    .map((t) => adapter.lemmatize(t))
    .join(' ');

/** Whether `text` is, all of it, a form of the word ("achieved", "Went", "looked after"). */
export function isFormOf(text: string, word: TaskWord, adapter: TaskAdapter): boolean {
  const lemma = baseNormalize(word.lemma, word.lang);
  if (lemmaOfPhrase(text, adapter) === lemma) return true;
  const c = clozeOf({ text }, word);
  return c !== null && c.answers.length === 1 && c.parts.every((p) => p.trim() === '');
}

/** C2: one gap, the answer is the card's word and the only place it is, distinct options. */
export function checkTarget(task: TaskText, word: TaskWord, adapter: TaskAdapter): TargetFailure[] {
  const failed: TargetFailure[] = [];
  const norm = (s: string) => baseNormalize(s, word.lang);
  const gaps = task.sentence.match(/_+/g) ?? [];
  if (gaps.length !== 1 || gaps[0] !== GAP) failed.push('gapCount');
  if (!isFormOf(task.answer, word, adapter)) failed.push('answerNotWord');

  const lemma = norm(word.lemma);
  const tokens = adapter.tokenize(task.sentence);
  const phrase = (ts: readonly string[]) => ` ${ts.map(norm).join(' ')} `;
  const given =
    clozeOf({ text: task.sentence }, word) !== null ||
    tokens.some((t) => adapter.lemmatize(t) === lemma) ||
    phrase(tokens).includes(phrase(adapter.tokenize(task.answer)));
  if (given) failed.push('wordInSentence');

  const options = [task.answer, ...task.distractors].map(norm);
  if (new Set(options).size !== options.length) failed.push('distractorRepeat');
  if (task.distractors.some((d) => norm(d) !== norm(task.answer) && isFormOf(d, word, adapter)))
    failed.push('distractorIsWord');
  return failed;
}

/** A block list file: one word or phrase a line, `#` starts a comment, blank lines skipped. */
export function parseBlocklist(text: string, lang = 'en'): string[] {
  return text
    .split(/\r?\n/)
    .map((l) => baseNormalize(l.replace(/#.*$/, ''), lang))
    .filter(Boolean);
}

/**
 * C3 (the deterministic part): the blocked words and phrases the task uses, in the sentence (gap
 * filled) or the options. A single word matches a token as written or its lemma ("kills" for
 * "kill"); a phrase matches the tokens in a row. Empty: the task passes.
 */
export function blockedWords(
  task: TaskText,
  blocklist: readonly string[],
  adapter: TaskAdapter,
  lang = 'en',
): string[] {
  const norm = (s: string) => baseNormalize(s, lang);
  const entries = [...new Set(blocklist.map(norm).filter(Boolean))];
  const texts = [fillGap(task.sentence, task.answer), task.answer, ...task.distractors];
  const found = new Set<string>();
  for (const text of texts) {
    const tokens = adapter.tokenize(text).map(norm);
    const words = new Set([...tokens, ...tokens.map((t) => adapter.lemmatize(t))]);
    const joined = ` ${tokens.join(' ')} `;
    for (const e of entries) {
      const phrase = adapter.tokenize(e).map(norm).join(' ');
      if (phrase.includes(' ') ? joined.includes(` ${phrase} `) : words.has(phrase)) found.add(e);
    }
  }
  return [...found];
}

export interface TaskTextContext {
  adapter: Pick<LanguageAdapter, 'tokenize'>;
  lexicon: Lexicon;
}

/**
 * The lemmas of the sentence (gap filled) other than the target word, names left out, each once,
 * with its band. The input of C5a and C5b.
 */
export function contextLemmas(
  task: Pick<GapTask, 'lemma' | 'sentence' | 'answer'>,
  ctx: TaskTextContext,
): { lemmas: LemmaStat[]; words: number } {
  const p = profileText([fillGap(task.sentence, task.answer)], ctx);
  const target = new Set([
    baseNormalize(task.lemma, ctx.lexicon.lang),
    ...ctx.adapter.tokenize(task.answer).map((t) => ctx.lexicon.lemma(t)),
  ]);
  return { lemmas: p.lemmas.filter((l) => !target.has(l.lemma)), words: p.tokens };
}

export interface LevelScore {
  /** C5a in [0, 1]: the share, or 0 for a sentence too short or too long for its level. */
  score: number;
  /** Share of the context lemmas at or below the level (CEFR tag, else rank fallback). */
  share: number;
  words: number;
  /** Words a sentence of this level may have (the longest sentence of a library text). */
  maxWords: number;
}

/** C5a: how much of the sentence a learner of the task's level can read. */
export function levelScore(
  task: Pick<GapTask, 'lemma' | 'sentence' | 'answer' | 'cefr'>,
  ctx: TaskTextContext,
  minWords = TASK_PARAMS.minWords,
): LevelScore {
  const { lemmas, words } = contextLemmas(task, ctx);
  const band = bandOfCefr(task.cefr);
  const share = lemmas.length ? lemmas.filter((l) => l.band <= band).length / lemmas.length : 0;
  const maxWords = READING_LEVELS[task.cefr].longestSentence;
  const fits = words >= minWords && words <= maxWords;
  return { score: fits ? share : 0, share, words, maxWords };
}

export interface DistractorCheck {
  text: string;
  /** Frequency rank of its lemma; 0 when the lexicon does not have it. */
  rank: number;
  /** |ln(rank / answer's rank)|; Infinity when either is unranked. */
  logRatio: number;
  rankOk: boolean;
  /** Band (1–6 for A1–C2, 7 off the list) of the distractor's lemma. */
  band: number;
  /** Not below the answer's band (minus `levelSlack`): same level or harder. */
  levelOk: boolean;
  /** Shares a translation with the card's word in the decks. */
  synonym: boolean;
}

export interface DistractorScore {
  /** C6 (the deterministic part) in [0, 1]: share of distractors with rankOk and not synonym. */
  score: number;
  answerRank: number;
  answerBand: number;
  distractors: DistractorCheck[];
}

/**
 * Translations of the words of the decks by lemma, as "lang:normalized" keys, so that two words
 * sharing a translation in any language are synonyms for C6.
 */
export function translationIndex(
  words: Iterable<Pick<Word, 'lang' | 'lemma' | 'translations'>>,
): Map<string, Set<string>> {
  const index = new Map<string, Set<string>>();
  for (const w of words) {
    const key = baseNormalize(w.lemma, w.lang);
    let set = index.get(key);
    if (!set) index.set(key, (set = new Set()));
    for (const [lang, list] of Object.entries(w.translations))
      for (const t of list ?? []) {
        const n = baseNormalize(t, lang);
        if (n) set.add(`${lang}:${n}`);
      }
  }
  return index;
}

export interface DistractorContext {
  adapter: TaskAdapter;
  lexicon: Lexicon;
  /** From `translationIndex` over the built-in decks. */
  translations: ReadonlyMap<string, ReadonlySet<string>>;
  delta?: number;
  /** Levels a distractor may be below the answer (default `TASK_PARAMS.levelSlack`). */
  levelSlack?: number;
}

/**
 * C6: distractors about as frequent as the answer, of the same CEFR level or harder (owner,
 * T3: "adequate" with "sweet, purple, fragile" is too easy), and not its synonyms by translation.
 */
export function distractorScore(
  task: Pick<GapTask, 'lemma' | 'distractors'>,
  ctx: DistractorContext,
): DistractorScore {
  const { adapter, lexicon, translations } = ctx;
  const delta = ctx.delta ?? TASK_PARAMS.rankDelta;
  const lemma = baseNormalize(task.lemma, lexicon.lang);
  const ranked = (r: number) => r > 0 && r <= READING_PARAMS.listSize;
  const answerRank = lexicon.rank(lemma);
  const slack = ctx.levelSlack ?? TASK_PARAMS.levelSlack;
  const answerBand = bandOfLemma(lexicon, lemma);
  const own = translations.get(lemma) ?? new Set<string>();
  const distractors = task.distractors.map((text): DistractorCheck => {
    const l = lemmaOfPhrase(text, adapter);
    const rank = lexicon.rank(l);
    const logRatio =
      ranked(rank) && ranked(answerRank) ? Math.abs(Math.log(rank / answerRank)) : Infinity;
    const theirs = translations.get(l);
    const synonym = theirs !== undefined && [...theirs].some((t) => own.has(t));
    // The epsilon keeps a ratio of exactly e^δ (300 vs 900 for δ = ln 3) inside. An answer outside
    // the list is rarer than any listed word, so its ratio cannot be measured: a distractor then
    // counts when it is just as unlisted or from the rarer third of the list.
    const rankOk = ranked(answerRank)
      ? logRatio <= delta + 1e-9
      : !ranked(rank) || rank >= READING_PARAMS.listSize / 3;
    // An answer off the list has no band to compare: the rank rule above decides.
    const band = bandOfLemma(lexicon, l);
    const levelOk = answerBand === OFF_LIST || band >= answerBand - slack;
    return { text, rank, logRatio, rankOk, band, levelOk, synonym };
  });
  const good = distractors.filter((d) => d.rankOk && d.levelOk && !d.synonym).length;
  return { score: good / distractors.length, answerRank, answerBand, distractors };
}

/**
 * Whether no distractor of the task is easier than its answer by more than `levelSlack` bands
 * (T4: the pool was generated before this rule; "adequate" with "sweet, purple, fragile" is out).
 * An answer off the list has no band, so such a task fits. Phrases count by their hardest word.
 */
export function distractorsFit(
  task: Pick<GapTask, 'lemma' | 'distractors'>,
  lexicon: Lexicon,
  levelSlack = TASK_PARAMS.levelSlack,
): boolean {
  const band = (text: string) => {
    const words = text
      .toLowerCase()
      .split(/[^\p{L}'-]+/u)
      .filter(Boolean);
    return Math.max(1, ...words.map((w) => bandOfLemma(lexicon, lexicon.lemma(w))));
  };
  const answerBand = bandOfLemma(lexicon, baseNormalize(task.lemma, lexicon.lang));
  if (answerBand === OFF_LIST) return true;
  return task.distractors.every((d) => band(d) >= answerBand - levelSlack);
}
