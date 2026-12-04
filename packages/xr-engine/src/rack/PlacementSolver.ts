import * as THREE from 'three';
import {
  XR_ERGONOMICS_SPEC,
  getModuleDescriptor,
  type ModuleDescriptor,
  type MxrModuleNode,
  type MxrRack,
  type MxrScene,
  type Vec3
} from '@modularxr/scene-schema';

export const HP_WIDTH_M = XR_ERGONOMICS_SPEC.xrHpWidthMm / 1000; // 0.0089m
export const ROW_HEIGHT_3U_M = XR_ERGONOMICS_SPEC.rowHeight3UMm / 1000; // 0.225m
export const PANEL_GAP_M = 0.0014; // 1.4mm anti-Z-fighting clearance between adjacent panels
export const FADER_STRIP_WIDTH_M = 0.038; // Exact width of 03_panel_slotted_fader.glb

export const FADER_SLOT_CENTER_Y = 0.026;
export const FADER_SLOT_END_CLEARANCE = 0.018;
export const DEFAULT_FADER_TRAVEL = 0.058;
export const LONG_FADER_TRAVEL = XR_ERGONOMICS_SPEC.faderTravelMm[0] / 1000;

export interface PanelElementFootprint {
  id: string;
  kind: 'fader' | 'dial' | 'led_button' | 'jack';
  x: number;
  y: number;
  halfW: number;
  halfH: number;
  scale: number;
}

export interface ComputedModulePanelLayout {
  faderStrips: Array<{ paramId: string; paramIndex: number; x: number; travel: number }>;
  solidStrips: Array<{ x: number; width: number }>;
  elements: PanelElementFootprint[];
}

export function computeModulePanelLayout(desc: ModuleDescriptor, panelW: number): ComputedModulePanelLayout {
  const elements: PanelElementFootprint[] = [];
  const faderStrips: Array<{ paramId: string; paramIndex: number; x: number; travel: number }> = [];
  const solidStrips: Array<{ x: number; width: number }> = [];

  if (desc.typeId === 'MatrixSeq16x4') {
    solidStrips.push({ x: 0, width: panelW });
    const dialXs = [-0.118, -0.056, 0.006, 0.068];
    const dialIds = ['swing', 'gate_len', 'transpose', 'accent'];
    dialIds.forEach((pid, i) => {
      elements.push({ id: pid, kind: 'dial', x: dialXs[i]!, y: 0.072, halfW: 0.014, halfH: 0.016, scale: 0.64 });
    });
    const btnXs = [0.114, 0.140];
    const btnIds = ['run', 'preset'];
    btnIds.forEach((pid, i) => {
      elements.push({ id: pid, kind: 'led_button', x: btnXs[i]!, y: 0.072, halfW: 0.008, halfH: 0.010, scale: 0.78 });
    });
    desc.ports.forEach((pt, pi) => {
      elements.push({ id: pt.id, kind: 'jack', x: -0.126 + pi * 0.036, y: -0.078, halfW: 0.011, halfH: 0.011, scale: 1.0 });
    });
    return { faderStrips, solidStrips, elements };
  }

  const faders = desc.params.filter((p) => p.kind === 'fader');
  const dials = desc.params.filter((p) => p.kind === 'dial');
  const buttons = desc.params.filter((p) => p.kind === 'led_button');

  if (desc.typeId === 'EnvelopeADSR' || desc.typeId === 'MatrixMixer') {
    const pitch = XR_ERGONOMICS_SPEC.minKnobPitchMm / 1000;
    const mixer = desc.typeId === 'MatrixMixer';
    const center = mixer ? -0.042 : 0.003;
    faders.forEach((f, i) => {
      const x = center + (i - 1.5) * pitch;
      faderStrips.push({
        paramId: f.id,
        paramIndex: desc.params.findIndex((p) => p.id === f.id),
        x,
        travel: LONG_FADER_TRAVEL
      });
      // The track, cap at either end, value/zero mark, glow, and bottom label.
      elements.push({ id: f.id, kind: 'fader', x, y: 0.018, halfW: 0.028, halfH: 0.071, scale: 1 });
    });
    if (mixer) {
      // Right-hand cable-free master column (x in [+0.092..+0.162], 28mm clear of IN 4 / OUT D plugs!)
      elements.push({ id: 'cross_tilt', kind: 'dial', x: 0.127, y: 0.058, halfW: 0.028, halfH: 0.028, scale: 0.85 });
      elements.push({ id: 'bipolar_mode', kind: 'led_button', x: 0.127, y: 0.011, halfW: 0.022, halfH: 0.014, scale: 0.85 });
      // 2x2 Per-Channel Live Mute Matrix (M1..M4) strictly isolated from bottom patch cables
      elements.push(
        { id: 'mute_1', kind: 'led_button', x: 0.106, y: -0.024, halfW: 0.014, halfH: 0.013, scale: 0.80 },
        { id: 'mute_2', kind: 'led_button', x: 0.148, y: -0.024, halfW: 0.014, halfH: 0.013, scale: 0.80 },
        { id: 'mute_3', kind: 'led_button', x: 0.106, y: -0.056, halfW: 0.014, halfH: 0.013, scale: 0.80 },
        { id: 'mute_4', kind: 'led_button', x: 0.148, y: -0.056, halfW: 0.014, halfH: 0.013, scale: 0.80 }
      );
      const inputs = desc.ports.filter((port) => port.direction === 'input');
      const outputs = desc.ports.filter((port) => port.direction === 'output');
      faderStrips.forEach(({ x }, i) => {
        elements.push(
          { id: inputs[i]!.id, kind: 'jack', x, y: -0.067, halfW: 0.013, halfH: 0.013, scale: 1 },
          { id: outputs[i]!.id, kind: 'jack', x, y: -0.097, halfW: 0.013, halfH: 0.013, scale: 1 }
        );
      });
      return { faderStrips, solidStrips, elements };
    } else {
      elements.push({ id: 'loop_mode', kind: 'led_button', x: 0, y: -0.072, halfW: 0.021, halfH: 0.016, scale: 0.92 });
    }
  } else if (faders.length > 0) {
    // Partition faceplate cleanly into true through-slot fader strips on left + solid strip on right
    const stripW = Math.min(FADER_STRIP_WIDTH_M, (panelW * 0.62) / faders.length);
    const leftEdge = -panelW * 0.5;
    faders.forEach((f, fi) => {
      const pIdx = desc.params.findIndex((p) => p.id === f.id);
      const fx = leftEdge + (fi + 0.5) * stripW;
      faderStrips.push({ paramId: f.id, paramIndex: pIdx, x: fx, travel: DEFAULT_FADER_TRAVEL });
      // Slot spans y in [-0.012, +0.064] + label down to -0.028
      elements.push({ id: f.id, kind: 'fader', x: fx, y: 0.022, halfW: 0.011, halfH: 0.046, scale: 1.0 });
    });

    const usedW = faders.length * stripW;
    const rightW = Math.max(0.012, panelW - usedW);
    const rightCx = leftEdge + usedW + rightW * 0.5;
    solidStrips.push({ x: rightCx, width: rightW });

    dials.forEach((d, di) => {
      const dy = 0.052 - di * 0.048;
      const sc = 0.76;
      elements.push({ id: d.id, kind: 'dial', x: rightCx, y: dy, halfW: 0.017, halfH: 0.021, scale: sc });
    });

    buttons.forEach((b, bi) => {
      const cols = rightW >= 0.056 && buttons.length > 1 ? 2 : 1;
      const col = bi % cols;
      const row = Math.floor(bi / cols);
      const bx = cols === 1 ? rightCx : rightCx + (col === 0 ? -0.014 : 0.014);
      const by = (dials.length > 0 ? -0.008 : 0.024) - row * 0.028;
      elements.push({ id: b.id, kind: 'led_button', x: bx, y: by, halfW: 0.0085, halfH: 0.011, scale: 0.82 });
    });
  } else {
    solidStrips.push({ x: 0, width: panelW });

    // Strictly bounded dial zone: y in [+0.012, +0.064] (NEVER enters button/jack zones!)
    // On OneshotSampler, group START / VAR / DECAY on top row right under the sample label,
    // with PITCH / DRIVE on the second row for direct visual association with the sample bank.
    const orderedDials =
      desc.typeId === 'OneshotSampler'
        ? (['start', 'bank', 'decay', 'pitch', 'drive']
            .map((id) => dials.find((d) => d.id === id))
            .filter((d): d is (typeof dials)[number] => Boolean(d)))
        : dials;
    const nDials = orderedDials.length;
    const cols = nDials >= 5 ? 3 : Math.min(2, Math.max(1, nDials));
    const rows = Math.ceil(nDials / cols);
    const isNarrow = panelW < 0.125 || cols === 3;
    const dialScale = cols === 3 ? 0.70 : isNarrow ? 0.74 : 0.82;
    const hasCenterVu = desc.typeId === 'StereoDelayReverb';

    orderedDials.forEach((d, i) => {
      const row = Math.floor(i / cols);
      const colInRow = i % cols;
      const itemsInThisRow = row === rows - 1 ? nDials - row * cols : cols;

      let cx = 0;
      if (itemsInThisRow === 2) {
        const spread = hasCenterVu
          ? 0.052
          : Math.min(0.042, Math.max(0.024, (panelW - 0.048) * 0.5));
        cx = colInRow === 0 ? -spread : spread;
      } else if (itemsInThisRow === 3) {
        const spread3 = Math.min(0.058, (panelW - 0.052) * 0.5);
        cx = (colInRow - 1) * spread3;
      }

      const cy = rows === 1 ? 0.044 : 0.068 - row * 0.054;
      const baseR = (d.primary ? 0.025 : 0.020) * dialScale;
      elements.push({ id: d.id, kind: 'dial', x: cx, y: cy, halfW: baseR, halfH: baseR + 0.006, scale: dialScale });
    });

    // Dedicated LED button zone: y = -0.038
    if (buttons.length > 0) {
      const maxSpan = Math.max(0, panelW - 0.032);
      const pitch = buttons.length > 1 ? Math.min(0.036, maxSpan / (buttons.length - 1)) : 0;
      buttons.forEach((b, bi) => {
        const bx = buttons.length === 1 ? 0 : (bi - (buttons.length - 1) * 0.5) * pitch;
        elements.push({ id: b.id, kind: 'led_button', x: bx, y: -0.038, halfW: 0.009, halfH: 0.011, scale: 0.84 });
      });
    }
  }

  // Dedicated Patch Jack zone: row 0 at y = -0.070, row 1 at y = -0.095
  const numPorts = desc.ports.length;
  const jCols = Math.min(4, Math.max(1, numPorts));
  const jMaxSpan = Math.max(0, panelW - 0.026);
  const jPitch = jCols > 1 ? Math.min(0.036, jMaxSpan / (jCols - 1)) : 0;
  const jRows = Math.ceil(numPorts / jCols);

  desc.ports.forEach((pt, pi) => {
    const row = Math.floor(pi / jCols);
    const col = pi % jCols;
    const itemsInRow = row === jRows - 1 ? numPorts - row * jCols : jCols;
    const rowPitch = itemsInRow > 1 ? Math.min(jPitch || 0.034, jMaxSpan / (itemsInRow - 1)) : 0;
    const adsr = desc.typeId === 'EnvelopeADSR';
    const jx = adsr
      ? [-0.097, -0.06, 0.06, 0.097][pi]!
      : (col - (itemsInRow - 1) * 0.5) * rowPitch;
    const jy = (adsr ? -0.083 : -0.070) - row * 0.025;
    elements.push({ id: pt.id, kind: 'jack', x: jx, y: jy, halfW: 0.0105, halfH: 0.0105, scale: 1.0 });
  });

  return { faderStrips, solidStrips, elements };
}

export function auditModuleLayoutCollisions(desc: ModuleDescriptor): string[] {
  if (desc.typeId === 'MonitorSpeaker3D') {
    // Audit speaker baffle elements (tweeter, woofer, controls, jacks) inside 0.20 x 0.34m baffle
    const spkEls: PanelElementFootprint[] = [
      { id: 'tweeter', kind: 'dial', x: 0, y: 0.108, halfW: 0.028, halfH: 0.028, scale: 1 },
      { id: 'woofer', kind: 'dial', x: 0, y: 0.006, halfW: 0.067, halfH: 0.067, scale: 1 },
      { id: 'volume', kind: 'dial', x: -0.058, y: -0.100, halfW: 0.015, halfH: 0.019, scale: 0.62 },
      { id: 'bass', kind: 'dial', x: 0, y: -0.100, halfW: 0.015, halfH: 0.019, scale: 0.62 },
      { id: 'mute', kind: 'led_button', x: 0.058, y: -0.102, halfW: 0.009, halfH: 0.012, scale: 0.78 },
      ...desc.ports.map((pt, pi) => ({
        id: pt.id,
        kind: 'jack' as const,
        x: -0.054 + pi * 0.036,
        y: -0.146,
        halfW: 0.0105,
        halfH: 0.0105,
        scale: 1
      }))
    ];
    const spkIssues: string[] = [];
    for (let i = 0; i < spkEls.length; i++) {
      const a = spkEls[i]!;
      if (Math.abs(a.x) + a.halfW > 0.10 || Math.abs(a.y) + a.halfH > 0.17) {
        spkIssues.push(`MonitorSpeaker3D.${a.id} overflows front baffle`);
      }
      for (let j = i + 1; j < spkEls.length; j++) {
        const b = spkEls[j]!;
        if (a.halfW + b.halfW - Math.abs(a.x - b.x) > 0.0015 && a.halfH + b.halfH - Math.abs(a.y - b.y) > 0.0015) {
          spkIssues.push(`MonitorSpeaker3D: "${a.id}" collides with "${b.id}"`);
        }
      }
    }
    return spkIssues;
  }
  if (desc.isSpatial || desc.hp === 0) return [];
  const panelW = Math.max(8, desc.hp) * HP_WIDTH_M - PANEL_GAP_M;
  const halfW = panelW * 0.5;
  const halfH = ROW_HEIGHT_3U_M * 0.5;
  const { elements } = computeModulePanelLayout(desc, panelW);
  const issues: string[] = [];

  for (let i = 0; i < elements.length; i++) {
    const a = elements[i]!;
    if (a.x - a.halfW < -halfW - 1e-3 || a.x + a.halfW > halfW + 1e-3) {
      issues.push(`${desc.typeId}.${a.id} overflows panel X bounds (x=${a.x.toFixed(3)}, halfW=${halfW.toFixed(3)})`);
    }
    if (a.y - a.halfH < -halfH - 1e-3 || a.y + a.halfH > halfH + 1e-3) {
      issues.push(`${desc.typeId}.${a.id} overflows panel Y bounds (y=${a.y.toFixed(3)})`);
    }
    for (let j = i + 1; j < elements.length; j++) {
      const b = elements[j]!;
      const overlapX = a.halfW + b.halfW - Math.abs(a.x - b.x);
      const overlapY = a.halfH + b.halfH - Math.abs(a.y - b.y);
      if (overlapX > 0.0015 && overlapY > 0.0015) {
        issues.push(`${desc.typeId}: "${a.id}" (${a.kind}) collides with "${b.id}" (${b.kind})`);
      }
    }
  }
  return issues;
}

export interface SequencerMagneticLink {
  fromNode: string;
  toNode: string;
  mode: 0 | 1 | 2;
}

export interface SnapPlacementResult {
  rackId: string | null;
  slotX: number;
  worldPosition: Vec3;
  worldRotation: Vec3;
  snappedKind: 'free' | 'rack_slot' | 'horizontal_edge' | 'vertical_edge';
  seqLink?: SequencerMagneticLink;
}

export function getModuleWidthM(typeId: string, fallbackHp = 12): number {
  const desc = getModuleDescriptor(typeId);
  if (desc && desc.hp === 0) return 0.22;
  const hp = Math.max(8, desc?.hp ?? fallbackHp);
  return hp * HP_WIDTH_M;
}

export function computeRackBottomEdgeY(rack: MxrRack): number {
  const halfOuterH = (ROW_HEIGHT_3U_M + 0.032) * 0.5;
  return rack.position[1] - halfOuterH * Math.cos(rack.rotation[0]);
}

export function rackSlotToWorldPosition(rack: MxrRack, slotX: number): Vec3 {
  const euler = new THREE.Euler(rack.rotation[0], rack.rotation[1], rack.rotation[2], 'XYZ');
  const local = new THREE.Vector3(slotX, 0, 0.012).applyEuler(euler);
  return [
    rack.position[0] + local.x,
    rack.position[1] + local.y,
    rack.position[2] + local.z
  ];
}

export function clampNonOverlappingRackSlot(
  scene: MxrScene,
  rack: MxrRack,
  movingId: string,
  movingWidthM: number,
  desiredSlotX: number
): number {
  const halfRack = (rack.hpWidth * HP_WIDTH_M) * 0.5;
  const minCenter = -halfRack + movingWidthM * 0.5;
  const maxCenter = halfRack - movingWidthM * 0.5;
  const peers = scene.modules
    .filter((m) => m.rackId === rack.id && m.id !== movingId)
    .map((m) => {
      const w = getModuleWidthM(m.typeId);
      const cx = m.slotX ?? 0;
      return { id: m.id, typeId: m.typeId, cx, half: w * 0.5 };
    })
    .sort((a, b) => a.cx - b.cx);

  let candidate = Math.round(desiredSlotX / HP_WIDTH_M) * HP_WIDTH_M;
  candidate = Math.max(minCenter, Math.min(maxCenter, candidate));

  const overlapsAny = (cx: number): boolean => {
    const half = movingWidthM * 0.5 + PANEL_GAP_M * 0.5;
    return peers.some((p) => Math.abs(cx - p.cx) < half + p.half - 1e-4);
  };

  if (!overlapsAny(candidate)) return candidate;

  for (let step = 1; step <= rack.hpWidth; step++) {
    const right = candidate + step * HP_WIDTH_M;
    if (right <= maxCenter + 1e-5 && !overlapsAny(right)) return right;
    const left = candidate - step * HP_WIDTH_M;
    if (left >= minCenter - 1e-5 && !overlapsAny(left)) return left;
  }
  return candidate;
}

export function findNextOpenSlotOnRack(
  scene: MxrScene,
  rack: MxrRack,
  movingMod: Pick<MxrModuleNode, 'id' | 'typeId'>
): SnapPlacementResult | null {
  const desc = getModuleDescriptor(movingMod.typeId);
  if (!desc || desc.isSpatial || desc.hp <= 0 || movingMod.typeId === 'MonitorSpeaker3D') {
    return null;
  }

  const movingW = getModuleWidthM(movingMod.typeId);
  const movingHalf = movingW * 0.5;
  const halfRack = rack.hpWidth * HP_WIDTH_M * 0.5;
  const minCenter = -halfRack + movingHalf;
  const maxCenter = halfRack - movingHalf;
  if (minCenter > maxCenter + 1e-5) {
    return null;
  }

  const peers = scene.modules
    .filter((m) => m.rackId === rack.id && m.id !== movingMod.id)
    .map((m) => {
      const w = getModuleWidthM(m.typeId);
      const cx = m.slotX ?? 0;
      return { id: m.id, typeId: m.typeId, cx, half: w * 0.5 };
    })
    .sort((a, b) => a.cx - b.cx);

  const fitsAt = (cx: number): boolean =>
    cx >= minCenter - 1e-4 &&
    cx <= maxCenter + 1e-4 &&
    peers.every((p) => Math.abs(cx - p.cx) >= movingHalf + p.half - 1e-4);

  let chosenSlotX: number | null = null;
  if (peers.length === 0) {
    chosenSlotX = minCenter;
  } else {
    const lastPeer = peers[peers.length - 1]!;
    const afterRightmost = lastPeer.cx + lastPeer.half + movingHalf;
    if (fitsAt(afterRightmost)) {
      chosenSlotX = afterRightmost;
    } else {
      const candidates: number[] = [minCenter];
      for (const p of peers) {
        candidates.push(p.cx + p.half + movingHalf);
      }
      for (const cand of candidates) {
        if (fitsAt(cand)) {
          chosenSlotX = cand;
          break;
        }
      }
      if (chosenSlotX === null) {
        const step = HP_WIDTH_M * 0.5;
        for (let cx = minCenter; cx <= maxCenter + 1e-5; cx += step) {
          if (fitsAt(cx)) {
            chosenSlotX = cx;
            break;
          }
        }
      }
    }
  }

  if (chosenSlotX === null) {
    return null;
  }

  const worldPos = rackSlotToWorldPosition(rack, chosenSlotX);
  let seqLink: SequencerMagneticLink | undefined;

  if (movingMod.typeId === 'MatrixSeq16x4') {
    for (const peer of peers) {
      if (peer.typeId !== 'MatrixSeq16x4') continue;
      if (Math.abs(chosenSlotX - movingHalf - (peer.cx + peer.half)) < 0.02) {
        seqLink = { fromNode: peer.id, toNode: movingMod.id, mode: 1 };
        break;
      }
      if (Math.abs(chosenSlotX + movingHalf - (peer.cx - peer.half)) < 0.02) {
        seqLink = { fromNode: movingMod.id, toNode: peer.id, mode: 1 };
        break;
      }
    }
    if (!seqLink) {
      for (const other of scene.modules) {
        if (other.id === movingMod.id || other.typeId !== 'MatrixSeq16x4' || other.rackId === rack.id) continue;
        const dx = Math.abs(worldPos[0] - other.position[0]);
        const dy = Math.abs(worldPos[1] - other.position[1]);
        if (dx < 0.095 && dy > 0.14 && dy < 0.42) {
          seqLink = { fromNode: other.id, toNode: movingMod.id, mode: 2 };
          break;
        }
      }
    }
  }

  return {
    rackId: rack.id,
    slotX: chosenSlotX,
    worldPosition: worldPos,
    worldRotation: [...rack.rotation] as Vec3,
    snappedKind: seqLink?.mode === 1 ? 'horizontal_edge' : 'rack_slot',
    ...(seqLink ? { seqLink } : {})
  };
}

export function solveMagneticModulePlacement(
  scene: MxrScene,
  movingMod: MxrModuleNode,
  dropWorldPos: Vec3,
  dropWorldRot: Vec3
): SnapPlacementResult {
  const desc = getModuleDescriptor(movingMod.typeId);
  const isRackable = desc ? !desc.isSpatial && desc.hp > 0 : true;
  const movingW = getModuleWidthM(movingMod.typeId);
  const dropV = new THREE.Vector3(dropWorldPos[0], dropWorldPos[1], dropWorldPos[2]);

  if (isRackable && scene.racks && scene.racks.length > 0) {
    let bestRack: MxrRack | null = null;
    let bestLocalX = 0;
    let bestDist = 0.095;

    for (const rack of scene.racks) {
      const rackOrigin = new THREE.Vector3(rack.position[0], rack.position[1], rack.position[2]);
      const euler = new THREE.Euler(rack.rotation[0], rack.rotation[1], rack.rotation[2], 'XYZ');
      const invQuat = new THREE.Quaternion().setFromEuler(euler).invert();
      const rel = dropV.clone().sub(rackOrigin).applyQuaternion(invQuat);
      const halfRackW = rack.hpWidth * HP_WIDTH_M * 0.5 + 0.05;
      const yzDist = Math.hypot(rel.y, rel.z);
      if (Math.abs(rel.x) <= halfRackW && yzDist < bestDist) {
        bestDist = yzDist;
        bestRack = rack;
        bestLocalX = rel.x;
      }
    }

    if (bestRack) {
      const peers = scene.modules.filter((m) => m.rackId === bestRack!.id && m.id !== movingMod.id);
      let snappedEdgeX = bestLocalX;
      let seqLink: SequencerMagneticLink | undefined;
      let edgeMatched = false;

      for (const peer of peers) {
        const peerW = getModuleWidthM(peer.typeId);
        const peerX = peer.slotX ?? 0;
        const rightTouch = peerX + peerW * 0.5 + movingW * 0.5 + PANEL_GAP_M;
        const leftTouch = peerX - peerW * 0.5 - movingW * 0.5 - PANEL_GAP_M;

        if (Math.abs(bestLocalX - rightTouch) < 0.045) {
          snappedEdgeX = rightTouch;
          edgeMatched = true;
          if (movingMod.typeId === 'MatrixSeq16x4' && peer.typeId === 'MatrixSeq16x4') {
            seqLink = { fromNode: peer.id, toNode: movingMod.id, mode: 1 };
          }
          break;
        }
        if (Math.abs(bestLocalX - leftTouch) < 0.045) {
          snappedEdgeX = leftTouch;
          edgeMatched = true;
          if (movingMod.typeId === 'MatrixSeq16x4' && peer.typeId === 'MatrixSeq16x4') {
            seqLink = { fromNode: movingMod.id, toNode: peer.id, mode: 1 };
          }
          break;
        }
      }

      // If dropping a MatrixSeq16x4 into a stacked rack above/below another MatrixSeq16x4,
      // magnetically align its horizontal slotX with the peer sequencer for effortless PARALLEL SYNC!
      if (!edgeMatched && movingMod.typeId === 'MatrixSeq16x4') {
        const rackOrigin = new THREE.Vector3(bestRack.position[0], bestRack.position[1], bestRack.position[2]);
        const rackEuler = new THREE.Euler(bestRack.rotation[0], bestRack.rotation[1], bestRack.rotation[2], 'XYZ');
        const invRackQ = new THREE.Quaternion().setFromEuler(rackEuler).invert();
        for (const other of scene.modules) {
          if (other.id === movingMod.id || other.typeId !== 'MatrixSeq16x4' || other.rackId === bestRack.id) continue;
          const otherLocal = new THREE.Vector3(other.position[0], other.position[1], other.position[2])
            .sub(rackOrigin)
            .applyQuaternion(invRackQ);
          const dy = Math.abs(otherLocal.y);
          if (Math.abs(bestLocalX - otherLocal.x) < 0.095 && dy > 0.14 && dy < 0.42) {
            snappedEdgeX = otherLocal.x;
            break;
          }
        }
      }

      const finalSlotX = clampNonOverlappingRackSlot(scene, bestRack, movingMod.id, movingW, snappedEdgeX);
      const worldPos = rackSlotToWorldPosition(bestRack, finalSlotX);

      if (!seqLink && movingMod.typeId === 'MatrixSeq16x4') {
        for (const other of scene.modules) {
          if (other.id === movingMod.id || other.typeId !== 'MatrixSeq16x4' || other.rackId === bestRack.id) continue;
          const dx = Math.abs(worldPos[0] - other.position[0]);
          const dy = Math.abs(worldPos[1] - other.position[1]);
          if (dx < 0.095 && dy > 0.14 && dy < 0.42) {
            seqLink = { fromNode: other.id, toNode: movingMod.id, mode: 2 };
            break;
          }
        }
      }

      return {
        rackId: bestRack.id,
        slotX: finalSlotX,
        worldPosition: worldPos,
        worldRotation: [...bestRack.rotation] as Vec3,
        snappedKind: edgeMatched ? 'horizontal_edge' : 'rack_slot',
        ...(seqLink ? { seqLink } : {})
      };
    }
  }

  for (const peer of scene.modules) {
    if (peer.id === movingMod.id) continue;
    const peerPos = new THREE.Vector3(peer.position[0], peer.position[1], peer.position[2]);
    const peerRot = peer.rotation ?? [0, 0, 0];
    const euler = new THREE.Euler(peerRot[0], peerRot[1], peerRot[2], 'XYZ');
    const invQ = new THREE.Quaternion().setFromEuler(euler).invert();
    const rel = dropV.clone().sub(peerPos).applyQuaternion(invQ);
    const peerW = getModuleWidthM(peer.typeId);
    const targetX = (peerW + movingW) * 0.5 + PANEL_GAP_M;

    if (Math.abs(rel.z) < 0.06 && Math.abs(rel.y) < 0.045 && Math.abs(Math.abs(rel.x) - targetX) < 0.05) {
      const signX = rel.x >= 0 ? 1 : -1;
      const offset = new THREE.Vector3(signX * targetX, 0, 0).applyEuler(euler);
      const snappedPos: Vec3 = [peerPos.x + offset.x, peerPos.y + offset.y, peerPos.z + offset.z];
      const seqLink: SequencerMagneticLink | undefined =
        movingMod.typeId === 'MatrixSeq16x4' && peer.typeId === 'MatrixSeq16x4'
          ? {
              fromNode: signX > 0 ? peer.id : movingMod.id,
              toNode: signX > 0 ? movingMod.id : peer.id,
              mode: 1
            }
          : undefined;
      return {
        rackId: null,
        slotX: 0,
        worldPosition: snappedPos,
        worldRotation: [...peerRot] as Vec3,
        snappedKind: 'horizontal_edge',
        ...(seqLink ? { seqLink } : {})
      };
    }

    const targetY = ROW_HEIGHT_3U_M + 0.006;
    if (Math.abs(rel.z) < 0.06 && Math.abs(rel.x) < 0.05 && Math.abs(Math.abs(rel.y) - targetY) < 0.055) {
      const signY = rel.y >= 0 ? 1 : -1;
      const offset = new THREE.Vector3(0, signY * targetY, 0).applyEuler(euler);
      const snappedPos: Vec3 = [peerPos.x + offset.x, peerPos.y + offset.y, peerPos.z + offset.z];
      const seqLink: SequencerMagneticLink | undefined =
        movingMod.typeId === 'MatrixSeq16x4' && peer.typeId === 'MatrixSeq16x4'
          ? { fromNode: peer.id, toNode: movingMod.id, mode: 2 }
          : undefined;
      return {
        rackId: null,
        slotX: 0,
        worldPosition: snappedPos,
        worldRotation: [...peerRot] as Vec3,
        snappedKind: 'vertical_edge',
        ...(seqLink ? { seqLink } : {})
      };
    }
  }

  return {
    rackId: null,
    slotX: 0,
    worldPosition: [dropWorldPos[0], Math.max(0.25, dropWorldPos[1]), dropWorldPos[2]],
    worldRotation: [...dropWorldRot] as Vec3,
    snappedKind: 'free'
  };
}

export interface RackMagneticSnapResult {
  snapped: boolean;
  peerRackId?: string;
  position: Vec3;
  rotation: Vec3;
  parallelLinks: SequencerMagneticLink[];
}

export const RACK_VERTICAL_STACK_PITCH_M = ROW_HEIGHT_3U_M + 0.036;

/**
 * Computes the magnetic stacked pose directly above `baseRack` along its local +Y axis.
 * If another rack already occupies that spot, climbs to the next open tier above it.
 */
export function computeStackedRackPoseAbove(
  scene: MxrScene,
  baseRack: MxrRack
): { position: Vec3; rotation: Vec3 } {
  const euler = new THREE.Euler(baseRack.rotation[0], baseRack.rotation[1], baseRack.rotation[2], 'XYZ');
  const step = new THREE.Vector3(0, RACK_VERTICAL_STACK_PITCH_M, 0).applyEuler(euler);
  const pos = new THREE.Vector3(baseRack.position[0], baseRack.position[1], baseRack.position[2]);
  const racks = scene.racks ?? [];
  for (let tier = 0; tier < 6; tier++) {
    pos.add(step);
    const occupied = racks.some(
      (r) =>
        Math.hypot(r.position[0] - pos.x, r.position[1] - pos.y, r.position[2] - pos.z) <
        RACK_VERTICAL_STACK_PITCH_M * 0.65
    );
    if (!occupied) break;
  }
  return {
    position: [pos.x, pos.y, pos.z],
    rotation: [...baseRack.rotation] as Vec3
  };
}

export function solveMagneticRackPlacement(
  scene: MxrScene,
  movingRack: MxrRack
): RackMagneticSnapResult {
  const peers = (scene.racks ?? []).filter((r) => r.id !== movingRack.id);
  const dropV = new THREE.Vector3(movingRack.position[0], movingRack.position[1], movingRack.position[2]);

  let bestPeer: MxrRack | null = null;
  let bestSignY = 1;
  let bestScore = Infinity;

  for (const peer of peers) {
    const peerPos = new THREE.Vector3(peer.position[0], peer.position[1], peer.position[2]);
    const peerEuler = new THREE.Euler(peer.rotation[0], peer.rotation[1], peer.rotation[2], 'XYZ');
    const invQ = new THREE.Quaternion().setFromEuler(peerEuler).invert();
    const rel = dropV.clone().sub(peerPos).applyQuaternion(invQ);

    const yErr = Math.abs(Math.abs(rel.y) - RACK_VERTICAL_STACK_PITCH_M);
    if (Math.abs(rel.x) < 0.22 && Math.abs(rel.z) < 0.22 && yErr < 0.14) {
      const score = Math.hypot(rel.x, rel.z, yErr);
      if (score < bestScore) {
        bestScore = score;
        bestPeer = peer;
        bestSignY = rel.y >= 0 ? 1 : -1;
      }
    }
  }

  let finalPos: Vec3 = [...movingRack.position] as Vec3;
  let finalRot: Vec3 = [...movingRack.rotation] as Vec3;

  if (bestPeer) {
    const peerPos = new THREE.Vector3(bestPeer.position[0], bestPeer.position[1], bestPeer.position[2]);
    const peerEuler = new THREE.Euler(bestPeer.rotation[0], bestPeer.rotation[1], bestPeer.rotation[2], 'XYZ');
    const offset = new THREE.Vector3(0, bestSignY * RACK_VERTICAL_STACK_PITCH_M, 0).applyEuler(peerEuler);
    const snappedY = peerPos.y + offset.y;
    if (snappedY >= 1.02) {
      finalPos = [peerPos.x + offset.x, snappedY, peerPos.z + offset.z];
      finalRot = [...bestPeer.rotation] as Vec3;
    } else {
      bestPeer = null;
    }
  }

  // Detect vertically aligned MatrixSeq16x4 pairs across stacked racks -> auto PARALLEL SYNC (mode: 2)
  const parallelLinks: SequencerMagneticLink[] = [];
  const tempRack: MxrRack = { ...movingRack, position: finalPos, rotation: finalRot };
  const movingSeqs = scene.modules.filter((m) => m.rackId === movingRack.id && m.typeId === 'MatrixSeq16x4');
  const otherSeqs = scene.modules.filter((m) => m.rackId !== movingRack.id && m.typeId === 'MatrixSeq16x4');
  for (const mSeq of movingSeqs) {
    const wp = rackSlotToWorldPosition(tempRack, mSeq.slotX ?? 0);
    for (const oSeq of otherSeqs) {
      const dx = Math.abs(wp[0] - oSeq.position[0]);
      const dy = Math.abs(wp[1] - oSeq.position[1]);
      if (dx < 0.095 && dy > 0.14 && dy < 0.42) {
        parallelLinks.push({ fromNode: oSeq.id, toNode: mSeq.id, mode: 2 });
        break;
      }
    }
  }

  return {
    snapped: Boolean(bestPeer),
    ...(bestPeer ? { peerRackId: bestPeer.id } : {}),
    position: finalPos,
    rotation: finalRot,
    parallelLinks
  };
}

export function propagateRackTransformToModules(scene: MxrScene, rack: MxrRack): void {
  for (const mod of scene.modules) {
    if (mod.rackId === rack.id) {
      mod.position = rackSlotToWorldPosition(rack, mod.slotX ?? 0);
      mod.rotation = [...rack.rotation] as Vec3;
    }
  }
}

export function fitWidenedFaderModules(
  scene: MxrScene,
  moduleWidth: (module: MxrModuleNode) => number = (module) => getModuleWidthM(module.typeId)
): void {
  for (const rack of scene.racks ?? []) {
    const modules = scene.modules.filter((module) => module.rackId === rack.id);
    if (!modules.some((module) => module.typeId === 'EnvelopeADSR' || module.typeId === 'MatrixMixer')) continue;
    const placed = modules
      .map((module) => ({ module, x: module.slotX ?? 0, half: moduleWidth(module) / 2 }))
      .sort((a, b) => a.x - b.x);
    let right = -Infinity;
    let moved = false;
    for (const entry of placed) {
      const next = Math.max(entry.x, right + entry.half);
      moved ||= next - entry.x > 1e-6;
      entry.x = next;
      right = entry.x + entry.half;
    }
    const left = placed[0]!.x - placed[0]!.half;
    const halfRack = rack.hpWidth * HP_WIDTH_M / 2;
    if (!moved && left >= -halfRack - 1e-6 && right <= halfRack + 1e-6) continue;
    rack.hpWidth = Math.max(rack.hpWidth, Math.ceil((right - left - 1e-6) / HP_WIDTH_M));
    const halfNewRack = rack.hpWidth * HP_WIDTH_M / 2;
    const offset = THREE.MathUtils.clamp(0, -halfNewRack - left, halfNewRack - right);
    for (const { module, x } of placed) module.slotX = x + offset;
    propagateRackTransformToModules(scene, rack);
  }
}

export function auditRackPanelOverlaps(scene: MxrScene): string[] {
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
