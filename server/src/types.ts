export type RoomStatus = 'waiting' | 'live' | 'ended';

export interface TranscriptSegment {
  id: string;
  text: string;
  timestamp: number;
  offsetMs: number;
  translations: Record<string, string>;
}

export interface UnansweredQuestion {
  id: string;
  question: string;
  originalQuestion?: string;
  authorName?: string;
  answered?: boolean;
  language: string;
  hasAudio?: boolean;
  createdAt: number;
}

export interface Room {
  id: string;
  title: string;
  speakerName: string;
  eventName?: string;
  sourceLanguage: string;
  scheduledStart?: string;
  glossary?: string;
  speakerToken?: string;
  status: RoomStatus;
  createdAt: number;
  startedAt?: number;
  endedAt?: number;
  segments: TranscriptSegment[];
  summaries: Record<string, string>;
  unansweredQuestions: UnansweredQuestion[];
  hasAudio?: boolean;
  audioMimeType?: string;
}

export interface LanguageOption {
  code: string;
  name: string;
  speechRecognitionLocale: string;
}

export const SUPPORTED_LANGUAGES: LanguageOption[] = [
  { code: 'es', name: 'Español', speechRecognitionLocale: 'es-AR' },
  { code: 'en', name: 'English', speechRecognitionLocale: 'en-US' },
  { code: 'pt', name: 'Português', speechRecognitionLocale: 'pt-BR' },
  { code: 'fr', name: 'Français', speechRecognitionLocale: 'fr-FR' },
  { code: 'de', name: 'Deutsch', speechRecognitionLocale: 'de-DE' },
  { code: 'it', name: 'Italiano', speechRecognitionLocale: 'it-IT' },
  { code: 'ja', name: '日本語', speechRecognitionLocale: 'ja-JP' },
  { code: 'zh', name: '中文', speechRecognitionLocale: 'zh-CN' },
];

export function getLanguageName(code: string): string {
  return SUPPORTED_LANGUAGES.find((l) => l.code === code)?.name ?? code;
}
