# Interprete — Subtítulos en vivo, resumen y Q&A por QR

Aplicación web (MVP) para eventos y charlas presenciales:
- El **orador** crea una sala, proyecta un código QR y transmite su voz en tiempo real.
- Los **asistentes** escanean el QR desde su celular (sin instalar apps), eligen su idioma y ven los subtítulos traducidos al instante.
- Al finalizar la charla, cada asistente puede ver el **resumen en su idioma** y hacerle preguntas a la IA, que responde **únicamente** con lo dicho por el orador (y permite enviar al orador las preguntas que no cubrió).

## Requisitos
- Node.js 20+
- Una API Key de Google Gemini (en `server/.env`).

## Cómo correr en desarrollo
1. Instalar dependencias (si aún no se instalaron):
   ```bash
   npm run install:all
   ```
2. Configurar `server/.env` (ya incluye la estructura en `server/.env.example`):
   ```env
   PORT=3001
   GEMINI_API_KEY=tu_api_key
   GEMINI_MODEL=gemini-3.5-flash-lite
   ```
3. Iniciar backend y frontend en paralelo:
   ```bash
   npm run dev
   ```
4. Abrí `http://localhost:5173` en Google Chrome o Microsoft Edge (para usar la captura de micrófono nativa del navegador en la vista del orador).
   - Para probar el QR desde tu celular en el mismo Wi-Fi, en la pantalla del orador elegí la URL con tu IP de red local en el selector debajo del QR.
