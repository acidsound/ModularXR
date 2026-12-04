import * as THREE from 'three';
import type { MxPluginManifest } from '@modularxr/plugin-sdk';
import {
  STAGE_SKINS,
  STUDIO_PALETTE_5,
  STUDIO_SURFACES,
  createEmptyStageScene,
  getModuleDescriptor,
  getScenePresetById,
  getStageSkin,
  type MxrCable,
  type MxrModuleNode,
  type MxrRack,
  type MxrScene,
  type StageSkinId
} from '@modularxr/scene-schema';
import { KitAssetLoader, applySkinToKitMaterials, createSharedKitMaterials } from './assets/KitAssetLoader.js';
import {
  CableSystem3D,
  type CableVisibilityMode,
  type JackWorldBinding,
  type PlugHitInfo
} from './cables/CableSystem3D.js';
import {
  createZeroGSpaceDustMotes,
  installStudioSoftboxEnvironment
} from './environment/studioHdri.js';
import type { TelemetryFrame } from '@modularxr/audio-host';
import { PercStrikeDetector } from './input/PercStrikeDetector.js';
import { PoseSmoother3D } from './input/PoseSmoother.js';
import { computeRayNormalPlaneQuaternion } from './input/RayPlacement.js';
import { XrControlGesture, XrControlPicker, type XrControlHit } from './input/XrControlGesture.js';
import { XrControllerVisual, type XrControllerMode } from './input/XrControllerVisuals.js';
import {
  XrHandGestureDetector,
  XrHandVisual,
  type HandJointSnapshot
} from './input/XrHandTracking.js';
import { PalmQuickDock3D, type PalmDockAction } from './ui/PalmQuickDock3D.js';
import { UndoRedoManager } from './history/UndoRedoManager.js';
import {
  ZeroGLocomotion,
  type ZeroGInputState
} from './locomotion/ZeroGLocomotion.js';
import {
  ModuleBuilder3D,
  type InteractiveControl3D,
  type InteractiveStepPad3D,
  type SpatialInstrument3D
} from './rack/ModuleBuilder3D.js';
import {
  HP_WIDTH_M,
  ROW_HEIGHT_3U_M,
  computeStackedRackPoseAbove,
  findNextOpenSlotOnRack,
  fitWidenedFaderModules,
  getModuleWidthM,
  propagateRackTransformToModules,
  solveMagneticModulePlacement,
  solveMagneticRackPlacement
} from './rack/PlacementSolver.js';
import { HIT_PROXY_LAYER, createNeonFloorGridMaterial } from './shaders/materials.js';
import { FocusAndValueHUD3D } from './ui/FocusAndTooltip3D.js';
import { PalettePreview3D } from './ui/PalettePreview3D.js';
import { LeftHandPalette3D, PALETTE_WIDTH, type PaletteItemSpec } from './ui/LeftHandPalette3D.js';
import {
  ObjectContextMenu3D,
  type ContextMenuAction,
  type SelectedStageEntity
} from './ui/ObjectContextMenu3D.js';
import {
  StageSystemMenu3D,
  type SavedSceneSlotSummary
} from './ui/StageSystemMenu3D.js';
import { SampleBrowser3D, type SampleBrowserCardData } from './ui/SampleBrowser3D.js';
import { SwatchPopout3D } from './ui/SwatchPopout3D.js';
import { VirtualKeyboard3D } from './ui/VirtualKeyboard3D.js';

export type CameraPresetId =
  | 'stage'
  | 'groove_seq'
  | 'synth_rack'
  | 'speakers'
  | 'morph_orb'
  | 'upper_rack'
  | 'lower_rack'
  | 'btn_vu_macro';

export interface StageCallbacks {
  onReadTelemetry?: () => TelemetryFrame | null;
  onParamChange?: (nodeId: string, paramId: string, normalized: number) => void;
  onFormatParamValue?: (nodeId: string, paramId: string, normalized: number) => string | null;
  onSeqStepChange?: (nodeId: string, row: number, step: number, state: number) => void;
  onSeqLinkChange?: (fromNode: string, toNode: string, mode: 0 | 1 | 2) => void;
  onModuleSpawned?: (nodeId: string, typeId: string) => void;
  onModuleRemoved?: (nodeId: string) => void;
  onSceneRestored?: (scene: MxrScene) => void;
  onRequestSaveScene?: (scene: MxrScene) => string;
  onRequestListScenes?: () => SavedSceneSlotSummary[];
  onRequestLoadScene?: (slotId: string) => MxrScene | null;
  onRequestRenameSavedScene?: (slotId: string, newName: string) => string | void;
  onRequestDeleteSavedScene?: (slotId: string) => string | void;
  onRequestToggleAudio?: () => Promise<boolean> | boolean;
  onRequestOpenSdkDrawer?: () => void;
  onRequestOpenMxrDrawer?: () => void;
  onRequestShareScene?: (scene: MxrScene) => void;
  onRequestConnectAgent?: (scene: MxrScene) => void;
  onToggleAgentLock?: () => void;
  onRequestUndoAgent?: () => void;
  onRequestPanic?: (scene: MxrScene) => void;
  onRequestHistoryStep?: (direction: 'undo' | 'redo') => boolean | undefined;
  onHistoryChange?: (canUndo: boolean, canRedo: boolean) => void;
  onSelectionChange?: (selected: SelectedStageEntity | null) => void;
  onSpatialPoseFrame?: (
    listenerPos: [number, number, number],
    listenerFwd: [number, number, number],
    listenerUp: [number, number, number],
    speakerLPos?: [number, number, number],
    speakerRPos?: [number, number, number]
  ) => void;
  onCableConnect?: (cable: MxrCable) => void;
  onCableDisconnect?: (cableId: string) => void;
  onCableVisibilityChange?: (mode: CableVisibilityMode) => void;
  onMorph3D?: (x: number, y: number, z: number) => void;
  onStatusReadout?: (text: string) => void;
  onOpenSampleBrowser?: (nodeId: string) => void;
  onCloseSampleBrowser?: () => void;
  onAuditionSample?: (item: SampleBrowserCardData) => void;
  onSelectSample?: (nodeId: string, item: SampleBrowserCardData) => void;
  onAddSampleRepo?: (rawHandle: string) => void;
  onSceneMutated?: () => void;
}

interface ActiveCableOperation {
  mode: 'new_cable' | 'relocate_cable';
  anchorJack: JackWorldBinding;
  clickToClickLatched: boolean;
  colorHex: string;
  xrControllerIndex?: number;
  relocatingCable?: MxrCable;
  relocatingMovingEnd?: 'from' | 'to';
}

const ROW_NAMES = ['KICK', 'SNARE', 'HAT', 'SYNTH'];
const STEP_STATES = ['OFF', 'ON', 'ACCENT'];

function buildRackHighlightGeometry(halfW: number, halfH: number, leg: number): THREE.BufferGeometry {
  const lx = Math.min(leg, halfW * 0.45);
  const ly = Math.min(leg, halfH * 0.45);
  const pts: number[] = [
    -halfW, halfH - ly, 0, -halfW, halfH, 0,
    -halfW, halfH, 0, -halfW + lx, halfH, 0,
    halfW - lx, halfH, 0, halfW, halfH, 0,
    halfW, halfH, 0, halfW, halfH - ly, 0,
    halfW, -halfH + ly, 0, halfW, -halfH, 0,
    halfW, -halfH, 0, halfW - lx, -halfH, 0,
    -halfW + lx, -halfH, 0, -halfW, -halfH, 0,
    -halfW, -halfH, 0, -halfW, -halfH + ly, 0
  ];
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  return geom;
}

export class ModularXRStage {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly locomotion = new ZeroGLocomotion(new THREE.Vector3(0, 1.34, 0.52));
  readonly kit = new KitAssetLoader();
  readonly mats = createSharedKitMaterials();
  readonly builder: ModuleBuilder3D;
  readonly cables3D: CableSystem3D;
  readonly focusHud = new FocusAndValueHUD3D();
  readonly palette3D = new LeftHandPalette3D();
  private palettePreview: PalettePreview3D | null = null;
  readonly contextMenu3D = new ObjectContextMenu3D();
  readonly systemMenu3D = new StageSystemMenu3D();
  readonly keyboard3D = new VirtualKeyboard3D();
  readonly swatchPopout3D = new SwatchPopout3D();
  readonly sampleBrowser3D = new SampleBrowser3D();
  readonly palmQuickDock3D = new PalmQuickDock3D();
  private sampleHoverCard: SampleBrowserCardData | null = null;
  private sampleHoverStartMs = 0;
  private sampleAuditionedId: string | null = null;
  readonly history = new UndoRedoManager(100);

  private currentScene: MxrScene | null = null;
  private customManifests = new Map<string, MxPluginManifest>();
  private callbacks: StageCallbacks = {};
  private envTex: THREE.Texture | null = null;
  private floorGrid: THREE.GridHelper | null = null;
  private neonFloorMesh: THREE.Mesh | null = null;
  private neonFloorMat: THREE.ShaderMaterial | null = null;
  private neonLeftLight: THREE.PointLight | null = null;
  private neonRightLight: THREE.PointLight | null = null;
  private neonFrontLight: THREE.PointLight | null = null;
  private updateMotes: ((t: number) => void) | null = null;
  private animStart = performance.now();
  private lastFrame = performance.now();

  performLock = false;
  paintMode = false;
  grabMode = false;
  moveRotationLock = false;
  activeSwatchHex: string = STUDIO_PALETTE_5[0].hex;

  private selectedEntity: SelectedStageEntity | null = null;
  private focusedRackId: string | null = null;
  private xrMode: 'vr' | 'mr' = 'vr';
  private activeSkinId: StageSkinId = 'studio_metal';
  private activeCableOp: ActiveCableOperation | null = null;
  private pendingPaletteCard: {
    spec: PaletteItemSpec;
    downX: number;
    downY: number;
    hitPoint: THREE.Vector3;
  } | null = null;
  private readonly selectedRackRing: THREE.LineSegments;
  private lastRackRingKey = '';

  private keysHeld = new Set<string>();
  private uiAscendThrust = 0;
  private uiStrafeThrust = 0;
  private camPresetLerping = false;
  private camTargetPos = new THREE.Vector3(0, 1.34, 0.52);
  private camTargetYaw = 0;
  private camTargetPitch = -0.08;

  private readonly raycaster = new THREE.Raycaster();
  private readonly ndc = new THREE.Vector2();
  private dragMode: 'orbit' | 'control' | 'cable' | 'spatial' | 'move_module' | 'move_rack' | null = null;
  private activeControl: InteractiveControl3D | null = null;
  private activeSpatial: SpatialInstrument3D | null = null;
  private spatialStartOx = 0.5;
  private spatialStartOy = 0.5;
  private spatialStartOz = 0.5;
  private spatialPlane = new THREE.Plane();
  private xrSpatialOps: [
    {
      sp: SpatialInstrument3D;
      source: 'controller' | 'hand';
      isNear: boolean;
      startCtrlWorld: THREE.Vector3;
      startOx: number;
      startOy: number;
      startOz: number;
      plane: THREE.Plane;
    } | null,
    {
      sp: SpatialInstrument3D;
      source: 'controller' | 'hand';
      isNear: boolean;
      startCtrlWorld: THREE.Vector3;
      startOx: number;
      startOy: number;
      startOz: number;
      plane: THREE.Plane;
    } | null
  ] = [null, null];
  private xrHandRibbonActive: [string | null, string | null] = [null, null];
  private readonly tmpSpatialVec = new THREE.Vector3();
  private readonly tmpSpatialVec2 = new THREE.Vector3();
  private movingModuleId: string | null = null;
  private movingRackId: string | null = null;
  private movePlane = new THREE.Plane();
  private moveOffset = new THREE.Vector3();

  private pointerDownX = 0;
  private pointerDownY = 0;
  private dragStartY = 0;
  private dragStartX = 0;
  private dragStartVal = 0;
  private touchPanActive = false;
  private touchMidX = 0;
  private touchMidY = 0;
  private touchPinchDist = 0;
  private latestPortVoltages = new Float32Array(32 * 8);
  private latestRmsL = 0;
  private latestRmsR = 0;
  private latestPeakL = 0;
  private latestPeakR = 0;

  private xrControllers: THREE.Group[] = [];
  private xrGrips: THREE.Group[] = [];
  private xrHands: THREE.XRHandSpace[] = [];
  private xrIsHandMode: [boolean, boolean] = [false, false];
  private readonly xrHandDetectors: [XrHandGestureDetector, XrHandGestureDetector] = [
    new XrHandGestureDetector(),
    new XrHandGestureDetector()
  ];
  private readonly xrHandVisuals: XrHandVisual[] = [];
  private readonly xrHandJointMaps: [Map<string, THREE.Vector3>, Map<string, THREE.Vector3>] = [
    new Map(),
    new Map()
  ];
  private readonly xrHandPokeCooldownSec: [number, number] = [-10, -10];
  private readonly xrHandLastPokedKey: [string | null, string | null] = [null, null];
  private readonly tmpHandRay = new THREE.Ray();
  private readonly tmpHandVec = new THREE.Vector3();
  private readonly tmpHandQuat = new THREE.Quaternion();
  private readonly xrControllerVisuals: XrControllerVisual[] = [];
  private readonly xrRayLines: THREE.Line[] = [];
  private readonly xrControllerModes: XrControllerMode[] = ['ray', 'ray'];
  private readonly xrControllerSmoothers: PoseSmoother3D[] = [
    new PoseSmoother3D(12.0, 0.08, 12.0, 0.1),
    new PoseSmoother3D(12.0, 0.08, 12.0, 0.1)
  ];
  private readonly xrSmoothedPos: THREE.Vector3[] = [new THREE.Vector3(), new THREE.Vector3()];
  private readonly xrSmoothedQuat: THREE.Quaternion[] = [new THREE.Quaternion(), new THREE.Quaternion()];
  private readonly xrSmoothedValid = [false, false];
  private readonly xrPaletteSmoother = new PoseSmoother3D(5.5, 0.06, 6.0, 0.08);
  private readonly xrMoveSmoother = new PoseSmoother3D(7.0, 0.08, 7.5, 0.09);
  private readonly percStrikeDetectors: [PercStrikeDetector, PercStrikeDetector] = [
    new PercStrikeDetector(),
    new PercStrikeDetector()
  ];
  private readonly xrControlPicker = new XrControlPicker();
  private xrControlBlockers: THREE.Object3D[] = [];
  private readonly xrGestures: Array<XrControlGesture | null> = [null, null];
  private readonly xrMenuPress = [false, false];
  private readonly xrControlGlows: Array<THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>> = [];
  private xrControlHistoryOpen = false;
  private xrGripInputSources: (XRInputSource | null)[] = [null, null];
  private dominantHand: 'right' | 'left' = 'right';
  private xrStickLatched = false;
  private xrLeftStickYLatched = false;
  private xrRightStickLatched = false;
  private xrRightStickYLatched = false;
  private xrBtnLatched = { a: false, b: false, x: false, y: false, rightStickBtn: false, offStickBtn: false };
  private mobileLongPressTimer: ReturnType<typeof setTimeout> | null = null;
  private lastTouchTapKey: string | null = null;
  private lastTouchTapMs = 0;
  private lastTouchTapX = 0;
  private lastTouchTapY = 0;
  private xrLocomotionGrab = false;
  private xrMovingModuleId: string | null = null;
  private xrMovingRackId: string | null = null;
  private xrMoveDist = 0.65;
  private lastTickSec = 0;

  private readonly tmpCamPos = new THREE.Vector3();
  private readonly tmpCamFwd = new THREE.Vector3();
  private readonly tmpCamUp = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpQuatB = new THREE.Quaternion();
  private readonly tmpEuler = new THREE.Euler(0, 0, 0, 'XYZ');
  private readonly tmpVecA = new THREE.Vector3();
  private readonly tmpVecB = new THREE.Vector3();
  private readonly tmpVecC = new THREE.Vector3();
  private readonly tmpVecD = new THREE.Vector3();
  private readonly tmpJackPos = new THREE.Vector3();
  private readonly tmpJackNorm = new THREE.Vector3();
  private readonly tmpJackClosest = new THREE.Vector3();
  private readonly tmpCableP0 = new THREE.Vector3();
  private readonly tmpCableN0 = new THREE.Vector3();
  private readonly tmpCableP1 = new THREE.Vector3();
  private readonly tmpCableN1 = new THREE.Vector3();
  private readonly tmpCableEnd = new THREE.Vector3();
  private readonly zeroGInput: ZeroGInputState = { forward: 0, right: 0, ascend: 0, boost: false };
  private lastHoverRaycastMs = 0;
  private lastXrHoverRaycastMs = 0;
  private readonly lastXrHoverControls: [InteractiveControl3D | null, InteractiveControl3D | null] = [null, null];
  private cachedPercTargets: SpatialInstrument3D[] = [];
  private cachedInputJacks: JackWorldBinding[] = [];
  private cachedOutputJacks: JackWorldBinding[] = [];
  private cachedInputJackMeshes: THREE.Object3D[] = [];
  private cachedOutputJackMeshes: THREE.Object3D[] = [];
  private lastCandidateHighlightKey = '';
  private lastSpatialPoseMs = -Infinity;
  private lastSpatialPoseHash = '';
  private readonly spatialLPos: [number, number, number] = [0, 0, 0];
  private readonly spatialLFwd: [number, number, number] = [0, 0, -1];
  private readonly spatialLUp: [number, number, number] = [0, 1, 0];
  private readonly spatialSpkL: [number, number, number] = [0, 0, 0];
  private readonly spatialSpkR: [number, number, number] = [0, 0, 0];
  private readonly xrHandStates: Array<ReturnType<XrHandGestureDetector['update']> | null> = [null, null];

  constructor(
    private readonly canvas: HTMLCanvasElement,
    callbacks: StageCallbacks = {}
  ) {
    this.callbacks = callbacks;
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance'
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    this.renderer.toneMapping = THREE.AgXToneMapping;
    this.renderer.toneMappingExposure = 1.02;
    this.renderer.xr.enabled = true;
    this.renderer.xr.setFoveation(1.0);
    // Allow raycaster to pick invisible layer-2 hit proxies while cameras render layer 0 only (0 GPU draw calls)
    this.raycaster.layers.enable(HIT_PROXY_LAYER);

    this.scene.background = new THREE.Color(STUDIO_SURFACES.deepStageBg);
    this.scene.fog = new THREE.FogExp2(STUDIO_SURFACES.deepStageBg, 0.11);

    this.camera = new THREE.PerspectiveCamera(48, 1, 0.04, 40);
    this.locomotion.setLookAngles(0, -0.08);
    this.locomotion.rigGroup.add(this.camera);
    this.scene.add(this.locomotion.rigGroup);

    this.builder = new ModuleBuilder3D(this.kit, this.mats);
    this.cables3D = new CableSystem3D(this.kit, this.mats.stainlessMachined);
    this.selectedRackRing = new THREE.LineSegments(
      buildRackHighlightGeometry(0.46, 0.13, 0.045),
      new THREE.LineBasicMaterial({
        color: STUDIO_PALETTE_5[0].hex,
        transparent: true,
        opacity: 0.92,
        depthTest: false
      })
    );
    this.selectedRackRing.renderOrder = 28;
    this.selectedRackRing.visible = false;
    this.scene.add(
      this.builder.stageRoot,
      this.cables3D.group,
      this.selectedRackRing,
      this.focusHud.group,
      this.palette3D.group,
      this.contextMenu3D.group,
      this.systemMenu3D.group,
      this.keyboard3D.group
    );

    this.scene.add(this.swatchPopout3D.group, this.sampleBrowser3D.group, this.palmQuickDock3D.group);

    this.setupLighting();
    this.bindInputHandlers();
    this.setupWebXRControllers();
  }

  private notifyHistory(): void {
    this.callbacks.onHistoryChange?.(this.history.canUndo, this.history.canRedo);
  }

  private setSelectedEntity(entity: SelectedStageEntity | null): void {
    this.selectedEntity = entity;
    if (entity?.kind === 'rack') {
      this.focusedRackId = entity.id;
    } else if (entity) {
      this.focusedRackId = null;
    }
    this.syncTargetRackUI();
    this.callbacks.onSelectionChange?.(entity);
  }

  get currentSelection(): SelectedStageEntity | null {
    return this.selectedEntity;
  }

  getActiveTargetRack(): MxrRack | null {
    const racks = this.currentScene?.racks;
    if (!racks || racks.length === 0) return null;
    if (this.contextMenu3D.isOpen && this.contextMenu3D.currentTarget?.kind === 'rack') {
      return racks.find((r) => r.id === this.contextMenu3D.currentTarget!.id) ?? null;
    }
    if (this.selectedEntity?.kind === 'rack') {
      return racks.find((r) => r.id === this.selectedEntity!.id) ?? null;
    }
    if (this.focusedRackId) {
      return racks.find((r) => r.id === this.focusedRackId) ?? null;
    }
    return null;
  }

  private syncTargetRackUI(): void {
    const rack = this.getActiveTargetRack();
    this.palette3D.setTargetRackLabel(rack?.title ?? null);
    const rEntry = rack ? this.builder.movableRacks.get(rack.id) : undefined;
    if (!rack || !rEntry) {
      this.selectedRackRing.visible = false;
      return;
    }
    const halfW = rack.hpWidth * HP_WIDTH_M * 0.5 + 0.022;
    const halfH = ROW_HEIGHT_3U_M * 0.5 + 0.024;
    const key = `${Math.round(halfW * 1000)}:${Math.round(halfH * 1000)}`;
    if (key !== this.lastRackRingKey) {
      this.lastRackRingKey = key;
      this.selectedRackRing.geometry.dispose();
      this.selectedRackRing.geometry = buildRackHighlightGeometry(halfW, halfH, 0.045);
    }
    rEntry.group.updateWorldMatrix(true, false);
    rEntry.group.getWorldPosition(this.tmpVecA);
    rEntry.group.getWorldQuaternion(this.tmpQuat);
    this.selectedRackRing.position.copy(this.tmpVecA);
    this.selectedRackRing.quaternion.copy(this.tmpQuat);
    this.selectedRackRing.translateZ(0.018);
    this.selectedRackRing.visible = true;
  }

  undo(): boolean {
    this.finishXrControlHistory();
    this.cancelActiveCableOp();
    const override = this.callbacks.onRequestHistoryStep?.('undo');
    if (override !== undefined) return override;
    const res = this.history.undo();
    if (!res) {
      this.callbacks.onStatusReadout?.('UNDO: NOTHING TO UNDO');
      return false;
    }
    this.currentScene = res.scene;
    this.loadScene(res.scene, false);
    this.callbacks.onSceneRestored?.(res.scene);
    this.notifyHistory();
    this.callbacks.onStatusReadout?.(`UNDO: ${res.label}`);
    return true;
  }

  redo(): boolean {
    this.finishXrControlHistory();
    this.cancelActiveCableOp();
    const override = this.callbacks.onRequestHistoryStep?.('redo');
    if (override !== undefined) return override;
    const res = this.history.redo();
    if (!res) {
      this.callbacks.onStatusReadout?.('REDO: NOTHING TO REDO');
      return false;
    }
    this.currentScene = res.scene;
    this.loadScene(res.scene, false);
    this.callbacks.onSceneRestored?.(res.scene);
    this.notifyHistory();
    this.callbacks.onStatusReadout?.(`REDO: ${res.label}`);
    return true;
  }

  private setupLighting(): void {
    this.envTex = installStudioSoftboxEnvironment(this.renderer, this.scene);

    const keyLight = new THREE.DirectionalLight('#f8fafc', 1.55);
    keyLight.position.set(0.6, 2.6, 1.5);
    const fillLight = new THREE.DirectionalLight('#d8e2ef', 0.65);
    fillLight.position.set(-1.2, 1.8, -0.8);
    const hemi = new THREE.HemisphereLight('#e2e8f0', '#141820', 0.45);
    this.scene.add(keyLight, fillLight, hemi);

    const grid = new THREE.GridHelper(8, 32, '#242c3a', '#151a23');
    grid.position.y = 0.0;
    this.floorGrid = grid;
    this.scene.add(grid);

    const floorMat = createNeonFloorGridMaterial('#00D9FF', '#FF1E8C', 0.9);
    const floorMesh = new THREE.Mesh(new THREE.PlaneGeometry(10, 10), floorMat);
    floorMesh.rotation.x = -Math.PI * 0.5;
    floorMesh.position.y = 0.001;
    floorMesh.visible = false;
    this.neonFloorMat = floorMat;
    this.neonFloorMesh = floorMesh;
    this.scene.add(floorMesh);

    this.neonLeftLight = new THREE.PointLight('#00F0FF', 0, 4.5, 1.5);
    this.neonLeftLight.position.set(-0.55, 1.65, -0.05);
    this.neonRightLight = new THREE.PointLight('#FF1E8A', 0, 4.5, 1.5);
    this.neonRightLight.position.set(0.55, 1.58, -0.10);
    this.neonFrontLight = new THREE.PointLight('#00FF85', 0, 4.5, 1.5);
    this.neonFrontLight.position.set(-0.15, 1.32, 0.25);
    // Only attach point lights when a skin actually uses them so MeshStandardMaterial skips 3 point-light loops in studio_metal.

    const motes = createZeroGSpaceDustMotes(120);
    this.scene.add(motes.points);
    this.updateMotes = motes.update;
  }

  private getHandedControllerIndex(hand: 'left' | 'right'): number {
    for (let i = 0; i < this.xrGripInputSources.length; i++) {
      if (this.xrGripInputSources[i]?.handedness === hand) return i;
    }
    return hand === 'left' ? 0 : 1;
  }

  private setupWebXRControllers(): void {
    for (let i = 0; i < 2; i++) {
      const ctrl = this.renderer.xr.getController(i);
      const grip = this.renderer.xr.getControllerGrip(i);
      this.locomotion.rigGroup.add(grip);
      this.xrGrips.push(grip);
      const glow = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShaderMaterial({
        uniforms: {
          uColor: { value: new THREE.Color() },
          uDial: { value: 0 }
        },
        vertexShader: `
          varying vec2 vUv;
          void main() {
            vUv = uv;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: `
          uniform vec3 uColor;
          uniform float uDial;
          varying vec2 vUv;
          void main() {
            vec2 p = abs(vUv * 2.0 - 1.0);
            float radius = mix(max(p.x, p.y), length(p), uDial);
            float edge = abs(radius - 0.78);
            float opacity = 0.32 * (1.0 - smoothstep(0.02, 0.29, edge))
                          + 0.65 * (1.0 - smoothstep(0.02, 0.10, edge));
            gl_FragColor = vec4(uColor, opacity);
            #include <colorspace_fragment>
          }
        `,
        transparent: true,
        depthWrite: false,
        toneMapped: false
      }));
      glow.visible = false;
      glow.position.z = 0.006;
      this.xrControlGlows.push(glow);
      const rayGeom = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(0, 0, 0),
        new THREE.Vector3(0, 0, -1.8)
      ]);
      const rayLine = new THREE.Line(
        rayGeom,
        new THREE.LineBasicMaterial({
          color: i === 0 ? STUDIO_PALETTE_5[0].hex : STUDIO_PALETTE_5[4].hex,
          transparent: true,
          opacity: 0.72
        })
      );
      ctrl.add(rayLine);
      this.xrRayLines.push(rayLine);
      const visual = new XrControllerVisual(i === 0 ? STUDIO_PALETTE_5[0].hex : this.activeSwatchHex);
      ctrl.add(visual.controllerGroup);
      this.scene.add(visual.pinchGroup);
      this.xrControllerVisuals.push(visual);
      this.locomotion.rigGroup.add(ctrl);
      this.xrControllers.push(ctrl);

      const hand = this.renderer.xr.getHand(i);
      this.locomotion.rigGroup.add(hand);
      this.xrHands.push(hand);
      const handVisual = new XrHandVisual(i === 0 ? STUDIO_PALETTE_5[0].hex : this.activeSwatchHex);
      this.scene.add(handVisual.group);
      this.xrHandVisuals.push(handVisual);

      ctrl.addEventListener('connected', (ev) => {
        const src = (ev as unknown as { data: XRInputSource }).data ?? null;
        this.xrGripInputSources[i] = src;
        this.xrSmoothedValid[i] = false;
        this.xrControllerSmoothers[i]?.reset();
        const isHand = Boolean(src?.hand);
        this.xrIsHandMode[i] = isHand;
        this.xrHandDetectors[i]?.reset();
        if (isHand) {
          visual.controllerGroup.visible = false;
          rayLine.visible = false;
          handVisual.group.visible = true;
          this.callbacks.onStatusReadout?.('XR INPUT: HAND TRACKING ACTIVE');
        } else {
          visual.controllerGroup.visible = true;
          rayLine.visible = this.xrControllerModes[i] === 'ray';
          handVisual.group.visible = false;
        }
      });
      ctrl.addEventListener('disconnected', () => {
        this.xrGripInputSources[i] = null;
        this.xrIsHandMode[i] = false;
        this.xrSmoothedValid[i] = false;
        this.xrControllerSmoothers[i]?.reset();
        this.xrHandDetectors[i]?.reset();
        handVisual.group.visible = false;
        visual.controllerGroup.visible = true;
        this.setXrControllerMode(i, 'ray');
        this.percStrikeDetectors[i]?.reset();
        if (this.activeCableOp?.xrControllerIndex === i) this.cancelActiveCableOp();
        this.xrMenuPress[i] = false;
        this.releaseXrSpatialOp(i);
        this.releaseXrControl(i);
        this.showXrControlGlow(i, null, false);
      });

      ctrl.addEventListener('squeezestart', () => {
        const hand = this.xrGripInputSources[i]?.handedness ?? (i === 0 ? 'left' : 'right');
        const offHand = this.dominantHand === 'right' ? 'left' : 'right';
        if (hand === offHand) {
          const open = this.togglePalette();
          this.callbacks.onStatusReadout?.(
            open
              ? `${offHand.toUpperCase()}-GRIP: PALETTE OPEN`
              : `${offHand.toUpperCase()}-GRIP: PALETTE CLOSED`
          );
          return;
        }
        if (this.xrGestures.some(Boolean)) return;
        this.aimRayFromController(ctrl);
        if (this.beginXrRightGrip()) {
          if (this.activeCableOp?.mode === 'relocate_cable') this.activeCableOp.xrControllerIndex = i;
          return;
        }

        this.xrLocomotionGrab = true;
        ctrl.getWorldPosition(this.tmpVecA);
        this.locomotion.beginWorldGrab(this.tmpVecA);
      });

      ctrl.addEventListener('squeezeend', () => {
        const hand = this.xrGripInputSources[i]?.handedness ?? (i === 0 ? 'left' : 'right');
        if (hand !== this.dominantHand) return;

        if (this.activeCableOp?.mode === 'relocate_cable') {
          this.aimRayFromController(ctrl);
          this.finishCableOpRelease(true);
          return;
        }
        if (this.xrMovingModuleId || this.xrMovingRackId) {
          this.finishGrabDrop(this.xrMovingModuleId, this.xrMovingRackId);
          this.xrMovingModuleId = null;
          this.xrMovingRackId = null;
          this.focusHud.hide();
        }
        if (this.xrLocomotionGrab) {
          this.xrLocomotionGrab = false;
          this.locomotion.endWorldGrab();
        }
      });

      ctrl.addEventListener('selectstart', () => {
        if (this.xrControllerModes[i] === 'drumstick') return;
        // Menus that need user activation run on select.
        this.xrMenuPress[i] = this.systemMenu3D.isOpen || this.contextMenu3D.isOpen;
        if (this.xrMenuPress[i]) return;
        this.aimRayFromController(ctrl);
        const hit = this.findXrControl(i);
        if (hit && this.currentScene) {
          if (!this.xrGestures.some((gesture) => gesture?.control === hit.control)) {
            this.xrGestures[i] = new XrControlGesture(hit, this.raycaster.ray, this.getXrControlRotation(i));
            this.selectModuleById(hit.control.nodeId);
            this.showXrControlGlow(i, hit.control, true);
            if (hit.near) {
              this.setXrControllerMode(i, 'direct_pinch');
            } else {
              this.xrControllerVisuals[i]?.setPinchVisible(true);
            }
            this.updateDirectPinchVisual(i, hit.control);
          }
          return;
        }
        this.finishXrControlHistory();
        if (this.tryBeginXrControllerSpatial(i, ctrl)) {
          return;
        }
        this.triggerPrimaryHit(false, undefined, i);
      });

      ctrl.addEventListener('select', () => {
        if (!this.xrMenuPress[i] || (!this.systemMenu3D.isOpen && !this.contextMenu3D.isOpen)) return;
        this.finishXrControlHistory();
        this.aimRayFromController(ctrl);
        this.triggerPrimaryHit(false);
      });

      ctrl.addEventListener('selectend', () => {
        this.xrMenuPress[i] = false;
        if (this.xrSpatialOps[i]?.source === 'controller') {
          this.releaseXrSpatialOp(i);
          return;
        }
        if (this.xrGestures[i]) {
          if (ctrl.visible) this.updateXrControl(i);
          this.releaseXrControl(i);
          return;
        }
        if (this.activeCableOp?.mode === 'new_cable' &&
            this.activeCableOp.xrControllerIndex === i && !this.activeCableOp.clickToClickLatched) {
          this.aimRayFromController(ctrl);
          const targetDir = this.activeCableOp.anchorJack.direction === 'output' ? 'input' : 'output';
          const target = this.findTargetJackFromRay(targetDir);
          if (target && target !== this.activeCableOp.anchorJack) {
            this.commitCableConnection(this.activeCableOp.anchorJack, target, this.activeCableOp.colorHex);
            this.cancelActiveCableOp();
          } else {
            this.activeCableOp.clickToClickLatched = true;
          }
        }
      });
    }
  }

  private getXrControlRotation(index: number): THREE.Quaternion {
    const grip = this.xrGrips[index]!;
    return (grip.visible ? grip : this.xrControllers[index]!).getWorldQuaternion(this.tmpQuat);
  }

  private setXrControllerMode(index: number, mode: XrControllerMode): void {
    this.xrControllerModes[index] = mode;
    const visual = this.xrControllerVisuals[index];
    if (visual) visual.setMode(mode);
    const ray = this.xrRayLines[index];
    if (ray) ray.visible = mode === 'ray';
  }

  private updateDirectPinchVisual(index: number, control: InteractiveControl3D): void {
    const visual = this.xrControllerVisuals[index];
    const xr = control.xr;
    if (!visual || !xr) return;
    xr.glowAnchor.updateWorldMatrix(true, false);
    xr.glowAnchor.getWorldPosition(this.tmpVecA);
    xr.glowAnchor.getWorldQuaternion(this.tmpQuat);
    visual.pinchGroup.position.copy(this.tmpVecA);
    visual.pinchGroup.quaternion.copy(this.tmpQuat);
    if (control.kind === 'dial') {
      const twist = (0.5 - control.value) * (Math.PI * 1.5);
      this.tmpQuatB.setFromAxisAngle(this.tmpVecB.set(0, 0, 1), twist);
      visual.pinchGroup.quaternion.multiply(this.tmpQuatB);
    }
  }

  private findXrControl(index: number): XrControlHit | null {
    const source = this.xrGripInputSources[index];
    if (!source?.gamepad || source.hand || !this.xrControllers[index]?.visible ||
        this.xrControllerModes[index] === 'drumstick' ||
        this.paintMode || this.keyboard3D.isOpen || this.contextMenu3D.isOpen || this.systemMenu3D.isOpen || this.sampleBrowser3D.isOpen ||
        this.activeCableOp || this.xrMovingRackId || this.xrMovingModuleId || this.xrLocomotionGrab) return null;
    if (this.palette3D.isOpen &&
        (this.raycaster.intersectObjects(this.palette3D.navMeshes, false).length ||
         this.raycaster.intersectObjects(this.palette3D.cardMeshes, false).length)) return null;
    return this.xrControlPicker.pick(this.raycaster, this.builder.controlsByKey, this.xrControlBlockers);
  }

  private showXrControlGlow(index: number, control: InteractiveControl3D | null, held: boolean): void {
    const glow = this.xrControlGlows[index]!;
    const xr = control?.xr;
    glow.visible = Boolean(xr);
    if (!xr) {
      glow.removeFromParent();
      return;
    }
    if (glow.parent !== xr.glowAnchor) xr.glowAnchor.add(glow);
    glow.scale.set(...xr.glowSize, 1);
    glow.material.uniforms.uColor!.value.set(held ? '#FF3B5C' : '#00C8FF');
    glow.material.uniforms.uDial!.value = xr.travel === undefined ? 1 : 0;
  }

  private finishXrControlHistory(): void {
    if (!this.xrControlHistoryOpen || !this.currentScene) return;
    this.xrControlHistoryOpen = false;
    if (this.history.commitTransaction(this.currentScene)) {
      this.notifyHistory();
      this.callbacks.onSceneMutated?.();
    }
  }

  private applySpatialInstrumentValues(
    sp: SpatialInstrument3D,
    nx: number,
    ny: number,
    nz: number,
    pressure: number,
    antenna?: number,
    showFocusHud = false
  ): void {
    const cx = Math.max(0, Math.min(1, nx));
    const cy = Math.max(0, Math.min(1, ny));
    const cz = Math.max(0, Math.min(1, nz));
    const pr = Math.max(0, Math.min(1, pressure));
    const ant = antenna !== undefined ? Math.max(0, Math.min(1, antenna)) : undefined;
    const mod = this.currentScene?.modules.find((m) => m.id === sp.nodeId);

    if (sp.typeId === 'SnapshotMorphOrb') {
      if (mod) {
        mod.params.orb_x = cx;
        mod.params.orb_y = cy;
        mod.params.orb_z = cz;
        if ((mod.params.active ?? 0) < 0.5) {
          mod.params.active = 1.0;
          this.callbacks.onParamChange?.(sp.nodeId, 'active', 1.0);
        }
      }
      this.callbacks.onMorph3D?.(cx, cy, cz);
      this.callbacks.onParamChange?.(sp.nodeId, 'orb_x', cx);
      this.callbacks.onParamChange?.(sp.nodeId, 'orb_y', cy);
      this.callbacks.onParamChange?.(sp.nodeId, 'orb_z', cz);
      const readout = `X=${cx.toFixed(2)} Y=${cy.toFixed(2)} Z=${cz.toFixed(2)}`;
      this.callbacks.onStatusReadout?.(`MORPH GIMBAL ${readout}`);
      if (showFocusHud) {
        this.focusHud.showOnTarget(sp.hitMesh, this.camera, 'MORPH GIMBAL', readout, STUDIO_PALETTE_5[3].hex, true);
      }
    } else if (sp.typeId === 'AirRibbonTheremin') {
      if (mod) {
        mod.params.pos_x = cx;
        mod.params.height_y = cy;
        mod.params.pressure = pr;
        if (ant !== undefined) mod.params.antenna = ant;
      }
      this.callbacks.onParamChange?.(sp.nodeId, 'pos_x', cx);
      this.callbacks.onParamChange?.(sp.nodeId, 'height_y', cy);
      this.callbacks.onParamChange?.(sp.nodeId, 'pressure', pr);
      if (ant !== undefined) {
        this.callbacks.onParamChange?.(sp.nodeId, 'antenna', ant);
      }
      const readout = `X=${Math.round(cx * 100)}% Y=${Math.round(cy * 100)}%${ant !== undefined ? ` ANT=${Math.round(ant * 100)}%` : ''}`;
      this.callbacks.onStatusReadout?.(`RIBBON BRIDGE ${readout}`);
      if (showFocusHud) {
        this.focusHud.showOnTarget(sp.hitMesh, this.camera, 'RIBBON BRIDGE', readout, STUDIO_PALETTE_5[1].hex, true);
      }
    }
  }

  private tryBeginXrControllerSpatial(index: number, ctrl: THREE.Group): boolean {
    if (!this.currentScene || this.paintMode || this.activeCableOp || this.xrMovingModuleId || this.xrMovingRackId) {
      return false;
    }
    const candidates = this.builder.spatialInstruments.filter(
      (s) => s.typeId === 'SnapshotMorphOrb' || s.typeId === 'AirRibbonTheremin'
    );
    if (candidates.length === 0) return false;

    const ctrlPos = ctrl.getWorldPosition(this.tmpSpatialVec);

    // 1. Direct near-field proximity check (< 17cm from controller tip)
    let nearSp: SpatialInstrument3D | null = null;
    let nearDistSq = 0.17 * 0.17;
    for (const sp of candidates) {
      sp.root.getWorldPosition(this.tmpSpatialVec2);
      const dSq = this.tmpSpatialVec2.distanceToSquared(ctrlPos);
      if (dSq < nearDistSq) {
        nearDistSq = dSq;
        nearSp = sp;
      }
    }

    if (nearSp) {
      this.beginXrSpatialOp(index, nearSp, 'controller', true, ctrlPos);
      return true;
    }

    // 2. Ray intersection against generous spatial hit volumes
    const hits = this.raycaster.intersectObjects(
      candidates.map((s) => s.hitMesh),
      false
    );
    if (hits.length === 0) return false;
    const hit = hits[0]!;
    const nid = String(hit.object.userData.spatialNodeId ?? '');
    const sp = candidates.find((s) => s.nodeId === nid);
    if (!sp) return false;
    this.beginXrSpatialOp(index, sp, 'controller', false, ctrlPos, hit.point);
    return true;
  }

  private beginXrSpatialOp(
    index: number,
    sp: SpatialInstrument3D,
    source: 'controller' | 'hand',
    isNear: boolean,
    actorWorldPos: THREE.Vector3,
    initialHitPoint?: THREE.Vector3
  ): void {
    if (!this.currentScene) return;
    this.selectModuleById(sp.nodeId);
    this.history.beginTransaction(this.currentScene, `SPATIAL ${sp.nodeId}`);
    const mod = this.currentScene.modules.find((m) => m.id === sp.nodeId);
    const startOx = mod?.params.orb_x ?? 0.5;
    const startOy = mod?.params.orb_y ?? 0.5;
    const startOz = mod?.params.orb_z ?? 0.5;

    const rootWorld = sp.root.getWorldPosition(new THREE.Vector3());
    const plane = new THREE.Plane();
    if (sp.typeId === 'AirRibbonTheremin') {
      const normal = new THREE.Vector3(0, 0, 1).applyQuaternion(sp.root.getWorldQuaternion(this.tmpQuat)).normalize();
      plane.setFromNormalAndCoplanarPoint(normal, rootWorld);
    } else {
      const camDir = new THREE.Vector3();
      this.camera.getWorldDirection(camDir);
      plane.setFromNormalAndCoplanarPoint(camDir.negate(), rootWorld);
    }

    this.xrSpatialOps[index] = {
      sp,
      source,
      isNear,
      startCtrlWorld: actorWorldPos.clone(),
      startOx,
      startOy,
      startOz,
      plane
    };

    if (sp.typeId === 'AirRibbonTheremin') {
      const samplePt = (isNear ? actorWorldPos : (initialHitPoint ?? rootWorld)).clone();
      sp.root.worldToLocal(samplePt);
      const px = Math.max(0, Math.min(1, 0.5 + samplePt.x / 0.26));
      const hy = Math.max(0, Math.min(1, (samplePt.y + 0.04) / 0.18));
      const ant = Math.max(0, Math.min(1, 1.0 - Math.max(0, samplePt.y) / 0.24));
      this.applySpatialInstrumentValues(sp, px, hy, 0, 0.88, ant, true);
    } else {
      this.applySpatialInstrumentValues(sp, startOx, startOy, startOz, 1, undefined, true);
    }
  }

  private updateXrSpatialOp(index: number, ctrl: THREE.Group): void {
    const op = this.xrSpatialOps[index];
    if (!op || op.source !== 'controller' || !ctrl.visible) return;
    this.aimRayFromController(ctrl);
    const ctrlPos = ctrl.getWorldPosition(this.tmpSpatialVec);

    if (op.sp.typeId === 'SnapshotMorphOrb') {
      if (op.isNear) {
        const delta = this.tmpSpatialVec2.copy(ctrlPos).sub(op.startCtrlWorld);
        const invQ = op.sp.root.getWorldQuaternion(this.tmpQuat).invert();
        delta.applyQuaternion(invQ);
        const nx = op.startOx + delta.x / 0.16;
        const ny = op.startOy + delta.y / 0.16;
        const nz = op.startOz - delta.z / 0.16;
        this.applySpatialInstrumentValues(op.sp, nx, ny, nz, 1, undefined, true);
      } else {
        const hitPt = this.tmpSpatialVec2;
        let nx = op.startOx;
        let ny = op.startOy;
        if (this.raycaster.ray.intersectPlane(op.plane, hitPt)) {
          op.sp.root.worldToLocal(hitPt);
          nx = Math.max(0, Math.min(1, 0.5 + hitPt.x / 0.28));
          ny = Math.max(0, Math.min(1, 0.5 + hitPt.y / 0.28));
        }
        const push = ctrlPos.clone().sub(op.startCtrlWorld).dot(this.raycaster.ray.direction);
        const nz = op.startOz + push / 0.18;
        this.applySpatialInstrumentValues(op.sp, nx, ny, nz, 1, undefined, true);
      }
    } else if (op.sp.typeId === 'AirRibbonTheremin') {
      const samplePt = this.tmpSpatialVec2;
      if (op.isNear) {
        samplePt.copy(ctrlPos);
      } else if (!this.raycaster.ray.intersectPlane(op.plane, samplePt)) {
        return;
      }
      op.sp.root.worldToLocal(samplePt);
      const px = Math.max(0, Math.min(1, 0.5 + samplePt.x / 0.26));
      const hy = Math.max(0, Math.min(1, (samplePt.y + 0.04) / 0.18));
      const ant = Math.max(0, Math.min(1, 1.0 - Math.max(0, samplePt.y) / 0.24));
      this.applySpatialInstrumentValues(op.sp, px, hy, 0, 0.88, ant, true);
    }
  }

  private releaseXrSpatialOp(index: number): void {
    const op = this.xrSpatialOps[index];
    if (!op) return;
    this.xrSpatialOps[index] = null;
    if (op.sp.typeId === 'AirRibbonTheremin' && this.currentScene) {
      const mod = this.currentScene.modules.find((m) => m.id === op.sp.nodeId);
      if (mod) mod.params.pressure = 0.0;
      this.callbacks.onParamChange?.(op.sp.nodeId, 'pressure', 0.0);
    }
    if (this.currentScene && this.history.commitTransaction(this.currentScene)) {
      this.notifyHistory();
      this.callbacks.onSceneMutated?.();
    }
    this.focusHud.hide();
  }

  private releaseXrControl(index: number): void {
    if (!this.xrGestures[index]) return;
    this.xrGestures[index] = null;
    this.showXrControlGlow(index, null, false);
    if (this.xrControllerModes[index] === 'direct_pinch') {
      this.setXrControllerMode(index, 'ray');
    } else {
      this.xrControllerVisuals[index]?.setPinchVisible(false);
    }
    if (!this.xrGestures.some(Boolean)) this.finishXrControlHistory();
  }

  private clearXrControls(): void {
    this.releaseXrControl(0);
    this.releaseXrControl(1);
    this.showXrControlGlow(0, null, false);
    this.showXrControlGlow(1, null, false);
    this.xrMenuPress.fill(false);
    this.lastXrHoverControls[0] = null;
    this.lastXrHoverControls[1] = null;
    this.lastXrHoverRaycastMs = 0;
  }

  private applyXrControlValue(control: InteractiveControl3D, value: number): void {
    const mod = this.currentScene?.modules.find((m) => m.id === control.nodeId);
    if (!this.currentScene || !mod || value === control.value) return;
    if (!this.xrControlHistoryOpen) {
      this.history.beginTransaction(this.currentScene, 'XR CONTROLS');
      this.xrControlHistoryOpen = true;
    }
    control.value = value;
    control.updateVisual(value);
    mod.params[control.paramId] = value;
    this.callbacks.onParamChange?.(control.nodeId, control.paramId, value);
  }

  private updateXrControl(index: number, allowHoverRaycast = true): InteractiveControl3D | null {
    const ctrl = this.xrControllers[index]!;
    if (!this.xrGripInputSources[index] || !ctrl.visible) {
      this.releaseXrControl(index);
      this.showXrControlGlow(index, null, false);
      this.lastXrHoverControls[index] = null;
      return null;
    }
    const gesture = this.xrGestures[index];
    if (gesture) {
      this.aimRayFromController(ctrl);
      this.applyXrControlValue(gesture.control, gesture.sample(this.raycaster.ray, this.getXrControlRotation(index)));
      this.updateDirectPinchVisual(index, gesture.control);
      this.lastXrHoverControls[index] = gesture.control;
      return gesture.control;
    }
    if (!allowHoverRaycast) {
      return this.lastXrHoverControls[index] ?? null;
    }
    this.aimRayFromController(ctrl);
    const target = this.findXrControl(index)?.control;
    const available = target && !this.xrGestures.some((held) => held?.control === target) ? target : null;
    this.showXrControlGlow(index, available, false);
    this.lastXrHoverControls[index] = available;
    return available;
  }

  private resetHeldXrControl(index: number, source: XRInputSource | null | undefined): boolean {
    const gesture = this.xrGestures[index];
    if (!gesture) return false;
    const control = gesture.control;
    this.applyXrControlValue(control, control.defaultValue);
    gesture.rebaseValue();
    const actuator = (source?.gamepad as (Gamepad & {
      hapticActuators?: Array<{ pulse?: (v: number, d: number) => void }>
    }) | undefined)?.hapticActuators?.[0];
    actuator?.pulse?.(0.55, 28);
    return true;
  }

  private aimRayFromController(ctrl: THREE.Group): void {
    const idx = this.xrControllers.indexOf(ctrl);
    if (idx >= 0 && this.xrSmoothedValid[idx]) {
      this.tmpVecA.copy(this.xrSmoothedPos[idx]!);
      this.tmpVecB.set(0, 0, -1).applyQuaternion(this.xrSmoothedQuat[idx]!).normalize();
      this.raycaster.set(this.tmpVecA, this.tmpVecB);
      return;
    }
    ctrl.getWorldPosition(this.tmpVecA);
    this.tmpVecB.set(0, 0, -1).applyQuaternion(ctrl.getWorldQuaternion(this.tmpQuat)).normalize();
    this.raycaster.set(this.tmpVecA, this.tmpVecB);
  }

  private beginXrRightGrip(): boolean {
    if (!this.currentScene) return false;

    // 1. Grip on an existing plugged cable connector -> pull plug out to relocate or delete (Grip + X)
    if (!this.performLock && this.tryBeginPlugRelocateFromRay()) {
      return true;
    }

    // 2. Grip on a Hardware Palette card -> spawn in hand
    if (this.palette3D.isOpen) {
      const pHits = this.raycaster.intersectObjects(this.palette3D.cardMeshes, false);
      const spec = pHits[0] ? this.palette3D.getItemByObject(pHits[0].object) : null;
      if (spec && pHits[0]) {
        this.xrMoveDist = Math.max(0.35, Math.min(1.1, pHits[0].distance));
        if (spec.kind === 'rack') {
          const rack = this.spawnRackInFront();
          if (rack) {
            this.history.beginTransaction(this.currentScene, `MOVE RACK ${rack.id}`);
            this.xrMovingRackId = rack.id;
          }
        } else {
          const mod = this.spawnModuleAt(spec, pHits[0].point);
          if (mod) {
            this.history.beginTransaction(this.currentScene, `MOVE ${mod.id}`);
            this.detachModuleFromRack(mod.id);
            this.xrMovingModuleId = mod.id;
          }
        }
        return true;
      }
    }

    // 3. Grip on a Rack ear handle
    const rackHit = this.findRackHit(true);
    if (rackHit) {
      const rid = String(rackHit.object.userData.rackGrabId ?? '');
      if (rid) {
        this.history.beginTransaction(this.currentScene, `MOVE RACK ${rid}`);
        this.xrMovingRackId = rid;
        this.xrMoveDist = Math.max(0.3, Math.min(1.6, rackHit.distance));
        const rGroup = this.builder.movableRacks.get(rid)?.group;
        this.xrMoveSmoother.reset(rGroup?.position, rGroup?.quaternion);
        this.selectRackById(rid);
        this.callbacks.onStatusReadout?.(`MOVING RACK ${rid}`);
        return true;
      }
    }

    // 4. Grip on a placed Module / Speaker / Spatial Instrument
    const mHits = this.raycaster.intersectObjects(this.builder.moduleGrabMeshes, false);
    if (mHits.length > 0) {
      const mid = String(mHits[0]!.object.userData.moduleGrabId ?? '');
      if (mid) {
        this.history.beginTransaction(this.currentScene, `MOVE ${mid}`);
        this.detachModuleFromRack(mid);
        this.xrMovingModuleId = mid;
        this.xrMoveDist = Math.max(0.28, Math.min(1.5, mHits[0]!.distance));
        const mvRoot = this.builder.movableModules.get(mid)?.root;
        this.xrMoveSmoother.reset(mvRoot?.position, mvRoot?.quaternion);
        this.selectModuleById(mid);
        this.callbacks.onStatusReadout?.(`MOVING MODULE ${mid}`);
        return true;
      }
    }
    return false;
  }

  private tryBeginPlugRelocateFromRay(): boolean {
    if (!this.currentScene) return false;

    // Hit plugged connector directly
    const plugHits = this.raycaster.intersectObjects(this.cables3D.plugHitMeshes, false);
    let plugInfo = plugHits[0]?.object?.userData?.plugInfo as PlugHitInfo | undefined;

    // Or hit an occupied socket
    if (!plugInfo) {
      const jHits = this.raycaster.intersectObjects(
        this.builder.jacksList.map((j) => j.mesh),
        false
      );
      const jKey = String(jHits[0]?.object?.userData?.jackKey ?? '');
      if (jKey) {
        for (let ci = this.currentScene.cables.length - 1; ci >= 0; ci--) {
          const c = this.currentScene.cables[ci]!;
          if (`${c.toNode}.${c.toPort}` === jKey) {
            plugInfo = { cableId: c.id, end: 'to', jackKey: jKey };
            break;
          }
          if (`${c.fromNode}.${c.fromPort}` === jKey) {
            plugInfo = { cableId: c.id, end: 'from', jackKey: jKey };
            break;
          }
        }
      }
    }

    if (!plugInfo) return false;
    const cable = this.currentScene.cables.find((c) => c.id === plugInfo!.cableId);
    if (!cable) return false;

    const anchorKey =
      plugInfo.end === 'to'
        ? `${cable.fromNode}.${cable.fromPort}`
        : `${cable.toNode}.${cable.toPort}`;
    const anchorJack = this.builder.jackMap.get(anchorKey);
    if (!anchorJack) return false;

    this.activeCableOp = {
      mode: 'relocate_cable',
      anchorJack,
      clickToClickLatched: false,
      colorHex: cable.color,
      relocatingCable: cable,
      relocatingMovingEnd: plugInfo.end
    };
    this.dragMode = 'cable';
    this.cables3D.setSuppressedCableId(cable.id);
    this.setSelectedEntity({
      kind: 'cable',
      id: cable.id,
      label: `${cable.fromNode}.${cable.fromPort} -> ${cable.toNode}.${cable.toPort}`
    });
    this.refreshCandidateSocketGlows(null);
    this.updateCableGhostFromRay();
    this.callbacks.onStatusReadout?.(`HOLDING CABLE ${cable.id} (DROP ON GLOWING SOCKET · X/DEL TO REMOVE)`);
    return true;
  }

  private findTargetJackFromRay(targetDir: 'input' | 'output'): JackWorldBinding | null {
    const candidates = targetDir === 'input' ? this.cachedInputJacks : this.cachedOutputJacks;
    const candidateMeshes = targetDir === 'input' ? this.cachedInputJackMeshes : this.cachedOutputJackMeshes;
    const hits = this.raycaster.intersectObjects(candidateMeshes, false);
    if (hits.length > 0) {
      const key = String(hits[0]!.object.userData.jackKey ?? '');
      const exact = this.builder.jackMap.get(key);
      if (exact && exact.direction === targetDir) return exact;
    }

    // 26mm magnetic proximity snap cone around ray for effortless XR/desktop socket targeting
    let best: JackWorldBinding | null = null;
    let bestDistSq = 0.026 * 0.026;
    for (let i = 0; i < candidates.length; i++) {
      const cand = candidates[i]!;
      cand.getWorldTransform(this.tmpJackPos, this.tmpJackNorm);
      this.raycaster.ray.closestPointToPoint(this.tmpJackPos, this.tmpJackClosest);
      const dSq = this.tmpJackClosest.distanceToSquared(this.tmpJackPos);
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        best = cand;
      }
    }
    return best;
  }

  private refreshCandidateSocketGlows(snappedTarget: JackWorldBinding | null): void {
    const hlKey = !this.activeCableOp || !this.currentScene
      ? 'off'
      : `${this.activeCableOp.anchorJack.nodeId}.${this.activeCableOp.anchorJack.portId}|${snappedTarget?.nodeId ?? ''}.${snappedTarget?.portId ?? ''}|${this.activeCableOp.relocatingCable?.id ?? ''}`;
    if (hlKey === this.lastCandidateHighlightKey) return;
    this.lastCandidateHighlightKey = hlKey;

    this.builder.beginJackHighlightBatch();
    try {
      if (!this.activeCableOp || !this.currentScene) {
        for (const j of this.builder.jacksList) j.setCandidateHighlight('off');
        return;
      }
      const targetDir = this.activeCableOp.anchorJack.direction === 'output' ? 'input' : 'output';
      const skipId = this.activeCableOp.relocatingCable?.id;

      for (const j of this.builder.jacksList) {
        if (j.direction !== targetDir || j === this.activeCableOp.anchorJack) {
          j.setCandidateHighlight('off');
          continue;
        }
        if (j === snappedTarget) {
          j.setCandidateHighlight('snapped');
          continue;
        }
        if (targetDir === 'input') {
          const occupied = this.currentScene.cables.some(
            (c) => c.id !== skipId && c.toNode === j.nodeId && c.toPort === j.portId
          );
          j.setCandidateHighlight(occupied ? 'replace' : 'available');
        } else {
          j.setCandidateHighlight('available');
        }
      }
    } finally {
      this.builder.endJackHighlightBatch();
    }
  }

  private updateCableGhostFromRay(): void {
    if (!this.activeCableOp) return;
    this.activeCableOp.anchorJack.getWorldTransform(this.tmpCableP0, this.tmpCableN0);

    const targetDir = this.activeCableOp.anchorJack.direction === 'output' ? 'input' : 'output';
    const snapped = this.findTargetJackFromRay(targetDir);
    this.refreshCandidateSocketGlows(snapped);

    if (snapped) {
      snapped.getWorldTransform(this.tmpCableP1, this.tmpCableN1);
      this.cables3D.updateGhostCable(this.tmpCableP0, this.tmpCableN0, this.tmpCableP1, this.tmpCableN1, this.activeCableOp.colorHex);
    } else {
      const camPos = this.camera.getWorldPosition(this.tmpCamPos);
      const dist = Math.max(0.25, Math.min(1.4, this.tmpCableP0.distanceTo(camPos)));
      this.raycaster.ray.at(dist, this.tmpCableEnd);
      this.cables3D.updateGhostCable(this.tmpCableP0, this.tmpCableN0, this.tmpCableEnd, null, this.activeCableOp.colorHex);
    }
  }

  private cancelActiveCableOp(): void {
    if (!this.activeCableOp) return;
    this.activeCableOp = null;
    this.cables3D.setSuppressedCableId(null);
    this.cables3D.updateGhostCable(null, null, null);
    this.refreshCandidateSocketGlows(null);
    if (this.dragMode === 'cable') this.dragMode = null;
  }

  private deleteHeldCable(): boolean {
    if (!this.currentScene || this.activeCableOp?.mode !== 'relocate_cable' || !this.activeCableOp.relocatingCable) {
      return false;
    }
    const targetCable = this.activeCableOp.relocatingCable;
    this.cancelActiveCableOp();
    this.deleteCableById(targetCable.id);
    return true;
  }

  private commitCableConnection(jackA: JackWorldBinding, jackB: JackWorldBinding, colorHex: string, replacingRelocated?: MxrCable): void {
    if (!this.currentScene || jackA.direction === jackB.direction) return;
    const outJack = jackA.direction === 'output' ? jackA : jackB;
    const inJack = jackA.direction === 'input' ? jackA : jackB;

    // Prevent exact duplicate wire between identical (out, in)
    const duplicate = this.currentScene.cables.find(
      (c) =>
        c.id !== replacingRelocated?.id &&
        c.fromNode === outJack.nodeId &&
        c.fromPort === outJack.portId &&
        c.toNode === inJack.nodeId &&
        c.toPort === inJack.portId
    );
    if (duplicate && !replacingRelocated) {
      this.callbacks.onStatusReadout?.('CABLE ALREADY CONNECTED');
      return;
    }

    const removedIds: string[] = [];
    let createdCable: MxrCable | null = null;

    this.history.recordMutation(
      this.currentScene,
      `PATCH ${outJack.nodeId}.${outJack.portId} -> ${inJack.nodeId}.${inJack.portId}`,
      () => {
        if (replacingRelocated) {
          this.currentScene!.cables = this.currentScene!.cables.filter((c) => c.id !== replacingRelocated.id);
          removedIds.push(replacingRelocated.id);
        }
        // Per user rule A1: INPUT port holds at most 1 cable (auto-replace existing IN cable)
        const priorIn = this.currentScene!.cables.filter(
          (c) => c.toNode === inJack.nodeId && c.toPort === inJack.portId
        );
        for (const old of priorIn) {
          removedIds.push(old.id);
        }
        if (priorIn.length > 0) {
          this.currentScene!.cables = this.currentScene!.cables.filter(
            (c) => !(c.toNode === inJack.nodeId && c.toPort === inJack.portId)
          );
        }

        createdCable = {
          id: `c_${Date.now().toString(36)}_${Math.floor(Math.random() * 99)}`,
          fromNode: outJack.nodeId,
          fromPort: outJack.portId,
          toNode: inJack.nodeId,
          toPort: inJack.portId,
          polyChannels: 1,
          color: colorHex
        };
        this.currentScene!.cables.push(createdCable);
      }
    );

    for (const rid of removedIds) {
      this.callbacks.onCableDisconnect?.(rid);
    }
    if (createdCable) {
      this.callbacks.onCableConnect?.(createdCable);
      const c: MxrCable = createdCable;
      this.setSelectedEntity({
        kind: 'cable',
        id: c.id,
        label: `${c.fromNode}.${c.fromPort} -> ${c.toNode}.${c.toPort}`
      });
    }
    this.cables3D.setSuppressedCableId(null);
    this.cables3D.syncCables(this.currentScene.cables, this.builder.jackMap, true);
    this.notifyHistory();
    this.callbacks.onSceneMutated?.();
    this.callbacks.onStatusReadout?.(
      `PATCHED ${outJack.nodeId}.${outJack.portId} -> ${inJack.nodeId}.${inJack.portId}`
    );
  }

  private finishCableOpRelease(isRelocateDrop: boolean): void {
    if (!this.activeCableOp) return;
    const op = this.activeCableOp;
    const targetDir = op.anchorJack.direction === 'output' ? 'input' : 'output';
    const target = this.findTargetJackFromRay(targetDir);

    if (op.mode === 'relocate_cable') {
      if (target && target !== op.anchorJack && op.relocatingCable) {
        this.commitCableConnection(op.anchorJack, target, op.colorHex, op.relocatingCable);
      } else {
        // Per user rule A3: releasing a gripped plug in empty air safely snaps back to original socket
        this.callbacks.onStatusReadout?.('CABLE RETURNED TO ORIGINAL SOCKET');
      }
      this.cancelActiveCableOp();
      return;
    }

    if (target && target !== op.anchorJack) {
      this.commitCableConnection(op.anchorJack, target, op.colorHex);
      this.cancelActiveCableOp();
      return;
    }

    if (!isRelocateDrop) {
      this.cancelActiveCableOp();
    }
  }

  deleteCableById(cableId: string): void {
    if (!this.currentScene) return;
    const exists = this.currentScene.cables.some((c) => c.id === cableId);
    if (!exists) return;

    this.history.recordMutation(this.currentScene, `REMOVE CABLE ${cableId}`, () => {
      this.currentScene!.cables = this.currentScene!.cables.filter((c) => c.id !== cableId);
    });
    this.cables3D.syncCables(this.currentScene.cables, this.builder.jackMap);
    this.callbacks.onCableDisconnect?.(cableId);
    if (this.selectedEntity?.id === cableId) this.setSelectedEntity(null);
    this.notifyHistory();
    this.callbacks.onSceneMutated?.();
    this.callbacks.onStatusReadout?.(`DISCONNECTED CABLE ${cableId}`);
  }

  private selectModuleById(nodeId: string): void {
    const mod = this.currentScene?.modules.find((m) => m.id === nodeId);
    if (!mod) return;
    const desc = getModuleDescriptor(mod.typeId);
    this.setSelectedEntity({
      kind: 'module',
      id: mod.id,
      label: mod.title ?? desc?.title ?? mod.id,
      moduleTypeId: mod.typeId
    });
  }

  private selectRackById(rackId: string): void {
    const rack = this.currentScene?.racks?.find((r) => r.id === rackId);
    if (!rack) return;
    this.setSelectedEntity({
      kind: 'rack',
      id: rack.id,
      label: rack.title
    });
  }

  private findRackHit(handlesOnly = false): THREE.Intersection | undefined {
    const targets = handlesOnly ? this.builder.rackGrabMeshes : this.builder.rackFocusMeshes;
    const hit = this.raycaster.intersectObjects(targets, false)[0];
    if (!hit) return undefined;
    const panel = this.raycaster.intersectObjects(this.builder.rackModuleFaceMeshes, false)[0];
    return panel && panel.distance < hit.distance ? undefined : hit;
  }

  private resolveHoveredEntityFromRay(): SelectedStageEntity | null {
    if (!this.currentScene) return null;

    const plugHits = this.raycaster.intersectObjects(this.cables3D.plugHitMeshes, false);
    const cid = (plugHits[0]?.object?.userData?.cableId as string | undefined) ??
      (this.raycaster.intersectObjects(this.cables3D.group.children, true)[0]?.object?.userData?.cableId as string | undefined);
    if (cid) {
      const c = this.currentScene.cables.find((x) => x.id === cid);
      if (c) return { kind: 'cable', id: c.id, label: `${c.fromNode}.${c.fromPort} -> ${c.toNode}.${c.toPort}` };
    }

    const ctrlHits = this.raycaster.intersectObjects(this.builder.controlHitMeshes, false);
    if (ctrlHits.length > 0) {
      const ctrl = this.builder.controlsByKey.get(String(ctrlHits[0]!.object.userData.controlKey ?? ''));
      if (ctrl) {
        const mod = this.currentScene.modules.find((m) => m.id === ctrl.nodeId);
        if (mod) return { kind: 'module', id: mod.id, label: mod.title ?? getModuleDescriptor(mod.typeId)?.title ?? mod.id, moduleTypeId: mod.typeId };
      }
    }

    const mHits = this.raycaster.intersectObjects(this.builder.moduleGrabMeshes, false);
    if (mHits.length > 0) {
      const mid = String(mHits[0]!.object.userData.moduleGrabId ?? '');
      const mod = this.currentScene.modules.find((m) => m.id === mid);
      if (mod) return { kind: 'module', id: mod.id, label: mod.title ?? getModuleDescriptor(mod.typeId)?.title ?? mod.id, moduleTypeId: mod.typeId };
    }

    const rackHit = this.findRackHit();
    const rackId = rackHit?.object.userData.rackFocusId ?? rackHit?.object.userData.rackGrabId;
    const rack = this.currentScene.racks?.find((r) => r.id === rackId);
    if (rack) return { kind: 'rack', id: rack.id, label: rack.title };

    return null;
  }

  triggerPanic(): void {
    if (!this.currentScene) return;
    this.cancelActiveCableOp();
    this.clearTelemetry();
    this.callbacks.onRequestPanic?.(this.currentScene);
    this.callbacks.onStatusReadout?.('PANIC: ALL SIGNALS & BUFFERS RESET');
  }

  createNewEmptyScene(): void {
    if (!this.currentScene) return;
    this.cancelActiveCableOp();
    const empty = createEmptyStageScene();
    this.history.recordMutation(this.currentScene, 'NEW EMPTY SCENE', () => {
      Object.assign(this.currentScene!, empty);
    });
    this.focusedRackId = null;
    this.setSelectedEntity(null);
    this.loadScene(this.currentScene, false);
    this.callbacks.onSceneRestored?.(this.currentScene);
    this.notifyHistory();
    this.callbacks.onSceneMutated?.();
    this.callbacks.onStatusReadout?.('NEW EMPTY SCENE READY');
  }

  toggleContextMenu(explicitEntity?: SelectedStageEntity): boolean {
    if (this.keyboard3D.isOpen) {
      this.keyboard3D.close();
    }
    if (this.contextMenu3D.isOpen && !explicitEntity) {
      this.contextMenu3D.close();
      this.syncTargetRackUI();
      return false;
    }
    if (this.systemMenu3D.isOpen && !explicitEntity) {
      this.systemMenu3D.close();
      return false;
    }

    const target = explicitEntity ?? this.resolveHoveredEntityFromRay();
    if (!target) {
      // No hovered/targeted object -> open Stage System Menu (Save, Load, New Empty, Panic, Share/Broadcast)
      this.contextMenu3D.close();
      this.systemMenu3D.openMain();
      this.positionSystemMenu();
      this.callbacks.onStatusReadout?.('STAGE SYSTEM MENU OPEN');
      return true;
    }

    this.systemMenu3D.close();
    this.setSelectedEntity(target);
    this.contextMenu3D.openFor(target);
    this.positionOverlayBillboard(this.contextMenu3D.group, 0.0, 0.02, -0.62);
    this.callbacks.onStatusReadout?.(`MENU: ${target.label}`);
    return true;
  }

  private positionDesktopPalette(): void {
    const distance = 0.72;
    const halfViewY = Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2) * distance;
    const halfView = halfViewY * this.camera.aspect;
    const edge = Math.max(0.008, halfView - 0.014);
    const halfWidth = PALETTE_WIDTH / 2;
    const scale = Math.min(1, edge / halfWidth);
    this.palette3D.group.scale.setScalar(scale);
    // Lift upward so the bottom hover-description card never clips off the bottom edge of the viewport
    const yOffset = Math.min(0.11, halfViewY * 0.28);
    this.positionOverlayBillboard(this.palette3D.group, Math.max(-0.28, -edge + halfWidth * scale), yOffset, -distance);
  }

  private positionSystemMenu(): void {
    if (this.renderer.xr.isPresenting) {
      this.positionOverlayBillboard(this.systemMenu3D.group, 0, 0.02, -0.64);
    } else {
      this.positionOverlayBillboard(this.systemMenu3D.group, 0, 0.055, -0.86);
    }
  }

  private positionOverlayBillboard(group: THREE.Group, ox: number, oy: number, oz: number): void {
    if (this.renderer.xr.isPresenting) {
      const xrCam = this.renderer.xr.getCamera();
      // In WebXR, WebXRManager writes world poses directly into xrCam.matrixWorld and sub-cameras.
      // Do NOT call xrCam.updateMatrixWorld(true), which would overwrite it with unparented local pose.
      const subCams = (xrCam as THREE.ArrayCamera).cameras;
      if (subCams && subCams.length >= 2) {
        this.tmpVecA.setFromMatrixPosition(subCams[0]!.matrixWorld);
        this.tmpVecB.setFromMatrixPosition(subCams[1]!.matrixWorld);
        this.tmpCamPos.addVectors(this.tmpVecA, this.tmpVecB).multiplyScalar(0.5);
      } else {
        this.tmpCamPos.setFromMatrixPosition(xrCam.matrixWorld);
      }
      this.tmpQuat.setFromRotationMatrix(xrCam.matrixWorld);
      this.tmpCamFwd.set(0, 0, -1).applyQuaternion(this.tmpQuat);
      const horizLen = Math.hypot(this.tmpCamFwd.x, this.tmpCamFwd.z);
      const yaw = Math.atan2(-this.tmpCamFwd.x, -this.tmpCamFwd.z);
      const pitch = Math.max(-0.45, Math.min(0.45, Math.atan2(this.tmpCamFwd.y, Math.max(1e-4, horizLen))));
      this.tmpEuler.set(pitch, yaw, 0, 'YXZ');
      this.tmpQuat.setFromEuler(this.tmpEuler);

      this.tmpVecC.set(ox, oy, oz).applyQuaternion(this.tmpQuat).add(this.tmpCamPos);
      group.position.copy(this.tmpVecC);
      group.quaternion.copy(this.tmpQuat);
      return;
    }
    this.camera.updateMatrixWorld(true);
    this.tmpVecC.set(ox, oy, oz).applyMatrix4(this.camera.matrixWorld);
    group.position.copy(this.tmpVecC);
    this.camera.getWorldQuaternion(this.tmpQuat);
    group.quaternion.copy(this.tmpQuat);
  }

  openSampleBrowserFor(nodeId: string): void {
    if (!this.currentScene) return;
    const mod = this.currentScene.modules.find((m) => m.id === nodeId && m.typeId === 'OneshotSampler');
    if (!mod) return;
    this.contextMenu3D.close();
    this.systemMenu3D.close();
    this.keyboard3D.close();
    this.sampleHoverCard = null;
    this.sampleAuditionedId = null;
    this.sampleBrowser3D.openFor(nodeId, mod.sampleSource ?? null);
    this.positionOverlayBillboard(
      this.sampleBrowser3D.group,
      0,
      0.02,
      this.renderer.xr.isPresenting ? -0.66 : -0.76
    );
    this.callbacks.onOpenSampleBrowser?.(nodeId);
    this.callbacks.onStatusReadout?.(`SAMPLE BROWSER: ${nodeId.toUpperCase()}`);
  }

  private closeSampleBrowser(): void {
    if (!this.sampleBrowser3D.isOpen) return;
    this.sampleBrowser3D.close();
    this.sampleHoverCard = null;
    this.sampleAuditionedId = null;
    this.callbacks.onCloseSampleBrowser?.();
  }

  private executeContextMenuAction(action: ContextMenuAction): void {
    const target = this.contextMenu3D.currentTarget;
    this.contextMenu3D.close();
    if (!target || !this.currentScene || action === 'close') return;

    if (action === 'load_sample') {
      this.openSampleBrowserFor(target.id);
      return;
    }

    if (action === 'widen_rack' || action === 'shrink_rack') {
      if (target.kind !== 'rack') return;
      const rack = this.currentScene.racks?.find((r) => r.id === target.id);
      if (!rack) return;
      const deltaHp = action === 'widen_rack' ? 24 : -24;
      let minHp = 60;
      const mounted = this.currentScene.modules.filter((m) => m.rackId === rack.id);
      for (const m of mounted) {
        const w = getModuleWidthM(m.typeId, this.customManifests.get(m.typeId)?.hpWidth);
        const edge = Math.abs(m.slotX ?? 0) + w * 0.5;
        minHp = Math.max(minHp, Math.ceil((edge * 2) / HP_WIDTH_M + 2));
      }
      const nextHp = Math.max(minHp, Math.min(240, rack.hpWidth + deltaHp));
      if (nextHp === rack.hpWidth) {
        this.callbacks.onStatusReadout?.(
          action === 'widen_rack'
            ? `RACK AT MAX WIDTH (${rack.hpWidth}HP)`
            : `RACK AT MIN FIT WIDTH (${rack.hpWidth}HP)`
        );
        return;
      }
      this.history.recordMutation(this.currentScene, `RESIZE RACK ${rack.id} -> ${nextHp}HP`, () => {
        rack.hpWidth = nextHp;
      });
      this.loadScene(this.currentScene, false);
      this.selectRackById(rack.id);
      this.notifyHistory();
      this.callbacks.onSceneMutated?.();
      this.callbacks.onStatusReadout?.(`RACK ${rack.title}: ${nextHp}HP`);
      return;
    }

    if (action === 'rename') {
      if (target.kind === 'cable') return;
      this.positionOverlayBillboard(this.keyboard3D.group, 0.0, -0.02, -0.64);
      this.keyboard3D.open(
        `RENAME ${target.kind.toUpperCase()} (${target.id})`,
        target.label,
        (newName) => {
          if (!this.currentScene) return;
          this.history.recordMutation(this.currentScene, `RENAME ${target.id} -> ${newName}`, () => {
            if (target.kind === 'rack') {
              const rack = this.currentScene!.racks?.find((r) => r.id === target.id);
              if (rack) rack.title = newName;
            } else if (target.kind === 'module') {
              const mod = this.currentScene!.modules.find((m) => m.id === target.id);
              if (mod) mod.title = newName;
            }
          });
          this.loadScene(this.currentScene, false);
          this.setSelectedEntity({ ...target, label: newName });
          this.notifyHistory();
          this.callbacks.onSceneMutated?.();
          this.callbacks.onStatusReadout?.(`RENAMED TO "${newName}"`);
        }
      );
      return;
    }

    if (action === 'duplicate') {
      if (target.kind === 'module') {
        const src = this.currentScene.modules.find((m) => m.id === target.id);
        if (!src) return;
        const newId = `${src.typeId.slice(0, 4).toLowerCase()}_${Date.now().toString(36).slice(-3)}`;
        const cloned: MxrModuleNode = JSON.parse(JSON.stringify(src)) as MxrModuleNode;
        cloned.id = newId;
        delete cloned.seqSerialNextId;
        delete cloned.seqParallelSyncId;
        const desiredPos: [number, number, number] = [src.position[0] + 0.18, src.position[1], src.position[2]];
        if (cloned.rackId && typeof cloned.slotX === 'number') {
          cloned.slotX += 0.16;
        }
        this.history.recordMutation(this.currentScene, `DUPLICATE ${src.id}`, () => {
          const snap = solveMagneticModulePlacement(
            this.currentScene!,
            cloned,
            desiredPos,
            cloned.rotation ?? [0, 0, 0]
          );
          cloned.rackId = snap.rackId;
          cloned.slotX = snap.slotX;
          cloned.position = snap.worldPosition;
          cloned.rotation = snap.worldRotation;
          this.currentScene!.modules.push(cloned);
        });
        this.callbacks.onModuleSpawned?.(newId, cloned.typeId);
        this.loadScene(this.currentScene, false);
        this.selectModuleById(newId);
        this.notifyHistory();
        this.callbacks.onSceneMutated?.();
        this.callbacks.onStatusReadout?.(`DUPLICATED MODULE -> ${newId}`);
      } else if (target.kind === 'rack') {
        const srcRack = this.currentScene.racks?.find((r) => r.id === target.id);
        if (!srcRack) return;
        const newRackId = `rack_${Date.now().toString(36).slice(-3)}`;
        const spawnedMods: Array<{ id: string; typeId: string }> = [];
        const parallelLinks: Array<{ fromNode: string; toNode: string }> = [];
        const stackedPose = computeStackedRackPoseAbove(this.currentScene, srcRack);
        this.history.recordMutation(this.currentScene, `DUPLICATE RACK ${srcRack.id}`, () => {
          const clonedRack: MxrRack = {
            id: newRackId,
            title: `${srcRack.title} COPY`,
            hpWidth: srcRack.hpWidth,
            position: stackedPose.position,
            rotation: stackedPose.rotation
          };
          this.currentScene!.racks = [...(this.currentScene!.racks ?? []), clonedRack];
          const childMods = this.currentScene!.modules.filter((m) => m.rackId === srcRack.id);
          for (const cm of childMods) {
            const copyMod = JSON.parse(JSON.stringify(cm)) as MxrModuleNode;
            copyMod.id = `${cm.typeId.slice(0, 4).toLowerCase()}_${Math.floor(Math.random() * 900 + 100)}`;
            copyMod.rackId = newRackId;
            delete copyMod.seqSerialNextId;
            delete copyMod.seqParallelSyncId;
            if (cm.typeId === 'MatrixSeq16x4') {
              copyMod.seqParallelSyncId = cm.id;
              parallelLinks.push({ fromNode: cm.id, toNode: copyMod.id });
            }
            this.currentScene!.modules.push(copyMod);
            spawnedMods.push({ id: copyMod.id, typeId: copyMod.typeId });
          }
          propagateRackTransformToModules(this.currentScene!, clonedRack);
        });
        for (const sm of spawnedMods) this.callbacks.onModuleSpawned?.(sm.id, sm.typeId);
        for (const pl of parallelLinks) this.callbacks.onSeqLinkChange?.(pl.fromNode, pl.toNode, 2);
        this.loadScene(this.currentScene, false);
        this.selectRackById(newRackId);
        this.notifyHistory();
        this.callbacks.onSceneMutated?.();
        this.callbacks.onStatusReadout?.(
          parallelLinks.length > 0
            ? `STACKED RACK COPY + PARALLEL SYNC (${parallelLinks.length} SEQ)`
            : `STACKED RACK COPY ABOVE ${srcRack.title}`
        );
      }
      return;
    }

    if (action === 'delete') {
      if (target.kind === 'cable') {
        this.deleteCableById(target.id);
        return;
      }
      if (target.kind === 'module') {
        const removedCables: string[] = [];
        this.history.recordMutation(this.currentScene, `DELETE ${target.id}`, () => {
          for (const c of this.currentScene!.cables) {
            if (c.fromNode === target.id || c.toNode === target.id) removedCables.push(c.id);
          }
          this.currentScene!.cables = this.currentScene!.cables.filter(
            (c) => c.fromNode !== target.id && c.toNode !== target.id
          );
          this.currentScene!.modules = this.currentScene!.modules.filter((m) => m.id !== target.id);
        });
        for (const cid of removedCables) this.callbacks.onCableDisconnect?.(cid);
        this.callbacks.onModuleRemoved?.(target.id);
        this.setSelectedEntity(null);
        this.loadScene(this.currentScene, false);
        this.notifyHistory();
        this.callbacks.onSceneMutated?.();
        this.callbacks.onStatusReadout?.(`DELETED MODULE ${target.id}`);
        return;
      }
      if (target.kind === 'rack') {
        const removedMods: string[] = [];
        const removedCables: string[] = [];
        this.history.recordMutation(this.currentScene, `DELETE RACK ${target.id}`, () => {
          for (const m of this.currentScene!.modules) {
            if (m.rackId === target.id) removedMods.push(m.id);
          }
          const modSet = new Set(removedMods);
          for (const c of this.currentScene!.cables) {
            if (modSet.has(c.fromNode) || modSet.has(c.toNode)) removedCables.push(c.id);
          }
          this.currentScene!.cables = this.currentScene!.cables.filter(
            (c) => !modSet.has(c.fromNode) && !modSet.has(c.toNode)
          );
          this.currentScene!.modules = this.currentScene!.modules.filter((m) => !modSet.has(m.id));
          this.currentScene!.racks = (this.currentScene!.racks ?? []).filter((r) => r.id !== target.id);
        });
        for (const cid of removedCables) this.callbacks.onCableDisconnect?.(cid);
        for (const mid of removedMods) this.callbacks.onModuleRemoved?.(mid);
        this.focusedRackId = null;
        this.setSelectedEntity(null);
        this.loadScene(this.currentScene, false);
        this.notifyHistory();
        this.callbacks.onSceneMutated?.();
        this.callbacks.onStatusReadout?.(`DELETED RACK ${target.id}`);
      }
    }
    this.syncTargetRackUI();
  }

  togglePalette(open?: boolean): boolean {
    const next = this.palette3D.toggle(open);
    if (next) {
      this.xrPaletteSmoother.reset();
      if (!this.renderer.xr.isPresenting) {
        this.positionDesktopPalette();
      }
    }
    return next;
  }

  toggleMoveRotationLock(locked?: boolean): boolean {
    this.moveRotationLock = locked ?? !this.moveRotationLock;
    this.systemMenu3D.setMoveRotationLock(this.moveRotationLock);
    this.callbacks.onStatusReadout?.(
      this.moveRotationLock ? 'MOVE ORIENTATION: ROTATION LOCKED' : 'MOVE ORIENTATION: RAY NORMAL'
    );
    return this.moveRotationLock;
  }

  cycleCableVisibility(): CableVisibilityMode {
    const mode = this.cables3D.cycleVisibilityMode();
    this.systemMenu3D.setCableMode(mode);
    const label =
      mode === 'solid'
        ? 'CABLES: SOLID'
        : mode === 'ghost'
          ? 'CABLES: TRANSLUCENT (14%)'
          : 'CABLES: PLUGS ONLY';
    this.callbacks.onCableVisibilityChange?.(mode);
    this.callbacks.onStatusReadout?.(label);
    return mode;
  }

  cyclePaintSwatch(delta = 1): string {
    const curIdx = STUDIO_PALETTE_5.findIndex((s) => s.hex === this.activeSwatchHex);
    const baseIdx = curIdx >= 0 ? curIdx : 0;
    const nextIdx = ((baseIdx + delta) % STUDIO_PALETTE_5.length + STUDIO_PALETTE_5.length) % STUDIO_PALETTE_5.length;
    const next = STUDIO_PALETTE_5[nextIdx]!;
    this.activeSwatchHex = next.hex;
    const rightIdx = this.getHandedControllerIndex('right');
    this.xrControllerVisuals[rightIdx]?.setColor(next.hex);
    this.swatchPopout3D.show(next.hex, this.lastTickSec);
    if (this.activeCableOp) {
      this.activeCableOp.colorHex = next.hex;
      this.updateCableGhostFromRay();
    }
    this.callbacks.onStatusReadout?.(`PAINT SWATCH: ${next.label} (${next.hex})`);
    return next.hex;
  }

  spawnRackInFront(): MxrRack | null {
    if (!this.currentScene) return null;
    const id = `rack_${Date.now().toString(36).slice(-3)}`;
    const activeRack = this.getActiveTargetRack();
    let spawnPos: [number, number, number];
    let spawnRot: [number, number, number];
    let hpWidth = 120;

    if (activeRack) {
      const stacked = computeStackedRackPoseAbove(this.currentScene, activeRack);
      spawnPos = stacked.position;
      spawnRot = stacked.rotation;
      hpWidth = activeRack.hpWidth;
    } else {
      this.camera.getWorldDirection(this.tmpCamFwd);
      const camPos = this.camera.getWorldPosition(this.tmpCamPos);
      spawnPos = [
        camPos.x + this.tmpCamFwd.x * 0.72,
        Math.max(1.08, camPos.y - 0.14),
        camPos.z + this.tmpCamFwd.z * 0.72
      ];
      spawnRot = [-0.22, this.locomotion.yaw, 0];
    }

    const rack: MxrRack = {
      id,
      title: `AUX RACK ${((this.currentScene.racks?.length ?? 0) + 1)}`,
      hpWidth,
      position: spawnPos,
      rotation: spawnRot
    };
    this.history.recordMutation(this.currentScene, `ADD RACK ${id}`, () => {
      this.currentScene!.racks = [...(this.currentScene!.racks ?? []), rack];
    });
    this.loadScene(this.currentScene, false);
    this.selectRackById(id);
    this.notifyHistory();
    this.callbacks.onSceneMutated?.();
    this.callbacks.onStatusReadout?.(
      activeRack
        ? `STACKED ${hpWidth}HP RACK ABOVE ${activeRack.title}`
        : `SPAWNED MOVABLE 7U RACK (${id})`
    );
    return rack;
  }

  private handlePaletteCardSingleClick(spec: PaletteItemSpec): void {
    const targetRack = this.getActiveTargetRack();
    if (this.contextMenu3D.isOpen) {
      this.contextMenu3D.close();
    }

    if (spec.kind === 'rack') {
      this.spawnRackInFront();
      return;
    }

    if (!this.currentScene) return;
    const desc = getModuleDescriptor(spec.typeId);
    if (!desc) return;

    const id = `${desc.typeId.slice(0, 4).toLowerCase()}_${Date.now().toString(36).slice(-3)}`;
    const params: Record<string, number> = {};
    for (const p of desc.params) params[p.id] = p.defaultNorm;

    const mod: MxrModuleNode = {
      id,
      typeId: desc.typeId,
      panelFinish: desc.panelFinish,
      accentColor: spec.accentHex || this.activeSwatchHex,
      rackId: null,
      position: [0, 1.32, -0.35],
      rotation: [0, 0, 0],
      params
    };

    const isRackable = !desc.isSpatial && desc.hp > 0 && desc.typeId !== 'MonitorSpeaker3D';
    let mountedOnRack: MxrRack | null = null;
    let rackWasFull = false;

    if (targetRack && isRackable) {
      const slot = findNextOpenSlotOnRack(this.currentScene, targetRack, mod);
      if (slot) {
        let seqLinkToApply: { fromNode: string; toNode: string; mode: 0 | 1 | 2 } | undefined;
        this.history.recordMutation(this.currentScene, `ADD ${desc.title} -> ${targetRack.title}`, () => {
          mod.rackId = targetRack.id;
          mod.slotX = slot.slotX;
          mod.position = slot.worldPosition;
          mod.rotation = slot.worldRotation;
          this.currentScene!.modules.push(mod);
          if (slot.seqLink) {
            seqLinkToApply = slot.seqLink;
            if (slot.seqLink.mode === 1) {
              const f = this.currentScene!.modules.find((m) => m.id === slot.seqLink!.fromNode);
              if (f) f.seqSerialNextId = slot.seqLink.toNode;
            } else if (slot.seqLink.mode === 2) {
              mod.seqParallelSyncId = slot.seqLink.fromNode;
            }
          }
        });
        mountedOnRack = targetRack;
        this.callbacks.onModuleSpawned?.(id, desc.typeId);
        if (seqLinkToApply) {
          this.callbacks.onSeqLinkChange?.(seqLinkToApply.fromNode, seqLinkToApply.toNode, seqLinkToApply.mode);
        }
        this.loadScene(this.currentScene, false);
        this.focusedRackId = targetRack.id;
        this.selectRackById(targetRack.id);
        this.notifyHistory();
        this.callbacks.onSceneMutated?.();
        this.callbacks.onStatusReadout?.(`ADDED ${desc.title} TO ${targetRack.title}`);
        return;
      }
      rackWasFull = true;
    }

    if (!mountedOnRack) {
      this.camera.getWorldDirection(this.tmpCamFwd);
      const camPos = this.camera.getWorldPosition(this.tmpCamPos);
      const freePt = new THREE.Vector3(
        camPos.x + this.tmpCamFwd.x * 0.68,
        Math.max(1.08, camPos.y - 0.08 + this.tmpCamFwd.y * 0.35),
        camPos.z + this.tmpCamFwd.z * 0.68
      );
      mod.position = [freePt.x, freePt.y, freePt.z];
      this.history.recordMutation(this.currentScene, `ADD ${desc.title}`, () => {
        this.currentScene!.modules.push(mod);
      });
      this.callbacks.onModuleSpawned?.(id, desc.typeId);
      this.loadScene(this.currentScene, false);
      if (rackWasFull && targetRack) {
        this.focusedRackId = targetRack.id;
        this.selectRackById(targetRack.id);
        this.callbacks.onStatusReadout?.(`${targetRack.title} FULL — PLACED ${desc.title} IN FRONT`);
      } else {
        this.selectModuleById(id);
        this.callbacks.onStatusReadout?.(`SPAWNED ${desc.title} (${id})`);
      }
      this.notifyHistory();
      this.callbacks.onSceneMutated?.();
    }
  }

  private spawnModuleAt(spec: PaletteItemSpec, worldPt: THREE.Vector3): MxrModuleNode | null {
    if (!this.currentScene) return null;
    const desc = getModuleDescriptor(spec.typeId);
    if (!desc) return null;

    const id = `${desc.typeId.slice(0, 4).toLowerCase()}_${Date.now().toString(36).slice(-3)}`;
    const params: Record<string, number> = {};
    for (const p of desc.params) params[p.id] = p.defaultNorm;

    const mod: MxrModuleNode = {
      id,
      typeId: desc.typeId,
      panelFinish: desc.panelFinish,
      accentColor: spec.accentHex || this.activeSwatchHex,
      rackId: null,
      position: [worldPt.x, Math.max(0.85, worldPt.y), worldPt.z],
      rotation: [0, 0, 0],
      params
    };

    let seqLinkToApply: { fromNode: string; toNode: string; mode: 0 | 1 | 2 } | undefined;
    this.history.recordMutation(this.currentScene, `ADD ${desc.title}`, () => {
      const snap = solveMagneticModulePlacement(this.currentScene!, mod, mod.position, [0, 0, 0]);
      mod.rackId = snap.rackId;
      mod.slotX = snap.slotX;
      mod.position = snap.worldPosition;
      mod.rotation = snap.worldRotation;
      this.currentScene!.modules.push(mod);
      if (snap.seqLink) {
        seqLinkToApply = snap.seqLink;
        if (snap.seqLink.mode === 1) {
          const f = this.currentScene!.modules.find((m) => m.id === snap.seqLink!.fromNode);
          if (f) f.seqSerialNextId = snap.seqLink.toNode;
        } else if (snap.seqLink.mode === 2) {
          mod.seqParallelSyncId = snap.seqLink.fromNode;
        }
      }
    });

    this.callbacks.onModuleSpawned?.(id, desc.typeId);
    if (seqLinkToApply) {
      this.callbacks.onSeqLinkChange?.(seqLinkToApply.fromNode, seqLinkToApply.toNode, seqLinkToApply.mode);
    }
    this.loadScene(this.currentScene, false);
    this.selectModuleById(id);
    this.notifyHistory();
    this.callbacks.onSceneMutated?.();
    this.callbacks.onStatusReadout?.(`SPAWNED ${desc.title} (${id})`);
    return mod;
  }

  private detachModuleFromRack(nodeId: string): void {
    if (!this.currentScene) return;
    const mod = this.currentScene.modules.find((m) => m.id === nodeId);
    const mv = this.builder.movableModules.get(nodeId);
    if (!mod || !mv) return;
    if (mod.rackId) {
      mv.root.updateWorldMatrix(true, false);
      const wp = new THREE.Vector3();
      const wq = new THREE.Quaternion();
      const we = new THREE.Euler();
      mv.root.getWorldPosition(wp);
      mv.root.getWorldQuaternion(wq);
      we.setFromQuaternion(wq, 'XYZ');
      mod.rackId = null;
      mod.position = [wp.x, wp.y, wp.z];
      mod.rotation = [we.x, we.y, we.z];
      this.builder.stageRoot.attach(mv.root);
      mv.root.position.copy(wp);
      mv.root.rotation.copy(we);
      this.builder.syncInstanceMatrices();
    }
  }

  private finishGrabDrop(moduleId: string | null, rackId: string | null): void {
    if (!this.currentScene) return;
    if (moduleId) {
      const mod = this.currentScene.modules.find((m) => m.id === moduleId);
      if (mod) {
        const snap = solveMagneticModulePlacement(
          this.currentScene,
          mod,
          mod.position,
          mod.rotation ?? [0, 0, 0]
        );
        mod.rackId = snap.rackId;
        mod.slotX = snap.slotX;
        mod.position = snap.worldPosition;
        mod.rotation = snap.worldRotation;
        if (snap.seqLink) {
          this.applySeqLink(snap.seqLink.fromNode, snap.seqLink.toNode, snap.seqLink.mode);
          this.callbacks.onStatusReadout?.(
            snap.seqLink.mode === 1
              ? `MAGNETIC SNAP: SERIAL 16XN (${snap.seqLink.fromNode} -> ${snap.seqLink.toNode})`
              : `MAGNETIC SNAP: PARALLEL SYNC (${snap.seqLink.fromNode} || ${snap.seqLink.toNode})`
          );
        } else if (snap.rackId) {
          this.callbacks.onStatusReadout?.(`DOCKED ${mod.id} INTO ${snap.rackId}`);
        }
        this.history.commitTransaction(this.currentScene);
        this.notifyHistory();
        this.loadScene(this.currentScene, false);
        this.callbacks.onSceneMutated?.();
      }
    } else if (rackId) {
      const rack = this.currentScene.racks?.find((r) => r.id === rackId);
      if (rack) {
        const snap = solveMagneticRackPlacement(this.currentScene, rack);
        if (snap.snapped) {
          rack.position = snap.position;
          rack.rotation = snap.rotation;
          const rEntry = this.builder.movableRacks.get(rackId);
          if (rEntry) {
            rEntry.group.position.set(snap.position[0], snap.position[1], snap.position[2]);
            rEntry.group.rotation.set(snap.rotation[0], snap.rotation[1], snap.rotation[2]);
          }
        }
        propagateRackTransformToModules(this.currentScene, rack);
        let linkedParallel = false;
        for (const link of snap.parallelLinks) {
          this.applySeqLink(link.fromNode, link.toNode, 2);
          linkedParallel = true;
        }
        this.history.commitTransaction(this.currentScene);
        this.notifyHistory();
        if (linkedParallel) {
          this.loadScene(this.currentScene, false);
          this.selectRackById(rack.id);
          this.callbacks.onStatusReadout?.(
            `RACK STACKED · PARALLEL SYNC (${snap.parallelLinks.length} SEQ)`
          );
        } else {
          this.builder.syncInstanceMatrices();
          this.cables3D.refreshTransforms(this.builder.jackMap);
          this.syncTargetRackUI();
          if (snap.snapped) {
            this.callbacks.onStatusReadout?.(`MAGNETIC STACK: ${rack.title} <-> ${snap.peerRackId}`);
          }
        }
        this.callbacks.onSceneMutated?.();
      }
    }
  }

  private applySeqLink(fromNode: string, toNode: string, mode: 0 | 1 | 2): void {
    if (!this.currentScene) return;
    const fromMod = this.currentScene.modules.find((m) => m.id === fromNode);
    const toMod = this.currentScene.modules.find((m) => m.id === toNode);
    if (fromMod && toMod) {
      if (mode === 1) {
        fromMod.seqSerialNextId = toNode;
      } else if (mode === 2) {
        toMod.seqParallelSyncId = fromNode;
      }
    }
    this.callbacks.onSeqLinkChange?.(fromNode, toNode, mode);
  }

  async init(assetBaseUrl = '/assets/kit'): Promise<void> {
    await this.kit.preloadAll(assetBaseUrl);
    this.palettePreview = new PalettePreview3D(this.palette3D, this.kit, this.mats);
    this.resize();
    window.addEventListener('resize', this.resize);
    this.renderer.setAnimationLoop(this.tick);
  }

  private readonly resize = (): void => {
    const parent = this.canvas.parentElement;
    const w = parent ? parent.clientWidth : window.innerWidth;
    const h = parent ? parent.clientHeight : window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = Math.max(0.1, w / Math.max(1, h));
    this.camera.updateProjectionMatrix();
  };

  registerCustomManifest(manifest: MxPluginManifest): void {
    this.customManifests.set(manifest.moduleTypeId, manifest);
  }

  loadScene(mxrScene: MxrScene, resetHistory = false): void {
    this.clearXrControls();
    fitWidenedFaderModules(mxrScene, (module) => getModuleWidthM(module.typeId, this.customManifests.get(module.typeId)?.hpWidth));
    this.currentScene = mxrScene;
    if (resetHistory) {
      this.history.clear();
      this.notifyHistory();
    }
    const skinId = mxrScene.stageSkinId ?? this.activeSkinId;
    this.builder.setSkinId(skinId);
    this.rebuildStageControls(mxrScene);
    this.cables3D.syncCables(mxrScene.cables, this.builder.jackMap, true);
    this.setStageSkin(skinId, false);
    this.syncControlsFromScene();
    this.syncTargetRackUI();
  }

  private rebuildStageControls(scene: MxrScene): void {
    this.clearXrControls();
    this.builder.rebuildScene(scene, this.customManifests);
    this.xrControlPicker.setControls(this.builder.controls);
    this.xrControlBlockers = [
      ...this.builder.rackModuleFaceMeshes,
      ...this.builder.rackBodyMeshes,
      ...this.builder.rackFocusMeshes,
      ...this.builder.stepPadHitMeshes,
      ...this.builder.jackHitMeshes,
      ...this.builder.controls.filter((control) => control.kind === 'led_button').map((control) => control.hitMesh)
    ];
    this.cachedPercTargets = this.builder.spatialInstruments.filter((sp) => sp.typeId === 'SpatialPercPads');
    this.cachedInputJacks = [];
    this.cachedOutputJacks = [];
    this.cachedInputJackMeshes = [];
    this.cachedOutputJackMeshes = [];
    for (const j of this.builder.jacksList) {
      if (j.direction === 'input') {
        this.cachedInputJacks.push(j);
        this.cachedInputJackMeshes.push(j.mesh);
      } else {
        this.cachedOutputJacks.push(j);
        this.cachedOutputJackMeshes.push(j.mesh);
      }
    }
    this.lastCandidateHighlightKey = '';
    this.lastSpatialPoseHash = '';
    this.scene.updateMatrixWorld(true);
  }

  private resolveStepPadHit(hit: THREE.Intersection): InteractiveStepPad3D | undefined {
    const padsArr = hit.object.userData.seqPads as InteractiveStepPad3D[] | undefined;
    if (padsArr && typeof hit.instanceId === 'number') {
      return padsArr[hit.instanceId];
    }
    const key = String(hit.object.userData.seqPadKey ?? '');
    return this.builder.stepPadsByKey.get(key);
  }

  syncControlsFromScene(): void {
    if (!this.currentScene) return;
    for (const ctrl of this.builder.controls) {
      const mod = this.currentScene.modules.find((m) => m.id === ctrl.nodeId);
      const val = mod?.params[ctrl.paramId];
      if (typeof val === 'number') {
        ctrl.value = val;
        ctrl.updateVisual(val);
      }
    }
  }

  syncControlVisual(nodeId: string, paramId: string, normalized: number): void {
    const ctrl = this.builder.controlsByKey.get(`${nodeId}.${paramId}`);
    if (!ctrl) return;
    const clamped = Math.max(0, Math.min(1, normalized));
    ctrl.value = clamped;
    ctrl.updateVisual(clamped);
  }

  updateSamplerBadge(nodeId: string, sampleTag: string): void {
    this.builder.updateSamplerBadge(nodeId, sampleTag);
  }

  clearTelemetry(): void {
    this.latestRmsL = 0;
    this.latestRmsR = 0;
    this.latestPeakL = 0;
    this.latestPeakR = 0;
    this.latestPortVoltages.fill(0);
    this.cables3D.clearActivity();
  }

  pushTelemetry(
    rmsL: number,
    rmsR: number,
    peakL: number,
    peakR: number,
    portVoltages: Float32Array
  ): void {
    this.latestRmsL = rmsL;
    this.latestRmsR = rmsR;
    this.latestPeakL = peakL;
    this.latestPeakR = peakR;
    this.latestPortVoltages.set(portVoltages.subarray(0, Math.min(portVoltages.length, this.latestPortVoltages.length)));
  }

  setCameraPreset(preset: CameraPresetId): void {
    this.camPresetLerping = true;
    switch (preset) {
      case 'groove_seq':
      case 'lower_rack':
        this.camTargetPos.set(-0.12, 1.32, 0.16);
        this.camTargetYaw = 0;
        this.camTargetPitch = -0.36;
        break;
      case 'synth_rack':
      case 'upper_rack':
        this.camTargetPos.set(0.0, 1.46, 0.14);
        this.camTargetYaw = 0;
        this.camTargetPitch = -0.06;
        break;
      case 'speakers':
      case 'btn_vu_macro':
        this.camTargetPos.set(0.0, 1.40, 0.68);
        this.camTargetYaw = 0;
        this.camTargetPitch = -0.04;
        break;
      case 'morph_orb':
        this.camTargetPos.set(0.62, 1.30, 0.46);
        this.camTargetYaw = -0.35;
        this.camTargetPitch = -0.10;
        break;
      default:
        this.camTargetPos.set(0, 1.34, 0.52);
        this.camTargetYaw = 0;
        this.camTargetPitch = -0.08;
        break;
    }
  }

  setAscendThrust(val: number): void {
    this.uiAscendThrust = val;
  }

  setStrafeThrust(val: number): void {
    this.uiStrafeThrust = val;
  }

  getXrMode(): 'vr' | 'mr' {
    return this.xrMode;
  }

  setXrMode(mode: 'vr' | 'mr'): void {
    this.xrMode = mode;
    this.systemMenu3D.setXrMode(mode);
  }

  setAudioPlayingState(playing: boolean): void {
    this.systemMenu3D.setAudioPlaying(playing);
  }

  setAgentBridgeState(state: { connected: boolean; locked: boolean; peerCount: number; undoDepth: number }): void {
    this.systemMenu3D.setAgentBridgeState(state);
  }

  private applyStageBackdrop(mode: 'vr' | 'mr'): void {
    const skin = getStageSkin(this.activeSkinId);
    if (mode === 'mr') {
      this.renderer.setClearColor(0x000000, 0);
      this.scene.background = null;
      this.scene.fog = null;
      if (this.floorGrid) this.floorGrid.visible = false;
      if (this.neonFloorMesh) this.neonFloorMesh.visible = false;
    } else {
      this.renderer.setClearColor(skin.stageBg, 1);
      this.scene.background = new THREE.Color(skin.stageBg);
      this.scene.fog = new THREE.FogExp2(skin.stageBg, skin.fogDensity);
      const useShaderFloor = skin.id !== 'studio_metal';
      if (this.floorGrid) this.floorGrid.visible = !useShaderFloor;
      if (this.neonFloorMesh && this.neonFloorMat) {
        this.neonFloorMesh.visible = useShaderFloor;
        this.neonFloorMat.uniforms.uColorA!.value.set(skin.palette5[0].hex);
        this.neonFloorMat.uniforms.uColorB!.value.set(skin.palette5[1].hex);
        this.neonFloorMat.uniforms.uGlow!.value = skin.id === 'neon_preview' ? 1.05 : 0.62;
      }
    }

    if (this.neonLeftLight && this.neonRightLight && this.neonFrontLight) {
      const lights = [this.neonLeftLight, this.neonRightLight, this.neonFrontLight];
      if (skin.id === 'neon_preview') {
        this.neonLeftLight.color.set('#00F0FF');
        this.neonRightLight.color.set('#FF1E8A');
        this.neonFrontLight.color.set('#00FF85');
        this.neonLeftLight.intensity = 2.4;
        this.neonRightLight.intensity = 2.2;
        this.neonFrontLight.intensity = 1.4;
        for (const l of lights) {
          if (!l.parent) this.scene.add(l);
        }
      } else if (skin.id === 'pastel_ceramic') {
        this.neonLeftLight.color.set('#7DD3FC');
        this.neonRightLight.color.set('#FDA4AF');
        this.neonFrontLight.color.set('#FCD34D');
        this.neonLeftLight.intensity = 1.1;
        this.neonRightLight.intensity = 1.0;
        this.neonFrontLight.intensity = 0.7;
        for (const l of lights) {
          if (!l.parent) this.scene.add(l);
        }
      } else {
        this.neonLeftLight.intensity = 0;
        this.neonRightLight.intensity = 0;
        this.neonFrontLight.intensity = 0;
        for (const l of lights) {
          if (l.parent) l.removeFromParent();
        }
      }
    }
  }

  setStageSkin(skinId: StageSkinId, remapColors = true): void {
    const prevSkin = getStageSkin(this.activeSkinId);
    const skin = getStageSkin(skinId);
    this.activeSkinId = skin.id;
    if (this.currentScene) {
      this.currentScene.stageSkinId = skin.id;
      this.builder.setSkinId(skin.id);
      if (remapColors && prevSkin.id !== skin.id) {
        const remapColor = (hex: string): string => {
          const idx = prevSkin.palette5.findIndex((p) => p.hex.toLowerCase() === hex.toLowerCase());
          return idx >= 0 ? skin.palette5[idx]!.hex : hex;
        };
        for (const m of this.currentScene.modules) {
          m.accentColor = remapColor(m.accentColor);
          if (m.controlColors) {
            for (const k of Object.keys(m.controlColors)) {
              m.controlColors[k] = remapColor(m.controlColors[k]!);
            }
          }
        }
        for (const c of this.currentScene.cables) {
          c.color = remapColor(c.color);
        }
        this.rebuildStageControls(this.currentScene);
        this.cables3D.syncCables(this.currentScene.cables, this.builder.jackMap, true);
        this.syncControlsFromScene();
      }
    } else {
      this.builder.setSkinId(skin.id);
    }
    applySkinToKitMaterials(this.mats, skin);
    this.cables3D.setSkin(skin, this.builder.jackMap);
    this.systemMenu3D.setSkinId(skin.id);
    this.activeSwatchHex = skin.palette5[0].hex;
    const activeMode = this.renderer.xr.isPresenting ? this.xrMode : 'vr';
    this.applyStageBackdrop(activeMode);
  }

  cycleStageSkin(): StageSkinId {
    const curIdx = STAGE_SKINS.findIndex((s) => s.id === this.activeSkinId);
    const next = STAGE_SKINS[(curIdx + 1) % STAGE_SKINS.length]!;
    this.setStageSkin(next.id);
    this.callbacks.onStatusReadout?.(`STAGE SKIN: ${next.label} (${next.badge})`);
    this.callbacks.onSceneMutated?.();
    return next.id;
  }

  async enterWebXR(modeOverride?: 'vr' | 'mr'): Promise<boolean> {
    const xr = (navigator as Navigator & { xr?: XRSystem }).xr;
    if (!xr) return false;
    const mode = modeOverride ?? this.xrMode;
    const sessionMode: XRSessionMode = mode === 'mr' ? 'immersive-ar' : 'immersive-vr';
    const existing = this.renderer.xr.getSession();
    if (existing) {
      const supported = await xr.isSessionSupported(sessionMode).catch(() => false);
      if (!supported) return false;
      await existing.end().catch(() => {});
    }

    let session: XRSession;
    try {
      session = await xr.requestSession(sessionMode, {
        optionalFeatures: ['local-floor', 'bounded-floor', 'hand-tracking']
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'NotSupportedError') return false;
      throw err;
    }
    this.setXrMode(mode);
    this.camPresetLerping = false;
    this.locomotion.velocity.set(0, 0, 0);
    // In WebXR local-floor, HMD eye height (~1.55-1.65m) adds on top of rigGroup.y:
    // y=0, z=+0.18 places the player at standing arm's reach (~0.52-0.62m) in front of both racks & speakers.
    this.locomotion.rigGroup.position.set(0, 0, 0.18);
    this.applyStageBackdrop(mode);
    session.addEventListener('end', () => {
      this.clearXrControls();
      this.applyStageBackdrop('vr');
      this.locomotion.rigGroup.position.set(0, 1.34, 0.52);
    });
    this.renderer.xr.setFoveation(1.0);
    await this.renderer.xr.setSession(session);
    this.renderer.xr.setFoveation(1.0);
    // Request 120Hz (or highest supported refresh rate <= 120Hz) on standalone WebXR headsets
    const xrSessionExt = session as XRSession & {
      supportedFrameRates?: Float32Array;
      updateTargetFrameRate?: (rate: number) => Promise<void>;
    };
    if (xrSessionExt.supportedFrameRates && xrSessionExt.updateTargetFrameRate) {
      let targetRate = 0;
      for (let i = 0; i < xrSessionExt.supportedFrameRates.length; i++) {
        const rate = xrSessionExt.supportedFrameRates[i]!;
        if (rate <= 120 && rate > targetRate) targetRate = rate;
      }
      if (targetRate > 0) {
        await xrSessionExt.updateTargetFrameRate(targetRate).catch(() => {});
      }
    }
    return true;
  }

  private setRayFromPointer(ev: MouseEvent | PointerEvent | WheelEvent): void {
    const rect = this.canvas.getBoundingClientRect();
    this.ndc.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
    this.ndc.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.ndc, this.camera);
  }

  private formatControlReadout(ctrl: InteractiveControl3D, val: number): string {
    const custom = this.callbacks.onFormatParamValue?.(ctrl.nodeId, ctrl.paramId, val);
    if (custom) return custom;
    return ctrl.formatValue ? ctrl.formatValue(val) : `${Math.round(val * 100)}%`;
  }

  private updateHoverFocus(isXrRay = false): void {
    if (this.keyboard3D.isOpen) {
      const kHits = this.raycaster.intersectObjects(this.keyboard3D.keyMeshes, false);
      const k = kHits[0]?.object?.userData?.vkKey as string | undefined;
      this.keyboard3D.setHoveredKey(k ?? null);
      this.focusHud.hide();
      return;
    }

    if (this.contextMenu3D.isOpen) {
      const mHits = this.raycaster.intersectObjects(this.contextMenu3D.buttonMeshes, false);
      const act = mHits[0]?.object?.userData?.contextMenuAction as ContextMenuAction | undefined;
      this.contextMenu3D.setHoveredAction(act ?? null);
      if (act) {
        this.focusHud.hide();
        return;
      }
      if (!this.palette3D.isOpen) {
        this.focusHud.hide();
        return;
      }
    }

    if (this.sampleBrowser3D.isOpen) {
      const catHits = this.raycaster.intersectObjects(this.sampleBrowser3D.categoryMeshes, false);
      const navHits = this.raycaster.intersectObjects(this.sampleBrowser3D.navMeshes, false);
      const cardHits = this.raycaster.intersectObjects(this.sampleBrowser3D.cardMeshes, false);
      const cat = catHits[0] ? this.sampleBrowser3D.getCategoryByObject(catHits[0].object) : null;
      const nav = navHits[0] ? this.sampleBrowser3D.getNavActionByObject(navHits[0].object) : null;
      const card = cardHits[0] ? this.sampleBrowser3D.getCardByObject(cardHits[0].object) : null;
      this.sampleBrowser3D.setHoveredCategory(cat);
      this.sampleBrowser3D.setHoveredNav(nav);
      this.sampleBrowser3D.setHoveredCard(card);
      if (card) {
        if (this.sampleHoverCard?.id !== card.id) {
          this.sampleHoverCard = card;
          this.sampleHoverStartMs = performance.now();
          this.sampleAuditionedId = null;
        }
      } else {
        this.sampleHoverCard = null;
      }
      this.focusHud.hide();
      return;
    }

    if (this.systemMenu3D.isOpen) {
      const sHits = this.raycaster.intersectObjects(this.systemMenu3D.buttonMeshes, false);
      this.systemMenu3D.setHoveredByObject(sHits[0]?.object ?? null);
      this.focusHud.hide();
      return;
    }

    if (this.dragMode === 'control' && this.activeControl) {
      this.focusHud.showOnTarget(
        this.activeControl.hitMesh,
        this.camera,
        `${this.activeControl.nodeId.toUpperCase()} · ${this.activeControl.label}`,
        this.formatControlReadout(this.activeControl, this.activeControl.value),
        this.activeControl.color,
        true
      );
      return;
    }

    if (this.dragMode === 'move_module' || this.dragMode === 'move_rack' || this.xrMovingModuleId || this.xrMovingRackId) {
      this.updateGrabFocusHud();
      return;
    }

    if (this.activeCableOp) {
      const targetDir = this.activeCableOp.anchorJack.direction === 'output' ? 'input' : 'output';
      const snapped = this.findTargetJackFromRay(targetDir);
      if (snapped) {
        this.focusHud.showOnTarget(
          snapped.mesh,
          this.camera,
          `CONNECT TO ${snapped.nodeId.toUpperCase()}`,
          `${snapped.portId.toUpperCase()} (${snapped.direction.toUpperCase()})`,
          '#38E8DF',
          true
        );
      } else {
        this.focusHud.hide();
      }
      return;
    }

    if (this.palette3D.isOpen) {
      const navHits = this.raycaster.intersectObjects(this.palette3D.navMeshes, false);
      const navAct = navHits[0] ? this.palette3D.getActionByObject(navHits[0].object) : null;
      this.palette3D.setHoveredAction(navAct);
      if (navAct && navHits[0]) {
        this.palette3D.setHoveredItem(null);
        this.focusHud.hide();
        return;
      }

      const pHits = this.raycaster.intersectObjects(this.palette3D.cardMeshes, false);
      const spec = pHits[0] ? this.palette3D.getItemByObject(pHits[0].object) : null;
      this.palette3D.setHoveredItem(spec);
      if (spec && pHits[0]) {
        this.focusHud.showOnTarget(pHits[0].object, this.camera, spec.title, spec.subtitle, spec.accentHex, false);
        return;
      }
      if (this.contextMenu3D.isOpen) {
        this.focusHud.hide();
        return;
      }
    } else if (!isXrRay) {
      this.palette3D.setHoveredItem(null);
      this.palette3D.setHoveredAction(null);
    }

    const padHits = this.raycaster.intersectObjects(this.builder.stepPadHitMeshes, false);
    if (padHits.length > 0) {
      const pad = this.resolveStepPadHit(padHits[0]!);
      if (pad) {
        this.focusHud.showOnTarget(
          pad.hitMesh,
          this.camera,
          `${ROW_NAMES[pad.row] ?? 'ROW'} STEP ${String(pad.step + 1).padStart(2, '0')}`,
          STEP_STATES[pad.state] ?? 'OFF',
          pad.rowColor,
          false
        );
        return;
      }
    }

    const samplerPillHits = this.raycaster.intersectObjects(this.builder.samplerTriggerMeshes, false);
    if (samplerPillHits.length > 0) {
      const sid = String(samplerPillHits[0]!.object.userData.samplerBrowserNodeId ?? '');
      if (sid) {
        this.focusHud.showOnTarget(
          samplerPillHits[0]!.object,
          this.camera,
          `${sid.toUpperCase()} · SAMPLES`,
          'CLICK TO BROWSE & AUDITION',
          '#FFB020',
          false
        );
        return;
      }
    }

    const ctrlHits = this.raycaster.intersectObjects(this.builder.controlHitMeshes, false);
    if (ctrlHits.length > 0) {
      const key = String(ctrlHits[0]!.object.userData.controlKey ?? '');
      const ctrl = this.builder.controlsByKey.get(key);
      if (ctrl) {
        this.focusHud.showOnTarget(
          ctrl.hitMesh,
          this.camera,
          `${ctrl.nodeId.toUpperCase()} · ${ctrl.label}`,
          this.formatControlReadout(ctrl, ctrl.value),
          ctrl.color,
          false
        );
        return;
      }
    }

    // Check plugged connectors before empty sockets so hovering a plug shows Grip-to-Move hint
    const plugHits = this.raycaster.intersectObjects(this.cables3D.plugHitMeshes, false);
    if (plugHits.length > 0) {
      const pInfo = plugHits[0]!.object.userData.plugInfo as PlugHitInfo | undefined;
      if (pInfo) {
        this.focusHud.showOnTarget(
          plugHits[0]!.object,
          this.camera,
          `PLUG @ ${pInfo.jackKey.toUpperCase()}`,
          'TRIGGER: NEW · GRIP/ALT: MOVE',
          STUDIO_PALETTE_5[2].hex,
          false
        );
        return;
      }
    }

    const jackHits = this.raycaster.intersectObjects(this.builder.jackHitMeshes, false);
    if (jackHits.length > 0) {
      const key = String(jackHits[0]!.object.userData.jackKey ?? '');
      const jack = this.builder.jackMap.get(key);
      if (jack) {
        this.focusHud.showOnTarget(
          jack.mesh,
          this.camera,
          `${jack.nodeId.toUpperCase()} · ${jack.direction.toUpperCase()}`,
          jack.portId.toUpperCase(),
          jack.direction === 'output' ? STUDIO_PALETTE_5[1].hex : STUDIO_PALETTE_5[0].hex,
          false
        );
        return;
      }
    }

    const modHits = this.raycaster.intersectObjects(this.builder.moduleGrabMeshes, false);
    if (modHits.length > 0) {
      const mid = String(modHits[0]!.object.userData.moduleGrabId ?? '');
      if (mid) {
        this.focusHud.showOnTarget(modHits[0]!.object, this.camera, mid.toUpperCase(), 'ALT+DRAG MOVE · M: MENU', STUDIO_PALETTE_5[0].hex, false);
        return;
      }
    }

    const rackHit = this.findRackHit();
    if (rackHit) {
      const { rackFocusId, rackGrabId } = rackHit.object.userData;
      const rack = this.currentScene?.racks?.find((r) => r.id === (rackFocusId ?? rackGrabId));
      if (rack) {
        if (!isXrRay) {
          this.focusedRackId = rack.id;
          this.syncTargetRackUI();
        }
        const action = isXrRay ? 'TRIGGER: FOCUS' : 'CLICK: FOCUS';
        const move = isXrRay ? ' · GRIP: MOVE' : ' · DRAG: MOVE';
        this.focusHud.showOnTarget(
          rackHit.object,
          this.camera,
          `RACK ${rack.title.toUpperCase()}`,
          rackGrabId ? action + move : action,
          STUDIO_PALETTE_5[4].hex,
          false
        );
        return;
      }
    }

    this.focusHud.hide();
  }

  private triggerPrimaryHit(enablePointerDrag: boolean, ev?: PointerEvent, xrControllerIndex?: number): boolean {
    if (!this.currentScene) return false;

    // 1. Virtual 3D Billboard Keyboard
    if (this.keyboard3D.isOpen) {
      const kHits = this.raycaster.intersectObjects(this.keyboard3D.keyMeshes, false);
      const vk = kHits[0]?.object?.userData?.vkKey as string | undefined;
      if (vk) {
        this.keyboard3D.pressKey(vk);
        return true;
      }
      return true;
    }

    // 2. 3D Object Context Menu buttons (allow falling through to open Palette if clicked)
    if (this.contextMenu3D.isOpen) {
      const mHits = this.raycaster.intersectObjects(this.contextMenu3D.buttonMeshes, false);
      const act = mHits[0]?.object?.userData?.contextMenuAction as ContextMenuAction | undefined;
      if (act) {
        if (this.contextMenu3D.isActionEnabled(act)) {
          this.executeContextMenuAction(act);
        }
        return true;
      }
    }

    // 2a. 3D Sample Browser
    if (this.sampleBrowser3D.isOpen) {
      const catHits = this.raycaster.intersectObjects(this.sampleBrowser3D.categoryMeshes, false);
      const cat = catHits[0] ? this.sampleBrowser3D.getCategoryByObject(catHits[0].object) : null;
      if (cat) {
        this.sampleBrowser3D.setCategory(cat);
        return true;
      }
      const navHits = this.raycaster.intersectObjects(this.sampleBrowser3D.navMeshes, false);
      const nav = navHits[0] ? this.sampleBrowser3D.getNavActionByObject(navHits[0].object) : null;
      if (nav) {
        if (nav === 'prev') this.sampleBrowser3D.stepPage(-1);
        else if (nav === 'next') this.sampleBrowser3D.stepPage(1);
        else if (nav === 'toggle_preview') {
          const on = this.sampleBrowser3D.toggleAutoPreview();
          this.sampleBrowser3D.setStatusText(on ? 'AUTO-PREVIEW: ON (HOVER TO HEAR)' : 'AUTO-PREVIEW: OFF');
        } else if (nav === 'add_github') {
          const targetId = this.sampleBrowser3D.currentTargetNodeId;
          this.sampleBrowser3D.close();
          this.positionOverlayBillboard(this.keyboard3D.group, 0, -0.02, -0.64);
          this.keyboard3D.open(
            'GITHUB SAMPLE REPO (USER/REPO)',
            'TIDALCYCLES/DIRT-SAMPLES',
            (val) => {
              const handle = val.toLowerCase().startsWith('github:') || val.toLowerCase().startsWith('https://')
                ? val.toLowerCase()
                : `github:${val.toLowerCase()}`;
              this.callbacks.onAddSampleRepo?.(handle);
              if (targetId) this.openSampleBrowserFor(targetId);
            },
            () => {
              if (targetId) this.openSampleBrowserFor(targetId);
            }
          );
        } else {
          this.closeSampleBrowser();
        }
        return true;
      }
      const cardHits = this.raycaster.intersectObjects(this.sampleBrowser3D.cardMeshes, false);
      const card = cardHits[0] ? this.sampleBrowser3D.getCardByObject(cardHits[0].object) : null;
      if (card) {
        const targetId = this.sampleBrowser3D.currentTargetNodeId;
        if (targetId) {
          this.callbacks.onSelectSample?.(targetId, card);
        }
        return true;
      }
      const overBack = this.raycaster.intersectObject(this.sampleBrowser3D.backPlate, false);
      if (overBack.length === 0) {
        this.closeSampleBrowser();
      }
      return true;
    }

    // 2b. Stage System Menu (SAVE / LOAD / NEW EMPTY / PANIC / PHASE 4 SHARE & BROADCAST)
    if (this.systemMenu3D.isOpen) {
      const sHits = this.raycaster.intersectObjects(this.systemMenu3D.buttonMeshes, false);
      const spec = sHits[0] ? this.systemMenu3D.getHitSpec(sHits[0].object) : null;
      if (spec) {
        if (spec.tutorialChapterId) {
          this.systemMenu3D.openTutorialChapter(spec.tutorialChapterId);
          return true;
        }
        if (spec.isUserSave && spec.loadSlotId) {
          this.systemMenu3D.openSavedSlotActions({
            id: spec.loadSlotId,
            label: spec.label,
            ...(spec.badge ? { badge: spec.badge } : {})
          });
          return true;
        }
        if (spec.loadSlotId) {
          const loaded =
            this.callbacks.onRequestLoadScene?.(spec.loadSlotId) ??
            getScenePresetById(spec.loadSlotId)?.createScene() ??
            (spec.loadSlotId === 'preset_empty' ? createEmptyStageScene() : null);
          this.systemMenu3D.close();
          if (loaded) {
            this.history.recordMutation(this.currentScene, `LOAD ${spec.label}`, () => {
              delete this.currentScene!.racks;
              delete this.currentScene!.stageSkinId;
              delete this.currentScene!.customPlugins;
              delete this.currentScene!.faustSources;
              Object.assign(this.currentScene!, loaded);
            });
            this.focusedRackId = null;
            this.setSelectedEntity(null);
            this.loadScene(this.currentScene, false);
            this.callbacks.onSceneRestored?.(this.currentScene);
            this.notifyHistory();
            this.callbacks.onStatusReadout?.(spec.loadHint ?? `LOADED SCENE: ${spec.label}`);
          }
          return true;
        }
        if (spec.cameraPresetId) {
          this.systemMenu3D.close();
          if (this.xrMode === 'mr') {
            this.callbacks.onStatusReadout?.('CAMERA PRESETS DISABLED IN MR PASSTHROUGH');
          } else {
            this.setCameraPreset(spec.cameraPresetId as CameraPresetId);
            this.callbacks.onStatusReadout?.(`CAMERA: ${spec.label}`);
          }
          return true;
        }
        if (spec.reserved && !spec.action) {
          return true;
        }
        switch (spec.action) {
          case 'save_scene': {
            this.systemMenu3D.close();
            this.positionOverlayBillboard(this.keyboard3D.group, 0.0, -0.02, -0.64);
            const initialTitle = (this.currentScene.title || 'USER PATCH').slice(0, 20).toUpperCase();
            this.keyboard3D.open(
              'SAVE SCENE NAME',
              initialTitle,
              (enteredName) => {
                if (!this.currentScene) return;
                const cleanName = enteredName.trim().slice(0, 20);
                if (cleanName) this.currentScene.title = cleanName;
                const msg = this.callbacks.onRequestSaveScene?.(this.currentScene) ?? `SAVED "${this.currentScene.title}"`;
                this.callbacks.onStatusReadout?.(msg);
              }
            );
            break;
          }
          case 'rename_saved_scene': {
            const slot = this.systemMenu3D.currentSavedSlot;
            if (!slot) break;
            this.systemMenu3D.close();
            this.positionOverlayBillboard(this.keyboard3D.group, 0.0, -0.02, -0.64);
            this.keyboard3D.open(
              'RENAME SAVED SCENE',
              slot.label,
              (newName) => {
                const msg = this.callbacks.onRequestRenameSavedScene?.(slot.id, newName);
                if (msg) this.callbacks.onStatusReadout?.(msg);
                const slots = this.callbacks.onRequestListScenes?.() ?? [];
                this.systemMenu3D.openLoadList(slots);
                this.positionSystemMenu();
              },
              () => {
                const slots = this.callbacks.onRequestListScenes?.() ?? [];
                this.systemMenu3D.openLoadList(slots);
                this.positionSystemMenu();
              }
            );
            break;
          }
          case 'delete_saved_scene': {
            const slot = this.systemMenu3D.currentSavedSlot;
            if (!slot) break;
            const msg = this.callbacks.onRequestDeleteSavedScene?.(slot.id);
            if (msg) this.callbacks.onStatusReadout?.(msg);
            const slots = this.callbacks.onRequestListScenes?.() ?? [];
            this.systemMenu3D.openLoadList(slots);
            break;
          }
          case 'open_load': {
            const slots = this.callbacks.onRequestListScenes?.() ?? [];
            this.systemMenu3D.openLoadList(slots);
            break;
          }
          case 'open_tutorials':
            this.systemMenu3D.openTutorials();
            break;
          case 'open_live_sets':
            this.systemMenu3D.openLiveSets();
            break;
          case 'back':
            this.systemMenu3D.goBack();
            break;
          case 'new_empty':
            this.systemMenu3D.close();
            this.createNewEmptyScene();
            break;
          case 'toggle_groove':
            this.triggerToggleAudio();
            break;
          case 'panic':
            this.systemMenu3D.close();
            this.triggerPanic();
            break;
          case 'toggle_xr_mode': {
            const nextMode = this.xrMode === 'vr' ? 'mr' : 'vr';
            this.setXrMode(nextMode);
            if (this.renderer.xr.isPresenting) {
              this.systemMenu3D.close();
              void this.enterWebXR(nextMode)
                .then((ok) => {
                  this.callbacks.onStatusReadout?.(
                    ok
                      ? `WEBXR ${nextMode.toUpperCase()} ACTIVE`
                      : `XR MODE SET TO ${nextMode.toUpperCase()} (TAP ENTER XR)`
                  );
                })
                .catch(() => {
                  this.callbacks.onStatusReadout?.(
                    `XR MODE SET TO ${nextMode.toUpperCase()} (TAP ENTER XR)`
                  );
                });
            } else {
              this.callbacks.onStatusReadout?.(
                nextMode === 'vr' ? 'XR MODE: VR (OPAQUE STUDIO)' : 'XR MODE: MR (PASSTHROUGH)'
              );
            }
            break;
          }
          case 'cycle_skin':
            this.cycleStageSkin();
            break;
          case 'cycle_cables':
            this.cycleCableVisibility();
            break;
          case 'toggle_move_rot_lock':
            this.toggleMoveRotationLock();
            break;
          case 'open_settings':
            this.syncSystemMenuSettings();
            this.systemMenu3D.openSettings();
            break;
          case 'toggle_handedness':
            this.setHandedness(this.dominantHand === 'right' ? 'left' : 'right');
            break;
          case 'toggle_paint':
            this.togglePaintMode();
            break;
          case 'cycle_swatch':
            this.cyclePaintSwatch(1);
            this.syncSystemMenuSettings();
            break;
          case 'toggle_perform_lock':
            this.togglePerformLock();
            break;
          case 'open_camera':
            if (this.xrMode === 'mr') {
              this.callbacks.onStatusReadout?.('CAMERA PRESETS DISABLED IN MR PASSTHROUGH');
            } else {
              this.systemMenu3D.openCameraList();
            }
            break;
          case 'open_sdk':
            this.systemMenu3D.close();
            this.callbacks.onRequestOpenSdkDrawer?.();
            break;
          case 'open_mxr':
            this.systemMenu3D.close();
            this.callbacks.onRequestOpenMxrDrawer?.();
            break;
          case 'share_stage':
            if (this.renderer.xr.isPresenting) {
              this.callbacks.onStatusReadout?.('EXIT XR TO SHARE A LINK');
            } else if (this.currentScene) {
              this.systemMenu3D.close();
              this.callbacks.onRequestShareScene?.(this.currentScene);
            }
            break;
          case 'open_agent':
            this.systemMenu3D.openAgentMenu();
            break;
          case 'connect_agent':
            if (this.renderer.xr.isPresenting) {
              this.callbacks.onStatusReadout?.('EXIT XR TO COPY AGENT INVITE');
            } else if (this.currentScene) {
              this.systemMenu3D.close();
              this.callbacks.onRequestConnectAgent?.(this.currentScene);
            }
            break;
          case 'toggle_agent_lock':
            this.callbacks.onToggleAgentLock?.();
            break;
          case 'undo_agent':
            this.callbacks.onRequestUndoAgent?.();
            break;
          case 'broadcast_stage':
            this.callbacks.onStatusReadout?.('BROADCAST DIRECTOR: RESERVED FOR PHASE 4');
            break;
          default:
            this.systemMenu3D.close();
            break;
        }
        return true;
      }
      this.systemMenu3D.close();
      return true;
    }

    // 3. Click-to-Click second click completion when a cable is already latched in hand!
    if (this.activeCableOp && this.activeCableOp.clickToClickLatched) {
      const targetDir = this.activeCableOp.anchorJack.direction === 'output' ? 'input' : 'output';
      const target = this.findTargetJackFromRay(targetDir);
      if (target && target !== this.activeCableOp.anchorJack) {
        this.commitCableConnection(this.activeCableOp.anchorJack, target, this.activeCableOp.colorHex);
      } else {
        this.callbacks.onStatusReadout?.('CABLE PATCH CANCELLED');
      }
      this.cancelActiveCableOp();
      return true;
    }

    // 4. Hardware Palette navigation buttons & cards (single-click mounts onto focused rack; drag moves freely)
    if (this.palette3D.isOpen) {
      const navHits = this.raycaster.intersectObjects(this.palette3D.navMeshes, false);
      const navAct = navHits[0] ? this.palette3D.getActionByObject(navHits[0].object) : null;
      if (navAct) {
        if (navAct === 'prev') this.palette3D.stepPage(-1);
        else if (navAct === 'next') this.palette3D.stepPage(1);
        else this.togglePalette(false);
        return true;
      }

      const pHits = this.raycaster.intersectObjects(this.palette3D.cardMeshes, false);
      const spec = pHits[0] ? this.palette3D.getItemByObject(pHits[0].object) : null;
      if (spec && pHits[0]) {
        if (enablePointerDrag && ev) {
          this.pendingPaletteCard = {
            spec,
            downX: ev.clientX,
            downY: ev.clientY,
            hitPoint: pHits[0].point.clone()
          };
        } else {
          this.handlePaletteCardSingleClick(spec);
        }
        return true;
      }
    }

    if (this.contextMenu3D.isOpen) {
      this.contextMenu3D.close();
      this.syncTargetRackUI();
      return true;
    }

    // 5. Desktop Grip equivalent (Alt + Drag, Middle button, or MOVE / SNAP mode):
    //    First checks plugged cable connectors (relocate plug!), then rack ears, then module headers!
    const wantsMove = this.grabMode || Boolean(ev?.altKey) || ev?.button === 1;
    if (wantsMove && enablePointerDrag) {
      if (!this.performLock && this.tryBeginPlugRelocateFromRay()) {
        return true;
      }

      const rackHit = this.findRackHit(true);
      if (rackHit) {
        const rid = String(rackHit.object.userData.rackGrabId ?? '');
        const rEntry = this.builder.movableRacks.get(rid);
        if (rEntry) {
          this.history.beginTransaction(this.currentScene, `MOVE RACK ${rid}`);
          this.dragMode = 'move_rack';
          this.movingRackId = rid;
          this.selectRackById(rid);
          this.beginDesktopMovePlane(rEntry.group.position, rackHit.point);
          this.callbacks.onStatusReadout?.(`MOVING RACK ${rid}`);
          return true;
        }
      }

      const mHits = this.raycaster.intersectObjects(this.builder.moduleGrabMeshes, false);
      if (mHits.length > 0) {
        const mid = String(mHits[0]!.object.userData.moduleGrabId ?? '');
        if (mid) {
          this.history.beginTransaction(this.currentScene, `MOVE ${mid}`);
          this.detachModuleFromRack(mid);
          const mv = this.builder.movableModules.get(mid);
          if (mv) {
            this.dragMode = 'move_module';
            this.movingModuleId = mid;
            this.selectModuleById(mid);
            this.beginDesktopMovePlane(mv.root.position, mHits[0]!.point);
            this.callbacks.onStatusReadout?.(`MOVING MODULE ${mid}`);
            return true;
          }
        }
      }
    }

    // Rack ear handles always support direct dragging
    if (enablePointerDrag) {
      const rackHit = this.findRackHit(true);
      if (rackHit) {
        const rid = String(rackHit.object.userData.rackGrabId ?? '');
        const rEntry = this.builder.movableRacks.get(rid);
        if (rEntry) {
          this.history.beginTransaction(this.currentScene, `MOVE RACK ${rid}`);
          this.dragMode = 'move_rack';
          this.movingRackId = rid;
          this.selectRackById(rid);
          this.beginDesktopMovePlane(rEntry.group.position, rackHit.point);
          this.callbacks.onStatusReadout?.(`MOVING RACK ${rid}`);
          return true;
        }
      }
    }

    // 6. MatrixSeq16x4 step pads
    const padHits = this.raycaster.intersectObjects(this.builder.stepPadHitMeshes, false);
    if (padHits.length > 0) {
      const pad = this.resolveStepPadHit(padHits[0]!);
      if (pad) {
        const nextState = (pad.state + 1) % 3;
        this.history.recordMutation(
          this.currentScene,
          `${pad.nodeId} STEP ${pad.step + 1}`,
          () => {
            const mod = this.currentScene!.modules.find((m) => m.id === pad.nodeId);
            if (mod) {
              if (!mod.seqCells) {
                mod.seqCells = Array.from({ length: 4 }, () => Array(16).fill(0) as number[]);
              }
              mod.seqCells[pad.row]![pad.step] = nextState;
            }
          }
        );
        pad.setState(nextState, false);
        this.selectModuleById(pad.nodeId);
        this.notifyHistory();
        this.focusHud.showOnTarget(
          pad.hitMesh,
          this.camera,
          `${ROW_NAMES[pad.row] ?? 'ROW'} STEP ${String(pad.step + 1).padStart(2, '0')}`,
          STEP_STATES[nextState] ?? 'OFF',
          pad.rowColor,
          true
        );
        this.callbacks.onSeqStepChange?.(pad.nodeId, pad.row, pad.step, nextState);
        this.callbacks.onStatusReadout?.(
          `${pad.nodeId} ${ROW_NAMES[pad.row] ?? 'ROW'} STEP ${pad.step + 1} -> ${STEP_STATES[nextState]}`
        );
        return true;
      }
    }

    // 6.5. OneshotSampler One-Tap Sample Readout Strip
    const samplerPillHits = this.raycaster.intersectObjects(this.builder.samplerTriggerMeshes, false);
    if (samplerPillHits.length > 0) {
      const sid = String(samplerPillHits[0]!.object.userData.samplerBrowserNodeId ?? '');
      if (sid) {
        this.openSampleBrowserFor(sid);
        return true;
      }
    }

    // 7. Knobs, Faders, LED Buttons
    const ctrlHits = this.raycaster.intersectObjects(this.builder.controlHitMeshes, false);
    if (ctrlHits.length > 0) {
      const hitKey = String(ctrlHits[0]!.object.userData.controlKey ?? '');
      const ctrl = this.builder.controlsByKey.get(hitKey);
      if (ctrl) {
        if (!enablePointerDrag && !this.paintMode && ctrl.xr) return true;
        this.selectModuleById(ctrl.nodeId);
        if (this.paintMode) {
          this.history.recordMutation(this.currentScene, `PAINT ${ctrl.nodeId}.${ctrl.paramId}`, () => {
            const mod = this.currentScene!.modules.find((m) => m.id === ctrl.nodeId);
            if (mod) {
              mod.controlColors = { ...(mod.controlColors ?? {}), [ctrl.paramId]: this.activeSwatchHex };
            }
          });
          ctrl.setColor(this.activeSwatchHex);
          this.notifyHistory();
          this.callbacks.onStatusReadout?.(`PAINTED ${ctrl.nodeId}.${ctrl.paramId} -> ${this.activeSwatchHex}`);
          return true;
        }
        if (ctrl.kind === 'led_button') {
          const curStep = Math.round(ctrl.value * (ctrl.steps - 1));
          const nextStep = (curStep + 1) % Math.max(2, ctrl.steps);
          const nextNorm = ctrl.steps > 1 ? nextStep / (ctrl.steps - 1) : 0;
          this.history.recordMutation(this.currentScene, `${ctrl.nodeId}.${ctrl.paramId}`, () => {
            const mod = this.currentScene!.modules.find((m) => m.id === ctrl.nodeId);
            if (mod) mod.params[ctrl.paramId] = nextNorm;
          });
          ctrl.value = nextNorm;
          ctrl.updateVisual(nextNorm);
          this.notifyHistory();
          this.callbacks.onParamChange?.(ctrl.nodeId, ctrl.paramId, nextNorm);
          if (ctrl.paramId === 'bipolar_mode') {
            for (const control of this.builder.controls) {
              if (control.nodeId !== ctrl.nodeId || control.kind !== 'fader') continue;
              control.updateVisual(control.value);
              // The DSP interprets each row value using the mode when that value is set.
              this.callbacks.onParamChange?.(control.nodeId, control.paramId, control.value);
            }
          }
          const valStr = this.formatControlReadout(ctrl, nextNorm);
          this.focusHud.showOnTarget(
            ctrl.hitMesh,
            this.camera,
            `${ctrl.nodeId.toUpperCase()} · ${ctrl.label}`,
            valStr,
            ctrl.color,
            true
          );
          this.callbacks.onStatusReadout?.(`${ctrl.nodeId}.${ctrl.paramId}: ${valStr}`);
          return true;
        }
        if (enablePointerDrag && ev) {
          // Begin single atomic Undo transaction for the entire continuous knob/fader turn!
          this.history.beginTransaction(this.currentScene, `${ctrl.nodeId}.${ctrl.paramId}`);
          this.dragMode = 'control';
          this.activeControl = ctrl;
          this.dragStartY = ev.clientY;
          this.dragStartVal = ctrl.value;
          return true;
        }
      }
    }

    // 8. Patch Sockets: Start pulling a new cable + illuminate internal LEDs of all valid destination sockets!
    const jackHits = this.raycaster.intersectObjects(this.builder.jackHitMeshes, false);
    if (jackHits.length > 0 && !this.performLock) {
      const key = String(jackHits[0]!.object.userData.jackKey ?? '');
      const jack = this.builder.jackMap.get(key);
      if (jack) {
        this.selectModuleById(jack.nodeId);
        this.activeCableOp = {
          mode: 'new_cable',
          anchorJack: jack,
          clickToClickLatched: !enablePointerDrag,
          colorHex: this.activeSwatchHex,
          ...(xrControllerIndex !== undefined ? { xrControllerIndex } : {})
        };
        if (enablePointerDrag) {
          this.dragMode = 'cable';
        }
        this.refreshCandidateSocketGlows(null);
        this.updateCableGhostFromRay();
        this.callbacks.onStatusReadout?.(
          `PATCHING FROM ${jack.nodeId}.${jack.portId} -> AIM AT GLOWING SOCKET`
        );
        return true;
      }
    }

    // 9. Spatial Gesture Instruments
    const spatialHits = this.raycaster.intersectObjects(
      this.builder.spatialInstruments.map((s) => s.hitMesh),
      false
    );
    if (spatialHits.length > 0) {
      const nid = String(spatialHits[0]!.object.userData.spatialNodeId ?? '');
      const sp = this.builder.spatialInstruments.find((s) => s.nodeId === nid);
      if (sp) {
        this.selectModuleById(sp.nodeId);
        if (this.paintMode) {
          sp.setColor(this.activeSwatchHex);
          return true;
        }
        if (sp.typeId === 'SpatialPercPads') {
          this.callbacks.onParamChange?.(sp.nodeId, 'strike_vel', 0.92);
          setTimeout(() => this.callbacks.onParamChange?.(sp.nodeId, 'strike_vel', 0.0), 40);
          this.callbacks.onStatusReadout?.(`STRUCK SPATIAL PERC POD (${sp.nodeId})`);
          return true;
        }
        if (enablePointerDrag && ev) {
          this.history.beginTransaction(this.currentScene, `SPATIAL ${sp.nodeId}`);
          this.dragMode = 'spatial';
          this.activeSpatial = sp;
          this.dragStartX = ev.clientX;
          this.dragStartY = ev.clientY;
          const mod = this.currentScene.modules.find((m) => m.id === sp.nodeId);
          this.spatialStartOx = mod?.params.orb_x ?? 0.5;
          this.spatialStartOy = mod?.params.orb_y ?? 0.5;
          this.spatialStartOz = mod?.params.orb_z ?? 0.5;
          if (sp.typeId === 'AirRibbonTheremin') {
            const rootWorld = sp.root.getWorldPosition(this.tmpSpatialVec);
            const normal = new THREE.Vector3(0, 0, 1).applyQuaternion(sp.root.getWorldQuaternion(this.tmpQuat)).normalize();
            this.spatialPlane.setFromNormalAndCoplanarPoint(normal, rootWorld);
            const localPt = spatialHits[0]!.point.clone();
            sp.root.worldToLocal(localPt);
            const px = Math.max(0, Math.min(1, 0.5 + localPt.x / 0.26));
            const hy = Math.max(0, Math.min(1, (localPt.y + 0.04) / 0.18));
            const ant = Math.max(0, Math.min(1, 1.0 - Math.max(0, localPt.y) / 0.24));
            this.applySpatialInstrumentValues(sp, px, hy, 0, 0.88, ant, false);
          } else if (sp.typeId === 'SnapshotMorphOrb') {
            this.applySpatialInstrumentValues(sp, this.spatialStartOx, this.spatialStartOy, this.spatialStartOz, 1, undefined, false);
          }
          return true;
        }
      }
    }

    // 10. Clicking a module grab header selects that module
    const mHits = this.raycaster.intersectObjects(this.builder.moduleGrabMeshes, false);
    if (mHits.length > 0) {
      const mid = String(mHits[0]!.object.userData.moduleGrabId ?? '');
      if (mid) {
        this.selectModuleById(mid);
        this.callbacks.onStatusReadout?.(`SELECTED ${mid} (PRESS M FOR MENU)`);
        return true;
      }
    }

    const rackHit = this.findRackHit();
    if (rackHit) {
      const { rackFocusId, rackGrabId } = rackHit.object.userData;
      const rack = this.currentScene.racks?.find((r) => r.id === (rackFocusId ?? rackGrabId));
      if (rack) {
        this.selectRackById(rack.id);
        this.callbacks.onStatusReadout?.(`SELECTED RACK ${rack.title} (CLICK PALETTE TO ADD · M: MENU)`);
        return true;
      }
    }

    return false;
  }

  private beginDesktopMovePlane(objPos: THREE.Vector3, hitPoint: THREE.Vector3): void {
    this.camera.getWorldDirection(this.tmpCamFwd);
    this.movePlane.setFromNormalAndCoplanarPoint(this.tmpCamFwd.clone().negate(), objPos);
    this.moveOffset.copy(objPos).sub(hitPoint);
  }

  private updateGrabFocusHud(): void {
    const modId = this.movingModuleId ?? this.xrMovingModuleId;
    if (modId) {
      const mv = this.builder.movableModules.get(modId);
      if (mv) {
        this.focusHud.showOnTarget(
          mv.hitMesh,
          this.camera,
          modId.toUpperCase(),
          'MOVING · RELEASE TO SNAP',
          STUDIO_PALETTE_5[2].hex,
          true
        );
        return;
      }
    }
    const rackId = this.movingRackId ?? this.xrMovingRackId;
    if (rackId) {
      const rEntry = this.builder.movableRacks.get(rackId);
      if (rEntry) {
        const rack = this.currentScene?.racks?.find((r) => r.id === rackId);
        this.focusHud.showOnTarget(
          rEntry.hitMeshes[0] ?? rEntry.group,
          this.camera,
          `RACK ${(rack?.title ?? rackId).toUpperCase()}`,
          'MOVING · RELEASE TO DROP',
          STUDIO_PALETTE_5[2].hex,
          true
        );
        return;
      }
    }
    this.focusHud.hide();
  }

  private translateHeldDesktopObject(delta: THREE.Vector3): void {
    if (!this.currentScene || delta.lengthSq() < 1e-12) return;
    if (this.dragMode === 'move_module' && this.movingModuleId) {
      this.movePlane.translate(delta);
      const mv = this.builder.movableModules.get(this.movingModuleId);
      const mod = this.currentScene.modules.find((m) => m.id === this.movingModuleId);
      if (mv && mod) {
        const nextY = Math.max(0.25, mv.root.position.y + delta.y);
        mv.root.position.set(mv.root.position.x + delta.x, nextY, mv.root.position.z + delta.z);
        mod.position = [mv.root.position.x, mv.root.position.y, mv.root.position.z];
        this.builder.syncInstanceMatrices();
        this.cables3D.refreshTransforms(this.builder.jackMap);
        this.updateGrabFocusHud();
      }
    } else if (this.dragMode === 'move_rack' && this.movingRackId) {
      this.movePlane.translate(delta);
      const rEntry = this.builder.movableRacks.get(this.movingRackId);
      const rack = this.currentScene.racks?.find((r) => r.id === this.movingRackId);
      if (rEntry && rack) {
        const nextY = Math.max(1.06, rEntry.group.position.y + delta.y);
        rEntry.group.position.set(rEntry.group.position.x + delta.x, nextY, rEntry.group.position.z + delta.z);
        rack.position = [rEntry.group.position.x, rEntry.group.position.y, rEntry.group.position.z];
        propagateRackTransformToModules(this.currentScene, rack);
        this.builder.syncInstanceMatrices();
        this.cables3D.refreshTransforms(this.builder.jackMap);
        this.syncTargetRackUI();
        this.updateGrabFocusHud();
      }
    }
  }

  private bindInputHandlers(): void {
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    this.canvas.addEventListener('pointerdown', (e) => {
      this.camPresetLerping = false;
      this.pointerDownX = e.clientX;
      this.pointerDownY = e.clientY;
      this.setRayFromPointer(e);

      // Right-click cancels active cable op, deletes hit cable/plug, or opens Context Menu on module/rack!
      if (e.button === 2) {
        if (this.activeCableOp) {
          this.cancelActiveCableOp();
          this.callbacks.onStatusReadout?.('CABLE PATCH CANCELLED');
          return;
        }
        if (!this.performLock) {
          const plugHits = this.raycaster.intersectObjects(this.cables3D.plugHitMeshes, false);
          const plugCid = plugHits[0]?.object?.userData?.cableId as string | undefined;
          const tubeHits = this.raycaster.intersectObjects(this.cables3D.group.children, true);
          const cid = plugCid ?? (tubeHits[0]?.object?.userData?.cableId as string | undefined);
          if (cid) {
            this.deleteCableById(cid);
            return;
          }
        }
        const hovered = this.resolveHoveredEntityFromRay();
        this.toggleContextMenu(hovered ?? undefined);
        return;
      }

      if (e.button === 1) {
        e.preventDefault();
        if (this.triggerPrimaryHit(true, e)) {
          this.canvas.setPointerCapture(e.pointerId);
        }
        return;
      }

      // Mobile explicit 300ms double-tap reset & 500ms long-press (delete cable / open object context menu)
      this.clearMobileLongPress();
      if (e.pointerType === 'touch' && e.button === 0) {
        const now = performance.now();
        const ctrlHits = this.raycaster.intersectObjects(this.builder.controlHitMeshes, false);
        const hitCtrlKey = ctrlHits.length > 0 ? String(ctrlHits[0]!.object.userData.controlKey ?? '') : '';
        if (
          hitCtrlKey &&
          hitCtrlKey === this.lastTouchTapKey &&
          now - this.lastTouchTapMs <= 300 &&
          Math.hypot(e.clientX - this.lastTouchTapX, e.clientY - this.lastTouchTapY) < 28
        ) {
          this.lastTouchTapKey = null;
          this.lastTouchTapMs = 0;
          const ctrl = this.builder.controlsByKey.get(hitCtrlKey);
          if (ctrl && (ctrl.kind === 'dial' || ctrl.kind === 'fader')) {
            this.resetControlToDefault(ctrl);
            return;
          }
        } else {
          this.lastTouchTapKey = hitCtrlKey || null;
          this.lastTouchTapMs = hitCtrlKey ? now : 0;
          this.lastTouchTapX = e.clientX;
          this.lastTouchTapY = e.clientY;
        }

        // Schedule 500ms long-press for cable delete or module/rack context menu
        const lpPlugHits = this.raycaster.intersectObjects(this.cables3D.plugHitMeshes, false);
        const lpPlugCid = lpPlugHits[0]?.object?.userData?.cableId as string | undefined;
        const lpTubeHits = this.raycaster.intersectObjects(this.cables3D.group.children, true);
        const lpCableId = lpPlugCid ?? (lpTubeHits[0]?.object?.userData?.cableId as string | undefined);
        const lpEntity = !lpCableId ? this.resolveHoveredEntityFromRay() : null;
        if (lpCableId || lpEntity) {
          this.mobileLongPressTimer = setTimeout(() => {
            this.mobileLongPressTimer = null;
            this.dragMode = null;
            if (lpCableId && !this.performLock) {
              this.deleteCableById(lpCableId);
            } else if (lpEntity) {
              this.toggleContextMenu(lpEntity);
            }
          }, 500);
        }
      }

      if (!this.triggerPrimaryHit(true, e)) {
        this.dragMode = 'orbit';
        this.dragStartX = e.clientX;
        this.dragStartY = e.clientY;
      }
      this.canvas.setPointerCapture(e.pointerId);
    });

    this.canvas.addEventListener('pointermove', (e) => {
      if (this.mobileLongPressTimer && Math.hypot(e.clientX - this.pointerDownX, e.clientY - this.pointerDownY) > 12) {
        this.clearMobileLongPress();
      }
      this.setRayFromPointer(e);

      if (this.pendingPaletteCard && this.currentScene) {
        const dragPx = Math.hypot(e.clientX - this.pendingPaletteCard.downX, e.clientY - this.pendingPaletteCard.downY);
        if (dragPx >= 7) {
          const pending = this.pendingPaletteCard;
          this.pendingPaletteCard = null;
          if (this.contextMenu3D.isOpen) {
            this.contextMenu3D.close();
          }
          if (pending.spec.kind === 'rack') {
            const rack = this.spawnRackInFront();
            if (rack) {
              this.history.beginTransaction(this.currentScene, `MOVE RACK ${rack.id}`);
              this.dragMode = 'move_rack';
              this.movingRackId = rack.id;
              const rGroup = this.builder.movableRacks.get(rack.id)?.group;
              if (rGroup) this.beginDesktopMovePlane(rGroup.position, pending.hitPoint);
            }
          } else {
            const mod = this.spawnModuleAt(pending.spec, pending.hitPoint);
            if (mod) {
              this.history.beginTransaction(this.currentScene, `MOVE ${mod.id}`);
              this.detachModuleFromRack(mod.id);
              this.dragMode = 'move_module';
              this.movingModuleId = mod.id;
              const mv = this.builder.movableModules.get(mod.id);
              if (mv) this.beginDesktopMovePlane(mv.root.position, pending.hitPoint);
            }
          }
        } else {
          return;
        }
      }

      if (this.activeCableOp && !this.dragMode) {
        this.updateCableGhostFromRay();
        this.updateHoverFocus(false);
        return;
      }

      if (!this.dragMode) {
        const now = performance.now();
        if (now - this.lastHoverRaycastMs >= 28) {
          this.lastHoverRaycastMs = now;
          this.updateHoverFocus(false);
        }
        return;
      }

      if (this.dragMode === 'control' && this.activeControl) {
        const dy = this.dragStartY - e.clientY;
        const scale = e.shiftKey ? 340 : 120;
        const rawNext = Math.max(0, Math.min(1, this.dragStartVal + dy / scale));
        // Magnetic 12-o'clock center detent for bipolar knobs (Shift bypasses for fine-tuning)
        const next = this.activeControl.bipolar && !e.shiftKey && Math.abs(rawNext - 0.5) < 0.025 ? 0.5 : rawNext;
        this.activeControl.value = next;
        this.activeControl.updateVisual(next);
        if (this.currentScene) {
          const mod = this.currentScene.modules.find((m) => m.id === this.activeControl!.nodeId);
          if (mod) mod.params[this.activeControl.paramId] = next;
        }
        this.callbacks.onParamChange?.(this.activeControl.nodeId, this.activeControl.paramId, next);
        const valStr = this.formatControlReadout(this.activeControl, next);
        this.callbacks.onStatusReadout?.(`${this.activeControl.nodeId}.${this.activeControl.paramId}: ${valStr}`);
        this.updateHoverFocus(false);
      } else if (this.dragMode === 'move_module' && this.movingModuleId && this.currentScene) {
        const pt = new THREE.Vector3();
        if (this.raycaster.ray.intersectPlane(this.movePlane, pt)) {
          pt.add(this.moveOffset);
          const mv = this.builder.movableModules.get(this.movingModuleId);
          const mod = this.currentScene.modules.find((m) => m.id === this.movingModuleId);
          if (mv && mod) {
            mv.root.position.set(pt.x, Math.max(0.25, pt.y), pt.z);
            mod.position = [mv.root.position.x, mv.root.position.y, mv.root.position.z];
            this.builder.syncInstanceMatrices();
            this.cables3D.refreshTransforms(this.builder.jackMap);
            this.updateGrabFocusHud();
          }
        }
      } else if (this.dragMode === 'move_rack' && this.movingRackId && this.currentScene) {
        const pt = new THREE.Vector3();
        if (this.raycaster.ray.intersectPlane(this.movePlane, pt)) {
          pt.add(this.moveOffset);
          const rEntry = this.builder.movableRacks.get(this.movingRackId);
          const rack = this.currentScene.racks?.find((r) => r.id === this.movingRackId);
          if (rEntry && rack) {
            rEntry.group.position.set(pt.x, Math.max(1.06, pt.y), pt.z);
            rack.position = [rEntry.group.position.x, rEntry.group.position.y, rEntry.group.position.z];
            propagateRackTransformToModules(this.currentScene, rack);
            this.builder.syncInstanceMatrices();
            this.cables3D.refreshTransforms(this.builder.jackMap);
            this.syncTargetRackUI();
            this.updateGrabFocusHud();
          }
        }
      } else if (this.dragMode === 'cable' && this.activeCableOp) {
        this.updateCableGhostFromRay();
        this.updateHoverFocus(false);
      } else if (this.dragMode === 'spatial' && this.activeSpatial) {
        if (this.activeSpatial.typeId === 'SnapshotMorphOrb') {
          const nx = Math.max(0, Math.min(1, this.spatialStartOx + (e.clientX - this.dragStartX) / 220));
          const ny = e.shiftKey
            ? this.spatialStartOy
            : Math.max(0, Math.min(1, this.spatialStartOy - (e.clientY - this.dragStartY) / 220));
          const nz = e.shiftKey
            ? Math.max(0, Math.min(1, this.spatialStartOz - (e.clientY - this.dragStartY) / 220))
            : this.spatialStartOz;
          this.applySpatialInstrumentValues(this.activeSpatial, nx, ny, nz, 1, undefined, false);
        } else if (this.activeSpatial.typeId === 'AirRibbonTheremin') {
          const hitPt = this.tmpSpatialVec;
          if (this.raycaster.ray.intersectPlane(this.spatialPlane, hitPt)) {
            this.activeSpatial.root.worldToLocal(hitPt);
            const px = Math.max(0, Math.min(1, 0.5 + hitPt.x / 0.26));
            const hy = Math.max(0, Math.min(1, (hitPt.y + 0.04) / 0.18));
            const ant = Math.max(0, Math.min(1, 1.0 - Math.max(0, hitPt.y) / 0.24));
            this.applySpatialInstrumentValues(this.activeSpatial, px, hy, 0, 0.88, ant, false);
          }
        }
      } else if (this.dragMode === 'orbit') {
        const yaw = this.locomotion.yaw - (e.clientX - this.dragStartX) * 0.005;
        const pitch = this.locomotion.pitch - (e.clientY - this.dragStartY) * 0.004;
        this.locomotion.setLookAngles(yaw, pitch);
        this.dragStartX = e.clientX;
        this.dragStartY = e.clientY;
      }
    });

    this.canvas.addEventListener('pointerup', (e) => {
      this.clearMobileLongPress();
      this.setRayFromPointer(e);

      if (this.pendingPaletteCard) {
        const pending = this.pendingPaletteCard;
        this.pendingPaletteCard = null;
        this.handlePaletteCardSingleClick(pending.spec);
        this.dragMode = null;
        return;
      }

      if (this.dragMode === 'orbit') {
        const movedPx = Math.hypot(e.clientX - this.pointerDownX, e.clientY - this.pointerDownY);
        if (movedPx < 6) {
          this.focusedRackId = null;
          this.setSelectedEntity(null);
        }
      } else if (this.dragMode === 'control' && this.currentScene) {
        if (this.history.commitTransaction(this.currentScene)) {
          this.notifyHistory();
          this.callbacks.onSceneMutated?.();
        }
      } else if (this.dragMode === 'move_module' || this.dragMode === 'move_rack') {
        this.finishGrabDrop(this.movingModuleId, this.movingRackId);
        this.focusHud.hide();
      } else if (this.dragMode === 'cable' && this.activeCableOp) {
        const movedPx = Math.hypot(e.clientX - this.pointerDownX, e.clientY - this.pointerDownY);
        if (this.activeCableOp.mode === 'relocate_cable') {
          this.finishCableOpRelease(true);
        } else {
          // Hold-drag vs Click-to-click (per user rule A2)
          const targetDir = this.activeCableOp.anchorJack.direction === 'output' ? 'input' : 'output';
          const target = this.findTargetJackFromRay(targetDir);
          if (target && target !== this.activeCableOp.anchorJack) {
            this.commitCableConnection(this.activeCableOp.anchorJack, target, this.activeCableOp.colorHex);
            this.cancelActiveCableOp();
          } else if (movedPx < 7) {
            // Clicked once on source socket -> latch into click-to-click mode!
            this.activeCableOp.clickToClickLatched = true;
            this.callbacks.onStatusReadout?.(
              `CABLE PICKED UP (${this.activeCableOp.anchorJack.nodeId}.${this.activeCableOp.anchorJack.portId}) -> CLICK GLOWING SOCKET`
            );
          } else {
            this.cancelActiveCableOp();
          }
        }
      } else if (this.dragMode === 'spatial' && this.currentScene) {
        if (this.activeSpatial?.typeId === 'AirRibbonTheremin') {
          const mod = this.currentScene.modules.find((m) => m.id === this.activeSpatial!.nodeId);
          if (mod) mod.params.pressure = 0.0;
          this.callbacks.onParamChange?.(this.activeSpatial.nodeId, 'pressure', 0.0);
        }
        if (this.history.commitTransaction(this.currentScene)) {
          this.notifyHistory();
          this.callbacks.onSceneMutated?.();
        }
      }

      this.dragMode = null;
      this.activeControl = null;
      this.activeSpatial = null;
      this.movingModuleId = null;
      this.movingRackId = null;
    });

    this.canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        // Mouse wheel while dragging Morph Gimbal adjusts the 3D Z axis smoothly!
        if (this.dragMode === 'spatial' && this.activeSpatial?.typeId === 'SnapshotMorphOrb') {
          this.spatialStartOz = Math.max(0, Math.min(1, this.spatialStartOz - e.deltaY * 0.0012));
          const mod = this.currentScene?.modules.find((m) => m.id === this.activeSpatial!.nodeId);
          const ox = mod?.params.orb_x ?? this.spatialStartOx;
          const oy = mod?.params.orb_y ?? this.spatialStartOy;
          this.applySpatialInstrumentValues(this.activeSpatial, ox, oy, this.spatialStartOz, 1, undefined, false);
          return;
        }
        if (this.sampleBrowser3D.isOpen) {
          this.setRayFromPointer(e);
          const overBrowser = this.raycaster.intersectObject(this.sampleBrowser3D.backPlate, false);
          if (overBrowser.length > 0) {
            this.sampleBrowser3D.stepPage(e.deltaY > 0 ? 1 : -1);
            return;
          }
        }
        // Scroll over open Hardware Palette flips pages cleanly on desktop!
        if (this.palette3D.isOpen) {
          this.setRayFromPointer(e);
          const overPalette = this.raycaster.intersectObject(this.palette3D.backPlate, false);
          if (overPalette.length > 0) {
            this.palette3D.stepPage(e.deltaY > 0 ? 1 : -1);
            return;
          }
        }
        const forward = new THREE.Vector3();
        this.camera.getWorldDirection(forward);
        const delta = forward.multiplyScalar(-e.deltaY * 0.0012);
        this.locomotion.rigGroup.position.add(delta);
        this.translateHeldDesktopObject(delta);
      },
      { passive: false }
    );

    // Two-finger mobile touch: parallel pan + pinch dolly
    const readTwoTouch = (touches: TouchList) => {
      const t0 = touches[0]!;
      const t1 = touches[1]!;
      return {
        midX: (t0.clientX + t1.clientX) * 0.5,
        midY: (t0.clientY + t1.clientY) * 0.5,
        dist: Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY)
      };
    };

    this.canvas.addEventListener(
      'touchstart',
      (e) => {
        if (e.touches.length >= 2) {
          this.clearMobileLongPress();
        }
        if (e.touches.length === 2) {
          e.preventDefault();
          if (this.dragMode === 'orbit') this.dragMode = null;
          this.touchPanActive = true;
          const info = readTwoTouch(e.touches);
          this.touchMidX = info.midX;
          this.touchMidY = info.midY;
          this.touchPinchDist = info.dist;
        }
      },
      { passive: false }
    );

    this.canvas.addEventListener(
      'touchmove',
      (e) => {
        if (this.touchPanActive && e.touches.length === 2) {
          e.preventDefault();
          const info = readTwoTouch(e.touches);
          const dDist = info.dist - this.touchPinchDist;
          this.touchMidX = info.midX;
          this.touchMidY = info.midY;
          this.touchPinchDist = info.dist;

          this.camera.getWorldQuaternion(this.tmpQuat);
          const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(this.tmpQuat);
          const zoomDelta = fwd.multiplyScalar(dDist * 0.0036);
          this.locomotion.rigGroup.position.add(zoomDelta);
          this.translateHeldDesktopObject(zoomDelta);
        }
      },
      { passive: false }
    );

    const endTouchPan = (e: TouchEvent) => {
      if (e.touches.length < 2) {
        this.touchPanActive = false;
      }
    };
    this.canvas.addEventListener('touchend', endTouchPan);
    this.canvas.addEventListener('touchcancel', endTouchPan);

    window.addEventListener('keydown', (e) => {
      if ((e.target as HTMLElement)?.tagName === 'TEXTAREA' || (e.target as HTMLElement)?.tagName === 'INPUT') {
        return;
      }

      // Mirror desktop keyboard typing when 3D Virtual Billboard Keyboard is open
      if (this.keyboard3D.isOpen) {
        e.preventDefault();
        if (e.key === 'Enter') this.keyboard3D.pressKey('OK');
        else if (e.key === 'Escape') this.keyboard3D.pressKey('CANCEL');
        else if (e.key === 'Backspace') this.keyboard3D.pressKey('BKSP');
        else if (e.key === ' ') this.keyboard3D.pressKey('SPACE');
        else if (e.key.length === 1) this.keyboard3D.pressKey(e.key);
        return;
      }

      // Undo / Redo keyboard shortcuts (Cmd/Ctrl+Z, Cmd/Ctrl+Shift+Z, Cmd/Ctrl+Y)
      if (e.metaKey || e.ctrlKey) {
        if (e.code === 'KeyZ') {
          e.preventDefault();
          if (e.shiftKey) this.redo();
          else this.undo();
          return;
        }
        if (e.code === 'KeyY') {
          e.preventDefault();
          this.redo();
          return;
        }
      }

      if (e.code === 'Escape') {
        if (this.activeCableOp) {
          this.cancelActiveCableOp();
          this.callbacks.onStatusReadout?.('CABLE PATCH CANCELLED');
          return;
        }
        if (this.contextMenu3D.isOpen) {
          this.contextMenu3D.close();
          return;
        }
        if (this.sampleBrowser3D.isOpen) {
          this.closeSampleBrowser();
          return;
        }
        if (this.systemMenu3D.isOpen) {
          this.systemMenu3D.close();
          return;
        }
        if (this.palette3D.isOpen) {
          this.togglePalette(false);
          return;
        }
      }

      // Delete held cable while relocating (Grip + X / Delete / Backspace)
      if ((e.code === 'KeyX' || e.code === 'Delete' || e.code === 'Backspace') && this.activeCableOp?.mode === 'relocate_cable') {
        e.preventDefault();
        this.deleteHeldCable();
        return;
      }

      if (e.code === 'KeyM') {
        e.preventDefault();
        this.toggleContextMenu();
        return;
      }
      if (e.code === 'Tab') {
        e.preventDefault();
        this.togglePalette();
        return;
      }
      if (e.code === 'KeyH') {
        e.preventDefault();
        this.cycleCableVisibility();
        return;
      }
      if (e.code === 'KeyP') {
        e.preventDefault();
        this.togglePaintMode();
        return;
      }
      if (e.code >= 'Digit1' && e.code <= 'Digit5') {
        const swatchIdx = Number(e.code.slice(5)) - 1;
        this.selectPaintSwatchByIndex(swatchIdx);
        return;
      }
      if (e.code === 'BracketLeft' && this.palette3D.isOpen) {
        this.palette3D.stepPage(-1);
        return;
      }
      if (e.code === 'BracketRight' && this.palette3D.isOpen) {
        this.palette3D.stepPage(1);
        return;
      }
      this.keysHeld.add(e.code);
    });

    window.addEventListener('keyup', (e) => {
      this.keysHeld.delete(e.code);
    });

    this.canvas.addEventListener('dblclick', (e) => {
      if (this.keyboard3D.isOpen || this.systemMenu3D.isOpen || this.contextMenu3D.isOpen) return;
      this.setRayFromPointer(e);
      const ctrlHits = this.raycaster.intersectObjects(this.builder.controlHitMeshes, false);
      if (ctrlHits.length === 0) return;
      const key = String(ctrlHits[0]!.object.userData.controlKey ?? '');
      const ctrl = this.builder.controlsByKey.get(key);
      if (ctrl && (ctrl.kind === 'dial' || ctrl.kind === 'fader')) {
        this.resetControlToDefault(ctrl);
      }
    });
  }

  private clearMobileLongPress(): void {
    if (this.mobileLongPressTimer) {
      clearTimeout(this.mobileLongPressTimer);
      this.mobileLongPressTimer = null;
    }
  }

  private triggerToggleAudio(): void {
    void Promise.resolve(this.callbacks.onRequestToggleAudio?.())
      .then((playing) => {
        if (typeof playing === 'boolean') {
          this.setAudioPlayingState(playing);
          this.callbacks.onStatusReadout?.(playing ? 'AUDIO: GROOVE PLAYING' : 'AUDIO: STOPPED');
        }
      })
      .catch((err) => {
        this.callbacks.onStatusReadout?.(
          `AUDIO ERROR: ${err instanceof Error ? err.message : String(err)}`
        );
      });
  }

  private syncSystemMenuSettings(): void {
    const skin = getStageSkin(this.activeSkinId);
    const swatch = skin.palette5.find((s) => s.hex === this.activeSwatchHex) ?? skin.palette5[0];
    this.systemMenu3D.setDominantHand(this.dominantHand);
    this.systemMenu3D.setPaintState(this.paintMode, swatch.hex, swatch.label);
    this.systemMenu3D.setPerformLock(this.performLock);
  }

  getHandedness(): 'right' | 'left' {
    return this.dominantHand;
  }

  setHandedness(hand: 'right' | 'left'): void {
    this.dominantHand = hand;
    this.syncSystemMenuSettings();
    this.callbacks.onStatusReadout?.(`HANDEDNESS: ${hand.toUpperCase()}-HANDED`);
  }

  togglePaintMode(): boolean {
    this.clearXrControls();
    this.paintMode = !this.paintMode;
    const skin = getStageSkin(this.activeSkinId);
    const swatch = skin.palette5.find((s) => s.hex === this.activeSwatchHex) ?? skin.palette5[0];
    this.syncSystemMenuSettings();
    this.callbacks.onStatusReadout?.(
      this.paintMode ? `PAINT MODE: ON (${swatch.label})` : 'PAINT MODE: OFF'
    );
    return this.paintMode;
  }

  selectPaintSwatchByIndex(index: number): void {
    const skin = getStageSkin(this.activeSkinId);
    const swatch = skin.palette5[((index % skin.palette5.length) + skin.palette5.length) % skin.palette5.length]!;
    this.activeSwatchHex = swatch.hex;
    for (const v of this.xrControllerVisuals) v.setColor(swatch.hex);
    this.swatchPopout3D.show(swatch.hex, this.lastTickSec);
    this.syncSystemMenuSettings();
    this.callbacks.onStatusReadout?.(`PAINT SWATCH: ${swatch.label}`);
  }

  togglePerformLock(): boolean {
    this.performLock = !this.performLock;
    this.syncSystemMenuSettings();
    this.callbacks.onStatusReadout?.(`PERFORM LOCK: ${this.performLock ? 'ON' : 'OFF'}`);
    return this.performLock;
  }

  private resetControlToDefault(ctrl: InteractiveControl3D): void {
    if (!this.currentScene) return;
    const targetVal = ctrl.bipolar ? 0.5 : ctrl.defaultValue;
    this.history.recordMutation(this.currentScene, `RESET ${ctrl.nodeId}.${ctrl.paramId}`, () => {
      const mod = this.currentScene!.modules.find((m) => m.id === ctrl.nodeId);
      if (mod) mod.params[ctrl.paramId] = targetVal;
    });
    ctrl.value = targetVal;
    ctrl.updateVisual(targetVal);
    this.callbacks.onParamChange?.(ctrl.nodeId, ctrl.paramId, targetVal);
    this.notifyHistory();
    this.callbacks.onSceneMutated?.();
    const valStr = this.formatControlReadout(ctrl, targetVal);
    this.focusHud.showOnTarget(
      ctrl.hitMesh,
      this.camera,
      `${ctrl.nodeId.toUpperCase()} · ${ctrl.label}`,
      `${valStr} (RESET)`,
      ctrl.color,
      false
    );
    this.callbacks.onStatusReadout?.(`RESET ${ctrl.nodeId}.${ctrl.paramId} -> ${valStr}`);
  }

  private readonly tick = (nowMs: number): void => {
    const dt = (nowMs - this.lastFrame) / 1000;
    const tSec = (nowMs - this.animStart) / 1000;
    this.lastFrame = nowMs;
    this.lastTickSec = tSec;

    const presenting = this.renderer.xr.isPresenting;

    if (presenting && this.xrControllers.length >= 2) {
      // Update 1-Euro smoothed world poses for both XR controllers
      for (let ci = 0; ci < 2; ci++) {
        const c = this.xrControllers[ci]!;
        if (c.visible) {
          c.getWorldPosition(this.tmpVecA);
          c.getWorldQuaternion(this.tmpQuat);
          this.xrControllerSmoothers[ci]!.filterPose(
            this.tmpVecA,
            this.tmpQuat,
            dt,
            this.xrSmoothedPos[ci]!,
            this.xrSmoothedQuat[ci]!
          );
          this.xrSmoothedValid[ci] = true;
        } else {
          this.xrSmoothedValid[ci] = false;
          this.xrControllerSmoothers[ci]!.reset();
        }
      }

      const domHand = this.dominantHand;
      const offHand = domHand === 'right' ? 'left' : 'right';
      const offIdx = this.getHandedControllerIndex(offHand);
      const domIdx = this.getHandedControllerIndex(domHand);
      const leftIdx = this.getHandedControllerIndex('left');
      const rightIdx = this.getHandedControllerIndex('right');
      const offCtrl = this.xrControllers[offIdx]!;
      const domCtrl = this.xrControllers[domIdx]!;
      const offSrc = this.xrGripInputSources[offIdx]?.handedness === offHand ? this.xrGripInputSources[offIdx] : null;
      const domSrc = this.xrGripInputSources[domIdx]?.handedness === domHand ? this.xrGripInputSources[domIdx] : null;

      if (this.palette3D.isOpen || this.sampleBrowser3D.isOpen) {
        const oPos = this.xrSmoothedValid[offIdx] ? this.xrSmoothedPos[offIdx]! : offCtrl.getWorldPosition(this.tmpVecA);
        const oQuat = this.xrSmoothedValid[offIdx] ? this.xrSmoothedQuat[offIdx]! : offCtrl.getWorldQuaternion(this.tmpQuat);
        this.tmpVecC.set(0, 0.16, -0.08).applyQuaternion(oQuat);
        this.tmpVecA.copy(oPos).add(this.tmpVecC);
        this.camera.getWorldQuaternion(this.tmpQuat);
        this.xrPaletteSmoother.filterPose(this.tmpVecA, this.tmpQuat, dt, this.tmpVecD, this.tmpQuatB);
        if (this.palette3D.isOpen) {
          this.palette3D.attachToPose(this.tmpVecD, this.tmpQuatB);
        }
        if (this.sampleBrowser3D.isOpen) {
          this.sampleBrowser3D.attachToPose(this.tmpVecD, this.tmpQuatB);
        }

        if (this.palette3D.isOpen) {
          const stickX = offSrc?.gamepad?.axes[2] ?? 0;
          if (Math.abs(stickX) > 0.65) {
            if (!this.xrStickLatched) {
              this.palette3D.stepPage(stickX > 0 ? 1 : -1);
              this.xrStickLatched = true;
            }
          } else {
            this.xrStickLatched = false;
          }
        }
      }

      // XR Face Buttons (handedness-aware; right-handed default: Right A/B, Left X/Y)
      const aPressed = Boolean(domSrc?.gamepad?.buttons[4]?.pressed);
      const bPressed = Boolean(domSrc?.gamepad?.buttons[5]?.pressed);
      const xPressed = Boolean(offSrc?.gamepad?.buttons[4]?.pressed);
      const yPressed = Boolean(offSrc?.gamepad?.buttons[5]?.pressed);

      if (aPressed && !this.xrBtnLatched.a) this.undo();
      this.xrBtnLatched.a = aPressed;

      if (bPressed && !this.xrBtnLatched.b) {
        if (!this.resetHeldXrControl(domIdx, domSrc)) {
          this.redo();
        }
      }
      this.xrBtnLatched.b = bPressed;

      if (xPressed && !this.xrBtnLatched.x) {
        if (this.activeCableOp?.mode === 'relocate_cable') {
          this.deleteHeldCable();
        } else {
          this.aimRayFromController(domCtrl);
          this.toggleContextMenu();
        }
      }
      this.xrBtnLatched.x = xPressed;

      if (yPressed && !this.xrBtnLatched.y) {
        if (!this.resetHeldXrControl(offIdx, offSrc)) {
          this.cycleCableVisibility();
        }
      }
      this.xrBtnLatched.y = yPressed;

      // Off-hand Thumbstick Click: Play / Stop Groove
      const offStickClick = Boolean(offSrc?.gamepad?.buttons[3]?.pressed);
      if (offStickClick && !this.xrBtnLatched.offStickBtn) {
        this.triggerToggleAudio();
      }
      this.xrBtnLatched.offStickBtn = offStickClick;

      // Dominant Controller Thumbstick: Click toggles Paint Mode, Left/Right cycles 5-color swatch (or SampleBrowser page)
      const domStickClick = Boolean(domSrc?.gamepad?.buttons[3]?.pressed);
      if (domStickClick && !this.xrBtnLatched.rightStickBtn) {
        this.togglePaintMode();
      }
      this.xrBtnLatched.rightStickBtn = domStickClick;

      const domStickX = domSrc?.gamepad?.axes[2] ?? 0;
      if (Math.abs(domStickX) > 0.65) {
        if (!this.xrRightStickLatched) {
          if (this.sampleBrowser3D.isOpen) {
            this.sampleBrowser3D.stepPage(domStickX > 0 ? 1 : -1);
          } else {
            this.cyclePaintSwatch(domStickX > 0 ? 1 : -1);
          }
          this.xrRightStickLatched = true;
        }
      } else {
        this.xrRightStickLatched = false;
      }

      // Off-hand Thumbstick Y: Push Up -> Off-hand Drumstick, Pull Down -> Off-hand Control Ray (independent per hand)
      const offStickY = offSrc?.gamepad?.axes[3] ?? 0;
      if (offStickY < -0.65) {
        if (!this.xrLeftStickYLatched && this.xrControllerModes[offIdx] !== 'drumstick') {
          this.releaseXrSpatialOp(offIdx);
          this.releaseXrControl(offIdx);
          if (this.activeCableOp?.xrControllerIndex === offIdx) this.cancelActiveCableOp();
          this.setXrControllerMode(offIdx, 'drumstick');
          this.percStrikeDetectors[offIdx]?.reset();
          this.callbacks.onStatusReadout?.(`${offHand.toUpperCase()} CONTROLLER: DRUMSTICK`);
          this.xrLeftStickYLatched = true;
        }
      } else if (offStickY > 0.65) {
        if (!this.xrLeftStickYLatched && this.xrControllerModes[offIdx] === 'drumstick') {
          this.setXrControllerMode(offIdx, 'ray');
          this.percStrikeDetectors[offIdx]?.reset();
          this.callbacks.onStatusReadout?.(`${offHand.toUpperCase()} CONTROLLER: CONTROL RAY`);
          this.xrLeftStickYLatched = true;
        }
      } else {
        this.xrLeftStickYLatched = false;
      }

      // Dominant Thumbstick Y: SampleBrowser categories when open, otherwise Dominant Drumstick <-> Control Ray
      const domStickY = domSrc?.gamepad?.axes[3] ?? 0;
      if (this.sampleBrowser3D.isOpen) {
        if (Math.abs(domStickY) > 0.65) {
          if (!this.xrRightStickYLatched) {
            this.sampleBrowser3D.stepCategory(domStickY > 0 ? 1 : -1);
            this.xrRightStickYLatched = true;
          }
        } else {
          this.xrRightStickYLatched = false;
        }
      } else if (domStickY < -0.65) {
        if (!this.xrRightStickYLatched && this.xrControllerModes[domIdx] !== 'drumstick') {
          this.releaseXrSpatialOp(domIdx);
          this.releaseXrControl(domIdx);
          if (this.activeCableOp?.xrControllerIndex === domIdx) this.cancelActiveCableOp();
          this.setXrControllerMode(domIdx, 'drumstick');
          this.percStrikeDetectors[domIdx]?.reset();
          this.callbacks.onStatusReadout?.(`${domHand.toUpperCase()} CONTROLLER: DRUMSTICK`);
          this.xrRightStickYLatched = true;
        }
      } else if (domStickY > 0.65) {
        if (!this.xrRightStickYLatched && this.xrControllerModes[domIdx] === 'drumstick') {
          this.setXrControllerMode(domIdx, 'ray');
          this.percStrikeDetectors[domIdx]?.reset();
          this.callbacks.onStatusReadout?.(`${domHand.toUpperCase()} CONTROLLER: CONTROL RAY`);
          this.xrRightStickYLatched = true;
        }
      } else {
        this.xrRightStickYLatched = false;
      }

      // Update floating color swatch pop-out above dominant controller
      this.swatchPopout3D.setPinned(this.paintMode, this.activeSwatchHex);
      if (domCtrl.visible) {
        const dPos = this.xrSmoothedValid[domIdx] ? this.xrSmoothedPos[domIdx]! : domCtrl.getWorldPosition(this.tmpVecA);
        this.tmpVecC.copy(dPos).add(this.tmpVecB.set(0, 0.085, -0.02));
        this.camera.getWorldQuaternion(this.tmpQuat);
        this.swatchPopout3D.update(tSec, this.tmpVecC, this.tmpQuat);
      } else {
        this.swatchPopout3D.group.visible = false;
      }

      // Dual-hand drumstick velocity strike detection against SpatialPercPads normal planes
      const percTargets =
        this.xrControllerModes[leftIdx] === 'drumstick' || this.xrControllerModes[rightIdx] === 'drumstick'
          ? this.cachedPercTargets
          : null;
      if (percTargets && percTargets.length > 0) {
        for (let hi = 0; hi < 2; hi++) {
          const ci = hi === 0 ? leftIdx : rightIdx;
          const ctrl = this.xrControllers[ci];
          const visual = this.xrControllerVisuals[ci];
          const detector = this.percStrikeDetectors[ci];
          if (!ctrl?.visible || !visual || !detector || this.xrControllerModes[ci] !== 'drumstick') continue;
          visual.getDrumstickTipWorldPosition(this.tmpVecA);
          const strikes = detector.sample(this.tmpVecA, percTargets, dt, tSec);
          const handSrc = ci === domIdx ? domSrc : offSrc;
          const handTag = ci === leftIdx ? 'L' : 'R';
          for (const strike of strikes) {
            this.callbacks.onParamChange?.(strike.nodeId, 'strike_vel', strike.velocityNorm);
            setTimeout(() => this.callbacks.onParamChange?.(strike.nodeId, 'strike_vel', 0.0), 35);
            const actuator = (handSrc?.gamepad as (Gamepad & {
              hapticActuators?: Array<{ pulse?: (v: number, d: number) => void }>
            }) | undefined)?.hapticActuators?.[0];
            actuator?.pulse?.(strike.velocityNorm, 24);
            this.callbacks.onStatusReadout?.(
              `PERC STRIKE [${handTag}] (${strike.nodeId}) · ${Math.round(strike.velocityNorm * 100)}%`
            );
          }
        }
      }

      if (this.xrLocomotionGrab) {
        domCtrl.getWorldPosition(this.tmpVecA);
        this.locomotion.updateWorldGrab(this.tmpVecA, dt);
      } else if (this.activeCableOp) {
        const index = this.activeCableOp.xrControllerIndex ?? domIdx;
        this.aimRayFromController(this.xrControllers[index]!);
        this.updateCableGhostFromRay();
        this.updateHoverFocus(true);
      } else if (this.xrMovingModuleId && this.currentScene) {
        this.aimRayFromController(domCtrl);
        this.raycaster.ray.at(this.xrMoveDist, this.tmpVecA);
        const mv = this.builder.movableModules.get(this.xrMovingModuleId);
        const mod = this.currentScene.modules.find((m) => m.id === this.xrMovingModuleId);
        if (mv && mod) {
          if (this.moveRotationLock) {
            this.tmpQuatB.copy(mv.root.quaternion);
          } else {
            computeRayNormalPlaneQuaternion(
              this.raycaster.ray.direction,
              this.xrSmoothedValid[domIdx] ? this.xrSmoothedQuat[domIdx]! : domCtrl.getWorldQuaternion(this.tmpQuat),
              this.tmpQuatB
            );
          }
          this.xrMoveSmoother.filterPose(this.tmpVecA, this.tmpQuatB, dt, this.tmpVecD, this.tmpQuat);
          mv.root.position.set(this.tmpVecD.x, Math.max(0.25, this.tmpVecD.y), this.tmpVecD.z);
          mod.position = [mv.root.position.x, mv.root.position.y, mv.root.position.z];
          if (!this.moveRotationLock) {
            mv.root.quaternion.copy(this.tmpQuat);
            this.tmpEuler.setFromQuaternion(this.tmpQuat, 'XYZ');
            mod.rotation = [this.tmpEuler.x, this.tmpEuler.y, this.tmpEuler.z];
          }
          this.builder.syncInstanceMatrices();
          this.cables3D.refreshTransforms(this.builder.jackMap);
          this.updateGrabFocusHud();
        }
      } else if (this.xrMovingRackId && this.currentScene) {
        this.aimRayFromController(domCtrl);
        this.raycaster.ray.at(this.xrMoveDist, this.tmpVecA);
        const rEntry = this.builder.movableRacks.get(this.xrMovingRackId);
        const rack = this.currentScene.racks?.find((r) => r.id === this.xrMovingRackId);
        if (rEntry && rack) {
          if (this.moveRotationLock) {
            this.tmpQuatB.copy(rEntry.group.quaternion);
          } else {
            computeRayNormalPlaneQuaternion(
              this.raycaster.ray.direction,
              this.xrSmoothedValid[domIdx] ? this.xrSmoothedQuat[domIdx]! : domCtrl.getWorldQuaternion(this.tmpQuat),
              this.tmpQuatB
            );
          }
          this.xrMoveSmoother.filterPose(this.tmpVecA, this.tmpQuatB, dt, this.tmpVecD, this.tmpQuat);
          rEntry.group.position.set(this.tmpVecD.x, Math.max(1.06, this.tmpVecD.y), this.tmpVecD.z);
          rack.position = [rEntry.group.position.x, rEntry.group.position.y, rEntry.group.position.z];
          if (!this.moveRotationLock) {
            rEntry.group.quaternion.copy(this.tmpQuat);
            this.tmpEuler.setFromQuaternion(this.tmpQuat, 'XYZ');
            rack.rotation = [this.tmpEuler.x, this.tmpEuler.y, this.tmpEuler.z];
          }
          propagateRackTransformToModules(this.currentScene, rack);
          this.builder.syncInstanceMatrices();
          this.cables3D.refreshTransforms(this.builder.jackMap);
          this.syncTargetRackUI();
          this.updateGrabFocusHud();
        }
      }

      // Active WebXR controller spatial instrument gestures (Morph Gimbal 3D & Ribbon Bridge) run at full 120Hz
      for (let ci = 0; ci < 2; ci++) {
        if (this.xrSpatialOps[ci]?.source === 'controller' && this.xrControllers[ci]) {
          this.updateXrSpatialOp(ci, this.xrControllers[ci]!);
        }
      }

      // Active control gestures run at full 120Hz; idle hover raycasting is throttled to ~30Hz (33ms)
      const shouldHoverRaycast = nowMs - this.lastXrHoverRaycastMs >= 33;
      if (shouldHoverRaycast) this.lastXrHoverRaycastMs = nowMs;

      const otherControl = this.updateXrControl(1 - domIdx, shouldHoverRaycast);
      const domControl = this.updateXrControl(domIdx, shouldHoverRaycast);
      this.updateXrHandTracking(dt, tSec, domIdx, offIdx);
      const anySpatialActive = Boolean(this.xrSpatialOps[0] || this.xrSpatialOps[1]);
      if (!this.xrLocomotionGrab && !this.activeCableOp && !this.xrMovingModuleId && !this.xrMovingRackId && !anySpatialActive) {
        const activeGestureControl = this.xrGestures[domIdx]?.control ?? this.xrGestures[1 - domIdx]?.control;
        const focusedControl = activeGestureControl ?? domControl ?? otherControl;
        if (focusedControl) {
          if (activeGestureControl || shouldHoverRaycast) {
            this.focusHud.showOnTarget(
              focusedControl.hitMesh,
              this.camera,
              `${focusedControl.nodeId.toUpperCase()} · ${focusedControl.label}`,
              this.formatControlReadout(focusedControl, focusedControl.value),
              focusedControl.color,
              Boolean(activeGestureControl)
            );
          }
        } else if (shouldHoverRaycast) {
          if (domCtrl.visible) {
            this.aimRayFromController(domCtrl);
            this.updateHoverFocus(true);
          } else if (offCtrl.visible) {
            this.aimRayFromController(offCtrl);
            this.updateHoverFocus(true);
          } else {
            this.focusHud.hide();
          }
        }
      }
    }

    if (this.camPresetLerping) {
      this.locomotion.rigGroup.position.lerp(this.camTargetPos, 0.1);
      const yNext = this.locomotion.yaw + (this.camTargetYaw - this.locomotion.yaw) * 0.1;
      const pNext = this.locomotion.pitch + (this.camTargetPitch - this.locomotion.pitch) * 0.1;
      this.locomotion.setLookAngles(yNext, pNext);
      if (this.locomotion.rigGroup.position.distanceTo(this.camTargetPos) < 0.01) {
        this.camPresetLerping = false;
      }
    }

    const input = this.zeroGInput;
    input.forward = (this.keysHeld.has('KeyW') || this.keysHeld.has('ArrowUp') ? 1 : 0) -
      (this.keysHeld.has('KeyS') || this.keysHeld.has('ArrowDown') ? 1 : 0);
    input.right =
      this.uiStrafeThrust +
      (this.keysHeld.has('KeyD') || this.keysHeld.has('ArrowRight') ? 1 : 0) -
      (this.keysHeld.has('KeyA') || this.keysHeld.has('ArrowLeft') ? 1 : 0);
    input.ascend =
      this.uiAscendThrust +
      (this.keysHeld.has('KeyE') || this.keysHeld.has('Space') ? 1 : 0) -
      (this.keysHeld.has('KeyQ') || this.keysHeld.has('KeyC') ? 1 : 0);
    input.boost = this.keysHeld.has('ShiftLeft') || this.keysHeld.has('ShiftRight');

    if (!this.keyboard3D.isOpen && (input.forward !== 0 || input.right !== 0 || input.ascend !== 0 || this.locomotion.velocity.lengthSq() > 1e-5)) {
      this.tmpVecA.copy(this.locomotion.rigGroup.position);
      this.locomotion.step(input, dt);
      if (this.dragMode === 'move_module' || this.dragMode === 'move_rack') {
        this.tmpVecB.copy(this.locomotion.rigGroup.position).sub(this.tmpVecA);
        this.translateHeldDesktopObject(this.tmpVecB);
      }
    }

    if (!presenting) {
      this.locomotion.applyRotationToCamera(this.camera);
      if (this.palette3D.isOpen) {
        this.positionDesktopPalette();
      }
      if (this.contextMenu3D.isOpen) {
        this.positionOverlayBillboard(this.contextMenu3D.group, 0.0, 0.02, -0.62);
      }
      if (this.systemMenu3D.isOpen) {
        this.positionSystemMenu();
      }
      if (this.sampleBrowser3D.isOpen) {
        this.positionOverlayBillboard(this.sampleBrowser3D.group, 0.0, 0.02, -0.76);
      }
      if (this.keyboard3D.isOpen) {
        this.positionOverlayBillboard(this.keyboard3D.group, 0.0, -0.02, -0.64);
      }
    }

    // SampleBrowser3D auditions strictly on Click / Trigger (no hover auto-preview)

    if (this.callbacks.onSpatialPoseFrame && nowMs - this.lastSpatialPoseMs >= 33) {
      this.lastSpatialPoseMs = nowMs;
      this.camera.getWorldPosition(this.tmpCamPos);
      this.camera.getWorldDirection(this.tmpCamFwd);
      this.tmpCamUp.set(0, 1, 0).applyQuaternion(this.camera.getWorldQuaternion(this.tmpQuat)).normalize();
      const [spkL, spkR] = this.builder.getSpeakerWorldPositions();
      const q = (v: number) => Math.round(v * 500);
      const hash = `${q(this.tmpCamPos.x)},${q(this.tmpCamPos.y)},${q(this.tmpCamPos.z)}|${q(this.tmpCamFwd.x)},${q(this.tmpCamFwd.y)},${q(this.tmpCamFwd.z)}|${spkL ? `${q(spkL.x)},${q(spkL.y)},${q(spkL.z)}` : ''}|${spkR ? `${q(spkR.x)},${q(spkR.y)},${q(spkR.z)}` : ''}`;
      if (hash !== this.lastSpatialPoseHash) {
        this.lastSpatialPoseHash = hash;
        this.spatialLPos[0] = this.tmpCamPos.x;
        this.spatialLPos[1] = this.tmpCamPos.y;
        this.spatialLPos[2] = this.tmpCamPos.z;
        this.spatialLFwd[0] = this.tmpCamFwd.x;
        this.spatialLFwd[1] = this.tmpCamFwd.y;
        this.spatialLFwd[2] = this.tmpCamFwd.z;
        this.spatialLUp[0] = this.tmpCamUp.x;
        this.spatialLUp[1] = this.tmpCamUp.y;
        this.spatialLUp[2] = this.tmpCamUp.z;
        let outSpkL: [number, number, number] | undefined;
        let outSpkR: [number, number, number] | undefined;
        if (spkL) {
          this.spatialSpkL[0] = spkL.x;
          this.spatialSpkL[1] = spkL.y;
          this.spatialSpkL[2] = spkL.z;
          outSpkL = this.spatialSpkL;
        }
        if (spkR) {
          this.spatialSpkR[0] = spkR.x;
          this.spatialSpkR[1] = spkR.y;
          this.spatialSpkR[2] = spkR.z;
          outSpkR = this.spatialSpkR;
        }
        this.callbacks.onSpatialPoseFrame(
          this.spatialLPos,
          this.spatialLFwd,
          this.spatialLUp,
          outSpkL,
          outSpkR
        );
      }
    }

    const telemetry = this.callbacks.onReadTelemetry?.();
    if (telemetry) {
      this.pushTelemetry(telemetry.rmsL, telemetry.rmsR, telemetry.peakL, telemetry.peakR, telemetry.portVoltages);
    }
    this.updateMotes?.(tSec);
    if (this.currentScene) {
      this.builder.updateTelemetry(
        this.latestRmsL,
        this.latestRmsR,
        this.latestPeakL,
        this.latestPeakR,
        tSec,
        this.latestPortVoltages,
        this.currentScene
      );
      this.cables3D.updateTelemetry(tSec, this.latestPortVoltages, this.builder.jackMap);
    }

    this.palettePreview?.update(this.renderer, this.scene.environment, this.activeSkinId, tSec);
    this.renderer.render(this.scene, this.camera);
  };

  private executePalmDockAction(action: PalmDockAction): void {
    switch (action) {
      case 'toggle_groove':
        this.triggerToggleAudio();
        break;
      case 'toggle_palette':
        this.togglePalette();
        break;
      case 'open_menu':
        this.toggleContextMenu();
        break;
      case 'panic':
        this.triggerPanic();
        break;
      case 'undo':
        this.undo();
        break;
      case 'redo':
        this.redo();
        break;
      case 'cycle_cables':
        this.cycleCableVisibility();
        break;
      case 'toggle_paint':
        this.togglePaintMode();
        break;
    }
  }

  private updateXrHandTracking(dt: number, tSec: number, domIdx: number, offIdx: number): void {
    const anyHand = this.xrIsHandMode[0] || this.xrIsHandMode[1];
    if (!anyHand) {
      this.palmQuickDock3D.setVisible(false);
      return;
    }

    const activeCam: THREE.Camera = this.renderer.xr.getCamera();
    activeCam.getWorldPosition(this.tmpCamPos);
    activeCam.getWorldQuaternion(this.tmpHandQuat);
    const percTargets = this.cachedPercTargets;

    const states = this.xrHandStates;
    states[0] = null;
    states[1] = null;

    for (let ci = 0; ci < 2; ci++) {
      const visual = this.xrHandVisuals[ci];
      if (!this.xrIsHandMode[ci] || !visual) {
        if (visual) visual.group.visible = false;
        continue;
      }
      const hand = this.xrHands[ci];
      const joints = hand?.joints;
      if (!joints || !joints['wrist'] || !joints['index-finger-tip'] || !joints['thumb-tip']) {
        visual.group.visible = false;
        continue;
      }

      const jointMap = this.xrHandJointMaps[ci]!;
      for (const jName in joints) {
        const jSpace = joints[jName as XRHandJoint];
        if (!jSpace) continue;
        let v = jointMap.get(jName);
        if (!v) {
          v = new THREE.Vector3();
          jointMap.set(jName, v);
        }
        jSpace.getWorldPosition(v);
      }

      const wristPos = jointMap.get('wrist');
      const thumbTip = jointMap.get('thumb-tip');
      const indexTip = jointMap.get('index-finger-tip');
      const middleTip = jointMap.get('middle-finger-tip');
      const ringTip = jointMap.get('ring-finger-tip');
      const pinkyTip = jointMap.get('pinky-finger-tip');
      const indexMcp = jointMap.get('index-finger-metacarpal');
      const middleMcp = jointMap.get('middle-finger-metacarpal');
      const pinkyMcp = jointMap.get('pinky-finger-metacarpal');
      if (!wristPos || !thumbTip || !indexTip || !middleTip || !ringTip || !pinkyTip || !indexMcp || !middleMcp || !pinkyMcp) {
        visual.group.visible = false;
        continue;
      }

      joints['wrist'].getWorldQuaternion(this.tmpQuatB);
      const snap: HandJointSnapshot = {
        wrist: wristPos,
        wristQuat: this.tmpQuatB,
        thumbTip,
        indexTip,
        middleTip,
        ringTip,
        pinkyTip,
        indexMcp,
        middleMcp,
        pinkyMcp
      };

      const handSide: 'left' | 'right' =
        this.xrGripInputSources[ci]?.handedness === 'left'
          ? 'left'
          : this.xrGripInputSources[ci]?.handedness === 'right'
            ? 'right'
            : ci === 0
              ? 'left'
              : 'right';

      const detector = this.xrHandDetectors[ci]!;
      const st = detector.update(snap, handSide, this.tmpCamPos, tSec);
      states[ci] = st;
      visual.setColor(this.activeSwatchHex);
      visual.group.visible = true;
      visual.updateFromJoints(jointMap, st, this.tmpHandQuat);

      // 1. Bare-hand SpatialPercPads velocity striking (no drumstick toggle required!)
      if (percTargets.length > 0 && !st.pinching && !st.fistGrabbing) {
        const strikes = this.percStrikeDetectors[ci]!.sample(st.indexTip, percTargets, dt, tSec);
        for (const strike of strikes) {
          this.callbacks.onParamChange?.(strike.nodeId, 'strike_vel', strike.velocityNorm);
          setTimeout(() => this.callbacks.onParamChange?.(strike.nodeId, 'strike_vel', 0.0), 35);
          this.callbacks.onStatusReadout?.(
            `HAND PERC STRIKE (${strike.nodeId}) · ${Math.round(strike.velocityNorm * 100)}%`
          );
        }
      }

      // 1b. Bare-hand AirRibbonTheremin proximity hover & touch play
      if (this.currentScene && !this.xrGestures[ci] && !this.xrSpatialOps[ci]) {
        let activeRibbonId: string | null = null;
        for (const sp of this.builder.spatialInstruments) {
          if (sp.typeId !== 'AirRibbonTheremin') continue;
          const localTip = this.tmpSpatialVec.copy(st.indexTip);
          sp.root.worldToLocal(localTip);
          if (
            Math.abs(localTip.x) <= 0.18 &&
            localTip.y >= -0.04 &&
            localTip.y <= 0.26 &&
            Math.abs(localTip.z) <= 0.14
          ) {
            activeRibbonId = sp.nodeId;
            const px = Math.max(0, Math.min(1, 0.5 + localTip.x / 0.26));
            const hy = Math.max(0, Math.min(1, (localTip.y + 0.02) / 0.22));
            const ant = Math.max(0, Math.min(1, 1.0 - Math.max(0, localTip.y) / 0.26));
            const pr = localTip.y <= 0.07 || st.pinching ? 0.88 : 0.0;
            this.applySpatialInstrumentValues(sp, px, hy, 0, pr, ant, true);
            break;
          }
        }
        const prevRibbon = this.xrHandRibbonActive[ci];
        if (prevRibbon && prevRibbon !== activeRibbonId) {
          const prevMod = this.currentScene.modules.find((m) => m.id === prevRibbon);
          if (prevMod) prevMod.params.pressure = 0.0;
          this.callbacks.onParamChange?.(prevRibbon, 'pressure', 0.0);
          this.focusHud.hide();
        }
        this.xrHandRibbonActive[ci] = activeRibbonId;
      }

      // 2. Direct Index-Fingertip Poke on 16x4 step pads and LED buttons
      if (!st.pinching && !st.fistGrabbing && !this.xrGestures[ci] && this.currentScene) {
        let pokedKey: string | null = null;
        for (const pad of this.builder.stepPads) {
          pad.hitMesh.getWorldPosition(this.tmpHandVec);
          if (this.tmpHandVec.distanceToSquared(st.indexTip) < 0.016 * 0.016) {
            pokedKey = `pad:${pad.nodeId}:${pad.row}:${pad.step}`;
            if (pokedKey !== this.xrHandLastPokedKey[ci] && tSec - (this.xrHandPokeCooldownSec[ci] ?? -10) >= 0.24) {
              this.xrHandLastPokedKey[ci] = pokedKey;
              this.xrHandPokeCooldownSec[ci] = tSec;
              const nextState = (pad.state + 1) % 3;
              pad.setState(nextState, false);
              const mod = this.currentScene.modules.find((m) => m.id === pad.nodeId);
              if (mod?.seqCells?.[pad.row]) {
                mod.seqCells[pad.row]![pad.step] = nextState;
              }
              this.callbacks.onSeqStepChange?.(pad.nodeId, pad.row, pad.step, nextState);
              this.callbacks.onSceneMutated?.();
            }
            break;
          }
        }
        if (!pokedKey) {
          for (const ctrl of this.builder.controls) {
            if (ctrl.kind !== 'led_button') continue;
            ctrl.hitMesh.getWorldPosition(this.tmpHandVec);
            if (this.tmpHandVec.distanceToSquared(st.indexTip) < 0.018 * 0.018) {
              pokedKey = `btn:${ctrl.nodeId}.${ctrl.paramId}`;
              if (pokedKey !== this.xrHandLastPokedKey[ci] && tSec - (this.xrHandPokeCooldownSec[ci] ?? -10) >= 0.28) {
                this.xrHandLastPokedKey[ci] = pokedKey;
                this.xrHandPokeCooldownSec[ci] = tSec;
                const steps = Math.max(2, ctrl.steps);
                const curStep = Math.round(ctrl.value * (steps - 1));
                const nextNorm = ((curStep + 1) % steps) / (steps - 1);
                this.applyXrControlValue(ctrl, nextNorm);
                this.finishXrControlHistory();
              }
              break;
            }
          }
        }
        if (!pokedKey) {
          this.xrHandLastPokedKey[ci] = null;
        }
      }

      // 3. Direct Pinch (Thumb + Index) on Dials & Faders with 70ms release de-jitter & double-pinch reset
      if (st.pinchJustStarted && this.currentScene) {
        let nearestCtrl: InteractiveControl3D | null = null;
        let nearestDistSq = 0.036 * 0.036;
        for (const ctrl of this.builder.controls) {
          if (ctrl.kind !== 'dial' && ctrl.kind !== 'fader') continue;
          ctrl.hitMesh.getWorldPosition(this.tmpHandVec);
          const dSq = this.tmpHandVec.distanceToSquared(st.pinchPoint);
          if (dSq < nearestDistSq) {
            nearestDistSq = dSq;
            nearestCtrl = ctrl;
          }
        }
        if (nearestCtrl && !this.xrGestures.some((g) => g?.control === nearestCtrl)) {
          if (st.doublePinch) {
            this.resetControlToDefault(nearestCtrl);
          } else {
            this.tmpHandRay.origin.copy(st.pinchPoint);
            this.tmpHandRay.direction.set(0, 0, -1).applyQuaternion(st.wristQuat).normalize();
            this.xrGestures[ci] = new XrControlGesture(
              { control: nearestCtrl, near: true, point: st.pinchPoint.clone() },
              this.tmpHandRay,
              st.wristQuat
            );
            detector.clearDeJitter();
            detector.recordControlValue(tSec, nearestCtrl.value);
            this.selectModuleById(nearestCtrl.nodeId);
            this.showXrControlGlow(ci, nearestCtrl, true);
          }
        } else if (!this.xrSpatialOps[ci]) {
          // Bare-hand 3D pinch on SnapshotMorphOrb (Morph Gimbal)
          let nearestOrb: SpatialInstrument3D | null = null;
          let nearestOrbDistSq = 0.18 * 0.18;
          for (const sp of this.builder.spatialInstruments) {
            if (sp.typeId !== 'SnapshotMorphOrb') continue;
            sp.root.getWorldPosition(this.tmpHandVec);
            const dSq = this.tmpHandVec.distanceToSquared(st.pinchPoint);
            if (dSq < nearestOrbDistSq) {
              nearestOrbDistSq = dSq;
              nearestOrb = sp;
            }
          }
          if (nearestOrb) {
            this.beginXrSpatialOp(ci, nearestOrb, 'hand', true, st.pinchPoint);
          }
        }
      } else if (st.pinching && this.xrSpatialOps[ci]?.source === 'hand') {
        const op = this.xrSpatialOps[ci]!;
        const delta = this.tmpSpatialVec2.copy(st.pinchPoint).sub(op.startCtrlWorld);
        const invQ = op.sp.root.getWorldQuaternion(this.tmpQuat).invert();
        delta.applyQuaternion(invQ);
        const nx = op.startOx + delta.x / 0.16;
        const ny = op.startOy + delta.y / 0.16;
        const nz = op.startOz - delta.z / 0.16;
        this.applySpatialInstrumentValues(op.sp, nx, ny, nz, 1, undefined, true);
      } else if (st.pinchJustEnded && this.xrSpatialOps[ci]?.source === 'hand') {
        this.releaseXrSpatialOp(ci);
      } else if (st.pinching && this.xrGestures[ci]) {
        const gesture = this.xrGestures[ci]!;
        this.tmpHandRay.origin.copy(st.pinchPoint);
        this.tmpHandRay.direction.set(0, 0, -1).applyQuaternion(st.wristQuat).normalize();
        const nextVal = gesture.sample(this.tmpHandRay, st.wristQuat);
        detector.recordControlValue(tSec, nextVal);
        this.applyXrControlValue(gesture.control, nextVal);
        this.focusHud.showOnTarget(
          gesture.control.hitMesh,
          activeCam,
          `${gesture.control.nodeId.toUpperCase()} · ${gesture.control.label}`,
          this.formatControlReadout(gesture.control, nextVal),
          gesture.control.color,
          true
        );
      } else if (st.pinchJustEnded && this.xrGestures[ci]) {
        const gesture = this.xrGestures[ci]!;
        const stableVal = detector.getStableReleaseValue(tSec, gesture.control.value);
        this.applyXrControlValue(gesture.control, stableVal);
        detector.clearDeJitter();
        this.releaseXrControl(ci);
        this.focusHud.hide();
      }

      // 4. Fist Grab: World-Grab Zero-G locomotion on dominant hand
      if (ci === domIdx) {
        if (st.fistJustStarted && !this.xrGestures[ci] && !this.xrMovingModuleId && !this.xrMovingRackId) {
          this.xrLocomotionGrab = true;
          this.locomotion.beginWorldGrab(st.palmCenter);
        } else if (st.fistGrabbing && this.xrLocomotionGrab) {
          this.locomotion.updateWorldGrab(st.palmCenter, dt);
        } else if (st.fistJustEnded && this.xrLocomotionGrab) {
          this.xrLocomotionGrab = false;
          this.locomotion.endWorldGrab();
        }
      }
    }

    // 5. Off-Hand Palm-Up 3D Quick Dock (replaces controller face buttons & stick clicks!)
    const offState = states[offIdx];
    const domState = states[domIdx];
    const showDock =
      Boolean(offState?.palmUpFacingCamera) &&
      !this.palette3D.isOpen &&
      !this.sampleBrowser3D.isOpen;
    this.palmQuickDock3D.setVisible(showDock);
    if (showDock && offState) {
      this.palmQuickDock3D.setStatus(this.systemMenu3D.isAudioPlaying, this.paintMode);
      this.palmQuickDock3D.attachToPalm(offState.palmCenter, offState.palmNormal, this.tmpCamPos);
      if (domState) {
        const act = this.palmQuickDock3D.sampleFingerPoke(domState.indexTip, tSec);
        if (act) {
          this.executePalmDockAction(act);
        }
      }
    }
  }

  dispose(): void {
    window.removeEventListener('resize', this.resize);
    this.renderer.setAnimationLoop(null);
    this.clearXrControls();
    for (const glow of this.xrControlGlows) {
      glow.geometry.dispose();
      glow.material.dispose();
    }
    for (const visual of this.xrControllerVisuals) {
      visual.dispose();
    }
    for (const hv of this.xrHandVisuals) {
      hv.dispose();
    }
    this.swatchPopout3D.dispose();
    this.sampleBrowser3D.dispose();
    this.palmQuickDock3D.dispose();
    this.palettePreview?.dispose();
    this.envTex?.dispose();
    this.renderer.dispose();
  }
}
