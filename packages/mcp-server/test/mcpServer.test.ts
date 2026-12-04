import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { createSceneFromSpec } from '@modularxr/agent-core';
import { createDefaultStudioStageScene, createEmptyStageScene } from '@modularxr/scene-schema';
import { describe, expect, it } from 'vitest';
import { createLocalModularXrMcpServer, runStdioMcpLoop, verifySceneAudio } from '../src/index.js';

describe('@modularxr/mcp-server headless WASM audio verification', () => {
  it('renders Default Studio Stage through real dsp-core.wasm with audible non-NaN stereo output', async () => {
    const report = await verifySceneAudio(createDefaultStudioStageScene(), { durationSec: 0.5 });
    expect(report.ok).toBe(true);
    expect(report.hasNonFinite).toBe(false);
    expect(report.isSilent).toBe(false);
    expect(report.rmsL).toBeGreaterThan(0.02);
    expect(report.rmsR).toBeGreaterThan(0.02);
    expect(report.rackOverlapIssues).toEqual([]);
  });

  it('verifies a brand-new agent-authored synth patch produces real audible stereo output', async () => {
    const built = createSceneFromSpec({
      title: 'Agent Verified Techno',
      bpm: 132,
      ops: [
        { op: 'add_module', id: 'clk_1', typeId: 'MasterClockDivider', params: { bpm: { bpm: 132 } } },
        { op: 'add_module', id: 'seq_1', typeId: 'MatrixSeq16x4' },
        { op: 'add_module', id: 'vco_1', typeId: 'WavetableVCO', params: { coarse: { semitones: -12 }, morph: { percent: 60 } } },
        { op: 'add_module', id: 'vcf_1', typeId: 'MultiModeLadderFilter', params: { cutoff: { hz: 1400 }, res: { percent: 45 } } },
        { op: 'add_module', id: 'env_1', typeId: 'EnvelopeADSR', params: { attack: { ms: 5 }, decay: { ms: 240 }, sustain: { percent: 35 } } },
        { op: 'add_module', id: 'vca_1', typeId: 'DualVCA', params: { gain_a: { percent: 90 } } },
        { op: 'connect', fromNode: 'clk_1', fromPort: 'clk_1x', toNode: 'seq_1', toPort: 'clk_in' },
        { op: 'connect', fromNode: 'seq_1', fromPort: 'row4_voct', toNode: 'vco_1', toPort: 'voct_in' },
        { op: 'connect', fromNode: 'seq_1', fromPort: 'row4_gate', toNode: 'env_1', toPort: 'gate_in' },
        { op: 'connect', fromNode: 'vco_1', fromPort: 'out', toNode: 'vcf_1', toPort: 'in' },
        { op: 'connect', fromNode: 'env_1', fromPort: 'env_out', toNode: 'vcf_1', toPort: 'env_cv' },
        { op: 'connect', fromNode: 'vcf_1', fromPort: 'out', toNode: 'vca_1', toPort: 'in_a' },
        { op: 'connect', fromNode: 'env_1', fromPort: 'env_out', toNode: 'vca_1', toPort: 'cv_a' },
        { op: 'connect', fromNode: 'vca_1', fromPort: 'out_a', toNode: 'spk_l', toPort: 'in_l' },
        { op: 'connect', fromNode: 'vca_1', fromPort: 'out_a', toNode: 'spk_r', toPort: 'in_r' }
      ]
    });

    const report = await verifySceneAudio(built.scene, { durationSec: 0.5 });
    expect(report.ok).toBe(true);
    expect(report.isSilent).toBe(false);
    expect(report.rmsL).toBeGreaterThan(0.01);
    expect(report.rmsR).toBeGreaterThan(0.01);
    expect(report.graphDiagnostics).toEqual([]);
  });

  it('catches silent broken patches and returns actionable routing hints', async () => {
    const broken = createEmptyStageScene();
    const report = await verifySceneAudio(broken, { durationSec: 0.25 });
    expect(report.ok).toBe(false);
    expect(report.isSilent).toBe(true);
    expect(report.hints.some((h) => h.includes('silent'))).toBe(true);
  });
});

describe('@modularxr/mcp-server stdio loop and local .mxr file tools', () => {
  it('reads/writes local .mxr files safely and serves stdio JSON-RPC requests', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'mxr-mcp-'));
    try {
      const server = createLocalModularXrMcpServer({ cwd: dir });

      // Write a scene file
      const writeRes = await server.callTool('write_mxr_file', {
        filePath: 'patches/studio.mxr',
        createFromSpec: {
          title: 'Local File Studio',
          bpm: 126,
          basePreset: 'default'
        }
      });
      expect(writeRes.isError).toBeUndefined();
      const writePayload = JSON.parse(writeRes.content[0]!.text);
      expect(writePayload.written).toBe(true);
      expect(writePayload.openUrl).toMatch(/#mxr=/);

      // Patch the written file
      const patchRes = await server.callTool('write_mxr_file', {
        filePath: 'patches/studio.mxr',
        ops: [{ op: 'set_meta', bpm: 136 }]
      });
      expect(JSON.parse(patchRes.content[0]!.text).scene.bpm).toBe(136);

      // Reject path escape
      const escapeRes = await server.callTool('read_mxr_file', { filePath: '../outside.mxr' });
      expect(escapeRes.isError).toBe(true);
      expect(escapeRes.content[0]!.text).toContain('workspace root');

      // Test stdio JSON-RPC framing end-to-end
      const input = new PassThrough();
      const output = new PassThrough();
      const chunks: string[] = [];
      output.on('data', (c) => chunks.push(String(c)));

      const loopDone = runStdioMcpLoop(server, input, output);
      input.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize' })}\n`);
      input.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
      input.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' })}\n`);
      input.write(
        `${JSON.stringify({
          jsonrpc: '2.0',
          id: 3,
          method: 'tools/call',
          params: { name: 'verify_audio', arguments: { filePath: 'patches/studio.mxr', durationSec: 0.25 } }
        })}\n`
      );
      input.end();
      await loopDone;

      const lines = chunks.join('').trim().split('\n').map((l) => JSON.parse(l));
      expect(lines).toHaveLength(3);
      expect(lines[0].id).toBe(1);
      expect(lines[1].result.tools.some((t: { name: string }) => t.name === 'verify_audio')).toBe(true);
      const audioReport = JSON.parse(lines[2].result.content[0].text);
      expect(audioReport.ok).toBe(true);
      expect(audioReport.isSilent).toBe(false);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
