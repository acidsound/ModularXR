import * as THREE from 'three';

function smoothingAlpha(cutoffHz: number, dtSec: number): number {
  const tau = 1.0 / (2.0 * Math.PI * Math.max(1e-4, cutoffHz));
  return 1.0 / (1.0 + tau / dtSec);
}

/**
 * 1-Euro adaptive low-pass filter (Casiez et al.) for WebXR pose smoothing.
 * Rejects tracking jitter and sensor/display cadence mismatch at low speeds
 * while scaling cutoff frequency up with velocity to avoid lag on fast moves.
 */
export class OneEuroFilter1D {
  private initialized = false;
  private xPrev = 0;
  private dxPrev = 0;

  constructor(
    public minCutoff = 6.0,
    public beta = 0.05,
    public dCutoff = 1.0
  ) {}

  reset(value?: number): void {
    if (value === undefined) {
      this.initialized = false;
      this.xPrev = 0;
      this.dxPrev = 0;
      return;
    }
    this.initialized = true;
    this.xPrev = value;
    this.dxPrev = 0;
  }

  filter(value: number, dtSec: number): number {
    if (!this.initialized) {
      this.initialized = true;
      this.xPrev = value;
      this.dxPrev = 0;
      return value;
    }
    const dt = Math.max(1 / 240, Math.min(0.1, dtSec));
    const dx = (value - this.xPrev) / dt;
    const aD = smoothingAlpha(this.dCutoff, dt);
    const dxHat = aD * dx + (1 - aD) * this.dxPrev;
    const cutoff = this.minCutoff + this.beta * Math.abs(dxHat);
    const aX = smoothingAlpha(cutoff, dt);
    const xHat = aX * value + (1 - aX) * this.xPrev;
    this.xPrev = xHat;
    this.dxPrev = dxHat;
    return xHat;
  }
}

export class PoseSmoother3D {
  private readonly fx: OneEuroFilter1D;
  private readonly fy: OneEuroFilter1D;
  private readonly fz: OneEuroFilter1D;
  private readonly fAngVel: OneEuroFilter1D;
  private readonly currentPos = new THREE.Vector3();
  private readonly currentQuat = new THREE.Quaternion();
  private readonly targetQuat = new THREE.Quaternion();
  private initialized = false;

  constructor(
    minCutoff = 5.5,
    beta = 0.06,
    private readonly rotMinCutoff = 6.5,
    private readonly rotBeta = 0.08,
    dCutoff = 1.0
  ) {
    this.fx = new OneEuroFilter1D(minCutoff, beta, dCutoff);
    this.fy = new OneEuroFilter1D(minCutoff, beta, dCutoff);
    this.fz = new OneEuroFilter1D(minCutoff, beta, dCutoff);
    this.fAngVel = new OneEuroFilter1D(dCutoff, 0, dCutoff);
  }

  reset(pos?: THREE.Vector3, quat?: THREE.Quaternion): void {
    if (!pos) {
      this.initialized = false;
      this.fx.reset();
      this.fy.reset();
      this.fz.reset();
      this.fAngVel.reset();
      return;
    }
    this.initialized = true;
    this.currentPos.copy(pos);
    this.fx.reset(pos.x);
    this.fy.reset(pos.y);
    this.fz.reset(pos.z);
    if (quat) {
      this.currentQuat.copy(quat).normalize();
    } else {
      this.currentQuat.identity();
    }
    this.fAngVel.reset(0);
  }

  filterPosition(rawPos: THREE.Vector3, dtSec: number, out: THREE.Vector3): THREE.Vector3 {
    if (!this.initialized) {
      this.reset(rawPos);
      return out.copy(rawPos);
    }
    const x = this.fx.filter(rawPos.x, dtSec);
    const y = this.fy.filter(rawPos.y, dtSec);
    const z = this.fz.filter(rawPos.z, dtSec);
    this.currentPos.set(x, y, z);
    return out.copy(this.currentPos);
  }

  filterPose(
    rawPos: THREE.Vector3,
    rawQuat: THREE.Quaternion,
    dtSec: number,
    outPos: THREE.Vector3,
    outQuat: THREE.Quaternion
  ): void {
    if (!this.initialized) {
      this.reset(rawPos, rawQuat);
      outPos.copy(this.currentPos);
      outQuat.copy(this.currentQuat);
      return;
    }
    const dt = Math.max(1 / 240, Math.min(0.1, dtSec));
    this.filterPosition(rawPos, dt, outPos);

    this.targetQuat.copy(rawQuat).normalize();
    if (this.currentQuat.dot(this.targetQuat) < 0) {
      this.targetQuat.set(-this.targetQuat.x, -this.targetQuat.y, -this.targetQuat.z, -this.targetQuat.w);
    }
    const dot = Math.min(1, Math.max(-1, this.currentQuat.dot(this.targetQuat)));
    const angle = 2 * Math.acos(Math.abs(dot));
    const angVel = this.fAngVel.filter(angle / dt, dt);
    const rotCutoff = this.rotMinCutoff + this.rotBeta * Math.abs(angVel);
    const alpha = smoothingAlpha(rotCutoff, dt);
    this.currentQuat.slerp(this.targetQuat, alpha).normalize();
    outQuat.copy(this.currentQuat);
  }
}
