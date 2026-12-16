---
tipo: funcionalidad
estado: implementado
tags: [resumen, qa, gemini]
---

# Resumen y Q&A post-charla

Volver a [[00 - Inicio]].

## Resumen (`POST /api/rooms/:id/summary`)
- Genera un resumen en Markdown en el idioma pedido (`generateTalkSummary`).
- Se cachea en `room.summaries[targetLang]` salvo que se envíe `force: true`.
- En el cliente se renderiza con `client/src/components/SimpleMarkdown.tsx`.

## Q&A estricto (`POST /api/rooms/:id/ask`)
- Responde únicamente en base a la transcripción (`answerGroundedQuestion`), enviando los últimos 6 turnos de historial.
- Devuelve `{ answer, grounded }`.
- Si `grounded === false`, el asistente puede enviar la pregunta al orador mediante `POST /api/rooms/:id/unanswered`, que la guarda en `room.unansweredQuestions` y notifica en vivo por Socket.IO (`unanswered-added`).

## Conexión con Obsidian
Ver [[Integración con Obsidian]] para exportar resúmenes, Q&A y transcripción a `04 - Charlas/`.
