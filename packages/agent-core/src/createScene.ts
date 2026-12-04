import {
  SCENE_PRESETS,
  createDefaultStudioStageScene,
  createEmptyStageScene,
  type MxrScene,
  type StageSkinId
} from '@modularxr/scene-schema';
import { applyPatchOps, type ApplyPatchOpsResult, type PatchOp } from './patchOps.js';

export interface CreateSceneSpec {
  title: string;
  bpm?: number;
  stageSkinId?: StageSkinId;
  basePreset?: string;
  ops?: PatchOp[];
}

export function resolvePresetScene(presetIdOrLabel: string): MxrScene {
  const needle = presetIdOrLabel.trim().toLowerCase();
  if (needle === 'empty' || needle === 'empty_stage') {
    return createEmptyStageScene();
  }
  if (needle === 'default' || needle === 'studio_stage') {
    return createDefaultStudioStageScene();
  }
  const match = SCENE_PRESETS.find(
    (p) => p.id.toLowerCase() === needle || p.label.toLowerCase() === needle
  );
  if (!match) {
    const known = ['empty', 'default', ...SCENE_PRESETS.map((p) => p.id)].join(', ');
    throw new Error(`Unknown preset "${presetIdOrLabel}". Available presets: ${known}.`);
  }
  return match.createScene();
}

export function createSceneFromSpec(spec: CreateSceneSpec): ApplyPatchOpsResult {
  const base = spec.basePreset ? resolvePresetScene(spec.basePreset) : createEmptyStageScene();
  const preamble: PatchOp[] = [
    {
      op: 'set_meta',
      title: spec.title,
      ...(spec.bpm !== undefined ? { bpm: spec.bpm } : {}),
      ...(spec.stageSkinId !== undefined ? { stageSkinId: spec.stageSkinId } : {})
    }
  ];
  const allOps: PatchOp[] = [...preamble, ...(spec.ops ?? [])];
  return applyPatchOps(base, allOps, `SCENE: ${spec.title}`);
}
