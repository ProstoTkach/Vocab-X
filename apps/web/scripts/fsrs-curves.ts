// Chains of intervals, S(n) and D(n) for the thesis (figures 4.1 and 4.4, table 4.1).
// Run: pnpm --filter @vocabx/web exec jiti scripts/fsrs-curves.ts [out.csv]
// The VocabX chains use the real scheduler (`review` from @vocabx/core), answers exactly on time,
// rng = 0.5 (no fuzz), as in PROJECT_CONTEXT.md 5.13; each chain is checked against the control
// numbers of 5.13. The baseline is plain FSRS-6 (default weights, no learning minutes, no
// streak bonus, no format levels), computed here from the reference formulas.
import { writeFileSync } from 'node:fs';
import {
  type CardState,
  DEFAULT_SCHEDULER_PARAMS,
  FSRS6_DEFAULT_W,
  QUIZ_SCHEDULER,
  type Grade,
  type SchedulerParams,
  intervalFor,
  retrievability,
  review,
} from '@vocabx/core';

const DAY = 86_400_000;
const W = FSRS6_DEFAULT_W;
const rng = () => 0.5;
const quiz = (gain: number): SchedulerParams => ({
  ...DEFAULT_SCHEDULER_PARAMS,
  maxLevel: QUIZ_SCHEDULER.maxLevel,
  k0: QUIZ_SCHEDULER.k0,
  successGain: gain,
});

interface Chain {
  name: string;
  rd: number;
  grades: Grade[];
  params?: SchedulerParams;
  /** Answer time as a multiple of the due interval (1 = on time). */
  timing?: number;
  /** Control numbers of 5.13: "10m" minutes, "4d" days, "max" the cap. */
  expect: string[];
}
const good = (n: number): Grade[] => Array<Grade>(n).fill(3);
const CHAINS: Chain[] = [
  {
    name: 'r=0.90, all Good',
    rd: 0.9,
    grades: good(13),
    expect: [
      '10m',
      '120m',
      '988m',
      '4d',
      '19d',
      '75d',
      '250d',
      '727d',
      '1889d',
      '4463d',
      '9734d',
      '19830d',
      'max',
    ],
  },
  {
    name: 'r=0.80, all Good',
    rd: 0.8,
    grades: good(8),
    expect: ['33m', '790m', '8d', '77d', '530d', '2800d', '11885d', 'max'],
  },
  {
    name: 'r=0.95, all Good',
    rd: 0.95,
    grades: good(10),
    expect: ['4m', '26m', '128m', '514m', '1d', '3d', '8d', '20d', '44d', '91d'],
  },
  {
    name: 'all Easy',
    rd: 0.9,
    grades: Array<Grade>(9).fill(4),
    expect: ['10m', '241m', '2d', '21d', '148d', '798d', '3443d', '12388d', 'max'],
  },
  {
    name: 'all Hard',
    rd: 0.9,
    grades: Array<Grade>(10).fill(2),
    expect: ['10m', '54m', '231m', '828m', '2d', '5d', '11d', '24d', '47d', '86d'],
  },
  {
    name: 'Again, then Good x7',
    rd: 0.9,
    grades: [1, ...good(7)],
    expect: ['10m', '67m', '345m', '1d', '5d', '27d', '128d', '527d'],
  },
  {
    name: 'Good x8, Again, Good x4',
    rd: 0.9,
    grades: [...good(8), 1, ...good(4)],
    expect: [
      '10m',
      '120m',
      '988m',
      '4d',
      '19d',
      '75d',
      '250d',
      '727d',
      '8d',
      '19d',
      '56d',
      '183d',
      '625d',
    ],
  },
  {
    name: 'test, choice (gain 0.35)',
    rd: 0.9,
    grades: good(10),
    params: quiz(0.35),
    expect: ['10m', '48m', '191m', '639m', '1d', '3d', '7d', '16d', '33d', '63d'],
  },
  {
    name: 'test/sentences, typing (gain 0.6)',
    rd: 0.9,
    grades: good(10),
    params: quiz(0.6),
    expect: ['10m', '76m', '432m', '1d', '4d', '14d', '39d', '100d', '234d', '504d'],
  },
  {
    name: 'early answers (x0.3)',
    rd: 0.9,
    grades: good(8),
    timing: 0.3,
    expect: ['10m', '120m', '985m', '4d', '10d', '22d', '46d', '91d'],
  },
  {
    name: 'late answers (x3)',
    rd: 0.9,
    grades: good(8),
    timing: 3,
    expect: ['10m', '227m', '2d', '20d', '134d', '694d', '2903d', '10184d'],
  },
];

const parse = (t: string) =>
  t === 'max' ? 36_500 : t.endsWith('m') ? parseInt(t, 10) / 1440 : parseInt(t, 10);
const show = (days: number) =>
  days < 1 ? `${Math.round(days * 1440)}m` : days >= 36_500 ? 'max' : `${Math.round(days)}d`;

interface Row {
  chain: string;
  n: number;
  grade: number;
  interval_days: number;
  S: number;
  D: number;
  R_before: string;
}
const rows: Row[] = [];
let failures = 0;

for (const c of CHAINS) {
  const p = c.params ?? DEFAULT_SCHEDULER_PARAMS;
  let card: CardState | null = null;
  let now = 0;
  const got: string[] = [];
  c.grades.forEach((g, i) => {
    const res = review(card, g, now, p, c.rd, rng);
    card = res.card;
    const days = res.intervalMs / DAY;
    got.push(show(days));
    rows.push({
      chain: c.name,
      n: i + 1,
      grade: g,
      interval_days: days,
      S: card.stability,
      D: card.difficulty,
      R_before: res.predicted === null ? '' : res.predicted.toFixed(4),
    });
    now += res.intervalMs * (c.timing ?? 1);
  });
  const ok =
    c.expect.length === got.length &&
    c.expect.every((e, i) => {
      const a = parse(e),
        b = parse(got[i]!);
      return Math.abs(a - b) <= Math.max(a, b) * 0.0015 + (a < 1 ? 1 / 1440 : 0.5);
    });
  if (!ok) failures++;
  console.log(
    `${ok ? 'OK  ' : 'DIFF'} ${c.name}\n  got:    ${got.join(', ')}${ok ? '' : `\n  expect: ${c.expect.join(', ')}`}`,
  );
}

// Baseline: plain FSRS-6, every answer on time, target retention 0.9, grade Good.
const d0 = (g: number) => Math.min(10, Math.max(1, W[4]! - Math.exp(W[5]! * (g - 1)) + 1));
const nextD = (d: number, g: number) =>
  Math.min(10, Math.max(1, W[7]! * d0(4) + (1 - W[7]!) * (d - W[6]! * (g - 3) * ((10 - d) / 9))));
let s = W[2]!; // first Good: S = w2
let d = d0(3);
for (let n = 1; n <= 10; n++) {
  const interval = Math.max(1, Math.min(36_500, Math.round(intervalFor(0.9, s, W))));
  rows.push({
    chain: 'baseline FSRS-6 (Good, r=0.9)',
    n,
    grade: 3,
    interval_days: interval,
    S: s,
    D: d,
    R_before: '',
  });
  const r = retrievability(interval, s, W);
  // The stability uses D before this answer; then D moves (for Good only the mean reversion).
  s = s * (1 + Math.exp(W[8]!) * (11 - d) * Math.pow(s, -W[9]!) * (Math.exp(W[10]! * (1 - r)) - 1));
  d = nextD(d, 3);
}
console.log(
  'baseline intervals:',
  rows
    .filter((r) => r.chain.startsWith('baseline'))
    .map((r) => r.interval_days)
    .join(', '),
);
console.log(failures ? `${failures} chain(s) differ from 5.13` : 'all chains match 5.13');

const out = process.argv[2];
if (out) {
  const head = 'chain,n,grade,interval_days,S,D,R_before';
  writeFileSync(
    out,
    [
      head,
      ...rows.map((r) =>
        [
          `"${r.chain}"`,
          r.n,
          r.grade,
          r.interval_days.toFixed(5),
          r.S.toFixed(5),
          r.D.toFixed(4),
          r.R_before,
        ].join(','),
      ),
    ].join('\n'),
  );
  console.log(`written ${out}`);
}
process.exit(failures ? 2 : 0);
