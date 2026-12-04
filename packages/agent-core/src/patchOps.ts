import {
  STUDIO_PALETTE_5,
  getModuleDescriptor,
  parseSampleSourceUri,
  parseSharedScene,
  type MxrCable,
  type MxrModuleNode,
  type MxrRack,
  type MxrScene,
  type StageSkinId,
  type Vec3
} from '@modularxr/scene-schema';
import {
  DEFAULT_RACK_HP,
  MAX_RACK_HP,
  auditRackOverlaps,
  autoPlaceRackModule,
  autoPlaceSpatialModule,
  compactRackModules,
  computeNewRackPose,
  isRackableModule,
  nextUniqueId
} from './layout.js';
import {
  formatParamValue,
  getDefaultParamsForModule,
  resolveMusicalParamValue,
  type MusicalParamValue
} from './units.js';

export type SeqPatternRowInput = string | number[];

export interface SeqPatternInput {
  kick?: SeqPatternRowInput;
  snare?: SeqPatternRowInput;
  hat?: SeqPatternRowInput;
  bass?: SeqPatternRowInput;
  rows?: SeqPatternRowInput[];
}

export type PatchOp =
  | {
      op: 'set_meta';
      title?: string;
      bpm?: number;
      stageSkinId?: StageSkinId;
      xrScale?: number;
      syncMasterClock?: boolean;
    }
  | {
      op: 'add_rack';
      id?: string;
      title: string;
      hpWidth?: number;
      stackAboveRackId?: string;
      position?: Vec3;
      rotation?: Vec3;
    }
  | {
      op: 'resize_rack';
      rackId: string;
      hpWidth: number;
    }
  | {
      op: 'remove_rack';
      rackId: string;
      removeModules?: boolean;
    }
  | {
      op: 'add_module';
      id?: string;
      typeId: string;
      title?: string;
      rackId?: string;
      afterModuleId?: string;
      chainMode?: 'serial' | 'parallel';
      panelFinish?: 'satin_silver' | 'matte_black';
      accentColor?: string;
      params?: Record<string, MusicalParamValue>;
      sampleSource?: string;
    }
  | {
      op: 'remove_module';
      moduleId: string;
    }
  | {
      op: 'connect';
      id?: string;
      fromNode: string;
      fromPort: string;
      toNode: string;
      toPort: string;
      color?: string;
      replaceExisting?: boolean;
    }
  | {
      op: 'disconnect';
      cableId?: string;
      toNode?: string;
      toPort?: string;
    }
  | {
      op: 'set_param';
      moduleId: string;
      paramId: string;
      value: MusicalParamValue;
    }
  | {
      op: 'set_seq_pattern';
      moduleId: string;
      pattern?: SeqPatternInput;
      preset?: number | 'P1' | 'P2' | 'P3' | 'P4';
      transposeSemitones?: number;
    }
  | {
      op: 'set_sample';
      moduleId: string;
      sourceUri: string;
      bank?: 'KICK' | 'SNARE' | 'HAT' | 'CHORD';
    }
  | {
      op: 'set_master_output';
      nodeId: string;
      portL: string;
      portR: string;
    }
  | {
      op: 'set_snapshot';
      index: number;
      name: string;
      captureCurrent?: boolean;
      params?: Record<string, number>;
    }
  | {
      op: 'set_macro';
      id?: string;
      label: string;
      nodeId: string;
      paramId: string;
      color?: string;
    };

export interface ApplyPatchOpsResult {
  scene: MxrScene;
  summary: string;
  warnings: string[];
  createdModuleIds: string[];
  createdRackIds: string[];
  createdCableIds: string[];
}

const DEFAULT_CABLE_COLORS: Record<string, string> = {
  audio: STUDIO_PALETTE_5[0].hex,
  pitch_1voct: STUDIO_PALETTE_5[0].hex,
  gate_trigger: STUDIO_PALETTE_5[2].hex,
  unipolar_cv: STUDIO_PALETTE_5[3].hex,
  bipolar_cv: STUDIO_PALETTE_5[4].hex,
  visual_cv: STUDIO_PALETTE_5[1].hex
};

function sanitizeHexColor(input: string | undefined, fallback: string): string {
  if (input && /^#[0-9a-f]{6}$/i.test(input.trim())) {
    return input.trim().toUpperCase();
  }
  return fallback;
}

function defaultPrefixForType(typeId: string): string {
  const map: Record<string, string> = {
    MasterClockDivider: 'clk',
    StepEuclideanSeq: 'eseq',
    MatrixSeq16x4: 'seq',
    CVQuantizer: 'qtz',
    WavetableVCO: 'vco',
    MultiModeLadderFilter: 'vcf',
    EnvelopeADSR: 'env',
    DualVCA: 'vca',
    WavetableVCLFO: 'lfo',
    NoiseSampleHold: 'noise',
    MatrixMixer: 'mix',
    OneshotSampler: 'smp',
    StereoDelayReverb: 'fx',
    AirRibbonTheremin: 'rib',
    SnapshotMorphOrb: 'orb',
    SpatialPercPads: 'perc',
    PortalBus: 'bus',
    SpatialPanner3D: 'pan',
    MonitorSpeaker3D: 'spk'
  };
  return map[typeId] ?? typeId.toLowerCase().slice(0, 6);
}

export function parseSeqPatternRow(input: SeqPatternRowInput): number[] {
  if (Array.isArray(input)) {
    const out = Array<number>(16).fill(0);
    for (let i = 0; i < Math.min(16, input.length); i++) {
      const v = Math.round(Number(input[i]));
      out[i] = v >= 2 ? 2 : v >= 1 ? 1 : 0;
    }
    return out;
  }
  const compact = input.replace(/[\s|_,-]/g, '');
  if (compact.length === 0 || compact.length > 16) {
    throw new Error(`Sequencer pattern row must contain 1..16 steps (got "${input}").`);
  }
  const out = Array<number>(16).fill(0);
  for (let i = 0; i < compact.length; i++) {
    const ch = compact[i]!;
    if (ch === 'X' || ch === '2' || ch === '!') out[i] = 2;
    else if (ch === 'x' || ch === '1' || ch === '*' || ch === 'o' || ch === 'O') out[i] = 1;
    else if (ch === '.' || ch === '0' || ch === '~') out[i] = 0;
    else {
      throw new Error(`Invalid sequencer step character "${ch}". Use "." (off), "x" (on), or "X" (accent).`);
    }
  }
  return out;
}

export function formatSeqPatternRow(row: readonly number[] | undefined): string {
  const out: string[] = [];
  for (let i = 0; i < 16; i++) {
    const v = row?.[i] ?? 0;
    out.push(v >= 2 ? 'X' : v >= 1 ? 'x' : '.');
  }
  return out.join('');
}

function defaultSeqCells(): number[][] {
  return [
    [2, 0, 0, 0, 1, 0, 0, 0, 2, 0, 0, 0, 1, 0, 0, 0],
    [0, 0, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 2, 0, 0, 0],
    [1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0],
    [2, 0, 0, 1, 0, 0, 1, 0, 2, 0, 0, 1, 0, 1, 0, 0]
  ];
}

function requireModule(scene: MxrScene, moduleId: string): MxrModuleNode {
  const mod = scene.modules.find((m) => m.id === moduleId);
  if (!mod) {
    const known = scene.modules.map((m) => m.id).join(', ');
    throw new Error(`Module "${moduleId}" not found. Existing modules: ${known || '(none)'}.`);
  }
  return mod;
}

function ensureSpeakerLeftBridge(scene: MxrScene, newlyConnectedNode: string, newlyConnectedPort: string): void {
  if (newlyConnectedNode !== 'spk_l' || newlyConnectedPort !== 'in_l') return;
  const spkL = scene.modules.find((m) => m.id === 'spk_l' && m.typeId === 'MonitorSpeaker3D');
  const spkR = scene.modules.find((m) => m.id === 'spk_r' && m.typeId === 'MonitorSpeaker3D');
  if (!spkL || !spkR) return;
  if (scene.masterOutput.nodeId !== 'spk_r') return;
  const spkRInLOccupied = scene.cables.some((c) => c.toNode === 'spk_r' && c.toPort === 'in_l');
  if (spkRInLOccupied) return;
  scene.cables.push({
    id: nextUniqueId(scene.cables.map((c) => c.id), 'c_spkl_bus'),
    fromNode: 'spk_l',
    fromPort: 'out_l',
    toNode: 'spk_r',
    toPort: 'in_l',
    polyChannels: 1,
    color: STUDIO_PALETTE_5[4].hex
  });
}

/**
 * Atomically executes a batch of high-level musical PatchOps against a cloned MxrScene.
 * Validates layout overlaps and full `parseSharedScene` invariants before committing.
 */
export function applyPatchOps(
  baseScene: MxrScene,
  ops: readonly PatchOp[],
  customSummary?: string
): ApplyPatchOpsResult {
  if (!Array.isArray(ops) || ops.length === 0) {
    throw new Error('ops must be a non-empty array of PatchOp objects.');
  }
  if (ops.length > 120) {
    throw new Error('A single agent turn is limited to at most 120 ops.');
  }

  const scene = structuredClone(baseScene);
  scene.racks ??= [];
  const warnings: string[] = [];
  const summaryParts: string[] = [];
  const createdModuleIds: string[] = [];
  const createdRackIds: string[] = [];
  const createdCableIds: string[] = [];

  let addedCablesCount = 0;
  let removedCablesCount = 0;
  let paramEditsCount = 0;
  let lastParamLabel = '';

  for (let i = 0; i < ops.length; i++) {
    const op = ops[i];
    if (!op || typeof op !== 'object' || typeof op.op !== 'string') {
      throw new Error(`Op[${i}] is malformed.`);
    }
    try {
      switch (op.op) {
        case 'set_meta': {
          if (op.title !== undefined) {
            scene.title = op.title.trim() || scene.title;
            summaryParts.push(`TITLE:${scene.title.slice(0, 18)}`);
          }
          if (op.bpm !== undefined) {
            if (!Number.isFinite(op.bpm) || op.bpm < 30 || op.bpm > 300) {
              throw new Error(`BPM ${op.bpm} must be within [30..300].`);
            }
            scene.bpm = Math.round(op.bpm * 10) / 10;
            if (op.syncMasterClock !== false) {
              const clampedClockBpm = Math.max(40, Math.min(220, scene.bpm));
              const norm = resolveMusicalParamValue('MasterClockDivider', 'bpm', { bpm: clampedClockBpm });
              for (const mod of scene.modules) {
                if (mod.typeId === 'MasterClockDivider') {
                  mod.params.bpm = norm;
                }
              }
            }
            summaryParts.push(`${scene.bpm} BPM`);
          }
          if (op.stageSkinId !== undefined) {
            scene.stageSkinId = op.stageSkinId;
            summaryParts.push(`SKIN:${op.stageSkinId}`);
          }
          if (op.xrScale !== undefined) {
            scene.xrScale = op.xrScale;
          }
          break;
        }

        case 'add_rack': {
          const rackId = op.id?.trim() || nextUniqueId(scene.racks.map((r) => r.id), 'rack');
          if (scene.racks.some((r) => r.id === rackId)) {
            throw new Error(`Rack id "${rackId}" already exists.`);
          }
          const hpWidth = Math.max(24, Math.min(MAX_RACK_HP, Math.round(op.hpWidth ?? DEFAULT_RACK_HP)));
          const autoPose = computeNewRackPose(scene, op.stackAboveRackId);
          const rack: MxrRack = {
            id: rackId,
            title: op.title.trim() || 'RACK',
            hpWidth,
            position: op.position ?? autoPose.position,
            rotation: op.rotation ?? autoPose.rotation
          };
          scene.racks.push(rack);
          createdRackIds.push(rackId);
          summaryParts.push(`+RACK ${rack.title}`);
          break;
        }

        case 'resize_rack': {
          const rack = scene.racks.find((r) => r.id === op.rackId);
          if (!rack) throw new Error(`Rack "${op.rackId}" not found.`);
          rack.hpWidth = Math.max(24, Math.min(MAX_RACK_HP, Math.round(op.hpWidth)));
          compactRackModules(scene, rack);
          summaryParts.push(`RESIZE ${rack.id}:${rack.hpWidth}HP`);
          break;
        }

        case 'remove_rack': {
          const idx = scene.racks.findIndex((r) => r.id === op.rackId);
          if (idx < 0) throw new Error(`Rack "${op.rackId}" not found.`);
          scene.racks.splice(idx, 1);
          if (op.removeModules) {
            const removedIds = new Set(scene.modules.filter((m) => m.rackId === op.rackId).map((m) => m.id));
            scene.modules = scene.modules.filter((m) => !removedIds.has(m.id));
            scene.cables = scene.cables.filter((c) => !removedIds.has(c.fromNode) && !removedIds.has(c.toNode));
            scene.playerMacros = scene.playerMacros.filter((m) => !removedIds.has(m.nodeId));
          } else {
            for (const m of scene.modules) {
              if (m.rackId === op.rackId) {
                m.rackId = null;
                delete m.slotX;
              }
            }
          }
          summaryParts.push(`-RACK ${op.rackId}`);
          break;
        }

        case 'add_module': {
          const desc = getModuleDescriptor(op.typeId);
          if (!desc) {
            throw new Error(`Unknown built-in module typeId "${op.typeId}". Call list_module_catalog for valid types.`);
          }
          const modId = op.id?.trim() || nextUniqueId(scene.modules.map((m) => m.id), `${defaultPrefixForType(op.typeId)}_1`);
          if (scene.modules.some((m) => m.id === modId)) {
            throw new Error(`Module id "${modId}" already exists.`);
          }
          const params = getDefaultParamsForModule(desc);
          if (op.params) {
            for (const [paramId, rawVal] of Object.entries(op.params)) {
              params[paramId] = resolveMusicalParamValue(op.typeId, paramId, rawVal as MusicalParamValue);
            }
          }
          const palettePick = STUDIO_PALETTE_5[scene.modules.length % STUDIO_PALETTE_5.length]!.hex;
          const mod: MxrModuleNode = {
            id: modId,
            typeId: op.typeId,
            ...(op.title ? { title: op.title.trim() } : {}),
            panelFinish: op.panelFinish ?? desc.panelFinish,
            accentColor: sanitizeHexColor(op.accentColor, palettePick),
            position: [0, 1.24, -0.36],
            params,
            ...(op.typeId === 'MatrixSeq16x4' ? { seqCells: defaultSeqCells() } : {})
          };
          if (op.sampleSource !== undefined) {
            if (op.typeId !== 'OneshotSampler') {
              throw new Error(`sampleSource is only supported on OneshotSampler, not ${op.typeId}.`);
            }
            parseSampleSourceUri(op.sampleSource);
            mod.sampleSource = op.sampleSource.trim();
          }

          if (isRackableModule(op.typeId)) {
            autoPlaceRackModule(scene, mod, {
              ...(op.rackId ? { rackId: op.rackId } : {}),
              ...(op.afterModuleId ? { afterModuleId: op.afterModuleId } : {}),
              ...(op.chainMode ? { chainMode: op.chainMode } : {})
            });
          } else {
            autoPlaceSpatialModule(scene, mod);
          }

          scene.modules.push(mod);
          createdModuleIds.push(modId);
          summaryParts.push(`+${op.typeId}`);
          break;
        }

        case 'remove_module': {
          const idx = scene.modules.findIndex((m) => m.id === op.moduleId);
          if (idx < 0) throw new Error(`Module "${op.moduleId}" not found.`);
          if (scene.masterOutput.nodeId === op.moduleId) {
            throw new Error(
              `Cannot remove "${op.moduleId}" while it is masterOutput. Call set_master_output to another module first.`
            );
          }
          scene.modules.splice(idx, 1);
          scene.cables = scene.cables.filter((c) => c.fromNode !== op.moduleId && c.toNode !== op.moduleId);
          scene.playerMacros = scene.playerMacros.filter((m) => m.nodeId !== op.moduleId);
          for (const mod of scene.modules) {
            if (mod.seqSerialNextId === op.moduleId) mod.seqSerialNextId = null;
            if (mod.seqParallelSyncId === op.moduleId) mod.seqParallelSyncId = null;
          }
          summaryParts.push(`-${op.moduleId}`);
          break;
        }

        case 'connect': {
          const fromMod = requireModule(scene, op.fromNode);
          const toMod = requireModule(scene, op.toNode);
          const fromDesc = getModuleDescriptor(fromMod.typeId)!;
          const toDesc = getModuleDescriptor(toMod.typeId)!;
          const outPort = fromDesc.ports.find((p) => p.id === op.fromPort && p.direction === 'output');
          if (!outPort) {
            const validOut = fromDesc.ports.filter((p) => p.direction === 'output').map((p) => p.id).join(', ');
            throw new Error(`Invalid output port "${op.fromPort}" on ${fromMod.id} (${fromMod.typeId}). Outputs: ${validOut}.`);
          }
          const inPort = toDesc.ports.find((p) => p.id === op.toPort && p.direction === 'input');
          if (!inPort) {
            const validIn = toDesc.ports.filter((p) => p.direction === 'input').map((p) => p.id).join(', ');
            throw new Error(`Invalid input port "${op.toPort}" on ${toMod.id} (${toMod.typeId}). Inputs: ${validIn}.`);
          }
          if (outPort.signalHint !== inPort.signalHint) {
            warnings.push(
              `Signal hint mismatch on ${op.fromNode}.${op.fromPort} (${outPort.signalHint}) -> ${op.toNode}.${op.toPort} (${inPort.signalHint}).`
            );
          }
          const existingIdx = scene.cables.findIndex((c) => c.toNode === op.toNode && c.toPort === op.toPort);
          if (existingIdx >= 0) {
            if (op.replaceExisting === false) {
              throw new Error(`Input ${op.toNode}.${op.toPort} is already connected. Pass replaceExisting: true to replace.`);
            }
            scene.cables.splice(existingIdx, 1);
          }
          const cableId = op.id?.trim() || nextUniqueId(scene.cables.map((c) => c.id), `c_${op.fromNode}_${op.toNode}`);
          const defaultColor = DEFAULT_CABLE_COLORS[outPort.signalHint] ?? STUDIO_PALETTE_5[0].hex;
          const cable: MxrCable = {
            id: cableId,
            fromNode: op.fromNode,
            fromPort: op.fromPort,
            toNode: op.toNode,
            toPort: op.toPort,
            polyChannels: 1,
            color: sanitizeHexColor(op.color, defaultColor)
          };
          scene.cables.push(cable);
          createdCableIds.push(cableId);
          addedCablesCount += 1;
          ensureSpeakerLeftBridge(scene, op.toNode, op.toPort);
          break;
        }

        case 'disconnect': {
          const beforeLen = scene.cables.length;
          if (op.cableId) {
            scene.cables = scene.cables.filter((c) => c.id !== op.cableId);
          } else if (op.toNode && op.toPort) {
            scene.cables = scene.cables.filter((c) => !(c.toNode === op.toNode && c.toPort === op.toPort));
          } else {
            throw new Error('disconnect requires either cableId or both toNode and toPort.');
          }
          const delta = beforeLen - scene.cables.length;
          if (delta === 0) warnings.push('disconnect matched no existing cable.');
          removedCablesCount += delta;
          break;
        }

        case 'set_param': {
          const mod = requireModule(scene, op.moduleId);
          const norm = resolveMusicalParamValue(mod.typeId, op.paramId, op.value);
          mod.params[op.paramId] = norm;
          paramEditsCount += 1;
          lastParamLabel = `${mod.id}.${op.paramId}=${formatParamValue(mod.typeId, op.paramId, norm)}`;
          break;
        }

        case 'set_seq_pattern': {
          const mod = requireModule(scene, op.moduleId);
          if (mod.typeId !== 'MatrixSeq16x4') {
            throw new Error(`set_seq_pattern requires a MatrixSeq16x4 module, got ${mod.typeId}.`);
          }
          const cells = mod.seqCells && mod.seqCells.length === 4
            ? mod.seqCells.map((r) => [...r])
            : defaultSeqCells();
          if (op.pattern) {
            if (op.pattern.rows) {
              for (let r = 0; r < Math.min(4, op.pattern.rows.length); r++) {
                const rowInput = op.pattern.rows[r];
                if (rowInput !== undefined) cells[r] = parseSeqPatternRow(rowInput);
              }
            }
            if (op.pattern.kick !== undefined) cells[0] = parseSeqPatternRow(op.pattern.kick);
            if (op.pattern.snare !== undefined) cells[1] = parseSeqPatternRow(op.pattern.snare);
            if (op.pattern.hat !== undefined) cells[2] = parseSeqPatternRow(op.pattern.hat);
            if (op.pattern.bass !== undefined) cells[3] = parseSeqPatternRow(op.pattern.bass);
            mod.seqCells = cells;
          }
          if (op.preset !== undefined) {
            const label = typeof op.preset === 'number'
              ? `P${Math.max(1, Math.min(4, Math.round(op.preset) + (op.preset === 0 ? 1 : 0)))}`
              : op.preset;
            mod.params.preset = resolveMusicalParamValue('MatrixSeq16x4', 'preset', label);
          }
          if (op.transposeSemitones !== undefined) {
            mod.params.transpose = resolveMusicalParamValue('MatrixSeq16x4', 'transpose', {
              semitones: op.transposeSemitones
            });
          }
          summaryParts.push(`SEQ ${mod.id}`);
          break;
        }

        case 'set_sample': {
          const mod = requireModule(scene, op.moduleId);
          if (mod.typeId !== 'OneshotSampler') {
            throw new Error(`set_sample requires an OneshotSampler module, got ${mod.typeId}.`);
          }
          const trimmedUri = op.sourceUri.trim();
          const parsed = parseSampleSourceUri(trimmedUri);
          mod.sampleSource = trimmedUri;
          if (parsed.scheme === 'builtin') {
            const bankMap: Record<string, string> = { kick: 'KICK', snare: 'SNARE', hat: 'HAT', chord: 'CHORD' };
            const bankLabel = bankMap[parsed.bank];
            if (bankLabel) {
              mod.params.bank = resolveMusicalParamValue('OneshotSampler', 'bank', bankLabel);
            }
          } else if (op.bank) {
            mod.params.bank = resolveMusicalParamValue('OneshotSampler', 'bank', op.bank);
          }
          summaryParts.push(`SAMPLE ${mod.id}`);
          break;
        }

        case 'set_master_output': {
          const mod = requireModule(scene, op.nodeId);
          const desc = getModuleDescriptor(mod.typeId)!;
          if (!desc.ports.some((p) => p.id === op.portL && p.direction === 'output')) {
            throw new Error(`Invalid masterOutput portL "${op.portL}" on ${mod.id} (${mod.typeId}).`);
          }
          if (!desc.ports.some((p) => p.id === op.portR && p.direction === 'output')) {
            throw new Error(`Invalid masterOutput portR "${op.portR}" on ${mod.id} (${mod.typeId}).`);
          }
          scene.masterOutput = { nodeId: op.nodeId, portL: op.portL, portR: op.portR };
          summaryParts.push(`OUT:${op.nodeId}`);
          break;
        }

        case 'set_snapshot': {
          if (!Number.isInteger(op.index) || op.index < 0 || op.index > 7) {
            throw new Error(`Snapshot index must be an integer in [0..7], got ${op.index}.`);
          }
          while (scene.snapshots.length < 8) {
            scene.snapshots.push({ name: `SLOT ${scene.snapshots.length + 1}`, params: {} });
          }
          const params: Record<string, number> = {};
          if (op.captureCurrent) {
            for (const m of scene.modules) {
              for (const [k, v] of Object.entries(m.params)) {
                params[`${m.id}.${k}`] = v;
              }
            }
          }
          if (op.params) {
            for (const [k, v] of Object.entries(op.params)) {
              params[k] = Math.max(0, Math.min(1, Number(v)));
            }
          }
          scene.snapshots[op.index] = { name: op.name.trim() || `SLOT ${op.index + 1}`, params };
          summaryParts.push(`SNAP ${op.index + 1}`);
          break;
        }

        case 'set_macro': {
          const mod = requireModule(scene, op.nodeId);
          const desc = getModuleDescriptor(mod.typeId)!;
          if (!desc.params.some((p) => p.id === op.paramId)) {
            throw new Error(`Unknown param "${op.paramId}" on ${mod.id} (${mod.typeId}) for macro.`);
          }
          const macroId = op.id?.trim() || nextUniqueId(scene.playerMacros.map((m) => m.id), `m_${op.paramId}`);
          const existing = scene.playerMacros.findIndex((m) => m.id === macroId);
          const entry = {
            id: macroId,
            label: op.label.trim().toUpperCase().slice(0, 14) || op.paramId.toUpperCase(),
            nodeId: op.nodeId,
            paramId: op.paramId,
            color: sanitizeHexColor(op.color, STUDIO_PALETTE_5[scene.playerMacros.length % STUDIO_PALETTE_5.length]!.hex)
          };
          if (existing >= 0) scene.playerMacros[existing] = entry;
          else scene.playerMacros.push(entry);
          summaryParts.push(`MACRO ${entry.label}`);
          break;
        }

        default: {
          throw new Error(`Unsupported op "${String((op as { op?: unknown }).op)}".`);
        }
      }
    } catch (cause) {
      const msg = cause instanceof Error ? cause.message : String(cause);
      throw new Error(`PatchOp[${i}] (${op.op}) failed: ${msg}`);
    }
  }

  // Validate layout overlaps and full shared-scene invariants atomically
  const overlapIssues = auditRackOverlaps(scene);
  if (overlapIssues.length > 0) {
    // Auto-compact any affected racks before failing
    for (const rack of scene.racks) {
      compactRackModules(scene, rack);
    }
    const postCompact = auditRackOverlaps(scene);
    if (postCompact.length > 0) {
      throw new Error(`Layout overlap error: ${postCompact.join('; ')}`);
    }
  }

  const validated = parseSharedScene(JSON.stringify(scene));

  if (addedCablesCount > 0) summaryParts.push(`+${addedCablesCount} CABLE${addedCablesCount > 1 ? 'S' : ''}`);
  if (removedCablesCount > 0) summaryParts.push(`-${removedCablesCount} CABLE${removedCablesCount > 1 ? 'S' : ''}`);
  if (paramEditsCount === 1 && lastParamLabel) summaryParts.push(lastParamLabel);
  else if (paramEditsCount > 1) summaryParts.push(`${paramEditsCount} PARAMS`);

  const summary = (customSummary?.trim() || summaryParts.slice(0, 4).join(', ') || `${ops.length} OPS`).slice(0, 96);

  return {
    scene: validated,
    summary,
    warnings,
    createdModuleIds,
    createdRackIds,
    createdCableIds
  };
}
