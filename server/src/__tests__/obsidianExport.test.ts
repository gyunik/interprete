import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  buildServerObsidianMarkdown,
  saveTalkToObsidianDir,
} from '../obsidianExport.js';
import { Room } from '../types.js';

function makeSampleRoom(): Room {
  return {
    id: 'ABC123',
    title: 'Charla: Obsidian / Notas?',
    speakerName: 'Laura "Dev" Gómez',
    eventName: 'Nerdearla 2026',
    sourceLanguage: 'es',
    scheduledStart: '18:30',
    status: 'ended',
    createdAt: new Date(2026, 11, 31, 18, 0, 0).getTime(),
    startedAt: new Date(2026, 11, 31, 18, 30, 0).getTime(),
    segments: [
      {
        id: 's1',
        text: 'Bienvenidos a la charla.',
        timestamp: 1000,
        offsetMs: 0,
        translations: {},
      },
      {
        id: 's2',
        text: 'Cerramos con preguntas.',
        timestamp: 66000,
        offsetMs: 65000,
        translations: {},
      },
    ],
    summaries: {
      es: '- Punto clave 1',
    },
    unansweredQuestions: [
      {
        id: 'q1',
        question: '¿Comparten el repo?',
        authorName: 'Juan',
        answered: true,
        language: 'es',
        createdAt: 2000,
      },
    ],
  };
}

describe('obsidianExport', () => {
  it('renders YAML frontmatter and structured sections', () => {
    const md = buildServerObsidianMarkdown(makeSampleRoom());

    assert.match(md, /^---\ntipo: charla\nfecha: 2026-12-31\n/);
    assert.ok(md.includes('evento: "Nerdearla 2026"'));
    assert.ok(md.includes('orador: "Laura \\"Dev\\" Gómez"'));
    assert.ok(md.includes('## Resumen\n\n- Punto clave 1'));
    assert.ok(md.includes('- [x] ¿Comparten el repo? *(Juan)*'));
    assert.ok(md.includes('**[00:00]** Bienvenidos a la charla.'));
    assert.ok(md.includes('**[01:05]** Cerramos con preguntas.'));
  });

  it('writes markdown file to OBSIDIAN_CHARLAS_DIR when configured and existing', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'interprete-obsidian-'));
    const prevEnv = process.env.OBSIDIAN_CHARLAS_DIR;
    try {
      process.env.OBSIDIAN_CHARLAS_DIR = tmpDir;
      const savedPath = await saveTalkToObsidianDir(makeSampleRoom());

      assert.ok(savedPath);
      assert.equal(path.dirname(savedPath), tmpDir);
      assert.equal(
        path.basename(savedPath),
        '2026-12-31 - Charla Obsidian Notas.md'
      );
      const fileContent = fs.readFileSync(savedPath, 'utf-8');
      assert.ok(fileContent.includes('# Charla: Obsidian / Notas?'));

      delete process.env.OBSIDIAN_CHARLAS_DIR;
      const skipped = await saveTalkToObsidianDir(makeSampleRoom());
      assert.equal(skipped, null);
    } finally {
      if (prevEnv === undefined) {
        delete process.env.OBSIDIAN_CHARLAS_DIR;
      } else {
        process.env.OBSIDIAN_CHARLAS_DIR = prevEnv;
      }
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
