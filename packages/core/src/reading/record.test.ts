import { describe, expect, test } from 'vitest';
import { READING_RECORD_MAX, touchReading, type ReadingRecords } from './record';

describe('touchReading', () => {
  test('a new text starts at its first sentence; later touches keep what is set', () => {
    const a = touchReading({}, 'text:a', {}, 10);
    expect(a['text:a']).toEqual({ sentence: 0, openedAt: 10 });
    const b = touchReading(a, 'text:a', { sentence: 4, finishedAt: 20 }, 30);
    expect(b['text:a']).toEqual({ sentence: 4, finishedAt: 20, openedAt: 30 });
    expect(touchReading(b, 'text:a', { sentence: 5 }, 40)['text:a']?.finishedAt).toBe(20);
  });

  test('does not change the record it was given', () => {
    const before: ReadingRecords = { 'text:a': { sentence: 1, openedAt: 1 } };
    touchReading(before, 'text:b', {}, 2);
    expect(Object.keys(before)).toEqual(['text:a']);
  });

  test('keeps the most recently opened texts when over the limit', () => {
    let r: ReadingRecords = {};
    for (let i = 0; i < READING_RECORD_MAX + 3; i++) r = touchReading(r, `text:${i}`, {}, i + 1);
    expect(Object.keys(r)).toHaveLength(READING_RECORD_MAX);
    expect(r['text:0']).toBeUndefined();
    expect(r['text:2']).toBeUndefined();
    expect(r[`text:${READING_RECORD_MAX + 2}`]).toBeDefined();
  });
});
