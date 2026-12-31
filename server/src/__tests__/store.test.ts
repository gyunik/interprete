import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { roomStore as RoomStoreInstance } from '../store.js';

describe('RoomStore', () => {
  const originalCwd = process.cwd();
  let tempDir = '';
  let roomStore: typeof RoomStoreInstance;

  before(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'interprete-store-test-'));
    process.chdir(tempDir);
    // Ensure R2 is disabled so tests run strictly offline against temp disk
    delete process.env.R2_ACCOUNT_ID;
    delete process.env.R2_ACCESS_KEY_ID;
    delete process.env.R2_SECRET_ACCESS_KEY;
    delete process.env.R2_BUCKET;

    const mod = await import('../store.js');
    roomStore = mod.roomStore;
  });

  after(() => {
    process.chdir(originalCwd);
    if (tempDir && fs.existsSync(tempDir)) {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('creates rooms, hides speakerToken in public projection, and verifies authorization', () => {
    const room = roomStore.createRoom({
      title: 'IA en producción',
      speakerName: 'Laura Gómez',
      eventName: 'Nerdearla 2026',
      sourceLanguage: 'es',
      glossary: 'Kubernetes, Gemini',
    });

    assert.equal(room.title, 'IA en producción');
    assert.equal(room.eventName, 'Nerdearla 2026');
    assert.equal(room.status, 'waiting');
    assert.ok(room.speakerToken);

    const publicRoom = roomStore.toPublicRoom(room);
    assert.equal('speakerToken' in publicRoom, false);

    assert.equal(roomStore.isSpeakerAuthorized(room.id, room.speakerToken), true);
    assert.equal(roomStore.isSpeakerAuthorized(room.id, 'wrong-token'), false);
  });

  it('tracks talk lifecycle, segments, questions, and persists question audio to disk', async () => {
    const room = roomStore.createRoom({
      title: 'Arquitectura WebRTC',
      speakerName: 'Carlos Pérez',
      eventName: 'JSConf',
      sourceLanguage: 'es',
    });

    const started = roomStore.startRoom(room.id);
    assert.equal(started?.status, 'live');
    assert.ok(started?.startedAt);

    const seg = roomStore.addSegment(room.id, 'Hola a todos');
    assert.ok(seg);
    assert.equal(seg.text, 'Hola a todos');

    const audioBytes = Buffer.from('fake-webm-audio-payload');
    const q = roomStore.addUnansweredQuestion(room.id, '¿Usan TURN?', 'es', {
      authorName: 'Ana',
      audioBuffer: audioBytes,
      audioMimeType: 'audio/webm',
    });
    assert.ok(q);
    assert.equal(q.hasAudio, true);
    assert.equal(q.answered, false);

    const loadedAudio = await roomStore.getQuestionAudioOrLoadFromR2(room.id, q.id);
    assert.ok(loadedAudio);
    assert.equal(loadedAudio.mimeType, 'audio/webm');
    assert.deepEqual(loadedAudio.buffer, audioBytes);

    const updated = roomStore.setQuestionAnswered(room.id, q.id, true);
    assert.equal(updated?.answered, true);

    const ended = roomStore.endRoom(room.id);
    assert.equal(ended?.status, 'ended');
  });

  it('lists rooms with unique sorted events and supports filtering', async () => {
    roomStore.createRoom({
      title: 'Charla sin evento',
      speakerName: 'Invitado',
      sourceLanguage: 'en',
    });

    const all = await roomStore.listRoomsIncludingR2();
    assert.ok(all.rooms.length >= 3);
    assert.deepEqual(all.events, ['JSConf', 'Nerdearla 2026']);

    const jsconfOnly = await roomStore.listRoomsIncludingR2('jsconf');
    assert.equal(jsconfOnly.rooms.length, 1);
    assert.equal(jsconfOnly.rooms[0].title, 'Arquitectura WebRTC');

    const noEventOnly = await roomStore.listRoomsIncludingR2('__none__');
    assert.equal(noEventOnly.rooms.length, 1);
    assert.equal(noEventOnly.rooms[0].title, 'Charla sin evento');
  });
});
