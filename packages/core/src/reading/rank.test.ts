import { describe, expect, test } from 'vitest';
import { READING_RANK_WEIGHTS } from '../config/params';
import { seededRng } from '../rng';
import type { ManifestEntry } from './manifest';
import { type ShelfContext, rankTexts } from './rank';
import { entry, lexicon } from './test-lexicon';

const r = (l: string) => lexicon.rank(l);
const noJitter = { ...READING_RANK_WEIGHTS, jitter: 0 };

function shelf(o: Partial<ShelfContext> = {}): ShelfContext {
  return {
    coverage: () => 0.95,
    targetCoverage: 0.95,
    dueRanks: new Set(),
    topics: [],
    records: {},
    rng: seededRng('shelf'),
    weights: noJitter,
    ...o,
  };
}
const ids = (xs: { entry: ManifestEntry }[]) => xs.map((x) => x.entry.id.slice(5));

describe('rankTexts', () => {
  test('an empty library ranks nothing', () => {
    expect(rankTexts([], shelf())).toEqual([]);
  });

  test('coverage close to the target first', () => {
    const cov: Record<string, number> = { 'text:a': 0.7, 'text:b': 0.94, 'text:c': 0.99 };
    const out = rankTexts(
      [entry('a'), entry('b'), entry('c')],
      shelf({ coverage: (e) => cov[e.id]! }),
    );
    expect(ids(out)).toEqual(['b', 'c', 'a']);
    // 0.7 is far from the target: a small negative part, not 0.
    const w = READING_RANK_WEIGHTS;
    expect(out[2]!.score).toBeCloseTo(w.unread + w.coverage * ((1 - 0.25 / 0.1) * w.coverageTail));
  });

  test('when every text is far, the nearest to the target comes first', () => {
    const cov: Record<string, number> = { 'text:a': 0.5, 'text:b': 0.8, 'text:c': 0.65 };
    const out = rankTexts(
      [entry('a'), entry('b'), entry('c')],
      shelf({ coverage: (e) => cov[e.id]! }),
    );
    expect(ids(out)).toEqual(['b', 'c', 'a']);
  });

  test("the learner's due words and topics lift a text; finished ones go down", () => {
    const texts = [
      entry('plain'),
      entry('due', { lemmas: [0, r('sock'), r('tenant')] }),
      entry('topic', { topics: ['home'] }),
      entry('done', { topics: ['home'], lemmas: [r('sock')] }),
    ];
    const out = rankTexts(
      texts,
      shelf({
        dueRanks: new Set([r('sock'), r('tenant'), 0]),
        topics: ['home'],
        records: { 'text:done': { sentence: 3, openedAt: 1, finishedAt: 2 } },
      }),
    );
    expect(ids(out)).toEqual(['topic', 'due', 'plain', 'done']);
    const due = out.find((x) => x.entry.id === 'text:due')!;
    expect(due.score).toBeCloseTo(3 + 2 / 5 + 1);
  });

  test('the next episode of a started series comes first', () => {
    const ep = (n: number) =>
      entry(`night-bus-${n}`, { series: { id: 'series:night-bus', episode: n, of: 5 } });
    const out = rankTexts(
      [entry('other', { topics: ['home'] }), ep(1), ep(2), ep(3)],
      shelf({
        topics: ['home'],
        records: { 'text:night-bus-1': { sentence: 0, openedAt: 0, finishedAt: 0 } },
      }),
    );
    expect(ids(out)[0]).toBe('night-bus-2');
    expect(ids(out).at(-1)).toBe('night-bus-1');
  });

  test('jitter comes from the Rng: the same seed gives the same shelf', () => {
    const texts = Array.from({ length: 6 }, (_, i) => entry(`t${i}`));
    const run = (seed: string) =>
      ids(rankTexts(texts, shelf({ rng: seededRng(seed), weights: READING_RANK_WEIGHTS })));
    expect(run('day-1')).toEqual(run('day-1'));
    expect(
      new Set([run('day-1'), run('day-2'), run('day-3')].map((x) => x.join())).size,
    ).toBeGreaterThan(1);
  });
});
