// The behavioural validation of the generated tasks (docs/LLM_TASKS_PLAN.md, T5):
// pnpm tasks:stats [--dry-run]. Reads the tab "Завдання" of the analytics spreadsheet (five sums
// per task, folded by the nightly /api/cleanup), computes the item statistics and writes
// packages/content/src/tasks/retired.json and docs/TASKS_STATS.md. The sheet is only read; the
// database is not touched. `--dry-run` prints the summary and writes nothing.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { GapTask } from '@vocabx/core';
import { kyivDay } from '../src/lib/analytics-store';
import { readTaskSums } from '../src/lib/analytics-tasks';
import { sheetsConfigFromEnv } from '../src/lib/google-sheets';
import { taskStatsReport } from '../src/lib/tasks/stats-report';

process.loadEnvFile('.env');

const root = fileURLToPath(new URL('../../../', import.meta.url));
const tasksDir = join(root, 'packages/content/src/tasks');
const retiredFile = join(tasksDir, 'retired.json');
const reportFile = join(root, 'docs/TASKS_STATS.md');
const dry = process.argv.includes('--dry-run');

const sheets = sheetsConfigFromEnv(process.env, 'GOOGLE_SPREADSHEET_ANALYTICS_ID');
if (!sheets) {
  console.error('The analytics spreadsheet is not set up (GOOGLE_* in apps/web/.env).');
  process.exit(1);
}
const readJson = <T>(file: string) => JSON.parse(readFileSync(file, 'utf8')) as T;
const pool = readdirSync(tasksDir, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .flatMap((d) =>
    readdirSync(join(tasksDir, d.name))
      .filter((f) => f.endsWith('.json'))
      .flatMap((f) => readJson<GapTask[]>(join(tasksDir, d.name, f))),
  );
const sums = await readTaskSums(sheets);
const report = taskStatsReport(
  sums,
  pool,
  readJson<string[]>(retiredFile),
  kyivDay(new Date().getTime()),
);
const answers = report.rows.reduce((n, r) => n + r.stats.n, 0);
console.log(
  `tasks:stats: ${report.rows.length} tasks with answers (${answers} answers), pool ${pool.length}; ` +
    `retired ${report.retired.length} (+${report.newlyRetired.length})`,
);
if (dry) process.exit(0);
writeFileSync(retiredFile, JSON.stringify(report.retired, null, 2) + '\n');
writeFileSync(reportFile, report.markdown);
console.log(`written: ${retiredFile}, ${reportFile}`);
