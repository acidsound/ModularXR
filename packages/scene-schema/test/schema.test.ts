import { describe, expect, it } from 'vitest';
import {
  MODULE_CATALOG,
  SCENE_PRESETS,
  STUDIO_PALETTE_5,
  TUTORIAL_CHAPTERS,
  createDefaultStudioStageScene,
  createDefaultWave1Scene,
  getLiveSetPresets,
  getModuleDescriptor,
  getScenePresetById,
  getTutorialPresetsByChapter,
  interpolateSnapshots3D,
  validateMxrScene
} from '../src/index.js';

describe('scene-schema', () => {
  it('validates the default Wave 1 & Standing Stage scenes, 19 modules, and 5-color studio palette', () => {
    expect(STUDIO_PALETTE_5).toHaveLength(5);
    expect(MODULE_CATALOG).toHaveLength(19);
    for (const desc of MODULE_CATALOG) {
      expect(desc.description.length).toBeGreaterThan(10);
    }

    const res = validateMxrScene(createDefaultWave1Scene());
    expect(res.valid).toBe(true);
    expect(res.errors).toEqual([]);

    const stage = createDefaultStudioStageScene();
    const stageRes = validateMxrScene(stage);
    expect(stageRes.valid).toBe(true);
    expect(stageRes.errors).toEqual([]);
    expect((stage.racks ?? []).length).toBeGreaterThanOrEqual(2);
    for (const rack of stage.racks ?? []) {
      const bottomEdgeY = rack.position[1] - 0.125 * Math.cos(rack.rotation[0]);
      expect(bottomEdgeY).toBeGreaterThanOrEqual(1.0);
    }
  });

  it('interpolates 8 snapshots trilinearly across XYZ corners', () => {
    const scene = createDefaultWave1Scene();
    const center = interpolateSnapshots3D(scene.snapshots, 0.5, 0.5, 0.5);
    const cutoff0 = scene.snapshots[0]!.params['vcf_1.cutoff']!;
    const cutoff7 = scene.snapshots[7]!.params['vcf_1.cutoff']!;
    expect(center['vcf_1.cutoff']).toBeGreaterThan(cutoff0);
    expect(center['vcf_1.cutoff']).toBeLessThan(cutoff7);
  });

  it('validates all 19 tutorial & live-set presets, DSP telemetry limits, ports, params, and full 19-module coverage', () => {
    expect(SCENE_PRESETS).toHaveLength(19);
    expect(TUTORIAL_CHAPTERS).toHaveLength(4);
    expect(getLiveSetPresets()).toHaveLength(5);
    const tutorialCount = TUTORIAL_CHAPTERS.reduce(
      (sum, ch) => sum + getTutorialPresetsByChapter(ch.id).length,
      0
    );
    expect(tutorialCount).toBe(14);

    const seenIds = new Set<string>();
    const coveredTutorialModules = new Set<string>();

    SCENE_PRESETS.forEach((preset, idx) => {
      expect(preset.number).toBe(idx + 1);
      expect(seenIds.has(preset.id)).toBe(false);
      seenIds.add(preset.id);
      expect(getScenePresetById(preset.id)?.id).toBe(preset.id);
      expect(preset.hint.length).toBeGreaterThan(10);

      const scene = preset.createScene();
      const res = validateMxrScene(scene);
      expect(res.errors, `Validation errors in ${preset.id}`).toEqual([]);
      expect(res.valid, `Invalid scene in ${preset.id}`).toBe(true);
      expect(scene.modules.length, `DSP telemetry cap (32) exceeded in ${preset.id}`).toBeLessThanOrEqual(32);

      const byId = new Map(scene.modules.map((m) => [m.id, m]));
      for (const mod of scene.modules) {
        const desc = getModuleDescriptor(mod.typeId);
        expect(desc, `Unknown module ${mod.typeId} in ${preset.id}`).toBeDefined();
        if (preset.group === 'tutorials') coveredTutorialModules.add(mod.typeId);
        const validParams = new Set(desc!.params.map((p) => p.id));
        for (const pKey of Object.keys(mod.params)) {
          expect(validParams.has(pKey), `Unknown param "${pKey}" on ${mod.typeId} in ${preset.id}`).toBe(true);
        }
        if (mod.seqSerialNextId) {
          const next = byId.get(mod.seqSerialNextId);
          expect(next?.typeId, `Invalid seqSerialNextId in ${preset.id}`).toBe('MatrixSeq16x4');
        }
        if (mod.seqParallelSyncId) {
          const master = byId.get(mod.seqParallelSyncId);
          expect(master?.typeId, `Invalid seqParallelSyncId in ${preset.id}`).toBe('MatrixSeq16x4');
        }
      }

      for (const c of scene.cables) {
        const src = byId.get(c.fromNode)!;
        const dst = byId.get(c.toNode)!;
        const srcDesc = getModuleDescriptor(src.typeId)!;
        const dstDesc = getModuleDescriptor(dst.typeId)!;
        const srcPort = srcDesc.ports.find((p) => p.id === c.fromPort && p.direction === 'output');
        const dstPort = dstDesc.ports.find((p) => p.id === c.toPort && p.direction === 'input');
        expect(srcPort, `Invalid output port ${c.fromNode}.${c.fromPort} in ${preset.id}`).toBeDefined();
        expect(dstPort, `Invalid input port ${c.toNode}.${c.toPort} in ${preset.id}`).toBeDefined();
      }

      for (const macro of scene.playerMacros) {
        const mod = byId.get(macro.nodeId);
        expect(mod, `Missing macro node ${macro.nodeId} in ${preset.id}`).toBeDefined();
        const desc = getModuleDescriptor(mod!.typeId)!;
        expect(desc.params.some((p) => p.id === macro.paramId), `Missing macro param ${macro.paramId} in ${preset.id}`).toBe(true);
      }

      for (const rack of scene.racks ?? []) {
        const bottomEdgeY = rack.position[1] - 0.1285 * Math.cos(rack.rotation[0]);
        expect(bottomEdgeY, `Rack "${rack.id}" too low in ${preset.id}`).toBeGreaterThanOrEqual(1.0);
      }
    });

    // All 19 catalog modules must be taught across the 13 tutorial lessons!
    for (const desc of MODULE_CATALOG) {
      expect(coveredTutorialModules.has(desc.typeId), `Module ${desc.typeId} missing from tutorial curriculum`).toBe(true);
    }

    // Lesson 06 must demonstrate Strudel multi-bank snare/hi-hat + live VAR CV modulation
    const l06 = getScenePresetById('preset_tut_06_drum_kit')!.createScene();
    const hatMod = l06.modules.find((m) => m.id === 'hat_1');
    const snareMod = l06.modules.find((m) => m.id === 'snare_1');
    expect(hatMod?.sampleSource).toContain('#hh:');
    expect(snareMod?.sampleSource).toContain('#808sd:');
    expect(l06.cables.some((c) => c.toNode === 'hat_1' && c.toPort === 'var_cv')).toBe(true);
  });
});
