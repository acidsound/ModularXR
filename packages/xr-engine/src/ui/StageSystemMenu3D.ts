import * as THREE from 'three';
import { getStageSkin, type StageSkinId } from '@modularxr/scene-schema';
import type { CableVisibilityMode } from '../cables/CableSystem3D.js';

export type StageSystemAction =
  | 'save_scene'
  | 'open_load'
  | 'new_empty'
  | 'toggle_groove'
  | 'panic'
  | 'toggle_xr_mode'
  | 'cycle_skin'
  | 'cycle_cables'
  | 'open_camera'
  | 'open_sdk'
  | 'open_mxr'
  | 'share_stage'
  | 'broadcast_stage'
  | 'close'
  | 'back';

export interface SavedSceneSlotSummary {
  id: string;
  label: string;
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
  cableMode: CableVisibilityMode
): MenuItemSpec[] {
  const skin = getStageSkin(skinId);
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
      id: 'camera',
      action: 'open_camera',
      label: 'CAMERA VIEWS',
      badge: xrMode === 'mr' ? 'DISABLED IN MR' : 'DESKTOP PRESETS',
      accent: xrMode === 'mr' ? '#64748B' : '#38E8DF',
      reserved: xrMode === 'mr'
    },
    { id: 'sdk', action: 'open_sdk', label: 'SDK / FAUST', badge: '.WASM / .DSP', accent: '#FFA502' },
    { id: 'mxr', action: 'open_mxr', label: '.MXR JSON', badge: 'IMPORT / EXPORT', accent: '#E2E8F0' },
    { id: 'share', action: 'share_stage', label: 'SHARE STAGE', badge: 'PHASE 4', accent: '#64748B', reserved: true },
    { id: 'broadcast', action: 'broadcast_stage', label: 'BROADCAST DIRECTOR', badge: 'PHASE 4', accent: '#64748B', reserved: true },
    { id: 'close', action: 'close', label: 'CLOSE', accent: '#475569' }
  ];
}

function makeRowTexture(spec: MenuItemSpec, hovered: boolean): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 480;
  canvas.height = 68;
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
  ctx.font = '800 22px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.textBaseline = 'middle';
  ctx.fillText(spec.label.slice(0, 22), 34, 35);

  if (spec.badge) {
    ctx.fillStyle = spec.reserved ? '#64748B' : spec.accent;
    ctx.font = '700 15px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'right';
    ctx.fillText(spec.badge, 456, 35);
    ctx.textAlign = 'left';
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class StageSystemMenu3D {
  readonly group = new THREE.Group();
  readonly buttonMeshes: THREE.Mesh[] = [];
  private view: 'main' | 'load' | 'camera' = 'main';
  private loadSlots: SavedSceneSlotSummary[] = [];
  private hoveredIdx = -1;
  private activeSpecs: MenuItemSpec[] = [];
  private audioPlaying = false;
  private xrMode: 'vr' | 'mr' = 'vr';
  private skinId: StageSkinId = 'studio_metal';
  private cableMode: CableVisibilityMode = 'solid';

  private readonly headerCanvas: HTMLCanvasElement | null;
  private readonly headerTex: THREE.CanvasTexture | null;

  constructor() {
    this.group.name = 'stage_system_menu_3d';
    this.group.visible = false;
    this.group.renderOrder = 40;

    const backPlate = new THREE.Mesh(
      new THREE.PlaneGeometry(0.38, 0.62),
      new THREE.MeshBasicMaterial({
        color: '#0B0E14',
        transparent: true,
        opacity: 0.96,
        side: THREE.DoubleSide,
        depthTest: false,
        depthWrite: false
      })
    );
    backPlate.position.set(0, -0.055, -0.003);
    backPlate.renderOrder = 40;
    this.group.add(backPlate);

    if (typeof document !== 'undefined') {
      this.headerCanvas = document.createElement('canvas');
      this.headerCanvas.width = 480;
      this.headerCanvas.height = 64;
      this.headerTex = new THREE.CanvasTexture(this.headerCanvas);
      this.headerTex.colorSpace = THREE.SRGBColorSpace;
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

    // Pre-allocate 14 reusable row meshes
    for (let i = 0; i < 14; i++) {
      const btn = new THREE.Mesh(
        new THREE.PlaneGeometry(0.34, 0.034),
        new THREE.MeshBasicMaterial({
          color: '#ffffff',
          transparent: true,
          depthTest: false,
          depthWrite: false
        })
      );
      btn.position.set(0, 0.184 - i * 0.0375, 0.003);
      btn.renderOrder = 42;
      this.buttonMeshes.push(btn);
      this.group.add(btn);
    }

    this.rebuildRows();
  }

  get isOpen(): boolean {
    return this.group.visible;
  }

  get currentView(): 'main' | 'load' | 'camera' {
    return this.view;
  }

  openMain(): void {
    this.view = 'main';
    this.hoveredIdx = -1;
    this.group.visible = true;
    this.rebuildRows();
  }

  openLoadList(slots: SavedSceneSlotSummary[]): void {
    this.view = 'load';
    this.loadSlots = slots.slice(0, 6);
    this.hoveredIdx = -1;
    this.group.visible = true;
    this.rebuildRows();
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
    this.hoveredIdx = idx;
    this.refreshButtons();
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

  private rebuildRows(): void {
    if (this.view === 'main') {
      this.activeSpecs = buildMainItems(this.audioPlaying, this.xrMode, this.skinId, this.cableMode);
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
    } else {
      this.activeSpecs = [
        ...this.loadSlots.map((s) => ({
          id: `slot_${s.id}`,
          loadSlotId: s.id,
          label: s.label,
          badge: 'LOAD',
          accent: '#38E8DF'
        })),
        { id: 'back', action: 'back', label: '◀ BACK', accent: '#64748B' }
      ];
    }

    if (this.headerCanvas && this.headerTex) {
      const ctx = this.headerCanvas.getContext('2d')!;
      ctx.clearRect(0, 0, 480, 64);
      ctx.fillStyle = '#38E8DF';
      ctx.font = '800 18px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillText('STAGE SYSTEM MENU', 10, 22);
      ctx.fillStyle = '#F8FAFC';
      ctx.font = '800 22px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillText(
        this.view === 'main'
          ? 'SCENE · XR · TOOLS'
          : this.view === 'camera'
            ? 'CAMERA PRESETS'
            : 'SELECT SCENE TO LOAD',
        10,
        48
      );
      this.headerTex.needsUpdate = true;
    }

    this.refreshButtons();
  }

  private refreshButtons(): void {
    for (let i = 0; i < this.buttonMeshes.length; i++) {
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
