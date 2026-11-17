// Builds the reading library (texts, manifest) into apps/web/public/reading/ with the validator
// at the repository root. A text that fails its level check stops the build. Runs before `build`
// and `dev`; run it by hand after editing a text while dev is running.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const run = spawnSync('pnpm', ['run', 'reading:validate'], {
  cwd: root,
  stdio: ['ignore', 'pipe', 'inherit'],
  shell: true,
  encoding: 'utf8',
});
const lines = (run.stdout ?? '').trim().split('\n');
// Only the summary lines; the per-text table is for `pnpm reading:validate` itself.
for (const line of lines) if (run.status !== 0 || /^reading: /.test(line)) console.log(line);
process.exit(run.status ?? 1);
