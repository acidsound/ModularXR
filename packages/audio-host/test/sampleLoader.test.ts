import { describe, expect, it, vi } from 'vitest';
import { ModularAudioHost } from '../src/ModularAudioHost.js';
import { SamplePackLoader, computeSlotWindow, synthesizeBuiltinSample } from '../src/sampleLoader.js';

describe('SamplePackLoader built-in synthesis & exclusive preview playback', () => {
  it('decodes all 4 built-in sample banks into non-silent PCM with 24-bin waveform peaks', async () => {
    const loader = new SamplePackLoader();
    const builtins = loader.getAllItems().filter((it) => it.builtinBank !== undefined);
    expect(builtins).toHaveLength(4);

    for (const item of builtins) {
      const decoded = await loader.decodeSample(item);
      expect(decoded).not.toBeNull();
      expect(decoded!.samples.length).toBeGreaterThan(4000);
      expect(decoded!.peaks).toHaveLength(24);
      let maxAbs = 0;
      for (let i = 0; i < decoded!.samples.length; i++) {
        const a = Math.abs(decoded!.samples[i]!);
        if (a > maxAbs) maxAbs = a;
      }
      expect(maxAbs).toBeGreaterThan(0.2);
    }
  });

  it('enforces exclusive (monophonic) preview playback by stopping the previous source', () => {
    const host = new ModularAudioHost();
    const stopped: number[] = [];
    const started: number[] = [];
    let nextId = 1;

    const fakeCtx = {
      state: 'running',
      sampleRate: 48000,
      destination: {},
      resume: vi.fn(),
      createBuffer: (_ch: number, len: number) => {
        const arr = new Float32Array(len);
        return { getChannelData: () => arr };
      },
      createGain: () => ({
        gain: { value: 1 },
        connect: vi.fn(),
        disconnect: vi.fn()
      }),
      createBufferSource: () => {
        const id = nextId++;
        return {
          buffer: null,
          onended: null,
          connect: vi.fn(),
          disconnect: vi.fn(),
          start: () => started.push(id),
          stop: () => stopped.push(id)
        };
      }
    };

    // Inject mock AudioContext for deterministic unit testing
    (host as unknown as { audioCtx: unknown }).audioCtx = fakeCtx;

    const kick = synthesizeBuiltinSample(0, 48000);
    const snare = synthesizeBuiltinSample(1, 48000);

    host.auditionSample(kick.samples, 48000);
    expect(started).toEqual([1]);
    expect(stopped).toEqual([]);

    // Starting a second preview MUST stop source #1 immediately (exclusive!)
    host.auditionSample(snare.samples, 48000);
    expect(started).toEqual([1, 2]);
    expect(stopped).toEqual([1]);

    // stopAudition() MUST stop source #2 immediately
    host.stopAudition();
    expect(stopped).toEqual([1, 2]);
  });

  it('groups Strudel multi-variant sounds into single family cards and anchors multi-slot CV windows', async () => {
    const winSmall = computeSlotWindow(6, 4, 16);
    expect(winSmall.startIndex).toBe(0);
    expect(winSmall.totalSlots).toBe(6);
    expect(winSmall.indices).toEqual([0, 1, 2, 3, 4, 5]);

    const winLarge = computeSlotWindow(24, 20, 16);
    expect(winLarge.totalSlots).toBe(16);
    expect(winLarge.startIndex).toBe(8);
    expect(winLarge.indices).toContain(20);
    expect(winLarge.indices[winLarge.indices.length - 1]).toBe(23);

    const mockManifest = {
      _base: 'https://example.com/samples/',
      bd: Array.from({ length: 24 }, (_, i) => `bd/bd${i}.wav`),
      sd: ['sd/sd0.wav', 'sd/sd1.wav']
    };
    const origFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async () => ({
      ok: true,
      json: async () => mockManifest
    })) as unknown as typeof fetch;

    try {
      const loader = new SamplePackLoader();
      const added = await loader.loadPack('https://example.com/samples/strudel.json', 'TEST');
      expect(added).toBe(2); // 2 families (bd, sd), NOT 8 truncated flat cards

      const fam = loader.getFamilyForSourceUri('https://example.com/samples/strudel.json#bd:18');
      expect(fam).not.toBeNull();
      expect(fam!.item.label).toBe('BD');
      expect(fam!.variantCount).toBe(24);
      expect(fam!.variantIndex).toBe(18);
      expect(fam!.item.variants?.[18]?.url).toBe('https://example.com/samples/bd/bd18.wav');
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});
