import * as THREE from 'three';
import { getStageSkin, type MxrCable, type StageSkinTokens } from '@modularxr/scene-schema';
import type { KitAssetLoader } from '../assets/KitAssetLoader.js';
import {
  HIT_PROXY_LAYER,
  createContainedCoreCableMaterial,
  createPreviewSolidMaterial
} from '../shaders/materials.js';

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

const tmpSweepPt = new THREE.Vector3();
const tmpSweepNextPt = new THREE.Vector3();
const tmpSweepTangent = new THREE.Vector3();
const tmpSweepNormal = new THREE.Vector3();
const tmpSweepBinormal = new THREE.Vector3();
const SWEEP_UP_REF = new THREE.Vector3(0, 1, 0);
const SWEEP_ALT_REF = new THREE.Vector3(1, 0, 0);

function writeSweptTubeBuffers(
  positions: Float32Array,
  normals: Float32Array,
  tangents: Float32Array,
  uvs: Float32Array | null,
  p0: THREE.Vector3,
  n0: THREE.Vector3,
  p1: THREE.Vector3,
  n1: THREE.Vector3,
  sag: number,
  radius: number,
  lenSegs: number,
  radSegs: number
): void {
  let vi = 0;
  let uvi = 0;
  for (let i = 0; i <= lenSegs; i++) {
    const u = i / lenSegs;
    evalCableCurveC2(p0, n0, p1, n1, sag, u, tmpSweepPt);
    evalCableCurveC2(p0, n0, p1, n1, sag, Math.min(1, u + 0.005), tmpSweepNextPt);

    if (i === 0) {
      tmpSweepTangent.copy(n0).normalize();
    } else if (i === lenSegs) {
      tmpSweepTangent.copy(n1).multiplyScalar(-1).normalize();
    } else {
      tmpSweepTangent.subVectors(tmpSweepNextPt, tmpSweepPt).normalize();
    }

    const ref = Math.abs(tmpSweepTangent.dot(SWEEP_UP_REF)) > 0.9 ? SWEEP_ALT_REF : SWEEP_UP_REF;
    tmpSweepBinormal.crossVectors(tmpSweepTangent, ref).normalize();
    tmpSweepNormal.crossVectors(tmpSweepBinormal, tmpSweepTangent).normalize();

    for (let j = 0; j <= radSegs; j++) {
      const v = j / radSegs;
      const ang = v * Math.PI * 2;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);

      const nx = tmpSweepNormal.x * ca + tmpSweepBinormal.x * sa;
      const ny = tmpSweepNormal.y * ca + tmpSweepBinormal.y * sa;
      const nz = tmpSweepNormal.z * ca + tmpSweepBinormal.z * sa;

      positions[vi] = tmpSweepPt.x + nx * radius;
      positions[vi + 1] = tmpSweepPt.y + ny * radius;
      positions[vi + 2] = tmpSweepPt.z + nz * radius;

      normals[vi] = nx;
      normals[vi + 1] = ny;
      normals[vi + 2] = nz;
      tangents[vi] = tmpSweepTangent.x;
      tangents[vi + 1] = tmpSweepTangent.y;
      tangents[vi + 2] = tmpSweepTangent.z;
      vi += 3;

      if (uvs) {
        uvs[uvi] = u;
        uvs[uvi + 1] = v;
        uvi += 2;
      }
    }
  }
}

export function updateSweptTubeGeometryInPlace(
  geom: THREE.BufferGeometry,
  p0: THREE.Vector3,
  n0: THREE.Vector3,
  p1: THREE.Vector3,
  n1: THREE.Vector3,
  sag = 0.075,
  radius = DEFAULT_CABLE_RADIUS_M,
  lenSegs = 40,
  radSegs = 14
): void {
  const posAttr = geom.getAttribute('position') as THREE.BufferAttribute;
  const normAttr = geom.getAttribute('normal') as THREE.BufferAttribute;
  const tanAttr = geom.getAttribute('aTangent') as THREE.BufferAttribute;
  writeSweptTubeBuffers(
    posAttr.array as Float32Array,
    normAttr.array as Float32Array,
    tanAttr.array as Float32Array,
    null,
    p0,
    n0,
    p1,
    n1,
    sag,
    radius,
    lenSegs,
    radSegs
  );
  posAttr.needsUpdate = true;
  normAttr.needsUpdate = true;
  tanAttr.needsUpdate = true;
  if (geom.boundingSphere) {
    geom.computeBoundingSphere();
  }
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

  writeSweptTubeBuffers(positions, normals, tangents, uvs, p0, n0, p1, n1, sag, radius, lenSegs, radSegs);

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
  boots: THREE.Mesh[];
  plugHits: THREE.Object3D[];
  tubeMesh: THREE.Mesh;
  material: THREE.ShaderMaterial;
  bootMat: THREE.MeshStandardMaterial;
  neonBootMat: THREE.ShaderMaterial;
  activity: number;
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
  private readonly previewBarrelMat: THREE.ShaderMaterial;
  private readonly sharedPlugHitGeom = new THREE.PlaneGeometry(0.024, 0.024);
  private readonly sharedPlugHitMat = new THREE.MeshBasicMaterial({
    colorWrite: false,
    depthWrite: false,
    side: THREE.DoubleSide
  });
  private barrelInstanced: THREE.InstancedMesh | null = null;
  private barrelCapacity = 0;
  private suppressedCableId: string | null = null;
  private readonly tmpP0 = new THREE.Vector3();
  private readonly tmpN0 = new THREE.Vector3();
  private readonly tmpP1 = new THREE.Vector3();
  private readonly tmpN1 = new THREE.Vector3();
  private readonly tmpThroat0 = new THREE.Vector3();
  private readonly tmpThroat1 = new THREE.Vector3();
  private readonly tmpUnitN = new THREE.Vector3();
  private readonly tmpPlugMat = new THREE.Matrix4();
  private readonly tmpUnitScale = new THREE.Vector3(1, 1, 1);
  private readonly tmpGhostPStart = new THREE.Vector3();
  private readonly tmpGhostNStart = new THREE.Vector3();
  private readonly tmpGhostNEnd = new THREE.Vector3();
  private readonly qAlign = new THREE.Quaternion();
  private readonly zAxis = new THREE.Vector3(0, 0, 1);

  constructor(
    private readonly kit: KitAssetLoader,
    private readonly stainlessMat: THREE.Material
  ) {
    this.group.name = 'patch_cables_3d';
    this.previewBarrelMat = createPreviewSolidMaterial({
      baseColor: [0.80, 0.84, 0.88],
      metalness: 0.96,
      roughness: 0.22,
      knurl: true
    });
  }

  get currentVisibilityMode(): CableVisibilityMode {
    return this.visibilityMode;
  }

  setSuppressedCableId(cableId: string | null): void {
    this.suppressedCableId = cableId;
    for (const [id, item] of this.items.entries()) {
      item.group.visible = id !== cableId;
    }
    this.syncBarrelInstances();
  }

  private syncBarrelInstances(): void {
    const needed = this.items.size * 2;
    if (needed === 0) {
      if (this.barrelInstanced) {
        this.barrelInstanced.count = 0;
        this.barrelInstanced.visible = false;
      }
      return;
    }
    const isNeon = this.activeSkin.id === 'neon_preview';
    const barrelMat = isNeon ? this.previewBarrelMat : this.stainlessMat;
    const parts = this.getPlugPartsForSkin(this.activeSkin.id);
    const barrelGeom = this.kit.getGeometry('10_plug_dome_boot.glb', parts.barrelName);

    if (!this.barrelInstanced || needed > this.barrelCapacity) {
      if (this.barrelInstanced) {
        this.group.remove(this.barrelInstanced);
        this.barrelInstanced.dispose();
      }
      this.barrelCapacity = Math.max(needed, 64);
      this.barrelInstanced = new THREE.InstancedMesh(barrelGeom, barrelMat, this.barrelCapacity);
      this.barrelInstanced.name = 'cable_plug_barrels_instanced';
      this.barrelInstanced.frustumCulled = false;
      this.group.add(this.barrelInstanced);
    } else {
      if (this.barrelInstanced.geometry !== barrelGeom) this.barrelInstanced.geometry = barrelGeom;
      if (this.barrelInstanced.material !== barrelMat) this.barrelInstanced.material = barrelMat;
    }

    let idx = 0;
    for (const [id, item] of this.items.entries()) {
      if (id === this.suppressedCableId) continue;
      this.tmpPlugMat.compose(item.plugA.position, item.plugA.quaternion, this.tmpUnitScale);
      this.barrelInstanced.setMatrixAt(idx++, this.tmpPlugMat);
      this.tmpPlugMat.compose(item.plugB.position, item.plugB.quaternion, this.tmpUnitScale);
      this.barrelInstanced.setMatrixAt(idx++, this.tmpPlugMat);
    }
    this.barrelInstanced.count = idx;
    this.barrelInstanced.visible = idx > 0;
    this.barrelInstanced.instanceMatrix.needsUpdate = true;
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

  private getPlugPartsForSkin(skinId: StageSkinTokens['id']): { barrelName: string; bootName: string; throatOffset: number } {
    if (skinId === 'neon_preview') {
      return { barrelName: 'neon_barrel', bootName: 'neon_boot', throatOffset: 0.033 };
    }
    if (skinId === 'pastel_ceramic') {
      return { barrelName: 'pastel_barrel', bootName: 'pastel_boot', throatOffset: 0.024 };
    }
    return { barrelName: 'dome_barrel', bootName: 'strain_boot', throatOffset: PLUG_THROAT_OFFSET_M };
  }

  setSkin(skin: StageSkinTokens, jackMap: ReadonlyMap<string, JackWorldBinding>): void {
    const prevId = this.activeSkin.id;
    const radiusChanged = Math.abs(this.activeSkin.cable.radiusM - skin.cable.radiusM) > 1e-5;
    this.activeSkin = skin;
    const isNeon = skin.id === 'neon_preview';
    const parts = this.getPlugPartsForSkin(skin.id);
    const bootGeom = this.kit.getGeometry('10_plug_dome_boot.glb', parts.bootName);

    for (const item of this.items.values()) {
      item.material.uniforms.uCoreGlow!.value = skin.cable.coreGlow;
      item.material.uniforms.uSheathTint!.value.set(skin.cable.sheathTint);
      for (const bt of item.boots) {
        bt.material = isNeon ? item.neonBootMat : item.bootMat;
        if (bootGeom && prevId !== skin.id) bt.geometry = bootGeom;
      }
      this.applyVisibilityToItem(item);
    }
    if (this.ghostMesh) {
      const gm = this.ghostMesh.material as THREE.ShaderMaterial;
      gm.uniforms.uCoreGlow!.value = skin.cable.coreGlow;
      gm.uniforms.uSheathTint!.value.set(skin.cable.sheathTint);
    }
    if (radiusChanged || prevId !== skin.id) {
      this.refreshTransforms(jackMap);
    } else {
      this.syncBarrelInstances();
    }
  }

  private applyVisibilityToItem(item: RenderedCable): void {
    item.group.visible = item.cable.id !== this.suppressedCableId;
    const bootGlow = 0.04 + 0.42 * item.activity;
    if (this.visibilityMode === 'plugs_only') {
      item.tubeMesh.visible = false;
      item.bootMat.emissiveIntensity = Math.max(0.22, bootGlow * 1.3);
    } else if (this.visibilityMode === 'ghost') {
      item.tubeMesh.visible = true;
      item.material.uniforms.uOpacity!.value = 0.14;
      if (!item.material.transparent) {
        item.material.transparent = true;
        item.material.depthWrite = false;
        item.material.needsUpdate = true;
      }
      item.bootMat.emissiveIntensity = Math.max(0.14, bootGlow);
    } else {
      item.tubeMesh.visible = true;
      const op = this.activeSkin.cable.sheathOpacity;
      item.material.uniforms.uOpacity!.value = op;
      const wantTrans = op < 0.99;
      if (item.material.transparent !== wantTrans) {
        item.material.transparent = wantTrans;
        item.material.depthWrite = !wantTrans;
        item.material.needsUpdate = true;
      }
      item.bootMat.emissiveIntensity = bootGlow;
    }
  }

  private orientPlugToJack(
    plugGroup: THREE.Group,
    pos: THREE.Vector3,
    normal: THREE.Vector3,
    outThroat: THREE.Vector3
  ): THREE.Vector3 {
    this.tmpUnitN.copy(normal).normalize();
    plugGroup.position.copy(pos);
    this.qAlign.setFromUnitVectors(this.zAxis, this.tmpUnitN);
    plugGroup.quaternion.copy(this.qAlign);
    const { throatOffset } = this.getPlugPartsForSkin(this.activeSkin.id);
    return outThroat.copy(pos).addScaledVector(this.tmpUnitN, throatOffset);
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
        item.neonBootMat.dispose();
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
        const neonBootMat = createPreviewSolidMaterial({
          baseColor: cable.color,
          metalness: 0.28,
          roughness: 0.42,
          emissive: cable.color,
          neonGlow: 0.06
        });

        const isNeon = this.activeSkin.id === 'neon_preview';
        const activeBootMat: THREE.Material = isNeon ? neonBootMat : bootMat;
        const parts = this.getPlugPartsForSkin(this.activeSkin.id);
        const makePlug = (end: 'from' | 'to', jKey: string): { plug: THREE.Group; boot: THREE.Mesh; hits: THREE.Object3D[] } => {
          const plug = new THREE.Group();
          const boot = this.kit.createMesh('10_plug_dome_boot.glb', parts.bootName, activeBootMat);
          const hitPad = new THREE.Mesh(this.sharedPlugHitGeom, this.sharedPlugHitMat);
          hitPad.layers.set(HIT_PROXY_LAYER);
          hitPad.position.z = 0.014;
          const meta: PlugHitInfo = { cableId: cable.id, end, jackKey: jKey };
          boot.userData = { plugInfo: meta, cableId: cable.id };
          hitPad.userData = { plugInfo: meta, cableId: cable.id };
          plug.add(boot, hitPad);
          return { plug, boot, hits: [hitPad, boot] };
        };

        const pA = makePlug('from', fromKey);
        const pB = makePlug('to', toKey);

        const throat0 = this.orientPlugToJack(pA.plug, this.tmpP0, this.tmpN0, this.tmpThroat0);
        const throat1 = this.orientPlugToJack(pB.plug, this.tmpP1, this.tmpN1, this.tmpThroat1);

        const sag = 0.032 + Math.min(0.14, throat0.distanceTo(throat1) * 0.18);
        const geom = buildSweptTubeGeometry(throat0, this.tmpN0, throat1, this.tmpN1, sag, this.activeSkin.cable.radiusM);
        const mat = createContainedCoreCableMaterial(
          cable.color,
          this.activeSkin.cable.sheathOpacity,
          this.activeSkin.cable.coreGlow,
          this.activeSkin.cable.sheathTint,
          0.80,
          0.0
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
          boots: [pA.boot, pB.boot],
          plugHits: [...pA.hits, ...pB.hits],
          tubeMesh,
          material: mat,
          bootMat,
          neonBootMat,
          activity: 0.0,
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
        const nc = new THREE.Color(cable.color);
        existing.neonBootMat.uniforms.uBaseColor!.value.set(nc.r, nc.g, nc.b);
        existing.neonBootMat.uniforms.uEmissive!.value.set(nc.r, nc.g, nc.b);
        for (let i = 0; i < existing.plugHits.length; i++) {
          const end: 'from' | 'to' = i < 2 ? 'from' : 'to';
          existing.plugHits[i]!.userData = {
            plugInfo: { cableId: cable.id, end, jackKey: end === 'from' ? fromKey : toKey } satisfies PlugHitInfo,
            cableId: cable.id
          };
        }
        this.applyVisibilityToItem(existing);
        if (forceRebuild) {
          const throat0 = this.orientPlugToJack(existing.plugA, this.tmpP0, this.tmpN0, this.tmpThroat0);
          const throat1 = this.orientPlugToJack(existing.plugB, this.tmpP1, this.tmpN1, this.tmpThroat1);
          const sag = 0.032 + Math.min(0.14, throat0.distanceTo(throat1) * 0.18);
          updateSweptTubeGeometryInPlace(existing.tubeMesh.geometry, throat0, this.tmpN0, throat1, this.tmpN1, sag, this.activeSkin.cable.radiusM);
        }
      }
    }
    this.rebuildPlugHitList();
    this.syncBarrelInstances();
  }

  refreshTransforms(jackMap: ReadonlyMap<string, JackWorldBinding>): void {
    for (const item of this.items.values()) {
      const srcJack = jackMap.get(item.fromKey);
      const dstJack = jackMap.get(item.toKey);
      if (!srcJack || !dstJack) continue;
      srcJack.getWorldTransform(this.tmpP0, this.tmpN0);
      dstJack.getWorldTransform(this.tmpP1, this.tmpN1);
      const throat0 = this.orientPlugToJack(item.plugA, this.tmpP0, this.tmpN0, this.tmpThroat0);
      const throat1 = this.orientPlugToJack(item.plugB, this.tmpP1, this.tmpN1, this.tmpThroat1);
      const sag = 0.032 + Math.min(0.14, throat0.distanceTo(throat1) * 0.18);
      updateSweptTubeGeometryInPlace(item.tubeMesh.geometry, throat0, this.tmpN0, throat1, this.tmpN1, sag, this.activeSkin.cable.radiusM);
    }
    this.syncBarrelInstances();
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
    this.tmpGhostNStart.copy(startNorm).normalize();
    if (endNorm) {
      this.tmpGhostNEnd.copy(endNorm).normalize();
    } else {
      this.tmpGhostNEnd.copy(this.tmpGhostNStart);
    }
    this.tmpGhostPStart.copy(startPos).addScaledVector(this.tmpGhostNStart, 0.014);
    const radius = this.activeSkin.cable.radiusM;

    if (!this.ghostMesh) {
      const geom = buildSweptTubeGeometry(this.tmpGhostPStart, this.tmpGhostNStart, endPos, this.tmpGhostNEnd, 0.035, radius, 24, 10);
      const mat = createContainedCoreCableMaterial(
        colorHex,
        0.92,
        this.activeSkin.cable.coreGlow,
        this.activeSkin.cable.sheathTint,
        0.80,
        0.85
      );
      this.ghostMesh = new THREE.Mesh(geom, mat);
      this.ghostMesh.frustumCulled = false;
      this.group.add(this.ghostMesh);
    } else {
      updateSweptTubeGeometryInPlace(
        this.ghostMesh.geometry,
        this.tmpGhostPStart,
        this.tmpGhostNStart,
        endPos,
        this.tmpGhostNEnd,
        0.035,
        radius,
        24,
        10
      );
      (this.ghostMesh.material as THREE.ShaderMaterial).uniforms.uColor!.value.set(colorHex);
      this.ghostMesh.visible = true;
    }
  }

  clearActivity(): void {
    for (const item of this.items.values()) {
      item.activity = 0.0;
      item.material.uniforms.uSignal!.value = 0.0;
      item.material.uniforms.uActivity!.value = 0.0;
      item.neonBootMat.uniforms.uNeonGlow!.value = 0.02;
      if (this.visibilityMode === 'solid') {
        item.bootMat.emissiveIntensity = 0.04;
      }
    }
  }

  updateTelemetry(timeSec: number, portVoltages: Float32Array, jackMap: ReadonlyMap<string, JackWorldBinding>): void {
    for (const item of this.items.values()) {
      item.material.uniforms.uTime!.value = timeSec;
      const jack = jackMap.get(item.fromKey);
      const rawV = jack ? (portVoltages[jack.nodeIndex * 8 + jack.portIndex] ?? 0) : 0;
      const absV = Math.abs(rawV);
      const instantAct = absV <= 0.015 ? 0.0 : Math.min(1.0, (absV - 0.015) / 0.22);
      // Fast attack on current onset, smooth ~0.25s release to dimmed idle state when silent/stopped
      const nextAct = instantAct > item.activity
        ? item.activity + (instantAct - item.activity) * 0.65
        : item.activity * 0.84;
      item.activity = nextAct < 0.008 ? 0.0 : nextAct;
      item.material.uniforms.uSignal!.value = rawV / 5.0;
      item.material.uniforms.uActivity!.value = item.activity;
      item.neonBootMat.uniforms.uNeonGlow!.value = 0.02 + 0.34 * item.activity;
      if (this.visibilityMode === 'solid') {
        item.bootMat.emissiveIntensity = 0.04 + 0.42 * item.activity;
      }
    }
    if (this.ghostMesh && this.ghostMesh.visible) {
      (this.ghostMesh.material as THREE.ShaderMaterial).uniforms.uTime!.value = timeSec;
    }
  }
}
