import * as THREE from 'three';
import { createTextCanvas, createTextTexture, drawText, textFont } from './TextTexture3D.js';

export type ContextMenuAction =
  | 'load_sample'
  | 'widen_rack'
  | 'shrink_rack'
  | 'rename'
  | 'duplicate'
  | 'delete'
  | 'close';

export interface SelectedStageEntity {
  kind: 'module' | 'rack' | 'cable';
  id: string;
  label: string;
  moduleTypeId?: string;
}

const MENU_ACTIONS: readonly { action: ContextMenuAction; label: string; accent: string }[] = [
  { action: 'load_sample', label: 'LOAD SAMPLE', accent: '#FFB020' },
  { action: 'widen_rack', label: 'WIDEN (+24HP)', accent: '#38E8DF' },
  { action: 'shrink_rack', label: 'SHRINK (-24HP)', accent: '#38E8DF' },
  { action: 'rename', label: 'RENAME', accent: '#38E8DF' },
  { action: 'duplicate', label: 'DUPLICATE', accent: '#2ED573' },
  { action: 'delete', label: 'DELETE', accent: '#FF4757' },
  { action: 'close', label: 'CLOSE', accent: '#64748B' }
];

function makeMenuBtnTexture(label: string, accent: string, hovered: boolean, enabled: boolean): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = createTextCanvas(320, 72, 0.24 / 0.044);
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = !enabled ? '#10141C' : hovered ? '#222B3A' : '#151B26';
  ctx.strokeStyle = !enabled ? '#1E2530' : hovered ? accent : '#2D3748';
  ctx.lineWidth = hovered ? 5 : 3;
  ctx.beginPath();
  ctx.roundRect(4, 4, 312, 64, 10);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = enabled ? accent : '#334155';
  ctx.fillRect(16, 18, 6, 36);

  ctx.fillStyle = enabled ? '#F8FAFC' : '#475569';
  ctx.font = textFont(800, 24);
  ctx.textBaseline = 'middle';
  drawText(ctx, label, 36, 37);

  const tex = createTextTexture(canvas);
  return tex;
}

export class ObjectContextMenu3D {
  readonly group = new THREE.Group();
  readonly buttonMeshes: THREE.Mesh[] = [];
  private target: SelectedStageEntity | null = null;
  private hoveredAction: ContextMenuAction | null = null;

  private readonly headerCanvas: HTMLCanvasElement | null;
  private readonly headerTex: THREE.CanvasTexture | null;

  constructor() {
    this.group.name = 'object_context_menu_3d';
    this.group.visible = false;
    this.group.renderOrder = 40;

    const backPlate = new THREE.Mesh(
      new THREE.PlaneGeometry(0.28, 0.435),
      new THREE.MeshBasicMaterial({
        color: '#0B0E14',
        transparent: true,
        opacity: 0.95,
        side: THREE.DoubleSide,
        depthTest: false,
        depthWrite: false
      })
    );
    backPlate.position.z = -0.003;
    backPlate.renderOrder = 40;
    this.group.add(backPlate);

    if (typeof document !== 'undefined') {
      this.headerCanvas = createTextCanvas(384, 64, 0.25 / 0.042);
      this.headerTex = createTextTexture(this.headerCanvas);
    } else {
      this.headerCanvas = null;
      this.headerTex = null;
    }

    const headerMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(0.25, 0.042),
      new THREE.MeshBasicMaterial({
        map: this.headerTex,
        transparent: true,
        depthTest: false,
        depthWrite: false
      })
    );
    headerMesh.position.set(0, 0.182, 0.002);
    headerMesh.renderOrder = 41;
    this.group.add(headerMesh);

    MENU_ACTIONS.forEach((spec, idx) => {
      const btn = new THREE.Mesh(
        new THREE.PlaneGeometry(0.24, 0.044),
        new THREE.MeshBasicMaterial({
          map: makeMenuBtnTexture(spec.label, spec.accent, false, true),
          transparent: true,
          depthTest: false,
          depthWrite: false
        })
      );
      btn.position.set(0, 0.128 - idx * 0.050, 0.003);
      btn.renderOrder = 42;
      btn.userData = { contextMenuAction: spec.action };
      this.buttonMeshes.push(btn);
      this.group.add(btn);
    });
  }

  get isOpen(): boolean {
    return this.group.visible;
  }

  get currentTarget(): SelectedStageEntity | null {
    return this.target;
  }

  openFor(entity: SelectedStageEntity): void {
    this.target = entity;
    this.hoveredAction = null;
    this.group.visible = true;
    this.refreshVisuals();
  }

  close(): void {
    this.group.visible = false;
    this.hoveredAction = null;
  }

  attachToPose(pos: THREE.Vector3, quat: THREE.Quaternion): void {
    this.group.position.copy(pos);
    this.group.quaternion.copy(quat);
  }

  isActionEnabled(action: ContextMenuAction): boolean {
    if (!this.target) return false;
    if (action === 'load_sample') {
      return this.target.kind === 'module' && this.target.moduleTypeId === 'OneshotSampler';
    }
    if (action === 'widen_rack' || action === 'shrink_rack') {
      return this.target.kind === 'rack';
    }
    if (this.target.kind === 'cable' && (action === 'rename' || action === 'duplicate')) {
      return false;
    }
    return true;
  }

  setHoveredAction(action: ContextMenuAction | null): void {
    if (action === this.hoveredAction) return;
    const previous = this.hoveredAction;
    this.hoveredAction = action;
    this.refreshButtons(previous);
  }

  private refreshVisuals(): void {
    if (this.headerCanvas && this.headerTex && this.target) {
      const ctx = this.headerCanvas.getContext('2d')!;
      ctx.clearRect(0, 0, 384, 64);
      ctx.fillStyle = '#38E8DF';
      ctx.font = textFont(800, 18);
      drawText(ctx, this.target.kind.toUpperCase(), 12, 22);
      ctx.fillStyle = '#F8FAFC';
      ctx.font = textFont(800, 22);
      drawText(ctx, this.target.label, 12, 48, 360);
      this.headerTex.needsUpdate = true;
    }
    this.refreshButtons();
  }

  private refreshButtons(previousHover?: ContextMenuAction | null): void {
    MENU_ACTIONS.forEach((spec, idx) => {
      if (previousHover !== undefined && spec.action !== this.hoveredAction && spec.action !== previousHover) return;
      const mesh = this.buttonMeshes[idx]!;
      const enabled = this.isActionEnabled(spec.action);
      const mat = mesh.material as THREE.MeshBasicMaterial;
      mat.map?.dispose();
      mat.map = makeMenuBtnTexture(spec.label, spec.accent, spec.action === this.hoveredAction, enabled);
      mat.needsUpdate = true;
    });
  }
}
