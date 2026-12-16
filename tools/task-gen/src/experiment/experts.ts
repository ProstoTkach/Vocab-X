// T6: the experts' sheets. Two CSV files, one copy per expert: the tasks (one per combination,
// its first attempt) and the C5b choices (the easiest of a word's three sentences). The experts
// see neither the pipeline's verdicts nor the lemma's level of the card; the item numbers map back
// through the `*.items.json` files written next to the CSV.
import { CEFR_LEVELS, type Cefr, GAP, fillGap, seededRng } from '@vocabx/core';
import type { AttemptRecord, ComboResult } from './run';
import { levelQuotas } from './sample';

export const VERDICTS = ['fits', 'ambiguous', 'wrong'] as const;
export type Verdict = (typeof VERDICTS)[number];

export interface TaskItem {
  item: string;
  combo: string;
  /** The attempt (1-based) of the combination the task is from; missing: the first. */
  attempt?: number;
  level: Cefr;
  sentence: string;
  options: Record<'A' | 'B' | 'C' | 'D', string>;
  key: 'A' | 'B' | 'C' | 'D';
}

export interface TaskRating {
  item: string;
  verdict: Verdict;
  levelOk: boolean;
  grammarOk: boolean;
  comment?: string;
}

export interface C5bItem {
  item: string;
  lemma: string;
  level: Cefr;
  /** Task ids in the order shown as sentences 1–3. */
  tasks: string[];
  sentences: string[];
}

export interface C5bRating {
  item: string;
  /** 1–3. */
  easiest: number;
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

const pad = (n: number) => String(n).padStart(3, '0');

type Written = NonNullable<AttemptRecord['task']>;

/** An item for the sheet: the options in a seeded order of their own. */
function toItem(r: ComboResult, attempt: number, t: Written, item: string, seed: string): TaskItem {
  const order = shuffle([t.answer, ...t.distractors], `${seed}|${r.key}|${attempt}|options`);
  const options = { A: order[0]!, B: order[1]!, C: order[2]!, D: order[3]! };
  const key = (['A', 'B', 'C', 'D'] as const).find((l) => options[l] === t.answer)!;
  return { item, combo: r.key, attempt, level: r.level, sentence: t.sentence, options, key };
}

/** One item per combination whose first attempt wrote a task, in a shuffled order. */
export function taskItems(results: readonly ComboResult[], seed: string): TaskItem[] {
  const rated = results.filter((r) => r.attempts[0]?.task);
  return shuffle(rated, `${seed}|experts`).map((r, i) =>
    toItem(r, r.attempts[0]!.attempt, r.attempts[0]!.task!, `T${pad(i + 1)}`, seed),
  );
}

/** The attempt of a combination an item is from (the first when the item names none). */
export const attemptOf = (r: ComboResult | undefined, item: Pick<TaskItem, 'attempt'>) =>
  r?.attempts.find((a) => a.attempt === (item.attempt ?? 1)) ?? r?.attempts[0];

/**
 * The sheet from the generation logs: about `size` tasks, equal shares of the levels as far as
 * they reach, in each level about half accepted and half rejected. A rejected task must have
 * reached the judge (so that C4 has a verdict to compare with the experts). One attempt a
 * combination, a lemma once while other lemmas are left.
 */
export function logTaskItems(
  results: readonly ComboResult[],
  seed: string,
  size: number,
): TaskItem[] {
  type Cand = { r: ComboResult; a: AttemptRecord };
  const pool = {
    acc: new Map<Cefr, Cand[]>(CEFR_LEVELS.map((l) => [l, []])),
    rej: new Map<Cefr, Cand[]>(CEFR_LEVELS.map((l) => [l, []])),
  };
  for (const r of shuffle(results, `${seed}|logs`)) {
    const accepted = r.attempts.find((a) => a.accepted && a.task);
    if (accepted) pool.acc.get(r.level)!.push({ r, a: accepted });
    const rejected = shuffle(
      r.attempts.filter((a) => !a.accepted && a.task && (a.judge ?? a.probe?.judge)),
      `${seed}|${r.key}|rejected`,
    )[0];
    if (rejected) pool.rej.get(r.level)!.push({ r, a: rejected });
  }
  // A combination in both lists counts for either, so the capacity is the number of combinations.
  const both = Object.fromEntries(
    CEFR_LEVELS.map((l) => [
      l,
      new Set([...pool.acc.get(l)!, ...pool.rej.get(l)!].map((c) => c.r.key)).size,
    ]),
  ) as Record<Cefr, number>;
  const quota = levelQuotas(both, size);
  const chosen: { c: Cand; level: Cefr }[] = [];
  const takenKey = new Set<string>();
  const takenLemma = new Set<string>();
  const take = (list: readonly Cand[], n: number, level: Cefr) => {
    let got = 0;
    for (const pass of [0, 1])
      for (const c of list) {
        if (got >= n) return got;
        if (takenKey.has(c.r.key) || (pass === 0 && takenLemma.has(`${level}|${c.r.lemma}`)))
          continue;
        takenKey.add(c.r.key);
        takenLemma.add(`${level}|${c.r.lemma}`);
        chosen.push({ c, level });
        got++;
      }
    return got;
  };
  // Rejected tasks that reached the judge are scarce at the top levels. Each level starts with half
  // of its share, and what the scarce levels lack is taken from the levels that have more, so that
  // the whole sheet is about half rejected while every level keeps its share.
  const rejQuota = Object.fromEntries(
    CEFR_LEVELS.map((l) => [l, Math.min(pool.rej.get(l)!.length, Math.floor(quota[l] / 2))]),
  ) as Record<Cefr, number>;
  let lack =
    Math.round(CEFR_LEVELS.reduce((n, l) => n + quota[l], 0) / 2) -
    CEFR_LEVELS.reduce((n, l) => n + rejQuota[l], 0);
  for (let more = true; lack > 0 && more;) {
    more = false;
    for (const l of CEFR_LEVELS)
      if (lack > 0 && rejQuota[l] < Math.min(pool.rej.get(l)!.length, quota[l])) {
        rejQuota[l]++;
        lack--;
        more = true;
      }
  }
  for (const level of CEFR_LEVELS) {
    const q = quota[level];
    const gotRej = take(pool.rej.get(level)!, rejQuota[level], level);
    const gotAcc = take(pool.acc.get(level)!, q - gotRej, level);
    // The accepted ones were short: the rejected fill the level.
    if (gotRej + gotAcc < q) take(pool.rej.get(level)!, q - gotRej - gotAcc, level);
  }
  return shuffle(chosen, `${seed}|experts|logs`).map(({ c }, i) =>
    toItem(c.r, c.a.attempt, c.a.task!, `T${pad(i + 1)}`, seed),
  );
}

const cell = (s: string) => (/[",;\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
const row = (cells: readonly string[]) => cells.map(cell).join(',');
/** UTF-8 with a BOM, so that Excel reads the letters right. */
const BOM = String.fromCharCode(0xfeff);

export const TASK_COLUMNS = [
  'item',
  'level',
  'sentence',
  'A',
  'B',
  'C',
  'D',
  'key',
  'verdict',
  'level_ok',
  'grammar_ok',
  'comment',
] as const;

export function tasksCsv(items: readonly TaskItem[]): string {
  const lines = [row(TASK_COLUMNS)];
  for (const t of items)
    lines.push(
      row([
        t.item,
        t.level,
        t.sentence,
        t.options.A,
        t.options.B,
        t.options.C,
        t.options.D,
        t.key,
        '',
        '',
        '',
        '',
      ]),
    );
  return BOM + lines.join('\r\n') + '\r\n';
}

export const C5B_COLUMNS = [
  'item',
  'level',
  'word',
  'sentence_1',
  'sentence_2',
  'sentence_3',
  'easiest',
  'comment',
] as const;

export function c5bCsv(items: readonly C5bItem[]): string {
  const lines = [row(C5B_COLUMNS)];
  for (const c of items) lines.push(row([c.item, c.level, c.lemma, ...c.sentences, '', '']));
  return BOM + lines.join('\r\n') + '\r\n';
}

/** A CSV with "," or ";" (Excel in a Ukrainian locale saves ";"), quotes as in RFC 4180. */
export function parseCsv(text: string): string[][] {
  const body = text.startsWith(BOM) ? text.slice(BOM.length) : text;
  const firstLine = body.split(/\r?\n/, 1)[0] ?? '';
  const sep =
    (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ';' : ',';
  const rows: string[][] = [];
  let cur: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i]!;
    if (quoted) {
      if (ch === '"' && body[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) {
      cur.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && body[i + 1] === '\n') i++;
      cur.push(field);
      if (cur.some((c) => c.trim())) rows.push(cur);
      cur = [];
      field = '';
    } else field += ch;
  }
  cur.push(field);
  if (cur.some((c) => c.trim())) rows.push(cur);
  return rows;
}

const YES = new Set(['yes', 'y', '1', 'true', 'так', 'т', 'да', '+']);
const NO = new Set(['no', 'n', '0', 'false', 'ні', 'н', 'нет', '-']);
const VERDICT_WORDS: Record<string, Verdict> = {
  fits: 'fits',
  fit: 'fits',
  ok: 'fits',
  '1': 'fits',
  підходить: 'fits',
  ambiguous: 'ambiguous',
  amb: 'ambiguous',
  '2': 'ambiguous',
  двозначне: 'ambiguous',
  двозначно: 'ambiguous',
  wrong: 'wrong',
  '3': 'wrong',
  неправильне: 'wrong',
  неправильно: 'wrong',
};

export interface Parsed<T> {
  ratings: T[];
  /** Problems by line ("line 12: verdict 'maybe'"); an import with any is refused. */
  errors: string[];
  /** Items of the sheet left blank. */
  blank: string[];
}

function columns(rows: string[][], wanted: readonly string[]) {
  const head = (rows[0] ?? []).map((h) => h.trim().toLowerCase());
  const at = Object.fromEntries(wanted.map((w) => [w, head.indexOf(w)]));
  const missing = wanted.filter((w) => at[w]! < 0);
  return { at, missing };
}

/** An expert's filled tasks sheet, checked against the items given out. */
export function parseTaskRatings(text: string, items: readonly TaskItem[]): Parsed<TaskRating> {
  const rows = parseCsv(text);
  const { at, missing } = columns(rows, ['item', 'verdict', 'level_ok', 'grammar_ok', 'comment']);
  const known = new Set(items.map((i) => i.item));
  const out: Parsed<TaskRating> = { ratings: [], errors: [], blank: [] };
  if (missing.filter((m) => m !== 'comment').length) {
    out.errors.push(`columns missing: ${missing.join(', ')}`);
    return out;
  }
  const seen = new Set<string>();
  rows.slice(1).forEach((r, i) => {
    const line = i + 2;
    const get = (c: string) => (at[c]! >= 0 ? (r[at[c]!] ?? '').trim() : '');
    const item = get('item');
    if (!known.has(item)) return void out.errors.push(`line ${line}: unknown item '${item}'`);
    if (seen.has(item)) return void out.errors.push(`line ${line}: item ${item} twice`);
    seen.add(item);
    const v = get('verdict').toLowerCase();
    const lv = get('level_ok').toLowerCase();
    const gr = get('grammar_ok').toLowerCase();
    if (!v && !lv && !gr) return void out.blank.push(item);
    const verdict = VERDICT_WORDS[v];
    if (!verdict) out.errors.push(`line ${line}: verdict '${v}' (fits / ambiguous / wrong)`);
    const yn = (s: string, name: string) => {
      if (YES.has(s)) return true;
      if (NO.has(s)) return false;
      out.errors.push(`line ${line}: ${name} '${s}' (yes / no)`);
      return false;
    };
    const levelOk = yn(lv, 'level_ok');
    const grammarOk = yn(gr, 'grammar_ok');
    const comment = get('comment');
    if (verdict)
      out.ratings.push({ item, verdict, levelOk, grammarOk, ...(comment ? { comment } : {}) });
  });
  for (const i of items) if (!seen.has(i.item)) out.blank.push(i.item);
  return out;
}

/** An expert's filled C5b sheet. */
export function parseC5bRatings(text: string, items: readonly C5bItem[]): Parsed<C5bRating> {
  const rows = parseCsv(text);
  const { at, missing } = columns(rows, ['item', 'easiest']);
  const known = new Set(items.map((i) => i.item));
  const out: Parsed<C5bRating> = { ratings: [], errors: [], blank: [] };
  if (missing.length) {
    out.errors.push(`columns missing: ${missing.join(', ')}`);
    return out;
  }
  const seen = new Set<string>();
  rows.slice(1).forEach((r, i) => {
    const line = i + 2;
    const item = (r[at.item!] ?? '').trim();
    if (!known.has(item)) return void out.errors.push(`line ${line}: unknown item '${item}'`);
    if (seen.has(item)) return void out.errors.push(`line ${line}: item ${item} twice`);
    seen.add(item);
    const e = (r[at.easiest!] ?? '').trim();
    if (!e) return void out.blank.push(item);
    const n = Number(e);
    if (![1, 2, 3].includes(n))
      return void out.errors.push(`line ${line}: easiest '${e}' (1, 2 or 3)`);
    out.ratings.push({ item, easiest: n });
  });
  for (const i of items) if (!seen.has(i.item)) out.blank.push(i.item);
  return out;
}

/**
 * An expert's sheet as JSON (an array of rows with the column names of the CSV) turned into the
 * CSV text, so that both formats go through the same checks. Values may be strings, numbers or
 * booleans; null / missing is an empty cell. Anything else is a problem of that row.
 */
export function jsonSheetToCsv(
  text: string,
  columnNames: readonly string[],
): { csv: string; errors: string[] } {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (e) {
    return { csv: '', errors: [`not JSON: ${(e as Error).message}`] };
  }
  if (!Array.isArray(data)) return { csv: '', errors: ['JSON must be an array of rows'] };
  const errors: string[] = [];
  const lines = [row(columnNames)];
  data.forEach((r: unknown, i) => {
    const line = i + 2;
    if (typeof r !== 'object' || r === null || Array.isArray(r))
      return void errors.push(`line ${line}: a row must be an object`);
    const o = r as Record<string, unknown>;
    lines.push(
      row(
        columnNames.map((c) => {
          const v = o[c];
          if (v === undefined || v === null) return '';
          if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean')
            return String(v);
          errors.push(`line ${line}: ${c} has a value that is not text, number or true/false`);
          return '';
        }),
      ),
    );
  });
  return { csv: lines.join('\r\n') + '\r\n', errors };
}

/** The filled tasks sheet as JSON: same checks as the CSV, "line" is the position in the array + 1. */
export function parseTaskRatingsJson(text: string, items: readonly TaskItem[]): Parsed<TaskRating> {
  const { csv, errors } = jsonSheetToCsv(text, [
    'item',
    'verdict',
    'level_ok',
    'grammar_ok',
    'comment',
  ]);
  if (errors.length) return { ratings: [], errors, blank: [] };
  return parseTaskRatings(csv, items);
}

/** The filled C5b sheet as JSON. */
export function parseC5bRatingsJson(text: string, items: readonly C5bItem[]): Parsed<C5bRating> {
  const { csv, errors } = jsonSheetToCsv(text, ['item', 'easiest']);
  if (errors.length) return { ratings: [], errors, blank: [] };
  return parseC5bRatings(csv, items);
}

/** A sentence as the experts read it in the C5b sheet: the word in place, in capitals. */
export const shownSentence = (sentence: string, answer: string) =>
  sentence.includes(GAP) ? fillGap(sentence, answer.toUpperCase()) : sentence;
