import {
  AGENT_CONTROL_ORIGIN,
  applyRoomUpdate,
  createRoomDocument,
  createRoomHistory,
  decodeRoomFrame,
  documentFromUpdate,
  LIVE_PARAM_ORIGIN,
  LOCAL_SCENE_ORIGIN,
  MAX_ROOM_STATE_BYTES,
  MAX_ROOM_UPDATE_BYTES,
  readAgentControl,
  readRoomScene,
  ROOM_CREATE_ACTION,
  ROOM_ID,
  ROOM_KEY,
  ROOM_KEY_PROTOCOL_PREFIX,
  ROOM_PROTOCOL,
  roomUpdateFrame,
  writeAgentLock,
  writeLiveParam,
  writeSceneChanges,
  type RoomAgentControlState,
  type RoomAgentEditMeta
} from '@modularxr/net-sync';
import { MAX_SHARED_SCENE_BYTES, parseSharedScene, type MxrScene } from '@modularxr/scene-schema';
import { apiUrl, getTurnstileToken } from './shareScene.js';

interface Invite {
  roomId: string;
  key: string;
}

export interface LiveRoomCallbacks {
  onScene: (scene: MxrScene, first: boolean) => void;
  onEnd: (message: string) => void;
  onAgentControl?: (state: RoomAgentControlState) => void;
  onAgentEdit?: (meta: RoomAgentEditMeta) => void;
}

const LIVE_PARAM_FLUSH_INTERVAL_MS = 50;
const MAX_SOLO_TIMELINE = 50;

export function readRoomInvite(hash: string): Invite {
  const [roomId, key, extra] = hash.replace(/^#room=/, '').split('.');
  if (!roomId || !key || extra !== undefined || !ROOM_ID.test(roomId) || !ROOM_KEY.test(key)) {
    throw new Error('Invalid live room invitation.');
  }
  return { roomId, key };
}

export function getRemoteMcpUrl(pinnedInvite?: URL): string {
  const url = apiUrl('/mcp');
  if (pinnedInvite) {
    const { roomId, key } = readRoomInvite(pinnedInvite.hash);
    url.searchParams.set('room', `${roomId}.${key}`);
  }
  return url.href;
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
  private readonly roomId: string;
  private readonly roomKey: string;
  private doc: ReturnType<typeof createRoomDocument> | undefined;
  private history: ReturnType<typeof createRoomHistory> | undefined;
  private previous: MxrScene | undefined;
  private closed = false;
  private readonly connectTimer: number;
  private readonly pendingLiveParams = new Map<string, { nodeId: string; paramId: string; value: number }>();
  private liveParamTimer: number | undefined;
  private lastLiveFlushMs = 0;

  private agentControl: RoomAgentControlState = { locked: false, peerCount: 1, agentUndoDepth: 0 };
  private lastSeenAgentSeq = 0;
  private readonly soloTimeline: Array<'local' | 'agent'> = [];
  private undoInFlight = false;

  constructor(
    readonly inviteUrl: URL,
    private readonly callbacks: LiveRoomCallbacks
  ) {
    const { roomId, key } = readRoomInvite(inviteUrl.hash);
    this.roomId = roomId;
    this.roomKey = key;
    const ws = apiUrl(`/api/rooms/${roomId}/ws`);
    ws.protocol = ws.protocol === 'https:' ? 'wss:' : 'ws:';
    this.socket = new WebSocket(ws, [ROOM_PROTOCOL, ROOM_KEY_PROTOCOL_PREFIX + key]);
    this.socket.binaryType = 'arraybuffer';
    this.connectTimer = window.setTimeout(() => {
      if (this.doc || this.closed) return;
      this.close();
      callbacks.onEnd('ROOM CONNECTION TIMED OUT');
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
            if (
              (origin !== LOCAL_SCENE_ORIGIN &&
                origin !== LIVE_PARAM_ORIGIN &&
                origin !== AGENT_CONTROL_ORIGIN &&
                origin !== this.history) ||
              this.socket.readyState !== WebSocket.OPEN
            ) {
              return;
            }
            const frame = roomUpdateFrame(change);
            if (frame.byteLength > MAX_ROOM_UPDATE_BYTES) {
              this.close();
              this.callbacks.onEnd('ROOM UPDATE TOO LARGE. REOPEN THE INVITE TO REJOIN.');
            } else {
              this.socket.send(frame.slice().buffer);
            }
          });
        } else {
          if (kind !== 'update') throw new Error('Unexpected room snapshot.');
          applyRoomUpdate(this.doc!, update);
        }

        const nextControl = readAgentControl(this.doc!);
        const meta = nextControl.lastAgentEdit;
        if (first) {
          if (meta) this.lastSeenAgentSeq = meta.seq;
        } else if (meta && meta.seq > this.lastSeenAgentSeq) {
          this.lastSeenAgentSeq = meta.seq;
          if (meta.kind === 'apply' || meta.kind === 'replace') {
            this.pushSoloTimeline('agent');
          }
          this.callbacks.onAgentEdit?.(meta);
        }
        this.agentControl = nextControl;
        this.callbacks.onAgentControl?.(nextControl);

        const scene = readRoomScene(this.doc!);
        this.previous = structuredClone(scene);
        this.callbacks.onScene(scene, first);
      } catch {
        this.close();
        this.callbacks.onEnd('ROOM SYNC FAILED. REOPEN THE INVITE TO REJOIN.');
      }
    });

    this.socket.addEventListener('close', (event) => {
      if (this.closed) return;
      const wasConnected = !!this.doc;
      this.close();
      this.callbacks.onEnd(event.code === 4001 ? 'LIVE ROOM EXPIRED' :
        wasConnected ? 'ROOM DISCONNECTED. REOPEN THE INVITE TO REJOIN.' : 'ROOM UNAVAILABLE OR FULL');
    });
  }

  private pushSoloTimeline(actor: 'local' | 'agent'): void {
    this.soloTimeline.push(actor);
    if (this.soloTimeline.length > MAX_SOLO_TIMELINE) {
      this.soloTimeline.shift();
    }
  }

  get compactInviteCode(): string {
    return `${this.roomId}.${this.roomKey}`;
  }

  get agentLocked(): boolean {
    return this.agentControl.locked;
  }

  get peerCount(): number {
    return Math.max(1, this.agentControl.peerCount);
  }

  get isSoloRoom(): boolean {
    return this.peerCount <= 1;
  }

  get agentUndoDepth(): number {
    return this.agentControl.agentUndoDepth;
  }

  get canUndoAgent(): boolean {
    return this.agentControl.agentUndoDepth > 0 && !this.undoInFlight && this.socket.readyState === WebSocket.OPEN;
  }

  setAgentLocked(locked: boolean): void {
    if (!this.doc || this.socket.readyState !== WebSocket.OPEN) return;
    writeAgentLock(this.doc, locked);
    this.agentControl = readAgentControl(this.doc);
    this.callbacks.onAgentControl?.(this.agentControl);
  }

  async undoAgentTurn(): Promise<boolean> {
    if (!this.canUndoAgent) return false;
    this.undoInFlight = true;
    this.callbacks.onAgentControl?.(this.agentControl);
    try {
      const endpoint = apiUrl(`/api/rooms/${this.roomId}/agent`);
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.roomKey}`
        },
        body: JSON.stringify({ action: 'undo', agentName: 'HOST', bypassLock: true }),
        signal: AbortSignal.timeout(10000)
      });
      return response.ok;
    } catch {
      return false;
    } finally {
      this.undoInFlight = false;
      this.callbacks.onAgentControl?.(this.agentControl);
    }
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
    this.pushSoloTimeline('local');
    this.previous = structuredClone(next);
  }

  get canUndo(): boolean {
    const localCan = this.history?.canUndo() ?? false;
    return this.isSoloRoom ? (localCan || this.canUndoAgent) : localCan;
  }

  get canRedo(): boolean { return this.history?.canRedo() ?? false; }

  stepHistory(direction: 'undo' | 'redo'): boolean {
    if (!this.doc || !this.history || this.socket.readyState !== WebSocket.OPEN) return false;

    if (direction === 'undo' && this.isSoloRoom) {
      const top = this.soloTimeline[this.soloTimeline.length - 1];
      const shouldUndoAgent =
        (top === 'agent' && this.canUndoAgent) ||
        (!this.history.canUndo() && this.canUndoAgent);
      if (shouldUndoAgent) {
        if (top === 'agent') this.soloTimeline.pop();
        void this.undoAgentTurn();
        return true;
      }
      if (top === 'local') this.soloTimeline.pop();
    }

    if (!this.history[direction]()) return false;
    const doc = this.doc;
    if (!doc) return false;
    const scene = readRoomScene(doc);
    this.previous = structuredClone(scene);
    this.callbacks.onScene(scene, false);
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
