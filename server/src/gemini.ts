import { GoogleGenAI, Type } from '@google/genai';
import { getLanguageName, Room } from './types.js';

const MODEL = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';

function getClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'tu_api_key_de_google_ai_studio') {
    return null;
  }
  return new GoogleGenAI({ apiKey });
}

export function isGeminiConfigured(): boolean {
  return getClient() !== null;
}

function formatOffset(ms: number): string {
  const totalSec = Math.floor(ms / 1000);
  const min = Math.floor(totalSec / 60)
    .toString()
    .padStart(2, '0');
  const sec = (totalSec % 60).toString().padStart(2, '0');
  return `${min}:${sec}`;
}

export function formatTranscriptForPrompt(room: Room): string {
  if (room.segments.length === 0) return '';
  return room.segments
    .map((s) => `[${formatOffset(s.offsetMs)}] ${s.text}`)
    .join('\n');
}

function formatGlossaryBlock(glossary?: string): string {
  const cleaned = glossary?.trim();
  if (!cleaned) return '';
  return `\nImportant glossary / proper nouns / domain terms to preserve accurately (do NOT mistranslate): ${cleaned}\n`;
}

export async function translateSegmentBatch(
  text: string,
  sourceLang: string,
  targetLangs: string[],
  glossary?: string
): Promise<Record<string, string>> {
  const uniqueTargets = Array.from(
    new Set(targetLangs.filter((lang) => lang && lang !== sourceLang))
  );
  if (uniqueTargets.length === 0) {
    return {};
  }

  const ai = getClient();
  if (!ai) {
    return {};
  }

  const sourceName = getLanguageName(sourceLang);
  const targetDescriptions = uniqueTargets
    .map((code) => `"${code}": "${getLanguageName(code)}"`)
    .join(', ');
  const glossaryNote = formatGlossaryBlock(glossary);

  try {
    const response = await ai.models.generateContent({
      model: MODEL,
      contents: `Translate the following live speech segment from ${sourceName} (${sourceLang}) into each requested target language. Keep the tone natural, accurate, and concise for live event subtitles.${glossaryNote}
Target languages map: { ${targetDescriptions} }

Segment:
"""
${text}
"""

Return ONLY a JSON object mapping each target language code to its translated string.`,
      config: {
        temperature: 0.1,
        responseMimeType: 'application/json',
      },
    });

    const raw = response.text?.trim();
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const result: Record<string, string> = {};
    for (const code of uniqueTargets) {
      const value = parsed[code];
      if (typeof value === 'string' && value.trim()) {
        result[code] = value.trim();
      }
    }
    return result;
  } catch (err) {
    console.error('Gemini translation error:', err);
    return {};
  }
}

export async function translateHistoryBatch(
  segments: { id: string; text: string }[],
  sourceLang: string,
  targetLang: string,
  glossary?: string
): Promise<Record<string, string>> {
  if (segments.length === 0 || sourceLang === targetLang) return {};
  const ai = getClient();
  if (!ai) return {};

  const sourceName = getLanguageName(sourceLang);
  const targetName = getLanguageName(targetLang);
  const glossaryNote = formatGlossaryBlock(glossary);

  try {
    const response = await ai.models.generateContent({
      model: MODEL,
      contents: `Translate these live talk segments from ${sourceName} (${sourceLang}) into ${targetName} (${targetLang}).${glossaryNote}
Return ONLY a JSON object where each key is the segment "id" and the value is the translated text.

Segments:
${JSON.stringify(segments)}`,
      config: {
        temperature: 0.1,
        responseMimeType: 'application/json',
      },
    });

    const raw = response.text?.trim();
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const result: Record<string, string> = {};
    for (const seg of segments) {
      const val = parsed[seg.id];
      if (typeof val === 'string' && val.trim()) {
        result[seg.id] = val.trim();
      }
    }
    return result;
  } catch (err) {
    console.error('Gemini history translation error:', err);
    return {};
  }
}

export async function generateTalkSummary(
  room: Room,
  targetLang: string
): Promise<string> {
  const transcript = formatTranscriptForPrompt(room);
  if (!transcript) {
    throw new Error('La charla todavía no tiene contenido transcrito para resumir.');
  }

  const ai = getClient();
  if (!ai) {
    throw new Error(
      'Falta configurar GEMINI_API_KEY en server/.env para generar el resumen.'
    );
  }

  const targetName = getLanguageName(targetLang);
  const sourceName = getLanguageName(room.sourceLanguage);
  const glossaryNote = formatGlossaryBlock(room.glossary);

  const response = await ai.models.generateContent({
    model: MODEL,
    contents: `Sos un asistente especializado en resumir charlas y conferencias.
A continuación tenés la transcripción completa de la charla "${room.title}" dada por ${room.speakerName} (idioma original: ${sourceName}).${glossaryNote}

Generá un resumen claro y estructurado en **${targetName}** usando Markdown, basándote ÚNICAMENTE en lo que dijo el orador. No agregues datos externos ni suposiciones.

Estructura sugerida:
### Idea principal
(2 a 3 oraciones)

### Puntos clave tratados
- (viñetas concretas con los temas y argumentos mencionados)

### Conclusiones o llamados a la acción
- (solo si el orador los mencionó; si no, omitir esta sección)

Transcripción:
"""
${transcript}
"""`,
    config: {
      temperature: 0.2,
    },
  });

  const text = response.text?.trim();
  if (!text) {
    throw new Error('No se recibió respuesta de Gemini al generar el resumen.');
  }
  return text;
}

export interface ChatTurn {
  role: 'user' | 'assistant';
  text: string;
}

export async function answerGroundedQuestion(
  room: Room,
  question: string,
  targetLang: string,
  history: ChatTurn[] = []
): Promise<{ answer: string; grounded: boolean }> {
  const transcript = formatTranscriptForPrompt(room);
  if (!transcript) {
    return {
      grounded: false,
      answer:
        'Todavía no hay transcripción registrada de esta charla para poder responder.',
    };
  }

  const ai = getClient();
  if (!ai) {
    throw new Error(
      'Falta configurar GEMINI_API_KEY en server/.env para usar el chat Q&A.'
    );
  }

  const targetName = getLanguageName(targetLang);
  const glossaryNote = formatGlossaryBlock(room.glossary);
  const recentHistory = history
    .slice(-6)
    .map((h) => `${h.role === 'user' ? 'Asistente' : 'IA'}: ${h.text}`)
    .join('\n');

  const response = await ai.models.generateContent({
    model: MODEL,
    contents: `You are a strict, transcript-only Q&A assistant for the talk "${room.title}" by ${room.speakerName}.${glossaryNote}

RULES (MANDATORY):
1. Answer ONLY using facts, opinions, examples, and statements explicitly present in the TRANSCRIPT below.
2. NEVER use outside knowledge, general facts, or assumptions to fill in gaps.
3. Respond in **${targetName}** (${targetLang}).
4. If the transcript covers the question (directly or via clear reasoning from what the speaker said), set "grounded": true and answer clearly, referencing relevant timestamps like [MM:SS] when helpful.
5. If the speaker did NOT talk about that topic or there is not enough information in the transcript to answer truthfully, set "grounded": false and explain politely in ${targetName} that the speaker did not address that point during the talk.

TRANSCRIPT:
"""
${transcript}
"""

${recentHistory ? `RECENT CONVERSATION:\n${recentHistory}\n` : ''}
USER QUESTION:
"""
${question}
"""`,
    config: {
      temperature: 0.1,
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          grounded: {
            type: Type.BOOLEAN,
            description:
              'True only if the answer is directly supported by the transcript; false if the speaker did not cover it.',
          },
          answer: {
            type: Type.STRING,
            description: `The response in ${targetName}.`,
          },
        },
        required: ['grounded', 'answer'],
      },
    },
  });

  const raw = response.text?.trim();
  if (!raw) {
    throw new Error('No se recibió respuesta de Gemini.');
  }
  const parsed = JSON.parse(raw) as { grounded: boolean; answer: string };
  return {
    grounded: Boolean(parsed.grounded),
    answer: parsed.answer,
  };
}

export async function transcribeAndTranslateVoiceQuestion(
  audioBuffer: Buffer,
  mimeType: string,
  listenerLang: string,
  speakerLang: string,
  glossary?: string
): Promise<{ originalText: string; translatedText: string }> {
  const ai = getClient();
  if (!ai) {
    throw new Error(
      'Falta configurar GEMINI_API_KEY en server/.env para transcribir preguntas de voz.'
    );
  }

  const listenerLangName = getLanguageName(listenerLang);
  const speakerLangName = getLanguageName(speakerLang);
  const sameLanguage = listenerLang === speakerLang;
  const cleanMime = mimeType.split(';')[0].trim() || 'audio/webm';
  const glossaryNote = formatGlossaryBlock(glossary);

  const prompt = sameLanguage
    ? `Transcribe faithfully what the audience member asks in this short audio recording (expected language: ${listenerLangName}).${glossaryNote} Return JSON with "originalText" and "translatedText" both containing that exact transcription. If there is only silence, background noise, or nothing intelligible, return empty strings for both.`
    : `1) Transcribe faithfully what the audience member asks in this short audio recording (expected language: ${listenerLangName}) into "originalText".
2) Translate that question naturally into ${speakerLangName} (${speakerLang}) for the speaker into "translatedText".${glossaryNote}
If there is only silence, background noise, or nothing intelligible, return empty strings for both.`;

  const response = await ai.models.generateContent({
    model: MODEL,
    contents: [
      {
        inlineData: {
          mimeType: cleanMime,
          data: audioBuffer.toString('base64'),
        },
      },
      { text: prompt },
    ],
    config: {
      temperature: 0.1,
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          originalText: { type: Type.STRING },
          translatedText: { type: Type.STRING },
        },
        required: ['originalText', 'translatedText'],
      },
    },
  });

  const raw = response.text?.trim();
  if (!raw) {
    throw new Error('No se recibió transcripción de Gemini.');
  }
  const parsed = JSON.parse(raw) as {
    originalText?: string;
    translatedText?: string;
  };
  const originalText = (parsed.originalText || '').trim();
  const translatedText = (parsed.translatedText || originalText).trim();
  return { originalText, translatedText };
}

export async function transcribeSpeakerAudioClip(
  audioBuffer: Buffer,
  mimeType: string,
  sourceLang: string,
  glossary?: string
): Promise<string> {
  const ai = getClient();
  if (!ai) {
    throw new Error(
      'Falta configurar GEMINI_API_KEY en server/.env para transcribir audio.'
    );
  }

  const langName = getLanguageName(sourceLang);
  const cleanMime = mimeType.split(';')[0].trim() || 'audio/webm';
  const glossaryNote = formatGlossaryBlock(glossary);

  const response = await ai.models.generateContent({
    model: MODEL,
    contents: [
      {
        inlineData: {
          mimeType: cleanMime,
          data: audioBuffer.toString('base64'),
        },
      },
      {
        text: `Transcribe verbatim what the speaker says in this short talk audio clip (expected language: ${langName}, code: ${sourceLang}).${glossaryNote}
Return JSON with "text" containing only the exact spoken words, properly punctuated.
If there is only silence, breathing, applause, or unintelligible background noise, return an empty string "". Never invent or guess words.`,
      },
    ],
    config: {
      temperature: 0,
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          text: { type: Type.STRING },
        },
        required: ['text'],
      },
    },
  });

  const raw = response.text?.trim();
  if (!raw) return '';
  const parsed = JSON.parse(raw) as { text?: string };
  return (parsed.text || '').trim();
}

export async function testGeminiKey(): Promise<{ ok: boolean; error?: string }> {
  const ai = getClient();
  if (!ai) {
    return { ok: false, error: 'GEMINI_API_KEY no configurada' };
  }
  try {
    const res = await ai.models.generateContent({
      model: MODEL,
      contents: 'Respond with exactly: OK',
    });
    return { ok: Boolean(res.text) };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, error: message };
  }
}
