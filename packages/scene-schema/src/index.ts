export * from './palette.js';
export * from './skins.js';
export * from './catalog.js';
export * from './defaultScene.js';
export * from './presets.js';
export * from './sharedScene.js';
export * from './sampleSources.js';

import type { StageSkinId } from './skins.js';

export type Vec3 = [number, number, number];

export interface MxrRack {
  id: string;
  title: string;
  hpWidth: number;
  position: Vec3;
  rotation: Vec3;
}

export interface MxrModuleNode {
  id: string;
  typeId: string;
  title?: string;
  panelFinish: 'satin_silver' | 'matte_black';
  accentColor: string;
  rackId?: string | null;
  slotX?: number;
  position: Vec3;
  rotation?: Vec3;
  params: Record<string, number>;
  controlColors?: Record<string, string>;
  seqCells?: number[][];
  seqSerialNextId?: string | null;
  seqParallelSyncId?: string | null;
  sampleSource?: string;
}

export interface MxrCable {
  id: string;
  fromNode: string;
  fromPort: string;
  toNode: string;
  toPort: string;
  polyChannels: number;
  color: string;
}

export interface MxrSnapshot {
  name: string;
  params: Record<string, number>;
}

export interface MxrPlayerMacro {
  id: string;
  label: string;
  nodeId: string;
  paramId: string;
  color: string;
}

export interface MxrCustomPluginRef {
  typeId: string;
  wasmUrl?: string;
}

export interface MxrFaustSourceRef {
  typeId: string;
  dspCode: string;
}

export interface MxrScene {
  schemaVersion: '1.0.0';
  title: string;
  bpm: number;
  prngSeed: number;
  xrScale: number;
  stageSkinId?: StageSkinId;
  masterOutput: {
    nodeId: string;
    portL: string;
    portR: string;
  };
  modules: MxrModuleNode[];
  racks?: MxrRack[];
  cables: MxrCable[];
  snapshots: MxrSnapshot[];
  playerMacros: MxrPlayerMacro[];
  customPlugins?: MxrCustomPluginRef[];
  faustSources?: MxrFaustSourceRef[];
}

export interface MxrValidationResult {
  valid: boolean;
  errors: string[];
}

export function validateMxrScene(scene: MxrScene): MxrValidationResult {
  const errors: string[] = [];

  if (scene.schemaVersion !== '1.0.0') {
    errors.push(`Unsupported schemaVersion "${scene.schemaVersion}".`);
  }
  if (scene.bpm < 30 || scene.bpm > 300) {
    errors.push(`BPM ${scene.bpm} out of range [30..300].`);
  }
  if (scene.xrScale < 1.0 || scene.xrScale > 2.5) {
    errors.push(`xrScale ${scene.xrScale} out of range [1.0..2.5].`);
  }

  const rackIds = new Set<string>();
  for (const rack of scene.racks ?? []) {
    if (!rack.id || rackIds.has(rack.id)) {
      errors.push(`Duplicate or empty rack id "${rack.id}".`);
    }
    rackIds.add(rack.id);
    if (rack.hpWidth <= 0) {
      errors.push(`Rack "${rack.id}" hpWidth must be > 0.`);
    }
  }

  const nodeIds = new Set<string>();
  for (const mod of scene.modules) {
    if (!mod.id || nodeIds.has(mod.id)) {
      errors.push(`Duplicate or empty module id "${mod.id}".`);
    }
    if (mod.rackId && !rackIds.has(mod.rackId)) {
      errors.push(`Module "${mod.id}" references missing rack "${mod.rackId}".`);
    }
    nodeIds.add(mod.id);
    for (const [k, v] of Object.entries(mod.params)) {
      if (!Number.isFinite(v) || v < 0 || v > 1) {
        errors.push(`Param "${mod.id}.${k}" must be normalized [0..1], got ${v}.`);
      }
    }
  }

  if (!nodeIds.has(scene.masterOutput.nodeId)) {
    errors.push(`Master output node "${scene.masterOutput.nodeId}" not found.`);
  }

  const cableIds = new Set<string>();
  for (const cable of scene.cables) {
    if (!cable.id || cableIds.has(cable.id)) {
      errors.push(`Duplicate or empty cable id "${cable.id}".`);
    }
    cableIds.add(cable.id);
    if (!nodeIds.has(cable.fromNode) || !nodeIds.has(cable.toNode)) {
      errors.push(`Cable "${cable.id}" references missing module.`);
    }
    if (cable.polyChannels < 1 || cable.polyChannels > 16) {
      errors.push(`Cable "${cable.id}" polyChannels must be [1..16].`);
    }
  }

  if (scene.snapshots.length !== 8) {
    errors.push(`Expected 8 snapshot slots, got ${scene.snapshots.length}.`);
  }

  return { valid: errors.length === 0, errors };
}

export function interpolateSnapshots3D(
  snapshots: readonly MxrSnapshot[],
  x: number,
  y: number,
  z: number
): Record<string, number> {
  if (snapshots.length < 8) {
    throw new Error('3D snapshot interpolation requires 8 corner slots.');
  }
  const ux = Math.max(0, Math.min(1, x));
  const uy = Math.max(0, Math.min(1, y));
  const uz = Math.max(0, Math.min(1, z));

  const weights = [
    (1 - ux) * (1 - uy) * (1 - uz),
    ux * (1 - uy) * (1 - uz),
    (1 - ux) * uy * (1 - uz),
    ux * uy * (1 - uz),
    (1 - ux) * (1 - uy) * uz,
    ux * (1 - uy) * uz,
    (1 - ux) * uy * uz,
    ux * uy * uz
  ];

  const out: Record<string, number> = {};
  const base = snapshots[0]!.params;
  for (const key of Object.keys(base)) {
    let acc = 0;
    for (let i = 0; i < 8; i++) {
      const val = snapshots[i]!.params[key] ?? base[key] ?? 0;
      acc += val * weights[i]!;
    }
    out[key] = Math.max(0, Math.min(1, acc));
  }
  return out;
}
