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

export interface RoomHistoryItem {
  id: string;
  title: string;
  speakerName: string;
  eventName?: string;
  sourceLanguage: string;
  scheduledStart?: string;
  status: RoomStatus;
  createdAt: number;
  startedAt?: number;
  endedAt?: number;
  segmentCount: number;
  unansweredCount: number;
  hasAudio?: boolean;
}

export interface RoomStats {
  listenerCount: number;
  activeLanguages: string[];
}

export interface LanguageOption {
  code: string;
  name: string;
  countryLabel: string;
  speechRecognitionLocale: string;
}

export const SUPPORTED_LANGUAGES: LanguageOption[] = [
  { code: 'es', name: 'Español', countryLabel: 'España / Latam', speechRecognitionLocale: 'es-AR' },
  { code: 'en', name: 'English', countryLabel: 'Reino Unido / EE.UU.', speechRecognitionLocale: 'en-US' },
  { code: 'pt', name: 'Português', countryLabel: 'Brasil', speechRecognitionLocale: 'pt-BR' },
  { code: 'fr', name: 'Français', countryLabel: 'Francia', speechRecognitionLocale: 'fr-FR' },
  { code: 'de', name: 'Deutsch', countryLabel: 'Alemania', speechRecognitionLocale: 'de-DE' },
  { code: 'it', name: 'Italiano', countryLabel: 'Italia', speechRecognitionLocale: 'it-IT' },
  { code: 'ja', name: '日本語', countryLabel: 'Japón', speechRecognitionLocale: 'ja-JP' },
  { code: 'zh', name: '中文', countryLabel: 'China', speechRecognitionLocale: 'zh-CN' },
];

export function getLanguageOption(code: string): LanguageOption {
  return (
    SUPPORTED_LANGUAGES.find((l) => l.code === code) ?? SUPPORTED_LANGUAGES[0]
  );
}
