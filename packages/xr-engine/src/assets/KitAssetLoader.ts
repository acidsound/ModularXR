import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { STUDIO_SURFACES, type StageSkinTokens } from '@modularxr/scene-schema';
import { createPreviewSolidMaterial } from '../shaders/materials.js';

export const KIT_FILES = [
  '01_case_7u_ribbed.glb',
  '02_panel_solid_chamfer.glb',
  '03_panel_slotted_fader.glb',
  '04_dial_scalloped_10flute.glb',
  '05_knob_knurled_pot.glb',
  '06_fader_tbar_tang.glb',
  '07_led_chiclet_bezel.glb',
  '08_vu_bezel_12seg.glb',
  '09_jack_hex_thonkiconn.glb',
  '10_plug_dome_boot.glb',
  '11_spatial_gyro_gimbal.glb',
  '12_spatial_ribbon_perc.glb',
  '13_studio_monitor_speaker.glb',
  '14_rack_ear_handle.glb'
] as const;

export type KitFileName = (typeof KIT_FILES)[number];

export interface SharedKitMaterials {
  chassisDark: THREE.Material;
  satinSilverPanel: THREE.Material;
  matteBlackPanel: THREE.Material;
  stainlessMachined: THREE.Material;
  darkShaft: THREE.Material;
  knurledBody: THREE.Material;
  recessedWell: THREE.Material;
  hollowBore: THREE.Material;
  speakerCabinet: THREE.Material;
  speakerCone: THREE.Material;
}

export function createPreviewKitMaterials(): SharedKitMaterials {
  return {
    chassisDark: createPreviewSolidMaterial({
      baseColor: [0.09, 0.105, 0.135],
      metalness: 0.88,
      roughness: 0.34
    }),
    satinSilverPanel: createPreviewSolidMaterial({
      baseColor: [0.83, 0.86, 0.90],
      metalness: 0.92,
      roughness: 0.23,
      brushed: true
    }),
    matteBlackPanel: createPreviewSolidMaterial({
      baseColor: [0.085, 0.098, 0.125],
      metalness: 0.78,
      roughness: 0.40
    }),
    stainlessMachined: createPreviewSolidMaterial({
      baseColor: [0.82, 0.86, 0.90],
      metalness: 0.96,
      roughness: 0.18
    }),
    darkShaft: createPreviewSolidMaterial({
      baseColor: [0.85, 0.88, 0.92],
      metalness: 0.96,
      roughness: 0.18
    }),
    knurledBody: createPreviewSolidMaterial({
      baseColor: [0.11, 0.125, 0.16],
      metalness: 0.55,
      roughness: 0.38,
      knurl: true
    }),
    recessedWell: createPreviewSolidMaterial({
      baseColor: [0.035, 0.04, 0.05],
      metalness: 0.5,
      roughness: 0.65
    }),
    hollowBore: createPreviewSolidMaterial({
      baseColor: [0.015, 0.015, 0.02],
      metalness: 0.2,
      roughness: 0.8
    }),
    speakerCabinet: createPreviewSolidMaterial({
      baseColor: [0.09, 0.105, 0.135],
      metalness: 0.78,
      roughness: 0.38
    }),
    speakerCone: createPreviewSolidMaterial({
      baseColor: [0.14, 0.16, 0.20],
      metalness: 0.65,
      roughness: 0.32
    })
  };
}

export function createSharedKitMaterials(): SharedKitMaterials {
  return {
    chassisDark: new THREE.MeshStandardMaterial({
      color: STUDIO_SURFACES.chassisExtrusion,
      metalness: 0.72,
      roughness: 0.38,
      vertexColors: true
    }),
    satinSilverPanel: new THREE.MeshStandardMaterial({
      color: '#D5DCE4',
      metalness: 0.78,
      roughness: 0.30,
      vertexColors: true
    }),
    matteBlackPanel: new THREE.MeshStandardMaterial({
      color: '#181C23',
      metalness: 0.56,
      roughness: 0.46,
      vertexColors: true
    }),
    stainlessMachined: new THREE.MeshStandardMaterial({
      color: '#E2E7EE',
      metalness: 0.92,
      roughness: 0.20,
      vertexColors: true
    }),
    darkShaft: new THREE.MeshStandardMaterial({
      color: '#9BA5B4',
      metalness: 0.88,
      roughness: 0.24,
      vertexColors: true
    }),
    knurledBody: new THREE.MeshStandardMaterial({
      color: '#171A20',
      metalness: 0.38,
      roughness: 0.44,
      vertexColors: true
    }),
    recessedWell: new THREE.MeshStandardMaterial({
      color: '#0B0D12',
      metalness: 0.25,
      roughness: 0.76,
      vertexColors: true
    }),
    hollowBore: new THREE.MeshStandardMaterial({
      color: '#030406',
      metalness: 0.1,
      roughness: 0.92,
      vertexColors: true
    }),
    speakerCabinet: new THREE.MeshStandardMaterial({
      color: '#161920',
      metalness: 0.32,
      roughness: 0.52,
      vertexColors: true
    }),
    speakerCone: new THREE.MeshStandardMaterial({
      color: '#232833',
      metalness: 0.45,
      roughness: 0.34,
      vertexColors: true
    })
  };
}

export function applySkinToKitMaterials(mats: SharedKitMaterials, skin: StageSkinTokens): void {
  const apply = (mat: THREE.Material, spec: { color: string; metalness: number; roughness: number }) => {
    if (mat instanceof THREE.MeshStandardMaterial) {
      mat.color.set(spec.color);
      mat.metalness = spec.metalness;
      mat.roughness = spec.roughness;
      mat.needsUpdate = true;
    }
  };
  apply(mats.chassisDark, skin.surfaces.chassisExtrusion);
  apply(mats.satinSilverPanel, skin.surfaces.satinPanel);
  apply(mats.matteBlackPanel, skin.surfaces.mattePanel);
  apply(mats.stainlessMachined, skin.surfaces.hardwareMetal);
  apply(mats.darkShaft, skin.surfaces.shaftMetal);
  apply(mats.knurledBody, skin.surfaces.knurledBody);
  apply(mats.speakerCabinet, skin.surfaces.speakerCabinet);
  apply(mats.speakerCone, skin.surfaces.speakerCone);
}

export class KitAssetLoader {
  private readonly loader = new GLTFLoader();
  private readonly sharedGeometries = new WeakSet<THREE.BufferGeometry>();
  private readonly cache = new Map<KitFileName, Map<string, THREE.BufferGeometry>>();

  async preloadAll(baseUrl = '/assets/kit'): Promise<void> {
    await Promise.all(
      KIT_FILES.map(async (fileName) => {
        if (this.cache.has(fileName)) return;
        const url = `${baseUrl.replace(/\/$/, '')}/${fileName}`;
        const gltf = await this.loader.loadAsync(url);
        const parts = new Map<string, THREE.BufferGeometry>();
        gltf.scene.traverse((obj) => {
          if (obj instanceof THREE.Mesh && obj.geometry instanceof THREE.BufferGeometry) {
            parts.set(obj.name, obj.geometry);
            this.sharedGeometries.add(obj.geometry);
          }
        });
        this.cache.set(fileName, parts);
      })
    );
  }

  getGeometry(fileName: KitFileName, partName: string): THREE.BufferGeometry {
    const geom = this.cache.get(fileName)?.get(partName);
    if (!geom) {
      throw new Error(`Missing CAD .glb part "${partName}" in "${fileName}"`);
    }
    return geom;
  }

  isSharedGeometry(geometry: THREE.BufferGeometry): boolean {
    return this.sharedGeometries.has(geometry);
  }

  createMesh(
    fileName: KitFileName,
    partName: string,
    material: THREE.Material
  ): THREE.Mesh {
    const geom = this.getGeometry(fileName, partName);
    const mesh = new THREE.Mesh(geom, material);
    mesh.name = `${fileName}:${partName}`;
    return mesh;
  }
}
