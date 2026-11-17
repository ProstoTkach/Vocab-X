// The prompts of the three roles (tools/task-gen/prompts/*.txt) and the items they carry.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Cefr, PartOfSpeech } from '@vocabx/core';
import type { Role } from './config';

export const LETTERS = ['A', 'B', 'C', 'D'] as const;
export type Letter = (typeof LETTERS)[number];
/** The solver's "more than one fits, or none fits". */
export const NONE = 'E';

export interface PromptTemplate {
  system: string;
  /** With one {{items}} placeholder. */
  user: string;
}

const SEPARATOR = '<!-- user -->';
export const PROMPTS_DIR = fileURLToPath(new URL('../prompts/', import.meta.url));

export function parseTemplate(text: string): PromptTemplate {
  const at = text.indexOf(SEPARATOR);
  if (at < 0) throw new Error(`prompt: no "${SEPARATOR}" line`);
  const user = text.slice(at + SEPARATOR.length).trim();
  if (!user.includes('{{items}}')) throw new Error('prompt: the user part has no {{items}}');
  return { system: text.slice(0, at).trim(), user };
}

export type Templates = Record<Role, PromptTemplate>;

export function loadTemplates(dir = PROMPTS_DIR): Templates {
  const read = (role: Role) => parseTemplate(readFileSync(join(dir, `${role}.txt`), 'utf8'));
  return { generator: read('generator'), judge: read('judge'), solver: read('solver') };
}

export type FeedbackText = Readonly<Record<string, string>>;

export function loadFeedback(dir = PROMPTS_DIR): FeedbackText {
  const json = JSON.parse(readFileSync(join(dir, 'feedback.json'), 'utf8')) as Record<
    string,
    string
  >;
  delete json.$comment;
  return json;
}

/** What the generator is told about each failed criterion (`low` names the low soft scores). */
export function feedbackLines(
  failed: readonly string[],
  low: readonly string[],
  text: FeedbackText,
): string[] {
  const lines = failed.map((code) => text[code] ?? code);
  if (failed.includes('lowQuality') && low.length)
    lines[failed.indexOf('lowQuality')] = [
      text.lowQuality,
      ...low.map((l) => text[`low.${l}`] ?? l),
    ]
      .join(' ')
      .replace(/;$/, '.');
  return lines;
}

export interface GeneratorItem {
  id: string;
  lemma: string;
  pos: PartOfSpeech;
  cefr: Cefr;
  /** Ukrainian translations of the word. */
  meaning: string[];
  minWords: number;
  maxWords: number;
  avoid: string[];
  feedback?: string[];
}

export interface QuestionItem {
  n: number;
  cefr: Cefr;
  sentence: string;
  options: Record<Letter, string>;
}

const render = (t: PromptTemplate, items: string) => ({
  system: t.system,
  user: t.user.replace('{{items}}', items),
});

export const generatorPrompt = (t: PromptTemplate, items: readonly GeneratorItem[]) =>
  render(t, items.map((i) => JSON.stringify(i)).join('\n'));

const optionsLine = (o: Record<Letter, string>) => LETTERS.map((l) => `${l}) ${o[l]}`).join('  ');

export const judgePrompt = (t: PromptTemplate, items: readonly QuestionItem[]) =>
  render(
    t,
    items.map((i) => `${i.n}. (${i.cefr}) ${i.sentence}\n${optionsLine(i.options)}`).join('\n\n'),
  );

export const solverPrompt = (t: PromptTemplate, items: readonly QuestionItem[]) =>
  render(
    t,
    items
      .map(
        (i) =>
          `${i.n}. ${i.sentence}\n${optionsLine(i.options)}  ${NONE}) more than one fits, or none fits`,
      )
      .join('\n\n'),
  );
