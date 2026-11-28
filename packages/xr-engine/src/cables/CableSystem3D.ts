import * as THREE from 'three';
import { getStageSkin, type MxrCable, type StageSkinTokens } from '@modularxr/scene-schema';
import type { KitAssetLoader } from '../assets/KitAssetLoader.js';
import { createContainedCoreCableMaterial } from '../shaders/materials.js';

export const DEFAULT_CABLE_RADIUS_M = 0.0028;
export const PLUG_THROAT_OFFSET_M = 0.0215;

export type CableVisibilityMode = 'solid' | 'ghost' | 'plugs_only';
export type JackCandidateGlowState = 'off' | 'available' | 'replace' | 'snapped';

export function evalCableCurveC2(
  p0: THREE.Vector3,
  n0: THREE.Vector3,
  p1: THREE.Vector3,
  n1: THREE.Vector3,
  sag: number,
  u: number,
  out: THREE.Vector3
): THREE.Vector3 {
  const dist = p0.distanceTo(p1);
  const tangentLen = Math.max(0.065, Math.min(0.24, dist * 0.40));

  const cp1x = p0.x + n0.x * tangentLen;
  const cp1y = p0.y + n0.y * tangentLen;
  const cp1z = p0.z + n0.z * tangentLen;

  const cp2x = p1.x + n1.x * tangentLen;
  const cp2y = p1.y + n1.y * tangentLen;
  const cp2z = p1.z + n1.z * tangentLen;

  const t = Math.max(0, Math.min(1, u));
  const it = 1 - t;
  const b0 = it * it * it;
  const b1 = 3 * it * it * t;
  const b2 = 3 * it * t * t;
  const b3 = t * t * t;

  const x = b0 * p0.x + b1 * cp1x + b2 * cp2x + b3 * p1.x;
  const y = b0 * p0.y + b1 * cp1y + b2 * cp2y + b3 * p1.y - sag * Math.pow(Math.sin(Math.PI * t), 2.2);
  const z = b0 * p0.z + b1 * cp1z + b2 * cp2z + b3 * p1.z;
  return out.set(x, y, z);
}

export function buildSweptTubeGeometry(
  p0: THREE.Vector3,
  n0: THREE.Vector3,
  p1: THREE.Vector3,
  n1: THREE.Vector3,
  sag = 0.075,
  radius = DEFAULT_CABLE_RADIUS_M,
  lenSegs = 40,
  radSegs = 14
): THREE.BufferGeometry {
  const vertCount = (lenSegs + 1) * (radSegs + 1);
  const positions = new Float32Array(vertCount * 3);
  const normals = new Float32Array(vertCount * 3);
  const tangents = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const indices: number[] = [];

  const pt = new THREE.Vector3();
  const nextPt = new THREE.Vector3();
  const tangent = new THREE.Vector3();
  const normal = new THREE.Vector3();
  const binormal = new THREE.Vector3();
  const upRef = new THREE.Vector3(0, 1, 0);
  const altRef = new THREE.Vector3(1, 0, 0);

  let vi = 0;
  let uvi = 0;
  for (let i = 0; i <= lenSegs; i++) {
    const u = i / lenSegs;
    evalCableCurveC2(p0, n0, p1, n1, sag, u, pt);
    evalCableCurveC2(p0, n0, p1, n1, sag, Math.min(1, u + 0.005), nextPt);

    if (i === 0) {
      tangent.copy(n0).normalize();
    } else if (i === lenSegs) {
      tangent.copy(n1).multiplyScalar(-1).normalize();
    } else {
      tangent.subVectors(nextPt, pt).normalize();
    }

    const ref = Math.abs(tangent.dot(upRef)) > 0.9 ? altRef : upRef;
    binormal.crossVectors(tangent, ref).normalize();
    normal.crossVectors(binormal, tangent).normalize();

    for (let j = 0; j <= radSegs; j++) {
      const v = j / radSegs;
      const ang = v * Math.PI * 2;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);

      const nx = normal.x * ca + binormal.x * sa;
      const ny = normal.y * ca + binormal.y * sa;
      const nz = normal.z * ca + binormal.z * sa;

      positions[vi] = pt.x + nx * radius;
      positions[vi + 1] = pt.y + ny * radius;
      positions[vi + 2] = pt.z + nz * radius;

      normals[vi] = nx;
      normals[vi + 1] = ny;
      normals[vi + 2] = nz;
      tangents[vi] = tangent.x;
      tangents[vi + 1] = tangent.y;
      tangents[vi + 2] = tangent.z;
      vi += 3;

      uvs[uvi] = u;
      uvs[uvi + 1] = v;
      uvi += 2;
    }
  }

  for (let i = 0; i < lenSegs; i++) {
    for (let j = 0; j < radSegs; j++) {
      const a = i * (radSegs + 1) + j;
      const b = (i + 1) * (radSegs + 1) + j;
      const c = b + 1;
      const d = a + 1;
      indices.push(a, d, b, b, d, c);
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geom.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geom.setAttribute('aTangent', new THREE.BufferAttribute(tangents, 3));
  geom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  return geom;
}

export interface JackWorldBinding {
  nodeId: string;
  portId: string;
  direction: 'input' | 'output';
  nodeIndex: number;
  portIndex: number;
  mesh: THREE.Object3D;
  getWorldTransform: (posOut: THREE.Vector3, normOut: THREE.Vector3) => void;
  setCandidateHighlight: (state: JackCandidateGlowState) => void;
}

export interface PlugHitInfo {
  cableId: string;
  end: 'from' | 'to';
  jackKey: string;
}

interface RenderedCable {
  cable: MxrCable;
  group: THREE.Group;
  plugA: THREE.Group;
  plugB: THREE.Group;
  plugHits: THREE.Object3D[];
  tubeMesh: THREE.Mesh;
  material: THREE.ShaderMaterial;
  bootMat: THREE.MeshStandardMaterial;
  fromKey: string;
  toKey: string;
}

export class CableSystem3D {
  readonly group = new THREE.Group();
  readonly plugHitMeshes: THREE.Object3D[] = [];
  private readonly items = new Map<string, RenderedCable>();
  private ghostMesh: THREE.Mesh | null = null;
  private visibilityMode: CableVisibilityMode = 'solid';
  private activeSkin: StageSkinTokens = getStageSkin('studio_metal');
  private suppressedCableId: string | null = null;
  private readonly tmpP0 = new THREE.Vector3();
  private readonly tmpN0 = new THREE.Vector3();
  private readonly tmpP1 = new THREE.Vector3();
  private readonly tmpN1 = new THREE.Vector3();
  private readonly qAlign = new THREE.Quaternion();
  private readonly zAxis = new THREE.Vector3(0, 0, 1);

  constructor(
    private readonly kit: KitAssetLoader,
    private readonly stainlessMat: THREE.Material
  ) {
    this.group.name = 'patch_cables_3d';
  }

  get currentVisibilityMode(): CableVisibilityMode {
    return this.visibilityMode;
  }

  setSuppressedCableId(cableId: string | null): void {
    this.suppressedCableId = cableId;
    for (const [id, item] of this.items.entries()) {
      item.group.visible = id !== cableId;
    }
  }

  setVisibilityMode(mode: CableVisibilityMode): void {
    this.visibilityMode = mode;
    for (const item of this.items.values()) {
      this.applyVisibilityToItem(item);
    }
  }

  cycleVisibilityMode(): CableVisibilityMode {
    const next: CableVisibilityMode =
      this.visibilityMode === 'solid'
        ? 'ghost'
        : this.visibilityMode === 'ghost'
          ? 'plugs_only'
          : 'solid';
    this.setVisibilityMode(next);
    return next;
  }

  setSkin(skin: StageSkinTokens, jackMap: ReadonlyMap<string, JackWorldBinding>): void {
    const radiusChanged = Math.abs(this.activeSkin.cable.radiusM - skin.cable.radiusM) > 1e-5;
    this.activeSkin = skin;
    for (const item of this.items.values()) {
      item.material.uniforms.uCoreGlow!.value = skin.cable.coreGlow;
      item.material.uniforms.uSheathTint!.value.set(skin.cable.sheathTint);
      this.applyVisibilityToItem(item);
    }
    if (this.ghostMesh) {
      const gm = this.ghostMesh.material as THREE.ShaderMaterial;
      gm.uniforms.uCoreGlow!.value = skin.cable.coreGlow;
      gm.uniforms.uSheathTint!.value.set(skin.cable.sheathTint);
    }
    if (radiusChanged) {
      this.refreshTransforms(jackMap);
    }
  }

  private applyVisibilityToItem(item: RenderedCable): void {
    item.group.visible = item.cable.id !== this.suppressedCableId;
    if (this.visibilityMode === 'plugs_only') {
      item.tubeMesh.visible = false;
      item.bootMat.emissiveIntensity = 0.65;
    } else if (this.visibilityMode === 'ghost') {
      item.tubeMesh.visible = true;
      item.material.uniforms.uOpacity!.value = 0.14;
      item.material.transparent = true;
      item.material.depthWrite = false;
      item.material.needsUpdate = true;
      item.bootMat.emissiveIntensity = 0.45;
    } else {
      item.tubeMesh.visible = true;
      const op = this.activeSkin.cable.sheathOpacity;
      item.material.uniforms.uOpacity!.value = op;
      item.material.transparent = op < 0.99;
      item.material.depthWrite = op >= 0.99;
      item.material.needsUpdate = true;
      item.bootMat.emissiveIntensity = 0.28;
    }
  }

  private orientPlugToJack(plugGroup: THREE.Group, pos: THREE.Vector3, normal: THREE.Vector3): THREE.Vector3 {
    const unitN = normal.clone().normalize();
    plugGroup.position.copy(pos);
    this.qAlign.setFromUnitVectors(this.zAxis, unitN);
    plugGroup.quaternion.copy(this.qAlign);
    return pos.clone().addScaledVector(unitN, PLUG_THROAT_OFFSET_M);
  }

  private rebuildPlugHitList(): void {
    this.plugHitMeshes.length = 0;
    for (const item of this.items.values()) {
      this.plugHitMeshes.push(...item.plugHits);
    }
  }

  syncCables(cables: readonly MxrCable[], jackMap: ReadonlyMap<string, JackWorldBinding>, forceRebuild = false): void {
    const activeIds = new Set(cables.map((c) => c.id));
    for (const [id, item] of this.items.entries()) {
      if (!activeIds.has(id)) {
        item.tubeMesh.geometry.dispose();
        item.material.dispose();
        item.bootMat.dispose();
        this.group.remove(item.group);
        this.items.delete(id);
      }
    }

    for (const cable of cables) {
      const fromKey = `${cable.fromNode}.${cable.fromPort}`;
      const toKey = `${cable.toNode}.${cable.toPort}`;
      const srcJack = jackMap.get(fromKey);
      const dstJack = jackMap.get(toKey);
      if (!srcJack || !dstJack) continue;

      srcJack.getWorldTransform(this.tmpP0, this.tmpN0);
      dstJack.getWorldTransform(this.tmpP1, this.tmpN1);

      let existing = this.items.get(cable.id);
      if (!existing) {
        const g = new THREE.Group();
        g.name = `cable_${cable.id}`;

        const bootMat = new THREE.MeshStandardMaterial({
          color: cable.color,
          emissive: cable.color,
          emissiveIntensity: 0.28,
          roughness: 0.36,
          metalness: 0.18,
          vertexColors: true
        });

        const makePlug = (end: 'from' | 'to', jKey: string): { plug: THREE.Group; hits: THREE.Object3D[] } => {
          const plug = new THREE.Group();
          const barrel = this.kit.createMesh('10_plug_dome_boot.glb', 'dome_barrel', this.stainlessMat);
          const boot = this.kit.createMesh('10_plug_dome_boot.glb', 'strain_boot', bootMat);
          const hitPad = new THREE.Mesh(
            new THREE.PlaneGeometry(0.024, 0.024),
            new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, side: THREE.DoubleSide })
          );
          hitPad.position.z = 0.014;
          const meta: PlugHitInfo = { cableId: cable.id, end, jackKey: jKey };
          barrel.userData = { plugInfo: meta, cableId: cable.id };
          boot.userData = { plugInfo: meta, cableId: cable.id };
          hitPad.userData = { plugInfo: meta, cableId: cable.id };
          plug.add(barrel, boot, hitPad);
          return { plug, hits: [hitPad, boot, barrel] };
        };

        const pA = makePlug('from', fromKey);
        const pB = makePlug('to', toKey);

        const throat0 = this.orientPlugToJack(pA.plug, this.tmpP0, this.tmpN0);
        const throat1 = this.orientPlugToJack(pB.plug, this.tmpP1, this.tmpN1);

        const sag = 0.032 + Math.min(0.14, throat0.distanceTo(throat1) * 0.18);
        const geom = buildSweptTubeGeometry(throat0, this.tmpN0, throat1, this.tmpN1, sag, this.activeSkin.cable.radiusM);
        const mat = createContainedCoreCableMaterial(
          cable.color,
          this.activeSkin.cable.sheathOpacity,
          this.activeSkin.cable.coreGlow,
          this.activeSkin.cable.sheathTint
        );
        const tubeMesh = new THREE.Mesh(geom, mat);
        tubeMesh.userData = { cableId: cable.id };

        g.add(pA.plug, pB.plug, tubeMesh);
        this.group.add(g);

        existing = {
          cable,
          group: g,
          plugA: pA.plug,
          plugB: pB.plug,
          plugHits: [...pA.hits, ...pB.hits],
          tubeMesh,
          material: mat,
          bootMat,
          fromKey,
          toKey
        };
        this.applyVisibilityToItem(existing);
        this.items.set(cable.id, existing);
      } else {
        existing.cable = cable;
        existing.fromKey = fromKey;
        existing.toKey = toKey;
        existing.material.uniforms.uColor!.value.set(cable.color);
        existing.bootMat.color.set(cable.color);
        existing.bootMat.emissive.set(cable.color);
        for (let i = 0; i < existing.plugHits.length; i++) {
          const end: 'from' | 'to' = i < 3 ? 'from' : 'to';
          existing.plugHits[i]!.userData = {
            plugInfo: { cableId: cable.id, end, jackKey: end === 'from' ? fromKey : toKey } satisfies PlugHitInfo,
            cableId: cable.id
          };
        }
        this.applyVisibilityToItem(existing);
        if (forceRebuild) {
          const throat0 = this.orientPlugToJack(existing.plugA, this.tmpP0, this.tmpN0);
          const throat1 = this.orientPlugToJack(existing.plugB, this.tmpP1, this.tmpN1);
          const sag = 0.032 + Math.min(0.14, throat0.distanceTo(throat1) * 0.18);
          existing.tubeMesh.geometry.dispose();
          existing.tubeMesh.geometry = buildSweptTubeGeometry(throat0, this.tmpN0, throat1, this.tmpN1, sag, this.activeSkin.cable.radiusM);
        }
      }
    }
    this.rebuildPlugHitList();
  }

  refreshTransforms(jackMap: ReadonlyMap<string, JackWorldBinding>): void {
    for (const item of this.items.values()) {
      const srcJack = jackMap.get(item.fromKey);
      const dstJack = jackMap.get(item.toKey);
      if (!srcJack || !dstJack) continue;
      srcJack.getWorldTransform(this.tmpP0, this.tmpN0);
      dstJack.getWorldTransform(this.tmpP1, this.tmpN1);
      const throat0 = this.orientPlugToJack(item.plugA, this.tmpP0, this.tmpN0);
      const throat1 = this.orientPlugToJack(item.plugB, this.tmpP1, this.tmpN1);
      const sag = 0.032 + Math.min(0.14, throat0.distanceTo(throat1) * 0.18);
      item.tubeMesh.geometry.dispose();
      item.tubeMesh.geometry = buildSweptTubeGeometry(throat0, this.tmpN0, throat1, this.tmpN1, sag, this.activeSkin.cable.radiusM);
    }
  }

  updateGhostCable(
    startPos: THREE.Vector3 | null,
    startNorm: THREE.Vector3 | null,
    endPos: THREE.Vector3 | null,
    endNorm: THREE.Vector3 | null = null,
    colorHex = '#38E8DF'
  ): void {
    if (!startPos || !startNorm || !endPos) {
      if (this.ghostMesh) this.ghostMesh.visible = false;
      return;
    }
    const nEnd = endNorm ? endNorm.clone().normalize() : startNorm.clone().normalize();
    const pStart = startPos.clone().addScaledVector(startNorm.clone().normalize(), 0.014);
    const geom = buildSweptTubeGeometry(pStart, startNorm, endPos, nEnd, 0.035, DEFAULT_CABLE_RADIUS_M, 24, 10);
    if (!this.ghostMesh) {
      const mat = createContainedCoreCableMaterial(colorHex, 0.92);
      this.ghostMesh = new THREE.Mesh(geom, mat);
      this.group.add(this.ghostMesh);
    } else {
      this.ghostMesh.geometry.dispose();
      this.ghostMesh.geometry = geom;
      (this.ghostMesh.material as THREE.ShaderMaterial).uniforms.uColor!.value.set(colorHex);
      this.ghostMesh.visible = true;
    }
  }

  updateTelemetry(timeSec: number, portVoltages: Float32Array, jackMap: ReadonlyMap<string, JackWorldBinding>): void {
    for (const item of this.items.values()) {
      item.material.uniforms.uTime!.value = timeSec;
      const jack = jackMap.get(item.fromKey);
      const rawV = jack ? (portVoltages[jack.nodeIndex * 8 + jack.portIndex] ?? 0) : 0;
      item.material.uniforms.uSignal!.value = rawV / 5.0;
    }
    if (this.ghostMesh && this.ghostMesh.visible) {
      (this.ghostMesh.material as THREE.ShaderMaterial).uniforms.uTime!.value = timeSec;
    }
  }
}
