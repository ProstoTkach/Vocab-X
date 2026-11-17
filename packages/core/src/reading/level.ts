// Does a text fit its level? The criteria table of docs/READING_PLAN.md as a verdict with reasons.
import { READING_LEVELS, READING_PARAMS, type ReadingLevelCriteria } from '../config/params';
import type { Cefr } from '../model';
import { bandOfCefr } from './lexicon';
import { type TextProfile, lemmaShare, tokenShare } from './profile';

export type LevelCheck =
  /** Too few tokens at the level or below. */
  | 'atOrBelow'
  /** Too many tokens two levels above or more (C1, C2: off the list). */
  | 'hard'
  /** Too few unique lemmas at the level or harder: the text is too easy. */
  | 'atOrAbove'
  | 'meanHigh'
  | 'meanLow'
  | 'longest'
  | 'tooShort'
  | 'tooLong';

export interface Deviation {
  check: LevelCheck;
  value: number;
  limit: number;
}

export interface LevelMeasures {
  atOrBelow: number;
  hard: number;
  atOrAbove: number;
  meanSentence: number;
  longestSentence: number;
  words: number;
}

export interface LevelVerdict {
  ok: boolean;
  /** Deviations that fail the text. */
  errors: Deviation[];
  /** Deviations to look at that do not fail it (a short mean sentence). */
  warnings: Deviation[];
  measures: LevelMeasures;
}

export interface LevelInput {
  cefr: Cefr;
  /** `dialogue` and `chat` relax the lower bound of the mean sentence. */
  format?: string;
  /** Reading time promised; when set, the length is checked against it. */
  minutes?: number;
}

export function measureLevel(p: TextProfile, cefr: Cefr): LevelMeasures {
  const c: ReadingLevelCriteria = READING_LEVELS[cefr];
  const band = bandOfCefr(cefr);
  return {
    atOrBelow: tokenShare(p, 1, band),
    hard: tokenShare(p, c.hardFrom, 7),
    atOrAbove: lemmaShare(p, c.atOrAboveFrom, 7),
    meanSentence: p.meanSentence,
    longestSentence: p.longestSentence,
    words: p.tokens,
  };
}

/** Words a text of this level and reading time should have. */
export const targetWords = (cefr: Cefr, minutes: number) =>
  minutes * READING_LEVELS[cefr].wordsPerMinute;

/** Fewest and most words a text of this level and reading time may have. */
export function lengthBounds(cefr: Cefr, minutes: number): { min: number; max: number } {
  const target = targetWords(cefr, minutes);
  const tol = READING_PARAMS.lengthTolerance;
  // The epsilon keeps 60 × 1.15 = 68.999… from becoming 68.
  return {
    min: Math.ceil(target * (1 - tol) - 1e-9),
    max: Math.floor(target * (1 + tol) + 1e-9),
  };
}

export function judgeLevel(p: TextProfile, input: LevelInput): LevelVerdict {
  const c: ReadingLevelCriteria = READING_LEVELS[input.cefr];
  const m = measureLevel(p, input.cefr);
  const errors: Deviation[] = [];
  const warnings: Deviation[] = [];
  if (c.minAtOrBelow !== null && m.atOrBelow < c.minAtOrBelow)
    errors.push({ check: 'atOrBelow', value: m.atOrBelow, limit: c.minAtOrBelow });
  if (m.hard > c.maxHard) errors.push({ check: 'hard', value: m.hard, limit: c.maxHard });
  if (c.minAtOrAbove !== null && m.atOrAbove < c.minAtOrAbove)
    errors.push({ check: 'atOrAbove', value: m.atOrAbove, limit: c.minAtOrAbove });
  if (m.meanSentence > c.meanSentence.max)
    errors.push({ check: 'meanHigh', value: m.meanSentence, limit: c.meanSentence.max });
  const spoken = input.format === 'dialogue' || input.format === 'chat';
  const minMean = c.meanSentence.min * (spoken ? READING_PARAMS.spokenMeanFactor : 1);
  if (m.meanSentence < minMean)
    warnings.push({ check: 'meanLow', value: m.meanSentence, limit: minMean });
  if (m.longestSentence > c.longestSentence)
    errors.push({ check: 'longest', value: m.longestSentence, limit: c.longestSentence });
  if (input.minutes !== undefined) {
    const { min, max } = lengthBounds(input.cefr, input.minutes);
    if (m.words < min) errors.push({ check: 'tooShort', value: m.words, limit: min });
    if (m.words > max) errors.push({ check: 'tooLong', value: m.words, limit: max });
  }
  return { ok: errors.length === 0, errors, warnings, measures: m };
}
