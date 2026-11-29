import { DurableObject } from 'cloudflare:workers';
import {
  applyRoomUpdate,
  createRoomDocument,
  decodeRoomFrame,
  documentFromUpdate,
  encodeRoomDocument,
  MAX_ROOM_STATE_BYTES,
  MAX_ROOM_UPDATE_BYTES,
  readRoomScene,
  ROOM_KEY,
  ROOM_KEY_PROTOCOL_PREFIX,
  ROOM_PROTOCOL,
  roomSnapshotFrame,
  writeSceneChanges
} from '@modularxr/net-sync';
import { MAX_SHARED_SCENE_BYTES, parseSharedScene } from '@modularxr/scene-schema';

interface RoomEnv {
  ROOM_IDLE_MS: string;
}

interface RoomMetadata {
  keyDigest: string;
  expiresAt: number;
}

interface RoomPeer {
  windowStart: number;
  updates: number;
}

const encoder = new TextEncoder();
const MAX_PEERS = 8;
const UPDATES_PER_WINDOW = 60;
const UPDATE_WINDOW_MS = 10_000;

async function digest(key: string): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(key)));
  return Array.from(hash, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export class RoomCoordinator extends DurableObject<RoomEnv> {
  private metadata: RoomMetadata | undefined;
  private doc: ReturnType<typeof createRoomDocument> | undefined;
  private readonly idleMs: number;

  constructor(ctx: DurableObjectState, env: RoomEnv) {
    super(ctx, env);
    this.idleMs = Number(env.ROOM_IDLE_MS);
    if (!Number.isSafeInteger(this.idleMs) || this.idleMs <= 0) throw new Error('Invalid room expiry.');
    void ctx.blockConcurrencyWhile(async () => {
      const [metadata, update] = await Promise.all([
        ctx.storage.get<RoomMetadata>('room'),
        ctx.storage.get<Uint8Array>('scene')
      ]);
      this.metadata = metadata;
      this.doc = update ? documentFromUpdate(update) : undefined;
    });
  }

  async initialize(key: string, sceneJson: string): Promise<boolean> {
    const keyDigest = await digest(key);
    if (this.metadata || this.doc) return false;
    const scene = parseSharedScene(sceneJson);
    const doc = createRoomDocument();
    writeSceneChanges(doc, undefined, scene);
    const update = encodeRoomDocument(doc);
    if (update.byteLength > MAX_ROOM_STATE_BYTES) {
      doc.destroy();
      throw new Error('Room state is too large.');
    }
    const metadata = { keyDigest, expiresAt: Date.now() + this.idleMs };
    this.doc = doc;
    this.metadata = metadata;
    await this.ctx.storage.put({ room: metadata, scene: update });
    await this.ctx.storage.setAlarm(metadata.expiresAt);
    return true;
  }

  async fetch(request: Request): Promise<Response> {
    const protocols = (request.headers.get('Sec-WebSocket-Protocol') ?? '').split(',').map((value) => value.trim());
    const key = protocols.find((protocol) => protocol.startsWith(ROOM_KEY_PROTOCOL_PREFIX))?.slice(ROOM_KEY_PROTOCOL_PREFIX.length);
    if (!protocols.includes(ROOM_PROTOCOL) || !key || !ROOM_KEY.test(key)) return new Response('Room not available.', { status: 404 });
    const keyDigest = await digest(key);
    const now = Date.now();
    if (!this.metadata || !this.doc || now >= this.metadata.expiresAt || keyDigest !== this.metadata.keyDigest) {
      return new Response('Room not available.', { status: 404 });
    }
    if (this.ctx.getWebSockets().length >= MAX_PEERS) return new Response('Room is full.', { status: 429 });

    const { 0: client, 1: endpoint } = new WebSocketPair();
    this.ctx.acceptWebSocket(endpoint);
    endpoint.serializeAttachment({ windowStart: now, updates: 0 } satisfies RoomPeer);
    endpoint.send(roomSnapshotFrame(this.doc));
    this.metadata = { ...this.metadata, expiresAt: now + this.idleMs };
    await this.ctx.storage.put('room', this.metadata);
    return new Response(null, {
      status: 101,
      webSocket: client,
      headers: { 'Sec-WebSocket-Protocol': ROOM_PROTOCOL }
    });
  }

  async webSocketMessage(socket: WebSocket, message: string | ArrayBuffer): Promise<void> {
    const now = Date.now();
    if (!this.metadata || !this.doc || now >= this.metadata.expiresAt) {
      socket.close(4001, 'Room expired.');
      return;
    }
    if (typeof message === 'string' || message.byteLength > MAX_ROOM_UPDATE_BYTES) {
      socket.close(4003, 'Invalid room update.');
      return;
    }
    const previous = socket.deserializeAttachment() as RoomPeer | null;
    const peer = previous && now - previous.windowStart < UPDATE_WINDOW_MS
      ? previous
      : { windowStart: now, updates: 0 };
    if (peer.updates >= UPDATES_PER_WINDOW) {
      socket.close(4004, 'Room updates too frequent.');
      return;
    }
    socket.serializeAttachment({ ...peer, updates: peer.updates + 1 } satisfies RoomPeer);

    let candidate: ReturnType<typeof createRoomDocument> | undefined;
    let encoded: Uint8Array;
    try {
      const { kind, update } = decodeRoomFrame(new Uint8Array(message));
      if (kind !== 'update') throw new Error('Expected a live update.');
      candidate = documentFromUpdate(encodeRoomDocument(this.doc));
      applyRoomUpdate(candidate, update);
      encoded = encodeRoomDocument(candidate);
      if (encoded.byteLength > MAX_ROOM_STATE_BYTES ||
          encoder.encode(JSON.stringify(readRoomScene(candidate))).byteLength > MAX_SHARED_SCENE_BYTES) {
        throw new Error('Room state is too large.');
      }
    } catch {
      candidate?.destroy();
      socket.close(4003, 'Invalid room update.');
      return;
    }

    this.doc.destroy();
    this.doc = candidate;
    this.metadata = { ...this.metadata, expiresAt: now + this.idleMs };
    const stored = this.ctx.storage.put({ room: this.metadata, scene: encoded });
    for (const peerSocket of this.ctx.getWebSockets()) {
      if (peerSocket !== socket && peerSocket.readyState === WebSocket.OPEN) peerSocket.send(message);
    }
    await stored;
  }

  async alarm(): Promise<void> {
    if (this.metadata && Date.now() < this.metadata.expiresAt) {
      await this.ctx.storage.setAlarm(this.metadata.expiresAt);
      return;
    }
    for (const socket of this.ctx.getWebSockets()) socket.close(4001, 'Room expired.');
    this.doc?.destroy();
    this.doc = undefined;
    this.metadata = undefined;
    await this.ctx.storage.deleteAll();
  }
}
