import { describe, expect, it } from 'vitest';
import {
  MX_ABI_VERSION,
  validatePluginManifest,
  type MxPluginManifest
} from '../src/index.js';

function makeValidManifest(): MxPluginManifest {
  return {
    abiVersion: MX_ABI_VERSION,
    moduleTypeId: 'WavetableVCO',
    hpWidth: 20,
    panelTitle: 'WAVETABLE VCO',
    ports: [
      { id: 'voct_in', label: '1V/OCT', direction: 'input', signalHint: 'pitch_1voct', panelXMm: 20, panelYMm: 20 },
      { id: 'fm_in', label: 'FM', direction: 'input', signalHint: 'bipolar_cv', panelXMm: 60, panelYMm: 20 },
      { id: 'out', label: 'OUT', direction: 'output', signalHint: 'audio', panelXMm: 100, panelYMm: 20 }
    ],
    params: [
      { id: 'coarse', label: 'COARSE', controlKind: 'dial', minValue: -24, maxValue: 24, defaultValue: 0, diameterMm: 50, primary: true, panelXMm: 35, panelYMm: 140 },
      { id: 'morph', label: 'MORPH', controlKind: 'dial', minValue: 0, maxValue: 1, defaultValue: 0.25, diameterMm: 36, panelXMm: 115, panelYMm: 140 }
    ]
  };
}

describe('validatePluginManifest', () => {
  it('accepts XR ergonomic hardware layout', () => {
    const res = validatePluginManifest(makeValidManifest());
    expect(res.valid).toBe(true);
    expect(res.errors).toEqual([]);
  });

  it('rejects micro trimpots and tight knob clearance', () => {
    const bad = makeValidManifest();
    bad.params[1]!.diameterMm = 18;
    bad.params[1]!.panelXMm = 80;
    const res = validatePluginManifest(bad);
    expect(res.valid).toBe(false);
    expect(res.errors.some((e) => e.includes('below XR minimum'))).toBe(true);
    expect(res.errors.some((e) => e.includes('Knob clearance violation'))).toBe(true);
  });

  it('rejects tight jack pitch and decorative copy', () => {
    const bad = makeValidManifest();
    bad.panelTitle = 'VINTAGE EDITION';
    bad.ports[1]!.panelXMm = 38;
    const res = validatePluginManifest(bad);
    expect(res.valid).toBe(false);
    expect(res.errors.some((e) => e.includes('panelTitle'))).toBe(true);
    expect(res.errors.some((e) => e.includes('Jack clearance violation'))).toBe(true);
  });
});
