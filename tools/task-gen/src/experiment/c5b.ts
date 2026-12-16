// T6: C5b offline (owner, 2026-11-17: no A/B test). For synthetic learners (FSRS states at a
// level) and the words of that level with two or more usable variants in the pool: how often
// pickTask's variant reads better than a random one, and by how much. Plus the experts' sheet: the
// easiest of a word's three sentences for its level, against pickTask's choice.
import {
  type Cefr,
  DEFAULT_SCHEDULER_PARAMS,
  type GapTask,
  type RecallOf,
  type TaskTextContext,
  TASK_PARAMS,
  bandOfCefr,
  bandOfLemma,
  baseNormalize,
  contextLemmas,
  distractorsFit,
  personalAccessibility,
  pickTask,
  retrievability,
  seededRng,
} from '@vocabx/core';
import { type C5bItem, shownSentence } from './experts';
import { mean } from './stats';

/** How a synthetic learner of level L knows the words above L (assumptions, in the report). */
export interface ProfileParams {
  /** P(a card) for a lemma d = 1, 2, 3+ bands above L; [3] for a lemma off the list. */
  cardChance: readonly [number, number, number, number];
  /** Stability S, log-uniform in days. */
  stability: readonly [number, number];
  /** Days since the last review = S × u, u uniform in [0, overdue]. R(S) = 0.9 by definition. */
  overdue: number;
}

export const PROFILE_PARAMS: ProfileParams = {
  cardChance: [0.5, 0.2, 0.05, 0.02],
  stability: [1, 180],
  overdue: 4,
};

/**
 * The recall of a synthetic learner: a lemma at or below L is not asked (C5b counts it known by
 * level); above L the learner has a card with `cardChance`, of random S and elapsed time, and R
 * follows FSRS. Deterministic by (seed, lemma).
 */
export function syntheticRecall(
  ctx: TaskTextContext,
  level: Cefr,
  seed: string,
  p: ProfileParams = PROFILE_PARAMS,
): RecallOf {
  const band = bandOfCefr(level);
  const memo = new Map<string, number | undefined>();
  return (lemma) => {
    if (memo.has(lemma)) return memo.get(lemma);
    const b = bandOfLemma(ctx.lexicon, lemma);
    let r: number | undefined;
    if (b > band) {
      const rng = seededRng(`${seed}|${lemma}`);
      const chance = b === 7 ? p.cardChance[3] : p.cardChance[Math.min(b - band, 3) - 1]!;
      if (rng() < chance) {
        const [lo, hi] = p.stability;
        const s = Math.exp(Math.log(lo) + rng() * (Math.log(hi) - Math.log(lo)));
        const t = s * rng() * p.overdue;
        r = retrievability(t, s, DEFAULT_SCHEDULER_PARAMS.w);
      }
    }
    memo.set(lemma, r);
    return r;
  };
}

type Variant = Pick<GapTask, 'id' | 'lemma' | 'sentence' | 'answer' | 'distractors'>;

/** The variants of each lemma that pickTask may serve (not retired, distractors fit). */
export function usableByLemma(
  pool: readonly GapTask[],
  retired: ReadonlySet<string>,
  ctx: TaskTextContext,
): Map<string, GapTask[]> {
  const m = new Map<string, GapTask[]>();
  for (const t of pool) {
    if (retired.has(t.id) || !distractorsFit(t, ctx.lexicon)) continue;
    const k = `${t.cefr}|${baseNormalize(t.lemma, 'en')}`;
    m.set(k, [...(m.get(k) ?? []), t]);
  }
  return m;
}

export interface ProfileRow {
  level: Cefr;
  profiles: number;
  /** Words of the level with ≥ 2 usable variants. */
  words: number;
  /** P(a random variant has a lower C5b than pickTask's), over words and profiles. */
  beatsRandom: number;
  /** Mean of C5b(pick) − E[C5b(random variant)]. */
  meanGain: number;
  /** The same, over the (word, profile) pairs with a gain > 0. */
  meanGainWhenAny: number | null;
  /** Share of (word, profile) pairs where the profile's cards change the best set. */
  profileMatters: number;
  /** Mean C5b of pickTask's and of a random variant. */
  c5bPick: number;
  c5bRandom: number;
}

const sameSet = (a: readonly number[], b: readonly number[]) =>
  a.length === b.length && a.every((x, i) => x === b[i]);

/** The offline C5b comparison for one level. */
export function profileStudy(
  byLemma: ReadonlyMap<string, readonly Variant[]>,
  level: Cefr,
  ctx: TaskTextContext,
  opts: { profiles: number; seed: string; theta?: number; params?: ProfileParams },
): ProfileRow {
  const theta = opts.theta ?? TASK_PARAMS.theta;
  const words = [...byLemma.entries()]
    .filter(([k, v]) => k.startsWith(`${level}|`) && v.length >= 2)
    .sort(([a], [b]) => a.localeCompare(b));
  const lemmasOf = new Map(words.map(([k, v]) => [k, v.map((t) => contextLemmas(t, ctx).lemmas)]));
  const none: RecallOf = () => undefined;
  const beats: number[] = [];
  const gains: number[] = [];
  const matters: number[] = [];
  const picks: number[] = [];
  const randoms: number[] = [];
  for (let p = 0; p < opts.profiles; p++) {
    const recall = syntheticRecall(ctx, level, `${opts.seed}|${level}|p${p}`, opts.params);
    for (const [k, variants] of words) {
      const ls = lemmasOf.get(k)!;
      const c5b = ls.map((l) => personalAccessibility(l, recall, level, theta));
      const bare = ls.map((l) => personalAccessibility(l, none, level, theta));
      const picked = pickTask(
        variants,
        recall,
        level,
        theta,
        seededRng(`${opts.seed}|${k}|${p}`),
        ctx,
      );
      if (!picked) continue;
      const best = picked.c5b;
      const rand = mean(c5b)!;
      beats.push(c5b.filter((c) => c < best - 1e-9).length / c5b.length);
      gains.push(best - rand);
      picks.push(best);
      randoms.push(rand);
      const top = (xs: number[]) => {
        const m = Math.max(...xs);
        return xs.flatMap((x, i) => (Math.abs(x - m) <= 1e-9 ? [i] : []));
      };
      matters.push(sameSet(top(c5b), top(bare)) ? 0 : 1);
    }
  }
  const positive = gains.filter((g) => g > 1e-9);
  return {
    level,
    profiles: opts.profiles,
    words: words.length,
    beatsRandom: mean(beats) ?? 0,
    meanGain: mean(gains) ?? 0,
    meanGainWhenAny: mean(positive),
    profileMatters: mean(matters) ?? 0,
    c5bPick: mean(picks) ?? 0,
    c5bRandom: mean(randoms) ?? 0,
  };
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

/** The experts' C5b sheet: up to `perLevel` words with exactly 3 usable variants a level. */
export function c5bItems(
  byLemma: ReadonlyMap<string, readonly GapTask[]>,
  levels: readonly Cefr[],
  perLevel: number,
  seed: string,
): C5bItem[] {
  const items: Omit<C5bItem, 'item'>[] = [];
  for (const level of levels) {
    const words = [...byLemma.entries()]
      .filter(([k, v]) => k.startsWith(`${level}|`) && v.length >= 3)
      .sort(([a], [b]) => a.localeCompare(b));
    for (const [k, v] of shuffle(words, `${seed}|c5b|${level}`).slice(0, perLevel)) {
      const three = shuffle(
        [...v].sort((a, b) => a.id.localeCompare(b.id)),
        `${seed}|c5b|${k}`,
      ).slice(0, 3);
      items.push({
        lemma: v[0]!.lemma,
        level,
        tasks: three.map((t) => t.id),
        sentences: three.map((t) => shownSentence(t.sentence, t.answer)),
      });
    }
  }
  return shuffle(items, `${seed}|c5b|order`).map((x, i) => ({
    item: `S${String(i + 1).padStart(3, '0')}`,
    ...x,
  }));
}

/**
 * pickTask's view of a C5b item for a learner of the item's level with no cards: the indexes
 * (0–2) of the best set and the one it serves with the seeded rng.
 */
export function pickOfItem(
  item: C5bItem,
  pool: ReadonlyMap<string, GapTask>,
  ctx: TaskTextContext,
  seed: string,
  theta = TASK_PARAMS.theta,
): { best: number[]; served: number } {
  const tasks = item.tasks.map((id) => pool.get(id)!);
  const none: RecallOf = () => undefined;
  const c5b = tasks.map((t) =>
    personalAccessibility(contextLemmas(t, ctx).lemmas, none, item.level, theta),
  );
  const m = Math.max(...c5b);
  const best = c5b.flatMap((x, i) => (Math.abs(x - m) <= 1e-9 ? [i] : []));
  const picked = pickTask(tasks, none, item.level, theta, seededRng(`${seed}|${item.item}`), ctx);
  return { best, served: picked ? tasks.indexOf(picked.task) : best[0]! };
}
