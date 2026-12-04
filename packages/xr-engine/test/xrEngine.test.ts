import { readdir, readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  MODULE_CATALOG,
  SCENE_PRESETS,
  STAGE_SKINS,
  TUTORIAL_CHAPTERS,
  XR_ERGONOMICS_SPEC,
  createDefaultStudioStageScene,
  createEmptyStageScene,
  getModuleDescriptor,
  getStageSkin,
  validateMxrScene,
  type MxrModuleNode
} from '@modularxr/scene-schema';
import { KIT_FILES, KitAssetLoader, createSharedKitMaterials } from '../src/assets/KitAssetLoader.js';
import { CableSystem3D, buildSweptTubeGeometry, evalCableCurveC2, updateSweptTubeGeometryInPlace } from '../src/cables/CableSystem3D.js';
import { ModuleBuilder3D } from '../src/rack/ModuleBuilder3D.js';
import { CONTAINED_CABLE_FS, HIT_PROXY_LAYER } from '../src/shaders/materials.js';
import { UndoRedoManager } from '../src/history/UndoRedoManager.js';
import { ZeroGLocomotion } from '../src/locomotion/ZeroGLocomotion.js';
import {
  auditModuleLayoutCollisions,
  auditRackPanelOverlaps,
  computeModulePanelLayout,
  computeRackBottomEdgeY,
  computeStackedRackPoseAbove,
  fitWidenedFaderModules,
  getModuleWidthM,
  PANEL_GAP_M,
  RACK_VERTICAL_STACK_PITCH_M,
  findNextOpenSlotOnRack,
  propagateRackTransformToModules,
  solveMagneticModulePlacement,
  solveMagneticRackPlacement
} from '../src/rack/PlacementSolver.js';
import { LeftHandPalette3D } from '../src/ui/LeftHandPalette3D.js';
import { ObjectContextMenu3D } from '../src/ui/ObjectContextMenu3D.js';
import { StageSystemMenu3D } from '../src/ui/StageSystemMenu3D.js';
import { VirtualKeyboard3D } from '../src/ui/VirtualKeyboard3D.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SRC_ROOT = resolve(__dirname, '../src');
const KIT_DIR = resolve(__dirname, '../assets/kit');

async function collectTsFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const e of entries) {
    const p = join(dir, e.name);
    if (e.isDirectory()) files.push(...(await collectTsFiles(p)));
    else if (e.name.endsWith('.ts')) files.push(p);
  }
  return files;
}

describe('xr-engine architecture, CAD .glb kitbash, C2 cables & magnetic placement', () => {
  it('enforces Zero-Primitive rule across all TypeScript sources', async () => {
    const files = await collectTsFiles(SRC_ROOT);
    expect(files.length).toBeGreaterThanOrEqual(9);
    const forbidden = /\b(BoxGeometry|CylinderGeometry|SphereGeometry|IcosahedronGeometry)\b/;
    for (const file of files) {
      const code = await readFile(file, 'utf8');
      expect(forbidden.test(code), `Forbidden primitive found in ${file}`).toBe(false);
    }
  });

  it('verifies all 14 .glb CAD files have outward triangle winding and flat (0,0,1) dial_cap normals', async () => {
    expect(KIT_FILES).toHaveLength(14);
    for (const fname of KIT_FILES) {
      const buf = await readFile(join(KIT_DIR, fname));
      expect(buf.toString('ascii', 0, 4)).toBe('glTF');
      expect(buf.readUInt32LE(4)).toBe(2);
      const jsonLen = buf.readUInt32LE(12);
      const gltf = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8')) as {
        meshes: Array<{
          name: string;
          primitives: Array<{ attributes: { POSITION: number; NORMAL: number }; indices: number }>;
        }>;
        accessors: Array<{ bufferView: number; count: number }>;
        bufferViews: Array<{ byteOffset?: number }>;
      };
      expect(gltf.meshes.length).toBeGreaterThanOrEqual(1);
      const binStart = 20 + jsonLen + 8;

      // Verify every non-degenerate triangle across all 14 .glb meshes has outward CCW winding
      for (const mesh of gltf.meshes) {
        const prim = mesh.primitives[0]!;
        const posAcc = gltf.accessors[prim.attributes.POSITION]!;
        const normAcc = gltf.accessors[prim.attributes.NORMAL]!;
        const idxAcc = gltf.accessors[prim.indices]!;
        const posOff = binStart + (gltf.bufferViews[posAcc.bufferView]!.byteOffset ?? 0);
        const normOff = binStart + (gltf.bufferViews[normAcc.bufferView]!.byteOffset ?? 0);
        const idxOff = binStart + (gltf.bufferViews[idxAcc.bufferView]!.byteOffset ?? 0);

        for (let t = 0; t < idxAcc.count; t += 3) {
          const i0 = buf.readUInt32LE(idxOff + t * 4);
          const i1 = buf.readUInt32LE(idxOff + (t + 1) * 4);
          const i2 = buf.readUInt32LE(idxOff + (t + 2) * 4);

          const ax = buf.readFloatLE(posOff + i0 * 12);
          const ay = buf.readFloatLE(posOff + i0 * 12 + 4);
          const az = buf.readFloatLE(posOff + i0 * 12 + 8);
          const bx = buf.readFloatLE(posOff + i1 * 12);
          const by = buf.readFloatLE(posOff + i1 * 12 + 4);
          const bz = buf.readFloatLE(posOff + i1 * 12 + 8);
          const cx = buf.readFloatLE(posOff + i2 * 12);
          const cy = buf.readFloatLE(posOff + i2 * 12 + 4);
          const cz = buf.readFloatLE(posOff + i2 * 12 + 8);

          const ux = bx - ax, uy = by - ay, uz = bz - az;
          const vx = cx - ax, vy = cy - ay, vz = cz - az;
          const gx = uy * vz - uz * vy;
          const gy = uz * vx - ux * vz;
          const gz = ux * vy - uy * vx;
          if (Math.hypot(gx, gy, gz) < 1e-10) continue;

          const nx = buf.readFloatLE(normOff + i0 * 12);
          const ny = buf.readFloatLE(normOff + i0 * 12 + 4);
          const nz = buf.readFloatLE(normOff + i0 * 12 + 8);
          expect(gx * nx + gy * ny + gz * nz, `Inverted face in ${fname}:${mesh.name}`).toBeGreaterThan(0);
        }
      }
    }

    const dialBuf = await readFile(join(KIT_DIR, '04_dial_scalloped_10flute.glb'));
    const jsonLen = dialBuf.readUInt32LE(12);
    const gltf = JSON.parse(dialBuf.subarray(20, 20 + jsonLen).toString('utf8')) as {
      meshes: Array<{ name: string; primitives: Array<{ attributes: { NORMAL: number } }> }>;
      accessors: Array<{ bufferView: number }>;
      bufferViews: Array<{ byteOffset?: number }>;
    };
    const binStart = 20 + jsonLen + 8;
    const capMesh = gltf.meshes.find((m) => m.name === 'dial_cap')!;
    const normAccIdx = capMesh.primitives[0]!.attributes.NORMAL;
    const bv = gltf.bufferViews[gltf.accessors[normAccIdx]!.bufferView]!;
    const nz = dialBuf.readFloatLE(binStart + (bv.byteOffset ?? 0) + 8);
    expect(nz).toBeGreaterThan(0.99);

    // Verify 09_jack_hex_thonkiconn.glb includes true hollow_bore + internal bore_led meshes
    const jackBuf = await readFile(join(KIT_DIR, '09_jack_hex_thonkiconn.glb'));
    const jackJsonLen = jackBuf.readUInt32LE(12);
    const jackGltf = JSON.parse(jackBuf.subarray(20, 20 + jackJsonLen).toString('utf8')) as {
      meshes: Array<{ name: string }>;
    };
    const jackMeshNames = jackGltf.meshes.map((m) => m.name);
    expect(jackMeshNames).toContain('hollow_bore');
    expect(jackMeshNames).toContain('bore_led');
  }, 15_000);

  it('collapses continuous knob turns into a single Undo/Redo step and supports billboard menu & keyboard', () => {
    const scene = createDefaultStudioStageScene();
    const vcf = scene.modules.find((m) => m.id === 'vcf_1')!;
    vcf.params.cutoff = 0.2;

    const history = new UndoRedoManager();
    history.beginTransaction(scene, 'vcf_1.cutoff');
    // Simulate continuous drag through 0.3 -> 0.4 -> 0.5 -> 0.6 -> 0.7
    for (const stepVal of [0.3, 0.4, 0.5, 0.6, 0.7]) {
      vcf.params.cutoff = stepVal;
    }
    expect(history.commitTransaction(scene)).toBe(true);
    expect(history.undoCount).toBe(1);

    // Undo jumps straight back to 0.2 (the fixed value BEFORE turning), NOT 0.6!
    const undone = history.undo()!;
    expect(undone.scene.modules.find((m) => m.id === 'vcf_1')!.params.cutoff).toBeCloseTo(0.2, 5);

    const redone = history.redo()!;
    expect(redone.scene.modules.find((m) => m.id === 'vcf_1')!.params.cutoff).toBeCloseTo(0.7, 5);

    // Verify VirtualKeyboard3D input & confirm
    const kb = new VirtualKeyboard3D();
    let savedText = '';
    kb.open('RENAME RACK', 'OLD', (txt) => {
      savedText = txt;
    });
    kb.pressKey('CLEAR');
    kb.pressKey('L');
    kb.pressKey('E');
    kb.pressKey('A');
    kb.pressKey('D');
    kb.pressKey('SPACE');
    kb.pressKey('1');
    kb.pressKey('2');
    kb.pressKey('BKSP');
    kb.pressKey('OK');
    expect(savedText).toBe('LEAD 1');

    // Verify ObjectContextMenu3D & LeftHandPalette3D desktop nav buttons
    const menu = new ObjectContextMenu3D();
    menu.openFor({ kind: 'rack', id: 'rack_groove', label: 'GROOVE' });
    expect(menu.isActionEnabled('rename')).toBe(true);
    expect(menu.isActionEnabled('duplicate')).toBe(true);
    expect(menu.isActionEnabled('widen_rack')).toBe(true);
    expect(menu.isActionEnabled('shrink_rack')).toBe(true);
    menu.openFor({ kind: 'cable', id: 's_clk', label: 's_clk' });
    expect(menu.isActionEnabled('rename')).toBe(false);
    expect(menu.isActionEnabled('widen_rack')).toBe(false);
    expect(menu.isActionEnabled('shrink_rack')).toBe(false);
    expect(menu.isActionEnabled('delete')).toBe(true);

    const palette = new LeftHandPalette3D();
    expect(palette.navMeshes.length).toBe(3);
    const p0 = palette.currentPage;
    palette.stepPage(1);
    expect(palette.currentPage).toBe((p0 + 1) % palette.pageCount);

    // Verify StageSystemMenu3D (Save, Load, New Empty, Panic, Share/Broadcast Phase 4 slots) & createEmptyStageScene
    const emptyScene = createEmptyStageScene();
    expect(validateMxrScene(emptyScene).valid).toBe(true);
    expect(computeRackBottomEdgeY(emptyScene.racks![0]!)).toBeGreaterThanOrEqual(1.0);

    const sysMenu = new StageSystemMenu3D();
    sysMenu.openMain();
    expect(sysMenu.isOpen).toBe(true);
    expect(sysMenu.currentView).toBe('main');
    const mainActions = sysMenu.buttonMeshes
      .map((m) => sysMenu.getHitSpec(m)?.action)
      .filter(Boolean);
    expect(mainActions).toEqual([
      'save_scene',
      'open_load',
      'new_empty',
      'toggle_groove',
      'panic',
      'toggle_xr_mode',
      'cycle_skin',
      'cycle_cables',
      'toggle_move_rot_lock',
      'open_settings',
      'open_camera',
      'open_sdk',
      'open_mxr',
      'share_stage',
      'open_agent',
      'broadcast_stage',
      'close'
    ]);

    // Agent bridge submenu: CONNECT AGENT / AGENT LOCK / UNDO AGENT / BACK
    sysMenu.setAgentBridgeState({ connected: true, locked: false, peerCount: 2, undoDepth: 3 });
    sysMenu.openAgentMenu();
    expect(sysMenu.currentView).toBe('agent');
    expect(sysMenu.getHitSpec(sysMenu.buttonMeshes[0]!)?.action).toBe('connect_agent');
    expect(sysMenu.getHitSpec(sysMenu.buttonMeshes[0]!)?.badge).toBe('COLLAB (2)');
    expect(sysMenu.getHitSpec(sysMenu.buttonMeshes[1]!)?.action).toBe('toggle_agent_lock');
    expect(sysMenu.getHitSpec(sysMenu.buttonMeshes[1]!)?.reserved).toBe(false);
    expect(sysMenu.getHitSpec(sysMenu.buttonMeshes[2]!)?.action).toBe('undo_agent');
    expect(sysMenu.getHitSpec(sysMenu.buttonMeshes[2]!)?.label).toBe('UNDO AGENT (3)');
    sysMenu.goBack();
    expect(sysMenu.currentView).toBe('main');
    sysMenu.openLoadList([
      { id: 'saved_latest', label: 'LATEST JAM', badge: '12/02 07:30' },
      { id: 'saved_older', label: 'OLDER PATCH', badge: '12/01 22:10' }
    ]);
    expect(sysMenu.currentView).toBe('load');
    expect(sysMenu.getHitSpec(sysMenu.buttonMeshes[0]!)?.loadSlotId).toBe('saved_latest');
    expect(sysMenu.getHitSpec(sysMenu.buttonMeshes[0]!)?.isUserSave).toBe(true);
    expect(sysMenu.getHitSpec(sysMenu.buttonMeshes[1]!)?.loadSlotId).toBe('saved_older');
    expect(sysMenu.getHitSpec(sysMenu.buttonMeshes[2]!)?.action).toBe('open_tutorials');
    expect(sysMenu.getHitSpec(sysMenu.buttonMeshes[3]!)?.action).toBe('open_live_sets');
    expect(sysMenu.getHitSpec(sysMenu.buttonMeshes[4]!)?.loadSlotId).toBe('preset_empty');
    expect(sysMenu.getHitSpec(sysMenu.buttonMeshes[5]!)?.action).toBe('back');

    // Saved scene action submenu: LOAD / RENAME / DELETE / BACK
    sysMenu.openSavedSlotActions({ id: 'saved_latest', label: 'LATEST JAM', badge: '12/02 07:30' });
    expect(sysMenu.currentView).toBe('saved_slot_actions');
    expect(sysMenu.currentSavedSlot?.id).toBe('saved_latest');
    expect(sysMenu.getHitSpec(sysMenu.buttonMeshes[0]!)?.loadSlotId).toBe('saved_latest');
    expect(sysMenu.getHitSpec(sysMenu.buttonMeshes[0]!)?.isUserSave).toBeUndefined();
    expect(sysMenu.getHitSpec(sysMenu.buttonMeshes[1]!)?.action).toBe('rename_saved_scene');
    expect(sysMenu.getHitSpec(sysMenu.buttonMeshes[2]!)?.action).toBe('delete_saved_scene');
    expect(sysMenu.getHitSpec(sysMenu.buttonMeshes[3]!)?.action).toBe('back');
    sysMenu.goBack();
    expect(sysMenu.currentView).toBe('load');

    // Navigate tutorials folder -> chapter -> back -> back -> live sets -> back -> main
    sysMenu.openTutorials();
    expect(sysMenu.currentView).toBe('tutorials');
    expect(sysMenu.getHitSpec(sysMenu.buttonMeshes[0]!)?.tutorialChapterId).toBe(TUTORIAL_CHAPTERS[0]!.id);
    expect(sysMenu.getHitSpec(sysMenu.buttonMeshes[TUTORIAL_CHAPTERS.length]!)?.action).toBe('back');

    sysMenu.openTutorialChapter('rhythm');
    expect(sysMenu.currentView).toBe('tutorial_chapter');
    expect(sysMenu.currentTutorialChapter).toBe('rhythm');
    expect(sysMenu.getHitSpec(sysMenu.buttonMeshes[3]!)?.loadSlotId).toBe('preset_tut_08_64step');

    sysMenu.goBack();
    expect(sysMenu.currentView).toBe('tutorials');
    sysMenu.goBack();
    expect(sysMenu.currentView).toBe('load');

    sysMenu.openLiveSets();
    expect(sysMenu.currentView).toBe('live_sets');
    const liveIds = sysMenu.buttonMeshes.map((m) => sysMenu.getHitSpec(m)?.loadSlotId).filter(Boolean);
    expect(liveIds).toContain('preset_live_17_poly_multi');
    expect(liveIds).toContain('preset_live_18_pro_rig');
    sysMenu.goBack();
    expect(sysMenu.currentView).toBe('load');
    sysMenu.goBack();
    expect(sysMenu.currentView).toBe('main');

    // Verify 10 user saves + 4 folder/back rows still fit inside the 16 pre-allocated rows
    sysMenu.openLoadList(Array.from({ length: 12 }, (_, i) => ({ id: `s_${i}`, label: `SAVE ${i}` })));
    const visibleLoadRows = sysMenu.buttonMeshes.filter((m) => m.visible);
    expect(visibleLoadRows.length).toBe(14);
    expect(sysMenu.getHitSpec(visibleLoadRows[13]!)?.action).toBe('back');

    // Empty saved list shows placeholder row + folders + back
    sysMenu.openLoadList([]);
    expect(sysMenu.getHitSpec(sysMenu.buttonMeshes[0]!)?.reserved).toBe(true);
    expect(sysMenu.getHitSpec(sysMenu.buttonMeshes[1]!)?.action).toBe('open_tutorials');
  });

  it('audits all 19 catalog modules for zero control/button/jack overlap and panel bounds', () => {
    for (const desc of MODULE_CATALOG) {
      expect(auditModuleLayoutCollisions(desc)).toEqual([]);
    }
    const smpDesc = getModuleDescriptor('OneshotSampler')!;
    const smpLayout = computeModulePanelLayout(smpDesc, getModuleWidthM('OneshotSampler') - PANEL_GAP_M);
    const dials = smpLayout.elements.filter((e) => e.kind === 'dial');
    expect(dials.map((d) => d.id)).toEqual(['start', 'bank', 'decay', 'pitch', 'drive']);
    expect(dials[1]!.x).toBeCloseTo(0, 5); // VAR centered right beneath sample label
    expect(dials[0]!.y).toBeGreaterThan(dials[3]!.y); // Top row above bottom row
  });

  it('fits four long-throw faders per bank and preserves clearance across the rack seam', () => {
    const scene = createDefaultStudioStageScene();
    const pitch = XR_ERGONOMICS_SPEC.minKnobPitchMm / 1000;
    const minTravel = XR_ERGONOMICS_SPEC.faderTravelMm[0] / 1000;
    const maxTravel = XR_ERGONOMICS_SPEC.faderTravelMm[1] / 1000;
    const positions: number[] = [];
    for (const typeId of ['EnvelopeADSR', 'MatrixMixer']) {
      const module = scene.modules.find((node) => node.typeId === typeId)!;
      const layout = computeModulePanelLayout(getModuleDescriptor(typeId)!, getModuleWidthM(typeId) - PANEL_GAP_M);
      expect(layout.faderStrips).toHaveLength(4);
      for (const strip of layout.faderStrips) {
        expect(strip.travel).toBeGreaterThanOrEqual(minTravel);
        expect(strip.travel).toBeLessThanOrEqual(maxTravel);
        positions.push(module.slotX! + strip.x);
      }
      if (typeId === 'MatrixMixer') {
        const cross = layout.elements.find((element) => element.id === 'cross_tilt')!;
        expect(cross.x + cross.halfW).toBeLessThan((getModuleWidthM(typeId) - PANEL_GAP_M) / 2);
        layout.faderStrips.forEach((strip, i) => {
          const input = layout.elements.find((element) => element.id === `in_${i + 1}`)!;
          const output = layout.elements.find((element) => element.id === `out_${'abcd'[i]}`)!;
          expect(input.x).toBe(strip.x);
          expect(output.x).toBe(strip.x);
          expect(input.y).toBeGreaterThan(output.y);
        });
        expect(cross.x - layout.faderStrips[3]!.x).toBeGreaterThanOrEqual(XR_ERGONOMICS_SPEC.minPrimaryDialPitchMm / 1000);
      }
    }
    positions.sort((a, b) => a - b);
    for (let i = 1; i < positions.length; i++) {
      expect(positions[i]! - positions[i - 1]!).toBeGreaterThanOrEqual(pitch - 1e-6);
    }
  });

  it('makes room for widened panels in old patches without changing rack order or parameters', () => {
    const scene = createDefaultStudioStageScene();
    const rack = scene.racks!.find((entry) => entry.id === 'rack_synth')!;
    rack.hpWidth = 120;
    const modules = scene.modules.filter((module) => module.rackId === rack.id);
    const oldSlots = [-0.4806, -0.3382, -0.178, -0.0534, 0.089, 0.2492, 0.4094];
    modules.forEach((module, i) => { module.slotX = oldSlots[i]!; });
    const params = JSON.stringify(modules.map((module) => module.params));

    expect(auditRackPanelOverlaps(scene).length).toBeGreaterThan(0);
    fitWidenedFaderModules(scene);
    expect(auditRackPanelOverlaps(scene)).toEqual([]);
    expect(modules.map((module) => module.slotX)).toEqual(modules.map((module) => module.slotX).sort((a, b) => a! - b!));
    expect(JSON.stringify(modules.map((module) => module.params))).toBe(params);
    const fitted = JSON.stringify(scene);
    fitWidenedFaderModules(scene);
    expect(JSON.stringify(scene)).toBe(fitted);
  });

  it('verifies LeftHandPalette3D uses depth-free overlay materials so scene objects never occlude it', () => {
    const palette = new LeftHandPalette3D();
    palette.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        const mat = obj.material as THREE.Material;
        expect(mat.depthTest).toBe(false);
        expect(mat.depthWrite).toBe(false);
      }
    });
  });

  it('verifies standing-height default stage and all 18 tutorial & live-set presets have >= 1.00m clearance and zero panel overlap', () => {
    const scene = createDefaultStudioStageScene();
    for (const rack of scene.racks ?? []) {
      expect(computeRackBottomEdgeY(rack)).toBeGreaterThanOrEqual(1.0);
    }
    expect(auditRackPanelOverlaps(scene)).toEqual([]);

    for (const preset of SCENE_PRESETS) {
      const pScene = preset.createScene();
      expect(auditRackPanelOverlaps(pScene), `Rack overlap in ${preset.id}`).toEqual([]);
      for (const rack of pScene.racks ?? []) {
        expect(computeRackBottomEdgeY(rack), `Low rack "${rack.id}" in ${preset.id}`).toBeGreaterThanOrEqual(1.0);
      }
    }
  });

  it('snaps MatrixSeq16x4 magnetically for serial (16x2) horizontal and parallel vertical chains, and moves rack children', () => {
    const scene = createDefaultStudioStageScene();
    const seq2Desc = getModuleDescriptor('MatrixSeq16x4')!;
    const seq2Node: MxrModuleNode = {
      id: 'seq_2',
      typeId: 'MatrixSeq16x4',
      panelFinish: 'matte_black',
      accentColor: '#38E8DF',
      rackId: null,
      position: [0, 1.16, -0.34],
      params: Object.fromEntries(seq2Desc.params.map((p) => [p.id, p.defaultNorm]))
    };

    const seq1 = scene.modules.find((m) => m.id === 'seq_1')!;
    const seq1Detached: MxrModuleNode = { ...seq1, rackId: null, position: [0.0, 1.35, -0.25], rotation: [0, 0, 0] };
    const freeScene = { ...scene, racks: [], modules: [seq1Detached] };
    const hSnap = solveMagneticModulePlacement(freeScene, seq2Node, [0.33, 1.35, -0.25], [0, 0, 0]);
    expect(hSnap.snappedKind).toBe('horizontal_edge');
    expect(hSnap.seqLink?.mode).toBe(1);
    expect(hSnap.seqLink?.fromNode).toBe('seq_1');
    expect(hSnap.seqLink?.toNode).toBe('seq_2');

    const vSnap = solveMagneticModulePlacement(freeScene, seq2Node, [0.0, 1.35 + 0.23, -0.25], [0, 0, 0]);
    expect(vSnap.snappedKind).toBe('vertical_edge');
    expect(vSnap.seqLink?.mode).toBe(2);

    const rackGroove = scene.racks!.find((r) => r.id === 'rack_groove')!;
    propagateRackTransformToModules(scene, rackGroove);
    const prevY = seq1.position[1];
    rackGroove.position[1] += 0.25;
    propagateRackTransformToModules(scene, rackGroove);
    expect(seq1.position[1] - prevY).toBeCloseTo(0.25, 4);
  });

  it('evaluates C2 cable tangents and outward CCW swept tube triangle normals', () => {
    const p0 = new THREE.Vector3(-0.2, 0.2, 0.05);
    const n0 = new THREE.Vector3(0, 0.3, 1).normalize();
    const p1 = new THREE.Vector3(0.3, -0.05, 0.22);
    const n1 = new THREE.Vector3(0, 0.85, 0.5).normalize();

    const startA = new THREE.Vector3();
    const startB = new THREE.Vector3();
    evalCableCurveC2(p0, n0, p1, n1, 0.08, 0.0, startA);
    evalCableCurveC2(p0, n0, p1, n1, 0.08, 0.002, startB);

    const exitDir = startB.sub(startA).normalize();
    expect(exitDir.dot(n0)).toBeGreaterThan(0.99);

    const tube = buildSweptTubeGeometry(p0, n0, p1, n1, 0.08);
    const pos = tube.getAttribute('position');
    const norm = tube.getAttribute('normal');
    const idx = tube.getIndex()!;
    const va = new THREE.Vector3(), vb = new THREE.Vector3(), vc = new THREE.Vector3();
    const vn = new THREE.Vector3(), faceN = new THREE.Vector3();
    for (let t = 0; t < idx.count; t += 3) {
      const i0 = idx.getX(t), i1 = idx.getX(t + 1), i2 = idx.getX(t + 2);
      va.fromBufferAttribute(pos, i0);
      vb.fromBufferAttribute(pos, i1);
      vc.fromBufferAttribute(pos, i2);
      faceN.subVectors(vb, va).cross(new THREE.Vector3().subVectors(vc, va));
      if (faceN.lengthSq() < 1e-16) continue;
      vn.fromBufferAttribute(norm, i0);
      expect(faceN.dot(vn)).toBeGreaterThan(0);
    }
  });

  it('steps inertial Zero-G ascent/descent while locking World +Y horizon roll to zero', () => {
    const loco = new ZeroGLocomotion(new THREE.Vector3(0, 1.34, 0.52));
    loco.setLookAngles(0.35, -0.2);
    const cam = new THREE.PerspectiveCamera();
    loco.applyRotationToCamera(cam);
    expect(cam.rotation.z).toBe(0);

    const y0 = loco.rigGroup.position.y;
    for (let i = 0; i < 20; i++) {
      loco.step({ forward: 0, right: 0, ascend: 1, boost: false }, 0.016);
    }
    expect(loco.rigGroup.position.y).toBeGreaterThan(y0);
    loco.setLookAngles(0.5, 4.0);
    expect(loco.pitch).toBeLessThanOrEqual(1.25);
  });

  it('auto-mounts consecutive modules onto a focused rack with zero overlap, serial sequencer chaining, interior gap filling, and full detection', () => {
    const empty = createEmptyStageScene();
    const rack = empty.racks![0]!;
    rack.hpWidth = 96; // 36 (seqA) + 20 (vcoGap) + 36 (seqB) = 92HP; leaves 4HP remainder

    // 1. Two MatrixSeq16x4 (36HP each) separated by a 20HP WavetableVCO pack left-to-right
    const s1Desc = getModuleDescriptor('MatrixSeq16x4')!;
    const seqA: MxrModuleNode = {
      id: 'seq_a',
      typeId: 'MatrixSeq16x4',
      panelFinish: s1Desc.panelFinish,
      accentColor: '#38E8DF',
      rackId: null,
      position: [0, 1.2, -0.35],
      params: {}
    };
    const slotA = findNextOpenSlotOnRack(empty, rack, seqA)!;
    expect(slotA).not.toBeNull();
    seqA.rackId = slotA.rackId;
    seqA.slotX = slotA.slotX;
    seqA.position = slotA.worldPosition;
    seqA.rotation = slotA.worldRotation;
    empty.modules.push(seqA);

    const vcoDesc = getModuleDescriptor('WavetableVCO')!;
    const vcoGap: MxrModuleNode = {
      id: 'vco_mid',
      typeId: 'WavetableVCO',
      panelFinish: vcoDesc.panelFinish,
      accentColor: '#FF4757',
      rackId: null,
      position: [0, 1.2, -0.35],
      params: {}
    };
    const slotMid = findNextOpenSlotOnRack(empty, rack, vcoGap)!;
    expect(slotMid).not.toBeNull();
    vcoGap.rackId = slotMid.rackId;
    vcoGap.slotX = slotMid.slotX;
    vcoGap.position = slotMid.worldPosition;
    vcoGap.rotation = slotMid.worldRotation;
    empty.modules.push(vcoGap);

    const seqB: MxrModuleNode = {
      id: 'seq_b',
      typeId: 'MatrixSeq16x4',
      panelFinish: s1Desc.panelFinish,
      accentColor: '#38E8DF',
      rackId: null,
      position: [0, 1.2, -0.35],
      params: {}
    };
    const slotB = findNextOpenSlotOnRack(empty, rack, seqB)!;
    expect(slotB).not.toBeNull();
    seqB.rackId = slotB.rackId;
    seqB.slotX = slotB.slotX;
    seqB.position = slotB.worldPosition;
    seqB.rotation = slotB.worldRotation;
    empty.modules.push(seqB);
    expect(auditRackPanelOverlaps(empty)).toEqual([]);

    // Remaining space after 36 + 20 + 36 = 92HP is 4HP, so a 20HP VCO cannot fit -> returns null
    const overflowVco: MxrModuleNode = { ...vcoGap, id: 'vco_over' };
    expect(findNextOpenSlotOnRack(empty, rack, overflowVco)).toBeNull();

    // Remove the middle 20HP module -> a new 20HP module fits cleanly into that interior gap
    empty.modules = empty.modules.filter((m) => m.id !== 'vco_mid');
    const slotInterior = findNextOpenSlotOnRack(empty, rack, overflowVco)!;
    expect(slotInterior).not.toBeNull();
    overflowVco.rackId = slotInterior.rackId;
    overflowVco.slotX = slotInterior.slotX;
    empty.modules.push(overflowVco);
    expect(auditRackPanelOverlaps(empty)).toEqual([]);

    // Also verify adjacent MatrixSeq16x4 placement triggers serial link (mode 1)
    const wideRack = { ...rack, id: 'rack_wide', hpWidth: 104 };
    const serialScene = { ...empty, racks: [wideRack], modules: [{ ...seqA, rackId: wideRack.id, slotX: -wideRack.hpWidth * 0.0089 * 0.5 + 36 * 0.0089 * 0.5 }] };
    const serialNext: MxrModuleNode = { ...seqB, id: 'seq_serial' };
    const serialSlot = findNextOpenSlotOnRack(serialScene, wideRack, serialNext)!;
    expect(serialSlot.seqLink).toEqual({ fromNode: 'seq_a', toNode: 'seq_serial', mode: 1 });
    expect(STAGE_SKINS.map((s) => s.id)).toEqual(['studio_metal', 'neon_preview', 'pastel_ceramic']);
    expect(getStageSkin('neon_preview').cable.sheathOpacity).toBeCloseTo(0.58, 2);
    expect(getStageSkin('neon_preview').cable.coreGlow).toBeCloseTo(0.88, 2);
    expect(CONTAINED_CABLE_FS).toContain('uActivity');

    // Verify in-place swept tube buffer update mutates vertices without reallocating BufferAttribute arrays
    const p0 = new THREE.Vector3(0, 1.2, 0);
    const n0 = new THREE.Vector3(0, 0, 1);
    const p1 = new THREE.Vector3(0.25, 1.2, 0);
    const n1 = new THREE.Vector3(0, 0, 1);
    const tubeGeom = buildSweptTubeGeometry(p0, n0, p1, n1, 0.04, 0.006, 24, 10);
    const origPosArray = (tubeGeom.getAttribute('position') as THREE.BufferAttribute).array;
    const p1Moved = new THREE.Vector3(0.42, 1.35, 0.12);
    updateSweptTubeGeometryInPlace(tubeGeom, p0, n0, p1Moved, n1, 0.05, 0.0072, 24, 10);
    const afterPosArray = (tubeGeom.getAttribute('position') as THREE.BufferAttribute).array;
    expect(afterPosArray).toBe(origPosArray);
    const freshGeom = buildSweptTubeGeometry(p0, n0, p1Moved, n1, 0.05, 0.0072, 24, 10);
    const freshPosArray = (freshGeom.getAttribute('position') as THREE.BufferAttribute).array;
    expect(Array.from(afterPosArray.slice(0, 18))).toEqual(Array.from(freshPosArray.slice(0, 18)));
  });

  it('batches stage hardware via InstancedMesh and layer-2 hit proxies within 120fps XR draw-call budgets', async () => {
    const kit = new KitAssetLoader();
    const internal = kit as unknown as {
      cache: Map<string, Map<string, THREE.BufferGeometry>>;
      sharedGeometries: WeakSet<THREE.BufferGeometry>;
    };
    for (const fname of KIT_FILES) {
      const buf = await readFile(join(KIT_DIR, fname));
      const jsonLen = buf.readUInt32LE(12);
      const gltf = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8')) as {
        meshes: Array<{ name: string }>;
      };
      const parts = new Map<string, THREE.BufferGeometry>();
      for (const m of gltf.meshes) {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3));
        parts.set(m.name, g);
        internal.sharedGeometries.add(g);
      }
      internal.cache.set(fname, parts);
    }

    const mats = createSharedKitMaterials();
    const builder = new ModuleBuilder3D(kit, mats);
    const cables = new CableSystem3D(kit, mats.stainlessMachined);

    const countRendered = (root: THREE.Object3D): { rendered: number; layer2: number } => {
      let rendered = 0;
      let layer2 = 0;
      root.traverse((o) => {
        if (!(o instanceof THREE.Mesh)) return;
        if (!o.layers.isEnabled(0)) {
          if (o.layers.isEnabled(HIT_PROXY_LAYER)) layer2++;
          return;
        }
        if (!o.visible) return;
        if (o instanceof THREE.InstancedMesh && o.count === 0) return;
        rendered++;
      });
      return { rendered, layer2 };
    };

    // 1. Default Studio Stage (16 modules): down from 1,499 -> < 200 draw calls/eye
    const defaultScene = createDefaultStudioStageScene();
    builder.rebuildScene(defaultScene, new Map());
    cables.syncCables(defaultScene.cables, builder.jackMap, true);
    const defStage = countRendered(builder.stageRoot);
    const defCables = countRendered(cables.group);
    expect(defStage.rendered).toBeLessThan(120);
    expect(defStage.rendered + defCables.rendered).toBeLessThan(200);
    expect(defStage.layer2).toBeGreaterThan(100);
    expect(defCables.layer2).toBe(defaultScene.cables.length * 2);

    // 2. Lesson 08 64-Step Chain (4x MatrixSeq16x4 = 256 step pads): down from 1,920 -> < 190 draw calls/eye
    const chainScene = SCENE_PRESETS.find((p) => p.id === 'preset_tut_08_64step')!.createScene();
    builder.rebuildScene(chainScene, new Map());
    cables.syncCables(chainScene.cables, builder.jackMap, true);
    const chainTotal = countRendered(builder.stageRoot).rendered + countRendered(cables.group).rendered;
    expect(builder.stepPadHitMeshes).toHaveLength(4);
    expect(chainTotal).toBeLessThan(190);

    // 3. 18 Pro Live Rig (29 modules, 43 cables): down from 2,705 -> < 310 draw calls/eye
    const proScene = SCENE_PRESETS.find((p) => p.id === 'preset_live_18_pro_rig')!.createScene();
    builder.rebuildScene(proScene, new Map());
    cables.syncCables(proScene.cables, builder.jackMap, true);
    const proStage = countRendered(builder.stageRoot);
    const proTotal = proStage.rendered + countRendered(cables.group).rendered;
    expect(proStage.rendered).toBeLessThan(175);
    expect(proTotal).toBeLessThan(310);

    // 4. Verify all 3 skins, candidate highlight on/off, control mutations, and moved-rack matrix sync
    for (const skin of STAGE_SKINS) {
      builder.setSkinId(skin.id);
      builder.rebuildScene(defaultScene, new Map());
      cables.syncCables(defaultScene.cables, builder.jackMap, true);
      cables.setSkin(skin, builder.jackMap);
      builder.controls[0]?.updateVisual(0.42);
      builder.controls[0]?.setColor('#38E8DF');
      builder.beginJackHighlightBatch();
      builder.jacksList[0]?.setCandidateHighlight('snapped');
      builder.endJackHighlightBatch();
      expect(builder.stageRoot.getObjectByName('inst_jack_hl_bore')?.visible).toBe(true);
      builder.beginJackHighlightBatch();
      builder.jacksList[0]?.setCandidateHighlight('off');
      builder.endJackHighlightBatch();
      expect(builder.stageRoot.getObjectByName('inst_jack_hl_bore')?.visible).toBe(false);
      builder.syncInstanceMatrices();
    }

    builder.dispose();
  });

  it('stacks racks vertically with magnetic snap and auto-links vertically aligned MatrixSeq16x4 as PARALLEL SYNC', () => {
    const empty = createEmptyStageScene();
    const baseRack = empty.racks![0]!;
    baseRack.position = [0, 1.18, -0.36];
    baseRack.rotation = [-0.20, 0, 0];

    const s1Desc = getModuleDescriptor('MatrixSeq16x4')!;
    const seq1: MxrModuleNode = {
      id: 'seq_1',
      typeId: 'MatrixSeq16x4',
      panelFinish: s1Desc.panelFinish,
      accentColor: '#38E8DF',
      rackId: baseRack.id,
      slotX: 0,
      position: [0, 1.18, -0.36],
      params: {}
    };
    empty.modules.push(seq1);
    propagateRackTransformToModules(empty, baseRack);

    // 1. computeStackedRackPoseAbove places a new rack flush above baseRack along its local +Y axis
    const tier2Pose = computeStackedRackPoseAbove(empty, baseRack);
    const dist12 = Math.hypot(
      tier2Pose.position[0] - baseRack.position[0],
      tier2Pose.position[1] - baseRack.position[1],
      tier2Pose.position[2] - baseRack.position[2]
    );
    expect(dist12).toBeCloseTo(RACK_VERTICAL_STACK_PITCH_M, 4);
    expect(tier2Pose.rotation).toEqual(baseRack.rotation);

    // 2. Dropping a rack near the top of baseRack snaps flush and auto-links aligned MatrixSeq16x4 -> mode 2
    const upperRack = {
      id: 'rack_upper',
      title: 'UPPER',
      hpWidth: baseRack.hpWidth,
      position: [tier2Pose.position[0] + 0.05, tier2Pose.position[1] + 0.03, tier2Pose.position[2] - 0.02] as [number, number, number],
      rotation: [0, 0, 0] as [number, number, number]
    };
    empty.racks!.push(upperRack);
    const seq2: MxrModuleNode = {
      id: 'seq_2',
      typeId: 'MatrixSeq16x4',
      panelFinish: s1Desc.panelFinish,
      accentColor: '#FF4757',
      rackId: upperRack.id,
      slotX: 0,
      position: [...upperRack.position],
      params: {}
    };
    empty.modules.push(seq2);

    const snap = solveMagneticRackPlacement(empty, upperRack);
    expect(snap.snapped).toBe(true);
    expect(snap.peerRackId).toBe(baseRack.id);
    expect(snap.position[1]).toBeCloseTo(tier2Pose.position[1], 4);
    expect(snap.rotation).toEqual(baseRack.rotation);
    expect(snap.parallelLinks).toEqual([{ fromNode: 'seq_1', toNode: 'seq_2', mode: 2 }]);

    // 3. With tier 2 occupied, computeStackedRackPoseAbove climbs cleanly to tier 3
    upperRack.position = snap.position;
    upperRack.rotation = snap.rotation;
    const tier3Pose = computeStackedRackPoseAbove(empty, baseRack);
    const dist13 = Math.hypot(
      tier3Pose.position[0] - baseRack.position[0],
      tier3Pose.position[1] - baseRack.position[1],
      tier3Pose.position[2] - baseRack.position[2]
    );
    expect(dist13).toBeCloseTo(RACK_VERTICAL_STACK_PITCH_M * 2, 4);
  });
});
