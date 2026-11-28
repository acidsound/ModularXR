import * as THREE from 'three';
import type { InteractiveControl3D } from '../rack/ModuleBuilder3D.js';

const TOUCH_REACH_M = 0.035;
const TOUCH_MARGIN_M = 0.012;
const DIAL_TRAVEL_RAD = Math.PI * 1.5;

export interface XrControlHit {
  control: InteractiveControl3D;
  near: boolean;
  point: THREE.Vector3;
}

export class XrControlPicker {
  private readonly tip = new THREE.Vector3();
  private readonly local = new THREE.Vector3();
  private readonly closest = new THREE.Vector3();
  private meshes: THREE.Mesh[] = [];

  setControls(controls: readonly InteractiveControl3D[]): void {
    this.meshes = controls.flatMap((control) => control.xr?.hitMeshes ?? []);
    for (const mesh of this.meshes) {
      if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
      if (!mesh.geometry.boundingSphere) mesh.geometry.computeBoundingSphere();
    }
  }

  pick(
    raycaster: THREE.Raycaster,
    controls: ReadonlyMap<string, InteractiveControl3D>,
    blockers: THREE.Object3D[]
  ): XrControlHit | null {
    raycaster.ray.at(TOUCH_REACH_M, this.tip);
    let nearMesh: THREE.Mesh | null = null;
    let nearDistance = TOUCH_MARGIN_M ** 2;
    for (const mesh of this.meshes) {
      const { boundingBox, boundingSphere } = mesh.geometry;
      if (!boundingBox || !boundingSphere) continue;
      mesh.localToWorld(this.closest.copy(boundingSphere.center));
      const radius = boundingSphere.radius * mesh.matrixWorld.getMaxScaleOnAxis();
      if (this.closest.distanceToSquared(this.tip) > (radius + TOUCH_MARGIN_M) ** 2) continue;
      mesh.worldToLocal(this.local.copy(this.tip));
      if (this.local.z < boundingBox.min.z - 0.002) continue;
      boundingBox.clampPoint(this.local, this.closest);
      const distance = mesh.localToWorld(this.closest).distanceToSquared(this.tip);
      if (distance < nearDistance) {
        nearDistance = distance;
        nearMesh = mesh;
      }
    }
    if (nearMesh) {
      const control = controls.get(nearMesh.userData.controlKey);
      if (control) return { control, near: true, point: this.tip };
    }

    const hit = raycaster.intersectObjects(this.meshes, false)[0];
    if (!hit) return null;
    const blocker = raycaster.intersectObjects(blockers, false)[0];
    if (blocker && blocker.distance <= hit.distance) return null;
    const control = controls.get(hit.object.userData.controlKey);
    return control ? { control, near: false, point: hit.point } : null;
  }
}

export class XrControlGesture {
  readonly control: InteractiveControl3D;
  private rawValue: number;
  private readonly near: boolean;
  private previousY: number | null = null;
  private readonly previousRotation = new THREE.Quaternion();
  private readonly rotation = new THREE.Quaternion();
  private readonly delta = new THREE.Quaternion();
  private readonly localRay = new THREE.Ray();
  private readonly localPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1));
  private readonly inverseFrame = new THREE.Matrix4();
  private readonly point = new THREE.Vector3();

  constructor(
    hit: XrControlHit,
    ray: THREE.Ray,
    orientation: THREE.Quaternion
  ) {
    this.control = hit.control;
    this.rawValue = this.control.value;
    this.near = hit.near;
    const xr = this.control.xr!;
    if (this.control.kind === 'dial') {
      this.readLocalRotation(orientation, this.previousRotation);
    } else {
      this.localPlane.constant = -xr.frame.worldToLocal(this.point.copy(hit.point)).z;
      this.previousY = this.readFaderY(ray);
    }
  }

  private readLocalRotation(orientation: THREE.Quaternion, out: THREE.Quaternion): void {
    this.control.xr!.frame.getWorldQuaternion(out).invert().multiply(orientation);
  }

  private readFaderY(ray: THREE.Ray): number | null {
    const frame = this.control.xr!.frame;
    if (this.near) {
      return frame.worldToLocal(ray.at(TOUCH_REACH_M, this.point)).y;
    }
    frame.updateWorldMatrix(true, false);
    this.localRay.copy(ray).applyMatrix4(this.inverseFrame.copy(frame.matrixWorld).invert());
    // A ray approaching parallel to the faceplate cannot supply a stable slider position.
    if (this.localRay.direction.z >= -0.08) return null;
    return this.localRay.intersectPlane(this.localPlane, this.point)?.y ?? null;
  }

  rebaseValue(): void {
    this.rawValue = this.control.value;
  }

  sample(ray: THREE.Ray, orientation: THREE.Quaternion): number {
    let change = 0;
    if (this.control.kind === 'dial') {
      this.readLocalRotation(orientation, this.rotation);
      this.delta.copy(this.previousRotation).invert().premultiply(this.rotation);
      this.previousRotation.copy(this.rotation);
      // Project the relative quaternion onto the knob axis and use the shortest twist.
      const sign = this.delta.w < 0 ? -1 : 1;
      const z = this.delta.z * sign;
      const w = this.delta.w * sign;
      if (Math.hypot(z, w) > 1e-6) change = -2 * Math.atan2(z, w) / DIAL_TRAVEL_RAD;
    } else {
      const y = this.readFaderY(ray);
      if (y !== null && this.previousY !== null) change = (y - this.previousY) / this.control.xr!.travel!;
      this.previousY = y;
    }
    if (change === 0) return this.control.value;
    this.rawValue = THREE.MathUtils.clamp(this.rawValue + change, 0, 1);
    return this.control.bipolar && Math.abs(this.rawValue - 0.5) < 0.025 ? 0.5 : this.rawValue;
  }
}
