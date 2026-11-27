import * as THREE from 'three';

export interface VirtualKeyHit {
  key: string;
}

const KEY_ROWS: readonly (readonly string[])[] = [
  ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', '-'],
  ['Q', 'W', 'E', 'R', 'T', 'Y', 'U', 'I', 'O', 'P'],
  ['A', 'S', 'D', 'F', 'G', 'H', 'J', 'K', 'L', '/'],
  ['Z', 'X', 'C', 'V', 'B', 'N', 'M', '_', '#']
];

const ACTION_KEYS: readonly { key: string; label: string; width: number; accent: string }[] = [
  { key: 'SPACE', label: 'SPACE', width: 0.135, accent: '#2D3748' },
  { key: 'BKSP', label: 'BKSP', width: 0.082, accent: '#475569' },
  { key: 'CLEAR', label: 'CLEAR', width: 0.082, accent: '#475569' },
  { key: 'CANCEL', label: 'CANCEL', width: 0.088, accent: '#FF4757' },
  { key: 'OK', label: 'OK', width: 0.088, accent: '#2ED573' }
];

function createKeyButtonTexture(label: string, accentHex: string, hovered: boolean): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 160;
  canvas.height = 96;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = hovered ? '#263042' : '#151B26';
  ctx.strokeStyle = hovered ? '#38E8DF' : accentHex;
  ctx.lineWidth = hovered ? 6 : 3;
  ctx.beginPath();
  ctx.roundRect(4, 4, 152, 88, 12);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#F8FAFC';
  ctx.font = label.length > 2 ? '800 26px ui-monospace, SFMono-Regular, Menlo, monospace' : '800 38px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, 80, 50);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class VirtualKeyboard3D {
  readonly group = new THREE.Group();
  readonly keyMeshes: THREE.Mesh[] = [];
  private value = '';
  private promptLabel = 'RENAME';
  private hoveredKey: string | null = null;
  private onConfirmCb: ((text: string) => void) | null = null;
  private onCancelCb: (() => void) | null = null;

  private readonly displayCanvas: HTMLCanvasElement | null;
  private readonly displayTex: THREE.CanvasTexture | null;
  private readonly keyMeta = new Map<THREE.Mesh, { key: string; label: string; accent: string }>();

  constructor() {
    this.group.name = 'virtual_english_keyboard_3d';
    this.group.visible = false;
    this.group.renderOrder = 45;

    const backPlate = new THREE.Mesh(
      new THREE.PlaneGeometry(0.56, 0.36),
      new THREE.MeshBasicMaterial({
        color: '#0A0D13',
        transparent: true,
        opacity: 0.96,
        side: THREE.DoubleSide,
        depthTest: false,
        depthWrite: false
      })
    );
    backPlate.position.z = -0.003;
    backPlate.renderOrder = 45;
    this.group.add(backPlate);

    if (typeof document !== 'undefined') {
      this.displayCanvas = document.createElement('canvas');
      this.displayCanvas.width = 640;
      this.displayCanvas.height = 96;
      this.displayTex = new THREE.CanvasTexture(this.displayCanvas);
      this.displayTex.colorSpace = THREE.SRGBColorSpace;
    } else {
      this.displayCanvas = null;
      this.displayTex = null;
    }

    const displayMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(0.52, 0.064),
      new THREE.MeshBasicMaterial({
        map: this.displayTex,
        transparent: true,
        depthTest: false,
        depthWrite: false
      })
    );
    displayMesh.position.set(0, 0.132, 0.002);
    displayMesh.renderOrder = 46;
    this.group.add(displayMesh);

    KEY_ROWS.forEach((row, rIdx) => {
      const pitch = 0.046;
      const y = 0.068 - rIdx * 0.048;
      row.forEach((k, cIdx) => {
        const x = (cIdx - (row.length - 1) * 0.5) * pitch;
        this.createKeyMesh(k, k, x, y, 0.041, 0.040, '#2D3748');
      });
    });

    let cursorX = -0.252;
    const actionY = -0.132;
    for (const act of ACTION_KEYS) {
      const cx = cursorX + act.width * 0.5;
      this.createKeyMesh(act.key, act.label, cx, actionY, act.width, 0.044, act.accent);
      cursorX += act.width + 0.008;
    }

    this.refreshDisplay();
  }

  private createKeyMesh(
    key: string,
    label: string,
    x: number,
    y: number,
    w: number,
    h: number,
    accent: string
  ): void {
    const mat = new THREE.MeshBasicMaterial({
      map: createKeyButtonTexture(label, accent, false),
      transparent: true,
      depthTest: false,
      depthWrite: false
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
    mesh.position.set(x, y, 0.003);
    mesh.renderOrder = 47;
    mesh.userData = { vkKey: key };
    this.keyMeshes.push(mesh);
    this.keyMeta.set(mesh, { key, label, accent });
    this.group.add(mesh);
  }

  get isOpen(): boolean {
    return this.group.visible;
  }

  get currentText(): string {
    return this.value;
  }

  open(
    titlePrompt: string,
    initialText: string,
    onConfirm: (text: string) => void,
    onCancel?: () => void
  ): void {
    this.promptLabel = titlePrompt;
    this.value = initialText.toUpperCase().slice(0, 22);
    this.onConfirmCb = onConfirm;
    this.onCancelCb = onCancel ?? null;
    this.group.visible = true;
    this.setHoveredKey(null);
    this.refreshDisplay();
  }

  close(): void {
    this.group.visible = false;
    this.setHoveredKey(null);
  }

  attachToPose(pos: THREE.Vector3, quat: THREE.Quaternion): void {
    this.group.position.copy(pos);
    this.group.quaternion.copy(quat);
  }

  setHoveredKey(key: string | null): void {
    if (key === this.hoveredKey) return;
    this.hoveredKey = key;
    for (const mesh of this.keyMeshes) {
      const meta = this.keyMeta.get(mesh);
      if (!meta) continue;
      const mat = mesh.material as THREE.MeshBasicMaterial;
      mat.map?.dispose();
      mat.map = createKeyButtonTexture(meta.label, meta.accent, meta.key === key);
      mat.needsUpdate = true;
    }
  }

  pressKey(key: string): boolean {
    if (!this.group.visible) return false;
    if (key === 'OK') {
      const trimmed = this.value.trim();
      const cb = this.onConfirmCb;
      this.close();
      if (trimmed.length > 0) cb?.(trimmed);
      return true;
    }
    if (key === 'CANCEL') {
      const cb = this.onCancelCb;
      this.close();
      cb?.();
      return true;
    }
    if (key === 'CLEAR') {
      this.value = '';
      this.refreshDisplay();
      return true;
    }
    if (key === 'BKSP') {
      this.value = this.value.slice(0, -1);
      this.refreshDisplay();
      return true;
    }
    if (key === 'SPACE') {
      if (this.value.length < 22) this.value += ' ';
      this.refreshDisplay();
      return true;
    }
    if (key.length === 1 && this.value.length < 22) {
      this.value += key.toUpperCase();
      this.refreshDisplay();
      return true;
    }
    return false;
  }

  private refreshDisplay(): void {
    if (!this.displayCanvas || !this.displayTex) return;
    const ctx = this.displayCanvas.getContext('2d')!;
    ctx.clearRect(0, 0, 640, 96);
    ctx.fillStyle = '#131924';
    ctx.strokeStyle = '#38E8DF';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.roundRect(4, 4, 632, 88, 12);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#94A3B8';
    ctx.font = '700 18px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillText(this.promptLabel.slice(0, 34), 20, 28);

    ctx.fillStyle = '#F8FAFC';
    ctx.font = '800 30px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillText(`${this.value}_`, 20, 66);
    this.displayTex.needsUpdate = true;
  }
}
