import { getLanguageOption, Room } from './types';

function formatOffset(ms: number): string {
  const totalSec = Math.floor(ms / 1000);
  const min = Math.floor(totalSec / 60)
    .toString()
    .padStart(2, '0');
  const sec = (totalSec % 60).toString().padStart(2, '0');
  return `${min}:${sec}`;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function simpleMarkdownToHtml(md: string): string {
  const lines = md.split('\n');
  const out: string[] = [];
  let inList = false;

  const closeList = () => {
    if (inList) {
      out.push('</ul>');
      inList = false;
    }
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      closeList();
      continue;
    }
    if (line.startsWith('### ')) {
      closeList();
      out.push(`<h3>${escapeHtml(line.slice(4))}</h3>`);
    } else if (line.startsWith('## ')) {
      closeList();
      out.push(`<h2>${escapeHtml(line.slice(3))}</h2>`);
    } else if (line.startsWith('- ') || line.startsWith('* ')) {
      if (!inList) {
        out.push('<ul>');
        inList = true;
      }
      out.push(
        `<li>${escapeHtml(line.slice(2)).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')}</li>`
      );
    } else {
      closeList();
      out.push(
        `<p>${escapeHtml(line).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')}</p>`
      );
    }
  }
  closeList();
  return out.join('\n');
}

export function downloadMarkdownFile(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function buildTranscriptMarkdown(params: {
  room: Room;
  language: string;
  includeOriginal?: boolean;
  summaryText?: string;
}): string {
  const { room, language, includeOriginal = false, summaryText } = params;
  const langName = getLanguageOption(language).name;
  const isTranslated = language !== room.sourceLanguage;

  const lines = [
    `# ${room.title}`,
    `- **Orador:** ${room.speakerName}`,
    `- **Idioma:** ${langName}`,
    `- **Código de sala:** ${room.id}`,
  ];
  if (room.scheduledStart) {
    lines.push(`- **Inicio programado:** ${room.scheduledStart} hs`);
  }

  if (summaryText?.trim()) {
    lines.push('', '## Resumen', '', summaryText.trim());
  }

  lines.push('', '## Transcripción', '');
  for (const seg of room.segments) {
    const text = seg.translations[language] || seg.text;
    lines.push(`**[${formatOffset(seg.offsetMs)}]** ${text}`);
    if (includeOriginal && isTranslated && seg.translations[language]) {
      lines.push(`> *Original:* ${seg.text}`);
    }
  }

  if (room.unansweredQuestions.length > 0) {
    lines.push('', '## Preguntas pendientes de la audiencia', '');
    room.unansweredQuestions.forEach((q, idx) => {
      lines.push(`${idx + 1}. ${q.question}`);
    });
  }

  return `${lines.join('\n')}\n`;
}

export function exportTalkAsPdf(params: {
  room: Room;
  language: string;
  summaryText?: string;
  includeOriginal?: boolean;
}): void {
  const { room, language, summaryText, includeOriginal = false } = params;
  const langName = getLanguageOption(language).name;
  const isTranslated = language !== room.sourceLanguage;
  const dateStr = new Date(room.startedAt || room.createdAt).toLocaleDateString(
    'es-AR',
    { year: 'numeric', month: 'long', day: 'numeric' }
  );

  const transcriptHtml = room.segments
    .map((seg) => {
      const text = seg.translations[language] || seg.text;
      const origHtml =
        includeOriginal && isTranslated && seg.translations[language]
          ? `<div class="orig">${escapeHtml(seg.text)}</div>`
          : '';
      return `<div class="seg"><span class="ts">${formatOffset(seg.offsetMs)}</span><div class="seg-body"><div>${escapeHtml(text)}</div>${origHtml}</div></div>`;
    })
    .join('\n');

  const summaryHtml = summaryText?.trim()
    ? `<section class="card"><h2>Resumen</h2>${simpleMarkdownToHtml(summaryText)}</section>`
    : '';

  const questionsHtml =
    room.unansweredQuestions.length > 0
      ? `<section class="card"><h2>Preguntas pendientes de la audiencia</h2><ol>${room.unansweredQuestions
          .map((q) => `<li>${escapeHtml(q.question)}</li>`)
          .join('')}</ol></section>`
      : '';

  const html = `<!doctype html>
<html lang="${escapeHtml(language)}">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(room.title)} — Interprete</title>
  <style>
    * { box-sizing: border-box; }
    body {
      font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
      color: #111827;
      margin: 0;
      padding: 28px 34px;
      line-height: 1.55;
      font-size: 11pt;
    }
    header {
      border-bottom: 2px solid #4f46e5;
      padding-bottom: 14px;
      margin-bottom: 20px;
    }
    .brand {
      font-size: 9pt;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.08em;
      color: #4f46e5;
      margin-bottom: 6px;
    }
    h1 {
      margin: 0 0 8px 0;
      font-size: 19pt;
      line-height: 1.2;
      color: #0f172a;
    }
    .meta {
      display: flex;
      flex-wrap: wrap;
      gap: 14px;
      font-size: 9.5pt;
      color: #475569;
    }
    .card {
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      border-radius: 8px;
      padding: 14px 16px;
      margin-bottom: 18px;
    }
    h2 {
      font-size: 12.5pt;
      margin: 0 0 10px 0;
      color: #1e293b;
      border-bottom: 1px solid #e2e8f0;
      padding-bottom: 4px;
    }
    h3 { font-size: 10.5pt; margin: 10px 0 4px 0; color: #334155; }
    p { margin: 0 0 8px 0; }
    ul, ol { margin: 4px 0 8px 18px; padding: 0; }
    li { margin-bottom: 4px; }
    .seg {
      display: flex;
      gap: 12px;
      padding: 6px 0;
      border-bottom: 1px solid #f1f5f9;
      page-break-inside: avoid;
    }
    .ts {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 9pt;
      color: #4f46e5;
      font-weight: 600;
      min-width: 44px;
      padding-top: 2px;
    }
    .seg-body { flex: 1; }
    .orig {
      margin-top: 3px;
      font-size: 9.5pt;
      color: #64748b;
      font-style: italic;
    }
    footer {
      margin-top: 24px;
      font-size: 8.5pt;
      color: #94a3b8;
      text-align: center;
    }
  </style>
</head>
<body>
  <header>
    <div class="brand">Interprete · Documento de charla</div>
    <h1>${escapeHtml(room.title)}</h1>
    <div class="meta">
      <span><strong>Orador:</strong> ${escapeHtml(room.speakerName)}</span>
      <span><strong>Fecha:</strong> ${escapeHtml(dateStr)}</span>
      <span><strong>Idioma:</strong> ${escapeHtml(langName)}</span>
      <span><strong>Sala:</strong> ${escapeHtml(room.id)}</span>
    </div>
  </header>
  ${summaryHtml}
  <section>
    <h2>Transcripción</h2>
    ${transcriptHtml || '<p>Sin segmentos registrados.</p>'}
  </section>
  ${questionsHtml}
  <footer>Generado con Interprete</footer>
</body>
</html>`;

  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.srcdoc = html;
  document.body.appendChild(iframe);

  const cleanup = () => {
    setTimeout(() => {
      iframe.remove();
    }, 1000);
  };

  iframe.onload = () => {
    const win = iframe.contentWindow;
    if (!win) {
      cleanup();
      return;
    }
    win.onafterprint = cleanup;
    win.focus();
    win.print();
  };
}
