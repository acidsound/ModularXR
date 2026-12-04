import { createDefaultStudioStageScene, createEmptyStageScene, type MxrScene } from '@modularxr/scene-schema';
import { describe, expect, it } from 'vitest';
import {
  applyPatchOps,
  auditRackOverlaps,
  clearSampleSearchCache,
  createModularXrMcpRouter,
  createSceneFromSpec,
  decodeInlineSceneUrl,
  diagnoseSceneGraph,
  encodeInlineSceneUrl,
  formatParamValue,
  parseRoomInviteInput,
  resolveMusicalParamValue,
  searchSamples,
  summarizeScene,
  type ModularXrRoomAdapter,
  type ParsedRoomInvite,
  type PatchOp
} from '../src/index.js';

describe('@modularxr/agent-core musical units', () => {
  it('converts musical units accurately across core modules', () => {
    const bpmNorm = resolveMusicalParamValue('MasterClockDivider', 'bpm', { bpm: 130 });
    expect(formatParamValue('MasterClockDivider', 'bpm', bpmNorm)).toBe('130 BPM');

    const cutoffNorm = resolveMusicalParamValue('MultiModeLadderFilter', 'cutoff', { hz: 1200 });
    expect(formatParamValue('MultiModeLadderFilter', 'cutoff', cutoffNorm)).toBe('1200 HZ');

    const modeNorm = resolveMusicalParamValue('MultiModeLadderFilter', 'mode', 'HP24');
    expect(formatParamValue('MultiModeLadderFilter', 'mode', modeNorm)).toBe('HP24');

    const rootNorm = resolveMusicalParamValue('CVQuantizer', 'root', 'Bb');
    expect(formatParamValue('CVQuantizer', 'root', rootNorm)).toBe('A#');

    const atkNorm = resolveMusicalParamValue('EnvelopeADSR', 'attack', '200ms');
    expect(Number.parseInt(formatParamValue('EnvelopeADSR', 'attack', atkNorm), 10)).toBeGreaterThanOrEqual(195);
    expect(Number.parseInt(formatParamValue('EnvelopeADSR', 'attack', atkNorm), 10)).toBeLessThanOrEqual(205);

    const mixDbNorm = resolveMusicalParamValue('MatrixMixer', 'row1_mix', { db: -6 });
    expect(mixDbNorm).toBeCloseTo(0.5012, 2);

    const transNorm = resolveMusicalParamValue('MatrixSeq16x4', 'transpose', { semitones: -12 });
    expect(formatParamValue('MatrixSeq16x4', 'transpose', transNorm)).toBe('-12 ST');

    expect(() => resolveMusicalParamValue('MultiModeLadderFilter', 'cutoff', 500)).toThrow('normalized in [0..1]');
  });
});

describe('@modularxr/agent-core PatchOps & AutoLayout', () => {
  it('builds a playable synth groove from an empty stage with auto-layout and speaker bridge', () => {
    const built = createSceneFromSpec({
      title: 'Acid Techno Live',
      bpm: 134,
      ops: [
        { op: 'add_module', id: 'clk_1', typeId: 'MasterClockDivider', params: { bpm: { bpm: 134 } } },
        { op: 'add_module', id: 'seq_1', typeId: 'MatrixSeq16x4' },
        { op: 'add_module', id: 'seq_2', typeId: 'MatrixSeq16x4', afterModuleId: 'seq_1', chainMode: 'serial' },
        { op: 'add_module', id: 'seq_top', typeId: 'MatrixSeq16x4', afterModuleId: 'seq_1', chainMode: 'parallel' },
        { op: 'add_module', id: 'vco_1', typeId: 'WavetableVCO', params: { coarse: { semitones: -12 }, morph: { percent: 70 } } },
        { op: 'add_module', id: 'vcf_1', typeId: 'MultiModeLadderFilter', params: { cutoff: { hz: 900 }, res: { percent: 65 }, mode: 'LP24' } },
        { op: 'add_module', id: 'env_1', typeId: 'EnvelopeADSR', params: { attack: { ms: 6 }, decay: { ms: 180 }, sustain: { percent: 15 } } },
        { op: 'add_module', id: 'vca_1', typeId: 'DualVCA', params: { gain_a: { percent: 85 } } },
        { op: 'add_module', id: 'kick_1', typeId: 'OneshotSampler', sampleSource: 'github:tidalcycles/Dirt-Samples/master#808bd:0' },
        { op: 'add_module', id: 'mix_1', typeId: 'MatrixMixer' },
        { op: 'add_module', id: 'fx_1', typeId: 'StereoDelayReverb', params: { delay_time: { ms: 224 }, mix: { percent: 30 } } },
        {
          op: 'set_seq_pattern',
          moduleId: 'seq_1',
          pattern: {
            kick: 'X...x...X...x...',
            snare: '....X.......X...',
            hat: '..x...x...x...x.',
            bass: 'X.x.x..xX.x..x..'
          }
        },
        { op: 'connect', fromNode: 'clk_1', fromPort: 'clk_1x', toNode: 'seq_1', toPort: 'clk_in' },
        { op: 'connect', fromNode: 'seq_1', fromPort: 'row1_trig', toNode: 'kick_1', toPort: 'trig_in' },
        { op: 'connect', fromNode: 'seq_1', fromPort: 'row4_voct', toNode: 'vco_1', toPort: 'voct_in' },
        { op: 'connect', fromNode: 'seq_1', fromPort: 'row4_gate', toNode: 'env_1', toPort: 'gate_in' },
        { op: 'connect', fromNode: 'vco_1', fromPort: 'out', toNode: 'vcf_1', toPort: 'in' },
        { op: 'connect', fromNode: 'env_1', fromPort: 'env_out', toNode: 'vcf_1', toPort: 'env_cv' },
        { op: 'connect', fromNode: 'vcf_1', fromPort: 'out', toNode: 'vca_1', toPort: 'in_a' },
        { op: 'connect', fromNode: 'env_1', fromPort: 'env_out', toNode: 'vca_1', toPort: 'cv_a' },
        { op: 'connect', fromNode: 'kick_1', fromPort: 'out', toNode: 'mix_1', toPort: 'in_1' },
        { op: 'connect', fromNode: 'vca_1', fromPort: 'out_a', toNode: 'mix_1', toPort: 'in_2' },
        { op: 'connect', fromNode: 'mix_1', fromPort: 'out_a', toNode: 'fx_1', toPort: 'in_l' },
        { op: 'connect', fromNode: 'mix_1', fromPort: 'out_b', toNode: 'fx_1', toPort: 'in_r' },
        { op: 'connect', fromNode: 'fx_1', fromPort: 'out_l', toNode: 'spk_l', toPort: 'in_l' },
        { op: 'connect', fromNode: 'fx_1', fromPort: 'out_r', toNode: 'spk_r', toPort: 'in_r' }
      ]
    });

    expect(auditRackOverlaps(built.scene)).toEqual([]);
    // Serial & parallel links applied cleanly
    expect(built.scene.modules.find((m) => m.id === 'seq_1')?.seqSerialNextId).toBe('seq_2');
    expect(built.scene.modules.find((m) => m.id === 'seq_top')?.seqParallelSyncId).toBe('seq_1');
    // Auto speaker bridge spk_l.out_l -> spk_r.in_l created
    expect(built.scene.cables.some((c) => c.fromNode === 'spk_l' && c.toNode === 'spk_r' && c.toPort === 'in_l')).toBe(true);
    // Zero routing errors!
    expect(diagnoseSceneGraph(built.scene)).toEqual([]);
  });

  it('rolls back cleanly without mutating base scene when an op fails', () => {
    const base = createDefaultStudioStageScene();
    const snapshot = JSON.stringify(base);
    expect(() =>
      applyPatchOps(base, [
        { op: 'set_meta', bpm: 145 },
        { op: 'connect', fromNode: 'vco_1', fromPort: 'nonexistent_port', toNode: 'vcf_1', toPort: 'in' }
      ])
    ).toThrow('Invalid output port "nonexistent_port"');
    expect(JSON.stringify(base)).toBe(snapshot);
  });

  it('flags missing connections in diagnostics and formats compact scene summary', () => {
    const empty = createEmptyStageScene();
    const res = applyPatchOps(empty, [{ op: 'add_module', id: 'vco_1', typeId: 'WavetableVCO' }]);
    const summary = summarizeScene(res.scene);
    expect(summary.modules.some((m) => m.id === 'vco_1')).toBe(true);
    expect(summary.diagnostics.some((d) => d.includes('Scene will be silent'))).toBe(true);
    expect(summary.diagnostics.some((d) => d.includes('vco_1'))).toBe(true);
  });
});

describe('@modularxr/agent-core inline links, invites, samples & MCP router', () => {
  it('encodes and decodes #mxr= links and parses room invites', async () => {
    const scene = createDefaultStudioStageScene();
    const encoded = await encodeInlineSceneUrl(scene);
    expect(encoded.withinInlineLimit).toBe(true);
    expect(encoded.url).toMatch(/^https:\/\/acidsound\.github\.io\/ModularXR\/#mxr=/);
    const decoded = await decodeInlineSceneUrl(encoded.url!);
    expect(decoded.title).toBe(scene.title);
    expect(decoded.modules.length).toBe(scene.modules.length);

    const invite = parseRoomInviteInput('https://acidsound.github.io/ModularXR/#room=0123456789abcdef.0123456789abcdef0123456789abcdef');
    expect(invite.roomId).toBe('0123456789abcdef');
    expect(invite.key).toBe('0123456789abcdef0123456789abcdef');
  });

  it('searches built-in and mocked Strudel sample packs', async () => {
    clearSampleSearchCache();
    const fakeFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          _base: 'https://example.com/samples/',
          '808bd': ['bd0.wav', 'bd1.wav'],
          hh: ['hh0.wav']
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    const out = await searchSamples({ query: '808', category: 'kick', fetchImpl: fakeFetch });
    expect(out.packLoaded).toBe(true);
    expect(out.results[0]?.sourceUri).toBe('github:tidalcycles/Dirt-Samples/master#808bd:0');
    expect(out.results[0]?.variantCount).toBe(2);
  });

  it('handles full MCP JSON-RPC lifecycle against an in-memory room adapter', async () => {
    let attached: ParsedRoomInvite | null = null;
    let currentScene: MxrScene = createDefaultStudioStageScene();
    const history: MxrScene[] = [];

    const adapter: ModularXrRoomAdapter = {
      async getSessionRoom() {
        return attached;
      },
      async attachSessionRoom(invite) {
        attached = invite;
      },
      async detachSessionRoom() {
        attached = null;
      },
      async readRoom() {
        return { scene: currentScene, locked: false, peerCount: 1, agentUndoDepth: history.length };
      },
      async applyOps(_invite, ops: PatchOp[], _agentName, customSummary) {
        history.push(structuredClone(currentScene));
        const res = applyPatchOps(currentScene, ops, customSummary);
        currentScene = res.scene;
        return { scene: currentScene, summary: res.summary, warnings: res.warnings, agentUndoDepth: history.length };
      },
      async replaceScene(_invite, scene, _agentName, summary) {
        history.push(structuredClone(currentScene));
        currentScene = scene;
        return { scene: currentScene, summary, warnings: [], agentUndoDepth: history.length };
      },
      async undoAgentTurn() {
        const prev = history.pop();
        if (!prev) throw new Error('Nothing to undo.');
        currentScene = prev;
        return { scene: currentScene, summary: 'UNDO', warnings: [], agentUndoDepth: history.length };
      }
    };

    const router = createModularXrMcpRouter({
      serverName: 'modularxr-test',
      serverVersion: '0.1.0',
      roomAdapter: adapter
    });

    const init = await router.handleRpc({ jsonrpc: '2.0', id: 1, method: 'initialize' });
    expect((init?.result as { protocolVersion: string }).protocolVersion).toBe('2025-03-26');

    const attach = await router.handleRpc({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: {
        name: 'attach_room',
        arguments: { invite: '0123456789abcdef.0123456789abcdef0123456789abcdef' }
      }
    });
    expect(JSON.parse((attach?.result as { content: Array<{ text: string }> }).content[0]!.text).attached).toBe(true);

    const edit = await router.handleRpc({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: {
        name: 'apply_patch_ops',
        arguments: {
          ops: [{ op: 'set_meta', bpm: 140 }]
        }
      }
    });
    expect(JSON.parse((edit?.result as { content: Array<{ text: string }> }).content[0]!.text).scene.bpm).toBe(140);

    const undo = await router.handleRpc({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: { name: 'undo_agent_turn', arguments: {} }
    });
    expect(JSON.parse((undo?.result as { content: Array<{ text: string }> }).content[0]!.text).scene.bpm).not.toBe(140);
  });
});
