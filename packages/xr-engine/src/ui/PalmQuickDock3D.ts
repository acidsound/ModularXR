import * as THREE from 'three';
import { createTextCanvas, createTextTexture, drawText, textFont } from './TextTexture3D.js';

export type PalmDockAction =
  | 'toggle_groove'
  | 'toggle_palette'
  | 'open_menu'
  | 'panic'
  | 'undo'
  | 'redo'
  | 'cycle_cables'
  | 'toggle_paint';

interface DockBtnSpec {
  action: PalmDockAction;
  icon: string;
  label: string;
  accent: string;
}

const DOCK_SPECS: readonly DockBtnSpec[] = [
  { action: 'toggle_groove', icon: '▶', label: 'PLAY', accent: '#2ED573' },
  { action: 'toggle_palette', icon: '⊞', label: 'PALETTE', accent: '#38E8DF' },
  { action: 'open_menu', icon: '☰', label: 'MENU', accent: '#E2E8F0' },
  { action: 'panic', icon: '⚡', label: 'PANIC', accent: '#FF4757' },
  { action: 'undo', icon: '↶', label: 'UNDO', accent: '#38E8DF' },
  { action: 'redo', icon: '↷', label: 'REDO', accent: '#38E8DF' },
  { action: 'cycle_cables', icon: '◉', label: 'CABLES', accent: '#FFA502' },
  { action: 'toggle_paint', icon: '◈', label: 'PAINT', accent: '#5B6CFF' }
];

function makeDockTileTexture(
  icon: string,
  label: string,
  accent: string,
  active: boolean,
  hovered: boolean
): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = createTextCanvas(144, 112, 0.044 / 0.034);
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = active ? '#1E2D3D' : hovered ? '#222C3D' : '#111620';
  ctx.strokeStyle = active || hovered ? accent : '#2C374B';
  ctx.lineWidth = active || hovered ? 5 : 3;
  ctx.beginPath();
  ctx.roundRect(4, 4, 136, 104, 14);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = active || hovered ? accent : '#F8FAFC';
  ctx.font = textFont(800, 38);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  drawText(ctx, icon, 72, 42, 110);

  ctx.fillStyle = '#CBD5E1';
  ctx.font = textFont(800, 18);
  drawText(ctx, label, 72, 84, 120);
  ctx.textAlign = 'left';

  return createTextTexture(canvas);
}

/**
 * Off-Hand Palm-Up 3D Quick Dock for Hand Tracking:
 * Appears smoothly above the off-hand palm when facing the user, replacing the 8 controller
 * buttons/stick clicks with direct index-fingertip poke tiles.
 */
export class PalmQuickDock3D {
  readonly group = new THREE.Group();
  readonly buttonMeshes: THREE.Mesh[] = [];

  private audioPlaying = false;
  private paintMode = false;
  private hoveredAction: PalmDockAction | null = null;
  private lastPokeAction: PalmDockAction | null = null;
  private lastPokeTimeSec = -10;
  private readonly tmpLocal = new THREE.Vector3();

  constructor() {
    this.group.name = 'palm_quick_dock_3d';
    this.group.visible = false;
    this.group.renderOrder = 48;

    const backPlate = new THREE.Mesh(
      new THREE.PlaneGeometry(0.21, 0.095),
      new THREE.MeshBasicMaterial({
        color: '#0A0E15',
        transparent: true,
        opacity: 0.92,
        side: THREE.DoubleSide,
        depthTest: false,
        depthWrite: false
      })
    );
    backPlate.position.set(0, 0, -0.002);
    backPlate.renderOrder = 48;
    this.group.add(backPlate);

    DOCK_SPECS.forEach((spec, idx) => {
      const col = idx % 4;
      const row = Math.floor(idx / 4);
      const mesh = new THREE.Mesh(
        new THREE.PlaneGeometry(0.044, 0.034),
        new THREE.MeshBasicMaterial({
          color: '#ffffff',
          transparent: true,
          depthTest: false,
          depthWrite: false
        })
      );
      mesh.position.set(-0.072 + col * 0.048, row === 0 ? 0.020 : -0.020, 0.002);
      mesh.renderOrder = 49;
      mesh.userData = { palmDockAction: spec.action };
      this.buttonMeshes.push(mesh);
      this.group.add(mesh);
    });

    this.refreshTiles();
  }

  get isOpen(): boolean {
    return this.group.visible;
  }

  setVisible(visible: boolean): void {
    this.group.visible = visible;
    if (!visible) {
      this.hoveredAction = null;
      this.lastPokeAction = null;
    }
  }

  setStatus(audioPlaying: boolean, paintMode: boolean): void {
    if (this.audioPlaying === audioPlaying && this.paintMode === paintMode) return;
    this.audioPlaying = audioPlaying;
    this.paintMode = paintMode;
    this.refreshTiles();
  }

  attachToPalm(palmCenter: THREE.Vector3, palmNormal: THREE.Vector3, cameraPos: THREE.Vector3): void {
    this.group.position.copy(palmCenter).addScaledVector(palmNormal, 0.068);
    this.group.lookAt(cameraPos);
  }

  /**
   * Direct index-fingertip poke hit test with 240ms debounce cooldown.
   */
  sampleFingerPoke(indexTipWorld: THREE.Vector3, timeSec: number): PalmDockAction | null {
    if (!this.group.visible) return null;
    this.group.updateWorldMatrix(true, false);
    this.tmpLocal.copy(indexTipWorld);
    this.group.worldToLocal(this.tmpLocal);

    // Must be close to the dock plane in Z (-0.020m .. +0.022m)
    if (this.tmpLocal.z < -0.022 || this.tmpLocal.z > 0.026) {
      if (this.hoveredAction !== null) {
        this.hoveredAction = null;
        this.refreshTiles();
      }
      if (this.tmpLocal.z > 0.035) this.lastPokeAction = null;
      return null;
    }

    let hitAction: PalmDockAction | null = null;
    for (const btn of this.buttonMeshes) {
      const dx = Math.abs(this.tmpLocal.x - btn.position.x);
      const dy = Math.abs(this.tmpLocal.y - btn.position.y);
      if (dx <= 0.022 && dy <= 0.017) {
        hitAction = btn.userData.palmDockAction as PalmDockAction;
        break;
      }
    }

    if (hitAction !== this.hoveredAction) {
      this.hoveredAction = hitAction;
      this.refreshTiles();
    }

    if (!hitAction) {
      this.lastPokeAction = null;
      return null;
    }

    // Trigger when finger penetrates close to tile surface (z <= 0.010m) with cooldown
    if (this.tmpLocal.z <= 0.010 && (hitAction !== this.lastPokeAction || timeSec - this.lastPokeTimeSec >= 0.42)) {
      this.lastPokeAction = hitAction;
      this.lastPokeTimeSec = timeSec;
      return hitAction;
    }
    return null;
  }

  private refreshTiles(): void {
    DOCK_SPECS.forEach((spec, idx) => {
      const mesh = this.buttonMeshes[idx]!;
      const mat = mesh.material as THREE.MeshBasicMaterial;
      const isActive =
        (spec.action === 'toggle_groove' && this.audioPlaying) ||
        (spec.action === 'toggle_paint' && this.paintMode);
      const icon = spec.action === 'toggle_groove' && this.audioPlaying ? '■' : spec.icon;
      const label = spec.action === 'toggle_groove' && this.audioPlaying ? 'STOP' : spec.label;
      mat.map?.dispose();
      mat.map = makeDockTileTexture(icon, label, spec.accent, isActive, spec.action === this.hoveredAction);
      mat.needsUpdate = true;
    });
  }

  dispose(): void {
    this.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        const mat = obj.material as THREE.MeshBasicMaterial;
        mat.map?.dispose();
        mat.dispose();
      }
    });
  }
}
