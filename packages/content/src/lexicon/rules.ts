// Regular English inflection, undone by rule. The lexicon file stores only the forms these rules
// get wrong (irregular verbs, "uses" → "use" rather than "us"), so the rules and the file are one
// lemmatizer: the build script checks every form of the source table against them.

/** Contractions the general rule ("don't" → "do") cannot undo. */
export const CONTRACTIONS: Readonly<Record<string, string>> = {
  "can't": 'can',
  "won't": 'will',
  "shan't": 'shall',
  "ain't": 'be',
};

/** Endings cut from a contraction or a possessive: "they're" → "they", "girls'" → "girls". */
export const CLITIC = /^(.+?)(n't|'s|'m|'re|'ve|'ll|'d|')$/;

const VOWEL = /[aeiouy]/;
const doubled = (b: string) => b.length >= 3 && b.at(-1) === b.at(-2) && !VOWEL.test(b.at(-1)!);

/** Possible lemmas of a regular form, most likely first; only those of two letters or more. */
export function regularCandidates(w: string): string[] {
  const out: string[] = [];
  const add = (s: string) => {
    if (s.length >= 2 && s !== w && !out.includes(s)) out.push(s);
  };
  const stem = (suffix: string) => {
    const b = w.slice(0, -suffix.length);
    add(b);
    add(`${b}e`);
    if (doubled(b)) add(b.slice(0, -1));
  };
  if (w.endsWith('ies') && w.length > 4) add(`${w.slice(0, -3)}y`);
  if (w.endsWith('es')) add(w.slice(0, -2));
  if (w.endsWith('s') && !w.endsWith('ss')) add(w.slice(0, -1));
  if (w.endsWith('ied') && w.length > 4) add(`${w.slice(0, -3)}y`);
  if (w.endsWith('ed')) stem('ed');
  if (w.endsWith('ying')) add(`${w.slice(0, -4)}ie`);
  if (w.endsWith('ing')) stem('ing');
  if (w.endsWith('ier')) add(`${w.slice(0, -3)}y`);
  if (w.endsWith('iest')) add(`${w.slice(0, -4)}y`);
  if (w.endsWith('er')) stem('er');
  if (w.endsWith('est')) stem('est');
  return out;
}
