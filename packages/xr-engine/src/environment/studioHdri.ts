import * as THREE from 'three';
import { STUDIO_PALETTE_5 } from '@modularxr/scene-schema';

export function installStudioSoftboxEnvironment(renderer: THREE.WebGLRenderer, scene: THREE.Scene): THREE.Texture {
  const width = 128;
  const height = 64;
  const data = new Float32Array(width * height * 4);

  for (let y = 0; y < height; y++) {
    const v = y / (height - 1);
    const theta = (1 - v) * Math.PI; // 0=top (+Y), PI=bottom
    const dirY = Math.cos(theta);
    const sinT = Math.sin(theta);

    for (let x = 0; x < width; x++) {
      const u = x / width;
      const phi = u * Math.PI * 2;
      const dirX = sinT * Math.cos(phi);
      const dirZ = sinT * Math.sin(phi);

      // Neutral 5600K studio ambient gradient without saturated color casts
      const horizon = Math.max(0, Math.min(1, (dirY + 0.3) / 0.65));
      let r = 0.035 + 0.11 * horizon;
      let g = 0.038 + 0.118 * horizon;
      let b = 0.044 + 0.132 * horizon;

      // Overhead 5600K studio softbox diffuser (+Y zenith)
      const topStrip =
        Math.max(0, Math.min(1, (dirY - 0.48) / 0.36)) *
        Math.max(0, 1 - Math.abs(dirX) * 1.15);
      r += topStrip * 2.45;
      g += topStrip * 2.50;
      b += topStrip * 2.58;

      // Neutral silver bounce cards left/right & front key fill
      const sideBounce =
        Math.max(0, Math.abs(dirX) - 0.52) *
        Math.max(0, 1 - Math.abs(dirY - 0.18) * 1.6);
      const frontBounce =
        Math.max(0, dirZ - 0.55) *
        Math.max(0, 1 - Math.abs(dirY - 0.25) * 1.8);

      const bounce = sideBounce * 0.72 + frontBounce * 0.65;
      r += bounce * 1.02;
      g += bounce * 1.04;
      b += bounce * 1.08;

      const idx = (y * width + x) * 4;
      data[idx] = r;
      data[idx + 1] = g;
      data[idx + 2] = b;
      data[idx + 3] = 1.0;
    }
  }

  const equirect = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.FloatType);
  equirect.mapping = THREE.EquirectangularReflectionMapping;
  equirect.needsUpdate = true;

  const pmrem = new THREE.PMREMGenerator(renderer);
  const envRt = pmrem.fromEquirectangular(equirect);
  scene.environment = envRt.texture;
  scene.environmentIntensity = 0.95;
  equirect.dispose();
  pmrem.dispose();

  return envRt.texture;
}

export function createZeroGSpaceDustMotes(count = 120): {
  points: THREE.Points;
  update: (timeSec: number) => void;
} {
  const geom = new THREE.BufferGeometry();
  const positions = new Float32Array(count * 3);
  const baseY = new Float32Array(count);
  const colors = new Float32Array(count * 3);
  const phases = new Float32Array(count);

  const tmpColor = new THREE.Color();
  for (let i = 0; i < count; i++) {
    const angle = i * 2.39996;
    const rad = 1.1 + ((i * 0.618) % 1) * 2.6;
    const x = Math.cos(angle) * rad;
    const z = Math.sin(angle) * rad - 0.35;
    const y = 0.15 + ((i * 0.37) % 2.6);
    positions[i * 3] = x;
    positions[i * 3 + 1] = y;
    positions[i * 3 + 2] = z;
    baseY[i] = y;
    phases[i] = i * 0.47;

    tmpColor.set(STUDIO_PALETTE_5[i % STUDIO_PALETTE_5.length]!.hex);
    colors[i * 3] = tmpColor.r;
    colors[i * 3 + 1] = tmpColor.g;
    colors[i * 3 + 2] = tmpColor.b;
  }

  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  const mat = new THREE.PointsMaterial({
    size: 0.010,
    vertexColors: true,
    transparent: true,
    opacity: 0.38,
    depthWrite: false
  });

  const points = new THREE.Points(geom, mat);
  points.name = 'zero_g_space_motes';

  return {
    points,
    update: (timeSec: number) => {
      const posAttr = geom.getAttribute('position') as THREE.BufferAttribute;
      for (let i = 0; i < count; i++) {
        posAttr.setY(i, baseY[i]! + Math.sin(timeSec * 0.45 + phases[i]!) * 0.045);
      }
      posAttr.needsUpdate = true;
    }
  };
}
