// Domain entities shared by every storage implementation (localStorage now, IndexedDB/API later).
import type { AvatarFrame } from './league';
import type { LangCode } from './language';
import type { CardState } from './scheduler';
import type { ExerciseFormat, Grade } from './types';

export type Id = string;
export type Cefr = 'A1' | 'A2' | 'B1' | 'B2' | 'C1' | 'C2';
export type PartOfSpeech =
  | 'noun'
  | 'verb'
  | 'adjective'
  | 'adverb'
  | 'pronoun'
  | 'preposition'
  | 'conjunction'
  | 'interjection'
  | 'phrase'
  | 'other';

/** Where a sentence comes from, when it is somebody else's work (Tatoeba, CC BY 2.0 FR). */
export interface ExampleCredit {
  /** Tatoeba's sentence number: https://tatoeba.org/sentences/show/<id>. */
  id: number;
  /** The author's name on Tatoeba. */
  by: string;
  /** The licence as Tatoeba names it ("CC BY 2.0 FR", "CC0 1.0"). */
  license: string;
}

/** The library text a sentence was saved from, and its number in that text (from 0). */
export interface ExampleFrom {
  textId: string;
  sentence: number;
}

export interface Example {
  text: string;
  /** Set for a sentence saved from a library text: the reader opens the text at it. */
  from?: ExampleFrom | undefined;
  /** Set for sentences taken from Tatoeba: shown next to the sentence. */
  credit?: ExampleCredit | undefined;
  /** Translations of the sentence keyed by language. */
  translations?: Partial<Record<LangCode, string>>;
}

export type WordSource = 'builtin' | 'manual' | 'public_deck' | 'video' | 'import';

export interface Word {
  id: Id;
  /** Language of the word itself. */
  lang: LangCode;
  term: string;
  lemma: string;
  pos?: PartOfSpeech;
  cefr?: Cefr;
  /** Translations keyed by language; a card shows those for the user's native language. */
  translations: Partial<Record<LangCode, string[]>>;
  /** Alternative spellings accepted when typing the word. */
  variants?: string[];
  examples: Example[];
  imageUrl?: string;
  source: WordSource;
  video?: { id: string; timeS: number };
  createdAt: number;
  updatedAt: number;
}

export interface Deck {
  id: Id;
  /** Name of the deck; for built-in decks a fallback for titleI18n. */
  title: string;
  /** Localized names of built-in decks keyed by UI locale. */
  titleI18n?: Partial<Record<LangCode, string>>;
  description?: string;
  descriptionI18n?: Partial<Record<LangCode, string>>;
  /** Typical CEFR level of the deck, for pickers. */
  cefr?: Cefr;
  /** Language being learned with this deck. */
  lang: LangCode;
  /** Study order. */
  wordIds: Id[];
  origin: 'own' | 'builtin';
  /** Set when an own deck was imported from a built-in one. */
  builtinId?: Id;
  /** Set on the "words of this text" deck: the id of the library text (one deck per text). */
  textId?: string;
  /** Words of the built-in deck the learner looked at while picking and chose not to add. */
  skippedIds?: Id[];
  /**
   * Set once every word of the built-in deck was looked at (added or skipped): how many were
   * saved and skipped. From then on only these numbers are shown; the words are not compared again.
   */
  pickSummary?: { added: number; skipped: number; doneAt: number };
  /** The learner's default deck for words added without choosing one (one per language). */
  personal?: boolean;
  /**
   * The learner's "learned words" (one per language): words they marked as known. Its words
   * stay in it but are no longer reviewed.
   */
  learned?: boolean;
  archived: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface Profile {
  id: Id;
  displayName: string;
  uiLocale: LangCode;
  nativeLang: LangCode;
  /** Languages being learned; progress is kept per language. */
  targetLangs: LangCode[];
  activeTargetLang: LangCode;
  onboardedAt: number | null;
  createdAt: number;
}

export type SwipeLayout = 'default' | 'mirrored';

export interface StudySettings {
  /** r_d, within RETENTION_RANGE. */
  retention: number;
  /**
   * Optional daily caps; null = no limit (the default). The core idea is one big deck that can
   * be reviewed until it is empty; caps are only for learners who want a fixed pace.
   */
  newPerDay: number | null;
  reviewsPerDay: number | null;
  /** Only "Again" and "Good". */
  twoGrades: boolean;
  /** Type the word instead of flipping in recall formats. */
  typing: boolean;
  autoSpeak: boolean;
  /** Multiplier for animation durations; 0 disables motion. */
  animationSpeed: number;
  cardFontScale: number;
  swipeLayout: SwipeLayout;
  dailyGoalXp: number;
  /** Show the grade buttons under the card on phones too (there swiping is the default). */
  gradeButtonsOnPhone: boolean;
}

/**
 * How playful the app is. `max`: animated rewards and character, aimed at children; `medium`:
 * the same rewards and character without animations that hold the learner up; `off`: none.
 */
export type GamificationMode = 'off' | 'medium' | 'max';

/**
 * How reviews are done: the four-choice test and sentences taking turns (the recommended one),
 * flash cards, the four-choice test, or sentences.
 */
export type StudyMode = 'mixed' | 'cards' | 'quiz' | 'sentences';

export const studyModeOf = (
  s: Pick<AppSettings, 'quizMode' | 'sentenceMode'> & Partial<Pick<AppSettings, 'mixedMode'>>,
): StudyMode =>
  s.sentenceMode ? 'sentences' : s.quizMode ? 'quiz' : (s.mixedMode ?? true) ? 'mixed' : 'cards';

/**
 * The reading tab (docs/READING_PLAN.md). Absent until the learner has been through the topic
 * choice (or skipped it); kept per device like the other settings.
 */
export interface ReadingSettings {
  /** Topics of the library the learner likes; an empty list is "no preference". */
  topics: string[];
  /** Share of a text's words the shelves aim to be known (0.9 harder … 0.98 easier). */
  targetCoverage: number;
  /** Mark the words that are new to the learner in the text. */
  tint: boolean;
  /** Accent for the device voice that reads an own text aloud, a BCP 47 tag ("en-GB"). */
  voice?: string;
  /** Speed of that voice, 1 = normal. */
  rate?: number;
}

/** XP earned by finishing texts: kept on the device, added to the player's total. */
export interface ReadingXp {
  /** Lifetime reading XP. */
  total: number;
  /** Local date YYYY-MM-DD of `today`. */
  day: string;
  /** Reading XP earned on `day`, for the daily cap. */
  today: number;
}

export interface AppSettings {
  themeId: string;
  /** The size of all text in the app, as a share of the usual (1). */
  fontScale: number;
  study: StudySettings;
  gamification: GamificationMode;
  /** Demo/dev: offset applied to the clock, ms. */
  timeOffsetMs: number;
  /** Shows the developer panel (time travel for demos). Only once the mode is unlocked. */
  devTools: boolean;
  /**
   * The developer mode was unlocked with the developer code (checked by the server): the
   * developer panel can be switched on and the study modes lab is open.
   */
  devUnlocked: boolean;
  /** Review with the four-choice test instead of flash cards. */
  quizMode: boolean;
  /** Review with sentences (the word left out of an example); wins over quizMode. */
  sentenceMode: boolean;
  /**
   * The test and the sentences taking turns (the default); quizMode and sentenceMode win over
   * it, and with all three off the review uses flash cards.
   */
  mixedMode: boolean;
  /** Took part in the weekly league: nothing is asked of the server for it before that. */
  leagueJoined: boolean;
  /** One-time tips already shown (e.g. 'four-grades'). */
  tipsSeen: string[];
  /** The highest player level already congratulated on. */
  levelSeen: number;
  /** Demo/dev: XP added to the earned total (e.g. to show a high level). */
  xpBonus: number;
  reading?: ReadingSettings;
  readingXp?: ReadingXp;
}

/** Materialized card state; can always be rebuilt from the review log. */
export interface CardProgress {
  wordId: Id;
  lang: LangCode;
  card: CardState;
  dueAt: number;
  /** Id of the last event applied, to detect a stale snapshot. */
  lastEventId: Id;
}

export interface ReviewEvent {
  id: Id;
  wordId: Id;
  at: number;
  grade: Grade;
  format: ExerciseFormat;
  responseMs: number;
  /** First ever review of the card: counts against the daily new-card limit. */
  wasNew: boolean;
  /** r_eff used for this review: needed to replay intervals exactly. */
  retention: number;
  xp: number;
  /**
   * "placement": the learner marked the word as known in the onboarding level check.
   * It schedules the card like a review but is not study activity: no XP, no daily limits.
   */
  kind?: 'placement' | 'mixed';
}

export interface DailyStats {
  /** Local date YYYY-MM-DD. */
  date: string;
  reviews: number;
  newCards: number;
  correct: number;
  xp: number;
}

export interface GamificationState {
  xpTotal: number;
  streakDays: number;
  streakFreezes: number;
  /** Local date of the last day the goal was met. */
  lastGoalDate: string | null;
  achievements: Record<Id, number>;
  inventory: Id[];
  equipped: Partial<Record<string, Id>>;
  /** Unlockable cosmetics the learner has already seen opened (the rest are shown as new). */
  wardrobeSeen: Id[];
  /** The circle around the character's head; unset: the default one. */
  avatarFrame?: AvatarFrame;
}

/** Read-only content shipped with the app: built-in decks and their words. */
export interface BuiltinCatalog {
  decks: readonly Deck[];
  words: readonly Word[];
}
