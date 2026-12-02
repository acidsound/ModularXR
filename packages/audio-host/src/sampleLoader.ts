import {
  inferSampleCategory,
  parseSampleSourceUri,
  parseStrudelSampleMap,
  type SampleCategoryId
} from '@modularxr/scene-schema';

export interface SampleVariantRef {
  index: number;
  sourceUri: string;
  url: string;
  pitchKey?: string;
}

export interface SampleBrowserItem {
  id: string;
  label: string;
  packTitle: string;
  sourceUri: string;
  familyBaseUri?: string;
  url?: string;
  category: SampleCategoryId;
  durationMs?: number;
  peaks: number[];
  builtinBank?: number;
  variantCount?: number;
  activeVariantIndex?: number;
  variants?: SampleVariantRef[];
}

export interface DecodedSampleData {
  samples: Float32Array;
  sampleRate: number;
  durationMs: number;
  peaks: number[];
}

export const DEFAULT_GITHUB_SAMPLE_PACKS: readonly { title: string; sourceUri: string }[] = [
  { title: 'DIRT', sourceUri: 'github:tidalcycles/Dirt-Samples/master' }
];

function synthPlaceholderPeaks(category: SampleCategoryId, seed: number): number[] {
  const bins = 24;
  const out: number[] = [];
  for (let i = 0; i < bins; i++) {
    const u = i / (bins - 1);
    const jitter = 0.85 + 0.3 * Math.abs(Math.sin(seed * 13.7 + i * 2.1));
    let env = 0.2;
    if (category === 'kick') env = Math.exp(-u * 4.5);
    else if (category === 'snare') env = Math.exp(-u * 5.2) * (0.65 + 0.35 * Math.abs(Math.sin(i * 3.7)));
    else if (category === 'hat') env = Math.exp(-u * 7.0) * (0.5 + 0.5 * Math.abs(Math.cos(i * 5.3)));
    else if (category === 'perc') env = Math.exp(-u * 5.8);
    else if (category === 'chord') env = Math.sin(Math.min(1, u * 4) * Math.PI * 0.5) * Math.exp(-u * 1.4);
    else if (category === 'loop') env = 0.35 + 0.65 * Math.abs(Math.sin(u * Math.PI * 4 + seed));
    else env = Math.exp(-u * 2.6);
    out.push(Math.max(0.06, Math.min(1, env * jitter)));
  }
  return out;
}

export function computeWaveformPeaks(samples: Float32Array, bins = 24): number[] {
  if (samples.length === 0) return Array.from({ length: bins }, () => 0.08);
  const out: number[] = [];
  const step = Math.max(1, Math.floor(samples.length / bins));
  let maxPeak = 1e-4;
  for (let b = 0; b < bins; b++) {
    const start = b * step;
    const end = Math.min(samples.length, start + step);
    let peak = 0;
    for (let i = start; i < end; i++) {
      const a = Math.abs(samples[i]!);
      if (a > peak) peak = a;
    }
    if (peak > maxPeak) maxPeak = peak;
    out.push(peak);
  }
  return out.map((v) => Math.max(0.06, Math.min(1, v / maxPeak)));
}

/**
 * Synthesizes exact procedural PCM matching `oneshot_sampler.cpp` for the 4 built-in banks
 * (0: Kick, 1: Snare, 2: Hat, 3: Chord) so built-in samples audition and replace custom PCM cleanly.
 */
export function synthesizeBuiltinSample(bankIndex: number, sampleRate = 48000): DecodedSampleData {
  const durSec = bankIndex === 2 ? 0.16 : bankIndex === 3 ? 0.56 : 0.34;
  const length = Math.max(1, Math.round(sampleRate * durSec));
  const samples = new Float32Array(length);
  const twoPi = Math.PI * 2;
  let rng = (0x99 ^ 0xa511e9b3) >>> 0;
  const nextBipolar = () => {
    rng ^= (rng << 13) >>> 0;
    rng ^= rng >>> 17;
    rng ^= (rng << 5) >>> 0;
    return (rng / 0xffffffff) * 2 - 1;
  };

  for (let i = 0; i < length; i++) {
    const t = i / sampleRate;
    let s = 0;
    if (bankIndex === 0) {
      const env = Math.exp(-t * 9.5);
      const f = 48.0 + 165.0 * Math.exp(-t * 38.0);
      s = Math.sin(twoPi * f * t) * env;
    } else if (bankIndex === 1) {
      const tone = Math.sin(twoPi * 185.0 * t) * Math.exp(-t * 18.0);
      const noise = nextBipolar() * Math.exp(-t * 12.0);
      s = 0.55 * tone + 0.65 * noise;
    } else if (bankIndex === 2) {
      s = nextBipolar() * Math.exp(-t * 36.0);
    } else {
      const env = Math.exp(-t * 4.5);
      const f1 = Math.sin(twoPi * 261.63 * t);
      const f2 = Math.sin(twoPi * 311.13 * t);
      const f3 = Math.sin(twoPi * 392.0 * t);
      s = (f1 + f2 + f3) * 0.33 * env;
    }
    samples[i] = Math.tanh(s * 1.45);
  }

  return {
    samples,
    sampleRate,
    durationMs: Math.round(durSec * 1000),
    peaks: computeWaveformPeaks(samples, 24)
  };
}

export function createBuiltinSampleItems(): SampleBrowserItem[] {
  const specs: Array<{ bank: number; id: string; label: string; category: SampleCategoryId }> = [
    { bank: 0, id: 'builtin:kick', label: 'BUILTIN KICK', category: 'kick' },
    { bank: 1, id: 'builtin:snare', label: 'BUILTIN SNARE', category: 'snare' },
    { bank: 2, id: 'builtin:hat', label: 'BUILTIN HAT', category: 'hat' },
    { bank: 3, id: 'builtin:chord', label: 'BUILTIN CHORD', category: 'chord' }
  ];
  return specs.map((sp) => {
    const synth = synthesizeBuiltinSample(sp.bank, 48000);
    return {
      id: sp.id,
      label: sp.label,
      packTitle: 'CORE',
      sourceUri: sp.id,
      category: sp.category,
      durationMs: synth.durationMs,
      peaks: synth.peaks,
      builtinBank: sp.bank
    };
  });
}

export const MAX_SAMPLER_SLOTS = 16;
export const MAX_SAMPLER_PREFETCH_SAMPLES = 600_000; // ~2.4 MB float32 PCM budget per sampler

export function computeSlotWindow(
  variantCount: number,
  anchorIndex: number,
  maxSlots = MAX_SAMPLER_SLOTS
): { startIndex: number; totalSlots: number; indices: number[] } {
  const safeCount = Math.max(1, variantCount);
  const totalSlots = Math.min(safeCount, Math.max(1, maxSlots));
  const clampedAnchor = Math.max(0, Math.min(safeCount - 1, anchorIndex));
  let startIndex = 0;
  if (safeCount > totalSlots) {
    startIndex = Math.max(0, Math.min(safeCount - totalSlots, clampedAnchor - Math.floor(totalSlots / 2)));
  }
  const indices: number[] = [];
  for (let i = 0; i < totalSlots; i++) {
    indices.push(startIndex + i);
  }
  return { startIndex, totalSlots, indices };
}

export class SamplePackLoader {
  private readonly items: SampleBrowserItem[] = createBuiltinSampleItems();
  private readonly loadedPacks = new Set<string>();
  private readonly decodedCache = new Map<string, DecodedSampleData>();
  private readonly recentIds: string[] = [];
  private decodeCtx: AudioContext | null = null;
  private maxCacheEntries = 96;

  getAllItems(): SampleBrowserItem[] {
    return this.items;
  }

  getRecentItems(): SampleBrowserItem[] {
    return this.recentIds
      .map((id) => this.items.find((item) => item.id === id))
      .filter((item): item is SampleBrowserItem => Boolean(item));
  }

  markRecent(itemId: string): void {
    const idx = this.recentIds.indexOf(itemId);
    if (idx >= 0) this.recentIds.splice(idx, 1);
    this.recentIds.unshift(itemId);
    if (this.recentIds.length > 12) this.recentIds.length = 12;
  }

  private getAudioContext(externalCtx?: AudioContext | null): AudioContext {
    if (externalCtx) return externalCtx;
    if (!this.decodeCtx) {
      this.decodeCtx = new AudioContext();
    }
    return this.decodeCtx;
  }

  async ensureDefaultPacksLoaded(): Promise<number> {
    let added = 0;
    for (const pack of DEFAULT_GITHUB_SAMPLE_PACKS) {
      if (this.loadedPacks.has(pack.sourceUri)) continue;
      try {
        added += await this.loadPack(pack.sourceUri, pack.title);
      } catch {
        // Offline or CDN unavailable — builtin samples remain usable
      }
    }
    return added;
  }

  async loadPack(rawSourceUri: string, customTitle?: string): Promise<number> {
    const normalized = rawSourceUri.trim();
    if (this.loadedPacks.has(normalized)) return 0;

    const parsed = parseSampleSourceUri(normalized);
    if (parsed.scheme === 'builtin') return 0;

    let manifestUrls: string[] = [];
    let packTitle = customTitle ?? 'PACK';
    let canonicalBaseUri = normalized;

    if (parsed.scheme === 'github') {
      manifestUrls = [...parsed.manifestUrls];
      if (!rawSourceUri.includes('/', rawSourceUri.indexOf('/') + 1)) {
        // Also try master if branch omitted and main 404s
        manifestUrls.push(
          `https://cdn.jsdelivr.net/gh/${parsed.owner}/${parsed.repo}@master/strudel.json`,
          `https://raw.githubusercontent.com/${parsed.owner}/${parsed.repo}/master/strudel.json`
        );
      }
      packTitle = (customTitle ?? parsed.repo).toUpperCase().slice(0, 10);
      canonicalBaseUri = `github:${parsed.owner}/${parsed.repo}/${parsed.ref}`;
    } else if (parsed.scheme === 'https') {
      manifestUrls = [parsed.manifestUrl];
      packTitle = (customTitle ?? new URL(parsed.manifestUrl).hostname.split('.')[0] ?? 'WEB').toUpperCase().slice(0, 10);
      canonicalBaseUri = parsed.manifestUrl;
    } else {
      throw new Error(`Curated registry pack "${parsed.packId}" requires a configured curation registry.`);
    }

    let manifest: Record<string, unknown> | null = null;
    let resolvedManifestUrl = '';
    for (const url of manifestUrls) {
      try {
        const res = await fetch(url);
        if (!res.ok) continue;
        const json = await res.json();
        if (json && typeof json === 'object' && !Array.isArray(json)) {
          manifest = json as Record<string, unknown>;
          resolvedManifestUrl = url;
          break;
        }
      } catch {
        // Try next fallback URL
      }
    }

    if (!manifest) {
      throw new Error(`Could not fetch strudel.json for "${rawSourceUri}".`);
    }

    const fallbackBase = resolvedManifestUrl.slice(0, resolvedManifestUrl.lastIndexOf('/') + 1);
    const entries = parseStrudelSampleMap(manifest, fallbackBase);
    const grouped = new Map<string, SampleVariantRef[]>();
    for (const entry of entries) {
      const list = grouped.get(entry.sound) ?? [];
      list.push({
        index: entry.index,
        sourceUri: `${canonicalBaseUri}#${entry.sound}:${entry.index}`,
        url: entry.url,
        ...(entry.pitchKey ? { pitchKey: entry.pitchKey } : {})
      });
      grouped.set(entry.sound, list);
    }

    let added = 0;
    for (const [sound, variants] of grouped.entries()) {
      variants.sort((a, b) => a.index - b.index);
      const first = variants[0];
      if (!first) continue;
      const familyBaseUri = `${canonicalBaseUri}#${sound}`;
      if (this.items.some((it) => it.familyBaseUri === familyBaseUri || it.id === familyBaseUri)) continue;

      this.items.push({
        id: familyBaseUri,
        label: sound.toUpperCase(),
        packTitle,
        sourceUri: first.sourceUri,
        familyBaseUri,
        url: first.url,
        category: inferSampleCategory(sound),
        peaks: [],
        variantCount: variants.length,
        activeVariantIndex: 0,
        variants
      });
      added++;
    }

    this.loadedPacks.add(normalized);
    this.loadedPacks.add(canonicalBaseUri);
    return added;
  }

  getFamilyForSourceUri(uri: string): {
    item: SampleBrowserItem;
    variantIndex: number;
    variantCount: number;
  } | null {
    const trimmed = uri.trim();
    if (!trimmed) return null;

    const builtinItem = this.items.find((it) => it.sourceUri === trimmed && it.builtinBank !== undefined);
    if (builtinItem) {
      return { item: builtinItem, variantIndex: builtinItem.builtinBank ?? 0, variantCount: 4 };
    }

    const hashIdx = trimmed.indexOf('#');
    if (hashIdx < 0) return null;
    const base = trimmed.slice(0, hashIdx);
    const frag = trimmed.slice(hashIdx + 1);
    const colonIdx = frag.lastIndexOf(':');
    const sound = colonIdx >= 0 ? frag.slice(0, colonIdx) : frag;
    const parsedIdx = colonIdx >= 0 ? Number.parseInt(frag.slice(colonIdx + 1), 10) : 0;
    const familyBaseUri = `${base}#${sound}`;

    const item = this.items.find(
      (it) => it.familyBaseUri === familyBaseUri || it.id === familyBaseUri || it.sourceUri === trimmed
    );
    if (!item) return null;
    const variantCount = Math.max(1, item.variants?.length ?? item.variantCount ?? 1);
    const safeIdx = Number.isFinite(parsedIdx)
      ? Math.max(0, Math.min(variantCount - 1, parsedIdx))
      : 0;
    return { item, variantIndex: safeIdx, variantCount };
  }

  async decodeUrl(url: string, externalCtx?: AudioContext | null): Promise<DecodedSampleData> {
    const cached = this.decodedCache.get(url);
    if (cached) return cached;

    const res = await fetch(url);
    if (!res.ok) throw new Error(`Failed to download sample (${res.status}).`);
    const arrayBuf = await res.arrayBuffer();
    const ctx = this.getAudioContext(externalCtx);
    const decoded = await ctx.decodeAudioData(arrayBuf.slice(0));

    // Mix down to mono Float32Array for OneshotSampler PCM buffer
    const len = decoded.length;
    const mono = new Float32Array(len);
    const chCount = Math.max(1, decoded.numberOfChannels);
    for (let ch = 0; ch < chCount; ch++) {
      const data = decoded.getChannelData(ch);
      for (let i = 0; i < len; i++) mono[i]! += data[i]! / chCount;
    }

    const peaks = computeWaveformPeaks(mono, 24);
    const durationMs = Math.round(decoded.duration * 1000);
    const result: DecodedSampleData = {
      samples: mono,
      sampleRate: decoded.sampleRate,
      durationMs,
      peaks
    };

    if (this.decodedCache.size >= this.maxCacheEntries) {
      const oldestKey = this.decodedCache.keys().next().value;
      if (oldestKey) this.decodedCache.delete(oldestKey);
    }
    this.decodedCache.set(url, result);
    return result;
  }

  async decodeFamilyVariant(
    item: SampleBrowserItem,
    variantIndex: number,
    externalCtx?: AudioContext | null
  ): Promise<{ variant: SampleVariantRef; decoded: DecodedSampleData } | null> {
    const variants = item.variants;
    if (!variants || variants.length === 0) {
      const decoded = await this.decodeSample(item, externalCtx);
      if (!decoded || !item.url) return null;
      return {
        variant: { index: 0, sourceUri: item.sourceUri, url: item.url },
        decoded
      };
    }
    const clampedIdx = Math.max(0, Math.min(variants.length - 1, variantIndex));
    const variant = variants[clampedIdx]!;
    const decoded = await this.decodeUrl(variant.url, externalCtx);
    item.activeVariantIndex = clampedIdx;
    item.sourceUri = variant.sourceUri;
    item.url = variant.url;
    item.peaks = decoded.peaks;
    item.durationMs = decoded.durationMs;
    return { variant, decoded };
  }

  async decodeSample(item: SampleBrowserItem, externalCtx?: AudioContext | null): Promise<DecodedSampleData | null> {
    if (item.builtinBank !== undefined) {
      const cachedBuiltin = this.decodedCache.get(item.id);
      if (cachedBuiltin) return cachedBuiltin;
      const sr = externalCtx?.sampleRate ?? 48000;
      const synth = synthesizeBuiltinSample(item.builtinBank, sr);
      item.peaks = synth.peaks;
      item.durationMs = synth.durationMs;
      this.decodedCache.set(item.id, synth);
      return synth;
    }
    if (!item.url) return null;
    const result = await this.decodeUrl(item.url, externalCtx);
    item.peaks = result.peaks;
    item.durationMs = result.durationMs;
    return result;
  }

  async resolveSampleUri(uri: string, externalCtx?: AudioContext | null): Promise<{
    item: SampleBrowserItem;
    variantIndex: number;
    variantCount: number;
    decoded: DecodedSampleData | null;
  } | null> {
    let resolved = this.getFamilyForSourceUri(uri);
    if (!resolved) {
      const hashIdx = uri.indexOf('#');
      const base = hashIdx >= 0 ? uri.slice(0, hashIdx) : uri;
      await this.loadPack(base);
      resolved = this.getFamilyForSourceUri(uri);
    }
    if (!resolved) return null;
    if (resolved.item.builtinBank !== undefined) {
      const decoded = await this.decodeSample(resolved.item, externalCtx);
      return { ...resolved, decoded };
    }
    const res = await this.decodeFamilyVariant(resolved.item, resolved.variantIndex, externalCtx);
    return { ...resolved, decoded: res?.decoded ?? null };
  }
}
