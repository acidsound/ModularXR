import {
  parseRoomInviteInput,
  type ModularXrRoomAdapter,
  type ParsedRoomInvite,
  type PatchOp,
  type RoomBridgeMutationResult,
  type RoomBridgeSnapshot
} from '@modularxr/agent-core';
import type { MxrScene } from '@modularxr/scene-schema';

export const DEFAULT_EDGE_SYNC_URL = 'https://modularxr-edge-sync.appsoul.workers.dev';

export interface EdgeRoomClientOptions {
  edgeSyncUrl?: string;
  initialRoom?: string;
  fetchImpl?: typeof fetch;
}

export class EdgeSyncRoomAdapter implements ModularXrRoomAdapter {
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private attached: ParsedRoomInvite | null = null;

  constructor(options: EdgeRoomClientOptions = {}) {
    this.baseUrl = (options.edgeSyncUrl || DEFAULT_EDGE_SYNC_URL).replace(/\/+$/, '');
    this.fetchImpl = options.fetchImpl ?? fetch;
    if (options.initialRoom) {
      this.attached = parseRoomInviteInput(options.initialRoom);
    }
  }

  async getSessionRoom(): Promise<ParsedRoomInvite | null> {
    return this.attached;
  }

  async attachSessionRoom(invite: ParsedRoomInvite): Promise<void> {
    this.attached = invite;
  }

  async detachSessionRoom(): Promise<void> {
    this.attached = null;
  }

  private async postAgent(invite: ParsedRoomInvite, body: Record<string, unknown>): Promise<Record<string, unknown>> {
    const endpoint = `${this.baseUrl}/api/rooms/${invite.roomId}/agent`;
    const response = await this.fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${invite.key}`
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15000)
    });
    const parsed = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    if (!response.ok || !parsed || parsed.ok === false) {
      const errMsg = typeof parsed?.error === 'string' ? parsed.error : `Room request failed (${response.status}).`;
      throw new Error(errMsg);
    }
    return parsed;
  }

  async readRoom(invite: ParsedRoomInvite): Promise<RoomBridgeSnapshot> {
    const res = await this.postAgent(invite, { action: 'read' });
    const control = (res.control ?? {}) as { locked?: boolean; peerCount?: number; agentUndoDepth?: number };
    return {
      scene: JSON.parse(String(res.sceneJson)) as MxrScene,
      locked: control.locked === true,
      peerCount: typeof control.peerCount === 'number' ? control.peerCount : 1,
      agentUndoDepth: typeof control.agentUndoDepth === 'number' ? control.agentUndoDepth : 0
    };
  }

  async applyOps(
    invite: ParsedRoomInvite,
    ops: PatchOp[],
    agentName: string,
    customSummary?: string
  ): Promise<RoomBridgeMutationResult> {
    const res = await this.postAgent(invite, {
      action: 'apply',
      ops,
      agentName,
      ...(customSummary ? { summary: customSummary } : {})
    });
    return {
      scene: JSON.parse(String(res.sceneJson)) as MxrScene,
      summary: String(res.summary ?? ''),
      warnings: Array.isArray(res.warnings) ? (res.warnings as string[]) : [],
      agentUndoDepth: typeof res.agentUndoDepth === 'number' ? res.agentUndoDepth : 0
    };
  }

  async replaceScene(
    invite: ParsedRoomInvite,
    scene: MxrScene,
    agentName: string,
    summary: string
  ): Promise<RoomBridgeMutationResult> {
    const res = await this.postAgent(invite, {
      action: 'replace',
      sceneJson: JSON.stringify(scene),
      agentName,
      summary
    });
    return {
      scene: JSON.parse(String(res.sceneJson)) as MxrScene,
      summary: String(res.summary ?? summary),
      warnings: Array.isArray(res.warnings) ? (res.warnings as string[]) : [],
      agentUndoDepth: typeof res.agentUndoDepth === 'number' ? res.agentUndoDepth : 0
    };
  }

  async undoAgentTurn(invite: ParsedRoomInvite, agentName: string): Promise<RoomBridgeMutationResult> {
    const res = await this.postAgent(invite, {
      action: 'undo',
      agentName
    });
    return {
      scene: JSON.parse(String(res.sceneJson)) as MxrScene,
      summary: String(res.summary ?? 'UNDO'),
      warnings: [],
      agentUndoDepth: typeof res.agentUndoDepth === 'number' ? res.agentUndoDepth : 0
    };
  }
}
