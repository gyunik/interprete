---
tipo: moc
proyecto: Interprete
estado: activo
---

# Interprete — Base de Conocimiento

Aplicación web (*package*: `escuchalo`) para eventos y charlas presenciales: **subtítulos en vivo traducidos por QR**, **video WebRTC opcional**, **TTS en vivo**, **vista escenario (`/stage`)**, **resumen post-evento** y **Q&A basado únicamente en lo dicho por el orador**.

## Mapa de la bóveda

### Arquitectura y setup
- [[Arquitectura general]]
- [[Stack y entorno]]
- [[API y Socket.IO]]
- [[Prompts y Gemini]]

### Funcionalidades y planes
- [[Subtítulos y traducción]]
- [[Video WebRTC y Stage]]
- [[Resumen y Q&A]]
- [[Grabación de audio R2]]

### Roadmap e ideas
- [[Roadmap]]
- [[Integración con Obsidian]]

### Operación y plantillas
- Carpeta `04 - Charlas/` — espacio para archivar resúmenes y transcripciones de eventos ([[00 - Índice de Charlas]]).
- [[Plantilla Charla]]
- [[Plantilla Decisión]]

## Archivos clave del repositorio
- `README.md` y `AUDIO_R2_PLAN.md` (raíz)
- `server/src/` (`index.ts`, `store.ts`, `gemini.ts`, `types.ts`)
- `client/src/` (`App.tsx`, `socket.ts`, `tts.ts`, `webrtc.ts`, `pages/`)
