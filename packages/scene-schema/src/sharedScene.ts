import { MODULE_CATALOG } from './catalog.js';
import { parseSampleSourceUri } from './sampleSources.js';
import { STAGE_SKINS } from './skins.js';
import { validateMxrScene, type MxrScene } from './index.js';

export const MAX_SHARED_SCENE_BYTES = 512 * 1024;
export const INLINE_SCENE_CHARS = 12288;
export const MAX_SAMPLE_SOURCE_CHARS = 256;
export const SHORT_SCENE_ID = /^[0-9A-Za-z]{10}$/;
export const TURNSTILE_SCENE_ACTION = 'share_scene';

const catalog = new Map(MODULE_CATALOG.map((module) => [module.typeId, module]));

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function id(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(Math.fround(value));
}

function vec3(value: unknown): boolean {
  return Array.isArray(value) && value.length === 3 && value.every(finite);
}

function normalized(value: unknown): boolean {
  return record(value) && Object.values(value).every((n) => finite(n) && n >= 0 && n <= 1);
}

function color(value: unknown): boolean {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
}

function optionalId(value: unknown): boolean {
  return value == null || id(value);
}

function optionalSampleSource(value: unknown): boolean {
  if (value === undefined) return true;
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_SAMPLE_SOURCE_CHARS) return false;
  try {
    parseSampleSourceUri(value);
    return true;
  } catch {
    return false;
  }
}

export function parseSharedScene(json: string): MxrScene {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    throw new Error('Invalid scene JSON.');
  }
  if (!record(value) || value.schemaVersion !== '1.0.0' || typeof value.title !== 'string' ||
      !finite(value.bpm) || !finite(value.xrScale) || !Number.isSafeInteger(value.prngSeed) ||
      !record(value.masterOutput) || !id(value.masterOutput.nodeId) ||
      !id(value.masterOutput.portL) || !id(value.masterOutput.portR) ||
      (value.stageSkinId !== undefined && !STAGE_SKINS.some((skin) => skin.id === value.stageSkinId))) {
    throw new Error('Invalid scene metadata.');
  }
  if ((value.customPlugins !== undefined && (!Array.isArray(value.customPlugins) || value.customPlugins.length)) ||
      (value.faustSources !== undefined && (!Array.isArray(value.faustSources) || value.faustSources.length))) {
    throw new Error('Share links currently support built-in modules only.');
  }
  if (!Array.isArray(value.modules) || value.modules.length > 64 ||
      !Array.isArray(value.cables) || value.cables.length > 256 ||
      !Array.isArray(value.snapshots) || !Array.isArray(value.playerMacros) ||
      (value.racks !== undefined && (!Array.isArray(value.racks) || value.racks.length > 64))) {
    throw new Error('Invalid scene collections or too many modules, racks, or cables.');
  }
  for (const rack of value.racks ?? []) {
    if (!record(rack) || !id(rack.id) || typeof rack.title !== 'string' ||
        !finite(rack.hpWidth) || !vec3(rack.position) || !vec3(rack.rotation)) {
      throw new Error('Invalid rack.');
    }
  }
  const types = new Map<string, string>();
  for (const module of value.modules) {
    if (!record(module) || !id(module.id) || !id(module.typeId) ||
        (module.title !== undefined && typeof module.title !== 'string') ||
        (module.panelFinish !== 'satin_silver' && module.panelFinish !== 'matte_black') ||
        !color(module.accentColor) || !vec3(module.position) ||
        (module.rotation !== undefined && !vec3(module.rotation)) || !normalized(module.params) ||
        !optionalId(module.rackId) || (module.slotX !== undefined && !finite(module.slotX)) ||
        !optionalId(module.seqSerialNextId) || !optionalId(module.seqParallelSyncId) ||
        !optionalSampleSource(module.sampleSource) ||
        (module.controlColors !== undefined && (!record(module.controlColors) ||
          !Object.values(module.controlColors).every(color))) ||
        (module.seqCells !== undefined && (!Array.isArray(module.seqCells) ||
          module.seqCells.length > 4 || !module.seqCells.every((row) => Array.isArray(row) &&
            row.length <= 16 && row.every((n: unknown) => Number.isSafeInteger(n) && Number(n) >= 0))))) {
      throw new Error('Invalid module.');
    }
    if (!catalog.has(module.typeId)) throw new Error('Share links currently support built-in modules only.');
    types.set(module.id, module.typeId);
  }
  function hasPort(nodeId: string, portId: string, direction: 'input' | 'output'): boolean {
    return catalog.get(types.get(nodeId) ?? '')?.ports.some((p) => p.id === portId && p.direction === direction) ?? false;
  }
  const inputs = new Set<string>();
  for (const cable of value.cables) {
    if (!record(cable) || !id(cable.id) || !id(cable.fromNode) || !id(cable.fromPort) ||
        !id(cable.toNode) || !id(cable.toPort) || !color(cable.color) ||
        !Number.isInteger(cable.polyChannels) || !hasPort(cable.fromNode, cable.fromPort, 'output') ||
        !hasPort(cable.toNode, cable.toPort, 'input')) {
      throw new Error('Invalid cable connection.');
    }
    const input = JSON.stringify([cable.toNode, cable.toPort]);
    if (inputs.has(input)) throw new Error('An input can only have one cable.');
    inputs.add(input);
  }
  if (!hasPort(value.masterOutput.nodeId, value.masterOutput.portL, 'output') ||
      !hasPort(value.masterOutput.nodeId, value.masterOutput.portR, 'output') ||
      !value.snapshots.every((snapshot) => record(snapshot) && typeof snapshot.name === 'string' &&
        normalized(snapshot.params)) ||
      !value.playerMacros.every((macro) => record(macro) && id(macro.id) &&
        typeof macro.label === 'string' && id(macro.nodeId) && id(macro.paramId) && color(macro.color))) {
    throw new Error('Invalid output, snapshot, or player macro.');
  }
  const scene = value as unknown as MxrScene;
  const validation = validateMxrScene(scene);
  if (!validation.valid) throw new Error(validation.errors[0] ?? 'Invalid scene.');
  return scene;
}

export class SharedSceneSizeError extends Error {
  constructor() {
    super('Scene exceeds the 512 KB sharing limit.');
  }
}

export async function readSharedSceneBytes(stream: ReadableStream<Uint8Array> | null): Promise<Uint8Array> {
  if (!stream) throw new Error('Scene body is missing.');
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > MAX_SHARED_SCENE_BYTES) {
        await reader.cancel().catch(() => {});
        throw new SharedSceneSizeError();
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const result = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result;
}
