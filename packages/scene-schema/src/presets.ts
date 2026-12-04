import { getModuleDescriptor } from './catalog.js';
import { createDefaultStudioStageScene } from './defaultScene.js';
import { STUDIO_PALETTE_5, XR_ERGONOMICS_SPEC } from './palette.js';
import type { StageSkinId } from './skins.js';
import type {
  MxrCable,
  MxrModuleNode,
  MxrPlayerMacro,
  MxrRack,
  MxrScene,
  MxrSnapshot,
  Vec3
} from './index.js';

export type PresetGroupId = 'tutorials' | 'live_sets';
export type TutorialChapterId = 'basics' | 'rhythm' | 'fx_space' | 'xr_instruments';
export type PresetCategoryId = TutorialChapterId | 'live_sets';

export interface TutorialChapterInfo {
  readonly id: TutorialChapterId;
  readonly title: string;
  readonly badge: string;
  readonly accent: string;
}

export interface ScenePresetEntry {
  readonly id: string;
  readonly number: number;
  readonly label: string;
  readonly badge: string;
  readonly group: PresetGroupId;
  readonly category: PresetCategoryId;
  readonly accent: string;
  readonly hint: string;
  readonly createScene: () => MxrScene;
}

export const TUTORIAL_CHAPTERS: readonly TutorialChapterInfo[] = [
  { id: 'basics', title: '01 · SOUND BASICS', badge: '4 LESSONS', accent: '#38E8DF' },
  { id: 'rhythm', title: '02 · RHYTHM & GROOVE', badge: '4 LESSONS', accent: '#FFA502' },
  { id: 'fx_space', title: '03 · FX & 3D SPACE', badge: '3 LESSONS', accent: '#A29BFE' },
  { id: 'xr_instruments', title: '04 · XR INSTRUMENTS', badge: '3 LESSONS', accent: '#2ED573' }
] as const;

const HP_M = XR_ERGONOMICS_SPEC.xrHpWidthMm / 1000;
const C0 = STUDIO_PALETTE_5[0].hex; // Sky Cyan
const C1 = STUDIO_PALETTE_5[1].hex; // Signal Coral
const C2 = STUDIO_PALETTE_5[2].hex; // Solar Amber
const C3 = STUDIO_PALETTE_5[3].hex; // Mint Emerald
const C4 = STUDIO_PALETTE_5[4].hex; // Slate Violet

function bpmNorm(bpm: number): number {
  return Number(Math.max(0, Math.min(1, (bpm - 40) / 180)).toFixed(4));
}

function defaultParamsFor(typeId: string, overrides?: Record<string, number>): Record<string, number> {
  const desc = getModuleDescriptor(typeId);
  const out: Record<string, number> = {};
  if (desc) {
    for (const p of desc.params) {
      out[p.id] = p.defaultNorm;
    }
  }
  if (overrides) {
    for (const [k, v] of Object.entries(overrides)) {
      out[k] = Math.max(0, Math.min(1, v));
    }
  }
  return out;
}

function rackSlotWorldPos(rack: MxrRack, slotX: number): Vec3 {
  const [rx, ry] = rack.rotation;
  const cx = Math.cos(rx);
  const sx = Math.sin(rx);
  const cy = Math.cos(ry);
  const sy = Math.sin(ry);
  const lx = slotX;
  const lz = 0.012;
  // Euler XYZ order matching PlacementSolver.rackSlotToWorldPosition (rz = 0)
  const y1 = -lz * sx;
  const z1 = lz * cx;
  const wx = lx * cy + z1 * sy;
  const wy = y1;
  const wz = -lx * sy + z1 * cy;
  return [
    Number((rack.position[0] + wx).toFixed(4)),
    Number((rack.position[1] + wy).toFixed(4)),
    Number((rack.position[2] + wz).toFixed(4))
  ];
}

interface RackModuleSpec {
  id: string;
  typeId: string;
  title?: string;
  panelFinish?: 'satin_silver' | 'matte_black';
  accentColor: string;
  params?: Record<string, number>;
  seqCells?: number[][];
  seqSerialNextId?: string | null;
  seqParallelSyncId?: string | null;
  sampleSource?: string;
}

function packRack(rack: MxrRack, specs: readonly RackModuleSpec[]): MxrModuleNode[] {
  let totalHp = 0;
  const hps = specs.map((s) => {
    const hp = Math.max(8, getModuleDescriptor(s.typeId)?.hp ?? 14);
    totalHp += hp;
    return hp;
  });
  let cursorHp = -totalHp * 0.5;
  return specs.map((spec, i) => {
    const hp = hps[i]!;
    const slotX = Number(((cursorHp + hp * 0.5) * HP_M).toFixed(4));
    cursorHp += hp;
    const desc = getModuleDescriptor(spec.typeId);
    const node: MxrModuleNode = {
      id: spec.id,
      typeId: spec.typeId,
      ...(spec.title ? { title: spec.title } : {}),
      panelFinish: spec.panelFinish ?? desc?.panelFinish ?? 'matte_black',
      accentColor: spec.accentColor,
      rackId: rack.id,
      slotX,
      position: rackSlotWorldPos(rack, slotX),
      rotation: [...rack.rotation] as Vec3,
      params: defaultParamsFor(spec.typeId, spec.params)
    };
    if (spec.seqCells) node.seqCells = spec.seqCells;
    if (spec.seqSerialNextId) node.seqSerialNextId = spec.seqSerialNextId;
    if (spec.seqParallelSyncId) node.seqParallelSyncId = spec.seqParallelSyncId;
    if (spec.sampleSource) node.sampleSource = spec.sampleSource;
    return node;
  });
}

function makeSpatialNode(
  id: string,
  typeId: string,
  position: Vec3,
  accentColor: string,
  params?: Record<string, number>,
  rotation?: Vec3,
  panelFinish?: 'satin_silver' | 'matte_black'
): MxrModuleNode {
  const desc = getModuleDescriptor(typeId);
  return {
    id,
    typeId,
    panelFinish: panelFinish ?? desc?.panelFinish ?? 'satin_silver',
    accentColor,
    rackId: null,
    position,
    ...(rotation ? { rotation } : {}),
    params: defaultParamsFor(typeId, params)
  };
}

function makeMonitors(spreadX = 0.78, posY = 1.40, posZ = -0.46): MxrModuleNode[] {
  return [
    makeSpatialNode('spk_l', 'MonitorSpeaker3D', [-spreadX, posY, posZ], C0, { volume: 0.86, bass: 0.58, mute: 0.0 }, [0, 0.34, 0], 'matte_black'),
    makeSpatialNode('spk_r', 'MonitorSpeaker3D', [spreadX, posY, posZ], C0, { volume: 0.86, bass: 0.58, mute: 0.0 }, [0, -0.34, 0], 'matte_black')
  ];
}

function cable(
  id: string,
  fromNode: string,
  fromPort: string,
  toNode: string,
  toPort: string,
  color: string,
  polyChannels = 1
): MxrCable {
  return { id, fromNode, fromPort, toNode, toPort, polyChannels, color };
}

function wireStereoToMonitors(
  prefix: string,
  fromNodeL: string,
  fromPortL: string,
  fromNodeR: string,
  fromPortR: string
): MxrCable[] {
  return [
    cable(`${prefix}_spkl`, fromNodeL, fromPortL, 'spk_l', 'in_l', C0),
    cable(`${prefix}_spkl_thru`, 'spk_l', 'out_l', 'spk_r', 'in_l', C4),
    cable(`${prefix}_spkr`, fromNodeR, fromPortR, 'spk_r', 'in_r', C1)
  ];
}

function buildSnapshots(
  base: Record<string, number>,
  corners: ReadonlyArray<{ name: string; overrides?: Record<string, number> }>
): MxrSnapshot[] {
  const out: MxrSnapshot[] = [];
  for (let i = 0; i < 8; i++) {
    const spec = corners[i];
    out.push({
      name: spec?.name ?? `SLOT ${i + 1}`,
      params: { ...base, ...(spec?.overrides ?? {}) }
    });
  }
  return out;
}

function makeSceneBase(opts: {
  title: string;
  bpm: number;
  prngSeed: number;
  stageSkinId?: StageSkinId;
  racks: MxrRack[];
  modules: MxrModuleNode[];
  cables: MxrCable[];
  snapshots: MxrSnapshot[];
  playerMacros: MxrPlayerMacro[];
}): MxrScene {
  return {
    schemaVersion: '1.0.0',
    title: opts.title,
    bpm: opts.bpm,
    prngSeed: opts.prngSeed,
    xrScale: 1.75,
    ...(opts.stageSkinId ? { stageSkinId: opts.stageSkinId } : {}),
    masterOutput: { nodeId: 'spk_r', portL: 'out_l', portR: 'out_r' },
    racks: opts.racks,
    modules: opts.modules,
    cables: opts.cables,
    snapshots: opts.snapshots,
    playerMacros: opts.playerMacros
  };
}

// =============================================================================
// CHAPTER 01 · SOUND BASICS (Lessons 01–04)
// =============================================================================

function createLesson01VcoDrone(): MxrScene {
  const rack: MxrRack = {
    id: 'rack_main',
    title: '01 · SOUND BASICS',
    hpWidth: 64,
    position: [0.0, 1.28, -0.38],
    rotation: [-0.18, 0.0, 0.0]
  };
  const modules = [
    ...packRack(rack, [
      { id: 'vco_1', typeId: 'WavetableVCO', accentColor: C0, params: { coarse: 0.3542, fine: 0.5, morph: 0.42, fm_depth: 0.0, sub_oct: 0.5 } },
      { id: 'vca_1', typeId: 'DualVCA', accentColor: C3, params: { gain_a: 0.68, gain_b: 0.48, curve: 0.5, ring_mode: 0.0, mute: 0.0 } }
    ]),
    ...makeMonitors(0.68, 1.36, -0.44)
  ];
  const cables: MxrCable[] = [
    cable('l01_vco_a', 'vco_1', 'out', 'vca_1', 'in_a', C0),
    cable('l01_sub_b', 'vco_1', 'sub_out', 'vca_1', 'in_b', C4),
    ...wireStereoToMonitors('l01', 'vca_1', 'mix_out', 'vca_1', 'mix_out')
  ];
  const base = { 'vco_1.coarse': 0.3542, 'vco_1.morph': 0.42, 'vca_1.gain_a': 0.68, 'vca_1.gain_b': 0.48 };
  return makeSceneBase({
    title: '01 Pure VCO Drone',
    bpm: 120,
    prngSeed: 101,
    stageSkinId: 'studio_metal',
    racks: [rack],
    modules,
    cables,
    snapshots: buildSnapshots(base, [
      { name: 'WARM TRI' },
      { name: 'PURE SINE', overrides: { 'vco_1.morph': 0.04, 'vca_1.gain_b': 0.2 } },
      { name: 'BRIGHT SAW', overrides: { 'vco_1.morph': 0.68, 'vca_1.gain_a': 0.72 } },
      { name: 'HOLLOW PULSE', overrides: { 'vco_1.morph': 0.96, 'vca_1.gain_b': 0.62 } },
      { name: 'SUB HEAVY', overrides: { 'vco_1.coarse': 0.25, 'vca_1.gain_a': 0.45, 'vca_1.gain_b': 0.85 } },
      { name: 'FIFTH UP', overrides: { 'vco_1.coarse': 0.5, 'vco_1.morph': 0.55 } },
      { name: 'OCTAVE LEAD', overrides: { 'vco_1.coarse': 0.6042, 'vco_1.morph': 0.78 } },
      { name: 'WIDE BUZZ', overrides: { 'vco_1.morph': 0.88, 'vca_1.gain_a': 0.82, 'vca_1.gain_b': 0.74 } }
    ]),
    playerMacros: [
      { id: 'm_morph', label: 'MORPH', nodeId: 'vco_1', paramId: 'morph', color: C0 },
      { id: 'm_coarse', label: 'PITCH', nodeId: 'vco_1', paramId: 'coarse', color: C2 },
      { id: 'm_main', label: 'MAIN', nodeId: 'vca_1', paramId: 'gain_a', color: C3 },
      { id: 'm_sub', label: 'SUB', nodeId: 'vca_1', paramId: 'gain_b', color: C4 }
    ]
  });
}

function createLesson02FilterLfo(): MxrScene {
  const rack: MxrRack = {
    id: 'rack_main',
    title: '02 · FILTER & LFO MOTION',
    hpWidth: 84,
    position: [0.0, 1.28, -0.38],
    rotation: [-0.18, 0.0, 0.0]
  };
  const modules = [
    ...packRack(rack, [
      { id: 'lfo_1', typeId: 'WavetableVCLFO', accentColor: C2, params: { rate: 0.34, shape: 0.14, phase: 0.0, bipolar: 1.0, sync_mode: 0.0 } },
      { id: 'vco_1', typeId: 'WavetableVCO', accentColor: C0, params: { coarse: 0.3542, fine: 0.5, morph: 0.64, fm_depth: 0.0, sub_oct: 0.5 } },
      { id: 'vcf_1', typeId: 'MultiModeLadderFilter', accentColor: C1, params: { cutoff: 0.46, res: 0.54, drive: 0.32, env_amt: 0.5, mode: 0.0 } },
      { id: 'vca_1', typeId: 'DualVCA', accentColor: C3, params: { gain_a: 0.76, gain_b: 0.38, curve: 0.55, ring_mode: 0.0, mute: 0.0 } }
    ]),
    ...makeMonitors(0.72, 1.38, -0.44)
  ];
  const cables: MxrCable[] = [
    cable('l02_vco_vcf', 'vco_1', 'out', 'vcf_1', 'in', C0),
    cable('l02_lfo_cut', 'lfo_1', 'lfo_out', 'vcf_1', 'cutoff_cv', C2),
    cable('l02_lfo_morph', 'lfo_1', 'inv_out', 'vco_1', 'morph_cv', C4),
    cable('l02_vcf_vca', 'vcf_1', 'out', 'vca_1', 'in_a', C1),
    cable('l02_sub_vca', 'vco_1', 'sub_out', 'vca_1', 'in_b', C4),
    ...wireStereoToMonitors('l02', 'vca_1', 'mix_out', 'vca_1', 'mix_out')
  ];
  const base = { 'lfo_1.rate': 0.34, 'vcf_1.cutoff': 0.46, 'vcf_1.res': 0.54, 'vco_1.morph': 0.64 };
  return makeSceneBase({
    title: '02 Filter & LFO Motion',
    bpm: 120,
    prngSeed: 102,
    stageSkinId: 'studio_metal',
    racks: [rack],
    modules,
    cables,
    snapshots: buildSnapshots(base, [
      { name: 'SLOW BREATH' },
      { name: 'WOBBLE BASS', overrides: { 'lfo_1.rate': 0.58, 'vcf_1.cutoff': 0.36, 'vcf_1.res': 0.72 } },
      { name: 'RES SWEEP', overrides: { 'lfo_1.rate': 0.24, 'vcf_1.cutoff': 0.54, 'vcf_1.res': 0.84 } },
      { name: 'BRIGHT PULSE', overrides: { 'lfo_1.rate': 0.68, 'vco_1.morph': 0.92, 'vcf_1.cutoff': 0.66 } },
      { name: 'DEEP SUB', overrides: { 'lfo_1.rate': 0.16, 'vcf_1.cutoff': 0.24, 'vcf_1.res': 0.30 } },
      { name: 'FAST TREM', overrides: { 'lfo_1.rate': 0.78, 'vcf_1.cutoff': 0.58, 'vcf_1.res': 0.48 } },
      { name: 'WARM PAD', overrides: { 'lfo_1.rate': 0.20, 'vco_1.morph': 0.32, 'vcf_1.cutoff': 0.44, 'vcf_1.res': 0.28 } },
      { name: 'LIQUID ACID', overrides: { 'lfo_1.rate': 0.50, 'vcf_1.cutoff': 0.62, 'vcf_1.res': 0.88 } }
    ]),
    playerMacros: [
      { id: 'm_cut', label: 'CUTOFF', nodeId: 'vcf_1', paramId: 'cutoff', color: C1 },
      { id: 'm_res', label: 'RES', nodeId: 'vcf_1', paramId: 'res', color: C2 },
      { id: 'm_rate', label: 'LFO RATE', nodeId: 'lfo_1', paramId: 'rate', color: C3 },
      { id: 'm_morph', label: 'MORPH', nodeId: 'vco_1', paramId: 'morph', color: C0 }
    ]
  });
}

function createLesson03AcidMono(): MxrScene {
  const rack: MxrRack = {
    id: 'rack_main',
    title: '03 · ACID MONO VOICE',
    hpWidth: 104,
    position: [0.0, 1.28, -0.38],
    rotation: [-0.20, 0.0, 0.0]
  };
  const modules = [
    ...packRack(rack, [
      { id: 'clk_1', typeId: 'MasterClockDivider', accentColor: C2, params: { bpm: bpmNorm(126), swing: 0.16, div_a: 0.2, euclid_k: 0.34, run: 1.0, reset: 0.0 } },
      { id: 'vco_1', typeId: 'WavetableVCO', accentColor: C0, params: { coarse: 0.5, fine: 0.5, morph: 0.72, fm_depth: 0.18, fm_mode: 1.0, sub_oct: 0.5 } },
      { id: 'vcf_1', typeId: 'MultiModeLadderFilter', accentColor: C1, params: { cutoff: 0.40, res: 0.66, drive: 0.46, env_amt: 0.86, mode: 0.0 } },
      { id: 'env_1', typeId: 'EnvelopeADSR', accentColor: C3, params: { attack: 0.05, decay: 0.34, sustain: 0.16, release: 0.28, loop_mode: 0.0 } },
      { id: 'vca_1', typeId: 'DualVCA', accentColor: C4, params: { gain_a: 0.84, gain_b: 0.42, curve: 0.65, ring_mode: 0.0, mute: 0.0 } }
    ]),
    ...makeMonitors(0.76, 1.38, -0.44)
  ];
  const cables: MxrCable[] = [
    cable('l03_pitch', 'clk_1', 'pitch_cv', 'vco_1', 'voct_in', C2),
    cable('l03_gate', 'clk_1', 'euclid_out', 'env_1', 'gate_in', C3),
    cable('l03_vco_vcf', 'vco_1', 'out', 'vcf_1', 'in', C0),
    cable('l03_sub_vca', 'vco_1', 'sub_out', 'vca_1', 'in_b', C4),
    cable('l03_env_vcf', 'env_1', 'env_out', 'vcf_1', 'env_cv', C3),
    cable('l03_vcf_vca', 'vcf_1', 'out', 'vca_1', 'in_a', C1),
    cable('l03_env_vcaa', 'env_1', 'env_out', 'vca_1', 'cv_a', C3),
    cable('l03_env_vcab', 'env_1', 'env_out', 'vca_1', 'cv_b', C3),
    ...wireStereoToMonitors('l03', 'vca_1', 'mix_out', 'vca_1', 'mix_out')
  ];
  const base = { 'vcf_1.cutoff': 0.40, 'vcf_1.res': 0.66, 'vcf_1.drive': 0.46, 'env_1.decay': 0.34, 'vco_1.morph': 0.72, 'clk_1.euclid_k': 0.34 };
  return makeSceneBase({
    title: '03 Acid Mono Voice',
    bpm: 126,
    prngSeed: 103,
    stageSkinId: 'studio_metal',
    racks: [rack],
    modules,
    cables,
    snapshots: buildSnapshots(base, [
      { name: '303 SQUELCH' },
      { name: 'TIGHT PLUCK', overrides: { 'env_1.decay': 0.18, 'vcf_1.cutoff': 0.52, 'vcf_1.res': 0.42 } },
      { name: 'SUB GROWL', overrides: { 'vcf_1.cutoff': 0.24, 'vcf_1.res': 0.35, 'vco_1.morph': 0.34 } },
      { name: 'OPEN SCREAM', overrides: { 'vcf_1.cutoff': 0.78, 'vcf_1.res': 0.84, 'vcf_1.drive': 0.85 } },
      { name: 'DENSE 11/16', overrides: { 'clk_1.euclid_k': 0.67, 'env_1.decay': 0.22 } },
      { name: 'SPARSE DUB', overrides: { 'clk_1.euclid_k': 0.18, 'env_1.decay': 0.56, 'vcf_1.cutoff': 0.46 } },
      { name: 'SQUARE BITE', overrides: { 'vco_1.morph': 0.96, 'vcf_1.cutoff': 0.58, 'vcf_1.res': 0.72 } },
      { name: 'FULL DRIVE', overrides: { 'vcf_1.cutoff': 0.86, 'vcf_1.res': 0.88, 'vcf_1.drive': 0.92, 'env_1.decay': 0.48 } }
    ]),
    playerMacros: [
      { id: 'm_cut', label: 'CUTOFF', nodeId: 'vcf_1', paramId: 'cutoff', color: C1 },
      { id: 'm_res', label: 'RES', nodeId: 'vcf_1', paramId: 'res', color: C2 },
      { id: 'm_dec', label: 'DECAY', nodeId: 'env_1', paramId: 'decay', color: C3 },
      { id: 'm_euc', label: 'EUCLID K', nodeId: 'clk_1', paramId: 'euclid_k', color: C0 }
    ]
  });
}

function createLesson04GenerativeMelody(): MxrScene {
  const rack: MxrRack = {
    id: 'rack_main',
    title: '04 · GENERATIVE S&H MELODY',
    hpWidth: 124,
    position: [0.0, 1.28, -0.38],
    rotation: [-0.20, 0.0, 0.0]
  };
  const modules = [
    ...packRack(rack, [
      { id: 'clk_1', typeId: 'MasterClockDivider', accentColor: C2, params: { bpm: bpmNorm(118), swing: 0.12, div_a: 0.14, euclid_k: 0.40, run: 1.0, reset: 0.0 } },
      { id: 'nsh_1', typeId: 'NoiseSampleHold', accentColor: C1, params: { slew_rise: 0.36, slew_fall: 0.48, level: 0.36, noise_color: 0.5 } },
      { id: 'qtz_1', typeId: 'CVQuantizer', accentColor: C4, params: { scale: 0.4, root: 0.4545, octave: 0.5, bypass: 0.0 } },
      { id: 'vco_1', typeId: 'WavetableVCO', accentColor: C0, params: { coarse: 0.5, fine: 0.5, morph: 0.44, fm_depth: 0.0, sub_oct: 0.5 } },
      { id: 'vcf_1', typeId: 'MultiModeLadderFilter', accentColor: C1, params: { cutoff: 0.54, res: 0.44, drive: 0.22, env_amt: 0.78, mode: 0.0 } },
      { id: 'env_1', typeId: 'EnvelopeADSR', accentColor: C3, params: { attack: 0.04, decay: 0.42, sustain: 0.14, release: 0.46, loop_mode: 0.0 } },
      { id: 'vca_1', typeId: 'DualVCA', accentColor: C0, params: { gain_a: 0.82, gain_b: 0.30, curve: 0.62, ring_mode: 0.0, mute: 0.0 } }
    ]),
    ...makeMonitors(0.78, 1.40, -0.46)
  ];
  const cables: MxrCable[] = [
    cable('l04_clk_sh', 'clk_1', 'euclid_out', 'nsh_1', 'trig_in', C2),
    cable('l04_sh_qtz', 'nsh_1', 'sh_out', 'qtz_1', 'voct_in', C1),
    cable('l04_slew_vcf', 'nsh_1', 'slew_out', 'vcf_1', 'cutoff_cv', C4),
    cable('l04_qtz_vco', 'qtz_1', 'voct_out', 'vco_1', 'voct_in', C0),
    cable('l04_qtz_env', 'qtz_1', 'trig_out', 'env_1', 'gate_in', C3),
    cable('l04_vco_vcf', 'vco_1', 'out', 'vcf_1', 'in', C0),
    cable('l04_sub_vca', 'vco_1', 'sub_out', 'vca_1', 'in_b', C4),
    cable('l04_env_vcf', 'env_1', 'env_out', 'vcf_1', 'env_cv', C3),
    cable('l04_vcf_vca', 'vcf_1', 'out', 'vca_1', 'in_a', C1),
    cable('l04_env_vcaa', 'env_1', 'env_out', 'vca_1', 'cv_a', C3),
    cable('l04_env_vcab', 'env_1', 'env_out', 'vca_1', 'cv_b', C3),
    ...wireStereoToMonitors('l04', 'vca_1', 'mix_out', 'vca_1', 'mix_out')
  ];
  const base = { 'nsh_1.level': 0.36, 'nsh_1.slew_rise': 0.36, 'vcf_1.cutoff': 0.54, 'env_1.decay': 0.42, 'vco_1.morph': 0.44 };
  return makeSceneBase({
    title: '04 Generative Melody',
    bpm: 118,
    prngSeed: 104,
    stageSkinId: 'studio_metal',
    racks: [rack],
    modules,
    cables,
    snapshots: buildSnapshots(base, [
      { name: 'PENT BELLS' },
      { name: 'WIDE LEAPS', overrides: { 'nsh_1.level': 0.62, 'vcf_1.cutoff': 0.68 } },
      { name: 'NARROW BASS', overrides: { 'nsh_1.level': 0.22, 'vcf_1.cutoff': 0.34, 'vco_1.morph': 0.66 } },
      { name: 'GLIDE PLUCK', overrides: { 'nsh_1.slew_rise': 0.72, 'env_1.decay': 0.28 } },
      { name: 'WARM MARIMBA', overrides: { 'vco_1.morph': 0.14, 'vcf_1.cutoff': 0.46, 'env_1.decay': 0.36 } },
      { name: 'GLASS ARP', overrides: { 'vco_1.morph': 0.84, 'vcf_1.cutoff': 0.76, 'env_1.decay': 0.22 } },
      { name: 'SLOW DRIFT', overrides: { 'nsh_1.slew_rise': 0.84, 'env_1.decay': 0.64 } },
      { name: 'BRIGHT SPARK', overrides: { 'nsh_1.level': 0.56, 'vco_1.morph': 0.72, 'vcf_1.cutoff': 0.82 } }
    ]),
    playerMacros: [
      { id: 'm_span', label: 'S&H SPAN', nodeId: 'nsh_1', paramId: 'level', color: C1 },
      { id: 'm_cut', label: 'CUTOFF', nodeId: 'vcf_1', paramId: 'cutoff', color: C2 },
      { id: 'm_dec', label: 'DECAY', nodeId: 'env_1', paramId: 'decay', color: C3 },
      { id: 'm_morph', label: 'MORPH', nodeId: 'vco_1', paramId: 'morph', color: C0 }
    ]
  });
}

// =============================================================================
// CHAPTER 02 · RHYTHM & GROOVE (Lessons 05–08)
// =============================================================================

function createLesson05EuclideanPolyrhythm(): MxrScene {
  const rackLow: MxrRack = {
    id: 'rack_seq',
    title: '05 · DUAL EUCLID SEQUENCERS',
    hpWidth: 84,
    position: [0.0, 1.16, -0.34],
    rotation: [-0.40, 0.0, 0.0]
  };
  const rackHigh: MxrRack = {
    id: 'rack_voices',
    title: 'DUAL POLYRHYTHM VOICES',
    hpWidth: 136,
    position: [0.0, 1.44, -0.44],
    rotation: [-0.10, 0.0, 0.0]
  };
  const modules = [
    ...packRack(rackLow, [
      { id: 'clk_1', typeId: 'MasterClockDivider', accentColor: C2, params: { bpm: bpmNorm(124), swing: 0.10, div_a: 0.2, euclid_k: 0.34, run: 1.0, reset: 0.0 } },
      { id: 'eseq_1', typeId: 'StepEuclideanSeq', accentColor: C0, params: { steps: 1.0, pulses: 0.3125, rotate: 0.0, gate_len: 0.44, scale_span: 0.45, run: 1.0, euclid_mode: 1.0 } },
      { id: 'eseq_2', typeId: 'StepEuclideanSeq', accentColor: C1, params: { steps: 0.7333, pulses: 0.4375, rotate: 0.1333, gate_len: 0.34, scale_span: 0.65, run: 1.0, euclid_mode: 1.0 } },
      { id: 'qtz_1', typeId: 'CVQuantizer', accentColor: C4, params: { scale: 0.4, root: 0.4545, octave: 0.6667, bypass: 0.0 } }
    ]),
    ...packRack(rackHigh, [
      { id: 'vco_1', typeId: 'WavetableVCO', accentColor: C0, params: { coarse: 0.375, fine: 0.5, morph: 0.68, fm_depth: 0.12, sub_oct: 0.5 } },
      { id: 'vcf_1', typeId: 'MultiModeLadderFilter', accentColor: C1, params: { cutoff: 0.44, res: 0.54, drive: 0.32, env_amt: 0.84, mode: 0.0 } },
      { id: 'env_1', typeId: 'EnvelopeADSR', accentColor: C3, params: { attack: 0.04, decay: 0.36, sustain: 0.18, release: 0.28, loop_mode: 0.0 } },
      { id: 'vco_2', typeId: 'WavetableVCO', accentColor: C2, params: { coarse: 0.5, fine: 0.5, morph: 0.30, fm_depth: 0.22, sub_oct: 0.0 } },
      { id: 'env_2', typeId: 'EnvelopeADSR', accentColor: C4, params: { attack: 0.02, decay: 0.26, sustain: 0.08, release: 0.32, loop_mode: 0.0 } },
      { id: 'vca_1', typeId: 'DualVCA', accentColor: C0, params: { gain_a: 0.82, gain_b: 0.64, curve: 0.62, ring_mode: 0.0, mute: 0.0 } }
    ]),
    ...makeMonitors(0.80, 1.42, -0.46)
  ];
  const cables: MxrCable[] = [
    cable('l05_clk1', 'clk_1', 'clk_1x', 'eseq_1', 'clk_in', C2),
    cable('l05_clk2', 'clk_1', 'clk_1x', 'eseq_2', 'clk_in', C2),
    cable('l05_p1', 'eseq_1', 'voct_out', 'vco_1', 'voct_in', C0),
    cable('l05_g1', 'eseq_1', 'gate_out', 'env_1', 'gate_in', C3),
    cable('l05_vco1_vcf', 'vco_1', 'out', 'vcf_1', 'in', C0),
    cable('l05_env1_vcf', 'env_1', 'env_out', 'vcf_1', 'env_cv', C3),
    cable('l05_vcf_vcaa', 'vcf_1', 'out', 'vca_1', 'in_a', C1),
    cable('l05_env1_vcaa', 'env_1', 'env_out', 'vca_1', 'cv_a', C3),
    cable('l05_p2_qtz', 'eseq_2', 'voct_out', 'qtz_1', 'voct_in', C1),
    cable('l05_qtz_vco2', 'qtz_1', 'voct_out', 'vco_2', 'voct_in', C4),
    cable('l05_g2', 'eseq_2', 'gate_out', 'env_2', 'gate_in', C4),
    cable('l05_vco2_vcab', 'vco_2', 'out', 'vca_1', 'in_b', C2),
    cable('l05_env2_vcab', 'env_2', 'env_out', 'vca_1', 'cv_b', C4),
    ...wireStereoToMonitors('l05', 'vca_1', 'mix_out', 'vca_1', 'mix_out')
  ];
  const base = { 'eseq_1.pulses': 0.3125, 'eseq_2.pulses': 0.4375, 'eseq_2.rotate': 0.1333, 'vcf_1.cutoff': 0.44, 'vco_2.morph': 0.30 };
  return makeSceneBase({
    title: '05 Euclidean Polyrhythm',
    bpm: 124,
    prngSeed: 105,
    stageSkinId: 'studio_metal',
    racks: [rackLow, rackHigh],
    modules,
    cables,
    snapshots: buildSnapshots(base, [
      { name: '5:16 VS 7:12' },
      { name: 'TRESILLO 3:8', overrides: { 'eseq_1.pulses': 0.375, 'eseq_2.pulses': 0.3125, 'eseq_2.rotate': 0.2667 } },
      { name: 'BOSSA 5:16', overrides: { 'eseq_1.pulses': 0.3125, 'eseq_2.pulses': 0.5625, 'vcf_1.cutoff': 0.58 } },
      { name: 'DENSE POLY', overrides: { 'eseq_1.pulses': 0.5625, 'eseq_2.pulses': 0.6875, 'vco_2.morph': 0.68 } },
      { name: 'MINIMAL', overrides: { 'eseq_1.pulses': 0.25, 'eseq_2.pulses': 0.1875, 'vcf_1.cutoff': 0.34 } },
      { name: 'SHIFTED', overrides: { 'eseq_2.rotate': 0.5333, 'vcf_1.cutoff': 0.62 } },
      { name: 'BELL COUNTER', overrides: { 'vco_2.morph': 0.12, 'eseq_2.pulses': 0.50 } },
      { name: 'PEAK LOCK', overrides: { 'eseq_1.pulses': 0.6875, 'eseq_2.pulses': 0.75, 'vcf_1.cutoff': 0.78 } }
    ]),
    playerMacros: [
      { id: 'm_p1', label: 'BASS PLS', nodeId: 'eseq_1', paramId: 'pulses', color: C0 },
      { id: 'm_p2', label: 'ARP PLS', nodeId: 'eseq_2', paramId: 'pulses', color: C1 },
      { id: 'm_rot', label: 'ROTATE', nodeId: 'eseq_2', paramId: 'rotate', color: C2 },
      { id: 'm_cut', label: 'CUTOFF', nodeId: 'vcf_1', paramId: 'cutoff', color: C3 }
    ]
  });
}

function createLesson06DrumSamplerKit(): MxrScene {
  const rackCtrl: MxrRack = {
    id: 'rack_drums_ctrl',
    title: '06 · CLOCK · EUCLID · S&H VAR CV',
    hpWidth: 60,
    position: [0.0, 1.16, -0.34],
    rotation: [-0.38, 0.0, 0.0]
  };
  const rackBank: MxrRack = {
    id: 'rack_drums',
    title: 'MULTI-BANK DRUM SAMPLERS (BD · 808SD · HH CV) & MIXER',
    hpWidth: 110,
    position: [0.0, 1.44, -0.44],
    rotation: [-0.10, 0.0, 0.0]
  };
  const modules = [
    ...packRack(rackCtrl, [
      { id: 'clk_1', typeId: 'MasterClockDivider', accentColor: C2, params: { bpm: bpmNorm(122), swing: 0.14, div_a: 0.20, euclid_k: 0.34, run: 1.0, reset: 0.0 } },
      { id: 'eseq_1', typeId: 'StepEuclideanSeq', accentColor: C0, params: { steps: 1.0, pulses: 0.1875, rotate: 0.1333, gate_len: 0.4, scale_span: 0.45, run: 1.0, euclid_mode: 1.0 } },
      { id: 'nsh_1', typeId: 'NoiseSampleHold', title: 'HAT VAR S&H', accentColor: C4, params: { slew_rise: 0.05, slew_fall: 0.05, level: 0.62, noise_color: 0.0 } }
    ]),
    ...packRack(rackBank, [
      // Strudel 24-variant Kick bank (manual VAR dial :0..:23; offline fallback -> Builtin Kick)
      {
        id: 'kick_1',
        typeId: 'OneshotSampler',
        accentColor: C1,
        sampleSource: 'github:tidalcycles/Dirt-Samples/master#bd:0',
        params: { pitch: 0.50, start: 0.0, decay: 0.78, drive: 0.40, bank: 0.0, reverse: 0.0 }
      },
      // Strudel 25-variant 808 Snare bank (manual VAR dial :0..:24; offline fallback -> Builtin Snare)
      {
        id: 'snare_1',
        typeId: 'OneshotSampler',
        accentColor: C2,
        sampleSource: 'github:tidalcycles/Dirt-Samples/master#808sd:8',
        params: { pitch: 0.50, start: 0.0, decay: 0.58, drive: 0.30, bank: 0.3333, reverse: 0.0 }
      },
      // Strudel 13-variant Hi-Hat bank driven live by S&H -> VAR CV (offline fallback -> Builtin Hat)
      {
        id: 'hat_1',
        typeId: 'OneshotSampler',
        accentColor: C4,
        sampleSource: 'github:tidalcycles/Dirt-Samples/master#hh:8',
        params: { pitch: 0.50, start: 0.0, decay: 0.36, drive: 0.18, bank: 0.6667, reverse: 0.0 }
      },
      {
        id: 'chord_1',
        typeId: 'OneshotSampler',
        accentColor: C3,
        sampleSource: 'builtin:chord',
        params: { pitch: 0.50, start: 0.0, decay: 0.74, drive: 0.24, bank: 1.0, reverse: 0.0 }
      },
      { id: 'mix_1', typeId: 'MatrixMixer', accentColor: C0, params: { row1_mix: 0.88, row2_mix: 0.72, row3_mix: 0.64, row4_mix: 0.68, cross_tilt: 0.90, bipolar_mode: 0.0 } }
    ]),
    ...makeMonitors(0.82, 1.42, -0.46)
  ];
  const cables: MxrCable[] = [
    cable('l06_clk_kick', 'clk_1', 'div_out', 'kick_1', 'trig_in', C1),
    cable('l06_clk_snare', 'clk_1', 'euclid_out', 'snare_1', 'trig_in', C2),
    cable('l06_clk_hat', 'clk_1', 'clk_1x', 'hat_1', 'trig_in', C4),
    cable('l06_clk_sh', 'clk_1', 'clk_1x', 'nsh_1', 'trig_in', C2),
    cable('l06_sh_hatvar', 'nsh_1', 'sh_out', 'hat_1', 'var_cv', C4),
    cable('l06_clk_eseq', 'clk_1', 'clk_1x', 'eseq_1', 'clk_in', C2),
    cable('l06_eseq_ctrig', 'eseq_1', 'gate_out', 'chord_1', 'trig_in', C3),
    cable('l06_eseq_cpitch', 'eseq_1', 'voct_out', 'chord_1', 'voct_in', C0),
    cable('l06_k_mix', 'kick_1', 'out', 'mix_1', 'in_1', C1),
    cable('l06_s_mix', 'snare_1', 'out', 'mix_1', 'in_2', C2),
    cable('l06_h_mix', 'hat_1', 'out', 'mix_1', 'in_3', C4),
    cable('l06_c_mix', 'chord_1', 'out', 'mix_1', 'in_4', C3),
    ...wireStereoToMonitors('l06', 'mix_1', 'out_a', 'mix_1', 'out_b')
  ];
  const base = {
    'mix_1.row1_mix': 0.88,
    'mix_1.row2_mix': 0.72,
    'mix_1.row3_mix': 0.64,
    'mix_1.row4_mix': 0.68,
    'nsh_1.level': 0.62,
    'snare_1.bank': 0.3333,
    'hat_1.bank': 0.6667,
    'kick_1.drive': 0.40
  };
  return makeSceneBase({
    title: '06 Drum Sampler & VAR CV',
    bpm: 122,
    prngSeed: 106,
    stageSkinId: 'studio_metal',
    racks: [rackCtrl, rackBank],
    modules,
    cables,
    snapshots: buildSnapshots(base, [
      { name: 'MULTI-BANK KIT' },
      { name: 'TIGHT HATS', overrides: { 'nsh_1.level': 0.12, 'hat_1.bank': 0.16, 'snare_1.bank': 0.12 } },
      { name: 'WILD HAT CV', overrides: { 'nsh_1.level': 0.94, 'hat_1.bank': 0.50, 'mix_1.row3_mix': 0.84 } },
      { name: 'SNAP 808 SD', overrides: { 'snare_1.bank': 0.75, 'mix_1.row2_mix': 0.86 } },
      { name: 'DEEP 808 SD', overrides: { 'snare_1.bank': 0.08, 'kick_1.drive': 0.68 } },
      { name: 'DRUM BREAK', overrides: { 'mix_1.row4_mix': 0.08, 'nsh_1.level': 0.82 } },
      { name: 'NO KICK FILL', overrides: { 'mix_1.row1_mix': 0.0, 'mix_1.row2_mix': 0.82, 'mix_1.row3_mix': 0.78 } },
      { name: 'SLAMMED KIT', overrides: { 'kick_1.drive': 0.88, 'snare_1.bank': 0.58, 'nsh_1.level': 0.76 } }
    ]),
    playerMacros: [
      { id: 'm_svar', label: 'SNARE VAR', nodeId: 'snare_1', paramId: 'bank', color: C2 },
      { id: 'm_hvar', label: 'HAT VAR', nodeId: 'hat_1', paramId: 'bank', color: C4 },
      { id: 'm_hcv', label: 'HAT CV', nodeId: 'nsh_1', paramId: 'level', color: C0 },
      { id: 'm_kvar', label: 'KICK VAR', nodeId: 'kick_1', paramId: 'bank', color: C1 }
    ]
  });
}

function createLesson07GrooveBox(): MxrScene {
  const rackLow: MxrRack = {
    id: 'rack_groove',
    title: '07 · 16X4 MATRIX SEQUENCER',
    hpWidth: 108,
    position: [0.0, 1.16, -0.34],
    rotation: [-0.42, 0.0, 0.0]
  };
  const rackHigh: MxrRack = {
    id: 'rack_synth',
    title: 'BASS VOICE & MATRIX MIXER',
    hpWidth: 140,
    position: [0.0, 1.44, -0.44],
    rotation: [-0.10, 0.0, 0.0]
  };
  const cells: number[][] = [
    [2, 0, 0, 0, 1, 0, 0, 0, 2, 0, 0, 0, 1, 0, 1, 0],
    [0, 0, 0, 0, 2, 0, 0, 1, 0, 0, 0, 0, 2, 0, 0, 1],
    [1, 0, 2, 1, 1, 0, 2, 0, 1, 1, 2, 0, 1, 0, 2, 1],
    [2, 0, 1, 1, 0, 1, 2, 0, 1, 0, 1, 1, 0, 2, 1, 0]
  ];
  const modules = [
    ...packRack(rackLow, [
      { id: 'clk_1', typeId: 'MasterClockDivider', accentColor: C2, params: { bpm: bpmNorm(124), swing: 0.14, run: 1.0 } },
      { id: 'seq_1', typeId: 'MatrixSeq16x4', accentColor: C0, params: { swing: 0.12, gate_len: 0.48, transpose: 0.5, accent: 0.78, run: 1.0, preset: 0.0 }, seqCells: cells },
      { id: 'kick_1', typeId: 'OneshotSampler', accentColor: C1, params: { pitch: 0.48, decay: 0.76, drive: 0.42, bank: 0.0 } },
      { id: 'snare_1', typeId: 'OneshotSampler', accentColor: C2, params: { pitch: 0.52, decay: 0.58, drive: 0.32, bank: 0.34 } },
      { id: 'hat_1', typeId: 'OneshotSampler', accentColor: C4, params: { pitch: 0.56, decay: 0.36, drive: 0.18, bank: 0.67 } }
    ]),
    ...packRack(rackHigh, [
      { id: 'qtz_1', typeId: 'CVQuantizer', accentColor: C4, params: { scale: 0.2, root: 0.4545, octave: 0.5, bypass: 0.0 } },
      { id: 'vco_1', typeId: 'WavetableVCO', accentColor: C0, params: { coarse: 0.5, morph: 0.62, fm_depth: 0.16, sub_oct: 0.5 } },
      { id: 'vcf_1', typeId: 'MultiModeLadderFilter', accentColor: C1, params: { cutoff: 0.50, res: 0.48, drive: 0.32, env_amt: 0.84, mode: 0.0 } },
      { id: 'env_1', typeId: 'EnvelopeADSR', accentColor: C3, params: { attack: 0.06, decay: 0.38, sustain: 0.22, release: 0.32 } },
      { id: 'vca_1', typeId: 'DualVCA', accentColor: C0, params: { gain_a: 0.85, gain_b: 0.48, curve: 0.65 } },
      { id: 'mix_1', typeId: 'MatrixMixer', accentColor: C4, params: { row1_mix: 0.88, row2_mix: 0.68, row3_mix: 0.54, row4_mix: 0.78, cross_tilt: 0.90, bipolar_mode: 0.0 } }
    ]),
    ...makeMonitors(0.80, 1.42, -0.46)
  ];
  const cables: MxrCable[] = [
    cable('l07_clk', 'clk_1', 'clk_1x', 'seq_1', 'clk_in', C2),
    cable('l07_k', 'seq_1', 'row1_trig', 'kick_1', 'trig_in', C1),
    cable('l07_s', 'seq_1', 'row2_trig', 'snare_1', 'trig_in', C2),
    cable('l07_h', 'seq_1', 'row3_trig', 'hat_1', 'trig_in', C4),
    cable('l07_p', 'seq_1', 'row4_voct', 'qtz_1', 'voct_in', C0),
    cable('l07_q', 'qtz_1', 'voct_out', 'vco_1', 'voct_in', C0),
    cable('l07_g', 'seq_1', 'row4_gate', 'env_1', 'gate_in', C3),
    cable('l07_vco', 'vco_1', 'out', 'vcf_1', 'in', C0),
    cable('l07_sub', 'vco_1', 'sub_out', 'vca_1', 'in_b', C4),
    cable('l07_evcf', 'env_1', 'env_out', 'vcf_1', 'env_cv', C3),
    cable('l07_vcf', 'vcf_1', 'out', 'vca_1', 'in_a', C1),
    cable('l07_ea', 'env_1', 'env_out', 'vca_1', 'cv_a', C3),
    cable('l07_eb', 'env_1', 'env_out', 'vca_1', 'cv_b', C3),
    cable('l07_mk', 'kick_1', 'out', 'mix_1', 'in_1', C1),
    cable('l07_ms', 'snare_1', 'out', 'mix_1', 'in_2', C2),
    cable('l07_mh', 'hat_1', 'out', 'mix_1', 'in_3', C4),
    cable('l07_mb', 'vca_1', 'mix_out', 'mix_1', 'in_4', C0),
    ...wireStereoToMonitors('l07', 'mix_1', 'out_a', 'mix_1', 'out_b')
  ];
  const base = { 'vcf_1.cutoff': 0.50, 'vcf_1.res': 0.48, 'vco_1.morph': 0.62, 'seq_1.swing': 0.12, 'mix_1.row4_mix': 0.78 };
  return makeSceneBase({
    title: '07 16x4 Groove Box',
    bpm: 124,
    prngSeed: 107,
    stageSkinId: 'studio_metal',
    racks: [rackLow, rackHigh],
    modules,
    cables,
    snapshots: buildSnapshots(base, [
      { name: 'F MINOR GROOVE' },
      { name: 'ACID BITE', overrides: { 'vcf_1.cutoff': 0.42, 'vcf_1.res': 0.76, 'vco_1.morph': 0.78 } },
      { name: 'SWUNG HOUSE', overrides: { 'seq_1.swing': 0.46, 'vcf_1.cutoff': 0.56 } },
      { name: 'DEEP SUB', overrides: { 'vcf_1.cutoff': 0.28, 'vcf_1.res': 0.24, 'vco_1.morph': 0.22 } },
      { name: 'OPEN BASS', overrides: { 'vcf_1.cutoff': 0.76, 'mix_1.row4_mix': 0.88 } },
      { name: 'DRUMS FOCUS', overrides: { 'mix_1.row4_mix': 0.34, 'vcf_1.cutoff': 0.36 } },
      { name: 'PULSE LEAD', overrides: { 'vco_1.morph': 0.94, 'vcf_1.cutoff': 0.68, 'vcf_1.res': 0.58 } },
      { name: 'PEAK DRIVE', overrides: { 'vcf_1.cutoff': 0.84, 'vcf_1.res': 0.78, 'mix_1.row4_mix': 0.92 } }
    ]),
    playerMacros: [
      { id: 'm_cut', label: 'CUTOFF', nodeId: 'vcf_1', paramId: 'cutoff', color: C1 },
      { id: 'm_res', label: 'RES', nodeId: 'vcf_1', paramId: 'res', color: C2 },
      { id: 'm_swg', label: 'SWING', nodeId: 'seq_1', paramId: 'swing', color: C3 },
      { id: 'm_bass', label: 'BASS LVL', nodeId: 'mix_1', paramId: 'row4_mix', color: C0 }
    ]
  });
}

function createLesson08FourBar64Step(): MxrScene {
  const rackSeq: MxrRack = {
    id: 'rack_chain',
    title: '08 · 4-BAR 64-STEP SERIAL CHAIN',
    hpWidth: 164,
    position: [0.0, 1.16, -0.34],
    rotation: [-0.38, 0.0, 0.0]
  };
  const rackVoice: MxrRack = {
    id: 'rack_voice',
    title: 'DRUM KIT · BASS SYNTH · MIXER',
    hpWidth: 170,
    position: [0.0, 1.44, -0.44],
    rotation: [-0.10, 0.0, 0.0]
  };

  // 4 evolving musical bars: Intro -> Groove -> Harmonic Lift -> Drum Fill Turnaround
  const bar1Cells: number[][] = [
    [2, 0, 0, 0, 1, 0, 0, 0, 2, 0, 0, 0, 1, 0, 0, 0],
    [0, 0, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 2, 0, 0, 0],
    [1, 0, 2, 0, 1, 0, 2, 0, 1, 0, 2, 0, 1, 0, 2, 1],
    [2, 0, 1, 0, 0, 1, 2, 0, 1, 0, 1, 0, 0, 1, 2, 0]
  ];
  const bar2Cells: number[][] = [
    [2, 0, 0, 0, 1, 0, 0, 1, 2, 0, 0, 0, 1, 0, 1, 0],
    [0, 0, 0, 0, 2, 0, 0, 1, 0, 0, 0, 0, 2, 0, 0, 1],
    [1, 1, 2, 0, 1, 0, 2, 1, 1, 1, 2, 0, 1, 0, 2, 1],
    [2, 0, 1, 1, 0, 1, 2, 0, 2, 0, 1, 1, 0, 2, 1, 0]
  ];
  const bar3Cells: number[][] = [
    [2, 0, 0, 1, 0, 0, 2, 0, 2, 0, 0, 0, 1, 0, 0, 0],
    [0, 0, 0, 0, 2, 0, 0, 0, 0, 1, 0, 0, 2, 0, 1, 0],
    [1, 0, 2, 1, 1, 1, 2, 0, 1, 0, 2, 1, 1, 1, 2, 1],
    [2, 1, 0, 1, 2, 0, 1, 1, 2, 0, 1, 0, 1, 2, 0, 1]
  ];
  const bar4Cells: number[][] = [
    [2, 0, 0, 0, 1, 0, 0, 0, 2, 0, 1, 0, 0, 0, 2, 0],
    [0, 0, 0, 0, 2, 0, 0, 1, 0, 0, 1, 1, 2, 1, 2, 2], // Bar-4 Snare Roll Fill!
    [1, 0, 2, 1, 1, 0, 2, 1, 1, 1, 2, 1, 2, 2, 2, 2],
    [2, 0, 1, 1, 0, 2, 1, 1, 2, 1, 2, 1, 2, 2, 1, 2]
  ];

  const modules = [
    ...packRack(rackSeq, [
      { id: 'clk_1', typeId: 'MasterClockDivider', accentColor: C2, params: { bpm: bpmNorm(126), swing: 0.12, run: 1.0 } },
      { id: 'seq_1', typeId: 'MatrixSeq16x4', title: 'BAR 1 · 1-16', accentColor: C0, params: { swing: 0.10, gate_len: 0.48, transpose: 0.5, accent: 0.78, run: 1.0, preset: 0.0 }, seqCells: bar1Cells, seqSerialNextId: 'seq_2' },
      { id: 'seq_2', typeId: 'MatrixSeq16x4', title: 'BAR 2 · 17-32', accentColor: C3, params: { swing: 0.10, gate_len: 0.50, transpose: 0.5, accent: 0.80, run: 1.0, preset: 0.34 }, seqCells: bar2Cells, seqSerialNextId: 'seq_3' },
      { id: 'seq_3', typeId: 'MatrixSeq16x4', title: 'BAR 3 · 33-48', accentColor: C2, params: { swing: 0.10, gate_len: 0.52, transpose: 0.6042, accent: 0.82, run: 1.0, preset: 0.67 }, seqCells: bar3Cells, seqSerialNextId: 'seq_4' },
      { id: 'seq_4', typeId: 'MatrixSeq16x4', title: 'BAR 4 · FILL', accentColor: C1, params: { swing: 0.10, gate_len: 0.44, transpose: 0.6458, accent: 0.90, run: 1.0, preset: 1.0 }, seqCells: bar4Cells }
    ]),
    ...packRack(rackVoice, [
      { id: 'kick_1', typeId: 'OneshotSampler', accentColor: C1, params: { pitch: 0.48, decay: 0.76, drive: 0.45, bank: 0.0 } },
      { id: 'snare_1', typeId: 'OneshotSampler', accentColor: C2, params: { pitch: 0.52, decay: 0.56, drive: 0.34, bank: 0.34 } },
      { id: 'hat_1', typeId: 'OneshotSampler', accentColor: C4, params: { pitch: 0.56, decay: 0.36, drive: 0.18, bank: 0.67 } },
      { id: 'vco_1', typeId: 'WavetableVCO', accentColor: C0, params: { coarse: 0.5, morph: 0.66, fm_depth: 0.16, sub_oct: 0.5 } },
      { id: 'vcf_1', typeId: 'MultiModeLadderFilter', accentColor: C1, params: { cutoff: 0.50, res: 0.52, drive: 0.34, env_amt: 0.84, mode: 0.0 } },
      { id: 'env_1', typeId: 'EnvelopeADSR', accentColor: C3, params: { attack: 0.05, decay: 0.38, sustain: 0.22, release: 0.30 } },
      { id: 'vca_1', typeId: 'DualVCA', accentColor: C0, params: { gain_a: 0.85, gain_b: 0.48, curve: 0.65 } },
      { id: 'mix_1', typeId: 'MatrixMixer', accentColor: C4, params: { row1_mix: 0.88, row2_mix: 0.70, row3_mix: 0.54, row4_mix: 0.80, cross_tilt: 0.90, bipolar_mode: 0.0 } }
    ]),
    ...makeMonitors(0.86, 1.44, -0.48)
  ];
  // Only seq_1 (chain head) needs patching: graph.cpp forwards the active bar's outputs!
  const cables: MxrCable[] = [
    cable('l08_clk', 'clk_1', 'clk_1x', 'seq_1', 'clk_in', C2),
    cable('l08_k', 'seq_1', 'row1_trig', 'kick_1', 'trig_in', C1),
    cable('l08_s', 'seq_1', 'row2_trig', 'snare_1', 'trig_in', C2),
    cable('l08_h', 'seq_1', 'row3_trig', 'hat_1', 'trig_in', C4),
    cable('l08_p', 'seq_1', 'row4_voct', 'vco_1', 'voct_in', C0),
    cable('l08_g', 'seq_1', 'row4_gate', 'env_1', 'gate_in', C3),
    cable('l08_vco', 'vco_1', 'out', 'vcf_1', 'in', C0),
    cable('l08_sub', 'vco_1', 'sub_out', 'vca_1', 'in_b', C4),
    cable('l08_evcf', 'env_1', 'env_out', 'vcf_1', 'env_cv', C3),
    cable('l08_vcf', 'vcf_1', 'out', 'vca_1', 'in_a', C1),
    cable('l08_ea', 'env_1', 'env_out', 'vca_1', 'cv_a', C3),
    cable('l08_eb', 'env_1', 'env_out', 'vca_1', 'cv_b', C3),
    cable('l08_mk', 'kick_1', 'out', 'mix_1', 'in_1', C1),
    cable('l08_ms', 'snare_1', 'out', 'mix_1', 'in_2', C2),
    cable('l08_mh', 'hat_1', 'out', 'mix_1', 'in_3', C4),
    cable('l08_mb', 'vca_1', 'mix_out', 'mix_1', 'in_4', C0),
    ...wireStereoToMonitors('l08', 'mix_1', 'out_a', 'mix_1', 'out_b')
  ];
  const base = { 'vcf_1.cutoff': 0.50, 'vcf_1.res': 0.52, 'vco_1.morph': 0.66, 'env_1.decay': 0.38 };
  return makeSceneBase({
    title: '08 4-Bar 64-Step Chain',
    bpm: 126,
    prngSeed: 108,
    stageSkinId: 'studio_metal',
    racks: [rackSeq, rackVoice],
    modules,
    cables,
    snapshots: buildSnapshots(base, [
      { name: '4-BAR GROOVE' },
      { name: 'ACID BUILD', overrides: { 'vcf_1.cutoff': 0.66, 'vcf_1.res': 0.78 } },
      { name: 'DARK INTRO', overrides: { 'vcf_1.cutoff': 0.28, 'vcf_1.res': 0.28 } },
      { name: 'OPEN PEAK', overrides: { 'vcf_1.cutoff': 0.84, 'vco_1.morph': 0.88 } },
      { name: 'SHORT PLUCK', overrides: { 'env_1.decay': 0.20, 'vcf_1.cutoff': 0.58 } },
      { name: 'SUB HEAVY', overrides: { 'vco_1.morph': 0.24, 'vcf_1.cutoff': 0.36 } },
      { name: 'BUZZ SAW', overrides: { 'vco_1.morph': 0.94, 'vcf_1.res': 0.68 } },
      { name: 'RAVE DROP', overrides: { 'vcf_1.cutoff': 0.88, 'vcf_1.res': 0.82, 'env_1.decay': 0.52 } }
    ]),
    playerMacros: [
      { id: 'm_cut', label: 'CUTOFF', nodeId: 'vcf_1', paramId: 'cutoff', color: C1 },
      { id: 'm_res', label: 'RES', nodeId: 'vcf_1', paramId: 'res', color: C2 },
      { id: 'm_morph', label: 'MORPH', nodeId: 'vco_1', paramId: 'morph', color: C0 },
      { id: 'm_dec', label: 'DECAY', nodeId: 'env_1', paramId: 'decay', color: C3 }
    ]
  });
}

// =============================================================================
// CHAPTER 03 · FX & 3D SPACE (Lessons 09–11)
// =============================================================================

function createLesson09DubChordSpace(): MxrScene {
  const rackLow: MxrRack = {
    id: 'rack_dub_seq',
    title: '09 · DUB RHYTHM & CHORD STAB',
    hpWidth: 108,
    position: [0.0, 1.16, -0.34],
    rotation: [-0.40, 0.0, 0.0]
  };
  const rackHigh: MxrRack = {
    id: 'rack_dub_fx',
    title: 'SUB BASS · MIX · PING-PONG HALL',
    hpWidth: 148,
    position: [0.0, 1.44, -0.44],
    rotation: [-0.10, 0.0, 0.0]
  };
  const dubCells: number[][] = [
    [2, 0, 0, 0, 0, 0, 1, 0, 2, 0, 0, 0, 0, 0, 0, 1],
    [0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 2, 0, 0, 0, 0], // Sparse dub chord stabs!
    [0, 1, 2, 0, 1, 0, 2, 1, 0, 1, 2, 0, 1, 1, 2, 0],
    [2, 0, 0, 1, 0, 2, 0, 0, 1, 0, 0, 2, 0, 1, 0, 0]
  ];
  const modules = [
    ...packRack(rackLow, [
      { id: 'clk_1', typeId: 'MasterClockDivider', accentColor: C2, params: { bpm: bpmNorm(116), swing: 0.16, run: 1.0 } },
      { id: 'seq_1', typeId: 'MatrixSeq16x4', accentColor: C0, params: { swing: 0.16, gate_len: 0.56, transpose: 0.5, accent: 0.80, run: 1.0, preset: 0.67 }, seqCells: dubCells },
      { id: 'kick_1', typeId: 'OneshotSampler', accentColor: C1, params: { pitch: 0.44, decay: 0.82, drive: 0.36, bank: 0.0 } },
      { id: 'chord_1', typeId: 'OneshotSampler', accentColor: C3, params: { pitch: 0.50, decay: 0.68, drive: 0.32, bank: 1.0 } },
      { id: 'hat_1', typeId: 'OneshotSampler', accentColor: C4, params: { pitch: 0.58, decay: 0.30, drive: 0.14, bank: 0.67 } }
    ]),
    ...packRack(rackHigh, [
      { id: 'vco_1', typeId: 'WavetableVCO', accentColor: C0, params: { coarse: 0.5, morph: 0.30, fm_depth: 0.08, sub_oct: 0.5 } },
      { id: 'vcf_1', typeId: 'MultiModeLadderFilter', accentColor: C1, params: { cutoff: 0.36, res: 0.44, drive: 0.24, env_amt: 0.72, mode: 0.0 } },
      { id: 'env_1', typeId: 'EnvelopeADSR', accentColor: C3, params: { attack: 0.08, decay: 0.48, sustain: 0.26, release: 0.44 } },
      { id: 'vca_1', typeId: 'DualVCA', accentColor: C0, params: { gain_a: 0.80, gain_b: 0.55, curve: 0.65 } },
      { id: 'mix_1', typeId: 'MatrixMixer', accentColor: C4, params: { row1_mix: 0.82, row2_mix: 0.78, row3_mix: 0.46, row4_mix: 0.76, cross_tilt: 0.90, bipolar_mode: 0.0 } },
      { id: 'fx_1', typeId: 'StereoDelayReverb', accentColor: C2, params: { delay_time: 0.31, feedback: 0.62, reverb_size: 0.74, mix: 0.46, ping_pong: 1.0, freeze: 0.0 } }
    ]),
    ...makeMonitors(0.82, 1.42, -0.46)
  ];
  const cables: MxrCable[] = [
    cable('l09_clk', 'clk_1', 'clk_1x', 'seq_1', 'clk_in', C2),
    cable('l09_k', 'seq_1', 'row1_trig', 'kick_1', 'trig_in', C1),
    cable('l09_c', 'seq_1', 'row2_trig', 'chord_1', 'trig_in', C3),
    cable('l09_cp', 'seq_1', 'row4_voct', 'chord_1', 'voct_in', C0),
    cable('l09_h', 'seq_1', 'row3_trig', 'hat_1', 'trig_in', C4),
    cable('l09_p', 'seq_1', 'row4_voct', 'vco_1', 'voct_in', C0),
    cable('l09_g', 'seq_1', 'row4_gate', 'env_1', 'gate_in', C3),
    cable('l09_vco', 'vco_1', 'out', 'vcf_1', 'in', C0),
    cable('l09_sub', 'vco_1', 'sub_out', 'vca_1', 'in_b', C4),
    cable('l09_evcf', 'env_1', 'env_out', 'vcf_1', 'env_cv', C3),
    cable('l09_vcf', 'vcf_1', 'out', 'vca_1', 'in_a', C1),
    cable('l09_ea', 'env_1', 'env_out', 'vca_1', 'cv_a', C3),
    cable('l09_eb', 'env_1', 'env_out', 'vca_1', 'cv_b', C3),
    cable('l09_mk', 'kick_1', 'out', 'mix_1', 'in_1', C1),
    cable('l09_mc', 'chord_1', 'out', 'mix_1', 'in_2', C3),
    cable('l09_mh', 'hat_1', 'out', 'mix_1', 'in_3', C4),
    cable('l09_mb', 'vca_1', 'mix_out', 'mix_1', 'in_4', C0),
    cable('l09_fxl', 'mix_1', 'out_a', 'fx_1', 'in_l', C0),
    cable('l09_fxr', 'mix_1', 'out_b', 'fx_1', 'in_r', C2),
    ...wireStereoToMonitors('l09', 'fx_1', 'out_l', 'fx_1', 'out_r')
  ];
  const base = { 'fx_1.delay_time': 0.31, 'fx_1.feedback': 0.62, 'fx_1.reverb_size': 0.74, 'fx_1.mix': 0.46, 'vcf_1.cutoff': 0.36 };
  return makeSceneBase({
    title: '09 Dub Chord & Space',
    bpm: 116,
    prngSeed: 109,
    stageSkinId: 'studio_metal',
    racks: [rackLow, rackHigh],
    modules,
    cables,
    snapshots: buildSnapshots(base, [
      { name: 'DUB TECHNO' },
      { name: 'TAPE ECHO', overrides: { 'fx_1.delay_time': 0.24, 'fx_1.feedback': 0.78, 'fx_1.mix': 0.56 } },
      { name: 'CAVERN HALL', overrides: { 'fx_1.reverb_size': 0.94, 'fx_1.mix': 0.64 } },
      { name: 'DRY PUNCH', overrides: { 'fx_1.mix': 0.12, 'vcf_1.cutoff': 0.54 } },
      { name: 'SLAPBACK', overrides: { 'fx_1.delay_time': 0.12, 'fx_1.feedback': 0.42, 'fx_1.reverb_size': 0.34 } },
      { name: 'INFINITE DUB', overrides: { 'fx_1.feedback': 0.88, 'fx_1.reverb_size': 0.88, 'fx_1.mix': 0.62 } },
      { name: 'SUB FOG', overrides: { 'vcf_1.cutoff': 0.24, 'fx_1.reverb_size': 0.86, 'fx_1.mix': 0.52 } },
      { name: 'BRIGHT ECHO', overrides: { 'vcf_1.cutoff': 0.70, 'fx_1.delay_time': 0.38, 'fx_1.feedback': 0.72 } }
    ]),
    playerMacros: [
      { id: 'm_fdbk', label: 'FEEDBACK', nodeId: 'fx_1', paramId: 'feedback', color: C2 },
      { id: 'm_space', label: 'SPACE', nodeId: 'fx_1', paramId: 'reverb_size', color: C4 },
      { id: 'm_mix', label: 'FX MIX', nodeId: 'fx_1', paramId: 'mix', color: C0 },
      { id: 'm_time', label: 'DELAY', nodeId: 'fx_1', paramId: 'delay_time', color: C1 }
    ]
  });
}

function createLesson10DualRackPortalBus(): MxrScene {
  const rackLeft: MxrRack = {
    id: 'rack_tx',
    title: '10A · SOURCE RACK (PORTAL TX)',
    hpWidth: 102,
    position: [-0.56, 1.28, -0.40],
    rotation: [-0.18, 0.30, 0.0]
  };
  const rackRight: MxrRack = {
    id: 'rack_rx',
    title: '10B · FX RACK (PORTAL RX)',
    hpWidth: 92,
    position: [0.56, 1.28, -0.40],
    rotation: [-0.18, -0.30, 0.0]
  };
  const modules = [
    ...packRack(rackLeft, [
      { id: 'clk_1', typeId: 'MasterClockDivider', accentColor: C2, params: { bpm: bpmNorm(120), swing: 0.12, run: 1.0 } },
      { id: 'eseq_1', typeId: 'StepEuclideanSeq', accentColor: C0, params: { steps: 1.0, pulses: 0.4375, rotate: 0.0, gate_len: 0.48, scale_span: 0.55, run: 1.0, euclid_mode: 1.0 } },
      { id: 'vco_1', typeId: 'WavetableVCO', accentColor: C0, params: { coarse: 0.5, morph: 0.58, fm_depth: 0.14, sub_oct: 0.5 } },
      { id: 'vcf_1', typeId: 'MultiModeLadderFilter', accentColor: C1, params: { cutoff: 0.52, res: 0.52, drive: 0.28, env_amt: 0.72, mode: 0.0 } },
      { id: 'tx_audio', typeId: 'PortalBus', title: 'TX BUS A (AUDIO)', accentColor: C0, params: { gain: 0.6667, channel: 0.0, mode: 0.0 } },
      { id: 'tx_gate', typeId: 'PortalBus', title: 'TX BUS B (GATE)', accentColor: C3, params: { gain: 0.6667, channel: 0.3333, mode: 0.0 } }
    ]),
    ...packRack(rackRight, [
      { id: 'rx_audio', typeId: 'PortalBus', title: 'RX BUS A (AUDIO)', accentColor: C0, params: { gain: 0.6667, channel: 0.0, mode: 1.0 } },
      { id: 'rx_gate', typeId: 'PortalBus', title: 'RX BUS B (GATE)', accentColor: C3, params: { gain: 0.6667, channel: 0.3333, mode: 1.0 } },
      { id: 'env_1', typeId: 'EnvelopeADSR', accentColor: C3, params: { attack: 0.05, decay: 0.40, sustain: 0.20, release: 0.38 } },
      { id: 'vca_1', typeId: 'DualVCA', accentColor: C4, params: { gain_a: 0.84, gain_b: 0.0, curve: 0.62 } },
      { id: 'fx_1', typeId: 'StereoDelayReverb', accentColor: C2, params: { delay_time: 0.34, feedback: 0.48, reverb_size: 0.66, mix: 0.38, ping_pong: 1.0 } }
    ]),
    ...makeMonitors(0.92, 1.46, -0.52)
  ];
  const cables: MxrCable[] = [
    // Left Rack (TX) — ZERO cables cross the gap to the right rack!
    cable('l10_clk', 'clk_1', 'clk_1x', 'eseq_1', 'clk_in', C2),
    cable('l10_p', 'eseq_1', 'voct_out', 'vco_1', 'voct_in', C0),
    cable('l10_vco_vcf', 'vco_1', 'out', 'vcf_1', 'in', C0),
    cable('l10_vcf_txa', 'vcf_1', 'out', 'tx_audio', 'in', C1),
    cable('l10_gate_txb', 'eseq_1', 'gate_out', 'tx_gate', 'in', C3),
    // Right Rack (RX) — wirelessly receives BUS A (Audio) + BUS B (Gate)
    cable('l10_rxa_vca', 'rx_audio', 'out', 'vca_1', 'in_a', C0),
    cable('l10_rxb_env', 'rx_gate', 'out', 'env_1', 'gate_in', C3),
    cable('l10_env_vca', 'env_1', 'env_out', 'vca_1', 'cv_a', C3),
    cable('l10_vca_fxl', 'vca_1', 'out_a', 'fx_1', 'in_l', C4),
    cable('l10_vca_fxr', 'vca_1', 'out_a', 'fx_1', 'in_r', C4),
    ...wireStereoToMonitors('l10', 'fx_1', 'out_l', 'fx_1', 'out_r')
  ];
  const base = { 'vcf_1.cutoff': 0.52, 'vcf_1.res': 0.52, 'tx_audio.gain': 0.6667, 'fx_1.mix': 0.38, 'fx_1.feedback': 0.48 };
  return makeSceneBase({
    title: '10 Dual-Rack Portal Bus',
    bpm: 120,
    prngSeed: 110,
    stageSkinId: 'studio_metal',
    racks: [rackLeft, rackRight],
    modules,
    cables,
    snapshots: buildSnapshots(base, [
      { name: 'WIRELESS LINK' },
      { name: 'HOT BUS', overrides: { 'tx_audio.gain': 0.92, 'vcf_1.cutoff': 0.68 } },
      { name: 'SOFT SEND', overrides: { 'tx_audio.gain': 0.42, 'fx_1.mix': 0.58 } },
      { name: 'RESONANT ECHO', overrides: { 'vcf_1.res': 0.78, 'fx_1.feedback': 0.72 } },
      { name: 'DRY CLOSE', overrides: { 'fx_1.mix': 0.14, 'vcf_1.cutoff': 0.44 } },
      { name: 'SPACE DRIFT', overrides: { 'fx_1.mix': 0.68, 'fx_1.feedback': 0.76 } },
      { name: 'DARK PULSE', overrides: { 'vcf_1.cutoff': 0.28, 'vcf_1.res': 0.38 } },
      { name: 'BRIGHT HALL', overrides: { 'vcf_1.cutoff': 0.82, 'fx_1.mix': 0.52 } }
    ]),
    playerMacros: [
      { id: 'm_tx', label: 'BUS A LVL', nodeId: 'tx_audio', paramId: 'gain', color: C0 },
      { id: 'm_cut', label: 'CUTOFF', nodeId: 'vcf_1', paramId: 'cutoff', color: C1 },
      { id: 'm_fx', label: 'FX MIX', nodeId: 'fx_1', paramId: 'mix', color: C2 },
      { id: 'm_dec', label: 'DECAY', nodeId: 'env_1', paramId: 'decay', color: C3 }
    ]
  });
}

function createLesson11HrtfOrbit(): MxrScene {
  const rackLow: MxrRack = {
    id: 'rack_orbit_ctrl',
    title: '11 · 360° HRTF PANNER & LFO',
    hpWidth: 92,
    position: [0.0, 1.16, -0.34],
    rotation: [-0.38, 0.0, 0.0]
  };
  const rackHigh: MxrRack = {
    id: 'rack_orbit_voice',
    title: 'ARP VOICE & STEREO HALL',
    hpWidth: 112,
    position: [0.0, 1.44, -0.44],
    rotation: [-0.10, 0.0, 0.0]
  };
  const modules = [
    ...packRack(rackLow, [
      { id: 'clk_1', typeId: 'MasterClockDivider', accentColor: C2, params: { bpm: bpmNorm(112), swing: 0.08, run: 1.0 } },
      { id: 'eseq_1', typeId: 'StepEuclideanSeq', accentColor: C0, params: { steps: 1.0, pulses: 0.5625, rotate: 0.0, gate_len: 0.50, scale_span: 0.60, run: 1.0, euclid_mode: 1.0 } },
      { id: 'qtz_1', typeId: 'CVQuantizer', accentColor: C4, params: { scale: 0.4, root: 0.0, octave: 0.6667, bypass: 0.0 } },
      { id: 'lfo_1', typeId: 'WavetableVCLFO', accentColor: C3, params: { rate: 0.24, shape: 0.05, bipolar: 1.0, sync_mode: 0.0 } },
      { id: 'pan_1', typeId: 'SpatialPanner3D', accentColor: C1, params: { pos_x: 0.44, pos_y: 0.5, pos_z: 0.25, spread: 0.82, orbit_auto: 1.0 } }
    ]),
    ...packRack(rackHigh, [
      { id: 'vco_1', typeId: 'WavetableVCO', accentColor: C0, params: { coarse: 0.5, morph: 0.56, fm_depth: 0.14, sub_oct: 0.5 } },
      { id: 'vcf_1', typeId: 'MultiModeLadderFilter', accentColor: C1, params: { cutoff: 0.68, res: 0.44, drive: 0.36, env_amt: 0.82, mode: 0.0 } },
      { id: 'env_1', typeId: 'EnvelopeADSR', accentColor: C3, params: { attack: 0.03, decay: 0.52, sustain: 0.36, release: 0.54 } },
      { id: 'vca_1', typeId: 'DualVCA', accentColor: C0, params: { gain_a: 0.94, gain_b: 0.42, curve: 0.50 } },
      { id: 'fx_1', typeId: 'StereoDelayReverb', accentColor: C2, params: { delay_time: 0.32, feedback: 0.48, reverb_size: 0.78, mix: 0.42, ping_pong: 1.0 } }
    ]),
    ...makeMonitors(0.84, 1.42, -0.46)
  ];
  const cables: MxrCable[] = [
    cable('l11_clk', 'clk_1', 'clk_1x', 'eseq_1', 'clk_in', C2),
    cable('l11_pq', 'eseq_1', 'voct_out', 'qtz_1', 'voct_in', C0),
    cable('l11_qv', 'qtz_1', 'voct_out', 'vco_1', 'voct_in', C4),
    cable('l11_ge', 'eseq_1', 'gate_out', 'env_1', 'gate_in', C3),
    cable('l11_vv', 'vco_1', 'out', 'vcf_1', 'in', C0),
    cable('l11_sub', 'vco_1', 'sub_out', 'vca_1', 'in_b', C4),
    cable('l11_ev', 'env_1', 'env_out', 'vcf_1', 'env_cv', C3),
    cable('l11_fa', 'vcf_1', 'out', 'vca_1', 'in_a', C1),
    cable('l11_ea', 'env_1', 'env_out', 'vca_1', 'cv_a', C3),
    cable('l11_eb', 'env_1', 'env_out', 'vca_1', 'cv_b', C3),
    cable('l11_vpan', 'vca_1', 'mix_out', 'pan_1', 'in', C0),
    cable('l11_ly', 'lfo_1', 'lfo_out', 'pan_1', 'y_cv', C3),
    cable('l11_lz', 'lfo_1', 'inv_out', 'pan_1', 'z_cv', C4),
    cable('l11_pl', 'pan_1', 'out_l', 'fx_1', 'in_l', C0),
    cable('l11_pr', 'pan_1', 'out_r', 'fx_1', 'in_r', C1),
    ...wireStereoToMonitors('l11', 'fx_1', 'out_l', 'fx_1', 'out_r')
  ];
  const base = { 'pan_1.pos_x': 0.5, 'pan_1.pos_z': 0.35, 'pan_1.spread': 0.94, 'lfo_1.rate': 0.24, 'fx_1.reverb_size': 0.78 };
  return makeSceneBase({
    title: '11 360° HRTF Orbit',
    bpm: 112,
    prngSeed: 111,
    stageSkinId: 'pastel_ceramic',
    racks: [rackLow, rackHigh],
    modules,
    cables,
    snapshots: buildSnapshots(base, [
      { name: 'WIDE ORBIT' },
      { name: 'CLOSE FRONT', overrides: { 'pan_1.pos_z': 0.10, 'pan_1.spread': 0.55 } },
      { name: 'BEHIND HEAD', overrides: { 'pan_1.pos_z': 0.88, 'fx_1.reverb_size': 0.90 } },
      { name: 'LEFT STAGE', overrides: { 'pan_1.pos_x': 0.12, 'pan_1.spread': 0.96 } },
      { name: 'RIGHT STAGE', overrides: { 'pan_1.pos_x': 0.88, 'pan_1.spread': 0.96 } },
      { name: 'FAST SPIN', overrides: { 'lfo_1.rate': 0.62, 'pan_1.spread': 1.0 } },
      { name: 'MONO FOCUS', overrides: { 'pan_1.spread': 0.12, 'pan_1.pos_z': 0.25 } },
      { name: 'DEEP HALO', overrides: { 'pan_1.pos_z': 0.72, 'fx_1.reverb_size': 0.96 } }
    ]),
    playerMacros: [
      { id: 'm_x', label: 'POS X', nodeId: 'pan_1', paramId: 'pos_x', color: C1 },
      { id: 'm_z', label: 'DEPTH Z', nodeId: 'pan_1', paramId: 'pos_z', color: C4 },
      { id: 'm_w', label: 'WIDTH', nodeId: 'pan_1', paramId: 'spread', color: C0 },
      { id: 'm_sp', label: 'SPACE', nodeId: 'fx_1', paramId: 'reverb_size', color: C2 }
    ]
  });
}

// =============================================================================
// CHAPTER 04 · XR INSTRUMENTS (Lessons 12–13)
// =============================================================================

function createLesson12AirRibbonPerc(): MxrScene {
  const rackLow: MxrRack = {
    id: 'rack_xr_mix',
    title: '12 · XR PERC & RIBBON MIX',
    hpWidth: 92,
    position: [0.0, 1.16, -0.38],
    rotation: [-0.36, 0.0, 0.0]
  };
  const rackHigh: MxrRack = {
    id: 'rack_xr_lead',
    title: 'RIBBON SYNTH VOICE & HALL',
    hpWidth: 112,
    position: [0.0, 1.44, -0.46],
    rotation: [-0.10, 0.0, 0.0]
  };
  const modules = [
    ...packRack(rackLow, [
      { id: 'clk_1', typeId: 'MasterClockDivider', accentColor: C2, params: { bpm: bpmNorm(118), swing: 0.14, run: 1.0 } },
      { id: 'eseq_1', typeId: 'StepEuclideanSeq', accentColor: C0, params: { steps: 1.0, pulses: 0.3125, rotate: 0.0, gate_len: 0.35, scale_span: 0.4, run: 1.0, euclid_mode: 1.0 } },
      { id: 'mix_1', typeId: 'MatrixMixer', accentColor: C4, params: { row1_mix: 0.84, row2_mix: 0.82, row3_mix: 0.78, row4_mix: 0.0, cross_tilt: 0.90, bipolar_mode: 0.0 } }
    ]),
    ...packRack(rackHigh, [
      { id: 'vco_1', typeId: 'WavetableVCO', accentColor: C0, params: { coarse: 0.5, morph: 0.56, fm_depth: 0.16, sub_oct: 0.5 } },
      { id: 'vcf_1', typeId: 'MultiModeLadderFilter', accentColor: C1, params: { cutoff: 0.56, res: 0.44, drive: 0.24, env_amt: 0.74, mode: 0.0 } },
      { id: 'env_1', typeId: 'EnvelopeADSR', accentColor: C3, params: { attack: 0.12, decay: 0.48, sustain: 0.68, release: 0.54 } },
      { id: 'vca_1', typeId: 'DualVCA', accentColor: C0, params: { gain_a: 0.78, gain_b: 0.32, curve: 0.60 } },
      { id: 'fx_1', typeId: 'StereoDelayReverb', accentColor: C2, params: { delay_time: 0.34, feedback: 0.46, reverb_size: 0.70, mix: 0.40, ping_pong: 1.0 } }
    ]),
    makeSpatialNode('rib_1', 'AirRibbonTheremin', [-0.62, 1.24, -0.04], C1, { pos_x: 0.54, height_y: 0.52, pressure: 0.0, antenna: 0.36, quantize: 1.0, hold: 1.0 }),
    makeSpatialNode('perc_1', 'SpatialPercPads', [0.50, 1.16, -0.02], C2, { tune: 0.28, decay: 0.64, tone: 0.52, strike_vel: 0.0, pad_select: 0.0 }),
    makeSpatialNode('perc_2', 'SpatialPercPads', [0.78, 1.22, -0.08], C3, { tune: 0.68, decay: 0.44, tone: 0.74, strike_vel: 0.0, pad_select: 0.67 }),
    ...makeMonitors(0.86, 1.44, -0.48)
  ];
  const cables: MxrCable[] = [
    // Backing Euclidean rhythm automatically strikes Perc Pod 1; user can strike Pod 1 & Pod 2 live!
    cable('l12_clk', 'clk_1', 'clk_1x', 'eseq_1', 'clk_in', C2),
    cable('l12_e_p1', 'eseq_1', 'gate_out', 'perc_1', 'trig_in', C2),
    cable('l12_d_p2', 'clk_1', 'euclid_out', 'perc_2', 'trig_in', C3),
    // Air Ribbon drives lead voice with HOLD=ON for immediate shimmer + live glide
    cable('l12_rib_v', 'rib_1', 'voct_out', 'vco_1', 'voct_in', C1),
    cable('l12_rib_g', 'rib_1', 'gate_out', 'env_1', 'gate_in', C3),
    cable('l12_rib_c', 'rib_1', 'vib_out', 'vcf_1', 'cutoff_cv', C0),
    cable('l12_rib_f', 'rib_1', 'antenna_out', 'fx_1', 'mix_cv', C4),
    cable('l12_vco', 'vco_1', 'out', 'vcf_1', 'in', C0),
    cable('l12_sub', 'vco_1', 'sub_out', 'vca_1', 'in_b', C4),
    cable('l12_ev', 'env_1', 'env_out', 'vcf_1', 'env_cv', C3),
    cable('l12_fa', 'vcf_1', 'out', 'vca_1', 'in_a', C1),
    cable('l12_ea', 'env_1', 'env_out', 'vca_1', 'cv_a', C3),
    cable('l12_eb', 'env_1', 'env_out', 'vca_1', 'cv_b', C3),
    cable('l12_m1', 'perc_1', 'out', 'mix_1', 'in_1', C2),
    cable('l12_m2', 'perc_2', 'out', 'mix_1', 'in_2', C3),
    cable('l12_m3', 'vca_1', 'mix_out', 'mix_1', 'in_3', C0),
    cable('l12_fl', 'mix_1', 'out_a', 'fx_1', 'in_l', C0),
    cable('l12_fr', 'mix_1', 'out_b', 'fx_1', 'in_r', C1),
    ...wireStereoToMonitors('l12', 'fx_1', 'out_l', 'fx_1', 'out_r')
  ];
  const base = { 'vcf_1.cutoff': 0.56, 'vco_1.morph': 0.56, 'perc_1.tune': 0.28, 'perc_2.tune': 0.68, 'fx_1.mix': 0.40 };
  return makeSceneBase({
    title: '12 Air Ribbon & Perc Stage',
    bpm: 118,
    prngSeed: 112,
    stageSkinId: 'neon_preview',
    racks: [rackLow, rackHigh],
    modules,
    cables,
    snapshots: buildSnapshots(base, [
      { name: 'STAGE READY' },
      { name: 'BRIGHT THEREMIN', overrides: { 'vcf_1.cutoff': 0.80, 'vco_1.morph': 0.78 } },
      { name: 'DEEP TOMS', overrides: { 'perc_1.tune': 0.14, 'perc_2.tune': 0.42 } },
      { name: 'CRYSTAL BELLS', overrides: { 'perc_2.tune': 0.88, 'fx_1.mix': 0.58 } },
      { name: 'WARM SOLO', overrides: { 'vco_1.morph': 0.28, 'vcf_1.cutoff': 0.44 } },
      { name: 'ACID GLIDE', overrides: { 'vco_1.morph': 0.84, 'vcf_1.cutoff': 0.68 } },
      { name: 'DRY STUDIO', overrides: { 'fx_1.mix': 0.12 } },
      { name: 'SPACE FINALE', overrides: { 'fx_1.mix': 0.66, 'vcf_1.cutoff': 0.86 } }
    ]),
    playerMacros: [
      { id: 'm_cut', label: 'LEAD CUT', nodeId: 'vcf_1', paramId: 'cutoff', color: C1 },
      { id: 'm_t1', label: 'TOM TUNE', nodeId: 'perc_1', paramId: 'tune', color: C2 },
      { id: 'm_t2', label: 'RIM TUNE', nodeId: 'perc_2', paramId: 'tune', color: C3 },
      { id: 'm_fx', label: 'FX MIX', nodeId: 'fx_1', paramId: 'mix', color: C0 }
    ]
  });
}

function createLesson13MorphGimbalLab(): MxrScene {
  const rack: MxrRack = {
    id: 'rack_morph',
    title: '13 · 8-CORNER 3D MORPH LAB',
    hpWidth: 158,
    position: [0.0, 1.32, -0.42],
    rotation: [-0.16, 0.0, 0.0]
  };
  const modules = [
    ...packRack(rack, [
      { id: 'clk_1', typeId: 'MasterClockDivider', accentColor: C2, params: { bpm: bpmNorm(124), swing: 0.14, run: 1.0 } },
      { id: 'eseq_1', typeId: 'StepEuclideanSeq', accentColor: C0, params: { steps: 1.0, pulses: 0.5625, rotate: 0.0, gate_len: 0.46, scale_span: 0.55, run: 1.0, euclid_mode: 1.0 } },
      { id: 'lfo_1', typeId: 'WavetableVCLFO', accentColor: C4, params: { rate: 0.20, shape: 0.12, bipolar: 1.0, sync_mode: 0.0 } },
      { id: 'vco_1', typeId: 'WavetableVCO', accentColor: C0, params: { coarse: 0.5, morph: 0.42, fm_depth: 0.18, sub_oct: 0.5 } },
      { id: 'vcf_1', typeId: 'MultiModeLadderFilter', accentColor: C1, params: { cutoff: 0.54, res: 0.46, drive: 0.30, env_amt: 0.80, mode: 0.0 } },
      { id: 'env_1', typeId: 'EnvelopeADSR', accentColor: C3, params: { attack: 0.05, decay: 0.38, sustain: 0.24, release: 0.38 } },
      { id: 'vca_1', typeId: 'DualVCA', accentColor: C0, params: { gain_a: 0.84, gain_b: 0.44, curve: 0.65 } },
      { id: 'fx_1', typeId: 'StereoDelayReverb', accentColor: C2, params: { delay_time: 0.30, feedback: 0.48, reverb_size: 0.64, mix: 0.36, ping_pong: 1.0 } }
    ]),
    // Placed right at waist/chest reach in front-right so the user can grab & orbit immediately!
    makeSpatialNode('orb_1', 'SnapshotMorphOrb', [0.58, 1.22, -0.02], C3, { orb_x: 0.28, orb_y: 0.32, orb_z: 0.22, cv_depth: 0.45, active: 1.0 }),
    ...makeMonitors(0.86, 1.44, -0.48)
  ];
  const cables: MxrCable[] = [
    cable('l13_clk', 'clk_1', 'clk_1x', 'eseq_1', 'clk_in', C2),
    cable('l13_p', 'eseq_1', 'voct_out', 'vco_1', 'voct_in', C0),
    cable('l13_g', 'eseq_1', 'gate_out', 'env_1', 'gate_in', C3),
    cable('l13_lfo_ox', 'lfo_1', 'lfo_out', 'orb_1', 'x_cv', C4),
    cable('l13_vco', 'vco_1', 'out', 'vcf_1', 'in', C0),
    cable('l13_sub', 'vco_1', 'sub_out', 'vca_1', 'in_b', C4),
    cable('l13_ev', 'env_1', 'env_out', 'vcf_1', 'env_cv', C3),
    cable('l13_fv', 'vcf_1', 'out', 'vca_1', 'in_a', C1),
    cable('l13_ea', 'env_1', 'env_out', 'vca_1', 'cv_a', C3),
    cable('l13_eb', 'env_1', 'env_out', 'vca_1', 'cv_b', C3),
    cable('l13_fl', 'vca_1', 'mix_out', 'fx_1', 'in_l', C0),
    cable('l13_fr', 'vca_1', 'mix_out', 'fx_1', 'in_r', C2),
    ...wireStereoToMonitors('l13', 'fx_1', 'out_l', 'fx_1', 'out_r')
  ];
  const base = {
    'vco_1.coarse': 0.50,
    'vco_1.morph': 0.42,
    'vco_1.fm_depth': 0.18,
    'vcf_1.cutoff': 0.54,
    'vcf_1.res': 0.46,
    'vcf_1.drive': 0.30,
    'env_1.attack': 0.05,
    'env_1.decay': 0.38,
    'env_1.sustain': 0.24,
    'vca_1.gain_b': 0.44,
    'fx_1.feedback': 0.48,
    'fx_1.reverb_size': 0.64,
    'fx_1.mix': 0.36
  };
  return makeSceneBase({
    title: '13 3D Morph Gimbal Lab',
    bpm: 124,
    prngSeed: 113,
    stageSkinId: 'neon_preview',
    racks: [rack],
    modules,
    cables,
    snapshots: buildSnapshots(base, [
      { name: '000 SUB PULSE', overrides: { 'vco_1.morph': 0.16, 'vcf_1.cutoff': 0.30, 'vcf_1.res': 0.24, 'vca_1.gain_b': 0.82, 'fx_1.mix': 0.18 } },
      { name: '100 ACID SCREAM', overrides: { 'vco_1.morph': 0.74, 'vcf_1.cutoff': 0.48, 'vcf_1.res': 0.86, 'vcf_1.drive': 0.84, 'env_1.decay': 0.26 } },
      { name: '010 CRYSTAL ARP', overrides: { 'vco_1.coarse': 0.75, 'vco_1.morph': 0.46, 'vcf_1.cutoff': 0.78, 'fx_1.reverb_size': 0.84, 'fx_1.mix': 0.52 } },
      { name: '110 FM METALLIC', overrides: { 'vco_1.fm_depth': 0.88, 'vco_1.morph': 0.84, 'vcf_1.cutoff': 0.74, 'vcf_1.res': 0.66, 'fx_1.feedback': 0.70 } },
      { name: '001 WARM DRONE', overrides: { 'vco_1.morph': 0.24, 'env_1.attack': 0.44, 'env_1.sustain': 0.86, 'vcf_1.cutoff': 0.34, 'fx_1.reverb_size': 0.88 } },
      { name: '101 DUB STAB', overrides: { 'vco_1.morph': 0.90, 'vcf_1.cutoff': 0.60, 'env_1.decay': 0.18, 'fx_1.feedback': 0.80, 'fx_1.mix': 0.56 } },
      { name: '011 SHIMMER HALL', overrides: { 'vco_1.coarse': 0.75, 'vco_1.morph': 0.18, 'env_1.attack': 0.34, 'fx_1.reverb_size': 0.96, 'fx_1.mix': 0.66 } },
      { name: '111 HYPER LEAD', overrides: { 'vco_1.coarse': 0.625, 'vco_1.morph': 0.96, 'vco_1.fm_depth': 0.68, 'vcf_1.cutoff': 0.92, 'vcf_1.res': 0.82, 'vcf_1.drive': 0.92 } }
    ]),
    playerMacros: [
      { id: 'm_ox', label: 'MORPH X', nodeId: 'orb_1', paramId: 'orb_x', color: C0 },
      { id: 'm_oy', label: 'MORPH Y', nodeId: 'orb_1', paramId: 'orb_y', color: C3 },
      { id: 'm_oz', label: 'MORPH Z', nodeId: 'orb_1', paramId: 'orb_z', color: C1 },
      { id: 'm_cv', label: 'AUTO CV', nodeId: 'orb_1', paramId: 'cv_depth', color: C4 }
    ]
  });
}

function createLesson14RibbonMorphDuo(): MxrScene {
  const rackLow: MxrRack = {
    id: 'rack_duo_pulse',
    title: '14 · PULSE & MIX BUS',
    hpWidth: 56,
    position: [0.0, 1.14, -0.36],
    rotation: [-0.28, 0.0, 0.0]
  };
  const rackHigh: MxrRack = {
    id: 'rack_duo_voice',
    title: '14 · RIBBON + MORPH 3D VOICE',
    hpWidth: 158,
    position: [0.0, 1.42, -0.44],
    rotation: [-0.10, 0.0, 0.0]
  };
  const modules = [
    ...packRack(rackLow, [
      { id: 'kick_1', typeId: 'OneshotSampler', accentColor: C1, params: { pitch: 0.46, start: 0.0, decay: 0.72, drive: 0.34, bank: 0.0, reverse: 0.0 } },
      { id: 'mix_1', typeId: 'MatrixMixer', accentColor: C4, params: { row1_mix: 0.72, row2_mix: 0.88, row3_mix: 0.0, row4_mix: 0.0, cross_tilt: 0.90, bipolar_mode: 0.0 } }
    ]),
    ...packRack(rackHigh, [
      { id: 'clk_1', typeId: 'MasterClockDivider', accentColor: C2, params: { bpm: bpmNorm(116), swing: 0.12, div_a: 0.20, euclid_k: 0.34, run: 1.0 } },
      { id: 'eseq_1', typeId: 'StepEuclideanSeq', accentColor: C0, params: { steps: 1.0, pulses: 0.25, rotate: 0.0, gate_len: 0.35, scale_span: 0.4, run: 1.0, euclid_mode: 1.0 } },
      { id: 'qtz_1', typeId: 'CVQuantizer', accentColor: C4, params: { scale: 0.4, root: 0.1818, octave: 0.5, bypass: 0.0 } },
      { id: 'vco_1', typeId: 'WavetableVCO', accentColor: C0, params: { coarse: 0.5, morph: 0.48, fm_depth: 0.18, sub_oct: 0.5 } },
      { id: 'vcf_1', typeId: 'MultiModeLadderFilter', accentColor: C1, params: { cutoff: 0.58, res: 0.42, drive: 0.28, env_amt: 0.76, mode: 0.0 } },
      { id: 'env_1', typeId: 'EnvelopeADSR', accentColor: C3, params: { attack: 0.08, decay: 0.44, sustain: 0.62, release: 0.52 } },
      { id: 'vca_1', typeId: 'DualVCA', accentColor: C0, params: { gain_a: 0.84, gain_b: 0.42, curve: 0.62 } },
      { id: 'fx_1', typeId: 'StereoDelayReverb', accentColor: C2, params: { delay_time: 0.36, feedback: 0.48, reverb_size: 0.74, mix: 0.42, ping_pong: 1.0 } }
    ]),
    // Symmetrical two-hand XR stage: Left = Ribbon Bridge (Pitch/Gate/Vib/Antenna), Right = Morph Gimbal (3D X/Y/Z)
    makeSpatialNode('rib_1', 'AirRibbonTheremin', [-0.46, 1.24, -0.06], C1, { pos_x: 0.52, height_y: 0.50, pressure: 0.0, antenna: 0.34, quantize: 1.0, hold: 0.0 }),
    makeSpatialNode('orb_1', 'SnapshotMorphOrb', [0.46, 1.24, -0.06], C3, { orb_x: 0.25, orb_y: 0.30, orb_z: 0.25, cv_depth: 0.45, active: 1.0 }),
    ...makeMonitors(0.86, 1.44, -0.48)
  ];
  const cables: MxrCable[] = [
    cable('l14_clk', 'clk_1', 'clk_1x', 'eseq_1', 'clk_in', C2),
    cable('l14_kick_t', 'eseq_1', 'gate_out', 'kick_1', 'trig_in', C1),
    // Ribbon Bridge drives quantized lead melody + filter vibrato + reverb/delay antenna send
    cable('l14_rib_v', 'rib_1', 'voct_out', 'qtz_1', 'voct_in', C1),
    cable('l14_qtz_v', 'qtz_1', 'voct_out', 'vco_1', 'voct_in', C0),
    cable('l14_rib_g', 'rib_1', 'gate_out', 'env_1', 'gate_in', C3),
    cable('l14_rib_c', 'rib_1', 'vib_out', 'vcf_1', 'cutoff_cv', C0),
    cable('l14_rib_a', 'rib_1', 'antenna_out', 'fx_1', 'mix_cv', C4),
    // Morph Gimbal CV outputs also directly sculpt wavetable morph & filter resonance
    cable('l14_orb_m', 'orb_1', 'x_out', 'vco_1', 'morph_cv', C3),
    cable('l14_orb_r', 'orb_1', 'y_out', 'vcf_1', 'res_cv', C1),
    cable('l14_vco', 'vco_1', 'out', 'vcf_1', 'in', C0),
    cable('l14_sub', 'vco_1', 'sub_out', 'vca_1', 'in_b', C4),
    cable('l14_ev', 'env_1', 'env_out', 'vcf_1', 'env_cv', C3),
    cable('l14_fv', 'vcf_1', 'out', 'vca_1', 'in_a', C1),
    cable('l14_ea', 'env_1', 'env_out', 'vca_1', 'cv_a', C3),
    cable('l14_eb', 'env_1', 'env_out', 'vca_1', 'cv_b', C3),
    cable('l14_m1', 'kick_1', 'out', 'mix_1', 'in_1', C1),
    cable('l14_m2', 'vca_1', 'mix_out', 'mix_1', 'in_2', C0),
    cable('l14_fl', 'mix_1', 'out_a', 'fx_1', 'in_l', C0),
    cable('l14_fr', 'mix_1', 'out_b', 'fx_1', 'in_r', C2),
    ...wireStereoToMonitors('l14', 'fx_1', 'out_l', 'fx_1', 'out_r')
  ];
  const base = {
    'vco_1.morph': 0.48,
    'vco_1.fm_depth': 0.18,
    'vcf_1.cutoff': 0.58,
    'vcf_1.res': 0.42,
    'vcf_1.drive': 0.28,
    'env_1.attack': 0.08,
    'env_1.decay': 0.44,
    'env_1.sustain': 0.62,
    'fx_1.feedback': 0.48,
    'fx_1.reverb_size': 0.74,
    'fx_1.mix': 0.42
  };
  return makeSceneBase({
    title: '14 Ribbon & Morph Duo',
    bpm: 116,
    prngSeed: 114,
    stageSkinId: 'neon_preview',
    racks: [rackLow, rackHigh],
    modules,
    cables,
    snapshots: buildSnapshots(base, [
      { name: '000 WARM PAD', overrides: { 'vco_1.morph': 0.20, 'vcf_1.cutoff': 0.36, 'env_1.attack': 0.34, 'fx_1.reverb_size': 0.86 } },
      { name: '100 ACID LEAD', overrides: { 'vco_1.morph': 0.78, 'vcf_1.cutoff': 0.52, 'vcf_1.res': 0.84, 'vcf_1.drive': 0.80 } },
      { name: '010 CRYSTAL BELL', overrides: { 'vco_1.morph': 0.44, 'vco_1.fm_depth': 0.66, 'vcf_1.cutoff': 0.82, 'fx_1.mix': 0.56 } },
      { name: '110 FM METAL', overrides: { 'vco_1.morph': 0.90, 'vco_1.fm_depth': 0.88, 'vcf_1.cutoff': 0.74, 'vcf_1.res': 0.68 } },
      { name: '001 SUB DRONE', overrides: { 'vco_1.morph': 0.14, 'vcf_1.cutoff': 0.28, 'env_1.sustain': 0.90, 'fx_1.mix': 0.24 } },
      { name: '101 DUB ECHO', overrides: { 'vco_1.morph': 0.68, 'vcf_1.cutoff': 0.56, 'fx_1.feedback': 0.82, 'fx_1.mix': 0.60 } },
      { name: '011 SHIMMER HALL', overrides: { 'vco_1.morph': 0.32, 'vcf_1.cutoff': 0.78, 'fx_1.reverb_size': 0.96, 'fx_1.mix': 0.68 } },
      { name: '111 HYPER DRIVE', overrides: { 'vco_1.morph': 0.96, 'vco_1.fm_depth': 0.72, 'vcf_1.cutoff': 0.92, 'vcf_1.drive': 0.92 } }
    ]),
    playerMacros: [
      { id: 'm_cut', label: 'CUTOFF', nodeId: 'vcf_1', paramId: 'cutoff', color: C1 },
      { id: 'm_ox', label: 'MORPH X', nodeId: 'orb_1', paramId: 'orb_x', color: C0 },
      { id: 'm_oy', label: 'MORPH Y', nodeId: 'orb_1', paramId: 'orb_y', color: C3 },
      { id: 'm_fx', label: 'SPACE', nodeId: 'fx_1', paramId: 'reverb_size', color: C4 }
    ]
  });
}

// =============================================================================
// FULL LIVE SETS (Scenes 15–19)
// =============================================================================

function createLiveSet14StudioStage(): MxrScene {
  const sc = createDefaultStudioStageScene();
  sc.stageSkinId = 'studio_metal';
  return sc;
}

function createLiveSet15Acid64Rig(): MxrScene {
  const rackSeq: MxrRack = {
    id: 'rack_acid_seq',
    title: '64-STEP 4-BAR ACID SEQUENCER',
    hpWidth: 164,
    position: [0.0, 1.16, -0.34],
    rotation: [-0.40, 0.0, 0.0]
  };
  const rackAcid: MxrRack = {
    id: 'rack_acid_core',
    title: 'DRUMS · 303 ACID VOICE · DUB FX',
    hpWidth: 168,
    position: [0.0, 1.44, -0.44],
    rotation: [-0.10, 0.0, 0.0]
  };
  const rackMix: MxrRack = {
    id: 'rack_acid_mix',
    title: 'MIX & 3D ORBIT',
    hpWidth: 58,
    position: [0.96, 1.28, -0.18],
    rotation: [-0.22, -0.52, 0.0]
  };

  const b1: number[][] = [
    [2, 0, 0, 0, 2, 0, 0, 0, 2, 0, 0, 0, 2, 0, 0, 0],
    [0, 0, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 2, 0, 0, 1],
    [0, 1, 2, 1, 0, 1, 2, 0, 0, 1, 2, 1, 0, 1, 2, 1],
    [2, 0, 1, 2, 0, 1, 1, 0, 2, 0, 1, 0, 1, 2, 0, 1]
  ];
  const b2: number[][] = [
    [2, 0, 0, 0, 2, 0, 0, 0, 2, 0, 0, 1, 2, 0, 0, 0],
    [0, 0, 0, 0, 2, 0, 0, 1, 0, 0, 0, 0, 2, 0, 1, 0],
    [1, 1, 2, 1, 0, 1, 2, 1, 1, 1, 2, 1, 0, 1, 2, 1],
    [2, 1, 0, 2, 1, 0, 2, 0, 1, 1, 2, 0, 2, 0, 1, 2]
  ];
  const b3: number[][] = [
    [2, 0, 0, 0, 2, 0, 0, 0, 2, 0, 0, 0, 2, 0, 1, 0],
    [0, 0, 0, 0, 2, 0, 1, 0, 0, 0, 0, 0, 2, 0, 0, 1],
    [0, 1, 2, 1, 1, 1, 2, 1, 0, 1, 2, 1, 1, 1, 2, 1],
    [2, 0, 2, 1, 2, 1, 0, 2, 1, 2, 0, 1, 2, 1, 2, 0]
  ];
  const b4: number[][] = [
    [2, 0, 0, 0, 2, 0, 0, 0, 2, 0, 2, 0, 0, 2, 0, 2],
    [0, 0, 0, 0, 2, 0, 0, 1, 0, 1, 2, 1, 2, 2, 2, 2],
    [1, 1, 2, 1, 1, 1, 2, 1, 2, 2, 2, 2, 2, 2, 2, 2],
    [2, 2, 1, 2, 0, 2, 1, 2, 2, 1, 2, 2, 1, 2, 2, 2]
  ];

  const modules = [
    ...packRack(rackSeq, [
      { id: 'clk_1', typeId: 'MasterClockDivider', accentColor: C2, params: { bpm: bpmNorm(132), swing: 0.08, run: 1.0 } },
      { id: 'seq_1', typeId: 'MatrixSeq16x4', title: 'ACID BAR 1', accentColor: C0, params: { swing: 0.08, gate_len: 0.42, transpose: 0.5, accent: 0.86, run: 1.0, preset: 0.0 }, seqCells: b1, seqSerialNextId: 'seq_2' },
      { id: 'seq_2', typeId: 'MatrixSeq16x4', title: 'ACID BAR 2', accentColor: C3, params: { swing: 0.08, gate_len: 0.46, transpose: 0.5, accent: 0.86, run: 1.0, preset: 0.34 }, seqCells: b2, seqSerialNextId: 'seq_3' },
      { id: 'seq_3', typeId: 'MatrixSeq16x4', title: 'ACID BAR 3', accentColor: C2, params: { swing: 0.08, gate_len: 0.50, transpose: 0.5625, accent: 0.90, run: 1.0, preset: 0.67 }, seqCells: b3, seqSerialNextId: 'seq_4' },
      { id: 'seq_4', typeId: 'MatrixSeq16x4', title: 'ACID FILL 4', accentColor: C1, params: { swing: 0.08, gate_len: 0.38, transpose: 0.6458, accent: 0.96, run: 1.0, preset: 1.0 }, seqCells: b4 }
    ]),
    ...packRack(rackAcid, [
      { id: 'kick_1', typeId: 'OneshotSampler', accentColor: C1, params: { pitch: 0.46, decay: 0.78, drive: 0.58, bank: 0.0 } },
      { id: 'snare_1', typeId: 'OneshotSampler', accentColor: C2, params: { pitch: 0.54, decay: 0.52, drive: 0.42, bank: 0.34 } },
      { id: 'hat_1', typeId: 'OneshotSampler', accentColor: C4, params: { pitch: 0.60, decay: 0.30, drive: 0.24, bank: 0.67 } },
      { id: 'lfo_1', typeId: 'WavetableVCLFO', accentColor: C4, params: { rate: 0.22, shape: 0.10, bipolar: 1.0, sync_mode: 0.0 } },
      { id: 'vco_1', typeId: 'WavetableVCO', accentColor: C0, params: { coarse: 0.5, morph: 0.72, fm_depth: 0.20, sub_oct: 0.5 } },
      { id: 'vcf_1', typeId: 'MultiModeLadderFilter', accentColor: C1, params: { cutoff: 0.44, res: 0.76, drive: 0.62, env_amt: 0.88, mode: 0.0 } },
      { id: 'env_1', typeId: 'EnvelopeADSR', accentColor: C3, params: { attack: 0.02, decay: 0.30, sustain: 0.14, release: 0.22 } },
      { id: 'vca_1', typeId: 'DualVCA', accentColor: C0, params: { gain_a: 0.88, gain_b: 0.46, curve: 0.68 } },
      { id: 'fx_1', typeId: 'StereoDelayReverb', accentColor: C2, params: { delay_time: 0.27, feedback: 0.46, reverb_size: 0.54, mix: 0.30, ping_pong: 1.0 } }
    ]),
    ...packRack(rackMix, [
      { id: 'mix_1', typeId: 'MatrixMixer', accentColor: C4, params: { row1_mix: 0.90, row2_mix: 0.68, row3_mix: 0.56, row4_mix: 0.84, cross_tilt: 0.90, bipolar_mode: 0.0 } },
      { id: 'pan_1', typeId: 'SpatialPanner3D', accentColor: C0, params: { pos_x: 0.5, pos_y: 0.5, pos_z: 0.30, spread: 0.76, orbit_auto: 1.0 } }
    ]),
    makeSpatialNode('perc_1', 'SpatialPercPads', [-0.82, 1.20, -0.02], C1, { tune: 0.36, decay: 0.52, tone: 0.68, pad_select: 0.33 }),
    makeSpatialNode('orb_1', 'SnapshotMorphOrb', [0.84, 1.18, 0.18], C3, { orb_x: 0.2, orb_y: 0.3, orb_z: 0.2, cv_depth: 0.25, active: 0.0 }),
    ...makeMonitors(0.90, 1.48, -0.52)
  ];

  const cables: MxrCable[] = [
    cable('l15_clk', 'clk_1', 'clk_1x', 'seq_1', 'clk_in', C2),
    cable('l15_k', 'seq_1', 'row1_trig', 'kick_1', 'trig_in', C1),
    cable('l15_s', 'seq_1', 'row2_trig', 'snare_1', 'trig_in', C2),
    cable('l15_h', 'seq_1', 'row3_trig', 'hat_1', 'trig_in', C4),
    cable('l15_p', 'seq_1', 'row4_voct', 'vco_1', 'voct_in', C0),
    cable('l15_g', 'seq_1', 'row4_gate', 'env_1', 'gate_in', C3),
    cable('l15_lfo_v', 'lfo_1', 'lfo_out', 'vcf_1', 'cutoff_cv', C4),
    cable('l15_vco', 'vco_1', 'out', 'vcf_1', 'in', C0),
    cable('l15_sub', 'vco_1', 'sub_out', 'vca_1', 'in_b', C4),
    cable('l15_ev', 'env_1', 'env_out', 'vcf_1', 'env_cv', C3),
    cable('l15_fv', 'vcf_1', 'out', 'vca_1', 'in_a', C1),
    cable('l15_ea', 'env_1', 'env_out', 'vca_1', 'cv_a', C3),
    cable('l15_eb', 'env_1', 'env_out', 'vca_1', 'cv_b', C3),
    cable('l15_mk', 'kick_1', 'out', 'mix_1', 'in_1', C1),
    cable('l15_ms', 'snare_1', 'out', 'mix_1', 'in_2', C2),
    cable('l15_mp', 'perc_1', 'out', 'mix_1', 'in_2', C1),
    cable('l15_mh', 'hat_1', 'out', 'mix_1', 'in_3', C4),
    cable('l15_mb', 'vca_1', 'mix_out', 'mix_1', 'in_4', C0),
    cable('l15_hp', 'hat_1', 'out', 'pan_1', 'in', C4),
    cable('l15_fl', 'mix_1', 'out_a', 'fx_1', 'in_l', C0),
    cable('l15_fr', 'mix_1', 'out_b', 'fx_1', 'in_r', C2),
    cable('l15_pl', 'pan_1', 'out_l', 'fx_1', 'in_l', C4),
    cable('l15_pr', 'pan_1', 'out_r', 'fx_1', 'in_r', C4),
    ...wireStereoToMonitors('l15', 'fx_1', 'out_l', 'fx_1', 'out_r')
  ];
  const base = {
    'vcf_1.cutoff': 0.44,
    'vcf_1.res': 0.76,
    'vcf_1.drive': 0.62,
    'env_1.decay': 0.30,
    'vco_1.morph': 0.72,
    'mix_1.row1_mix': 0.90,
    'fx_1.mix': 0.30,
    'fx_1.feedback': 0.46
  };
  return makeSceneBase({
    title: '15 Acid 64-Step Live Rig',
    bpm: 132,
    prngSeed: 115,
    stageSkinId: 'neon_preview',
    racks: [rackSeq, rackAcid, rackMix],
    modules,
    cables,
    snapshots: buildSnapshots(base, [
      { name: 'ACID LOCK' },
      { name: 'BUILDUP NO KICK', overrides: { 'mix_1.row1_mix': 0.0, 'vcf_1.cutoff': 0.72, 'vcf_1.res': 0.86, 'fx_1.mix': 0.56 } },
      { name: 'WAREHOUSE DROP', overrides: { 'mix_1.row1_mix': 0.96, 'vcf_1.cutoff': 0.62, 'vcf_1.drive': 0.88 } },
      { name: 'DUB BREAK', overrides: { 'vcf_1.cutoff': 0.34, 'fx_1.feedback': 0.82, 'fx_1.mix': 0.60 } },
      { name: 'DEEP SUB', overrides: { 'vco_1.morph': 0.24, 'vcf_1.cutoff': 0.28, 'vcf_1.res': 0.34 } },
      { name: 'SQUARE SCREAM', overrides: { 'vco_1.morph': 0.96, 'vcf_1.cutoff': 0.84, 'vcf_1.res': 0.88 } },
      { name: 'TIGHT MINIMAL', overrides: { 'env_1.decay': 0.16, 'fx_1.mix': 0.14 } },
      { name: 'FULL OVERDRIVE', overrides: { 'vcf_1.cutoff': 0.90, 'vcf_1.res': 0.90, 'vcf_1.drive': 0.95, 'env_1.decay': 0.46 } }
    ]),
    playerMacros: [
      { id: 'm_cut', label: '303 CUT', nodeId: 'vcf_1', paramId: 'cutoff', color: C1 },
      { id: 'm_res', label: '303 RES', nodeId: 'vcf_1', paramId: 'res', color: C2 },
      { id: 'm_k', label: 'KICK', nodeId: 'mix_1', paramId: 'row1_mix', color: C0 },
      { id: 'm_fx', label: 'DUB FX', nodeId: 'fx_1', paramId: 'mix', color: C3 }
    ]
  });
}

function createLiveSet16Ambient3DGarden(): MxrScene {
  const rackGen: MxrRack = {
    id: 'rack_amb_gen',
    title: 'GENERATIVE CLOCK · S&H · LFO',
    hpWidth: 102,
    position: [0.0, 1.16, -0.36],
    rotation: [-0.34, 0.0, 0.0]
  };
  const rackVoices: MxrRack = {
    id: 'rack_amb_voices',
    title: 'DUAL SHIMMER VOICES · DUAL 3D PANNER · HALL',
    hpWidth: 158,
    position: [0.0, 1.44, -0.46],
    rotation: [-0.10, 0.0, 0.0]
  };
  const modules = [
    ...packRack(rackGen, [
      { id: 'clk_1', typeId: 'MasterClockDivider', accentColor: C2, params: { bpm: bpmNorm(86), swing: 0.08, div_a: 0.25, euclid_k: 0.34, run: 1.0 } },
      { id: 'nsh_1', typeId: 'NoiseSampleHold', accentColor: C1, params: { slew_rise: 0.68, slew_fall: 0.74, level: 0.34, noise_color: 0.5 } },
      { id: 'qtz_1', typeId: 'CVQuantizer', accentColor: C4, params: { scale: 0.4, root: 0.1818, octave: 0.6667, bypass: 0.0 } }, // D Minor Pentatonic
      { id: 'lfo_1', typeId: 'WavetableVCLFO', accentColor: C3, params: { rate: 0.14, shape: 0.06, bipolar: 1.0, sync_mode: 0.0 } },
      { id: 'lfo_2', typeId: 'WavetableVCLFO', accentColor: C0, params: { rate: 0.21, shape: 0.18, phase: 0.25, bipolar: 1.0, sync_mode: 0.0 } },
      { id: 'eseq_1', typeId: 'StepEuclideanSeq', accentColor: C0, params: { steps: 0.7333, pulses: 0.3125, rotate: 0.0, gate_len: 0.72, scale_span: 0.45, run: 1.0, euclid_mode: 1.0 } }
    ]),
    ...packRack(rackVoices, [
      { id: 'vco_1', typeId: 'WavetableVCO', title: 'PAD DRONE', accentColor: C0, params: { coarse: 0.2917, morph: 0.26, fm_depth: 0.12, sub_oct: 0.5 } },
      { id: 'vco_2', typeId: 'WavetableVCO', title: 'BELL MELODY', accentColor: C3, params: { coarse: 0.5, morph: 0.18, fm_depth: 0.26, sub_oct: 0.0 } },
      { id: 'vcf_1', typeId: 'MultiModeLadderFilter', accentColor: C1, params: { cutoff: 0.48, res: 0.38, drive: 0.16, env_amt: 0.64, mode: 0.0 } },
      { id: 'env_1', typeId: 'EnvelopeADSR', accentColor: C3, params: { attack: 0.34, decay: 0.62, sustain: 0.28, release: 0.76 } },
      { id: 'vca_1', typeId: 'DualVCA', accentColor: C0, params: { gain_a: 0.56, gain_b: 0.74, curve: 0.55 } },
      { id: 'pan_1', typeId: 'SpatialPanner3D', title: 'PAD ORBIT', accentColor: C4, params: { pos_x: 0.4, pos_y: 0.6, pos_z: 0.45, spread: 0.90, orbit_auto: 1.0 } },
      { id: 'pan_2', typeId: 'SpatialPanner3D', title: 'BELL ORBIT', accentColor: C2, params: { pos_x: 0.6, pos_y: 0.7, pos_z: 0.25, spread: 0.95, orbit_auto: 1.0 } },
      { id: 'fx_1', typeId: 'StereoDelayReverb', accentColor: C2, params: { delay_time: 0.48, feedback: 0.64, reverb_size: 0.90, mix: 0.62, ping_pong: 1.0 } }
    ]),
    makeSpatialNode('orb_1', 'SnapshotMorphOrb', [0.76, 1.24, -0.02], C3, { orb_x: 0.3, orb_y: 0.4, orb_z: 0.3, cv_depth: 0.55, active: 1.0 }),
    makeSpatialNode('rib_1', 'AirRibbonTheremin', [-0.76, 1.24, -0.02], C1, { pos_x: 0.5, height_y: 0.5, pressure: 0.0, antenna: 0.4, quantize: 1.0, hold: 0.0 }),
    ...makeMonitors(0.86, 1.44, -0.48)
  ];
  const cables: MxrCable[] = [
    cable('l16_clk_sh', 'clk_1', 'euclid_out', 'nsh_1', 'trig_in', C2),
    cable('l16_clk_eq', 'clk_1', 'div_out', 'eseq_1', 'clk_in', C2),
    cable('l16_sh_qtz', 'nsh_1', 'sh_out', 'qtz_1', 'voct_in', C1),
    cable('l16_rib_tr', 'rib_1', 'voct_out', 'qtz_1', 'transpose_cv', C1),
    cable('l16_q_v2', 'qtz_1', 'voct_out', 'vco_2', 'voct_in', C4),
    cable('l16_q_env', 'qtz_1', 'trig_out', 'env_1', 'gate_in', C3),
    cable('l16_eq_v1', 'eseq_1', 'voct_out', 'vco_1', 'voct_in', C0),
    cable('l16_l1_m1', 'lfo_1', 'lfo_out', 'vco_1', 'morph_cv', C3),
    cable('l16_l2_cf', 'lfo_2', 'lfo_out', 'vcf_1', 'cutoff_cv', C0),
    cable('l16_l1_ox', 'lfo_1', 'lfo_out', 'orb_1', 'x_cv', C3),
    cable('l16_l2_oy', 'lfo_2', 'lfo_out', 'orb_1', 'y_cv', C0),
    // Pad Voice -> VCF -> VCA Ch A (continuous breathing drone) -> Pan 1
    cable('l16_v1_f', 'vco_1', 'out', 'vcf_1', 'in', C0),
    cable('l16_f_va', 'vcf_1', 'out', 'vca_1', 'in_a', C1),
    cable('l16_va_p1', 'vca_1', 'out_a', 'pan_1', 'in', C4),
    // Bell Voice -> VCA Ch B (gated generative melody) -> Pan 2
    cable('l16_v2_vb', 'vco_2', 'out', 'vca_1', 'in_b', C3),
    cable('l16_e_vb', 'env_1', 'env_out', 'vca_1', 'cv_b', C3),
    cable('l16_vb_p2', 'vca_1', 'out_b', 'pan_2', 'in', C2),
    cable('l16_sl_p2z', 'nsh_1', 'slew_out', 'pan_2', 'z_cv', C1),
    // Dual stereo spatial streams summed into Master Stereo Hall
    cable('l16_p1l', 'pan_1', 'out_l', 'fx_1', 'in_l', C4),
    cable('l16_p1r', 'pan_1', 'out_r', 'fx_1', 'in_r', C4),
    cable('l16_p2l', 'pan_2', 'out_l', 'fx_1', 'in_l', C2),
    cable('l16_p2r', 'pan_2', 'out_r', 'fx_1', 'in_r', C2),
    ...wireStereoToMonitors('l16', 'fx_1', 'out_l', 'fx_1', 'out_r')
  ];
  const base = {
    'vco_1.morph': 0.26,
    'vco_2.morph': 0.18,
    'vco_2.fm_depth': 0.26,
    'vcf_1.cutoff': 0.48,
    'env_1.attack': 0.34,
    'env_1.release': 0.76,
    'fx_1.feedback': 0.64,
    'fx_1.reverb_size': 0.90,
    'fx_1.mix': 0.62
  };
  return makeSceneBase({
    title: '16 Ambient 3D Garden',
    bpm: 86,
    prngSeed: 116,
    stageSkinId: 'pastel_ceramic',
    racks: [rackGen, rackVoices],
    modules,
    cables,
    snapshots: buildSnapshots(base, [
      { name: 'MORNING DEW' },
      { name: 'GLASS CHIMES', overrides: { 'vco_2.fm_depth': 0.62, 'env_1.attack': 0.04, 'vcf_1.cutoff': 0.66 } },
      { name: 'DEEP OCEAN', overrides: { 'vcf_1.cutoff': 0.24, 'vco_1.morph': 0.12, 'fx_1.reverb_size': 0.96 } },
      { name: 'WARM BLOOM', overrides: { 'vco_1.morph': 0.56, 'vcf_1.cutoff': 0.62, 'env_1.attack': 0.58 } },
      { name: 'INFINITE MIST', overrides: { 'fx_1.feedback': 0.86, 'fx_1.reverb_size': 0.98, 'fx_1.mix': 0.76 } },
      { name: 'SOFT HARP', overrides: { 'env_1.attack': 0.02, 'vco_2.morph': 0.44, 'fx_1.mix': 0.48 } },
      { name: 'SOLAR SWELL', overrides: { 'vco_1.morph': 0.72, 'vcf_1.cutoff': 0.74, 'fx_1.feedback': 0.74 } },
      { name: 'STARLIGHT', overrides: { 'vco_2.fm_depth': 0.74, 'vcf_1.cutoff': 0.80, 'fx_1.reverb_size': 0.95, 'fx_1.mix': 0.70 } }
    ]),
    playerMacros: [
      { id: 'm_cut', label: 'PAD CUT', nodeId: 'vcf_1', paramId: 'cutoff', color: C1 },
      { id: 'm_fm', label: 'BELL FM', nodeId: 'vco_2', paramId: 'fm_depth', color: C3 },
      { id: 'm_sp', label: 'HALL', nodeId: 'fx_1', paramId: 'reverb_size', color: C4 },
      { id: 'm_mx', label: 'FX MIX', nodeId: 'fx_1', paramId: 'mix', color: C0 }
    ]
  });
}

function createLiveSet17PolyphonicMultiVoice(): MxrScene {
  // User Request #1: True Polyphonic 3-Voice Harmonized Chord Synth + Independent Acid Bassline + Full Drums + Live Ribbon Chord Transposition!
  const rackCtrl: MxrRack = {
    id: 'rack_poly_ctrl',
    title: 'MASTER CLOCK · GROOVE · CHORD SEQ · DRUMS',
    hpWidth: 142,
    position: [0.0, 1.16, -0.34],
    rotation: [-0.38, 0.0, 0.0]
  };
  const rackChords: MxrRack = {
    id: 'rack_poly_chords',
    title: '3-VOICE HARMONIZED POLY CHORD BANK (ROOT · m3 · P5)',
    hpWidth: 166,
    position: [0.0, 1.44, -0.44],
    rotation: [-0.10, 0.0, 0.0]
  };
  const rackBassMix: MxrRack = {
    id: 'rack_poly_bass_mix',
    title: 'MONO BASS VOICE · MASTER MIXER · STEREO FX',
    hpWidth: 130,
    position: [0.96, 1.30, -0.14],
    rotation: [-0.20, -0.58, 0.0]
  };

  const grooveCells: number[][] = [
    [2, 0, 0, 0, 1, 0, 0, 0, 2, 0, 0, 0, 1, 0, 1, 0],
    [0, 0, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 2, 0, 0, 1],
    [1, 0, 2, 0, 1, 0, 2, 1, 1, 0, 2, 0, 1, 1, 2, 1],
    [2, 0, 1, 0, 0, 1, 2, 0, 1, 0, 1, 1, 0, 2, 1, 0]
  ];

  const modules = [
    ...packRack(rackCtrl, [
      { id: 'clk_1', typeId: 'MasterClockDivider', accentColor: C2, params: { bpm: bpmNorm(120), swing: 0.14, div_a: 0.25, run: 1.0 } },
      { id: 'seq_main', typeId: 'MatrixSeq16x4', title: 'DRUM & BASS SEQ', accentColor: C0, params: { swing: 0.14, gate_len: 0.46, transpose: 0.5, accent: 0.78, run: 1.0, preset: 0.0 }, seqCells: grooveCells },
      { id: 'eseq_chord', typeId: 'StepEuclideanSeq', title: 'CHORD PROG SEQ', accentColor: C3, params: { steps: 0.5, pulses: 0.3125, rotate: 0.0, gate_len: 0.78, scale_span: 0.42, run: 1.0, euclid_mode: 1.0 } },
      { id: 'qtz_chord', typeId: 'CVQuantizer', title: 'CHORD QUANT', accentColor: C4, params: { scale: 0.2, root: 0.4545, octave: 0.5, bypass: 0.0 } }, // F Minor
      { id: 'kick_1', typeId: 'OneshotSampler', accentColor: C1, params: { pitch: 0.47, decay: 0.78, drive: 0.44, bank: 0.0 } },
      { id: 'snare_1', typeId: 'OneshotSampler', accentColor: C2, params: { pitch: 0.52, decay: 0.54, drive: 0.30, bank: 0.34 } },
      { id: 'hat_1', typeId: 'OneshotSampler', accentColor: C4, params: { pitch: 0.58, decay: 0.34, drive: 0.16, bank: 0.67 } }
    ]),
    ...packRack(rackChords, [
      { id: 'vco_c1', typeId: 'WavetableVCO', title: 'CHORD ROOT', accentColor: C0, params: { coarse: 0.5000, fine: 0.50, morph: 0.38, fm_depth: 0.0, sub_oct: 0.0 } },
      { id: 'vco_c2', typeId: 'WavetableVCO', title: 'CHORD +m3', accentColor: C3, params: { coarse: 0.5625, fine: 0.53, morph: 0.48, fm_depth: 0.0, sub_oct: 0.0 } }, // +3 semitones
      { id: 'vco_c3', typeId: 'WavetableVCO', title: 'CHORD +P5', accentColor: C4, params: { coarse: 0.6458, fine: 0.47, morph: 0.32, fm_depth: 0.0, sub_oct: 0.0 } }, // +7 semitones
      { id: 'mix_chord', typeId: 'MatrixMixer', title: 'CHORD VOICING MIX', accentColor: C0, params: { row1_mix: 0.64, row2_mix: 0.58, row3_mix: 0.56, row4_mix: 0.0, cross_tilt: 0.92, bipolar_mode: 0.0 } },
      { id: 'vcf_chord', typeId: 'MultiModeLadderFilter', title: 'CHORD VCF', accentColor: C1, params: { cutoff: 0.56, res: 0.36, drive: 0.22, env_amt: 0.72, mode: 0.0 } },
      { id: 'env_chord', typeId: 'EnvelopeADSR', title: 'CHORD ADSR', accentColor: C3, params: { attack: 0.16, decay: 0.56, sustain: 0.44, release: 0.58 } },
      { id: 'vca_main', typeId: 'DualVCA', title: 'CHORD / BASS VCA', accentColor: C0, params: { gain_a: 0.76, gain_b: 0.82, curve: 0.62 } }
    ]),
    ...packRack(rackBassMix, [
      { id: 'vco_bass', typeId: 'WavetableVCO', title: 'MONO BASS', accentColor: C2, params: { coarse: 0.50, morph: 0.70, fm_depth: 0.14, sub_oct: 0.5 } },
      { id: 'vcf_bass', typeId: 'MultiModeLadderFilter', title: 'BASS VCF', accentColor: C1, params: { cutoff: 0.42, res: 0.54, drive: 0.38, env_amt: 0.86, mode: 0.0 } },
      { id: 'env_bass', typeId: 'EnvelopeADSR', title: 'BASS ADSR', accentColor: C2, params: { attack: 0.03, decay: 0.34, sustain: 0.16, release: 0.24 } },
      { id: 'mix_master', typeId: 'MatrixMixer', title: 'MASTER 4-BUS MIX', accentColor: C4, params: { row1_mix: 0.86, row2_mix: 0.66, row3_mix: 0.76, row4_mix: 0.78, cross_tilt: 0.90, bipolar_mode: 0.0 } },
      { id: 'fx_1', typeId: 'StereoDelayReverb', accentColor: C0, params: { delay_time: 0.34, feedback: 0.44, reverb_size: 0.68, mix: 0.34, ping_pong: 1.0 } }
    ]),
    // Ribbon transposes ALL 3 chord VCOs live in key via qtz_chord.transpose_cv!
    makeSpatialNode('rib_1', 'AirRibbonTheremin', [-0.84, 1.24, -0.02], C1, { pos_x: 0.50, height_y: 0.50, pressure: 0.0, antenna: 0.25, quantize: 1.0, hold: 0.0 }),
    makeSpatialNode('orb_1', 'SnapshotMorphOrb', [-0.74, 1.18, 0.26], C3, { orb_x: 0.25, orb_y: 0.35, orb_z: 0.2, cv_depth: 0.25, active: 0.0 }),
    ...makeMonitors(0.88, 1.50, -0.52)
  ];

  const cables: MxrCable[] = [
    // Master Clock -> Groove Seq (16th) & Chord Seq (quarter-note /4 harmonic progression!)
    cable('l17_clk_s', 'clk_1', 'clk_1x', 'seq_main', 'clk_in', C2),
    cable('l17_clk_c', 'clk_1', 'div_out', 'eseq_chord', 'clk_in', C3),
    // Drums
    cable('l17_k', 'seq_main', 'row1_trig', 'kick_1', 'trig_in', C1),
    cable('l17_s', 'seq_main', 'row2_trig', 'snare_1', 'trig_in', C2),
    cable('l17_h', 'seq_main', 'row3_trig', 'hat_1', 'trig_in', C4),
    // Polyphonic 3-Voice Chord Bus (All 3 VCOs track shared quantized pitch + Ribbon transpose!)
    cable('l17_cp_q', 'eseq_chord', 'voct_out', 'qtz_chord', 'voct_in', C3),
    cable('l17_rib_tr', 'rib_1', 'voct_out', 'qtz_chord', 'transpose_cv', C1),
    cable('l17_qc1', 'qtz_chord', 'voct_out', 'vco_c1', 'voct_in', C0),
    cable('l17_qc2', 'qtz_chord', 'voct_out', 'vco_c2', 'voct_in', C3),
    cable('l17_qc3', 'qtz_chord', 'voct_out', 'vco_c3', 'voct_in', C4),
    cable('l17_cg_e', 'eseq_chord', 'gate_out', 'env_chord', 'gate_in', C3),
    cable('l17_c1m', 'vco_c1', 'out', 'mix_chord', 'in_1', C0),
    cable('l17_c2m', 'vco_c2', 'out', 'mix_chord', 'in_2', C3),
    cable('l17_c3m', 'vco_c3', 'out', 'mix_chord', 'in_3', C4),
    cable('l17_cm_f', 'mix_chord', 'out_a', 'vcf_chord', 'in', C0),
    cable('l17_ec_f', 'env_chord', 'env_out', 'vcf_chord', 'env_cv', C3),
    cable('l17_fc_va', 'vcf_chord', 'out', 'vca_main', 'in_a', C1),
    cable('l17_ec_va', 'env_chord', 'env_out', 'vca_main', 'cv_a', C3),
    // Independent Mono Acid Bassline
    cable('l17_bp', 'seq_main', 'row4_voct', 'vco_bass', 'voct_in', C2),
    cable('l17_bg', 'seq_main', 'row4_gate', 'env_bass', 'gate_in', C2),
    cable('l17_bv_f', 'vco_bass', 'out', 'vcf_bass', 'in', C2),
    cable('l17_eb_f', 'env_bass', 'env_out', 'vcf_bass', 'env_cv', C2),
    cable('l17_fb_vb', 'vcf_bass', 'out', 'vca_main', 'in_b', C1),
    cable('l17_eb_vb', 'env_bass', 'env_out', 'vca_main', 'cv_b', C2),
    // Master 4-Bus Mix: IN1=Kick, IN2=Snare+Hat, IN3=3-Voice Chords, IN4=Mono Bass
    cable('l17_m_k', 'kick_1', 'out', 'mix_master', 'in_1', C1),
    cable('l17_m_s', 'snare_1', 'out', 'mix_master', 'in_2', C2),
    cable('l17_m_h', 'hat_1', 'out', 'mix_master', 'in_2', C4),
    cable('l17_m_ch', 'vca_main', 'out_a', 'mix_master', 'in_3', C0),
    cable('l17_m_bs', 'vca_main', 'out_b', 'mix_master', 'in_4', C2),
    cable('l17_fxl', 'mix_master', 'out_a', 'fx_1', 'in_l', C0),
    cable('l17_fxr', 'mix_master', 'out_b', 'fx_1', 'in_r', C3),
    ...wireStereoToMonitors('l17', 'fx_1', 'out_l', 'fx_1', 'out_r')
  ];

  const base = {
    'vcf_chord.cutoff': 0.56,
    'vcf_chord.res': 0.36,
    'env_chord.attack': 0.16,
    'env_chord.release': 0.58,
    'vco_c2.coarse': 0.5625,
    'vco_c3.coarse': 0.6458,
    'vcf_bass.cutoff': 0.42,
    'vcf_bass.res': 0.54,
    'mix_master.row3_mix': 0.76,
    'mix_master.row4_mix': 0.78,
    'fx_1.mix': 0.34
  };
  return makeSceneBase({
    title: '17 Polyphonic Multi-Voice',
    bpm: 120,
    prngSeed: 117,
    stageSkinId: 'studio_metal',
    racks: [rackCtrl, rackChords, rackBassMix],
    modules,
    cables,
    snapshots: buildSnapshots(base, [
      { name: 'MINOR TRIAD' },
      { name: 'MAJOR LIFT', overrides: { 'vco_c2.coarse': 0.5833, 'vcf_chord.cutoff': 0.68 } }, // +4st Major 3rd!
      { name: 'SUS4 DREAM', overrides: { 'vco_c2.coarse': 0.6042, 'vcf_chord.cutoff': 0.64, 'fx_1.mix': 0.52 } }, // +5st Sus4!
      { name: 'HOUSE STAB', overrides: { 'env_chord.attack': 0.02, 'env_chord.release': 0.24, 'vcf_chord.cutoff': 0.74 } },
      { name: 'DEEP PAD', overrides: { 'env_chord.attack': 0.46, 'vcf_chord.cutoff': 0.36, 'fx_1.mix': 0.56 } },
      { name: 'ACID BASS SOLO', overrides: { 'mix_master.row3_mix': 0.24, 'vcf_bass.cutoff': 0.72, 'vcf_bass.res': 0.78 } },
      { name: 'CHORDS BREAK', overrides: { 'mix_master.row4_mix': 0.16, 'vcf_chord.cutoff': 0.78, 'fx_1.mix': 0.58 } },
      { name: 'FULL ANTHEM', overrides: { 'vcf_chord.cutoff': 0.84, 'vcf_bass.cutoff': 0.66, 'mix_master.row3_mix': 0.88, 'mix_master.row4_mix': 0.88 } }
    ]),
    playerMacros: [
      { id: 'm_ccut', label: 'CHORD CUT', nodeId: 'vcf_chord', paramId: 'cutoff', color: C0 },
      { id: 'm_bcut', label: 'BASS CUT', nodeId: 'vcf_bass', paramId: 'cutoff', color: C2 },
      { id: 'm_clvl', label: 'CHORDS', nodeId: 'mix_master', paramId: 'row3_mix', color: C3 },
      { id: 'm_fx', label: 'FX MIX', nodeId: 'fx_1', paramId: 'mix', color: C4 }
    ]
  });
}

function createLiveSet18ProPerformanceRig(): MxrScene {
  // User Request #2: Full-Scale Real-Time Performance Live Rig (29 Modules <= 32 DSP telemetry cap!)
  // 4-Rack Cockpit + Wireless Portal Bus + 32-Step Serial Seq + Dual Synth Voices + Full Drum Submix + 3D Panner + Dual Perc Pods + Air Ribbon + 8-Scene Morph Orb
  const rackCmd: MxrRack = {
    id: 'rack_cmd',
    title: 'COMMAND DECK · 32-STEP SERIAL + EUCLID ARP',
    hpWidth: 120,
    position: [0.0, 1.16, -0.32],
    rotation: [-0.42, 0.0, 0.0]
  };
  const rackSynths: MxrRack = {
    id: 'rack_synths',
    title: 'DUAL SYNTH ENGINE · ACID BASS + FM LEAD',
    hpWidth: 164,
    position: [0.0, 1.44, -0.44],
    rotation: [-0.10, 0.0, 0.0]
  };
  const rackDrums: MxrRack = {
    id: 'rack_drums',
    title: 'LEFT WING · DRUMS & CHORD STAB -> PORTAL TX',
    hpWidth: 118,
    position: [-0.98, 1.28, -0.10],
    rotation: [-0.22, 0.58, 0.0]
  };
  const rackFx: MxrRack = {
    id: 'rack_fx',
    title: 'RIGHT WING · PORTAL RX · 3D PAN · MASTER MIX & FX',
    hpWidth: 104,
    position: [0.98, 1.28, -0.10],
    rotation: [-0.22, -0.58, 0.0]
  };

  const barA: number[][] = [
    [2, 0, 0, 0, 2, 0, 0, 0, 2, 0, 0, 0, 2, 0, 0, 0],
    [0, 0, 0, 0, 2, 0, 0, 1, 0, 0, 0, 0, 2, 0, 0, 0],
    [1, 0, 2, 1, 1, 0, 2, 0, 1, 1, 2, 0, 1, 0, 2, 1],
    [2, 0, 1, 1, 0, 1, 2, 0, 1, 0, 1, 1, 0, 2, 1, 0]
  ];
  const barB: number[][] = [
    [2, 0, 0, 0, 2, 0, 0, 1, 2, 0, 0, 0, 1, 0, 2, 0],
    [0, 0, 0, 0, 2, 0, 0, 0, 0, 1, 0, 0, 2, 1, 2, 1],
    [1, 1, 2, 1, 1, 0, 2, 1, 1, 1, 2, 1, 2, 1, 2, 2],
    [2, 0, 1, 2, 0, 2, 1, 0, 2, 1, 0, 2, 1, 2, 1, 2]
  ];

  const modules = [
    ...packRack(rackCmd, [
      { id: 'clk_1', typeId: 'MasterClockDivider', accentColor: C2, params: { bpm: bpmNorm(128), swing: 0.12, div_a: 0.25, euclid_k: 0.34, run: 1.0 } },
      { id: 'seq_a', typeId: 'MatrixSeq16x4', title: 'LIVE BAR 1', accentColor: C0, params: { swing: 0.12, gate_len: 0.46, transpose: 0.5, accent: 0.84, run: 1.0, preset: 0.0 }, seqCells: barA, seqSerialNextId: 'seq_b' },
      { id: 'seq_b', typeId: 'MatrixSeq16x4', title: 'LIVE BAR 2', accentColor: C1, params: { swing: 0.12, gate_len: 0.48, transpose: 0.5417, accent: 0.88, run: 1.0, preset: 0.34 }, seqCells: barB },
      { id: 'eseq_1', typeId: 'StepEuclideanSeq', title: '12-ST ARP SEQ', accentColor: C3, params: { steps: 0.7333, pulses: 0.4375, rotate: 0.1333, gate_len: 0.42, scale_span: 0.65, run: 1.0, euclid_mode: 1.0 } }
    ]),
    ...packRack(rackSynths, [
      { id: 'qtz_1', typeId: 'CVQuantizer', title: 'ARP QUANT', accentColor: C4, params: { scale: 0.4, root: 0.4545, octave: 0.6667, bypass: 0.0 } },
      { id: 'vco_1', typeId: 'WavetableVCO', title: 'ACID BASS VCO', accentColor: C0, params: { coarse: 0.50, morph: 0.68, fm_depth: 0.18, sub_oct: 0.5 } },
      { id: 'vcf_1', typeId: 'MultiModeLadderFilter', title: 'BASS VCF', accentColor: C1, params: { cutoff: 0.46, res: 0.62, drive: 0.42, env_amt: 0.86, mode: 0.0 } },
      { id: 'env_1', typeId: 'EnvelopeADSR', title: 'BASS ADSR', accentColor: C2, params: { attack: 0.03, decay: 0.34, sustain: 0.18, release: 0.24 } },
      { id: 'vco_2', typeId: 'WavetableVCO', title: 'FM LEAD VCO', accentColor: C3, params: { coarse: 0.50, morph: 0.48, fm_depth: 0.32, fm_mode: 1.0, sub_oct: 0.0 } },
      { id: 'vcf_2', typeId: 'MultiModeLadderFilter', title: 'LEAD VCF', accentColor: C4, params: { cutoff: 0.62, res: 0.48, drive: 0.26, env_amt: 0.78, mode: 0.3333 } },
      { id: 'env_2', typeId: 'EnvelopeADSR', title: 'LEAD ADSR', accentColor: C3, params: { attack: 0.04, decay: 0.36, sustain: 0.22, release: 0.40 } },
      { id: 'vca_voices', typeId: 'DualVCA', title: 'BASS / LEAD VCA', accentColor: C0, params: { gain_a: 0.84, gain_b: 0.72, curve: 0.64 } }
    ]),
    ...packRack(rackDrums, [
      { id: 'kick_1', typeId: 'OneshotSampler', accentColor: C1, params: { pitch: 0.47, decay: 0.78, drive: 0.52, bank: 0.0 } },
      { id: 'snare_1', typeId: 'OneshotSampler', accentColor: C2, params: { pitch: 0.52, decay: 0.54, drive: 0.36, bank: 0.34 } },
      { id: 'hat_1', typeId: 'OneshotSampler', accentColor: C4, params: { pitch: 0.58, decay: 0.32, drive: 0.20, bank: 0.67 } },
      { id: 'chord_1', typeId: 'OneshotSampler', accentColor: C3, params: { pitch: 0.50, decay: 0.64, drive: 0.28, bank: 1.0 } },
      { id: 'mix_drums', typeId: 'MatrixMixer', title: 'DRUM SUBMIX', accentColor: C1, params: { row1_mix: 0.90, row2_mix: 0.70, row3_mix: 0.56, row4_mix: 0.52, cross_tilt: 0.90, bipolar_mode: 0.0 } },
      { id: 'tx_drums', typeId: 'PortalBus', title: 'DRUMS TX A', accentColor: C1, params: { gain: 0.70, channel: 0.0, mode: 0.0 } }
    ]),
    ...packRack(rackFx, [
      { id: 'rx_drums', typeId: 'PortalBus', title: 'DRUMS RX A', accentColor: C1, params: { gain: 0.70, channel: 0.0, mode: 1.0 } },
      { id: 'lfo_1', typeId: 'WavetableVCLFO', accentColor: C4, params: { rate: 0.24, shape: 0.14, bipolar: 1.0, sync_mode: 0.0 } },
      { id: 'pan_1', typeId: 'SpatialPanner3D', title: '3D LEAD ORBIT', accentColor: C3, params: { pos_x: 0.5, pos_y: 0.55, pos_z: 0.30, spread: 0.88, orbit_auto: 1.0 } },
      { id: 'mix_master', typeId: 'MatrixMixer', title: 'MASTER CONSOLE', accentColor: C0, params: { row1_mix: 0.88, row2_mix: 0.82, row3_mix: 0.68, row4_mix: 0.76, cross_tilt: 0.90, bipolar_mode: 0.0 } },
      { id: 'fx_1', typeId: 'StereoDelayReverb', title: 'MASTER DUB HALL', accentColor: C2, params: { delay_time: 0.28, feedback: 0.46, reverb_size: 0.64, mix: 0.34, ping_pong: 1.0 } }
    ]),
    // Live Spatial Performance Instruments positioned in an ergonomic cockpit arc
    makeSpatialNode('orb_1', 'SnapshotMorphOrb', [0.64, 1.18, 0.20], C3, { orb_x: 0.2, orb_y: 0.3, orb_z: 0.2, cv_depth: 0.25, active: 0.0 }),
    makeSpatialNode('rib_1', 'AirRibbonTheremin', [-0.64, 1.20, 0.20], C1, { pos_x: 0.5, height_y: 0.5, pressure: 0.0, antenna: 0.3, quantize: 1.0, hold: 0.0 }),
    makeSpatialNode('perc_1', 'SpatialPercPads', [-0.34, 1.12, 0.24], C2, { tune: 0.26, decay: 0.60, tone: 0.54, pad_select: 0.0 }),
    makeSpatialNode('perc_2', 'SpatialPercPads', [0.34, 1.12, 0.24], C4, { tune: 0.74, decay: 0.40, tone: 0.76, pad_select: 0.67 }),
    ...makeMonitors(0.92, 1.56, -0.54)
  ];

  const cables: MxrCable[] = [
    // Clocks
    cable('l18_clk_seq', 'clk_1', 'clk_1x', 'seq_a', 'clk_in', C2),
    cable('l18_clk_arp', 'clk_1', 'clk_1x', 'eseq_1', 'clk_in', C3),
    // Drums & Stab -> Drum Submix -> Wireless Portal Bus A TX
    cable('l18_k', 'seq_a', 'row1_trig', 'kick_1', 'trig_in', C1),
    cable('l18_s', 'seq_a', 'row2_trig', 'snare_1', 'trig_in', C2),
    cable('l18_h', 'seq_a', 'row3_trig', 'hat_1', 'trig_in', C4),
    cable('l18_c_tr', 'clk_1', 'div_out', 'chord_1', 'trig_in', C3),
    cable('l18_c_p', 'eseq_1', 'voct_out', 'chord_1', 'voct_in', C3),
    cable('l18_dk', 'kick_1', 'out', 'mix_drums', 'in_1', C1),
    cable('l18_ds', 'snare_1', 'out', 'mix_drums', 'in_2', C2),
    cable('l18_dh', 'hat_1', 'out', 'mix_drums', 'in_3', C4),
    cable('l18_dc', 'chord_1', 'out', 'mix_drums', 'in_4', C3),
    cable('l18_d_tx', 'mix_drums', 'out_a', 'tx_drums', 'in', C1),
    // Voice 1: 32-Step Acid Bass
    cable('l18_bp', 'seq_a', 'row4_voct', 'vco_1', 'voct_in', C0),
    cable('l18_bg', 'seq_a', 'row4_gate', 'env_1', 'gate_in', C2),
    cable('l18_v1_f1', 'vco_1', 'out', 'vcf_1', 'in', C0),
    cable('l18_e1_f1', 'env_1', 'env_out', 'vcf_1', 'env_cv', C2),
    cable('l18_f1_va', 'vcf_1', 'out', 'vca_voices', 'in_a', C1),
    cable('l18_e1_va', 'env_1', 'env_out', 'vca_voices', 'cv_a', C2),
    // Voice 2: 12-Step Euclidean FM Lead + Live Air Ribbon Transpose & Expression!
    cable('l18_ap_q', 'eseq_1', 'voct_out', 'qtz_1', 'voct_in', C3),
    cable('l18_rib_tr', 'rib_1', 'voct_out', 'qtz_1', 'transpose_cv', C1),
    cable('l18_q_v2', 'qtz_1', 'voct_out', 'vco_2', 'voct_in', C4),
    cable('l18_ag_e2', 'eseq_1', 'gate_out', 'env_2', 'gate_in', C3),
    cable('l18_lfo_fm', 'lfo_1', 'lfo_out', 'vco_2', 'fm_in', C4),
    cable('l18_rib_f2', 'rib_1', 'vib_out', 'vcf_2', 'cutoff_cv', C1),
    cable('l18_v2_f2', 'vco_2', 'out', 'vcf_2', 'in', C3),
    cable('l18_e2_f2', 'env_2', 'env_out', 'vcf_2', 'env_cv', C3),
    cable('l18_f2_vb', 'vcf_2', 'out', 'vca_voices', 'in_b', C4),
    cable('l18_e2_vb', 'env_2', 'env_out', 'vca_voices', 'cv_b', C3),
    // Right Wing: Portal RX Drums + Bass + 3D-Orbiting Lead + Dual Live Perc Pods -> Master FX -> Monitors
    cable('l18_rx_m1', 'rx_drums', 'out', 'mix_master', 'in_1', C1),
    cable('l18_bs_m2', 'vca_voices', 'out_a', 'mix_master', 'in_2', C0),
    cable('l18_sub_m2', 'vco_1', 'sub_out', 'mix_master', 'in_3', C4),
    cable('l18_p1_m4', 'perc_1', 'out', 'mix_master', 'in_4', C2),
    cable('l18_p2_m4', 'perc_2', 'out', 'mix_master', 'in_4', C4),
    cable('l18_ld_pan', 'vca_voices', 'out_b', 'pan_1', 'in', C3),
    cable('l18_lfo_py', 'lfo_1', 'inv_out', 'pan_1', 'y_cv', C4),
    cable('l18_rib_fx', 'rib_1', 'antenna_out', 'fx_1', 'mix_cv', C1),
    cable('l18_ma_fl', 'mix_master', 'out_a', 'fx_1', 'in_l', C0),
    cable('l18_mb_fr', 'mix_master', 'out_b', 'fx_1', 'in_r', C2),
    cable('l18_pl_fl', 'pan_1', 'out_l', 'fx_1', 'in_l', C3),
    cable('l18_pr_fr', 'pan_1', 'out_r', 'fx_1', 'in_r', C3),
    ...wireStereoToMonitors('l18', 'fx_1', 'out_l', 'fx_1', 'out_r')
  ];

  const base = {
    'vcf_1.cutoff': 0.46,
    'vcf_1.res': 0.62,
    'vcf_1.drive': 0.42,
    'vcf_2.cutoff': 0.62,
    'vcf_2.res': 0.48,
    'vco_2.fm_depth': 0.32,
    'mix_master.row1_mix': 0.88,
    'mix_master.row2_mix': 0.82,
    'mix_drums.row1_mix': 0.90,
    'fx_1.feedback': 0.46,
    'fx_1.reverb_size': 0.64,
    'fx_1.mix': 0.34
  };
  return makeSceneBase({
    title: '18 Pro Live Performance Rig',
    bpm: 128,
    prngSeed: 118,
    stageSkinId: 'neon_preview',
    racks: [rackCmd, rackSynths, rackDrums, rackFx],
    modules,
    cables,
    snapshots: buildSnapshots(base, [
      { name: '01 CLUB GROOVE' },
      { name: '02 INTRO FILTER', overrides: { 'vcf_1.cutoff': 0.24, 'vcf_2.cutoff': 0.34, 'mix_drums.row1_mix': 0.35, 'fx_1.mix': 0.48 } },
      { name: '03 ACID BUILDUP', overrides: { 'mix_drums.row1_mix': 0.0, 'vcf_1.cutoff': 0.74, 'vcf_1.res': 0.86, 'fx_1.feedback': 0.72, 'fx_1.mix': 0.56 } },
      { name: '04 PEAK DROP', overrides: { 'mix_drums.row1_mix': 0.96, 'vcf_1.cutoff': 0.68, 'vcf_1.drive': 0.86, 'vcf_2.cutoff': 0.82 } },
      { name: '05 DUB BREAKDOWN', overrides: { 'mix_master.row1_mix': 0.24, 'vcf_2.cutoff': 0.48, 'fx_1.feedback': 0.84, 'fx_1.reverb_size': 0.92, 'fx_1.mix': 0.66 } },
      { name: '06 FM RAVE', overrides: { 'vco_2.fm_depth': 0.86, 'vcf_2.cutoff': 0.88, 'vcf_2.res': 0.76, 'vcf_1.res': 0.78 } },
      { name: '07 HYPNOTIC SUB', overrides: { 'vcf_1.cutoff': 0.30, 'vcf_2.cutoff': 0.26, 'mix_master.row2_mix': 0.90 } },
      { name: '08 ARENA FINALE', overrides: { 'vcf_1.cutoff': 0.88, 'vcf_1.res': 0.84, 'vcf_1.drive': 0.92, 'vcf_2.cutoff': 0.90, 'vco_2.fm_depth': 0.68, 'fx_1.mix': 0.44 } }
    ]),
    playerMacros: [
      { id: 'm_bcut', label: 'BASS CUT', nodeId: 'vcf_1', paramId: 'cutoff', color: C1 },
      { id: 'm_lcut', label: 'LEAD CUT', nodeId: 'vcf_2', paramId: 'cutoff', color: C3 },
      { id: 'm_drm', label: 'DRUMS', nodeId: 'mix_master', paramId: 'row1_mix', color: C2 },
      { id: 'm_fx', label: 'DUB HALL', nodeId: 'fx_1', paramId: 'mix', color: C0 }
    ]
  });
}

// =============================================================================
// EXPORTED REGISTRY & HELPERS
// =============================================================================

export const SCENE_PRESETS: readonly ScenePresetEntry[] = [
  // Chapter 01 · Sound Basics
  {
    id: 'preset_tut_01_vco_drone',
    number: 1,
    label: '01 PURE VCO DRONE',
    badge: 'VCO · VCA',
    group: 'tutorials',
    category: 'basics',
    accent: C0,
    hint: 'LESSON 01 · TURN MORPH, COARSE & VCA GAIN A/B',
    createScene: createLesson01VcoDrone
  },
  {
    id: 'preset_tut_02_vcf_lfo',
    number: 2,
    label: '02 FILTER & LFO MOTION',
    badge: 'VCF · LFO',
    group: 'tutorials',
    category: 'basics',
    accent: C0,
    hint: 'LESSON 02 · SWEEP CUTOFF, RES & LFO RATE',
    createScene: createLesson02FilterLfo
  },
  {
    id: 'preset_tut_03_acid_mono',
    number: 3,
    label: '03 ACID MONO VOICE',
    badge: 'CLK · ADSR',
    group: 'tutorials',
    category: 'basics',
    accent: C0,
    hint: 'LESSON 03 · ADJUST ADSR DECAY, EUCLID K & RES',
    createScene: createLesson03AcidMono
  },
  {
    id: 'preset_tut_04_generative',
    number: 4,
    label: '04 GENERATIVE MELODY',
    badge: 'S&H · QTZ',
    group: 'tutorials',
    category: 'basics',
    accent: C0,
    hint: 'LESSON 04 · SWITCH QTZ SCALE & TURN S&H LEVEL / SLEW',
    createScene: createLesson04GenerativeMelody
  },

  // Chapter 02 · Rhythm & Groove
  {
    id: 'preset_tut_05_euclidean',
    number: 5,
    label: '05 EUCLIDEAN POLYRHYTHM',
    badge: 'EUCLID SEQ',
    group: 'tutorials',
    category: 'rhythm',
    accent: C2,
    hint: 'LESSON 05 · TURN PULSES, STEPS & ROTATE FOR POLYRHYTHMS',
    createScene: createLesson05EuclideanPolyrhythm
  },
  {
    id: 'preset_tut_06_drum_kit',
    number: 6,
    label: '06 MULTI-BANK SAMPLER',
    badge: 'VAR · VAR CV',
    group: 'tutorials',
    category: 'rhythm',
    accent: C2,
    hint: 'LESSON 06 · TURN SNARE VAR (808SD:0-24) & S&H LEVEL FOR HAT VAR CV (HH:0-12)',
    createScene: createLesson06DrumSamplerKit
  },
  {
    id: 'preset_tut_07_groovebox',
    number: 7,
    label: '07 16X4 GROOVE BOX',
    badge: 'MATRIX SEQ',
    group: 'tutorials',
    category: 'rhythm',
    accent: C2,
    hint: 'LESSON 07 · TAP 16X4 STEP PADS (OFF/ON/ACCENT) & SWITCH PAT',
    createScene: createLesson07GrooveBox
  },
  {
    id: 'preset_tut_08_64step',
    number: 8,
    label: '08 4-BAR 64-STEP CHAIN',
    badge: '4X SEQ CHAIN',
    group: 'tutorials',
    category: 'rhythm',
    accent: C2,
    hint: 'LESSON 08 · WATCH PLAYHEAD RUN 64 STEPS ACROSS BARS 1-4',
    createScene: createLesson08FourBar64Step
  },

  // Chapter 03 · FX & 3D Space
  {
    id: 'preset_tut_09_dub_fx',
    number: 9,
    label: '09 DUB CHORD & SPACE',
    badge: 'DELAY · REV',
    group: 'tutorials',
    category: 'fx_space',
    accent: C4,
    hint: 'LESSON 09 · PUSH FDBK, SPACE & TOGGLE FREEZE ON DELAY/REVERB',
    createScene: createLesson09DubChordSpace
  },
  {
    id: 'preset_tut_10_portal_bus',
    number: 10,
    label: '10 DUAL-RACK PORTAL BUS',
    badge: 'PORTAL TX/RX',
    group: 'tutorials',
    category: 'fx_space',
    accent: C4,
    hint: 'LESSON 10 · WIRELESS BUS A (AUDIO) & BUS B (GATE) LINK BOTH RACKS',
    createScene: createLesson10DualRackPortalBus
  },
  {
    id: 'preset_tut_11_panner_3d',
    number: 11,
    label: '11 360° HRTF ORBIT',
    badge: '3D PANNER',
    group: 'tutorials',
    category: 'fx_space',
    accent: C4,
    hint: 'LESSON 11 · HEAR 3D ORBIT & SWEEP POS X/Y/Z + WIDTH',
    createScene: createLesson11HrtfOrbit
  },

  // Chapter 04 · XR Instruments
  {
    id: 'preset_tut_12_ribbon_perc',
    number: 12,
    label: '12 AIR RIBBON & PERC',
    badge: 'RIBBON · PERC',
    group: 'tutorials',
    category: 'xr_instruments',
    accent: C3,
    hint: 'LESSON 12 · GLIDE AIR RIBBON & STRIKE PERC PODS (STICK / CLICK)',
    createScene: createLesson12AirRibbonPerc
  },
  {
    id: 'preset_tut_13_morph_orb',
    number: 13,
    label: '13 3D MORPH GIMBAL LAB',
    badge: 'MORPH ORB',
    group: 'tutorials',
    category: 'xr_instruments',
    accent: C3,
    hint: 'LESSON 13 · DRAG THE 3D MORPH ORB ACROSS 8 PATCH CORNERS',
    createScene: createLesson13MorphGimbalLab
  },
  {
    id: 'preset_tut_14_ribbon_morph_duo',
    number: 14,
    label: '14 RIBBON & MORPH DUO',
    badge: 'RIBBON · MORPH',
    group: 'tutorials',
    category: 'xr_instruments',
    accent: C3,
    hint: 'LESSON 14 · PLAY MELODY ON LEFT RIBBON BRIDGE WHILE MORPHING TIMBRE IN 3D ON RIGHT GIMBAL',
    createScene: createLesson14RibbonMorphDuo
  },

  // Full Live Sets (15–19)
  {
    id: 'preset_live_14_studio',
    number: 15,
    label: '15 STUDIO STANDING STAGE',
    badge: 'DEFAULT · 16M',
    group: 'live_sets',
    category: 'live_sets',
    accent: C2,
    hint: 'LIVE SET 15 · FULL STANDING GROOVE STAGE WITH RIBBON & MORPH ORB',
    createScene: createLiveSet14StudioStage
  },
  {
    id: 'preset_live_15_acid_64',
    number: 16,
    label: '16 ACID 64-STEP LIVE RIG',
    badge: '64-STEP · NEON',
    group: 'live_sets',
    category: 'live_sets',
    accent: C1,
    hint: 'LIVE SET 16 · 132 BPM 4-BAR ACID RIG · USE MORPH ORB FOR DROPS',
    createScene: createLiveSet15Acid64Rig
  },
  {
    id: 'preset_live_16_ambient',
    number: 17,
    label: '17 AMBIENT 3D GARDEN',
    badge: 'GENERATIVE 3D',
    group: 'live_sets',
    category: 'live_sets',
    accent: C4,
    hint: 'LIVE SET 17 · EVOLVING 3D AMBIENT · USE RIBBON & MORPH ORB',
    createScene: createLiveSet16Ambient3DGarden
  },
  {
    id: 'preset_live_17_poly_multi',
    number: 18,
    label: '18 POLYPHONIC MULTI-VOICE',
    badge: 'CHORD+BASS+DRM',
    group: 'live_sets',
    category: 'live_sets',
    accent: C0,
    hint: 'LIVE SET 18 · 3-VOICE CHORD + BASS + DRUMS · RIBBON TRANSPOSES CHORDS',
    createScene: createLiveSet17PolyphonicMultiVoice
  },
  {
    id: 'preset_live_18_pro_rig',
    number: 19,
    label: '19 PRO LIVE PERFORMANCE',
    badge: 'FULL ARENA · 29M',
    group: 'live_sets',
    category: 'live_sets',
    accent: C3,
    hint: 'LIVE SET 19 · 4-RACK LIVE ARENA · 32-STEP + DUAL SYNTH + DRUMS + 3D FX + ORB',
    createScene: createLiveSet18ProPerformanceRig
  }
] as const;

export function getTutorialPresetsByChapter(chapterId: TutorialChapterId): readonly ScenePresetEntry[] {
  return SCENE_PRESETS.filter((p) => p.group === 'tutorials' && p.category === chapterId);
}

export function getLiveSetPresets(): readonly ScenePresetEntry[] {
  return SCENE_PRESETS.filter((p) => p.group === 'live_sets');
}

export function getScenePresetById(id: string): ScenePresetEntry | undefined {
  return SCENE_PRESETS.find((p) => p.id === id);
}
