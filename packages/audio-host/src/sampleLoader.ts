import {
  inferSampleCategory,
  parseSampleSourceUri,
  parseStrudelSampleMap,
  type SampleCategoryId
} from '@modularxr/scene-schema';

export interface SampleBrowserItem {
  id: string;
  label: string;
  packTitle: string;
  sourceUri: string;
  url?: string;
  category: SampleCategoryId;
  durationMs?: number;
  peaks: number[];
  builtinBank?: number;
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

export function createBuiltinSampleItems(): SampleBrowserItem[] {
  return [
    {
      id: 'builtin:kick',
      label: 'BUILTIN KICK',
      packTitle: 'CORE',
      sourceUri: 'builtin:kick',
      category: 'kick',
      durationMs: 260,
      peaks: synthPlaceholderPeaks('kick', 1),
      builtinBank: 0
    },
    {
      id: 'builtin:snare',
      label: 'BUILTIN SNARE',
      packTitle: 'CORE',
      sourceUri: 'builtin:snare',
      category: 'snare',
      durationMs: 220,
      peaks: synthPlaceholderPeaks('snare', 2),
      builtinBank: 1
    },
    {
      id: 'builtin:hat',
      label: 'BUILTIN HAT',
      packTitle: 'CORE',
      sourceUri: 'builtin:hat',
      category: 'hat',
      durationMs: 110,
      peaks: synthPlaceholderPeaks('hat', 3),
      builtinBank: 2
    },
    {
      id: 'builtin:chord',
      label: 'BUILTIN CHORD',
      packTitle: 'CORE',
      sourceUri: 'builtin:chord',
      category: 'chord',
      durationMs: 520,
      peaks: synthPlaceholderPeaks('chord', 4),
      builtinBank: 3
    }
  ];
}

export class SamplePackLoader {
  private readonly items: SampleBrowserItem[] = createBuiltinSampleItems();
  private readonly loadedPacks = new Set<string>();
  private readonly decodedCache = new Map<string, DecodedSampleData>();
  private readonly recentIds: string[] = [];
  private decodeCtx: AudioContext | null = null;
  private maxCacheEntries = 48;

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
    const perSoundLimit = 4;
    const countBySound = new Map<string, number>();
    let added = 0;

    for (const entry of entries) {
      const seen = countBySound.get(entry.sound) ?? 0;
      if (seen >= perSoundLimit) continue;
      countBySound.set(entry.sound, seen + 1);

      const sourceUri = `${canonicalBaseUri}#${entry.sound}:${entry.index}`;
      if (this.items.some((it) => it.sourceUri === sourceUri)) continue;

      const label = `${entry.sound.toUpperCase()}${entry.index > 0 ? ` ${String(entry.index + 1).padStart(2, '0')}` : ''}`;
      this.items.push({
        id: sourceUri,
        label,
        packTitle,
        sourceUri,
        url: entry.url,
        category: inferSampleCategory(entry.sound),
        peaks: synthPlaceholderPeaks(entry.category, added + 1)
      });
      added++;
    }

    this.loadedPacks.add(normalized);
    this.loadedPacks.add(canonicalBaseUri);
    return added;
  }

  async decodeSample(item: SampleBrowserItem, externalCtx?: AudioContext | null): Promise<DecodedSampleData | null> {
    if (!item.url) return null;
    const cached = this.decodedCache.get(item.url);
    if (cached) return cached;

    const res = await fetch(item.url);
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
    item.peaks = peaks;
    item.durationMs = durationMs;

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
    this.decodedCache.set(item.url, result);
    return result;
  }

  async resolveSampleUri(uri: string, externalCtx?: AudioContext | null): Promise<{
    item: SampleBrowserItem;
    decoded: DecodedSampleData | null;
  } | null> {
    const existing = this.items.find((it) => it.sourceUri === uri);
    if (existing) {
      const decoded = await this.decodeSample(existing, externalCtx);
      return { item: existing, decoded };
    }
    const hashIdx = uri.indexOf('#');
    const base = hashIdx >= 0 ? uri.slice(0, hashIdx) : uri;
    await this.loadPack(base);
    const found = this.items.find((it) => it.sourceUri === uri);
    if (!found) return null;
    const decoded = await this.decodeSample(found, externalCtx);
    return { item: found, decoded };
  }
}
