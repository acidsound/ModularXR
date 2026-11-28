import type { MxrScene, MxrSnapshot } from './index.js';
import { STUDIO_PALETTE_5, XR_ERGONOMICS_SPEC } from './palette.js';

function makeWave1Snapshot(name: string, overrides: Record<string, number>): MxrSnapshot {
  return {
    name,
    params: {
      'clk_1.bpm': 0.4667,
      'clk_1.swing': 0.18,
      'clk_1.div_a': 0.2,
      'clk_1.euclid_k': 0.34,
      'clk_1.run': 1.0,
      'clk_1.reset': 0.0,
      'vco_1.coarse': 0.5,
      'vco_1.fine': 0.5,
      'vco_1.morph': 0.66,
      'vco_1.fm_depth': 0.22,
      'vco_1.fm_mode': 1.0,
      'vco_1.sub_oct': 0.5,
      'vcf_1.cutoff': 0.56,
      'vcf_1.res': 0.38,
      'vcf_1.drive': 0.28,
      'vcf_1.env_amt': 0.82,
      'vcf_1.mode': 0.0,
      'env_1.attack': 0.16,
      'env_1.decay': 0.48,
      'env_1.sustain': 0.38,
      'env_1.release': 0.42,
      'env_1.loop_mode': 0.0,
      'vca_1.gain_a': 0.82,
      'vca_1.gain_b': 0.45,
      'vca_1.curve': 0.65,
      'vca_1.ring_mode': 0.0,
      'vca_1.mute': 0.0,
      ...overrides
    }
  };
}

export function createDefaultWave1Scene(): MxrScene {
  return {
    schemaVersion: '1.0.0',
    title: 'Wave 1 Euclidean Mono Voice',
    bpm: 124,
    prngSeed: 1337,
    xrScale: 1.75,
    masterOutput: {
      nodeId: 'vca_1',
      portL: 'mix_out',
      portR: 'mix_out'
    },
    modules: [
      {
        id: 'clk_1',
        typeId: 'MasterClockDivider',
        panelFinish: 'matte_black',
        accentColor: STUDIO_PALETTE_5[2].hex,
        position: [-0.42, 0.18, 0.0],
        params: { bpm: 0.4667, swing: 0.18, div_a: 0.2, euclid_k: 0.34, run: 1.0, reset: 0.0 }
      },
      {
        id: 'vco_1',
        typeId: 'WavetableVCO',
        panelFinish: 'satin_silver',
        accentColor: STUDIO_PALETTE_5[0].hex,
        position: [-0.21, 0.18, 0.0],
        params: { coarse: 0.5, fine: 0.5, morph: 0.66, fm_depth: 0.22, fm_mode: 1.0, sub_oct: 0.5 }
      },
      {
        id: 'vcf_1',
        typeId: 'MultiModeLadderFilter',
        panelFinish: 'matte_black',
        accentColor: STUDIO_PALETTE_5[1].hex,
        position: [0.02, 0.18, 0.0],
        params: { cutoff: 0.56, res: 0.38, drive: 0.28, env_amt: 0.82, mode: 0.0 }
      },
      {
        id: 'env_1',
        typeId: 'EnvelopeADSR',
        panelFinish: 'satin_silver',
        accentColor: STUDIO_PALETTE_5[3].hex,
        position: [0.23, 0.18, 0.0],
        params: { attack: 0.16, decay: 0.48, sustain: 0.38, release: 0.42, loop_mode: 0.0 }
      },
      {
        id: 'vca_1',
        typeId: 'DualVCA',
        panelFinish: 'satin_silver',
        accentColor: STUDIO_PALETTE_5[4].hex,
        position: [0.42, 0.18, 0.0],
        params: { gain_a: 0.82, gain_b: 0.45, curve: 0.65, ring_mode: 0.0, mute: 0.0 }
      }
    ],
    cables: [
      { id: 'c_pitch', fromNode: 'clk_1', fromPort: 'pitch_cv', toNode: 'vco_1', toPort: 'voct_in', polyChannels: 1, color: STUDIO_PALETTE_5[2].hex },
      { id: 'c_gate', fromNode: 'clk_1', fromPort: 'euclid_out', toNode: 'env_1', toPort: 'gate_in', polyChannels: 1, color: STUDIO_PALETTE_5[3].hex },
      { id: 'c_vco_vcf', fromNode: 'vco_1', fromPort: 'out', toNode: 'vcf_1', toPort: 'in', polyChannels: 1, color: STUDIO_PALETTE_5[0].hex },
      { id: 'c_sub_vca', fromNode: 'vco_1', fromPort: 'sub_out', toNode: 'vca_1', toPort: 'in_b', polyChannels: 1, color: STUDIO_PALETTE_5[4].hex },
      { id: 'c_env_vcf', fromNode: 'env_1', fromPort: 'env_out', toNode: 'vcf_1', toPort: 'env_cv', polyChannels: 1, color: STUDIO_PALETTE_5[3].hex },
      { id: 'c_vcf_vca', fromNode: 'vcf_1', fromPort: 'out', toNode: 'vca_1', toPort: 'in_a', polyChannels: 1, color: STUDIO_PALETTE_5[1].hex },
      { id: 'c_env_vca', fromNode: 'env_1', fromPort: 'env_out', toNode: 'vca_1', toPort: 'cv_a', polyChannels: 1, color: STUDIO_PALETTE_5[3].hex }
    ],
    snapshots: [
      makeWave1Snapshot('SUB BASS', { 'vco_1.morph': 0.18, 'vcf_1.cutoff': 0.34, 'vcf_1.res': 0.25, 'env_1.decay': 0.38 }),
      makeWave1Snapshot('ACID LINE', { 'vco_1.morph': 0.68, 'vcf_1.cutoff': 0.48, 'vcf_1.res': 0.72, 'vcf_1.drive': 0.58, 'env_1.decay': 0.3 }),
      makeWave1Snapshot('BRIGHT LEAD', { 'vco_1.coarse': 0.75, 'vco_1.morph': 0.85, 'vcf_1.cutoff': 0.84, 'vcf_1.res': 0.32 }),
      makeWave1Snapshot('PLUCK', { 'vco_1.morph': 0.52, 'vcf_1.cutoff': 0.62, 'env_1.decay': 0.22, 'env_1.sustain': 0.12 }),
      makeWave1Snapshot('FM BELL', { 'vco_1.coarse': 0.62, 'vco_1.fm_depth': 0.78, 'vcf_1.cutoff': 0.78, 'env_1.release': 0.62 }),
      makeWave1Snapshot('DARK DRONE', { 'vco_1.morph': 0.35, 'vcf_1.cutoff': 0.28, 'vcf_1.res': 0.55, 'env_1.sustain': 0.88 }),
      makeWave1Snapshot('PULSE GATE', { 'clk_1.euclid_k': 0.55, 'vco_1.morph': 0.94, 'vcf_1.cutoff': 0.68, 'vcf_1.res': 0.64 }),
      makeWave1Snapshot('SCREAM', { 'vco_1.morph': 0.9, 'vco_1.fm_depth': 0.85, 'vcf_1.cutoff': 0.92, 'vcf_1.res': 0.86, 'vcf_1.drive': 0.9 })
    ],
    playerMacros: [
      { id: 'm_cutoff', label: 'CUTOFF', nodeId: 'vcf_1', paramId: 'cutoff', color: STUDIO_PALETTE_5[1].hex },
      { id: 'm_res', label: 'RES', nodeId: 'vcf_1', paramId: 'res', color: STUDIO_PALETTE_5[2].hex },
      { id: 'm_morph', label: 'MORPH', nodeId: 'vco_1', paramId: 'morph', color: STUDIO_PALETTE_5[0].hex },
      { id: 'm_decay', label: 'DECAY', nodeId: 'env_1', paramId: 'decay', color: STUDIO_PALETTE_5[3].hex }
    ]
  };
}

const xrHpM = XR_ERGONOMICS_SPEC.xrHpWidthMm / 1000;

export function createDefaultStudioStageScene(): MxrScene {
  const defaultGrooveCells: number[][] = [
    [2, 0, 0, 0, 1, 0, 0, 0, 2, 0, 0, 0, 1, 0, 1, 0], // Row 0: Kick (4-on-floor + ghost)
    [0, 0, 0, 0, 2, 0, 0, 1, 0, 0, 0, 0, 2, 0, 0, 1], // Row 1: Snare
    [1, 0, 2, 1, 1, 0, 2, 0, 1, 1, 2, 0, 1, 0, 2, 1], // Row 2: Crisp Hi-Hat
    [2, 0, 1, 1, 0, 1, 2, 0, 1, 0, 1, 1, 0, 2, 1, 0]  // Row 3: F-Minor Bassline
  ];

  return {
    schemaVersion: '1.0.0',
    title: 'ModularXR Standing Studio Stage',
    bpm: 122,
    prngSeed: 2026,
    xrScale: 1.75,
    masterOutput: {
      nodeId: 'spk_r',
      portL: 'out_l',
      portR: 'out_r'
    },
    racks: [
      {
        id: 'rack_groove',
        title: 'GROOVE & RHYTHM 7U',
        hpWidth: 120,
        position: [0.0, 1.16, -0.34],
        rotation: [-0.42, 0.0, 0.0]
      },
      {
        id: 'rack_synth',
        title: 'VOICE & FX 7U',
        hpWidth: 154,
        position: [0.0, 1.44, -0.44],
        rotation: [-0.10, 0.0, 0.0]
      }
    ],
    modules: [
      // Lower Console Standing Deck (y = 1.16m, bottom edge ~1.04m >= 1.00m floor clearance)
      {
        id: 'clk_1',
        typeId: 'MasterClockDivider',
        panelFinish: 'matte_black',
        accentColor: STUDIO_PALETTE_5[2].hex,
        rackId: 'rack_groove',
        slotX: -0.4717,
        position: [-0.4717, 1.16, -0.34],
        params: { bpm: 0.4556, swing: 0.14, div_a: 0.2, euclid_k: 0.34, run: 1.0, reset: 0.0 }
      },
      {
        id: 'seq_1',
        typeId: 'MatrixSeq16x4',
        panelFinish: 'matte_black',
        accentColor: STUDIO_PALETTE_5[0].hex,
        rackId: 'rack_groove',
        slotX: -0.2492,
        position: [-0.2492, 1.16, -0.34],
        params: { swing: 0.12, gate_len: 0.48, transpose: 0.5, accent: 0.78, run: 1.0, preset: 0.0 },
        seqCells: defaultGrooveCells
      },
      {
        id: 'kick_1',
        typeId: 'OneshotSampler',
        panelFinish: 'satin_silver',
        accentColor: STUDIO_PALETTE_5[1].hex,
        rackId: 'rack_groove',
        slotX: -0.0178,
        position: [-0.0178, 1.16, -0.34],
        params: { pitch: 0.48, start: 0.0, decay: 0.76, drive: 0.42, bank: 0.0, reverse: 0.0 }
      },
      {
        id: 'snare_1',
        typeId: 'OneshotSampler',
        panelFinish: 'matte_black',
        accentColor: STUDIO_PALETTE_5[2].hex,
        rackId: 'rack_groove',
        slotX: 0.1246,
        position: [0.1246, 1.16, -0.34],
        params: { pitch: 0.52, start: 0.0, decay: 0.58, drive: 0.32, bank: 0.34, reverse: 0.0 }
      },
      {
        id: 'hat_1',
        typeId: 'OneshotSampler',
        panelFinish: 'satin_silver',
        accentColor: STUDIO_PALETTE_5[4].hex,
        rackId: 'rack_groove',
        slotX: 0.267,
        position: [0.267, 1.16, -0.34],
        params: { pitch: 0.56, start: 0.0, decay: 0.38, drive: 0.18, bank: 0.67, reverse: 0.0 }
      },

      // Upper Standing Deck (y = 1.44m, chest/eye ergonomic height)
      {
        id: 'qtz_1',
        typeId: 'CVQuantizer',
        panelFinish: 'matte_black',
        accentColor: STUDIO_PALETTE_5[4].hex,
        rackId: 'rack_synth',
        slotX: -68 * xrHpM,
        position: [-68 * xrHpM, 1.44, -0.44],
        params: { scale: 0.2, root: 0.4545, octave: 0.5, bypass: 0.0 }
      },
      {
        id: 'vco_1',
        typeId: 'WavetableVCO',
        panelFinish: 'satin_silver',
        accentColor: STUDIO_PALETTE_5[0].hex,
        rackId: 'rack_synth',
        slotX: -52 * xrHpM,
        position: [-52 * xrHpM, 1.44, -0.44],
        params: { coarse: 0.5, fine: 0.5, morph: 0.58, fm_depth: 0.18, fm_mode: 1.0, sub_oct: 0.5 }
      },
      {
        id: 'vcf_1',
        typeId: 'MultiModeLadderFilter',
        panelFinish: 'matte_black',
        accentColor: STUDIO_PALETTE_5[1].hex,
        rackId: 'rack_synth',
        slotX: -34 * xrHpM,
        position: [-34 * xrHpM, 1.44, -0.44],
        params: { cutoff: 0.52, res: 0.42, drive: 0.28, env_amt: 0.84, mode: 0.0 }
      },
      {
        id: 'env_1',
        typeId: 'EnvelopeADSR',
        panelFinish: 'satin_silver',
        accentColor: STUDIO_PALETTE_5[3].hex,
        rackId: 'rack_synth',
        slotX: -12 * xrHpM,
        position: [-12 * xrHpM, 1.44, -0.44],
        params: { attack: 0.08, decay: 0.42, sustain: 0.28, release: 0.36, loop_mode: 0.0 }
      },
      {
        id: 'mix_1',
        typeId: 'MatrixMixer',
        panelFinish: 'matte_black',
        accentColor: STUDIO_PALETTE_5[4].hex,
        rackId: 'rack_synth',
        slotX: 21 * xrHpM,
        position: [21 * xrHpM, 1.44, -0.44],
        params: { bipolar_mode: 1.0, row1_mix: 0.94, row2_mix: 0.84, row3_mix: 0.78, row4_mix: 0.88, cross_tilt: 0.9 }
      },
      {
        id: 'vca_1',
        typeId: 'DualVCA',
        panelFinish: 'satin_silver',
        accentColor: STUDIO_PALETTE_5[0].hex,
        rackId: 'rack_synth',
        slotX: 48 * xrHpM,
        position: [48 * xrHpM, 1.44, -0.44],
        params: { gain_a: 0.85, gain_b: 0.52, curve: 0.65, ring_mode: 0.0, mute: 0.0 }
      },
      {
        id: 'fx_1',
        typeId: 'StereoDelayReverb',
        panelFinish: 'matte_black',
        accentColor: STUDIO_PALETTE_5[2].hex,
        rackId: 'rack_synth',
        slotX: 66 * xrHpM,
        position: [66 * xrHpM, 1.44, -0.44],
        params: { delay_time: 0.32, feedback: 0.38, reverb_size: 0.52, mix: 0.28, ping_pong: 1.0, freeze: 0.0 }
      },

      // Free-standing Nearfield Studio Monitors (Spatial HRTF Stereo Output)
      {
        id: 'spk_l',
        typeId: 'MonitorSpeaker3D',
        panelFinish: 'matte_black',
        accentColor: STUDIO_PALETTE_5[0].hex,
        rackId: null,
        position: [-0.78, 1.40, -0.46],
        rotation: [0.0, 0.34, 0.0],
        params: { volume: 0.86, bass: 0.6, mute: 0.0 }
      },
      {
        id: 'spk_r',
        typeId: 'MonitorSpeaker3D',
        panelFinish: 'matte_black',
        accentColor: STUDIO_PALETTE_5[0].hex,
        rackId: null,
        position: [0.78, 1.40, -0.46],
        rotation: [0.0, -0.34, 0.0],
        params: { volume: 0.86, bass: 0.6, mute: 0.0 }
      },

      // Floating Spatial Gesture Sculptures at standing reach
      {
        id: 'orb_1',
        typeId: 'SnapshotMorphOrb',
        panelFinish: 'satin_silver',
        accentColor: STUDIO_PALETTE_5[3].hex,
        rackId: null,
        position: [0.84, 1.22, -0.08],
        params: { orb_x: 0.25, orb_y: 0.35, orb_z: 0.15, cv_depth: 0.25, active: 0.0 }
      },
      {
        id: 'rib_1',
        typeId: 'AirRibbonTheremin',
        panelFinish: 'satin_silver',
        accentColor: STUDIO_PALETTE_5[1].hex,
        rackId: null,
        position: [-0.84, 1.24, -0.08],
        params: { pos_x: 0.5, height_y: 0.4, pressure: 0.0, antenna: 0.3, quantize: 1.0, hold: 0.0 }
      }
    ],
    cables: [
      { id: 's_clk', fromNode: 'clk_1', fromPort: 'clk_1x', toNode: 'seq_1', toPort: 'clk_in', polyChannels: 1, color: STUDIO_PALETTE_5[2].hex },
      { id: 's_kick', fromNode: 'seq_1', fromPort: 'row1_trig', toNode: 'kick_1', toPort: 'trig_in', polyChannels: 1, color: STUDIO_PALETTE_5[1].hex },
      { id: 's_snare', fromNode: 'seq_1', fromPort: 'row2_trig', toNode: 'snare_1', toPort: 'trig_in', polyChannels: 1, color: STUDIO_PALETTE_5[2].hex },
      { id: 's_hat', fromNode: 'seq_1', fromPort: 'row3_trig', toNode: 'hat_1', toPort: 'trig_in', polyChannels: 1, color: STUDIO_PALETTE_5[4].hex },
      { id: 's_pitch', fromNode: 'seq_1', fromPort: 'row4_voct', toNode: 'qtz_1', toPort: 'voct_in', polyChannels: 1, color: STUDIO_PALETTE_5[0].hex },
      { id: 's_qtz', fromNode: 'qtz_1', fromPort: 'voct_out', toNode: 'vco_1', toPort: 'voct_in', polyChannels: 1, color: STUDIO_PALETTE_5[0].hex },
      { id: 's_gate', fromNode: 'seq_1', fromPort: 'row4_gate', toNode: 'env_1', toPort: 'gate_in', polyChannels: 1, color: STUDIO_PALETTE_5[3].hex },
      { id: 's_vco', fromNode: 'vco_1', fromPort: 'out', toNode: 'vcf_1', toPort: 'in', polyChannels: 1, color: STUDIO_PALETTE_5[0].hex },
      { id: 's_sub', fromNode: 'vco_1', fromPort: 'sub_out', toNode: 'vca_1', toPort: 'in_b', polyChannels: 1, color: STUDIO_PALETTE_5[4].hex },
      { id: 's_env_vcf', fromNode: 'env_1', fromPort: 'env_out', toNode: 'vcf_1', toPort: 'env_cv', polyChannels: 1, color: STUDIO_PALETTE_5[3].hex },
      { id: 's_vcf_vca', fromNode: 'vcf_1', fromPort: 'out', toNode: 'vca_1', toPort: 'in_a', polyChannels: 1, color: STUDIO_PALETTE_5[1].hex },
      { id: 's_env_vcab', fromNode: 'env_1', fromPort: 'env_out', toNode: 'vca_1', toPort: 'cv_b', polyChannels: 1, color: STUDIO_PALETTE_5[3].hex },
      { id: 's_env_vcaa', fromNode: 'env_1', fromPort: 'env_out', toNode: 'vca_1', toPort: 'cv_a', polyChannels: 1, color: STUDIO_PALETTE_5[3].hex },
      { id: 's_mix_k', fromNode: 'kick_1', fromPort: 'out', toNode: 'mix_1', toPort: 'in_1', polyChannels: 1, color: STUDIO_PALETTE_5[1].hex },
      { id: 's_mix_s', fromNode: 'snare_1', fromPort: 'out', toNode: 'mix_1', toPort: 'in_2', polyChannels: 1, color: STUDIO_PALETTE_5[2].hex },
      { id: 's_mix_h', fromNode: 'hat_1', fromPort: 'out', toNode: 'mix_1', toPort: 'in_3', polyChannels: 1, color: STUDIO_PALETTE_5[4].hex },
      { id: 's_mix_b', fromNode: 'vca_1', fromPort: 'mix_out', toNode: 'mix_1', toPort: 'in_4', polyChannels: 1, color: STUDIO_PALETTE_5[0].hex },
      { id: 's_fx_l', fromNode: 'mix_1', fromPort: 'out_a', toNode: 'fx_1', toPort: 'in_l', polyChannels: 1, color: STUDIO_PALETTE_5[0].hex },
      { id: 's_fx_r', fromNode: 'mix_1', fromPort: 'out_b', toNode: 'fx_1', toPort: 'in_r', polyChannels: 1, color: STUDIO_PALETTE_5[2].hex },
      { id: 's_spkl', fromNode: 'fx_1', fromPort: 'out_l', toNode: 'spk_l', toPort: 'in_l', polyChannels: 1, color: STUDIO_PALETTE_5[0].hex },
      { id: 's_spkl_bus', fromNode: 'spk_l', fromPort: 'out_l', toNode: 'spk_r', toPort: 'in_l', polyChannels: 1, color: STUDIO_PALETTE_5[4].hex },
      { id: 's_spkr', fromNode: 'fx_1', fromPort: 'out_r', toNode: 'spk_r', toPort: 'in_r', polyChannels: 1, color: STUDIO_PALETTE_5[1].hex }
    ],
    snapshots: [
      makeWave1Snapshot('CRYSTAL ARP', { 'vco_1.morph': 0.42, 'vcf_1.cutoff': 0.56, 'vcf_1.res': 0.36, 'fx_1.mix': 0.32 }),
      makeWave1Snapshot('ACID DRIVE', { 'vco_1.morph': 0.72, 'vcf_1.cutoff': 0.44, 'vcf_1.res': 0.78, 'vcf_1.drive': 0.68 }),
      makeWave1Snapshot('SHIMMER PAD', { 'vco_1.morph': 0.25, 'vcf_1.cutoff': 0.68, 'env_1.attack': 0.48, 'fx_1.reverb_size': 0.88 }),
      makeWave1Snapshot('SUB PULSE', { 'vco_1.morph': 0.92, 'vcf_1.cutoff': 0.34, 'vcf_1.res': 0.22, 'vca_1.gain_b': 0.85 }),
      makeWave1Snapshot('FM METAL', { 'vco_1.fm_depth': 0.78, 'vcf_1.cutoff': 0.76, 'vcf_1.res': 0.62, 'fx_1.feedback': 0.66 }),
      makeWave1Snapshot('DARK DRIFT', { 'vco_1.morph': 0.18, 'vcf_1.cutoff': 0.26, 'vcf_1.res': 0.48, 'env_1.sustain': 0.82 }),
      makeWave1Snapshot('GATE STAB', { 'vcf_1.cutoff': 0.64, 'env_1.decay': 0.24, 'env_1.sustain': 0.12 }),
      makeWave1Snapshot('OVERDRIVE', { 'vco_1.morph': 0.88, 'vcf_1.cutoff': 0.9, 'vcf_1.res': 0.84, 'vcf_1.drive': 0.92 })
    ],
    playerMacros: [
      { id: 'm_cutoff', label: 'CUTOFF', nodeId: 'vcf_1', paramId: 'cutoff', color: STUDIO_PALETTE_5[1].hex },
      { id: 'm_res', label: 'RES', nodeId: 'vcf_1', paramId: 'res', color: STUDIO_PALETTE_5[2].hex },
      { id: 'm_morph', label: 'MORPH', nodeId: 'vco_1', paramId: 'morph', color: STUDIO_PALETTE_5[0].hex },
      { id: 'm_space', label: 'SPACE', nodeId: 'fx_1', paramId: 'reverb_size', color: STUDIO_PALETTE_5[3].hex }
    ]
  };
}

export function createEmptyStageScene(): MxrScene {
  return {
    schemaVersion: '1.0.0',
    title: 'Empty Studio Stage',
    bpm: 120,
    prngSeed: 1001,
    xrScale: 1.75,
    masterOutput: {
      nodeId: 'spk_r',
      portL: 'out_l',
      portR: 'out_r'
    },
    racks: [
      {
        id: 'rack_main',
        title: 'MAIN 7U CASE',
        hpWidth: 120,
        position: [0.0, 1.24, -0.36],
        rotation: [-0.24, 0.0, 0.0]
      }
    ],
    modules: [
      {
        id: 'spk_l',
        typeId: 'MonitorSpeaker3D',
        panelFinish: 'matte_black',
        accentColor: STUDIO_PALETTE_5[0].hex,
        rackId: null,
        position: [-0.78, 1.40, -0.46],
        rotation: [0.0, 0.34, 0.0],
        params: { volume: 0.86, bass: 0.55, mute: 0.0 }
      },
      {
        id: 'spk_r',
        typeId: 'MonitorSpeaker3D',
        panelFinish: 'matte_black',
        accentColor: STUDIO_PALETTE_5[0].hex,
        rackId: null,
        position: [0.78, 1.40, -0.46],
        rotation: [0.0, -0.34, 0.0],
        params: { volume: 0.86, bass: 0.55, mute: 0.0 }
      }
    ],
    cables: [],
    snapshots: Array.from({ length: 8 }, (_, i) => ({
      name: `SLOT ${i + 1}`,
      params: {}
    })),
    playerMacros: []
  };
}
