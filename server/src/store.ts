import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  isR2Configured,
  loadRoomSnapshotFromR2,
  saveRoomSnapshotToR2,
} from './r2Storage.js';
import { Room, TranscriptSegment, UnansweredQuestion } from './types.js';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DATA_FILE = path.join(DATA_DIR, 'rooms.json');

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function generateRoomId(): string {
  let code = '';
  for (let i = 0; i < 6; i += 1) {
    code += ALPHABET[Math.floor(Math.random() * ALPHABET.length)];
  }
  return code;
}

class RoomStore {
  private rooms = new Map<string, Room>();
  private questionAudios = new Map<string, { buffer: Buffer; mimeType: string }>();
  private r2SyncTimers = new Map<string, NodeJS.Timeout>();

  constructor() {
    this.loadFromDisk();
  }

  private scheduleR2Sync(room: Room, immediate = false): void {
    if (!isR2Configured()) return;
    const existingTimer = this.r2SyncTimers.get(room.id);
    if (existingTimer) {
      clearTimeout(existingTimer);
      this.r2SyncTimers.delete(room.id);
    }

    const run = () => {
      saveRoomSnapshotToR2(room).catch((err) => {
        console.error(`Error syncing room ${room.id} to R2:`, err);
      });
    };

    if (immediate) {
      run();
      return;
    }

    const timer = setTimeout(() => {
      this.r2SyncTimers.delete(room.id);
      run();
    }, 1500);
    this.r2SyncTimers.set(room.id, timer);
  }

  async flushRoomToR2(roomId: string): Promise<void> {
    if (!isR2Configured()) return;
    const room = this.getRoom(roomId);
    if (!room) return;
    const existingTimer = this.r2SyncTimers.get(room.id);
    if (existingTimer) {
      clearTimeout(existingTimer);
      this.r2SyncTimers.delete(room.id);
    }
    await saveRoomSnapshotToR2(room);
  }

  private loadFromDisk(): void {
    try {
      if (!fs.existsSync(DATA_FILE)) return;
      const raw = fs.readFileSync(DATA_FILE, 'utf-8');
      const parsed = JSON.parse(raw) as Room[];
      for (const room of parsed) {
        this.rooms.set(room.id, room);
      }
    } catch (err) {
      console.error('Error loading rooms from disk:', err);
    }
  }

  private saveToDisk(): void {
    try {
      if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
      }
      const list = Array.from(this.rooms.values());
      fs.writeFileSync(DATA_FILE, JSON.stringify(list, null, 2), 'utf-8');
    } catch (err) {
      console.error('Error saving rooms to disk:', err);
    }
  }

  createRoom(params: {
    title: string;
    speakerName: string;
    sourceLanguage: string;
    scheduledStart?: string;
    glossary?: string;
  }): Room {
    let id = generateRoomId();
    while (this.rooms.has(id)) {
      id = generateRoomId();
    }

    const room: Room = {
      id,
      title: params.title.trim() || 'Charla en vivo',
      speakerName: params.speakerName.trim() || 'Orador',
      sourceLanguage: params.sourceLanguage || 'es',
      scheduledStart: params.scheduledStart?.trim() || undefined,
      glossary: params.glossary?.trim() || undefined,
      speakerToken: crypto.randomBytes(12).toString('hex'),
      status: 'waiting',
      createdAt: Date.now(),
      segments: [],
      summaries: {},
      unansweredQuestions: [],
    };

    this.rooms.set(id, room);
    this.saveToDisk();
    this.scheduleR2Sync(room, true);
    return room;
  }

  toPublicRoom(room: Room): Omit<Room, 'speakerToken'> {
    const { speakerToken: _ignored, ...publicRoom } = room;
    return publicRoom;
  }

  isSpeakerAuthorized(roomId: string, token?: string): boolean {
    const room = this.getRoom(roomId);
    if (!room) return false;
    if (!room.speakerToken) return true;
    return Boolean(token && token.trim() === room.speakerToken);
  }

  getRoom(id: string): Room | undefined {
    return this.rooms.get(id.toUpperCase());
  }

  async getRoomOrLoadFromR2(id: string): Promise<Room | undefined> {
    const normalized = id.trim().toUpperCase();
    const local = this.rooms.get(normalized);
    if (local) return local;

    const fromR2 = await loadRoomSnapshotFromR2(normalized);
    if (!fromR2) return undefined;
    return this.restoreRoom(fromR2);
  }

  restoreRoom(snapshot: Partial<Room> & { id: string }): Room {
    const id = snapshot.id.trim().toUpperCase();
    const existing = this.rooms.get(id);
    if (existing) {
      return existing;
    }

    const restored: Room = {
      id,
      title: (snapshot.title || 'Charla en vivo').trim() || 'Charla en vivo',
      speakerName: (snapshot.speakerName || 'Orador').trim() || 'Orador',
      sourceLanguage: snapshot.sourceLanguage || 'es',
      scheduledStart: snapshot.scheduledStart?.trim() || undefined,
      glossary:
        typeof snapshot.glossary === 'string' && snapshot.glossary.trim()
          ? snapshot.glossary.trim()
          : undefined,
      speakerToken:
        typeof snapshot.speakerToken === 'string' && snapshot.speakerToken.trim()
          ? snapshot.speakerToken.trim()
          : undefined,
      status:
        snapshot.status === 'live' || snapshot.status === 'ended'
          ? snapshot.status
          : 'waiting',
      createdAt:
        typeof snapshot.createdAt === 'number'
          ? snapshot.createdAt
          : Date.now(),
      startedAt:
        typeof snapshot.startedAt === 'number' ? snapshot.startedAt : undefined,
      endedAt:
        typeof snapshot.endedAt === 'number' ? snapshot.endedAt : undefined,
      segments: Array.isArray(snapshot.segments) ? snapshot.segments : [],
      summaries:
        snapshot.summaries && typeof snapshot.summaries === 'object'
          ? snapshot.summaries
          : {},
      unansweredQuestions: Array.isArray(snapshot.unansweredQuestions)
        ? snapshot.unansweredQuestions
        : [],
      hasAudio: Boolean(snapshot.hasAudio),
      audioMimeType:
        typeof snapshot.audioMimeType === 'string'
          ? snapshot.audioMimeType
          : undefined,
    };

    this.rooms.set(id, restored);
    this.saveToDisk();
    this.scheduleR2Sync(restored, true);
    return restored;
  }

  startRoom(roomId: string): Room | undefined {
    const room = this.getRoom(roomId);
    if (!room) return undefined;
    room.status = 'live';
    if (!room.startedAt) {
      room.startedAt = Date.now();
    }
    room.endedAt = undefined;
    this.saveToDisk();
    this.scheduleR2Sync(room, true);
    return room;
  }

  addSegment(roomId: string, text: string): TranscriptSegment | undefined {
    const room = this.getRoom(roomId);
    if (!room || room.status !== 'live') return undefined;

    const now = Date.now();
    const baseTime = room.startedAt ?? room.createdAt;
    const segment: TranscriptSegment = {
      id: `${now}-${Math.random().toString(36).slice(2, 7)}`,
      text: text.trim(),
      timestamp: now,
      offsetMs: Math.max(0, now - baseTime),
      translations: {
        [room.sourceLanguage]: text.trim(),
      },
    };

    room.segments.push(segment);
    this.saveToDisk();
    this.scheduleR2Sync(room, false);
    return segment;
  }

  saveSegmentTranslations(
    roomId: string,
    segmentId: string,
    translations: Record<string, string>
  ): void {
    const room = this.getRoom(roomId);
    if (!room) return;
    const segment = room.segments.find((s) => s.id === segmentId);
    if (!segment) return;

    Object.assign(segment.translations, translations);
    this.saveToDisk();
    this.scheduleR2Sync(room, false);
  }

  saveSummary(roomId: string, language: string, summary: string): void {
    const room = this.getRoom(roomId);
    if (!room) return;
    room.summaries[language] = summary;
    this.saveToDisk();
    this.scheduleR2Sync(room, true);
  }

  setRoomAudio(
    roomId: string,
    hasAudio: boolean,
    audioMimeType?: string
  ): Room | undefined {
    const room = this.getRoom(roomId);
    if (!room) return undefined;
    room.hasAudio = hasAudio;
    if (audioMimeType) {
      room.audioMimeType = audioMimeType;
    }
    this.saveToDisk();
    this.scheduleR2Sync(room, true);
    return room;
  }

  endRoom(roomId: string): Room | undefined {
    const room = this.getRoom(roomId);
    if (!room) return undefined;
    room.status = 'ended';
    room.endedAt = Date.now();
    this.saveToDisk();
    this.scheduleR2Sync(room, true);
    return room;
  }

  reopenRoom(roomId: string): Room | undefined {
    const room = this.getRoom(roomId);
    if (!room) return undefined;
    room.status = 'live';
    if (!room.startedAt) {
      room.startedAt = Date.now();
    }
    room.endedAt = undefined;
    this.saveToDisk();
    this.scheduleR2Sync(room, true);
    return room;
  }

  addUnansweredQuestion(
    roomId: string,
    question: string,
    language: string,
    options?: {
      originalQuestion?: string;
      authorName?: string;
      audioBuffer?: Buffer;
      audioMimeType?: string;
    }
  ): UnansweredQuestion | undefined {
    const room = this.getRoom(roomId);
    if (!room) return undefined;
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const hasAudio = Boolean(options?.audioBuffer && options.audioBuffer.length > 0);
    if (hasAudio && options?.audioBuffer) {
      this.questionAudios.set(`${room.id}:${id}`, {
        buffer: options.audioBuffer,
        mimeType: options.audioMimeType || 'audio/webm',
      });
    }
    const item: UnansweredQuestion = {
      id,
      question: question.trim(),
      originalQuestion: options?.originalQuestion?.trim() || undefined,
      authorName: options?.authorName?.trim() || undefined,
      answered: false,
      language,
      hasAudio: hasAudio || undefined,
      createdAt: Date.now(),
    };
    room.unansweredQuestions.push(item);
    this.saveToDisk();
    this.scheduleR2Sync(room, true);
    return item;
  }

  setQuestionAnswered(
    roomId: string,
    questionId: string,
    answered: boolean
  ): UnansweredQuestion | undefined {
    const room = this.getRoom(roomId);
    if (!room) return undefined;
    const item = room.unansweredQuestions.find((q) => q.id === questionId);
    if (!item) return undefined;
    item.answered = answered;
    this.saveToDisk();
    this.scheduleR2Sync(room, true);
    return item;
  }

  getQuestionAudio(
    roomId: string,
    questionId: string
  ): { buffer: Buffer; mimeType: string } | undefined {
    return this.questionAudios.get(`${roomId.trim().toUpperCase()}:${questionId}`);
  }
}

export const roomStore = new RoomStore();
