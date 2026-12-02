import * as THREE from 'three';
import {
  STUDIO_PALETTE_5,
  getModuleDescriptor,
  type ModuleDescriptor,
  type MxrModuleNode,
  type MxrRack,
  type MxrScene,
  type StageSkinId
} from '@modularxr/scene-schema';
import type { MxPluginManifest } from '@modularxr/plugin-sdk';
import {
  KitAssetLoader,
  createPreviewKitMaterials,
  type SharedKitMaterials
} from '../assets/KitAssetLoader.js';
import type { JackCandidateGlowState, JackWorldBinding } from '../cables/CableSystem3D.js';
import {
  createFerrofluidMaterial,
  createLedCapMaterial,
  createLedHaloMaterial,
  createPreviewSolidMaterial
} from '../shaders/materials.js';
import { createTextCanvas, createTextTexture, drawText, textFont } from '../ui/TextTexture3D.js';
import {
  DEFAULT_FADER_TRAVEL,
  FADER_SLOT_CENTER_Y,
  FADER_SLOT_END_CLEARANCE,
  HP_WIDTH_M,
  PANEL_GAP_M,
  ROW_HEIGHT_3U_M,
  computeModulePanelLayout
} from './PlacementSolver.js';

export interface InteractiveControl3D {
  nodeId: string;
  nodeIndex: number;
  paramId: string;
  paramIndex: number;
  label: string;
  kind: 'dial' | 'fader' | 'led_button';
  steps: number;
  bipolar?: boolean;
  value: number;
  defaultValue: number;
  color: string;
  hitMesh: THREE.Object3D;
  xr?: {
    frame: THREE.Object3D;
    glowAnchor: THREE.Object3D;
    hitMeshes: THREE.Mesh[];
    glowSize: [number, number];
    travel?: number;
  };
  formatValue?: (norm: number) => string;
  updateVisual: (norm: number) => void;
  setColor: (hex: string) => void;
}

export interface InteractiveStepPad3D {
  nodeId: string;
  nodeIndex: number;
  row: number;
  step: number;
  state: number;
  rowColor: string;
  hitMesh: THREE.Object3D;
  setState: (state: number, isPlayhead?: boolean) => void;
}

export interface MovableRack3D {
  rackId: string;
  group: THREE.Group;
  hitMeshes: THREE.Object3D[];
}

export interface MovableModule3D {
  nodeId: string;
  typeId: string;
  root: THREE.Group;
  hitMesh: THREE.Object3D;
}

export interface SpatialInstrument3D {
  nodeId: string;
  nodeIndex: number;
  typeId: 'SnapshotMorphOrb' | 'AirRibbonTheremin' | 'SpatialPercPads' | 'SpatialPanner3D';
  root: THREE.Group;
  hitMesh: THREE.Object3D;
  update: (timeSec: number, portVoltages: Float32Array, normParams: Record<string, number>) => void;
  setColor: (hex: string) => void;
}

function createOperationalLabelMesh(
  text: string,
  darkInk: boolean,
  widthM = 0.068,
  heightM = 0.017,
  previewFont = false,
  isTitle = false
): THREE.Mesh {
  let tex: THREE.CanvasTexture | null = null;
  if (typeof document !== 'undefined') {
    const canvas = isTitle
      ? createTextCanvas(256, 64, widthM / heightM)
      : document.createElement('canvas');
    // Keep the appearance of the existing engraved control labels.
    if (!isTitle) {
      canvas.width = 256;
      canvas.height = 64;
    }
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = darkInk ? '#12151B' : '#EEF2F7';
    ctx.font = textFont(previewFont ? 700 : 800, isTitle ? 38 : previewFont ? 30 : 28);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (isTitle) drawText(ctx, text, 128, 33, 246);
    else ctx.fillText(text, 128, 33);
    tex = createTextTexture(canvas);
  }

  const geom = new THREE.PlaneGeometry(widthM, heightM);
  const mat = new THREE.MeshBasicMaterial({
    map: tex,
    transparent: true,
    depthWrite: false,
    toneMapped: !previewFont
  });
  const mesh = new THREE.Mesh(geom, mat);
  mesh.name = `label_${text}`;
  return mesh;
}

function updateFlatArcGeometryInPlace(
  geom: THREE.BufferGeometry,
  rIn: number,
  rOut: number,
  startAng: number,
  endAng: number,
  segs = 20
): void {
  const attr = geom.getAttribute('position') as THREE.BufferAttribute;
  const arr = attr.array as Float32Array;
  let k = 0;
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const a = startAng + (endAng - startAng) * t;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    arr[k++] = ca * rIn;
    arr[k++] = sa * rIn;
    arr[k++] = 0;
    arr[k++] = ca * rOut;
    arr[k++] = sa * rOut;
    arr[k++] = 0;
  }
  attr.needsUpdate = true;
}

function makeFlatArcGeometry(rIn: number, rOut: number, startAng: number, endAng: number, segs = 24): THREE.BufferGeometry {
  const pos: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const a = startAng + (endAng - startAng) * t;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    pos.push(ca * rIn, sa * rIn, 0, ca * rOut, sa * rOut, 0);
  }
  for (let i = 0; i < segs; i++) {
    const b = i * 2;
    idx.push(b, b + 2, b + 3, b, b + 3, b + 1);
  }
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geom.setIndex(idx);
  return geom;
}

/**
 * Build a single seamless 45°-chamfered 3U module faceplate with clean rectangular
 * pierced fader through-slots and ZERO internal vertical panel seams.
 */
function buildSeamlessSlottedFaceplateGeometry(
  w: number,
  h: number,
  d: number,
  bevel: number,
  slotXs: readonly number[],
  slotH: number,
  slotY = FADER_SLOT_CENTER_Y,
  slotW = 0.0064
): THREE.BufferGeometry {
  const pos: number[] = [];
  const norm: number[] = [];
  const uv: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];

  const hw = w * 0.5;
  const hh = h * 0.5;
  const hd = d * 0.5;
  const b = Math.min(bevel, hw * 0.35, hh * 0.35, hd * 0.45);

  const pushV = (x: number, y: number, z: number, nx: number, ny: number, nz: number, ao: number): number => {
    const vi = pos.length / 3;
    const ln = Math.hypot(nx, ny, nz) || 1;
    pos.push(x, y, z);
    norm.push(nx / ln, ny / ln, nz / ln);
    uv.push((x + hw) / w, (y + hh) / h);
    col.push(ao, ao, ao);
    return vi;
  };

  const pushQuad = (
    a: [number, number, number],
    bPt: [number, number, number],
    c: [number, number, number],
    dPt: [number, number, number],
    aoA: number,
    aoB: number,
    aoC: number,
    aoD: number
  ): void => {
    const ux = bPt[0] - a[0];
    const uy = bPt[1] - a[1];
    const uz = bPt[2] - a[2];
    const vx = c[0] - a[0];
    const vy = c[1] - a[1];
    const vz = c[2] - a[2];
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    const ia = pushV(a[0], a[1], a[2], nx, ny, nz, aoA);
    const ib = pushV(bPt[0], bPt[1], bPt[2], nx, ny, nz, aoB);
    const ic = pushV(c[0], c[1], c[2], nx, ny, nz, aoC);
    const id = pushV(dPt[0], dPt[1], dPt[2], nx, ny, nz, aoD);
    idx.push(ia, ib, ic, ia, ic, id);
  };

  const pushTri = (
    a: [number, number, number],
    bPt: [number, number, number],
    c: [number, number, number],
    ao: number
  ): void => {
    const ux = bPt[0] - a[0];
    const uy = bPt[1] - a[1];
    const uz = bPt[2] - a[2];
    const vx = c[0] - a[0];
    const vy = c[1] - a[1];
    const vz = c[2] - a[2];
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    const ia = pushV(a[0], a[1], a[2], nx, ny, nz, ao);
    const ib = pushV(bPt[0], bPt[1], bPt[2], nx, ny, nz, ao);
    const ic = pushV(c[0], c[1], c[2], nx, ny, nz, ao);
    idx.push(ia, ib, ic);
  };

  // 1. Outer 45° perimeter walls & chamfers (matches 02_panel_solid_chamfer.glb)
  const rings: Array<[number, number, number, number]> = [
    [-hd, hw - b, hh - b, 0.68],
    [-hd + b, hw, hh, 0.88],
    [hd - b, hw, hh, 0.96],
    [hd, hw - b, hh - b, 1.0]
  ];
  const octPts = (z: number, rx: number, ry: number): Array<[number, number, number]> => [
    [-rx, ry - b, z],
    [-rx + b, ry, z],
    [rx - b, ry, z],
    [rx, ry - b, z],
    [rx, -ry + b, z],
    [rx - b, -ry, z],
    [-rx + b, -ry, z],
    [-rx, -ry + b, z]
  ];
  const ringPts = rings.map(([z, rx, ry]) => octPts(z, rx, ry));
  for (let ri = 0; ri < rings.length - 1; ri++) {
    const r0 = ringPts[ri]!;
    const r1 = ringPts[ri + 1]!;
    const a0 = rings[ri]![3];
    const a1 = rings[ri + 1]![3];
    for (let i = 0; i < 8; i++) {
      const ni = (i + 1) % 8;
      pushQuad(r0[i]!, r1[i]!, r1[ni]!, r0[ni]!, a0, a1, a1, a0);
    }
  }

  // 2. Seamless pierced front (+hd) & back (-hd) coplanar faces
  const xMin = -hw + b;
  const xMax = hw - b;
  const yMin = -hh + b;
  const yMax = hh - b;
  const yBot = slotY - slotH * 0.5;
  const yTop = slotY + slotH * 0.5;
  const shw = slotW * 0.5;
  const sortedSlots = [...slotXs].sort((a, bVal) => a - bVal);

  const emitPiercedPlane = (z: number, flip: boolean, ao: number): void => {
    const addRect = (x0: number, y0: number, x1: number, y1: number): void => {
      if (x1 - x0 <= 1e-6 || y1 - y0 <= 1e-6) return;
      if (!flip) {
        pushQuad([x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z], ao, ao, ao, ao);
      } else {
        pushQuad([x0, y0, z], [x0, y1, z], [x1, y1, z], [x1, y0, z], ao, ao, ao, ao);
      }
    };
    const addCorner = (p0: [number, number, number], p1: [number, number, number], p2: [number, number, number]): void => {
      if (!flip) pushTri(p0, p1, p2, ao);
      else pushTri(p0, p2, p1, ao);
    };

    // Inner rectangle clipped by the 4 tiny corner oct-bevels (x in [xMin+b, xMax-b] at top/bottom strips)
    addRect(xMin + b, yMax - b, xMax - b, yMax);
    addRect(xMin, yTop, xMax, yMax - b);
    addRect(xMin, yMin + b, xMax, yBot);
    addRect(xMin + b, yMin, xMax - b, yMin + b);

    // 4 corner bevel triangles on the flat plane
    addCorner([xMin, yMax - b, z], [xMin + b, yMax - b, z], [xMin + b, yMax, z]);
    addCorner([xMax - b, yMax - b, z], [xMax, yMax - b, z], [xMax - b, yMax, z]);
    addCorner([xMin, yMin + b, z], [xMin + b, yMin, z], [xMin + b, yMin + b, z]);
    addCorner([xMax - b, yMin + b, z], [xMax - b, yMin, z], [xMax, yMin + b, z]);

    // Middle pierced band [yBot, yTop]: solid flat pillars between slots
    let cursorX = xMin;
    for (const sx of sortedSlots) {
      const sl = Math.max(cursorX, sx - shw);
      const sr = Math.min(xMax, sx + shw);
      addRect(cursorX, yBot, sl, yTop);
      cursorX = Math.max(cursorX, sr);
    }
    addRect(cursorX, yBot, xMax, yTop);
  };

  emitPiercedPlane(hd, false, 1.0);
  emitPiercedPlane(-hd, true, 0.68);

  // 3. Crisp inward-facing through-slot walls for each fader slot
  for (const sx of sortedSlots) {
    const sl = sx - shw;
    const sr = sx + shw;
    // Left wall (normal +X)
    pushQuad([sl, yBot, -hd], [sl, yBot, hd], [sl, yTop, hd], [sl, yTop, -hd], 0.55, 0.82, 0.82, 0.55);
    // Right wall (normal -X)
    pushQuad([sr, yBot, hd], [sr, yBot, -hd], [sr, yTop, -hd], [sr, yTop, hd], 0.82, 0.55, 0.55, 0.82);
    // Bottom wall (normal +Y)
    pushQuad([sl, yBot, hd], [sl, yBot, -hd], [sr, yBot, -hd], [sr, yBot, hd], 0.82, 0.55, 0.55, 0.82);
    // Top wall (normal -Y)
    pushQuad([sl, yTop, -hd], [sl, yTop, hd], [sr, yTop, hd], [sr, yTop, -hd], 0.55, 0.82, 0.82, 0.55);
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geom.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geom.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geom.setIndex(idx);
  return geom;
}

function descriptorFromManifest(manifest: MxPluginManifest): ModuleDescriptor {
  return {
    typeId: manifest.moduleTypeId,
    title: manifest.panelTitle,
    description: `${manifest.panelTitle} plugin module (${manifest.hpWidth}HP).`,
    hp: manifest.hpWidth,
    category: 'core',
    isSpatial: manifest.hpWidth === 0,
    panelFinish: 'satin_silver',
    ports: manifest.ports.map((p) => ({
      id: p.id,
      label: p.label,
      direction: p.direction,
      signalHint: p.signalHint
    })),
    params: manifest.params.map((p) => ({
      id: p.id,
      label: p.label,
      kind: p.controlKind,
      defaultNorm: p.defaultValue,
      ...(p.primary ? { primary: true } : {}),
      ...(p.stepCount ? { steps: p.stepCount } : {})
    }))
  };
}

export class ModuleBuilder3D {
  readonly stageRoot = new THREE.Group();
  readonly controls: InteractiveControl3D[] = [];
  readonly controlHitMeshes: THREE.Object3D[] = [];
  readonly controlsByKey = new Map<string, InteractiveControl3D>();
  readonly stepPads: InteractiveStepPad3D[] = [];
  readonly stepPadHitMeshes: THREE.Object3D[] = [];
  readonly stepPadsByKey = new Map<string, InteractiveStepPad3D>();
  readonly stepPadsByNode = new Map<string, InteractiveStepPad3D[]>();
  readonly jackMap = new Map<string, JackWorldBinding>();
  readonly jacksList: JackWorldBinding[] = [];
  readonly jackHitMeshes: THREE.Object3D[] = [];
  readonly spatialInstruments: SpatialInstrument3D[] = [];
  readonly movableRacks = new Map<string, MovableRack3D>();
  readonly rackModuleFaceMeshes: THREE.Object3D[] = [];
  readonly rackFocusMeshes: THREE.Object3D[] = [];
  readonly rackGrabMeshes: THREE.Object3D[] = [];
  readonly rackBodyMeshes: THREE.Object3D[] = [];
  readonly movableModules = new Map<string, MovableModule3D>();
  readonly moduleGrabMeshes: THREE.Object3D[] = [];
  readonly samplerTriggerMeshes: THREE.Mesh[] = [];
  private readonly samplerBadgeEntries = new Map<
    string,
    { mesh: THREE.Mesh; darkInk: boolean; widthM: number; heightM: number }
  >();
  readonly speakers: Array<{ nodeId: string; cone: THREE.Object3D; root: THREE.Object3D }> = [];
  readonly seqNodes: Array<{ nodeId: string; nodeIndex: number; lastActiveStep: number }> = [];
  readonly vuLadders: Array<{
    segmentsL: THREE.MeshBasicMaterial[];
    segmentsR: THREE.MeshBasicMaterial[];
    lastLitL: number;
    lastLitR: number;
    lastPeakL: number;
    lastPeakR: number;
  }> = [];

  private readonly tmpSpkPos0 = new THREE.Vector3();
  private readonly tmpSpkPos1 = new THREE.Vector3();
  private readonly moduleById = new Map<string, MxrModuleNode>();

  private readonly rowHeightM = ROW_HEIGHT_3U_M;
  private readonly hpWidthM = HP_WIDTH_M;
  private readonly pbrMats: SharedKitMaterials;
  private readonly previewMats: SharedKitMaterials;
  private mats: SharedKitMaterials;
  private activeSkinId: StageSkinId = 'studio_metal';

  constructor(
    private readonly kit: KitAssetLoader,
    pbrMats: SharedKitMaterials
  ) {
    this.pbrMats = pbrMats;
    this.previewMats = createPreviewKitMaterials();
    this.mats = pbrMats;
    this.stageRoot.name = 'modularxr_rack_and_stage';
  }

  setSkinId(skinId: StageSkinId): void {
    this.activeSkinId = skinId;
    this.mats = skinId === 'neon_preview' ? this.previewMats : this.pbrMats;
  }

  disposeBuiltObjects(): void {
    const sharedMaterials = new Set([...Object.values(this.pbrMats), ...Object.values(this.previewMats)]);
    const geometries = new Set<THREE.BufferGeometry>();
    const materials = new Set<THREE.Material>();
    this.stageRoot.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return;
      if (!this.kit.isSharedGeometry(object.geometry)) geometries.add(object.geometry);
      for (const mat of Array.isArray(object.material) ? object.material : [object.material]) {
        if (!sharedMaterials.has(mat)) materials.add(mat);
      }
    });
    for (const geometry of geometries) geometry.dispose();
    for (const material of materials) {
      if (material instanceof THREE.MeshBasicMaterial && material.map instanceof THREE.CanvasTexture) {
        material.map.dispose();
      }
      material.dispose();
    }
    this.clearStage();
  }

  dispose(): void {
    this.disposeBuiltObjects();
    for (const material of Object.values(this.previewMats)) material.dispose();
  }

  private clearStage(): void {
    this.controls.length = 0;
    this.controlHitMeshes.length = 0;
    this.controlsByKey.clear();
    this.stepPads.length = 0;
    this.stepPadHitMeshes.length = 0;
    this.stepPadsByKey.clear();
    this.stepPadsByNode.clear();
    this.jackMap.clear();
    this.jacksList.length = 0;
    this.jackHitMeshes.length = 0;
    this.spatialInstruments.length = 0;
    this.movableRacks.clear();
    this.rackGrabMeshes.length = 0;
    this.rackFocusMeshes.length = 0;
    this.rackModuleFaceMeshes.length = 0;
    this.rackBodyMeshes.length = 0;
    this.movableModules.clear();
    this.moduleGrabMeshes.length = 0;
    this.samplerTriggerMeshes.length = 0;
    this.samplerBadgeEntries.clear();
    this.speakers.length = 0;
    this.seqNodes.length = 0;
    this.vuLadders.length = 0;
    this.moduleById.clear();
    while (this.stageRoot.children.length > 0) {
      this.stageRoot.remove(this.stageRoot.children[0]!);
    }
  }

  private buildRackCase(rack: MxrRack): MovableRack3D {
    const rackGroup = new THREE.Group();
    rackGroup.name = `rack_${rack.id}`;
    rackGroup.position.set(rack.position[0], rack.position[1], rack.position[2]);
    rackGroup.rotation.set(rack.rotation[0], rack.rotation[1], rack.rotation[2]);

    const rackWidthM = rack.hpWidth * this.hpWidthM;
    const boat = this.kit.createMesh('01_case_7u_ribbed.glb', 'boat_body', this.mats.chassisDark);
    const rails = this.kit.createMesh('01_case_7u_ribbed.glb', 'rails', this.mats.stainlessMachined);
    boat.scale.set(rackWidthM, 1.0, 1.0);
    rails.scale.set(rackWidthM, 1.0, 1.0);
    rackGroup.add(boat, rails);

    const hitMeshes: THREE.Object3D[] = [];
    for (const side of [-1, 1] as const) {
      const earGroup = new THREE.Group();
      earGroup.position.set(side * (rackWidthM * 0.5 + 0.012), 0, 0);
      if (side < 0) earGroup.rotation.z = Math.PI;
      const earPlate = this.kit.createMesh('14_rack_ear_handle.glb', 'ear_plate', this.mats.chassisDark);
      const handle = this.kit.createMesh('14_rack_ear_handle.glb', 'grab_handle', this.mats.stainlessMachined);
      handle.userData = { rackGrabId: rack.id };
      earGroup.add(earPlate, handle);
      rackGroup.add(earGroup);
      hitMeshes.push(handle);
      this.rackBodyMeshes.push(earPlate);
    }

    const titleMesh = createOperationalLabelMesh(rack.title, false, 0.22, 0.02, this.activeSkinId === 'neon_preview', true);
    titleMesh.position.set(0, this.rowHeightM * 0.5 + 0.014, 0.008);
    titleMesh.userData = { rackFocusId: rack.id };
    rackGroup.add(titleMesh);

    this.stageRoot.add(rackGroup);
    const entry: MovableRack3D = { rackId: rack.id, group: rackGroup, hitMeshes };
    this.movableRacks.set(rack.id, entry);
    this.rackGrabMeshes.push(...hitMeshes);
    this.rackFocusMeshes.push(...hitMeshes, titleMesh);
    this.rackBodyMeshes.push(boat, rails);
    return entry;
  }

  rebuildScene(
    scene: MxrScene,
    customManifests: ReadonlyMap<string, MxPluginManifest>
  ): void {
    this.clearStage();

    const racksList: MxrRack[] =
      scene.racks && scene.racks.length > 0
        ? scene.racks
        : [
            {
              id: 'rack_default',
              title: 'STUDIO 7U CASE',
              hpWidth: 104,
              position: [0, 1.24, -0.36],
              rotation: [-0.22, 0, 0]
            }
          ];

    for (const rack of racksList) {
      this.buildRackCase(rack);
    }

    const nodeIndexLookup = new Map<string, number>();
    scene.modules.forEach((m, idx) => {
      nodeIndexLookup.set(m.id, idx);
      this.moduleById.set(m.id, m);
    });

    const legacyRackMods = scene.modules.filter((m) => {
      const d = getModuleDescriptor(m.typeId) ?? (customManifests.get(m.typeId) ? descriptorFromManifest(customManifests.get(m.typeId)!) : undefined);
      return d && !d.isSpatial && m.rackId === undefined;
    });
    let legacyCursorX = -Math.min(0.42, (racksList[0]!.hpWidth * this.hpWidthM) * 0.44);

    for (const mod of scene.modules) {
      const desc =
        getModuleDescriptor(mod.typeId) ??
        (customManifests.get(mod.typeId) ? descriptorFromManifest(customManifests.get(mod.typeId)!) : undefined);
      if (!desc) continue;
      const nIdx = nodeIndexLookup.get(mod.id) ?? 0;

      if (mod.typeId === 'MonitorSpeaker3D') {
        const spkGroup = this.buildMonitorSpeaker3D(mod, nIdx, desc);
        this.stageRoot.add(spkGroup);
        continue;
      }

      if (desc.isSpatial) {
        const spatial = this.buildSpatialInstrument(mod, nIdx, desc);
        if (spatial) {
          this.stageRoot.add(spatial.root);
          this.spatialInstruments.push(spatial);
          this.movableModules.set(mod.id, { nodeId: mod.id, typeId: mod.typeId, root: spatial.root, hitMesh: spatial.hitMesh });
          this.moduleGrabMeshes.push(spatial.hitMesh);
        }
        continue;
      }

      const hp = Math.max(8, desc.hp);
      const panelW = hp * this.hpWidthM - PANEL_GAP_M;
      const modGroup = this.buildRackModule(mod, nIdx, desc, panelW);

      const targetRack = mod.rackId
        ? this.movableRacks.get(mod.rackId)
        : mod.rackId === undefined
          ? this.movableRacks.get(racksList[0]!.id)
          : undefined;

      if (targetRack) {
        let sx = mod.slotX;
        if (sx === undefined && legacyRackMods.includes(mod)) {
          sx = legacyCursorX + panelW * 0.5;
          legacyCursorX += panelW + PANEL_GAP_M;
        }
        modGroup.position.set(sx ?? 0, 0, 0.008);
        targetRack.group.add(modGroup);
      } else {
        modGroup.position.set(mod.position[0], mod.position[1], mod.position[2]);
        const r = mod.rotation ?? [0, 0, 0];
        modGroup.rotation.set(r[0], r[1], r[2]);
        this.stageRoot.add(modGroup);
      }
    }
  }

  private addModuleGrabHeader(group: THREE.Group, mod: MxrModuleNode, panelW: number): void {
    const grabBar = new THREE.Mesh(
      new THREE.PlaneGeometry(Math.max(0.04, panelW * 0.88), 0.022),
      new THREE.MeshBasicMaterial({
        color: '#ffffff',
        transparent: true,
        opacity: 0.0,
        depthWrite: false
      })
    );
    grabBar.position.set(0, this.rowHeightM * 0.5 - 0.014, 0.0086);
    grabBar.userData = { moduleGrabId: mod.id };
    group.add(grabBar);
    this.movableModules.set(mod.id, {
      nodeId: mod.id,
      typeId: mod.typeId,
      root: group,
      hitMesh: grabBar
    });
    this.moduleGrabMeshes.push(grabBar);
  }

  private buildRackModule(
    mod: MxrModuleNode,
    nodeIndex: number,
    desc: ModuleDescriptor,
    panelW: number
  ): THREE.Group {
    const group = new THREE.Group();
    group.name = `module_${mod.id}`;
    const darkInk = mod.panelFinish === 'satin_silver';
    const panelMat = darkInk ? this.mats.satinSilverPanel : this.mats.matteBlackPanel;

    const layout = computeModulePanelLayout(desc, panelW);

    // Render a single seamless faceplate: pierced through-slots when faders exist, or solid chamfered plate otherwise
    if (layout.faderStrips.length > 0) {
      const slotXs = layout.faderStrips.map((f) => f.x);
      const slotH = layout.faderStrips[0]!.travel + FADER_SLOT_END_CLEARANCE;
      const seamlessGeom = buildSeamlessSlottedFaceplateGeometry(panelW, this.rowHeightM, 0.008, 0.0018, slotXs, slotH);
      const panelMesh = new THREE.Mesh(seamlessGeom, panelMat);
      panelMesh.name = 'seamless_slotted_panel';
      this.rackModuleFaceMeshes.push(panelMesh);
      group.add(panelMesh);
    } else {
      for (const sStrip of layout.solidStrips) {
        const panelMesh = this.kit.createMesh('02_panel_solid_chamfer.glb', 'panel', panelMat);
        panelMesh.scale.set(sStrip.width, 1.0, 1.0);
        panelMesh.position.x = sStrip.x;
        this.rackModuleFaceMeshes.push(panelMesh);
        group.add(panelMesh);
      }
    }

    const corners: [number, number][] = [
      [-panelW * 0.5 + 0.009, this.rowHeightM * 0.5 - 0.009],
      [panelW * 0.5 - 0.009, this.rowHeightM * 0.5 - 0.009],
      [-panelW * 0.5 + 0.009, -this.rowHeightM * 0.5 + 0.009],
      [panelW * 0.5 - 0.009, -this.rowHeightM * 0.5 + 0.009]
    ];
    for (const [sx, sy] of corners) {
      const screw = this.kit.createMesh('09_jack_hex_thonkiconn.glb', 'm3_screw', this.mats.stainlessMachined);
      screw.position.set(sx, sy, 0.0041);
      group.add(screw);
    }

    const titleMesh = createOperationalLabelMesh(mod.title ?? desc.title, darkInk, Math.min(0.14, panelW * 0.78), 0.015, this.activeSkinId === 'neon_preview', true);
    titleMesh.position.set(0, this.rowHeightM * 0.5 - 0.013, 0.0052);
    group.add(titleMesh);
    this.addModuleGrabHeader(group, mod, panelW);

    if (mod.typeId === 'MatrixSeq16x4') {
      this.populateMatrixSeq16x4(group, mod, nodeIndex, desc, darkInk);
      return group;
    }

    // Mount true through-hole slotted fader columns + traveling steel tangs
    for (const fStrip of layout.faderStrips) {
      const p = desc.params[fStrip.paramIndex]!;
      const val = mod.params[p.id] ?? p.defaultNorm;
      const colHex = mod.controlColors?.[p.id] ?? mod.accentColor;
      const mixer = mod.typeId === 'MatrixMixer';
      const isBipolar = mixer ? () => (mod.params.bipolar_mode ?? 0) >= 0.5 : undefined;
      const ctrl = this.mountFaderColumn(
        group,
        mod.id,
        nodeIndex,
        p.id,
        fStrip.paramIndex,
        p.label,
        darkInk,
        fStrip.x,
        fStrip.travel,
        val,
        colHex,
        p.defaultNorm,
        isBipolar
          ? (n) =>
              isBipolar()
                ? `${Math.round((n - 0.5) * 200)}%`
                : n <= 0.001
                  ? '-∞ dB'
                  : `${(20 * Math.log10(n)).toFixed(1)} dB`
          : p.formatValue,
        isBipolar
      );
      this.controls.push(ctrl);
      this.controlHitMeshes.push(ctrl.hitMesh);
      this.controlsByKey.set(`${mod.id}.${p.id}`, ctrl);
    }

    // Mount all dials, buttons, and jacks at collision-audited coordinates
    for (const el of layout.elements) {
      if (el.kind === 'fader') continue;
      if (el.kind === 'jack') {
        const pt = desc.ports.find((x) => x.id === el.id)!;
        this.mountJack(group, mod.id, nodeIndex, desc, pt.id, pt.direction, el.x, el.y, 0.0042);
        continue;
      }

      const pIdx = desc.params.findIndex((x) => x.id === el.id);
      const p = desc.params[pIdx]!;
      const val = mod.params[p.id] ?? p.defaultNorm;
      const colHex = mod.controlColors?.[p.id] ?? mod.accentColor;

      const ctrl =
        el.kind === 'dial'
          ? this.mountDial(
              group,
              mod.id,
              nodeIndex,
              p.id,
              pIdx,
              p.label,
              darkInk,
              el.x,
              el.y,
              val,
              colHex,
              Boolean(p.primary),
              el.scale,
              p.formatValue,
              0.0042,
              Boolean(p.bipolar),
              p.defaultNorm
            )
          : this.mountLedButton(
              group,
              mod.id,
              nodeIndex,
              p.id,
              pIdx,
              p.label,
              darkInk,
              el.x,
              el.y,
              val,
              p.steps ?? 2,
              colHex,
              p.stateLabels,
              el.scale,
              0.0042,
              Boolean(p.invertLed)
            );
      this.controls.push(ctrl);
      this.controlHitMeshes.push(ctrl.hitMesh);
      this.controlsByKey.set(`${mod.id}.${p.id}`, ctrl);
    }

    if (mod.typeId === 'MatrixMixer') {
      const labelX = layout.elements.find((element) => element.id === 'cross_tilt')!.x;
      const ioLabel = createOperationalLabelMesh('IN ↑  OUT ↓', darkInk, 0.068, 0.013, this.activeSkinId === 'neon_preview');
      ioLabel.position.set(labelX, -0.090, 0.0048);
      group.add(ioLabel);
    }

    // Center VU ladder in dedicated gap between left/right dial columns on StereoDelayReverb
    if (mod.typeId === 'OneshotSampler') {
      const sampleTag = mod.sampleSource
        ? (() => {
            if (mod.sampleSource.startsWith('builtin:')) {
              return mod.sampleSource.slice('builtin:'.length).toUpperCase().slice(0, 14);
            }
            const frag = mod.sampleSource.split('#')[1];
            const soundName = frag ? (frag.split(':')[0] ?? frag) : (mod.sampleSource.split('/').pop() ?? 'SAMPLE');
            return soundName.toUpperCase().slice(0, 14);
          })()
        : (['KICK', 'SNARE', 'HAT', 'CHORD'][Math.round((mod.params.bank ?? 0) * 3)] ?? 'KICK');
      const pillW = Math.min(0.118, panelW * 0.84);
      const pillH = 0.015;
      const pill = createOperationalLabelMesh(
        `▸ ${sampleTag}`,
        darkInk,
        pillW,
        pillH,
        this.activeSkinId === 'neon_preview',
        true
      );
      pill.position.set(0, this.rowHeightM * 0.5 - 0.030, 0.0062);
      pill.userData = { samplerBrowserNodeId: mod.id };
      group.add(pill);
      this.samplerTriggerMeshes.push(pill);
      this.samplerBadgeEntries.set(mod.id, { mesh: pill, darkInk, widthM: pillW, heightM: pillH });
    }

    if (mod.typeId === 'StereoDelayReverb') {
      this.mountVuLadder(group, 0.0, 0.038, 0.0044, 0.42);
    }

    return group;
  }

  private populateMatrixSeq16x4(
    group: THREE.Group,
    mod: MxrModuleNode,
    nodeIndex: number,
    desc: ModuleDescriptor,
    darkInk: boolean
  ): void {
    this.seqNodes.push({ nodeId: mod.id, nodeIndex, lastActiveStep: -2 });

    const chainTag = mod.seqSerialNextId
      ? 'SERIAL 16XN ->'
      : mod.seqParallelSyncId
        ? 'PARALLEL SYNC'
        : '16X4 MATRIX';
    const chainLbl = createOperationalLabelMesh(chainTag, darkInk, 0.088, 0.012, this.activeSkinId === 'neon_preview');
    chainLbl.position.set(0.104, 0.098, 0.0052);
    group.add(chainLbl);

    const dialXs = [-0.118, -0.056, 0.006, 0.068];
    const dialIds = ['swing', 'gate_len', 'transpose', 'accent'];
    dialIds.forEach((pid, i) => {
      const pIdx = desc.params.findIndex((p) => p.id === pid);
      const p = desc.params[pIdx]!;
      const ctrl = this.mountDial(
        group,
        mod.id,
        nodeIndex,
        p.id,
        pIdx,
        p.label,
        darkInk,
        dialXs[i]!,
        0.072,
        mod.params[p.id] ?? p.defaultNorm,
        mod.accentColor,
        false,
        0.64,
        p.formatValue,
        0.0042,
        Boolean(p.bipolar),
        p.defaultNorm
      );
      this.controls.push(ctrl);
      this.controlHitMeshes.push(ctrl.hitMesh);
      this.controlsByKey.set(`${mod.id}.${p.id}`, ctrl);
    });

    const btnXs = [0.114, 0.140];
    const btnIds = ['run', 'preset'];
    btnIds.forEach((pid, i) => {
      const pIdx = desc.params.findIndex((p) => p.id === pid);
      const p = desc.params[pIdx]!;
      const ctrl = this.mountLedButton(
        group,
        mod.id,
        nodeIndex,
        p.id,
        pIdx,
        p.label,
        darkInk,
        btnXs[i]!,
        0.072,
        mod.params[p.id] ?? p.defaultNorm,
        p.steps ?? 2,
        mod.accentColor,
        p.stateLabels,
        0.78,
        0.0042
      );
      this.controls.push(ctrl);
      this.controlHitMeshes.push(ctrl.hitMesh);
      this.controlsByKey.set(`${mod.id}.${p.id}`, ctrl);
    });

    const rowColors = [
      STUDIO_PALETTE_5[1].hex,
      STUDIO_PALETTE_5[2].hex,
      STUDIO_PALETTE_5[4].hex,
      STUDIO_PALETTE_5[0].hex
    ];
    const rowYs = [0.024, 0.003, -0.018, -0.039];
    const padsForNode: InteractiveStepPad3D[] = [];

    for (let r = 0; r < 4; r++) {
      const rowColor = rowColors[r]!;
      const ry = rowYs[r]!;
      for (let s = 0; s < 16; s++) {
        const sx = -0.135 + s * 0.018;
        const padGroup = new THREE.Group();
        padGroup.position.set(sx, ry, 0.0042);
        padGroup.scale.set(0.72, 0.72, 0.80);

        const initState = mod.seqCells?.[r]?.[s] ?? 0;
        const well = this.kit.createMesh('07_led_chiclet_bezel.glb', 'bezel_well', this.mats.recessedWell);
        const capMat = createLedCapMaterial(rowColor, initState >= 2 ? 1.0 : initState === 1 ? 0.65 : 0.0);
        const cap = this.kit.createMesh('07_led_chiclet_bezel.glb', 'frosted_cap', capMat);
        cap.userData = { seqPadKey: `${mod.id}:${r}:${s}` };

        padGroup.add(well, cap);
        group.add(padGroup);

        let curState = initState;
        const pad: InteractiveStepPad3D = {
          nodeId: mod.id,
          nodeIndex,
          row: r,
          step: s,
          state: curState,
          rowColor,
          hitMesh: cap,
          setState: (nextState: number, isPlayhead = false) => {
            curState = nextState;
            pad.state = nextState;
            const col = nextState === 0 && isPlayhead ? '#F8FAFC' : rowColor;
            const lit = isPlayhead ? 1.0 : nextState >= 2 ? 1.0 : nextState === 1 ? 0.62 : 0.0;
            capMat.uniforms.uColor!.value.set(col);
            capMat.uniforms.uLit!.value = lit;
            cap.position.z = nextState > 0 ? -0.001 : 0.0;
          }
        };
        this.stepPads.push(pad);
        this.stepPadHitMeshes.push(pad.hitMesh);
        this.stepPadsByKey.set(`${mod.id}:${r}:${s}`, pad);
        padsForNode.push(pad);
      }
    }
    this.stepPadsByNode.set(mod.id, padsForNode);

    desc.ports.forEach((pt, pi) => {
      const jx = -0.126 + pi * 0.036;
      this.mountJack(group, mod.id, nodeIndex, desc, pt.id, pt.direction, jx, -0.078, 0.0042);
    });
  }

  private buildMonitorSpeaker3D(
    mod: MxrModuleNode,
    nodeIndex: number,
    desc: ModuleDescriptor
  ): THREE.Group {
    const group = new THREE.Group();
    group.name = `speaker_${mod.id}`;
    group.position.set(mod.position[0], mod.position[1], mod.position[2]);
    const rot = mod.rotation ?? [0, 0, 0];
    group.rotation.set(rot[0], rot[1], rot[2]);

    const cab = this.kit.createMesh('13_studio_monitor_speaker.glb', 'cabinet_body', this.mats.speakerCabinet);
    const baffle = this.kit.createMesh('13_studio_monitor_speaker.glb', 'baffle_front', this.mats.matteBlackPanel);
    const rim = this.kit.createMesh('13_studio_monitor_speaker.glb', 'woofer_rim', this.mats.stainlessMachined);
    const cone = this.kit.createMesh('13_studio_monitor_speaker.glb', 'woofer_cone', this.mats.speakerCone);
    const tweeter = this.kit.createMesh('13_studio_monitor_speaker.glb', 'tweeter_waveguide', this.mats.stainlessMachined);

    cab.userData = { moduleGrabId: mod.id };
    baffle.userData = { moduleGrabId: mod.id };
    this.movableModules.set(mod.id, { nodeId: mod.id, typeId: mod.typeId, root: group, hitMesh: cab });
    this.moduleGrabMeshes.push(cab, baffle);

    const lbl = createOperationalLabelMesh(mod.title ?? mod.id.toUpperCase(), false, 0.12, 0.015, this.activeSkinId === 'neon_preview', true);
    lbl.position.set(0, 0.152, 0.009);
    group.add(cab, baffle, rim, cone, tweeter, lbl);

    // Woofer bottom edge is at y = +0.006 - 0.0665 = -0.0605; controls sit cleanly at y = -0.102 (25mm gap!)
    desc.params.forEach((p, i) => {
      const bx = -0.058 + i * 0.058;
      const val = mod.params[p.id] ?? p.defaultNorm;
      const ctrl =
        p.kind === 'led_button'
          ? this.mountLedButton(group, mod.id, nodeIndex, p.id, i, p.label, false, bx, -0.102, val, p.steps ?? 2, mod.accentColor, p.stateLabels, 0.78, 0.0085)
          : this.mountDial(group, mod.id, nodeIndex, p.id, i, p.label, false, bx, -0.100, val, mod.accentColor, false, 0.62, p.formatValue, 0.0085, Boolean(p.bipolar), p.defaultNorm);
      this.controls.push(ctrl);
      this.controlHitMeshes.push(ctrl.hitMesh);
      this.controlsByKey.set(`${mod.id}.${p.id}`, ctrl);
    });

    desc.ports.forEach((pt, pi) => {
      const jx = -0.054 + pi * 0.036;
      this.mountJack(group, mod.id, nodeIndex, desc, pt.id, pt.direction, jx, -0.146, 0.0085);
    });

    this.speakers.push({ nodeId: mod.id, cone, root: group });
    return group;
  }

  private mountVuLadder(parent: THREE.Group, x: number, y: number, z: number, scale = 0.65): void {
    const vuGroup = new THREE.Group();
    vuGroup.position.set(x, y, z);
    vuGroup.scale.set(scale, scale, scale);
    vuGroup.add(this.kit.createMesh('08_vu_bezel_12seg.glb', 'vu_bezel', this.mats.recessedWell));
    const segsL: THREE.MeshBasicMaterial[] = [];
    const segsR: THREE.MeshBasicMaterial[] = [];
    for (let s = 0; s < 12; s++) {
      const sy = -0.05 + s * 0.0091;
      const mL = new THREE.MeshBasicMaterial({ color: '#171b22' });
      const mR = new THREE.MeshBasicMaterial({ color: '#171b22' });
      const meshL = this.kit.createMesh('08_vu_bezel_12seg.glb', 'vu_seg', mL);
      meshL.position.set(-0.0095, sy, 0.003);
      const meshR = this.kit.createMesh('08_vu_bezel_12seg.glb', 'vu_seg', mR);
      meshR.position.set(0.0095, sy, 0.003);
      vuGroup.add(meshL, meshR);
      segsL.push(mL);
      segsR.push(mR);
    }
    parent.add(vuGroup);
    this.vuLadders.push({
      segmentsL: segsL,
      segmentsR: segsR,
      lastLitL: -1,
      lastLitR: -1,
      lastPeakL: -1,
      lastPeakR: -1
    });
  }

  private mountJack(
    parent: THREE.Group,
    nodeId: string,
    nodeIndex: number,
    desc: ModuleDescriptor,
    portId: string,
    direction: 'input' | 'output',
    x: number,
    y: number,
    z: number
  ): void {
    const jackGroup = new THREE.Group();
    jackGroup.position.set(x, y, z);
    const nut = this.kit.createMesh('09_jack_hex_thonkiconn.glb', 'hex_nut', this.mats.stainlessMachined);
    const collar = this.kit.createMesh('09_jack_hex_thonkiconn.glb', 'collar', this.mats.stainlessMachined);

    // Per-socket inner tunnel wall material: dark machined sleeve when idle, illuminated by internal LED when active!
    const boreWallMat = new THREE.MeshStandardMaterial({
      color: '#1A202B',
      emissive: '#000000',
      emissiveIntensity: 0.0,
      metalness: 0.68,
      roughness: 0.38,
      vertexColors: true
    });
    const bore = this.kit.createMesh('09_jack_hex_thonkiconn.glb', 'hollow_bore', boreWallMat);

    // Deep internal SMD LED lens at bottom of socket hole (pitch dark #020305 when off, glowing core when candidate!)
    const boreLedMat = new THREE.MeshStandardMaterial({
      color: '#020305',
      emissive: '#000000',
      emissiveIntensity: 0.0,
      roughness: 0.25,
      metalness: 0.1
    });
    const boreLed = this.kit.createMesh('09_jack_hex_thonkiconn.glb', 'bore_led', boreLedMat);

    const ringMat = new THREE.MeshBasicMaterial({
      color: direction === 'output' ? STUDIO_PALETTE_5[1].hex : STUDIO_PALETTE_5[0].hex
    });
    const ringMesh = new THREE.Mesh(makeFlatArcGeometry(0.0102, 0.0120, 0, Math.PI * 2, 18), ringMat);
    ringMesh.position.z = 0.0006;

    // Subtle bore-mouth light spill emerging out of the 3.5mm hole when internal LED turns on
    const glowMat = createLedHaloMaterial('#2ED573', 0.0);
    const glowHalo = new THREE.Mesh(new THREE.PlaneGeometry(0.026, 0.026), glowMat);
    glowHalo.position.z = 0.0088;
    glowHalo.visible = false;
    glowHalo.renderOrder = 18;

    // Full 26mm invisible raycast pad covering center bore + collar + nut (colorWrite: false so hole stays 100% crisp)
    const hitDiskMat = new THREE.MeshBasicMaterial({
      colorWrite: false,
      depthWrite: false,
      side: THREE.DoubleSide
    });
    const hitDisk = new THREE.Mesh(new THREE.PlaneGeometry(0.026, 0.026), hitDiskMat);
    hitDisk.position.z = 0.0096;

    const jackKey = `${nodeId}.${portId}`;
    nut.userData = { jackKey };
    collar.userData = { jackKey };
    bore.userData = { jackKey };
    boreLed.userData = { jackKey };
    hitDisk.userData = { jackKey };

    jackGroup.add(nut, collar, bore, boreLed, ringMesh, glowHalo, hitDisk);

    const dirIdx = desc.ports
      .filter((xpt) => xpt.direction === direction)
      .findIndex((xpt) => xpt.id === portId);

    const binding: JackWorldBinding = {
      nodeId,
      portId,
      direction,
      nodeIndex,
      portIndex: Math.max(0, dirIdx),
      mesh: hitDisk,
      getWorldTransform: (posOut, normOut) => {
        jackGroup.updateWorldMatrix(true, false);
        posOut.set(0, 0, 0.0032).applyMatrix4(jackGroup.matrixWorld);
        normOut.set(0, 0, 1).transformDirection(jackGroup.matrixWorld).normalize();
      },
      setCandidateHighlight: (state: JackCandidateGlowState) => {
        if (state === 'off') {
          boreLedMat.color.set('#020305');
          boreLedMat.emissive.set('#000000');
          boreLedMat.emissiveIntensity = 0.0;
          boreWallMat.emissive.set('#000000');
          boreWallMat.emissiveIntensity = 0.0;
          glowHalo.visible = false;
          glowMat.uniforms.uLit!.value = 0.0;
          glowHalo.scale.set(1, 1, 1);
          return;
        }
        const hex = state === 'snapped' ? '#38E8DF' : state === 'replace' ? '#FFA502' : '#2ED573';
        const intensity = state === 'snapped' ? 3.2 : 2.2;
        boreLedMat.color.set('#FFFFFF');
        boreLedMat.emissive.set(hex);
        boreLedMat.emissiveIntensity = intensity;
        // Inner bore metal cylinder reflects the internal LED light upward out of the hole!
        boreWallMat.emissive.set(hex);
        boreWallMat.emissiveIntensity = state === 'snapped' ? 1.35 : 0.85;
        glowHalo.visible = true;
        glowMat.uniforms.uColor!.value.set(hex);
        glowMat.uniforms.uLit!.value = state === 'snapped' ? 1.0 : 0.72;
        glowHalo.scale.set(state === 'snapped' ? 1.25 : 1.0, state === 'snapped' ? 1.25 : 1.0, 1.0);
      }
    };
    this.jackMap.set(jackKey, binding);
    this.jacksList.push(binding);
    this.jackHitMeshes.push(hitDisk);
    parent.add(jackGroup);
  }

  private mountDial(
    parent: THREE.Group,
    nodeId: string,
    nodeIndex: number,
    paramId: string,
    paramIndex: number,
    label: string,
    darkInk: boolean,
    x: number,
    y: number,
    initial: number,
    colorHex: string,
    primary: boolean,
    scale = 1.0,
    formatValue?: (norm: number) => string,
    zOffset = 0.0042,
    bipolar = false,
    defaultNorm = initial
  ): InteractiveControl3D {
    const kitName = primary ? '04_dial_scalloped_10flute.glb' : '05_knob_knurled_pot.glb';
    const root = new THREE.Group();
    root.position.set(x, y, zOffset);
    root.scale.set(scale, scale, scale);

    const isPreview = this.activeSkinId === 'neon_preview';
    const isPastel = this.activeSkinId === 'pastel_ceramic';
    const shaft = this.kit.createMesh(kitName, 'pot_shaft', this.mats.darkShaft);
    const spinGroup = new THREE.Group();
    const ptrMat = new THREE.MeshBasicMaterial({ color: colorHex, toneMapped: !isPreview });
    let hitMesh: THREE.Mesh;
    let xrHitMeshes: THREE.Mesh[];
    let skirtColorMat: THREE.ShaderMaterial | null = null;
    let ao: THREE.Mesh;

    if (isPreview) {
      const body = this.kit.createMesh(kitName, 'neon_body', this.mats.knurledBody);
      const capMat = createPreviewSolidMaterial({
        baseColor: [0.11, 0.125, 0.16],
        metalness: 0.55,
        roughness: 0.36
      });
      const cap = this.kit.createMesh(kitName, 'neon_cap', capMat);
      const ptr = this.kit.createMesh(kitName, 'neon_pointer', ptrMat);
      skirtColorMat = createPreviewSolidMaterial({
        baseColor: colorHex,
        metalness: 0.65,
        roughness: 0.28,
        emissive: colorHex,
        neonGlow: 0.22
      });
      ao = this.kit.createMesh(kitName, 'neon_skirt', skirtColorMat);
      const aoShadow = new THREE.Mesh(
        new THREE.PlaneGeometry(primary ? 0.068 : 0.054, primary ? 0.068 : 0.054),
        createPreviewSolidMaterial({ baseColor: [0, 0, 0], metalness: 0, roughness: 1, contactAO: true })
      );
      aoShadow.position.z = 0.0004;
      root.add(aoShadow);
      body.userData = { controlKey: `${nodeId}.${paramId}` };
      cap.userData = { controlKey: `${nodeId}.${paramId}` };
      spinGroup.add(body, cap, ptr);
      hitMesh = body;
      xrHitMeshes = [body, cap];
    } else if (isPastel) {
      const body = this.kit.createMesh(kitName, 'pastel_body', this.mats.knurledBody);
      const ptr = this.kit.createMesh(kitName, 'pastel_pointer', ptrMat);
      ao = this.kit.createMesh(kitName, 'pastel_skirt', this.mats.stainlessMachined);
      body.userData = { controlKey: `${nodeId}.${paramId}` };
      spinGroup.add(body, ptr);
      hitMesh = body;
      xrHitMeshes = [body];
    } else {
      const body = this.kit.createMesh(kitName, primary ? 'dial_body' : 'knob_body', this.mats.knurledBody);
      const rim = this.kit.createMesh(kitName, 'chamfer_rim', this.mats.stainlessMachined);
      const capMat = new THREE.MeshStandardMaterial({
        color: '#232833',
        roughness: 0.42,
        metalness: 0.25,
        vertexColors: true
      });
      const cap = this.kit.createMesh(kitName, primary ? 'dial_cap' : 'knob_cap', capMat);
      const ptr = this.kit.createMesh(kitName, 'pointer', ptrMat);
      ao = this.kit.createMesh(kitName, 'ao_skirt', this.mats.recessedWell);
      body.userData = { controlKey: `${nodeId}.${paramId}` };
      cap.userData = { controlKey: `${nodeId}.${paramId}` };
      rim.userData = { controlKey: `${nodeId}.${paramId}` };
      spinGroup.add(body, rim, cap, ptr);
      hitMesh = cap;
      xrHitMeshes = [body, rim, cap];
    }

    const arcMat = new THREE.MeshBasicMaterial({ color: colorHex, side: THREE.DoubleSide, toneMapped: !isPreview });
    const rBase = primary ? 0.0255 : 0.0195;
    const arcMesh = new THREE.Mesh(
      makeFlatArcGeometry(rBase, rBase + 0.0028, Math.PI * 0.5, Math.PI * 1.25, 20),
      arcMat
    );
    arcMesh.position.z = 0.0008;

    const lbl = createOperationalLabelMesh(label, darkInk, 0.052, 0.013, isPreview);
    lbl.position.set(0, primary ? -0.032 : -0.026, 0.0010);

    root.add(ao, shaft, spinGroup, arcMesh, lbl);
    parent.add(root);

    let currentColor = colorHex;
    const updateVisual = (norm: number) => {
      const start = Math.PI * 1.25;
      const cur = start - norm * Math.PI * 1.5;
      spinGroup.rotation.z = -(norm - 0.5) * Math.PI * 1.5;
      if (bipolar) {
        const top = Math.PI * 0.5;
        if (Math.abs(norm - 0.5) < 0.008) {
          updateFlatArcGeometryInPlace(arcMesh.geometry, rBase, rBase + 0.0028, top - 0.045, top + 0.045, 20);
        } else {
          const a0 = Math.min(cur, top);
          const a1 = Math.max(cur, top);
          updateFlatArcGeometryInPlace(arcMesh.geometry, rBase, rBase + 0.0028, a0, a1, 20);
        }
      } else {
        updateFlatArcGeometryInPlace(arcMesh.geometry, rBase, rBase + 0.0028, cur, start, 20);
      }
    };
    updateVisual(initial);

    return {
      nodeId,
      nodeIndex,
      paramId,
      paramIndex,
      label,
      kind: 'dial',
      steps: 0,
      bipolar,
      value: initial,
      defaultValue: bipolar ? 0.5 : defaultNorm,
      color: currentColor,
      hitMesh,
      xr: {
        frame: root,
        glowAnchor: root,
        hitMeshes: xrHitMeshes,
        glowSize: [2 * (rBase + 0.007), 2 * (rBase + 0.007)]
      },
      ...(formatValue ? { formatValue } : {}),
      updateVisual,
      setColor: (hex: string) => {
        currentColor = hex;
        ptrMat.color.set(hex);
        arcMat.color.set(hex);
        if (skirtColorMat) {
          const c = new THREE.Color(hex);
          skirtColorMat.uniforms.uBaseColor!.value.set(c.r, c.g, c.b);
          skirtColorMat.uniforms.uEmissive!.value.set(c.r, c.g, c.b);
        }
      }
    };
  }

  private mountFaderColumn(
    parent: THREE.Group,
    nodeId: string,
    nodeIndex: number,
    paramId: string,
    paramIndex: number,
    label: string,
    darkInk: boolean,
    x: number,
    travel: number,
    initial: number,
    colorHex: string,
    defaultNorm: number,
    formatValue?: (norm: number) => string,
    isBipolar?: () => boolean
  ): InteractiveControl3D {
    const colGroup = new THREE.Group();
    colGroup.position.set(x, 0, 0);

    // Mount recessed shadow pocket + inner slot LED light pipes behind the seamless pierced faceplate
    const isPreview = this.activeSkinId === 'neon_preview';
    const cavity = this.kit.createMesh('03_panel_slotted_fader.glb', 'cavity_well', this.mats.recessedWell);
    const railMat = new THREE.MeshBasicMaterial({ color: colorHex, toneMapped: !isPreview });
    const rails = this.kit.createMesh('03_panel_slotted_fader.glb', 'led_rails', railMat);
    const slotScale = (travel + FADER_SLOT_END_CLEARANCE) / (DEFAULT_FADER_TRAVEL + FADER_SLOT_END_CLEARANCE);
    for (const mesh of [cavity, rails]) {
      mesh.scale.y = slotScale;
      mesh.position.y = FADER_SLOT_CENTER_Y * (1 - slotScale);
    }

    const carriage = this.kit.createMesh('06_fader_tbar_tang.glb', 'carriage', this.mats.recessedWell);
    const tang = this.kit.createMesh('06_fader_tbar_tang.glb', 'steel_tang', this.mats.stainlessMachined);
    const tbar = this.kit.createMesh('06_fader_tbar_tang.glb', 'tbar_cap', this.mats.knurledBody);
    const lineMat = new THREE.MeshBasicMaterial({ color: colorHex, toneMapped: !isPreview });
    const line = this.kit.createMesh('06_fader_tbar_tang.glb', 'center_line', lineMat);

    const longThrow = travel > DEFAULT_FADER_TRAVEL;
    if (longThrow) {
      const ticks: THREE.Shape[] = [];
      for (let i = 0; i <= 10; i++) {
        const y = FADER_SLOT_CENTER_Y + (i / 10 - 0.5) * travel;
        const left = i % 5 === 0 ? -0.028 : -0.023;
        const right = -0.019;
        const halfStroke = 0.00055;
        const tick = new THREE.Shape();
        tick.moveTo(left, y - halfStroke);
        tick.lineTo(right, y - halfStroke);
        tick.lineTo(right, y + halfStroke);
        tick.lineTo(left, y + halfStroke);
        tick.closePath();
        ticks.push(tick);
      }
      const scale = new THREE.Mesh(
        new THREE.ShapeGeometry(ticks),
        new THREE.MeshBasicMaterial({ color: darkInk ? '#12151B' : '#EEF2F7', toneMapped: false })
      );
      scale.name = 'fader_scale';
      scale.position.z = 0.0048;
      colGroup.add(scale);
    }
    const capWidthScale = longThrow ? 0.032 / 0.019 : 1;
    tbar.scale.set(capWidthScale, longThrow ? 0.018 / 0.0135 : 1, 1);
    line.scale.x = capWidthScale;
    const slider = new THREE.Group();
    slider.add(carriage, tang, tbar, line);
    tbar.userData = { controlKey: `${nodeId}.${paramId}` };

    const lbl = createOperationalLabelMesh(label, darkInk, 0.044, 0.011, isPreview);
    lbl.position.set(0, longThrow ? -0.044 : -0.022, 0.0048);
    const zeroMark = isBipolar ? createOperationalLabelMesh('0', darkInk, 0.008, 0.009, isPreview) : null;
    if (zeroMark) {
      zeroMark.position.set(0.023, FADER_SLOT_CENTER_Y, 0.0048);
      colGroup.add(zeroMark);
    }

    colGroup.add(cavity, rails, slider, lbl);
    parent.add(colGroup);

    const updateVisual = (norm: number) => {
      slider.position.y = FADER_SLOT_CENTER_Y + (norm - 0.5) * travel;
      if (zeroMark) zeroMark.position.y = FADER_SLOT_CENTER_Y + (isBipolar?.() ? 0 : travel / 2);
    };
    updateVisual(initial);

    return {
      nodeId,
      nodeIndex,
      paramId,
      paramIndex,
      label,
      kind: 'fader',
      steps: 0,
      value: initial,
      get bipolar() { return isBipolar?.() ?? false; },
      get defaultValue() { return isBipolar ? (isBipolar() ? 0.5 : 0) : defaultNorm; },
      color: colorHex,
      hitMesh: tbar,
      xr: { frame: colGroup, glowAnchor: slider, hitMeshes: [tbar], glowSize: [longThrow ? 0.046 : 0.032, longThrow ? 0.030 : 0.025], travel },
      ...(formatValue ? { formatValue } : {}),
      updateVisual,
      setColor: (hex: string) => {
        railMat.color.set(hex);
        lineMat.color.set(hex);
      }
    };
  }

  private mountLedButton(
    parent: THREE.Group,
    nodeId: string,
    nodeIndex: number,
    paramId: string,
    paramIndex: number,
    label: string,
    darkInk: boolean,
    x: number,
    y: number,
    initial: number,
    steps: number,
    colorHex: string,
    stateLabels?: readonly string[],
    scale = 1.0,
    zOffset = 0.0042,
    invertLed = false
  ): InteractiveControl3D {
    const btnGroup = new THREE.Group();
    btnGroup.position.set(x, y, zOffset);
    btnGroup.scale.set(scale, scale, scale);

    const well = this.kit.createMesh('07_led_chiclet_bezel.glb', 'bezel_well', this.mats.recessedWell);
    const stateIdx = Math.round(initial * (steps - 1));
    const initLit = invertLed ? stateIdx === 0 : stateIdx > 0;
    const stateColor =
      steps > 2 && initLit
        ? STUDIO_PALETTE_5[(stateIdx - 1) % STUDIO_PALETTE_5.length]!.hex
        : colorHex;

    const capMat = createLedCapMaterial(stateColor, initLit);
    const cap = this.kit.createMesh('07_led_chiclet_bezel.glb', 'frosted_cap', capMat);
    const haloMat = createLedHaloMaterial(stateColor, initLit);
    const haloBase = new THREE.Mesh(new THREE.PlaneGeometry(0.058, 0.058), haloMat);
    haloBase.position.z = 0.0022;
    const haloCap = new THREE.Mesh(new THREE.PlaneGeometry(0.044, 0.044), haloMat);
    haloCap.position.z = 0.0092;

    const lbl = createOperationalLabelMesh(label, darkInk, 0.044, 0.011, this.activeSkinId === 'neon_preview');
    lbl.position.set(0, -0.016, 0.0015);

    cap.userData = { controlKey: `${nodeId}.${paramId}` };
    btnGroup.add(well, haloBase, cap, haloCap, lbl);
    parent.add(btnGroup);

    let customHex = colorHex;
    let lastNorm = initial;
    const updateVisual = (norm: number) => {
      lastNorm = norm;
      const idx = Math.round(norm * (steps - 1));
      const lit = invertLed ? idx === 0 : idx > 0;
      const col =
        steps > 2 && lit
          ? STUDIO_PALETTE_5[(idx - 1) % STUDIO_PALETTE_5.length]!.hex
          : customHex;
      capMat.uniforms.uLit!.value = lit ? 1.0 : 0.0;
      capMat.uniforms.uColor!.value.set(col);
      haloMat.uniforms.uLit!.value = lit ? 1.0 : 0.0;
      haloMat.uniforms.uColor!.value.set(col);
      cap.position.z = lit ? -0.0012 : 0.0;
      haloCap.position.z = lit ? 0.0080 : 0.0092;
    };

    return {
      nodeId,
      nodeIndex,
      paramId,
      paramIndex,
      label,
      kind: 'led_button',
      steps,
      value: initial,
      defaultValue: initial,
      color: colorHex,
      hitMesh: cap,
      formatValue: (n) => {
        const idx = Math.round(n * Math.max(1, steps - 1));
        return stateLabels?.[idx] ?? `${idx + 1}/${steps}`;
      },
      updateVisual,
      setColor: (hex: string) => {
        customHex = hex;
        updateVisual(lastNorm);
      }
    };
  }

  private buildSpatialInstrument(
    mod: MxrModuleNode,
    nodeIndex: number,
    desc: ModuleDescriptor
  ): SpatialInstrument3D | null {
    const root = new THREE.Group();
    root.name = `spatial_${mod.id}`;
    root.position.set(mod.position[0], mod.position[1], mod.position[2]);

    const addJacks = (yBase: number) => {
      desc.ports.forEach((pt, i) => {
        const jx = (i - (desc.ports.length - 1) * 0.5) * 0.036;
        this.mountJack(root, mod.id, nodeIndex, desc, pt.id, pt.direction, jx, yBase, 0.015);
      });
    };

    if (mod.typeId === 'SnapshotMorphOrb') {
      const outer = this.kit.createMesh('11_spatial_gyro_gimbal.glb', 'outer_ring', this.mats.stainlessMachined);
      const mid = this.kit.createMesh('11_spatial_gyro_gimbal.glb', 'mid_ring', this.mats.darkShaft);
      const inner = this.kit.createMesh('11_spatial_gyro_gimbal.glb', 'inner_ring', this.mats.stainlessMachined);
      const ferroMat = createFerrofluidMaterial(STUDIO_PALETTE_5[0].hex, STUDIO_PALETTE_5[1].hex);
      const core = this.kit.createMesh('11_spatial_gyro_gimbal.glb', 'ferro_core', ferroMat);
      core.userData = { spatialNodeId: mod.id, moduleGrabId: mod.id };
      const lbl = createOperationalLabelMesh(mod.title ?? desc.title, false, 0.14, 0.02, this.activeSkinId === 'neon_preview', true);
      lbl.position.set(0, 0.14, 0);
      root.add(outer, mid, inner, core, lbl);
      addJacks(-0.14);

      return {
        nodeId: mod.id,
        nodeIndex,
        typeId: 'SnapshotMorphOrb',
        root,
        hitMesh: core,
        update: (timeSec, _portV, normParams) => {
          const ox = normParams.orb_x ?? 0.5;
          const oy = normParams.orb_y ?? 0.5;
          const oz = normParams.orb_z ?? 0.5;
          outer.rotation.y = (ox - 0.5) * 1.4 + timeSec * 0.42;
          mid.rotation.x = (oy - 0.5) * 1.4 + Math.PI * 0.25 + timeSec * 0.62;
          inner.rotation.z = (oz - 0.5) * 1.4;
          inner.rotation.y = Math.PI * 0.35 - timeSec * 0.88;
          ferroMat.uniforms.uTime!.value = timeSec;
          ferroMat.uniforms.uActivity!.value = 0.35 + (ox + oy + oz) * 0.28;
        },
        setColor: (hex: string) => {
          ferroMat.uniforms.uColorA!.value.set(hex);
        }
      };
    }

    if (mod.typeId === 'AirRibbonTheremin') {
      const arch = this.kit.createMesh('12_spatial_ribbon_perc.glb', 'ribbon_arch', this.mats.stainlessMachined);
      const anchors = this.kit.createMesh('12_spatial_ribbon_perc.glb', 'ribbon_anchors', this.mats.matteBlackPanel);
      const stripMat = new THREE.MeshStandardMaterial({
        color: mod.accentColor,
        emissive: mod.accentColor,
        emissiveIntensity: 0.35,
        roughness: 0.3,
        metalness: 0.4,
        vertexColors: true
      });
      const strip = this.kit.createMesh('12_spatial_ribbon_perc.glb', 'ribbon_strip', stripMat);
      strip.userData = { spatialNodeId: mod.id, moduleGrabId: mod.id };
      const lbl = createOperationalLabelMesh(mod.title ?? desc.title, false, 0.14, 0.02, this.activeSkinId === 'neon_preview', true);
      lbl.position.set(0, 0.068, 0);
      root.add(arch, anchors, strip, lbl);
      addJacks(-0.048);

      return {
        nodeId: mod.id,
        nodeIndex,
        typeId: 'AirRibbonTheremin',
        root,
        hitMesh: strip,
        update: () => {},
        setColor: (hex: string) => {
          stripMat.color.set(hex);
          stripMat.emissive.set(hex);
        }
      };
    }

    if (mod.typeId === 'SpatialPercPads') {
      const ring = this.kit.createMesh('12_spatial_ribbon_perc.glb', 'perc_ring', this.mats.stainlessMachined);
      const headMat = new THREE.MeshStandardMaterial({
        color: '#1b2028',
        emissive: mod.accentColor,
        emissiveIntensity: 0.22,
        roughness: 0.3,
        metalness: 0.35,
        vertexColors: true
      });
      const head = this.kit.createMesh('12_spatial_ribbon_perc.glb', 'perc_head', headMat);
      ring.rotation.x = -Math.PI * 0.35;
      head.rotation.x = -Math.PI * 0.35;
      head.userData = { spatialNodeId: mod.id, moduleGrabId: mod.id };
      const lbl = createOperationalLabelMesh(mod.title ?? desc.title, false, 0.12, 0.02, this.activeSkinId === 'neon_preview', true);
      lbl.position.set(0, 0.088, 0);
      root.add(ring, head, lbl);
      addJacks(-0.08);

      return {
        nodeId: mod.id,
        nodeIndex,
        typeId: 'SpatialPercPads',
        root,
        hitMesh: head,
        update: (_timeSec, portVoltages) => {
          const outV = Math.abs(portVoltages[nodeIndex * 8] ?? 0);
          headMat.emissiveIntensity = 0.2 + Math.min(1.6, outV * 0.35);
        },
        setColor: (hex: string) => {
          headMat.emissive.set(hex);
        }
      };
    }

    return null;
  }

  getSpeakerWorldPositions(): [THREE.Vector3?, THREE.Vector3?] {
    const out: [THREE.Vector3?, THREE.Vector3?] = [];
    if (this.speakers[0]) {
      this.speakers[0].root.getWorldPosition(this.tmpSpkPos0);
      out[0] = this.tmpSpkPos0;
    }
    if (this.speakers[1]) {
      this.speakers[1].root.getWorldPosition(this.tmpSpkPos1);
      out[1] = this.tmpSpkPos1;
    }
    return out;
  }

  updateTelemetry(
    rmsL: number,
    rmsR: number,
    peakL: number,
    peakR: number,
    timeSec: number,
    portVoltages: Float32Array,
    scene: MxrScene
  ): void {
    const litL = Math.min(12, Math.floor(rmsL * 14));
    const litR = Math.min(12, Math.floor(rmsR * 14));
    const peakLIdx = peakL > 0.03 ? Math.min(11, Math.floor(peakL * 12)) : -1;
    const peakRIdx = peakR > 0.03 ? Math.min(11, Math.floor(peakR * 12)) : -1;

    for (const ladder of this.vuLadders) {
      if (
        ladder.lastLitL === litL &&
        ladder.lastLitR === litR &&
        ladder.lastPeakL === peakLIdx &&
        ladder.lastPeakR === peakRIdx
      ) {
        continue;
      }
      ladder.lastLitL = litL;
      ladder.lastLitR = litR;
      ladder.lastPeakL = peakLIdx;
      ladder.lastPeakR = peakRIdx;
      for (let s = 0; s < 12; s++) {
        const segHex =
          s < 7
            ? STUDIO_PALETTE_5[3].hex
            : s < 10
              ? STUDIO_PALETTE_5[2].hex
              : STUDIO_PALETTE_5[1].hex;
        const onL = s < litL || s === peakLIdx;
        const onR = s < litR || s === peakRIdx;
        ladder.segmentsL[s]!.color.set(onL ? segHex : '#141820');
        ladder.segmentsR[s]!.color.set(onR ? segHex : '#141820');
      }
    }

    for (const seqInfo of this.seqNodes) {
      const rawStep = portVoltages[seqInfo.nodeIndex * 8 + 7] ?? -1;
      const activeStep = rawStep >= -0.25 ? Math.round(rawStep) & 15 : -1;
      if (activeStep === seqInfo.lastActiveStep) continue;
      const prevStep = seqInfo.lastActiveStep;
      seqInfo.lastActiveStep = activeStep;
      const pads = this.stepPadsByNode.get(seqInfo.nodeId);
      if (!pads) continue;
      for (const pad of pads) {
        if (pad.step === activeStep || pad.step === prevStep || prevStep === -2) {
          pad.setState(pad.state, pad.step === activeStep);
        }
      }
    }

    const drivePump = Math.min(0.0055, (rmsL + rmsR) * 0.016 * (0.5 + 0.5 * Math.sin(timeSec * 48)));
    for (const spk of this.speakers) {
      spk.cone.position.z = drivePump;
    }

    for (const sp of this.spatialInstruments) {
      const mod = this.moduleById.get(sp.nodeId) ?? scene.modules.find((m) => m.id === sp.nodeId);
      sp.update(timeSec, portVoltages, mod?.params ?? {});
    }
  }

  updateSamplerBadge(nodeId: string, sampleTag: string): void {
    const entry = this.samplerBadgeEntries.get(nodeId);
    if (!entry || typeof document === 'undefined') return;
    const labelText = `▸ ${sampleTag.toUpperCase().slice(0, 14)}`;
    const previewFont = this.activeSkinId === 'neon_preview';
    const canvas = createTextCanvas(256, 64, entry.widthM / entry.heightM);
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = entry.darkInk ? '#12151B' : '#EEF2F7';
    ctx.font = textFont(previewFont ? 700 : 800, 38);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    drawText(ctx, labelText, 128, 33, 246);
    const mat = entry.mesh.material as THREE.MeshBasicMaterial;
    mat.map?.dispose();
    mat.map = createTextTexture(canvas);
    mat.needsUpdate = true;
  }
}
