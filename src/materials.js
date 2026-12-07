// Realistic materials: photographic texture loading, the animated Sun and
// corona, atmospheres, Earth's day/night shader, and Saturn's ring shadows.
//
// Every shader works in world space so that it renders correctly in both eyes
// of a stereo XR camera.

import * as THREE from 'three';

const NOISE_GLSL = /* glsl */`
  float hash13(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
  float vnoise(vec3 x) {
    vec3 i = floor(x); vec3 f = fract(x); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(hash13(i), hash13(i + vec3(1,0,0)), f.x), mix(hash13(i + vec3(0,1,0)), hash13(i + vec3(1,1,0)), f.x), f.y),
               mix(mix(hash13(i + vec3(0,0,1)), hash13(i + vec3(1,0,1)), f.x), mix(hash13(i + vec3(0,1,1)), hash13(i + vec3(1,1,1)), f.x), f.y), f.z);
  }
  float fbm(vec3 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 5; i++) { s += a * vnoise(p); p *= 2.07; a *= 0.5; } return s; }
`;

// --------------------------------------------------------------------------
// Texture loading
// --------------------------------------------------------------------------

export const loadingManager = new THREE.LoadingManager();
const loader = new THREE.TextureLoader(loadingManager);
let maxAnisotropy = 8;

export function setMaxAnisotropy(n) { maxAnisotropy = n; }

// Loads assets/textures/<name> and hands the ready texture to onReady. The
// procedural placeholder stays in use until then (and if the file fails).
// Textures are shared: asking twice for the same file reuses one GPU copy.
export const ASSET_VERSION = 5;
const textureCache = new Map();
export function loadTexture(name, onReady, { srgb = true } = {}) {
  let entry = textureCache.get(name);
  if (!entry) {
    entry = { tex: null, waiting: [] };
    textureCache.set(name, entry);
    loader.load(`assets/textures/${name}?v=${ASSET_VERSION}`, (tex) => {
      tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      tex.anisotropy = maxAnisotropy;
      entry.tex = tex;
      entry.waiting.forEach((fn) => fn(tex));
      entry.waiting = null;
    }, undefined, () => console.warn(`Texture ${name} failed to load; keeping the procedural one.`));
  }
  if (entry.tex) onReady(entry.tex);
  else entry.waiting.push(onReady);
}

const blankTexture = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
blankTexture.needsUpdate = true;

// Additive glow that also slightly occludes passthrough, so it reads as light
// in mixed reality instead of a dark halo.
export const glowBlend = {
  transparent: true,
  depthWrite: false,
  blending: THREE.CustomBlending,
  blendEquation: THREE.AddEquation,
  blendSrc: THREE.OneFactor,
  blendDst: THREE.OneFactor,
};

// --------------------------------------------------------------------------
// The Sun
// --------------------------------------------------------------------------

export function makeSunMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uMap: { value: blankTexture }, uHasMap: { value: 0 } },
    vertexShader: /* glsl */`
      varying vec3 vPos; varying vec3 vN; varying vec3 vW; varying vec2 vUv;
      void main() {
        vPos = position; vUv = uv;
        vN = normalize(mat3(modelMatrix) * normal);
        vec4 w = modelMatrix * vec4(position, 1.0);
        vW = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */`
      uniform float uTime; uniform sampler2D uMap; uniform float uHasMap;
      varying vec3 vPos; varying vec3 vN; varying vec3 vW; varying vec2 vUv;
      ${NOISE_GLSL}
      void main() {
        vec3 p = normalize(vPos) * 6.0;
        float n1 = fbm(p + vec3(uTime * 0.04, uTime * 0.025, 0.0));
        float n2 = fbm(p * 3.1 - vec3(0.0, uTime * 0.1, uTime * 0.05));
        // Boiling granulation over the photographic surface.
        vec3 tex = texture2D(uMap, vUv + (vec2(n1, n2) - 0.5) * 0.006).rgb;
        vec3 proc = mix(vec3(0.8, 0.18, 0.01), vec3(1.0, 0.62, 0.15), smoothstep(0.3, 0.75, n1 * 0.6 + n2 * 0.4));
        vec3 col = mix(proc, tex * 1.35, uHasMap);
        col *= 0.75 + 0.55 * n2;
        col += vec3(1.0, 0.7, 0.3) * smoothstep(0.62, 0.8, n2) * 0.5;
        // Limb darkening and reddening.
        float mu = clamp(dot(normalize(vN), normalize(cameraPosition - vW)), 0.0, 1.0);
        col *= mix(vec3(0.55, 0.28, 0.1), vec3(1.0), pow(mu, 0.45));
        gl_FragColor = vec4(col * 1.6, 1.0);
        #include <colorspace_fragment>
      }`,
  });
}

// Flat billboard behind the Sun that draws the streaming corona.
export function makeCorona(sunRadius) {
  const extent = 4.5; // in solar radii
  const mat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 } },
    vertexShader: /* glsl */`
      varying vec2 vP;
      void main() { vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */`
      uniform float uTime; varying vec2 vP;
      ${NOISE_GLSL}
      void main() {
        float r = length(vP) / ${sunRadius.toFixed(5)};
        if (r < 0.97) discard;
        vec2 d = normalize(vP);
        float streamers = fbm(vec3(d * 2.6, uTime * 0.05));
        float fine = fbm(vec3(d * 11.0, r * 0.7 - uTime * 0.12));
        float fall = exp(-(r - 1.0) * 2.0);
        float glow = fall * (0.25 + 1.6 * pow(streamers, 2.2) + 0.35 * fine);
        glow += exp(-(r - 1.0) * 9.0) * 1.1;
        glow *= smoothstep(${extent.toFixed(1)}, ${(extent * 0.55).toFixed(2)}, r);
        vec3 col = mix(vec3(1.0, 0.42, 0.08), vec3(1.0, 0.86, 0.62), clamp(fall * 1.2, 0.0, 1.0));
        gl_FragColor = vec4(col * glow, clamp(glow * 0.25, 0.0, 1.0));
      }`,
    ...glowBlend,
  });
  const size = sunRadius * extent * 2;
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(size, size), mat);
  mesh.renderOrder = 2;
  return mesh;
}

// --------------------------------------------------------------------------
// Atmospheres: a Fresnel rim that only glows on the day side and turns warm
// near the terminator (sunsets).
// --------------------------------------------------------------------------

export function makeAtmosphere(radius, color, { power = 3.0, strength = 1.2, sunset = 0xff7a3a, segments = 64 } = {}) {
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uSun: sharedUniforms.uSun,
      uColor: { value: new THREE.Color(color) },
      uSunset: { value: new THREE.Color(sunset) },
      uPower: { value: power },
      uStrength: { value: strength },
    },
    vertexShader: /* glsl */`
      varying vec3 vN; varying vec3 vW;
      void main() {
        vN = normalize(mat3(modelMatrix) * normal);
        vec4 w = modelMatrix * vec4(position, 1.0);
        vW = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */`
      uniform vec3 uSun; uniform vec3 uColor; uniform vec3 uSunset; uniform float uPower; uniform float uStrength;
      varying vec3 vN; varying vec3 vW;
      void main() {
        vec3 N = normalize(vN);
        vec3 V = normalize(cameraPosition - vW);
        vec3 L = normalize(uSun - vW);
        float ndl = dot(N, L);
        float rim = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), uPower);
        float day = smoothstep(-0.3, 0.35, ndl);
        vec3 col = mix(uSunset, uColor, smoothstep(-0.2, 0.12, ndl));
        // A little forward scattering when looking towards the Sun.
        float fwd = pow(clamp(dot(-V, L), 0.0, 1.0), 6.0) * 0.6;
        float a = rim * (day + fwd) * uStrength;
        gl_FragColor = vec4(col * a, clamp(a * 0.35, 0.0, 1.0));
        #include <colorspace_fragment>
      }`,
    ...glowBlend,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(radius, segments, segments / 2), mat);
  mesh.renderOrder = 3;
  return mesh;
}

// World-space values every custom shader needs; updated each frame.
export const sharedUniforms = {
  uSun: { value: new THREE.Vector3() },
  uTime: { value: 0 },
  uViewportH: { value: 800 },
};

// --------------------------------------------------------------------------
// Glowing point clouds (nebulae, galaxy, stars). Sizes are in metres, so they
// scale with the model; colours are given in sRGB.
//   mode 'glow': additive light.  mode 'dust': darkens what is behind it.
// --------------------------------------------------------------------------

export function makePointsMaterial({ mode = 'glow', twinkle = 0, falloff = 4.0 } = {}) {
  const dust = mode === 'dust';
  return new THREE.ShaderMaterial({
    uniforms: { uViewportH: sharedUniforms.uViewportH, uTime: sharedUniforms.uTime, uOpacity: { value: 1 } },
    vertexShader: /* glsl */`
      attribute float aSize; attribute vec3 aColor; attribute float aAlpha; attribute float aSeed;
      uniform float uViewportH; uniform float uTime;
      varying vec3 vColor; varying float vAlpha;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        float scale = length(modelMatrix[0].xyz);
        float tw = 1.0 + ${twinkle.toFixed(3)} * sin(uTime * (1.3 + aSeed * 2.7) + aSeed * 61.0);
        float px = aSize * scale * tw * projectionMatrix[1][1] * uViewportH * 0.5 / max(-mv.z, 0.01);
        gl_PointSize = clamp(px, 1.0, 160.0);
        vColor = aColor;
        vAlpha = aAlpha * min(px * px, 1.0) * tw;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */`
      uniform float uOpacity;
      varying vec3 vColor; varying float vAlpha;
      void main() {
        vec2 c = gl_PointCoord * 2.0 - 1.0;
        float d = dot(c, c);
        if (d > 1.0) discard;
        float a = exp(-d * ${falloff.toFixed(2)}) * vAlpha * uOpacity;
        ${dust ? 'gl_FragColor = vec4(vColor, a);' : 'gl_FragColor = vec4(vColor * a, a * 0.3);'}
      }`,
    ...(dust ? { transparent: true, depthWrite: false } : glowBlend),
  });
}

// Builds a Points object from flat arrays (positions xyz, colours rgb 0..1,
// sizes in metres, alphas).
export function makePoints(data, material) {
  const g = new THREE.BufferGeometry();
  const n = data.size.length;
  g.setAttribute('position', new THREE.Float32BufferAttribute(data.pos, 3));
  g.setAttribute('aColor', new THREE.Float32BufferAttribute(data.color, 3));
  g.setAttribute('aSize', new THREE.Float32BufferAttribute(data.size, 1));
  g.setAttribute('aAlpha', new THREE.Float32BufferAttribute(data.alpha, 1));
  const seed = new Float32Array(n);
  for (let i = 0; i < n; i++) seed[i] = Math.random();
  g.setAttribute('aSeed', new THREE.Float32BufferAttribute(seed, 1));
  const pts = new THREE.Points(g, material);
  pts.frustumCulled = false;
  return pts;
}

export class PointBuffer {
  constructor() { this.pos = []; this.color = []; this.size = []; this.alpha = []; }
  add(x, y, z, r, g, b, size, alpha) {
    this.pos.push(x, y, z); this.color.push(r, g, b); this.size.push(size); this.alpha.push(alpha);
  }
}

// --------------------------------------------------------------------------
// Earth: city lights only on the night side, glinting oceans, cloud shadows.
// --------------------------------------------------------------------------

function addWorldVaryings(shader) {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vWN_;\nvarying vec3 vWP_;')
    .replace('#include <project_vertex>', `#include <project_vertex>
      vWP_ = (modelMatrix * vec4(transformed, 1.0)).xyz;
      vWN_ = normalize(mat3(modelMatrix) * objectNormal);`);
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vWN_;\nvarying vec3 vWP_;\nuniform vec3 uSun;');
  shader.uniforms.uSun = sharedUniforms.uSun;
}

export function makeEarthMaterial(placeholder) {
  const extra = {
    uClouds: { value: blankTexture },
    uCloudOffset: { value: 0 },
    uCloudShadow: { value: 0 },
  };
  const mat = new THREE.MeshStandardMaterial({ map: placeholder, roughness: 0.85, metalness: 0 });
  mat.emissive.set(0x000000);
  mat.onBeforeCompile = (shader) => {
    addWorldVaryings(shader);
    Object.assign(shader.uniforms, extra);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D uClouds;\nuniform float uCloudOffset;\nuniform float uCloudShadow;')
      .replace('#include <map_fragment>', `#include <map_fragment>
        #ifdef USE_MAP
          float cloudShade = texture2D(uClouds, vec2(vMapUv.x - uCloudOffset, vMapUv.y)).g;
          diffuseColor.rgb *= 1.0 - uCloudShadow * cloudShade;
        #endif`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        float ndlNight = dot(normalize(vWN_), normalize(uSun - vWP_));
        totalEmissiveRadiance *= smoothstep(0.08, -0.18, ndlNight);`);
  };
  mat.userData.extra = extra;
  return mat;
}

// --------------------------------------------------------------------------
// Saturn: the rings cast their shadow on the planet, and the planet casts its
// shadow across the rings.
// --------------------------------------------------------------------------

export const ringUniforms = {
  uRingTex: { value: blankTexture },
  uRingCenter: { value: new THREE.Vector3() },
  uRingNormal: { value: new THREE.Vector3(0, 1, 0) },
  uRingInner: { value: 1 },
  uRingOuter: { value: 2 },
  uPlanetRadius: { value: 1 },
};

export function addRingShadow(mat) {
  mat.onBeforeCompile = (shader) => {
    addWorldVaryings(shader);
    Object.assign(shader.uniforms, ringUniforms);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform sampler2D uRingTex; uniform vec3 uRingCenter; uniform vec3 uRingNormal;
        uniform float uRingInner; uniform float uRingOuter;`)
      .replace('#include <opaque_fragment>', `
        {
          vec3 L = normalize(uSun - vWP_);
          float den = dot(L, uRingNormal);
          if (abs(den) > 1e-4) {
            float t = dot(uRingCenter - vWP_, uRingNormal) / den;
            if (t > 0.0) {
              float r = length(vWP_ + L * t - uRingCenter);
              float u = (r - uRingInner) / (uRingOuter - uRingInner);
              if (u > 0.0 && u < 1.0) outgoingLight *= 1.0 - 0.8 * texture2D(uRingTex, vec2(u, 0.5)).a;
            }
          }
        }
        #include <opaque_fragment>`);
  };
  return mat;
}

export function makeRingMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { ...ringUniforms, uSun: sharedUniforms.uSun },
    vertexShader: /* glsl */`
      varying vec2 vUv; varying vec3 vW;
      void main() {
        vUv = uv;
        vec4 w = modelMatrix * vec4(position, 1.0);
        vW = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */`
      uniform sampler2D uRingTex; uniform vec3 uSun; uniform vec3 uRingCenter; uniform vec3 uRingNormal; uniform float uPlanetRadius;
      varying vec2 vUv; varying vec3 vW;
      void main() {
        vec4 tex = texture2D(uRingTex, vec2(vUv.x, 0.5));
        if (tex.a < 0.01) discard;
        vec3 L = normalize(uSun - vW);
        vec3 V = normalize(cameraPosition - vW);
        float nl = dot(uRingNormal, L);
        float nv = dot(uRingNormal, V);
        float lit = 0.3 + 0.7 * smoothstep(0.0, 0.3, abs(nl));
        // Seen from the unlit face, only light that filters through shows.
        if (nl * nv < 0.0) lit *= mix(0.35, 0.9, 1.0 - tex.a);
        // Saturn's shadow across the rings.
        vec3 oc = vW - uRingCenter;
        float b = dot(oc, L);
        float h = b * b - (dot(oc, oc) - uPlanetRadius * uPlanetRadius);
        if (h > 0.0 && b < 0.0) lit *= 0.05;
        gl_FragColor = vec4(tex.rgb * vec3(1.18, 1.08, 0.92) * lit * 1.9, tex.a);
        #include <colorspace_fragment>
      }`,
    transparent: true,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
}
