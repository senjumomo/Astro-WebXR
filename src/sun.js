// The Sun, physically motivated and fully procedural.
//
// Photosphere: boiling granulation (animated Voronoi convection cells with
// dark intergranular lanes), larger supergranular patterns, sunspots with a
// dark umbra and a filamentary penumbra, bright faculae near the limb, and
// wavelength-dependent limb darkening (the edge is dimmer and redder, as it is
// for the real Sun). A slow differential rotation shears it all.
// Prominences: glowing plasma streaming along magnetic loops above the limb.
// Corona: streamers and plumes, faintly flowing outwards.

import * as THREE from 'three';

const NOISE = /* glsl */`
  vec3 hash33(vec3 p) {
    p = fract(p * vec3(0.1031, 0.1030, 0.0973));
    p += dot(p, p.yxz + 33.33);
    return fract((p.xxy + p.yxx) * p.zyx);
  }
  float hash13(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
  float vnoise(vec3 p) {
    vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(hash13(i), hash13(i + vec3(1,0,0)), f.x), mix(hash13(i + vec3(0,1,0)), hash13(i + vec3(1,1,0)), f.x), f.y),
               mix(mix(hash13(i + vec3(0,0,1)), hash13(i + vec3(1,0,1)), f.x), mix(hash13(i + vec3(0,1,1)), hash13(i + vec3(1,1,1)), f.x), f.y), f.z);
  }
  float fbm(vec3 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 4; i++) { s += a * vnoise(p); p *= 2.03; a *= 0.5; } return s; }
  // Animated cellular noise: x = distance to nearest cell centre, y = to second nearest, z = cell id.
  vec3 cells(vec3 x, float t) {
    vec3 i = floor(x), f = fract(x);
    float d1 = 8.0, d2 = 8.0, id = 0.0;
    for (int k = -1; k <= 1; k++) for (int j = -1; j <= 1; j++) for (int m = -1; m <= 1; m++) {
      vec3 g = vec3(float(m), float(j), float(k));
      vec3 h = hash33(i + g);
      // Each convection cell's centre wanders as it is born, rises and dies.
      vec3 o = 0.5 + 0.38 * sin(t * (0.6 + h * 0.7) + 6.2831 * h);
      vec3 r = g + o - f;
      float d = dot(r, r);
      if (d < d1) { d2 = d1; d1 = d; id = h.x; } else if (d < d2) { d2 = d; }
    }
    return vec3(sqrt(d1), sqrt(d2), id);
  }
`;

export const SPOTS = [
  // direction (object space, unnormalised), angular radius (rad)
  [0.55, 0.22, 0.8, 0.05], [0.62, 0.17, 0.72, 0.028], [0.47, 0.25, 0.86, 0.022],
  [-0.4, -0.28, 0.87, 0.04], [-0.32, -0.3, 0.9, 0.02],
  [0.1, 0.3, -0.95, 0.045], [-0.8, 0.2, -0.5, 0.03],
];

export function makePhotosphereMaterial({ granules = 70, spots = SPOTS } = {}) {
  const spotVecs = spots.map(([x, y, z, r]) => { const v = new THREE.Vector3(x, y, z).normalize(); return new THREE.Vector4(v.x, v.y, v.z, r); });
  while (spotVecs.length < 8) spotVecs.push(new THREE.Vector4(0, 1, 0, 0));
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uSpots: { value: spotVecs },
      uFlare: { value: new THREE.Vector4(1, 0, 0, 0) },
      uGranules: { value: granules },
    },
    vertexShader: /* glsl */`
      varying vec3 vObj; varying vec3 vN; varying vec3 vW;
      void main() {
        vObj = normalize(position);
        vN = normalize(mat3(modelMatrix) * normal);
        vec4 w = modelMatrix * vec4(position, 1.0);
        vW = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */`
      uniform float uTime; uniform vec4 uSpots[8]; uniform vec4 uFlare; uniform float uGranules;
      varying vec3 vObj; varying vec3 vN; varying vec3 vW;
      ${NOISE}
      void main() {
        vec3 p = vObj;
        // Differential rotation: the equator laps the poles.
        float lat2 = p.y * p.y;
        float shear = -uTime * 0.004 * (1.0 - lat2 * 1.5);
        float cs = cos(shear), sn = sin(shear);
        vec3 q = vec3(cs * p.x - sn * p.z, p.y, sn * p.x + cs * p.z);

        // Granulation: bright rising cells, dark sinking lanes.
        vec3 gq = q * uGranules;
        // Irregular, rounded cells: warp the cell lattice a little.
        gq += (vec3(vnoise(gq * 0.7), vnoise(gq * 0.7 + 17.0), vnoise(gq * 0.7 + 41.0)) - 0.5) * 0.7;
        vec3 c = cells(gq, uTime * 0.35);
        float lane = smoothstep(0.0, 0.4, c.y - c.x);
        float gran = (0.3 + 0.8 * lane) * (0.72 + 0.4 * (1.0 - c.x)) * (0.85 + 0.25 * c.z);
        gran *= 0.92 + 0.16 * vnoise(gq * 3.1 + uTime * 0.2);
        // Far away, cells are smaller than a pixel: fade to their average so
        // the surface shows gentle mottling instead of shimmering.
        float px = length(fwidth(gq));
        gran = mix(gran, 0.78, smoothstep(0.25, 0.7, px));
        float superg = fbm(q * 7.0 + uTime * 0.01);
        gran *= 0.9 + 0.2 * superg;

        // Sunspots: umbra, filamentary penumbra, and faculae around them.
        float spot = 1.0, faculae = 0.0;
        for (int i = 0; i < 8; i++) {
          vec4 s = uSpots[i];
          if (s.w <= 0.0) continue;
          float d = acos(clamp(dot(q, s.xyz), -1.0, 1.0)) / s.w;
          vec3 tangent = normalize(cross(s.xyz, vec3(0.0, 1.0, 0.001)));
          vec3 bit = cross(s.xyz, tangent);
          float az = atan(dot(q, bit), dot(q, tangent));
          float fil = 0.75 + 0.25 * vnoise(vec3(az * 14.0, d * 3.0, float(i)));
          float umbra = smoothstep(0.32, 0.45, d);
          float pen = smoothstep(0.95, 1.08, d);
          float level = mix(0.1, mix(0.45, 1.0, pen) * mix(1.0, fil, 1.0 - pen), umbra);
          spot = min(spot, level);
          faculae += smoothstep(3.0, 1.1, d) * pen;
        }
        float I = mix(gran, gran * 0.35 + 0.65, 1.0 - spot) * spot;

        // Limb darkening, stronger in blue: the rim is dimmer and redder.
        vec3 V = normalize(cameraPosition - vW);
        float mu = clamp(dot(normalize(vN), V), 0.0, 1.0);
        vec3 limb = pow(vec3(mu), vec3(0.38, 0.52, 0.78)) * 0.85 + 0.15 * mu;
        // Faculae: brighter patches that stand out near the limb.
        I += faculae * (1.0 - mu) * 0.35 * spot;

        // Flare ribbon
        float fd = acos(clamp(dot(q, uFlare.xyz), -1.0, 1.0));
        I += uFlare.w * exp(-fd * fd * 900.0) * 3.0;

        // Hotter gas is brighter and yellower; cooler gas deep orange.
        float e = I * dot(limb, vec3(0.333));
        vec3 base = mix(vec3(0.85, 0.28, 0.03), vec3(1.0, 0.72, 0.32), smoothstep(0.25, 0.95, e));
        base = mix(base, vec3(1.0, 0.93, 0.78), smoothstep(0.95, 1.3, e));
        vec3 col = base * I * limb * 1.5;
        col = vec3(1.0) - exp(-col * 1.9);
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
}

// A thin red rim of the chromosphere and its spicules.
export function makeChromosphere(R) {
  const mat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 } },
    vertexShader: /* glsl */`
      varying vec3 vN; varying vec3 vW; varying vec3 vObj;
      void main() {
        vObj = normalize(position);
        vN = normalize(mat3(modelMatrix) * normal);
        vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */`
      uniform float uTime;
      varying vec3 vN; varying vec3 vW; varying vec3 vObj;
      ${NOISE}
      void main() {
        vec3 V = normalize(cameraPosition - vW);
        float mu = abs(dot(normalize(vN), V));
        float rim = pow(1.0 - mu, 9.0);
        float spic = 0.6 + 0.8 * vnoise(vObj * 260.0 + vec3(0.0, uTime * 0.4, 0.0));
        float a = rim * spic;
        { vec3 glowC = vec3(1.0, 0.25, 0.15) * a * 0.8; gl_FragColor = vec4(glowC, clamp(max(glowC.r, max(glowC.g, glowC.b)) * 0.3, 0.0, 1.0)); }
      }`,
    blending: THREE.AdditiveBlending, transparent: true, depthWrite: false,
  });
  const m = new THREE.Mesh(new THREE.SphereGeometry(R * 1.012, 128, 64), mat);
  m.renderOrder = 2;
  return m;
}

// Prominences: thousands of glowing particles streaming along magnetic loops.
// Each loop: two footpoints on the surface and a height (solar radii).
export function makeProminences(R, loops, perLoop = 1400) {
  const n = loops.length * perLoop;
  const g = new THREE.BufferGeometry();
  const A = new Float32Array(n * 3), B = new Float32Array(n * 3), off = new Float32Array(n * 3);
  const s0 = new Float32Array(n), speed = new Float32Array(n), loopId = new Float32Array(n), size = new Float32Array(n);
  const v = new THREE.Vector3();
  let k = 0;
  loops.forEach((L, li) => {
    const a = new THREE.Vector3(...L.a).normalize(), b = new THREE.Vector3(...L.b).normalize();
    for (let i = 0; i < perLoop; i++, k++) {
      A.set([a.x, a.y, a.z], k * 3);
      B.set([b.x, b.y, b.z], k * 3);
      v.randomDirection().multiplyScalar(Math.pow(Math.random(), 0.6));
      off.set([v.x, v.y, v.z], k * 3);
      s0[k] = Math.random();
      speed[k] = (0.004 + Math.random() * 0.01) * (Math.random() < 0.5 ? 1 : -1);
      loopId[k] = li;
      size[k] = 0.4 + Math.random() * 0.9;
    }
  });
  g.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(n * 3), 3));
  g.setAttribute('aA', new THREE.Float32BufferAttribute(A, 3));
  g.setAttribute('aB', new THREE.Float32BufferAttribute(B, 3));
  g.setAttribute('aOff', new THREE.Float32BufferAttribute(off, 3));
  g.setAttribute('aS0', new THREE.Float32BufferAttribute(s0, 1));
  g.setAttribute('aSpeed', new THREE.Float32BufferAttribute(speed, 1));
  g.setAttribute('aLoop', new THREE.Float32BufferAttribute(loopId, 1));
  g.setAttribute('aSize', new THREE.Float32BufferAttribute(size, 1));
  const heights = loops.map((L) => L.h);
  while (heights.length < 8) heights.push(0);
  const uniforms = {
    uTime: { value: 0 },
    uH: { value: heights },
    uThick: { value: loops.map((L) => L.thick ?? 0.03).concat(Array(8).fill(0.03)).slice(0, 8) },
    uBright: { value: Array(8).fill(1) },
    uR: { value: R },
    uViewportH: { value: 1600 },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */`
      attribute vec3 aA; attribute vec3 aB; attribute vec3 aOff;
      attribute float aS0; attribute float aSpeed; attribute float aLoop; attribute float aSize;
      uniform float uTime; uniform float uH[8]; uniform float uThick[8]; uniform float uBright[8];
      uniform float uR; uniform float uViewportH;
      varying float vA; varying float vHot;
      void main() {
        int li = int(aLoop + 0.5);
        float s = fract(aS0 + uTime * aSpeed);
        float arch = sin(3.14159 * s);
        vec3 dir = normalize(mix(aA, aB, s) + normalize(aA + aB) * arch * 0.35);
        // Loop with a slightly twisted, ragged tube of plasma.
        float h = uH[li] * arch * (1.0 + 0.08 * sin(uTime * 0.3 + aS0 * 40.0));
        float thick = uThick[li] * (0.35 + 0.65 * arch);
        vec3 p = dir * uR * (1.0 + h) + aOff * uR * thick;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        float scale = length(modelMatrix[0].xyz);
        gl_PointSize = clamp(aSize * uR * 0.034 * scale * projectionMatrix[1][1] * uViewportH * 0.5 / max(-mv.z, 0.01), 1.0, 64.0);
        vA = (0.25 + 0.75 * arch) * uBright[li];
        vHot = 1.0 - arch;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */`
      varying float vA; varying float vHot;
      void main() {
        vec2 c = gl_PointCoord * 2.0 - 1.0;
        float d = dot(c, c);
        if (d > 1.0) discard;
        float a = exp(-d * 3.0) * vA;
        vec3 col = mix(vec3(1.0, 0.38, 0.12), vec3(1.0, 0.7, 0.4), vHot * 0.5);
        { vec3 glowC = col * a * 0.45; gl_FragColor = vec4(glowC, clamp(max(glowC.r, max(glowC.g, glowC.b)) * 0.3, 0.0, 1.0)); }
      }`,
    blending: THREE.AdditiveBlending, transparent: true, depthWrite: false,
  });
  const pts = new THREE.Points(g, mat);
  pts.frustumCulled = false;
  pts.renderOrder = 3;
  return { points: pts, uniforms };
}

// Corona: a camera-facing billboard with streamers, plumes and fine rays.
export function makeSunCorona(R, extent = 4.2, strength = 1) {
  const mat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uStrength: { value: strength } },
    vertexShader: /* glsl */`
      varying vec2 vP;
      void main() { vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */`
      uniform float uTime; uniform float uStrength; varying vec2 vP;
      ${NOISE}
      void main() {
        float r = length(vP) / ${R.toFixed(5)};
        if (r < 0.985) discard;
        float ang = atan(vP.y, vP.x);
        vec2 d = vec2(cos(ang), sin(ang));
        // Broad helmet streamers near the equator, plumes near the poles.
        float equ = pow(abs(d.x), 2.0);
        float helmets = fbm(vec3(d * 1.8, 0.3 + uTime * 0.004));
        float rays = fbm(vec3(d * 16.0, r * 0.25 - uTime * 0.02));
        float fine = vnoise(vec3(d * 70.0, r * 0.4 - uTime * 0.03));
        float fall = pow(r, -3.2);
        float stream = fall * (0.4 + 2.4 * pow(helmets, 2.0) * (0.4 + 0.9 * equ)) * (0.6 + 0.6 * rays) * (0.85 + 0.3 * fine);
        float inner = exp(-(r - 1.0) * 14.0) * 1.6;
        float glow = (stream * 1.2 + inner) * smoothstep(${extent.toFixed(2)}, ${(extent * 0.5).toFixed(2)}, r);
        vec3 col = mix(vec3(1.0, 0.62, 0.3), vec3(1.0, 0.93, 0.82), clamp(inner + stream * 0.5, 0.0, 1.0));
        { vec3 glowC = col * glow * 0.65 * uStrength; gl_FragColor = vec4(glowC, clamp(max(glowC.r, max(glowC.g, glowC.b)) * 0.75, 0.0, 0.85)); }
      }`,
    blending: THREE.AdditiveBlending, transparent: true, depthWrite: false,
  });
  const size = R * extent * 2;
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(size, size), mat);
  mesh.renderOrder = 1;
  return mesh;
}
