import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  XrHandGestureDetector,
  XrHandVisual,
  type HandJointSnapshot
} from '../src/input/XrHandTracking.js';
import { PalmQuickDock3D } from '../src/ui/PalmQuickDock3D.js';

function makeOpenHand(handedness: 'left' | 'right', palmUp = false): HandJointSnapshot {
  // Open palm centered around origin; when palmUp=true, palm faces +Z toward camera at (0,0,0.4)
  const sign = handedness === 'left' ? 1 : -1;
  if (palmUp) {
    return {
      wrist: new THREE.Vector3(0, -0.07, 0),
      wristQuat: new THREE.Quaternion(),
      thumbTip: new THREE.Vector3(sign * 0.08, 0.02, 0.01),
      indexTip: new THREE.Vector3(sign * 0.03, 0.10, 0.0),
      middleTip: new THREE.Vector3(0.0, 0.11, 0.0),
      ringTip: new THREE.Vector3(-sign * 0.03, 0.10, 0.0),
      pinkyTip: new THREE.Vector3(-sign * 0.06, 0.08, 0.0),
      indexMcp: new THREE.Vector3(sign * 0.03, 0.01, 0.0),
      middleMcp: new THREE.Vector3(0.0, 0.015, 0.0),
      pinkyMcp: new THREE.Vector3(-sign * 0.04, 0.0, 0.0)
    };
  }
  // Palm facing away (-Z)
  return {
    wrist: new THREE.Vector3(0, -0.07, 0),
    wristQuat: new THREE.Quaternion(),
    thumbTip: new THREE.Vector3(-sign * 0.08, 0.02, 0.01),
    indexTip: new THREE.Vector3(-sign * 0.03, 0.10, 0.0),
    middleTip: new THREE.Vector3(0.0, 0.11, 0.0),
    ringTip: new THREE.Vector3(sign * 0.03, 0.10, 0.0),
    pinkyTip: new THREE.Vector3(sign * 0.06, 0.08, 0.0),
    indexMcp: new THREE.Vector3(-sign * 0.03, 0.01, 0.0),
    middleMcp: new THREE.Vector3(0.0, 0.015, 0.0),
    pinkyMcp: new THREE.Vector3(sign * 0.04, 0.0, 0.0)
  };
}

describe('WebXR Hand Tracking gestures, de-jitter & PalmQuickDock3D', () => {
  it('detects pinch hysteresis, 340ms double-pinch reset, and 70ms release de-jitter', () => {
    const det = new XrHandGestureDetector();
    const cam = new THREE.Vector3(0, 0, 0.45);
    const hand = makeOpenHand('right', false);

    // Open -> no pinch
    let st = det.update(hand, 'right', cam, 1.0);
    expect(st.pinching).toBe(false);

    // Engage pinch (< 24mm)
    hand.thumbTip.set(0.0, 0.06, 0.0);
    hand.indexTip.set(0.015, 0.06, 0.0);
    st = det.update(hand, 'right', cam, 1.05);
    expect(st.pinching).toBe(true);
    expect(st.pinchJustStarted).toBe(true);
    expect(st.doublePinch).toBe(false);

    // Record smooth knob values, then simulate a twitch right before release
    det.recordControlValue(1.10, 0.50);
    det.recordControlValue(1.14, 0.50);
    det.recordControlValue(1.20, 0.54); // finger-release twitch!
    expect(det.getStableReleaseValue(1.21, 0.54)).toBeCloseTo(0.50, 2);

    // Hysteresis: 30mm stays pinched until > 36mm
    hand.indexTip.set(0.030, 0.06, 0.0);
    st = det.update(hand, 'right', cam, 1.22);
    expect(st.pinching).toBe(true);

    // Release (> 36mm)
    hand.indexTip.set(0.045, 0.06, 0.0);
    st = det.update(hand, 'right', cam, 1.24);
    expect(st.pinching).toBe(false);
    expect(st.pinchJustEnded).toBe(true);

    // Quick second pinch within 340ms -> doublePinch = true
    hand.indexTip.set(0.014, 0.06, 0.0);
    st = det.update(hand, 'right', cam, 1.32);
    expect(st.pinching).toBe(true);
    expect(st.doublePinch).toBe(true);
  });

  it('detects fist grab and off-hand palm-up facing camera for both left & right hands', () => {
    const cam = new THREE.Vector3(0, 0, 0.45);
    for (const side of ['left', 'right'] as const) {
      const det = new XrHandGestureDetector();
      const openUp = makeOpenHand(side, true);
      const stUp = det.update(openUp, side, cam, 1.0);
      expect(stUp.palmUpFacingCamera).toBe(true);
      expect(stUp.fistGrabbing).toBe(false);

      // Curl all 4 fingers into palm -> fist grab engages & palm-up turns off
      const fist = makeOpenHand(side, true);
      fist.indexTip.set(0.01, -0.01, 0.02);
      fist.middleTip.set(0.0, -0.01, 0.02);
      fist.ringTip.set(-0.01, -0.01, 0.02);
      fist.pinkyTip.set(-0.02, -0.01, 0.02);
      fist.thumbTip.set(0.05, 0.02, 0.03); // far from index so not pinching
      const stFist = det.update(fist, side, cam, 1.1);
      expect(stFist.fistGrabbing).toBe(true);
      expect(stFist.palmUpFacingCamera).toBe(false);
    }
  });

  it('triggers PalmQuickDock3D actions on direct index-fingertip poke with debounce', () => {
    const dock = new PalmQuickDock3D();
    dock.setVisible(true);
    dock.attachToPalm(new THREE.Vector3(0, 1.2, -0.2), new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 1.2, 0.3));
    dock.group.updateMatrixWorld(true);

    // Poke first tile (PLAY at local x=-0.072, y=+0.020)
    const playWorld = new THREE.Vector3(-0.072, 0.020, 0.004).applyMatrix4(dock.group.matrixWorld);
    expect(dock.sampleFingerPoke(playWorld, 1.0)).toBe('toggle_groove');
    // Immediate repeat within cooldown -> debounced (null)
    expect(dock.sampleFingerPoke(playWorld, 1.1)).toBeNull();
    // After cooldown -> fires again
    expect(dock.sampleFingerPoke(playWorld, 1.5)).toBe('toggle_groove');
    dock.dispose();
  });

  it('updates articulated Zero-Primitive XrHandVisual without errors', () => {
    const vis = new XrHandVisual('#00C8FF');
    const det = new XrHandGestureDetector();
    const snap = makeOpenHand('left', true);
    const st = det.update(snap, 'left', new THREE.Vector3(0, 0, 0.4), 1.0);
    const jMap = new Map<string, THREE.Vector3>([
      ['wrist', snap.wrist],
      ['thumb-metacarpal', new THREE.Vector3(0.03, -0.03, 0)],
      ['thumb-phalanx-proximal', new THREE.Vector3(0.05, -0.01, 0)],
      ['thumb-phalanx-distal', new THREE.Vector3(0.07, 0.01, 0)],
      ['thumb-tip', snap.thumbTip],
      ['index-finger-metacarpal', snap.indexMcp],
      ['index-finger-tip', snap.indexTip]
    ]);
    vis.updateFromJoints(jMap, st, new THREE.Quaternion());
    const bonesInst = vis.group.children.find((c): c is THREE.InstancedMesh => c instanceof THREE.InstancedMesh);
    expect(bonesInst).toBeDefined();
    expect(bonesInst!.count).toBe(24);
    expect(vis.group.children.length).toBe(3); // 1 instanced bone mesh + tip beacon + pinch halo
    vis.dispose();
  });
});
