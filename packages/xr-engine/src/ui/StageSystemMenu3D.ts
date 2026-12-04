import * as THREE from 'three';
import { createTextCanvas, createTextTexture, drawText, textFont } from './TextTexture3D.js';
import {
  TUTORIAL_CHAPTERS,
  getLiveSetPresets,
  getStageSkin,
  getTutorialPresetsByChapter,
  type StageSkinId,
  type TutorialChapterId
} from '@modularxr/scene-schema';
import type { CableVisibilityMode } from '../cables/CableSystem3D.js';

export type StageSystemAction =
  | 'save_scene'
  | 'open_load'
  | 'open_tutorials'
  | 'open_live_sets'
  | 'rename_saved_scene'
  | 'delete_saved_scene'
  | 'new_empty'
  | 'toggle_groove'
  | 'panic'
  | 'toggle_xr_mode'
  | 'cycle_skin'
  | 'cycle_cables'
  | 'toggle_move_rot_lock'
  | 'open_settings'
  | 'toggle_handedness'
  | 'toggle_paint'
  | 'cycle_swatch'
  | 'toggle_perform_lock'
  | 'open_camera'
  | 'open_sdk'
  | 'open_mxr'
  | 'share_stage'
  | 'open_agent'
  | 'connect_agent'
  | 'toggle_agent_lock'
  | 'undo_agent'
  | 'broadcast_stage'
  | 'close'
  | 'back';

export type StageSystemMenuView =
  | 'main'
  | 'load'
  | 'saved_slot_actions'
  | 'tutorials'
  | 'tutorial_chapter'
  | 'live_sets'
  | 'camera'
  | 'settings'
  | 'agent';

export interface AgentBridgeUiState {
  connected: boolean;
  locked: boolean;
  peerCount: number;
  undoDepth: number;
}

export interface SavedSceneSlotSummary {
  id: string;
  label: string;
  badge?: string;
}

export interface StageCameraPresetItem {
  id: string;
  label: string;
}

const CAMERA_PRESETS: readonly StageCameraPresetItem[] = [
  { id: 'stage', label: 'STAGE OVERVIEW' },
  { id: 'groove_seq', label: '16X4 SEQUENCER' },
  { id: 'synth_rack', label: 'SYNTH 7U RACK' },
  { id: 'speakers', label: 'SPEAKERS 3D' },
  { id: 'morph_orb', label: 'MORPH ORB' }
];

interface MenuItemSpec {
  id: string;
  action?: StageSystemAction;
  loadSlotId?: string;
  isUserSave?: boolean;
  loadHint?: string;
  tutorialChapterId?: TutorialChapterId;
  cameraPresetId?: string;
  label: string;
  badge?: string;
  accent: string;
  reserved?: boolean;
}

function cableBadge(mode: CableVisibilityMode): string {
  if (mode === 'ghost') return 'GHOST 14%';
  if (mode === 'plugs_only') return 'PLUGS ONLY';
  return 'SOLID';
}

function buildMainItems(
  audioPlaying: boolean,
  xrMode: 'vr' | 'mr',
  skinId: StageSkinId,
  cableMode: CableVisibilityMode,
  moveRotationLock: boolean,
  agentState: AgentBridgeUiState
): MenuItemSpec[] {
  const skin = getStageSkin(skinId);
  const agentBadge = agentState.connected
    ? agentState.locked
      ? 'LOCKED'
      : agentState.peerCount > 1
        ? `COLLAB (${agentState.peerCount})`
        : 'LIVE'
    : 'MCP';
  return [
    { id: 'save', action: 'save_scene', label: 'SAVE SCENE', badge: 'LOCAL / .MXR', accent: '#2ED573' },
    { id: 'load', action: 'open_load', label: 'LOAD SCENE', badge: 'SLOTS / PRESETS', accent: '#38E8DF' },
    { id: 'new', action: 'new_empty', label: 'NEW EMPTY SCENE', badge: 'CLEAR STAGE', accent: '#E2E8F0' },
    {
      id: 'groove',
      action: 'toggle_groove',
      label: audioPlaying ? 'STOP GROOVE' : 'PLAY GROOVE',
      badge: audioPlaying ? 'AUDIO ON' : 'START AUDIO',
      accent: audioPlaying ? '#FFA502' : '#2ED573'
    },
    { id: 'panic', action: 'panic', label: 'PANIC (RESET SIGNALS)', badge: 'ALL SOUND OFF', accent: '#FF4757' },
    {
      id: 'xr_mode',
      action: 'toggle_xr_mode',
      label: xrMode === 'vr' ? 'XR MODE: VR' : 'XR MODE: MR',
      badge: xrMode === 'vr' ? 'OPAQUE STUDIO' : 'PASSTHROUGH',
      accent: xrMode === 'vr' ? '#38E8DF' : '#2ED573'
    },
    {
      id: 'skin',
      action: 'cycle_skin',
      label: `SKIN: ${skin.label}`,
      badge: skin.badge,
      accent: skin.palette5[0].hex
    },
    {
      id: 'cables',
      action: 'cycle_cables',
      label: 'CABLE VISIBILITY',
      badge: cableBadge(cableMode),
      accent: '#38E8DF'
    },
    {
      id: 'move_rot_lock',
      action: 'toggle_move_rot_lock',
      label: 'MOVE ORIENTATION',
      badge: moveRotationLock ? 'ROT LOCKED' : 'RAY NORMAL',
      accent: moveRotationLock ? '#FFA502' : '#2ED573'
    },
    { id: 'settings', action: 'open_settings', label: 'CONTROLS & PAINT', badge: 'HAND · LOCK · COLOR', accent: '#00C8FF' },
    {
      id: 'camera',
      action: 'open_camera',
      label: 'CAMERA VIEWS',
      badge: xrMode === 'mr' ? 'DISABLED IN MR' : 'DESKTOP PRESETS',
      accent: xrMode === 'mr' ? '#64748B' : '#38E8DF',
      reserved: xrMode === 'mr'
    },
    { id: 'sdk', action: 'open_sdk', label: 'SDK / FAUST', badge: '.WASM / .DSP', accent: '#FFA502' },
    { id: 'mxr', action: 'open_mxr', label: '.MXR JSON', badge: 'IMPORT / EXPORT', accent: '#E2E8F0' },
    { id: 'share', action: 'share_stage', label: 'SHARE STAGE', badge: 'LINK', accent: '#00C8FF' },
    {
      id: 'agent_bridge',
      action: 'open_agent',
      label: 'AGENT BRIDGE ▸',
      badge: agentBadge,
      accent: agentState.connected ? (agentState.locked ? '#FFA502' : '#2ED573') : '#38E8DF'
    },
    { id: 'broadcast', action: 'broadcast_stage', label: 'BROADCAST DIRECTOR', badge: 'PHASE 4', accent: '#64748B', reserved: true },
    { id: 'close', action: 'close', label: 'CLOSE', accent: '#475569' }
  ];
}

function makeRowTexture(spec: MenuItemSpec, hovered: boolean): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = createTextCanvas(480, 68, 0.34 / 0.034);
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = spec.reserved
    ? hovered ? '#181E29' : '#10141C'
    : hovered ? '#212B3B' : '#141A24';
  ctx.strokeStyle = hovered ? spec.accent : spec.reserved ? '#1E2633' : '#2D3748';
  ctx.lineWidth = hovered ? 5 : 3;
  ctx.beginPath();
  ctx.roundRect(4, 4, 472, 60, 10);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = spec.accent;
  ctx.fillRect(16, 16, 6, 36);

  ctx.fillStyle = spec.reserved ? '#94A3B8' : '#F8FAFC';
  ctx.font = textFont(800, 22);
  ctx.textBaseline = 'middle';
  drawText(ctx, spec.label, 34, 35, spec.badge ? 282 : 422);

  if (spec.badge) {
    ctx.fillStyle = spec.reserved ? '#64748B' : spec.accent;
    ctx.font = textFont(700, 15);
    ctx.textAlign = 'right';
    drawText(ctx, spec.badge, 456, 35, 128);
    ctx.textAlign = 'left';
  }

  const tex = createTextTexture(canvas);
  return tex;
}

export class StageSystemMenu3D {
  readonly group = new THREE.Group();
  readonly buttonMeshes: THREE.Mesh[] = [];
  private view: StageSystemMenuView = 'main';
  private activeTutorialChapter: TutorialChapterId = 'basics';
  private activeSavedSlot: SavedSceneSlotSummary | null = null;
  private loadSlots: SavedSceneSlotSummary[] = [];
  private hoveredIdx = -1;
  private activeSpecs: MenuItemSpec[] = [];
  private audioPlaying = false;
  private xrMode: 'vr' | 'mr' = 'vr';
  private skinId: StageSkinId = 'studio_metal';
  private cableMode: CableVisibilityMode = 'solid';
  private moveRotationLock = false;
  private dominantHand: 'right' | 'left' = 'right';
  private paintMode = false;
  private swatchHex = '#00C8FF';
  private swatchLabel = 'SKY CYAN';
  private performLock = false;
  private agentState: AgentBridgeUiState = { connected: false, locked: false, peerCount: 1, undoDepth: 0 };

  private readonly headerCanvas: HTMLCanvasElement | null;
  private readonly headerTex: THREE.CanvasTexture | null;

  constructor() {
    this.group.name = 'stage_system_menu_3d';
    this.group.visible = false;
    this.group.renderOrder = 40;

    const backPlate = new THREE.Mesh(
      new THREE.PlaneGeometry(0.38, 0.70),
      new THREE.MeshBasicMaterial({
        color: '#0B0E14',
        transparent: true,
        opacity: 0.96,
        side: THREE.DoubleSide,
        depthTest: false,
        depthWrite: false
      })
    );
    backPlate.position.set(0, -0.095, -0.003);
    backPlate.renderOrder = 40;
    this.group.add(backPlate);

    if (typeof document !== 'undefined') {
      this.headerCanvas = createTextCanvas(480, 64, 0.34 / 0.042);
      this.headerTex = createTextTexture(this.headerCanvas);
    } else {
      this.headerCanvas = null;
      this.headerTex = null;
    }

    const headerMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(0.34, 0.042),
      new THREE.MeshBasicMaterial({
        map: this.headerTex,
        transparent: true,
        depthTest: false,
        depthWrite: false
      })
    );
    headerMesh.position.set(0, 0.228, 0.002);
    headerMesh.renderOrder = 41;
    this.group.add(headerMesh);

    // Pre-allocate 17 reusable row meshes (compact pitch keeps all 17 rows above bottom HUD)
    for (let i = 0; i < 17; i++) {
      const btn = new THREE.Mesh(
        new THREE.PlaneGeometry(0.34, 0.032),
        new THREE.MeshBasicMaterial({
          color: '#ffffff',
          transparent: true,
          depthTest: false,
          depthWrite: false
        })
      );
      btn.position.set(0, 0.186 - i * 0.0352, 0.003);
      btn.renderOrder = 42;
      this.buttonMeshes.push(btn);
      this.group.add(btn);
    }

    this.rebuildRows();
  }

  get isOpen(): boolean {
    return this.group.visible;
  }

  get isAudioPlaying(): boolean {
    return this.audioPlaying;
  }

  get currentView(): StageSystemMenuView {
    return this.view;
  }

  get currentTutorialChapter(): TutorialChapterId {
    return this.activeTutorialChapter;
  }

  get currentSavedSlot(): SavedSceneSlotSummary | null {
    return this.activeSavedSlot;
  }

  openSettings(): void {
    this.view = 'settings';
    this.hoveredIdx = -1;
    this.group.visible = true;
    this.rebuildRows();
  }

  openAgentMenu(): void {
    this.view = 'agent';
    this.hoveredIdx = -1;
    this.group.visible = true;
    this.rebuildRows();
  }

  openMain(): void {
    this.view = 'main';
    this.hoveredIdx = -1;
    this.group.visible = true;
    this.rebuildRows();
  }

  openLoadList(slots: SavedSceneSlotSummary[]): void {
    this.view = 'load';
    this.activeSavedSlot = null;
    this.loadSlots = slots.slice(0, 10);
    this.hoveredIdx = -1;
    this.group.visible = true;
    this.rebuildRows();
  }

  openSavedSlotActions(slot: SavedSceneSlotSummary): void {
    this.activeSavedSlot = slot;
    this.view = 'saved_slot_actions';
    this.hoveredIdx = -1;
    this.group.visible = true;
    this.rebuildRows();
  }

  openTutorials(): void {
    this.view = 'tutorials';
    this.hoveredIdx = -1;
    this.group.visible = true;
    this.rebuildRows();
  }

  openTutorialChapter(chapterId: TutorialChapterId): void {
    this.activeTutorialChapter = chapterId;
    this.view = 'tutorial_chapter';
    this.hoveredIdx = -1;
    this.group.visible = true;
    this.rebuildRows();
  }

  openLiveSets(): void {
    this.view = 'live_sets';
    this.hoveredIdx = -1;
    this.group.visible = true;
    this.rebuildRows();
  }

  goBack(): void {
    if (this.view === 'tutorial_chapter') {
      this.openTutorials();
      return;
    }
    if (this.view === 'tutorials' || this.view === 'live_sets' || this.view === 'saved_slot_actions') {
      this.view = 'load';
      this.activeSavedSlot = null;
      this.hoveredIdx = -1;
      this.group.visible = true;
      this.rebuildRows();
      return;
    }
    this.openMain();
  }

  openCameraList(): void {
    this.view = 'camera';
    this.hoveredIdx = -1;
    this.group.visible = true;
    this.rebuildRows();
  }

  close(): void {
    this.group.visible = false;
    this.hoveredIdx = -1;
  }

  getHitSpec(obj: THREE.Object3D): MenuItemSpec | null {
    const idx = obj.userData.sysMenuIndex as number | undefined;
    if (idx === undefined) return null;
    return this.activeSpecs[idx] ?? null;
  }

  setHoveredByObject(obj: THREE.Object3D | null): void {
    const idx = obj ? (obj.userData.sysMenuIndex as number | undefined) ?? -1 : -1;
    if (idx === this.hoveredIdx) return;
    const previous = this.hoveredIdx;
    this.hoveredIdx = idx;
    this.refreshButtons(previous);
  }

  setAudioPlaying(playing: boolean): void {
    if (this.audioPlaying === playing) return;
    this.audioPlaying = playing;
    if (this.view === 'main') this.rebuildRows();
  }

  setXrMode(mode: 'vr' | 'mr'): void {
    if (this.xrMode === mode) return;
    this.xrMode = mode;
    if (this.view === 'main') this.rebuildRows();
  }

  setCableMode(mode: CableVisibilityMode): void {
    if (this.cableMode === mode) return;
    this.cableMode = mode;
    if (this.view === 'main') this.rebuildRows();
  }

  setSkinId(skinId: StageSkinId): void {
    if (this.skinId === skinId) return;
    this.skinId = skinId;
    if (this.view === 'main') this.rebuildRows();
  }

  setMoveRotationLock(locked: boolean): void {
    if (this.moveRotationLock === locked) return;
    this.moveRotationLock = locked;
    if (this.view === 'main') this.rebuildRows();
  }

  setDominantHand(hand: 'right' | 'left'): void {
    if (this.dominantHand === hand) return;
    this.dominantHand = hand;
    if (this.view === 'settings') this.rebuildRows();
  }

  setPaintState(paintMode: boolean, swatchHex: string, swatchLabel: string): void {
    if (this.paintMode === paintMode && this.swatchHex === swatchHex && this.swatchLabel === swatchLabel) return;
    this.paintMode = paintMode;
    this.swatchHex = swatchHex;
    this.swatchLabel = swatchLabel;
    if (this.view === 'settings') this.rebuildRows();
  }

  setPerformLock(locked: boolean): void {
    if (this.performLock === locked) return;
    this.performLock = locked;
    if (this.view === 'settings') this.rebuildRows();
  }

  setAgentBridgeState(next: AgentBridgeUiState): void {
    if (
      this.agentState.connected === next.connected &&
      this.agentState.locked === next.locked &&
      this.agentState.peerCount === next.peerCount &&
      this.agentState.undoDepth === next.undoDepth
    ) {
      return;
    }
    this.agentState = { ...next };
    if (this.view === 'main' || this.view === 'agent') this.rebuildRows();
  }

  private rebuildRows(): void {
    if (this.view === 'main') {
      this.activeSpecs = buildMainItems(
        this.audioPlaying,
        this.xrMode,
        this.skinId,
        this.cableMode,
        this.moveRotationLock,
        this.agentState
      );
    } else if (this.view === 'agent') {
      const { connected, locked, peerCount, undoDepth } = this.agentState;
      this.activeSpecs = [
        {
          id: 'agent_connect',
          action: 'connect_agent',
          label: connected ? 'AGENT CONNECTION INFO' : 'CONNECT AGENT',
          badge: connected ? (peerCount > 1 ? `COLLAB (${peerCount})` : 'SOLO ROOM') : 'OPEN DRAWER',
          accent: connected ? '#2ED573' : '#38E8DF'
        },
        {
          id: 'agent_lock',
          action: 'toggle_agent_lock',
          label: locked ? 'AGENT LOCK: ON' : 'AGENT LOCK: OFF',
          badge: connected ? (locked ? 'READ-ONLY' : 'WRITABLE') : 'NO ROOM',
          accent: locked ? '#FFA502' : '#2ED573',
          reserved: !connected
        },
        {
          id: 'agent_undo',
          action: 'undo_agent',
          label: undoDepth > 0 ? `UNDO AGENT (${undoDepth})` : 'UNDO AGENT',
          badge: undoDepth > 0 ? 'REVERT TURN' : 'EMPTY',
          accent: undoDepth > 0 ? '#FF4757' : '#64748B',
          reserved: !connected || undoDepth === 0
        },
        { id: 'back', action: 'back', label: '◀ BACK', accent: '#64748B' }
      ];
    } else if (this.view === 'settings') {
      this.activeSpecs = [
        {
          id: 'handedness',
          action: 'toggle_handedness',
          label: `HANDEDNESS: ${this.dominantHand.toUpperCase()}`,
          badge: this.dominantHand === 'right' ? 'L: PALETTE · R: GRIP' : 'R: PALETTE · L: GRIP',
          accent: '#38E8DF'
        },
        {
          id: 'paint_mode',
          action: 'toggle_paint',
          label: this.paintMode ? 'PAINT MODE: ON' : 'PAINT MODE: OFF',
          badge: this.paintMode ? 'CLICK TO COLOR' : 'P KEY / STICK',
          accent: this.paintMode ? this.swatchHex : '#94A3B8'
        },
        {
          id: 'swatch',
          action: 'cycle_swatch',
          label: `SWATCH: ${this.swatchLabel}`,
          badge: '1-5 / NEXT',
          accent: this.swatchHex
        },
        {
          id: 'perform_lock',
          action: 'toggle_perform_lock',
          label: this.performLock ? 'PERFORM LOCK: ON' : 'PERFORM LOCK: OFF',
          badge: this.performLock ? 'CABLES SAFE' : 'EDITABLE',
          accent: this.performLock ? '#FFA502' : '#2ED573'
        },
        { id: 'back', action: 'back', label: '◀ BACK', accent: '#64748B' }
      ];
    } else if (this.view === 'camera') {
      this.activeSpecs = [
        ...CAMERA_PRESETS.map((c) => ({
          id: `cam_${c.id}`,
          cameraPresetId: c.id,
          label: c.label,
          badge: 'VIEW',
          accent: '#38E8DF'
        })),
        { id: 'back', action: 'back', label: '◀ BACK', accent: '#64748B' }
      ];
    } else if (this.view === 'tutorials') {
      this.activeSpecs = [
        ...TUTORIAL_CHAPTERS.map((ch) => ({
          id: `chapter_${ch.id}`,
          tutorialChapterId: ch.id,
          label: `${ch.title} ▸`,
          badge: ch.badge,
          accent: ch.accent
        })),
        { id: 'back', action: 'back', label: '◀ BACK TO LOAD', accent: '#64748B' }
      ];
    } else if (this.view === 'tutorial_chapter') {
      this.activeSpecs = [
        ...getTutorialPresetsByChapter(this.activeTutorialChapter).map((p) => ({
          id: `preset_${p.id}`,
          loadSlotId: p.id,
          loadHint: p.hint,
          label: p.label,
          badge: p.badge,
          accent: p.accent
        })),
        { id: 'back', action: 'back', label: '◀ BACK TO CHAPTERS', accent: '#64748B' }
      ];
    } else if (this.view === 'live_sets') {
      this.activeSpecs = [
        ...getLiveSetPresets().map((p) => ({
          id: `preset_${p.id}`,
          loadSlotId: p.id,
          loadHint: p.hint,
          label: p.label,
          badge: p.badge,
          accent: p.accent
        })),
        { id: 'back', action: 'back', label: '◀ BACK TO LOAD', accent: '#64748B' }
      ];
    } else if (this.view === 'saved_slot_actions' && this.activeSavedSlot) {
      const slot = this.activeSavedSlot;
      this.activeSpecs = [
        { id: `act_load_${slot.id}`, loadSlotId: slot.id, label: 'LOAD SCENE', badge: slot.badge ?? 'OPEN', accent: '#2ED573' },
        { id: `act_rename_${slot.id}`, action: 'rename_saved_scene', label: 'RENAME SCENE', badge: 'KEYBOARD', accent: '#38E8DF' },
        { id: `act_delete_${slot.id}`, action: 'delete_saved_scene', label: 'DELETE SCENE', badge: 'REMOVE', accent: '#FF4757' },
        { id: 'back', action: 'back', label: '◀ BACK TO LOAD', accent: '#64748B' }
      ];
    } else {
      const savedRows: MenuItemSpec[] =
        this.loadSlots.length > 0
          ? this.loadSlots.map((s) => ({
              id: `slot_${s.id}`,
              loadSlotId: s.id,
              isUserSave: true,
              label: s.label,
              badge: s.badge ?? 'SAVED',
              accent: '#2ED573'
            }))
          : [
              {
                id: 'no_saved_scenes',
                label: 'NO USER SAVES YET',
                badge: 'USE SAVE SCENE',
                accent: '#64748B',
                reserved: true
              }
            ];
      this.activeSpecs = [
        ...savedRows,
        { id: 'folder_tutorials', action: 'open_tutorials', label: 'TUTORIALS & LESSONS ▸', badge: '14 LESSONS', accent: '#38E8DF' },
        { id: 'folder_live_sets', action: 'open_live_sets', label: 'FULL LIVE SETS ▸', badge: '5 SETS', accent: '#FFA502' },
        { id: 'preset_empty', loadSlotId: 'preset_empty', label: 'EMPTY STAGE', badge: 'BLANK', accent: '#E2E8F0' },
        { id: 'back', action: 'back', label: '◀ BACK', accent: '#64748B' }
      ];
    }

    if (this.headerCanvas && this.headerTex) {
      const ctx = this.headerCanvas.getContext('2d')!;
      ctx.clearRect(0, 0, 480, 64);
      const chapterInfo = TUTORIAL_CHAPTERS.find((c) => c.id === this.activeTutorialChapter);
      const headerTop =
        this.view === 'load'
          ? 'LOAD SCENE'
          : this.view === 'saved_slot_actions'
            ? 'SAVED SCENE'
            : this.view === 'agent'
              ? 'AGENT BRIDGE'
              : this.view === 'tutorials' || this.view === 'tutorial_chapter'
                ? 'TUTORIALS & LESSONS'
                : this.view === 'live_sets'
                  ? 'FULL LIVE SETS'
                  : 'STAGE SYSTEM MENU';
      const headerSub =
        this.view === 'main'
          ? 'SCENE · XR · TOOLS'
          : this.view === 'settings'
            ? 'HANDEDNESS · PAINT · LOCK'
            : this.view === 'agent'
              ? 'MCP · LOCK · AGENT UNDO'
              : this.view === 'camera'
              ? 'CAMERA PRESETS'
              : this.view === 'load'
                ? 'RECENT SAVES · PRESET FOLDERS'
                : this.view === 'saved_slot_actions'
                  ? (this.activeSavedSlot?.label ?? 'MANAGE SAVE')
                  : this.view === 'tutorials'
                    ? 'SELECT CHAPTER (01–14)'
                    : this.view === 'tutorial_chapter'
                      ? (chapterInfo?.title ?? 'SELECT LESSON')
                      : 'COMPLETE PERFORMANCE RIGS (15–19)';
      ctx.fillStyle = '#38E8DF';
      ctx.font = textFont(800, 18);
      drawText(ctx, headerTop, 10, 22);
      ctx.fillStyle = '#F8FAFC';
      ctx.font = textFont(800, 22);
      drawText(ctx, headerSub, 10, 48);
      this.headerTex.needsUpdate = true;
    }

    this.refreshButtons();
  }

  private refreshButtons(previousHover?: number): void {
    for (let i = 0; i < this.buttonMeshes.length; i++) {
      if (previousHover !== undefined && i !== this.hoveredIdx && i !== previousHover) continue;
      const mesh = this.buttonMeshes[i]!;
      const spec = this.activeSpecs[i];
      if (!spec) {
        mesh.visible = false;
        mesh.userData = {};
        continue;
      }
      mesh.visible = true;
      mesh.userData = { sysMenuIndex: i };
      const mat = mesh.material as THREE.MeshBasicMaterial;
      mat.map?.dispose();
      mat.map = makeRowTexture(spec, i === this.hoveredIdx);
      mat.needsUpdate = true;
    }
  }
}
