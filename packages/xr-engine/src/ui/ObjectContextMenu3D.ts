import * as THREE from 'three';

export type ContextMenuAction = 'rename' | 'duplicate' | 'delete' | 'close';

export interface SelectedStageEntity {
  kind: 'module' | 'rack' | 'cable';
  id: string;
  label: string;
}

const MENU_ACTIONS: readonly { action: ContextMenuAction; label: string; accent: string }[] = [
  { action: 'rename', label: 'RENAME', accent: '#38E8DF' },
  { action: 'duplicate', label: 'DUPLICATE', accent: '#2ED573' },
  { action: 'delete', label: 'DELETE', accent: '#FF4757' },
  { action: 'close', label: 'CLOSE', accent: '#64748B' }
];

function makeMenuBtnTexture(label: string, accent: string, hovered: boolean, enabled: boolean): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 320;
  canvas.height = 72;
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
  ctx.font = '800 24px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, 36, 37);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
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
      new THREE.PlaneGeometry(0.28, 0.28),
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
      this.headerCanvas = document.createElement('canvas');
      this.headerCanvas.width = 384;
      this.headerCanvas.height = 64;
      this.headerTex = new THREE.CanvasTexture(this.headerCanvas);
      this.headerTex.colorSpace = THREE.SRGBColorSpace;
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
    headerMesh.position.set(0, 0.106, 0.002);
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
      btn.position.set(0, 0.052 - idx * 0.052, 0.003);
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
    if (this.target.kind === 'cable' && (action === 'rename' || action === 'duplicate')) {
      return false;
    }
    return true;
  }

  setHoveredAction(action: ContextMenuAction | null): void {
    if (action === this.hoveredAction) return;
    this.hoveredAction = action;
    this.refreshButtons();
  }

  private refreshVisuals(): void {
    if (this.headerCanvas && this.headerTex && this.target) {
      const ctx = this.headerCanvas.getContext('2d')!;
      ctx.clearRect(0, 0, 384, 64);
      ctx.fillStyle = '#38E8DF';
      ctx.font = '800 18px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillText(this.target.kind.toUpperCase(), 12, 22);
      ctx.fillStyle = '#F8FAFC';
      ctx.font = '800 22px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillText(this.target.label.slice(0, 22), 12, 48);
      this.headerTex.needsUpdate = true;
    }
    this.refreshButtons();
  }

  private refreshButtons(): void {
    MENU_ACTIONS.forEach((spec, idx) => {
      const mesh = this.buttonMeshes[idx]!;
      const enabled = this.isActionEnabled(spec.action);
      const mat = mesh.material as THREE.MeshBasicMaterial;
      mat.map?.dispose();
      mat.map = makeMenuBtnTexture(spec.label, spec.accent, spec.action === this.hoveredAction, enabled);
      mat.needsUpdate = true;
    });
  }
}
