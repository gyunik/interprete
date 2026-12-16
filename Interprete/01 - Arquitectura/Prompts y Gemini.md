---
tipo: arquitectura
tags: [gemini, ia, prompts]
---

# Prompts y Gemini

Volver a [[00 - Inicio]].

Fuente: `server/src/gemini.ts`. Modelo por defecto: `GEMINI_MODEL` o `gemini-3.5-flash-lite`.

## Funciones implementadas
1. **`translateSegmentBatch(text, sourceLang, targetLangs)`**
   - Traduce un segmento en vivo a múltiples idiomas objetivo en una sola llamada.
   - `temperature: 0.1`, `responseMimeType: 'application/json'`.
   - Devuelve un objeto `{ [langCode]: translatedText }`.

2. **`translateHistoryBatch(segments, sourceLang, targetLang)`**
   - Traduce un lote de segmentos previos (hasta 30 desde `/translate-history`) cuando un asistente entra tarde o cambia de idioma.
   - `temperature: 0.1`, `responseMimeType: 'application/json'` mapeando `{ [segmentId]: translatedText }`.

3. **`generateTalkSummary(room, targetLang)`**
   - Formatea la transcripción con timestamps `[MM:SS]`.
   - `temperature: 0.2`, salida en Markdown con estructura sugerida:
     - `### Idea principal`
     - `### Puntos clave tratados`
     - `### Conclusiones o llamados a la acción` (solo si el orador las mencionó)
   - Regla estricta: basarse únicamente en lo dicho por el orador.

4. **`answerGroundedQuestion(room, question, targetLang, history)`**
   - Incluye hasta los últimos 6 turnos de conversación (`history.slice(-6)`).
   - `temperature: 0.1` con `responseSchema` JSON obligatorio:
     - `grounded: boolean` (`true` solo si está respaldado por la transcripción)
     - `answer: string` (en `targetLang`, citando `[MM:SS]` cuando aporta)
   - Si `grounded` es `false`, el frontend puede ofrecer enviar la pregunta a `/api/rooms/:id/unanswered`.
