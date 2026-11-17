// pnpm reading:validate [--lang en] [--out <folder>] [--verbose]
// Checks every text in packages/content/src/texts/<lang>/ and, when none fails, publishes them
// with the manifest to apps/web/public/reading/<lang>/ (generated, ignored by git):
//   <slug>.<hash>.json, manifest.<hash>.json, latest.json ({ "manifest": "manifest.<hash>.json" }).
// Exit code 1 when a text fails.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { DECK_FILES, adapterFor, loadLexicon } from '@vocabx/content';
import type { Manifest } from '@vocabx/core';
import { type TextReport, manifestEntry, validateTexts } from './validate';

const { values } = parseArgs({
  options: {
    lang: { type: 'string', default: 'en' },
    out: { type: 'string' },
    verbose: { type: 'boolean', short: 'v', default: false },
  },
});
const lang = values.lang;
const root = fileURLToPath(new URL('../../../', import.meta.url));
const source = join(root, 'packages/content/src/texts', lang);
const out = values.out ?? join(root, 'apps/web/public/reading', lang);

const lexicon = await loadLexicon(lang);
if (!lexicon) {
  console.error(`reading: no word data for "${lang}"`);
  process.exit(2);
}
const files = readdirSync(source)
  .filter((n) => n.endsWith('.json'))
  .map((name) => ({ name, content: readFileSync(join(source, name), 'utf8') }));
const reports = validateTexts(files, {
  lang,
  lexicon,
  adapter: adapterFor(lang),
  topics: new Set(DECK_FILES.flatMap((d) => (d.topic ? [d.topic] : []))),
  decks: DECK_FILES,
});

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
function line(r: TextReport): string {
  const status = r.errors.length ? 'FAIL' : r.warnings.length ? 'warn' : 'ok  ';
  const t = r.text;
  const m = r.measures;
  if (!t || !m) return `${status} ${r.file}`;
  return (
    `${status} ${r.file.padEnd(32)} ${t.cefr} ${t.minutes}m ${String(m.words).padStart(4)}w` +
    `  <=L ${pct(m.atOrBelow).padStart(6)}  hard ${pct(m.hard).padStart(5)}` +
    `  >=L ${pct(m.atOrAbove).padStart(5)}  mean ${m.meanSentence.toFixed(1).padStart(4)}` +
    `  max ${String(m.longestSentence).padStart(2)}`
  );
}

for (const r of reports) {
  console.log(line(r));
  for (const e of r.errors) console.log(`       error: ${e}`);
  for (const w of r.warnings) console.log(`       warning: ${w}`);
  if (values.verbose && r.profile && r.text) {
    const hard = r.profile.lemmas
      .filter((l) => l.band > ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'].indexOf(r.text!.cefr) + 1)
      .map((l) => `${l.lemma}(${l.band === 7 ? 'off' : l.band}${l.rank ? `#${l.rank}` : ''})`);
    console.log(`       above the level: ${hard.join(' ') || '—'}`);
    console.log(`       names: ${r.profile.names.join(' ') || '—'}`);
  }
}

const failed = reports.filter((r) => r.errors.length).length;
const warned = reports.filter((r) => !r.errors.length && r.warnings.length).length;
console.log(`reading: ${reports.length} texts, ${failed} failed, ${warned} with warnings`);
if (failed) process.exit(1);

const hash = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 6);
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const manifest: Manifest = { lang, texts: [] };
for (const r of reports) {
  const json = JSON.stringify(r.text);
  const file = `${r.file.replace(/\.json$/, '')}.${hash(json)}.json`;
  writeFileSync(join(out, file), json);
  manifest.texts.push(manifestEntry(r.text!, r.profile!, file));
}
const manifestJson = JSON.stringify(manifest);
const manifestFile = `manifest.${hash(manifestJson)}.json`;
writeFileSync(join(out, manifestFile), manifestJson);
writeFileSync(join(out, 'latest.json'), JSON.stringify({ manifest: manifestFile }));
console.log(
  `reading: manifest ${manifestFile} (${(manifestJson.length / 1024).toFixed(1)} KB) → ${out}`,
);
