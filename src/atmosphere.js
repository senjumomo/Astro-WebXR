// Physically based atmosphere and auroras.
//
// makeScatteringAtmosphere ray-marches sunlight through the air for every
// pixel: Rayleigh scattering (air molecules: blue sky, blue limb, red sunsets
// where the light has travelled far) and Mie scattering (haze: the bright glow
// around the Sun). Light reaching each sample is dimmed by the air it crossed
// on its way from the Sun, and the planet's shadow is respected, so twilight
// colours appear along the day-night line on their own.

import * as THREE from 'three';

export function makeScatteringAtmosphere(planetR, atmoR, sunUniform, { intensity = 22, mie = 1, segments = 128, steps = 16, lightSteps = 5 } = {}) {
  const T = atmoR / planetR - 1;           // thickness in planet radii
  const HR = T * 0.11, HM = T * 0.018;     // scale heights (Earth-like ratios)
  const tauR = [0.0464, 0.108, 0.265];     // Earth's zenith optical depths
  const tauM = 0.025 * mie;
  const mat = new THREE.ShaderMaterial({
    uniforms: { uSun: sunUniform, uIntensity: { value: intensity } },
    vertexShader: /* glsl */`
      varying vec3 vW; varying vec3 vC; varying float vScale;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        vW = w.xyz;
        vC = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        vScale = length(modelMatrix[0].xyz) * ${planetR.toFixed(5)};
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */`
      uniform vec3 uSun; uniform float uIntensity;
      varying vec3 vW; varying vec3 vC; varying float vScale;
      const float RA = ${(1 + T).toFixed(5)};
      const float HR = ${HR.toFixed(6)};
      const float HM = ${HM.toFixed(6)};
      const vec3 BR = vec3(${tauR.map((t) => (t / HR * 1.3).toFixed(3)).join(', ')});
      const float BM = ${(tauM / HM).toFixed(3)};
      const int STEPS = ${steps};
      const int LSTEPS = ${lightSteps};

      vec2 sphere(vec3 o, vec3 d, float r) {
        float b = dot(o, d), c = dot(o, o) - r * r, h = b * b - c;
        if (h < 0.0) return vec2(1e9, -1e9);
        h = sqrt(h);
        return vec2(-b - h, -b + h);
      }
      void main() {
        // Work in planet radii, centred on the planet.
        vec3 o = (cameraPosition - vC) / vScale;
        vec3 d = normalize(vW - cameraPosition);
        vec3 L = normalize(uSun - vC);
        vec2 ta = sphere(o, d, RA);
        if (ta.x > ta.y) discard;
        vec2 tp = sphere(o, d, 1.0);
        float t0 = max(ta.x, 0.0);
        float t1 = ta.y;
        if (tp.x < tp.y && tp.x > 0.0) t1 = min(t1, tp.x);
        float ds = (t1 - t0) / float(STEPS);
        vec3 sumR = vec3(0.0), sumM = vec3(0.0);
        float odR = 0.0, odM = 0.0;
        for (int i = 0; i < STEPS; i++) {
          vec3 p = o + d * (t0 + ds * (float(i) + 0.5));
          float h = length(p) - 1.0;
          float dR = exp(-h / HR) * ds, dM = exp(-h / HM) * ds;
          odR += dR; odM += dM;
          // Light from the Sun to this sample: blocked by the planet?
          vec2 lp = sphere(p, L, 1.0);
          if (lp.x < lp.y && lp.x > 0.0) continue;
          float lt = sphere(p, L, RA).y;
          float lds = lt / float(LSTEPS);
          float lR = 0.0, lM = 0.0;
          for (int j = 0; j < LSTEPS; j++) {
            float lh = length(p + L * lds * (float(j) + 0.5)) - 1.0;
            lR += exp(-lh / HR) * lds; lM += exp(-lh / HM) * lds;
          }
          vec3 att = exp(-(BR * (odR + lR) + BM * 1.1 * (odM + lM)));
          sumR += dR * att; sumM += dM * att;
        }
        float mu = dot(d, L);
        float pR = 0.0597 * (1.0 + mu * mu);
        float g = 0.76;
        float pM = 0.1194 * ((1.0 - g * g) * (1.0 + mu * mu)) / ((2.0 + g * g) * pow(1.0 + g * g - 2.0 * g * mu, 1.5));
        vec3 col = uIntensity * (sumR * BR * pR + sumM * BM * pM);
        col = vec3(1.0) - exp(-col * 1.3);
        // Transmittance along the view ray dims the surface behind (alpha).
        vec3 tr = exp(-(BR * odR + BM * 1.1 * odM));
        gl_FragColor = vec4(col, dot(tr, vec3(0.333)));
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.SrcAlphaFactor,
    blendSrcAlpha: THREE.ZeroFactor,
    blendDstAlpha: THREE.OneFactor,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(atmoR, segments, segments / 2), mat);
  mesh.renderOrder = 3;
  return mesh;
}

// Auroral curtains: rings of glowing, rippling sheets around both poles,
// visible only on the night side. Green oxygen light low down, red and
// violet higher up, with fine vertical rays drifting along the curtain.
export function makeAurora(R, sunUniform) {
  const seg = 400;
  const pos = [], uv = [], idx = [];
  for (const pole of [1, -1]) {
    const base = pos.length / 3;
    for (let i = 0; i <= seg; i++) {
      const u = i / seg;
      const a = u * Math.PI * 2;
      // Oval around the (magnetic) pole, wobbling in latitude.
      const colat = (19 + 3 * Math.sin(a * 2 + pole) + 1.5 * Math.sin(a * 5)) * Math.PI / 180;
      for (const v of [0, 1]) {
        const r = R * (1.012 + v * 0.05);
        pos.push(Math.sin(colat) * Math.cos(a) * r, pole * Math.cos(colat) * r, Math.sin(colat) * Math.sin(a) * r);
        uv.push(u, v);
      }
      if (i < seg) {
        const k = base + i * 2;
        idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  const uniforms = { uTime: { value: 0 }, uSun: sunUniform };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */`
      uniform float uTime;
      varying vec2 vUv; varying vec3 vW; varying vec3 vC;
      float h1(float n) { return fract(sin(n) * 43758.5453); }
      float n1(float x) { float i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f); return mix(h1(i), h1(i + 1.0), f); }
      void main() {
        vUv = uv;
        // Curtains fold and ripple sideways.
        vec3 p = position;
        float w = (n1(uv.x * 40.0 + uTime * 0.25) - 0.5) * 0.06 + (n1(uv.x * 140.0 - uTime * 0.6) - 0.5) * 0.02;
        vec3 radial = normalize(vec3(p.x, 0.0, p.z));
        p += radial * w * length(p) * (0.4 + uv.y);
        vec4 wp = modelMatrix * vec4(p, 1.0);
        vW = wp.xyz;
        vC = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */`
      uniform float uTime; uniform vec3 uSun;
      varying vec2 vUv; varying vec3 vW; varying vec3 vC;
      float h1(float n) { return fract(sin(n) * 43758.5453); }
      float n1(float x) { float i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f); return mix(h1(i), h1(i + 1.0), f); }
      void main() {
        float v = vUv.y;
        // Fine vertical rays drifting along the curtain, and brighter surges.
        float rays = 0.45 + 0.55 * n1(vUv.x * 900.0 + uTime * 2.0) * n1(vUv.x * 260.0 - uTime * 0.7);
        float surge = 0.3 + 0.7 * smoothstep(0.35, 0.8, n1(vUv.x * 12.0 + uTime * 0.12));
        // Sharp lower edge, long fading top.
        float shape = smoothstep(0.0, 0.08, v) * pow(1.0 - v, 1.6);
        vec3 col = mix(vec3(0.15, 1.0, 0.45), vec3(0.85, 0.2, 0.55), smoothstep(0.35, 0.95, v));
        // Only on the night side.
        float night = smoothstep(0.05, -0.25, dot(normalize(vW - vC), normalize(uSun - vC)));
        float I = shape * rays * surge * night;
        { vec3 glowC = col * I * 1.1; gl_FragColor = vec4(glowC, clamp(max(glowC.r, max(glowC.g, glowC.b)) * 0.3, 0.0, 1.0)); }
      }`,
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const group = new THREE.Group();
  const curtains = new THREE.Mesh(g, mat);
  curtains.renderOrder = 4;
  group.add(curtains);

  // The diffuse glow of the auroral oval, as seen from above (from orbit the
  // aurora looks like a broad glowing ring, not a thin curtain).
  const ovalMat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */`
      varying vec3 vObj; varying vec3 vW; varying vec3 vC;
      void main() {
        vObj = normalize(position);
        vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz;
        vC = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */`
      uniform float uTime; uniform vec3 uSun;
      varying vec3 vObj; varying vec3 vW; varying vec3 vC;
      float h1(float n) { return fract(sin(n) * 43758.5453); }
      float n1(float x) { float i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f); return mix(h1(i), h1(i + 1.0), f); }
      void main() {
        float a = atan(vObj.z, vObj.x);
        float colat = acos(abs(vObj.y)) * 57.2958;
        float pole = sign(vObj.y);
        float centre = 19.0 + 3.0 * sin(a * 2.0 + pole) + 1.5 * sin(a * 5.0) + 1.2;
        float band = exp(-pow((colat - centre) / 2.6, 2.0));
        float patchy = 0.4 + 0.6 * n1(a * 9.0 + uTime * 0.1) * n1(a * 31.0 - uTime * 0.25);
        float night = smoothstep(0.05, -0.25, dot(normalize(vW - vC), normalize(uSun - vC)));
        { vec3 glowC = vec3(0.2, 1.0, 0.5) * band * patchy * night * 0.55; gl_FragColor = vec4(glowC, clamp(max(glowC.r, max(glowC.g, glowC.b)) * 0.3, 0.0, 1.0)); }
      }`,
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false,
  });
  const oval = new THREE.Mesh(new THREE.SphereGeometry(R * 1.014, 128, 64), ovalMat);
  oval.renderOrder = 4;
  group.add(oval);
  group.uniforms = uniforms;
  return group;
}
