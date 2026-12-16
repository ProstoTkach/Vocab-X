import { describe, expect, test } from 'vitest';
import type { AnalyticsEvent } from './analytics/schema';
import {
  foldAnswers,
  sumsFromRows,
  sumsToRows,
  taskAnswer,
  withoutTaskProps,
} from './analytics-tasks';

const event = (
  params: AnalyticsEvent['params'],
  over: Partial<AnalyticsEvent> = {},
): AnalyticsEvent => ({
  event_id: 'e',
  ts: 0,
  type: 'answer',
  anon_id: 'a',
  session_id: 's',
  internal: false,
  host: 'x.test',
  ui_lang: 'uk',
  device: 'mobile',
  days_since_first_visit: 0,
  game_mode: 'max',
  study_mode: 'mixed',
  params,
  ...over,
});

describe('task answers', () => {
  const p = { task_src: 'llm', task_id: 't1', r_pred: 0.85, correct: true, m: 4 };

  test('only answers with a task id, correct and r_pred count; internal ones never', () => {
    expect(taskAnswer(event(p))).toEqual({ id: 't1', correct: true, predicted: 0.85 });
    expect(taskAnswer(event({ ...p, task_id: '' }))).toBeNull();
    expect(taskAnswer(event({ task_src: 'card', correct: true, r_pred: 0.5 }))).toBeNull();
    expect(taskAnswer(event({ task_src: 'llm', task_id: 't1', correct: true }))).toBeNull();
    expect(taskAnswer(event(p, { internal: true }))).toBeNull();
    expect(taskAnswer(event(p, { type: 'undo' }))).toBeNull();
  });

  test('the five sums per task', () => {
    const sums = foldAnswers([
      event(p),
      event({ ...p, correct: false, r_pred: 0.5 }),
      event({ ...p, task_id: 't2' }),
      event({ task_src: 'card', correct: true }),
    ]);
    expect([...sums.keys()]).toEqual(['t1', 't2']);
    const t1 = sums.get('t1')!;
    expect(t1).toMatchObject({ n: 2, sx: 1 });
    expect(t1.sy).toBeCloseTo(1.35);
    expect(t1.syy).toBeCloseTo(0.85 ** 2 + 0.25);
    expect(t1.sxy).toBeCloseTo(0.85);
  });

  test('strips task_id and r_pred, keeps the rest; an event without them is the same object', () => {
    expect(withoutTaskProps(event(p)).params).toEqual({ task_src: 'llm', correct: true, m: 4 });
    const plain = event({ correct: true });
    expect(withoutTaskProps(plain)).toBe(plain);
  });
});

describe('the tab "Завдання"', () => {
  test('rows ↔ sums: sorted by id, empty ids skipped, repeated ones added up', () => {
    const sums = sumsFromRows([
      ['b', 1, 1, 0.5, 0.25, 0.5],
      ['', 9, 9, 9, 9, 9],
      ['a', 2, 1, 1, 0.5, 0.5],
      ['b', 1, 0, 'x', 0.25, 0],
    ]);
    expect(sumsToRows(sums)).toEqual([
      ['a', 2, 1, 1, 0.5, 0.5],
      ['b', 2, 1, 0.5, 0.5, 0.5],
    ]);
  });
});
