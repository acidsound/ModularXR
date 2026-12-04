import {
  XR_ERGONOMICS_SPEC,
  getModuleDescriptor,
  type MxrModuleNode,
  type MxrRack,
  type MxrScene,
  type Vec3
} from '@modularxr/scene-schema';

export const HP_WIDTH_M = XR_ERGONOMICS_SPEC.xrHpWidthMm / 1000; // 0.0089m
export const ROW_HEIGHT_3U_M = XR_ERGONOMICS_SPEC.rowHeight3UMm / 1000; // 0.225m
export const PANEL_GAP_M = 0.0014;
export const RACK_VERTICAL_STACK_PITCH_M = ROW_HEIGHT_3U_M + 0.036; // 0.261m
export const DEFAULT_RACK_HP = 84;
export const MAX_RACK_HP = 168;
export const RACK_WIDEN_STEP_HP = 24;

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

/**
 * Pure-math XYZ Euler rotation (exact parity with THREE.Vector3.applyEuler(new THREE.Euler(rx, ry, rz, 'XYZ'))):
 * Matrix order R = Rx * Ry * Rz, so apply Z first, then Y, then X.
 */
export function applyEulerXYZ(v: Vec3, rot: Vec3): Vec3 {
  const [rx, ry, rz] = rot;
  let [x, y, z] = v;

  // 1. Rotate around Z
  if (rz !== 0) {
    const cz = Math.cos(rz);
    const sz = Math.sin(rz);
    const nx = x * cz - y * sz;
    const ny = x * sz + y * cz;
    x = nx;
    y = ny;
  }
  // 2. Rotate around Y
  if (ry !== 0) {
    const cy = Math.cos(ry);
    const sy = Math.sin(ry);
    const nx = x * cy + z * sy;
    const nz = -x * sy + z * cy;
    x = nx;
    z = nz;
  }
  // 3. Rotate around X
  if (rx !== 0) {
    const cx = Math.cos(rx);
    const sx = Math.sin(rx);
    const ny = y * cx - z * sx;
    const nz = y * sx + z * cx;
    y = ny;
    z = nz;
  }
  return [x, y, z];
}

export function getModuleWidthM(typeId: string, fallbackHp = 12): number {
  const desc = getModuleDescriptor(typeId);
  if (desc && desc.hp === 0) return 0.22;
  const hp = Math.max(8, desc?.hp ?? fallbackHp);
  return hp * HP_WIDTH_M;
}

export function isRackableModule(typeId: string): boolean {
  const desc = getModuleDescriptor(typeId);
  if (!desc) return false;
  return !desc.isSpatial && desc.hp > 0 && typeId !== 'MonitorSpeaker3D';
}

export function rackSlotToWorldPosition(rack: MxrRack, slotX: number): Vec3 {
  const local = applyEulerXYZ([slotX, 0, 0.012], rack.rotation);
  return [
    round4(rack.position[0] + local[0]),
    round4(rack.position[1] + local[1]),
    round4(rack.position[2] + local[2])
  ];
}

export function propagateRackTransformToModules(scene: MxrScene, rack: MxrRack): void {
  for (const mod of scene.modules) {
    if (mod.rackId === rack.id) {
      mod.position = rackSlotToWorldPosition(rack, mod.slotX ?? 0);
      mod.rotation = [...rack.rotation] as Vec3;
    }
  }
}

export function computeStackedRackPoseAbove(
  scene: MxrScene,
  baseRack: MxrRack
): { position: Vec3; rotation: Vec3 } {
  const step = applyEulerXYZ([0, RACK_VERTICAL_STACK_PITCH_M, 0], baseRack.rotation);
  let px = baseRack.position[0];
  let py = baseRack.position[1];
  let pz = baseRack.position[2];
  const racks = scene.racks ?? [];

  for (let tier = 0; tier < 6; tier++) {
    px += step[0];
    py += step[1];
    pz += step[2];
    const occupied = racks.some(
      (r) => Math.hypot(r.position[0] - px, r.position[1] - py, r.position[2] - pz) < RACK_VERTICAL_STACK_PITCH_M * 0.65
    );
    if (!occupied) break;
  }
  return {
    position: [round4(px), round4(py), round4(pz)],
    rotation: [...baseRack.rotation] as Vec3
  };
}

export function computeNewRackPose(scene: MxrScene, stackAboveRackId?: string): { position: Vec3; rotation: Vec3 } {
  const racks = scene.racks ?? [];
  if (stackAboveRackId) {
    const base = racks.find((r) => r.id === stackAboveRackId);
    if (base) return computeStackedRackPoseAbove(scene, base);
  }
  if (racks.length === 0) {
    return { position: [0.0, 1.16, -0.34], rotation: [-0.24, 0.0, 0.0] };
  }
  if (racks.length === 1) {
    return { position: [0.0, 1.44, -0.44], rotation: [-0.10, 0.0, 0.0] };
  }
  // Stack above the topmost rack along its local +Y axis
  const topmost = [...racks].sort((a, b) => b.position[1] - a.position[1])[0]!;
  return computeStackedRackPoseAbove(scene, topmost);
}

export function findOpenSlotOnRack(
  scene: MxrScene,
  rack: MxrRack,
  movingMod: Pick<MxrModuleNode, 'id' | 'typeId'>,
  preferredSlotX?: number
): number | null {
  if (!isRackableModule(movingMod.typeId)) return null;
  const movingW = getModuleWidthM(movingMod.typeId);
  const movingHalf = movingW * 0.5;
  const halfRack = rack.hpWidth * HP_WIDTH_M * 0.5;
  const minCenter = -halfRack + movingHalf;
  const maxCenter = halfRack - movingHalf;
  if (minCenter > maxCenter + 1e-5) return null;

  const peers = scene.modules
    .filter((m) => m.rackId === rack.id && m.id !== movingMod.id)
    .map((m) => {
      const w = getModuleWidthM(m.typeId);
      const cx = m.slotX ?? 0;
      return { id: m.id, cx, half: w * 0.5 };
    })
    .sort((a, b) => a.cx - b.cx);

  const fitsAt = (cx: number): boolean =>
    cx >= minCenter - 1e-4 &&
    cx <= maxCenter + 1e-4 &&
    peers.every((p) => Math.abs(cx - p.cx) >= movingHalf + p.half - 1e-4);

  if (preferredSlotX !== undefined && fitsAt(preferredSlotX)) {
    return round4(preferredSlotX);
  }
  if (peers.length === 0) return round4(minCenter);

  const last = peers[peers.length - 1]!;
  const afterRightmost = last.cx + last.half + movingHalf;
  if (fitsAt(afterRightmost)) return round4(afterRightmost);

  const candidates: number[] = [minCenter];
  for (const p of peers) {
    candidates.push(p.cx + p.half + movingHalf);
  }
  for (const cand of candidates) {
    if (fitsAt(cand)) return round4(cand);
  }

  const step = HP_WIDTH_M * 0.5;
  for (let cx = minCenter; cx <= maxCenter + 1e-5; cx += step) {
    if (fitsAt(cx)) return round4(cx);
  }
  return null;
}

/**
 * Reflows all modules on a rack left-to-right cleanly without overlap, expanding hpWidth if required.
 */
export function compactRackModules(scene: MxrScene, rack: MxrRack): void {
  const mounted = scene.modules
    .filter((m) => m.rackId === rack.id)
    .sort((a, b) => (a.slotX ?? 0) - (b.slotX ?? 0));
  if (mounted.length === 0) return;

  const totalW = mounted.reduce((sum, m) => sum + getModuleWidthM(m.typeId), 0);
  const neededHp = Math.ceil((totalW + 1e-5) / HP_WIDTH_M);
  if (neededHp > rack.hpWidth) {
    rack.hpWidth = Math.min(MAX_RACK_HP, Math.max(neededHp, rack.hpWidth + RACK_WIDEN_STEP_HP));
    if (neededHp > rack.hpWidth) rack.hpWidth = neededHp;
  }

  const halfRack = rack.hpWidth * HP_WIDTH_M * 0.5;
  let cursor = -halfRack;
  for (const mod of mounted) {
    const w = getModuleWidthM(mod.typeId);
    mod.slotX = round4(cursor + w * 0.5);
    cursor += w;
  }
  propagateRackTransformToModules(scene, rack);
}

/**
 * Places a rackable module onto a specified or automatically chosen/created rack.
 * Supports widening a nearly-full rack or creating a stacked overflow rack automatically.
 */
export function autoPlaceRackModule(
  scene: MxrScene,
  mod: MxrModuleNode,
  options?: {
    rackId?: string;
    afterModuleId?: string;
    chainMode?: 'serial' | 'parallel';
  }
): MxrRack {
  scene.racks ??= [];

  const anchor = options?.afterModuleId
    ? scene.modules.find((m) => m.id === options.afterModuleId)
    : undefined;

  // Handle MatrixSeq16x4 parallel stacking onto a rack directly above anchor's rack
  if (options?.chainMode === 'parallel' && anchor?.rackId) {
    const anchorRack = scene.racks.find((r) => r.id === anchor.rackId);
    if (anchorRack) {
      // Find an existing rack stacked above anchorRack with space at anchor.slotX
      const stackedAbove = scene.racks.find(
        (r) =>
          r.id !== anchorRack.id &&
          Math.abs(r.position[0] - anchorRack.position[0]) < 0.12 &&
          r.position[1] - anchorRack.position[1] > 0.14 &&
          r.position[1] - anchorRack.position[1] < 0.42
      );
      const targetRack = stackedAbove ?? createOverflowRack(scene, anchorRack.id, `${anchorRack.title} UPPER`, anchorRack.hpWidth);
      const desiredX = anchor.slotX ?? 0;
      let slotX = findOpenSlotOnRack(scene, targetRack, mod, desiredX);
      if (slotX === null) {
        targetRack.hpWidth = Math.min(MAX_RACK_HP, targetRack.hpWidth + Math.ceil(getModuleWidthM(mod.typeId) / HP_WIDTH_M));
        slotX = findOpenSlotOnRack(scene, targetRack, mod, desiredX);
      }
      if (slotX !== null) {
        mod.rackId = targetRack.id;
        mod.slotX = slotX;
        mod.position = rackSlotToWorldPosition(targetRack, slotX);
        mod.rotation = [...targetRack.rotation] as Vec3;
        if (mod.typeId === 'MatrixSeq16x4' && anchor.typeId === 'MatrixSeq16x4') {
          mod.seqParallelSyncId = anchor.id;
        }
        return targetRack;
      }
    }
  }

  // Handle serial placement right next to anchor on same rack
  let targetRack: MxrRack | undefined;
  let preferredSlotX: number | undefined;
  if (options?.rackId) {
    targetRack = scene.racks.find((r) => r.id === options.rackId);
    if (!targetRack) throw new Error(`Rack "${options.rackId}" not found.`);
  } else if (anchor?.rackId) {
    targetRack = scene.racks.find((r) => r.id === anchor.rackId);
    if (targetRack) {
      const anchorW = getModuleWidthM(anchor.typeId);
      const modW = getModuleWidthM(mod.typeId);
      preferredSlotX = (anchor.slotX ?? 0) + (anchorW + modW) * 0.5;
    }
  }

  if (!targetRack) {
    // Try existing racks with available room
    for (const candidate of scene.racks) {
      const slot = findOpenSlotOnRack(scene, candidate, mod);
      if (slot !== null) {
        targetRack = candidate;
        preferredSlotX = slot;
        break;
      }
    }
  }

  if (!targetRack) {
    // Create a fresh rack
    const nextIdx = scene.racks.length + 1;
    const pose = computeNewRackPose(scene);
    const neededHp = Math.max(DEFAULT_RACK_HP, Math.ceil(getModuleWidthM(mod.typeId) / HP_WIDTH_M));
    targetRack = {
      id: nextUniqueId(scene.racks.map((r) => r.id), `rack_${nextIdx}`),
      title: nextIdx === 1 ? 'MAIN RACK' : `RACK ${nextIdx}`,
      hpWidth: neededHp,
      position: pose.position,
      rotation: pose.rotation
    };
    scene.racks.push(targetRack);
  }

  let slotX = findOpenSlotOnRack(scene, targetRack, mod, preferredSlotX);
  if (slotX === null) {
    // Expand rack if within MAX_RACK_HP; otherwise create stacked overflow rack unless explicit rackId or serial chain requires widening
    const modHp = Math.ceil(getModuleWidthM(mod.typeId) / HP_WIDTH_M);
    const usedHp = scene.modules
      .filter((m) => m.rackId === targetRack!.id && m.id !== mod.id)
      .reduce((acc, m) => acc + Math.ceil(getModuleWidthM(m.typeId) / HP_WIDTH_M), 0);
    const expandedHp = Math.max(targetRack.hpWidth + RACK_WIDEN_STEP_HP, usedHp + modHp);
    if (expandedHp <= MAX_RACK_HP || options?.chainMode === 'serial') {
      targetRack.hpWidth = expandedHp;
      compactRackModules(scene, targetRack);
      slotX = findOpenSlotOnRack(scene, targetRack, mod, preferredSlotX);
    } else {
      targetRack = createOverflowRack(scene, targetRack.id, `RACK ${scene.racks.length + 1}`, DEFAULT_RACK_HP);
      slotX = findOpenSlotOnRack(scene, targetRack, mod);
    }
  }

  if (slotX === null) {
    throw new Error(`Could not find an open slot for "${mod.id}" (${mod.typeId}) on rack "${targetRack.id}".`);
  }

  mod.rackId = targetRack.id;
  mod.slotX = slotX;
  mod.position = rackSlotToWorldPosition(targetRack, slotX);
  mod.rotation = [...targetRack.rotation] as Vec3;

  if (options?.chainMode === 'serial' && anchor && anchor.typeId === 'MatrixSeq16x4' && mod.typeId === 'MatrixSeq16x4') {
    anchor.seqSerialNextId = mod.id;
  }

  return targetRack;
}

function createOverflowRack(scene: MxrScene, baseRackId: string, title: string, hpWidth: number): MxrRack {
  scene.racks ??= [];
  const pose = computeNewRackPose(scene, baseRackId);
  const rack: MxrRack = {
    id: nextUniqueId(scene.racks.map((r) => r.id), `rack_${scene.racks.length + 1}`),
    title,
    hpWidth,
    position: pose.position,
    rotation: pose.rotation
  };
  scene.racks.push(rack);
  return rack;
}

/**
 * Places spatial instruments (MonitorSpeaker3D, AirRibbonTheremin, SnapshotMorphOrb, SpatialPercPads)
 * cleanly in ergonomic XR standing reach without colliding with racks or peers.
 */
export function autoPlaceSpatialModule(scene: MxrScene, mod: MxrModuleNode): void {
  mod.rackId = null;
  delete mod.slotX;

  if (mod.typeId === 'MonitorSpeaker3D') {
    const existingSpeakers = scene.modules.filter((m) => m.typeId === 'MonitorSpeaker3D' && m.id !== mod.id);
    const hasLeft = existingSpeakers.some((m) => m.position[0] < 0);
    if (!hasLeft) {
      mod.position = [-0.78, 1.40, -0.46];
      mod.rotation = [0.0, 0.34, 0.0];
    } else {
      const idx = existingSpeakers.length;
      const side = idx % 2 === 1 ? 1 : -1;
      const tier = Math.floor(idx / 2);
      mod.position = [round4(side * (0.78 + tier * 0.28)), 1.40, round4(-0.46 + tier * 0.14)];
      mod.rotation = [0.0, round4(-side * 0.34), 0.0];
    }
    return;
  }

  const presets: Array<{ pos: Vec3; rot: Vec3 }> = [
    { pos: [0.84, 1.22, -0.08], rot: [0, -0.25, 0] },
    { pos: [-0.84, 1.18, -0.08], rot: [0, 0.25, 0] },
    { pos: [0.68, 1.05, 0.16], rot: [0, -0.42, 0] },
    { pos: [-0.68, 1.05, 0.16], rot: [0, 0.42, 0] }
  ];
  const spatialPeers = scene.modules.filter((m) => m.id !== mod.id && !isRackableModule(m.typeId));
  for (const spot of presets) {
    const blocked = spatialPeers.some(
      (p) => Math.hypot(p.position[0] - spot.pos[0], p.position[1] - spot.pos[1], p.position[2] - spot.pos[2]) < 0.24
    );
    if (!blocked) {
      mod.position = [...spot.pos] as Vec3;
      mod.rotation = [...spot.rot] as Vec3;
      return;
    }
  }
  const n = spatialPeers.length;
  mod.position = [round4((n % 2 === 0 ? 1 : -1) * (0.9 + n * 0.12)), 1.16, 0.08];
  mod.rotation = [0, 0, 0];
}

export function auditRackOverlaps(scene: MxrScene): string[] {
  const issues: string[] = [];
  for (const rack of scene.racks ?? []) {
    const halfRack = rack.hpWidth * HP_WIDTH_M * 0.5;
    const mounted = scene.modules
      .filter((m) => m.rackId === rack.id)
      .map((m) => {
        const w = getModuleWidthM(m.typeId);
        const cx = m.slotX ?? 0;
        return { id: m.id, left: cx - w * 0.5, right: cx + w * 0.5 };
      })
      .sort((a, b) => a.left - b.left);

    for (let i = 0; i < mounted.length; i++) {
      const cur = mounted[i]!;
      if (cur.left < -halfRack - 1e-3 || cur.right > halfRack + 1e-3) {
        issues.push(`Module "${cur.id}" exceeds bounds of rack "${rack.id}".`);
      }
      if (i > 0) {
        const prev = mounted[i - 1]!;
        if (cur.left < prev.right - 1e-3) {
          issues.push(`Modules "${prev.id}" and "${cur.id}" overlap on rack "${rack.id}".`);
        }
      }
    }
  }
  return issues;
}

export function nextUniqueId(existing: readonly string[], prefix: string): string {
  const taken = new Set(existing);
  if (!taken.has(prefix)) return prefix;
  let i = 2;
  while (taken.has(`${prefix}_${i}`)) i++;
  return `${prefix}_${i}`;
}
