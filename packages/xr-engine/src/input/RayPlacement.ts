import * as THREE from 'three';

const WORLD_UP = new THREE.Vector3(0, 1, 0);
const tmpForward = new THREE.Vector3();
const tmpRight = new THREE.Vector3();
const tmpUp = new THREE.Vector3();
const tmpFallbackUp = new THREE.Vector3();
const tmpBasis = new THREE.Matrix4();

/**
 * Computes an object orientation whose local +Z front face is aligned with the
 * normal plane of the controller ray (facing directly back toward the ray origin),
 * while keeping horizon level around World +Y (with smooth fallback near vertical poles).
 */
export function computeRayNormalPlaneQuaternion(
  rayDirection: THREE.Vector3,
  controllerQuat: THREE.Quaternion | null,
  out: THREE.Quaternion
): THREE.Quaternion {
  // Object front (+Z) faces opposite to ray direction (normal plane perpendicular to ray)
  tmpForward.copy(rayDirection).negate();
  if (tmpForward.lengthSq() < 1e-8) {
    return out.identity();
  }
  tmpForward.normalize();

  // Prefer world +Y as up to prevent uncomfortable roll; fall back to controller up near vertical poles
  tmpUp.copy(WORLD_UP);
  if (Math.abs(tmpForward.dot(tmpUp)) > 0.96) {
    if (controllerQuat) {
      tmpFallbackUp.set(0, 1, 0).applyQuaternion(controllerQuat).normalize();
      if (Math.abs(tmpForward.dot(tmpFallbackUp)) <= 0.96) {
        tmpUp.copy(tmpFallbackUp);
      } else {
        tmpUp.set(0, 0, tmpForward.y >= 0 ? 1 : -1);
      }
    } else {
      tmpUp.set(0, 0, tmpForward.y >= 0 ? 1 : -1);
    }
  }

  tmpRight.crossVectors(tmpUp, tmpForward).normalize();
  tmpUp.crossVectors(tmpForward, tmpRight).normalize();
  tmpBasis.makeBasis(tmpRight, tmpUp, tmpForward);
  return out.setFromRotationMatrix(tmpBasis);
}
