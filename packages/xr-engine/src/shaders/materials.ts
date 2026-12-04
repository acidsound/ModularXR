import * as THREE from 'three';

export const PREVIEW_SOLID_VS = /* glsl */ `
  varying vec3 vWorldPos;
  varying vec3 vNormalW;
  varying vec3 vLocalPos;
  varying vec2 vUv;
  #ifdef USE_INSTANCING_COLOR
    varying vec3 vInstColor;
  #endif

  void main() {
    #ifdef USE_INSTANCING
      mat4 instModel = modelMatrix * instanceMatrix;
    #else
      mat4 instModel = modelMatrix;
    #endif
    #ifdef USE_INSTANCING_COLOR
      vInstColor = instanceColor;
    #endif
    vec4 wp = instModel * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vNormalW = normalize(mat3(instModel) * normal);
    vLocalPos = position;
    vUv = uv;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

export const PREVIEW_SOLID_FS = /* glsl */ `
  uniform vec3 uBaseColor;
  uniform float uMetalness;
  uniform float uRoughness;
  uniform float uBrushed;
  uniform float uKnurl;
  uniform vec3 uEmissive;
  uniform float uNeonGlow;
  varying vec3 vWorldPos;
  varying vec3 vNormalW;
  varying vec3 vLocalPos;
  varying vec2 vUv;
  #ifdef USE_INSTANCING_COLOR
    varying vec3 vInstColor;
  #endif

  vec3 sampleStudioIBL(vec3 R, float rough) {
    float horizon = smoothstep(-0.25, 0.25, R.y);
    vec3 sky = mix(vec3(0.03, 0.035, 0.05), vec3(0.11, 0.14, 0.19), horizon);

    float topSoftbox = smoothstep(0.45 - rough * 0.25, 0.88, R.y)
                     * (1.0 - smoothstep(0.12, 0.65, abs(R.x)));
    float stripY = smoothstep(-0.25, 0.55, R.y) * (1.0 - smoothstep(0.35, 0.85, R.y));
    float leftStrip  = smoothstep(0.42, 0.82, -R.x) * stripY;
    float rightStrip = smoothstep(0.42, 0.82,  R.x) * stripY;

    vec3 env = sky;
    env += vec3(1.15, 1.22, 1.32) * topSoftbox * mix(1.35, 0.35, rough);
    env += vec3(0.0, 0.90, 1.15) * leftStrip * mix(0.85, 0.28, rough);
    env += vec3(1.10, 0.18, 0.62) * rightStrip * mix(0.80, 0.25, rough);
    return env;
  }

  vec3 calcNeonPoint(vec3 Lpos, vec3 Lcol, vec3 N, vec3 V, vec3 diffCol, vec3 specTint, float specExp, float specGain) {
    vec3 d = Lpos - vWorldPos;
    float distSq = dot(d, d);
    float dist = sqrt(max(distSq, 1e-6));
    vec3 L = d / dist;
    float atten = 1.0 / (1.0 + 1.3 * dist + 1.6 * distSq);
    vec3 H = normalize(L + V);
    float ndl = max(dot(N, L), 0.0);
    float ndh = max(dot(N, H), 0.0);
    float spec = pow(ndh, specExp) * specGain;
    return (diffCol * ndl + specTint * spec) * Lcol * atten;
  }

  void main() {
    vec3 N = normalize(vNormalW);
    vec3 V = normalize(cameraPosition - vWorldPos);
    #ifdef USE_INSTANCING_COLOR
      vec3 albedo = uBaseColor * vInstColor;
      vec3 emissive = uEmissive * vInstColor;
    #else
      vec3 albedo = uBaseColor;
      vec3 emissive = uEmissive;
    #endif
    float rough = uRoughness;

    if (uBrushed > 0.5) {
      float streak = sin(vLocalPos.y * 620.0 + sin(vLocalPos.x * 38.0) * 1.2) * 0.5 + 0.5;
      albedo *= mix(0.91, 1.07, streak);
      rough = clamp(rough + (streak - 0.5) * 0.14, 0.14, 0.85);
      N = normalize(N + vec3(0.0, (streak - 0.5) * 0.035, 0.0));
    }

    if (uKnurl > 0.5 && abs(N.z) < 0.75) {
      float ang = atan(vLocalPos.y, vLocalPos.x);
      float kn = sin(ang * 44.0) * 0.5 + 0.5;
      albedo *= mix(0.80, 1.15, kn);
      rough = clamp(rough + 0.18 * (1.0 - kn), 0.25, 0.85);
    }

    vec3 F0 = mix(vec3(0.04), albedo, uMetalness);
    float omv = 1.0 - max(dot(N, V), 0.0);
    float omv2 = omv * omv;
    vec3 F = F0 + (1.0 - F0) * (omv2 * omv2 * omv);

    vec3 R = reflect(-V, N);
    vec3 ibl = sampleStudioIBL(R, rough);

    vec3 diffCol = albedo * (1.0 - uMetalness * 0.82);
    vec3 specTint = mix(vec3(1.0), albedo, uMetalness);
    float specExp = mix(140.0, 14.0, rough);
    float specGain = mix(0.25, 1.45, uMetalness);

    vec3 col = albedo * (1.0 - uMetalness) * 0.22 + ibl * F * mix(1.0, 0.45, rough);
    col += calcNeonPoint(vec3(-0.38, 1.65, -0.05), vec3(0.0, 0.94, 1.0) * (1.1 + uNeonGlow * 1.8), N, V, diffCol, specTint, specExp, specGain);
    col += calcNeonPoint(vec3( 0.48, 1.58, -0.10), vec3(1.0, 0.12, 0.54) * (1.0 + uNeonGlow * 1.7), N, V, diffCol, specTint, specExp, specGain);
    col += calcNeonPoint(vec3(-0.15, 1.32,  0.22), vec3(0.0, 1.0, 0.52) * (0.7 + uNeonGlow * 1.2), N, V, diffCol, specTint, specExp, specGain);
    col += emissive * (0.42 + 1.35 * uNeonGlow);

    col = col / (col + vec3(0.75));
    col = sqrt(max(col, vec3(0.0)));
    gl_FragColor = vec4(col, 1.0);
  }
`;

export function createContactAoMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        #ifdef USE_INSTANCING
          vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
        #else
          vec4 wp = modelMatrix * vec4(position, 1.0);
        #endif
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        float rad = length(vUv - vec2(0.5)) * 2.0;
        float ao = (1.0 - smoothstep(0.44, 0.96, rad)) * 0.68;
        gl_FragColor = vec4(vec3(0.01, 0.012, 0.016), ao);
      }
    `,
    transparent: true,
    depthWrite: false,
    toneMapped: false
  });
}

export function createPreviewSolidMaterial(opts: {
  baseColor: [number, number, number] | string;
  metalness: number;
  roughness: number;
  brushed?: boolean;
  knurl?: boolean;
  contactAO?: boolean;
  emissive?: [number, number, number] | string;
  neonGlow?: number;
}): THREE.ShaderMaterial {
  if (opts.contactAO) {
    return createContactAoMaterial();
  }
  const baseCol = Array.isArray(opts.baseColor)
    ? new THREE.Vector3(opts.baseColor[0], opts.baseColor[1], opts.baseColor[2])
    : (() => {
        const c = new THREE.Color(opts.baseColor);
        return new THREE.Vector3(c.r, c.g, c.b);
      })();
  const emCol = !opts.emissive
    ? new THREE.Vector3(0, 0, 0)
    : Array.isArray(opts.emissive)
      ? new THREE.Vector3(opts.emissive[0], opts.emissive[1], opts.emissive[2])
      : (() => {
          const c = new THREE.Color(opts.emissive);
          return new THREE.Vector3(c.r, c.g, c.b);
        })();
  return new THREE.ShaderMaterial({
    vertexShader: PREVIEW_SOLID_VS,
    fragmentShader: PREVIEW_SOLID_FS,
    uniforms: {
      uBaseColor: { value: baseCol },
      uMetalness: { value: opts.metalness },
      uRoughness: { value: opts.roughness },
      uBrushed: { value: opts.brushed ? 1.0 : 0.0 },
      uKnurl: { value: opts.knurl ? 1.0 : 0.0 },
      uEmissive: { value: emCol },
      uNeonGlow: { value: opts.neonGlow ?? 0.88 }
    },
    toneMapped: false
  });
}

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
  uniform float uActivity;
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

    float endFade = smoothstep(0.010, 0.055, vUv.x) * (1.0 - smoothstep(0.945, 0.990, vUv.x));
    float coreMask = (1.0 - smoothstep(0.46, 0.64, absR)) * endFade;

    float act = clamp(uActivity, 0.0, 1.0);
    float amp = clamp(uRippleAmp * (0.45 + 0.75 * abs(uSignal)), 0.12, 1.0) * act;
    float w1 = sin(vUv.x * 28.0 - uTime * 8.2) * 0.28;
    float w2 = sin(vUv.x * 57.0 - uTime * 13.5) * 0.12;
    float waveCenter = clamp((w1 + w2) * amp, -0.34, 0.34);
    float waveDist = abs(signedR - waveCenter);
    float filament = exp(-waveDist * mix(11.0, 19.0, act)) * coreMask;
    float coreGlow = (1.0 - smoothstep(0.05, 0.58, absR)) * mix(0.08, 0.24 + 0.34 * amp, act) * coreMask;

    float rim = pow(absR, 3.0);
    vec3 L = normalize(vec3(0.35, 0.9, 0.55));
    float spec = pow(max(dot(N, normalize(L + V)), 0.0), 38.0);
    vec3 sheathCol = uSheathTint * mix(0.68, 1.0, act)
                   + uColor * mix(0.03, 0.08, act) * rim
                   + vec3(0.75, 0.84, 0.95) * spec * mix(0.32, 0.60, act);

    float glowScale = (0.5 + 1.5 * uCoreGlow) * mix(0.14, 1.0, act);
    vec3 innerCol = uColor * (coreGlow + filament * mix(0.18, 1.45, act)) * glowScale
                  + vec3(0.92, 0.98, 1.0) * filament * 0.65 * uCoreGlow * act;

    vec3 finalCol = mix(sheathCol, sheathCol * mix(0.62, 0.45, act) + innerCol, coreMask);
    finalCol += vec3(0.45, 0.54, 0.66) * rim * mix(0.16, 0.26, act)
              + vec3(0.82) * spec * mix(0.18, 0.35, act);

    float alpha = clamp(mix(uOpacity * mix(0.78, 1.0, act), 0.96, rim * 0.72) + coreMask * 0.35 * act, 0.30, 0.98);
    if (uOpacity >= 0.99) alpha = 1.0;
    else if (uOpacity <= 0.2) alpha = uOpacity;
    finalCol = finalCol / (finalCol + vec3(0.8));
    finalCol = pow(finalCol, vec3(1.0 / 2.1));
    gl_FragColor = vec4(finalCol, alpha);
  }
`;

export function createContainedCoreCableMaterial(
  hexColor: string,
  opacity = 1.0,
  coreGlow = 0.88,
  sheathTint = '#171C26',
  rippleAmp = 0.80,
  initialActivity = 0.0
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: CONTAINED_CABLE_VS,
    fragmentShader: CONTAINED_CABLE_FS,
    uniforms: {
      uColor: { value: new THREE.Color(hexColor) },
      uSheathTint: { value: new THREE.Color(sheathTint) },
      uSignal: { value: 0.0 },
      uActivity: { value: initialActivity },
      uTime: { value: 0.0 },
      uOpacity: { value: opacity },
      uCoreGlow: { value: coreGlow },
      uRippleAmp: { value: rippleAmp }
    },
    transparent: opacity < 0.99,
    depthWrite: opacity >= 0.99,
    toneMapped: false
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
    float hotCenter = exp(-d * d * 1.35);
    float rim = pow(1.0 - max(dot(normalize(vNormalW), normalize(vViewDir)), 0.0), 2.0);
    float gain = mix(0.95, 1.85, clamp(uLit, 0.0, 1.0));
    vec3 hdr = uColor * (gain + 0.38 * rim) + vec3(1.0, 0.99, 0.97) * hotCenter * (0.85 * uLit);
    hdr = hdr / (hdr * 0.42 + vec3(0.48));
    gl_FragColor = vec4(clamp(pow(hdr, vec3(0.50)), 0.0, 1.0), 1.0);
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
    },
    toneMapped: false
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
    float r = length(vXY) / 0.028;
    float halo = exp(-r * r * 3.0) * 1.08 + smoothstep(0.54, 0.24, r) * 0.45;
    float intensity = halo * uLit;
    gl_FragColor = vec4(uColor * intensity, clamp(intensity, 0.0, 1.0));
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
    blending: THREE.AdditiveBlending,
    toneMapped: false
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
    col = col / (col + vec3(0.72));
    col = pow(col, vec3(1.0 / 2.1));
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
    },
    toneMapped: false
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

/** Raycast-only layer for invisible hit proxies (cameras render layer 0 only -> 0 GPU draw calls). */
export const HIT_PROXY_LAYER = 2;

export function createInstancedLedCapMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: /* glsl */ `
      attribute float aLit;
      varying vec3 vLocal;
      varying vec3 vNormalW;
      varying vec3 vViewDir;
      varying vec3 vColor;
      varying float vLit;

      void main() {
        vLocal = position;
        vLit = aLit;
        #ifdef USE_INSTANCING_COLOR
          vColor = instanceColor;
        #else
          vColor = vec3(1.0);
        #endif
        #ifdef USE_INSTANCING
          mat4 instModel = modelMatrix * instanceMatrix;
        #else
          mat4 instModel = modelMatrix;
        #endif
        vec4 wp = instModel * vec4(position, 1.0);
        vNormalW = normalize(mat3(instModel) * normal);
        vViewDir = normalize(cameraPosition - wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vLocal;
      varying vec3 vNormalW;
      varying vec3 vViewDir;
      varying vec3 vColor;
      varying float vLit;

      void main() {
        if (vLit < 0.15) {
          float ndl = max(dot(normalize(vNormalW), normalize(vec3(0.2, 0.85, 0.45))), 0.0);
          vec3 offCol = vec3(0.10, 0.115, 0.14) * (0.68 + 0.42 * ndl);
          gl_FragColor = vec4(offCol, 1.0);
          return;
        }

        float d = length(vLocal.xy) / 0.0085;
        float hotCenter = exp(-d * d * 1.35);
        float omv = 1.0 - max(dot(normalize(vNormalW), normalize(vViewDir)), 0.0);
        float rim = omv * omv;
        float gain = mix(0.95, 1.85, clamp(vLit, 0.0, 1.0));
        vec3 hdr = vColor * (gain + 0.38 * rim) + vec3(1.0, 0.99, 0.97) * hotCenter * (0.85 * vLit);
        hdr = hdr / (hdr * 0.42 + vec3(0.48));
        gl_FragColor = vec4(clamp(sqrt(max(hdr, vec3(0.0))), 0.0, 1.0), 1.0);
      }
    `,
    toneMapped: false
  });
}

export function createInstancedLedHaloMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: /* glsl */ `
      attribute float aLit;
      varying vec2 vXY;
      varying vec3 vColor;
      varying float vLit;

      void main() {
        vLit = aLit;
        #ifdef USE_INSTANCING_COLOR
          vColor = instanceColor;
        #else
          vColor = vec3(1.0);
        #endif
        if (aLit < 0.15) {
          vXY = vec2(0.0);
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          return;
        }
        vXY = position.xy;
        #ifdef USE_INSTANCING
          vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
        #else
          vec4 wp = modelMatrix * vec4(position, 1.0);
        #endif
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec2 vXY;
      varying vec3 vColor;
      varying float vLit;

      void main() {
        if (vLit < 0.15) discard;
        float r = length(vXY) / 0.028;
        float halo = exp(-r * r * 3.0) * 1.08 + smoothstep(0.54, 0.24, r) * 0.45;
        float intensity = halo * vLit;
        gl_FragColor = vec4(vColor * intensity, clamp(intensity, 0.0, 1.0));
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false
  });
}

export function createInstancedDialArcMaterial(toneMapped = true): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: /* glsl */ `
      attribute vec4 aArc;
      varying vec2 vUnitXY;
      varying vec3 vColor;
      varying vec4 vArc;

      void main() {
        vUnitXY = position.xy;
        vArc = aArc;
        #ifdef USE_INSTANCING_COLOR
          vColor = instanceColor;
        #else
          vColor = vec3(1.0);
        #endif
        #ifdef USE_INSTANCING
          vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
        #else
          vec4 wp = modelMatrix * vec4(position, 1.0);
        #endif
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec2 vUnitXY;
      varying vec3 vColor;
      varying vec4 vArc;

      void main() {
        float span = vArc.w - vArc.z;
        if (span < 0.002) discard;
        float r = length(vUnitXY);
        if (r < vArc.x || r > vArc.y) discard;
        float ang = atan(vUnitXY.y, vUnitXY.x);
        float rel = mod(ang - vArc.z + 12.5663706, 6.2831853);
        if (rel > span) discard;
        gl_FragColor = vec4(vColor, 1.0);
        #include <colorspace_fragment>
      }
    `,
    side: THREE.DoubleSide,
    toneMapped
  });
}

export function createInstancedJackHighlightMaterial(isLedCore: boolean): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: /* glsl */ `
      attribute float aIntensity;
      varying vec3 vColor;
      varying float vIntensity;

      void main() {
        vIntensity = aIntensity;
        #ifdef USE_INSTANCING_COLOR
          vColor = instanceColor;
        #else
          vColor = vec3(0.2, 0.9, 0.5);
        #endif
        #ifdef USE_INSTANCING
          vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
        #else
          vec4 wp = modelMatrix * vec4(position, 1.0);
        #endif
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: isLedCore
      ? /* glsl */ `
          varying vec3 vColor;
          varying float vIntensity;
          void main() {
            vec3 col = vec3(0.95) + vColor * vIntensity;
            col = col / (col + vec3(0.65));
            gl_FragColor = vec4(sqrt(max(col, vec3(0.0))), 1.0);
          }
        `
      : /* glsl */ `
          varying vec3 vColor;
          varying float vIntensity;
          void main() {
            vec3 col = vec3(0.08, 0.10, 0.14) + vColor * vIntensity;
            col = col / (col + vec3(0.75));
            gl_FragColor = vec4(sqrt(max(col, vec3(0.0))), 1.0);
          }
        `,
    toneMapped: false
  });
}
