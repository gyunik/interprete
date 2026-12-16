---
tipo: arquitectura
tags: [api, rest, socketio, tiempo-real]
---

# API REST y Socket.IO

Volver a [[00 - Inicio]].

Fuente: `server/src/index.ts`.

## Endpoints REST
- `GET /api/health` — estado del servidor, `geminiConfigured`, `SUPPORTED_LANGUAGES`, `lanIps` y `lanOrigins`.
- `GET /api/gemini-check` — prueba la API key de Gemini (`testGeminiKey`).
- `POST /api/rooms` — crea una sala (`title`, `speakerName`, `sourceLanguage`, `scheduledStart?`).
- `GET /api/rooms/:id` — obtiene la sala y `stats` (`listenerCount`, `activeLanguages`).
- `POST /api/rooms/:id/restore` — restaura una sala desde un snapshot `{ room }`.
- `POST /api/rooms/:id/translate-history` — traduce hasta los últimos 30 segmentos faltantes al `language` pedido.
- `POST /api/rooms/:id/summary` — genera o devuelve de caché el resumen en Markdown para `language` (acepta `force: true`).
- `POST /api/rooms/:id/ask` — responde una pregunta (`question`, `language`, `history`) usando únicamente la transcripción.
- `POST /api/rooms/:id/unanswered` — guarda una pregunta no cubierta y emite `unanswered-added` por Socket.IO.

## Eventos Socket.IO
### Cliente → Servidor
- `join-room` (`{ roomId, role: 'speaker' | 'listener', language? }`)
- `change-language` (`{ roomId, language }`)
- `start-talk` / `end-talk` / `reopen-talk` (`{ roomId }`)
- `speaker-interim` (`{ roomId, text }`)
- `speaker-segment` (`{ roomId, text }`)
- `speaker-camera-state` (`{ roomId, active }`)
- Señalización WebRTC: `webrtc-offer`, `webrtc-answer`, `webrtc-ice-candidate`

### Servidor → Cliente
- `room-stats` (`{ listenerCount, activeLanguages }`)
- `room-error` (`{ message }`)
- `talk-started`, `talk-ended`, `talk-reopened`
- `interim-subtitle` (`{ text }`)
- `segment-created` (`TranscriptSegment`)
- `segment-translated` (`{ segmentId, translations }`)
- `unanswered-added` (`UnansweredQuestion`)
- WebRTC / cámara: `camera-status`, `webrtc-watcher-joined`, `webrtc-watcher-left`, `webrtc-watchers-sync`, `webrtc-offer`, `webrtc-answer`, `webrtc-ice-candidate`
