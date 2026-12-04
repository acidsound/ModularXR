import { DurableObject } from 'cloudflare:workers';
import { applyPatchOps, type PatchOp } from '@modularxr/agent-core';
import {
  AGENT_SERVER_ORIGIN,
  applyRoomUpdate,
  createRoomDocument,
  decodeRoomFrame,
  documentFromUpdate,
  encodeRoomDocument,
  MAX_ROOM_STATE_BYTES,
  MAX_ROOM_UPDATE_BYTES,
  readAgentControl,
  readRoomScene,
  ROOM_KEY,
  ROOM_KEY_PROTOCOL_PREFIX,
  ROOM_PROTOCOL,
  roomSnapshotFrame,
  roomUpdateFrame,
  writeAgentRoomMeta,
  writeSceneChanges,
  type RoomAgentControlState
} from '@modularxr/net-sync';
import { MAX_SHARED_SCENE_BYTES, parseSharedScene, type MxrScene } from '@modularxr/scene-schema';

interface RoomEnv {
  ROOM_IDLE_MS: string;
}

interface RoomMetadata {
  keyDigest: string;
  expiresAt: number;
  agentSeq?: number;
}

interface RoomPeer {
  windowStart: number;
  updates: number;
}

interface AgentUndoEntry {
  seq: number;
  agentName: string;
  summary: string;
  timestamp: number;
  beforeSceneJson: string;
}

export type AgentSnapshotRpcResult =
  | { ok: true; sceneJson: string; control: RoomAgentControlState }
  | { ok: false; status: number; error: string };

export type AgentMutationRpcResult =
  | {
      ok: true;
      sceneJson: string;
      summary: string;
      warnings: string[];
      agentUndoDepth: number;
    }
  | { ok: false; status: number; code?: string; error: string };

const encoder = new TextEncoder();
const MAX_PEERS = 8;
const UPDATES_PER_WINDOW = 60;
const UPDATE_WINDOW_MS = 10_000;
const AGENT_OPS_PER_WINDOW = 20;
const MAX_AGENT_UNDO_TURNS = 20;

async function digest(key: string): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(key)));
  return Array.from(hash, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function sanitizeAgentName(raw: string | undefined): string {
  const trimmed = (raw ?? '').trim().toUpperCase().replace(/[^A-Z0-9 _.-]/g, '');
  return trimmed.slice(0, 20) || 'AGENT';
}

export class RoomCoordinator extends DurableObject<RoomEnv> {
  private metadata: RoomMetadata | undefined;
  private doc: ReturnType<typeof createRoomDocument> | undefined;
  private agentUndo: AgentUndoEntry[] = [];
  private agentWindow: RoomPeer = { windowStart: 0, updates: 0 };
  private readonly idleMs: number;

  constructor(ctx: DurableObjectState, env: RoomEnv) {
    super(ctx, env);
    this.idleMs = Number(env.ROOM_IDLE_MS);
    if (!Number.isSafeInteger(this.idleMs) || this.idleMs <= 0) throw new Error('Invalid room expiry.');
    void ctx.blockConcurrencyWhile(async () => {
      const [metadata, update, undo] = await Promise.all([
        ctx.storage.get<RoomMetadata>('room'),
        ctx.storage.get<Uint8Array>('scene'),
        ctx.storage.get<AgentUndoEntry[]>('agentUndo')
      ]);
      this.metadata = metadata;
      this.doc = update ? documentFromUpdate(update) : undefined;
      this.agentUndo = Array.isArray(undo) ? undo.slice(-MAX_AGENT_UNDO_TURNS) : [];
    });
  }

  private async verifyAgentKey(key: string): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
    if (!ROOM_KEY.test(key)) return { ok: false, status: 404, error: 'Room not available.' };
    const now = Date.now();
    if (!this.metadata || !this.doc || now >= this.metadata.expiresAt) {
      return { ok: false, status: 404, error: 'Room not available.' };
    }
    const keyDigest = await digest(key);
    if (keyDigest !== this.metadata.keyDigest) {
      return { ok: false, status: 404, error: 'Room not available.' };
    }
    return { ok: true };
  }

  private checkAgentRateLimit(now: number): boolean {
    if (now - this.agentWindow.windowStart >= UPDATE_WINDOW_MS) {
      this.agentWindow = { windowStart: now, updates: 1 };
      return true;
    }
    if (this.agentWindow.updates >= AGENT_OPS_PER_WINDOW) {
      return false;
    }
    this.agentWindow.updates += 1;
    return true;
  }

  private broadcastDelta(delta: Uint8Array): void {
    const frame = roomUpdateFrame(delta);
    for (const peerSocket of this.ctx.getWebSockets()) {
      if (peerSocket.readyState === WebSocket.OPEN) {
        try {
          peerSocket.send(frame);
        } catch {
          // Ignore broken sockets; close lifecycle will clean them up
        }
      }
    }
  }

  private async updatePeerCount(excludeSocket?: WebSocket): Promise<void> {
    if (!this.doc || !this.metadata) return;
    const count = this.ctx
      .getWebSockets()
      .filter((s) => s !== excludeSocket && s.readyState === WebSocket.OPEN).length;
    const current = readAgentControl(this.doc);
    if (current.peerCount === count) return;

    const deltas: Uint8Array[] = [];
    const onUpdate = (u: Uint8Array) => deltas.push(u);
    this.doc.on('update', onUpdate);
    try {
      writeAgentRoomMeta(this.doc, { peerCount: count });
    } finally {
      this.doc.off('update', onUpdate);
    }
    const encoded = encodeRoomDocument(this.doc);
    if (encoded.byteLength <= MAX_ROOM_STATE_BYTES) {
      await this.ctx.storage.put('scene', encoded);
      for (const delta of deltas) {
        if (delta.byteLength <= MAX_ROOM_UPDATE_BYTES) {
          this.broadcastDelta(delta);
        }
      }
    }
  }

  private async commitAgentSceneTransition(
    beforeScene: MxrScene,
    nextScene: MxrScene,
    nextUndoStack: AgentUndoEntry[],
    agentName: string,
    summary: string,
    kind: 'apply' | 'replace' | 'undo'
  ): Promise<{ ok: true; sceneJson: string; agentUndoDepth: number } | { ok: false; status: number; error: string }> {
    if (!this.doc || !this.metadata) {
      return { ok: false, status: 404, error: 'Room not available.' };
    }
    const now = Date.now();
    const nextSeq = (this.metadata.agentSeq ?? 0) + 1;
    const nextSceneJson = JSON.stringify(nextScene);
    if (encoder.encode(nextSceneJson).byteLength > MAX_SHARED_SCENE_BYTES) {
      return { ok: false, status: 413, error: 'Scene exceeds the 512 KB room limit.' };
    }

    // Apply on a cloned Y.Doc first so failures never corrupt live room state
    const candidate = documentFromUpdate(encodeRoomDocument(this.doc));
    const deltas: Uint8Array[] = [];
    const onUpdate = (u: Uint8Array) => deltas.push(u);
    candidate.on('update', onUpdate);
    let encoded: Uint8Array;
    try {
      candidate.transact(() => {
        writeSceneChanges(candidate, beforeScene, nextScene, AGENT_SERVER_ORIGIN);
        writeAgentRoomMeta(
          candidate,
          {
            peerCount: this.ctx.getWebSockets().filter((s) => s.readyState === WebSocket.OPEN).length,
            agentUndoDepth: nextUndoStack.length,
            lastAgentEdit: {
              seq: nextSeq,
              agentName,
              summary,
              timestamp: now,
              kind
            }
          },
          AGENT_SERVER_ORIGIN
        );
      }, AGENT_SERVER_ORIGIN);
      encoded = encodeRoomDocument(candidate);
      if (encoded.byteLength > MAX_ROOM_STATE_BYTES) {
        throw new Error('Room state exceeds the 1 MB limit.');
      }
      if (deltas.some((d) => d.byteLength > MAX_ROOM_UPDATE_BYTES)) {
        throw new Error('Agent edit exceeds the 128 KB live update limit. Apply smaller incremental PatchOps.');
      }
      readRoomScene(candidate);
    } catch (cause) {
      candidate.destroy();
      return {
        ok: false,
        status: 413,
        error: cause instanceof Error ? cause.message : 'Agent update could not be applied.'
      };
    } finally {
      candidate.off('update', onUpdate);
    }

    this.doc.destroy();
    this.doc = candidate;
    this.agentUndo = nextUndoStack;
    this.metadata = { ...this.metadata, expiresAt: now + this.idleMs, agentSeq: nextSeq };
    await this.ctx.storage.put({
      room: this.metadata,
      scene: encoded,
      agentUndo: this.agentUndo
    });
    for (const delta of deltas) {
      this.broadcastDelta(delta);
    }
    return { ok: true, sceneJson: nextSceneJson, agentUndoDepth: this.agentUndo.length };
  }

  async initialize(key: string, sceneJson: string): Promise<boolean> {
    const keyDigest = await digest(key);
    if (this.metadata || this.doc) return false;
    const scene = parseSharedScene(sceneJson);
    const doc = createRoomDocument();
    writeSceneChanges(doc, undefined, scene);
    writeAgentRoomMeta(doc, { locked: false, peerCount: 0, agentUndoDepth: 0 });
    const update = encodeRoomDocument(doc);
    if (update.byteLength > MAX_ROOM_STATE_BYTES) {
      doc.destroy();
      throw new Error('Room state is too large.');
    }
    const metadata: RoomMetadata = { keyDigest, expiresAt: Date.now() + this.idleMs, agentSeq: 0 };
    this.doc = doc;
    this.metadata = metadata;
    this.agentUndo = [];
    await this.ctx.storage.put({ room: metadata, scene: update, agentUndo: [] });
    await this.ctx.storage.setAlarm(metadata.expiresAt);
    return true;
  }

  async getAgentSnapshot(key: string): Promise<AgentSnapshotRpcResult> {
    const auth = await this.verifyAgentKey(key);
    if (!auth.ok) return auth;
    const scene = readRoomScene(this.doc!);
    const control = readAgentControl(this.doc!);
    return {
      ok: true,
      sceneJson: JSON.stringify(scene),
      control: {
        ...control,
        peerCount: this.ctx.getWebSockets().filter((s) => s.readyState === WebSocket.OPEN).length,
        agentUndoDepth: this.agentUndo.length
      }
    };
  }

  async applyAgentPatch(
    key: string,
    ops: PatchOp[],
    agentName = 'AGENT',
    customSummary?: string
  ): Promise<AgentMutationRpcResult> {
    const auth = await this.verifyAgentKey(key);
    if (!auth.ok) return auth;
    const now = Date.now();
    if (!this.checkAgentRateLimit(now)) {
      return { ok: false, status: 429, code: 'RATE_LIMITED', error: 'Too many agent edits. Wait a few seconds.' };
    }
    if (readAgentControl(this.doc!).locked) {
      return {
        ok: false,
        status: 423,
        code: 'AGENT_LOCKED',
        error: 'Room is currently locked by host (AGENT LOCK). Read-only mode.'
      };
    }

    const beforeScene = readRoomScene(this.doc!);
    const beforeSceneJson = JSON.stringify(beforeScene);
    let applied;
    try {
      applied = applyPatchOps(beforeScene, ops, customSummary);
    } catch (cause) {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_PATCH_OPS',
        error: cause instanceof Error ? cause.message : 'Invalid PatchOps.'
      };
    }

    const cleanName = sanitizeAgentName(agentName);
    const nextUndo = [
      ...this.agentUndo,
      {
        seq: (this.metadata!.agentSeq ?? 0) + 1,
        agentName: cleanName,
        summary: applied.summary,
        timestamp: now,
        beforeSceneJson
      }
    ].slice(-MAX_AGENT_UNDO_TURNS);

    const committed = await this.commitAgentSceneTransition(
      beforeScene,
      applied.scene,
      nextUndo,
      cleanName,
      applied.summary,
      'apply'
    );
    if (!committed.ok) return committed;
    return {
      ok: true,
      sceneJson: committed.sceneJson,
      summary: applied.summary,
      warnings: applied.warnings,
      agentUndoDepth: committed.agentUndoDepth
    };
  }

  async replaceAgentScene(
    key: string,
    sceneJson: string,
    agentName = 'AGENT',
    summary = 'NEW SCENE'
  ): Promise<AgentMutationRpcResult> {
    const auth = await this.verifyAgentKey(key);
    if (!auth.ok) return auth;
    const now = Date.now();
    if (!this.checkAgentRateLimit(now)) {
      return { ok: false, status: 429, code: 'RATE_LIMITED', error: 'Too many agent edits. Wait a few seconds.' };
    }
    if (readAgentControl(this.doc!).locked) {
      return {
        ok: false,
        status: 423,
        code: 'AGENT_LOCKED',
        error: 'Room is currently locked by host (AGENT LOCK). Read-only mode.'
      };
    }

    let nextScene: MxrScene;
    try {
      nextScene = parseSharedScene(sceneJson);
    } catch (cause) {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_SCENE',
        error: cause instanceof Error ? cause.message : 'Invalid scene.'
      };
    }

    const beforeScene = readRoomScene(this.doc!);
    const cleanName = sanitizeAgentName(agentName);
    const cleanSummary = summary.trim().slice(0, 96) || `SCENE: ${nextScene.title}`;
    const nextUndo = [
      ...this.agentUndo,
      {
        seq: (this.metadata!.agentSeq ?? 0) + 1,
        agentName: cleanName,
        summary: cleanSummary,
        timestamp: now,
        beforeSceneJson: JSON.stringify(beforeScene)
      }
    ].slice(-MAX_AGENT_UNDO_TURNS);

    const committed = await this.commitAgentSceneTransition(
      beforeScene,
      nextScene,
      nextUndo,
      cleanName,
      cleanSummary,
      'replace'
    );
    if (!committed.ok) return committed;
    return {
      ok: true,
      sceneJson: committed.sceneJson,
      summary: cleanSummary,
      warnings: [],
      agentUndoDepth: committed.agentUndoDepth
    };
  }

  async undoAgentTurn(
    key: string,
    agentName = 'AGENT',
    bypassLock = false
  ): Promise<AgentMutationRpcResult> {
    const auth = await this.verifyAgentKey(key);
    if (!auth.ok) return auth;
    if (!bypassLock && readAgentControl(this.doc!).locked) {
      return {
        ok: false,
        status: 423,
        code: 'AGENT_LOCKED',
        error: 'Room is currently locked by host (AGENT LOCK). Read-only mode.'
      };
    }
    if (this.agentUndo.length === 0) {
      return { ok: false, status: 409, code: 'EMPTY_UNDO', error: 'No agent turns to undo in this room.' };
    }

    const beforeScene = readRoomScene(this.doc!);
    const nextUndo = [...this.agentUndo];
    const target = nextUndo.pop()!;
    const restored = parseSharedScene(target.beforeSceneJson);
    const cleanName = sanitizeAgentName(agentName);
    const undoSummary = `UNDO (${target.summary})`.slice(0, 96);

    const committed = await this.commitAgentSceneTransition(
      beforeScene,
      restored,
      nextUndo,
      cleanName,
      undoSummary,
      'undo'
    );
    if (!committed.ok) return committed;
    return {
      ok: true,
      sceneJson: committed.sceneJson,
      summary: undoSummary,
      warnings: [],
      agentUndoDepth: committed.agentUndoDepth
    };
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

    // Sync accurate peer count before sending initial snapshot so solo/collab detection is immediate
    const peerCount = this.ctx.getWebSockets().length;
    const deltas: Uint8Array[] = [];
    const onUpdate = (u: Uint8Array) => deltas.push(u);
    this.doc.on('update', onUpdate);
    try {
      writeAgentRoomMeta(this.doc, { peerCount, agentUndoDepth: this.agentUndo.length });
    } finally {
      this.doc.off('update', onUpdate);
    }

    endpoint.send(roomSnapshotFrame(this.doc));
    for (const delta of deltas) {
      const frame = roomUpdateFrame(delta);
      for (const peerSocket of this.ctx.getWebSockets()) {
        if (peerSocket !== endpoint && peerSocket.readyState === WebSocket.OPEN) {
          peerSocket.send(frame);
        }
      }
    }

    this.metadata = { ...this.metadata, expiresAt: now + this.idleMs };
    await this.ctx.storage.put({ room: this.metadata, scene: encodeRoomDocument(this.doc) });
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

  async webSocketClose(socket: WebSocket): Promise<void> {
    await this.updatePeerCount(socket);
  }

  async webSocketError(socket: WebSocket): Promise<void> {
    await this.updatePeerCount(socket);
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
    this.agentUndo = [];
    await this.ctx.storage.deleteAll();
  }
}
