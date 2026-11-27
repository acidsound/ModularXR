export const MX_ABI_VERSION = 1 as const;
export const MX_MAX_POLY_CHANNELS = 16 as const;

export const EURORACK_CONSTANTS = {
  audioNominalV: 5.0,
  headroomClipV: 12.0,
  c4Hz: 261.625565,
  gateHighV: 2.0,
  gateLowV: 0.5,
  triggerPulseSec: 0.001
} as const;

export const XR_CONTROL_CLEARANCE_MM = {
  minKnobDiameterMm: 28,
  minPrimaryDialDiameterMm: 48,
  minKnobPitchMm: 62,
  minPrimaryDialPitchMm: 75,
  minJackPitchMm: 36,
  minFaderTravelMm: 100
} as const;

export type MxPortDirection = 'input' | 'output';
export type MxSignalHint =
  | 'audio'
  | 'pitch_1voct'
  | 'bipolar_cv'
  | 'unipolar_cv'
  | 'gate_trigger'
  | 'visual_cv';

export type MxParamControlKind = 'dial' | 'fader' | 'led_button';

export interface MxManifestPort {
  id: string;
  label: string;
  direction: MxPortDirection;
  signalHint: MxSignalHint;
  panelXMm: number;
  panelYMm: number;
  defaultValue?: number;
}

export interface MxManifestParam {
  id: string;
  label: string;
  controlKind: MxParamControlKind;
  minValue: number;
  maxValue: number;
  defaultValue: number;
  stepCount?: number;
  diameterMm?: number;
  primary?: boolean;
  panelXMm: number;
  panelYMm: number;
}

export interface MxPluginManifest {
  abiVersion: number;
  moduleTypeId: string;
  hpWidth: number;
  panelTitle: string;
  ports: MxManifestPort[];
  params: MxManifestParam[];
}

export interface ManifestValidationResult {
  valid: boolean;
  errors: string[];
}

const DISALLOWED_LABEL_RE =
  /\b(brand|slogan|edition|serial|patent|trademark|vintage|luxury|limited|series|tm|inc|corp)\b/i;

function distMm(ax: number, ay: number, bx: number, by: number): number {
  return Math.hypot(ax - bx, ay - by);
}

export function validatePluginManifest(
  manifest: MxPluginManifest
): ManifestValidationResult {
  const errors: string[] = [];

  if (manifest.abiVersion !== MX_ABI_VERSION) {
    errors.push(
      `Unsupported abiVersion ${manifest.abiVersion}; expected ${MX_ABI_VERSION}.`
    );
  }

  if (!/^[A-Za-z][A-Za-z0-9_.-]{1,63}$/.test(manifest.moduleTypeId)) {
    errors.push(`Invalid moduleTypeId "${manifest.moduleTypeId}".`);
  }

  if (!Number.isInteger(manifest.hpWidth) || manifest.hpWidth < 0) {
    errors.push(`hpWidth must be an integer >= 0 (got ${manifest.hpWidth}).`);
  }

  const title = manifest.panelTitle.trim();
  if (!title || title.length > 24 || DISALLOWED_LABEL_RE.test(title)) {
    errors.push(`Invalid functional panelTitle "${manifest.panelTitle}".`);
  }

  const portIds = new Set<string>();
  for (const port of manifest.ports) {
    if (!port.id || portIds.has(port.id)) {
      errors.push(`Duplicate or empty port id "${port.id}".`);
    }
    portIds.add(port.id);

    const lbl = port.label.trim();
    if (!lbl || lbl.length > 16 || DISALLOWED_LABEL_RE.test(lbl)) {
      errors.push(`Port "${port.id}" has non-functional label "${port.label}".`);
    }
  }

  for (let i = 0; i < manifest.ports.length; i++) {
    for (let j = i + 1; j < manifest.ports.length; j++) {
      const a = manifest.ports[i]!;
      const b = manifest.ports[j]!;
      const d = distMm(a.panelXMm, a.panelYMm, b.panelXMm, b.panelYMm);
      if (d < XR_CONTROL_CLEARANCE_MM.minJackPitchMm) {
        errors.push(
          `Jack clearance violation (${d.toFixed(1)}mm < ${XR_CONTROL_CLEARANCE_MM.minJackPitchMm}mm) between "${a.id}" and "${b.id}".`
        );
      }
    }
  }

  const paramIds = new Set<string>();
  const dials: MxManifestParam[] = [];
  for (const param of manifest.params) {
    if (!param.id || paramIds.has(param.id)) {
      errors.push(`Duplicate or empty param id "${param.id}".`);
    }
    paramIds.add(param.id);

    const lbl = param.label.trim();
    if (!lbl || lbl.length > 20 || DISALLOWED_LABEL_RE.test(lbl)) {
      errors.push(`Param "${param.id}" has non-functional label "${param.label}".`);
    }

    if (param.maxValue <= param.minValue) {
      errors.push(`Param "${param.id}" maxValue must exceed minValue.`);
    }

    if (param.controlKind === 'dial') {
      const dia = param.diameterMm ?? 36;
      if (dia < XR_CONTROL_CLEARANCE_MM.minKnobDiameterMm) {
        errors.push(
          `Knob "${param.id}" diameter ${dia}mm is below XR minimum ${XR_CONTROL_CLEARANCE_MM.minKnobDiameterMm}mm.`
        );
      }
      if (param.primary && dia < XR_CONTROL_CLEARANCE_MM.minPrimaryDialDiameterMm) {
        errors.push(
          `Primary dial "${param.id}" diameter ${dia}mm is below minimum ${XR_CONTROL_CLEARANCE_MM.minPrimaryDialDiameterMm}mm.`
        );
      }
      dials.push(param);
    }
  }

  for (let i = 0; i < dials.length; i++) {
    for (let j = i + 1; j < dials.length; j++) {
      const a = dials[i]!;
      const b = dials[j]!;
      const minPitch =
        a.primary || b.primary
          ? XR_CONTROL_CLEARANCE_MM.minPrimaryDialPitchMm
          : XR_CONTROL_CLEARANCE_MM.minKnobPitchMm;
      const d = distMm(a.panelXMm, a.panelYMm, b.panelXMm, b.panelYMm);
      if (d < minPitch) {
        errors.push(
          `Knob clearance violation (${d.toFixed(1)}mm < ${minPitch}mm) between "${a.id}" and "${b.id}".`
        );
      }
    }
  }

  return { valid: errors.length === 0, errors };
}
