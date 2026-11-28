import { STUDIO_PALETTE_5, type StudioColorSwatch } from './palette.js';

export type StageSkinId = 'studio_metal' | 'neon_preview' | 'pastel_ceramic';

export interface SkinSurfaceSpec {
  readonly color: string;
  readonly metalness: number;
  readonly roughness: number;
}

export interface StageSkinTokens {
  readonly id: StageSkinId;
  readonly label: string;
  readonly badge: string;
  readonly palette5: readonly [
    StudioColorSwatch,
    StudioColorSwatch,
    StudioColorSwatch,
    StudioColorSwatch,
    StudioColorSwatch
  ];
  readonly stageBg: string;
  readonly fogDensity: number;
  readonly surfaces: {
    readonly chassisExtrusion: SkinSurfaceSpec;
    readonly satinPanel: SkinSurfaceSpec;
    readonly mattePanel: SkinSurfaceSpec;
    readonly hardwareMetal: SkinSurfaceSpec;
    readonly shaftMetal: SkinSurfaceSpec;
    readonly knurledBody: SkinSurfaceSpec;
    readonly speakerCabinet: SkinSurfaceSpec;
    readonly speakerCone: SkinSurfaceSpec;
  };
  readonly cable: {
    readonly radiusM: number;
    readonly sheathTint: string;
    readonly sheathOpacity: number;
    readonly coreGlow: number;
  };
}

export const STAGE_SKINS: readonly StageSkinTokens[] = [
  {
    id: 'studio_metal',
    label: 'STUDIO METAL',
    badge: 'SATIN ALU',
    palette5: STUDIO_PALETTE_5,
    stageBg: '#0D1015',
    fogDensity: 0.11,
    surfaces: {
      chassisExtrusion: { color: '#14171D', metalness: 0.72, roughness: 0.38 },
      satinPanel: { color: '#D5DCE4', metalness: 0.78, roughness: 0.30 },
      mattePanel: { color: '#181C23', metalness: 0.56, roughness: 0.46 },
      hardwareMetal: { color: '#E2E7EE', metalness: 0.92, roughness: 0.20 },
      shaftMetal: { color: '#9BA5B4', metalness: 0.88, roughness: 0.24 },
      knurledBody: { color: '#171A20', metalness: 0.38, roughness: 0.44 },
      speakerCabinet: { color: '#161920', metalness: 0.32, roughness: 0.52 },
      speakerCone: { color: '#232833', metalness: 0.45, roughness: 0.34 }
    },
    cable: {
      radiusM: 0.0058,
      sheathTint: '#161A22',
      sheathOpacity: 1.0,
      coreGlow: 1.0
    }
  },
  {
    id: 'neon_preview',
    label: 'NEON PREVIEW',
    badge: 'VIVID CORE',
    palette5: [
      { id: 'cyan', label: 'SKY CYAN', hex: '#00C8FF' },
      { id: 'coral', label: 'SIGNAL CORAL', hex: '#FF3B5C' },
      { id: 'amber', label: 'SOLAR AMBER', hex: '#FFB020' },
      { id: 'emerald', label: 'MINT EMERALD', hex: '#00E676' },
      { id: 'violet', label: 'COBALT VIOLET', hex: '#5B6CFF' }
    ],
    stageBg: '#090C12',
    fogDensity: 0.09,
    surfaces: {
      chassisExtrusion: { color: '#12161E', metalness: 0.80, roughness: 0.32 },
      satinPanel: { color: '#DDE4EE', metalness: 0.86, roughness: 0.24 },
      mattePanel: { color: '#131720', metalness: 0.62, roughness: 0.40 },
      hardwareMetal: { color: '#EDF2F8', metalness: 0.94, roughness: 0.16 },
      shaftMetal: { color: '#A5B0C2', metalness: 0.90, roughness: 0.20 },
      knurledBody: { color: '#151922', metalness: 0.42, roughness: 0.38 },
      speakerCabinet: { color: '#11151D', metalness: 0.38, roughness: 0.46 },
      speakerCone: { color: '#1F2533', metalness: 0.48, roughness: 0.30 }
    },
    cable: {
      radiusM: 0.0072,
      sheathTint: '#171C26',
      sheathOpacity: 0.58,
      coreGlow: 0.88
    }
  },
  {
    id: 'pastel_ceramic',
    label: 'PASTEL CERAMIC',
    badge: 'MATTE SOFT',
    palette5: [
      { id: 'cyan', label: 'ICE SKY', hex: '#7DD3FC' },
      { id: 'coral', label: 'SOFT ROSE', hex: '#FDA4AF' },
      { id: 'amber', label: 'CREAM GOLD', hex: '#FCD34D' },
      { id: 'emerald', label: 'SAGE MINT', hex: '#6EE7B7' },
      { id: 'violet', label: 'LAVENDER', hex: '#C4B5FD' }
    ],
    stageBg: '#161820',
    fogDensity: 0.08,
    surfaces: {
      chassisExtrusion: { color: '#242834', metalness: 0.22, roughness: 0.62 },
      satinPanel: { color: '#EAE6DF', metalness: 0.14, roughness: 0.56 },
      mattePanel: { color: '#2B303D', metalness: 0.18, roughness: 0.64 },
      hardwareMetal: { color: '#D6D9E2', metalness: 0.52, roughness: 0.36 },
      shaftMetal: { color: '#A8B0BF', metalness: 0.48, roughness: 0.38 },
      knurledBody: { color: '#313644', metalness: 0.12, roughness: 0.68 },
      speakerCabinet: { color: '#272B36', metalness: 0.16, roughness: 0.66 },
      speakerCone: { color: '#383E4E', metalness: 0.18, roughness: 0.54 }
    },
    cable: {
      radiusM: 0.0064,
      sheathTint: '#2E3442',
      sheathOpacity: 0.94,
      coreGlow: 0.95
    }
  }
] as const;

export function getStageSkin(id?: string): StageSkinTokens {
  return STAGE_SKINS.find((s) => s.id === id) ?? STAGE_SKINS[0]!;
}
