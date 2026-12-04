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
    phases[i] = i * 0.47;

    tmpColor.set(STUDIO_PALETTE_5[i % STUDIO_PALETTE_5.length]!.hex);
    colors[i * 3] = tmpColor.r;
    colors[i * 3 + 1] = tmpColor.g;
    colors[i * 3 + 2] = tmpColor.b;
  }

  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geom.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));

  // Pure GPU vertex animation: zero per-frame CPU loop and zero buffer upload at 120Hz
  const uTime = { value: 0 };
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTime,
      uOpacity: { value: 0.38 }
    },
    vertexShader: /* glsl */ `
      attribute float aPhase;
      attribute vec3 color;
      uniform float uTime;
      varying vec3 vColor;
      void main() {
        vColor = color;
        vec3 p = position;
        p.y += sin(uTime * 0.45 + aPhase) * 0.045;
        vec4 mvPos = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mvPos;
        gl_PointSize = clamp(12.0 / max(-mvPos.z, 0.25), 1.5, 6.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uOpacity;
      varying vec3 vColor;
      void main() {
        vec2 d = gl_PointCoord - vec2(0.5);
        if (dot(d, d) > 0.25) discard;
        gl_FragColor = vec4(vColor, uOpacity);
      }
    `,
    transparent: true,
    depthWrite: false
  });

  const points = new THREE.Points(geom, mat);
  points.name = 'zero_g_space_motes';

  return {
    points,
    update: (timeSec: number) => {
      uTime.value = timeSec;
    }
  };
}
