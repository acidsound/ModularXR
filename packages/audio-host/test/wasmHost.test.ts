import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { MxPluginManifest } from '@modularxr/plugin-sdk';
import {
  MODULE_CATALOG,
  SCENE_PRESETS,
  STUDIO_PALETTE_5,
  createDefaultStudioStageScene,
  createDefaultWave1Scene
} from '@modularxr/scene-schema';
import {
  CMD_OP_MORPH_3D,
  CMD_OP_SET_PARAM,
  CMD_OP_SET_SEQ_STEP,
  CommandRingReader,
  CommandRingWriter,
  ExternalPluginHostBridge,
  FaustModuleCompiler,
  TELEM_BODY_WORDS,
  TelemetrySharedReader,
  TelemetrySharedWriter,
  buildWasmImportObject,
  createCommandRingBuffer,
  createEmptyTelemetryFrame,
  createTelemetrySharedBuffer,
  instantiateDspWasm
} from '../src/index.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const CORE_WASM_PATH = resolve(__dirname, '../wasm/dsp-core.wasm');
const WAVEFOLDER_WASM_PATH = resolve(__dirname, '../wasm/wavefolder.wasm');
const WAVEFOLDER_MANIFEST_PATH = resolve(__dirname, '../wasm/wavefolder.manifest.json');

describe('dsp-core.wasm + 19-module catalog + dynamic .wasm & FAUST SDK', () => {
  it('ensures compiled AudioWorklet dist/*.js files contain zero bare module specifiers', async () => {
    const distDir = resolve(__dirname, '../dist');
    const workletFiles = ['workletProcessor.js', 'sabRings.js', 'wasmLoader.js', 'pluginHost.js'];
    const importRegex = /\b(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/g;
    for (const file of workletFiles) {
      const js = await readFile(resolve(distDir, file), 'utf8');
      for (const match of js.matchAll(importRegex)) {
        const spec = match[1]!;
        expect(
          spec.startsWith('./') || spec.startsWith('../') || spec.startsWith('/'),
          `Bare module specifier "${spec}" in AudioWorklet file ${file} breaks browser addModule()`
        ).toBe(true);
      }
    }
  });

  it('verifies imports, telemetry parity, and renders 48kHz Studio Stage groove + 16x2 serial seq', async () => {
    const wasmBytes = await readFile(CORE_WASM_PATH);
    const mod = await WebAssembly.compile(wasmBytes);
    const imports = buildWasmImportObject();

    for (const imp of WebAssembly.Module.imports(mod)) {
      const ns = imports[imp.module];
      expect(ns, `Missing import namespace ${imp.module}`).toBeDefined();
      expect(ns?.[imp.name], `Missing import ${imp.module}.${imp.name}`).toBeDefined();
    }

    expect(MODULE_CATALOG).toHaveLength(19);

    const dsp = await instantiateDspWasm(mod, 48000);
    expect(dsp.getTelemetryByteLength()).toBe(TELEM_BODY_WORDS * 4);

    const stageScene = createDefaultStudioStageScene();
    expect(dsp.loadMxrJson(JSON.stringify(stageScene))).toBe(true);
    expect(dsp.feedbackSccCount()).toBe(0);

    const cmdSab = createCommandRingBuffer();
    const cmdWriter = new CommandRingWriter(cmdSab);
    const cmdReader = new CommandRingReader(cmdSab);

    const telemSab = createTelemetrySharedBuffer();
    const telemWriter = new TelemetrySharedWriter(telemSab);
    const telemReader = new TelemetrySharedReader(telemSab);
    const frameOut = createEmptyTelemetryFrame();

    expect(cmdWriter.pushSetParam(6, 0, 0.55)).toBe(true);
    expect(cmdWriter.pushMorph3D(0.25, 0.5, 0.75)).toBe(true);
    expect(cmdWriter.pushSetSeqStep(1, 0, 2, 2)).toBe(true);

    let sumSq = 0;
    const totalSamples = 24000;
    const quantum = 128;

    for (let offset = 0; offset < totalSamples; offset += quantum) {
      cmdReader.drain((op, u0, u1, f0, f1, f2) => {
        if (op === CMD_OP_SET_PARAM) dsp.setParamByIndex(u0, u1, f0, false);
        else if (op === CMD_OP_MORPH_3D) dsp.morph3D(f0, f1, f2);
        else if (op === CMD_OP_SET_SEQ_STEP) {
          const row = (u1 >>> 16) & 0xff;
          const step = (u1 >>> 8) & 0xff;
          const state = u1 & 0xff;
          dsp.setSeqCell(u0, row, step, state);
        }
      });

      const { left, right } = dsp.process(quantum);
      for (let i = 0; i < quantum; i++) {
        expect(Number.isFinite(left[i]!)).toBe(true);
        expect(Number.isFinite(right[i]!)).toBe(true);
        sumSq += left[i]! * left[i]!;
      }

      telemWriter.publishFromWasmMemory(
        dsp.exports.memory.buffer,
        dsp.getTelemetryByteOffset()
      );
    }

    const rms = Math.sqrt(sumSq / totalSamples);
    expect(rms).toBeGreaterThan(0.02);

    expect(telemReader.read(frameOut)).toBe(true);
    expect(frameOut.activeNodes).toBe(stageScene.modules.length);
    expect(frameOut.scopeL.some((v) => Math.abs(v) > 0.01)).toBe(true);

    // Serial 16x2 linking test via WASM export
    expect(dsp.addNode('seq_2', 'MatrixSeq16x4')).toBeGreaterThanOrEqual(0);
    dsp.setSeqLink('seq_1', 'seq_2', 1);
    const stepCheck = dsp.process(128);
    expect(Number.isFinite(stepCheck.left[0]!)).toBe(true);

    dsp.destroy();
  });

  it('dynamically loads standalone wavefolder.wasm plugin and alters signal when fold changes', async () => {
    const coreMod = await WebAssembly.compile(await readFile(CORE_WASM_PATH));
    const wfMod = await WebAssembly.compile(await readFile(WAVEFOLDER_WASM_PATH));
    const wfManifest = JSON.parse(await readFile(WAVEFOLDER_MANIFEST_PATH, 'utf8')) as MxPluginManifest;

    const bridge = new ExternalPluginHostBridge();
    bridge.registerStandaloneWasm(wfManifest, wfMod);

    const dsp = await instantiateDspWasm(coreMod, 48000, bridge);
    expect(dsp.registerExternalModule(wfManifest)).toBe(true);
    expect(dsp.loadMxrJson(JSON.stringify(createDefaultWave1Scene()))).toBe(true);
    expect(dsp.addNode('wf_1', 'WavefolderPlugin')).toBeGreaterThanOrEqual(0);
    expect(dsp.connect('c_wf_in', 'vco_1', 'out', 'wf_1', 'in', 1)).toBe(true);
    dsp.setMasterOutput('wf_1', 'out', 'out');

    dsp.setParamById('wf_1', 'fold', 0.1, true);
    const low = Array.from(dsp.process(256).left);

    dsp.setParamById('wf_1', 'fold', 0.95, true);
    const high = Array.from(dsp.process(256).left);

    let maxDelta = 0;
    for (let i = 0; i < 256; i++) {
      expect(Number.isFinite(low[i]!)).toBe(true);
      expect(Number.isFinite(high[i]!)).toBe(true);
      maxDelta = Math.max(maxDelta, Math.abs(low[i]! - high[i]!));
    }
    expect(maxDelta).toBeGreaterThan(0.1);
    dsp.destroy();
  });

  it('compiles a FAUST .dsp effect live via @grame/faustwasm and processes audio inside PatchGraph', async () => {
    const coreMod = await WebAssembly.compile(await readFile(CORE_WASM_PATH));
    const compiler = new FaustModuleCompiler();
    const dspCode = `
      declare name "FaustDrive";
      import("stdfaust.lib");
      drive = hslider("DRIVE", 2.5, 1.0, 12.0, 0.01);
      process = *(drive) : ma.tanh;
    `;
    const compiled = await compiler.compile(dspCode, 'FaustDrive', 10);
    expect(compiled.manifest.moduleTypeId).toBe('FaustDrive');
    expect(compiled.manifest.params.length).toBeGreaterThanOrEqual(1);

    const bridge = new ExternalPluginHostBridge();
    bridge.registerFaustWasm(
      compiled.manifest,
      compiled.compiledModule,
      compiled.meta,
      compiled.paramBindings
    );

    const dsp = await instantiateDspWasm(coreMod, 48000, bridge);
    expect(dsp.registerExternalModule(compiled.manifest)).toBe(true);
    expect(dsp.addNode('vco_f', 'WavetableVCO')).toBeGreaterThanOrEqual(0);
    expect(dsp.addNode('faust_1', 'FaustDrive')).toBeGreaterThanOrEqual(0);
    expect(dsp.connect('c_vco_faust', 'vco_f', 'out', 'faust_1', 'in', 1)).toBe(true);
    dsp.setMasterOutput('faust_1', 'out', 'out');

    const { left } = dsp.process(512);
    let rms = 0;
    for (let i = 0; i < left.length; i++) {
      expect(Number.isFinite(left[i]!)).toBe(true);
      rms += left[i]! * left[i]!;
    }
    rms = Math.sqrt(rms / left.length);
    expect(rms).toBeGreaterThan(0.1);
    expect(STUDIO_PALETTE_5).toHaveLength(5);
    dsp.destroy();
  });

  it('loads and renders audible, finite stereo audio for all 18 tutorial & live-set presets in dsp-core.wasm', async () => {
    const coreMod = await WebAssembly.compile(await readFile(CORE_WASM_PATH));
    const dsp = await instantiateDspWasm(coreMod, 48000);
    const totalSamples = 48000; // 1.0s per scene
    const quantum = 128;

    for (const preset of SCENE_PRESETS) {
      const sc = preset.createScene();
      expect(dsp.loadMxrJson(JSON.stringify(sc)), `Failed to load ${preset.id} into WASM DSP`).toBe(true);
      let sumSqL = 0;
      let sumSqR = 0;
      for (let off = 0; off < totalSamples; off += quantum) {
        const { left, right } = dsp.process(quantum);
        for (let i = 0; i < quantum; i++) {
          const l = left[i]!;
          const r = right[i]!;
          expect(Number.isFinite(l), `Non-finite L sample in ${preset.id}`).toBe(true);
          expect(Number.isFinite(r), `Non-finite R sample in ${preset.id}`).toBe(true);
          sumSqL += l * l;
          sumSqR += r * r;
        }
      }
      const rmsL = Math.sqrt(sumSqL / totalSamples);
      const rmsR = Math.sqrt(sumSqR / totalSamples);
      expect(rmsL, `Silent L channel in ${preset.id} (rmsL=${rmsL})`).toBeGreaterThan(0.01);
      expect(rmsR, `Silent R channel in ${preset.id} (rmsR=${rmsR})`).toBeGreaterThan(0.01);
    }

    dsp.destroy();
  }, 20_000);

  it('switches OneshotSampler multi-slot PCM via VAR dial & TRIG-latched VAR CV inside dsp-core.wasm', async () => {
    const coreMod = await WebAssembly.compile(await readFile(CORE_WASM_PATH));
    const dsp = await instantiateDspWasm(coreMod, 48000);

    expect(dsp.addNode('clk', 'MasterClockDivider')).toBeGreaterThanOrEqual(0);
    expect(dsp.addNode('orb', 'SnapshotMorphOrb')).toBeGreaterThanOrEqual(0);
    expect(dsp.addNode('smp', 'OneshotSampler')).toBeGreaterThanOrEqual(0);
    expect(dsp.connect('c_tr', 'clk', 'clk_1x', 'smp', 'trig_in', 1)).toBe(true);
    expect(dsp.connect('c_vc', 'orb', 'x_out', 'smp', 'var_cv', 1)).toBe(true);
    dsp.setMasterOutput('smp', 'out', 'out');

    const slot0 = new Float32Array(512).fill(0.3);
    const slot1 = new Float32Array(512).fill(-0.65);
    expect(dsp.loadOneshotSampleSlot('smp', 0, 2, slot0)).toBe(true);
    expect(dsp.loadOneshotSampleSlot('smp', 1, 2, slot1)).toBe(true);
    dsp.setParamById('smp', 'drive', 0.0, true);
    dsp.setParamById('smp', 'bank', 0.0, true);
    dsp.setParamById('orb', 'orb_x', 0.0, true); // 0V -> slot 0

    const first = dsp.process(128);
    expect(first.left[16]!).toBeGreaterThan(0.1);

    // Jump VAR CV mid-note to +10V: latched slot 0 MUST keep playing cleanly without cutting!
    dsp.setParamById('orb', 'orb_x', 1.0, true);
    const midNote = dsp.process(128);
    expect(midNote.left[16]!).toBeGreaterThan(0.1);

    // Advance to next trigger (~5800 samples): slot 1 (-0.65) must now latch & play!
    let sawSlot1 = false;
    for (let q = 0; q < 80; q++) {
      const blk = dsp.process(128);
      for (let i = 0; i < blk.left.length; i++) {
        if (blk.left[i]! < -0.25) sawSlot1 = true;
      }
    }
    expect(sawSlot1).toBe(true);
    expect(dsp.clearOneshotSample('smp')).toBe(true);

    dsp.destroy();
  });
});
