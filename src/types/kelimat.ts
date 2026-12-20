export type SRSStatus = 'new' | 'learning' | 'review';
export type SRSRating = 'again' | 'hard' | 'good' | 'easy';
export type ActiveTab = 'daily' | 'tags' | 'anki';

export interface SRSState {
  status: SRSStatus;
  nextReview: number;
  interval: number;
  easeFactor: number;
  reps: number;
  lapses: number;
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
  newCount: number;
  learningCount: number;
  reviewCount: number;
  totalDue: number;
}

export interface HighlightSegment {
  text: string;
  match: boolean;
}
