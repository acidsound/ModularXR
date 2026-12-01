import { parseSharedScene, type MxrCable, type MxrModuleNode, type MxrScene } from '@modularxr/scene-schema';
import * as Y from 'yjs';

export const LOCAL_SCENE_ORIGIN = Symbol('local scene edit');
export const LIVE_PARAM_ORIGIN = Symbol('live param edit');

export function createRoomHistory(doc: Y.Doc): Y.UndoManager {
  return new Y.UndoManager([...doc.share.values()], {
    trackedOrigins: new Set([LOCAL_SCENE_ORIGIN, LIVE_PARAM_ORIGIN]),
    captureTimeout: 1000
  });
}

/**
 * Lightweight live parameter update for real-time sharing while dragging knobs,
 * faders, or spatial instruments (avoids full scene diffing/serialization).
 */
export function writeLiveParam(doc: Y.Doc, nodeId: string, paramId: string, value: number): boolean {
  if (!Number.isFinite(value)) return false;
  const paramsRoot = doc.getMap<Y.Map<number>>('params');
  const modParams = paramsRoot.get(nodeId);
  if (!modParams || modParams.get(paramId) === value) return false;
  doc.transact(() => {
    modParams.set(paramId, value);
  }, LIVE_PARAM_ORIGIN);
  return true;
}

type Fields = Record<string, unknown>;
type KeyedFields = Map<string, Fields>;

function setChangedFields(map: Y.Map<unknown>, before: Fields = {}, after: Fields = {}): void {
  for (const key of Object.keys(before)) {
    if (!Object.hasOwn(after, key) || after[key] === undefined) map.delete(key);
  }
  for (const [key, value] of Object.entries(after)) {
    if (value !== undefined && JSON.stringify(before[key]) !== JSON.stringify(value)) {
      map.set(key, value);
    }
  }
}

function setChangedRecords(map: Y.Map<Y.Map<unknown>>, before: KeyedFields, after: KeyedFields): void {
  for (const key of before.keys()) {
    if (!after.has(key)) map.delete(key);
  }
  for (const [key, fields] of after) {
    const previous = before.get(key);
    if (previous && JSON.stringify(previous) === JSON.stringify(fields)) continue;
    let entry = map.get(key);
    if (!entry) {
      if (previous) continue;
      entry = new Y.Map<unknown>();
      map.set(key, entry);
    }
    setChangedFields(entry, previous, fields);
  }
}

function moduleFields(module: MxrModuleNode): Fields {
  const { id: _id, params: _params, controlColors: _colors, seqCells: _cells, ...fields } = module;
  return { ...fields, hasControlColors: _colors !== undefined };
}

function stageFields(scene: MxrScene | undefined): Fields {
  if (!scene) return {};
  const { schemaVersion, title, bpm, prngSeed, xrScale, stageSkinId, masterOutput } = scene;
  return { schemaVersion, title, bpm, prngSeed, xrScale, stageSkinId, masterOutput };
}

function keyed<T extends { id: string }>(items: readonly T[] | undefined, pick: (item: T) => Fields): KeyedFields {
  return new Map(items?.map((item) => [item.id, pick(item)]));
}

function orderedIds(scene: MxrScene | undefined): Fields {
  const groups = {
    racks: scene?.racks?.map((rack) => rack.id),
    modules: scene?.modules.map((module) => module.id),
    cables: scene?.cables.map((cable) => JSON.stringify([cable.toNode, cable.toPort])),
    macros: scene?.playerMacros.map((macro) => macro.id)
  };
  return Object.fromEntries(Object.entries(groups).flatMap(([name, ids]) =>
    (ids ?? []).map((id, index) => [JSON.stringify([name, id]), index])));
}

function sortRoomItems<T>(doc: Y.Doc, name: string, entries: T[], id: (entry: T) => string): T[] {
  const order = doc.getMap<number>('order');
  return entries.map((entry) => {
    const key = id(entry);
    const index = order.get(JSON.stringify([name, key]));
    return { entry, key, index: Number.isSafeInteger(index) ? index! : Infinity };
  }).sort((a, b) => a.index - b.index || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
    .map(({ entry }) => entry);
}

function cellFields(modules: readonly MxrModuleNode[] | undefined): KeyedFields {
  const result: KeyedFields = new Map();
  for (const module of modules ?? []) {
    const cells: Fields = { rowLengths: module.seqCells?.map((steps) => steps.length) };
    for (const [row, steps] of (module.seqCells ?? []).entries()) {
      for (const [step, value] of steps.entries()) cells[`${row}:${step}`] = value;
    }
    result.set(module.id, cells);
  }
  return result;
}

function setChangedCables(map: Y.Map<MxrCable>, before: MxrScene | undefined, after: MxrScene): void {
  const byInput = (scene: MxrScene | undefined) => new Map(scene?.cables.map((cable) =>
    [JSON.stringify([cable.toNode, cable.toPort]), cable]));
  const previous = byInput(before);
  const current = byInput(after);
  for (const key of previous.keys()) {
    if (!current.has(key)) map.delete(key);
  }
  for (const [key, cable] of current) {
    const oldCable = previous.get(key);
    if (oldCable && !map.has(key)) continue;
    if (JSON.stringify(oldCable) !== JSON.stringify(cable)) map.set(key, { ...cable });
  }
}

function racks(scene: MxrScene | undefined): KeyedFields {
  return keyed(scene?.racks, ({ id: _id, ...rack }) => rack);
}

function macros(scene: MxrScene | undefined): KeyedFields {
  return keyed(scene?.playerMacros, ({ id: _id, ...macro }) => macro);
}

function moduleColors(modules: readonly MxrModuleNode[] | undefined): KeyedFields {
  return keyed(modules, (module) => module.controlColors ?? {});
}

/** Publish the difference between two local scene states without overwriting unrelated remote edits. */
export function writeSceneChanges(doc: Y.Doc, before: MxrScene | undefined, after: MxrScene): void {
  doc.transact(() => {
    setChangedFields(doc.getMap('meta'), stageFields(before), stageFields(after));
    setChangedFields(doc.getMap('order'), orderedIds(before), orderedIds(after));
    setChangedRecords(doc.getMap('racks'), racks(before), racks(after));
    setChangedRecords(doc.getMap('modules'), keyed(before?.modules, moduleFields), keyed(after.modules, moduleFields));
    setChangedRecords(doc.getMap('params'), keyed(before?.modules, (m) => m.params), keyed(after.modules, (m) => m.params));
    setChangedRecords(doc.getMap('controlColors'), moduleColors(before?.modules), moduleColors(after.modules));
    setChangedRecords(doc.getMap('seqCells'), cellFields(before?.modules), cellFields(after.modules));
    setChangedCables(doc.getMap('cables'), before, after);
    setChangedRecords(doc.getMap('macros'), macros(before), macros(after));
    for (const [index, snapshot] of after.snapshots.entries()) {
      const previous = before?.snapshots[index];
      setChangedFields(doc.getMap(`snapshot:${index}`),
        previous ? { name: previous.name } : {}, { name: snapshot.name });
      setChangedFields(doc.getMap(`snapshot:${index}:params`), previous?.params, snapshot.params);
    }
    setChangedFields(doc.getMap('collections'),
      { hasRacks: before?.racks !== undefined }, { hasRacks: after.racks !== undefined });
  }, LOCAL_SCENE_ORIGIN);
}

function namedRecords(doc: Y.Doc, name: string): Array<{ id: string; fields: Fields }> {
  const entries = Array.from(doc.getMap<Y.Map<unknown>>(name).entries())
    .map(([id, entry]) => ({ id, fields: entry.toJSON() as Fields }));
  return sortRoomItems(doc, name, entries, ({ id }) => id);
}

function readCells(cells: Y.Map<unknown> | undefined): number[][] | undefined {
  if (!cells) return undefined;
  const lengths = cells.get('rowLengths');
  if (lengths !== undefined && (!Array.isArray(lengths) || lengths.length > 4 ||
      lengths.some((length) => !Number.isInteger(length) || length < 0 || length > 16))) {
    throw new Error('Invalid sequencer dimensions.');
  }
  const rows = (lengths as number[] | undefined)?.map((length) => Array<number>(length).fill(0)) ?? [];
  for (const [key, value] of cells) {
    if (key === 'rowLengths') continue;
    if (!/^[0-3]:(?:[0-9]|1[0-5])$/.test(key)) throw new Error('Invalid sequencer cell coordinate.');
    if (typeof value !== 'number') throw new Error('Invalid sequencer cell state.');
    const [row, step] = key.split(':').map(Number) as [number, number];
    while (rows.length <= row) rows.push([]);
    const steps = rows[row]!;
    while (steps.length <= step) steps.push(0);
    steps[step] = value;
  }
  return lengths !== undefined || rows.length > 0 ? rows : undefined;
}

/** Build a scene from a merged room document, dropping connections to concurrently removed nodes. */
export function readRoomScene(doc: Y.Doc): MxrScene {
  const rackEntries = namedRecords(doc, 'racks');
  const rackIds = new Set(rackEntries.map(({ id }) => id));
  const params = doc.getMap<Y.Map<number>>('params');
  const controlColors = doc.getMap<Y.Map<string>>('controlColors');
  const cells = doc.getMap<Y.Map<unknown>>('seqCells');
  const moduleEntries = namedRecords(doc, 'modules');
  const moduleIds = new Set(moduleEntries.map(({ id }) => id));
  const modules = moduleEntries.map(({ id, fields: { hasControlColors, ...fields } }) => ({
    ...fields,
    id,
    rackId: typeof fields.rackId === 'string' && !rackIds.has(fields.rackId) ? null : fields.rackId,
    seqSerialNextId: typeof fields.seqSerialNextId === 'string' && !moduleIds.has(fields.seqSerialNextId)
      ? null : fields.seqSerialNextId,
    seqParallelSyncId: typeof fields.seqParallelSyncId === 'string' && !moduleIds.has(fields.seqParallelSyncId)
      ? null : fields.seqParallelSyncId,
    params: params.get(id)?.toJSON() ?? {},
    controlColors: hasControlColors || controlColors.get(id)?.size ? controlColors.get(id)?.toJSON() ?? {} : undefined,
    seqCells: readCells(cells.get(id))
  }));
  const cableEntries = Array.from(doc.getMap<MxrCable>('cables').entries())
    .filter(([, cable]) => moduleIds.has(cable.fromNode) && moduleIds.has(cable.toNode));
  const cables = sortRoomItems(doc, 'cables', cableEntries, ([key]) => key).map(([, cable]) => cable);
  const playerMacros = namedRecords(doc, 'macros')
    .filter(({ fields }) => typeof fields.nodeId === 'string' && moduleIds.has(fields.nodeId))
    .map(({ id, fields }) => ({ ...fields, id }));
  const snapshots = Array.from({ length: 8 }, (_, i) => ({
    name: doc.getMap(`snapshot:${i}`).get('name'),
    params: doc.getMap(`snapshot:${i}:params`).toJSON()
  }));
  return parseSharedScene(JSON.stringify({
    ...doc.getMap('meta').toJSON(),
    racks: rackEntries.length || doc.getMap('collections').get('hasRacks')
      ? rackEntries.map(({ id, fields }) => ({ ...fields, id }))
      : undefined,
    modules,
    cables,
    playerMacros,
    snapshots
  }));
}
