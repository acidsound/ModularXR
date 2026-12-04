import * as THREE from 'three';
import { STUDIO_PALETTE_5 } from '@modularxr/scene-schema';
import { createTextCanvas, createTextTexture, drawText, textFont } from './TextTexture3D.js';

interface SwatchDotEntry {
  hex: string;
  label: string;
  disc: THREE.Mesh;
  ring: THREE.Mesh;
  ringMat: THREE.MeshBasicMaterial;
}

/**
 * Floating 3D color swatch pop-out displayed above the right XR controller
 * when cycling object/cable colors via the right thumbstick.
 */
export class SwatchPopout3D {
  readonly group = new THREE.Group();
  private readonly entries: SwatchDotEntry[] = [];
  private readonly labelMesh: THREE.Mesh;
  private readonly labelCanvas: HTMLCanvasElement | null;
  private readonly labelTex: THREE.CanvasTexture | null;
  private activeHex: string = STUDIO_PALETTE_5[0].hex;
  private initialized = false;
  private hideAtSec = -1;
  private pinned = false;

  constructor() {
    this.group.name = 'xr_swatch_popout_3d';
    this.group.visible = false;

    const plateMat = new THREE.MeshBasicMaterial({
      color: '#10151e',
      transparent: true,
      opacity: 0.88,
      depthWrite: false
    });
    const plate = new THREE.Mesh(new THREE.PlaneGeometry(0.155, 0.056), plateMat);
    plate.position.set(0, 0.004, -0.002);
    this.group.add(plate);

    const spacing = 0.026;
    const startX = -((STUDIO_PALETTE_5.length - 1) * spacing) * 0.5;
    STUDIO_PALETTE_5.forEach((swatch, idx) => {
      const x = startX + idx * spacing;
      const discMat = new THREE.MeshBasicMaterial({
        color: swatch.hex,
        toneMapped: false
      });
      const disc = new THREE.Mesh(new THREE.CircleGeometry(0.0085, 24), discMat);
      disc.position.set(x, -0.005, 0.001);

      const ringMat = new THREE.MeshBasicMaterial({
        color: '#ffffff',
        transparent: true,
        opacity: 0.95,
        toneMapped: false
      });
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.010, 0.0132, 28), ringMat);
      ring.position.set(x, -0.005, 0.003);
      ring.visible = false;

      this.group.add(disc, ring);
      this.entries.push({ hex: swatch.hex, label: swatch.label, disc, ring, ringMat });
    });

    if (typeof document !== 'undefined') {
      this.labelCanvas = createTextCanvas(280, 44, 0.14 / 0.022);
      this.labelTex = createTextTexture(this.labelCanvas);
    } else {
      this.labelCanvas = null;
      this.labelTex = null;
    }
    const labelMat = new THREE.MeshBasicMaterial({
      map: this.labelTex,
      transparent: true,
      depthWrite: false,
      toneMapped: false
    });
    this.labelMesh = new THREE.Mesh(new THREE.PlaneGeometry(0.14, 0.022), labelMat);
    this.labelMesh.position.set(0, 0.017, 0.002);
    this.group.add(this.labelMesh);

    this.applyActiveSwatch(this.activeHex);
  }

  private applyActiveSwatch(hex: string): void {
    if (this.initialized && this.activeHex.toLowerCase() === hex.toLowerCase()) return;
    this.initialized = true;
    this.activeHex = hex;
    let label = hex;
    for (const entry of this.entries) {
      const selected = entry.hex.toLowerCase() === hex.toLowerCase();
      entry.ring.visible = selected;
      entry.disc.scale.setScalar(selected ? 1.32 : 0.88);
      entry.disc.position.z = selected ? 0.006 : 0.001;
      entry.ring.position.z = selected ? 0.007 : 0.002;
      if (selected) label = entry.label;
    }

    if (this.labelCanvas && this.labelTex) {
      const ctx = this.labelCanvas.getContext('2d')!;
      ctx.clearRect(0, 0, this.labelCanvas.width, this.labelCanvas.height);
      ctx.fillStyle = hex;
      ctx.font = textFont(800, 22);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      drawText(ctx, label, this.labelCanvas.width * 0.5, this.labelCanvas.height * 0.52);
      this.labelTex.needsUpdate = true;
    }
  }

  show(hex: string, nowSec: number, durationSec = 1.8): void {
    this.applyActiveSwatch(hex);
    this.hideAtSec = nowSec + durationSec;
    this.group.visible = true;
  }

  setPinned(pinned: boolean, hex?: string): void {
    if (this.pinned === pinned && (!hex || this.activeHex.toLowerCase() === hex.toLowerCase())) {
      return;
    }
    this.pinned = pinned;
    if (hex) this.applyActiveSwatch(hex);
    if (pinned) this.group.visible = true;
  }

  update(nowSec: number, anchorPos: THREE.Vector3, cameraQuat: THREE.Quaternion): void {
    const visible = this.pinned || nowSec <= this.hideAtSec;
    this.group.visible = visible;
    if (!visible) return;
    this.group.position.copy(anchorPos);
    this.group.quaternion.copy(cameraQuat);
  }

  dispose(): void {
    this.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        if (obj.material instanceof THREE.Material) obj.material.dispose();
      }
    });
    this.labelTex?.dispose();
  }
}
