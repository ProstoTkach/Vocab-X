import { describe, expect, test } from 'vitest';
import { READING_RANK_WEIGHTS } from '../config/params';
import { seededRng } from '../rng';
import type { ShelfContext } from './rank';
import { buildShelves, readingSettingsOf, topicsOf } from './shelves';
import { entry } from './test-lexicon';

const noJitter = { ...READING_RANK_WEIGHTS, jitter: 0 };
function ctx(o: Partial<ShelfContext> = {}): ShelfContext {
  return {
    coverage: () => 0.95,
    targetCoverage: 0.95,
    dueRanks: new Set(),
    topics: [],
    records: {},
    rng: seededRng('s'),
    weights: noJitter,
    ...o,
  };
}
const ids = (xs: { id: string }[]) => xs.map((x) => x.id.slice(5));

describe('buildShelves', () => {
  test('an empty library has no shelves', () => {
    expect(buildShelves([], ctx())).toEqual([]);
  });

  test('a new learner gets one shelf; a text is on one shelf only', () => {
    const texts = [entry('a', { minutes: 8 }), entry('b', { minutes: 1 })];
    const shelves = buildShelves(texts, ctx());
    expect(shelves.map((s) => s.id)).toEqual(['forYou']);
    expect(ids(shelves[0]!.texts).sort()).toEqual(['a', 'b']);
  });

  test('continue (latest opened first), one shelf per topic, read ones last', () => {
    const texts = [
      entry('old', { minutes: 5 }),
      entry('new', { minutes: 5 }),
      entry('trip', { minutes: 5, topics: ['travel'] }),
      entry('snack', { minutes: 5, topics: ['food'] }),
      entry('done', { minutes: 5 }),
    ];
    const shelves = buildShelves(
      texts,
      ctx({
        topics: ['travel', 'food'],
        records: {
          'text:old': { sentence: 2, openedAt: 10 },
          'text:new': { sentence: 1, openedAt: 20 },
          'text:done': { sentence: 9, openedAt: 5, finishedAt: 30 },
        },
      }),
      1,
    );
    // Size 1: the latest started text; the best of the rest; the topic of what is left.
    expect(shelves.map((s) => s.id)).toEqual(['continue', 'forYou', 'topic', 'finished']);
    expect(ids(shelves[0]!.texts)).toEqual(['new']);
    expect(ids(shelves[1]!.texts)).toEqual(['trip']);
    expect(shelves[2]).toMatchObject({ topic: 'food' });
    expect(ids(shelves[2]!.texts)).toEqual(['snack']);
    expect(ids(shelves[3]!.texts)).toEqual(['done']);
  });

  test('a short text goes to the short shelf when nothing took it before', () => {
    const texts = [entry('long1', { minutes: 8 }), entry('quick1', { minutes: 1 })];
    const shelves = buildShelves(texts, ctx(), 1);
    expect(shelves.map((s) => s.id)).toEqual(['forYou', 'quick']);
    expect(ids(shelves[1]!.texts)).toHaveLength(1);
  });
});

describe('topicsOf / readingSettingsOf', () => {
  test('topics by how many texts have them', () => {
    expect(
      topicsOf([
        entry('a', { topics: ['food', 'home'] }),
        entry('b', { topics: ['home'] }),
        entry('c', { topics: ['travel'] }),
      ]),
    ).toEqual(['home', 'food', 'travel']);
  });

  test('defaults for a learner who has not chosen', () => {
    expect(readingSettingsOf({})).toEqual({ topics: [], targetCoverage: 0.95, tint: true });
    expect(
      readingSettingsOf({ reading: { topics: ['food'], targetCoverage: 0.9, tint: false } }),
    ).toEqual({ topics: ['food'], targetCoverage: 0.9, tint: false });
  });
});
