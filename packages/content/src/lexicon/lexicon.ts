import { type Cefr, type Lexicon, CEFR_LEVELS, baseNormalize } from '@vocabx/core';
import { CLITIC, CONTRACTIONS, regularCandidates } from './rules';

/** Shape of `lexicon/<lang>.json`, written by `pnpm lexicon:build` (tools/reading-validate). */
export interface LexiconData {
  version: 1;
  lang: string;
  /** Lemmas in rank order (rank = position + 1), separated by single spaces. */
  lemmas: string;
  /** One character per lemma: "0" no CEFR tag, "1"–"6" A1–C2. */
  tags: string;
  /** Forms the rules get wrong → rank of their lemma; 0: the form is its own lemma. */
  forms: Record<string, number>;
}

export function createLexicon(data: LexiconData): Lexicon {
  const lemmas = data.lemmas ? data.lemmas.split(' ') : [];
  const ranks = new Map<string, number>();
  lemmas.forEach((l, i) => {
    if (!ranks.has(l)) ranks.set(l, i + 1);
  });
  const forms = new Map(Object.entries(data.forms));
  const has = (w: string) => ranks.has(w);

  const lemmaOf = (w: string): string => {
    const exception = forms.get(w);
    if (exception !== undefined) return exception === 0 ? w : (lemmas[exception - 1] ?? w);
    if (has(w)) return w;
    const contraction = CONTRACTIONS[w];
    if (contraction) return contraction;
    const clitic = CLITIC.exec(w);
    if (clitic) return lemmaOf(clitic[1]!);
    if (w.includes('-')) {
      const parts = w.split('-');
      if (parts.every(Boolean)) return parts.map(lemmaOf).join('-');
    }
    return regularCandidates(w).find(has) ?? w;
  };

  return {
    lang: data.lang,
    size: lemmas.length,
    lemma: (token) => lemmaOf(baseNormalize(token, data.lang)),
    rank: (lemma) => ranks.get(lemma) ?? 0,
    lemmaAt: (rank) => lemmas[rank - 1],
    tagAt(rank): Cefr | undefined {
      const t = data.tags.charCodeAt(rank - 1) - 48;
      return t >= 1 && t <= 6 ? CEFR_LEVELS[t - 1] : undefined;
    },
  };
}
