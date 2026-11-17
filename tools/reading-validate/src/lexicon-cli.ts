// pnpm lexicon:build <folder with the sources>
// Writes packages/content/src/lexicon/en.json. The sources are not kept in the repository; get
// them from (opened 2026-11-17, licences in docs/LICENSES.md):
//   cefrj-vocabulary-profile-1.5.csv, octanove-vocabulary-profile-c1c2-1.0.csv
//     https://github.com/openlanguageprofiles/olp-en-cefrj
//   en_50k.txt   https://github.com/hermitdave/FrequencyWords (content/2018/en/en_50k.txt)
//   infl.txt     AGID 2016.01.19, http://downloads.sourceforge.net/wordlist/agid-2016.01.19.zip
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { READING_PARAMS } from '@vocabx/core';
import { buildLexicon } from './lexicon-build';

const dir = process.argv[2];
if (!dir) {
  console.error('usage: pnpm lexicon:build <folder with the source files>');
  process.exit(2);
}
const read = (name: string) => readFileSync(join(dir, name), 'utf8');
const { data, stats } = buildLexicon(
  {
    cefrj: read('cefrj-vocabulary-profile-1.5.csv'),
    octanove: read('octanove-vocabulary-profile-c1c2-1.0.csv'),
    frequency: read('en_50k.txt'),
    agid: read('infl.txt'),
  },
  READING_PARAMS.listSize,
);
const out = fileURLToPath(
  new URL('../../../packages/content/src/lexicon/en.json', import.meta.url),
);
const json = `${JSON.stringify(data)}\n`;
writeFileSync(out, json);
const kb = (n: number) => `${(n / 1024).toFixed(0)} KB`;
console.log(
  `lexicon: ${stats.lemmas} lemmas (${stats.tagged} with a CEFR tag, ${stats.extraTagged} beyond the list), ` +
    `${stats.forms} forms, ${stats.variants} spelling variants, ${stats.mismatches} mismatches; ` +
    `${kb(json.length)}, ${kb(gzipSync(json).length)} gzipped → ${out}`,
);
