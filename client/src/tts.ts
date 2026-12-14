import { getLanguageOption } from './types';

const MAX_QUEUE_SIZE = 4;

export function isTtsSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'speechSynthesis' in window &&
    typeof SpeechSynthesisUtterance !== 'undefined'
  );
}

function pickBestVoice(locale: string): SpeechSynthesisVoice | null {
  if (!isTtsSupported()) return null;
  const voices = window.speechSynthesis.getVoices();
  if (!voices.length) return null;

  const normalized = locale.toLowerCase();
  const langPrefix = normalized.split('-')[0];

  const exact = voices.find((v) => v.lang.toLowerCase() === normalized);
  if (exact) return exact;

  const prefixMatch = voices.find((v) =>
    v.lang.toLowerCase().startsWith(langPrefix)
  );
  return prefixMatch ?? null;
}

export class LiveSpeechQueue {
  private queue: Array<{ text: string; lang: string }> = [];
  private speaking = false;
  private rate = 1.15;
  private onSpeakingChange?: (speaking: boolean) => void;

  constructor(onSpeakingChange?: (speaking: boolean) => void) {
    this.onSpeakingChange = onSpeakingChange;
  }

  setRate(rate: number): void {
    this.rate = rate;
  }

  unlock(): void {
    if (!isTtsSupported()) return;
    try {
      window.speechSynthesis.cancel();
      const primer = new SpeechSynthesisUtterance('');
      primer.volume = 0;
      window.speechSynthesis.speak(primer);
    } catch {
      // Ignore unlock errors on restricted browsers
    }
  }

  enqueue(text: string, languageCode: string): void {
    const clean = text.trim();
    if (!clean || !isTtsSupported()) return;

    // Keep queue bounded so live audio does not fall far behind the speaker
    if (this.queue.length >= MAX_QUEUE_SIZE) {
      this.queue.shift();
    }

    this.queue.push({ text: clean, lang: languageCode });
    if (!this.speaking) {
      this.playNext();
    }
  }

  clear(): void {
    this.queue = [];
    this.speaking = false;
    this.onSpeakingChange?.(false);
    if (isTtsSupported()) {
      window.speechSynthesis.cancel();
    }
  }

  private playNext(): void {
    if (!isTtsSupported()) return;

    const next = this.queue.shift();
    if (!next) {
      this.speaking = false;
      this.onSpeakingChange?.(false);
      return;
    }

    this.speaking = true;
    this.onSpeakingChange?.(true);

    const locale = getLanguageOption(next.lang).speechRecognitionLocale;
    const utterance = new SpeechSynthesisUtterance(next.text);
    utterance.lang = locale;
    utterance.rate = this.rate;

    const voice = pickBestVoice(locale);
    if (voice) {
      utterance.voice = voice;
    }

    const finish = () => {
      this.playNext();
    };

    utterance.onend = finish;
    utterance.onerror = finish;

    try {
      window.speechSynthesis.speak(utterance);
    } catch {
      finish();
    }
  }
}
