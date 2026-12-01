import * as THREE from 'three';

export interface PercStrikeTarget {
  nodeId: string;
  hitMesh: THREE.Object3D;
}

export interface PercStrikeEvent {
  nodeId: string;
  velocityNorm: number;
  normalSpeedMps: number;
}

const DEFAULT_SURFACE_Z = 0.004;
const DEFAULT_STRIKE_RADIUS_M = 0.072;
const DEFAULT_COOLDOWN_SEC = 0.055;
const MIN_STRIKE_SPEED_MPS = 0.12;
const MAX_STRIKE_SPEED_MPS = 3.0;

/**
 * Detects when a drumstick tip crosses a SpatialPercPads head normal plane (+Z -> <= surfaceZ)
 * and maps normal crossing velocity into a normalized strike voltage (0.08 .. 1.0).
 */
export class PercStrikeDetector {
  private hasPrev = false;
  private readonly prevTipWorld = new THREE.Vector3();
  private readonly prevLocal = new THREE.Vector3();
  private readonly currLocal = new THREE.Vector3();
  private readonly lastStrikeSec = new Map<string, number>();

  constructor(
    private readonly surfaceZ = DEFAULT_SURFACE_Z,
    private readonly strikeRadiusM = DEFAULT_STRIKE_RADIUS_M,
    private readonly cooldownSec = DEFAULT_COOLDOWN_SEC
  ) {}

  reset(): void {
    this.hasPrev = false;
  }

  sample(
    tipWorldPos: THREE.Vector3,
    targets: readonly PercStrikeTarget[],
    dtSec: number,
    nowSec: number
  ): PercStrikeEvent[] {
    const events: PercStrikeEvent[] = [];
    if (!this.hasPrev) {
      this.prevTipWorld.copy(tipWorldPos);
      this.hasPrev = true;
      return events;
    }

    const dt = Math.max(1 / 240, Math.min(0.1, dtSec));
    for (const target of targets) {
      const last = this.lastStrikeSec.get(target.nodeId) ?? -Infinity;
      if (nowSec - last < this.cooldownSec) continue;

      target.hitMesh.updateWorldMatrix(true, false);
      this.prevLocal.copy(this.prevTipWorld);
      this.currLocal.copy(tipWorldPos);
      target.hitMesh.worldToLocal(this.prevLocal);
      target.hitMesh.worldToLocal(this.currLocal);

      // Must cross from front (+Z > surfaceZ) through the strike plane (<= surfaceZ)
      if (this.prevLocal.z > this.surfaceZ && this.currLocal.z <= this.surfaceZ) {
        const dz = this.prevLocal.z - this.currLocal.z;
        const t = dz > 1e-6 ? (this.prevLocal.z - this.surfaceZ) / dz : 0;
        const crossX = this.prevLocal.x + (this.currLocal.x - this.prevLocal.x) * t;
        const crossY = this.prevLocal.y + (this.currLocal.y - this.prevLocal.y) * t;

        if (crossX * crossX + crossY * crossY <= this.strikeRadiusM * this.strikeRadiusM) {
          const normalSpeedMps = dz / dt;
          if (normalSpeedMps >= MIN_STRIKE_SPEED_MPS) {
            const rawNorm = (normalSpeedMps - MIN_STRIKE_SPEED_MPS) / (MAX_STRIKE_SPEED_MPS - MIN_STRIKE_SPEED_MPS);
            const velocityNorm = Math.max(0.08, Math.min(1.0, rawNorm));
            this.lastStrikeSec.set(target.nodeId, nowSec);
            events.push({ nodeId: target.nodeId, velocityNorm, normalSpeedMps });
          }
        }
      }
    }

    this.prevTipWorld.copy(tipWorldPos);
    return events;
  }
}
