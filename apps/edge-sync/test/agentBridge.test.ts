import { applyPatchOps, type PatchOp } from '@modularxr/agent-core';
import {
  AGENT_SERVER_ORIGIN,
  createRoomDocument,
  readAgentControl,
  readRoomScene,
  writeAgentLock,
  writeAgentRoomMeta,
  writeSceneChanges
} from '@modularxr/net-sync';
import { createDefaultStudioStageScene, parseSharedScene } from '@modularxr/scene-schema';
import { describe, expect, it } from 'vitest';
import { handleMcpRequest, type McpRoomBackend, type McpSessionStore } from '../src/mcpHandler.js';

function createInMemoryBridge() {
  const sessionsMap = new Map<string, { roomId: string; key: string; agentName: string }>();
  const roomId = '0123456789abcdef';
  const roomKey = 'fedcba9876543210fedcba9876543210';

  const doc = createRoomDocument();
  writeSceneChanges(doc, undefined, createDefaultStudioStageScene());
  writeAgentRoomMeta(doc, { locked: false, peerCount: 1, agentUndoDepth: 0 });
  const undoStack: string[] = [];

  const sessions: McpSessionStore = {
    async attach(sessionId, rid, key, agentName) {
      sessionsMap.set(sessionId, { roomId: rid, key, agentName });
    },
    async read(sessionId) {
      return sessionsMap.get(sessionId) ?? null;
    },
    async clear(sessionId) {
      sessionsMap.delete(sessionId);
    }
  };

  const rooms: McpRoomBackend = {
    async getAgentSnapshot(rid, key) {
      if (rid !== roomId || key !== roomKey) return { ok: false, status: 404, error: 'Room not available.' };
      return { ok: true, sceneJson: JSON.stringify(readRoomScene(doc)), control: readAgentControl(doc) };
    },
    async applyAgentPatch(rid, key, ops: PatchOp[], agentName, customSummary) {
      if (rid !== roomId || key !== roomKey) return { ok: false, status: 404, error: 'Room not available.' };
      if (readAgentControl(doc).locked) {
        return { ok: false, status: 423, code: 'AGENT_LOCKED', error: 'Room is currently locked by host (AGENT LOCK). Read-only mode.' };
      }
      const before = readRoomScene(doc);
      const applied = applyPatchOps(before, ops, customSummary);
      undoStack.push(JSON.stringify(before));
      if (undoStack.length > 20) undoStack.shift();
      doc.transact(() => {
        writeSceneChanges(doc, before, applied.scene, AGENT_SERVER_ORIGIN);
        writeAgentRoomMeta(doc, {
          agentUndoDepth: undoStack.length,
          lastAgentEdit: { seq: undoStack.length, agentName, summary: applied.summary, timestamp: Date.now(), kind: 'apply' }
        });
      }, AGENT_SERVER_ORIGIN);
      return {
        ok: true,
        sceneJson: JSON.stringify(applied.scene),
        summary: applied.summary,
        warnings: applied.warnings,
        agentUndoDepth: undoStack.length
      };
    },
    async replaceAgentScene(rid, key, sceneJson, agentName, summary) {
      if (rid !== roomId || key !== roomKey) return { ok: false, status: 404, error: 'Room not available.' };
      if (readAgentControl(doc).locked) {
        return { ok: false, status: 423, code: 'AGENT_LOCKED', error: 'Room is currently locked by host (AGENT LOCK). Read-only mode.' };
      }
      const before = readRoomScene(doc);
      const next = parseSharedScene(sceneJson);
      undoStack.push(JSON.stringify(before));
      doc.transact(() => {
        writeSceneChanges(doc, before, next, AGENT_SERVER_ORIGIN);
        writeAgentRoomMeta(doc, {
          agentUndoDepth: undoStack.length,
          lastAgentEdit: { seq: undoStack.length, agentName, summary, timestamp: Date.now(), kind: 'replace' }
        });
      }, AGENT_SERVER_ORIGIN);
      return { ok: true, sceneJson: JSON.stringify(next), summary, warnings: [], agentUndoDepth: undoStack.length };
    },
    async undoAgentTurn(rid, key, agentName, bypassLock = false) {
      if (rid !== roomId || key !== roomKey) return { ok: false, status: 404, error: 'Room not available.' };
      if (!bypassLock && readAgentControl(doc).locked) {
        return { ok: false, status: 423, code: 'AGENT_LOCKED', error: 'Room is currently locked by host (AGENT LOCK). Read-only mode.' };
      }
      const prevJson = undoStack.pop();
      if (!prevJson) return { ok: false, status: 409, code: 'EMPTY_UNDO', error: 'No agent turns to undo.' };
      const before = readRoomScene(doc);
      const prev = parseSharedScene(prevJson);
      doc.transact(() => {
        writeSceneChanges(doc, before, prev, AGENT_SERVER_ORIGIN);
        writeAgentRoomMeta(doc, {
          agentUndoDepth: undoStack.length,
          lastAgentEdit: { seq: undoStack.length + 100, agentName, summary: 'UNDO', timestamp: Date.now(), kind: 'undo' }
        });
      }, AGENT_SERVER_ORIGIN);
      return { ok: true, sceneJson: prevJson, summary: 'UNDO', warnings: [], agentUndoDepth: undoStack.length };
    }
  };

  return { sessions, rooms, doc, roomId, roomKey };
}

async function postMcp(
  body: unknown,
  deps: { sessions: McpSessionStore; rooms: McpRoomBackend },
  options?: { sessionId?: string; query?: string }
) {
  const url = `https://modularxr-edge-sync.appsoul.workers.dev/mcp${options?.query ?? ''}`;
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (options?.sessionId) headers['Mcp-Session-Id'] = options.sessionId;
  return handleMcpRequest(new Request(url, { method: 'POST', headers, body: JSON.stringify(body) }), {
    webSceneUrl: 'https://acidsound.github.io/ModularXR/',
    sessions: deps.sessions,
    rooms: deps.rooms
  });
}

describe('edge-sync Streamable-HTTP MCP handler', () => {
  it('supports initialize -> attach_room -> apply_patch_ops -> AGENT LOCK -> undo_agent_turn', async () => {
    const bridge = createInMemoryBridge();

    // 1. Initialize & obtain Mcp-Session-Id
    const initRes = await postMcp({ jsonrpc: '2.0', id: 1, method: 'initialize' }, bridge);
    expect(initRes.status).toBe(200);
    const sessionId = initRes.headers.get('Mcp-Session-Id')!;
    expect(sessionId).toMatch(/^[a-f0-9]{32}$/);

    // 2. Attach room via invite URL
    const attachRes = await postMcp(
      {
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: {
          name: 'attach_room',
          arguments: { invite: `https://acidsound.github.io/ModularXR/#room=${bridge.roomId}.${bridge.roomKey}` }
        }
      },
      bridge,
      { sessionId }
    );
    const attachBody = (await attachRes.json()) as { result: { content: Array<{ text: string }>; isError?: boolean } };
    expect(attachBody.result.isError).toBeUndefined();
    expect(JSON.parse(attachBody.result.content[0]!.text).attached).toBe(true);

    // 3. Apply musical patch op using stored session binding (no room arg needed)
    const applyRes = await postMcp(
      {
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: {
          name: 'apply_patch_ops',
          arguments: { ops: [{ op: 'set_meta', bpm: 138 }], agentName: 'CLAUDE' }
        }
      },
      bridge,
      { sessionId }
    );
    const applyBody = (await applyRes.json()) as { result: { content: Array<{ text: string }> } };
    const applyPayload = JSON.parse(applyBody.result.content[0]!.text);
    expect(applyPayload.applied).toBe(true);
    expect(applyPayload.scene.bpm).toBe(138);
    expect(readRoomScene(bridge.doc).bpm).toBe(138);

    // 4. Host enables AGENT LOCK -> writes blocked, reads still succeed
    writeAgentLock(bridge.doc, true);
    const blockedRes = await postMcp(
      {
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: { name: 'apply_patch_ops', arguments: { ops: [{ op: 'set_meta', bpm: 150 }] } }
      },
      bridge,
      { sessionId }
    );
    const blockedBody = (await blockedRes.json()) as { result: { content: Array<{ text: string }>; isError?: boolean } };
    expect(blockedBody.result.isError).toBe(true);
    expect(blockedBody.result.content[0]!.text).toContain('AGENT LOCK');

    const readWhileLocked = await postMcp(
      { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'get_scene_summary', arguments: {} } },
      bridge,
      { sessionId }
    );
    const readPayload = JSON.parse(((await readWhileLocked.json()) as { result: { content: Array<{ text: string }> } }).result.content[0]!.text);
    expect(readPayload.locked).toBe(true);
    expect(readPayload.scene.bpm).toBe(138);

    // 5. Unlock and undo_agent_turn
    writeAgentLock(bridge.doc, false);
    const undoRes = await postMcp(
      { jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'undo_agent_turn', arguments: {} } },
      bridge,
      { sessionId }
    );
    const undoPayload = JSON.parse(((await undoRes.json()) as { result: { content: Array<{ text: string }> } }).result.content[0]!.text);
    expect(undoPayload.undone).toBe(true);
    expect(readRoomScene(bridge.doc).bpm).not.toBe(138);
  });

  it('supports pinned ?room= query and offline create_scene -> #mxr= URL', async () => {
    const bridge = createInMemoryBridge();

    // Pinned ?room= query without Mcp-Session-Id or attach_room
    const pinnedRes = await postMcp(
      { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_scene_summary', arguments: {} } },
      bridge,
      { query: `?room=${bridge.roomId}.${bridge.roomKey}` }
    );
    const pinnedPayload = JSON.parse(((await pinnedRes.json()) as { result: { content: Array<{ text: string }> } }).result.content[0]!.text);
    expect(pinnedPayload.roomId).toBe(bridge.roomId);

    // Offline create_scene (no room attached) returns clickable #mxr= link
    const offlineRes = await postMcp(
      {
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: {
          name: 'create_scene',
          arguments: {
            title: 'Offline Dub Chord',
            bpm: 118,
            basePreset: 'default'
          }
        }
      },
      bridge
    );
    const offlinePayload = JSON.parse(((await offlineRes.json()) as { result: { content: Array<{ text: string }> } }).result.content[0]!.text);
    expect(offlinePayload.pushedToRoom).toBe(false);
    expect(offlinePayload.openUrl).toMatch(/^https:\/\/acidsound\.github\.io\/ModularXR\/#mxr=/);
  });
});
