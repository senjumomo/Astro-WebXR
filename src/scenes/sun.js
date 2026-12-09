// The Sun, up close: boiling granulation, sunspots, the red rim of the
// chromosphere, prominences arching off the limb, an erupting prominence, the
// occasional flare, and the corona streaming out into space.

import * as THREE from 'three';
import { makePhotosphereMaterial, makeChromosphere, makeProminences, makeSunCorona, SPOTS } from '../sun.js?v=25';

const R = 0.3;

const LOOPS = [
  // footpoints a, b (directions in the Sun's frame), height (in solar radii), thickness
  { a: [0.99, 0.08, 0.1], b: [0.95, 0.3, -0.08], h: 0.13, thick: 0.03 },
  { a: [-0.22, 0.97, 0.12], b: [0.08, 0.98, -0.12], h: 0.2, thick: 0.035 },
  { a: [-0.98, -0.05, 0.12], b: [-0.93, -0.3, -0.1], h: 0.09, thick: 0.025 },
  { a: [0.74, -0.66, 0.08], b: [0.55, -0.82, -0.06], h: 0.12, thick: 0.04 },   // erupts
  { a: [-0.62, 0.72, 0.3], b: [-0.75, 0.55, 0.36], h: 0.06, thick: 0.02 },
  { a: [0.52, 0.2, 0.83], b: [0.6, 0.27, 0.75], h: 0.05, thick: 0.02 },      // over the big spot group
  { a: [0.2, -0.45, -0.87], b: [0.4, -0.3, -0.87], h: 0.1, thick: 0.03 },
];
const ERUPTER = 3;

export function createSunScene(ctx) {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);

  const photo = makePhotosphereMaterial({ granules: 95 });
  const sphere = new THREE.Mesh(new THREE.SphereGeometry(R, 256, 128), photo);
  body.add(sphere);
  ctx.bloom?.add(sphere);
  const chromo = makeChromosphere(R);
  body.add(chromo);
  ctx.bloom?.add(chromo);
  const prom = makeProminences(R, LOOPS, 1600);
  prom.uniforms.uViewportH = ctx.sharedUniforms.uViewportH;
  prom.points.material.uniforms.uViewportH = ctx.sharedUniforms.uViewportH;
  body.add(prom.points);
  ctx.bloom?.add(prom.points);

  const corona = makeSunCorona(R, 4.6, 1);
  root.add(corona);
  const glow = (color, size, opacity) => {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({
      map: ctx.glowTexture(), color, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, toneMapped: false, opacity,
    }));
    s.scale.setScalar(size);
    return s;
  };
  const halo = glow(0xffb060, R * 5, 0.35);
  halo.renderOrder = 0;
  root.add(halo);
  const flareFlash = glow(0xfff6e8, R * 0.5, 0);
  flareFlash.renderOrder = 5;
  body.add(flareFlash);

  const guides = new THREE.Group();
  const axis = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, -R * 1.5, 0), new THREE.Vector3(0, R * 1.5, 0)]),
    new THREE.LineDashedMaterial({ color: 0x9fc2ff, dashSize: 0.012, gapSize: 0.008, transparent: true, opacity: 0.5, toneMapped: false }),
  );
  axis.computeLineDistances();
  guides.add(axis);
  body.add(guides);

  // Flares: every so often a sunspot group flashes.
  const flareDir = new THREE.Vector3(...SPOTS[0]).normalize();
  flareDir.add(new THREE.Vector3(0.02, 0.04, -0.01)).normalize();
  flareFlash.position.copy(flareDir).multiplyScalar(R * 1.01);
  let flareT = -8;

  const scene = {
    id: 'sun',
    title: 'The Sun',
    blurb: 'Granulation, flares, prominences',
    accent: '#ffb347',
    thumb: drawSunThumb,
    root,
    radius: R * 1.6,
    xrScale: 1,
    bloom: { strength: 0.32, threshold: 0.62 },
    foveation: 1,
    placement: 'standing',
    timeBased: false,
    pickMeshes: [],
    labels: [],
    guides,
    statusTitle: 'The Sun',
    action: { label: 'Flare!', run: () => { flareT = 0; } },
    update(dt, env) {
      const t = env.anim;
      photo.uniforms.uTime.value = t;
      chromo.material.uniforms.uTime.value = t;
      prom.uniforms.uTime.value = t;
      corona.material.uniforms.uTime.value = t;
      corona.lookAt(env.camPos);
      // Slow solar rotation (~25 days, sped up a great deal).
      body.rotation.y += env.animDt * 0.004;

      // An erupting prominence: rises, swells and lifts off, then reforms.
      const cyc = (t % 70) / 70;
      const rise = cyc < 0.75 ? Math.pow(cyc / 0.75, 3) : 0;
      prom.uniforms.uH.value[ERUPTER] = LOOPS[ERUPTER].h + rise * 1.1;
      prom.uniforms.uThick.value[ERUPTER] = LOOPS[ERUPTER].thick * (1 + rise * 4);
      prom.uniforms.uBright.value[ERUPTER] = cyc < 0.75 ? 1 - rise * 0.6 : (cyc - 0.75) * 4;

      // Flares: automatic every ~45 s, or on demand.
      flareT += env.animDt;
      if (flareT > 45) flareT = 0;
      const f = flareT < 0 ? 0 : flareT < 0.4 ? flareT / 0.4 : Math.exp(-(flareT - 0.4) * 0.9);
      photo.uniforms.uFlare.value.set(flareDir.x, flareDir.y, flareDir.z, f);
      flareFlash.material.opacity = f * 0.9;
      flareFlash.scale.setScalar(R * (0.25 + f * 0.6));
      prom.uniforms.uBright.value[5] = 1 + f * 3;
      halo.material.opacity = 0.35 + f * 0.25;
    },
  };

  const add = (pos, info, label, parent = body, color = '#ffd27a') => {
    const spot = ctx.makeHotspot(pos, info, color);
    parent.add(spot.mesh);
    scene.pickMeshes.push(spot.pick);
    scene.labels.push({ sprite: ctx.makeLabel(label, '#ffe2b0'), obj: spot.mesh, radius: 0.006, guide: true });
  };
  const onSurface = (x, y, z, lift = 1.01) => new THREE.Vector3(x, y, z).normalize().multiplyScalar(R * lift);
  add(onSurface(...SPOTS[0].slice(0, 3)), {
    name: 'Sunspots', type: 'Cooler, darker regions of intense magnetism',
    stats: ['~3,500 °C, versus ~5,500 °C around them', 'Often bigger than the Earth', 'Their number rises and falls in an 11-year cycle'],
    fact: 'They only look dark: on their own they would glow brighter than the full Moon.',
  }, 'Sunspots');
  add(onSurface(-0.3, 0.1, 0.95), {
    name: 'Granulation', type: 'The boiling surface (photosphere)',
    stats: ['Each cell is ~1,000 km across', 'Hot gas rises in the bright centres, sinks in the dark lanes', 'A cell lives for only 8–20 minutes'],
    fact: 'There are about 4 million granules on the Sun at any moment.',
  }, 'Granulation');
  add(onSurface(0.22, 0.99, 0.0, 1.22), {
    name: 'Prominence', type: 'Plasma held up by magnetic fields',
    stats: ['~10,000 °C plasma', 'Tens of thousands of km tall', 'Can hang there for weeks'],
    fact: 'When the field snaps, a prominence can erupt as a coronal mass ejection.',
  }, 'Prominence');
  add(onSurface(0.62, -0.78, 0.05, 1.3), {
    name: 'Eruption', type: 'A prominence lifting off',
    stats: ['Can launch billions of tonnes into space', 'Speeds up to ~3,000 km/s', 'Drives the space weather that causes auroras'],
    fact: 'Big ones can knock out satellites and power grids on Earth.',
  }, 'Eruption');
  add(new THREE.Vector3(-R * 1.9, R * 0.55, 0), {
    name: 'The corona', type: 'The Sun’s outer atmosphere',
    stats: ['Over 1,000,000 °C: far hotter than the surface', 'Streams outwards as the solar wind', 'Only visible to our eyes during a total eclipse'],
    fact: 'Why the corona is so much hotter than the surface is still being worked out.',
  }, 'Corona', root, '#ffe8c0');
  add(onSurface(-0.75, -0.3, 0.6), {
    name: 'The Sun', type: 'A G-type main-sequence star',
    stats: ['Diameter: 1.39 million km (109 Earths)', 'Surface: ~5,500 °C; core: ~15 million °C', 'Age: 4.6 billion years, about halfway through its life'],
    fact: 'Every second it turns about 4 million tonnes of matter into energy.',
  }, 'The Sun');
  return scene;
}

export function drawSunThumb(c, w, h) {
  c.fillStyle = '#060304';
  c.fillRect(0, 0, w, h);
  const cx = w * 0.42, cy = h * 0.55, r = h * 0.42;
  const cor = c.createRadialGradient(cx, cy, r * 0.9, cx, cy, r * 2.2);
  cor.addColorStop(0, 'rgba(255,190,110,0.7)');
  cor.addColorStop(1, 'rgba(255,140,60,0)');
  c.fillStyle = cor;
  c.fillRect(0, 0, w, h);
  const g = c.createRadialGradient(cx, cy, 0, cx, cy, r);
  g.addColorStop(0, '#fff3d0');
  g.addColorStop(0.7, '#ffc060');
  g.addColorStop(1, '#d0601a');
  c.fillStyle = g;
  c.beginPath(); c.arc(cx, cy, r, 0, Math.PI * 2); c.fill();
  // granulation speckle
  for (let i = 0; i < 900; i++) {
    const a = Math.random() * Math.PI * 2, d = Math.sqrt(Math.random()) * r * 0.97;
    c.fillStyle = `rgba(120,40,0,${0.08 + Math.random() * 0.1})`;
    c.fillRect(cx + Math.cos(a) * d, cy + Math.sin(a) * d, 2, 2);
  }
  c.fillStyle = 'rgba(40,10,0,0.85)';
  c.beginPath(); c.arc(cx + r * 0.3, cy - r * 0.2, r * 0.07, 0, Math.PI * 2); c.fill();
  c.beginPath(); c.arc(cx + r * 0.4, cy - r * 0.15, r * 0.04, 0, Math.PI * 2); c.fill();
  // prominence
  c.strokeStyle = 'rgba(255,90,60,0.9)';
  c.lineWidth = 5;
  c.beginPath(); c.arc(cx + r * 0.92, cy - r * 0.3, r * 0.22, Math.PI * 1.1, Math.PI * 2.2); c.stroke();
}
