import * as THREE from 'three';
import { OrbitControls } from 'three/addons/OrbitControls.js';
import {
  PLANETS, SUN, MOON, DEG, J2000, dateToJD, jdToDate, heliocentric, orbitPath, compress,
  displayRadius, displayDistance, SUN_RADIUS, SYSTEM_RADIUS,
} from './bodies.js';
import { planetTexture, saturnRingTexture, glowTexture } from './textures.js';
import { Button, TextPanel, makeLabel } from './ui.js';

// ---------------------------------------------------------------------------
// Renderer, scene, desktop camera
// ---------------------------------------------------------------------------

const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.xr.enabled = true;
renderer.xr.setReferenceSpaceType('local-floor');
document.getElementById('app').appendChild(renderer.domElement);

const scene = new THREE.Scene();
const SPACE_BG = new THREE.Color(0x02030a);
scene.background = SPACE_BG;

const camera = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.01, 200);
camera.position.set(0, 1.62, 1.4);
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(0, 0.9, 0);
controls.enableDamping = true;
controls.minDistance = 0.15;
controls.maxDistance = 6;

scene.add(new THREE.AmbientLight(0xffffff, 0.14));

// Desktop-only starfield (in mixed reality your room is the background).
const stars = (() => {
  const n = 3000;
  const pos = new Float32Array(n * 3);
  const v = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    v.randomDirection().multiplyScalar(60 + Math.random() * 40);
    pos.set([v.x, v.y, v.z], i * 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  return new THREE.Points(g, new THREE.PointsMaterial({ size: 1.6, sizeAttenuation: false, color: 0xcfd8ff }));
})();
scene.add(stars);

// ---------------------------------------------------------------------------
// The solar system model (everything inside `system` moves/scales together)
// ---------------------------------------------------------------------------

const DEFAULT_POS = new THREE.Vector3(0, 0.9, 0);
const system = new THREE.Group();
system.position.copy(DEFAULT_POS);
scene.add(system);

const bodies = []; // { kind, data, holder, radius, spinner, au, label, pick }
const pickMeshes = [];

// Sun
const sunMaterial = new THREE.ShaderMaterial({
  uniforms: { uTime: { value: 0 } },
  vertexShader: /* glsl */`
    varying vec3 vPos; varying vec3 vN; varying vec3 vW;
    void main() {
      vPos = position;
      vN = normalize(mat3(modelMatrix) * normal);
      vec4 w = modelMatrix * vec4(position, 1.0);
      vW = w.xyz;
      gl_Position = projectionMatrix * viewMatrix * w;
    }`,
  fragmentShader: /* glsl */`
    uniform float uTime;
    varying vec3 vPos; varying vec3 vN; varying vec3 vW;
    float hash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
    float noise(vec3 x) {
      vec3 i = floor(x); vec3 f = fract(x); f = f * f * (3.0 - 2.0 * f);
      return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
                 mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
    }
    float fbm(vec3 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 5; i++) { s += a * noise(p); p *= 2.1; a *= 0.5; } return s; }
    void main() {
      vec3 p = normalize(vPos) * 5.0;
      float n = fbm(p + vec3(uTime * 0.05, uTime * 0.03, 0.0));
      float n2 = fbm(p * 2.7 - vec3(0.0, uTime * 0.09, uTime * 0.04));
      float v = n * 0.6 + n2 * 0.4;
      vec3 col = mix(vec3(0.9, 0.3, 0.02), vec3(1.0, 0.78, 0.3), smoothstep(0.3, 0.7, v));
      col = mix(col, vec3(1.0, 0.97, 0.82), smoothstep(0.62, 0.85, v));
      float mu = max(dot(normalize(vN), normalize(cameraPosition - vW)), 0.0);
      col *= 0.6 + 0.55 * pow(mu, 0.6);
      gl_FragColor = vec4(col, 1.0);
    }`,
});
const sunMesh = new THREE.Mesh(new THREE.SphereGeometry(SUN_RADIUS, 64, 32), sunMaterial);
system.add(sunMesh);
const sunGlow = new THREE.Sprite(new THREE.SpriteMaterial({
  map: glowTexture(), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true,
}));
sunGlow.scale.setScalar(SUN_RADIUS * 7);
system.add(sunGlow);
system.add(new THREE.PointLight(0xffffff, 3.6, 0, 0));

const sunBody = { kind: 'sun', data: SUN, holder: sunMesh, radius: SUN_RADIUS, au: 0 };
sunMesh.userData.body = sunBody;
pickMeshes.push(sunMesh);
bodies.push(sunBody);

// Planets
const pickGeometry = new THREE.SphereGeometry(1, 12, 8);
let earthBody = null;
let moonPivot = null;
let earthClouds = null;
const MOON_DISTANCE = 0.02;

for (const p of PLANETS) {
  const r = displayRadius(p.radiusKm);
  const holder = new THREE.Group();
  const tilt = new THREE.Group();
  tilt.rotation.z = p.tilt * DEG;
  holder.add(tilt);
  const big = r > 0.01 || p.id === 'earth';
  const mesh = new THREE.Mesh(
    new THREE.SphereGeometry(r, big ? 48 : 32, big ? 32 : 20),
    new THREE.MeshLambertMaterial({ map: planetTexture(p.id) }),
  );
  tilt.add(mesh);

  if (p.id === 'saturn') {
    const inner = r * 1.24, outer = r * 2.27;
    const g = new THREE.RingGeometry(inner, outer, 128, 1);
    const pos = g.attributes.position, uv = g.attributes.uv;
    for (let i = 0; i < pos.count; i++) {
      const d = Math.hypot(pos.getX(i), pos.getY(i));
      uv.setXY(i, (d - inner) / (outer - inner), 0.5);
    }
    const ring = new THREE.Mesh(g, new THREE.MeshBasicMaterial({
      map: saturnRingTexture(), color: 0xdddddd, transparent: true, side: THREE.DoubleSide, depthWrite: false,
    }));
    ring.rotation.x = -Math.PI / 2;
    tilt.add(ring);
  }
  if (p.id === 'uranus') {
    const ring = new THREE.Mesh(new THREE.RingGeometry(r * 1.6, r * 1.68, 96, 1),
      new THREE.MeshBasicMaterial({ color: 0x8fb4b8, transparent: true, opacity: 0.35, side: THREE.DoubleSide, depthWrite: false }));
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
  system.add(holder);

  if (p.id === 'earth') {
    earthBody = body;
    earthClouds = new THREE.Mesh(
      new THREE.SphereGeometry(r * 1.025, 48, 32),
      new THREE.MeshLambertMaterial({ map: planetTexture('earthClouds'), transparent: true, depthWrite: false }),
    );
    tilt.add(earthClouds);

    moonPivot = new THREE.Group();
    moonPivot.rotation.x = 5.14 * DEG;
    holder.add(moonPivot);
    const moonArm = new THREE.Group();
    moonPivot.add(moonArm);
    const mr = displayRadius(MOON.radiusKm);
    const moonMesh = new THREE.Mesh(
      new THREE.SphereGeometry(mr, 24, 16),
      new THREE.MeshLambertMaterial({ map: planetTexture('moon') }),
    );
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
system.add(orbitGroup);
const orbitLines = PLANETS.map((p) => {
  const line = new THREE.Line(
    new THREE.BufferGeometry(),
    new THREE.LineBasicMaterial({ color: p.color, transparent: true, opacity: 0.5, depthWrite: false }),
  );
  orbitGroup.add(line);
  return line;
});
const moonOrbit = new THREE.LineLoop(
  new THREE.BufferGeometry().setFromPoints(
    Array.from({ length: 64 }, (_, i) => new THREE.Vector3(Math.cos(i / 64 * Math.PI * 2) * MOON_DISTANCE, 0, Math.sin(i / 64 * Math.PI * 2) * MOON_DISTANCE))),
  new THREE.LineBasicMaterial({ color: 0x888888, transparent: true, opacity: 0.4, depthWrite: false }),
);
moonPivot.add(moonOrbit);

let orbitsJD = -Infinity;
function rebuildOrbits(jd) {
  orbitsJD = jd;
  PLANETS.forEach((p, i) => {
    const pts = orbitPath(p.id, jd, 360).map((v) => compress(new THREE.Vector3(v.x, v.y, v.z)));
    orbitLines[i].geometry.setFromPoints(pts);
  });
}

// Asteroid belt (instanced rocks with Kepler-rate orbits)
const BELT_COUNT = 1600;
const belt = new THREE.InstancedMesh(
  new THREE.IcosahedronGeometry(1, 0),
  new THREE.MeshLambertMaterial({ color: 0x9a8f84 }),
  BELT_COUNT,
);
belt.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
const beltData = Array.from({ length: BELT_COUNT }, () => {
  const a = 2.1 + Math.pow(Math.random(), 0.8) * 1.2;
  return {
    a,
    d: displayDistance(a) + (Math.random() - 0.5) * 0.006,
    phase: Math.random() * Math.PI * 2,
    n: (2 * Math.PI) / (365.25 * Math.pow(a, 1.5)),
    inc: (Math.random() - 0.5) * 0.25,
    node: Math.random() * Math.PI * 2,
    size: 0.0006 + Math.pow(Math.random(), 3) * 0.0018,
    rot: new THREE.Euler(Math.random() * 6, Math.random() * 6, Math.random() * 6),
  };
});
system.add(belt);

// ---------------------------------------------------------------------------
// Labels, selection marker, info panel
// ---------------------------------------------------------------------------

const labelGroup = new THREE.Group();
scene.add(labelGroup);
for (const b of bodies) {
  if (b.kind === 'moon') continue;
  const color = b.kind === 'sun' ? '#ffd27a' : '#' + new THREE.Color(b.data.color).offsetHSL(0, 0, 0.12).getHexString();
  b.label = makeLabel(b.kind === 'sun' ? 'Sun' : b.data.name, color);
  labelGroup.add(b.label);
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
  if (b.kind === 'sun') {
    return [title, type, stat('Diameter: 1,392,700 km (109 Earths)'), stat('Surface: ~5,500 °C'), stat('Age: ~4.6 billion years'), fact];
  }
  if (b.kind === 'moon') {
    return [title, type, stat('Distance from Earth: 384,400 km'), stat(`Orbit: ${d.periodDays} days`), stat(`Diameter: ${fmtInt(d.radiusKm * 2)} km`), fact];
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
const MIN_JD = dateToJD(Date.UTC(1800, 0, 1));
const MAX_JD = dateToJD(Date.UTC(2200, 0, 1));
let speedIndex = 7;
let paused = false;
let jd = dateToJD(Date.now());

function changeSpeed(step) {
  speedIndex = THREE.MathUtils.clamp(speedIndex + step, 0, SPEEDS.length - 1);
  if (paused) setPaused(false);
}
function setPaused(v) {
  paused = v;
  buttons.pause.set({ label: paused ? 'Play' : 'Pause', active: paused });
}

// ---------------------------------------------------------------------------
// Floating control panel
// ---------------------------------------------------------------------------

const controlPanel = new THREE.Group();
scene.add(controlPanel);
const statusPanel = new TextPanel(0.306, 0.056);
statusPanel.mesh.position.y = 0.05;
controlPanel.add(statusPanel.mesh);

let labelsOn = true;
let orbitsOn = true;
const buttons = {
  slower: new Button('Slower', () => changeSpeed(-1)),
  pause: new Button('Pause', () => setPaused(!paused)),
  faster: new Button('Faster', () => changeSpeed(1)),
  today: new Button('Today', () => { jd = dateToJD(Date.now()); }),
  labels: new Button('Labels', () => { labelsOn = !labelsOn; buttons.labels.set({ active: labelsOn }); }, 0.096),
  orbits: new Button('Orbits', () => { orbitsOn = !orbitsOn; buttons.orbits.set({ active: orbitsOn }); }, 0.096),
  recenter: new Button('Recenter', () => recenter(), 0.096),
};
buttons.labels.set({ active: true });
buttons.orbits.set({ active: true });
[buttons.slower, buttons.pause, buttons.faster, buttons.today].forEach((b, i) => {
  b.mesh.position.set(-0.114 + i * 0.076, 0, 0);
  controlPanel.add(b.mesh);
});
[buttons.labels, buttons.orbits, buttons.recenter].forEach((b, i) => {
  b.mesh.position.set(-0.105 + i * 0.105, -0.038, 0);
  controlPanel.add(b.mesh);
});
const buttonList = Object.values(buttons);
const buttonMeshes = buttonList.map((b) => b.mesh);

let statusKey = '';
function updateStatus() {
  const date = jdToDate(jd);
  const dateText = date.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' });
  const speedText = paused ? 'Paused' : SPEEDS[speedIndex].t;
  const key = dateText + speedText;
  if (key === statusKey) return;
  statusKey = key;
  statusPanel.setLines([
    { text: dateText, size: 0.36, weight: 700, gap: 0.02 },
    { text: speedText, size: 0.24, color: paused ? '#ffd27a' : '#9fc2ff' },
  ]);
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
    const hits = raycaster.intersectObjects(buttonMeshes, false);
    if (hits.length) return { button: hits[0].object.userData.button, point: hits[0].point, distance: hits[0].distance };
  }
  const hits = raycaster.intersectObjects(pickMeshes, false);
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
function resetGrab() {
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
    if (!st.stickLatch && Math.abs(x) > 0.7) { st.stickLatch = true; changeSpeed(x > 0 ? 1 : -1); buzz(st, 0.3, 20); }
    if (Math.abs(x) < 0.3) st.stickLatch = false;
    if (Math.abs(y) > 0.2 && grabbers().length < 2) {
      const s = THREE.MathUtils.clamp(system.scale.x * Math.exp(-y * dt * 1.2), 0.15, 8);
      system.scale.setScalar(s);
      resetGrab();
    }
    const a = !!gp.buttons[4]?.pressed, b = !!gp.buttons[5]?.pressed;
    if (a && !st.prevA) buttons.labels.press();
    if (b && !st.prevB) buttons.pause.press();
    st.prevA = a; st.prevB = b;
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

const XR_SCALE = 0.75;
const viewPos = new THREE.Vector3();
const viewDir = new THREE.Vector3();

function viewer() {
  return renderer.xr.isPresenting ? renderer.xr.getCamera() : camera;
}

function recenter() {
  system.rotation.set(0, 0, 0);
  if (!renderer.xr.isPresenting) {
    system.position.copy(DEFAULT_POS);
    system.scale.setScalar(1);
    camera.position.set(0, 1.62, 1.4);
    controls.target.copy(DEFAULT_POS);
  } else {
    const cam = renderer.xr.getCamera();
    cam.getWorldPosition(viewPos);
    cam.getWorldDirection(viewDir);
    viewDir.y = 0;
    if (viewDir.lengthSq() < 1e-6) viewDir.set(0, 0, -1);
    viewDir.normalize();
    system.scale.setScalar(XR_SCALE);
    // Hover the model below eye level so you look down on it: the god's-eye view.
    system.position.copy(viewPos).addScaledVector(viewDir, 0.85);
    system.position.y = Math.max(viewPos.y - 0.55, 0.45);
  }
  panelSnap = true;
  resetGrab();
}

let placeFrames = -1;
const overlay = document.getElementById('overlay');
const enterButton = document.getElementById('enter');
const statusText = document.getElementById('xr-status');

async function startAR() {
  try {
    const session = await navigator.xr.requestSession('immersive-ar', {
      requiredFeatures: ['local-floor'],
      optionalFeatures: ['hand-tracking'],
    });
    session.addEventListener('end', onSessionEnd);
    await renderer.xr.setSession(session);
    renderer.xr.setFoveation(1);
    scene.background = null;
    stars.visible = false;
    controls.enabled = false;
    overlay.classList.add('hidden');
    placeFrames = 0;
  } catch (err) {
    console.error(err);
    statusText.textContent = `Could not start mixed reality: ${err.message}`;
  }
}

function onSessionEnd() {
  scene.background = SPACE_BG;
  stars.visible = true;
  controls.enabled = true;
  overlay.classList.remove('hidden');
  inputs.forEach((st) => { st.grab.clear(); st.cursor.visible = false; });
  recenter();
}

if (navigator.xr) {
  navigator.xr.isSessionSupported('immersive-ar').then((ok) => {
    if (ok) {
      enterButton.disabled = false;
      statusText.textContent = 'Ready. Put on your headset and step in.';
    } else {
      statusText.textContent = 'Mixed reality isn’t available in this browser. Open this page in the Meta Quest Browser. Meanwhile, explore the desktop preview.';
    }
  });
} else {
  statusText.textContent = window.isSecureContext
    ? 'WebXR isn’t supported here. Open this page in the Meta Quest Browser. Meanwhile, explore the desktop preview.'
    : 'WebXR needs HTTPS. Serve this page over https:// (or localhost) and open it in the Meta Quest Browser.';
}
enterButton.addEventListener('click', startAR);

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

function updateBodies(dt) {
  const days = paused ? 0 : SPEEDS[speedIndex].d;
  for (const b of bodies) {
    if (b.kind !== 'planet') continue;
    heliocentric(b.data.id, jd, v);
    b.au = v.length();
    b.holder.position.copy(compress(v));
    // Spin, capped so fast-forwarding doesn't turn into a strobe.
    const rate = days * 2 * Math.PI * 24 / b.data.dayHours;
    b.spinner.rotation.y += Math.sign(rate) * Math.min(Math.abs(rate), 2.5) * dt;
  }
  if (earthClouds) earthClouds.rotation.y += Math.sign(days) * Math.min(Math.abs(days * 2 * Math.PI * 1.05), 2.8) * dt;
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
    dummy.scale.setScalar(a.size);
    dummy.updateMatrix();
    belt.setMatrixAt(i, dummy.matrix);
  }
  belt.instanceMatrix.needsUpdate = true;

  if (Math.abs(jd - orbitsJD) > 3650) rebuildOrbits(jd);
}

function updateOverlays(dt) {
  viewer().getWorldPosition(camPos);
  const s = system.scale.x;

  // Labels hover just above each body.
  labelGroup.visible = labelsOn;
  if (labelsOn) {
    for (const b of bodies) {
      if (!b.label) continue;
      b.holder.getWorldPosition(v);
      const lift = b.radius * s * (b.data.id === 'saturn' ? 1.3 : 1) + 0.006;
      b.label.position.set(v.x, v.y + lift, v.z);
      const dist = camPos.distanceTo(v);
      const k = THREE.MathUtils.clamp(dist / 0.8, 0.5, 2.5);
      b.label.scale.set(b.label.userData.w ??= b.label.scale.x, b.label.userData.h ??= b.label.scale.y, 1).multiplyScalar(k);
    }
  }
  orbitGroup.visible = orbitsOn;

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
    v.copy(system.position).addScaledVector(w, SYSTEM_RADIUS * s * 0.75);
    v.y = system.position.y - 0.06;
  }
  if (panelSnap || panelTarget.distanceTo(v) > 0.2) panelTarget.copy(v);
  if (panelSnap) { controlPanel.position.copy(panelTarget); panelSnap = false; }
  else controlPanel.position.lerp(panelTarget, 1 - Math.exp(-dt * 3));
  controlPanel.lookAt(camPos);
}
const panelTarget = new THREE.Vector3();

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

  if (!paused) jd = THREE.MathUtils.clamp(jd + SPEEDS[speedIndex].d * dt, MIN_JD, MAX_JD);

  if (renderer.xr.isPresenting) {
    if (placeFrames >= 0 && ++placeFrames > 3) { placeFrames = -1; recenter(); }
    for (const st of inputs) st.controller.updateMatrixWorld(true);
    updateGamepads(dt);
    updateGrab();
  } else {
    controls.update();
  }

  updateBodies(dt);
  system.updateMatrixWorld(true);
  updateOverlays(dt);
  scene.updateMatrixWorld();
  updatePointers();
  for (const b of buttonList) b.update(dt);
  updateStatus();

  renderer.render(scene, camera);
});

rebuildOrbits(jd);
recenter();
