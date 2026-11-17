import { describe, expect, test } from 'vitest';
import { baseNormalize } from '../language';
import type { ManifestEntry } from './manifest';
import { SEARCH_POINTS, searchTexts } from './search';
import { adapter, entry, lexicon } from './test-lexicon';

const r = (l: string) => lexicon.rank(l);

const ctx = {
  lexicon,
  tokenize: adapter.tokenize,
  normalize: (s: string) => baseNormalize(s, 'en'),
};

const library = [
  entry('wrong-bag', {
    title: 'The Wrong Bag',
    titleI18n: { uk: 'Не та сумка' },
    topics: ['travel'],
    keywords: ['airport', 'bag'],
    lemmas: [r('the'), r('bag'), r('airport'), r('sock')],
  }),
  entry('tenant', {
    cefr: 'C1',
    minutes: 3,
    format: 'letter',
    title: 'The Previous Tenant',
    topics: ['home'],
    keywords: ['tenant', 'wallpaper'],
    lemmas: [r('the'), r('bag'), r('tenant')],
  }),
  entry('toms-dog', {
    format: 'dialogue',
    title: 'Tom’s Toy-Dog',
    topics: ['home', 'social'],
    keywords: ['dog', 'toy'],
    lemmas: [r('dog'), r('toy')],
  }),
];
const ids = (hits: { entry: ManifestEntry }[]) => hits.map((h) => h.entry.id.slice(5));

describe('searchTexts', () => {
  test('an empty query lists every text that passes the filters, in manifest order', () => {
    expect(ids(searchTexts(library, '', {}, ctx))).toEqual(['wrong-bag', 'tenant', 'toms-dog']);
    expect(ids(searchTexts(library, '  ', { topics: ['home'] }, ctx))).toEqual([
      'tenant',
      'toms-dog',
    ]);
    expect(ids(searchTexts(library, '', { levels: ['C1'], minutes: [3] }, ctx))).toEqual([
      'tenant',
    ]);
    expect(ids(searchTexts(library, '', { formats: ['dialogue', 'chat'] }, ctx))).toEqual([
      'toms-dog',
    ]);
    expect(searchTexts([], 'bag', {}, ctx)).toEqual([]);
  });

  test('the query is lemmatized; title beats keyword beats the words of the text', () => {
    const hits = searchTexts(library, 'Bags', {}, ctx);
    expect(ids(hits)).toEqual(['wrong-bag', 'tenant']);
    expect(hits.map((h) => h.score)).toEqual([SEARCH_POINTS.title, SEARCH_POINTS.text]);
    expect(searchTexts(library, 'sock', {}, ctx).map((h) => h.score)).toEqual([SEARCH_POINTS.text]);
    expect(searchTexts(library, 'wallpaper', {}, ctx).map((h) => h.score)).toEqual([
      SEARCH_POINTS.keyword,
    ]);
  });

  test('every word must match somewhere; the last one also as a prefix while typing', () => {
    expect(ids(searchTexts(library, 'bag tenant', {}, ctx))).toEqual(['tenant']);
    expect(ids(searchTexts(library, 'bag dog', {}, ctx))).toEqual([]);
    expect(ids(searchTexts(library, 'previous ten', {}, ctx))).toEqual(['tenant']);
    expect(ids(searchTexts(library, 'airp', {}, ctx))).toEqual(['wrong-bag']);
    // One letter is not a prefix yet.
    expect(ids(searchTexts(library, 'a', {}, ctx))).toEqual([]);
  });

  test('names, apostrophes and hyphens', () => {
    expect(ids(searchTexts(library, 'Tom', {}, ctx))).toEqual(['toms-dog']);
    expect(ids(searchTexts(library, 'tom’s', {}, ctx))).toEqual(['toms-dog']);
    expect(ids(searchTexts(library, 'toy-dog', {}, ctx))).toEqual(['toms-dog']);
    expect(ids(searchTexts(library, 'dog', {}, ctx))).toEqual(['toms-dog']);
  });

  test('a title in another language matches as typed, whole or in part', () => {
    expect(ids(searchTexts(library, 'сумка', {}, ctx))).toEqual(['wrong-bag']);
    expect(ids(searchTexts(library, 'Не та', {}, ctx))).toEqual(['wrong-bag']);
    expect(ids(searchTexts(library, 'сумка', { topics: ['home'] }, ctx))).toEqual([]);
  });
});
