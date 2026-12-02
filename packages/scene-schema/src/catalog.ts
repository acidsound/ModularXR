import type { MxSignalHint } from '@modularxr/plugin-sdk';

export interface ModulePortDescriptor {
  id: string;
  label: string;
  direction: 'input' | 'output';
  signalHint: MxSignalHint;
}

export interface ModuleParamDescriptor {
  id: string;
  label: string;
  kind: 'dial' | 'fader' | 'led_button';
  defaultNorm: number;
  bipolar?: boolean;
  primary?: boolean;
  steps?: number;
  stateLabels?: readonly string[];
  invertLed?: boolean;
  formatValue?: (norm: number) => string;
}

export interface ModuleDescriptor {
  typeId: string;
  title: string;
  description: string;
  hp: number;
  category: 'core' | 'spatial' | 'stage';
  isSpatial: boolean;
  panelFinish: 'satin_silver' | 'matte_black';
  ports: readonly ModulePortDescriptor[];
  params: readonly ModuleParamDescriptor[];
}

export const MODULE_CATALOG: readonly ModuleDescriptor[] = [
  {
    typeId: 'MasterClockDivider',
    title: 'CLOCK / DIV',
    description: 'Master tempo generator with swing, integer clock divider, and Euclidean trigger bursts.',
    hp: 14,
    category: 'core',
    isSpatial: false,
    panelFinish: 'matte_black',
    ports: [
      { id: 'ext_clk', label: 'EXT CLK', direction: 'input', signalHint: 'gate_trigger' },
      { id: 'reset_in', label: 'RESET', direction: 'input', signalHint: 'gate_trigger' },
      { id: 'clk_1x', label: '1X CLK', direction: 'output', signalHint: 'gate_trigger' },
      { id: 'div_out', label: 'DIV OUT', direction: 'output', signalHint: 'gate_trigger' },
      { id: 'euclid_out', label: 'EUCLID', direction: 'output', signalHint: 'gate_trigger' },
      { id: 'pitch_cv', label: '1V/OCT', direction: 'output', signalHint: 'pitch_1voct' }
    ],
    params: [
      { id: 'bpm', label: 'BPM', kind: 'dial', defaultNorm: 0.4667, primary: true, formatValue: (n) => `${Math.round(40 + n * 180)} BPM` },
      { id: 'swing', label: 'SWING', kind: 'dial', defaultNorm: 0.18, formatValue: (n) => `${Math.round(n * 45)}%` },
      { id: 'div_a', label: 'DIV', kind: 'dial', defaultNorm: 0.2, formatValue: (n) => `/${1 + Math.round(n * 15)}` },
      { id: 'euclid_k', label: 'EUCLID K', kind: 'dial', defaultNorm: 0.27, formatValue: (n) => `${1 + Math.round(n * 15)}/16` },
      { id: 'run', label: 'RUN', kind: 'led_button', defaultNorm: 1.0, steps: 2, stateLabels: ['OFF', 'RUN'] },
      { id: 'reset', label: 'RESET', kind: 'led_button', defaultNorm: 0.0, steps: 2, stateLabels: ['IDLE', 'TRIG'] }
    ]
  },
  {
    typeId: 'StepEuclideanSeq',
    title: 'STEP EUCLID SEQ',
    description: '16-step rotating Euclidean pattern sequencer with quantized pitch and gate length.',
    hp: 24,
    category: 'core',
    isSpatial: false,
    panelFinish: 'satin_silver',
    ports: [
      { id: 'clk_in', label: 'CLK', direction: 'input', signalHint: 'gate_trigger' },
      { id: 'reset_in', label: 'RESET', direction: 'input', signalHint: 'gate_trigger' },
      { id: 'addr_cv', label: 'ADDR CV', direction: 'input', signalHint: 'unipolar_cv' },
      { id: 'voct_out', label: '1V/OCT', direction: 'output', signalHint: 'pitch_1voct' },
      { id: 'gate_out', label: 'GATE', direction: 'output', signalHint: 'gate_trigger' },
      { id: 'vel_out', label: 'VEL', direction: 'output', signalHint: 'unipolar_cv' },
      { id: 'step_norm', label: 'STEP', direction: 'output', signalHint: 'unipolar_cv' }
    ],
    params: [
      { id: 'steps', label: 'STEPS', kind: 'dial', defaultNorm: 1.0, formatValue: (n) => `${1 + Math.round(n * 15)} ST` },
      { id: 'pulses', label: 'PULSES', kind: 'dial', defaultNorm: 0.3, primary: true, formatValue: (n) => `${Math.round(n * 16)} PLS` },
      { id: 'rotate', label: 'ROTATE', kind: 'dial', defaultNorm: 0.0, formatValue: (n) => `+${Math.round(n * 15)}` },
      { id: 'gate_len', label: 'GATE LEN', kind: 'dial', defaultNorm: 0.45, formatValue: (n) => `${Math.round((0.05 + n * 0.9) * 100)}%` },
      { id: 'scale_span', label: 'RANGE', kind: 'dial', defaultNorm: 0.5, formatValue: (n) => `${(n * 2).toFixed(2)}X` },
      { id: 'run', label: 'RUN', kind: 'led_button', defaultNorm: 1.0, steps: 2, stateLabels: ['OFF', 'RUN'] },
      { id: 'euclid_mode', label: 'EUCLID', kind: 'led_button', defaultNorm: 1.0, steps: 2, stateLabels: ['LIN', 'EUCLID'] }
    ]
  },
  {
    typeId: 'MatrixSeq16x4',
    title: 'MATRIX SEQ 16X4',
    description: '16x4 drum & bass step matrix. Snap horizontally for serial 16xN or vertically for parallel sync.',
    hp: 36,
    category: 'core',
    isSpatial: false,
    panelFinish: 'matte_black',
    ports: [
      { id: 'clk_in', label: 'CLK', direction: 'input', signalHint: 'gate_trigger' },
      { id: 'reset_in', label: 'RESET', direction: 'input', signalHint: 'gate_trigger' },
      { id: 'row1_trig', label: 'KICK TRIG', direction: 'output', signalHint: 'gate_trigger' },
      { id: 'row2_trig', label: 'SNR TRIG', direction: 'output', signalHint: 'gate_trigger' },
      { id: 'row3_trig', label: 'HAT TRIG', direction: 'output', signalHint: 'gate_trigger' },
      { id: 'row4_gate', label: 'GATE', direction: 'output', signalHint: 'gate_trigger' },
      { id: 'row4_voct', label: '1V/OCT', direction: 'output', signalHint: 'pitch_1voct' },
      { id: 'playhead_step', label: 'STEP', direction: 'output', signalHint: 'visual_cv' }
    ],
    params: [
      { id: 'swing', label: 'SWING', kind: 'dial', defaultNorm: 0.12, formatValue: (n) => `${Math.round(n * 40)}%` },
      { id: 'gate_len', label: 'GATE', kind: 'dial', defaultNorm: 0.48, formatValue: (n) => `${Math.round((0.1 + n * 0.8) * 100)}%` },
      { id: 'transpose', label: 'TRANSP', kind: 'dial', defaultNorm: 0.5, bipolar: true, formatValue: (n) => `${Math.round((n - 0.5) * 48)} ST` },
      { id: 'accent', label: 'ACCENT', kind: 'dial', defaultNorm: 0.72, primary: true, formatValue: (n) => `${Math.round(n * 100)}%` },
      { id: 'run', label: 'RUN', kind: 'led_button', defaultNorm: 1.0, steps: 2, stateLabels: ['STOP', 'RUN'] },
      { id: 'preset', label: 'PAT', kind: 'led_button', defaultNorm: 0.0, steps: 4, stateLabels: ['P1', 'P2', 'P3', 'P4'] }
    ]
  },
  {
    typeId: 'CVQuantizer',
    title: 'QUANTIZER',
    description: 'Chromatic and modal 1V/oct pitch quantizer with root key, octave shift, and trigger out.',
    hp: 12,
    category: 'core',
    isSpatial: false,
    panelFinish: 'matte_black',
    ports: [
      { id: 'voct_in', label: '1V/OCT', direction: 'input', signalHint: 'pitch_1voct' },
      { id: 'transpose_cv', label: 'TRANSP', direction: 'input', signalHint: 'pitch_1voct' },
      { id: 'voct_out', label: 'Q OUT', direction: 'output', signalHint: 'pitch_1voct' },
      { id: 'trig_out', label: 'TRIG', direction: 'output', signalHint: 'gate_trigger' }
    ],
    params: [
      { id: 'scale', label: 'SCALE', kind: 'led_button', defaultNorm: 0.4, steps: 6, stateLabels: ['MAJ', 'MIN', 'PENT', 'HARM', 'WHOLE', 'CHRM'] },
      { id: 'root', label: 'ROOT', kind: 'dial', defaultNorm: 0.0, formatValue: (n) => ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'][Math.round(n * 11)] ?? 'C' },
      { id: 'octave', label: 'OCTAVE', kind: 'dial', defaultNorm: 0.5, bipolar: true, formatValue: (n) => `${Math.round((n - 0.5) * 6)} OCT` },
      { id: 'bypass', label: 'BYPASS', kind: 'led_button', defaultNorm: 0.0, steps: 2, stateLabels: ['ACTIVE', 'BYP'] }
    ]
  },
  {
    typeId: 'WavetableVCO',
    title: 'WAVETABLE VCO',
    description: 'Bandlimited wavetable oscillator with thru-zero linear FM and dedicated sub-octave output.',
    hp: 20,
    category: 'core',
    isSpatial: false,
    panelFinish: 'satin_silver',
    ports: [
      { id: 'voct_in', label: '1V/OCT', direction: 'input', signalHint: 'pitch_1voct' },
      { id: 'fm_in', label: 'FM', direction: 'input', signalHint: 'bipolar_cv' },
      { id: 'morph_cv', label: 'MORPH CV', direction: 'input', signalHint: 'bipolar_cv' },
      { id: 'sync_in', label: 'SYNC', direction: 'input', signalHint: 'gate_trigger' },
      { id: 'out', label: 'OUT', direction: 'output', signalHint: 'audio' },
      { id: 'sub_out', label: 'SUB', direction: 'output', signalHint: 'audio' }
    ],
    params: [
      { id: 'coarse', label: 'COARSE', kind: 'dial', defaultNorm: 0.5, bipolar: true, primary: true, formatValue: (n) => `${((n - 0.5) * 48).toFixed(1)} ST` },
      { id: 'fine', label: 'FINE', kind: 'dial', defaultNorm: 0.5, bipolar: true, formatValue: (n) => `${((n - 0.5) * 200).toFixed(0)} CT` },
      { id: 'morph', label: 'MORPH', kind: 'dial', defaultNorm: 0.65, primary: true, formatValue: (n) => `${Math.round(n * 100)}%` },
      { id: 'fm_depth', label: 'FM AMT', kind: 'dial', defaultNorm: 0.22, formatValue: (n) => `${Math.round(n * 100)}%` },
      { id: 'fm_mode', label: 'TZ FM', kind: 'led_button', defaultNorm: 1.0, steps: 2, stateLabels: ['EXP', 'TZ LIN'] },
      { id: 'sub_oct', label: 'SUB OCT', kind: 'led_button', defaultNorm: 0.5, steps: 3, stateLabels: ['OFF', '-1 OCT', '-2 OCT'] }
    ]
  },
  {
    typeId: 'MultiModeLadderFilter',
    title: 'LADDER VCF',
    description: '4-pole transistor ladder resonant filter with saturation drive and 4 selectable topologies.',
    hp: 16,
    category: 'core',
    isSpatial: false,
    panelFinish: 'matte_black',
    ports: [
      { id: 'in', label: 'IN', direction: 'input', signalHint: 'audio' },
      { id: 'cutoff_cv', label: '1V/OCT', direction: 'input', signalHint: 'pitch_1voct' },
      { id: 'env_cv', label: 'ENV CV', direction: 'input', signalHint: 'unipolar_cv' },
      { id: 'res_cv', label: 'RES CV', direction: 'input', signalHint: 'unipolar_cv' },
      { id: 'out', label: 'OUT', direction: 'output', signalHint: 'audio' }
    ],
    params: [
      { id: 'cutoff', label: 'CUTOFF', kind: 'dial', defaultNorm: 0.62, primary: true, formatValue: (n) => `${Math.round(20 * Math.pow(900, n))} HZ` },
      { id: 'res', label: 'RES', kind: 'dial', defaultNorm: 0.36, formatValue: (n) => `${Math.round(n * 105)}%` },
      { id: 'drive', label: 'DRIVE', kind: 'dial', defaultNorm: 0.25, formatValue: (n) => `${Math.round(n * 100)}%` },
      { id: 'env_amt', label: 'ENV AMT', kind: 'dial', defaultNorm: 0.775, bipolar: true, formatValue: (n) => `${Math.round((n - 0.5) * 200)}%` },
      { id: 'mode', label: 'MODE', kind: 'led_button', defaultNorm: 0.0, steps: 4, stateLabels: ['LP24', 'LP12', 'BP12', 'HP24'] }
    ]
  },
  {
    typeId: 'EnvelopeADSR',
    title: 'ADSR ENV',
    description: 'Exponential envelope generator with trigger, cycling LFO mode, and end-of-cycle pulse.',
    hp: 28,
    category: 'core',
    isSpatial: false,
    panelFinish: 'satin_silver',
    ports: [
      { id: 'gate_in', label: 'GATE', direction: 'input', signalHint: 'gate_trigger' },
      { id: 'retrig_in', label: 'RETRIG', direction: 'input', signalHint: 'gate_trigger' },
      { id: 'env_out', label: 'ENV OUT', direction: 'output', signalHint: 'unipolar_cv' },
      { id: 'eoc_out', label: 'EOC', direction: 'output', signalHint: 'gate_trigger' }
    ],
    params: [
      { id: 'attack', label: 'ATTACK', kind: 'fader', defaultNorm: 0.18, formatValue: (n) => `${(2 * Math.pow(1000, n)).toFixed(0)} MS` },
      { id: 'decay', label: 'DECAY', kind: 'fader', defaultNorm: 0.48, formatValue: (n) => `${(10 * Math.pow(300, n)).toFixed(0)} MS` },
      { id: 'sustain', label: 'SUSTAIN', kind: 'fader', defaultNorm: 0.42, formatValue: (n) => `${Math.round(n * 100)}%` },
      { id: 'release', label: 'RELEASE', kind: 'fader', defaultNorm: 0.45, formatValue: (n) => `${(10 * Math.pow(400, n)).toFixed(0)} MS` },
      { id: 'loop_mode', label: 'CYCLE', kind: 'led_button', defaultNorm: 0.0, steps: 3, stateLabels: ['ADSR', 'AD TRIG', 'CYCLE'] }
    ]
  },
  {
    typeId: 'DualVCA',
    title: 'DUAL VCA',
    description: 'Dual linear/exponential voltage-controlled amplifier with twin faders, summing bus, and ring mod.',
    hp: 16,
    category: 'core',
    isSpatial: false,
    panelFinish: 'satin_silver',
    ports: [
      { id: 'in_a', label: 'IN A', direction: 'input', signalHint: 'audio' },
      { id: 'cv_a', label: 'CV A', direction: 'input', signalHint: 'unipolar_cv' },
      { id: 'in_b', label: 'IN B', direction: 'input', signalHint: 'audio' },
      { id: 'cv_b', label: 'CV B', direction: 'input', signalHint: 'unipolar_cv' },
      { id: 'out_a', label: 'OUT A', direction: 'output', signalHint: 'audio' },
      { id: 'out_b', label: 'OUT B', direction: 'output', signalHint: 'audio' },
      { id: 'mix_out', label: 'MIX OUT', direction: 'output', signalHint: 'audio' }
    ],
    params: [
      { id: 'gain_a', label: 'GAIN A', kind: 'fader', defaultNorm: 0.78, formatValue: (n) => `${Math.round(n * 100)}%` },
      { id: 'gain_b', label: 'GAIN B', kind: 'fader', defaultNorm: 0.55, formatValue: (n) => `${Math.round(n * 100)}%` },
      { id: 'curve', label: 'CURVE', kind: 'dial', defaultNorm: 0.65, formatValue: (n) => `${Math.round(n * 100)}%` },
      { id: 'ring_mode', label: 'RING', kind: 'led_button', defaultNorm: 0.0, steps: 2, stateLabels: ['NORM', 'RING'] },
      { id: 'mute', label: 'MUTE', kind: 'led_button', defaultNorm: 0.0, steps: 2, stateLabels: ['ACTIVE', 'MUTE'] }
    ]
  },
  {
    typeId: 'WavetableVCLFO',
    title: 'VC LFO',
    description: 'Wide-range voltage-controlled LFO with continuous wave shaping, phase offset, and clock sync.',
    hp: 14,
    category: 'core',
    isSpatial: false,
    panelFinish: 'matte_black',
    ports: [
      { id: 'rate_cv', label: 'RATE CV', direction: 'input', signalHint: 'bipolar_cv' },
      { id: 'sync_in', label: 'SYNC', direction: 'input', signalHint: 'gate_trigger' },
      { id: 'lfo_out', label: 'OUT', direction: 'output', signalHint: 'bipolar_cv' },
      { id: 'inv_out', label: 'INV', direction: 'output', signalHint: 'bipolar_cv' }
    ],
    params: [
      { id: 'rate', label: 'RATE', kind: 'dial', defaultNorm: 0.42, primary: true, formatValue: (n) => `${(0.05 * Math.pow(800, n)).toFixed(2)} HZ` },
      { id: 'shape', label: 'SHAPE', kind: 'dial', defaultNorm: 0.25, formatValue: (n) => `${Math.round(n * 100)}%` },
      { id: 'phase', label: 'PHASE', kind: 'dial', defaultNorm: 0.0, formatValue: (n) => `${Math.round(n * 360)} DEG` },
      { id: 'bipolar', label: 'BIPOLAR', kind: 'led_button', defaultNorm: 1.0, steps: 2, stateLabels: ['UNI', 'BI'] },
      { id: 'sync_mode', label: 'SYNC', kind: 'led_button', defaultNorm: 0.0, steps: 2, stateLabels: ['FREE', 'SYNC'] }
    ]
  },
  {
    typeId: 'NoiseSampleHold',
    title: 'NOISE / S&H',
    description: 'White/pink/brown noise generator, clocked Sample & Hold, and dual-slope slew limiter.',
    hp: 12,
    category: 'core',
    isSpatial: false,
    panelFinish: 'satin_silver',
    ports: [
      { id: 'sig_in', label: 'IN', direction: 'input', signalHint: 'bipolar_cv' },
      { id: 'trig_in', label: 'TRIG', direction: 'input', signalHint: 'gate_trigger' },
      { id: 'slew_in', label: 'SLEW IN', direction: 'input', signalHint: 'bipolar_cv' },
      { id: 'noise_out', label: 'NOISE', direction: 'output', signalHint: 'audio' },
      { id: 'sh_out', label: 'S&H', direction: 'output', signalHint: 'bipolar_cv' },
      { id: 'slew_out', label: 'SLEW', direction: 'output', signalHint: 'bipolar_cv' }
    ],
    params: [
      { id: 'slew_rise', label: 'RISE', kind: 'dial', defaultNorm: 0.25, formatValue: (n) => `${(Math.pow(2000, n)).toFixed(0)} MS` },
      { id: 'slew_fall', label: 'FALL', kind: 'dial', defaultNorm: 0.25, formatValue: (n) => `${(Math.pow(2000, n)).toFixed(0)} MS` },
      { id: 'level', label: 'LEVEL', kind: 'dial', defaultNorm: 0.8, formatValue: (n) => `${Math.round(n * 100)}%` },
      { id: 'noise_color', label: 'COLOR', kind: 'led_button', defaultNorm: 0.0, steps: 3, stateLabels: ['WHITE', 'PINK', 'BROWN'] }
    ]
  },
  {
    typeId: 'MatrixMixer',
    title: 'MATRIX MIXER',
    description: '4x4 DC-coupled audio & CV summing matrix with cross-bus tilt and soft saturation.',
    hp: 38,
    category: 'core',
    isSpatial: false,
    panelFinish: 'matte_black',
    ports: [
      { id: 'in_1', label: 'IN 1', direction: 'input', signalHint: 'audio' },
      { id: 'in_2', label: 'IN 2', direction: 'input', signalHint: 'audio' },
      { id: 'in_3', label: 'IN 3', direction: 'input', signalHint: 'bipolar_cv' },
      { id: 'in_4', label: 'IN 4', direction: 'input', signalHint: 'bipolar_cv' },
      { id: 'out_a', label: 'OUT A', direction: 'output', signalHint: 'audio' },
      { id: 'out_b', label: 'OUT B', direction: 'output', signalHint: 'audio' },
      { id: 'out_c', label: 'OUT C', direction: 'output', signalHint: 'bipolar_cv' },
      { id: 'out_d', label: 'OUT D', direction: 'output', signalHint: 'bipolar_cv' }
    ],
    params: [
      { id: 'row1_mix', label: 'ROW A', kind: 'fader', defaultNorm: 0.78, formatValue: (n) => (n <= 0.001 ? '-∞ dB' : `${(20 * Math.log10(n)).toFixed(1)} dB`) },
      { id: 'row2_mix', label: 'ROW B', kind: 'fader', defaultNorm: 0.65, formatValue: (n) => (n <= 0.001 ? '-∞ dB' : `${(20 * Math.log10(n)).toFixed(1)} dB`) },
      { id: 'row3_mix', label: 'ROW C', kind: 'fader', defaultNorm: 0.6, formatValue: (n) => (n <= 0.001 ? '-∞ dB' : `${(20 * Math.log10(n)).toFixed(1)} dB`) },
      { id: 'row4_mix', label: 'ROW D', kind: 'fader', defaultNorm: 0.6, formatValue: (n) => (n <= 0.001 ? '-∞ dB' : `${(20 * Math.log10(n)).toFixed(1)} dB`) },
      { id: 'cross_tilt', label: 'CROSS', kind: 'dial', defaultNorm: 0.5, bipolar: true, primary: true, formatValue: (n) => `${Math.round((n - 0.5) * 200)}%` },
      { id: 'bipolar_mode', label: 'BIPOLAR', kind: 'led_button', defaultNorm: 0.0, steps: 2, stateLabels: ['UNI', 'BI'] },
      { id: 'mute_1', label: 'M1', kind: 'led_button', defaultNorm: 0.0, steps: 2, stateLabels: ['ON', 'MUTE'], invertLed: true },
      { id: 'mute_2', label: 'M2', kind: 'led_button', defaultNorm: 0.0, steps: 2, stateLabels: ['ON', 'MUTE'], invertLed: true },
      { id: 'mute_3', label: 'M3', kind: 'led_button', defaultNorm: 0.0, steps: 2, stateLabels: ['ON', 'MUTE'], invertLed: true },
      { id: 'mute_4', label: 'M4', kind: 'led_button', defaultNorm: 0.0, steps: 2, stateLabels: ['ON', 'MUTE'], invertLed: true }
    ]
  },
  {
    typeId: 'OneshotSampler',
    title: 'SAMPLER',
    description: 'Multi-slot one-shot & Strudel sample bank (Kick, Snare, Hat, Chord or pack :0..:N variants) with VAR CV.',
    hp: 16,
    category: 'core',
    isSpatial: false,
    panelFinish: 'satin_silver',
    ports: [
      { id: 'trig_in', label: 'TRIG', direction: 'input', signalHint: 'gate_trigger' },
      { id: 'voct_in', label: '1V/OCT', direction: 'input', signalHint: 'pitch_1voct' },
      { id: 'vel_in', label: 'VEL', direction: 'input', signalHint: 'unipolar_cv' },
      { id: 'var_cv', label: 'VAR CV', direction: 'input', signalHint: 'bipolar_cv' },
      { id: 'out', label: 'OUT', direction: 'output', signalHint: 'audio' }
    ],
    params: [
      { id: 'pitch', label: 'PITCH', kind: 'dial', defaultNorm: 0.5, bipolar: true, primary: true, formatValue: (n) => `${((n - 0.5) * 4).toFixed(2)} OCT` },
      { id: 'start', label: 'START', kind: 'dial', defaultNorm: 0.0, formatValue: (n) => `${Math.round(n * 90)}%` },
      { id: 'decay', label: 'DECAY', kind: 'dial', defaultNorm: 0.72, formatValue: (n) => `${Math.round((0.05 + n * 0.95) * 100)}%` },
      { id: 'drive', label: 'DRIVE', kind: 'dial', defaultNorm: 0.25, formatValue: (n) => `${Math.round(n * 100)}%` },
      { id: 'bank', label: 'VAR', kind: 'dial', defaultNorm: 0.0, formatValue: (n) => ['KICK', 'SNARE', 'HAT', 'CHORD'][Math.round(n * 3)] ?? 'VAR' },
      { id: 'reverse', label: 'REV', kind: 'led_button', defaultNorm: 0.0, steps: 2, stateLabels: ['FWD', 'REV'] }
    ]
  },
  {
    typeId: 'StereoDelayReverb',
    title: 'DELAY / REVERB',
    description: 'Stereo ping-pong tape delay feeding an algorithmic hall reverb with freeze buffer.',
    hp: 20,
    category: 'core',
    isSpatial: false,
    panelFinish: 'matte_black',
    ports: [
      { id: 'in_l', label: 'IN L', direction: 'input', signalHint: 'audio' },
      { id: 'in_r', label: 'IN R', direction: 'input', signalHint: 'audio' },
      { id: 'time_cv', label: 'TIME CV', direction: 'input', signalHint: 'bipolar_cv' },
      { id: 'mix_cv', label: 'MIX CV', direction: 'input', signalHint: 'unipolar_cv' },
      { id: 'out_l', label: 'OUT L', direction: 'output', signalHint: 'audio' },
      { id: 'out_r', label: 'OUT R', direction: 'output', signalHint: 'audio' }
    ],
    params: [
      { id: 'delay_time', label: 'TIME', kind: 'dial', defaultNorm: 0.38, primary: true, formatValue: (n) => `${Math.round((0.02 + n * 1.15) * 1000)} MS` },
      { id: 'feedback', label: 'FDBK', kind: 'dial', defaultNorm: 0.45, formatValue: (n) => `${Math.round(n * 92)}%` },
      { id: 'reverb_size', label: 'SPACE', kind: 'dial', defaultNorm: 0.58, formatValue: (n) => `${Math.round(n * 100)}%` },
      { id: 'mix', label: 'MIX', kind: 'dial', defaultNorm: 0.34, formatValue: (n) => `${Math.round(n * 100)}%` },
      { id: 'ping_pong', label: 'PINGPONG', kind: 'led_button', defaultNorm: 1.0, steps: 2, stateLabels: ['STEREO', 'PING'] },
      { id: 'freeze', label: 'FREEZE', kind: 'led_button', defaultNorm: 0.0, steps: 2, stateLabels: ['LIVE', 'FREEZE'] }
    ]
  },
  {
    typeId: 'AirRibbonTheremin',
    title: 'RIBBON BRIDGE',
    description: 'Free-standing spatial pitch ribbon and hover height antenna generating quantized CV & gates.',
    hp: 0,
    category: 'spatial',
    isSpatial: true,
    panelFinish: 'satin_silver',
    ports: [
      { id: 'voct_out', label: '1V/OCT', direction: 'output', signalHint: 'pitch_1voct' },
      { id: 'gate_out', label: 'GATE', direction: 'output', signalHint: 'gate_trigger' },
      { id: 'vib_out', label: 'VIB CV', direction: 'output', signalHint: 'bipolar_cv' },
      { id: 'antenna_out', label: 'ANTENNA', direction: 'output', signalHint: 'unipolar_cv' }
    ],
    params: [
      { id: 'pos_x', label: 'RIBBON X', kind: 'fader', defaultNorm: 0.5, formatValue: (n) => `${Math.round(n * 100)}%` },
      { id: 'height_y', label: 'AIR Y', kind: 'dial', defaultNorm: 0.4, formatValue: (n) => `${Math.round(n * 100)}%` },
      { id: 'pressure', label: 'TOUCH', kind: 'dial', defaultNorm: 0.0, formatValue: (n) => `${Math.round(n * 100)}%` },
      { id: 'antenna', label: 'ANTENNA', kind: 'dial', defaultNorm: 0.25, formatValue: (n) => `${Math.round(n * 100)}%` },
      { id: 'quantize', label: 'QUANT', kind: 'led_button', defaultNorm: 1.0, steps: 2, stateLabels: ['FREE', 'QUANT'] },
      { id: 'hold', label: 'HOLD', kind: 'led_button', defaultNorm: 0.0, steps: 2, stateLabels: ['MOM', 'HOLD'] }
    ]
  },
  {
    typeId: 'SnapshotMorphOrb',
    title: 'MORPH GIMBAL',
    description: '3-axis gyroscopic morph sphere interpolating smoothly across 8 stored patch snapshots.',
    hp: 0,
    category: 'spatial',
    isSpatial: true,
    panelFinish: 'satin_silver',
    ports: [
      { id: 'x_cv', label: 'X CV', direction: 'input', signalHint: 'bipolar_cv' },
      { id: 'y_cv', label: 'Y CV', direction: 'input', signalHint: 'bipolar_cv' },
      { id: 'z_cv', label: 'Z CV', direction: 'input', signalHint: 'bipolar_cv' },
      { id: 'x_out', label: 'X OUT', direction: 'output', signalHint: 'unipolar_cv' },
      { id: 'y_out', label: 'Y OUT', direction: 'output', signalHint: 'unipolar_cv' },
      { id: 'z_out', label: 'Z OUT', direction: 'output', signalHint: 'unipolar_cv' }
    ],
    params: [
      { id: 'orb_x', label: 'MORPH X', kind: 'dial', defaultNorm: 0.2, formatValue: (n) => `${Math.round(n * 100)}%` },
      { id: 'orb_y', label: 'MORPH Y', kind: 'dial', defaultNorm: 0.2, formatValue: (n) => `${Math.round(n * 100)}%` },
      { id: 'orb_z', label: 'MORPH Z', kind: 'dial', defaultNorm: 0.2, formatValue: (n) => `${Math.round(n * 100)}%` },
      { id: 'cv_depth', label: 'CV DEPTH', kind: 'dial', defaultNorm: 0.35, formatValue: (n) => `${Math.round(n * 100)}%` },
      { id: 'active', label: 'ACTIVE', kind: 'led_button', defaultNorm: 1.0, steps: 2, stateLabels: ['IDLE', 'LIVE'] }
    ]
  },
  {
    typeId: 'SpatialPercPads',
    title: 'PERC POD',
    description: 'Physical strike drum resonator pod emitting audio and velocity-sensitive trigger bursts.',
    hp: 0,
    category: 'spatial',
    isSpatial: true,
    panelFinish: 'matte_black',
    ports: [
      { id: 'trig_in', label: 'TRIG', direction: 'input', signalHint: 'gate_trigger' },
      { id: 'timbre_cv', label: 'TIMBRE', direction: 'input', signalHint: 'bipolar_cv' },
      { id: 'out', label: 'OUT', direction: 'output', signalHint: 'audio' },
      { id: 'trig_out', label: 'TRIG OUT', direction: 'output', signalHint: 'gate_trigger' },
      { id: 'vel_out', label: 'VEL CV', direction: 'output', signalHint: 'unipolar_cv' }
    ],
    params: [
      { id: 'tune', label: 'TUNE', kind: 'dial', defaultNorm: 0.45, primary: true, formatValue: (n) => `${Math.round(40 + n * 280)} HZ` },
      { id: 'decay', label: 'DECAY', kind: 'dial', defaultNorm: 0.55, formatValue: (n) => `${Math.round(n * 100)}%` },
      { id: 'tone', label: 'TONE', kind: 'dial', defaultNorm: 0.6, formatValue: (n) => `${Math.round(n * 100)}%` },
      { id: 'strike_vel', label: 'STRIKE', kind: 'led_button', defaultNorm: 0.0, steps: 2, stateLabels: ['READY', 'HIT'] },
      { id: 'pad_select', label: 'PAD', kind: 'led_button', defaultNorm: 0.0, steps: 4, stateLabels: ['PAD 1', 'PAD 2', 'PAD 3', 'PAD 4'] }
    ]
  },
  {
    typeId: 'PortalBus',
    title: 'PORTAL BUS',
    description: 'Wireless cross-rack audio/CV transceiver linking distant racks over 4 shared stage buses.',
    hp: 10,
    category: 'stage',
    isSpatial: false,
    panelFinish: 'matte_black',
    ports: [
      { id: 'in', label: 'TX IN', direction: 'input', signalHint: 'audio' },
      { id: 'out', label: 'RX OUT', direction: 'output', signalHint: 'audio' }
    ],
    params: [
      { id: 'gain', label: 'LEVEL', kind: 'dial', defaultNorm: 0.6667, formatValue: (n) => `${Math.round(n * 150)}%` },
      { id: 'channel', label: 'BUS', kind: 'led_button', defaultNorm: 0.0, steps: 4, stateLabels: ['BUS A', 'BUS B', 'BUS C', 'BUS D'] },
      { id: 'mode', label: 'TX/RX', kind: 'led_button', defaultNorm: 0.0, steps: 2, stateLabels: ['TX', 'RX'] }
    ]
  },
  {
    typeId: 'SpatialPanner3D',
    title: '3D PANNER',
    description: 'Azimuth/elevation stereo spatializer with automatic 3D orbit modulation and width control.',
    hp: 14,
    category: 'stage',
    isSpatial: false,
    panelFinish: 'satin_silver',
    ports: [
      { id: 'in', label: 'IN', direction: 'input', signalHint: 'audio' },
      { id: 'x_cv', label: 'X CV', direction: 'input', signalHint: 'bipolar_cv' },
      { id: 'y_cv', label: 'Y CV', direction: 'input', signalHint: 'bipolar_cv' },
      { id: 'z_cv', label: 'Z CV', direction: 'input', signalHint: 'bipolar_cv' },
      { id: 'out_l', label: 'OUT L', direction: 'output', signalHint: 'audio' },
      { id: 'out_r', label: 'OUT R', direction: 'output', signalHint: 'audio' }
    ],
    params: [
      { id: 'pos_x', label: 'POS X', kind: 'dial', defaultNorm: 0.5, bipolar: true, primary: true, formatValue: (n) => `${((n - 0.5) * 2).toFixed(2)}` },
      { id: 'pos_y', label: 'POS Y', kind: 'dial', defaultNorm: 0.5, bipolar: true, formatValue: (n) => `${((n - 0.5) * 2).toFixed(2)}` },
      { id: 'pos_z', label: 'POS Z', kind: 'dial', defaultNorm: 0.25, bipolar: true, formatValue: (n) => `${((n - 0.5) * 2).toFixed(2)}` },
      { id: 'spread', label: 'WIDTH', kind: 'dial', defaultNorm: 0.75, formatValue: (n) => `${Math.round(n * 100)}%` },
      { id: 'orbit_auto', label: 'ORBIT', kind: 'led_button', defaultNorm: 0.0, steps: 2, stateLabels: ['MANUAL', 'ORBIT'] }
    ]
  },
  {
    typeId: 'MonitorSpeaker3D',
    title: 'MONITOR SPEAKER 3D',
    description: 'Spatial 3D nearfield studio monitor with HRTF acoustic positioning, bass trim, and mute.',
    hp: 16,
    category: 'stage',
    isSpatial: true,
    panelFinish: 'matte_black',
    ports: [
      { id: 'in_l', label: 'IN L', direction: 'input', signalHint: 'audio' },
      { id: 'in_r', label: 'IN R', direction: 'input', signalHint: 'audio' },
      { id: 'out_l', label: 'THRU L', direction: 'output', signalHint: 'audio' },
      { id: 'out_r', label: 'THRU R', direction: 'output', signalHint: 'audio' }
    ],
    params: [
      { id: 'volume', label: 'VOLUME', kind: 'dial', defaultNorm: 0.85, primary: true, formatValue: (n) => `${Math.round(n * 100)}%` },
      { id: 'bass', label: 'BASS', kind: 'dial', defaultNorm: 0.55, bipolar: true, formatValue: (n) => `${Math.round((n - 0.5) * 12)} DB` },
      { id: 'mute', label: 'MUTE', kind: 'led_button', defaultNorm: 0.0, steps: 2, stateLabels: ['LIVE', 'MUTE'] }
    ]
  }
] as const;

export const WAVE1_MODULE_DEFS = MODULE_CATALOG;
export type Wave1ParamDescriptor = ModuleParamDescriptor;
export type Wave1ModuleDescriptor = ModuleDescriptor;

export function getModuleDescriptor(typeId: string): ModuleDescriptor | undefined {
  return MODULE_CATALOG.find((m) => m.typeId === typeId);
}
