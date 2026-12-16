// How much smaller the review-log codec (packages/data/src/local/log-codec.ts) makes the data.
// Run: pnpm --filter @vocabx/web codec:size   (or `pnpm codec:size` from the root).
// Synthetic answers with a fixed seed: real word ids, real scheduler (submitReview), so grades,
// formats, retention and xp come from the same code the app runs. Not real users' data.
import { deepStrictEqual } from 'node:assert/strict';
import { brotliCompressSync, gzipSync } from 'node:zlib';
import { DECK_FILES, builtinWordId } from '../../../packages/content/src/decks';
import {
  ALL_FORMATS,
  DEFAULT_SCHEDULER_PARAMS,
  DEFAULT_SETTINGS,
  manualClock,
  seededRng,
  submitReview,
  type CardProgress,
  type Grade,
  type Id,
  type ReviewEvent,
  type ReviewRepos,
  type Rng,
} from '@vocabx/core';
import {
  packEvent,
  unpackEvent,
  type PackedEvent,
} from '../../../packages/data/src/local/log-codec';
import { LocalStorageRepo } from '../../../packages/data/src/local/local-storage-repo';
import { KEY_PREFIX } from '../../../packages/data/src/local/store';
import { MemoryStorage } from '../../../packages/data/src/storage';

const SEED = 20261118;
const SIZES = [100, 1_000, 10_000, 100_000];
/** The real-storage check goes through the repo (rewrites the whole log per answer): keep it small. */
const REPO_MAX = 10_000;
const DAY = 86_400_000;
const START = Date.UTC(2026, 10, 1, 8);
/** Answers a day (the metrics doc: a session is ~20 answers). */
const PER_DAY = 50;

const WORD_IDS: Id[] = [
  ...new Set(
    DECK_FILES.flatMap((d) => d.words.map((w) => builtinWordId(d.lang, w.lemma ?? w.term))),
  ),
];

/** Grade mix of a learner who mostly knows the word: 1 again, 2 hard, 3 good, 4 easy. */
const GRADES: [Grade, number][] = [
  [1, 0.1],
  [2, 0.15],
  [3, 0.6],
  [4, 0.15],
];

function pickGrade(rng: Rng): Grade {
  let r = rng();
  for (const [g, w] of GRADES) if ((r -= w) < 0) return g;
  return 3;
}

/** A v4-looking id from the seeded Rng (the app uses crypto.randomUUID: same length and charset). */
function uuid(rng: Rng): string {
  const hex = (n: number) =>
    Array.from({ length: n }, () => Math.floor(rng() * 16).toString(16)).join('');
  return `${hex(8)}-${hex(4)}-4${hex(3)}-${(8 + Math.floor(rng() * 4)).toString(16)}${hex(3)}-${hex(12)}`;
}

async function generate(n: number): Promise<ReviewEvent[]> {
  const rng = seededRng(SEED);
  const clock = manualClock(START);
  const cards = new Map<Id, CardProgress>();
  const events: ReviewEvent[] = [];
  const perDay = new Map<string, number>();
  const repos = {
    progress: {
      listDue: async (_lang: string, now: number) =>
        [...cards.values()].filter((c) => c.dueAt <= now),
      save: async (p: CardProgress) => void cards.set(p.wordId, p),
    },
    reviewLog: {
      dailyStats: async (day: string) => [
        { date: day, reviews: perDay.get(day) ?? 0, newCards: 0, correct: 0, xp: 0 },
      ],
      append: async (e: ReviewEvent) => void events.push(e),
    },
  } as unknown as ReviewRepos;
  for (let i = 0; i < n; i++) {
    clock.set(START + Math.floor(i / PER_DAY) * DAY + (i % PER_DAY) * 20_000);
    const now = clock.now();
    const today = new Date(now).toISOString().slice(0, 10);
    // New words come in while the learner has few; later mostly repeats of started ones.
    const started = [...cards.keys()];
    const wordId =
      started.length < 300 || rng() < 0.15
        ? WORD_IDS[Math.floor(rng() * WORD_IDS.length)]!
        : started[Math.floor(rng() * started.length)]!;
    await submitReview(repos, {
      word: { id: wordId, lang: 'en' },
      progress: cards.get(wordId) ?? null,
      grade: pickGrade(rng),
      format: ALL_FORMATS[Math.floor(rng() * ALL_FORMATS.length)]!,
      responseMs: 800 + Math.floor(rng() * rng() * 9000),
      now,
      today,
      settings: DEFAULT_SETTINGS.study,
      params: DEFAULT_SCHEDULER_PARAMS,
      newId: () => uuid(rng),
      mixed: rng() < 0.1,
    });
    perDay.set(today, (perDay.get(today) ?? 0) + 1);
  }
  return events;
}

const bytes = (s: string) => Buffer.byteLength(s, 'utf8');
const gz = (s: string) => gzipSync(s).length;
const br = (s: string) => brotliCompressSync(s).length;
const ratio = (a: number, b: number) => (a / b).toFixed(2);
const fmt = (n: number) => n.toLocaleString('en-US').replace(/,/g, ' ');

async function realKeyChars(events: ReviewEvent[]): Promise<number> {
  const storage = new MemoryStorage();
  const repo = new LocalStorageRepo(storage, { maxLogEvents: events.length + 1 });
  for (const e of events) await repo.reviewLog.append(e);
  const key = `${KEY_PREFIX}log`;
  return key.length + (storage.getItem(key)?.length ?? 0);
}

const rows: string[][] = [];
const extra: string[][] = [];
for (const n of SIZES) {
  const events = await generate(n);
  const packed = events.map(packEvent);
  // Round trip: unpack(pack(e)) must equal e, or the numbers mean nothing.
  const back = packed.map((p) => unpackEvent(JSON.parse(JSON.stringify(p)) as PackedEvent));
  // Structural equality (unpack builds the fields in another order than submitReview).
  deepStrictEqual(back, events);

  const objs = JSON.stringify(events);
  const tups = JSON.stringify(packed);
  rows.push([
    fmt(n),
    fmt(bytes(objs)),
    fmt(bytes(tups)),
    ratio(bytes(objs), bytes(tups)),
    fmt(gz(objs)),
    fmt(gz(tups)),
    ratio(gz(objs), gz(tups)),
  ]);
  extra.push([
    fmt(n),
    fmt(br(objs)),
    fmt(br(tups)),
    ratio(br(objs), br(tups)),
    ratio(bytes(tups), gz(tups)),
    fmt(bytes(tups) * 2),
    n <= REPO_MAX ? fmt(await realKeyChars(events)) : '—',
    n <= REPO_MAX ? fmt(`${KEY_PREFIX}log`.length + tups.length) : '—',
  ]);
}

const table = (head: string[], body: string[][]) =>
  [head, ...body].map((r) => `| ${r.join(' | ')} |`).join('\n');

console.log(`seed ${SEED}, ${WORD_IDS.length} built-in word ids, round trip OK for all sizes\n`);
console.log(
  table(
    [
      'N',
      'objects, B',
      'tuples, B',
      'gain, x',
      'gzip objects',
      'gzip tuples',
      'gain after gzip, x',
    ],
    rows,
  ),
);
console.log(
  '\n' +
    table(
      [
        'N',
        'brotli objects',
        'brotli tuples',
        'gain after brotli, x',
        'tuples / gzip tuples, x',
        'tuples in localStorage, B (2 B/char)',
        'real key, chars',
        'key + tuples JSON, chars',
      ],
      extra,
    ),
);
