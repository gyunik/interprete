---
tipo: referencia
tags: [setup, entorno, dependencias]
---

# Stack y entorno

Volver a [[00 - Inicio]].

## Stack técnico
- **Backend (`server/`):** Node.js 20+, TypeScript (`tsx`), Express 4, Socket.IO 4.8, `@google/genai` 1.0.0.
- **Frontend (`client/`):** React 19, TypeScript, Vite 6, React Router 7, `socket.io-client` 4.8, `qrcode.react`, `lucide-react`.

## Variables de entorno (`server/.env`)
Definidas en `server/.env.example`:
```env
PORT=3001
GEMINI_API_KEY=tu_api_key_de_google_ai_studio
GEMINI_MODEL=gemini-3.5-flash-lite
CLIENT_ORIGIN=http://localhost:5173
```
Adicionales usadas en el código:
- `MAX_VIDEO_WATCHERS` (opcional en `server/src/index.ts`, default `5`).

## Comandos principales (desde la raíz)
- `npm run install:all` — instala dependencias en raíz, `server/` y `client/`.
- `npm run dev` — inicia `SERVER` y `CLIENT` en paralelo con `concurrently`.
- `npm run build` — compila TypeScript en `server/` y genera bundle en `client/dist`.
- `npm start` — ejecuta `node dist/index.js` (sirve también `client/dist` si existe).

## Acceso en desarrollo
- Web local: `http://localhost:5173`
- QR en red local: `GET /api/health` detecta las IPv4 LAN del equipo y devuelve `lanOrigins` (`http://<ip>:5173`).
