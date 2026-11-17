// A small lexicon with chosen ranks and a sample task for the tests of core/tasks.
import type { Cefr } from '../model';
import type { Lexicon } from '../reading/lexicon';
import { adapter as readingAdapter, testLexicon, type TestWord } from '../reading/test-lexicon';
import type { TaskAdapter, TaskWord } from './checks';
import type { GapTask } from './model';

/** [lemma, rank, tag]; the ranks between are filled with untagged words nobody uses. */
type Placed = readonly [string, number, Cefr | null];

const PLACED: readonly Placed[] = [
  ['the', 1, 'A1'],
  ['she', 2, 'A1'],
  ['her', 3, 'A1'],
  ['be', 4, 'A1'],
  ['a', 5, 'A1'],
  ['he', 6, 'A1'],
  ['go', 7, 'A1'],
  ['home', 8, 'A1'],
  ['and', 9, 'A1'],
  ['too', 10, 'A1'],
  ['we', 11, 'A1'],
  ['after', 12, 'A1'],
  ['dog', 13, 'A1'],
  ['big', 14, 'A1'],
  ['red', 15, 'A1'],
  ['more', 16, 'A1'],
  ['finally', 50, 'A2'],
  ['goal', 60, 'A2'],
  ['blow', 70, 'A2'],
  ['up', 20, 'A1'],
  ['kill', 250, 'B1'],
  ['reach', 300, 'A2'],
  ['avoid', 800, 'B1'],
  ['achieve', 900, 'B1'],
  ['ignore', 1200, 'B1'],
  ['delay', 2700, 'B1'],
  ['postpone', 2701, 'B2'],
  ['tenant', 4000, 'B2'],
];

function placedWords(): TestWord[] {
  const size = Math.max(...PLACED.map(([, r]) => r));
  const words: TestWord[] = Array.from({ length: size }, (_, i) => [`zz${i + 1}`, null]);
  for (const [lemma, rank, tag] of PLACED) words[rank - 1] = [lemma, tag];
  return words;
}

export const lexicon: Lexicon = testLexicon(placedWords(), {
  achieved: 'achieve',
  went: 'go',
  goes: 'go',
  reached: 'reach',
  avoided: 'avoid',
  ignored: 'ignore',
  delayed: 'delay',
  postponed: 'postpone',
  is: 'be',
  kills: 'kill',
});

export const adapter: TaskAdapter = {
  tokenize: readingAdapter.tokenize,
  lemmatize: (t) => lexicon.lemma(t),
};

export const word = (lemma: string): TaskWord => ({ lang: 'en', term: lemma, lemma });

export function task(o: Partial<GapTask> = {}): GapTask {
  return {
    id: 't0',
    lang: 'en',
    lemma: 'achieve',
    pos: 'verb',
    cefr: 'B1',
    sentence: 'She finally ___ her goal.',
    answer: 'achieved',
    distractors: ['avoided', 'ignored', 'delayed'],
    scores: { c5a: 1, c6: 1, c7: 1, q: 1 },
    meta: { generator: 'mock', solver: 'mock', judge: 'mock', attempts: 1, date: '2026-11-17' },
    ...o,
  };
}
