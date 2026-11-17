import { type Lexicon, baseNormalize, createBasicAdapter } from '@vocabx/core';

let lexicon: Lexicon | null = null;

/**
 * Gives `en.lemmatize` the form → lemma table ("went" → "go"). Called by `loadLexicon('en')`;
 * until then lemmatize only normalizes, as before.
 */
export function setEnglishLexicon(l: Lexicon | null) {
  lexicon = l;
}

// "to achieve" vs "achieve", "the bridge" vs "bridge" should both count as the word.
export const en = createBasicAdapter('en', {
  optionalPrefixes: ['to', 'the', 'a', 'an'],
  lemmatize: (token) => (lexicon ? lexicon.lemma(token) : baseNormalize(token, 'en')),
});
