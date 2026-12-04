import * as THREE from 'three';
import { createEmptyStageScene, getModuleDescriptor, type StageSkinId } from '@modularxr/scene-schema';
import type { KitAssetLoader, SharedKitMaterials } from '../assets/KitAssetLoader.js';
import { ModuleBuilder3D } from '../rack/ModuleBuilder3D.js';
import {
  PALETTE_COLUMNS, PALETTE_ROWS, PALETTE_PREVIEW_WIDTH, PALETTE_PREVIEW_HEIGHT,
  type LeftHandPalette3D
} from './LeftHandPalette3D.js';

const TILE_WIDTH = 160;
const TILE_HEIGHT = 96;
const TILE_ASPECT = PALETTE_PREVIEW_WIDTH / PALETTE_PREVIEW_HEIGHT;
const PREVIEW_INTERVAL_SEC = 1 / 15;

export class PalettePreview3D {
  private readonly builder: ModuleBuilder3D;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera(
    -PALETTE_COLUMNS * TILE_ASPECT / 2, PALETTE_COLUMNS * TILE_ASPECT / 2,
    PALETTE_ROWS / 2, -PALETTE_ROWS / 2, 0.1, 20
  );
  private readonly atlas = new THREE.WebGLRenderTarget(TILE_WIDTH * PALETTE_COLUMNS, TILE_HEIGHT * PALETTE_ROWS);
  private readonly material: THREE.MeshBasicMaterial;
  private readonly cards: THREE.Mesh[];
  private readonly models: THREE.Group[] = [];
  private readonly clearColor = new THREE.Color();
  private readonly silentVoltages = new Float32Array(PALETTE_COLUMNS * PALETTE_ROWS * 8);
  private readonly defaultSpatialParams: Record<string, number> = {};
  private page = -1;
  private skin: StageSkinId | null = null;
  private lastFrame = -Infinity;

  constructor(private readonly palette: LeftHandPalette3D, kit: KitAssetLoader, materials: SharedKitMaterials) {
    this.builder = new ModuleBuilder3D(kit, materials, { stageInstancing: false });
    this.camera.position.z = 8;
    this.scene.add(this.builder.stageRoot, new THREE.HemisphereLight(0xeaf4ff, 0x4a526a, 1.7));
    const key = new THREE.DirectionalLight(0xffffff, 2.1);
    key.position.set(-3, 5, 6);
    this.scene.add(key);

    // The card stays the only hit target. These quads show six cells of one offscreen render.
    this.material = new THREE.MeshBasicMaterial({
      map: this.atlas.texture, transparent: true, depthTest: false, depthWrite: false
    });
    this.cards = palette.cardMeshes.map((card, slot) => {
      const geometry = new THREE.PlaneGeometry(PALETTE_PREVIEW_WIDTH, PALETTE_PREVIEW_HEIGHT);
      const uv = geometry.getAttribute('uv');
      const col = slot % PALETTE_COLUMNS;
      const row = PALETTE_ROWS - 1 - Math.floor(slot / PALETTE_COLUMNS);
      for (let i = 0; i < uv.count; i++) {
        uv.setXY(i,
          (col + (0.5 + uv.getX(i) * (TILE_WIDTH - 1)) / TILE_WIDTH) / PALETTE_COLUMNS,
          (row + (0.5 + uv.getY(i) * (TILE_HEIGHT - 1)) / TILE_HEIGHT) / PALETTE_ROWS
        );
      }
      const preview = new THREE.Mesh(geometry, this.material);
      preview.position.set(0.055, -0.012, 0.001);
      preview.renderOrder = 33;
      preview.visible = false;
      card.add(preview);
      return preview;
    });
  }

  private rebuild(skin: StageSkinId): void {
    // Return the fitted models to the isolated builder so it can release its own resources.
    this.clearModels();
    this.builder.setSkinId(skin);
    const demo = createEmptyStageScene();
    demo.racks = [];
    const items = this.palette.cardMeshes.map((card) => this.palette.getItemByObject(card));
    for (const [slot, item] of items.entries()) {
      if (!item) continue;
      const id = `preview_${slot}`;
      if (item.kind === 'rack') {
        demo.racks.push({ id, title: '', hpWidth: 120, position: [0, 0, 0], rotation: [0, 0, 0] });
        continue;
      }
      const descriptor = getModuleDescriptor(item.typeId);
      if (!descriptor) continue;
      demo.modules.push({
        id, typeId: item.typeId, panelFinish: descriptor.panelFinish, accentColor: item.accentHex,
        rackId: null, position: [0, 0, 0],
        params: Object.fromEntries(descriptor.params.map((parameter) => [parameter.id, parameter.defaultNorm]))
      });
    }
    this.builder.rebuildScene(demo, new Map());
    const bounds = new THREE.Box3();
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    for (const [slot, preview] of this.cards.entries()) {
      const id = `preview_${slot}`;
      const model = this.builder.movableModules.get(id)?.root ?? this.builder.movableRacks.get(id)?.group;
      preview.visible = Boolean(model);
      if (!model) continue;
      this.models.push(model);
      model.traverse((object) => {
        if (object.name.startsWith('label_')) object.visible = false;
      });
      const pivot = new THREE.Group();
      pivot.rotation.set(-0.10, 0.24, 0);
      this.scene.add(pivot);
      pivot.add(model);
      bounds.setFromObject(model);
      bounds.getSize(size);
      bounds.getCenter(center);
      const scale = Math.min(0.93 * TILE_ASPECT / size.x, 0.89 / size.y);
      model.position.copy(center).negate().applyQuaternion(pivot.quaternion);
      pivot.scale.setScalar(scale);
      pivot.position.set(
        (slot % PALETTE_COLUMNS - (PALETTE_COLUMNS - 1) / 2) * TILE_ASPECT,
        (PALETTE_ROWS - 1) / 2 - Math.floor(slot / PALETTE_COLUMNS),
        0
      );
    }
    // The builder creates a default rack for legacy scenes, which is outside this catalog page.
    this.builder.stageRoot.visible = false;
    this.page = this.palette.currentPage;
    this.skin = skin;
  }

  update(renderer: THREE.WebGLRenderer, environment: THREE.Texture | null, skin: StageSkinId, time: number): void {
    if (!this.palette.isOpen) return;
    const changed = this.page !== this.palette.currentPage || this.skin !== skin;
    if (changed) this.rebuild(skin);
    // In WebXR, avoid mid-frame offscreen render-target switches (which stall tiled mobile GPUs at 120Hz):
    // bake the crisp 3D preview atlas once whenever the page or skin changes.
    if (renderer.xr.isPresenting && !changed) return;
    if (!changed && time - this.lastFrame < PREVIEW_INTERVAL_SEC) return;
    this.lastFrame = time;
    this.scene.environment = environment;

    for (const [i, control] of this.builder.controls.entries()) {
      const phase = time * 1.8 + i * 0.8;
      const value = control.kind === 'led_button'
        ? (Math.floor(time * 1.6 + i * 0.38) % control.steps) / Math.max(1, control.steps - 1)
        : 0.5 + Math.sin(phase) * 0.39;
      if (value !== control.value) {
        control.value = value;
        control.updateVisual(value);
      }
    }
    const playhead = Math.floor(time * 7) % 16;
    for (const pad of this.builder.stepPads) pad.setState(pad.state, pad.step === playhead);
    for (const object of this.builder.spatialInstruments) {
      object.update(time, this.silentVoltages, this.defaultSpatialParams);
    }

    const target = renderer.getRenderTarget();
    const face = renderer.getActiveCubeFace();
    const mip = renderer.getActiveMipmapLevel();
    const xrEnabled = renderer.xr.enabled;
    renderer.getClearColor(this.clearColor);
    const alpha = renderer.getClearAlpha();
    try {
      renderer.xr.enabled = false;
      renderer.setRenderTarget(this.atlas);
      renderer.setClearColor(0, 0);
      renderer.render(this.scene, this.camera);
    } finally {
      renderer.setClearColor(this.clearColor, alpha);
      renderer.setRenderTarget(target, face, mip);
      renderer.xr.enabled = xrEnabled;
    }
  }

  private clearModels(): void {
    for (const model of this.models) {
      model.parent?.removeFromParent();
      this.builder.stageRoot.add(model);
    }
    this.models.length = 0;
    this.builder.disposeBuiltObjects();
  }

  dispose(): void {
    this.clearModels();
    this.builder.dispose();
    for (const preview of this.cards) {
      preview.removeFromParent();
      preview.geometry.dispose();
    }
    this.material.dispose();
    this.atlas.dispose();
  }
}
