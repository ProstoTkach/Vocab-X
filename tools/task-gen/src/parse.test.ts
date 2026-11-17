import { describe, expect, test } from 'vitest';
import {
  ParseError,
  extractJson,
  parseGeneratorReply,
  parseJudgeReply,
  parseSolverReply,
} from './parse';

describe('extractJson', () => {
  test('plain, fenced, or with words around it', () => {
    expect(extractJson('{"a":1}')).toEqual({ a: 1 });
    expect(extractJson('```json\n{"a":2}\n```')).toEqual({ a: 2 });
    expect(extractJson('Here you go: {"a":3} Hope it helps')).toEqual({ a: 3 });
    expect(() => extractJson('no json')).toThrow(ParseError);
  });
});

test('generator: tasks by id (a number id too), first one wins, junk skipped', () => {
  const r = parseGeneratorReply(
    JSON.stringify({
      tasks: [
        { id: 1, lemma: 'a' },
        { id: '2', lemma: 'b' },
        { id: '2', lemma: 'c' },
        'junk',
        { lemma: 'no id' },
      ],
    }),
  );
  expect(r).toEqual({ 1: { lemma: 'a' }, 2: { lemma: 'b' } });
  expect(() => parseGeneratorReply('{"items":[]}')).toThrow(ParseError);
});

describe('judge', () => {
  const option = (fits: boolean, pos = 'verb', same: string[] = []) => ({ fits, pos, same });
  test('reads the verdicts; normalizes pos and the same-letters; drops malformed items', () => {
    const r = parseJudgeReply(
      JSON.stringify({
        tasks: [
          {
            n: 1,
            options: {
              A: option(true, 'Verb'),
              B: option(false, 'adj', ['c', 'Z']),
              C: option(false, 'thing'),
              D: option(false),
            },
            grammar: '0.8',
            levelOk: true,
            unsafe: false,
          },
          { n: 2, options: { A: option(true) }, grammar: 1, levelOk: true, unsafe: false },
        ],
      }),
    );
    expect(Object.keys(r)).toEqual(['1']);
    const v = r[1]!;
    expect(v.grammar).toBe(0.8);
    expect(v.options.A.pos).toBe('verb');
    expect(v.options.B).toEqual({ fits: false, pos: 'adjective', same: ['C'] });
    expect(v.options.C.pos).toBe('other');
  });
});

describe('solver', () => {
  test('reads "n: L" in the usual spellings', () => {
    expect(parseSolverReply('1: B\n2. e\n**3**: C\n4) D\nsome words\n1: A')).toEqual({
      1: 'B',
      2: 'E',
      3: 'C',
      4: 'D',
    });
  });
  test('a reply without any answer line is a ParseError', () => {
    expect(() => parseSolverReply('I think B')).toThrow(ParseError);
    expect(() => parseSolverReply('1: Both fit')).toThrow(ParseError);
  });
});
