import {
  MCP_PROTOCOL_VERSION,
  createModularXrMcpRouter,
  parseRoomInviteInput,
  type JsonRpcRequest,
  type ModularXrRoomAdapter,
  type ParsedRoomInvite,
  type PatchOp
} from '@modularxr/agent-core';
import type { MxrScene } from '@modularxr/scene-schema';
import type { AgentMutationRpcResult, AgentSnapshotRpcResult } from './roomCoordinator.js';

export interface McpSessionStore {
  attach(sessionId: string, roomId: string, key: string, agentName: string): Promise<void>;
  read(sessionId: string): Promise<{ roomId: string; key: string; agentName: string } | null>;
  clear(sessionId: string): Promise<void>;
}

export interface McpRoomBackend {
  getAgentSnapshot(roomId: string, key: string): Promise<AgentSnapshotRpcResult>;
  applyAgentPatch(
    roomId: string,
    key: string,
    ops: PatchOp[],
    agentName: string,
    customSummary?: string
  ): Promise<AgentMutationRpcResult>;
  replaceAgentScene(
    roomId: string,
    key: string,
    sceneJson: string,
    agentName: string,
    summary: string
  ): Promise<AgentMutationRpcResult>;
  undoAgentTurn(
    roomId: string,
    key: string,
    agentName: string,
    bypassLock?: boolean
  ): Promise<AgentMutationRpcResult>;
}

export interface McpHandlerDeps {
  webSceneUrl: string;
  sessions: McpSessionStore;
  rooms: McpRoomBackend;
  generateSessionId?: () => string;
  fetchImpl?: typeof fetch;
}

const SESSION_ID_PATTERN = /^[a-f0-9]{32}$/;

function defaultSessionId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
}

export function mcpCorsHeaders(extra?: Record<string, string>): Headers {
  const headers = new Headers({
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Accept, Mcp-Session-Id, MCP-Protocol-Version',
    'Access-Control-Expose-Headers': 'Mcp-Session-Id, MCP-Protocol-Version',
    'Cache-Control': 'no-store',
    ...extra
  });
  return headers;
}

export async function handleMcpRequest(request: Request, deps: McpHandlerDeps): Promise<Response> {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: mcpCorsHeaders({ 'Access-Control-Max-Age': '600' }) });
  }

  const rawSessionHeader = request.headers.get('Mcp-Session-Id')?.trim();
  const validSessionId = rawSessionHeader && SESSION_ID_PATTERN.test(rawSessionHeader) ? rawSessionHeader : undefined;

  if (request.method === 'DELETE') {
    if (validSessionId) await deps.sessions.clear(validSessionId);
    return new Response(null, { status: 204, headers: mcpCorsHeaders() });
  }

  if (request.method !== 'POST') {
    return Response.json(
      { error: 'Method not allowed. Use POST /mcp for Streamable HTTP MCP.' },
      { status: 405, headers: mcpCorsHeaders() }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json(
      { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error: invalid JSON.' } },
      { status: 400, headers: mcpCorsHeaders() }
    );
  }

  const url = new URL(request.url);
  const queryRoomRaw = url.searchParams.get('room');
  let queryRoom: ParsedRoomInvite | null = null;
  if (queryRoomRaw) {
    try {
      queryRoom = parseRoomInviteInput(queryRoomRaw);
    } catch {
      return Response.json(
        { jsonrpc: '2.0', id: null, error: { code: -32602, message: 'Invalid ?room= query parameter.' } },
        { status: 400, headers: mcpCorsHeaders() }
      );
    }
  }

  const requests: JsonRpcRequest[] = Array.isArray(body) ? (body as JsonRpcRequest[]) : [body as JsonRpcRequest];
  const isInitialize = requests.some((r) => r && r.method === 'initialize');
  const sessionId = validSessionId ?? (isInitialize ? (deps.generateSessionId ?? defaultSessionId)() : undefined);

  const adapter: ModularXrRoomAdapter = {
    async getSessionRoom() {
      if (sessionId) {
        const stored = await deps.sessions.read(sessionId);
        if (stored) {
          return { roomId: stored.roomId, key: stored.key, compact: `${stored.roomId}.${stored.key}` };
        }
      }
      return queryRoom;
    },
    async attachSessionRoom(invite, agentName = 'AGENT') {
      if (!sessionId) {
        // Stateless caller without Mcp-Session-Id still succeeds on attach_room
        return;
      }
      await deps.sessions.attach(sessionId, invite.roomId, invite.key, agentName);
    },
    async detachSessionRoom() {
      if (sessionId) await deps.sessions.clear(sessionId);
    },
    async readRoom(invite) {
      const res = await deps.rooms.getAgentSnapshot(invite.roomId, invite.key);
      if (!res.ok) throw new Error(res.error);
      return {
        scene: JSON.parse(res.sceneJson) as MxrScene,
        locked: res.control.locked,
        peerCount: res.control.peerCount,
        agentUndoDepth: res.control.agentUndoDepth
      };
    },
    async applyOps(invite, ops, agentName, customSummary) {
      const res = await deps.rooms.applyAgentPatch(invite.roomId, invite.key, ops, agentName, customSummary);
      if (!res.ok) throw new Error(res.error);
      return {
        scene: JSON.parse(res.sceneJson) as MxrScene,
        summary: res.summary,
        warnings: res.warnings,
        agentUndoDepth: res.agentUndoDepth
      };
    },
    async replaceScene(invite, scene, agentName, summary) {
      const res = await deps.rooms.replaceAgentScene(invite.roomId, invite.key, JSON.stringify(scene), agentName, summary);
      if (!res.ok) throw new Error(res.error);
      return {
        scene: JSON.parse(res.sceneJson) as MxrScene,
        summary: res.summary,
        warnings: res.warnings,
        agentUndoDepth: res.agentUndoDepth
      };
    },
    async undoAgentTurn(invite, agentName) {
      const res = await deps.rooms.undoAgentTurn(invite.roomId, invite.key, agentName, false);
      if (!res.ok) throw new Error(res.error);
      return {
        scene: JSON.parse(res.sceneJson) as MxrScene,
        summary: res.summary,
        warnings: res.warnings,
        agentUndoDepth: res.agentUndoDepth
      };
    }
  };

  const router = createModularXrMcpRouter({
    serverName: 'modularxr-edge-mcp',
    serverVersion: '0.1.0',
    webSceneUrl: deps.webSceneUrl,
    roomAdapter: adapter,
    ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {})
  });

  const responses = [];
  for (const req of requests) {
    if (!req || typeof req !== 'object' || typeof req.method !== 'string') {
      responses.push({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32600, message: 'Invalid JSON-RPC request.' }
      });
      continue;
    }
    const res = await router.handleRpc(req);
    if (res !== null) responses.push(res);
  }

  const headers = mcpCorsHeaders({
    'MCP-Protocol-Version': MCP_PROTOCOL_VERSION,
    ...(sessionId ? { 'Mcp-Session-Id': sessionId } : {})
  });

  if (responses.length === 0) {
    return new Response(null, { status: 202, headers });
  }
  return Response.json(Array.isArray(body) ? responses : responses[0], { status: 200, headers });
}
