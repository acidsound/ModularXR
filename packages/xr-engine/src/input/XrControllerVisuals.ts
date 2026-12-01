import * as THREE from 'three';

export type XrControllerMode = 'ray' | 'direct_pinch' | 'drumstick';

export const DRUMSTICK_LENGTH_M = 0.28;

function makeLatheAlongNegZ(profileZR: ReadonlyArray<[number, number]>, segments = 20): THREE.LatheGeometry {
  const pts = profileZR.map(([z, r]) => new THREE.Vector2(Math.max(0.0001, r), -z));
  const geom = new THREE.LatheGeometry(pts, segments);
  // LatheGeometry revolves around +Y; rotate -90 deg around X so +Y maps to -Z (forward along controller ray)
  geom.rotateX(-Math.PI / 2);
  geom.computeVertexNormals();
  return geom;
}

/**
 * Zero-Primitive compliant 3D controller visuals supporting 3 explicit states:
 * - 'ray': machined emitter wand + accent ring + tip cursor
 * - 'direct_pinch': stylized thumb/index pincer hand snapped onto the grabbed control
 * - 'drumstick': tapered drumstick with glowing bead tip for PercPod striking
 */
export class XrControllerVisual {
  readonly controllerGroup = new THREE.Group();
  readonly pinchGroup = new THREE.Group();
  private readonly wandGroup = new THREE.Group();
  private readonly stickGroup = new THREE.Group();
  private readonly accentMat: THREE.MeshStandardMaterial;
  private readonly tipMat: THREE.MeshBasicMaterial;
  private readonly stickTipMat: THREE.MeshStandardMaterial;
  private readonly bodyMat: THREE.MeshStandardMaterial;
  private readonly metalMat: THREE.MeshStandardMaterial;
  private mode: XrControllerMode = 'ray';

  constructor(initialHex: string) {
    this.controllerGroup.name = 'xr_controller_visual';
    this.pinchGroup.name = 'xr_pinch_hand_visual';
    this.pinchGroup.visible = false;

    this.bodyMat = new THREE.MeshStandardMaterial({
      color: '#1b212b',
      roughness: 0.34,
      metalness: 0.72
    });
    this.metalMat = new THREE.MeshStandardMaterial({
      color: '#cfd6e0',
      roughness: 0.25,
      metalness: 0.9
    });
    this.accentMat = new THREE.MeshStandardMaterial({
      color: initialHex,
      emissive: initialHex,
      emissiveIntensity: 1.4,
      roughness: 0.25,
      metalness: 0.2,
      toneMapped: false
    });
    this.tipMat = new THREE.MeshBasicMaterial({
      color: initialHex,
      transparent: true,
      opacity: 0.95,
      toneMapped: false
    });
    this.stickTipMat = new THREE.MeshStandardMaterial({
      color: '#f8fafc',
      emissive: initialHex,
      emissiveIntensity: 0.9,
      roughness: 0.2,
      metalness: 0.15,
      toneMapped: false
    });

    // 1. Ray wand body (explicit controller position indicator)
    const wandBodyGeom = makeLatheAlongNegZ([
      [0.045, 0.001],
      [0.040, 0.014],
      [0.015, 0.017],
      [-0.015, 0.015],
      [-0.042, 0.008],
      [-0.052, 0.001]
    ], 20);
    const wandBody = new THREE.Mesh(wandBodyGeom, this.bodyMat);

    const wandCollarGeom = makeLatheAlongNegZ([
      [-0.016, 0.0155],
      [-0.022, 0.0165],
      [-0.027, 0.014]
    ], 24);
    const wandCollar = new THREE.Mesh(wandCollarGeom, this.accentMat);

    const tipRing = new THREE.Mesh(new THREE.RingGeometry(0.004, 0.0075, 24), this.tipMat);
    tipRing.position.set(0, 0, -0.056);

    this.wandGroup.add(wandBody, wandCollar, tipRing);
    this.controllerGroup.add(this.wandGroup);

    // 2. Drumstick mesh extending to z = -DRUMSTICK_LENGTH_M
    const stickShaftGeom = makeLatheAlongNegZ([
      [0.035, 0.001],
      [0.030, 0.0085],
      [-0.080, 0.0078],
      [-0.220, 0.0048],
      [-0.262, 0.0036]
    ], 18);
    const stickShaft = new THREE.Mesh(stickShaftGeom, this.metalMat);

    const stickBeadGeom = makeLatheAlongNegZ([
      [-0.262, 0.0038],
      [-0.268, 0.0082],
      [-0.276, 0.0092],
      [-0.283, 0.0055],
      [-DRUMSTICK_LENGTH_M - 0.006, 0.0005]
    ], 18);
    const stickBead = new THREE.Mesh(stickBeadGeom, this.stickTipMat);

    const stickGripRing = new THREE.Mesh(
      makeLatheAlongNegZ([
        [0.012, 0.0092],
        [-0.004, 0.0094],
        [-0.008, 0.0085]
      ], 20),
      this.accentMat
    );

    this.stickGroup.add(stickShaft, stickBead, stickGripRing);
    this.stickGroup.visible = false;
    this.controllerGroup.add(this.stickGroup);

    // 3. Direct-touch snapped pinch-hand visual (anchored to control world pose)
    const fingerGeom = makeLatheAlongNegZ([
      [0.036, 0.004],
      [0.022, 0.007],
      [0.006, 0.0055],
      [-0.002, 0.001]
    ], 16);

    const thumbFinger = new THREE.Mesh(fingerGeom, this.metalMat);
    thumbFinger.position.set(-0.015, -0.006, 0.018);
    thumbFinger.rotation.set(0.18, -0.34, 0);

    const indexFinger = new THREE.Mesh(fingerGeom, this.metalMat);
    indexFinger.position.set(0.015, 0.008, 0.018);
    indexFinger.rotation.set(-0.22, 0.34, 0);

    const pinchHubGeom = makeLatheAlongNegZ([
      [0.056, 0.002],
      [0.048, 0.016],
      [0.034, 0.017],
      [0.028, 0.004]
    ], 20);
    const pinchHub = new THREE.Mesh(pinchHubGeom, this.bodyMat);

    const pinchRing = new THREE.Mesh(new THREE.RingGeometry(0.015, 0.020, 28), this.accentMat);
    pinchRing.position.set(0, 0, 0.016);

    this.pinchGroup.add(thumbFinger, indexFinger, pinchHub, pinchRing);
  }

  get currentMode(): XrControllerMode {
    return this.mode;
  }

  setColor(hex: string): void {
    this.accentMat.color.set(hex);
    this.accentMat.emissive.set(hex);
    this.tipMat.color.set(hex);
    this.stickTipMat.emissive.set(hex);
  }

  setMode(mode: XrControllerMode): void {
    this.mode = mode;
    this.wandGroup.visible = mode === 'ray';
    this.stickGroup.visible = mode === 'drumstick';
    this.pinchGroup.visible = mode === 'direct_pinch';
  }

  getDrumstickTipWorldPosition(out: THREE.Vector3): THREE.Vector3 {
    this.controllerGroup.updateWorldMatrix(true, false);
    return out.set(0, 0, -DRUMSTICK_LENGTH_M).applyMatrix4(this.controllerGroup.matrixWorld);
  }

  dispose(): void {
    this.controllerGroup.traverse((obj) => {
      if (obj instanceof THREE.Mesh) obj.geometry.dispose();
    });
    this.pinchGroup.traverse((obj) => {
      if (obj instanceof THREE.Mesh) obj.geometry.dispose();
    });
    this.bodyMat.dispose();
    this.metalMat.dispose();
    this.accentMat.dispose();
    this.tipMat.dispose();
    this.stickTipMat.dispose();
  }
}
