import {
  parseSampleSourceUri,
  parseStrudelSampleMap,
  type SampleCategoryId
} from '@modularxr/scene-schema';

export interface AgentSampleResult {
  sourceUri: string;
  sound: string;
  variantCount: number;
  category: SampleCategoryId;
  pack: string;
}

export const DEFAULT_STRUDEL_PACK_URI = 'github:tidalcycles/Dirt-Samples/master';

const BUILTIN_SAMPLES: readonly AgentSampleResult[] = [
  { sourceUri: 'builtin:kick', sound: 'kick', variantCount: 1, category: 'kick', pack: 'builtin' },
  { sourceUri: 'builtin:snare', sound: 'snare', variantCount: 1, category: 'snare', pack: 'builtin' },
  { sourceUri: 'builtin:hat', sound: 'hat', variantCount: 1, category: 'hat', pack: 'builtin' },
  { sourceUri: 'builtin:chord', sound: 'chord', variantCount: 1, category: 'chord', pack: 'builtin' }
];

interface CachedPack {
  fetchedAt: number;
  entries: AgentSampleResult[];
}

const PACK_CACHE_TTL_MS = 60 * 60 * 1000;
const packCache = new Map<string, CachedPack>();

export function clearSampleSearchCache(): void {
  packCache.clear();
}

async function fetchPackEntries(
  packUri: string,
  fetchImpl: typeof fetch = fetch
): Promise<AgentSampleResult[]> {
  const normalized = packUri.trim();
  const cached = packCache.get(normalized);
  if (cached && Date.now() - cached.fetchedAt < PACK_CACHE_TTL_MS) {
    return cached.entries;
  }

  const parsed = parseSampleSourceUri(normalized);
  if (parsed.scheme === 'builtin') return [...BUILTIN_SAMPLES];

  let urls: string[] = [];
  let canonicalBase = normalized;
  let packLabel = 'custom';
  if (parsed.scheme === 'github') {
    urls = [...parsed.manifestUrls];
    canonicalBase = `github:${parsed.owner}/${parsed.repo}/${parsed.ref}`;
    packLabel = parsed.repo;
  } else if (parsed.scheme === 'https') {
    urls = [parsed.manifestUrl];
    canonicalBase = parsed.manifestUrl;
    packLabel = new URL(parsed.manifestUrl).hostname;
  } else {
    return [];
  }

  let manifest: Record<string, unknown> | null = null;
  let usedUrl = urls[0] ?? '';
  for (const url of urls) {
    try {
      const response = await fetchImpl(url, { signal: AbortSignal.timeout(8000) });
      if (!response.ok) continue;
      const json = await response.json();
      if (json && typeof json === 'object' && !Array.isArray(json)) {
        manifest = json as Record<string, unknown>;
        usedUrl = url;
        break;
      }
    } catch {
      // Try next mirror
    }
  }
  if (!manifest) return [];

  const fallbackBase = usedUrl.slice(0, usedUrl.lastIndexOf('/') + 1);
  const flat = parseStrudelSampleMap(manifest, fallbackBase);
  const grouped = new Map<string, { category: SampleCategoryId; count: number }>();
  for (const entry of flat) {
    const prev = grouped.get(entry.sound);
    if (prev) prev.count += 1;
    else grouped.set(entry.sound, { category: entry.category, count: 1 });
  }

  const entries: AgentSampleResult[] = Array.from(grouped.entries()).map(([sound, info]) => ({
    sourceUri: `${canonicalBase}#${sound}:0`,
    sound,
    variantCount: info.count,
    category: info.category,
    pack: packLabel
  }));

  packCache.set(normalized, { fetchedAt: Date.now(), entries });
  return entries;
}

export interface SearchSamplesOptions {
  query?: string;
  category?: SampleCategoryId;
  packUri?: string;
  limit?: number;
  fetchImpl?: typeof fetch;
}

export async function searchSamples(options: SearchSamplesOptions = {}): Promise<{
  results: AgentSampleResult[];
  packLoaded: boolean;
  note?: string;
}> {
  const limit = Math.max(1, Math.min(50, options.limit ?? 20));
  const query = options.query?.trim().toLowerCase() ?? '';
  const packUri = options.packUri?.trim() || DEFAULT_STRUDEL_PACK_URI;

  let external: AgentSampleResult[] = [];
  let packLoaded = false;
  try {
    external = await fetchPackEntries(packUri, options.fetchImpl);
    packLoaded = external.length > 0;
  } catch {
    packLoaded = false;
  }

  const combined = [...BUILTIN_SAMPLES, ...external];
  const filtered = combined.filter((item) => {
    if (options.category && item.category !== options.category) return false;
    if (query) {
      return (
        item.sound.toLowerCase().includes(query) ||
        item.category.toLowerCase().includes(query) ||
        item.sourceUri.toLowerCase().includes(query)
      );
    }
    return true;
  });

  // Sort exact prefix matches first
  if (query) {
    filtered.sort((a, b) => {
      const aStarts = a.sound.toLowerCase().startsWith(query) ? 0 : 1;
      const bStarts = b.sound.toLowerCase().startsWith(query) ? 0 : 1;
      return aStarts - bStarts || a.sound.localeCompare(b.sound);
    });
  }

  return {
    results: filtered.slice(0, limit),
    packLoaded,
    ...(!packLoaded
      ? { note: `External Strudel pack "${packUri}" was unreachable; returning built-in samples only.` }
      : {})
  };
}
