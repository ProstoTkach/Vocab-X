// The attempt log, `tools/task-gen/log/<date>-<level>-<run>.jsonl`: one JSON object a line. The
// T3 calibration and the T6 report are read from it.
import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export type LogLine =
  | { type: 'run'; [k: string]: unknown }
  | {
      type: 'call';
      role: string;
      model: string;
      items: number;
      cached: boolean;
      tokensIn: number;
      tokensOut: number;
      latencyMs: number;
      limits?: Record<string, string>;
      error?: string;
    }
  | { type: 'attempt'; [k: string]: unknown }
  | { type: 'fallback'; [k: string]: unknown }
  | { type: 'summary'; [k: string]: unknown };

export type Logger = (line: LogLine) => void;

export function fileLogger(file: string, clock: { now(): number }): Logger {
  mkdirSync(dirname(file), { recursive: true });
  return (line) =>
    appendFileSync(
      file,
      `${JSON.stringify({ t: new Date(clock.now()).toISOString(), ...line })}\n`,
    );
}

export function memoryLogger(): Logger & { lines: LogLine[] } {
  const lines: LogLine[] = [];
  return Object.assign((l: LogLine) => void lines.push(l), { lines });
}
