import * as THREE from 'three';

export const CONTAINED_CABLE_VS = /* glsl */ `
  attribute vec3 aTangent;
  varying vec2 vUv;
  varying vec3 vNormalW;
  varying vec3 vTangentW;
  varying vec3 vWorldPos;

  void main() {
    vUv = uv;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vNormalW = normalize(mat3(modelMatrix) * normal);
    vTangentW = normalize(mat3(modelMatrix) * aTangent);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

export const CONTAINED_CABLE_FS = /* glsl */ `
  uniform vec3 uColor;
  uniform vec3 uSheathTint;
  uniform float uSignal;
  uniform float uTime;
  uniform float uOpacity;
  uniform float uCoreGlow;
  uniform float uRippleAmp;
  varying vec2 vUv;
  varying vec3 vNormalW;
  varying vec3 vTangentW;
  varying vec3 vWorldPos;

  void main() {
    vec3 N = normalize(vNormalW);
    vec3 T = normalize(vTangentW);
    vec3 V = normalize(cameraPosition - vWorldPos);
    vec3 B = cross(V, T);
    float bLen = length(B);
    B = bLen > 0.0001 ? B / bLen : vec3(0.0, 1.0, 0.0);

    float signedR = clamp(dot(N, B), -1.0, 1.0);
    float absR = abs(signedR);

    float endFade = smoothstep(0.010, 0.055, vUv.x) * smoothstep(0.990, 0.945, vUv.x);
    float coreMask = smoothstep(0.64, 0.46, absR) * endFade;

    float amp = clamp(uRippleAmp * (0.45 + 0.75 * abs(uSignal)), 0.12, 1.0);
    float w1 = sin(vUv.x * 28.0 - uTime * 8.2) * 0.28;
    float w2 = sin(vUv.x * 57.0 - uTime * 13.5) * 0.12;
    float waveCenter = clamp((w1 + w2) * amp, -0.34, 0.34);
    float waveDist = abs(signedR - waveCenter);
    float filament = exp(-waveDist * 19.0) * coreMask;
    float coreGlow = smoothstep(0.58, 0.05, absR) * (0.24 + 0.34 * amp) * coreMask;

    float rim = pow(absR, 3.0);
    vec3 L = normalize(vec3(0.35, 0.9, 0.55));
    float spec = pow(max(dot(N, normalize(L + V)), 0.0), 38.0);
    vec3 sheathCol = uSheathTint + uColor * 0.08 * rim + vec3(0.75, 0.84, 0.95) * spec * 0.58;

    float glowScale = 0.5 + 1.15 * uCoreGlow;
    vec3 innerCol = uColor * (coreGlow + filament * 1.45) * glowScale + vec3(0.92, 0.98, 1.0) * filament * 0.60 * uCoreGlow;

    vec3 finalCol = mix(sheathCol, sheathCol * 0.45 + innerCol, coreMask);
    finalCol += vec3(0.45, 0.54, 0.66) * rim * 0.24 + vec3(0.82) * spec * 0.32;

    float alpha = clamp(mix(uOpacity, 0.96, rim * 0.72) + coreMask * 0.35, 0.12, 1.0);
    if (uOpacity >= 0.99) alpha = 1.0;
    gl_FragColor = vec4(finalCol, alpha);
  }
`;

export function createContainedCoreCableMaterial(
  hexColor: string,
  opacity = 1.0,
  coreGlow = 1.0,
  sheathTint = '#161A22',
  rippleAmp = 0.80
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: CONTAINED_CABLE_VS,
    fragmentShader: CONTAINED_CABLE_FS,
    uniforms: {
      uColor: { value: new THREE.Color(hexColor) },
      uSheathTint: { value: new THREE.Color(sheathTint) },
      uSignal: { value: 0.35 },
      uTime: { value: 0.0 },
      uOpacity: { value: opacity },
      uCoreGlow: { value: coreGlow },
      uRippleAmp: { value: rippleAmp }
    },
    transparent: opacity < 0.99,
    depthWrite: opacity >= 0.99
  });
}

export const LED_CAP_VS = /* glsl */ `
  varying vec3 vLocal;
  varying vec3 vNormalW;
  varying vec3 vViewDir;

  void main() {
    vLocal = position;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vNormalW = normalize(mat3(modelMatrix) * normal);
    vViewDir = normalize(cameraPosition - wp.xyz);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

export const LED_CAP_FS = /* glsl */ `
  uniform vec3 uColor;
  uniform float uLit;
  varying vec3 vLocal;
  varying vec3 vNormalW;
  varying vec3 vViewDir;

  void main() {
    if (uLit < 0.15) {
      float ndl = max(dot(normalize(vNormalW), normalize(vec3(0.2, 0.85, 0.45))), 0.0);
      vec3 offCol = vec3(0.10, 0.115, 0.14) * (0.68 + 0.42 * ndl);
      gl_FragColor = vec4(offCol, 1.0);
      return;
    }

    float d = length(vLocal.xy) / 0.0085;
    float hotCenter = exp(-d * d * 1.45);
    float rim = pow(1.0 - max(dot(normalize(vNormalW), normalize(vViewDir)), 0.0), 2.0);
    float gain = mix(0.85, 1.55, clamp(uLit, 0.0, 1.0));
    vec3 hdr = uColor * (gain + 0.30 * rim) + vec3(1.0, 0.99, 0.97) * hotCenter * (0.55 * uLit);
    hdr = hdr / (hdr * 0.48 + vec3(0.52));
    gl_FragColor = vec4(clamp(pow(hdr, vec3(0.55)), 0.0, 1.0), 1.0);
  }
`;

export function createLedCapMaterial(hexColor: string, lit: boolean | number): THREE.ShaderMaterial {
  const litVal = typeof lit === 'number' ? lit : (lit ? 1.0 : 0.0);
  return new THREE.ShaderMaterial({
    vertexShader: LED_CAP_VS,
    fragmentShader: LED_CAP_FS,
    uniforms: {
      uColor: { value: new THREE.Color(hexColor) },
      uLit: { value: litVal }
    }
  });
}

export const LED_HALO_VS = /* glsl */ `
  varying vec2 vXY;
  void main() {
    vXY = position.xy;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

export const LED_HALO_FS = /* glsl */ `
  uniform vec3 uColor;
  uniform float uLit;
  varying vec2 vXY;

  void main() {
    if (uLit < 0.15) discard;
    float r = length(vXY) / 0.024;
    float halo = (exp(-r * r * 3.4) * 0.68 + smoothstep(0.50, 0.24, r) * 0.25) * uLit;
    gl_FragColor = vec4(uColor * halo, clamp(halo, 0.0, 1.0));
  }
`;

export function createLedHaloMaterial(hexColor: string, lit: boolean | number): THREE.ShaderMaterial {
  const litVal = typeof lit === 'number' ? lit : (lit ? 1.0 : 0.0);
  return new THREE.ShaderMaterial({
    vertexShader: LED_HALO_VS,
    fragmentShader: LED_HALO_FS,
    uniforms: {
      uColor: { value: new THREE.Color(hexColor) },
      uLit: { value: litVal }
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending
  });
}

export const FERROFLUID_VS = /* glsl */ `
  uniform float uTime;
  uniform float uActivity;
  varying vec3 vNormalW;
  varying vec3 vViewDir;
  varying float vDisp;

  float ferroField(vec3 p, float t) {
    float f1 = sin(p.x * 58.0 + t * 3.1) * cos(p.y * 58.0 - t * 2.4) * sin(p.z * 58.0 + t * 1.9);
    float f2 = sin(p.x * 92.0 - t * 4.5 + p.z * 40.0) * cos(p.y * 84.0 + t * 3.6);
    return (f1 * 0.68 + f2 * 0.32);
  }

  void main() {
    float field = ferroField(position, uTime);
    float disp = (0.004 + 0.015 * uActivity) * pow(max(field * 0.5 + 0.5, 0.0), 1.7);
    vec3 displaced = position + normal * disp;

    float eps = 0.0025;
    vec3 t1 = normalize(abs(normal.x) < 0.9 ? cross(normal, vec3(1.0, 0.0, 0.0)) : cross(normal, vec3(0.0, 1.0, 0.0)));
    vec3 t2 = normalize(cross(normal, t1));
    float d1 = (0.004 + 0.015 * uActivity) * pow(max(ferroField(position + t1 * eps, uTime) * 0.5 + 0.5, 0.0), 1.7);
    float d2 = (0.004 + 0.015 * uActivity) * pow(max(ferroField(position + t2 * eps, uTime) * 0.5 + 0.5, 0.0), 1.7);
    vec3 perturbed = normalize(normal - t1 * ((d1 - disp) / eps) - t2 * ((d2 - disp) / eps));

    vec4 wp = modelMatrix * vec4(displaced, 1.0);
    vNormalW = normalize(mat3(modelMatrix) * perturbed);
    vViewDir = normalize(cameraPosition - wp.xyz);
    vDisp = clamp(disp / 0.017, 0.0, 1.0);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

export const FERROFLUID_FS = /* glsl */ `
  uniform vec3 uColorA;
  uniform vec3 uColorB;
  varying vec3 vNormalW;
  varying vec3 vViewDir;
  varying float vDisp;

  void main() {
    vec3 N = normalize(vNormalW);
    vec3 V = normalize(vViewDir);
    vec3 R = reflect(-V, N);
    float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.2);

    float topLight = smoothstep(0.35, 0.92, R.y) * smoothstep(0.7, 0.1, abs(R.x));
    vec3 chrome = vec3(0.05, 0.06, 0.09)
                + vec3(0.85, 0.95, 1.05) * topLight * 1.15
                + uColorA * smoothstep(0.3, 0.9, -R.x) * 0.75
                + uColorB * smoothstep(0.3, 0.9,  R.x) * 0.75;

    float valley = 1.0 - smoothstep(0.08, 0.52, vDisp);
    vec3 plasma = mix(uColorA, uColorB, fresnel) * valley * 1.45;
    vec3 col = chrome * (0.55 + 0.65 * fresnel) + plasma;
    gl_FragColor = vec4(col, 1.0);
  }
`;

export function createFerrofluidMaterial(colorA = '#38E8DF', colorB = '#FF4757'): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: FERROFLUID_VS,
    fragmentShader: FERROFLUID_FS,
    uniforms: {
      uTime: { value: 0 },
      uActivity: { value: 0.35 },
      uColorA: { value: new THREE.Color(colorA) },
      uColorB: { value: new THREE.Color(colorB) }
    }
  });
}

export function createNeonFloorGridMaterial(
  colorA = '#00D9FF',
  colorB = '#FF1E8C',
  glow = 0.85
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: /* glsl */ `
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColorA;
      uniform vec3 uColorB;
      uniform float uGlow;
      varying vec3 vWorldPos;
      void main() {
        vec2 coord = vWorldPos.xz * 3.0;
        vec2 grid = abs(fract(coord - 0.5) - 0.5) / max(fwidth(coord), vec2(0.001));
        float line = 1.0 - min(min(grid.x, grid.y), 1.0);
        float dist = length(vWorldPos.xz);
        float fade = exp(-dist * 0.42);
        vec3 neonGrid = mix(uColorA, uColorB, smoothstep(-1.4, 1.4, vWorldPos.x));
        vec3 col = neonGrid * line * 0.42 * fade * uGlow;
        gl_FragColor = vec4(col, clamp(line * fade * 0.85, 0.0, 1.0));
      }
    `,
    uniforms: {
      uColorA: { value: new THREE.Color(colorA) },
      uColorB: { value: new THREE.Color(colorB) },
      uGlow: { value: glow }
    },
    transparent: true,
    depthWrite: false
  });
}
