export type SampleCategoryId =
  | 'kick'
  | 'snare'
  | 'hat'
  | 'perc'
  | 'bass'
  | 'chord'
  | 'loop'
  | 'fx';

export interface SampleCategoryMeta {
  id: SampleCategoryId;
  label: string;
  accentHex: string;
}

export const SAMPLE_CATEGORIES: readonly SampleCategoryMeta[] = [
  { id: 'kick', label: 'KICK / SUB', accentHex: '#FF3B5C' },
  { id: 'snare', label: 'SNARE / CLAP', accentHex: '#FFB020' },
  { id: 'hat', label: 'HAT / CYMBAL', accentHex: '#00C8FF' },
  { id: 'perc', label: 'PERC / TOM', accentHex: '#00E676' },
  { id: 'bass', label: 'BASS / SYNTH', accentHex: '#5B6CFF' },
  { id: 'chord', label: 'CHORD / PAD', accentHex: '#38E8DF' },
  { id: 'loop', label: 'BREAK / LOOP', accentHex: '#F472B6' },
  { id: 'fx', label: 'VOX / FX', accentHex: '#94A3B8' }
] as const;

export type ParsedSampleSourceUri =
  | { scheme: 'builtin'; bank: string }
  | { scheme: 'curated'; packId: string; sound?: string; index?: number }
  | {
      scheme: 'github';
      owner: string;
      repo: string;
      ref: string;
      sound?: string;
      index?: number;
      manifestUrls: readonly [string, string];
    }
  | { scheme: 'https'; manifestUrl: string; sound?: string; index?: number };

export interface ResolvedSampleEntry {
  sound: string;
  index: number;
  url: string;
  pitchKey?: string;
  category: SampleCategoryId;
}

export interface CuratedPackEntry {
  id: string;
  title: string;
  author: string;
  sourceUri: string;
  license: string;
  categories: SampleCategoryId[];
  tags?: string[];
  sampleCount?: number;
  featured?: boolean;
  previewPeaks?: number[];
}

export interface CuratedSampleRegistry {
  schemaVersion: '1.0.0';
  updatedAt: string;
  packs: CuratedPackEntry[];
}

const GITHUB_PART = /^[A-Za-z0-9_.-]+$/;
const SOUND_FRAGMENT = /^([A-Za-z0-9_./-]+?)(?::(\d+))?$/;

function parseFragment(fragment: string | undefined): { sound?: string; index?: number } {
  if (!fragment) return {};
  const match = SOUND_FRAGMENT.exec(fragment.trim());
  if (!match) throw new Error(`Invalid sample fragment "#${fragment}".`);
  const sound = match[1]!;
  const index = match[2] !== undefined ? Number.parseInt(match[2], 10) : undefined;
  return index !== undefined ? { sound, index } : { sound };
}

/**
 * Parses a ModularXR / Strudel-compatible sample source URI:
 * - builtin:<bank>
 * - github:<owner>/<repo>[/<ref>][#<sound>[:<index>]]
 * - curated:<packId>[#<sound>[:<index>]]
 * - https://<host>/<path>/strudel.json[#<sound>[:<index>]]
 */
export function parseSampleSourceUri(raw: string): ParsedSampleSourceUri {
  const trimmed = raw.trim();
  if (!trimmed) throw new Error('Sample source URI cannot be empty.');

  if (trimmed.startsWith('builtin:')) {
    const bank = trimmed.slice('builtin:'.length).trim().toLowerCase();
    if (!bank || !/^[a-z0-9_-]+$/.test(bank)) throw new Error(`Invalid builtin sample bank "${trimmed}".`);
    return { scheme: 'builtin', bank };
  }

  const hashIdx = trimmed.indexOf('#');
  const base = hashIdx >= 0 ? trimmed.slice(0, hashIdx) : trimmed;
  const fragment = hashIdx >= 0 ? trimmed.slice(hashIdx + 1) : undefined;
  const parsedFrag = parseFragment(fragment);

  if (base.startsWith('github:')) {
    const rest = base.slice('github:'.length).replace(/^\/+|\/+$/g, '');
    const parts = rest.split('/');
    if (parts.length < 2 || parts.length > 3) {
      throw new Error(`Invalid GitHub sample handle "${raw}". Expected github:<owner>/<repo>[/<branch>].`);
    }
    const [owner, repo, ref = 'main'] = parts as [string, string, string?];
    if (!GITHUB_PART.test(owner) || !GITHUB_PART.test(repo) || !GITHUB_PART.test(ref)) {
      throw new Error(`Invalid GitHub sample handle characters in "${raw}".`);
    }
    const cdnUrl = `https://cdn.jsdelivr.net/gh/${owner}/${repo}@${ref}/strudel.json`;
    const rawUrl = `https://raw.githubusercontent.com/${owner}/${repo}/${ref}/strudel.json`;
    return {
      scheme: 'github',
      owner,
      repo,
      ref,
      ...parsedFrag,
      manifestUrls: [cdnUrl, rawUrl] as const
    };
  }

  if (base.startsWith('curated:')) {
    const packId = base.slice('curated:'.length).trim();
    if (!packId || !/^[a-z0-9_.-]+$/i.test(packId)) {
      throw new Error(`Invalid curated pack ID "${raw}".`);
    }
    return { scheme: 'curated', packId, ...parsedFrag };
  }

  if (base.startsWith('https://')) {
    const url = new URL(base);
    if (url.protocol !== 'https:') throw new Error('Only HTTPS sample manifest URLs are allowed.');
    return { scheme: 'https', manifestUrl: url.href, ...parsedFrag };
  }

  throw new Error(`Unsupported sample source scheme in "${raw}".`);
}

/**
 * Classifies a Strudel / TidalCycles sound name (e.g. "bd", "RolandTR808_sd", "hh", "amen")
 * into one of ModularXR's 8 XR-browser performance categories.
 */
export function inferSampleCategory(soundName: string): SampleCategoryId {
  const s = soundName.toLowerCase();
  const token = s.includes('_') ? s.slice(s.lastIndexOf('_') + 1) : s;

  if (/^(bd|kick|kck|sub|bassdrum|808bd|909bd)$/.test(token) || /kick|bassdrum/.test(s)) return 'kick';
  if (/^(sd|snare|snr|cp|clap|rim|rs|rimshot)$/.test(token) || /snare|clap|rim/.test(s)) return 'snare';
  if (/^(hh|oh|ch|hat|hihat|ride|rd|crash|cr|cym|cymbal)$/.test(token) || /hat|cym|ride|crash/.test(s)) return 'hat';
  if (/^(perc|tom|lt|mt|ht|cb|cowbell|conga|bongo|sh|shaker|tb|tamb|clave|wood|tabla)$/.test(token) || /perc|tom|conga|bongo|cowbell|shaker|clave/.test(s)) return 'perc';
  if (/^(breaks?|amen|loop|drumloop|jungle)$/.test(token) || /break|amen|loop/.test(s)) return 'loop';
  if (/^(chord|stab|pad|piano|keys|rhodes|organ|strings|epiano)$/.test(token) || /chord|pad|piano|organ|rhodes|stab/.test(s)) return 'chord';
  if (/^(bass|arp|lead|synth|acid|pluck|saw|sine|fm|moog|303|reese)$/.test(token) || /bass|synth|lead|acid|pluck|303/.test(s)) return 'bass';
  return 'fx';
}

function resolveAudioPath(baseUrl: string, entryPath: string): string {
  if (/^https?:\/\//i.test(entryPath)) return entryPath;
  const normalizedBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  const normalizedPath = entryPath.replace(/^\/+/, '');
  return new URL(normalizedPath, normalizedBase).href;
}

/**
 * Parses a Strudel/TidalCycles `strudel.json` manifest object into a flat list of
 * categorized sample entries ready for XR browser indexing and AudioHost loading.
 */
export function parseStrudelSampleMap(
  manifest: Record<string, unknown>,
  fallbackBaseUrl: string
): ResolvedSampleEntry[] {
  const rawBase = typeof manifest._base === 'string' && manifest._base.trim().length > 0
    ? manifest._base.trim()
    : fallbackBaseUrl;
  const entries: ResolvedSampleEntry[] = [];

  for (const [sound, value] of Object.entries(manifest)) {
    if (sound === '_base') continue;
    const category = inferSampleCategory(sound);

    if (typeof value === 'string') {
      entries.push({ sound, index: 0, url: resolveAudioPath(rawBase, value), category });
    } else if (Array.isArray(value)) {
      value.forEach((item, idx) => {
        if (typeof item === 'string') {
          entries.push({ sound, index: idx, url: resolveAudioPath(rawBase, item), category });
        }
      });
    } else if (value && typeof value === 'object') {
      let idx = 0;
      for (const [pitchKey, path] of Object.entries(value as Record<string, unknown>)) {
        if (typeof path === 'string') {
          entries.push({
            sound,
            index: idx++,
            url: resolveAudioPath(rawBase, path),
            pitchKey,
            category
          });
        }
      }
    }
  }

  return entries;
}
