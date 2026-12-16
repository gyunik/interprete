---
tipo: funcionalidad
estado: implementado
tags: [subtitulos, traduccion, tts, tiempo-real]
---

# Subtítulos, traducción y TTS en vivo

Volver a [[00 - Inicio]].

## Idiomas soportados (`SUPPORTED_LANGUAGES`)
`es` (`es-AR`), `en` (`en-US`), `pt` (`pt-BR`), `fr` (`fr-FR`), `de` (`de-DE`), `it` (`it-IT`), `ja` (`ja-JP`), `zh` (`zh-CN`).

## Flujo en tiempo real
1. El orador (`/speaker/:roomId`) emite `speaker-interim` mientras habla y `speaker-segment` al cerrar una frase.
2. El servidor guarda el segmento en `roomStore`, emite `segment-created` y consulta `activeLanguages` en la sala.
3. Si hay asistentes en idiomas distintos al `sourceLanguage`, llama a `translateSegmentBatch` ([[Prompts y Gemini]]) y emite `segment-translated`.
4. Si un asistente cambia de idioma o entra tarde, el cliente puede pedir `POST /api/rooms/:id/translate-history` (traduce hasta los últimos 30 segmentos faltantes).

## Audio TTS en el asistente (`client/src/tts.ts`)
- Clase `LiveSpeechQueue` sobre `window.speechSynthesis`.
- Mantiene una cola acotada (`MAX_QUEUE_SIZE = 4`) para no atrasarse respecto al orador, descartando los más viejos si se acumulan.
- Velocidad inicial `1.15` (`setRate`) y `unlock()` para habilitar reproducción en navegadores móviles con bloqueo de autoplay.
