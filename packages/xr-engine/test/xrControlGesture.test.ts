import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { XrControlGesture, XrControlPicker } from '../src/input/XrControlGesture.js';
import type { InteractiveControl3D } from '../src/rack/ModuleBuilder3D.js';

function makeControl(kind: 'dial' | 'fader', paramId: string, z = 0): InteractiveControl3D {
  const frame = new THREE.Group();
  frame.position.z = z;
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(0.02, 0.02), new THREE.MeshBasicMaterial());
  mesh.userData.controlKey = `test.${paramId}`;
  frame.add(mesh);
  frame.updateMatrixWorld(true);
  return {
    nodeId: 'test', paramId, nodeIndex: 0, paramIndex: 0, label: paramId, kind, steps: 0,
    value: 0.5, defaultValue: 0.5, color: '#00C8FF', hitMesh: mesh,
    xr: { frame, glowAnchor: frame, hitMeshes: [mesh], glowSize: [0.03, 0.03], travel: 0.058 },
    updateVisual() {}, setColor() {}
  };
}

const forward = new THREE.Vector3(0, 0, -1);
const identity = new THREE.Quaternion();

describe('XR control targeting and gestures', () => {
  it('prefers a near control even when the ray hits a different one', () => {
    const dial = makeControl('dial', 'dial', 0.006);
    dial.xr!.frame.position.x = 0.019;
    dial.xr!.frame.updateMatrixWorld(true);
    const fader = makeControl('fader', 'fader', -0.3);
    const controls = new Map([['test.dial', dial], ['test.fader', fader]]);
    const picker = new XrControlPicker();
    picker.setControls([dial, fader]);

    const raycaster = new THREE.Raycaster(new THREE.Vector3(0, 0, 0.042), forward);
    expect(picker.pick(raycaster, controls, [])).toMatchObject({ control: dial, near: true });
    raycaster.ray.origin.z = 0.5;
    expect(picker.pick(raycaster, controls, [])).toMatchObject({ control: fader, near: false });

    const panel = new THREE.Mesh(new THREE.PlaneGeometry(0.1, 0.1), new THREE.MeshBasicMaterial());
    expect(picker.pick(raycaster, controls, [panel])).toBeNull();
  });

  it('turns a dial clockwise around a tilted panel normal and ignores translation', () => {
    const dial = makeControl('dial', 'dial');
    const frame = dial.xr!.frame;
    frame.rotation.x = 0.6;
    const orientation = frame.getWorldQuaternion(new THREE.Quaternion());
    const ray = new THREE.Ray(new THREE.Vector3(0, 0, 0.7), forward);
    const gesture = new XrControlGesture({ control: dial, near: false, point: new THREE.Vector3() }, ray, orientation);

    ray.origin.y += 0.2;
    expect(gesture.sample(ray, orientation)).toBeCloseTo(0.5);
    const roll = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -Math.PI / 4);
    expect(gesture.sample(ray, orientation.clone().multiply(roll))).toBeCloseTo(5 / 6);
    expect(gesture.sample(ray, orientation)).toBeCloseTo(0.5);
  });

  it.each([true, false])('moves a fader along its track without moving the other hand (near=%s)', (near) => {
    const fader = makeControl('fader', 'fader');
    const dial = makeControl('dial', 'dial');
    const frame = fader.xr!.frame;
    frame.rotation.z = 0.4;
    const distance = near ? 0.035 : 0.7;
    const ray = new THREE.Ray(new THREE.Vector3(0, 0, distance), forward.clone());
    const faderGesture = new XrControlGesture({ control: fader, near, point: new THREE.Vector3() }, ray, identity);
    const dialGesture = new XrControlGesture({ control: dial, near: false, point: new THREE.Vector3() }, ray, identity);
    const roll = new THREE.Quaternion().setFromAxisAngle(forward, Math.PI / 4);

    // Both near-touch and raycast modes track controller origin's local Y 1:1 (immune to wrist-pitch lever arm)
    ray.direction.set(0, 0.25, -1).normalize();
    expect(faderGesture.sample(ray, identity)).toBeCloseTo(0.5);

    ray.origin.copy(frame.localToWorld(new THREE.Vector3(0, 0.0145, distance)));
    expect(faderGesture.sample(ray, identity)).toBeCloseTo(0.75);
    expect(dialGesture.sample(ray, roll)).toBeCloseTo(5 / 6);

    fader.value = 0.5;
    faderGesture.rebaseValue();
    expect(faderGesture.sample(ray, identity)).toBeCloseTo(0.5);
    expect(dialGesture.sample(ray, identity)).toBeCloseTo(0.5);
  });
});
