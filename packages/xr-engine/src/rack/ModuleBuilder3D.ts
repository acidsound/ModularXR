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
  HIT_PROXY_LAYER,
  createContactAoMaterial,
  createFerrofluidMaterial,
  createInstancedDialArcMaterial,
  createInstancedJackHighlightMaterial,
  createInstancedLedCapMaterial,
  createInstancedLedHaloMaterial,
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

interface SilkscreenLabelSpec {
  text: string;
  x: number;
  y: number;
  widthM: number;
  heightM: number;
  isTitle?: boolean;
}

interface SilkscreenTickSpec {
  x0: number;
  x1: number;
  y: number;
  halfStroke: number;
}

interface ModuleSilkscreenCollector {
  labels: SilkscreenLabelSpec[];
  ticks: SilkscreenTickSpec[];
}

function createModuleSilkscreenMesh(
  modId: string,
  panelW: number,
  panelH: number,
  darkInk: boolean,
  previewFont: boolean,
  collector: ModuleSilkscreenCollector
): THREE.Mesh {
  let tex: THREE.CanvasTexture | null = null;
  if (typeof document !== 'undefined') {
    const canvasH = 512;
    const canvasW = Math.max(128, Math.round(canvasH * (panelW / panelH)));
    const canvas = document.createElement('canvas');
    canvas.width = canvasW;
    canvas.height = canvasH;
    const ctx = canvas.getContext('2d')!;
    const ink = darkInk ? '#12151B' : '#EEF2F7';
    ctx.fillStyle = ink;

    for (const tick of collector.ticks) {
      const px0 = ((tick.x0 + panelW * 0.5) / panelW) * canvasW;
      const px1 = ((tick.x1 + panelW * 0.5) / panelW) * canvasW;
      const py = ((panelH * 0.5 - tick.y) / panelH) * canvasH;
      const ph = Math.max(1.5, ((tick.halfStroke * 2) / panelH) * canvasH);
      ctx.fillRect(px0, py - ph * 0.5, Math.max(1, px1 - px0), ph);
    }

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const lbl of collector.labels) {
      const px = ((lbl.x + panelW * 0.5) / panelW) * canvasW;
      const py = ((panelH * 0.5 - lbl.y) / panelH) * canvasH;
      const boxW = (lbl.widthM / panelW) * canvasW;
      const boxH = (lbl.heightM / panelH) * canvasH;
      const fontPx = Math.max(
        10,
        Math.round(boxH * (lbl.isTitle ? 0.62 : previewFont ? 0.50 : 0.48))
      );
      ctx.font = textFont(previewFont ? 700 : 800, fontPx);
      ctx.fillText(lbl.text, px, py, boxW * 0.96);
    }

    tex = createTextTexture(canvas);
  }

  const geom = new THREE.PlaneGeometry(panelW, panelH);
  const mat = new THREE.MeshBasicMaterial({
    map: tex,
    transparent: true,
    depthWrite: false,
    toneMapped: !previewFont
  });
  const mesh = new THREE.Mesh(geom, mat);
  mesh.name = `label_silkscreen_${modId}`;
  mesh.position.set(0, 0, 0.0051);
  return mesh;
}

interface InstanceBucket {
  key: string;
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  usesColor: boolean;
  attrKind: 'none' | 'lit' | 'arc';
  renderOrder: number;
  handles: InstanceHandle[];
  mesh: THREE.InstancedMesh | null;
  attr: THREE.InstancedBufferAttribute | null;
}

interface InstanceHandle {
  bucket: InstanceBucket;
  index: number;
  anchor: THREE.Object3D;
  localMatrix: THREE.Matrix4 | null;
  color: THREE.Color;
  lit: number;
  arc: [number, number, number, number];
}

const VU_COLOR_OFF = new THREE.Color('#141820');
const VU_COLOR_LOW = new THREE.Color(STUDIO_PALETTE_5[3].hex);
const VU_COLOR_MID = new THREE.Color(STUDIO_PALETTE_5[2].hex);
const VU_COLOR_HI = new THREE.Color(STUDIO_PALETTE_5[1].hex);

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
    instanced: THREE.InstancedMesh;
    lastLitL: number;
    lastLitR: number;
    lastPeakL: number;
    lastPeakR: number;
  }> = [];

  private readonly tmpSpkPos0 = new THREE.Vector3();
  private readonly tmpSpkPos1 = new THREE.Vector3();
  private readonly tmpColor = new THREE.Color();
  private readonly tmpMatA = new THREE.Matrix4();
  private readonly tmpMatB = new THREE.Matrix4();
  private readonly tmpMatC = new THREE.Matrix4();
  private readonly invStageMatrix = new THREE.Matrix4();
  private readonly moduleById = new Map<string, MxrModuleNode>();

  private readonly rowHeightM = ROW_HEIGHT_3U_M;
  private readonly hpWidthM = HP_WIDTH_M;
  private readonly pbrMats: SharedKitMaterials;
  private readonly previewMats: SharedKitMaterials;
  private mats: SharedKitMaterials;
  private activeSkinId: StageSkinId = 'studio_metal';
  private readonly stageInstancing: boolean;

  // Shared builder-owned geometries & materials (disposed only in dispose(), never per rebuild)
  private readonly sharedHitPlaneGeom = new THREE.PlaneGeometry(1, 1);
  private readonly sharedUnitQuadGeom = new THREE.PlaneGeometry(2, 2);
  private readonly sharedHaloQuadGeom = new THREE.PlaneGeometry(0.058, 0.058);
  private readonly sharedAoQuadGeom = new THREE.PlaneGeometry(1, 1);
  private readonly sharedJackRingGeom = makeFlatArcGeometry(0.0102, 0.0120, 0, Math.PI * 2, 18);
  private readonly sharedZeroMarkGeom = new THREE.PlaneGeometry(0.008, 0.009);
  private readonly sharedOwnedGeometries: Set<THREE.BufferGeometry>;

  private readonly sharedHitProxyMat = new THREE.MeshBasicMaterial({
    colorWrite: false,
    depthWrite: false,
    side: THREE.DoubleSide
  });
  private readonly sharedContactAoMat = createContactAoMaterial();
  private readonly sharedDialCapPbrMat = new THREE.MeshStandardMaterial({
    color: '#232833',
    roughness: 0.42,
    metalness: 0.25,
    vertexColors: true
  });
  private readonly sharedDialCapPreviewMat = createPreviewSolidMaterial({
    baseColor: [0.11, 0.125, 0.16],
    metalness: 0.55,
    roughness: 0.36
  });
  private readonly sharedNeonSkirtMat = createPreviewSolidMaterial({
    baseColor: [1, 1, 1],
    metalness: 0.65,
    roughness: 0.28,
    emissive: [1, 1, 1],
    neonGlow: 0.22
  });
  private readonly sharedJackBoreIdleMat = new THREE.MeshStandardMaterial({
    color: '#1A202B',
    emissive: '#000000',
    emissiveIntensity: 0.0,
    metalness: 0.68,
    roughness: 0.38,
    vertexColors: true
  });
  private readonly sharedJackLedIdleMat = new THREE.MeshStandardMaterial({
    color: '#020305',
    emissive: '#000000',
    emissiveIntensity: 0.0,
    roughness: 0.25,
    metalness: 0.1
  });
  private readonly sharedBasicWhiteToneMapped = new THREE.MeshBasicMaterial({
    color: '#ffffff',
    toneMapped: true
  });
  private readonly sharedBasicWhiteUnmapped = new THREE.MeshBasicMaterial({
    color: '#ffffff',
    toneMapped: false
  });
  private readonly sharedInstancedLedCapMat = createInstancedLedCapMaterial();
  private readonly sharedInstancedLedHaloMat = createInstancedLedHaloMaterial();
  private readonly sharedInstancedDialArcMatTone = createInstancedDialArcMaterial(true);
  private readonly sharedInstancedDialArcMatRaw = createInstancedDialArcMaterial(false);
  private readonly sharedJackHlBoreMat = createInstancedJackHighlightMaterial(false);
  private readonly sharedJackHlLedMat = createInstancedJackHighlightMaterial(true);
  private readonly zeroMarkMats = new Map<string, THREE.MeshBasicMaterial>();
  private readonly sharedOwnedMaterials: Set<THREE.Material>;

  // Stage-wide hardware instancing state (rebuilt per rebuildScene)
  private readonly instancedGroup = new THREE.Group();
  private readonly instanceBuckets = new Map<string, InstanceBucket>();
  private readonly activeJackHighlights = new Map<
    string,
    { anchor: THREE.Object3D; state: Exclude<JackCandidateGlowState, 'off'> }
  >();
  private jackHlBoreMesh: THREE.InstancedMesh | null = null;
  private jackHlBoreAttr: THREE.InstancedBufferAttribute | null = null;
  private jackHlLedMesh: THREE.InstancedMesh | null = null;
  private jackHlLedAttr: THREE.InstancedBufferAttribute | null = null;
  private jackHlHaloMesh: THREE.InstancedMesh | null = null;
  private jackHlHaloAttr: THREE.InstancedBufferAttribute | null = null;
  private jackHighlightBatchDepth = 0;
  private jackHighlightDirty = false;

  constructor(
    private readonly kit: KitAssetLoader,
    pbrMats: SharedKitMaterials,
    opts?: { stageInstancing?: boolean }
  ) {
    this.pbrMats = pbrMats;
    this.previewMats = createPreviewKitMaterials();
    this.mats = pbrMats;
    this.stageInstancing = opts?.stageInstancing ?? true;
    this.stageRoot.name = 'modularxr_rack_and_stage';
    this.instancedGroup.name = 'stage_hardware_instances';

    this.sharedOwnedGeometries = new Set([
      this.sharedHitPlaneGeom,
      this.sharedUnitQuadGeom,
      this.sharedHaloQuadGeom,
      this.sharedAoQuadGeom,
      this.sharedJackRingGeom,
      this.sharedZeroMarkGeom
    ]);
    this.sharedOwnedMaterials = new Set([
      this.sharedHitProxyMat,
      this.sharedContactAoMat,
      this.sharedDialCapPbrMat,
      this.sharedDialCapPreviewMat,
      this.sharedNeonSkirtMat,
      this.sharedJackBoreIdleMat,
      this.sharedJackLedIdleMat,
      this.sharedBasicWhiteToneMapped,
      this.sharedBasicWhiteUnmapped,
      this.sharedInstancedLedCapMat,
      this.sharedInstancedLedHaloMat,
      this.sharedInstancedDialArcMatTone,
      this.sharedInstancedDialArcMatRaw,
      this.sharedJackHlBoreMat,
      this.sharedJackHlLedMat
    ]);
  }

  private getZeroMarkMaterial(darkInk: boolean, previewFont: boolean): THREE.MeshBasicMaterial {
    const key = `${darkInk ? 1 : 0}_${previewFont ? 1 : 0}`;
    let mat = this.zeroMarkMats.get(key);
    if (!mat) {
      let tex: THREE.CanvasTexture | null = null;
      if (typeof document !== 'undefined') {
        const canvas = document.createElement('canvas');
        canvas.width = 64;
        canvas.height = 64;
        const ctx = canvas.getContext('2d')!;
        ctx.fillStyle = darkInk ? '#12151B' : '#EEF2F7';
        ctx.font = textFont(previewFont ? 700 : 800, 38);
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('0', 32, 33);
        tex = createTextTexture(canvas);
      }
      mat = new THREE.MeshBasicMaterial({
        map: tex,
        transparent: true,
        depthWrite: false,
        toneMapped: !previewFont
      });
      this.zeroMarkMats.set(key, mat);
      this.sharedOwnedMaterials.add(mat);
    }
    return mat;
  }

  private addInstancedPart(
    key: string,
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    anchor: THREE.Object3D,
    opts?: {
      localMatrix?: THREE.Matrix4 | null;
      colorHex?: string;
      attrKind?: 'none' | 'lit' | 'arc';
      lit?: number;
      arc?: [number, number, number, number];
      renderOrder?: number;
    }
  ): InstanceHandle {
    let bucket = this.instanceBuckets.get(key);
    if (!bucket) {
      bucket = {
        key,
        geometry,
        material,
        usesColor: Boolean(opts?.colorHex),
        attrKind: opts?.attrKind ?? 'none',
        renderOrder: opts?.renderOrder ?? 0,
        handles: [],
        mesh: null,
        attr: null
      };
      this.instanceBuckets.set(key, bucket);
    } else if (opts?.colorHex) {
      bucket.usesColor = true;
    }
    const handle: InstanceHandle = {
      bucket,
      index: bucket.handles.length,
      anchor,
      localMatrix: opts?.localMatrix ?? null,
      color: new THREE.Color(opts?.colorHex ?? '#ffffff'),
      lit: opts?.lit ?? 0,
      arc: opts?.arc ?? [0.85, 1.0, 0, 0]
    };
    bucket.handles.push(handle);
    return handle;
  }

  private syncHandleMatrix(h: InstanceHandle): void {
    const mesh = h.bucket.mesh;
    if (!mesh) return;
    h.anchor.updateWorldMatrix(true, false);
    if (h.localMatrix) {
      this.tmpMatA.multiplyMatrices(h.anchor.matrixWorld, h.localMatrix);
      this.tmpMatB.multiplyMatrices(this.invStageMatrix, this.tmpMatA);
    } else {
      this.tmpMatB.multiplyMatrices(this.invStageMatrix, h.anchor.matrixWorld);
    }
    mesh.setMatrixAt(h.index, this.tmpMatB);
    mesh.instanceMatrix.needsUpdate = true;
  }

  private updateHandleColor(h: InstanceHandle, hex: string): void {
    h.color.set(hex);
    if (h.bucket.mesh) {
      h.bucket.mesh.setColorAt(h.index, h.color);
      if (h.bucket.mesh.instanceColor) h.bucket.mesh.instanceColor.needsUpdate = true;
    }
  }

  private updateHandleLit(h: InstanceHandle, lit: number): void {
    h.lit = lit;
    if (h.bucket.attr) {
      h.bucket.attr.setX(h.index, lit);
      h.bucket.attr.needsUpdate = true;
    }
  }

  private updateHandleArc(h: InstanceHandle, rInNorm: number, rOutNorm: number, a0: number, a1: number): void {
    h.arc[0] = rInNorm;
    h.arc[1] = rOutNorm;
    h.arc[2] = a0;
    h.arc[3] = a1;
    if (h.bucket.attr) {
      h.bucket.attr.setXYZW(h.index, rInNorm, rOutNorm, a0, a1);
      h.bucket.attr.needsUpdate = true;
    }
  }

  private finalizeHardwareInstances(): void {
    if (!this.stageInstancing) return;
    this.stageRoot.updateMatrixWorld(true);
    this.invStageMatrix.copy(this.stageRoot.matrixWorld).invert();

    for (const bucket of this.instanceBuckets.values()) {
      const count = bucket.handles.length;
      if (count === 0) continue;

      let geom = bucket.geometry;
      let attr: THREE.InstancedBufferAttribute | null = null;
      if (bucket.attrKind === 'lit') {
        geom = bucket.geometry.clone();
        const arr = new Float32Array(count);
        for (let i = 0; i < count; i++) arr[i] = bucket.handles[i]!.lit;
        attr = new THREE.InstancedBufferAttribute(arr, 1);
        geom.setAttribute('aLit', attr);
      } else if (bucket.attrKind === 'arc') {
        geom = bucket.geometry.clone();
        const arr = new Float32Array(count * 4);
        for (let i = 0; i < count; i++) {
          const a = bucket.handles[i]!.arc;
          arr[i * 4] = a[0];
          arr[i * 4 + 1] = a[1];
          arr[i * 4 + 2] = a[2];
          arr[i * 4 + 3] = a[3];
        }
        attr = new THREE.InstancedBufferAttribute(arr, 4);
        geom.setAttribute('aArc', attr);
      }

      const inst = new THREE.InstancedMesh(geom, bucket.material, count);
      inst.name = `inst_${bucket.key}`;
      inst.frustumCulled = false;
      if (bucket.renderOrder !== 0) inst.renderOrder = bucket.renderOrder;

      for (let i = 0; i < count; i++) {
        const h = bucket.handles[i]!;
        if (h.localMatrix) {
          this.tmpMatA.multiplyMatrices(h.anchor.matrixWorld, h.localMatrix);
          this.tmpMatB.multiplyMatrices(this.invStageMatrix, this.tmpMatA);
        } else {
          this.tmpMatB.multiplyMatrices(this.invStageMatrix, h.anchor.matrixWorld);
        }
        inst.setMatrixAt(i, this.tmpMatB);
        if (bucket.usesColor) {
          inst.setColorAt(i, h.color);
        }
      }
      inst.instanceMatrix.needsUpdate = true;
      if (inst.instanceColor) inst.instanceColor.needsUpdate = true;

      bucket.mesh = inst;
      bucket.attr = attr;
      this.instancedGroup.add(inst);
    }

    // Allocate on-demand candidate-socket highlight overlays (count = 0 & hidden when idle -> 0 GPU draw calls)
    const maxJacks = this.jacksList.length;
    if (maxJacks > 0) {
      const boreGeom = this.kit.getGeometry('09_jack_hex_thonkiconn.glb', 'hollow_bore').clone();
      this.jackHlBoreAttr = new THREE.InstancedBufferAttribute(new Float32Array(maxJacks), 1);
      boreGeom.setAttribute('aIntensity', this.jackHlBoreAttr);
      this.jackHlBoreMesh = new THREE.InstancedMesh(boreGeom, this.sharedJackHlBoreMat, maxJacks);
      this.jackHlBoreMesh.name = 'inst_jack_hl_bore';
      this.jackHlBoreMesh.frustumCulled = false;
      this.jackHlBoreMesh.count = 0;
      this.jackHlBoreMesh.visible = false;

      const ledGeom = this.kit.getGeometry('09_jack_hex_thonkiconn.glb', 'bore_led').clone();
      this.jackHlLedAttr = new THREE.InstancedBufferAttribute(new Float32Array(maxJacks), 1);
      ledGeom.setAttribute('aIntensity', this.jackHlLedAttr);
      this.jackHlLedMesh = new THREE.InstancedMesh(ledGeom, this.sharedJackHlLedMat, maxJacks);
      this.jackHlLedMesh.name = 'inst_jack_hl_led';
      this.jackHlLedMesh.frustumCulled = false;
      this.jackHlLedMesh.count = 0;
      this.jackHlLedMesh.visible = false;

      const haloGeom = this.sharedHaloQuadGeom.clone();
      this.jackHlHaloAttr = new THREE.InstancedBufferAttribute(new Float32Array(maxJacks), 1);
      haloGeom.setAttribute('aLit', this.jackHlHaloAttr);
      this.jackHlHaloMesh = new THREE.InstancedMesh(haloGeom, this.sharedInstancedLedHaloMat, maxJacks);
      this.jackHlHaloMesh.name = 'inst_jack_hl_halo';
      this.jackHlHaloMesh.frustumCulled = false;
      this.jackHlHaloMesh.renderOrder = 18;
      this.jackHlHaloMesh.count = 0;
      this.jackHlHaloMesh.visible = false;

      this.instancedGroup.add(this.jackHlBoreMesh, this.jackHlLedMesh, this.jackHlHaloMesh);
    }

    if (!this.instancedGroup.parent) {
      this.stageRoot.add(this.instancedGroup);
    }
  }

  /** Re-syncs stage-wide hardware InstancedMesh transforms after a rack or module moves. */
  syncInstanceMatrices(): void {
    if (!this.stageInstancing) return;
    this.stageRoot.updateMatrixWorld(true);
    this.invStageMatrix.copy(this.stageRoot.matrixWorld).invert();
    for (const bucket of this.instanceBuckets.values()) {
      const mesh = bucket.mesh;
      if (!mesh) continue;
      for (let i = 0; i < bucket.handles.length; i++) {
        const h = bucket.handles[i]!;
        if (h.localMatrix) {
          this.tmpMatA.multiplyMatrices(h.anchor.matrixWorld, h.localMatrix);
          this.tmpMatB.multiplyMatrices(this.invStageMatrix, this.tmpMatA);
        } else {
          this.tmpMatB.multiplyMatrices(this.invStageMatrix, h.anchor.matrixWorld);
        }
        mesh.setMatrixAt(i, this.tmpMatB);
      }
      mesh.instanceMatrix.needsUpdate = true;
    }
    if (this.activeJackHighlights.size > 0) {
      this.flushJackHighlights();
    }
  }

  beginJackHighlightBatch(): void {
    this.jackHighlightBatchDepth++;
  }

  endJackHighlightBatch(): void {
    if (this.jackHighlightBatchDepth > 0) this.jackHighlightBatchDepth--;
    if (this.jackHighlightBatchDepth === 0 && this.jackHighlightDirty) {
      this.flushJackHighlights();
    }
  }

  flushJackHighlights(): void {
    this.jackHighlightDirty = false;
    if (!this.jackHlBoreMesh || !this.jackHlLedMesh || !this.jackHlHaloMesh) return;
    const count = this.activeJackHighlights.size;
    if (count === 0) {
      this.jackHlBoreMesh.count = 0;
      this.jackHlBoreMesh.visible = false;
      this.jackHlLedMesh.count = 0;
      this.jackHlLedMesh.visible = false;
      this.jackHlHaloMesh.count = 0;
      this.jackHlHaloMesh.visible = false;
      return;
    }
    this.stageRoot.updateMatrixWorld(true);
    this.invStageMatrix.copy(this.stageRoot.matrixWorld).invert();

    let i = 0;
    for (const entry of this.activeJackHighlights.values()) {
      const snapped = entry.state === 'snapped';
      const hex = snapped ? '#38E8DF' : entry.state === 'replace' ? '#FFA502' : '#2ED573';
      this.tmpColor.set(hex);

      // Bore highlight (+0.1mm Z over idle bore)
      this.tmpMatC.makeTranslation(0, 0, 0.0001);
      this.tmpMatA.multiplyMatrices(entry.anchor.matrixWorld, this.tmpMatC);
      this.tmpMatB.multiplyMatrices(this.invStageMatrix, this.tmpMatA);
      this.jackHlBoreMesh.setMatrixAt(i, this.tmpMatB);
      this.jackHlBoreMesh.setColorAt(i, this.tmpColor);
      this.jackHlBoreAttr!.setX(i, snapped ? 1.35 : 0.85);

      // Internal SMD LED lens (+0.15mm Z over idle lens)
      this.tmpMatC.makeTranslation(0, 0, 0.00015);
      this.tmpMatA.multiplyMatrices(entry.anchor.matrixWorld, this.tmpMatC);
      this.tmpMatB.multiplyMatrices(this.invStageMatrix, this.tmpMatA);
      this.jackHlLedMesh.setMatrixAt(i, this.tmpMatB);
      this.jackHlLedMesh.setColorAt(i, this.tmpColor);
      this.jackHlLedAttr!.setX(i, snapped ? 3.2 : 2.2);

      // Bore-mouth light spill halo
      const s = (snapped ? 1.25 : 1.0) * (0.026 / 0.058);
      this.tmpMatC.makeScale(s, s, 1);
      this.tmpMatC.elements[14] = 0.0088;
      this.tmpMatA.multiplyMatrices(entry.anchor.matrixWorld, this.tmpMatC);
      this.tmpMatB.multiplyMatrices(this.invStageMatrix, this.tmpMatA);
      this.jackHlHaloMesh.setMatrixAt(i, this.tmpMatB);
      this.jackHlHaloMesh.setColorAt(i, this.tmpColor);
      this.jackHlHaloAttr!.setX(i, snapped ? 1.0 : 0.72);

      i++;
    }

    this.jackHlBoreMesh.count = count;
    this.jackHlBoreMesh.visible = true;
    this.jackHlBoreMesh.instanceMatrix.needsUpdate = true;
    if (this.jackHlBoreMesh.instanceColor) this.jackHlBoreMesh.instanceColor.needsUpdate = true;
    this.jackHlBoreAttr!.needsUpdate = true;

    this.jackHlLedMesh.count = count;
    this.jackHlLedMesh.visible = true;
    this.jackHlLedMesh.instanceMatrix.needsUpdate = true;
    if (this.jackHlLedMesh.instanceColor) this.jackHlLedMesh.instanceColor.needsUpdate = true;
    this.jackHlLedAttr!.needsUpdate = true;

    this.jackHlHaloMesh.count = count;
    this.jackHlHaloMesh.visible = true;
    this.jackHlHaloMesh.instanceMatrix.needsUpdate = true;
    if (this.jackHlHaloMesh.instanceColor) this.jackHlHaloMesh.instanceColor.needsUpdate = true;
    this.jackHlHaloAttr!.needsUpdate = true;
  }

  setSkinId(skinId: StageSkinId): void {
    this.activeSkinId = skinId;
    this.mats = skinId === 'neon_preview' ? this.previewMats : this.pbrMats;
  }

  disposeBuiltObjects(): void {
    const sharedMaterials = new Set([
      ...Object.values(this.pbrMats),
      ...Object.values(this.previewMats),
      ...this.sharedOwnedMaterials
    ]);
    const geometries = new Set<THREE.BufferGeometry>();
    const materials = new Set<THREE.Material>();
    const instancedMeshes: THREE.InstancedMesh[] = [];
    this.stageRoot.traverse((object) => {
      if (object instanceof THREE.InstancedMesh) {
        instancedMeshes.push(object);
      }
      if (!(object instanceof THREE.Mesh)) return;
      if (!this.kit.isSharedGeometry(object.geometry) && !this.sharedOwnedGeometries.has(object.geometry)) {
        geometries.add(object.geometry);
      }
      for (const mat of Array.isArray(object.material) ? object.material : [object.material]) {
        if (!sharedMaterials.has(mat)) materials.add(mat);
      }
    });
    for (const im of instancedMeshes) im.dispose();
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
    for (const geometry of this.sharedOwnedGeometries) geometry.dispose();
    for (const material of this.sharedOwnedMaterials) {
      if (material instanceof THREE.MeshBasicMaterial && material.map instanceof THREE.CanvasTexture) {
        material.map.dispose();
      }
      material.dispose();
    }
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
    this.instanceBuckets.clear();
    this.activeJackHighlights.clear();
    this.jackHlBoreMesh = null;
    this.jackHlBoreAttr = null;
    this.jackHlLedMesh = null;
    this.jackHlLedAttr = null;
    this.jackHlHaloMesh = null;
    this.jackHlHaloAttr = null;
    this.jackHighlightBatchDepth = 0;
    this.jackHighlightDirty = false;
    while (this.instancedGroup.children.length > 0) {
      this.instancedGroup.remove(this.instancedGroup.children[0]!);
    }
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
    this.disposeBuiltObjects();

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

    this.finalizeHardwareInstances();
  }

  private addModuleGrabHeader(group: THREE.Group, mod: MxrModuleNode, panelW: number): void {
    const w = Math.max(0.04, panelW * 0.88);
    const grabBar = new THREE.Mesh(this.sharedHitPlaneGeom, this.sharedHitProxyMat);
    grabBar.layers.set(HIT_PROXY_LAYER);
    grabBar.scale.set(w, 0.022, 1);
    grabBar.position.set(0, this.rowHeightM * 0.5 - 0.014, 0.0086);
    grabBar.userData = { moduleGrabId: mod.id, hudHalfSize: [w * 0.52, 0.014] };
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
    const isPreview = this.activeSkinId === 'neon_preview';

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
    if (this.stageInstancing) {
      const screwGeom = this.kit.getGeometry('09_jack_hex_thonkiconn.glb', 'm3_screw');
      for (const [sx, sy] of corners) {
        this.addInstancedPart('m3_screw', screwGeom, this.mats.stainlessMachined, group, {
          localMatrix: new THREE.Matrix4().makeTranslation(sx, sy, 0.0041)
        });
      }
    } else {
      for (const [sx, sy] of corners) {
        const screw = this.kit.createMesh('09_jack_hex_thonkiconn.glb', 'm3_screw', this.mats.stainlessMachined);
        screw.position.set(sx, sy, 0.0041);
        group.add(screw);
      }
    }

    const silkscreen: ModuleSilkscreenCollector = {
      labels: [
        {
          text: mod.title ?? desc.title,
          x: 0,
          y: this.rowHeightM * 0.5 - 0.013,
          widthM: Math.min(0.14, panelW * 0.78),
          heightM: 0.015,
          isTitle: true
        }
      ],
      ticks: []
    };
    this.addModuleGrabHeader(group, mod, panelW);

    if (mod.typeId === 'MatrixSeq16x4') {
      this.populateMatrixSeq16x4(group, mod, nodeIndex, desc, darkInk, silkscreen);
      group.add(createModuleSilkscreenMesh(mod.id, panelW, this.rowHeightM, darkInk, isPreview, silkscreen));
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
        isBipolar,
        silkscreen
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
              p.defaultNorm,
              silkscreen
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
              Boolean(p.invertLed),
              silkscreen
            );
      this.controls.push(ctrl);
      this.controlHitMeshes.push(ctrl.hitMesh);
      this.controlsByKey.set(`${mod.id}.${p.id}`, ctrl);
    }

    if (mod.typeId === 'MatrixMixer') {
      const labelX = layout.elements.find((element) => element.id === 'cross_tilt')!.x;
      silkscreen.labels.push({
        text: 'IN ↑  OUT ↓',
        x: labelX,
        y: -0.090,
        widthM: 0.068,
        heightM: 0.013
      });
    }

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
        isPreview,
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

    group.add(createModuleSilkscreenMesh(mod.id, panelW, this.rowHeightM, darkInk, isPreview, silkscreen));
    return group;
  }

  private populateMatrixSeq16x4(
    group: THREE.Group,
    mod: MxrModuleNode,
    nodeIndex: number,
    desc: ModuleDescriptor,
    darkInk: boolean,
    silkscreen: ModuleSilkscreenCollector
  ): void {
    this.seqNodes.push({ nodeId: mod.id, nodeIndex, lastActiveStep: -2 });

    const chainTag = mod.seqSerialNextId
      ? 'SERIAL 16XN ->'
      : mod.seqParallelSyncId
        ? 'PARALLEL SYNC'
        : '16X4 MATRIX';
    silkscreen.labels.push({
      text: chainTag,
      x: 0.104,
      y: 0.098,
      widthM: 0.088,
      heightM: 0.012
    });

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
        p.defaultNorm,
        silkscreen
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
        0.0042,
        false,
        silkscreen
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

    const wellGeom = this.kit.getGeometry('07_led_chiclet_bezel.glb', 'bezel_well');
    const localWells = this.stageInstancing
      ? null
      : new THREE.InstancedMesh(wellGeom, this.mats.recessedWell, 64);
    if (localWells) {
      localWells.name = `seq_wells_${mod.id}`;
      group.add(localWells);
    }

    const capGeom = this.kit.getGeometry('07_led_chiclet_bezel.glb', 'frosted_cap').clone();
    const litArray = new Float32Array(64);
    const litAttr = new THREE.InstancedBufferAttribute(litArray, 1);
    capGeom.setAttribute('aLit', litAttr);
    const capInstanced = new THREE.InstancedMesh(capGeom, this.sharedInstancedLedCapMat, 64);
    capInstanced.name = `seq_caps_${mod.id}`;
    group.add(capInstanced);

    const padPos = new THREE.Vector3();
    const padQuat = new THREE.Quaternion();
    const padScale = new THREE.Vector3(0.72, 0.72, 0.80);
    const padMat = new THREE.Matrix4();

    let padIdx = 0;
    for (let r = 0; r < 4; r++) {
      const rowColor = rowColors[r]!;
      const ry = rowYs[r]!;
      for (let s = 0; s < 16; s++) {
        const idx = padIdx++;
        const sx = -0.135 + s * 0.018;
        const initState = mod.seqCells?.[r]?.[s] ?? 0;
        const initLit = initState >= 2 ? 1.0 : initState === 1 ? 0.65 : 0.0;

        padPos.set(sx, ry, 0.0042);
        padMat.compose(padPos, padQuat, padScale);
        if (this.stageInstancing) {
          this.addInstancedPart('led_well', wellGeom, this.mats.recessedWell, group, {
            localMatrix: padMat.clone()
          });
        } else {
          localWells!.setMatrixAt(idx, padMat);
        }

        const capZ = 0.0042 + (initState > 0 ? -0.001 * 0.80 : 0.0);
        padPos.set(sx, ry, capZ);
        padMat.compose(padPos, padQuat, padScale);
        capInstanced.setMatrixAt(idx, padMat);
        this.tmpColor.set(rowColor);
        capInstanced.setColorAt(idx, this.tmpColor);
        litAttr.setX(idx, initLit);

        // Zero-draw-call anchor for FocusAndValueHUD3D & bare-hand fingertip poke
        const anchor = new THREE.Object3D();
        anchor.position.set(sx, ry, 0.0042);
        anchor.userData = { seqPadKey: `${mod.id}:${r}:${s}`, hudHalfSize: [0.009, 0.009] };
        group.add(anchor);

        let lastPressed = initState > 0;
        const pad: InteractiveStepPad3D = {
          nodeId: mod.id,
          nodeIndex,
          row: r,
          step: s,
          state: initState,
          rowColor,
          hitMesh: anchor,
          setState: (nextState: number, isPlayhead = false) => {
            pad.state = nextState;
            const col = nextState === 0 && isPlayhead ? '#F8FAFC' : rowColor;
            const lit = isPlayhead ? 1.0 : nextState >= 2 ? 1.0 : nextState === 1 ? 0.62 : 0.0;
            this.tmpColor.set(col);
            capInstanced.setColorAt(idx, this.tmpColor);
            if (capInstanced.instanceColor) capInstanced.instanceColor.needsUpdate = true;
            litAttr.setX(idx, lit);
            litAttr.needsUpdate = true;

            const pressed = nextState > 0;
            if (pressed !== lastPressed) {
              lastPressed = pressed;
              padPos.set(sx, ry, 0.0042 + (pressed ? -0.001 * 0.80 : 0.0));
              padMat.compose(padPos, padQuat, padScale);
              capInstanced.setMatrixAt(idx, padMat);
              capInstanced.instanceMatrix.needsUpdate = true;
            }
          }
        };
        this.stepPads.push(pad);
        this.stepPadsByKey.set(`${mod.id}:${r}:${s}`, pad);
        padsForNode.push(pad);
      }
    }

    if (localWells) localWells.instanceMatrix.needsUpdate = true;
    capInstanced.instanceMatrix.needsUpdate = true;
    if (capInstanced.instanceColor) capInstanced.instanceColor.needsUpdate = true;
    litAttr.needsUpdate = true;
    capInstanced.userData = { seqNodeId: mod.id, seqPads: padsForNode };
    this.stepPadHitMeshes.push(capInstanced);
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

    const segGeom = this.kit.getGeometry('08_vu_bezel_12seg.glb', 'vu_seg');
    const segInst = new THREE.InstancedMesh(segGeom, this.sharedBasicWhiteUnmapped, 24);
    segInst.name = 'vu_ladder_instanced';
    const mat = new THREE.Matrix4();
    for (let s = 0; s < 12; s++) {
      const sy = -0.05 + s * 0.0091;
      mat.makeTranslation(-0.0095, sy, 0.003);
      segInst.setMatrixAt(s, mat);
      segInst.setColorAt(s, VU_COLOR_OFF);
      mat.makeTranslation(0.0095, sy, 0.003);
      segInst.setMatrixAt(12 + s, mat);
      segInst.setColorAt(12 + s, VU_COLOR_OFF);
    }
    segInst.instanceMatrix.needsUpdate = true;
    if (segInst.instanceColor) segInst.instanceColor.needsUpdate = true;
    vuGroup.add(segInst);
    parent.add(vuGroup);

    this.vuLadders.push({
      instanced: segInst,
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
    const jackKey = `${nodeId}.${portId}`;
    const ringHex = direction === 'output' ? STUDIO_PALETTE_5[1].hex : STUDIO_PALETTE_5[0].hex;

    const hitDisk = new THREE.Mesh(this.sharedHitPlaneGeom, this.sharedHitProxyMat);
    hitDisk.layers.set(HIT_PROXY_LAYER);
    hitDisk.scale.set(0.026, 0.026, 1);
    hitDisk.position.z = 0.0096;
    hitDisk.userData = { jackKey, hudHalfSize: [0.013, 0.013] };
    jackGroup.add(hitDisk);

    let setCandidateHighlight: (state: JackCandidateGlowState) => void;

    if (this.stageInstancing) {
      const nutGeom = this.kit.getGeometry('09_jack_hex_thonkiconn.glb', 'hex_nut');
      const collarGeom = this.kit.getGeometry('09_jack_hex_thonkiconn.glb', 'collar');
      const boreGeom = this.kit.getGeometry('09_jack_hex_thonkiconn.glb', 'hollow_bore');
      const ledGeom = this.kit.getGeometry('09_jack_hex_thonkiconn.glb', 'bore_led');

      this.addInstancedPart('jack_nut', nutGeom, this.mats.stainlessMachined, jackGroup);
      this.addInstancedPart('jack_collar', collarGeom, this.mats.stainlessMachined, jackGroup);
      this.addInstancedPart('jack_bore', boreGeom, this.sharedJackBoreIdleMat, jackGroup);
      this.addInstancedPart('jack_led', ledGeom, this.sharedJackLedIdleMat, jackGroup);
      this.addInstancedPart('jack_ring', this.sharedJackRingGeom, this.sharedBasicWhiteToneMapped, jackGroup, {
        localMatrix: new THREE.Matrix4().makeTranslation(0, 0, 0.0006),
        colorHex: ringHex
      });

      let currentHl: JackCandidateGlowState = 'off';
      setCandidateHighlight = (state: JackCandidateGlowState) => {
        if (state === currentHl) return;
        currentHl = state;
        if (state === 'off') {
          this.activeJackHighlights.delete(jackKey);
        } else {
          this.activeJackHighlights.set(jackKey, { anchor: jackGroup, state });
        }
        if (this.jackHighlightBatchDepth > 0) {
          this.jackHighlightDirty = true;
        } else {
          this.flushJackHighlights();
        }
      };
    } else {
      const nut = this.kit.createMesh('09_jack_hex_thonkiconn.glb', 'hex_nut', this.mats.stainlessMachined);
      const collar = this.kit.createMesh('09_jack_hex_thonkiconn.glb', 'collar', this.mats.stainlessMachined);
      const bore = this.kit.createMesh('09_jack_hex_thonkiconn.glb', 'hollow_bore', this.sharedJackBoreIdleMat);
      const boreLed = this.kit.createMesh('09_jack_hex_thonkiconn.glb', 'bore_led', this.sharedJackLedIdleMat);
      const ringMat = new THREE.MeshBasicMaterial({ color: ringHex });
      const ringMesh = new THREE.Mesh(this.sharedJackRingGeom, ringMat);
      ringMesh.position.z = 0.0006;
      jackGroup.add(nut, collar, bore, boreLed, ringMesh);
      setCandidateHighlight = () => {};
    }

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
      setCandidateHighlight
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
    defaultNorm = initial,
    silkscreen: ModuleSilkscreenCollector | null = null
  ): InteractiveControl3D {
    const kitName = primary ? '04_dial_scalloped_10flute.glb' : '05_knob_knurled_pot.glb';
    const sizeKey = primary ? 'p' : 's';
    const root = new THREE.Group();
    root.position.set(x, y, zOffset);
    root.scale.set(scale, scale, scale);

    const isPreview = this.activeSkinId === 'neon_preview';
    const isPastel = this.activeSkinId === 'pastel_ceramic';
    const spinGroup = new THREE.Group();
    const rBase = primary ? 0.0255 : 0.0195;
    const rOut = rBase + 0.0028;
    const controlKey = `${nodeId}.${paramId}`;

    if (silkscreen) {
      silkscreen.labels.push({
        text: label,
        x,
        y: y + (primary ? -0.032 : -0.026) * scale,
        widthM: 0.052 * scale,
        heightM: 0.013 * scale
      });
    } else {
      const lbl = createOperationalLabelMesh(label, darkInk, 0.052, 0.013, isPreview);
      lbl.position.set(0, primary ? -0.032 : -0.026, 0.0010);
      root.add(lbl);
    }

    if (this.stageInstancing) {
      const shaftGeom = this.kit.getGeometry(kitName, 'pot_shaft');
      this.addInstancedPart(`dial_${sizeKey}_shaft`, shaftGeom, this.mats.darkShaft, root);

      const basicWhiteMat = isPreview ? this.sharedBasicWhiteUnmapped : this.sharedBasicWhiteToneMapped;
      const spinHandles: InstanceHandle[] = [];
      let ptrHandle: InstanceHandle;
      let neonSkirtHandle: InstanceHandle | null = null;
      let hitBodyGeom: THREE.BufferGeometry;

      if (isPreview) {
        const bodyGeom = this.kit.getGeometry(kitName, 'neon_body');
        const capGeom = this.kit.getGeometry(kitName, 'neon_cap');
        const ptrGeom = this.kit.getGeometry(kitName, 'neon_pointer');
        const skirtGeom = this.kit.getGeometry(kitName, 'neon_skirt');
        hitBodyGeom = bodyGeom;

        spinHandles.push(
          this.addInstancedPart(`dial_${sizeKey}_neon_body`, bodyGeom, this.mats.knurledBody, spinGroup),
          this.addInstancedPart(`dial_${sizeKey}_neon_cap`, capGeom, this.sharedDialCapPreviewMat, spinGroup)
        );
        ptrHandle = this.addInstancedPart(`dial_${sizeKey}_neon_ptr`, ptrGeom, basicWhiteMat, spinGroup, {
          colorHex
        });
        spinHandles.push(ptrHandle);

        neonSkirtHandle = this.addInstancedPart(`dial_${sizeKey}_neon_skirt`, skirtGeom, this.sharedNeonSkirtMat, root, {
          colorHex
        });
        const aoSize = primary ? 0.068 : 0.054;
        const aoMat = new THREE.Matrix4().makeScale(aoSize, aoSize, 1);
        aoMat.elements[14] = 0.0004;
        this.addInstancedPart('dial_contact_ao', this.sharedAoQuadGeom, this.sharedContactAoMat, root, {
          localMatrix: aoMat
        });
      } else if (isPastel) {
        const bodyGeom = this.kit.getGeometry(kitName, 'pastel_body');
        const ptrGeom = this.kit.getGeometry(kitName, 'pastel_pointer');
        const skirtGeom = this.kit.getGeometry(kitName, 'pastel_skirt');
        hitBodyGeom = bodyGeom;

        spinHandles.push(
          this.addInstancedPart(`dial_${sizeKey}_pastel_body`, bodyGeom, this.mats.knurledBody, spinGroup)
        );
        ptrHandle = this.addInstancedPart(`dial_${sizeKey}_pastel_ptr`, ptrGeom, basicWhiteMat, spinGroup, {
          colorHex
        });
        spinHandles.push(ptrHandle);
        this.addInstancedPart(`dial_${sizeKey}_pastel_skirt`, skirtGeom, this.mats.stainlessMachined, root);
      } else {
        const bodyGeom = this.kit.getGeometry(kitName, primary ? 'dial_body' : 'knob_body');
        const rimGeom = this.kit.getGeometry(kitName, 'chamfer_rim');
        const capGeom = this.kit.getGeometry(kitName, primary ? 'dial_cap' : 'knob_cap');
        const ptrGeom = this.kit.getGeometry(kitName, 'pointer');
        const aoGeom = this.kit.getGeometry(kitName, 'ao_skirt');
        hitBodyGeom = bodyGeom;

        spinHandles.push(
          this.addInstancedPart(`dial_${sizeKey}_body`, bodyGeom, this.mats.knurledBody, spinGroup),
          this.addInstancedPart(`dial_${sizeKey}_rim`, rimGeom, this.mats.stainlessMachined, spinGroup),
          this.addInstancedPart(`dial_${sizeKey}_cap`, capGeom, this.sharedDialCapPbrMat, spinGroup)
        );
        ptrHandle = this.addInstancedPart(`dial_${sizeKey}_ptr`, ptrGeom, basicWhiteMat, spinGroup, {
          colorHex
        });
        spinHandles.push(ptrHandle);
        this.addInstancedPart(`dial_${sizeKey}_ao`, aoGeom, this.mats.recessedWell, root);
      }

      const arcLocal = new THREE.Matrix4().makeScale(rOut, rOut, 1);
      arcLocal.elements[14] = 0.0008;
      const rInNorm = rBase / rOut;
      const arcHandle = this.addInstancedPart(
        isPreview ? 'dial_arc_raw' : 'dial_arc_tone',
        this.sharedUnitQuadGeom,
        isPreview ? this.sharedInstancedDialArcMatRaw : this.sharedInstancedDialArcMatTone,
        root,
        {
          localMatrix: arcLocal,
          colorHex,
          attrKind: 'arc',
          arc: [rInNorm, 1.0, Math.PI * 0.5, Math.PI * 1.25]
        }
      );

      // Single Layer-2 raycast & near-touch hit proxy (0 GPU draw calls!)
      const hitProxy = new THREE.Mesh(hitBodyGeom, this.sharedHitProxyMat);
      hitProxy.layers.set(HIT_PROXY_LAYER);
      hitProxy.userData = { controlKey, hudHalfSize: [rOut * scale * 1.05, rOut * scale * 1.05] };
      spinGroup.add(hitProxy);
      root.add(spinGroup);
      parent.add(root);

      const updateVisual = (norm: number) => {
        const start = Math.PI * 1.25;
        const cur = start - norm * Math.PI * 1.5;
        spinGroup.rotation.z = -(norm - 0.5) * Math.PI * 1.5;
        for (let i = 0; i < spinHandles.length; i++) {
          this.syncHandleMatrix(spinHandles[i]!);
        }
        if (bipolar) {
          const top = Math.PI * 0.5;
          if (Math.abs(norm - 0.5) < 0.008) {
            this.updateHandleArc(arcHandle, rInNorm, 1.0, top - 0.045, top + 0.045);
          } else {
            this.updateHandleArc(arcHandle, rInNorm, 1.0, Math.min(cur, top), Math.max(cur, top));
          }
        } else {
          this.updateHandleArc(arcHandle, rInNorm, 1.0, cur, start);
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
        color: colorHex,
        hitMesh: hitProxy,
        xr: {
          frame: root,
          glowAnchor: root,
          hitMeshes: [hitProxy],
          glowSize: [2 * (rBase + 0.007), 2 * (rBase + 0.007)]
        },
        ...(formatValue ? { formatValue } : {}),
        updateVisual,
        setColor: (hex: string) => {
          this.updateHandleColor(ptrHandle, hex);
          this.updateHandleColor(arcHandle, hex);
          if (neonSkirtHandle) this.updateHandleColor(neonSkirtHandle, hex);
        }
      };
    }

    // Non-instanced fallback path (used by PalettePreview3D reparentable isolated cards)
    const shaft = this.kit.createMesh(kitName, 'pot_shaft', this.mats.darkShaft);
    const ptrMat = new THREE.MeshBasicMaterial({ color: colorHex, toneMapped: !isPreview });
    let hitMesh: THREE.Mesh;
    let xrHitMeshes: THREE.Mesh[];
    let skirtColorMat: THREE.ShaderMaterial | null = null;
    let ao: THREE.Mesh;

    if (isPreview) {
      const body = this.kit.createMesh(kitName, 'neon_body', this.mats.knurledBody);
      const cap = this.kit.createMesh(kitName, 'neon_cap', this.sharedDialCapPreviewMat);
      const ptr = this.kit.createMesh(kitName, 'neon_pointer', ptrMat);
      skirtColorMat = createPreviewSolidMaterial({
        baseColor: colorHex,
        metalness: 0.65,
        roughness: 0.28,
        emissive: colorHex,
        neonGlow: 0.22
      });
      ao = this.kit.createMesh(kitName, 'neon_skirt', skirtColorMat);
      const aoShadow = new THREE.Mesh(this.sharedAoQuadGeom, this.sharedContactAoMat);
      const aoSize = primary ? 0.068 : 0.054;
      aoShadow.scale.set(aoSize, aoSize, 1);
      aoShadow.position.z = 0.0004;
      root.add(aoShadow);
      body.userData = { controlKey };
      cap.userData = { controlKey };
      spinGroup.add(body, cap, ptr);
      hitMesh = body;
      xrHitMeshes = [body, cap];
    } else if (isPastel) {
      const body = this.kit.createMesh(kitName, 'pastel_body', this.mats.knurledBody);
      const ptr = this.kit.createMesh(kitName, 'pastel_pointer', ptrMat);
      ao = this.kit.createMesh(kitName, 'pastel_skirt', this.mats.stainlessMachined);
      body.userData = { controlKey };
      spinGroup.add(body, ptr);
      hitMesh = body;
      xrHitMeshes = [body];
    } else {
      const body = this.kit.createMesh(kitName, primary ? 'dial_body' : 'knob_body', this.mats.knurledBody);
      const rim = this.kit.createMesh(kitName, 'chamfer_rim', this.mats.stainlessMachined);
      const cap = this.kit.createMesh(kitName, primary ? 'dial_cap' : 'knob_cap', this.sharedDialCapPbrMat);
      const ptr = this.kit.createMesh(kitName, 'pointer', ptrMat);
      ao = this.kit.createMesh(kitName, 'ao_skirt', this.mats.recessedWell);
      body.userData = { controlKey };
      cap.userData = { controlKey };
      rim.userData = { controlKey };
      spinGroup.add(body, rim, cap, ptr);
      hitMesh = cap;
      xrHitMeshes = [body, rim, cap];
    }

    const arcMat = new THREE.MeshBasicMaterial({ color: colorHex, side: THREE.DoubleSide, toneMapped: !isPreview });
    const arcMesh = new THREE.Mesh(
      makeFlatArcGeometry(rBase, rOut, Math.PI * 0.5, Math.PI * 1.25, 20),
      arcMat
    );
    arcMesh.position.z = 0.0008;

    root.add(ao, shaft, spinGroup, arcMesh);
    parent.add(root);

    const updateVisual = (norm: number) => {
      const start = Math.PI * 1.25;
      const cur = start - norm * Math.PI * 1.5;
      spinGroup.rotation.z = -(norm - 0.5) * Math.PI * 1.5;
      if (bipolar) {
        const top = Math.PI * 0.5;
        if (Math.abs(norm - 0.5) < 0.008) {
          updateFlatArcGeometryInPlace(arcMesh.geometry, rBase, rOut, top - 0.045, top + 0.045, 20);
        } else {
          updateFlatArcGeometryInPlace(arcMesh.geometry, rBase, rOut, Math.min(cur, top), Math.max(cur, top), 20);
        }
      } else {
        updateFlatArcGeometryInPlace(arcMesh.geometry, rBase, rOut, cur, start, 20);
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
      color: colorHex,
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
    isBipolar?: () => boolean,
    silkscreen: ModuleSilkscreenCollector | null = null
  ): InteractiveControl3D {
    const colGroup = new THREE.Group();
    colGroup.position.set(x, 0, 0);

    const isPreview = this.activeSkinId === 'neon_preview';
    const slotScale = (travel + FADER_SLOT_END_CLEARANCE) / (DEFAULT_FADER_TRAVEL + FADER_SLOT_END_CLEARANCE);
    const slotOffsetY = FADER_SLOT_CENTER_Y * (1 - slotScale);
    const longThrow = travel > DEFAULT_FADER_TRAVEL;
    const capWidthScale = longThrow ? 0.032 / 0.019 : 1;
    const capHeightScale = longThrow ? 0.018 / 0.0135 : 1;
    const slider = new THREE.Group();
    const controlKey = `${nodeId}.${paramId}`;

    if (silkscreen) {
      silkscreen.labels.push({
        text: label,
        x,
        y: longThrow ? -0.044 : -0.022,
        widthM: 0.044,
        heightM: 0.011
      });
      if (longThrow) {
        for (let i = 0; i <= 10; i++) {
          const ty = FADER_SLOT_CENTER_Y + (i / 10 - 0.5) * travel;
          const left = x + (i % 5 === 0 ? -0.028 : -0.023);
          const right = x - 0.019;
          silkscreen.ticks.push({ x0: left, x1: right, y: ty, halfStroke: 0.00055 });
        }
      }
    } else {
      const lbl = createOperationalLabelMesh(label, darkInk, 0.044, 0.011, isPreview);
      lbl.position.set(0, longThrow ? -0.044 : -0.022, 0.0048);
      colGroup.add(lbl);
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
        const scaleMesh = new THREE.Mesh(
          new THREE.ShapeGeometry(ticks),
          new THREE.MeshBasicMaterial({ color: darkInk ? '#12151B' : '#EEF2F7', toneMapped: false })
        );
        scaleMesh.name = 'fader_scale';
        scaleMesh.position.z = 0.0048;
        colGroup.add(scaleMesh);
      }
    }

    const zeroMark = isBipolar
      ? new THREE.Mesh(this.sharedZeroMarkGeom, this.getZeroMarkMaterial(darkInk, isPreview))
      : null;
    if (zeroMark) {
      zeroMark.name = 'label_zero';
      zeroMark.position.set(0.023, FADER_SLOT_CENTER_Y, 0.0048);
      colGroup.add(zeroMark);
    }

    if (this.stageInstancing) {
      const slotMat = new THREE.Matrix4().compose(
        new THREE.Vector3(0, slotOffsetY, 0),
        new THREE.Quaternion(),
        new THREE.Vector3(1, slotScale, 1)
      );
      const basicWhiteMat = isPreview ? this.sharedBasicWhiteUnmapped : this.sharedBasicWhiteToneMapped;
      const cavityGeom = this.kit.getGeometry('03_panel_slotted_fader.glb', 'cavity_well');
      const railsGeom = this.kit.getGeometry('03_panel_slotted_fader.glb', 'led_rails');
      const carriageGeom = this.kit.getGeometry('06_fader_tbar_tang.glb', 'carriage');
      const tangGeom = this.kit.getGeometry('06_fader_tbar_tang.glb', 'steel_tang');
      const tbarGeom = this.kit.getGeometry('06_fader_tbar_tang.glb', 'tbar_cap');
      const lineGeom = this.kit.getGeometry('06_fader_tbar_tang.glb', 'center_line');

      this.addInstancedPart('fader_cavity', cavityGeom, this.mats.recessedWell, colGroup, {
        localMatrix: slotMat
      });
      const railHandle = this.addInstancedPart(
        isPreview ? 'fader_rails_raw' : 'fader_rails_tone',
        railsGeom,
        basicWhiteMat,
        colGroup,
        { localMatrix: slotMat, colorHex }
      );

      const tbarLocal = new THREE.Matrix4().makeScale(capWidthScale, capHeightScale, 1);
      const lineLocal = new THREE.Matrix4().makeScale(capWidthScale, 1, 1);
      const carriageHandle = this.addInstancedPart('fader_carriage', carriageGeom, this.mats.recessedWell, slider);
      const tangHandle = this.addInstancedPart('fader_tang', tangGeom, this.mats.stainlessMachined, slider);
      const tbarHandle = this.addInstancedPart('fader_tbar', tbarGeom, this.mats.knurledBody, slider, {
        localMatrix: tbarLocal
      });
      const lineHandle = this.addInstancedPart(
        isPreview ? 'fader_line_raw' : 'fader_line_tone',
        lineGeom,
        basicWhiteMat,
        slider,
        { localMatrix: lineLocal, colorHex }
      );
      const sliderHandles = [carriageHandle, tangHandle, tbarHandle, lineHandle];

      const tbarHitProxy = new THREE.Mesh(tbarGeom, this.sharedHitProxyMat);
      tbarHitProxy.layers.set(HIT_PROXY_LAYER);
      tbarHitProxy.scale.set(capWidthScale, capHeightScale, 1);
      tbarHitProxy.userData = {
        controlKey,
        hudHalfSize: [longThrow ? 0.018 : 0.012, longThrow ? 0.012 : 0.009]
      };
      slider.add(tbarHitProxy);
      colGroup.add(slider);
      parent.add(colGroup);

      const updateVisual = (norm: number) => {
        slider.position.y = FADER_SLOT_CENTER_Y + (norm - 0.5) * travel;
        for (let i = 0; i < sliderHandles.length; i++) {
          this.syncHandleMatrix(sliderHandles[i]!);
        }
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
        hitMesh: tbarHitProxy,
        xr: { frame: colGroup, glowAnchor: slider, hitMeshes: [tbarHitProxy], glowSize: [longThrow ? 0.046 : 0.032, longThrow ? 0.030 : 0.025], travel },
        ...(formatValue ? { formatValue } : {}),
        updateVisual,
        setColor: (hex: string) => {
          this.updateHandleColor(railHandle, hex);
          this.updateHandleColor(lineHandle, hex);
        }
      };
    }

    // Non-instanced fallback (PalettePreview3D)
    const cavity = this.kit.createMesh('03_panel_slotted_fader.glb', 'cavity_well', this.mats.recessedWell);
    const railMat = new THREE.MeshBasicMaterial({ color: colorHex, toneMapped: !isPreview });
    const rails = this.kit.createMesh('03_panel_slotted_fader.glb', 'led_rails', railMat);
    for (const mesh of [cavity, rails]) {
      mesh.scale.y = slotScale;
      mesh.position.y = slotOffsetY;
    }

    const carriage = this.kit.createMesh('06_fader_tbar_tang.glb', 'carriage', this.mats.recessedWell);
    const tang = this.kit.createMesh('06_fader_tbar_tang.glb', 'steel_tang', this.mats.stainlessMachined);
    const tbar = this.kit.createMesh('06_fader_tbar_tang.glb', 'tbar_cap', this.mats.knurledBody);
    const lineMat = new THREE.MeshBasicMaterial({ color: colorHex, toneMapped: !isPreview });
    const line = this.kit.createMesh('06_fader_tbar_tang.glb', 'center_line', lineMat);

    tbar.scale.set(capWidthScale, capHeightScale, 1);
    line.scale.x = capWidthScale;
    slider.add(carriage, tang, tbar, line);
    tbar.userData = { controlKey };

    colGroup.add(cavity, rails, slider);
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
    invertLed = false,
    silkscreen: ModuleSilkscreenCollector | null = null
  ): InteractiveControl3D {
    const btnGroup = new THREE.Group();
    btnGroup.position.set(x, y, zOffset);
    btnGroup.scale.set(scale, scale, scale);

    const stateIdx = Math.round(initial * (steps - 1));
    const initLit = invertLed ? stateIdx === 0 : stateIdx > 0;
    const stateColor =
      steps > 2 && initLit
        ? STUDIO_PALETTE_5[(stateIdx - 1) % STUDIO_PALETTE_5.length]!.hex
        : colorHex;
    const controlKey = `${nodeId}.${paramId}`;

    if (silkscreen) {
      silkscreen.labels.push({
        text: label,
        x,
        y: y - 0.016 * scale,
        widthM: 0.044 * scale,
        heightM: 0.011 * scale
      });
    } else {
      const lbl = createOperationalLabelMesh(label, darkInk, 0.044, 0.011, this.activeSkinId === 'neon_preview');
      lbl.position.set(0, -0.016, 0.0015);
      btnGroup.add(lbl);
    }

    if (this.stageInstancing) {
      const wellGeom = this.kit.getGeometry('07_led_chiclet_bezel.glb', 'bezel_well');
      const capGeom = this.kit.getGeometry('07_led_chiclet_bezel.glb', 'frosted_cap');

      this.addInstancedPart('led_well', wellGeom, this.mats.recessedWell, btnGroup);
      const capLocal = new THREE.Matrix4().makeTranslation(0, 0, initLit ? -0.0012 : 0.0);
      const capHandle = this.addInstancedPart('led_btn_cap', capGeom, this.sharedInstancedLedCapMat, btnGroup, {
        localMatrix: capLocal,
        colorHex: stateColor,
        attrKind: 'lit',
        lit: initLit ? 1.0 : 0.0
      });

      const haloBaseLocal = new THREE.Matrix4().makeTranslation(0, 0, 0.0022);
      const haloBaseHandle = this.addInstancedPart(
        'led_btn_halo',
        this.sharedHaloQuadGeom,
        this.sharedInstancedLedHaloMat,
        btnGroup,
        {
          localMatrix: haloBaseLocal,
          colorHex: stateColor,
          attrKind: 'lit',
          lit: initLit ? 1.0 : 0.0
        }
      );

      const capScale = 0.044 / 0.058;
      const haloCapLocal = new THREE.Matrix4().makeScale(capScale, capScale, 1);
      haloCapLocal.elements[14] = initLit ? 0.0080 : 0.0092;
      const haloCapHandle = this.addInstancedPart(
        'led_btn_halo',
        this.sharedHaloQuadGeom,
        this.sharedInstancedLedHaloMat,
        btnGroup,
        {
          localMatrix: haloCapLocal,
          colorHex: stateColor,
          attrKind: 'lit',
          lit: initLit ? 1.0 : 0.0
        }
      );

      const capHitProxy = new THREE.Mesh(capGeom, this.sharedHitProxyMat);
      capHitProxy.layers.set(HIT_PROXY_LAYER);
      capHitProxy.userData = { controlKey, hudHalfSize: [0.011 * scale, 0.011 * scale] };
      btnGroup.add(capHitProxy);
      parent.add(btnGroup);

      let customHex = colorHex;
      let lastNorm = initial;
      const updateVisual = (norm: number) => {
        lastNorm = norm;
        const idx = Math.round(norm * (steps - 1));
        const lit = invertLed ? idx === 0 : idx > 0;
        const litF = lit ? 1.0 : 0.0;
        const col =
          steps > 2 && lit
            ? STUDIO_PALETTE_5[(idx - 1) % STUDIO_PALETTE_5.length]!.hex
            : customHex;
        this.updateHandleLit(capHandle, litF);
        this.updateHandleColor(capHandle, col);
        capLocal.elements[14] = lit ? -0.0012 : 0.0;
        this.syncHandleMatrix(capHandle);

        this.updateHandleLit(haloBaseHandle, litF);
        this.updateHandleColor(haloBaseHandle, col);
        this.updateHandleLit(haloCapHandle, litF);
        this.updateHandleColor(haloCapHandle, col);
        haloCapLocal.elements[14] = lit ? 0.0080 : 0.0092;
        this.syncHandleMatrix(haloCapHandle);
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
        hitMesh: capHitProxy,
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

    // Non-instanced fallback (PalettePreview3D)
    const well = this.kit.createMesh('07_led_chiclet_bezel.glb', 'bezel_well', this.mats.recessedWell);
    const capMat = createLedCapMaterial(stateColor, initLit);
    const cap = this.kit.createMesh('07_led_chiclet_bezel.glb', 'frosted_cap', capMat);
    const haloMat = createLedHaloMaterial(stateColor, initLit);
    const haloBase = new THREE.Mesh(this.sharedHaloQuadGeom, haloMat);
    haloBase.position.z = 0.0022;
    haloBase.visible = initLit;
    const haloCap = new THREE.Mesh(this.sharedHaloQuadGeom, haloMat);
    haloCap.scale.set(0.044 / 0.058, 0.044 / 0.058, 1);
    haloCap.position.z = initLit ? 0.0080 : 0.0092;
    haloCap.visible = initLit;

    cap.userData = { controlKey };
    btnGroup.add(well, haloBase, cap, haloCap);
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
      haloBase.visible = lit;
      haloCap.visible = lit;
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
      // Generous invisible CAD-derived spherical hit proxy covering the full gimbal rings for effortless XR/desktop targeting
      const hitVolumeMat = new THREE.MeshBasicMaterial({ visible: false });
      const hitVolume = this.kit.createMesh('11_spatial_gyro_gimbal.glb', 'ferro_core', hitVolumeMat);
      hitVolume.scale.setScalar(2.4);
      hitVolume.layers.set(HIT_PROXY_LAYER);
      hitVolume.userData = { spatialNodeId: mod.id, moduleGrabId: mod.id };
      const lbl = createOperationalLabelMesh(mod.title ?? desc.title, false, 0.14, 0.02, this.activeSkinId === 'neon_preview', true);
      lbl.position.set(0, 0.14, 0);
      root.add(outer, mid, inner, core, hitVolume, lbl);
      addJacks(-0.14);

      return {
        nodeId: mod.id,
        nodeIndex,
        typeId: 'SnapshotMorphOrb',
        root,
        hitMesh: hitVolume,
        update: (timeSec, portVoltages, normParams) => {
          const base = nodeIndex * 8;
          const inX = portVoltages[base + 0] ?? 0;
          const inY = portVoltages[base + 1] ?? 0;
          const inZ = portVoltages[base + 2] ?? 0;
          const outX = portVoltages[base + 3] ?? 0;
          const outY = portVoltages[base + 4] ?? 0;
          const outZ = portVoltages[base + 5] ?? 0;
          const hasAudioTelemetry =
            outX > 1e-4 || outY > 1e-4 || outZ > 1e-4 ||
            Math.abs(inX) > 1e-4 || Math.abs(inY) > 1e-4 || Math.abs(inZ) > 1e-4;
          const hasCvMod = Math.abs(inX) > 1e-3 || Math.abs(inY) > 1e-3 || Math.abs(inZ) > 1e-3;
          const ox = hasAudioTelemetry ? Math.max(0, Math.min(1, outX * 0.1)) : (normParams.orb_x ?? 0.5);
          const oy = hasAudioTelemetry ? Math.max(0, Math.min(1, outY * 0.1)) : (normParams.orb_y ?? 0.5);
          const oz = hasAudioTelemetry ? Math.max(0, Math.min(1, outZ * 0.1)) : (normParams.orb_z ?? 0.5);
          const drift = hasCvMod ? 0.12 : 0.42;
          outer.rotation.y = (ox - 0.5) * Math.PI + timeSec * drift;
          mid.rotation.x = (oy - 0.5) * Math.PI + Math.PI * 0.25 + timeSec * (drift * 1.4);
          inner.rotation.z = (oz - 0.5) * Math.PI;
          inner.rotation.y = Math.PI * 0.35 - timeSec * (drift * 2.0);
          core.position.set((ox - 0.5) * 0.042, (oy - 0.5) * 0.042, (oz - 0.5) * 0.042);
          ferroMat.uniforms.uTime!.value = timeSec;
          const cvEnergy = hasCvMod ? Math.min(0.65, (Math.abs(inX) + Math.abs(inY) + Math.abs(inZ)) * 0.06) : 0;
          ferroMat.uniforms.uActivity!.value = 0.35 + (ox + oy + oz) * 0.32 + cvEnergy;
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
      // Glowing live pitch/height cursor along the ribbon strip
      const cursorMat = new THREE.MeshBasicMaterial({
        color: '#ffffff',
        transparent: true,
        opacity: 0.55,
        side: THREE.DoubleSide
      });
      const cursor = new THREE.Mesh(new THREE.PlaneGeometry(0.014, 0.034), cursorMat);
      cursor.position.set(0, 0.012, 0.014);
      // Generous invisible hit pad spanning the ribbon playing zone for XR ray & desktop clicking
      const hitPad = new THREE.Mesh(
        new THREE.PlaneGeometry(0.30, 0.15),
        new THREE.MeshBasicMaterial({ visible: false, side: THREE.DoubleSide })
      );
      hitPad.position.set(0, 0.025, 0.012);
      hitPad.layers.set(HIT_PROXY_LAYER);
      hitPad.userData = { spatialNodeId: mod.id, moduleGrabId: mod.id };
      const lbl = createOperationalLabelMesh(mod.title ?? desc.title, false, 0.14, 0.02, this.activeSkinId === 'neon_preview', true);
      lbl.position.set(0, 0.068, 0);
      root.add(arch, anchors, strip, cursor, hitPad, lbl);
      addJacks(-0.048);

      return {
        nodeId: mod.id,
        nodeIndex,
        typeId: 'AirRibbonTheremin',
        root,
        hitMesh: hitPad,
        update: (_timeSec, _portV, normParams) => {
          const px = normParams.pos_x ?? 0.5;
          const hy = normParams.height_y ?? 0.4;
          const pr = normParams.pressure ?? 0.0;
          const ant = normParams.antenna ?? 0.25;
          const hold = (normParams.hold ?? 0.0) >= 0.5;
          const active = pr > 0.1 || hold;
          cursor.position.set((px - 0.5) * 0.24, 0.008 + (hy - 0.5) * 0.028, 0.014);
          cursor.scale.set(active ? 1.35 : 0.9, active ? 1.4 : 0.85, 1);
          cursorMat.opacity = active ? 0.95 : 0.35 + ant * 0.25;
          stripMat.emissiveIntensity = 0.35 + (active ? 0.95 : 0.0) + ant * 0.45;
        },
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
        const segColor = s < 7 ? VU_COLOR_LOW : s < 10 ? VU_COLOR_MID : VU_COLOR_HI;
        const onL = s < litL || s === peakLIdx;
        const onR = s < litR || s === peakRIdx;
        ladder.instanced.setColorAt(s, onL ? segColor : VU_COLOR_OFF);
        ladder.instanced.setColorAt(12 + s, onR ? segColor : VU_COLOR_OFF);
      }
      if (ladder.instanced.instanceColor) ladder.instanced.instanceColor.needsUpdate = true;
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
