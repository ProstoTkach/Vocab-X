// tools/task-gen/.env.local: KEY=value lines. The values are API keys: never print or log them.
import { existsSync, readFileSync } from 'node:fs';

export function parseEnv(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (!m) continue;
    out[m[1]!] = m[2]!.replace(/^(['"])(.*)\1$/, '$2');
  }
  return out;
}

export const loadEnv = (file: string) =>
  existsSync(file) ? parseEnv(readFileSync(file, 'utf8')) : {};
