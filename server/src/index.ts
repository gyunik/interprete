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
  transcribeAndTranslateVoiceQuestion,
  transcribeSpeakerAudioClip,
  translateHistoryBatch,
  translateSegmentBatch,
} from './gemini.js';
import {
  getRecordingStreamFromR2,
  headRecordingFromR2,
  isR2Configured,
  testR2Connection,
  uploadRecordingToR2,
} from './r2Storage.js';
import { Room, SUPPORTED_LANGUAGES } from './types.js';
import { saveTalkToObsidianDir } from './obsidianExport.js';

const PORT = Number(process.env.PORT || 3001);
const MAX_VIDEO_WATCHERS = Number(process.env.MAX_VIDEO_WATCHERS || 5);
const ORGANIZER_ACCESS_CODE = (process.env.ORGANIZER_ACCESS_CODE || '').trim();
const AUDIO_TMP_DIR = path.join(os.tmpdir(), 'interprete-audio');

function extractSpeakerToken(req: express.Request): string | undefined {
  const headerToken = req.headers['x-speaker-token'];
  if (typeof headerToken === 'string' && headerToken.trim()) {
    return headerToken.trim();
  }
  if (typeof req.query.token === 'string' && req.query.token.trim()) {
    return req.query.token.trim();
  }
  return undefined;
}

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
const roomVideoWatchers = new Map<string, Set<string>>();
const audioWriteQueues = new Map<string, Promise<unknown>>();
const audioMimeTypes = new Map<string, string>();
const audioFallbackTimers = new Map<string, NodeJS.Timeout>();

function getTempAudioPath(roomId: string): string {
  return path.join(AUDIO_TMP_DIR, `${roomId.toUpperCase()}.bin`);
}

function enqueueAudioTask<T>(roomId: string, task: () => Promise<T>): Promise<T> {
  const key = roomId.toUpperCase();
  const prev = audioWriteQueues.get(key) ?? Promise.resolve();
  const next = prev.catch(() => {}).then(task);
  audioWriteQueues.set(key, next);
  return next;
}

async function finalizeRoomAudio(
  roomId: string,
  explicitMimeType?: string
): Promise<{ hasAudio: boolean; audioMimeType?: string }> {
  const key = roomId.toUpperCase();
  const timer = audioFallbackTimers.get(key);
  if (timer) {
    clearTimeout(timer);
    audioFallbackTimers.delete(key);
  }

  const tmpPath = getTempAudioPath(key);
  if (!fs.existsSync(tmpPath)) {
    const existing = roomStore.getRoom(key);
    return {
      hasAudio: Boolean(existing?.hasAudio),
      audioMimeType: existing?.audioMimeType,
    };
  }

  const mimeType = explicitMimeType || audioMimeTypes.get(key) || 'audio/webm';
  try {
    const stat = await fs.promises.stat(tmpPath);
    if (stat.size === 0 || !isR2Configured()) {
      await fs.promises.unlink(tmpPath).catch(() => {});
      audioMimeTypes.delete(key);
      return { hasAudio: false };
    }

    await uploadRecordingToR2(key, tmpPath, mimeType);
    roomStore.setRoomAudio(key, true, mimeType);
    await roomStore.flushRoomToR2(key);
    io.to(key).emit('talk-audio-ready', {
      hasAudio: true,
      audioMimeType: mimeType,
    });
    return { hasAudio: true, audioMimeType: mimeType };
  } finally {
    await fs.promises.unlink(tmpPath).catch(() => {});
    audioMimeTypes.delete(key);
  }
}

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

function getConfiguredIceServers(): Array<{
  urls: string | string[];
  username?: string;
  credential?: string;
}> {
  const servers: Array<{
    urls: string | string[];
    username?: string;
    credential?: string;
  }> = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ];

  const rawUrls = (process.env.TURN_URLS || process.env.TURN_URL || '').trim();
  if (rawUrls) {
    const urls = rawUrls
      .split(',')
      .map((u) => u.trim())
      .filter(Boolean);
    if (urls.length > 0) {
      const username = process.env.TURN_USERNAME?.trim();
      const credential = process.env.TURN_CREDENTIAL?.trim();
      servers.push({
        urls: urls.length === 1 ? urls[0] : urls,
        ...(username ? { username } : {}),
        ...(credential ? { credential } : {}),
      });
    }
  }
  return servers;
}

app.get('/api/health', (_req, res) => {
  const lanIps = getLocalLanIps();
  const turnConfigured = Boolean(
    (process.env.TURN_URLS || process.env.TURN_URL || '').trim()
  );
  res.json({
    ok: true,
    geminiConfigured: isGeminiConfigured(),
    r2Configured: isR2Configured(),
    turnConfigured,
    requiresOrganizerCode: Boolean(ORGANIZER_ACCESS_CODE),
    languages: SUPPORTED_LANGUAGES,
    lanIps,
    lanOrigins: lanIps.map((ip) => `http://${ip}:5173`),
  });
});

app.get('/api/ice-servers', (_req, res) => {
  const iceServers = getConfiguredIceServers();
  res.json({
    iceServers,
    turnConfigured: iceServers.length > 2,
  });
});

app.get('/api/gemini-check', async (_req, res) => {
  const result = await testGeminiKey();
  res.status(result.ok ? 200 : 500).json(result);
});

app.get('/api/r2-check', async (_req, res) => {
  const result = await testR2Connection();
  res.status(result.ok ? 200 : 500).json(result);
});

app.post('/api/rooms', (req, res) => {
  const {
    title,
    speakerName,
    eventName,
    sourceLanguage,
    scheduledStart,
    glossary,
    organizerCode,
  } = req.body as {
    title?: string;
    speakerName?: string;
    eventName?: string;
    sourceLanguage?: string;
    scheduledStart?: string;
    glossary?: string;
    organizerCode?: string;
  };

  if (
    ORGANIZER_ACCESS_CODE &&
    (organizerCode || '').trim() !== ORGANIZER_ACCESS_CODE
  ) {
    res.status(403).json({
      error:
        'Código de organizador inválido o faltante. Pedilo al administrador para crear salas.',
    });
    return;
  }

  const room = roomStore.createRoom({
    title: title || 'Charla en vivo',
    speakerName: speakerName || 'Orador',
    eventName,
    sourceLanguage: sourceLanguage || 'es',
    scheduledStart,
    glossary,
  });
  res.status(201).json({
    room: roomStore.toPublicRoom(room),
    speakerToken: room.speakerToken,
  });
});

app.get('/api/rooms', async (req, res) => {
  const providedCode =
    (typeof req.headers['x-organizer-code'] === 'string'
      ? req.headers['x-organizer-code'].trim()
      : '') ||
    (typeof req.query.organizerCode === 'string'
      ? req.query.organizerCode.trim()
      : '');

  if (ORGANIZER_ACCESS_CODE && providedCode !== ORGANIZER_ACCESS_CODE) {
    res.status(403).json({
      error: 'Ingresá el código de organizador para ver el historial de salas.',
    });
    return;
  }

  const eventFilter =
    typeof req.query.event === 'string' ? req.query.event.trim() : undefined;

  try {
    const result = await roomStore.listRoomsIncludingR2(eventFilter);
    res.json(result);
  } catch (err) {
    console.error('Error listing rooms:', err);
    res.status(500).json({ error: 'No se pudo cargar el historial de charlas.' });
  }
});

app.get('/api/rooms/:id', async (req, res) => {
  const room = await roomStore.getRoomOrLoadFromR2(req.params.id);
  if (!room) {
    res.status(404).json({ error: 'Sala no encontrada' });
    return;
  }
  const token = extractSpeakerToken(req);
  res.json({
    room: roomStore.toPublicRoom(room),
    stats: getListenerStats(room.id),
    speakerAuthorized: roomStore.isSpeakerAuthorized(room.id, token),
  });
});

app.post('/api/rooms/:id/restore', (req, res) => {
  const roomId = req.params.id.trim().toUpperCase();
  if (!/^[A-Z0-9]{4,12}$/.test(roomId)) {
    res.status(400).json({ error: 'Código de sala inválido' });
    return;
  }
  const { room: snapshot, speakerToken } = req.body as {
    room?: Partial<Room>;
    speakerToken?: string;
  };
  if (!snapshot || typeof snapshot !== 'object') {
    res.status(400).json({ error: 'Datos de sala requeridos' });
    return;
  }
  const room = roomStore.restoreRoom({
    ...snapshot,
    speakerToken: speakerToken || snapshot.speakerToken,
    id: roomId,
  });
  res.json({
    room: roomStore.toPublicRoom(room),
    stats: getListenerStats(room.id),
    speakerAuthorized: roomStore.isSpeakerAuthorized(
      room.id,
      speakerToken || extractSpeakerToken(req)
    ),
  });
});

app.post('/api/rooms/:id/translate-history', async (req, res) => {
  const room = await roomStore.getRoomOrLoadFromR2(req.params.id);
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
    language,
    room.glossary
  );
  for (const [segId, translatedText] of Object.entries(translated)) {
    roomStore.saveSegmentTranslations(room.id, segId, {
      [language]: translatedText,
    });
  }

  res.json({ translations: translated });
});

app.post('/api/rooms/:id/summary', async (req, res) => {
  const room = await roomStore.getRoomOrLoadFromR2(req.params.id);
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
    if (room.status === 'ended' && targetLang === room.sourceLanguage) {
      saveTalkToObsidianDir(room).catch((err) => {
        console.error('Error updating Obsidian note after summary:', err);
      });
    }
    res.json({ summary, language: targetLang });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Error generando resumen';
    res.status(500).json({ error: message });
  }
});

app.post('/api/rooms/:id/ask', async (req, res) => {
  const room = await roomStore.getRoomOrLoadFromR2(req.params.id);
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

app.post('/api/rooms/:id/unanswered', async (req, res) => {
  const { question, language, authorName } = req.body as {
    question?: string;
    language?: string;
    authorName?: string;
  };
  if (!question?.trim()) {
    res.status(400).json({ error: 'Pregunta vacía' });
    return;
  }
  await roomStore.getRoomOrLoadFromR2(req.params.id);
  const saved = roomStore.addUnansweredQuestion(
    req.params.id,
    question,
    language || 'es',
    { authorName }
  );
  if (!saved) {
    res.status(404).json({ error: 'Sala no encontrada' });
    return;
  }
  io.to(req.params.id.toUpperCase()).emit('unanswered-added', saved);
  res.status(201).json({ item: saved });
});

app.post(
  '/api/rooms/:id/voice-question',
  express.raw({ type: '*/*', limit: '2mb' }),
  async (req, res) => {
    const roomId = req.params.id.trim().toUpperCase();
    const room = await roomStore.getRoomOrLoadFromR2(roomId);
    if (!room) {
      res.status(404).json({ error: 'Sala no encontrada' });
      return;
    }

    if (!roomStore.isSpeakerAuthorized(roomId, extractSpeakerToken(req))) {
      res.status(403).json({ error: 'No autorizado para subir audio de sala' });
      return;
    }

    const audioBuffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (audioBuffer.length < 200) {
      res.status(400).json({ error: 'No se recibió audio suficiente.' });
      return;
    }

    const listenerLang =
      (typeof req.query.language === 'string' && req.query.language.trim()) ||
      (typeof req.headers['x-listener-language'] === 'string' &&
        req.headers['x-listener-language'].trim()) ||
      room.sourceLanguage;

    const rawAuthorHeader =
      typeof req.headers['x-author-name'] === 'string'
        ? req.headers['x-author-name']
        : '';
    let authorName = '';
    if (rawAuthorHeader) {
      try {
        authorName = decodeURIComponent(rawAuthorHeader).trim();
      } catch {
        authorName = rawAuthorHeader.trim();
      }
    }

    const mimeType =
      (typeof req.headers['content-type'] === 'string' &&
        req.headers['content-type'].split(';')[0].trim()) ||
      'audio/webm';

    try {
      const { originalText, translatedText } =
        await transcribeAndTranslateVoiceQuestion(
          audioBuffer,
          mimeType,
          listenerLang,
          room.sourceLanguage,
          room.glossary
        );

      if (!translatedText) {
        res.status(400).json({
          error:
            'No se pudo entender una pregunta en el audio. Probá acercarte al micrófono y hablar más claro.',
        });
        return;
      }

      const saved = roomStore.addUnansweredQuestion(
        roomId,
        translatedText,
        listenerLang,
        {
          originalQuestion:
            originalText && originalText !== translatedText
              ? originalText
              : undefined,
          authorName: authorName || undefined,
          audioBuffer,
          audioMimeType: mimeType,
        }
      );

      if (!saved) {
        res.status(404).json({ error: 'Sala no encontrada' });
        return;
      }

      await roomStore.persistQuestionAudioToR2(roomId, saved.id);

      io.to(roomId).emit('unanswered-added', saved);
      res.status(201).json({ item: saved });
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : 'Error procesando la pregunta de voz';
      res.status(500).json({ error: message });
    }
  }
);

app.patch('/api/rooms/:id/questions/:qid', async (req, res) => {
  const roomId = req.params.id.trim().toUpperCase();
  const room = await roomStore.getRoomOrLoadFromR2(roomId);
  if (!room) {
    res.status(404).json({ error: 'Sala no encontrada' });
    return;
  }

  const token =
    extractSpeakerToken(req) ||
    (typeof req.body?.speakerToken === 'string'
      ? req.body.speakerToken.trim()
      : undefined);

  if (!roomStore.isSpeakerAuthorized(roomId, token)) {
    res.status(403).json({ error: 'Solo el orador puede actualizar preguntas.' });
    return;
  }

  const answered = Boolean(req.body?.answered);
  const updated = roomStore.setQuestionAnswered(
    roomId,
    req.params.qid,
    answered
  );
  if (!updated) {
    res.status(404).json({ error: 'Pregunta no encontrada' });
    return;
  }
  io.to(roomId).emit('unanswered-updated', updated);
  res.json({ item: updated });
});

app.get('/api/rooms/:id/questions/:qid/audio', async (req, res) => {
  try {
    const audio = await roomStore.getQuestionAudioOrLoadFromR2(
      req.params.id,
      req.params.qid
    );
    if (!audio) {
      res.status(404).json({ error: 'Audio de pregunta no disponible' });
      return;
    }
    res.setHeader('Content-Type', audio.mimeType);
    res.setHeader('Content-Length', String(audio.buffer.length));
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.send(audio.buffer);
  } catch (err) {
    console.error('Error serving question audio:', err);
    res.status(500).json({ error: 'Error al recuperar el audio de la pregunta' });
  }
});

app.post(
  '/api/rooms/:id/transcribe-chunk',
  express.raw({ type: '*/*', limit: '5mb' }),
  async (req, res) => {
    const roomId = req.params.id.trim().toUpperCase();
    const room = await roomStore.getRoomOrLoadFromR2(roomId);
    if (!room) {
      res.status(404).json({ error: 'Sala no encontrada' });
      return;
    }

    if (!roomStore.isSpeakerAuthorized(roomId, extractSpeakerToken(req))) {
      res.status(403).json({ error: 'No autorizado para transcribir en esta sala' });
      return;
    }

    const audioBuffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (audioBuffer.length < 300) {
      res.json({ text: '' });
      return;
    }

    const mimeType =
      (typeof req.headers['content-type'] === 'string' &&
        req.headers['content-type'].split(';')[0].trim()) ||
      'audio/webm';

    try {
      const text = await transcribeSpeakerAudioClip(
        audioBuffer,
        mimeType,
        room.sourceLanguage,
        room.glossary
      );
      res.json({ text });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Error transcribiendo audio del orador';
      res.status(500).json({ error: message });
    }
  }
);

app.post(
  '/api/rooms/:id/audio-chunk',
  express.raw({ type: '*/*', limit: '10mb' }),
  async (req, res) => {
    const roomId = req.params.id.trim().toUpperCase();
    const room = await roomStore.getRoomOrLoadFromR2(roomId);
    if (!room) {
      res.status(404).json({ error: 'Sala no encontrada' });
      return;
    }

    if (!roomStore.isSpeakerAuthorized(roomId, extractSpeakerToken(req))) {
      res.status(403).json({ error: 'No autorizado para subir audio de sala' });
      return;
    }

    const inGraceWindow =
      room.status === 'ended' &&
      typeof room.endedAt === 'number' &&
      Date.now() - room.endedAt < 15_000;
    if (room.status !== 'live' && !inGraceWindow) {
      res.status(409).json({ error: 'La sala no está grabando en vivo' });
      return;
    }

    if (!isR2Configured()) {
      res.status(202).json({ ok: true, skipped: true });
      return;
    }

    const chunk = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (chunk.length === 0) {
      res.status(204).end();
      return;
    }

    const headerMime = req.headers['x-audio-mime-type'];
    if (typeof headerMime === 'string' && headerMime.trim()) {
      audioMimeTypes.set(roomId, headerMime.split(';')[0].trim());
    }

    try {
      await enqueueAudioTask(roomId, async () => {
        await fs.promises.mkdir(AUDIO_TMP_DIR, { recursive: true });
        await fs.promises.appendFile(getTempAudioPath(roomId), chunk);
      });
      res.status(204).end();
    } catch (err) {
      console.error('Error appending audio chunk:', err);
      res.status(500).json({ error: 'Error guardando bloque de audio' });
    }
  }
);

app.post('/api/rooms/:id/audio-finalize', async (req, res) => {
  const roomId = req.params.id.trim().toUpperCase();
  const room = await roomStore.getRoomOrLoadFromR2(roomId);
  if (!room) {
    res.status(404).json({ error: 'Sala no encontrada' });
    return;
  }

  if (!roomStore.isSpeakerAuthorized(roomId, extractSpeakerToken(req))) {
    res.status(403).json({ error: 'No autorizado para finalizar audio de sala' });
    return;
  }

  const { mimeType } = (req.body || {}) as { mimeType?: string };
  const cleanMime = mimeType ? mimeType.split(';')[0].trim() : undefined;

  try {
    const result = await enqueueAudioTask(roomId, () =>
      finalizeRoomAudio(roomId, cleanMime)
    );
    res.json({ ok: true, ...result });
  } catch (err) {
    console.error('Error finalizing room audio:', err);
    res.status(500).json({ error: 'Error subiendo audio a R2' });
  }
});

app.get('/api/rooms/:id/audio', async (req, res) => {
  const roomId = req.params.id.trim().toUpperCase();
  if (!isR2Configured()) {
    res.status(404).json({ error: 'Audio no disponible' });
    return;
  }

  try {
    const room = await roomStore.getRoomOrLoadFromR2(roomId);
    const meta = await headRecordingFromR2(roomId);
    if (!meta || meta.contentLength <= 0) {
      res.status(404).json({ error: 'Grabación no encontrada' });
      return;
    }

    const total = meta.contentLength;
    const contentType = room?.audioMimeType || meta.contentType || 'audio/webm';
    const isDownload = req.query.download === '1' || req.query.download === 'true';
    const ext = contentType.includes('mp4') ? 'mp4' : 'webm';
    const rangeHeader = req.headers.range;

    if (rangeHeader && !isDownload) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
      if (!match) {
        res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
        return;
      }

      const start = match[1] ? Number(match[1]) : 0;
      const end = match[2] ? Math.min(Number(match[2]), total - 1) : total - 1;
      if (
        Number.isNaN(start) ||
        Number.isNaN(end) ||
        start < 0 ||
        start >= total ||
        start > end
      ) {
        res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
        return;
      }

      const object = await getRecordingStreamFromR2(roomId, { start, end });
      if (!object) {
        res.status(404).json({ error: 'Grabación no encontrada' });
        return;
      }

      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Content-Length', String(end - start + 1));
      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'private, max-age=3600');
      res.on('close', () => object.stream.destroy());
      object.stream.on('error', () => res.destroy());
      object.stream.pipe(res);
      return;
    }

    const object = await getRecordingStreamFromR2(roomId);
    if (!object) {
      res.status(404).json({ error: 'Grabación no encontrada' });
      return;
    }

    res.status(200);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Length', String(total));
    res.setHeader('Content-Type', contentType);
    if (isDownload) {
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="interprete-${roomId.toLowerCase()}.${ext}"`
      );
    }
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.on('close', () => object.stream.destroy());
    object.stream.on('error', () => res.destroy());
    object.stream.pipe(res);
  } catch (err) {
    console.error('Error streaming room audio:', err);
    res.status(500).json({ error: 'Error al reproducir el audio' });
  }
});

io.on('connection', (socket) => {
  let joinedRoomId: string | null = null;
  let joinedRole: 'speaker' | 'listener' | null = null;
  let speakerAuthorized = false;

  socket.on(
    'join-room',
    async (payload: {
      roomId: string;
      role: 'speaker' | 'listener';
      language?: string;
      speakerToken?: string;
    }) => {
      const roomId = payload.roomId.toUpperCase();
      const room = await roomStore.getRoomOrLoadFromR2(roomId);
      if (!room) {
        socket.emit('room-error', { message: 'Sala no encontrada' });
        return;
      }

      if (payload.role === 'speaker') {
        if (!roomStore.isSpeakerAuthorized(roomId, payload.speakerToken)) {
          speakerAuthorized = false;
          socket.emit('speaker-auth-error', {
            message:
              'Acceso de orador restringido. Abrí la consola desde el navegador donde creaste la sala o pegá el token privado.',
          });
          return;
        }
        speakerAuthorized = true;
      } else {
        speakerAuthorized = false;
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
        if (speakerState?.cameraActive) {
          if (!roomVideoWatchers.has(roomId)) {
            roomVideoWatchers.set(roomId, new Set());
          }
          const watchers = roomVideoWatchers.get(roomId)!;
          if (watchers.size < MAX_VIDEO_WATCHERS) {
            watchers.add(socket.id);
            socket.emit('camera-status', {
              active: true,
              limitReached: false,
            });
            io.to(speakerState.socketId).emit('webrtc-watcher-joined', {
              watcherId: socket.id,
            });
          } else {
            socket.emit('camera-status', {
              active: true,
              limitReached: true,
            });
          }
        } else {
          socket.emit('camera-status', {
            active: false,
            limitReached: false,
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
      if (!speakerAuthorized || joinedRoomId !== roomId) return;
      roomSpeakers.set(roomId, {
        socketId: socket.id,
        cameraActive: payload.active,
      });

      if (!payload.active) {
        roomVideoWatchers.delete(roomId);
        socket.to(roomId).emit('camera-status', {
          active: false,
          limitReached: false,
        });
        return;
      }

      const listeners = roomListeners.get(roomId);
      const watchers = new Set<string>();
      roomVideoWatchers.set(roomId, watchers);
      const allowedIds: string[] = [];

      if (listeners && listeners.size > 0) {
        for (const listenerId of listeners.keys()) {
          if (watchers.size < MAX_VIDEO_WATCHERS) {
            watchers.add(listenerId);
            allowedIds.push(listenerId);
            io.to(listenerId).emit('camera-status', {
              active: true,
              limitReached: false,
            });
          } else {
            io.to(listenerId).emit('camera-status', {
              active: true,
              limitReached: true,
            });
          }
        }
      }

      if (allowedIds.length > 0) {
        socket.emit('webrtc-watchers-sync', {
          watcherIds: allowedIds,
        });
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
    if (!speakerAuthorized || joinedRoomId !== roomId) return;
    const room = roomStore.startRoom(roomId);
    if (room) {
      io.to(roomId).emit('talk-started', { startedAt: room.startedAt });
    }
  });

  socket.on('speaker-interim', (payload: { roomId: string; text: string }) => {
    const roomId = payload.roomId.toUpperCase();
    if (!speakerAuthorized || joinedRoomId !== roomId) return;
    const room = roomStore.getRoom(roomId);
    if (!room || room.status !== 'live') return;
    socket.to(roomId).emit('interim-subtitle', { text: payload.text });
  });

  socket.on(
    'speaker-segment',
    async (payload: { roomId: string; text: string }) => {
      const roomId = payload.roomId.toUpperCase();
      if (!speakerAuthorized || joinedRoomId !== roomId) return;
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
          targetLangs,
          room.glossary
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
    if (!speakerAuthorized || joinedRoomId !== roomId) return;
    const room = roomStore.endRoom(roomId);
    if (room) {
      const sp = roomSpeakers.get(roomId);
      if (sp && sp.cameraActive) {
        sp.cameraActive = false;
        roomVideoWatchers.delete(roomId);
        io.to(roomId).emit('camera-status', {
          active: false,
          limitReached: false,
        });
      }
      io.to(roomId).emit('talk-ended', { endedAt: room.endedAt });

      saveTalkToObsidianDir(room).catch((err) => {
        console.error('Error saving talk to OBSIDIAN_CHARLAS_DIR:', err);
      });

      // Fallback finalization if speaker tab disconnects before /audio-finalize arrives
      if (!audioFallbackTimers.has(roomId)) {
        const timer = setTimeout(() => {
          audioFallbackTimers.delete(roomId);
          enqueueAudioTask(roomId, () => finalizeRoomAudio(roomId)).catch((err) => {
            console.error('Fallback audio finalize error:', err);
          });
        }, 8000);
        audioFallbackTimers.set(roomId, timer);
      }
    }
  });

  socket.on('reopen-talk', (payload: { roomId: string }) => {
    const roomId = payload.roomId.toUpperCase();
    if (!speakerAuthorized || joinedRoomId !== roomId) return;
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
      const watchers = roomVideoWatchers.get(joinedRoomId);
      const wasWatching = watchers?.delete(socket.id) ?? false;

      if (sp?.cameraActive && wasWatching) {
        io.to(sp.socketId).emit('webrtc-watcher-left', {
          watcherId: socket.id,
        });

        // Promote next listener waiting without video if a slot freed up
        if (listeners && watchers && watchers.size < MAX_VIDEO_WATCHERS) {
          for (const candidateId of listeners.keys()) {
            if (!watchers.has(candidateId)) {
              watchers.add(candidateId);
              io.to(candidateId).emit('camera-status', {
                active: true,
                limitReached: false,
              });
              io.to(sp.socketId).emit('webrtc-watcher-joined', {
                watcherId: candidateId,
              });
              break;
            }
          }
        }
      }
    } else if (joinedRoomId && joinedRole === 'speaker') {
      const sp = roomSpeakers.get(joinedRoomId);
      if (sp && sp.socketId === socket.id) {
        roomSpeakers.delete(joinedRoomId);
        roomVideoWatchers.delete(joinedRoomId);
        if (sp.cameraActive) {
          io.to(joinedRoomId).emit('camera-status', {
            active: false,
            limitReached: false,
          });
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
