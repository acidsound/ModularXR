import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { STUDIO_PALETTE_5, createDefaultStudioStageScene, getModuleDescriptor } from '@modularxr/scene-schema';
import {
  OneEuroFilter1D,
  PercStrikeDetector,
  PoseSmoother3D,
  ObjectContextMenu3D,
  SampleBrowser3D,
  StageSystemMenu3D,
  SwatchPopout3D,
  XrControllerVisual,
  ZeroGLocomotion,
  computeRayNormalPlaneQuaternion
} from '../src/index.js';

describe('Issue #1: Controller ray normal-plane object orientation & rotation lock', () => {
  it('aligns local +Z front face perpendicular to horizontal, angled, and near-vertical controller rays', () => {
    const q = new THREE.Quaternion();
    const front = new THREE.Vector3();

    const rays = [
      new THREE.Vector3(0, 0, -1),
      new THREE.Vector3(0.6, -0.3, -0.74).normalize(),
      new THREE.Vector3(-0.7, 0.4, -0.59).normalize(),
      new THREE.Vector3(0, 0.995, -0.1).normalize()
    ];

    for (const dir of rays) {
      computeRayNormalPlaneQuaternion(dir, null, q);
      front.set(0, 0, 1).applyQuaternion(q);
      // Front face (+Z) must point directly back along -rayDirection (dot == -1)
      expect(front.dot(dir)).toBeCloseTo(-1, 4);
      expect(Number.isFinite(q.x) && Number.isFinite(q.y) && Number.isFinite(q.z) && Number.isFinite(q.w)).toBe(true);
    }
  });

  it('toggles MOVE ORIENTATION rotation lock inside StageSystemMenu3D', () => {
    const menu = new StageSystemMenu3D();
    menu.openMain();
    const lockBtn = menu.buttonMeshes.find((m) => menu.getHitSpec(m)?.action === 'toggle_move_rot_lock');
    expect(lockBtn).toBeDefined();
    expect(menu.getHitSpec(lockBtn!)?.badge).toBe('RAY NORMAL');

    menu.setMoveRotationLock(true);
    expect(menu.getHitSpec(lockBtn!)?.badge).toBe('ROT LOCKED');
  });
});

describe('Issue #3: WebXR 1-Euro pose smoothing & world-grab spike protection', () => {
  it('attenuates jitter at rest while tracking fast motion with low lag', () => {
    const filter = new OneEuroFilter1D(4.0, 0.12, 1.0);
    filter.reset(0);
    // Feed alternating +-0.01m jitter at 72Hz
    let maxJitterOut = 0;
    for (let i = 0; i < 40; i++) {
      const sample = (i % 2 === 0 ? 1 : -1) * 0.01;
      const out = filter.filter(sample, 1 / 72);
      if (i > 10) maxJitterOut = Math.max(maxJitterOut, Math.abs(out));
    }
    expect(maxJitterOut).toBeLessThan(0.0045);

    // Now move fast to 1.0m over 20 frames (~0.28s)
    let last = 0;
    for (let i = 1; i <= 20; i++) {
      last = filter.filter(i / 20, 1 / 72);
    }
    expect(last).toBeGreaterThan(0.88);
  });

  it('smooths 3D pose and clamps sudden world-grab tracking spikes', () => {
    const smoother = new PoseSmoother3D(6.0, 0.08);
    const outPos = new THREE.Vector3();
    const outQuat = new THREE.Quaternion();
    smoother.reset(new THREE.Vector3(0, 1, 0), new THREE.Quaternion());
    smoother.filterPose(
      new THREE.Vector3(0.02, 1.01, -0.02),
      new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), 0.2),
      1 / 72,
      outPos,
      outQuat
    );
    expect(outPos.x).toBeGreaterThan(0);
    expect(outPos.x).toBeLessThan(0.02);

    const loco = new ZeroGLocomotion(new THREE.Vector3(0, 1.2, 0.5));
    loco.beginWorldGrab(new THREE.Vector3(0, 1.2, 0));
    // Simulate sudden 2.0m tracking glitch in a single frame
    loco.updateWorldGrab(new THREE.Vector3(2.0, 1.2, 0), 1 / 72);
    expect(Math.abs(loco.rigGroup.position.x)).toBeLessThanOrEqual(0.251);
  });
});

describe('Issue #6: XR controller state visuals & PercPod velocity strike detector', () => {
  it('switches controller visuals cleanly between ray, direct_pinch, and drumstick modes', () => {
    const visual = new XrControllerVisual(STUDIO_PALETTE_5[0].hex);
    expect(visual.currentMode).toBe('ray');
    expect(visual.pinchGroup.visible).toBe(false);

    visual.setMode('direct_pinch');
    expect(visual.currentMode).toBe('direct_pinch');
    expect(visual.pinchGroup.visible).toBe(true);

    visual.setMode('drumstick');
    expect(visual.currentMode).toBe('drumstick');
    expect(visual.pinchGroup.visible).toBe(false);

    const tip = visual.getDrumstickTipWorldPosition(new THREE.Vector3());
    expect(tip.z).toBeCloseTo(-0.28, 3);
    visual.dispose();
  });

  it('generates velocity-proportional PercPod strike events only when crossing the pad normal plane', () => {
    const detector = new PercStrikeDetector();
    const pad = new THREE.Object3D();
    pad.position.set(0, 1.0, -0.5);
    pad.updateMatrixWorld(true);
    const targets = [{ nodeId: 'perc_1', hitMesh: pad }];

    // Frame 0: initialize above surface (+Z = +0.03m)
    expect(detector.sample(new THREE.Vector3(0, 1.0, -0.47), targets, 1 / 72, 1.0)).toHaveLength(0);

    // Frame 1: soft strike crossing surfaceZ (+0.004) at ~0.5 m/s
    const soft = detector.sample(new THREE.Vector3(0, 1.0, -0.498), targets, 1 / 20, 1.05);
    expect(soft).toHaveLength(1);
    expect(soft[0]!.nodeId).toBe('perc_1');
    const softVel = soft[0]!.velocityNorm;
    expect(softVel).toBeGreaterThanOrEqual(0.08);
    expect(softVel).toBeLessThan(0.5);

    // Re-arm above pad after cooldown and strike hard (~2.5 m/s)
    detector.sample(new THREE.Vector3(0, 1.0, -0.45), targets, 1 / 72, 1.2);
    const hard = detector.sample(new THREE.Vector3(0, 1.0, -0.50), targets, 1 / 72, 1.22);
    expect(hard).toHaveLength(1);
    expect(hard[0]!.velocityNorm).toBeGreaterThan(softVel);
    expect(hard[0]!.velocityNorm).toBeGreaterThan(0.8);
  });
});

describe('Issue #7: Right-hand color swatch pop-out', () => {
  it('pops out on color selection and hides after timeout unless pinned', () => {
    const popout = new SwatchPopout3D();
    const pos = new THREE.Vector3(0.2, 1.1, -0.3);
    const quat = new THREE.Quaternion();

    expect(popout.group.visible).toBe(false);
    popout.show(STUDIO_PALETTE_5[1].hex, 10.0, 1.5);
    popout.update(10.5, pos, quat);
    expect(popout.group.visible).toBe(true);

    popout.update(12.0, pos, quat);
    expect(popout.group.visible).toBe(false);

    popout.setPinned(true, STUDIO_PALETTE_5[2].hex);
    popout.update(15.0, pos, quat);
    expect(popout.group.visible).toBe(true);
    popout.dispose();
  });
});

describe('Issue #4: MatrixMixer unipolar -inf to 0 dB default with optional bipolar mode', () => {
  it('defaults MatrixMixer to UNI (-inf dB .. 0.0 dB) in catalog and default studio stage', () => {
    const desc = getModuleDescriptor('MatrixMixer')!;
    const biParam = desc.params.find((p) => p.id === 'bipolar_mode')!;
    expect(biParam.defaultNorm).toBe(0.0);

    const row1 = desc.params.find((p) => p.id === 'row1_mix')!;
    expect(row1.formatValue?.(0.0)).toBe('-∞ dB');
    expect(row1.formatValue?.(1.0)).toBe('0.0 dB');

    const scene = createDefaultStudioStageScene();
    const mix = scene.modules.find((m) => m.typeId === 'MatrixMixer')!;
    expect(mix.params.bipolar_mode).toBe(0.0);
  });
});

describe('Issue #5: XR-first 3D Sample Browser & OneshotSampler context entry', () => {
  it('filters samples by category, steps categories/pages, and toggles auto-preview', () => {
    const browser = new SampleBrowser3D();
    browser.setCatalog(
      [
        { id: '1', label: 'BD 01', packTitle: 'DIRT', sourceUri: 'github:a/b#bd:0', category: 'kick', peaks: [0.9, 0.2] },
        { id: '2', label: 'SD 01', packTitle: 'DIRT', sourceUri: 'github:a/b#sd:0', category: 'snare', peaks: [0.8, 0.4] }
      ],
      []
    );
    browser.openFor('kick_1', null);
    expect(browser.isOpen).toBe(true);
    expect(browser.currentCategory).toBe('kick');
    expect(browser.filteredItems).toHaveLength(1);

    browser.stepCategory(1);
    expect(browser.currentCategory).toBe('snare');
    expect(browser.filteredItems[0]?.label).toBe('SD 01');

    expect(browser.isAutoPreviewEnabled).toBe(true);
    expect(browser.toggleAutoPreview()).toBe(false);
    browser.dispose();
  });

  it('enables LOAD SAMPLE in ObjectContextMenu3D only for OneshotSampler modules', () => {
    const menu = new ObjectContextMenu3D();
    menu.openFor({ kind: 'module', id: 'kick_1', label: 'SAMPLER', moduleTypeId: 'OneshotSampler' });
    expect(menu.isActionEnabled('load_sample')).toBe(true);

    menu.openFor({ kind: 'module', id: 'vco_1', label: 'VCO', moduleTypeId: 'DualVCO' });
    expect(menu.isActionEnabled('load_sample')).toBe(false);
  });
});
