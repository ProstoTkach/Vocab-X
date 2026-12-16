# VocabX — LLM-generated tasks plan (thesis feature)

Fill-the-gap tasks for the words a learner studies, written by large language models, checked by a
pipeline of criteria and fed back by the learners' answers. Based on the article "Критерії якості
та валідація завдань, згенерованих великими мовними моделями, у навчальному застосунку"
(Ткаченко Д. Р., Козуля М. М.). Design session T0, 2026-11-17 (Opus). No application code exists
yet.

The owner's goals, in order: **scientific novelty for the thesis**, **zero running cost**, **small
footprint in the app**. Every decision below is checked against them.

The rules of `docs/PRELAUNCH_PLAN.md` "Working protocol" apply to every session here (checks,
screenshots, work log, manual checks, handoff); the rows of "Sessions" below replace its table.

## Progress and handoff

Next: nothing is planned in T6; the owner carries the numbers into the thesis (`docs/TASKS_THESIS_RESULTS.md`, what to change in the text: `docs/TASKS_EXPERIMENT_NOTES.md` §7). Perspectives, not done by the owner's decision: the 120b recheck of 119 C1/C2 pool tasks (`recheck`), the same-family solver ablation (`shadow`), a new 400-combination run; ideas for the judge, solver «E» answers and the generator are in the notes, §6.

Done: T6c (2026-11-18): `tasks:experiment import` reads JSON (`--file x.json`), the four expert files imported as `human-1`/`human-2` (both raters are people), report `docs/TASKS_EXPERIMENT.md` built from the logs, disagreements and findings in `docs/TASKS_EXPERIMENT_NOTES.md`, thesis chapter draft `docs/TASKS_THESIS_RESULTS.md`; C4 against the experts: precision 58.8%, recall 95.2%, F1 0.73, κ 0.60.

Earlier next (T6b, superseded by the two lines above): **T6b data part** (owner, no new code; no new 400-combination run, the report is built from the T3 logs): after 00:00 UTC run `pnpm tasks:experiment recheck` (the 119 C1/C2 pool tasks solved by gpt-oss-20b, asked again of 120b; exit code 3 = no quota, run again after 00:00 UTC), look at the numbers, only then `recheck --apply` (passed get `meta.solver` = 120b, failed leave the pool; then prettier on `packages/content/src/tasks/en/*.json` and `e2e/sentences.spec.ts`); the two experts fill `tools/task-gen/experiment/experts/tasks.csv` (100 tasks, 50 accepted / 50 rejected) and `c5b.csv` (instructions in `experiment/INSTRUCTIONS.uk.md`), `import` both, `pnpm tasks:experiment report --from-logs` → `docs/TASKS_EXPERIMENT.md`; then a short session to read the report into the thesis. (The same-family solver ablation `shadow` and the 400-combination `run` stay as perspectives; the report hides that part when there is no ablation data.) Open from T6: paid prices in `experiment/config.json` are from aggregators (check before quoting); Gemma (same-family solver) answers 503 often, a task it never answers drops out of the ablation; C5b offline already shows little gain (pool sentences are at level, C5b ≈ 0.97–0.99). Open from T5: no answers yet, so `retired.json` is empty and `docs/TASKS_STATS.md` appears on the first `pnpm tasks:stats`; a failed write of the tab "Завдання" loses that night's task answers (counted at most once, by design). Open from T4: distractor level is filtered at serving time in `pickTask` (`distractorsFit`; 925 of 1185 tasks pass, 355 of 402 words keep a task; C1 keeps 48 of 89), regenerating with a rank limit in C6 stays an option; C1/C2 were solved by gpt-oss-20b after the Groq daily quota ran out; the learner's level for C5b is the word's level (no CEFR in the profile). Done: T6b (`pnpm tasks:experiment from-logs` / `csv --from-logs` / `recheck`: report from the T3 logs of the pool, 25 logs, 1267 slots, 1659 attempts; the experts' sheet of 100; recheck code and tests, run waiting for the Groq quota; 2026-11-18); T6 code (`pnpm tasks:experiment` run / shadow / csv / import / report, `tools/task-gen/src/experiment/`, probe on attempt 1 in `pipeline.ts`, live smoke on 4 combinations, 2026-11-18); T5 (fold in `/api/cleanup` → tab "Завдання", `task_id`/`r_pred` stripped before Postgres, `pnpm tasks:stats`, 2026-11-18); T4 (app integration, 2026-11-18); T3 (pilot 2026-11-17, full run and pool 2026-11-18); T0 (this document; providers, keys in `tools/task-gen/.env.local`, limits, owner decisions 1–4, 2026-11-17); T1 (`packages/core/src/tasks/` + `config/tasks.ts`, 2026-11-17); T2 (`tools/task-gen`, design in "T2 design", 2026-11-17).

Handoff: as in `docs/PRELAUNCH_PLAN.md` ("Handoff rule"): work log entry headed `T<n>`, manual
checks, then the model and a ready prompt for the next row. Update the two lines above.

## The idea in one paragraph

Generation and validation run **offline**, as a script on the owner's machine, against **free
tiers** of LLM APIs. Accepted tasks are committed as JSON next to the built-in decks (like the
reading texts), so the app needs no worker, no database table and no API key. At review time a
pure function picks, among the validated variants of a word, the one whose sentence this learner
is most likely to understand, using their own FSRS recall probabilities. If no variant exists, the
app uses what it does today (a card example via `clozeOf` + distractors via `quizChoices`): that
is the model-free fallback. The learners' answers (already sent as the `answer` event) gain a task
id and a predicted recall; the nightly job folds them into **five running sums per task** (no raw
rows kept anywhere), and an offline script turns the sums into item statistics that retire bad
tasks. **Postgres does not grow** (owner, 2026-11-17: ≈ 100 MB left).

## Changes against the article (and why they make the thesis stronger)

| Article                                                  | Here                                                                                                                                                                                                   | Why                                                                                                                                                                                                                                                                                |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Background worker on a server, pool in the database      | Offline script, pool as JSON in `packages/content/src/tasks/`, shipped with the app, lazily loaded per level                                                                                           | Zero hosting cost, no secrets on the server, the pool is versioned in git (every thesis number is reproducible from a commit)                                                                                                                                                      |
| Claude Haiku 4.5, Batch API (≈ $0.003 per task)          | Free tiers through a provider interface (`gemini`, `groq`, `openrouter`, `mock`); the model is configuration                                                                                           | Free. The cost formula stays in the thesis: the log records tokens, and the report prints both "actual cost: $0" and "cost at Haiku batch prices"                                                                                                                                  |
| C5 (lexical accessibility) computed at generation        | Split: **C5a** at generation (share of words at or below the target CEFR level, from `lexicon/en.json`); **C5b** at review time (share of words the learner recalls with R ≥ θ, from their FSRS cards) | A shared pool cannot depend on one learner's memory: the article's C5 is contradictory as written. C5b makes the **selection** personal while the **pool** stays shared. This is the main novelty: "validated pool + memory-model-aware selection"                                 |
| Solver = the same model, Ns runs                         | **Heterogeneous solver**: Ns = 2 runs of a model from a **different family** than the generator; judge = a third prompt (or third model)                                                               | Self-preference bias of LLM judges [Zheng et al. 2023]: a model tends to accept its own output. A different family makes C4 errors less correlated. Measured as an ablation in T6 (same-family vs cross-family solver), which gives the thesis an experimental result, not a claim |
| One request per task                                     | Batches: generation 5 lemmas per call, solver and judge 10 tasks per call (shuffled, no keys)                                                                                                          | Free-tier quotas are per request; batching cuts calls ~5–10×. The T6 experiment runs one task per call so batching does not bias the measurement                                                                                                                                   |
| C3 by an automatic moderation service                    | Word list (deterministic) + the judge's `unsafe` flag                                                                                                                                                  | No extra service or account                                                                                                                                                                                                                                                        |
| C7 (grammar) as a separate check                         | A field of the judge's answer (0–1)                                                                                                                                                                    | One call instead of two                                                                                                                                                                                                                                                            |
| Post-hoc control: "removed if r_pb < 0.1 or …" (garbled) | Retire if n ≥ N_min and (r_pb < 0.1 **or** P_adj < 0.2 **or** P_adj > 0.95); N_min = 30, configurable                                                                                                  | Fixes the sentence; P_adj < 0.2: probably a wrong key or two right answers; P_adj > 0.95: tells nothing. r_pb is against **FSRS predicted recall**, not a total test score as in classical item analysis: the memory model is the ability estimate (novel, and free)               |
| Four task types (gap, choice, matching, audio)           | One type in the MVP: **gap in a sentence with 4 options**. Audio = the same task spoken by the device voice (already exists)                                                                           | Small footprint; the criteria and the pipeline are what the thesis is about, not the number of types                                                                                                                                                                               |
| q = (s, a, D_q) called a "set"                           | A tuple                                                                                                                                                                                                | Wording fix for the text                                                                                                                                                                                                                                                           |

## Providers (decided 2026-11-17)

| Role                 | Provider                      | Model (config; the console's list wins)      | Family        |
| -------------------- | ----------------------------- | -------------------------------------------- | ------------- |
| Generator, judge     | Google AI Studio (Gemini API) | the current free Flash / Flash-Lite model    | Google Gemini |
| Solver (C4)          | Groq                          | `openai/gpt-oss-120b` (or a free Qwen model) | not Google    |
| Reserve (either one) | OpenRouter, `:free` models    | any free model of a third family             | —             |

Limits given by the owner on 2026-11-17 (guidelines; the project's console page wins, the script
backs off on 429 and stops for the day when a daily quota is reached):

| Provider, model                  | RPM   | RPD   | TPM       | TPD     |
| -------------------------------- | ----- | ----- | --------- | ------- |
| Gemini Flash (3.x / 2.5)         | 10–15 | 1 500 | 1 000 000 | —       |
| Gemini Flash-Lite                | 15–30 | 1 500 | 1 000 000 | —       |
| Groq `openai/gpt-oss-120b` / 20B | 30    | 1 000 | 8 000     | 200 000 |
| Groq Qwen 27B                    | 30    | 1 000 | 8 000     | 200 000 |

Start config: generator Flash, judge Flash-Lite (both Gemini, separate per-model quotas), solver
`openai/gpt-oss-120b`. Gemini quotas are per Google Cloud project (more keys do not help) and reset
at midnight Pacific time. Groq's bottleneck is tokens, not requests: TPM 8 000 allows a solver
batch of ≈ 10 tasks (≈ 1 200 tokens) about six times a minute; TPD 200 000 ≈ 1 600 task-solves a
day, so the full run (≈ 1 900 attempts × Ns = 2) needs ≈ 3 days of Groq quota and 1 day of
Gemini. The solver prompt keeps a fixed prefix so Groq's prompt caching applies. Keys have no card
attached, so no charge is possible. Gemini's free tier may use prompts and answers to train
Google's models: acceptable, only public word data is sent.

Keys live in `tools/task-gen/.env.local` (ignored by the root `.env*` rule), never in
`apps/web/.env` or Vercel: the app does not call any LLM. Variables: `GEMINI_API_KEY`,
`GROQ_API_KEY`, optional `OPENROUTER_API_KEY`. Model ids and limits (RPM, RPD, TPM, TPD) are not
secrets and go to `tools/task-gen/config.json`, copied by the owner from each console.

Free tiers change; T2 checks the current limits and data-use terms of each provider before use.
Only public data (lemma, part of speech, translation, CEFR level) is sent, never anything about a
learner, so a provider that trains on free-tier prompts is acceptable. Note the providers' output
terms in `docs/LICENSES.md`.

## Scope (MVP)

- Language: English cards, Ukrainian and English as the learner's language (translations exist).
- Lemmas: the 405 English words of the built-in decks (`packages/content/src/decks/en-*.json`).
  Tasks are keyed by `(lang, lemma, pos)`, so a learner's own word with the same lemma gets them
  too.
- Variants: up to 3 accepted tasks per lemma (≈ 1 200 tasks) — enough for C5b to choose.
- Budget estimate with batching and E[N] ≈ 1.56: ≈ 500 generation + ≈ 500 solver + ≈ 250 judge
  calls, a few days of free quota. The resume cache makes interruptions harmless.

## Data model

```ts
// packages/core/src/tasks/model.ts
interface GapTask {
  id: string; // stable hash of (lemma, pos, sentence, answer)
  lang: LangCode;
  lemma: string;
  pos: string;
  cefr: Cefr; // target level the task was made for
  sentence: string; // with exactly one "___"
  answer: string; // the form in the gap ("achieved")
  distractors: [string, string, string];
  translation?: Partial<Record<LangCode, string>>; // the sentence, for feedback after answering
  scores: { c5a: number; c6: number; c7: number; q: number };
  meta: { generator: string; solver: string; judge: string; attempts: number; date: string };
}
```

Pool files: `packages/content/src/tasks/en/<cefr>.json` (array of `GapTask`), plus
`packages/content/src/tasks/retired.json` (ids retired by T5). Attempt log (not committed, large):
`tools/task-gen/log/*.jsonl`, one line per attempt: lemma, attempt no., failed criteria, scores,
tokens in/out, model ids, latency. The T6 report is built from it.

## Criteria (what each session implements)

Hard (all must pass), cheapest first:

- **C1 structure**: zod schema of the generator's JSON.
- **C2 target word**: exactly one `___`; `answer` maps to the card's lemma (`lemmatize` of the `en`
  adapter, or `clozeOf` matches when the gap is filled back in); the answer and its forms do not
  appear elsewhere in the sentence; distractors differ from each other and from the answer.
- **C3 safety**: no word from a block list (`tools/task-gen/blocklist.txt`), judge's `unsafe` =
  false.
- **C4 single answer**: in each of Ns = 2 solver runs (options shuffled differently, an option
  "more than one fits / none fits" included) the solver picks `answer`; the judge marks every
  distractor "does not fit".

Soft (0–1), Q = Σ wᵢcᵢ, accept if Q ≥ Q_min (start: w = 0.4 / 0.3 / 0.3, Q_min = 0.7, tuned in T3):

- **C5a level**: share of the sentence's lemmas (except the target) whose lexicon CEFR tag ≤ the
  target level (reuse `core/reading/level.ts` and `lexicon.ts`; sentence length bound by level).
- **C6 distractors**: same part of speech (generator states it, judge confirms), lexicon rank
  within a factor of the answer's (|log rank ratio| ≤ δ), not a translation-synonym of the answer
  (no shared translation in the decks; the judge's synonym flag).
- **C7 grammar**: the judge's score.

On failure: retry with the failed criteria as feedback, at most K = 3 attempts; after that the
lemma is marked `fallback` in the log (the app already falls back on its own when no task exists).

Review time:

- **C5b personal accessibility**: for each variant, the share of the sentence's lemmas (except the
  target) that are either known with FSRS R ≥ θ (θ = 0.8 to start) or tagged at/below the
  learner's level; pick the variant with the highest C5b, ties by `rng`. Pure function
  `pickTask(variants, recallOf, learnerCefr, θ, rng)`.

Post-hoc (T5): P = share of right answers, P_adj = (P − g)/(1 − g), g = 1/m; r_pb = point-biserial
correlation of right/wrong with the predicted R logged at answer time; retire rule above.

Storage of the behaviour data: no raw rows. Per task, five running sums: n, Σx (x = 1 if right),
Σy (y = predicted R), Σy², Σxy. That is enough for both statistics, because x² = x:
P = Σx / n, r_pb = (nΣxy − ΣxΣy) / √((nΣx − (Σx)²)(nΣy² − (Σy)²)). ≈ 1 200 tasks × 6 cells ≈ 7 200
cells in a sheet tab "Завдання" of the analytics table, updated by the nightly `/api/cleanup` job
(it already reads the day's events); the job strips `task_id` and `r_pred` from `answer` before
moving events to Postgres. Size is fixed whatever the number of answers; Postgres gets nothing new.

C5b without experiments on users (owner, 2026-11-17: no A/B): measured offline in T6 (see its row).

## Sessions

One row = one chat. Models: **O** Opus, **S** Sonnet, **H** Haiku.

| #   | Model              | Steps                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Why together                                                      | Start from                                                                                                    | Gate                                          |
| --- | ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| T1  | O, high            | `packages/core/src/tasks/`: `GapTask` + zod schema; deterministic parts of C1, C2, C3 (list), C5a, C6 (rank, synonym by translations); `qualityScore`, `accept`; `pickTask` (C5b); `itemStats` (P_adj, r_pb, retire); `pFail(π, K)`, `expectedAttempts(π, K)`. Unit tests for every function, including the article's numbers (π 0.6, K 3 → 0.064, 1.56)                                                                                                                                                                                                                                                                                                                                           | All the formulas of the thesis in one tested, model-free place    | `core/sentence.ts`, `core/quiz.ts`, `core/reading/level.ts`, `core/reading/lexicon.ts`, `content/src/lexicon` | —                                             |
| T2  | O design, S script | `tools/task-gen` (like `tools/reading-validate`): provider interface + `gemini`, `groq`, `openrouter`, `mock`; prompts (generator, solver, judge) as files; batching; rate limiter from config; retry with feedback; resume cache by request hash; JSONL log; writes the pool. `pnpm tasks:generate --level B1 --limit 20 [--dry-run] [--provider mock]`. Keys only from `.env.local`, never committed                                                                                                                                                                                                                                                                                             | The script and its prompts change together                        | T1's `core/tasks`, `tools/reading-validate/src`, `docs/LICENSES.md`                                           | owner creates free API keys for two providers |
| T3  | S, medium          | Pilot: 40 lemmas across levels; read the log, tune prompts, Q_min, δ; owner reads 20 accepted and 10 rejected tasks. Then the full run (several days of quota; resume between days). Commit the pool                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Calibration and the run use the same context                      | T2's script, the log                                                                                          | owner's verdict on the pilot sample           |
| T4  | S, medium          | App: lazy import of the pool chunk for the learner's level (no bundle growth on first load); sentence mode in `review-session.tsx` uses `pickTask` when a task exists, else today's `clozeForReview` + `quizChoices`; skip ids in `retired.json`; `answer` event gets `task_id`, `task_src` (`llm` / `card`), `m`, `r_pred` (rounded to 0.05). `ANALYTICS.md` row, `analytics.test.ts`, e2e for both paths. No new UI, so no new strings; if any, both `uk` and `en`                                                                                                                                                                                                                               | One integration point and its analytics                           | `components/review/review-session.tsx`, `core/sentence.ts`, `lib/analytics/schema.ts`, `e2e/fixtures.ts`      | —                                             |
| T5  | O, medium          | Nightly job folds `answer` events with `task_id` into the five sums per task in the sheet tab "Завдання" and strips the two props before the move to Postgres. `pnpm tasks:stats`: read the tab, compute `itemStats`, write `retired.json` and a Markdown report (n, P, P_adj, r_pb per task; by level). No reads or writes of Postgres                                                                                                                                                                                                                                                                                                                                                            | The thesis's behavioural validation, without growing the database | `docs/ANALYTICS_DB.md`, `app/api/cleanup/route.ts`, `lib/analytics-move*`, T1's `itemStats`                   | enough answers (N_min)                        |
| T6  | O, high            | Thesis experiment, `pnpm tasks:experiment`: 400 independent combinations (lemma × level), one task per call; CSV for two experts (fits / ambiguous / wrong, level ok, grammar ok); import their ratings; report: measured π vs 0.6, P_fail and E[N] measured vs formula, C4 precision / recall against experts, Cohen's κ between experts, results by level, ablation same-family vs cross-family solver, tokens and "cost at paid prices". C5b offline: for synthetic learner profiles (FSRS states at A2, B1, B2) report how often `pickTask` differs from a random variant and the mean C5b gain; experts pick the easiest of a word's 3 sentences for a given level, agreement with `pickTask` | Everything the "Висновки та перспективи" section promised         | T2's script and log, T1's formulas                                                                            | two experts rate the CSV (owner organises)    |
| T7  | S (key parity: H)  | Docs: README (one line), `DEVELOPMENT.md` (how to run the three scripts), `DATA_MAP.md` (new `answer` props), `/privacy` if the props need it, `LICENSES.md` (provider output terms); full e2e                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Closing checklist                                                 | the files named                                                                                               | owner's read of the `/privacy` lines          |

Effort: T1 and T6 Opus high (formulas and the experiment design are the thesis); T5 Opus medium;
the Sonnet rows medium. A Sonnet session stuck on a design question stops and hands off to Opus.
T2's design part (provider interface, prompt and log formats) is written by Opus at the start of
the session and recorded here before Sonnet writes the script — or the owner runs the whole T2 on
Opus medium if a model switch mid-session is awkward.

## Roles of the models inside the pipeline (not the sessions)

| Role      | Gets                                                                  | Returns                                                                 | Model (config)                                       |
| --------- | --------------------------------------------------------------------- | ----------------------------------------------------------------------- | ---------------------------------------------------- |
| Generator | lemma, pos, translation, CEFR, length bound, feedback of last attempt | JSON `{sentence, answer, distractors, pos, translation}` per lemma      | free tier, family A                                  |
| Solver    | sentence with gap + 4 shuffled options + "several / none fit"         | the letter, nothing else (≈ 15 tokens)                                  | free tier, **family B** (ablation in T6: family A)   |
| Judge     | sentence, answer, distractors                                         | per distractor fits yes/no, synonym flag, grammar 0–1, level ok, unsafe | family A or C, a different prompt from the generator |

## T2 design (Opus, 2026-11-17)

Script `tools/task-gen` (`pnpm tasks:generate`); thresholds stay in core `TASK_PARAMS`, models,
limits and batch sizes in `tools/task-gen/config.json`.

- **Unit of work: a slot** = (lemma, variant v = 1 … V, V = 3). Lemmas: built-in English words
  whose card level is `--level`, by lemma, those with fewer than V tasks in the pool, first
  `--limit`. Variant rounds run one after another; inside a round, waves of attempts 1 … K. The
  generator gets the lemma's accepted sentences and deck examples as "write a different one".
- **Order inside a wave, cheapest first**: generator (5 slots a call) → local C1, C2, C3 list,
  C5a, C6 rank/translation → a task whose Q cannot reach Q_min even with C7 = 1 stops here →
  judge (10 tasks a call) → solver, Ns = 2 runs (10 tasks a call) only for tasks the judge
  passed (Groq tokens are the bottleneck) → `accept`.
- **Blind judge** (no key): sentence + the 4 options shuffled as A–D + the level. Per option:
  `fits`, `pos`, `same` (letters of options with nearly the same meaning); plus `grammar` 0–1,
  `levelOk`, `unsafe`. Derived: C4 needs the answer to fit and no distractor to fit; a distractor
  counts for C6 when its rank is close, it shares no deck translation with the answer, the judge
  does not put it in the answer's `same` and its `pos` is the card's; C7 = `grammar`. `levelOk`
  is logged only (C5a decides the level).
- **Solver**: options A–D shuffled per run + E "more than one fits / none fits"; tasks shuffled
  across lemmas, numbered 1 … n, no lemma, no key; replies `n: L` lines. C4 fails when a run's
  letter is not the answer's.
- **Feedback codes** (the generator gets them as sentences from `prompts/feedback.json`):
  `structure`, `lemmaMismatch`, `posMismatch`, the C2 codes, `blocked`, `unsafe`, `answerUnfit`,
  `distractorFits`, `solverWrong`, `lowQuality` (+ which of C5a, C6, C7 was low).
- **Resume cache**: key = sha256 of (provider, model, params, prompts); value = the parsed result
  and the usage, never the raw text; only parsed answers are cached. Shuffles are seeded by
  (level, lemma, variant, attempt, run), so a rerun builds the same prompts and replays the cache.
- **Limiter**: per model, RPM and TPM over a sliding minute, RPD and TPD counted per day (Gemini's
  day ends at midnight Pacific) in `cache/usage.json`. A 429 waits for its retry delay (≤ 5
  times); a daily quota (counter or a 429 that names the day) writes the pool and stops with
  exit code 3: rerun the same command the next day.
- **Log** `log/<date>-<level>-<run>.jsonl`, lines `run`, `call` (role, model, items, tokens,
  latency, cached, rate-limit headers when given), `attempt` (slot, task, failed, scores, the
  judge's and the solver's parsed verdicts, a call's tokens split evenly over its items),
  `fallback`, `summary`. `log/` and `cache/` are ignored by git.
- **Pool**: accepted tasks merged by id into `packages/content/src/tasks/en/<cefr>.json` (checked
  with `gapTaskSchema`, formatted with Prettier) after every wave. `--provider mock` (offline,
  deterministic, for tests) writes to `tools/task-gen/out/` unless `--out` is given. `--dry-run`
  calls nothing and writes nothing: it prints the slots, the calls of the first wave, an estimate
  of their tokens (characters / 4) and the quota left today.
- **`meta`**: the model ids of the config, or the `modelVersion` Gemini reports (an alias such as
  `gemini-3.5-flash` may answer as another version).

## Owner decisions

Taken 2026-11-17:

1. **Providers** — Gemini (generator, judge) + Groq (solver), OpenRouter as reserve ("Providers").
2. **Database** — nothing new in Postgres; behaviour data as running sums in the sheet tab.
3. **No A/B on learners** — C5b is measured offline in T6.

4. **Scope** — built-in English decks only (405 lemmas), up to 3 variants each (taken as accepted
   when the owner started the work, 2026-11-17).

## Risks

- **Too few learners for N_min = 30.** The thesis reports the method and whatever n exists; the
  report shows n per task; N_min is configurable. T6 does not depend on learners.
- **Free tier limits or terms change.** Providers sit behind one interface; the resume cache keeps
  finished work.
- **Batching couples tasks in one call.** Production uses batches, the T6 measurement does not;
  the difference is reported.
- **Bundle size.** ≈ 1 200 tasks ≈ 300–400 KB of JSON in six chunks, loaded only for the
  learner's level when the sentence mode opens.
