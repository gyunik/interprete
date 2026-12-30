---
tipo: plan
estado: implementado
fuente: AUDIO_R2_PLAN.md
tags: [audio, r2, render, almacenamiento]
---

# Grabación de audio con retención de 7 días (R2 + Render Free)

Volver a [[00 - Inicio]].

Basado en `AUDIO_R2_PLAN.md` en la raíz del repositorio. **Estado: implementado y desplegado en producción** (Render + Cloudflare R2 configurados, incluyendo persistencia de audios de preguntas por voz).

## Cómo quedó implementado

### 1. Cloudflare R2
- Bucket `escuchalo-media` con regla de ciclo de vida `expire-7-days` (borrado a los 7 días).
- Variables en `server/.env`: `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`.

### 2. Backend (`server/`)
- `server/src/r2Storage.ts`: cliente S3 (`@aws-sdk/client-s3`) para snapshots de salas (`rooms/<roomId>.json`), subida de grabaciones (`recordings/<roomId>`) y lectura con `Range` (`testR2Connection`, `headRecordingFromR2`, `getRecordingStreamFromR2`).
- `server/src/store.ts`: sincronización automática a R2 (debounced en vivo e inmediata en cambios de estado/resumen/audio) y recuperación transparente con `getRoomOrLoadFromR2`.
- `server/src/types.ts`: `hasAudio?: boolean` y `audioMimeType?: string` en `Room`.
- `server/src/index.ts`:
  - `GET /api/r2-check` (y `r2Configured` en `/api/health`).
  - `POST /api/rooms/:id/audio-chunk` (acumula bloques en archivo temporal del sistema).
  - `POST /api/rooms/:id/audio-finalize` (sube a R2, limpia temporal, marca `hasAudio` y emite `talk-audio-ready`, con timer fallback en `end-talk`).
  - `GET /api/rooms/:id/audio` (streaming desde R2 con `HTTP 206 Partial Content` para adelantar/retroceder).

### 3. Frontend (`client/`)
- `client/src/pages/SpeakerPage.tsx`: `MediaRecorder` (~48 kbps Opus/WebM o MP4 en Safari) con bloques cada 5 s mientras la sala está `live`, pausa/reanudación con el micrófono, indicador `REC` y finalización ordenada al cerrar la charla.
- `client/src/pages/ListenerPage.tsx`: al finalizar (`room.status === 'ended' && room.hasAudio`), muestra `<audio controls src="/api/rooms/:id/audio" preload="metadata" />` y convierte los timestamps (`▶ MM:SS`) en saltos directos al segundo correspondiente.
