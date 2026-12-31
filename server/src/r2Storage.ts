import fs from 'node:fs';
import { Readable } from 'node:stream';
import {
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { Room } from './types.js';

let cachedClient: S3Client | null | undefined;

function getR2Config() {
  const accountId = process.env.R2_ACCOUNT_ID?.trim() || '';
  const accessKeyId = process.env.R2_ACCESS_KEY_ID?.trim() || '';
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY?.trim() || '';
  const bucket = process.env.R2_BUCKET?.trim() || '';
  return { accountId, accessKeyId, secretAccessKey, bucket };
}

export function isR2Configured(): boolean {
  const { accountId, accessKeyId, secretAccessKey, bucket } = getR2Config();
  return Boolean(accountId && accessKeyId && secretAccessKey && bucket);
}

function getClient(): S3Client | null {
  if (cachedClient !== undefined) return cachedClient;
  const { accountId, accessKeyId, secretAccessKey, bucket } = getR2Config();
  if (!accountId || !accessKeyId || !secretAccessKey || !bucket) {
    cachedClient = null;
    return null;
  }
  cachedClient = new S3Client({
    region: 'auto',
    endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
    credentials: {
      accessKeyId,
      secretAccessKey,
    },
  });
  return cachedClient;
}

function getBucket(): string {
  return getR2Config().bucket;
}

function isNotFoundError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string; $metadata?: { httpStatusCode?: number } };
  return (
    e.name === 'NoSuchKey' ||
    e.name === 'NotFound' ||
    e.$metadata?.httpStatusCode === 404
  );
}

function roomKey(roomId: string): string {
  return `rooms/${roomId.toUpperCase()}.json`;
}

function recordingKey(roomId: string): string {
  return `recordings/${roomId.toUpperCase()}`;
}

function questionAudioKey(roomId: string, questionId: string): string {
  return `question-audios/${roomId.toUpperCase()}/${questionId}`;
}

export async function saveRoomSnapshotToR2(room: Room): Promise<void> {
  const client = getClient();
  if (!client) return;
  await client.send(
    new PutObjectCommand({
      Bucket: getBucket(),
      Key: roomKey(room.id),
      Body: JSON.stringify(room),
      ContentType: 'application/json; charset=utf-8',
    })
  );
}

export async function loadRoomSnapshotFromR2(
  roomId: string
): Promise<Room | null> {
  const client = getClient();
  if (!client) return null;
  try {
    const res = await client.send(
      new GetObjectCommand({
        Bucket: getBucket(),
        Key: roomKey(roomId),
      })
    );
    if (!res.Body) return null;
    const text = await res.Body.transformToString('utf-8');
    return JSON.parse(text) as Room;
  } catch (err) {
    if (isNotFoundError(err)) return null;
    console.error('Error loading room snapshot from R2:', err);
    return null;
  }
}

export async function listRoomIdsFromR2(): Promise<string[]> {
  const client = getClient();
  if (!client) return [];

  const ids: string[] = [];
  let continuationToken: string | undefined;

  try {
    do {
      const res = await client.send(
        new ListObjectsV2Command({
          Bucket: getBucket(),
          Prefix: 'rooms/',
          ContinuationToken: continuationToken,
        })
      );
      for (const obj of res.Contents ?? []) {
        const key = obj.Key || '';
        const match = /^rooms\/([A-Z0-9]+)\.json$/i.exec(key);
        if (match) {
          ids.push(match[1].toUpperCase());
        }
      }
      continuationToken = res.IsTruncated ? res.NextContinuationToken : undefined;
    } while (continuationToken && ids.length < 500);
  } catch (err) {
    console.error('Error listing room snapshots from R2:', err);
  }

  return ids;
}

export async function uploadRecordingToR2(
  roomId: string,
  filePath: string,
  contentType: string
): Promise<void> {
  const client = getClient();
  if (!client) {
    throw new Error('R2 no está configurado en las variables de entorno.');
  }
  const stream = fs.createReadStream(filePath);
  const stat = await fs.promises.stat(filePath);
  await client.send(
    new PutObjectCommand({
      Bucket: getBucket(),
      Key: recordingKey(roomId),
      Body: stream,
      ContentLength: stat.size,
      ContentType: contentType || 'audio/webm',
    })
  );
}

export async function headRecordingFromR2(
  roomId: string
): Promise<{ contentLength: number; contentType: string } | null> {
  const client = getClient();
  if (!client) return null;
  try {
    const res = await client.send(
      new HeadObjectCommand({
        Bucket: getBucket(),
        Key: recordingKey(roomId),
      })
    );
    return {
      contentLength: res.ContentLength ?? 0,
      contentType: res.ContentType || 'audio/webm',
    };
  } catch (err) {
    if (isNotFoundError(err)) return null;
    throw err;
  }
}

export async function getRecordingStreamFromR2(
  roomId: string,
  range?: { start: number; end: number }
): Promise<{
  stream: Readable;
  contentLength: number;
  contentType: string;
} | null> {
  const client = getClient();
  if (!client) return null;
  try {
    const res = await client.send(
      new GetObjectCommand({
        Bucket: getBucket(),
        Key: recordingKey(roomId),
        Range: range ? `bytes=${range.start}-${range.end}` : undefined,
      })
    );
    if (!res.Body) return null;
    return {
      stream: res.Body as Readable,
      contentLength: res.ContentLength ?? 0,
      contentType: res.ContentType || 'audio/webm',
    };
  } catch (err) {
    if (isNotFoundError(err)) return null;
    throw err;
  }
}

export async function uploadQuestionAudioToR2(
  roomId: string,
  questionId: string,
  buffer: Buffer,
  contentType: string
): Promise<void> {
  const client = getClient();
  if (!client) return;
  await client.send(
    new PutObjectCommand({
      Bucket: getBucket(),
      Key: questionAudioKey(roomId, questionId),
      Body: buffer,
      ContentLength: buffer.length,
      ContentType: contentType || 'audio/webm',
    })
  );
}

export async function getQuestionAudioFromR2(
  roomId: string,
  questionId: string
): Promise<{ buffer: Buffer; contentType: string } | null> {
  const client = getClient();
  if (!client) return null;
  try {
    const res = await client.send(
      new GetObjectCommand({
        Bucket: getBucket(),
        Key: questionAudioKey(roomId, questionId),
      })
    );
    if (!res.Body) return null;
    const bytes = await res.Body.transformToByteArray();
    return {
      buffer: Buffer.from(bytes),
      contentType: res.ContentType || 'audio/webm',
    };
  } catch (err) {
    if (isNotFoundError(err)) return null;
    console.error('Error loading question audio from R2:', err);
    return null;
  }
}

export async function testR2Connection(): Promise<{
  configured: boolean;
  ok: boolean;
  error?: string;
}> {
  if (!isR2Configured()) {
    return { configured: false, ok: false, error: 'R2 no configurado' };
  }
  try {
    // Head a non-existent key: 404 proves bucket + credentials work without writing anything
    await headRecordingFromR2('__HEALTHCHECK__');
    return { configured: true, ok: true };
  } catch (err) {
    return {
      configured: true,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
