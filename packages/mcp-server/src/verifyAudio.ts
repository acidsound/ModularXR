import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { auditRackOverlaps, diagnoseSceneGraph } from '@modularxr/agent-core';
import { instantiateDspWasm } from '@modularxr/audio-host';
import { parseSharedScene, type MxrScene } from '@modularxr/scene-schema';

const require = createRequire(import.meta.url);
let cachedCoreWasm: Promise<WebAssembly.Module> | undefined;

async function loadCoreWasmModule(): Promise<WebAssembly.Module> {
  if (!cachedCoreWasm) {
    cachedCoreWasm = (async () => {
      const wasmPath = require.resolve('@modularxr/audio-host/wasm');
      const bytes = await readFile(wasmPath);
      return WebAssembly.compile(bytes);
    })();
  }
  return cachedCoreWasm;
}

export interface AudioVerificationReport {
  ok: boolean;
  sampleRate: number;
  durationSec: number;
  rmsL: number;
  rmsR: number;
  peakL: number;
  peakR: number;
  peakDb: number | null;
  clippingRatio: number;
  isSilent: boolean;
  isClipping: boolean;
  hasNonFinite: boolean;
  feedbackSccCount: number;
  rackOverlapIssues: string[];
  graphDiagnostics: string[];
  hints: string[];
}

export async function verifySceneAudio(
  sceneInput: MxrScene | string,
  options?: { durationSec?: number; sampleRate?: number }
): Promise<AudioVerificationReport> {
  const rawJson = typeof sceneInput === 'string' ? sceneInput : JSON.stringify(sceneInput);
  const scene = parseSharedScene(rawJson);
  const sampleRate = options?.sampleRate ?? 48000;
  const durationSec = Math.max(0.25, Math.min(4.0, options?.durationSec ?? 1.0));
  const totalSamples = Math.round(sampleRate * durationSec);
  const quantum = 128;

  const rackOverlapIssues = auditRackOverlaps(scene);
  const graphDiagnostics = diagnoseSceneGraph(scene);

  const mod = await loadCoreWasmModule();
  const dsp = await instantiateDspWasm(mod, sampleRate);
  try {
    const loaded = dsp.loadMxrJson(JSON.stringify(scene));
    if (!loaded) {
      throw new Error('dsp-core.wasm rejected the scene graph during loadMxrJson().');
    }
    const feedbackSccCount = dsp.feedbackSccCount();

    let sumSqL = 0;
    let sumSqR = 0;
    let peakL = 0;
    let peakR = 0;
    let clippedSamples = 0;
    let hasNonFinite = false;
    let processed = 0;

    while (processed < totalSamples) {
      const { left, right } = dsp.process(quantum);
      const count = Math.min(quantum, totalSamples - processed);
      for (let i = 0; i < count; i++) {
        const l = left[i]!;
        const r = right[i]!;
        if (!Number.isFinite(l) || !Number.isFinite(r)) {
          hasNonFinite = true;
          continue;
        }
        const al = Math.abs(l);
        const ar = Math.abs(r);
        sumSqL += l * l;
        sumSqR += r * r;
        if (al > peakL) peakL = al;
        if (ar > peakR) peakR = ar;
        if (al >= 0.995 || ar >= 0.995) clippedSamples += 1;
      }
      processed += count;
    }

    const rmsL = Number(Math.sqrt(sumSqL / Math.max(1, processed)).toFixed(5));
    const rmsR = Number(Math.sqrt(sumSqR / Math.max(1, processed)).toFixed(5));
    const peak = Math.max(peakL, peakR);
    const peakDb = peak > 1e-6 ? Number((20 * Math.log10(peak)).toFixed(2)) : null;
    const clippingRatio = Number((clippedSamples / Math.max(1, processed)).toFixed(4));
    const isSilent = Math.max(rmsL, rmsR) < 0.001;
    const isClipping = clippingRatio > 0.02;

    const hints: string[] = [];
    if (hasNonFinite) hints.push('DSP output contained NaN/Infinity. Lower filter resonance/drive or break feedback loops.');
    if (isSilent) hints.push('Rendered output is silent (< -60 dBFS). Check masterOutput routing, clock->sequencer->voice gates, and VCA gains.');
    if (!isSilent && (rmsL < 0.0005 || rmsR < 0.0005)) {
      hints.push('One stereo channel is silent. Ensure both spk_l (bridged to spk_r.in_l) and spk_r receive audio.');
    }
    if (isClipping) hints.push(`Heavy clipping detected (${(clippingRatio * 100).toFixed(1)}% of samples >= 0.995). Reduce mixer/VCA gains or drive.`);
    if (feedbackSccCount > 0) hints.push(`Detected ${feedbackSccCount} audio feedback cycle(s).`);
    for (const d of graphDiagnostics) hints.push(d);

    return {
      ok: !hasNonFinite && !isSilent && rackOverlapIssues.length === 0,
      sampleRate,
      durationSec,
      rmsL,
      rmsR,
      peakL: Number(peakL.toFixed(5)),
      peakR: Number(peakR.toFixed(5)),
      peakDb,
      clippingRatio,
      isSilent,
      isClipping,
      hasNonFinite,
      feedbackSccCount,
      rackOverlapIssues,
      graphDiagnostics,
      hints
    };
  } finally {
    dsp.destroy();
  }
}
