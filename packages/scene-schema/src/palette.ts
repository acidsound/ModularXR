export interface StudioColorSwatch {
  readonly id: 'cyan' | 'coral' | 'amber' | 'emerald' | 'violet';
  readonly label: string;
  readonly hex: `#${string}`;
}

export const STUDIO_PALETTE_5: readonly [
  StudioColorSwatch,
  StudioColorSwatch,
  StudioColorSwatch,
  StudioColorSwatch,
  StudioColorSwatch
] = [
  { id: 'cyan', label: 'ICE TEAL', hex: '#38E8DF' },
  { id: 'coral', label: 'SIGNAL CORAL', hex: '#FF4757' },
  { id: 'amber', label: 'SOLAR AMBER', hex: '#FFA502' },
  { id: 'emerald', label: 'PHOSPHOR EMERALD', hex: '#2ED573' },
  { id: 'violet', label: 'TITANIUM ICE', hex: '#E2E8F0' }
] as const;

export const STUDIO_PALETTE_HEX = new Set<string>(
  STUDIO_PALETTE_5.map((c) => c.hex)
);

export const STUDIO_SURFACES = {
  satinSilverAluminum: '#CFD6E0',
  matteBlackSteel: '#15181F',
  chassisExtrusion: '#14171D',
  deepStageBg: '#0D1015'
} as const;

export const XR_ERGONOMICS_SPEC = {
  defaultWorldScale: 1.75,
  minWorldScale: 1.0,
  maxWorldScale: 2.5,
  rowHeight3UMm: 225,
  xrHpWidthMm: 8.9,
  primaryDialDiameterMm: [48, 56] as const,
  standardKnobDiameterMm: [34, 40] as const,
  minKnobDiameterMm: 28,
  minKnobPitchMm: 62,
  minPrimaryDialPitchMm: 75,
  faderTravelMm: [100, 120] as const,
  jackCollarMm: 20,
  minJackPitchMm: 36,
  magneticSnapConeMm: 16
} as const;
