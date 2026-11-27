import * as THREE from 'three';

export interface ZeroGInputState {
  forward: number;
  right: number;
  ascend: number;
  boost: boolean;
}

export class ZeroGLocomotion {
  readonly rigGroup = new THREE.Group();
  readonly velocity = new THREE.Vector3();
  private worldGrabActive = false;
  private readonly lastGrabPos = new THREE.Vector3();
  private readonly tmpDir = new THREE.Vector3();
  private readonly tmpRight = new THREE.Vector3();
  private readonly worldUp = new THREE.Vector3(0, 1, 0);

  yaw = 0;
  pitch = -0.14;
  damping = 4.6;
  thrustAccel = 6.2;

  constructor(initialPos = new THREE.Vector3(0, 0.24, 1.38)) {
    this.rigGroup.name = 'zero_g_eva_rig';
    this.rigGroup.position.copy(initialPos);
  }

  beginWorldGrab(controllerWorldPos: THREE.Vector3): void {
    this.worldGrabActive = true;
    this.lastGrabPos.copy(controllerWorldPos);
    this.velocity.set(0, 0, 0);
  }

  updateWorldGrab(controllerWorldPos: THREE.Vector3): void {
    if (!this.worldGrabActive) return;
    const dx = this.lastGrabPos.x - controllerWorldPos.x;
    const dy = this.lastGrabPos.y - controllerWorldPos.y;
    const dz = this.lastGrabPos.z - controllerWorldPos.z;
    this.rigGroup.position.x += dx;
    this.rigGroup.position.y = Math.max(-1.4, Math.min(3.8, this.rigGroup.position.y + dy));
    this.rigGroup.position.z += dz;
    this.lastGrabPos.copy(controllerWorldPos);
  }

  endWorldGrab(): void {
    this.worldGrabActive = false;
  }

  setLookAngles(yaw: number, pitch: number): void {
    this.yaw = yaw;
    // Strict horizon lock: roll = 0, pitch bounded [-1.25, +1.25] rad
    this.pitch = Math.max(-1.25, Math.min(1.25, pitch));
  }

  applyRotationToCamera(camera: THREE.Camera): void {
    camera.rotation.order = 'YXZ';
    camera.rotation.y = this.yaw;
    camera.rotation.x = this.pitch;
    camera.rotation.z = 0; // Guaranteed World +Y Horizon Lock
  }

  step(input: ZeroGInputState, dtSec: number): number {
    const dt = Math.max(0.0001, Math.min(0.05, dtSec));
    const speedMult = input.boost ? 1.85 : 1.0;

    this.tmpDir.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw)).normalize();
    this.tmpRight.crossVectors(this.tmpDir, this.worldUp).normalize();

    this.velocity.addScaledVector(this.tmpDir, input.forward * this.thrustAccel * speedMult * dt);
    this.velocity.addScaledVector(this.tmpRight, input.right * this.thrustAccel * speedMult * dt);
    this.velocity.y += input.ascend * this.thrustAccel * speedMult * dt;

    const decay = Math.exp(-this.damping * dt);
    this.velocity.multiplyScalar(decay);

    this.rigGroup.position.addScaledVector(this.velocity, dt);
    this.rigGroup.position.y = Math.max(-1.4, Math.min(3.8, this.rigGroup.position.y));
    return this.velocity.length();
  }
}
