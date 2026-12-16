---
tipo: funcionalidad
estado: implementado
tags: [video, webrtc, stage, obs]
---

# Video WebRTC y vista Stage

Volver a [[00 - Inicio]].

## Video de cámara por WebRTC
- **Configuración (`client/src/webrtc.ts`):** usa servidores STUN públicos de Google (`stun.l.google.com:19302` y `stun1.l.google.com:19302`).
- **Señalización:** a través de Socket.IO (`speaker-camera-state`, `webrtc-offer`, `webrtc-answer`, `webrtc-ice-candidate`).
- **Límite de espectadores:** controlado en `server/src/index.ts` por `MAX_VIDEO_WATCHERS` (default `5`).
  - Quienes superan el límite reciben `camera-status` con `limitReached: true`.
  - Si un espectador se desconecta, el servidor promueve automáticamente al siguiente asistente en espera.

## Vista Escenario / OBS (`client/src/pages/StagePage.tsx`)
Ruta: `/stage/:roomId`. Pensada para proyectores o captura en OBS.
- **Query params soportados:**
  - `lang`: idioma de subtítulos (default `es`).
  - `theme`: `dark` | `light` | `chroma` | `transparent`.
  - `size`: índice de tamaño de fuente (`0` a `3`, default `1`).
  - `dual=1`: muestra también el texto original junto a la traducción.
  - `controls=0`: oculta la barra de controles.
- También soporta mostrar el video WebRTC del orador y pantalla completa.
