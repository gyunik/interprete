---
tipo: arquitectura
tags: [arquitectura, flujo, backend, frontend]
---

# Arquitectura general

Volver a [[00 - Inicio]].

## Flujo principal
1. **Creación de sala:** desde `/` (`HomePage`), el orador crea una sala (`POST /api/rooms`) con código alfanumérico de 6 caracteres.
2. **Orador (`/speaker/:roomId`):** inicia la charla (`start-talk`), captura voz con reconocimiento del navegador y envía texto parcial (`speaker-interim`) y segmentos finales (`speaker-segment`). Opcionalmente activa su cámara vía WebRTC.
3. **Asistentes (`/room/:roomId`):** escanean el QR, eligen idioma entre los 8 soportados (`es`, `en`, `pt`, `fr`, `de`, `it`, `ja`, `zh`), reciben subtítulos traducidos al instante, pueden activar audio TTS (`LiveSpeechQueue`) y ver la cámara del orador.
4. **Escenario / OBS (`/stage/:roomId`):** vista para proyector o streaming con temas (`dark`, `light`, `chroma`, `transparent`) configurables por query string.
5. **Post-charla (`end-talk`):** se habilita el resumen en Markdown en el idioma del asistente (`POST /api/rooms/:id/summary`) y el chat Q&A estricto sobre la transcripción (`POST /api/rooms/:id/ask`).

## Modelo de datos (`Room` en `server/src/types.ts`)
- `id`, `title`, `speakerName`, `sourceLanguage`, `scheduledStart?`
- `status`: `'waiting' | 'live' | 'ended'`
- `createdAt`, `startedAt?`, `endedAt?`
- `segments`: `{ id, text, timestamp, offsetMs, translations: Record<string, string> }[]`
- `summaries`: `Record<string, string>` (cache por idioma)
- `unansweredQuestions`: `{ id, question, language, createdAt }[]`

## Persistencia actual
- `RoomStore` (`server/src/store.ts`) mantiene un `Map` en memoria y persiste en disco en `server/data/rooms.json`.
- Incluye `POST /api/rooms/:id/restore` para restaurar una sala desde un snapshot JSON.

## Notas relacionadas
- [[API y Socket.IO]]
- [[Prompts y Gemini]]
- [[Video WebRTC y Stage]]
- [[Grabación de audio R2]]
