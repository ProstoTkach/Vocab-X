import { describe, expect, test } from 'vitest';
import {
  buildOwnText,
  checkOwnText,
  cleanOwnBody,
  newOwnId,
  OWN_LIMITS,
  splitOwnBody,
  splitSentences,
  titleFromBody,
  type OwnText,
} from './own';
import { testLexicon, WORDS } from './test-lexicon';

const own = (id: string, body: string): OwnText => ({
  id,
  lang: 'en',
  title: id,
  body,
  createdAt: 1,
});

describe('splitSentences', () => {
  test('splits at . ! ? and keeps closing quotes with their sentence', () => {
    expect(splitSentences('Hello there. How are you? "Fine!" he said.')).toEqual([
      'Hello there.',
      'How are you?',
      '"Fine!" he said.',
    ]);
  });
  test('an abbreviation or a lower-case start is not an end', () => {
    expect(splitSentences('Mr. Smith came at 5 p.m. and left. Then it rained.')).toEqual([
      'Mr. Smith came at 5 p.m. and left.',
      'Then it rained.',
    ]);
  });
  test('text without an end mark is one sentence; lone punctuation is dropped', () => {
    expect(splitSentences('no end here')).toEqual(['no end here']);
    expect(splitSentences('... ?')).toEqual([]);
  });
});

describe('splitOwnBody', () => {
  test('one paragraph per line, sentences inside, no translations', () => {
    const ps = splitOwnBody('One. Two.\n\n\nThree.');
    expect(ps.map((p) => p.sentences.map((s) => s.text))).toEqual([['One.', 'Two.'], ['Three.']]);
    expect(ps[0]!.sentences[0]!.translations).toEqual({});
  });
});

describe('cleanOwnBody and titleFromBody', () => {
  test('one kind of line break, no BOM, no long runs of blank lines', () => {
    expect(cleanOwnBody('﻿a\r\n\r\n\r\n\r\nb  \n')).toBe('a\n\nb');
  });
  test('title: first line, cut at a word with an ellipsis', () => {
    expect(titleFromBody('Short title\nbody')).toBe('Short title');
    const t = titleFromBody('word '.repeat(40), 20);
    expect(t.length).toBeLessThanOrEqual(20);
    expect(t.endsWith('…')).toBe(true);
  });
});

describe('checkOwnText', () => {
  test('accepts a text and returns it cleaned', () => {
    expect(checkOwnText(' Hello. ', {})).toEqual({ ok: true, body: 'Hello.' });
  });
  test('rejects empty, too long, too many, and no room left; never cuts', () => {
    expect(checkOwnText('  123 ', {})).toEqual({ ok: false, reason: 'empty' });
    expect(checkOwnText('a'.repeat(OWN_LIMITS.chars + 1), {})).toEqual({
      ok: false,
      reason: 'tooLong',
    });
    const many = Object.fromEntries(
      Array.from({ length: OWN_LIMITS.texts }, (_, i) => [`own-${i}`, own(`own-${i}`, 'x')]),
    );
    expect(checkOwnText('Hello.', many)).toEqual({ ok: false, reason: 'full' });
    const big = { a: own('a', 'x'.repeat(OWN_LIMITS.totalChars - 3)) };
    expect(checkOwnText('Hello.', big)).toEqual({ ok: false, reason: 'noRoom' });
  });
});

test('newOwnId skips an id already taken', () => {
  const first = newOwnId({}, 1000);
  expect(newOwnId({ [first]: own(first, 'x') }, 1000)).not.toBe(first);
});

describe('buildOwnText', () => {
  const lexicon = testLexicon(WORDS);
  const adapter = { tokenize: (s: string) => s.match(/[\p{L}']+/gu) ?? [] };
  test('makes a reader text with a level, minutes and a coverage entry', () => {
    const { text, entry } = buildOwnText(own('own-x', 'The be a. He be the.'), {
      adapter,
      lexicon,
    });
    expect(text.id).toBe('text:own-x');
    expect(text.paragraphs[0]!.sentences).toHaveLength(2);
    expect(text.cefr).toBe('A1');
    expect(text.minutes).toBe(1);
    expect(entry.lemmas.length).toBe(entry.counts.length);
    expect(entry.counts.reduce((a, b) => a + b, 0)).toBe(entry.words);
  });
});
