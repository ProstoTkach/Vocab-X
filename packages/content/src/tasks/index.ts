// The pool of generated gap tasks (docs/LLM_TASKS_PLAN.md). Every level is a separate chunk,
// loaded on demand: none of it is part of the main bundle.
import type { Cefr, GapTask, LangCode } from '@vocabx/core';

const LOADERS: Partial<Record<LangCode, Record<Cefr, () => Promise<unknown>>>> = {
  en: {
    A1: () => import('./en/A1.json'),
    A2: () => import('./en/A2.json'),
    B1: () => import('./en/B1.json'),
    B2: () => import('./en/B2.json'),
    C1: () => import('./en/C1.json'),
    C2: () => import('./en/C2.json'),
  },
};

const unwrap = <T>(m: unknown) => (m as { default: T }).default;

/** Tasks of one language and level, retired ones left out; empty for a language with no pool. */
export async function loadTasks(lang: LangCode, cefr: Cefr): Promise<GapTask[]> {
  const loader = LOADERS[lang]?.[cefr];
  if (!loader) return [];
  const [tasks, retired] = await Promise.all([
    loader().then((m) => unwrap<GapTask[]>(m)),
    import('./retired.json').then((m) => new Set(unwrap<string[]>(m))),
  ]);
  return tasks.filter((t) => !retired.has(t.id));
}
