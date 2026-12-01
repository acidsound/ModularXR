import {
  applyRoomUpdate,
  createRoomDocument,
  createRoomHistory,
  decodeRoomFrame,
  documentFromUpdate,
  LIVE_PARAM_ORIGIN,
  LOCAL_SCENE_ORIGIN,
  MAX_ROOM_STATE_BYTES,
  MAX_ROOM_UPDATE_BYTES,
  readRoomScene,
  ROOM_CREATE_ACTION,
  ROOM_ID,
  ROOM_KEY,
  ROOM_KEY_PROTOCOL_PREFIX,
  ROOM_PROTOCOL,
  roomUpdateFrame,
  writeLiveParam,
  writeSceneChanges
} from '@modularxr/net-sync';
import { MAX_SHARED_SCENE_BYTES, parseSharedScene, type MxrScene } from '@modularxr/scene-schema';
import { apiUrl, getTurnstileToken } from './shareScene.js';

interface Invite {
  roomId: string;
  key: string;
}

const LIVE_PARAM_FLUSH_INTERVAL_MS = 50;

export function readRoomInvite(hash: string): Invite {
  const [roomId, key, extra] = hash.replace(/^#room=/, '').split('.');
  if (!roomId || !key || extra !== undefined || !ROOM_ID.test(roomId) || !ROOM_KEY.test(key)) {
    throw new Error('Invalid live room invitation.');
  }
  return { roomId, key };
}

export async function createLiveRoom(scene: MxrScene, challenge: HTMLElement, signal: AbortSignal): Promise<URL> {
  const json = JSON.stringify(scene);
  if (new Blob([json]).size > MAX_SHARED_SCENE_BYTES) throw new Error('Scene exceeds the 512 KB room limit.');
  parseSharedScene(json);
  const endpoint = apiUrl('/api/rooms');
  const token = await getTurnstileToken(challenge,
    AbortSignal.any([signal, AbortSignal.timeout(90000)]), ROOM_CREATE_ACTION);
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Turnstile-Token': token },
    body: json,
    signal: AbortSignal.any([signal, AbortSignal.timeout(15000)])
  });
  if (response.status !== 201) {
    const body = await response.json().catch(() => null) as { error?: unknown } | null;
    throw new Error(typeof body?.error === 'string' ? body.error : 'Could not create a room.');
  }
  const body = await response.json() as { url?: unknown };
  if (typeof body.url !== 'string') throw new Error('Invalid room invitation.');
  const remote = new URL(body.url);
  readRoomInvite(remote.hash);
  const invite = new URL(location.href);
  invite.hash = remote.hash;
  return invite;
}

export class LiveRoom {
  private readonly socket: WebSocket;
  private doc: ReturnType<typeof createRoomDocument> | undefined;
  private history: ReturnType<typeof createRoomHistory> | undefined;
  private previous: MxrScene | undefined;
  private closed = false;
  private readonly connectTimer: number;
  private readonly pendingLiveParams = new Map<string, { nodeId: string; paramId: string; value: number }>();
  private liveParamTimer: number | undefined;
  private lastLiveFlushMs = 0;

  constructor(
    readonly inviteUrl: URL,
    private readonly onScene: (scene: MxrScene, first: boolean) => void,
    onEnd: (message: string) => void
  ) {
    const { roomId, key } = readRoomInvite(inviteUrl.hash);
    const ws = apiUrl(`/api/rooms/${roomId}/ws`);
    ws.protocol = ws.protocol === 'https:' ? 'wss:' : 'ws:';
    this.socket = new WebSocket(ws, [ROOM_PROTOCOL, ROOM_KEY_PROTOCOL_PREFIX + key]);
    this.socket.binaryType = 'arraybuffer';
    this.connectTimer = window.setTimeout(() => {
      if (this.doc || this.closed) return;
      this.close();
      onEnd('ROOM CONNECTION TIMED OUT');
    }, 12000);

    this.socket.addEventListener('message', (event: MessageEvent<unknown>) => {
      if (this.closed) return;
      try {
        if (!(event.data instanceof ArrayBuffer) || event.data.byteLength > MAX_ROOM_STATE_BYTES + 16) {
          throw new Error('Invalid room frame.');
        }
        const { kind, update } = decodeRoomFrame(new Uint8Array(event.data));
        const first = !this.doc;
        if (first) {
          if (kind !== 'snapshot') throw new Error('Room snapshot was missing.');
          this.doc = documentFromUpdate(update);
          // Decode the initial scene first so every shared root has its concrete Yjs type.
          readRoomScene(this.doc);
          this.history = createRoomHistory(this.doc);
          window.clearTimeout(this.connectTimer);
          this.doc.on('update', (change: Uint8Array, origin: unknown) => {
            if ((origin !== LOCAL_SCENE_ORIGIN && origin !== LIVE_PARAM_ORIGIN && origin !== this.history) ||
                this.socket.readyState !== WebSocket.OPEN) return;
            const frame = roomUpdateFrame(change);
            if (frame.byteLength > MAX_ROOM_UPDATE_BYTES) {
              this.close();
              onEnd('ROOM UPDATE TOO LARGE. REOPEN THE INVITE TO REJOIN.');
            } else {
              this.socket.send(frame.slice().buffer);
            }
          });
        } else {
          if (kind !== 'update') throw new Error('Unexpected room snapshot.');
          applyRoomUpdate(this.doc!, update);
        }
        const scene = readRoomScene(this.doc!);
        this.previous = structuredClone(scene);
        this.onScene(scene, first);
      } catch {
        this.close();
        onEnd('ROOM SYNC FAILED. REOPEN THE INVITE TO REJOIN.');
      }
    });

    this.socket.addEventListener('close', (event) => {
      if (this.closed) return;
      const wasConnected = !!this.doc;
      this.close();
      onEnd(event.code === 4001 ? 'LIVE ROOM EXPIRED' :
        wasConnected ? 'ROOM DISCONNECTED. REOPEN THE INVITE TO REJOIN.' : 'ROOM UNAVAILABLE OR FULL');
    });
  }

  /**
   * Streams in-flight knob/fader/spatial parameter edits asynchronously (throttled ~20 Hz)
   * so remote peers see live movement before mouse-up / trigger-release.
   */
  publishLiveParam(nodeId: string, paramId: string, value: number): void {
    if (!this.doc || this.socket.readyState !== WebSocket.OPEN || !Number.isFinite(value)) return;
    this.pendingLiveParams.set(`${nodeId}:${paramId}`, { nodeId, paramId, value });
    const now = performance.now();
    const elapsed = now - this.lastLiveFlushMs;
    if (elapsed >= LIVE_PARAM_FLUSH_INTERVAL_MS) {
      this.flushLiveParams();
    } else if (this.liveParamTimer === undefined) {
      this.liveParamTimer = window.setTimeout(() => {
        this.liveParamTimer = undefined;
        this.flushLiveParams();
      }, LIVE_PARAM_FLUSH_INTERVAL_MS - elapsed);
    }
  }

  private flushLiveParams(): void {
    if (this.liveParamTimer !== undefined) {
      window.clearTimeout(this.liveParamTimer);
      this.liveParamTimer = undefined;
    }
    if (!this.doc || this.socket.readyState !== WebSocket.OPEN || this.pendingLiveParams.size === 0) {
      this.pendingLiveParams.clear();
      return;
    }
    this.lastLiveFlushMs = performance.now();
    const batch = Array.from(this.pendingLiveParams.values());
    this.pendingLiveParams.clear();
    for (const item of batch) {
      writeLiveParam(this.doc, item.nodeId, item.paramId, item.value);
    }
  }

  publish(next: MxrScene): void {
    if (!this.doc || !this.previous || this.socket.readyState !== WebSocket.OPEN) return;
    if (this.liveParamTimer !== undefined) {
      window.clearTimeout(this.liveParamTimer);
      this.liveParamTimer = undefined;
    }
    this.pendingLiveParams.clear();
    parseSharedScene(JSON.stringify(next));
    writeSceneChanges(this.doc, this.previous, next);
    this.history?.stopCapturing();
    this.previous = structuredClone(next);
  }

  get canUndo(): boolean { return this.history?.canUndo() ?? false; }

  get canRedo(): boolean { return this.history?.canRedo() ?? false; }

  stepHistory(direction: 'undo' | 'redo'): boolean {
    if (!this.doc || !this.history || this.socket.readyState !== WebSocket.OPEN || !this.history[direction]()) return false;
    const doc = this.doc;
    if (!doc) return false;
    const scene = readRoomScene(doc);
    this.previous = structuredClone(scene);
    this.onScene(scene, false);
    return true;
  }

  close(): void {
    this.closed = true;
    window.clearTimeout(this.connectTimer);
    if (this.liveParamTimer !== undefined) {
      window.clearTimeout(this.liveParamTimer);
      this.liveParamTimer = undefined;
    }
    this.pendingLiveParams.clear();
    this.history?.destroy();
    this.history = undefined;
    this.doc?.destroy();
    this.doc = undefined;
    if (this.socket.readyState < WebSocket.CLOSING) this.socket.close();
  }
}
