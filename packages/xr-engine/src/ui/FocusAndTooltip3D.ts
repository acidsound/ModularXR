import * as THREE from 'three';

function buildCornerBracketGeometry(halfW: number, halfH: number, leg: number): THREE.BufferGeometry {
  const l = Math.min(leg, halfW * 0.7, halfH * 0.7);
  const pts: number[] = [
    // Top-left
    -halfW, halfH - l, 0, -halfW, halfH, 0,
    -halfW, halfH, 0, -halfW + l, halfH, 0,
    // Top-right
    halfW - l, halfH, 0, halfW, halfH, 0,
    halfW, halfH, 0, halfW, halfH - l, 0,
    // Bottom-right
    halfW, -halfH + l, 0, halfW, -halfH, 0,
    halfW, -halfH, 0, halfW - l, -halfH, 0,
    // Bottom-left
    -halfW + l, -halfH, 0, -halfW, -halfH, 0,
    -halfW, -halfH, 0, -halfW, -halfH + l, 0
  ];
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  return geom;
}

export class FocusAndValueHUD3D {
  readonly group = new THREE.Group();
  private readonly bracket: THREE.LineSegments;
  private readonly bracketMat: THREE.LineBasicMaterial;
  private readonly badgeMesh: THREE.Mesh;
  private readonly badgeCanvas: HTMLCanvasElement | null;
  private readonly badgeCtx: CanvasRenderingContext2D | null;
  private readonly badgeTex: THREE.CanvasTexture | null;
  private lastText = '';
  private lastRadius = -1;
  private lastTarget: THREE.Object3D | null = null;
  private cachedHalfW = 0.024;
  private cachedHalfH = 0.024;
  private readonly tmpBox = new THREE.Box3();
  private readonly tmpSize = new THREE.Vector3();
  private readonly tmpCenter = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();

  constructor() {
    this.group.name = 'focus_and_live_value_hud';

    this.bracketMat = new THREE.LineBasicMaterial({
      color: '#38E8DF',
      transparent: true,
      opacity: 0.95,
      depthTest: false
    });
    this.bracket = new THREE.LineSegments(buildCornerBracketGeometry(0.024, 0.024, 0.008), this.bracketMat);
    this.bracket.renderOrder = 35;
    this.bracket.visible = false;

    if (typeof document !== 'undefined') {
      this.badgeCanvas = document.createElement('canvas');
      this.badgeCanvas.width = 384;
      this.badgeCanvas.height = 88;
      this.badgeCtx = this.badgeCanvas.getContext('2d');
      this.badgeTex = new THREE.CanvasTexture(this.badgeCanvas);
      this.badgeTex.colorSpace = THREE.SRGBColorSpace;
    } else {
      this.badgeCanvas = null;
      this.badgeCtx = null;
      this.badgeTex = null;
    }

    const badgeMat = new THREE.MeshBasicMaterial({
      map: this.badgeTex,
      transparent: true,
      depthTest: false,
      depthWrite: false
    });
    this.badgeMesh = new THREE.Mesh(new THREE.PlaneGeometry(0.135, 0.031), badgeMat);
    this.badgeMesh.renderOrder = 36;
    this.badgeMesh.visible = false;

    this.group.add(this.bracket, this.badgeMesh);
  }

  hide(): void {
    this.bracket.visible = false;
    this.badgeMesh.visible = false;
  }

  showOnTarget(
    target: THREE.Object3D,
    camera: THREE.Camera,
    titleText: string,
    valueText: string,
    accentHex = '#38E8DF',
    isActiveDrag = false
  ): void {
    target.updateWorldMatrix(true, false);
    if (target !== this.lastTarget) {
      this.lastTarget = target;
      this.tmpBox.setFromObject(target);
      if (this.tmpBox.isEmpty()) {
        this.cachedHalfW = 0.021;
        this.cachedHalfH = 0.021;
      } else {
        this.tmpBox.getSize(this.tmpSize);
        this.cachedHalfW = Math.max(0.013, Math.min(0.24, this.tmpSize.x * 0.58));
        this.cachedHalfH = Math.max(0.013, Math.min(0.16, this.tmpSize.y * 0.58));
      }
    }
    target.getWorldPosition(this.tmpCenter);
    target.getWorldQuaternion(this.tmpQuat);
    const halfW = this.cachedHalfW;
    const halfH = this.cachedHalfH;
    const keyRadius = Math.round((halfW + halfH) * 1000);
    if (keyRadius !== this.lastRadius) {
      this.lastRadius = keyRadius;
      this.bracket.geometry.dispose();
      this.bracket.geometry = buildCornerBracketGeometry(halfW, halfH, Math.max(0.005, Math.min(halfW, halfH) * 0.45));
    }

    this.bracketMat.color.set(isActiveDrag ? '#FFA502' : accentHex);
    this.bracket.position.copy(this.tmpCenter);
    this.bracket.quaternion.copy(this.tmpQuat);
    this.bracket.translateZ(0.012);
    this.bracket.visible = true;

    const combined = `${titleText}|${valueText}|${isActiveDrag ? '1' : '0'}|${accentHex}`;
    if (combined !== this.lastText && this.badgeCtx && this.badgeCanvas && this.badgeTex) {
      this.lastText = combined;
      const ctx = this.badgeCtx;
      ctx.clearRect(0, 0, 384, 88);

      ctx.fillStyle = isActiveDrag ? 'rgba(15, 20, 28, 0.96)' : 'rgba(13, 17, 24, 0.90)';
      ctx.strokeStyle = isActiveDrag ? '#FFA502' : accentHex;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.roundRect(4, 4, 376, 80, 12);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#9AA6B8';
      ctx.font = '700 20px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(titleText.slice(0, 22), 20, 28);

      ctx.fillStyle = '#F8FAFC';
      ctx.font = '800 28px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillText(valueText.slice(0, 20), 20, 60);
      this.badgeTex.needsUpdate = true;
    }

    this.badgeMesh.position.copy(this.tmpCenter);
    this.badgeMesh.position.y += halfH + 0.028;
    this.badgeMesh.quaternion.copy(camera.quaternion);
    this.badgeMesh.visible = Boolean(valueText);
  }
}
