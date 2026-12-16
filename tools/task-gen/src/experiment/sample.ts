// T6: the sample of the experiment, combinations (lemma × target level). A lemma is written for a
// level within `spread` of its card level, at most `perLemma` times; the levels get equal shares as
// far as their candidates allow. Seeded: the same config gives the same sample.
import { type Cefr, CEFR_LEVELS, type Word, seededRng } from '@vocabx/core';

export interface Combo {
  /** "<level>|<lemma>". */
  key: string;
  wordId: string;
  lemma: string;
  /** The level the task is written for. */
  level: Cefr;
  /** The level of the word's card (the app's condition is level = cardLevel). */
  cardLevel: Cefr;
}

export interface SampleOptions {
  size: number;
  seed: string;
  /** How many levels away from the card's level a combination may be. */
  spread: number;
  /** Combinations a lemma may be in. */
  perLemma: number;
}

const shuffle = <T>(list: readonly T[], seed: string): T[] => {
  const rng = seededRng(seed);
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
};

/** Equal shares of `size` over the levels, capped by each level's candidates. */
export function levelQuotas(available: Record<Cefr, number>, size: number): Record<Cefr, number> {
  const quota = Object.fromEntries(CEFR_LEVELS.map((l) => [l, 0])) as Record<Cefr, number>;
  let left = Math.min(
    size,
    CEFR_LEVELS.reduce((s, l) => s + available[l], 0),
  );
  let open = CEFR_LEVELS.filter((l) => available[l] > 0);
  while (left > 0 && open.length) {
    const share = Math.max(1, Math.floor(left / open.length));
    for (const l of open) {
      if (left <= 0) break;
      const add = Math.min(share, available[l] - quota[l], left);
      quota[l] += add;
      left -= add;
    }
    open = open.filter((l) => quota[l] < available[l]);
  }
  return quota;
}

/** The combinations, in the seeded order they are run in. */
export function sampleCombos(words: readonly Word[], o: SampleOptions): Combo[] {
  const candidates = new Map<Cefr, Combo[]>(CEFR_LEVELS.map((l) => [l, []]));
  for (const w of words) {
    if (!w.cefr) continue;
    const at = CEFR_LEVELS.indexOf(w.cefr);
    for (let d = -o.spread; d <= o.spread; d++) {
      const level = CEFR_LEVELS[at + d];
      if (!level) continue;
      candidates.get(level)!.push({
        key: `${level}|${w.lemma}`,
        wordId: w.id,
        lemma: w.lemma,
        level,
        cardLevel: w.cefr,
      });
    }
  }
  const quota = levelQuotas(
    Object.fromEntries(CEFR_LEVELS.map((l) => [l, candidates.get(l)!.length])) as Record<
      Cefr,
      number
    >,
    o.size,
  );
  // The scarcest level picks first, so a lemma it needs is not used up elsewhere.
  const order = [...CEFR_LEVELS].sort(
    (a, b) => candidates.get(a)!.length - candidates.get(b)!.length,
  );
  const uses = new Map<string, number>();
  const picked: Combo[] = [];
  for (const level of order) {
    let n = 0;
    for (const c of shuffle(candidates.get(level)!, `${o.seed}|${level}`)) {
      if (n >= quota[level]) break;
      if ((uses.get(c.lemma) ?? 0) >= o.perLemma) continue;
      uses.set(c.lemma, (uses.get(c.lemma) ?? 0) + 1);
      picked.push(c);
      n++;
    }
  }
  return shuffle(
    picked.sort((a, b) => a.key.localeCompare(b.key)),
    `${o.seed}|order`,
  );
}
