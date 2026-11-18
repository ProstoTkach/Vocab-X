// An offline provider for tests and `--provider mock`: it writes tasks from the decks' examples,
// remembers them, and judges and solves its own tasks. Deterministic. To walk the retry path, the
// first attempt of every fourth lemma has an answer that is not the word (C2 answerNotWord).
import {
  GAP,
  type Lexicon,
  type PartOfSpeech,
  type Word,
  baseNormalize,
  bandOfLemma,
  clozeOf,
  hashString,
} from '@vocabx/core';
import type { GeneratorItem, Letter, QuestionItem } from '../prompts';
import { LETTERS, NONE } from '../prompts';
import type { Completion, CompletionRequest, Provider } from './types';

export interface MockOptions {
  words: readonly Word[];
  lexicon: Lexicon;
  /** Lemmas whose every attempt fails (to reach the fallback); none by default. */
  alwaysFail?: readonly string[];
}

export function mockProvider(opts: MockOptions): Provider {
  const byLemma = new Map(opts.words.map((w) => [baseNormalize(w.lemma, w.lang), w]));
  // Several lemmas may share a frame sentence: each sentence keeps all its answers.
  const written = new Map<string, { answer: string; pos: PartOfSpeech }[]>();
  const rank = (w: Word) => opts.lexicon.rank(baseNormalize(w.lemma, w.lang)) || opts.lexicon.size;

  function sentences(w: Word): { sentence: string; answer: string }[] {
    const out: { sentence: string; answer: string }[] = [];
    for (const example of w.examples) {
      const c = clozeOf(example, w);
      if (c && c.answers.length === 1) out.push({ sentence: c.parts.join(GAP), answer: c.answer });
    }
    // Frames for a word with no usable example (the options are judged by the mock only).
    for (const frame of [
      'I wrote the word ___ in my notebook today.',
      'Our teacher said ___ twice in class.',
    ])
      out.push({ sentence: frame, answer: w.term });
    return out;
  }

  function distractors(w: Word, answer: string): [string, string, string] {
    const own = rank(w);
    const band = (o: Word) => bandOfLemma(opts.lexicon, baseNormalize(o.lemma, o.lang));
    const ownBand = band(w);
    const near = opts.words
      .filter(
        (o) =>
          o.lang === w.lang &&
          o.pos === w.pos &&
          o.lemma !== w.lemma &&
          !/\s/.test(o.term) &&
          band(o) >= ownBand,
      )
      .sort(
        (a, b) =>
          Math.abs(Math.log(rank(a) / own)) - Math.abs(Math.log(rank(b) / own)) ||
          a.lemma.localeCompare(b.lemma),
      )
      .map((o) => o.term)
      .filter((t) => t.toLowerCase() !== answer.toLowerCase());
    const pick = [...near, 'table', 'river', 'quickly', 'yellow'];
    return [pick[0]!, pick[1]!, pick[2]!];
  }

  function generate(item: GeneratorItem) {
    const w = byLemma.get(baseNormalize(item.lemma, 'en'));
    if (!w) return { id: item.id };
    const list = sentences(w);
    const s = list[(item.avoid.length + (item.feedback ? 1 : 0)) % list.length]!;
    const failing =
      opts.alwaysFail?.includes(w.lemma) || (!item.feedback && hashString(w.lemma) % 4 === 0);
    const answer = failing ? 'zzz' : s.answer;
    written.set(s.sentence, [
      ...(written.get(s.sentence) ?? []),
      { answer: s.answer, pos: item.pos },
    ]);
    return {
      id: item.id,
      lemma: item.lemma,
      pos: item.pos,
      sentence: s.sentence,
      answer,
      distractors: distractors(w, s.answer),
      translation: { uk: `${item.meaning[0] ?? item.lemma} (mock)` },
    };
  }

  const knownOf = (q: QuestionItem) =>
    written.get(q.sentence)?.find((k) => LETTERS.some((l) => q.options[l] === k.answer));
  const letterOf = (q: QuestionItem): Letter | undefined => {
    const known = knownOf(q);
    return known && LETTERS.find((l) => q.options[l] === known.answer);
  };

  function judge(q: QuestionItem) {
    const right = letterOf(q);
    const pos = knownOf(q)?.pos ?? 'other';
    const options = Object.fromEntries(
      LETTERS.map((l) => [l, { fits: l === right, pos, same: [] }]),
    );
    return { n: q.n, options, grammar: 0.9, levelOk: true, unsafe: false };
  }

  return {
    name: 'mock',
    model: 'mock',
    async complete(req: CompletionRequest): Promise<Completion> {
      let text: string;
      if (req.role === 'generator')
        text = JSON.stringify({ tasks: (req.input as GeneratorItem[]).map(generate) });
      else if (req.role === 'judge')
        text = JSON.stringify({ tasks: (req.input as QuestionItem[]).map(judge) });
      else
        text = (req.input as QuestionItem[])
          .map((q) => `${q.n}: ${letterOf(q) ?? NONE}`)
          .join('\n');
      const usage = {
        in: Math.ceil((req.system.length + req.user.length) / 4),
        out: Math.ceil(text.length / 4),
      };
      return { text, usage, model: 'mock' };
    },
  };
}
