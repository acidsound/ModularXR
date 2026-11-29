import { describe, expect, it } from 'vitest';
import {
  createDefaultStudioStageScene,
  createDefaultWave1Scene,
  createEmptyStageScene,
  MAX_SHARED_SCENE_BYTES,
  parseSharedScene,
  readSharedSceneBytes,
  SharedSceneSizeError
} from '../src/index.js';

describe('scene link validation', () => {
  it('preserves all fields in the built-in presets', () => {
    for (const createScene of [createDefaultStudioStageScene, createDefaultWave1Scene, createEmptyStageScene]) {
      const scene = createScene();
      expect(parseSharedScene(JSON.stringify(scene))).toEqual(scene);
    }
  });

  it('rejects malformed shapes and scenes that depend on external plugins', () => {
    expect(() => parseSharedScene('null')).toThrow('Invalid scene metadata');
    const scene = createDefaultStudioStageScene();
    scene.customPlugins = [{ typeId: 'plugin' }];
    expect(() => parseSharedScene(JSON.stringify(scene))).toThrow('built-in modules only');
  });

  it('rejects a cable into an occupied input or the wrong port direction', () => {
    const scene = createDefaultStudioStageScene();
    const first = scene.cables[0]!;
    scene.cables.push({ ...first, id: 'duplicate-input' });
    expect(() => parseSharedScene(JSON.stringify(scene))).toThrow('only have one cable');
    scene.cables.pop();
    first.fromPort = 'unknown_port';
    expect(() => parseSharedScene(JSON.stringify(scene))).toThrow('Invalid cable connection');
  });

  it('stops reading a body beyond the byte limit', async () => {
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(MAX_SHARED_SCENE_BYTES));
        controller.enqueue(Uint8Array.of(0));
      },
      cancel() {
        cancelled = true;
      }
    });
    await expect(readSharedSceneBytes(stream)).rejects.toBeInstanceOf(SharedSceneSizeError);
    expect(cancelled).toBe(true);
  });
});
