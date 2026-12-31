import { describe, expect, it } from 'vitest';
import {
  buildObsidianFileName,
  buildObsidianMarkdown,
  buildObsidianUri,
  buildTranscriptMarkdown,
} from '../exportTalk';
import { Room } from '../types';

function makeRoom(): Room {
  return {
    id: 'K7M4P2',
    title: 'IA: Tendencias / 2026?',
    speakerName: 'Laura Gómez',
    eventName: 'AI Summit',
    sourceLanguage: 'es',
    scheduledStart: '10:00',
    status: 'ended',
    createdAt: new Date(2026, 11, 31, 9, 50, 0).getTime(),
    startedAt: new Date(2026, 11, 31, 10, 0, 0).getTime(),
    segments: [
      {
        id: 'seg-1',
        text: 'Hola a todos.',
        timestamp: 1000,
        offsetMs: 0,
        translations: { en: 'Hello everyone.' },
      },
    ],
    summaries: {
      en: '- Key takeaway',
    },
    unansweredQuestions: [
      {
        id: 'q1',
        question: 'Can you share the slides?',
        originalQuestion: '¿Podés compartir las diapositivas?',
        authorName: 'Mark',
        answered: false,
        language: 'en',
        createdAt: 5000,
      },
    ],
  };
}

describe('exportTalk', () => {
  it('sanitizes Obsidian filename with ISO date prefix', () => {
    expect(buildObsidianFileName(makeRoom())).toBe('2026-12-31 - IA Tendencias 2026');
  });

  it('builds Obsidian markdown with Q&A pairs and translated transcript', () => {
    const md = buildObsidianMarkdown({
      room: makeRoom(),
      language: 'en',
      includeOriginal: true,
      summaryText: '- Key takeaway',
      qaPairs: [{ question: 'Main topic?', answer: 'Practical AI.' }],
    });

    expect(md).toContain('evento: "AI Summit"');
    expect(md).toContain('idioma_origen: es');
    expect(md).toContain('idioma_nota: en');
    expect(md).toContain('- **Pregunta:** Main topic?');
    expect(md).toContain('  - **Respuesta:** Practical AI.');
    expect(md).toContain('- [ ] Can you share the slides? *(Mark)*');
    expect(md).toContain('**[00:00]** Hello everyone.');
    expect(md).toContain('> *Original:* Hola a todos.');
  });

  it('builds Obsidian URI and flags long payloads', () => {
    const shortRes = buildObsidianUri({
      vault: 'Interprete',
      filePath: '04 - Charlas/Nota',
      content: '# Hola',
    });
    expect(shortRes.exceedsLimit).toBe(false);
    expect(shortRes.uri).toContain('obsidian://new?vault=Interprete');

    const longRes = buildObsidianUri({
      filePath: '04 - Charlas/Nota',
      content: 'a'.repeat(8000),
    });
    expect(longRes.exceedsLimit).toBe(true);
  });

  it('builds standard transcript markdown', () => {
    const md = buildTranscriptMarkdown({
      room: makeRoom(),
      language: 'en',
      summaryText: '- Summary line',
    });
    expect(md).toContain('# IA: Tendencias / 2026?');
    expect(md).toContain('## Resumen');
    expect(md).toContain('**[00:00]** Hello everyone.');
    expect(md).toContain('## Preguntas pendientes de la audiencia');
  });
});
