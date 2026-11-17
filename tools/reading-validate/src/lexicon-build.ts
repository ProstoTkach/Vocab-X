// Builds packages/content/src/lexicon/en.json from its sources (docs/LICENSES.md, section on word
// data; the files are downloaded by hand, see lexicon-cli.ts):
// - CEFR-J Wordlist 1.5 (A1–B2) and Octanove Vocabulary Profile C1/C2 1.0: the level of a word;
// - hermitdave/FrequencyWords, English 2018, 50k (OpenSubtitles): the frequency rank of a lemma;
// - AGID (Kevin Atkinson): inflected form → lemma.
// Lemmas use British spelling ("colour"): the library texts are British, the subtitles mostly not.
import { type LexiconData, createLexicon, regularCandidates } from '@vocabx/content';

export interface LexiconSources {
  cefrj: string;
  octanove: string;
  /** "word count" lines, most frequent first. */
  frequency: string;
  /** AGID infl.txt. */
  agid: string;
}

export interface LexiconBuildStats {
  lemmas: number;
  tagged: number;
  /** Tagged lemmas beyond the frequency list, appended after it. */
  extraTagged: number;
  forms: number;
  variants: number;
  /** Forms the final lemmatizer still maps elsewhere than the build did (should be 0). */
  mismatches: number;
}

/** Part of speech as AGID has it: N noun, V verb, A adjective or adverb; O anything else. */
type Pos = 'N' | 'V' | 'A' | 'O';
const WORD = /^\p{Ll}[\p{Ll}\p{M}'-]*$/u;

/**
 * Subtitle tokens that are halves of contractions ("don" + "'t"); the halves after the
 * apostrophe and single letters other than "a" and "i" are dropped.
 */
const FRAGMENTS: Readonly<Record<string, string>> = {
  don: 'do',
  doesn: 'do',
  didn: 'do',
  isn: 'be',
  aren: 'be',
  wasn: 'be',
  weren: 'be',
  ain: 'be',
  hasn: 'have',
  haven: 'have',
  hadn: 'have',
  couldn: 'could',
  wouldn: 'would',
  shouldn: 'should',
  mustn: 'must',
  needn: 'need',
};

/**
 * Canonical spelling of a CEFR-J entry with variants ("color/colour") is the last one (the list
 * puts the British one last), except these. Pairs like "short/shorts" are two words, not variants.
 */
const CANONICAL_OVERRIDES: Readonly<Record<string, string>> = {
  'e-mail': 'email',
  gaol: 'jail',
  mamma: 'mama',
  mommie: 'mommy',
  hiphop: 'hip-hop',
  'tee-shirt': 't-shirt',
  connexion: 'connection',
  mediaeval: 'medieval',
  glamourous: 'glamorous',
  draught: 'draft',
  archeologist: 'archaeologist',
  gramme: 'gram',
  kilogramme: 'kilogram',
  instal: 'install',
};

/** US → British spelling of other words, applied when both spellings are AGID words. */
const SPELLING_RULES: readonly [RegExp, string][] = [
  [/([^aeiou])or$/, '$1our'],
  [/ization$/, 'isation'],
  [/ize$/, 'ise'],
  [/yze$/, 'yse'],
  [/([tbg])er$/, '$1re'],
  [/log$/, 'logue'],
  [/ense$/, 'ence'],
  [/(e|ia)l(er|ing|ed)$/, '$1ll$2'],
];
/** Pairs the rules would join but that are different words. */
const NOT_VARIANTS = new Set(['timber', 'prize', 'tenor']);
/** The British spelling must be at least this common relative to the US one in the subtitles. */
const MIN_VARIANT_RATIO = 0.03;

function csvRows(text: string): string[][] {
  const rows: string[][] = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const cells: string[] = [];
    let cur = '';
    let quoted = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i]!;
      if (ch === '"') quoted = !quoted;
      else if (ch === ',' && !quoted) {
        cells.push(cur);
        cur = '';
      } else cur += ch;
    }
    cells.push(cur);
    rows.push(cells);
  }
  return rows;
}

// CEFR-J lists forms of "be", "do" and "have" as headwords of their own ("is", be-verb).
const posOfCefr = (p: string): Pos =>
  p === 'noun'
    ? 'N'
    : p === 'verb' || p.endsWith('-verb')
      ? 'V'
      : p === 'adjective' || p === 'adverb'
        ? 'A'
        : 'O';

interface CefrEntry {
  variants: string[];
  canonical: string;
  pos: Pos;
  level: number;
}

function parseCefr(csv: string): CefrEntry[] {
  const out: CefrEntry[] = [];
  for (const [head = '', pos = '', cefr = ''] of csvRows(csv).slice(1)) {
    const level = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'].indexOf(cefr.trim()) + 1;
    if (level === 0) continue;
    const raw = head.split('/');
    const hadDot = raw.some((v) => v.includes('.'));
    const variants = [
      ...new Set(
        raw
          .map((v) => v.trim().replace(/\.+$/, '').toLowerCase())
          .filter((v) => WORD.test(v) && v !== 'am' && v !== 'pm'),
      ),
    ];
    if (variants.length === 0) continue;
    const plural = variants.length === 2 && variants[1] === `${variants[0]}s`;
    const groups = plural ? variants.map((v) => [v]) : [variants];
    for (const g of groups) {
      const last = hadDot ? g[0]! : g.at(-1)!;
      out.push({
        variants: g,
        canonical: CANONICAL_OVERRIDES[last] ?? last,
        pos: posOfCefr(pos.trim()),
        level,
      });
    }
  }
  return out;
}

interface AgidData {
  /** Base word → its parts of speech. */
  bases: Map<string, Set<Pos>>;
  /** Inflected form → the bases it inflects. */
  forms: Map<string, { lemma: string; pos: Pos }[]>;
}

function parseAgid(text: string): AgidData {
  const bases = new Map<string, Set<Pos>>();
  const forms = new Map<string, { lemma: string; pos: Pos }[]>();
  for (const line of text.split(/\r?\n/)) {
    const m = /^(\S+)(?: \{[^}]*\})? ([NVA])\??: (.*)$/.exec(line);
    if (!m) continue;
    const [, head = '', p = '', rest = ''] = m;
    // Proper nouns too, in lower case: "Fridays" → friday, "Americans" → american.
    const base = head.toLowerCase();
    if (!WORD.test(base)) continue;
    const pos = p as Pos;
    (bases.get(base) ?? bases.set(base, new Set()).get(base)!).add(pos);
    for (const item of rest.split(/[|,]/)) {
      const cleaned = item.replace(/\{[^}]*\}/g, '').trim();
      const [word = '', ...markers] = cleaned.split(/\s+/);
      if (/[?!]/.test(word) || markers.some((x) => /[?!]/.test(x))) continue;
      const form = word.replace(/[~<]+$/, '').toLowerCase();
      if (!WORD.test(form) || form === base) continue;
      const list = forms.get(form) ?? forms.set(form, []).get(form)!;
      if (!list.some((x) => x.lemma === base && x.pos === pos)) list.push({ lemma: base, pos });
    }
  }
  return { bases, forms };
}

function parseFrequency(text: string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const line of text.split(/\r?\n/)) {
    const [raw = '', n = ''] = line.trim().split(/\s+/);
    let w = raw.replace(/\.+$/, '').toLowerCase();
    w = FRAGMENTS[w] ?? w;
    const count = Number(n);
    if (!w || !Number.isFinite(count) || !WORD.test(w)) continue;
    if (w.length === 1 && w !== 'a' && w !== 'i') continue;
    counts.set(w, (counts.get(w) ?? 0) + count);
  }
  return counts;
}

export function buildLexicon(
  src: LexiconSources,
  listSize: number,
): { data: LexiconData; stats: LexiconBuildStats } {
  const cefr = [...parseCefr(src.cefrj), ...parseCefr(src.octanove)];
  const agid = parseAgid(src.agid);
  const freq = parseFrequency(src.frequency);
  const count = (w: string) => freq.get(w) ?? 0;

  // Spelling variants → canonical (British) spelling.
  const canonicalOf = new Map<string, string>();
  for (const e of cefr)
    for (const v of e.variants) if (v !== e.canonical) canonicalOf.set(v, e.canonical);
  for (const us of agid.bases.keys()) {
    if (canonicalOf.has(us) || NOT_VARIANTS.has(us) || us.length < 5) continue;
    for (const [re, to] of SPELLING_RULES) {
      if (!re.test(us)) continue;
      const gb = us.replace(re, to);
      if (gb !== us && agid.bases.has(gb) && count(gb) >= MIN_VARIANT_RATIO * count(us)) {
        canonicalOf.set(us, gb);
        break;
      }
    }
  }
  const canonical = (w: string) => canonicalOf.get(w) ?? w;

  // CEFR tags of canonical lemmas: the lowest level overall and by part of speech.
  const tagAny = new Map<string, number>();
  const tagByPos = new Map<string, number>();
  for (const e of cefr) {
    const c = canonical(e.canonical);
    tagAny.set(c, Math.min(tagAny.get(c) ?? 9, e.level));
    const k = `${c} ${e.pos}`;
    tagByPos.set(k, Math.min(tagByPos.get(k) ?? 9, e.level));
  }
  const tagFor = (lemma: string, pos: Pos) => tagByPos.get(`${canonical(lemma)} ${pos}`);
  const heads = new Set<string>();
  for (const e of cefr) for (const v of e.variants) heads.add(v);

  /**
   * Lemma of a form that is also a word of its own ("saw": see or saw). When the form has a CEFR
   * tag of its own it stays itself ("left", "building", "glasses", "stranger"), unless it is a
   * verb, adjective or adverb form of a reading no harder in the same part of speech ("is" → be,
   * "saw" → see: the verb "saw" is B2, "better" → well). An untagged form goes to the tagged
   * reading of the lowest level ("felt" → feel), or with no tags to the more frequent base.
   * A form AGID does not have is undone by the regular rules when that gives a known word.
   */
  const choose = (form: string): string => {
    const self = agid.bases.has(form) || heads.has(form);
    const readings = (agid.forms.get(form) ?? []).map((r) => ({
      ...r,
      tag: tagFor(r.lemma, r.pos),
    }));
    if (readings.length === 0) {
      // Not in AGID ("t-shirts"): a regular form of a known word, or a word of its own.
      if (self) return form;
      return regularCandidates(form).find((c) => agid.bases.has(c) || heads.has(c)) ?? form;
    }
    const tagged = readings
      .filter((r) => r.tag !== undefined)
      .sort((a, b) => a.tag! - b.tag! || count(b.lemma) - count(a.lemma));
    const best = tagged[0];
    const byCount = () => readings.sort((a, b) => count(b.lemma) - count(a.lemma))[0]!.lemma;
    if (self && tagAny.has(canonical(form))) {
      if (!best || best.pos === 'N') return form;
      const samePos = tagFor(form, best.pos);
      return samePos !== undefined && best.tag! <= samePos ? best.lemma : form;
    }
    if (best) return best.lemma;
    return self ? form : byCount();
  };
  const lemmaOf = (form: string) => canonical(choose(form));

  // Rank: subtitle counts of every form summed on its lemma.
  const total = new Map<string, number>();
  for (const [w, n] of freq) {
    const l = lemmaOf(w);
    total.set(l, (total.get(l) ?? 0) + n);
  }
  const byCount = (a: string, b: string) =>
    (total.get(b) ?? 0) - (total.get(a) ?? 0) || (a < b ? -1 : a > b ? 1 : 0);
  const ranked = [...total.keys()].sort(byCount);
  const top = ranked.slice(0, listSize);
  const inTop = new Set(top);
  // Tagged headwords that are forms of another lemma ("is") are not lemmas of their own.
  const extra = [...tagAny.keys()].filter((l) => !inTop.has(l) && lemmaOf(l) === l).sort(byCount);
  const lemmas = [...top, ...extra];
  const rankOf = new Map(lemmas.map((l, i) => [l, i + 1]));
  const tags = lemmas.map((l) => String(tagAny.get(l) ?? 0)).join('');

  // Forms the rules get wrong. The universe: every form a text could contain.
  const universe = new Set<string>([...agid.forms.keys(), ...agid.bases.keys(), ...heads]);
  for (const w of freq.keys()) universe.add(w);
  const forms: Record<string, number> = {};
  const data = (): LexiconData => ({
    version: 1,
    lang: 'en',
    lemmas: lemmas.join(' '),
    tags,
    forms,
  });
  let mismatches = 0;
  for (let pass = 0; pass < 3; pass++) {
    const lex = createLexicon(data());
    mismatches = 0;
    for (const f of universe) {
      const want = lemmaOf(f);
      const got = lex.lemma(f);
      if (got === want) continue;
      if (rankOf.has(want)) forms[f] = rankOf.get(want)!;
      else if (rankOf.has(got)) forms[f] = 0;
      else continue;
      mismatches++;
    }
    if (mismatches === 0) break;
  }

  return {
    data: data(),
    stats: {
      lemmas: lemmas.length,
      tagged: tags.replace(/0/g, '').length,
      extraTagged: extra.length,
      forms: Object.keys(forms).length,
      variants: canonicalOf.size,
      mismatches,
    },
  };
}
