import fs from 'node:fs';
import path from 'node:path';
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

  constructor() {
    this.loadFromDisk();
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
      status: 'waiting',
      createdAt: Date.now(),
      segments: [],
      summaries: {},
      unansweredQuestions: [],
    };

    this.rooms.set(id, room);
    this.saveToDisk();
    return room;
  }

  getRoom(id: string): Room | undefined {
    return this.rooms.get(id.toUpperCase());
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
    };

    this.rooms.set(id, restored);
    this.saveToDisk();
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
  }

  saveSummary(roomId: string, language: string, summary: string): void {
    const room = this.getRoom(roomId);
    if (!room) return;
    room.summaries[language] = summary;
    this.saveToDisk();
  }

  endRoom(roomId: string): Room | undefined {
    const room = this.getRoom(roomId);
    if (!room) return undefined;
    room.status = 'ended';
    room.endedAt = Date.now();
    this.saveToDisk();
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
    return room;
  }

  addUnansweredQuestion(
    roomId: string,
    question: string,
    language: string
  ): UnansweredQuestion | undefined {
    const room = this.getRoom(roomId);
    if (!room) return undefined;
    const item: UnansweredQuestion = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      question: question.trim(),
      language,
      createdAt: Date.now(),
    };
    room.unansweredQuestions.push(item);
    this.saveToDisk();
    return item;
  }
}

export const roomStore = new RoomStore();
