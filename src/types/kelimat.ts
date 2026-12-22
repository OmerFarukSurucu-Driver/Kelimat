export type SRSStatus = 'new' | 'learning' | 'review' | 'relearning';
export type SRSRating = 'again' | 'hard' | 'good' | 'easy';
export type ActiveTab = 'daily' | 'tags' | 'graph' | 'anki';

export interface SRSState {
  status: SRSStatus;
  nextReview: number;
  interval: number;
  easeFactor: number;
  reps: number;
  lapses: number;
  /** Current step index within Anki learning/relearning steps (0-based) */
  stepIndex?: number;
  /** Interval before a lapse so relearning recovers proportionally (Anki lapse rule) */
  prevInterval?: number;
  /** Timestamp of the last review (used for daily new-card quota & study stats) */
  lastReviewedAt?: number;
}

export interface Morphology {
  root: string;
  forms: string;
  preposition: string;
}

export interface PrepositionUsage {
  preposition: string;
  meaning: string;
}

export interface PressContext {
  id: string;
  sentence: string;
  source: string;
  category: string;
  date: string;
  url?: string;
  note?: string;
}

export interface YouTubeClip {
  id: string;
  videoId: string;
  title: string;
  startSec: number;
  endSec: number;
  transcript?: string;
}

export interface PressSource {
  id: string;
  name: string;
  domain: string;
  type: 'google' | 'youglish' | 'reverso';
}

export interface WordEntry {
  id: string;
  word: string;
  wordPlain: string;
  meaning: string;
  nuance?: string;
  dateKey: string;
  createdAt: number;
  typeTags: string[];
  domainTags: string[];
  morphology: Morphology;
  prepositionUsages?: PrepositionUsage[];
  synonyms: string[];
  antonyms: string[];
  audioBlob?: Blob;
  audioUrl?: string;
  audioPath?: string;
  imageBlob?: Blob;
  imageUrl?: string;
  imagePath?: string;
  imageCredit?: string;
  youtubeClips?: YouTubeClip[];
  contexts: PressContext[];
  srs: SRSState;
}

export interface DueStats {
  /** New cards available today (capped by daily new limit) */
  newCount: number;
  /** Total unseen new cards across the whole deck */
  totalNewCount: number;
  /** Learning + relearning cards due now (or within Anki 20-min learn-ahead window) */
  learningCount: number;
  /** Learning + relearning cards whose timer has strictly elapsed (nextReview <= now) */
  learningDueNow: number;
  /** Graduated review cards due today */
  reviewCount: number;
  /** Total actionable cards in today's due session */
  totalDue: number;
  /** Earliest upcoming nextReview timestamp among future scheduled cards (if any) */
  nextDueAt: number | null;
}

export interface HighlightSegment {
  text: string;
  match: boolean;
}
