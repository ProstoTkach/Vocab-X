// The behaviour data of the generated gap tasks (docs/LLM_TASKS_PLAN.md, "Storage of the behaviour
// data"; T5). The nightly transfer folds the `answer` events that name a task into five running
// sums per task in the tab "Завдання" of the analytics table, and strips `task_id` and `r_pred`
// from the events before they go to Postgres: the database learns nothing new about tasks.
import { addAnswer, EMPTY_SUMS, mergeSums, type TaskSums } from '@vocabx/core';
import type { AnalyticsEvent } from './analytics/schema';
import { hasTab, readRows, replaceSheet, type SheetsConfig } from './google-sheets';

export const TASKS_SHEET = 'Завдання';

/** Columns of the tab: the task id and the five sums of `TaskSums`. */
export const TASK_SUM_COLUMNS = ['task_id', 'n', 'sx', 'sy', 'syy', 'sxy'] as const;

/** The parameters of `answer` that only the tab keeps. */
const TASK_PROPS = ['task_id', 'r_pred'] as const;

/**
 * The answer an event gives to a generated task, or null: not an `answer`, an internal one (the
 * owner's own tests), no `task_id`, or no `correct` / `r_pred` (a new card has no predicted R).
 */
export function taskAnswer(
  e: AnalyticsEvent,
): { id: string; correct: boolean; predicted: number } | null {
  if (e.type !== 'answer' || e.internal) return null;
  const { task_id: id, correct, r_pred: predicted } = e.params;
  if (typeof id !== 'string' || !id) return null;
  if (typeof correct !== 'boolean' || typeof predicted !== 'number') return null;
  return { id, correct, predicted };
}

/** The event as Postgres stores it: without `task_id` and `r_pred`. */
export function withoutTaskProps(e: AnalyticsEvent): AnalyticsEvent {
  if (!TASK_PROPS.some((k) => k in e.params)) return e;
  const { task_id: _id, r_pred: _r, ...params } = e.params;
  return { ...e, params };
}

/** The sums per task of a set of events. */
export function foldAnswers(events: readonly AnalyticsEvent[]): Map<string, TaskSums> {
  const sums = new Map<string, TaskSums>();
  for (const e of events) {
    const a = taskAnswer(e);
    if (!a) continue;
    const next = addAnswer(sums.get(a.id) ?? EMPTY_SUMS, a.correct, a.predicted);
    if (next.n > 0) sums.set(a.id, next);
  }
  return sums;
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** The sums of the tab's rows; a row without an id is skipped, a repeated id is added up. */
export function sumsFromRows(rows: readonly (readonly unknown[])[]): Map<string, TaskSums> {
  const sums = new Map<string, TaskSums>();
  for (const r of rows) {
    const id = typeof r[0] === 'string' ? r[0].trim() : '';
    if (!id) continue;
    const s = { n: num(r[1]), sx: num(r[2]), sy: num(r[3]), syy: num(r[4]), sxy: num(r[5]) };
    sums.set(id, mergeSums(sums.get(id) ?? EMPTY_SUMS, s));
  }
  return sums;
}

/** Rows of the tab, sorted by id so that a rewrite keeps the order. */
export function sumsToRows(sums: ReadonlyMap<string, TaskSums>): (string | number)[][] {
  return [...sums]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([id, s]) => [id, s.n, s.sx, s.sy, s.syy, s.sxy]);
}

/** All the sums of the tab; an absent tab has none (and is not made: reading never writes). */
export async function readTaskSums(c: SheetsConfig): Promise<Map<string, TaskSums>> {
  if (!(await hasTab(c, TASKS_SHEET))) return new Map();
  return sumsFromRows(await readRows(c, TASKS_SHEET));
}

/**
 * Adds a batch of sums to the tab, made if missing (read, merge, rewrite: ≈1 200 rows). Returns the
 * number of answers added. Nothing to add: the sheet is not touched.
 */
export async function addTaskSums(
  c: SheetsConfig,
  batch: ReadonlyMap<string, TaskSums>,
): Promise<number> {
  if (batch.size === 0) return 0;
  const sums = await readTaskSums(c);
  let added = 0;
  for (const [id, s] of batch) {
    sums.set(id, mergeSums(sums.get(id) ?? EMPTY_SUMS, s));
    added += s.n;
  }
  await replaceSheet(c, TASKS_SHEET, TASK_SUM_COLUMNS, sumsToRows(sums));
  return added;
}
