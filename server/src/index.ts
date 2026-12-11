import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { Server } from 'socket.io';
import { roomStore } from './store.js';
import {
  answerGroundedQuestion,
  ChatTurn,
  generateTalkSummary,
  isGeminiConfigured,
  testGeminiKey,
  translateHistoryBatch,
  translateSegmentBatch,
} from './gemini.js';
import { SUPPORTED_LANGUAGES } from './types.js';

const PORT = Number(process.env.PORT || 3001);

const app = express();
app.use(cors());
app.use(express.json());

const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: '*',
    methods: ['GET', 'POST'],
  },
});

const roomListeners = new Map<string, Map<string, string>>();
const roomSpeakers = new Map<string, { socketId: string; cameraActive: boolean }>();

function getListenerStats(roomId: string) {
  const listeners = roomListeners.get(roomId);
  if (!listeners) {
    return { listenerCount: 0, activeLanguages: [] as string[] };
  }
  const activeLanguages = Array.from(new Set(listeners.values()));
  return {
    listenerCount: listeners.size,
    activeLanguages,
  };
}

function broadcastRoomStats(roomId: string) {
  io.to(roomId).emit('room-stats', getListenerStats(roomId));
}

function getLocalLanIps(): string[] {
  const interfaces = os.networkInterfaces();
  const ips: string[] = [];
  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name] ?? []) {
      if (iface.family === 'IPv4' && !iface.internal) {
        ips.push(iface.address);
      }
    }
  }
  return ips;
}

app.get('/api/health', (_req, res) => {
  const lanIps = getLocalLanIps();
  res.json({
    ok: true,
    geminiConfigured: isGeminiConfigured(),
    languages: SUPPORTED_LANGUAGES,
    lanIps,
    lanOrigins: lanIps.map((ip) => `http://${ip}:5173`),
  });
});

app.get('/api/gemini-check', async (_req, res) => {
  const result = await testGeminiKey();
  res.status(result.ok ? 200 : 500).json(result);
});

app.post('/api/rooms', (req, res) => {
  const { title, speakerName, sourceLanguage, scheduledStart } = req.body as {
    title?: string;
    speakerName?: string;
    sourceLanguage?: string;
    scheduledStart?: string;
  };
  const room = roomStore.createRoom({
    title: title || 'Charla en vivo',
    speakerName: speakerName || 'Orador',
    sourceLanguage: sourceLanguage || 'es',
    scheduledStart,
  });
  res.status(201).json({ room });
});

app.get('/api/rooms/:id', (req, res) => {
  const room = roomStore.getRoom(req.params.id);
  if (!room) {
    res.status(404).json({ error: 'Sala no encontrada' });
    return;
  }
  res.json({ room, stats: getListenerStats(room.id) });
});

app.post('/api/rooms/:id/translate-history', async (req, res) => {
  const room = roomStore.getRoom(req.params.id);
  if (!room) {
    res.status(404).json({ error: 'Sala no encontrada' });
    return;
  }
  const { language } = req.body as { language?: string };
  if (!language || language === room.sourceLanguage) {
    res.json({ translations: {} });
    return;
  }

  const missing = room.segments.filter((s) => !s.translations[language]);
  if (missing.length === 0) {
    res.json({ translations: {} });
    return;
  }

  const batch = missing.slice(-30).map((s) => ({ id: s.id, text: s.text }));
  const translated = await translateHistoryBatch(
    batch,
    room.sourceLanguage,
    language
  );
  for (const [segId, translatedText] of Object.entries(translated)) {
    roomStore.saveSegmentTranslations(room.id, segId, {
      [language]: translatedText,
    });
  }

  res.json({ translations: translated });
});

app.post('/api/rooms/:id/summary', async (req, res) => {
  const room = roomStore.getRoom(req.params.id);
  if (!room) {
    res.status(404).json({ error: 'Sala no encontrada' });
    return;
  }

  const { language, force } = req.body as {
    language?: string;
    force?: boolean;
  };
  const targetLang = language || room.sourceLanguage;

  if (!force && room.summaries[targetLang]) {
    res.json({ summary: room.summaries[targetLang], language: targetLang });
    return;
  }

  try {
    const summary = await generateTalkSummary(room, targetLang);
    roomStore.saveSummary(room.id, targetLang, summary);
    res.json({ summary, language: targetLang });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Error generando resumen';
    res.status(500).json({ error: message });
  }
});

app.post('/api/rooms/:id/ask', async (req, res) => {
  const room = roomStore.getRoom(req.params.id);
  if (!room) {
    res.status(404).json({ error: 'Sala no encontrada' });
    return;
  }

  const { question, language, history } = req.body as {
    question?: string;
    language?: string;
    history?: ChatTurn[];
  };

  if (!question?.trim()) {
    res.status(400).json({ error: 'La pregunta no puede estar vacía' });
    return;
  }

  try {
    const result = await answerGroundedQuestion(
      room,
      question.trim(),
      language || room.sourceLanguage,
      history || []
    );
    res.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Error procesando pregunta';
    res.status(500).json({ error: message });
  }
});

app.post('/api/rooms/:id/unanswered', (req, res) => {
  const { question, language } = req.body as {
    question?: string;
    language?: string;
  };
  if (!question?.trim()) {
    res.status(400).json({ error: 'Pregunta vacía' });
    return;
  }
  const saved = roomStore.addUnansweredQuestion(
    req.params.id,
    question,
    language || 'es'
  );
  if (!saved) {
    res.status(404).json({ error: 'Sala no encontrada' });
    return;
  }
  io.to(req.params.id.toUpperCase()).emit('unanswered-added', saved);
  res.status(201).json({ item: saved });
});

io.on('connection', (socket) => {
  let joinedRoomId: string | null = null;
  let joinedRole: 'speaker' | 'listener' | null = null;

  socket.on(
    'join-room',
    (payload: {
      roomId: string;
      role: 'speaker' | 'listener';
      language?: string;
    }) => {
      const roomId = payload.roomId.toUpperCase();
      const room = roomStore.getRoom(roomId);
      if (!room) {
        socket.emit('room-error', { message: 'Sala no encontrada' });
        return;
      }

      joinedRoomId = roomId;
      joinedRole = payload.role;
      socket.join(roomId);

      if (payload.role === 'speaker') {
        const prev = roomSpeakers.get(roomId);
        roomSpeakers.set(roomId, {
          socketId: socket.id,
          cameraActive: prev?.socketId === socket.id ? prev.cameraActive : false,
        });
      }

      if (payload.role === 'listener') {
        if (!roomListeners.has(roomId)) {
          roomListeners.set(roomId, new Map());
        }
        roomListeners
          .get(roomId)!
          .set(socket.id, payload.language || room.sourceLanguage);

        const speakerState = roomSpeakers.get(roomId);
        socket.emit('camera-status', {
          active: Boolean(speakerState?.cameraActive),
        });
        if (speakerState?.cameraActive) {
          io.to(speakerState.socketId).emit('webrtc-watcher-joined', {
            watcherId: socket.id,
          });
        }
      }

      broadcastRoomStats(roomId);
    }
  );

  socket.on(
    'speaker-camera-state',
    (payload: { roomId: string; active: boolean }) => {
      const roomId = payload.roomId.toUpperCase();
      roomSpeakers.set(roomId, {
        socketId: socket.id,
        cameraActive: payload.active,
      });
      socket.to(roomId).emit('camera-status', { active: payload.active });

      if (payload.active) {
        const listeners = roomListeners.get(roomId);
        if (listeners && listeners.size > 0) {
          socket.emit('webrtc-watchers-sync', {
            watcherIds: Array.from(listeners.keys()),
          });
        }
      }
    }
  );

  socket.on(
    'webrtc-offer',
    (payload: { to: string; offer: unknown }) => {
      io.to(payload.to).emit('webrtc-offer', {
        from: socket.id,
        offer: payload.offer,
      });
    }
  );

  socket.on(
    'webrtc-answer',
    (payload: { to: string; answer: unknown }) => {
      io.to(payload.to).emit('webrtc-answer', {
        from: socket.id,
        answer: payload.answer,
      });
    }
  );

  socket.on(
    'webrtc-ice-candidate',
    (payload: { to: string; candidate: unknown }) => {
      io.to(payload.to).emit('webrtc-ice-candidate', {
        from: socket.id,
        candidate: payload.candidate,
      });
    }
  );

  socket.on(
    'change-language',
    (payload: { roomId: string; language: string }) => {
      const roomId = payload.roomId.toUpperCase();
      const listeners = roomListeners.get(roomId);
      if (listeners && listeners.has(socket.id)) {
        listeners.set(socket.id, payload.language);
        broadcastRoomStats(roomId);
      }
    }
  );

  socket.on('start-talk', (payload: { roomId: string }) => {
    const roomId = payload.roomId.toUpperCase();
    const room = roomStore.startRoom(roomId);
    if (room) {
      io.to(roomId).emit('talk-started', { startedAt: room.startedAt });
    }
  });

  socket.on('speaker-interim', (payload: { roomId: string; text: string }) => {
    const roomId = payload.roomId.toUpperCase();
    const room = roomStore.getRoom(roomId);
    if (!room || room.status !== 'live') return;
    socket.to(roomId).emit('interim-subtitle', { text: payload.text });
  });

  socket.on(
    'speaker-segment',
    async (payload: { roomId: string; text: string }) => {
      const roomId = payload.roomId.toUpperCase();
      const room = roomStore.getRoom(roomId);
      if (!room || room.status !== 'live' || !payload.text?.trim()) return;

      const segment = roomStore.addSegment(roomId, payload.text);
      if (!segment) return;

      io.to(roomId).emit('segment-created', segment);

      const { activeLanguages } = getListenerStats(roomId);
      const targetLangs = activeLanguages.filter(
        (lang) => lang !== room.sourceLanguage
      );

      if (targetLangs.length > 0) {
        const translations = await translateSegmentBatch(
          segment.text,
          room.sourceLanguage,
          targetLangs
        );
        if (Object.keys(translations).length > 0) {
          roomStore.saveSegmentTranslations(roomId, segment.id, translations);
          io.to(roomId).emit('segment-translated', {
            segmentId: segment.id,
            translations,
          });
        }
      }
    }
  );

  socket.on('end-talk', (payload: { roomId: string }) => {
    const roomId = payload.roomId.toUpperCase();
    const room = roomStore.endRoom(roomId);
    if (room) {
      const sp = roomSpeakers.get(roomId);
      if (sp && sp.cameraActive) {
        sp.cameraActive = false;
        io.to(roomId).emit('camera-status', { active: false });
      }
      io.to(roomId).emit('talk-ended', { endedAt: room.endedAt });
    }
  });

  socket.on('reopen-talk', (payload: { roomId: string }) => {
    const roomId = payload.roomId.toUpperCase();
    const room = roomStore.reopenRoom(roomId);
    if (room) {
      io.to(roomId).emit('talk-reopened');
    }
  });

  socket.on('disconnect', () => {
    if (joinedRoomId && joinedRole === 'listener') {
      const listeners = roomListeners.get(joinedRoomId);
      if (listeners) {
        listeners.delete(socket.id);
        broadcastRoomStats(joinedRoomId);
      }
      const sp = roomSpeakers.get(joinedRoomId);
      if (sp?.cameraActive) {
        io.to(sp.socketId).emit('webrtc-watcher-left', {
          watcherId: socket.id,
        });
      }
    } else if (joinedRoomId && joinedRole === 'speaker') {
      const sp = roomSpeakers.get(joinedRoomId);
      if (sp && sp.socketId === socket.id) {
        roomSpeakers.delete(joinedRoomId);
        if (sp.cameraActive) {
          io.to(joinedRoomId).emit('camera-status', { active: false });
        }
      }
    }
  });
});

const clientDist = path.resolve(process.cwd(), '..', 'client', 'dist');
if (fs.existsSync(clientDist)) {
  app.use(express.static(clientDist));
  app.get('*', (_req, res) => {
    res.sendFile(path.join(clientDist, 'index.html'));
  });
}

server.listen(PORT, () => {
  console.log(`Interprete server listening on http://localhost:${PORT}`);
});
