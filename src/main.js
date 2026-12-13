import * as THREE from 'three';
import { OrbitControls } from 'three/addons/OrbitControls.js';
import {
  PLANETS, SUN, MOON, CHARON, DEG, J2000, dateToJD, jdToDate, heliocentric, orbitPath, compress,
  displayRadius, displayDistance, SUN_RADIUS, SYSTEM_RADIUS,
} from './bodies.js?v=34';
import { planetTexture, saturnRingTexture, glowTexture, fbm } from './textures.js?v=34';
import {
  loadTexture, loadingManager, setMaxAnisotropy, sharedUniforms, ringUniforms,
  makeSunMaterial, makeCorona, makeAtmosphere, makeEarthMaterial, addRingShadow, makeRingMaterial,
  makePoints, makePointsMaterial, PointBuffer, glowBlend, ASSET_VERSION,
} from './materials.js?v=34';
import { Button, Card, TextPanel, GlassPanel, makeLabel, drawIcon } from './ui.js?v=34';
import { Bloom } from './bloom.js?v=34';
import { createEarthScene, drawEarthThumb } from './scenes/earth.js?v=34';
import { createGalaxyScene } from './scenes/galaxy.js?v=34';
import { createNebulaScene, CARINA, PILLARS } from './scenes/nebula.js?v=34';
import { createAndromedaScene } from './scenes/andromeda.js?v=34';
import { createSupernovaScene } from './scenes/supernova.js?v=34';
import { createQuasarScene, drawQuasarThumb } from './scenes/quasar.js?v=34';
import { createSunScene, drawSunThumb } from './scenes/sun.js?v=34';
import { makePhotosphereMaterial, makeChromosphere, makeProminences, makeSunCorona } from './sun.js?v=34';
import { createBlackHoleScene, drawBlackHoleThumb } from './scenes/blackhole.js?v=34';
import { createGigapixelScene, drawGigapixelThumb } from './scenes/gigapixel.js?v=34';

// ---------------------------------------------------------------------------
// Renderer, scene, desktop camera
// ---------------------------------------------------------------------------

// The context is created XR-compatible up front. Otherwise entering a session
// calls makeXRCompatible(), which on two-GPU laptops can move the page to the
// other GPU mid-flight (losing the context and stalling the page).
const glCanvas = document.createElement('canvas');
const glContext = glCanvas.getContext('webgl2', {
  antialias: true, alpha: true, powerPreference: 'high-performance', xrCompatible: true,
});
const renderer = new THREE.WebGLRenderer({
  canvas: glCanvas, context: glContext ?? undefined, antialias: true, alpha: true, powerPreference: 'high-performance',
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.xr.enabled = true;
renderer.xr.setReferenceSpaceType('local-floor');
// The headset's own browser renders a little above native resolution for
// crisper planets (set per session in startXR; a PC runtime such as Virtual
// Desktop or SteamVR already supersamples, so it gets 1x).
document.getElementById('app').appendChild(renderer.domElement);
setMaxAnisotropy(renderer.capabilities.getMaxAnisotropy());

const scene = new THREE.Scene();
const SPACE_BG = new THREE.Color(0x010207);

// The Quest's own browser renders on the headset; any other browser (Chrome
// or Edge on a PC, streaming through Virtual Desktop, Air Link or SteamVR)
// renders on the computer's GPU.
const STANDALONE_PARAM = new URLSearchParams(location.search).get('standalone'); // testing override
// The Android app loads the page with ?app=android: a phone, so no XR and a mobile GPU.
const IS_APP = new URLSearchParams(location.search).has('app');
const IS_MOBILE = IS_APP || /Android|iPhone|iPad/i.test(navigator.userAgent);
const IS_STANDALONE = STANDALONE_PARAM ? STANDALONE_PARAM === '1' : (IS_MOBILE || /OculusBrowser|Quest|Pico|Wolvic/i.test(navigator.userAgent));
if (IS_APP) document.body.classList.add('app');
let sessionMode = null; // 'immersive-ar' | 'immersive-vr' while in a session

// Graphics settings chosen on the landing page, kept on this device.
// Each is 'auto' (the default for this device) or a fixed value.
const GFX_KEY = 'astro-gfx';
const gfx = (() => { try { return JSON.parse(localStorage.getItem(GFX_KEY)) || {}; } catch { return {}; } })();

// Graphics quality: 'high' where a PC GPU renders (PC VR, desktop preview),
// 'standard' on the headset's own chip. ?quality=high|standard overrides.
const QUALITY = (() => {
  const q = new URLSearchParams(location.search).get('quality') || gfx.quality;
  return q === 'high' || q === 'standard' ? q : (IS_STANDALONE ? 'standard' : 'high');
})();
const HIGH = QUALITY === 'high';

// Bloom around the Sun and the black hole: on with high quality; ?bloom=1|0 overrides.
const bloom = new Bloom(renderer, scene);
{
  const b = new URLSearchParams(location.search).get('bloom');
  const pick = b ?? (gfx.bloom === 'on' ? '1' : gfx.bloom === 'off' ? '0' : null);
  bloom.enabled = pick === '1' ? true : pick === '0' ? false : HIGH;
}
scene.background = SPACE_BG;

const camera = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.005, 400);
camera.position.set(0, 1.62, 1.4);
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(0, 0.9, 0);
controls.enableDamping = true;
controls.minDistance = 0.03;
controls.maxDistance = 6;

scene.add(new THREE.AmbientLight(0xffffff, 0.07));

// Desktop-only sky (in mixed reality your room is the background).
const sky = new THREE.Group();
let milkyWay;
scene.add(sky);
{
  const n = 2500;
  const pos = new Float32Array(n * 3);
  const v = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    v.randomDirection().multiplyScalar(150);
    pos.set([v.x, v.y, v.z], i * 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  sky.add(new THREE.Points(g, new THREE.PointsMaterial({ size: 1.3, sizeAttenuation: false, color: 0xcfd8ff, toneMapped: false })));
  milkyWay = new THREE.Mesh(
    new THREE.SphereGeometry(180, 64, 32),
    new THREE.MeshBasicMaterial({ side: THREE.BackSide, color: 0x9098a8, toneMapped: false, visible: false }),
  );
  milkyWay.rotation.set(1.1, 0, 0.5);
  sky.add(milkyWay);
  loadTexture('milky_way.jpg', (t) => { milkyWay.material.map = t; milkyWay.material.visible = true; milkyWay.material.needsUpdate = true; });
}

// ---------------------------------------------------------------------------
// The solar system model (everything inside `system` moves/scales together)
// ---------------------------------------------------------------------------

const DEFAULT_POS = new THREE.Vector3(0, 0.9, 0);
// `system` is the stage you grab, move and scale; the active scene lives inside it.
const system = new THREE.Group();
system.position.copy(DEFAULT_POS);
scene.add(system);
const solarRoot = new THREE.Group();

const bodies = []; // { kind, data, holder, radius, spinner, au, label, pick }
const pickMeshes = [];

// Sun: procedural photosphere (granulation, sunspots, limb darkening), the
// chromosphere's red rim, small prominences and the corona.
const sunMaterial = makePhotosphereMaterial({ granules: 30 });
const sunMesh = new THREE.Mesh(new THREE.SphereGeometry(SUN_RADIUS, 128, 64), sunMaterial);
solarRoot.add(sunMesh);
const sunChromo = makeChromosphere(SUN_RADIUS);
sunMesh.add(sunChromo);
const sunProm = makeProminences(SUN_RADIUS, [
  { a: [0.99, 0.08, 0.1], b: [0.95, 0.3, -0.08], h: 0.16, thick: 0.035 },
  { a: [-0.22, 0.97, 0.12], b: [0.08, 0.98, -0.12], h: 0.22, thick: 0.04 },
  { a: [-0.98, -0.05, 0.12], b: [-0.93, -0.3, -0.1], h: 0.12, thick: 0.03 },
  { a: [0.2, -0.45, -0.87], b: [0.4, -0.3, -0.87], h: 0.14, thick: 0.03 },
], 500);
sunProm.points.material.uniforms.uViewportH = sharedUniforms.uViewportH;
sunMesh.add(sunProm.points);
bloom.add(sunMesh, { deep: true });
const corona = makeSunCorona(SUN_RADIUS, 4.5, 0.8);
solarRoot.add(corona);
const sunGlow = new THREE.Sprite(new THREE.SpriteMaterial({
  map: glowTexture(), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, toneMapped: false, opacity: 0.55,
}));
sunGlow.scale.setScalar(SUN_RADIUS * 9);
solarRoot.add(sunGlow);
solarRoot.add(new THREE.PointLight(0xfff4e6, 3.4, 0, 0));

const sunBody = { kind: 'sun', data: SUN, holder: sunMesh, radius: SUN_RADIUS, au: 0 };
sunMesh.userData.body = sunBody;
pickMeshes.push(sunMesh);
bodies.push(sunBody);

// Planets
const pickGeometry = new THREE.SphereGeometry(1, 12, 8);
let earthBody = null;
let moonPivot = null;
let earthClouds = null;
let earthMaterial = null;
let saturnBody = null;
let saturnRing = null;
const MOON_DISTANCE = 0.02;

// Photographic maps (Solar System Scope, CC BY 4.0), with relief for rocky worlds.
const SURFACES = {
  mercury: { file: 'mercury.jpg', bump: 4 },
  venus: { file: 'venus.jpg' },
  mars: { file: 'mars.jpg', bump: 3 },
  jupiter: { file: 'jupiter.jpg' },
  saturn: { file: 'saturn.jpg' },
  uranus: { file: 'uranus.jpg' },
  neptune: { file: 'neptune.jpg' },
  moon: { file: 'moon.jpg', bump: 4 },
  pluto: { file: 'pluto.jpg', bump: 2 },
};
const ATMOSPHERES = {
  venus: { color: 0xffe2a8, power: 2.2, strength: 1.0, sunset: 0xffb060 },
  earth: { color: 0x4f9dff, power: 2.6, strength: 1.5, sunset: 0xff8040 },
  mars: { color: 0xffa070, power: 3.5, strength: 0.6, sunset: 0x7fa8ff },
  jupiter: { color: 0xffe6c8, power: 5.0, strength: 0.28, sunset: 0xffe6c8 },
  saturn: { color: 0xfff0c8, power: 5.0, strength: 0.28, sunset: 0xfff0c8 },
  uranus: { color: 0xb8faff, power: 3.5, strength: 0.6, sunset: 0xb8faff },
  neptune: { color: 0x6aa0ff, power: 3.5, strength: 0.7, sunset: 0x6aa0ff },
  pluto: { color: 0x8fb4ff, power: 3.0, strength: 0.7, sunset: 0x8fb4ff }, // New Horizons' blue haze
};

function surfaceMaterial(id) {
  const mat = new THREE.MeshStandardMaterial({ map: planetTexture(id), roughness: 1, metalness: 0 });
  const s = SURFACES[id];
  if (s) {
    loadTexture(s.file, (t) => {
      mat.map = t;
      if (s.bump) { mat.bumpMap = t; mat.bumpScale = s.bump; }
      mat.needsUpdate = true;
    });
  }
  return mat;
}

// Jupiter's weather: the zonal jets carry the cloud bands east and west at
// alternating speeds, and the Great Red Spot turns anticlockwise. The texture
// is sampled with latitude-dependent offsets in two phases that cross-fade, so
// the shear never accumulates into smears.
function addJupiterFlow(mat) {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = sharedUniforms.uTime;
    shader.fragmentShader = shader.fragmentShader
      .replace('void main() {', /* glsl */`
uniform float uTime;
const vec2 GRS_C = vec2(0.3625, 0.392);
const vec2 GRS_R = vec2(0.042, 0.034);
float jupWind(float lat) {
  // Prograde/retrograde jets roughly every 7-8 degrees, strongest at 23N.
  float w = 0.55 * cos(lat * 24.0) + 0.3 * cos(lat * 41.0 + 0.7) + 0.15 * sin(lat * 13.0);
  w += 1.1 * exp(-pow((lat - 0.40) / 0.035, 2.0));
  return w * (1.0 - smoothstep(1.0, 1.35, abs(lat)));
}
vec2 jupFlow(vec2 uv, float t) {
  vec2 d = (uv - GRS_C) / GRS_R;
  d.x -= floor(d.x * GRS_R.x + 0.5) / GRS_R.x;
  float r = length(d);
  float lat = (uv.y - 0.5) * 3.14159;
  uv.x += jupWind(lat) * t * 0.0007 * smoothstep(0.9, 1.6, r);
  float spin = t * 0.035 * smoothstep(1.35, 0.85, r) * (0.35 + 0.65 * smoothstep(0.0, 0.85, r));
  float c = cos(spin), s = sin(spin);
  vec2 dr = vec2(c * d.x - s * d.y, s * d.x + c * d.y);
  uv = mix(uv, GRS_C + dr * GRS_R, step(r, 1.35));
  return uv;
}
void main() {`)
      .replace('#include <map_fragment>', /* glsl */`
  {
    const float T = 40.0;
    float pa = fract(uTime / T), pb = fract(uTime / T + 0.5);
    float wa = 1.0 - abs(pa * 2.0 - 1.0);
    vec2 gx = dFdx(vMapUv), gy = dFdy(vMapUv);
    vec4 ca = textureGrad(map, fract(jupFlow(vMapUv, (pa - 0.5) * T)), gx, gy);
    vec4 cb = textureGrad(map, fract(jupFlow(vMapUv, (pb - 0.5) * T)), gx, gy);
    diffuseColor *= mix(cb, ca, wa);
  }`);
  };
  mat.customProgramCacheKey = () => 'jupiter-flow';
}

function segmentsFor(r) {
  return r > 0.012 ? [128, 64] : r > 0.005 ? [96, 48] : [64, 32];
}

for (const p of PLANETS) {
  const r = displayRadius(p.radiusKm);
  const holder = new THREE.Group();
  const tilt = new THREE.Group();
  tilt.rotation.z = p.tilt * DEG;
  holder.add(tilt);
  const [ws, hs] = segmentsFor(r);
  const mat = p.id === 'earth' ? (earthMaterial = makeEarthMaterial(planetTexture('earth'))) : surfaceMaterial(p.id);
  if (p.id === 'saturn') addRingShadow(mat);
  if (p.id === 'jupiter') addJupiterFlow(mat);
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(r, ws, hs), mat);
  tilt.add(mesh);

  const atm = ATMOSPHERES[p.id];
  if (atm) holder.add(makeAtmosphere(r * (p.id === 'earth' ? 1.045 : 1.03), atm.color, atm));

  if (p.id === 'saturn') {
    const inner = r * 1.24, outer = r * 2.27;
    const g = new THREE.RingGeometry(inner, outer, 256, 4);
    const pos = g.attributes.position, uv = g.attributes.uv;
    for (let i = 0; i < pos.count; i++) {
      const d = Math.hypot(pos.getX(i), pos.getY(i));
      uv.setXY(i, (d - inner) / (outer - inner), 0.5);
    }
    ringUniforms.uRingTex.value = saturnRingTexture();
    loadTexture('saturn_ring.png', (t) => { ringUniforms.uRingTex.value = t; });
    saturnRing = new THREE.Mesh(g, makeRingMaterial());
    saturnRing.rotation.x = -Math.PI / 2;
    saturnRing.renderOrder = 4;
    saturnRing.userData = { inner, outer };
    tilt.add(saturnRing);
  }
  if (p.id === 'uranus') {
    const ring = new THREE.Mesh(new THREE.RingGeometry(r * 1.6, r * 1.68, 128, 1),
      new THREE.MeshBasicMaterial({ color: 0x8fb4b8, transparent: true, opacity: 0.3, side: THREE.DoubleSide, depthWrite: false }));
    ring.rotation.x = -Math.PI / 2;
    tilt.add(ring);
  }

  const pick = new THREE.Mesh(pickGeometry);
  pick.scale.setScalar(Math.max(r * 1.6, 0.014));
  pick.visible = false;
  holder.add(pick);

  const body = { kind: 'planet', data: p, holder, radius: r, spinner: mesh, au: 0, pos: new THREE.Vector3() };
  pick.userData.body = body;
  pickMeshes.push(pick);
  bodies.push(body);
  solarRoot.add(holder);
  if (p.id === 'saturn') saturnBody = body;

  if (p.id === 'pluto') {
    // Charon rides on Pluto's spin: the pair are tidally locked face to face.
    const cr = displayRadius(CHARON.radiusKm);
    const charon = new THREE.Mesh(new THREE.SphereGeometry(cr, 48, 24), surfaceMaterial('charon'));
    charon.position.x = 0.008;
    charon.rotation.y = Math.PI;
    mesh.add(charon);
    const charonPick = new THREE.Mesh(pickGeometry);
    charonPick.scale.setScalar(0.006);
    charonPick.visible = false;
    charon.add(charonPick);
    const charonBody = { kind: 'moon', data: CHARON, holder: charon, radius: cr, au: 0 };
    charonPick.userData.body = charonBody;
    pickMeshes.push(charonPick);
    bodies.push(charonBody);
    const orbit = new THREE.LineLoop(
      new THREE.BufferGeometry().setFromPoints(Array.from({ length: 64 }, (_, i) =>
        new THREE.Vector3(Math.cos(i / 64 * Math.PI * 2) * 0.008, 0, Math.sin(i / 64 * Math.PI * 2) * 0.008))),
      new THREE.LineBasicMaterial({ color: 0x888888, transparent: true, opacity: 0.35, depthWrite: false, toneMapped: false }),
    );
    tilt.add(orbit);
  }

  if (p.id === 'earth') {
    earthBody = body;
    const cloudMat = new THREE.MeshStandardMaterial({
      color: 0xffffff, alphaMap: planetTexture('earthClouds'), transparent: true, depthWrite: false, roughness: 1, metalness: 0,
    });
    earthClouds = new THREE.Mesh(new THREE.SphereGeometry(r * 1.012, ws, hs), cloudMat);
    tilt.add(earthClouds);
    const extra = earthMaterial.userData.extra;
    loadTexture('earth_day.jpg', (t) => { earthMaterial.map = t; earthMaterial.needsUpdate = true; });
    loadTexture('earth_night.jpg', (t) => {
      earthMaterial.emissiveMap = t;
      earthMaterial.emissive.set(0xffd9a0);
      earthMaterial.emissiveIntensity = 2.4;
      earthMaterial.needsUpdate = true;
    });
    loadTexture('earth_normal.jpg', (t) => {
      earthMaterial.normalMap = t;
      earthMaterial.normalScale.set(0.8, 0.8);
      earthMaterial.needsUpdate = true;
    }, { srgb: false });
    loadTexture('earth_roughness.jpg', (t) => {
      earthMaterial.roughnessMap = t;
      earthMaterial.roughness = 1;
      earthMaterial.needsUpdate = true;
    }, { srgb: false });
    loadTexture('earth_clouds.jpg', (t) => {
      cloudMat.alphaMap = t;
      cloudMat.needsUpdate = true;
      extra.uClouds.value = t;
      extra.uCloudShadow.value = 0.5;
    }, { srgb: false });

    moonPivot = new THREE.Group();
    moonPivot.rotation.x = 5.14 * DEG;
    holder.add(moonPivot);
    const moonArm = new THREE.Group();
    moonPivot.add(moonArm);
    const mr = displayRadius(MOON.radiusKm);
    const moonMesh = new THREE.Mesh(new THREE.SphereGeometry(mr, 64, 32), surfaceMaterial('moon'));
    moonMesh.position.x = MOON_DISTANCE;
    moonArm.add(moonMesh);
    const moonPick = new THREE.Mesh(pickGeometry);
    moonPick.scale.setScalar(0.008);
    moonPick.visible = false;
    moonMesh.add(moonPick);
    const moonBody = { kind: 'moon', data: MOON, holder: moonMesh, radius: mr, au: 0 };
    moonPick.userData.body = moonBody;
    pickMeshes.push(moonPick);
    bodies.push(moonBody);
    moonPivot.userData.arm = moonArm;
  }
}

// Orbit lines
const orbitGroup = new THREE.Group();
solarRoot.add(orbitGroup);
const orbitLines = PLANETS.map((p) => {
  const line = new THREE.Line(
    new THREE.BufferGeometry(),
    new THREE.LineBasicMaterial({ color: p.color, transparent: true, opacity: 0.45, depthWrite: false, toneMapped: false }),
  );
  orbitGroup.add(line);
  return line;
});
const moonOrbit = new THREE.LineLoop(
  new THREE.BufferGeometry().setFromPoints(
    Array.from({ length: 96 }, (_, i) => new THREE.Vector3(Math.cos(i / 96 * Math.PI * 2) * MOON_DISTANCE, 0, Math.sin(i / 96 * Math.PI * 2) * MOON_DISTANCE))),
  new THREE.LineBasicMaterial({ color: 0x888888, transparent: true, opacity: 0.35, depthWrite: false, toneMapped: false }),
);
moonPivot.add(moonOrbit);

let orbitsJD = -Infinity;
function rebuildOrbits(jd) {
  orbitsJD = jd;
  PLANETS.forEach((p, i) => {
    const pts = orbitPath(p.id, jd, 512).map((v) => compress(new THREE.Vector3(v.x, v.y, v.z)));
    orbitLines[i].geometry.setFromPoints(pts);
  });
}

// Asteroid belt: lumpy, faceted rocks with Kepler-rate orbits.
const BELT_COUNT = 1600;
const rockGeometry = (() => {
  const g = new THREE.IcosahedronGeometry(1, 1);
  const pos = g.attributes.position;
  const key = (x, y, z) => Math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const k = 0.72 + 0.5 * (key(x, y, z) - Math.floor(key(x, y, z)));
    pos.setXYZ(i, x * k, y * k, z * k);
  }
  g.computeVertexNormals();
  return g;
})();
const belt = new THREE.InstancedMesh(
  rockGeometry,
  new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0, flatShading: true }),
  BELT_COUNT,
);
belt.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
const rockColor = new THREE.Color();
const beltData = Array.from({ length: BELT_COUNT }, (_, i) => {
  const a = 2.1 + Math.pow(Math.random(), 0.8) * 1.2;
  const size = 0.0005 + Math.pow(Math.random(), 3) * 0.0018;
  rockColor.setHSL(0.07 + Math.random() * 0.04, 0.08 + Math.random() * 0.15, 0.3 + Math.random() * 0.25);
  belt.setColorAt(i, rockColor);
  return {
    a,
    d: displayDistance(a) + (Math.random() - 0.5) * 0.006,
    phase: Math.random() * Math.PI * 2,
    n: (2 * Math.PI) / (365.25 * Math.pow(a, 1.5)),
    inc: (Math.random() - 0.5) * 0.25,
    node: Math.random() * Math.PI * 2,
    scale: new THREE.Vector3(size * (0.7 + Math.random() * 0.6), size * (0.6 + Math.random() * 0.5), size),
    rot: new THREE.Euler(Math.random() * 6, Math.random() * 6, Math.random() * 6),
  };
});
solarRoot.add(belt);

// ---------------------------------------------------------------------------
// Labels, selection marker, info panel
// ---------------------------------------------------------------------------

const solarLabels = [];
for (const b of bodies) {
  if (b.kind === 'moon') continue;
  const color = b.kind === 'sun' ? '#ffd27a' : '#' + new THREE.Color(b.data.color).offsetHSL(0, 0, 0.12).getHexString();
  solarLabels.push({
    sprite: makeLabel(b.kind === 'sun' ? 'Sun' : b.data.name, color),
    obj: b.holder,
    radius: b.radius * (b.data.id === 'saturn' ? 1.3 : 1),
  });
}

// Info hotspots for the other scenes: a small glowing bead you can select.
const hotspotGeometry = new THREE.SphereGeometry(0.0045, 16, 8);
function makeHotspot(position, info, color = '#ffd27a') {
  const mesh = new THREE.Mesh(hotspotGeometry, new THREE.MeshBasicMaterial({ color, toneMapped: false }));
  mesh.position.copy(position);
  const halo = new THREE.Sprite(new THREE.SpriteMaterial({
    map: glowTexture(), color, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, toneMapped: false, opacity: 0.8,
  }));
  halo.scale.setScalar(0.03);
  halo.userData.pulse = true;
  mesh.add(halo);
  const pick = new THREE.Mesh(pickGeometry);
  pick.scale.setScalar(0.02);
  pick.visible = false;
  mesh.add(pick);
  const body = { kind: 'info', data: { color: new THREE.Color(color).getHex(), ...info }, holder: mesh, radius: 0.0045 };
  pick.userData.body = body;
  return { mesh, pick, body };
}

const marker = new THREE.Mesh(
  new THREE.RingGeometry(0.92, 1, 64),
  new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85, depthTest: false, depthWrite: false }),
);
marker.renderOrder = 12;
marker.visible = false;
scene.add(marker);

const infoPanel = new TextPanel(0.27, 0.2);
infoPanel.mesh.visible = false;
scene.add(infoPanel.mesh);

let selected = null;
function select(body) {
  selected = selected === body ? null : body;
  marker.visible = infoPanel.mesh.visible = !!selected;
  infoTimer = 0;
}

const fmtInt = (n) => Math.round(n).toLocaleString('en-US');
function fmtDistance(au) {
  const km = au * 149.6e6;
  const kmText = km >= 1e9 ? (km / 1e9).toFixed(2) + ' billion km' : (km / 1e6).toFixed(1) + ' million km';
  return `${au.toFixed(2)} AU (${kmText})`;
}
function fmtPeriod(days) {
  return days > 700 ? `${(days / 365.25).toFixed(1)} Earth years` : `${days.toFixed(1)} days`;
}

function infoLines(b) {
  const d = b.data;
  const title = { text: d.name, size: 0.13, weight: 700, color: b.kind === 'sun' ? '#ffd27a' : '#' + new THREE.Color(d.color || 0xffffff).offsetHSL(0, 0, 0.15).getHexString() };
  const type = { text: d.type, size: 0.07, color: '#9aa4c0', gap: 0.05 };
  const stat = (text) => ({ text, size: 0.066, color: '#e8ecf6', gap: 0.012 });
  const fact = { text: d.fact, size: 0.066, color: '#ffd27a', weight: 500, gap: 0 };
  if (d.stats) return [title, type, ...d.stats.map(stat), fact];
  if (b.kind === 'sun') {
    return [title, type, stat('Diameter: 1,392,700 km (109 Earths)'), stat('Surface: ~5,500 °C'), stat('Age: ~4.6 billion years'), fact];
  }
  if (b.kind === 'moon') {
    return [title, type, stat(d.orbit), stat(`Orbit: ${d.periodDays} days`), stat(`Diameter: ${fmtInt(d.radiusKm * 2)} km`), fact];
  }
  const dayH = Math.abs(d.dayHours);
  const day = dayH > 48 ? `${(dayH / 24).toFixed(0)} Earth days` : `${dayH.toFixed(1)} hours`;
  return [
    title, type,
    stat(`From the Sun: ${fmtDistance(b.au)}`),
    stat(`Year: ${fmtPeriod(d.periodDays)}   ·   Day: ${day}${d.dayHours < 0 ? ' (retrograde)' : ''}`),
    stat(`Diameter: ${fmtInt(d.radiusKm * 2)} km   ·   Moons: ${d.moons}`),
    fact,
  ];
}

// ---------------------------------------------------------------------------
// Simulation clock
// ---------------------------------------------------------------------------

const SPEEDS = [
  { d: -365, t: '◀◀ 1 year / sec' },
  { d: -30, t: '◀◀ 1 month / sec' },
  { d: -7, t: '◀◀ 1 week / sec' },
  { d: -1, t: '◀◀ 1 day / sec' },
  { d: 1 / 86400, t: 'Real time' },
  { d: 1 / 24, t: '1 hour / sec' },
  { d: 1, t: '1 day / sec' },
  { d: 7, t: '1 week / sec' },
  { d: 30, t: '1 month / sec' },
  { d: 90, t: '3 months / sec' },
  { d: 365, t: '1 year / sec' },
];
// Scenes without a calendar just play their animation faster or slower.
const ANIM_SPEEDS = [
  { d: -2, t: '◀◀ Reverse 2×' },
  { d: -1, t: '◀◀ Reverse' },
  { d: 0.25, t: 'Animation 0.25×' },
  { d: 0.5, t: 'Animation 0.5×' },
  { d: 1, t: 'Animation 1×' },
  { d: 2, t: 'Animation 2×' },
  { d: 4, t: 'Animation 4×' },
  { d: 8, t: 'Animation 8×' },
];
const MIN_JD = dateToJD(Date.UTC(1800, 0, 1));
const MAX_JD = dateToJD(Date.UTC(2200, 0, 1));
let paused = false;
let jd = dateToJD(Date.now());
let anim = 0;

const speedsOf = (sc) => (sc.timeBased ? SPEEDS : ANIM_SPEEDS);
function changeSpeed(step) {
  const sc = activeScene;
  sc.speedIndex = THREE.MathUtils.clamp(sc.speedIndex + step, 0, speedsOf(sc).length - 1);
  if (paused) setPaused(false);
}
function setPaused(v) {
  paused = v;
  buttons.pause.set({ label: paused ? 'Play' : 'Pause', icon: paused ? 'play' : 'pause', active: paused });
}

// ---------------------------------------------------------------------------
// Scenes
// ---------------------------------------------------------------------------

const solarScene = {
  id: 'solar',
  title: 'Solar System',
  blurb: 'Planets where they are today',
  accent: '#ffb347',
  thumb: drawSolarThumb,
  root: solarRoot,
  radius: SYSTEM_RADIUS,
  xrScale: 0.75,
  placement: 'table',
  timeBased: true,
  defaultSpeed: 7,
  pickMeshes,
  labels: solarLabels,
  guides: orbitGroup,
  update: (dt) => updateBodies(dt),
  uniforms: () => updateShaderUniforms(),
};

function drawSolarThumb(c, w, h) {
  c.fillStyle = '#03040b';
  c.fillRect(0, 0, w, h);
  c.save();
  c.translate(w / 2, h / 2);
  c.scale(1, 0.45);
  [40, 60, 80, 110, 150, 185].forEach((r, i) => {
    c.strokeStyle = ['#b5b0a8', '#e8c987', '#5b9bff', '#d9663a', '#d8b48a', '#e6d29a'][i];
    c.globalAlpha = 0.55;
    c.lineWidth = 2;
    c.beginPath(); c.arc(0, 0, r, 0, Math.PI * 2); c.stroke();
  });
  c.restore();
  c.globalAlpha = 1;
  const g = c.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, 40);
  g.addColorStop(0, '#fff3c0'); g.addColorStop(0.4, '#ffb347'); g.addColorStop(1, 'rgba(255,120,30,0)');
  c.fillStyle = g;
  c.beginPath(); c.arc(w / 2, h / 2, 40, 0, Math.PI * 2); c.fill();
  [[0.68, 0.62, 5, '#5b9bff'], [0.3, 0.4, 9, '#d8b48a'], [0.85, 0.35, 7, '#e6d29a']].forEach(([x, y, r, col]) => {
    c.fillStyle = col; c.beginPath(); c.arc(w * x, h * y, r, 0, Math.PI * 2); c.fill();
  });
}

const sceneCtx = {
  version: ASSET_VERSION, loadTexture, makeLabel, makePoints, makePointsMaterial, PointBuffer, fbm, glowBlend,
  makeHotspot, glowTexture, makeEarthMaterial, makeAtmosphere, surfaceMaterial, planetTexture, heliocentric,
  sharedUniforms, quality: QUALITY, bloom, onSceneBuilt: () => {},
  clouds: gfx.clouds !== 'off',
};
const SCENE_LIST = [
  { id: 'solar', make: () => solarScene },
  { id: 'sun', make: () => createSunScene(sceneCtx) },
  { id: 'earth', make: () => createEarthScene(sceneCtx) },
  { id: 'galaxy', make: () => createGalaxyScene(sceneCtx) },
  { id: 'carina', make: () => createNebulaScene(sceneCtx, CARINA) },
  { id: 'pillars', make: () => createNebulaScene(sceneCtx, PILLARS) },
  { id: 'blackhole', make: () => createBlackHoleScene(sceneCtx) },
  { id: 'andromeda', make: () => createAndromedaScene(sceneCtx) },
  { id: 'supernova', make: () => createSupernovaScene(sceneCtx) },
  { id: 'quasar', make: () => createQuasarScene(sceneCtx) },
  { id: 'gigapixel', make: () => createGigapixelScene(sceneCtx) },
];
const SCENE_INFO = {
  solar: solarScene,
  sun: { title: 'The Sun', blurb: 'Granulation, flares, prominences', accent: '#ffb347', thumb: drawSunThumb },
  earth: { title: 'Earth & Moon', blurb: 'Live day & night, real phase', accent: '#5aa8ff', thumb: drawEarthThumb },
  galaxy: { title: 'Milky Way', blurb: 'Our galaxy \u00B7 you are here', accent: '#9fc2ff', thumb: `assets/textures/milkyway_thumb.jpg?v=${ASSET_VERSION}` },
  carina: { title: CARINA.title, blurb: CARINA.blurb, accent: CARINA.accent, thumb: `assets/textures/${CARINA.thumb}?v=${ASSET_VERSION}` },
  pillars: { title: PILLARS.title, blurb: PILLARS.blurb, accent: PILLARS.accent, thumb: `assets/textures/${PILLARS.thumb}?v=${ASSET_VERSION}` },
  blackhole: { title: 'Black Hole', blurb: 'Gargantua-style, ray traced', accent: '#ff8a3d', thumb: drawBlackHoleThumb },
  andromeda: { title: 'Andromeda', blurb: 'Our giant neighbour galaxy', accent: '#e8c8a0', thumb: `assets/textures/andromeda_thumb.jpg?v=${ASSET_VERSION}` },
  supernova: { title: 'Supernova', blurb: 'Cassiopeia A, exploding', accent: '#ff7a50', thumb: `assets/textures/supernova_thumb.jpg?v=${ASSET_VERSION}` },
  quasar: { title: 'Quasar', blurb: 'A black hole outshining galaxies', accent: '#9fb8ff', thumb: drawQuasarThumb },
  gigapixel: { title: 'Gigapixel', blurb: 'Hubble & Webb, fully zoomable', accent: '#7fd4ff', thumb: drawGigapixelThumb },
};
const builtScenes = new Map();
let activeScene = null;

function getScene(id) {
  if (!builtScenes.has(id)) {
    const sc = SCENE_LIST.find((s) => s.id === id).make();
    sc.speedIndex = sc.defaultSpeed ?? (sc.timeBased ? 7 : 4);
    sc.labelGroup = new THREE.Group();
    scene.add(sc.labelGroup);
    builtScenes.set(id, sc);
  }
  return builtScenes.get(id);
}

// Shaders are compiled in the background before a scene is shown, so a slow
// shader compiler (Windows translates WebGL to Direct3D, and the ray tracers
// take it a while) never freezes the page. The first scene shows at once.
let pendingScene = null;
function setScene(id, { immediate = false } = {}) {
  const next = getScene(id);
  if (activeScene === next) { pendingScene = null; pickerOpen(false); return; }
  pendingScene = id;
  if (immediate || next.compiled) { showScene(next, id); return; }
  pickerOpen(false);
  Promise.all([renderer.compileAsync(next.root, camera, scene), bloom.precompile(next.root, camera)])
    .catch((err) => console.warn('Shader precompile failed', err))
    .then(() => {
      next.compiled = true;
      if (pendingScene === id) showScene(next, id);
    });
}

function showScene(next, id) {
  pendingScene = null;
  next.compiled = true;
  if (selected) select(selected);
  if (activeScene) {
    system.remove(activeScene.root);
    activeScene.labelGroup.visible = false;
  }
  activeScene = next;
  system.add(next.root);
  next.labelGroup.visible = true;
  for (const c of cards) c.set({ active: c.sceneId === id });
  document.querySelectorAll('[data-scene]').forEach((el) => el.classList.toggle('active', el.dataset.scene === id));
  buttons.today.set({ label: next.timeBased ? 'Today' : (next.action?.label ?? '—'), icon: next.timeBased ? 'today' : 'action', disabled: !next.timeBased && !next.action });
  layoutPanel(next);
  if (typeof buildDock === 'function') buildDock(next);
  next.onEnter?.();
  statusKey = '';
  pickerOpen(false);
  if (renderer.xr.isPresenting) renderer.xr.setFoveation(foveationFor(next));
  bloom.strength = next.bloom?.strength ?? 0.7;
  bloom.threshold = next.bloom?.threshold ?? 0.55;
  recenter();
}

// ---------------------------------------------------------------------------
// Floating control panel and scene picker
// ---------------------------------------------------------------------------

const controlPanel = new THREE.Group();
scene.add(controlPanel);

// Layout, in metres. The panel is one frosted card: a header with the scene
// and what is happening, a time strip, view toggles, and (in scenes that have
// them) things you can add.
const PANEL_W = 0.4, PAD = 0.012, GAP = 0.008, ROW_H = 0.05, HEAD_H = 0.05, CAPTION_H = 0.016, PANEL_TOP = 0.085, THUMB_H = 0.058;
const glass = new GlassPanel(PANEL_W, 0.2);
controlPanel.add(glass.mesh);
const statusPanel = new TextPanel(0.37, HEAD_H);
controlPanel.add(statusPanel.mesh);

let labelsOn = true;
let guidesOn = true;
const tileW = (n) => (PANEL_W - PAD * 2 - GAP * (n - 1)) / n;
const buttons = {
  slower: new Button('Slower', () => changeSpeed(-1), tileW(4), ROW_H, 'slower'),
  pause: new Button('Pause', () => setPaused(!paused), tileW(4), ROW_H, 'pause'),
  faster: new Button('Faster', () => changeSpeed(1), tileW(4), ROW_H, 'faster'),
  today: new Button('Today', () => { if (activeScene.timeBased) jd = dateToJD(Date.now()); else activeScene.action?.run(); }, tileW(4), ROW_H, 'today'),
  scenes: new Button('Scenes', () => pickerOpen(!picker.visible), tileW(5), ROW_H, 'scenes'),
  labels: new Button('Labels', () => { labelsOn = !labelsOn; buttons.labels.set({ active: labelsOn }); }, tileW(5), ROW_H, 'labels'),
  guides: new Button('Guides', () => { guidesOn = !guidesOn; buttons.guides.set({ active: guidesOn }); }, tileW(5), ROW_H, 'guides'),
  passthrough: new Button('Passthru', () => setPassthrough(!passthroughOn), tileW(5), ROW_H, 'passthrough'),
  recenter: new Button('Recenter', () => recenter(), tileW(5), ROW_H, 'recenter'),
};
buttons.labels.set({ active: true });
buttons.guides.set({ active: true });
const timeRow = [buttons.slower, buttons.pause, buttons.faster, buttons.today];
const viewRow = [buttons.scenes, buttons.labels, buttons.guides, buttons.passthrough, buttons.recenter];
for (const b of [...timeRow, ...viewRow]) controlPanel.add(b.mesh);

// Scene objects row: built per scene from scene.objects.
const objectRow = new THREE.Group();
controlPanel.add(objectRow);
const objectButtons = new Map(); // scene -> [{ button, obj }]
function objectButtonsFor(sc) {
  if (!sc.objects?.length) return [];
  if (!objectButtons.has(sc)) {
    objectButtons.set(sc, sc.objects.map((obj) => {
      // Objects can come in groups (obj.group), each with its own caption and
      // up to obj.perRow tiles a row; picture tiles (obj.thumb) are taller.
      const inGroup = sc.objects.filter((o) => o.group === obj.group).length;
      const n = Math.max(Math.min(inGroup, obj.perRow ?? inGroup), 4);
      const button = new Button(obj.label, () => obj.run(), tileW(n), obj.thumb ? THUMB_H : ROW_H, obj.icon);
      if (obj.thumb) button.setThumb(obj.thumb);
      buttonList.push(button);
      buttonMeshes.push(button.mesh);
      return { button, obj };
    }));
  }
  return objectButtons.get(sc);
}

function placeRow(row, y) {
  const n = row.length;
  const w = tileW(Math.max(n, row === timeRow ? 4 : n));
  row.forEach((b, i) => b.mesh.position.set(-PANEL_W / 2 + PAD + w / 2 + i * (w + GAP), y, 0));
}
function layoutPanel(sc) {
  let y = PANEL_TOP - PAD;
  statusPanel.mesh.position.set(0, y - HEAD_H / 2, 0.001);
  y -= HEAD_H + GAP;
  placeRow(timeRow, y - ROW_H / 2);
  y -= ROW_H + GAP;
  placeRow(viewRow, y - ROW_H / 2);
  y -= ROW_H;
  const captions = [];
  objectRow.clear();
  const objs = objectButtonsFor(sc);
  objectRow.visible = objs.length > 0;
  const groups = [...new Set(objs.map((o) => o.obj.group))];
  for (const group of groups) {
    const items = objs.filter((o) => o.obj.group === group);
    y -= GAP;
    captions.push({ text: group || sc.objectsCaption || 'Add to the scene', y: PANEL_TOP - (y - CAPTION_H / 2) });
    y -= CAPTION_H;
    const per = items[0].obj.perRow ?? items.length;
    for (let i = 0; i < items.length; i += per) {
      if (i) y -= GAP;
      const row = items.slice(i, i + per).map((o) => o.button);
      const rh = items[i].obj.thumb ? THUMB_H : ROW_H;
      for (const b of row) objectRow.add(b.mesh);
      const w = tileW(Math.max(per, 4));
      row.forEach((b, j) => b.mesh.position.set(-PANEL_W / 2 + PAD + w / 2 + j * (w + GAP), y - rh / 2, 0));
      y -= rh;
    }
  }
  y -= PAD;
  const h = PANEL_TOP - y;
  glass.resize(PANEL_W, h);
  glass.mesh.position.set(0, PANEL_TOP - h / 2, -0.002);
  glass.set({ accent: sc.accent || '#9fc2ff', captions });
}
function syncObjectButtons() {
  for (const { button, obj } of objectButtonsFor(activeScene)) {
    button.set({ active: !!(obj.active?.() || obj.busy?.()) });
  }
}

// Frame-rate readout in the headset (hide with ?fps=0). It trails your gaze at
// the lower left so you can watch a scene and read it at the same time.
const FPS_ON = new URLSearchParams(window.location.search).get('fps') !== '0';
const fpsPanel = new TextPanel(0.2, 0.042);
fpsPanel.mesh.visible = false;
fpsPanel.mesh.renderOrder = 30;
scene.add(fpsPanel.mesh);
const fpsStats = { frames: 0, t: 0, worst: 0, snap: true };
const fpsHead = new THREE.Vector3(), fpsQuat = new THREE.Quaternion(), fpsTarget = new THREE.Vector3();
function updateFps(dt) {
  const on = FPS_ON && renderer.xr.isPresenting;
  fpsPanel.mesh.visible = on;
  if (!on) { fpsStats.snap = true; return; }
  fpsStats.frames++;
  fpsStats.t += dt;
  fpsStats.worst = Math.max(fpsStats.worst, dt);
  if (fpsStats.t >= 0.5) {
    const fps = fpsStats.frames / fpsStats.t;
    // Per eye. A projection layer says how its eyes are packed; a WebGL layer
    // holds both side by side.
    const layer = renderer.xr.getBaseLayer?.();
    let w = layer?.textureWidth ?? layer?.framebufferWidth, h = layer?.textureHeight ?? layer?.framebufferHeight;
    const packing = layer?.textureWidth ? layer.layout : 'stereo-left-right';
    if (packing === 'stereo-left-right') w /= 2;
    else if (packing === 'stereo-top-bottom') h /= 2;
    const eye = w ? `${Math.round(w)}×${Math.round(h)}` : 'n/a';
    const hz = renderer.xr.getSession()?.frameRate;
    fpsPanel.setLines([
      { text: `${fps.toFixed(1)} fps  ${(1000 / fps).toFixed(1)} ms  (worst ${(fpsStats.worst * 1000).toFixed(0)})`, size: 0.3, weight: 700, color: fps < (hz || 72) * 0.92 ? '#ffb070' : '#bff0c8' },
      { text: `eye ${eye}${hz ? ` · ${Math.round(hz)} Hz` : ''} · ${QUALITY}`, size: 0.24, color: '#c8d0e8' },
    ], { align: 'left' });
    fpsStats.frames = 0;
    fpsStats.t = 0;
    fpsStats.worst = 0;
  }
  const cam = renderer.xr.getCamera();
  cam.getWorldPosition(fpsHead);
  cam.getWorldQuaternion(fpsQuat);
  fpsTarget.set(-0.14, -0.16, -0.6).applyQuaternion(fpsQuat).add(fpsHead);
  if (fpsStats.snap) { fpsPanel.mesh.position.copy(fpsTarget); fpsStats.snap = false; }
  else fpsPanel.mesh.position.lerp(fpsTarget, 1 - Math.exp(-dt * 5));
  fpsPanel.mesh.lookAt(fpsHead);
}

// Scene picker: a grid of cards that opens above the panel.
const picker = new THREE.Group();
picker.visible = false;
controlPanel.add(picker);
const pickerTitle = new TextPanel(0.33, 0.03);
pickerTitle.setLines([{ text: 'Choose a scene', size: 0.55, weight: 700 }], { background: null });
pickerTitle.mesh.position.set(0, 0.33, 0.002);
picker.add(pickerTitle.mesh);
const pickerGlass = new GlassPanel(0.45, 0.27);
pickerGlass.mesh.position.set(0, 0.225, -0.001);
picker.add(pickerGlass.mesh);
const cards = SCENE_LIST.map((entry, i) => {
  const info = SCENE_INFO[entry.id];
  const card = new Card(info, () => setScene(entry.id));
  card.sceneId = entry.id;
  const col = i % 4, row = Math.floor(i / 4);
  card.mesh.position.set(-0.159 + col * 0.106, 0.275 - row * 0.071, 0.002);
  picker.add(card.mesh);
  return card;
});
function pickerOpen(open) {
  picker.visible = open;
  buttons.scenes.set({ active: open });
}

const buttonList = [...Object.values(buttons), ...cards];
const buttonMeshes = buttonList.map((b) => b.mesh);

let statusKey = '';
function updateStatus() {
  const sc = activeScene;
  const speed = speedsOf(sc)[sc.speedIndex];
  const speedText = paused ? 'Paused' : speed.t;
  let title;
  if (sc.timeBased) {
    const date = jdToDate(jd);
    title = date.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' });
    if (sc.id === 'earth') title += '  ' + date.toISOString().slice(11, 16) + ' UTC';
  } else {
    title = sc.statusTitle || sc.title;
  }
  syncObjectButtons();
  syncDock(sc, title, speedText);
  const key = title + speedText;
  if (key === statusKey) return;
  statusKey = key;
  // Small line: the scene and the clock. Big line: the date, or what is happening.
  const long = title.length > 34;
  statusPanel.setLines([
    { text: `${sc.title.toUpperCase()}  ·  ${speedText}`, size: 0.2, weight: 700, color: paused ? '#ffd27a' : sc.accent || '#9fc2ff', gap: 0.04 },
    { text: title, size: long ? 0.24 : 0.34, weight: 700 },
  ], { align: 'left', background: null });
}

// ---------------------------------------------------------------------------
// Picking
// ---------------------------------------------------------------------------

const raycaster = new THREE.Raycaster();
const tmpMat = new THREE.Matrix4();

function rayFromObject(obj) {
  tmpMat.identity().extractRotation(obj.matrixWorld);
  raycaster.ray.origin.setFromMatrixPosition(obj.matrixWorld);
  raycaster.ray.direction.set(0, 0, -1).applyMatrix4(tmpMat);
}

function pick() {
  if (controlPanel.visible) {
    const shown = buttonMeshes.filter((m) => m.parent?.visible);
    const hits = raycaster.intersectObjects(shown, false);
    if (hits.length) return { button: hits[0].object.userData.button, point: hits[0].point, distance: hits[0].distance };
  }
  const hits = raycaster.intersectObjects(activeScene.pickMeshes, false);
  if (hits.length) {
    // Prefer the body whose centre is closest to the ray (helps with Earth/Moon).
    let best = hits[0];
    let bestD = Infinity;
    const c = new THREE.Vector3();
    for (const h of hits) {
      const geo = h.object.geometry;
      if (!geo.boundingSphere) geo.computeBoundingSphere();
      const radius = geo.boundingSphere.radius * h.object.getWorldScale(c).x;
      h.object.getWorldPosition(c);
      const d = Math.sqrt(raycaster.ray.distanceSqToPoint(c)) / radius;
      if (d < bestD) { bestD = d; best = h; }
    }
    return { body: best.object.userData.body, point: best.point, distance: best.distance };
  }
  return null;
}

// ---------------------------------------------------------------------------
// XR input: rays, select (trigger / pinch), grab, two-hand scale & rotate
// ---------------------------------------------------------------------------

const UP = new THREE.Vector3(0, 1, 0);
const rayGeometry = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, -1)]);

const inputs = [0, 1].map((index) => {
  const controller = renderer.xr.getController(index);
  const ray = new THREE.Line(rayGeometry, new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.55 }));
  controller.add(ray);
  const cursor = new THREE.Mesh(new THREE.SphereGeometry(0.004, 12, 8),
    new THREE.MeshBasicMaterial({ color: 0xffffff, depthTest: false, transparent: true }));
  cursor.renderOrder = 30;
  cursor.visible = false;
  scene.add(cursor);
  scene.add(controller);
  const st = {
    index, controller, ray, cursor, source: null, grab: new Set(), hit: null,
    pressStart: new THREE.Vector3(), stickLatch: false, prevA: false, prevB: false,
  };
  controller.addEventListener('connected', (e) => { st.source = e.data; });
  controller.addEventListener('disconnected', () => { st.source = null; st.grab.clear(); resetGrab(); st.cursor.visible = false; });
  controller.addEventListener('selectstart', () => onSelectStart(st));
  controller.addEventListener('selectend', () => onSelectEnd(st));
  controller.addEventListener('squeezestart', () => startGrab(st, 'squeeze'));
  controller.addEventListener('squeezeend', () => endGrab(st, 'squeeze'));
  return st;
});

function buzz(st, intensity = 0.35, ms = 25) {
  try { st.source?.gamepad?.hapticActuators?.[0]?.pulse?.(intensity, ms); } catch { /* not supported */ }
}

function controllerPos(st, out = new THREE.Vector3()) {
  return out.setFromMatrixPosition(st.controller.matrixWorld);
}

function onSelectStart(st) {
  rayFromObject(st.controller);
  const hit = pick();
  if (hit?.button) { hit.button.press(); buzz(st, 0.5, 30); return; }
  if (hit?.body) { select(hit.body); buzz(st, 0.4, 30); return; }
  controllerPos(st, st.pressStart);
  startGrab(st, 'select');
}

function onSelectEnd(st) {
  if (!st.grab.has('select')) return;
  // A quick pinch/click on empty space (without dragging) clears the selection.
  if (controllerPos(st).distanceTo(st.pressStart) < 0.01 && grabbers().length === 1 && selected) select(selected);
  endGrab(st, 'select');
}

const grabbers = () => inputs.filter((s) => s.grab.size > 0);
const grabBase = { pos: new THREE.Vector3(), scale: 1, yaw: 0, a: new THREE.Vector3(), mid: new THREE.Vector3(), dist: 1, angle: 0, offset: new THREE.Vector3() };

function startGrab(st, reason) {
  st.grab.add(reason);
  buzz(st, 0.2, 15);
  resetGrab();
}
function endGrab(st, reason) {
  if (!st.grab.delete(reason)) return;
  resetGrab();
}
function imageGrab(start) {
  const sc = activeScene;
  if (!sc?.handleGrab || !renderer.xr.isPresenting) return false;
  const head = renderer.xr.getCamera().getWorldPosition(new THREE.Vector3());
  sc.handleGrab(grabbers().slice(0, 2).map((st) => controllerPos(st)), head, start);
  return true;
}
function resetGrab() {
  if (imageGrab(true)) return;
  const g = grabbers();
  grabBase.pos.copy(system.position);
  grabBase.scale = system.scale.x;
  grabBase.yaw = system.rotation.y;
  if (g.length === 1) controllerPos(g[0], grabBase.a);
  if (g.length >= 2) {
    const a = controllerPos(g[0]), b = controllerPos(g[1]);
    grabBase.mid.addVectors(a, b).multiplyScalar(0.5);
    grabBase.dist = Math.max(a.distanceTo(b), 0.01);
    grabBase.angle = Math.atan2(b.x - a.x, b.z - a.z);
    grabBase.offset.subVectors(system.position, grabBase.mid);
  }
}
function updateGrab() {
  if (imageGrab(false)) return;
  const g = grabbers();
  if (g.length === 1) {
    system.position.copy(grabBase.pos).add(controllerPos(g[0]).sub(grabBase.a));
  } else if (g.length >= 2) {
    const a = controllerPos(g[0]), b = controllerPos(g[1]);
    const mid = a.clone().add(b).multiplyScalar(0.5);
    const s = THREE.MathUtils.clamp(grabBase.scale * a.distanceTo(b) / grabBase.dist, 0.15, 8);
    let dyaw = Math.atan2(b.x - a.x, b.z - a.z) - grabBase.angle;
    dyaw = Math.atan2(Math.sin(dyaw), Math.cos(dyaw));
    system.scale.setScalar(s);
    system.rotation.y = grabBase.yaw + dyaw;
    system.position.copy(grabBase.offset).applyAxisAngle(UP, dyaw).multiplyScalar(s / grabBase.scale).add(mid);
  }
}

function updateGamepads(dt) {
  for (const st of inputs) {
    const gp = st.source?.gamepad;
    if (!gp || st.source.hand) continue;
    const x = gp.axes[2] ?? 0, y = gp.axes[3] ?? 0;
    if (activeScene.panBy) {
      // Image viewer: left stick pans, right stick zooms (forward = in).
      const dead = (v) => (Math.abs(v) < 0.15 ? 0 : (v - Math.sign(v) * 0.15) / 0.85);
      if (st.source.handedness === 'left') activeScene.panBy(dead(x) * dt * 1.4, dead(y) * dt * 1.4);
      else activeScene.zoomBy(Math.exp(dead(y) * dt * 1.8));
    } else {
      if (!st.stickLatch && Math.abs(x) > 0.7) { st.stickLatch = true; changeSpeed(x > 0 ? 1 : -1); buzz(st, 0.3, 20); }
      if (Math.abs(x) < 0.3) st.stickLatch = false;
      if (Math.abs(y) > 0.2 && grabbers().length < 2) {
        const s = THREE.MathUtils.clamp(system.scale.x * Math.exp(-y * dt * 1.2), 0.15, 8);
        system.scale.setScalar(s);
        resetGrab();
      }
    }
    const a = !!gp.buttons[4]?.pressed, b = !!gp.buttons[5]?.pressed;
    if (a && !st.prevA) buttons.labels.press();
    if (b && !st.prevB) buttons.pause.press();
    const stick = !!gp.buttons[3]?.pressed;
    if (stick && !st.prevStick) buttons.passthrough.press();
    st.prevA = a; st.prevB = b; st.prevStick = stick;
  }
}

// ---------------------------------------------------------------------------
// Desktop mouse input
// ---------------------------------------------------------------------------

const mouse = new THREE.Vector2();
let mouseInside = false;
let downAt = null;
const pointerRay = new THREE.Object3D();
function setMouse(e) {
  mouse.set((e.clientX / window.innerWidth) * 2 - 1, -(e.clientY / window.innerHeight) * 2 + 1);
}
renderer.domElement.addEventListener('pointermove', (e) => { setMouse(e); mouseInside = true; });
renderer.domElement.addEventListener('pointerleave', () => { mouseInside = false; });
renderer.domElement.addEventListener('pointerdown', (e) => { downAt = [e.clientX, e.clientY]; });
renderer.domElement.addEventListener('pointerup', (e) => {
  if (!downAt || Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) > 6) return;
  setMouse(e);
  raycaster.setFromCamera(mouse, camera);
  const hit = pick();
  if (hit?.button) hit.button.press();
  else if (hit?.body) select(hit.body);
  else if (selected) select(selected);
});

// ---------------------------------------------------------------------------
// Placement & session handling
// ---------------------------------------------------------------------------

const viewPos = new THREE.Vector3();
const viewDir = new THREE.Vector3();

function viewer() {
  return renderer.xr.isPresenting ? renderer.xr.getCamera() : camera;
}

function recenter() {
  const sc = activeScene;
  const table = sc.placement === 'table';
  system.rotation.set(0, 0, 0);
  if (!renderer.xr.isPresenting) {
    system.position.copy(DEFAULT_POS);
    system.scale.setScalar(1);
    const R = sc.radius;
    // A tall phone screen is narrow: step back so the whole scene fits across,
    // and aim a little low so it sits above the control bar.
    const fit = IS_MOBILE ? Math.min(Math.max(0.7 / camera.aspect, 1), 1.5) : 1;
    camera.position.set(0, DEFAULT_POS.y + (table ? R * 0.95 : R * 0.15) * fit, (table ? R * 1.85 : R * 2.3) * fit);
    controls.target.copy(DEFAULT_POS);
    if (IS_MOBILE && camera.aspect < 1) {
      controls.target.y -= R * 0.1 * fit;
      camera.position.y -= R * 0.1 * fit;
    }
    controls.update();
  } else {
    const cam = renderer.xr.getCamera();
    cam.getWorldPosition(viewPos);
    cam.getWorldDirection(viewDir);
    viewDir.y = 0;
    if (viewDir.lengthSq() < 1e-6) viewDir.set(0, 0, -1);
    viewDir.normalize();
    system.scale.setScalar(sc.xrScale);
    // Face the scene towards you.
    system.rotation.y = Math.atan2(-viewDir.x, -viewDir.z);
    const r = sc.radius * sc.xrScale;
    if (table) {
      // Hover below eye level so you look down on it: the god's-eye view.
      system.position.copy(viewPos).addScaledVector(viewDir, 0.35 + r);
      system.position.y = Math.max(viewPos.y - 0.55, 0.45);
    } else {
      system.position.copy(viewPos).addScaledVector(viewDir, 0.45 + r * 0.9);
      system.position.y = viewPos.y - 0.12;
    }
  }
  panelSnap = true;
  resetGrab();
  sc.onRecenter?.();
}

let placeFrames = -1;
const overlay = document.getElementById('overlay');
const enterButton = document.getElementById('enter');
const statusText = document.getElementById('xr-status');

// Passthrough on: your room is the backdrop. Off: the starry sky and Milky Way
// surround you and the room disappears, like full VR. Remembered between visits.
let passthroughOn = localStorage.getItem('astro-passthrough') !== 'off';
// VR sessions have no camera feed, so space always surrounds you there.
const passthroughActive = () => passthroughOn && sessionMode !== 'immersive-vr';
function applyPassthrough() {
  buttons.passthrough.set({ active: passthroughActive() });
  if (!renderer.xr.isPresenting) return;
  scene.background = passthroughActive() ? null : SPACE_BG;
  sky.visible = !passthroughActive();
}
function setPassthrough(on) {
  if (sessionMode === 'immersive-vr') return;
  passthroughOn = on;
  try { localStorage.setItem('astro-passthrough', on ? 'on' : 'off'); } catch {}
  applyPassthrough();
}
applyPassthrough();

// Foveation only pays on the headset's own GPU; a PC renders everything sharp.
function foveationFor(sc) {
  if (gfx.foveation != null && gfx.foveation !== 'auto') return Number(gfx.foveation);
  return IS_STANDALONE ? (sc.foveation ?? 0.5) : 0;
}

// Flight recorder: each step of entering a session is saved as it happens, so
// if the page freezes, the next visit can show how far it got.
const XRLOG_KEY = 'astro-xr-log';
let xrT0 = 0, xrFrames = 0, xrLastLog = 0;
function gpuName() {
  try {
    const gl = renderer.getContext();
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
  } catch { return 'unknown'; }
}
function xrLog(step, extra = {}, reset = false) {
  try {
    const d = reset ? {} : JSON.parse(localStorage.getItem(XRLOG_KEY) || '{}');
    d.steps = d.steps || [];
    d.steps.push(`${step} (${((performance.now() - xrT0) / 1000).toFixed(1)}s)`);
    if (d.steps.length > 14) d.steps.splice(2, d.steps.length - 14);
    Object.assign(d, extra);
    localStorage.setItem(XRLOG_KEY, JSON.stringify(d));
  } catch {}
}

async function startXR(mode) {
  try {
    xrT0 = performance.now(); xrFrames = 0; xrLastLog = 0;
    xrLog('requesting session', { mode, scene: activeScene.id, gpu: gpuName(), when: new Date().toISOString(), ended: false }, true);
    const session = await navigator.xr.requestSession(mode, {
      requiredFeatures: ['local-floor'],
      optionalFeatures: ['hand-tracking'],
    });
    xrLog('session granted');
    sessionMode = mode;
    session.addEventListener('end', onSessionEnd);
    renderer.xr.setFramebufferScaleFactor(gfx.resolution && gfx.resolution !== 'auto' ? Number(gfx.resolution) : (IS_STANDALONE ? 1.25 : 1.0));
    // Chrome's WebXR Layers path freezes some PC runtimes ("page isn't
    // responding" on entering VR). On a PC, hide it while three.js sets up,
    // so it uses a classic XRWebGLLayer. ?xrlayers=1 keeps layers.
    const hideLayers = !IS_STANDALONE && !/[?&]xrlayers=1/.test(location.search)
      && typeof XRWebGLBinding !== 'undefined' && 'createProjectionLayer' in XRWebGLBinding.prototype;
    const layersDesc = hideLayers ? Object.getOwnPropertyDescriptor(XRWebGLBinding.prototype, 'createProjectionLayer') : null;
    if (layersDesc?.configurable) delete XRWebGLBinding.prototype.createProjectionLayer;
    try {
      await renderer.xr.setSession(session);
    } finally {
      if (layersDesc?.configurable) Object.defineProperty(XRWebGLBinding.prototype, 'createProjectionLayer', layersDesc);
    }
    const layer = renderer.xr.getBaseLayer();
    xrLog('session set up', {
      framebuffer: layer && 'framebufferWidth' in layer ? `${layer.framebufferWidth}x${layer.framebufferHeight} (classic layer)`
        : layer ? `${layer.textureWidth}x${layer.textureHeight} (projection layer)` : 'none',
    });
    renderer.xr.setFoveation(foveationFor(activeScene));
    controls.enabled = false;
    applyPassthrough();
    overlay.classList.add('hidden');
    placeFrames = 0;
    pickerOpen(true);
  } catch (err) {
    console.error(err);
    xrLog(`failed: ${err.message}`, { ended: true });
    sessionMode = null;
    statusText.textContent = `Could not start ${mode === 'immersive-vr' ? 'VR' : 'mixed reality'}: ${err.message}`;
  }
}

function onSessionEnd() {
  xrLog(`ended normally after ${xrFrames} frames`, { ended: true });
  sessionMode = null;
  applyPassthrough();
  scene.background = SPACE_BG;
  sky.visible = true;
  controls.enabled = true;
  overlay.classList.remove('hidden');
  inputs.forEach((st) => { st.grab.clear(); st.cursor.visible = false; });
  recenter();
}

const enterVRButton = document.getElementById('enter-vr');

// Problems surface on the landing page rather than as a silent hang.
function reportProblem(msg) {
  statusText.textContent = msg;
  overlay.classList.remove('hidden');
}
window.addEventListener('error', (e) => reportProblem(`Error: ${e.message}`));
window.addEventListener('unhandledrejection', (e) => reportProblem(`Error: ${e.reason?.message ?? e.reason}`));
renderer.domElement.addEventListener('webglcontextlost', (e) => {
  e.preventDefault();
  reportProblem('The graphics context was lost (the GPU reset or switched). Reload the page; on a laptop, set the browser to use the high-performance GPU in Windows Graphics settings.');
});
// A button to fold the panel away and look at the scene, mainly for phones.
const panelToggle = document.createElement('button');
panelToggle.id = 'panel-toggle';
panelToggle.textContent = 'Hide menu';
panelToggle.addEventListener('click', () => {
  const folded = document.body.classList.toggle('panel-folded');
  panelToggle.textContent = folded ? 'Menu' : 'Hide menu';
});
document.body.appendChild(panelToggle);
if (IS_APP) {
  statusText.textContent = 'Drag to turn the view, pinch to zoom, tap a planet to select it. Tap “Hide menu” to see the whole scene.';
} else if (navigator.xr) {
  Promise.all([
    navigator.xr.isSessionSupported('immersive-ar').catch(() => false),
    navigator.xr.isSessionSupported('immersive-vr').catch(() => false),
  ]).then(([ar, vr]) => {
    if (ar) enterButton.disabled = false;
    if (vr) {
      enterVRButton.hidden = false;
      enterVRButton.textContent = IS_STANDALONE ? 'Enter VR (no passthrough)' : 'Enter PC VR';
    }
    if (ar) {
      statusText.textContent = 'Ready. Put on your headset and step in.';
    } else if (vr) {
      enterButton.hidden = true;
      enterVRButton.classList.add('primary');
      statusText.textContent = 'PC VR ready: your GPU renders the scenes and streams them to the headset (Virtual Desktop, Air Link or SteamVR). Mixed reality needs the Meta Quest Browser.';
    } else {
      statusText.textContent = 'Mixed reality isn’t available in this browser. Open this page in the Meta Quest Browser, or connect a headset to this PC (Virtual Desktop, Air Link or SteamVR) for PC VR. Meanwhile, explore the desktop preview.';
    }
  });
} else {
  statusText.textContent = window.isSecureContext
    ? 'WebXR isn’t supported here. Open this page in the Meta Quest Browser. Meanwhile, explore the desktop preview.'
    : 'WebXR needs HTTPS. Serve this page over https:// (or localhost) and open it in the Meta Quest Browser.';
}
enterButton.addEventListener('click', () => startXR('immersive-ar'));
enterVRButton.addEventListener('click', () => startXR('immersive-vr'));

const loadingText = document.getElementById('loading');
loadingManager.onProgress = (url, loaded, total) => {
  loadingText.textContent = `Loading high-resolution textures\u2026 ${loaded} / ${total}`;
};
loadingManager.onLoad = () => { loadingText.textContent = 'High-resolution textures loaded.'; };

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// ---------------------------------------------------------------------------
// Frame loop
// ---------------------------------------------------------------------------

const timer = new THREE.Timer();
const v = new THREE.Vector3();
const w = new THREE.Vector3();
const camPos = new THREE.Vector3();
const dummy = new THREE.Object3D();
let elapsed = 0;
let infoTimer = 0;
let panelSnap = true;
const hoveredButtons = new Set();
const tmpV2 = new THREE.Vector2();

function updateBodies(dt) {
  const days = paused ? 0 : SPEEDS[solarScene.speedIndex].d;
  for (const b of bodies) {
    if (b.kind !== 'planet') continue;
    heliocentric(b.data.id, jd, v);
    b.au = v.length();
    b.holder.position.copy(compress(v));
    // Spin, capped so fast-forwarding doesn't turn into a strobe.
    const rate = days * 2 * Math.PI * 24 / b.data.dayHours;
    b.spinner.rotation.y += Math.sign(rate) * Math.min(Math.abs(rate), 2.5) * dt;
  }
  earthClouds.rotation.y += Math.sign(days) * Math.min(Math.abs(days * 2 * Math.PI * 1.05), 2.8) * dt;
  earthMaterial.userData.extra.uCloudOffset.value = (earthClouds.rotation.y - earthBody.spinner.rotation.y) / (2 * Math.PI);
  sunMesh.rotation.y += Math.sign(days) * Math.min(Math.abs(days * 2 * Math.PI / 25.4), 0.6) * dt;

  // Moon: placed by phase, so new/full moons line up with the real sky.
  const e = earthBody.holder.position;
  const earthLon = Math.atan2(-e.z, e.x);
  const phase = (((jd - 2451550.1) / 29.530588853) % 1 + 1) % 1;
  const lon = earthLon + Math.PI + phase * 2 * Math.PI;
  moonPivot.userData.arm.rotation.y = lon;

  // Asteroid belt
  const t = jd - J2000;
  for (let i = 0; i < BELT_COUNT; i++) {
    const a = beltData[i];
    const ang = a.phase + a.n * t;
    dummy.position.set(Math.cos(ang) * a.d, Math.sin(ang - a.node) * a.inc * a.d * 0.5, -Math.sin(ang) * a.d);
    dummy.rotation.copy(a.rot);
    dummy.rotation.y += ang * 3;
    dummy.scale.copy(a.scale);
    dummy.updateMatrix();
    belt.setMatrixAt(i, dummy.matrix);
  }
  belt.instanceMatrix.needsUpdate = true;

  if (Math.abs(jd - orbitsJD) > 3650) rebuildOrbits(jd);
}

const ringNormal = new THREE.Vector3();
const tmpQuat = new THREE.Quaternion();
function updateShaderUniforms() {
  const s = system.scale.x;
  sunMesh.getWorldPosition(sharedUniforms.uSun.value);
  saturnBody.spinner.getWorldPosition(ringUniforms.uRingCenter.value);
  saturnRing.parent.getWorldQuaternion(tmpQuat);
  ringUniforms.uRingNormal.value.copy(ringNormal.set(0, 1, 0).applyQuaternion(tmpQuat));
  ringUniforms.uRingInner.value = saturnRing.userData.inner * s;
  ringUniforms.uRingOuter.value = saturnRing.userData.outer * s;
  ringUniforms.uPlanetRadius.value = saturnBody.radius * s;
}

function updateOverlays(dt) {
  const s = system.scale.x;
  const sc = activeScene;
  if (sc === solarScene) corona.lookAt(camPos);

  // Labels hover just above each object.
  sc.labelGroup.visible = labelsOn;
  if (labelsOn) {
    for (const l of sc.labels) {
      if (!l.sprite.parent) sc.labelGroup.add(l.sprite);
      l.sprite.visible = !l.hidden && (!l.guide || guidesOn);
      if (!l.sprite.visible) continue;
      l.obj.getWorldPosition(v);
      l.sprite.position.set(v.x, v.y + l.radius * s + 0.006, v.z);
      const dist = camPos.distanceTo(v);
      const k = THREE.MathUtils.clamp(dist / 0.8, 0.5, 2.5);
      l.sprite.scale.set(l.sprite.userData.w ??= l.sprite.scale.x, l.sprite.userData.h ??= l.sprite.scale.y, 1).multiplyScalar(k);
    }
  }
  if (sc.guides) sc.guides.visible = guidesOn;

  if (selected) {
    selected.holder.getWorldPosition(v);
    const r = selected.radius * s;
    marker.position.copy(v);
    marker.scale.setScalar(r * 1.5 + 0.004);
    marker.lookAt(camPos);
    marker.material.opacity = 0.6 + 0.3 * Math.sin(elapsed * 4);

    infoTimer -= dt;
    if (infoTimer <= 0) { infoPanel.setLines(infoLines(selected), { align: 'left' }); infoTimer = 0.25; }
    const above = selected.kind === 'sun' ? r + 0.12 : r * (selected.data.id === 'saturn' ? 2.3 : 1) + 0.11;
    infoPanel.mesh.position.set(v.x, v.y + above, v.z);
    infoPanel.mesh.lookAt(camPos);
  }

  // Control panel: in the headset it hangs at a comfortable reading spot just
  // in front of you (lazily following as you walk around the model); on
  // desktop it sits at the front edge of the model.
  w.subVectors(camPos, system.position);
  w.y = 0;
  const horiz = w.length();
  if (horiz > 1e-4) w.divideScalar(horiz); else w.set(0, 0, 1);
  if (renderer.xr.isPresenting) {
    // Ahead and to the lower left, so it never blocks your view of the model.
    v.copy(camPos).addScaledVector(w, -Math.min(0.4, horiz * 0.8));
    v.x -= w.z * 0.28;
    v.z += w.x * 0.28;
    v.y = camPos.y - 0.36;
  } else {
    v.copy(system.position).addScaledVector(w, sc.radius * s * 0.75);
    v.y = system.position.y - (sc.placement === 'table' ? 0.06 : sc.radius * s * 0.75);
  }
  // Hands: turn your left palm towards you and the panel comes to your hand.
  const wrist = renderer.xr.isPresenting ? leftPalmUp() : null;
  if (wrist) {
    // Above the hand, smaller, picked from the other hand's ray.
    panelTarget.copy(wrist).add(v.set(0, 0.14, 0));
    controlPanel.position.lerp(panelTarget, wasOnWrist ? 1 - Math.exp(-dt * 12) : 1);
    controlPanel.scale.setScalar(0.75);
    wasOnWrist = true;
  } else {
    if (wasOnWrist) { panelSnap = true; wasOnWrist = false; }
    controlPanel.scale.setScalar(1);
    if (panelSnap || panelTarget.distanceTo(v) > 0.2) panelTarget.copy(v);
    if (panelSnap) { controlPanel.position.copy(panelTarget); panelSnap = false; }
    else controlPanel.position.lerp(panelTarget, 1 - Math.exp(-dt * 3));
  }
  controlPanel.lookAt(camPos);
}
const panelTarget = new THREE.Vector3();
let wasOnWrist = false;
let palmUp = false;
const hands = [0, 1].map((i) => { const h = renderer.xr.getHand(i); scene.add(h); return h; });
const hA = new THREE.Vector3(), hB = new THREE.Vector3(), hW = new THREE.Vector3(), hN = new THREE.Vector3();
// The left hand's wrist position while its palm faces you, else null.
function leftPalmUp() {
  const st = inputs.find((x) => x.source?.hand && x.source.handedness === 'left');
  const j = st && hands[st.index].joints;
  const wr = j?.wrist, ix = j?.['index-finger-metacarpal'], pk = j?.['pinky-finger-metacarpal'];
  if (!wr || !ix || !pk || !wr.visible) { palmUp = false; return null; }
  wr.getWorldPosition(hW);
  ix.getWorldPosition(hA).sub(hW);
  pk.getWorldPosition(hB).sub(hW);
  hN.crossVectors(hA, hB).normalize();               // out of the left palm
  const facing = hN.dot(hA.subVectors(camPos, hW).normalize());
  // Hysteresis, and stay open while the other hand is pointing at it.
  if (!palmUp && facing > 0.55) palmUp = true;
  else if (palmUp && facing < 0.25 && hoveredButtons.size === 0) palmUp = false;
  return palmUp ? hW : null;
}

function updatePointers() {
  hoveredButtons.clear();
  if (renderer.xr.isPresenting) {
    for (const st of inputs) {
      const active = !!st.source && st.source.targetRayMode !== 'screen';
      st.controller.visible = active;
      if (!active) { st.cursor.visible = false; continue; }
      rayFromObject(st.controller);
      const hit = pick();
      const grabbing = st.grab.size > 0;
      st.ray.material.color.set(grabbing ? 0xffd27a : hit ? 0x9fc2ff : 0xffffff);
      st.ray.scale.z = hit ? hit.distance : 0.6;
      st.cursor.visible = !!hit;
      if (hit) {
        st.cursor.position.copy(hit.point);
        if (hit.button) hoveredButtons.add(hit.button);
      }
    }
  } else if (mouseInside) {
    raycaster.setFromCamera(mouse, camera);
    const hit = pick();
    if (hit?.button) hoveredButtons.add(hit.button);
    renderer.domElement.style.cursor = hit ? 'pointer' : 'grab';
  }
  for (const b of buttonList) b.set({ hovered: hoveredButtons.has(b) });
}

renderer.setAnimationLoop(() => {
  timer.update();
  const dt = Math.min(timer.getDelta(), 0.1);
  elapsed += dt;
  sunMaterial.uniforms.uTime.value = elapsed;
  corona.material.uniforms.uTime.value = elapsed;
  sunChromo.material.uniforms.uTime.value = elapsed;
  sunProm.uniforms.uTime.value = elapsed;

  sharedUniforms.uTime.value = elapsed;
  sharedUniforms.uViewportH.value = renderer.xr.isPresenting
    ? (renderer.xr.getSession()?.renderState.baseLayer?.framebufferHeight ?? 1600)
    : renderer.getDrawingBufferSize(tmpV2).y;
  if (!paused && activeScene.timeBased) {
    jd = THREE.MathUtils.clamp(jd + SPEEDS[activeScene.speedIndex].d * dt, MIN_JD, MAX_JD);
  }

  if (renderer.xr.isPresenting) {
    if (placeFrames >= 0 && ++placeFrames > 3) { placeFrames = -1; recenter(); }
    for (const st of inputs) st.controller.updateMatrixWorld(true);
    updateGamepads(dt);
    updateGrab();
  } else {
    controls.update();
  }

  viewer().getWorldPosition(camPos);
  const sc = activeScene;
  const animDt = paused ? 0 : speedsOf(sc)[sc.speedIndex].d * dt;
  if (!sc.timeBased) anim += animDt;
  system.updateMatrixWorld(true);
  sc.update(dt, { jd, anim, animDt, camPos, guides: guidesOn, elapsed, sky: milkyWay,
    passthrough: renderer.xr.isPresenting && passthroughActive() });
  system.updateMatrixWorld(true);
  sc.uniforms?.();
  updateOverlays(dt);
  scene.updateMatrixWorld();
  updatePointers();
  for (const b of buttonList) b.update(dt);
  updateStatus();
  updateFps(dt);

  const logFrame = renderer.xr.isPresenting && (++xrFrames <= 3 || xrFrames === 10 || xrFrames === 60
    || performance.now() - xrLastLog > 3000);
  if (logFrame) xrLog(`frame ${xrFrames} start`);
  bloom.render(camera);
  renderer.render(scene, camera);
  if (logFrame) {
    xrLastLog = performance.now();
    xrLog(`frame ${xrFrames} drawn (${(dt * 1000).toFixed(0)} ms since last)`);
  }
});

// Show the GPU in use, and how the last session went if it did not end cleanly.
{
  const diag = document.getElementById('diag');
  let text = `GPU: ${gpuName()} · graphics: ${QUALITY}`;
  try {
    const d = JSON.parse(localStorage.getItem(XRLOG_KEY) || 'null');
    if (d && !d.ended) {
      text += `\nLast ${d.mode === 'immersive-vr' ? 'VR' : 'MR'} session (${d.scene}, ${d.when?.slice(0, 16).replace('T', ' ')}) stopped without ending.`
        + `\nIts GPU: ${d.gpu} · headset image: ${d.framebuffer ?? 'n/a'}`
        + `\nLast steps: ${d.steps.slice(-5).join(' → ')}`;
    }
  } catch {}
  diag.textContent = text;
}

rebuildOrbits(jd);

// Graphics settings on the landing page. Resolution applies the next time you
// enter; quality rebuilds the scenes, so it reloads the page.
for (const sel of document.querySelectorAll('#gfx select')) {
  const key = sel.dataset.key;
  sel.value = gfx[key] ?? 'auto';
  sel.addEventListener('change', () => {
    gfx[key] = sel.value;
    try { localStorage.setItem(GFX_KEY, JSON.stringify(gfx)); } catch {}
    if (key === 'quality') location.reload();
    if (key === 'clouds') {
      sceneCtx.clouds = sel.value !== 'off';
      const c = builtScenes.get('blackhole')?.objects?.find((o) => o.id === 'clouds');
      if (c && c.active() !== sceneCtx.clouds) c.run();
    }
    if (key === 'bloom') bloom.enabled = sel.value === 'on' ? true : sel.value === 'off' ? false : HIGH;
    if (key === 'foveation' && renderer.xr.isPresenting) renderer.xr.setFoveation(foveationFor(activeScene));
  });
}

// ---------------------------------------------------------------------------
// Phone controls: on a phone or tablet (not in XR) the floating 3D panel is
// hidden and the same buttons sit in an HTML bar along the bottom.
// ---------------------------------------------------------------------------
const dock = document.createElement('div');
dock.id = 'dock';
dock.hidden = !IS_MOBILE;
document.body.appendChild(dock);
if (IS_MOBILE) document.body.classList.add('mobile');
const iconCache = new Map();
function iconURL(name) {
  if (!name) return null;
  if (!iconCache.has(name)) {
    const c = document.createElement('canvas');
    c.width = c.height = 48;
    drawIcon(c.getContext('2d'), name, 24, 24, 34, '#ffffff');
    iconCache.set(name, c.toDataURL());
  }
  return iconCache.get(name);
}
let dockItems = []; // { el, button?, obj? }
function dockButton(label, icon, onClick, thumb) {
  const el = document.createElement('button');
  el.className = thumb ? 'dock-btn thumb' : 'dock-btn';
  if (thumb) el.style.backgroundImage = `url("${thumb}")`;
  else if (icon) { const i = document.createElement('img'); i.src = iconURL(icon); i.alt = ''; el.appendChild(i); }
  const t = document.createElement('span');
  t.textContent = label;
  el.appendChild(t);
  el.addEventListener('click', onClick);
  return el;
}
function buildDock(sc) {
  if (!IS_MOBILE) return;
  dock.replaceChildren();
  dockItems = [];
  const head = document.createElement('div');
  head.className = 'dock-head';
  head.innerHTML = '<small></small><strong></strong>';
  dock.appendChild(head);
  const row = (cls) => { const r = document.createElement('div'); r.className = 'dock-row ' + (cls || ''); dock.appendChild(r); return r; };
  const main = row();
  if (sc.id === 'gigapixel') main.hidden = true;
  // Pictures have no clock, labels or guides; their View row has the rest.
  const still = sc.id === 'gigapixel';
  const list = still ? []
    : [buttons.slower, buttons.pause, buttons.faster, ...(sc.timeBased || sc.action ? [buttons.today] : []), buttons.labels, buttons.guides, buttons.recenter];
  for (const b of list) {
    const el = dockButton(b.label, b.icon, () => b.action());
    main.appendChild(el);
    dockItems.push({ el, button: b });
  }
  const objs = sc.objects || [];
  for (const group of [...new Set(objs.map((o) => o.group))]) {
    const cap = document.createElement('div');
    cap.className = 'dock-cap';
    cap.textContent = group || sc.objectsCaption || 'Add to the scene';
    dock.appendChild(cap);
    const r = row('scroll');
    for (const obj of objs.filter((o) => o.group === group)) {
      const el = dockButton(obj.label, obj.icon, () => obj.run(), obj.thumb);
      r.appendChild(el);
      dockItems.push({ el, obj });
    }
  }
  statusKeyDock = '';
}
let statusKeyDock = '';
function syncDock(sc, title, speedText) {
  if (!IS_MOBILE) return;
  controlPanel.visible = renderer.xr.isPresenting;
  for (const it of dockItems) {
    const on = it.button ? it.button.active : !!(it.obj.active?.() || it.obj.busy?.());
    if (it.el.classList.contains('on') !== on) it.el.classList.toggle('on', on);
    if (it.button && it.el.lastChild.textContent !== it.button.label) {
      it.el.lastChild.textContent = it.button.label;
      const img = it.el.querySelector('img');
      if (img && it.button.icon) img.src = iconURL(it.button.icon);
    }
  }
  const key = sc.id + title + speedText;
  if (key === statusKeyDock) return;
  statusKeyDock = key;
  const head = dock.querySelector('.dock-head');
  if (!head) return;
  head.firstChild.textContent = sc.id === 'gigapixel' ? sc.title : `${sc.title} · ${speedText}`;
  head.firstChild.style.color = paused ? '#ffd27a' : sc.accent || '#9fc2ff';
  head.lastChild.textContent = title;
}
if (IS_MOBILE) {
  // Image credits move into the menu, small.
  const credit = document.getElementById('credit');
  credit.classList.add('in-menu');
  document.getElementById('overlay').appendChild(credit);
  // Start with the menu open; picking a scene folds it away.
  document.getElementById('scene-chips').addEventListener('click', (e) => {
    if (e.target.closest('button') && !document.body.classList.contains('panel-folded')) panelToggle.click();
  });
}

// Landing-page scene chips mirror the in-headset picker.
const chips = document.getElementById('scene-chips');
for (const entry of SCENE_LIST) {
  const b = document.createElement('button');
  b.dataset.scene = entry.id;
  b.textContent = SCENE_INFO[entry.id].title;
  b.addEventListener('click', () => setScene(entry.id));
  chips.appendChild(b);
}
const startScene = new URLSearchParams(window.location.search).get('scene');
setScene(SCENE_LIST.some((e) => e.id === startScene) ? startScene : 'solar', { immediate: true });

// Test hook: ?debug exposes internals for automated screenshots.
if (new URLSearchParams(window.location.search).has('debug')) {
  window.__astro = {
    THREE, renderer, sky, scene, camera, controls, bodies, system, setPaused, select, setScene, pickerOpen, cards, picker,
    get active() { return activeScene; }, setJD: (v) => { jd = v; },
  };
}
