import * as THREE from 'three';
import {
  MODULE_CATALOG,
  STUDIO_PALETTE_5,
  type ModuleDescriptor
} from '@modularxr/scene-schema';

export interface PaletteItemSpec {
  kind: 'module' | 'rack';
  typeId: string;
  title: string;
  subtitle: string;
  description: string;
  accentHex: string;
}

export type PaletteControlAction = 'prev' | 'next' | 'close';

const ITEMS_PER_PAGE = 6;

function makeCardTexture(
  item: PaletteItemSpec,
  hovered: boolean,
  targetRackLabel: string | null
): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 320;
  canvas.height = 176;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = hovered ? '#1E2532' : '#131821';
  ctx.strokeStyle = hovered ? item.accentHex : '#2D3748';
  ctx.lineWidth = hovered ? 6 : 3;
  ctx.beginPath();
  ctx.roundRect(4, 4, 312, 168, 14);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = item.accentHex;
  ctx.fillRect(18, 20, 8, 42);

  ctx.fillStyle = '#F1F5F9';
  ctx.font = '800 24px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillText(item.title.slice(0, 18), 36, 42);

  ctx.fillStyle = '#94A3B8';
  ctx.font = '700 18px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillText(item.subtitle, 36, 70);

  const canAutoMountToRack =
    Boolean(targetRackLabel) &&
    item.kind === 'module' &&
    !item.subtitle.startsWith('FREE 3D') &&
    item.typeId !== 'MonitorSpeaker3D';

  ctx.fillStyle = canAutoMountToRack ? (hovered ? '#38E8DF' : '#94A3B8') : hovered ? '#E2E8F0' : '#64748B';
  ctx.font = '600 15px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillText(
    canAutoMountToRack
      ? `CLICK: + ${targetRackLabel!.slice(0, 12)} · DRAG: MOVE`
      : 'R-GRIP / CLICK TO PLACE',
    20,
    146
  );

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeNavBtnTexture(label: string, hovered: boolean): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 160;
  canvas.height = 56;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = hovered ? '#243044' : '#161D2A';
  ctx.strokeStyle = hovered ? '#38E8DF' : '#334155';
  ctx.lineWidth = hovered ? 5 : 3;
  ctx.beginPath();
  ctx.roundRect(3, 3, 154, 50, 10);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#F8FAFC';
  ctx.font = '800 22px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, 80, 29);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class LeftHandPalette3D {
  readonly group = new THREE.Group();
  readonly cardMeshes: THREE.Mesh[] = [];
  readonly navMeshes: THREE.Mesh[] = [];
  readonly backPlate: THREE.Mesh;
  private readonly items: PaletteItemSpec[];
  private page = 0;
  private hoveredIdx = -1;
  private hoveredAction: PaletteControlAction | null = null;
  private targetRackLabel: string | null = null;

  private readonly headerMesh: THREE.Mesh;
  private readonly headerCanvas: HTMLCanvasElement | null;
  private readonly headerTex: THREE.CanvasTexture | null;

  private readonly tooltipMesh: THREE.Mesh;
  private readonly tooltipCanvas: HTMLCanvasElement | null;
  private readonly tooltipTex: THREE.CanvasTexture | null;
  private lastTooltipKey = '';

  constructor() {
    this.group.name = 'left_hand_module_palette_3d';
    this.group.visible = false;
    this.group.renderOrder = 30;

    this.items = [
      {
        kind: 'rack',
        typeId: 'Rack7U120HP',
        title: '+ 7U RACK CASE',
        subtitle: '120HP MOVABLE BOAT',
        description: 'Placeable 120HP aluminum rack case. Grab side handles to move the rack and all mounted modules.',
        accentHex: STUDIO_PALETTE_5[4].hex
      },
      ...MODULE_CATALOG.map((m: ModuleDescriptor, idx: number): PaletteItemSpec => ({
        kind: 'module',
        typeId: m.typeId,
        title: m.title,
        subtitle: m.hp > 0 ? `${m.hp} HP · ${m.category.toUpperCase()}` : `FREE 3D · ${m.category.toUpperCase()}`,
        description: m.description,
        accentHex: STUDIO_PALETTE_5[idx % STUDIO_PALETTE_5.length]!.hex
      }))
    ];

    this.backPlate = new THREE.Mesh(
      new THREE.PlaneGeometry(0.46, 0.39),
      new THREE.MeshBasicMaterial({
        color: '#0B0E14',
        transparent: true,
        opacity: 0.94,
        side: THREE.DoubleSide,
        depthTest: false,
        depthWrite: false
      })
    );
    this.backPlate.position.set(0, -0.015, -0.004);
    this.backPlate.renderOrder = 30;
    this.group.add(this.backPlate);

    if (typeof document !== 'undefined') {
      this.headerCanvas = document.createElement('canvas');
      this.headerCanvas.width = 512;
      this.headerCanvas.height = 64;
      this.headerTex = new THREE.CanvasTexture(this.headerCanvas);
      this.headerTex.colorSpace = THREE.SRGBColorSpace;

      this.tooltipCanvas = document.createElement('canvas');
      this.tooltipCanvas.width = 640;
      this.tooltipCanvas.height = 140;
      this.tooltipTex = new THREE.CanvasTexture(this.tooltipCanvas);
      this.tooltipTex.colorSpace = THREE.SRGBColorSpace;
    } else {
      this.headerCanvas = null;
      this.headerTex = null;
      this.tooltipCanvas = null;
      this.tooltipTex = null;
    }

    this.headerMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(0.43, 0.042),
      new THREE.MeshBasicMaterial({
        map: this.headerTex,
        transparent: true,
        depthTest: false,
        depthWrite: false
      })
    );
    this.headerMesh.position.set(0, 0.146, 0.002);
    this.headerMesh.renderOrder = 31;
    this.group.add(this.headerMesh);

    for (let slot = 0; slot < ITEMS_PER_PAGE; slot++) {
      const col = slot % 2;
      const row = Math.floor(slot / 2);
      const card = new THREE.Mesh(
        new THREE.PlaneGeometry(0.20, 0.070),
        new THREE.MeshBasicMaterial({
          color: '#ffffff',
          transparent: true,
          depthTest: false,
          depthWrite: false
        })
      );
      card.position.set(col === 0 ? -0.108 : 0.108, 0.082 - row * 0.078, 0.003);
      card.renderOrder = 32;
      this.cardMeshes.push(card);
      this.group.add(card);
    }

    // Desktop & XR clickable footer pagination bar (< PREV | PAGE | NEXT > | CLOSE)
    const navSpecs: Array<{ action: PaletteControlAction; label: string; x: number; w: number }> = [
      { action: 'prev', label: '◀ PREV', x: -0.148, w: 0.118 },
      { action: 'next', label: 'NEXT ▶', x: 0.0, w: 0.118 },
      { action: 'close', label: '✕ CLOSE', x: 0.148, w: 0.118 }
    ];
    for (const ns of navSpecs) {
      const btn = new THREE.Mesh(
        new THREE.PlaneGeometry(ns.w, 0.038),
        new THREE.MeshBasicMaterial({
          map: makeNavBtnTexture(ns.label, false),
          transparent: true,
          depthTest: false,
          depthWrite: false
        })
      );
      btn.position.set(ns.x, -0.165, 0.003);
      btn.renderOrder = 32;
      btn.userData = { paletteAction: ns.action, navLabel: ns.label };
      this.navMeshes.push(btn);
      this.group.add(btn);
    }

    this.tooltipMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(0.44, 0.090),
      new THREE.MeshBasicMaterial({
        map: this.tooltipTex,
        transparent: true,
        depthTest: false,
        depthWrite: false
      })
    );
    this.tooltipMesh.position.set(0, -0.250, 0.012);
    this.tooltipMesh.renderOrder = 33;
    this.tooltipMesh.visible = false;
    this.group.add(this.tooltipMesh);

    this.refreshPageVisuals();
  }

  get isOpen(): boolean {
    return this.group.visible;
  }

  get pageCount(): number {
    return Math.ceil(this.items.length / ITEMS_PER_PAGE);
  }

  get currentPage(): number {
    return this.page;
  }

  toggle(open?: boolean): boolean {
    this.group.visible = open ?? !this.group.visible;
    if (!this.group.visible) {
      this.setHoveredItem(null);
      this.setHoveredAction(null);
    }
    return this.group.visible;
  }

  stepPage(delta: number): void {
    const total = this.pageCount;
    this.page = ((this.page + delta) % total + total) % total;
    this.hoveredIdx = -1;
    this.refreshPageVisuals();
  }

  getItemByObject(obj: THREE.Object3D): PaletteItemSpec | null {
    const idx = obj.userData.paletteItemIndex as number | undefined;
    if (idx === undefined) return null;
    return this.items[idx] ?? null;
  }

  getActionByObject(obj: THREE.Object3D): PaletteControlAction | null {
    return (obj.userData.paletteAction as PaletteControlAction | undefined) ?? null;
  }

  setHoveredAction(action: PaletteControlAction | null): void {
    if (action === this.hoveredAction) return;
    this.hoveredAction = action;
    for (const btn of this.navMeshes) {
      const a = btn.userData.paletteAction as PaletteControlAction;
      const lbl = String(btn.userData.navLabel ?? '');
      const mat = btn.material as THREE.MeshBasicMaterial;
      mat.map?.dispose();
      mat.map = makeNavBtnTexture(lbl, a === action);
      mat.needsUpdate = true;
    }
  }

  setHoveredItem(item: PaletteItemSpec | null): void {
    const nextIdx = item ? this.items.indexOf(item) : -1;
    if (nextIdx !== this.hoveredIdx) {
      this.hoveredIdx = nextIdx;
      this.refreshPageVisuals();
    }
    if (!item || !this.group.visible) {
      this.tooltipMesh.visible = false;
      return;
    }

    this.tooltipMesh.visible = true;
    const key = `${item.typeId}:${item.title}`;
    if (key !== this.lastTooltipKey && this.tooltipCanvas && this.tooltipTex) {
      this.lastTooltipKey = key;
      const ctx = this.tooltipCanvas.getContext('2d')!;
      ctx.clearRect(0, 0, 640, 140);
      ctx.fillStyle = 'rgba(12, 16, 23, 0.96)';
      ctx.strokeStyle = item.accentHex;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.roundRect(4, 4, 632, 132, 12);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = item.accentHex;
      ctx.font = '800 22px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillText(`${item.title}  (${item.subtitle})`, 20, 34);

      ctx.fillStyle = '#E2E8F0';
      ctx.font = '600 19px ui-monospace, SFMono-Regular, Menlo, monospace';
      const words = item.description.split(' ');
      let line1 = '';
      let line2 = '';
      for (const w of words) {
        if ((line1 + ' ' + w).trim().length <= 54) {
          line1 = (line1 + ' ' + w).trim();
        } else {
          line2 = (line2 + ' ' + w).trim();
        }
      }
      ctx.fillText(line1, 20, 74);
      if (line2) ctx.fillText(line2.slice(0, 56), 20, 106);
      this.tooltipTex.needsUpdate = true;
    }
  }

  setTargetRackLabel(label: string | null): void {
    const normalized = label?.trim() || null;
    if (normalized === this.targetRackLabel) return;
    this.targetRackLabel = normalized;
    this.refreshPageVisuals();
  }

  attachToPose(pos: THREE.Vector3, quat: THREE.Quaternion): void {
    this.group.position.copy(pos);
    this.group.quaternion.copy(quat);
  }

  private refreshPageVisuals(): void {
    if (this.headerCanvas && this.headerTex) {
      const ctx = this.headerCanvas.getContext('2d')!;
      ctx.clearRect(0, 0, 512, 64);
      if (this.targetRackLabel) {
        ctx.fillStyle = '#38E8DF';
        ctx.font = '800 20px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.fillText(
          `PALETTE P.${this.page + 1}/${this.pageCount} · RACK: ${this.targetRackLabel.slice(0, 12)}`,
          12,
          38
        );
      } else {
        ctx.fillStyle = '#E2E8F0';
        ctx.font = '800 22px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.fillText(`HARDWARE PALETTE   PAGE ${this.page + 1} / ${this.pageCount}`, 12, 38);
        ctx.fillStyle = '#94A3B8';
        ctx.font = '700 16px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.fillText('WHEEL / [ ]', 382, 38);
      }
      this.headerTex.needsUpdate = true;
    }

    const base = this.page * ITEMS_PER_PAGE;
    for (let slot = 0; slot < ITEMS_PER_PAGE; slot++) {
      const mesh = this.cardMeshes[slot]!;
      const itemIdx = base + slot;
      const item = this.items[itemIdx];
      if (!item) {
        mesh.visible = false;
        mesh.userData = {};
        continue;
      }
      mesh.visible = true;
      mesh.userData = { paletteItemIndex: itemIdx };
      const mat = mesh.material as THREE.MeshBasicMaterial;
      mat.map?.dispose();
      mat.map = makeCardTexture(item, itemIdx === this.hoveredIdx, this.targetRackLabel);
      mat.needsUpdate = true;
    }
  }
}
