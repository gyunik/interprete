# Plan de implementación: Grabación de audio con retención de 7 días (Cloudflare R2 + Render Free)

Este documento guarda los pasos para implementar la grabación de audio de las charlas y mantenerlas disponibles durante **7 días** con costo **\$0** en el plan gratuito de Render.

---

## Paso 1 — Crear el bucket en Cloudflare R2 *(configuración manual)*
1. Crear cuenta en [Cloudflare](https://dash.cloudflare.com/) e ir a **R2 Object Storage**.
2. Crear un bucket (ej. `escuchalo-media`).
3. En **Settings → Object Lifecycle Rules → Add rule**:
   - **Rule name:** `expire-7-days`
   - **Action:** Delete object after **7 days**.
4. Ir a **R2 → Manage R2 API Tokens → Create API token** con permisos **Object Read & Write** sobre `escuchalo-media` y guardar:
   - `R2_ACCOUNT_ID`
   - `R2_ACCESS_KEY_ID`
   - `R2_SECRET_ACCESS_KEY`
   - `R2_BUCKET=escuchalo-media`
5. Cargar esas 4 variables en **Render → Environment → Environment Variables** (y en `server/.env` para pruebas locales).

---

## Paso 2 — Backend (`server/`)
1. Instalar `@aws-sdk/client-s3` en `server/`.
2. Crear `server/src/r2Storage.ts`:
   - Subir `recordings/<roomId>.webm` a R2 al finalizar la charla.
   - Servir el audio desde R2 con soporte de cabeceras `Range` (`HTTP 206 Partial Content`) para adelantar/retroceder.
   - Guardar y leer también `rooms/<roomId>.json` en R2 para que, si Render Free se suspende tras 15 min de inactividad, la sala, transcripción, resumen y audio sigan disponibles durante los 7 días.
3. Actualizar `server/src/types.ts` y `server/src/index.ts`:
   - Agregar `hasAudio?: boolean` a `Room`.
   - `POST /api/rooms/:id/audio-chunk`: recibir chunks (`application/octet-stream`) y acumularlos en `/tmp/<roomId>.webm` mientras la sala está `live`.
   - Al finalizar la charla (`end_room`), subir `/tmp/<roomId>.webm` a R2 y eliminar el archivo temporal.
   - `GET /api/rooms/:id/audio`: entregar el audio desde R2 con soporte `Range`.

---

## Paso 3 — Frontend (`client/`)
1. **Orador (`client/src/pages/SpeakerPage.tsx`):**
   - Usar `MediaRecorder` sobre `audioStreamRef.current` (`audio/webm;codecs=opus` a ~48 kbps, con fallback a `audio/mp4` en Safari).
   - Enviar chunks cada 5 segundos en serie a `POST /api/rooms/:id/audio-chunk` mientras la sala está `live`.
   - Detener `MediaRecorder` al finalizar la charla para enviar el último bloque.
2. **Asistente (`client/src/pages/ListenerPage.tsx`):**
   - Cuando `room.status === 'ended'` y `room.hasAudio === true`, mostrar `<audio controls src="/api/rooms/:id/audio" preload="metadata" />`.
   - Opcional: botón en cada segmento de la transcripción para saltar a `segment.offsetMs / 1000`.

---

## Paso 4 — Deploy y verificación
1. Hacer `git commit` y `git push` para que Render redespliegue con las variables de R2.
2. Crear una charla de prueba en `https://interprete-57qj.onrender.com/`, hablar ~15 segundos, finalizarla y comprobar que el reproductor carga y permite adelantar/retroceder el audio.
