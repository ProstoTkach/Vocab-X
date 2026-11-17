import { READING_PARAMS, bandOfLemma } from '@vocabx/core';
import { describe, expect, test } from 'vitest';
import { en, setEnglishLexicon } from '../adapters/en';
import { createLexicon } from './lexicon';
import { hasLexicon, loadLexicon } from './index';
import { regularCandidates } from './rules';

const lexicon = (await loadLexicon('en'))!;
const lemma = (w: string) => lexicon.lemma(w);

describe('regularCandidates', () => {
  test('undoes regular endings, most likely first', () => {
    expect(regularCandidates('cities')).toEqual(['city', 'citi', 'citie']);
    expect(regularCandidates('stopped')).toContain('stop');
    expect(regularCandidates('making')).toContain('make');
    expect(regularCandidates('lying')).toContain('lie');
    expect(regularCandidates('bigger')).toContain('big');
    expect(regularCandidates('dog')).toEqual([]);
    expect(regularCandidates('')).toEqual([]);
  });
});

describe('English lexicon', () => {
  test('size, ranks and tags', () => {
    expect(lexicon.size).toBeGreaterThan(READING_PARAMS.listSize);
    expect(lexicon.rank('the')).toBeLessThan(10);
    expect(lexicon.tagAt(lexicon.rank('airport'))).toBe('A1');
    expect(lexicon.lemmaAt(lexicon.rank('airport'))).toBe('airport');
    expect(lexicon.rank('qwzx')).toBe(0);
    expect(lexicon.tagAt(0)).toBeUndefined();
    expect(lexicon.lemmaAt(0)).toBeUndefined();
  });

  test('irregular and regular forms', () => {
    expect(['went', 'gone', 'goes', 'going'].map(lemma)).toEqual(['go', 'go', 'go', 'go']);
    expect(['is', 'was', 'were', 'been', 'am'].map(lemma)).toEqual(['be', 'be', 'be', 'be', 'be']);
    expect(lemma('saw')).toBe('see');
    expect(lemma('found')).toBe('find');
    expect(lemma('children')).toBe('child');
    expect(lemma('uses')).toBe('use');
    expect(lemma('stopped')).toBe('stop');
    expect(lemma('cities')).toBe('city');
    expect(lemma('hoped')).toBe('hope');
  });

  test('words of their own stay themselves', () => {
    for (const w of ['left', 'building', 'evening', 'glasses', 'stranger', 'tired', 'people'])
      expect(lemma(w)).toBe(w);
  });

  test('British spelling is the lemma', () => {
    expect(['color', 'colors', 'colour'].map(lemma)).toEqual(['colour', 'colour', 'colour']);
    expect(lemma('neighbors')).toBe('neighbour');
    expect(lemma('realized')).toBe('realise');
    expect(lemma('center')).toBe('centre');
    expect(lemma('traveled')).toBe('travel');
  });

  test('apostrophes: contractions and possessives, straight or curly', () => {
    expect(lemma("don't")).toBe('do');
    expect(lemma('doesn’t')).toBe('do');
    expect(lemma("isn't")).toBe('be');
    expect(lemma("can't")).toBe('can');
    expect(lemma("won't")).toBe('will');
    expect(lemma("I'm")).toBe('i');
    expect(lemma('they’re')).toBe('they');
    expect(lemma("girls'")).toBe('girl');
    expect(lemma("o'clock")).toBe("o'clock");
  });

  test('names: lower case, possessive removed', () => {
    expect(lemma("Tom's")).toBe('tom');
    expect(lemma('Fridays')).toBe('friday');
    expect(lemma('Milo')).toBe('milo');
  });

  test('hyphens: a listed compound stays, another is lemmatized part by part', () => {
    expect(lemma('T-shirts')).toBe('t-shirt');
    expect(lemma('half-opened')).toBe('half-open');
    expect(lexicon.rank('half-open')).toBe(0);
    expect(bandOfLemma(lexicon, 'half-open')).toBeLessThan(7);
  });

  test('empty and odd input', () => {
    expect(lemma('')).toBe('');
    expect(lemma('  Dogs ')).toBe('dog');
    expect(createLexicon({ version: 1, lang: 'en', lemmas: '', tags: '', forms: {} }).size).toBe(0);
  });
});

describe('loading', () => {
  test('once per language; null for a language without data', async () => {
    expect(await loadLexicon('en')).toBe(lexicon);
    expect(hasLexicon('en')).toBe(true);
    expect(hasLexicon('uk')).toBe(false);
    expect(await loadLexicon('uk')).toBeNull();
  });

  test('en.lemmatize uses the table once loaded, and only normalizes without it', () => {
    expect(en.lemmatize('Went')).toBe('go');
    setEnglishLexicon(null);
    expect(en.lemmatize('Went')).toBe('went');
    setEnglishLexicon(lexicon);
    expect(en.lemmatize('Went')).toBe('go');
  });
});
