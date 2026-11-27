import { describe, expect, it } from 'vitest';
import {
  MODULE_CATALOG,
  STUDIO_PALETTE_5,
  createDefaultStudioStageScene,
  createDefaultWave1Scene,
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
});
