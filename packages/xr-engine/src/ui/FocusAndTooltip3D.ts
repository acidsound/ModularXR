import * as THREE from 'three';
import { createTextCanvas, createTextTexture, drawText, textFont } from './TextTexture3D.js';

function writeCornerBracketPositions(arr: Float32Array, halfW: number, halfH: number, leg: number): void {
  const l = Math.min(leg, halfW * 0.7, halfH * 0.7);
  // Top-left
  arr[0] = -halfW; arr[1] = halfH - l; arr[2] = 0;
  arr[3] = -halfW; arr[4] = halfH; arr[5] = 0;
  arr[6] = -halfW; arr[7] = halfH; arr[8] = 0;
  arr[9] = -halfW + l; arr[10] = halfH; arr[11] = 0;
  // Top-right
  arr[12] = halfW - l; arr[13] = halfH; arr[14] = 0;
  arr[15] = halfW; arr[16] = halfH; arr[17] = 0;
  arr[18] = halfW; arr[19] = halfH; arr[20] = 0;
  arr[21] = halfW; arr[22] = halfH - l; arr[23] = 0;
  // Bottom-right
  arr[24] = halfW; arr[25] = -halfH + l; arr[26] = 0;
  arr[27] = halfW; arr[28] = -halfH; arr[29] = 0;
  arr[30] = halfW; arr[31] = -halfH; arr[32] = 0;
  arr[33] = halfW - l; arr[34] = -halfH; arr[35] = 0;
  // Bottom-left
  arr[36] = -halfW + l; arr[37] = -halfH; arr[38] = 0;
  arr[39] = -halfW; arr[40] = -halfH; arr[41] = 0;
  arr[42] = -halfW; arr[43] = -halfH; arr[44] = 0;
  arr[45] = -halfW; arr[46] = -halfH + l; arr[47] = 0;
}

function buildCornerBracketGeometry(halfW: number, halfH: number, leg: number): THREE.BufferGeometry {
  const pts = new Float32Array(48);
  writeCornerBracketPositions(pts, halfW, halfH, leg);
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(pts, 3));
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
      this.badgeCanvas = createTextCanvas(384, 88, 0.135 / 0.031);
      this.badgeCtx = this.badgeCanvas.getContext('2d');
      this.badgeTex = createTextTexture(this.badgeCanvas);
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
      const explicitHalf = target.userData?.hudHalfSize as [number, number] | undefined;
      if (explicitHalf) {
        this.cachedHalfW = explicitHalf[0];
        this.cachedHalfH = explicitHalf[1];
      } else {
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
    }
    target.getWorldPosition(this.tmpCenter);
    target.getWorldQuaternion(this.tmpQuat);
    const halfW = this.cachedHalfW;
    const halfH = this.cachedHalfH;
    const keyRadius = Math.round(halfW * 1000) * 1000 + Math.round(halfH * 1000);
    if (keyRadius !== this.lastRadius) {
      this.lastRadius = keyRadius;
      const posAttr = this.bracket.geometry.getAttribute('position') as THREE.BufferAttribute;
      writeCornerBracketPositions(
        posAttr.array as Float32Array,
        halfW,
        halfH,
        Math.max(0.005, Math.min(halfW, halfH) * 0.45)
      );
      posAttr.needsUpdate = true;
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
      ctx.font = textFont(700, 20);
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      drawText(ctx, titleText.slice(0, 22), 20, 28);

      ctx.fillStyle = '#F8FAFC';
      ctx.font = textFont(800, 28);
      drawText(ctx, valueText.slice(0, 20), 20, 60);
      this.badgeTex.needsUpdate = true;
    }

    this.badgeMesh.position.copy(this.tmpCenter);
    this.badgeMesh.position.y += halfH + 0.028;
    this.badgeMesh.quaternion.copy(camera.quaternion);
    this.badgeMesh.visible = Boolean(valueText);
  }
}
