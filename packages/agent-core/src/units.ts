import {
  getModuleDescriptor,
  type ModuleDescriptor,
  type ModuleParamDescriptor
} from '@modularxr/scene-schema';

export type MusicalParamValue =
  | number
  | string
  | boolean
  | {
      norm?: number;
      bpm?: number;
      hz?: number;
      ms?: number;
      db?: number;
      semitones?: number;
      octaves?: number;
      cents?: number;
      percent?: number;
      degrees?: number;
      steps?: number;
      divisor?: number;
      label?: string;
    };

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;
const FLAT_TO_SHARP: Record<string, string> = {
  DB: 'C#',
  EB: 'D#',
  GB: 'F#',
  AB: 'G#',
  BB: 'A#'
};
const SAMPLER_BANKS = ['KICK', 'SNARE', 'HAT', 'CHORD'] as const;

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function roundNorm(value: number): number {
  return Math.round(clamp01(value) * 10000) / 10000;
}

function logNorm(value: number, minVal: number, ratio: number, unit: string, paramId: string): number {
  const maxVal = minVal * ratio;
  if (!Number.isFinite(value) || value < minVal * 0.99 || value > maxVal * 1.01) {
    throw new Error(`Parameter "${paramId}" expects ${unit} in [${minVal}..${maxVal}], got ${value}.`);
  }
  const clamped = Math.max(minVal, Math.min(maxVal, value));
  return roundNorm(Math.log(clamped / minVal) / Math.log(ratio));
}

function linNorm(value: number, minVal: number, maxVal: number, unit: string, paramId: string): number {
  if (!Number.isFinite(value) || value < minVal - 1e-6 || value > maxVal + 1e-6) {
    throw new Error(`Parameter "${paramId}" expects ${unit} in [${minVal}..${maxVal}], got ${value}.`);
  }
  return roundNorm((value - minVal) / (maxVal - minVal));
}

function matchLabelList(rawLabel: string, labels: readonly string[], paramId: string): number {
  const normalized = rawLabel.trim().toUpperCase();
  const idx = labels.findIndex((item) => item.toUpperCase() === normalized);
  if (idx < 0) {
    throw new Error(`Parameter "${paramId}" expects one of [${labels.join(', ')}], got "${rawLabel}".`);
  }
  return labels.length <= 1 ? 0 : roundNorm(idx / (labels.length - 1));
}

function resolveStringValue(typeId: string, param: ModuleParamDescriptor, raw: string): number {
  const trimmed = raw.trim();
  const upper = trimmed.toUpperCase();

  if (typeId === 'CVQuantizer' && param.id === 'root') {
    const canonical = FLAT_TO_SHARP[upper] ?? upper;
    return matchLabelList(canonical, NOTE_NAMES, param.id);
  }
  if (typeId === 'OneshotSampler' && param.id === 'bank') {
    return matchLabelList(upper, SAMPLER_BANKS, param.id);
  }
  if (typeId === 'MasterClockDivider' && param.id === 'div_a' && upper.startsWith('/')) {
    const div = Number(upper.slice(1));
    if (Number.isFinite(div)) return linNorm(div, 1, 16, 'divisor', param.id);
  }
  if (param.stateLabels && param.stateLabels.length > 0) {
    return matchLabelList(upper, param.stateLabels, param.id);
  }
  // Support inline unit strings like "1200hz", "128 bpm", "-6db", "250ms", "75%", "-12st"
  const match = /^([+-]?\d+(?:\.\d+)?)\s*(hz|khz|ms|s|bpm|db|st|semitones?|oct|octaves?|ct|cents?|%|deg)?$/i.exec(trimmed);
  if (match) {
    const num = Number(match[1]);
    const unit = (match[2] ?? '').toLowerCase();
    if (unit === 'hz') return resolveMusicalParamValue(typeId, param.id, { hz: num });
    if (unit === 'khz') return resolveMusicalParamValue(typeId, param.id, { hz: num * 1000 });
    if (unit === 'ms') return resolveMusicalParamValue(typeId, param.id, { ms: num });
    if (unit === 's') return resolveMusicalParamValue(typeId, param.id, { ms: num * 1000 });
    if (unit === 'bpm') return resolveMusicalParamValue(typeId, param.id, { bpm: num });
    if (unit === 'db') return resolveMusicalParamValue(typeId, param.id, { db: num });
    if (unit === 'st' || unit.startsWith('semitone')) return resolveMusicalParamValue(typeId, param.id, { semitones: num });
    if (unit === 'oct' || unit.startsWith('octave')) return resolveMusicalParamValue(typeId, param.id, { octaves: num });
    if (unit === 'ct' || unit.startsWith('cent')) return resolveMusicalParamValue(typeId, param.id, { cents: num });
    if (unit === '%') return resolveMusicalParamValue(typeId, param.id, { percent: num });
    if (unit === 'deg') return resolveMusicalParamValue(typeId, param.id, { degrees: num });
  }
  throw new Error(`Unsupported string value "${raw}" for ${typeId}.${param.id}.`);
}

export function resolveMusicalParamValue(
  typeId: string,
  paramId: string,
  value: MusicalParamValue
): number {
  const desc = getModuleDescriptor(typeId);
  if (!desc) throw new Error(`Unknown module type "${typeId}".`);
  const param = desc.params.find((p) => p.id === paramId);
  if (!param) {
    const valid = desc.params.map((p) => p.id).join(', ');
    throw new Error(`Unknown parameter "${paramId}" on ${typeId}. Valid parameters: ${valid}.`);
  }

  if (typeof value === 'boolean') {
    return value ? 1 : 0;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value < 0 || value > 1) {
      throw new Error(
        `Raw numeric value for ${typeId}.${paramId} must be normalized in [0..1] (got ${value}). Pass an object like { hz: 800 } or { bpm: 128 } for musical units.`
      );
    }
    return roundNorm(value);
  }
  if (typeof value === 'string') {
    return resolveStringValue(typeId, param, value);
  }
  if (!value || typeof value !== 'object') {
    throw new Error(`Invalid parameter value for ${typeId}.${paramId}.`);
  }

  if (value.norm !== undefined) {
    return resolveMusicalParamValue(typeId, paramId, value.norm);
  }
  if (value.label !== undefined) {
    return resolveStringValue(typeId, param, value.label);
  }

  // BPM
  if (value.bpm !== undefined) {
    if (typeId === 'MasterClockDivider' && paramId === 'bpm') {
      return linNorm(value.bpm, 40, 220, 'BPM', paramId);
    }
    throw new Error(`Unit "bpm" is only supported on MasterClockDivider.bpm, not ${typeId}.${paramId}.`);
  }

  // Hz
  if (value.hz !== undefined) {
    if (typeId === 'MultiModeLadderFilter' && paramId === 'cutoff') {
      return logNorm(value.hz, 20, 900, 'Hz', paramId);
    }
    if (typeId === 'WavetableVCLFO' && paramId === 'rate') {
      return logNorm(value.hz, 0.05, 800, 'Hz', paramId);
    }
    if (typeId === 'SpatialPercPads' && paramId === 'tune') {
      return linNorm(value.hz, 40, 320, 'Hz', paramId);
    }
    throw new Error(`Unit "hz" is not supported on ${typeId}.${paramId}.`);
  }

  // Milliseconds
  if (value.ms !== undefined) {
    if (typeId === 'EnvelopeADSR' && paramId === 'attack') return logNorm(value.ms, 2, 1000, 'ms', paramId);
    if (typeId === 'EnvelopeADSR' && paramId === 'decay') return logNorm(value.ms, 10, 300, 'ms', paramId);
    if (typeId === 'EnvelopeADSR' && paramId === 'release') return logNorm(value.ms, 10, 400, 'ms', paramId);
    if (typeId === 'NoiseSampleHold' && (paramId === 'slew_rise' || paramId === 'slew_fall')) {
      return logNorm(value.ms, 1, 2000, 'ms', paramId);
    }
    if (typeId === 'StereoDelayReverb' && paramId === 'delay_time') {
      return linNorm(value.ms, 20, 1170, 'ms', paramId);
    }
    throw new Error(`Unit "ms" is not supported on ${typeId}.${paramId}.`);
  }

  // Decibels
  if (value.db !== undefined) {
    if (typeId === 'MonitorSpeaker3D' && paramId === 'bass') {
      return linNorm(value.db, -6, 6, 'dB', paramId);
    }
    if (
      (typeId === 'MatrixMixer' && /^row[1-4]_mix$/.test(paramId)) ||
      (typeId === 'DualVCA' && (paramId === 'gain_a' || paramId === 'gain_b')) ||
      (typeId === 'MonitorSpeaker3D' && paramId === 'volume')
    ) {
      if (!Number.isFinite(value.db) || value.db > 0.01) {
        throw new Error(`Parameter "${paramId}" expects dB <= 0 (e.g. -6), got ${value.db}.`);
      }
      if (value.db <= -60) return 0;
      return roundNorm(Math.pow(10, value.db / 20));
    }
    throw new Error(`Unit "db" is not supported on ${typeId}.${paramId}.`);
  }

  // Semitones / Octaves / Cents
  if (value.semitones !== undefined) {
    if (
      (typeId === 'WavetableVCO' && paramId === 'coarse') ||
      (typeId === 'MatrixSeq16x4' && paramId === 'transpose') ||
      (typeId === 'OneshotSampler' && paramId === 'pitch')
    ) {
      return linNorm(value.semitones, -24, 24, 'semitones', paramId);
    }
    throw new Error(`Unit "semitones" is not supported on ${typeId}.${paramId}.`);
  }
  if (value.octaves !== undefined) {
    if (typeId === 'CVQuantizer' && paramId === 'octave') {
      return linNorm(value.octaves, -3, 3, 'octaves', paramId);
    }
    if (
      (typeId === 'OneshotSampler' && paramId === 'pitch') ||
      (typeId === 'WavetableVCO' && paramId === 'coarse') ||
      (typeId === 'MatrixSeq16x4' && paramId === 'transpose')
    ) {
      return linNorm(value.octaves, -2, 2, 'octaves', paramId);
    }
    throw new Error(`Unit "octaves" is not supported on ${typeId}.${paramId}.`);
  }
  if (value.cents !== undefined) {
    if (typeId === 'WavetableVCO' && paramId === 'fine') {
      return linNorm(value.cents, -100, 100, 'cents', paramId);
    }
    throw new Error(`Unit "cents" is not supported on ${typeId}.${paramId}.`);
  }

  // Steps / Divisor
  if (value.steps !== undefined) {
    if (typeId === 'StepEuclideanSeq' && paramId === 'steps') return linNorm(value.steps, 1, 16, 'steps', paramId);
    if (typeId === 'StepEuclideanSeq' && paramId === 'pulses') return linNorm(value.steps, 0, 16, 'pulses', paramId);
    if (typeId === 'StepEuclideanSeq' && paramId === 'rotate') return linNorm(value.steps, 0, 15, 'rotate', paramId);
    if (typeId === 'MasterClockDivider' && paramId === 'euclid_k') return linNorm(value.steps, 1, 16, 'euclid_k', paramId);
    throw new Error(`Unit "steps" is not supported on ${typeId}.${paramId}.`);
  }
  if (value.divisor !== undefined) {
    if (typeId === 'MasterClockDivider' && paramId === 'div_a') return linNorm(value.divisor, 1, 16, 'divisor', paramId);
    throw new Error(`Unit "divisor" is not supported on ${typeId}.${paramId}.`);
  }

  // Degrees
  if (value.degrees !== undefined) {
    if (typeId === 'WavetableVCLFO' && paramId === 'phase') return linNorm(value.degrees, 0, 360, 'degrees', paramId);
    throw new Error(`Unit "degrees" is not supported on ${typeId}.${paramId}.`);
  }

  // Percent
  if (value.percent !== undefined) {
    const pct = value.percent;
    if (typeId === 'MasterClockDivider' && paramId === 'swing') return linNorm(pct, 0, 45, '%', paramId);
    if (typeId === 'MatrixSeq16x4' && paramId === 'swing') return linNorm(pct, 0, 40, '%', paramId);
    if (typeId === 'StepEuclideanSeq' && paramId === 'gate_len') return linNorm(pct, 5, 95, '%', paramId);
    if (typeId === 'MatrixSeq16x4' && paramId === 'gate_len') return linNorm(pct, 10, 90, '%', paramId);
    if (typeId === 'MultiModeLadderFilter' && paramId === 'res') return linNorm(pct, 0, 105, '%', paramId);
    if (typeId === 'MultiModeLadderFilter' && paramId === 'env_amt') return linNorm(pct, -100, 100, '%', paramId);
    if (typeId === 'MatrixMixer' && paramId === 'cross_tilt') return linNorm(pct, -100, 100, '%', paramId);
    if (typeId === 'OneshotSampler' && paramId === 'start') return linNorm(pct, 0, 90, '%', paramId);
    if (typeId === 'OneshotSampler' && paramId === 'decay') return linNorm(pct, 5, 100, '%', paramId);
    if (typeId === 'StereoDelayReverb' && paramId === 'feedback') return linNorm(pct, 0, 92, '%', paramId);
    if (typeId === 'PortalBus' && paramId === 'gain') return linNorm(pct, 0, 150, '%', paramId);
    if (typeId === 'SpatialPanner3D' && (paramId === 'pos_x' || paramId === 'pos_y' || paramId === 'pos_z')) {
      return linNorm(pct, -100, 100, '%', paramId);
    }
    return linNorm(pct, 0, 100, '%', paramId);
  }

  throw new Error(`No recognized unit key provided for ${typeId}.${paramId}.`);
}

export function formatParamValue(typeId: string, paramId: string, norm: number): string {
  const desc = getModuleDescriptor(typeId);
  const param = desc?.params.find((p) => p.id === paramId);
  if (!param) return norm.toFixed(2);
  if (param.formatValue) return param.formatValue(norm);
  if (param.stateLabels && param.stateLabels.length > 0) {
    const idx = Math.round(clamp01(norm) * (param.stateLabels.length - 1));
    return param.stateLabels[idx] ?? param.stateLabels[0]!;
  }
  return `${Math.round(clamp01(norm) * 100)}%`;
}

export function getDefaultParamsForModule(desc: ModuleDescriptor): Record<string, number> {
  const params: Record<string, number> = {};
  for (const p of desc.params) {
    params[p.id] = p.defaultNorm;
  }
  return params;
}

export function describeParamUnits(typeId: string, param: ModuleParamDescriptor): string {
  if (param.stateLabels && param.stateLabels.length > 0) {
    return `enum(${param.stateLabels.join('|')})`;
  }
  if (typeId === 'MasterClockDivider' && param.id === 'bpm') return 'bpm[40..220]';
  if (typeId === 'MasterClockDivider' && param.id === 'div_a') return 'divisor[1..16]';
  if (typeId === 'MasterClockDivider' && param.id === 'euclid_k') return 'steps[1..16]';
  if (typeId === 'CVQuantizer' && param.id === 'root') return 'note(C..B)';
  if (typeId === 'CVQuantizer' && param.id === 'octave') return 'octaves[-3..3]';
  if (typeId === 'WavetableVCO' && param.id === 'coarse') return 'semitones[-24..24]';
  if (typeId === 'WavetableVCO' && param.id === 'fine') return 'cents[-100..100]';
  if (typeId === 'MultiModeLadderFilter' && param.id === 'cutoff') return 'hz[20..18000]';
  if (typeId === 'EnvelopeADSR' && param.id === 'attack') return 'ms[2..2000]';
  if (typeId === 'EnvelopeADSR' && param.id === 'decay') return 'ms[10..3000]';
  if (typeId === 'EnvelopeADSR' && param.id === 'release') return 'ms[10..4000]';
  if (typeId === 'WavetableVCLFO' && param.id === 'rate') return 'hz[0.05..40]';
  if (typeId === 'WavetableVCLFO' && param.id === 'phase') return 'degrees[0..360]';
  if (typeId === 'NoiseSampleHold' && (param.id === 'slew_rise' || param.id === 'slew_fall')) return 'ms[1..2000]';
  if (typeId === 'MatrixMixer' && /^row[1-4]_mix$/.test(param.id)) return 'db[-60..0] | percent[0..100]';
  if (typeId === 'OneshotSampler' && param.id === 'pitch') return 'octaves[-2..2] | semitones[-24..24]';
  if (typeId === 'OneshotSampler' && param.id === 'bank') return 'enum(KICK|SNARE|HAT|CHORD)';
  if (typeId === 'StereoDelayReverb' && param.id === 'delay_time') return 'ms[20..1170]';
  if (typeId === 'SpatialPercPads' && param.id === 'tune') return 'hz[40..320]';
  if (typeId === 'MonitorSpeaker3D' && param.id === 'bass') return 'db[-6..6]';
  if (typeId === 'MatrixSeq16x4' && param.id === 'transpose') return 'semitones[-24..24]';
  return 'percent[0..100] | norm[0..1]';
}
