import * as THREE from 'three';

export interface HandJointSnapshot {
  wrist: THREE.Vector3;
  wristQuat: THREE.Quaternion;
  thumbTip: THREE.Vector3;
  indexTip: THREE.Vector3;
  middleTip: THREE.Vector3;
  ringTip: THREE.Vector3;
  pinkyTip: THREE.Vector3;
  indexMcp: THREE.Vector3;
  middleMcp: THREE.Vector3;
  pinkyMcp: THREE.Vector3;
}

export interface HandGestureState {
  pinching: boolean;
  pinchJustStarted: boolean;
  pinchJustEnded: boolean;
  doublePinch: boolean;
  fistGrabbing: boolean;
  fistJustStarted: boolean;
  fistJustEnded: boolean;
  palmUpFacingCamera: boolean;
  pinchPoint: THREE.Vector3;
  palmCenter: THREE.Vector3;
  palmNormal: THREE.Vector3;
  indexTip: THREE.Vector3;
  wristQuat: THREE.Quaternion;
}

const PINCH_START_DIST_M = 0.024;
const PINCH_END_DIST_M = 0.036;
const DOUBLE_PINCH_WINDOW_SEC = 0.34;
const FIST_START_AVG_M = 0.068;
const FIST_END_AVG_M = 0.088;
const PALM_UP_ENTER_DOT = 0.56;
const PALM_UP_EXIT_DOT = 0.40;
const DEJITTER_LOOKBACK_SEC = 0.07;

/**
 * Hysteretic gesture detector for WebXR 25-joint hands:
 * - Thumb/Index pinch + 340ms double-pinch reset trigger
 * - Fist grab (for module/rack/plug grab & World-Grab locomotion)
 * - Palm-Up facing camera detection (for Off-Hand PalmQuickDock3D)
 * - 70ms Pinch-Release De-Jitter ring buffer to prevent value jump on finger release
 */
export class XrHandGestureDetector {
  private pinching = false;
  private fistGrabbing = false;
  private palmUp = false;
  private lastPinchStartSec = -10;

  private readonly deJitterTimes = new Float64Array(16);
  private readonly deJitterVals = new Float32Array(16);
  private deJitterHead = 0;
  private deJitterCount = 0;

  private readonly tmpA = new THREE.Vector3();
  private readonly tmpB = new THREE.Vector3();
  private readonly tmpToCam = new THREE.Vector3();

  readonly state: HandGestureState = {
    pinching: false,
    pinchJustStarted: false,
    pinchJustEnded: false,
    doublePinch: false,
    fistGrabbing: false,
    fistJustStarted: false,
    fistJustEnded: false,
    palmUpFacingCamera: false,
    pinchPoint: new THREE.Vector3(),
    palmCenter: new THREE.Vector3(),
    palmNormal: new THREE.Vector3(0, 1, 0),
    indexTip: new THREE.Vector3(),
    wristQuat: new THREE.Quaternion()
  };

  reset(): void {
    this.pinching = false;
    this.fistGrabbing = false;
    this.palmUp = false;
    this.lastPinchStartSec = -10;
    this.clearDeJitter();
    this.state.pinching = false;
    this.state.pinchJustStarted = false;
    this.state.pinchJustEnded = false;
    this.state.doublePinch = false;
    this.state.fistGrabbing = false;
    this.state.fistJustStarted = false;
    this.state.fistJustEnded = false;
    this.state.palmUpFacingCamera = false;
  }

  clearDeJitter(): void {
    this.deJitterHead = 0;
    this.deJitterCount = 0;
  }

  recordControlValue(timeSec: number, value: number): void {
    this.deJitterTimes[this.deJitterHead] = timeSec;
    this.deJitterVals[this.deJitterHead] = value;
    this.deJitterHead = (this.deJitterHead + 1) & 15;
    if (this.deJitterCount < 16) this.deJitterCount++;
  }

  /**
   * Returns the most stable value recorded ~70ms before finger release so pinch-release
   * finger twitch does not disturb precision knob tuning.
   */
  getStableReleaseValue(nowSec: number, fallback: number): number {
    if (this.deJitterCount === 0) return fallback;
    const targetSec = nowSec - DEJITTER_LOOKBACK_SEC;
    let bestVal = fallback;
    let bestDelta = Infinity;
    for (let i = 0; i < this.deJitterCount; i++) {
      const idx = (this.deJitterHead - 1 - i + 16) & 15;
      const t = this.deJitterTimes[idx]!;
      const d = Math.abs(t - targetSec);
      if (d < bestDelta) {
        bestDelta = d;
        bestVal = this.deJitterVals[idx]!;
      }
    }
    return bestVal;
  }

  update(
    joints: HandJointSnapshot,
    handedness: 'left' | 'right',
    cameraPos: THREE.Vector3,
    timeSec: number
  ): HandGestureState {
    const s = this.state;
    s.indexTip.copy(joints.indexTip);
    s.wristQuat.copy(joints.wristQuat);
    s.pinchPoint.copy(joints.thumbTip).add(joints.indexTip).multiplyScalar(0.5);
    s.palmCenter.copy(joints.middleMcp).lerp(joints.wrist, 0.35);

    // 1. Pinch detection (thumb-tip <-> index-tip) with hysteresis & double-pinch
    const pinchDist = joints.thumbTip.distanceTo(joints.indexTip);
    const nextPinch = this.pinching ? pinchDist < PINCH_END_DIST_M : pinchDist < PINCH_START_DIST_M;
    s.pinchJustStarted = nextPinch && !this.pinching;
    s.pinchJustEnded = !nextPinch && this.pinching;
    s.doublePinch = false;
    if (s.pinchJustStarted) {
      if (timeSec - this.lastPinchStartSec <= DOUBLE_PINCH_WINDOW_SEC) {
        s.doublePinch = true;
        this.lastPinchStartSec = -10;
      } else {
        this.lastPinchStartSec = timeSec;
      }
    }
    this.pinching = nextPinch;
    s.pinching = nextPinch;

    // 2. Fist grab detection (4 fingertips curled near palm center; suppressed while pinching)
    const avgCurl =
      (joints.indexTip.distanceTo(s.palmCenter) +
        joints.middleTip.distanceTo(s.palmCenter) +
        joints.ringTip.distanceTo(s.palmCenter) +
        joints.pinkyTip.distanceTo(s.palmCenter)) *
      0.25;
    const nextFist = this.pinching
      ? false
      : this.fistGrabbing
        ? avgCurl < FIST_END_AVG_M
        : avgCurl < FIST_START_AVG_M;
    s.fistJustStarted = nextFist && !this.fistGrabbing;
    s.fistJustEnded = !nextFist && this.fistGrabbing;
    this.fistGrabbing = nextFist;
    s.fistGrabbing = nextFist;

    // 3. Palm normal pointing out of the inner palm surface
    this.tmpA.subVectors(joints.indexMcp, joints.wrist);
    this.tmpB.subVectors(joints.pinkyMcp, joints.wrist);
    if (handedness === 'left') {
      s.palmNormal.crossVectors(this.tmpA, this.tmpB);
    } else {
      s.palmNormal.crossVectors(this.tmpB, this.tmpA);
    }
    if (s.palmNormal.lengthSq() > 1e-8) {
      s.palmNormal.normalize();
    } else {
      s.palmNormal.set(0, 1, 0);
    }

    this.tmpToCam.subVectors(cameraPos, s.palmCenter);
    const camDist = this.tmpToCam.length();
    const faceDot = camDist > 1e-4 ? s.palmNormal.dot(this.tmpToCam.divideScalar(camDist)) : 0;
    const openEnough = !this.fistGrabbing && !this.pinching && avgCurl > 0.062;
    const nextPalmUp = openEnough && (this.palmUp ? faceDot > PALM_UP_EXIT_DOT : faceDot > PALM_UP_ENTER_DOT);
    this.palmUp = nextPalmUp;
    s.palmUpFacingCamera = nextPalmUp;

    return s;
  }
}

const HAND_BONE_PAIRS: ReadonlyArray<[string, string, number]> = [
  ['wrist', 'thumb-metacarpal', 0.0085],
  ['thumb-metacarpal', 'thumb-phalanx-proximal', 0.0075],
  ['thumb-phalanx-proximal', 'thumb-phalanx-distal', 0.0065],
  ['thumb-phalanx-distal', 'thumb-tip', 0.0055],
  ['wrist', 'index-finger-metacarpal', 0.0085],
  ['index-finger-metacarpal', 'index-finger-phalanx-proximal', 0.0070],
  ['index-finger-phalanx-proximal', 'index-finger-phalanx-intermediate', 0.0060],
  ['index-finger-phalanx-intermediate', 'index-finger-phalanx-distal', 0.0052],
  ['index-finger-phalanx-distal', 'index-finger-tip', 0.0046],
  ['wrist', 'middle-finger-metacarpal', 0.0088],
  ['middle-finger-metacarpal', 'middle-finger-phalanx-proximal', 0.0072],
  ['middle-finger-phalanx-proximal', 'middle-finger-phalanx-intermediate', 0.0060],
  ['middle-finger-phalanx-intermediate', 'middle-finger-phalanx-distal', 0.0052],
  ['middle-finger-phalanx-distal', 'middle-finger-tip', 0.0046],
  ['wrist', 'ring-finger-metacarpal', 0.0082],
  ['ring-finger-metacarpal', 'ring-finger-phalanx-proximal', 0.0066],
  ['ring-finger-phalanx-proximal', 'ring-finger-phalanx-intermediate', 0.0056],
  ['ring-finger-phalanx-intermediate', 'ring-finger-phalanx-distal', 0.0048],
  ['ring-finger-phalanx-distal', 'ring-finger-tip', 0.0042],
  ['wrist', 'pinky-finger-metacarpal', 0.0076],
  ['pinky-finger-metacarpal', 'pinky-finger-phalanx-proximal', 0.0060],
  ['pinky-finger-phalanx-proximal', 'pinky-finger-phalanx-intermediate', 0.0050],
  ['pinky-finger-phalanx-intermediate', 'pinky-finger-phalanx-distal', 0.0044],
  ['pinky-finger-phalanx-distal', 'pinky-finger-tip', 0.0038]
];

function makeUnitCapsuleAlongY(): THREE.LatheGeometry {
  // Unit-length [0..1] along +Y, unit radius 1.0 (Zero-Primitive compliant LatheGeometry)
  const pts = [
    new THREE.Vector2(0.001, 0.0),
    new THREE.Vector2(0.85, 0.08),
    new THREE.Vector2(1.0, 0.22),
    new THREE.Vector2(0.92, 0.78),
    new THREE.Vector2(0.75, 0.94),
    new THREE.Vector2(0.001, 1.0)
  ];
  const geom = new THREE.LatheGeometry(pts, 12);
  geom.computeVertexNormals();
  return geom;
}

/**
 * Zero-Primitive articulated 3D hand visual for WebXR hand tracking:
 * 24 machined capsule phalanx bones batched into 1 InstancedMesh + index-tip poke bead + pinch halo ring.
 */
export class XrHandVisual {
  readonly group = new THREE.Group();
  private readonly bonesMesh: THREE.InstancedMesh;
  private readonly tipBeacon: THREE.Mesh;
  private readonly pinchHalo: THREE.Mesh;
  private readonly boneGeom: THREE.LatheGeometry;
  private readonly boneMat: THREE.MeshStandardMaterial;
  private readonly accentMat: THREE.MeshBasicMaterial;
  private readonly upY = new THREE.Vector3(0, 1, 0);
  private readonly tmpDir = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpScale = new THREE.Vector3();
  private readonly tmpMat = new THREE.Matrix4();
  private readonly zeroMat = new THREE.Matrix4().makeScale(0, 0, 0);

  constructor(initialHex: string) {
    this.group.name = 'xr_hand_visual';
    this.group.visible = false;

    this.boneGeom = makeUnitCapsuleAlongY();
    this.boneMat = new THREE.MeshStandardMaterial({
      color: '#202835',
      roughness: 0.32,
      metalness: 0.78
    });
    this.accentMat = new THREE.MeshBasicMaterial({
      color: initialHex,
      transparent: true,
      opacity: 0.92,
      side: THREE.DoubleSide,
      toneMapped: false
    });

    this.bonesMesh = new THREE.InstancedMesh(this.boneGeom, this.boneMat, HAND_BONE_PAIRS.length);
    this.bonesMesh.frustumCulled = false;
    for (let i = 0; i < HAND_BONE_PAIRS.length; i++) {
      this.bonesMesh.setMatrixAt(i, this.zeroMat);
    }
    this.bonesMesh.instanceMatrix.needsUpdate = true;
    this.group.add(this.bonesMesh);

    // Glowing index fingertip poke cursor
    this.tipBeacon = new THREE.Mesh(new THREE.RingGeometry(0.004, 0.0075, 20), this.accentMat);
    this.tipBeacon.frustumCulled = false;
    this.group.add(this.tipBeacon);

    // Pinch engagement ring
    this.pinchHalo = new THREE.Mesh(new THREE.RingGeometry(0.011, 0.0155, 24), this.accentMat);
    this.pinchHalo.visible = false;
    this.pinchHalo.frustumCulled = false;
    this.group.add(this.pinchHalo);
  }

  setColor(hex: string): void {
    this.accentMat.color.set(hex);
  }

  updateFromJoints(
    jointPos: ReadonlyMap<string, THREE.Vector3>,
    state: HandGestureState,
    cameraQuat: THREE.Quaternion
  ): void {
    for (let i = 0; i < HAND_BONE_PAIRS.length; i++) {
      const [aName, bName, radius] = HAND_BONE_PAIRS[i]!;
      const pa = jointPos.get(aName);
      const pb = jointPos.get(bName);
      if (!pa || !pb) {
        this.bonesMesh.setMatrixAt(i, this.zeroMat);
        continue;
      }
      this.tmpDir.subVectors(pb, pa);
      const len = this.tmpDir.length();
      if (len < 1e-4) {
        this.bonesMesh.setMatrixAt(i, this.zeroMat);
        continue;
      }
      this.tmpDir.divideScalar(len);
      this.tmpQuat.setFromUnitVectors(this.upY, this.tmpDir);
      this.tmpScale.set(radius, len, radius);
      this.tmpMat.compose(pa, this.tmpQuat, this.tmpScale);
      this.bonesMesh.setMatrixAt(i, this.tmpMat);
    }
    this.bonesMesh.instanceMatrix.needsUpdate = true;

    this.tipBeacon.position.copy(state.indexTip);
    this.tipBeacon.quaternion.copy(cameraQuat);

    this.pinchHalo.visible = state.pinching;
    if (state.pinching) {
      this.pinchHalo.position.copy(state.pinchPoint);
      this.pinchHalo.quaternion.copy(cameraQuat);
    }
  }

  dispose(): void {
    this.bonesMesh.dispose();
    this.boneGeom.dispose();
    this.tipBeacon.geometry.dispose();
    this.pinchHalo.geometry.dispose();
    this.boneMat.dispose();
    this.accentMat.dispose();
  }
}
