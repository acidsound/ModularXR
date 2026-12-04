import { createDefaultStudioStageScene, createDefaultWave1Scene } from '@modularxr/scene-schema';
import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import {
  AGENT_CONTROL_ORIGIN,
  createRoomHistory,
  decodeRoomFrame,
  LIVE_PARAM_ORIGIN,
  LOCAL_SCENE_ORIGIN,
  readAgentControl,
  readRoomScene,
  roomSnapshotFrame,
  writeAgentLock,
  writeAgentRoomMeta,
  writeLiveParam,
  writeSceneChanges
} from '../src/index.js';

function peers(scene = createDefaultStudioStageScene()) {
  const first = new Y.Doc();
  const second = new Y.Doc();
  writeSceneChanges(first, undefined, scene);
  Y.applyUpdate(second, Y.encodeStateAsUpdate(first));
  return { first, second, scene };
}

function exchange(first: Y.Doc, second: Y.Doc): void {
  const updateA = Y.encodeStateAsUpdate(first, Y.encodeStateVector(second));
  const updateB = Y.encodeStateAsUpdate(second, Y.encodeStateVector(first));
  Y.applyUpdate(first, updateB);
  Y.applyUpdate(second, updateA);
}

describe('Yjs scene binding', () => {
  it('preserves the scene and tags local edits for loop prevention', () => {
    const scene = createDefaultWave1Scene();
    const doc = new Y.Doc();
    const origins: unknown[] = [];
    doc.on('update', (_update: Uint8Array, origin: unknown) => origins.push(origin));
    writeSceneChanges(doc, undefined, scene);
    expect(readRoomScene(doc)).toEqual(scene);
    writeSceneChanges(doc, scene, structuredClone(scene));
    expect(origins).toEqual([LOCAL_SCENE_ORIGIN]);
  });

  it('merges independent parameter and sequencer cell edits', () => {
    const { first, second, scene } = peers();
    const left = structuredClone(scene);
    const right = structuredClone(scene);
    left.modules.find((m) => m.id === 'clk_1')!.params.swing = 0.72;
    right.modules.find((m) => m.id === 'clk_1')!.params.bpm = 0.81;
    left.modules.find((m) => m.id === 'clk_1')!.controlColors = { swing: '#00C8FF' };
    right.modules.find((m) => m.id === 'clk_1')!.controlColors = { bpm: '#FF3B5C' };
    left.modules.find((m) => m.id === 'seq_1')!.seqCells![0]![0] = 2;
    right.modules.find((m) => m.id === 'seq_1')!.seqCells![0]![1] = 1;
    writeSceneChanges(first, scene, left);
    writeSceneChanges(second, scene, right);
    exchange(first, second);
    const result = readRoomScene(first);
    expect(readRoomScene(second)).toEqual(result);
    expect(result.modules.find((m) => m.id === 'clk_1')!.params).toMatchObject({ swing: 0.72, bpm: 0.81 });
    expect(result.modules.find((m) => m.id === 'clk_1')!.controlColors).toEqual({ swing: '#00C8FF', bpm: '#FF3B5C' });
    expect(result.modules.find((m) => m.id === 'seq_1')!.seqCells![0]!.slice(0, 2)).toEqual([2, 1]);
  });

  it('undoes local changes without reverting a peer’s edit', () => {
    const { first, second, scene } = peers();
    const history = createRoomHistory(first);
    const left = structuredClone(scene);
    const right = structuredClone(scene);
    left.modules.find((m) => m.id === 'clk_1')!.params.swing = 0.8;
    right.modules.find((m) => m.id === 'clk_1')!.params.bpm = 0.81;
    writeSceneChanges(first, scene, left);
    writeSceneChanges(second, scene, right);
    exchange(first, second);
    expect(history.undo()).toBeTruthy();
    exchange(first, second);
    const expectedSwing = scene.modules.find((m) => m.id === 'clk_1')!.params.swing;
    expect(readRoomScene(second).modules.find((m) => m.id === 'clk_1')!.params)
      .toMatchObject({ swing: expectedSwing, bpm: 0.81 });
    history.destroy();
  });

  it('rejects surplus bytes after a room protocol message', () => {
    const { first } = peers();
    const frame = roomSnapshotFrame(first);
    expect(decodeRoomFrame(frame).kind).toBe('snapshot');
    const trailing = new Uint8Array(frame.length + 1);
    trailing.set(frame);
    expect(() => decodeRoomFrame(trailing)).toThrow('Invalid room frame length');
  });

  it('uses the same node order when peers insert different modules concurrently', () => {
    const { first, second, scene } = peers();
    const left = structuredClone(scene);
    const right = structuredClone(scene);
    left.modules.push({ ...structuredClone(scene.modules[0]!), id: 'new-b' });
    right.modules.push({ ...structuredClone(scene.modules[0]!), id: 'new-a' });
    writeSceneChanges(first, scene, left);
    writeSceneChanges(second, scene, right);
    exchange(first, second);
    const a = readRoomScene(first).modules.map((module) => module.id);
    const b = readRoomScene(second).modules.map((module) => module.id);
    expect(a).toEqual(b);
    expect(a.slice(-2)).toEqual(['new-a', 'new-b']);
  });

  it('converges to one complete cable when both peers patch the same input', () => {
    const { first, second, scene } = peers();
    const left = structuredClone(scene);
    const right = structuredClone(scene);
    const target = scene.cables.findIndex((cable) => cable.id === 's_vcf_vca');
    const input = scene.cables[target]!;
    const choices = [
      { ...input, id: 'peer-a', fromNode: 'vco_1', fromPort: 'sub_out' },
      { ...input, id: 'peer-b', fromNode: 'env_1', fromPort: 'env_out' }
    ];
    left.cables[target] = choices[0]!;
    right.cables[target] = choices[1]!;
    writeSceneChanges(first, scene, left);
    writeSceneChanges(second, scene, right);
    exchange(first, second);
    const result = readRoomScene(first);
    expect(readRoomScene(second)).toEqual(result);
    const connected = result.cables.filter((c) => c.toNode === input.toNode && c.toPort === input.toPort);
    expect(connected).toHaveLength(1);
    expect(choices).toContainEqual(connected[0]);
  });

  it('drops a cable concurrently changed to point at a removed source', () => {
    const { first, second, scene } = peers();
    const left = structuredClone(scene);
    const right = structuredClone(scene);
    const target = right.cables.find((cable) => cable.id === 's_vcf_vca')!;
    target.fromNode = 'kick_1';
    target.fromPort = 'out';
    left.modules = left.modules.filter((m) => m.id !== 'kick_1');
    left.cables = left.cables.filter((c) => c.fromNode !== 'kick_1' && c.toNode !== 'kick_1');
    writeSceneChanges(first, scene, left);
    writeSceneChanges(second, scene, right);
    exchange(first, second);
    expect(readRoomScene(first).cables.some((c) => c.fromNode === 'kick_1')).toBe(false);
    expect(readRoomScene(first)).toEqual(readRoomScene(second));
  });

  it('streams live parameter updates asynchronously and coalesces drag into one undo step', () => {
    const { first, second, scene } = peers();
    const history = createRoomHistory(first);
    const origins: unknown[] = [];
    first.on('update', (_u: Uint8Array, origin: unknown) => origins.push(origin));

    const originalSwing = scene.modules.find((m) => m.id === 'clk_1')!.params.swing;
    expect(writeLiveParam(first, 'clk_1', 'swing', 0.45)).toBe(true);
    exchange(first, second);
    expect(readRoomScene(second).modules.find((m) => m.id === 'clk_1')!.params.swing).toBe(0.45);

    expect(writeLiveParam(first, 'clk_1', 'swing', 0.78)).toBe(true);
    exchange(first, second);
    expect(readRoomScene(second).modules.find((m) => m.id === 'clk_1')!.params.swing).toBe(0.78);

    const committed = structuredClone(scene);
    committed.modules.find((m) => m.id === 'clk_1')!.params.swing = 0.82;
    writeSceneChanges(first, scene, committed);
    history.stopCapturing();
    exchange(first, second);
    expect(readRoomScene(second).modules.find((m) => m.id === 'clk_1')!.params.swing).toBe(0.82);
    expect(origins).toEqual([LIVE_PARAM_ORIGIN, LIVE_PARAM_ORIGIN, LOCAL_SCENE_ORIGIN]);

    expect(history.undo()).toBeTruthy();
    exchange(first, second);
    expect(readRoomScene(second).modules.find((m) => m.id === 'clk_1')!.params.swing).toBe(originalSwing);
    history.destroy();
  });

  it('syncs agentControl state independently of readRoomScene and local UndoManager', () => {
    const { first, second, scene } = peers();
    const history = createRoomHistory(first);
    const origins: unknown[] = [];
    first.on('update', (_u: Uint8Array, origin: unknown) => origins.push(origin));

    writeAgentLock(first, true);
    writeAgentRoomMeta(first, {
      peerCount: 2,
      agentUndoDepth: 3,
      lastAgentEdit: {
        seq: 1,
        agentName: 'CLAUDE',
        summary: '+WavetableVCO, +2 CABLES',
        timestamp: 1700000000000,
        kind: 'apply'
      }
    });
    exchange(first, second);

    expect(origins[0]).toBe(AGENT_CONTROL_ORIGIN);
    expect(history.canUndo()).toBe(false);
    expect(readRoomScene(second)).toEqual(scene);
    expect(readAgentControl(second)).toEqual({
      locked: true,
      peerCount: 2,
      agentUndoDepth: 3,
      lastAgentEdit: {
        seq: 1,
        agentName: 'CLAUDE',
        summary: '+WavetableVCO, +2 CABLES',
        timestamp: 1700000000000,
        kind: 'apply'
      }
    });
    history.destroy();
  });
});
