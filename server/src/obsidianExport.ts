import fs from 'node:fs';
import path from 'node:path';
import { getLanguageName, Room } from './types.js';

function formatOffset(ms: number): string {
  const totalSec = Math.floor(ms / 1000);
  const min = Math.floor(totalSec / 60)
    .toString()
    .padStart(2, '0');
  const sec = (totalSec % 60).toString().padStart(2, '0');
  return `${min}:${sec}`;
}

function formatIsoDate(timestamp: number): string {
  const d = new Date(timestamp);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function escapeYamlString(raw: string): string {
  return raw.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, ' ').trim();
}

function sanitizeFileName(raw: string): string {
  return raw
    .replace(/[\\/:*?"<>|#^\]]+/g, ' ')
    .replace(/\[/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
}

export function buildServerObsidianMarkdown(room: Room): string {
  const lang = room.sourceLanguage;
  const dateStr = formatIsoDate(room.startedAt || room.createdAt);
  const langName = getLanguageName(lang);
  const summaryText = room.summaries?.[lang]?.trim();
  const eventName = room.eventName?.trim() || '';

  const lines: string[] = [
    '---',
    'tipo: charla',
    `fecha: ${dateStr}`,
    `evento: "${escapeYamlString(eventName)}"`,
    `orador: "${escapeYamlString(room.speakerName)}"`,
    `idioma_origen: ${room.sourceLanguage}`,
    `sala: ${room.id}`,
    'tags: [charla]',
    '---',
    '',
    `# ${room.title}`,
    '',
    `- **Orador:** ${room.speakerName}`,
    ...(eventName ? [`- **Evento:** ${eventName}`] : []),
    `- **Idioma:** ${langName}`,
    `- **Código de sala:** ${room.id}`,
  ];

  if (room.scheduledStart) {
    lines.push(`- **Inicio programado:** ${room.scheduledStart} hs`);
  }

  lines.push('', '## Resumen', '');
  lines.push(summaryText || '- *Resumen no generado aún.*');

  lines.push('', '## Preguntas pendientes para el orador', '');
  if (room.unansweredQuestions.length > 0) {
    for (const q of room.unansweredQuestions) {
      const check = q.answered ? 'x' : ' ';
      const author = q.authorName ? ` *(${q.authorName})*` : '';
      lines.push(`- [${check}] ${q.question}${author}`);
    }
  } else {
    lines.push('- *Sin preguntas pendientes.*');
  }

  lines.push('', '## Transcripción', '');
  if (room.segments.length > 0) {
    for (const seg of room.segments) {
      lines.push(`**[${formatOffset(seg.offsetMs)}]** ${seg.text}`);
    }
  } else {
    lines.push('> *Sin segmentos registrados.*');
  }

  return `${lines.join('\n')}\n`;
}

/**
 * Saves the finalized talk note into `OBSIDIAN_CHARLAS_DIR` when configured in `server/.env`.
 */
export async function saveTalkToObsidianDir(room: Room): Promise<string | null> {
  const rawDir = process.env.OBSIDIAN_CHARLAS_DIR?.trim();
  if (!rawDir) return null;

  const targetDir = path.resolve(rawDir);
  if (!fs.existsSync(targetDir)) {
    console.warn(`OBSIDIAN_CHARLAS_DIR no existe: ${targetDir}`);
    return null;
  }

  const dateStr = formatIsoDate(room.startedAt || room.createdAt);
  const safeTitle = sanitizeFileName(room.title) || `Charla ${room.id}`;
  const filePath = path.join(targetDir, `${dateStr} - ${safeTitle}.md`);
  const content = buildServerObsidianMarkdown(room);

  await fs.promises.writeFile(filePath, content, 'utf-8');
  return filePath;
}
