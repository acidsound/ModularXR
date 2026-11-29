import { DurableObject } from 'cloudflare:workers';
import { ROOM_CREATE_ACTION, ROOM_ID } from '@modularxr/net-sync';
import {
  MAX_SHARED_SCENE_BYTES,
  SHORT_SCENE_ID,
  SharedSceneSizeError,
  TURNSTILE_SCENE_ACTION,
  parseSharedScene,
  readSharedSceneBytes
} from '@modularxr/scene-schema';
import { RoomCoordinator } from './roomCoordinator.js';

export { RoomCoordinator } from './roomCoordinator.js';

interface Env {
  WEB_SCENE_URL: string;
  SCENE_STORAGE_BYTES: string;
  SCENE_MONTHLY_READS: string;
  SCENE_MONTHLY_WRITES: string;
  TURNSTILE_SECRET_KEY?: string;
  MXR_BUCKET: R2Bucket;
  SCENE_STORAGE: DurableObjectNamespace<SceneStorage>;
  SCENE_UPLOAD_RATE: RateLimit;
  SCENE_READ_RATE: RateLimit;
  ROOM_IDLE_MS: string;
  ROOMS: DurableObjectNamespace<RoomCoordinator>;
  ROOM_CREATE_RATE: RateLimit;
  ROOM_JOIN_RATE: RateLimit;
}

const SCENE_MEDIA_TYPE = 'application/vnd.modularxr.scene+json';
const SITEVERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

function error(message: string, status: number): Response {
  return Response.json({ error: message }, { status, headers: { 'Cache-Control': 'no-store' } });
}

function cors(response: Response, request: Request, origin: string): Response {
  const headers = new Headers(response.headers);
  headers.set('Vary', 'Origin');
  headers.set('Cross-Origin-Resource-Policy', 'cross-origin');
  if (request.headers.get('Origin') === origin) headers.set('Access-Control-Allow-Origin', origin);
  return new Response(response.body, { status: response.status, headers });
}

async function verifyUpload(request: Request, env: Env, hostname: string, action: string): Promise<boolean> {
  const token = request.headers.get('X-Turnstile-Token');
  if (!token || token.length > 2048 || !env.TURNSTILE_SECRET_KEY) return false;
  const response = await fetch(SITEVERIFY_URL, {
    method: 'POST',
    body: new URLSearchParams({ secret: env.TURNSTILE_SECRET_KEY, response: token }),
    signal: AbortSignal.timeout(8000)
  });
  if (!response.ok) throw new Error('Turnstile service unavailable.');
  const check = await response.json<{ success?: boolean; hostname?: string; action?: string }>();
  return check.success === true && check.hostname === hostname && check.action === action;
}

function randomHex(bytes: number): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function route(request: Request, env: Env, web: URL): Promise<Response> {
  const { pathname } = new URL(request.url);
  const isUpload = pathname === '/api/scenes';
  const createRoom = pathname === '/api/rooms';
  const roomId = pathname.startsWith('/api/rooms/') && pathname.endsWith('/ws') ? pathname.slice(11, -3) : '';
  const joinRoom = ROOM_ID.test(roomId);
  const id = pathname.startsWith('/api/scenes/') ? pathname.slice('/api/scenes/'.length) : '';
  const isRead = SHORT_SCENE_ID.test(id);
  if (!isUpload && !isRead && !createRoom && !joinRoom) return error('Not found.', 404);
  const origin = request.headers.get('Origin');
  if (origin && origin !== web.origin) return error('Origin not allowed.', 403);
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  if (joinRoom) {
    if (request.method !== 'GET' || request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return error('WebSocket upgrade required.', 426);
    }
    if (origin !== web.origin) return error('Origin not allowed.', 403);
    if (!(await env.ROOM_JOIN_RATE.limit({ key: ip })).success) return error('Too many room joins.', 429);
    return env.ROOMS.get(env.ROOMS.idFromName(roomId)).fetch(request);
  }
  const writes = isUpload || createRoom;
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: {
      'Access-Control-Allow-Methods': writes ? 'POST, OPTIONS' : 'GET, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, X-Turnstile-Token',
      'Access-Control-Max-Age': '600'
    } });
  }
  if (request.method !== (writes ? 'POST' : 'GET')) return error('Method not allowed.', 405);

  const limiter = createRoom ? env.ROOM_CREATE_RATE : isUpload ? env.SCENE_UPLOAD_RATE : env.SCENE_READ_RATE;
  if (!(await limiter.limit({ key: ip })).success) return error('Too many requests. Try again shortly.', 429);
  if (isRead) return env.SCENE_STORAGE.get(env.SCENE_STORAGE.idFromName('shared-scenes')).read(id);

  if (!env.TURNSTILE_SECRET_KEY) return error('Shared scene uploads are unavailable.', 503);
  if (Number(request.headers.get('Content-Length')) > MAX_SHARED_SCENE_BYTES) {
    return error('Scene exceeds the 512 KB sharing limit.', 413);
  }
  if (!await verifyUpload(request, env, web.hostname, createRoom ? ROOM_CREATE_ACTION : TURNSTILE_SCENE_ACTION)) {
    return error('Verification failed. Try again.', 403);
  }

  let bytes: Uint8Array;
  let sceneJson: string;
  try {
    bytes = await readSharedSceneBytes(request.body);
    sceneJson = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(bytes);
    if (!createRoom) parseSharedScene(sceneJson);
    else sceneJson = JSON.stringify(parseSharedScene(sceneJson));
  } catch (cause) {
    return error(cause instanceof SharedSceneSizeError ? cause.message : 'Invalid or unsupported scene.',
      cause instanceof SharedSceneSizeError ? 413 : 400);
  }

  if (createRoom) {
    const roomId = randomHex(8);
    const key = randomHex(16);
    const room = env.ROOMS.get(env.ROOMS.idFromName(roomId));
    if (!await room.initialize(key, sceneJson)) return error('Could not create a room. Try again.', 503);
    web.hash = `room=${roomId}.${key}`;
    return Response.json({ roomId, url: web.href }, { status: 201, headers: { 'Cache-Control': 'no-store' } });
  }
  const storage = env.SCENE_STORAGE.get(env.SCENE_STORAGE.idFromName('shared-scenes'));
  const result = await storage.upload(bytes);
  if (result.status !== 201) return error(result.message, result.status);
  web.hash = `s=${result.id}`;
  return Response.json({ id: result.id, url: web.href }, { status: 201 });
}

export default {
  async fetch(request, env): Promise<Response> {
    const web = new URL(env.WEB_SCENE_URL);
    try {
      const response = await route(request, env, web);
      return response.status === 101 ? response : cors(response, request, web.origin);
    } catch {
      return cors(error('Shared scene service unavailable. Try again shortly.', 503), request, web.origin);
    }
  }
} satisfies ExportedHandler<Env>;

type UploadResult = { status: 201; id: string } | { status: 409 | 429 | 507; message: string };

function positiveLimit(value: string): number {
  const limit = Number(value);
  if (!Number.isSafeInteger(limit) || limit <= 0) throw new Error('Invalid scene storage limit.');
  return limit;
}

async function sceneDigest(bytes: Uint8Array): Promise<{ id: string; digest: string }> {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  const digest = Array.from(hash, (byte) => byte.toString(16).padStart(2, '0')).join('');
  const alphabet = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
  let number = BigInt(`0x${digest}`);
  let id = '';
  for (let index = 0; index < 10; index++) {
    id = alphabet[Number(number % 62n)] + id;
    number /= 62n;
  }
  return { id, digest };
}

export class SceneStorage extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const sql = ctx.storage.sql;
    sql.exec('CREATE TABLE IF NOT EXISTS scene (id TEXT PRIMARY KEY, digest TEXT NOT NULL, bytes INTEGER NOT NULL, stored INTEGER NOT NULL)');
    sql.exec('CREATE TABLE IF NOT EXISTS capacity (id INTEGER PRIMARY KEY, bytes INTEGER NOT NULL)');
    sql.exec('INSERT OR IGNORE INTO capacity VALUES (0, 0)');
    sql.exec('CREATE TABLE IF NOT EXISTS operations (month TEXT PRIMARY KEY, reads INTEGER NOT NULL, writes INTEGER NOT NULL)');
  }

  private charge(kind: 'reads' | 'writes'): boolean {
    const month = new Date().toISOString().slice(0, 7);
    const limit = positiveLimit(kind === 'reads' ? this.env.SCENE_MONTHLY_READS : this.env.SCENE_MONTHLY_WRITES);
    const sql = this.ctx.storage.sql;
    sql.exec('INSERT OR IGNORE INTO operations VALUES (?, 0, 0)', month);
    return sql.exec(
      `UPDATE operations SET ${kind} = ${kind} + 1 WHERE month = ? AND ${kind} < ? RETURNING ${kind}`,
      month, limit
    ).toArray().length === 1;
  }

  async upload(bytes: Uint8Array): Promise<UploadResult> {
    const { id, digest } = await sceneDigest(bytes);
    const sql = this.ctx.storage.sql;
    const reservation = this.ctx.storage.transactionSync(() => {
      const existing = sql.exec<{ digest: string; stored: number }>(
        'SELECT digest, stored FROM scene WHERE id = ?', id
      ).toArray()[0];
      if (existing && existing.digest !== digest) return 'collision';
      if (existing?.stored) return 'stored';

      const capacity = sql.exec<{ bytes: number }>('SELECT bytes FROM capacity WHERE id = 0').one();
      if (!existing && capacity.bytes + bytes.byteLength > positiveLimit(this.env.SCENE_STORAGE_BYTES)) return 'full';
      if (!this.charge('writes')) return 'limited';

      if (!existing) {
        sql.exec('INSERT INTO scene VALUES (?, ?, ?, 0)', id, digest, bytes.byteLength);
        sql.exec('UPDATE capacity SET bytes = bytes + ? WHERE id = 0', bytes.byteLength);
      }
      return 'reserved';
    });

    if (reservation === 'collision') return { status: 409, message: 'Short ID collision. Export the scene instead.' };
    if (reservation === 'full') return { status: 507, message: 'Shared scene storage is full. Export the scene instead.' };
    if (reservation === 'limited') return { status: 429, message: 'Monthly scene upload limit reached.' };
    if (reservation === 'reserved') {
      // A failed or interrupted attempt keeps its reservation. Retrying the same body
      // reuses those bytes and the conditional write cannot replace an existing object.
      await this.env.MXR_BUCKET.put(digest, bytes, {
        onlyIf: { etagDoesNotMatch: '*' },
        httpMetadata: { contentType: SCENE_MEDIA_TYPE }
      });
      sql.exec('UPDATE scene SET stored = 1 WHERE id = ?', id);
    }
    return { status: 201, id };
  }

  async read(id: string): Promise<Response> {
    const lookup = this.ctx.storage.transactionSync(() => {
      const scene = this.ctx.storage.sql.exec<{ digest: string }>(
        'SELECT digest FROM scene WHERE id = ? AND stored = 1', id
      ).toArray()[0];
      if (!scene) return { status: 404 } as const;
      if (!this.charge('reads')) return { status: 429 } as const;
      return { status: 200, digest: scene.digest } as const;
    });
    if (lookup.status === 404) return error('Shared scene not found.', 404);
    if (lookup.status === 429) return error('Monthly scene read limit reached.', 429);
    const object = await this.env.MXR_BUCKET.get(lookup.digest);
    if (!object) return error('Shared scene not found.', 404);
    return new Response(object.body, { headers: {
      'Content-Type': SCENE_MEDIA_TYPE,
      'Cache-Control': 'public, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff'
    } });
  }
}
