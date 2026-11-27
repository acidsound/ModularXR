import * as THREE from 'three';

export const CONTAINED_CABLE_VS = /* glsl */ `
  varying float vRadial;
  varying float vU;
  varying vec3 vNormalW;
  varying vec3 vViewDir;

  void main() {
    vU = uv.x;
    vRadial = sin(uv.y * 6.2831853);
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vNormalW = normalize(mat3(modelMatrix) * normal);
    vViewDir = normalize(cameraPosition - wp.xyz);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

export const CONTAINED_CABLE_FS = /* glsl */ `
  uniform vec3 uColor;
  uniform float uSignal;
  uniform float uTime;
  uniform float uOpacity;
  varying float vRadial;
  varying float vU;
  varying vec3 vNormalW;
  varying vec3 vViewDir;

  void main() {
    vec3 n = normalize(vNormalW);
    vec3 v = normalize(vViewDir);
    float ndv = clamp(abs(dot(n, v)), 0.0, 1.0);
    float ndl = max(dot(n, normalize(vec3(0.3, 0.85, 0.45))), 0.0);

    float pulse = 0.5 + 0.5 * sin(vU * 26.0 - uTime * 8.0);
    float act = clamp(abs(uSignal), 0.08, 1.2);
    float coreMask = smoothstep(0.55, 0.86, ndv);
    float centerFilament = smoothstep(0.84, 0.98, ndv);

    vec3 jacket = vec3(0.085, 0.095, 0.115) * (0.55 + 0.65 * ndl) + uColor * 0.14;
    vec3 spec = vec3(0.22, 0.25, 0.30) * pow(max(dot(reflect(-normalize(vec3(0.2, 0.8, 0.5)), n), v), 0.0), 18.0);
    vec3 trace = uColor * (0.45 + 0.85 * act * (0.65 + 0.35 * pulse)) + vec3(0.95) * centerFilament * 0.32 * act;

    vec3 finalCol = mix(jacket + spec, trace, coreMask * 0.72);
    gl_FragColor = vec4(finalCol, uOpacity);
  }
`;

export function createContainedCoreCableMaterial(hexColor: string, opacity = 1.0): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: CONTAINED_CABLE_VS,
    fragmentShader: CONTAINED_CABLE_FS,
    uniforms: {
      uColor: { value: new THREE.Color(hexColor) },
      uSignal: { value: 0.35 },
      uTime: { value: 0.0 },
      uOpacity: { value: opacity }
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

  void main() {
    float n1 = sin(position.x * 82.0 + uTime * 3.1) * cos(position.y * 74.0 - uTime * 2.4);
    float n2 = sin(position.z * 96.0 + uTime * 4.2);
    float spike = max(0.0, (n1 + n2) * 0.5);
    float d = (0.002 + uActivity * 0.011) * pow(spike, 1.8);
    vDisp = clamp(d * 90.0, 0.0, 1.0);
    vec3 displaced = position + normal * d;
    vec4 wp = modelMatrix * vec4(displaced, 1.0);
    vNormalW = normalize(mat3(modelMatrix) * normal);
    vViewDir = normalize(cameraPosition - wp.xyz);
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
    float ndv = max(dot(normalize(vNormalW), normalize(vViewDir)), 0.0);
    float fresnel = pow(1.0 - ndv, 2.5);
    vec3 chrome = vec3(0.09, 0.11, 0.14) + vec3(0.85, 0.88, 0.92) * pow(ndv, 5.0);
    vec3 glow = mix(uColorA, uColorB, fresnel) * (0.40 + vDisp * 0.95);
    gl_FragColor = vec4(chrome + glow * fresnel + glow * vDisp * 0.45, 1.0);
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
