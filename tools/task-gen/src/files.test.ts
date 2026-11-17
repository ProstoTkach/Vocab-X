// The files next to the script: prompts, feedback, block list, config, and the pool format.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { adapterFor, builtinCatalog, loadLexicon } from '@vocabx/content';
import { type GapTask, blockedWords, parseBlocklist } from '@vocabx/core';
import { check, resolveConfig } from 'prettier';
import { describe, expect, test } from 'vitest';
import { loadConfig } from './config';
import { parseEnv } from './env';
import { mergePool, poolJson, wordsToDo } from './pool';
import {
  feedbackLines,
  generatorPrompt,
  judgePrompt,
  loadFeedback,
  loadTemplates,
  parseTemplate,
  solverPrompt,
} from './prompts';

await loadLexicon('en');
const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const words = builtinCatalog().words.filter((w) => w.lang === 'en');

describe('prompts', () => {
  const t = loadTemplates();
  test('each role has a system part and an {{items}} user part, without Markdown escapes', () => {
    for (const p of Object.values(t)) {
      expect(p.system.length).toBeGreaterThan(100);
      expect(p.user).toContain('{{items}}');
      expect(p.system + p.user).not.toContain('\\_');
    }
    expect(() => parseTemplate('no separator {{items}}')).toThrow();
  });

  test('rendered prompts carry the items and no placeholder', () => {
    const q = [
      {
        n: 1,
        cefr: 'B1' as const,
        sentence: 'I ___ it.',
        options: { A: 'a', B: 'b', C: 'c', D: 'd' },
      },
    ];
    const g = generatorPrompt(t.generator, [
      {
        id: '1',
        lemma: 'achieve',
        pos: 'verb',
        cefr: 'B1',
        meaning: ['досягти'],
        minWords: 4,
        maxWords: 23,
        avoid: [],
      },
    ]);
    expect(g.user).toContain('"lemma":"achieve"');
    expect(judgePrompt(t.judge, q).user).toContain('1. (B1) I ___ it.\nA) a  B) b  C) c  D) d');
    expect(solverPrompt(t.solver, q).user).toContain('E) more than one fits, or none fits');
    for (const p of [g, judgePrompt(t.judge, q), solverPrompt(t.solver, q)])
      expect(p.user).not.toContain('{{');
  });

  test('every failure code has a feedback sentence', () => {
    const f = loadFeedback();
    const codes = [
      'structure',
      'lemmaMismatch',
      'posMismatch',
      'gapCount',
      'answerNotWord',
      'wordInSentence',
      'distractorRepeat',
      'distractorIsWord',
      'blocked',
      'unsafe',
      'answerUnfit',
      'distractorFits',
      'solverWrong',
      'duplicate',
      'judgeError',
      'solverError',
      'lowQuality',
      'low.c5a',
      'low.c6',
      'low.c7',
    ];
    for (const c of codes) expect(f[c], c).toBeTruthy();
    expect(feedbackLines(['lowQuality'], ['c6', 'c7'], f)[0]).toBe(
      `${f.lowQuality} ${f['low.c6']} ${f['low.c7']!.replace(/;$/, '.')}`,
    );
  });
});

test('the block list blocks no word of the built-in decks', () => {
  const list = parseBlocklist(readFileSync(here('../blocklist.txt'), 'utf8'));
  expect(list.length).toBeGreaterThan(20);
  const adapter = adapterFor('en');
  const hit = words.filter(
    (w) =>
      blockedWords(
        { lemma: w.lemma, sentence: '___', answer: w.term, distractors: ['x', 'y', 'z'] },
        list,
        adapter,
      ).length,
  );
  expect(hit.map((w) => w.lemma)).toEqual([]);
});

test('config.json parses and names a limit for every role', () => {
  const c = loadConfig(here('../config.json'));
  for (const r of Object.values(c.roles))
    expect(c.limits[`${r.provider}:${r.model}`], r.model).toBeDefined();
  // The solver is of another family than the generator (docs/LLM_TASKS_PLAN.md, "Providers").
  expect(c.roles.solver.provider).not.toBe(c.roles.generator.provider);
});

test('parseEnv reads KEY=value lines, quotes and comments', () => {
  expect(parseEnv('# c\nA=1\nexport B = "two"\n\nC=\'3\'\nnot a line')).toEqual({
    A: '1',
    B: 'two',
    C: '3',
  });
});

const task = (id: string, lemma: string): GapTask => ({
  id,
  lang: 'en',
  lemma,
  pos: 'verb',
  cefr: 'B1',
  sentence: 'She worked hard to ___ her goals.',
  answer: lemma,
  distractors: ['arrive', 'agree', 'allow'],
  translation: { uk: 'Вона багато працювала.' },
  scores: { c5a: 1, c6: 0.667, c7: 1, q: 0.9 },
  meta: { generator: 'g', solver: 's', judge: 'j', attempts: 1, date: '2026-11-17' },
});

describe('pool', () => {
  test('merge: one task an id, the newer wins, by lemma then id', () => {
    const old = [task('t2', 'b'), task('t1', 'a')];
    const merged = mergePool(old, [{ ...task('t2', 'b'), answer: 'new' }, task('t0', 'b')]);
    expect(merged.map((t) => t.id)).toEqual(['t1', 't0', 't2']);
    expect(merged[2]!.answer).toBe('new');
  });

  test('the JSON passes Prettier as the repo formats it, keys in GapTask order', async () => {
    const file = here('../../../packages/content/src/tasks/en/B1.json');
    const json = await poolJson([task('t1', 'achieve')], file);
    expect(await check(json, { ...(await resolveConfig(file)), filepath: file })).toBe(true);
    expect(Object.keys((JSON.parse(json) as object[])[0]!)).toEqual([
      'id',
      'lang',
      'lemma',
      'pos',
      'cefr',
      'sentence',
      'answer',
      'distractors',
      'translation',
      'scores',
      'meta',
    ]);
    await expect(poolJson([{ ...task('t1', 'a'), sentence: '' }])).rejects.toThrow();
  });

  test('wordsToDo: the level, fewer than V tasks, by lemma, limited', () => {
    const b1 = wordsToDo(words, [], { level: 'B1', variants: 3, limit: 1000 });
    expect(b1.length).toBe(words.filter((w) => w.cefr === 'B1').length);
    expect(b1.map((w) => w.lemma)).toEqual(
      [...b1.map((w) => w.lemma)].sort((a, b) => a.localeCompare(b)),
    );
    const first = b1[0]!.lemma;
    const pool = [task('t1', first), task('t2', first)];
    expect(wordsToDo(words, pool, { level: 'B1', variants: 2, limit: 1 })[0]!.lemma).not.toBe(
      first,
    );
    expect(wordsToDo(words, pool, { level: 'B1', variants: 3, limit: 1 })[0]!.lemma).toBe(first);
    expect(
      wordsToDo(words, [], { level: 'B1', variants: 3, limit: 5, lemma: first.toUpperCase() }).map(
        (w) => w.lemma,
      ),
    ).toEqual([first]);
  });
});
