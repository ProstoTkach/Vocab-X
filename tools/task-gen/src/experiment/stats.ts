// T6: the statistics of the report. Pure functions.

/** Wilson score interval of k successes in n at 95% (z = 1.96); [0, 1] for n = 0. */
export function wilson(k: number, n: number, z = 1.96): [number, number] {
  if (n === 0) return [0, 1];
  const p = k / n;
  const d = 1 + (z * z) / n;
  const c = p + (z * z) / (2 * n);
  const h = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return [Math.max(0, (c - h) / d), Math.min(1, (c + h) / d)];
}

/**
 * Cohen's κ of two raters over the same items: (p_o − p_e)/(1 − p_e). Null with no items; 1 when
 * both raters used one and the same category everywhere (p_e = 1).
 */
export function cohenKappa<T>(a: readonly T[], b: readonly T[]): number | null {
  if (a.length !== b.length) throw new RangeError('κ needs the same items from both raters');
  const n = a.length;
  if (!n) return null;
  const cats = new Set([...a, ...b]);
  let agree = 0;
  for (let i = 0; i < n; i++) if (a[i] === b[i]) agree++;
  const po = agree / n;
  let pe = 0;
  for (const c of cats)
    pe += (a.filter((x) => x === c).length / n) * (b.filter((x) => x === c).length / n);
  return pe >= 1 - 1e-12 ? (po >= 1 - 1e-12 ? 1 : 0) : (po - pe) / (1 - pe);
}

/** Landis & Koch's words for a κ. */
export function kappaWord(k: number | null): string {
  if (k === null) return '—';
  if (k < 0) return 'poor';
  if (k <= 0.2) return 'slight';
  if (k <= 0.4) return 'fair';
  if (k <= 0.6) return 'moderate';
  if (k <= 0.8) return 'substantial';
  return 'almost perfect';
}

/** A detector of bad items against the gold label: positive = "flagged as bad". */
export interface Confusion {
  /** Bad and flagged. */
  tp: number;
  /** Good but flagged. */
  fp: number;
  /** Bad, not flagged. */
  fn: number;
  /** Good, not flagged. */
  tn: number;
}

export function confusion(items: readonly { bad: boolean; flagged: boolean }[]): Confusion {
  const c: Confusion = { tp: 0, fp: 0, fn: 0, tn: 0 };
  for (const i of items) {
    if (i.bad && i.flagged) c.tp++;
    else if (!i.bad && i.flagged) c.fp++;
    else if (i.bad) c.fn++;
    else c.tn++;
  }
  return c;
}

const ratio = (a: number, b: number) => (b ? a / b : null);

/** Precision and recall of the flag, F1, and the share of good ones among the passed. */
export function detection(c: Confusion) {
  const precision = ratio(c.tp, c.tp + c.fp);
  const recall = ratio(c.tp, c.tp + c.fn);
  const f1 =
    precision !== null && recall !== null && precision + recall > 0
      ? (2 * precision * recall) / (precision + recall)
      : null;
  return {
    precision,
    recall,
    f1,
    /** Of the items that passed (not flagged), the share that are good. */
    passedGood: ratio(c.tn, c.tn + c.fn),
    n: c.tp + c.fp + c.fn + c.tn,
  };
}

export const mean = (xs: readonly number[]) =>
  xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null;
