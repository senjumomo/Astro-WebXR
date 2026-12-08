// The Milky Way from above.
//
// The disk is ESO / NASA/JPL-Caltech / R. Hurt's face-on map of our galaxy,
// built from survey data, rendered as a stack of glowing slices: the thin
// disk stays razor thin while the central bulge swells into a real 3D
// peanut. Thousands of 3D stars, coloured from the map, add sparkle and
// parallax as you move around it.
// Scale: the map is 1.2 m across, about 144,000 light-years.

import * as THREE from 'three';

const W = 1.2;                  // metres across the map
const LY = W / 144000;          // metres per light-year
const HALF_H = 0.07;            // slice stack half-height (m)
const SLICES = 13;

export function createGalaxyScene(ctx) {
  const root = new THREE.Group();
  const disk = new THREE.Group();
  root.add(disk);
  const guides = new THREE.Group();
  disk.add(guides);
  const url = (name) => `assets/textures/${name}?v=${ctx.version}`;

  // --- Volumetric disk: additive slices with a bulge-shaped thickness ----
  const tex = new THREE.Texture();
  tex.colorSpace = THREE.NoColorSpace;
  tex.anisotropy = 8;
  const sliceGeo = new THREE.PlaneGeometry(W, W);
  const dh = 2 / (SLICES - 1);
  for (let i = 0; i < SLICES; i++) {
    const h = -1 + i * dh;
    const mat = new THREE.ShaderMaterial({
      uniforms: { uMap: { value: tex }, uH: { value: h }, uDh: { value: dh }, uReady: { value: 0 } },
      vertexShader: /* glsl */`
        varying vec2 vUv;
        void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */`
        uniform sampler2D uMap; uniform float uH; uniform float uDh; uniform float uReady;
        varying vec2 vUv;
        void main() {
          vec2 c = vUv - 0.5;
          // Bar-aligned distance, so the bulge is a peanut along the bar.
          vec2 b = vec2(dot(c, vec2(0.74, 0.67)), dot(c, vec2(-0.67, 0.74)));
          float rb = length(b * vec2(0.75, 1.6));
          float r = length(c);
          // Thickness in slice units: fat bulge, thin disk that flares slightly outwards.
          float t = mix(0.62, 0.1 + r * 0.12, smoothstep(0.02, 0.11, rb));
          float w = exp(-pow(uH / t, 2.0)) / (t * 1.7725 / uDh);
          vec3 col = texture2D(uMap, vUv).rgb;
          // Off-plane slices only carry starlight, not the reddish dust lanes and nebulae.
          float lum = dot(col, vec3(0.3, 0.55, 0.15));
          col = mix(col, vec3(lum) * vec3(1.0, 0.95, 0.85), smoothstep(0.0, 0.5, abs(uH)) * 0.6);
          { vec3 glowC = col * w * 1.25 * uReady; gl_FragColor = vec4(glowC, clamp(max(glowC.r, max(glowC.g, glowC.b)) * 0.3, 0.0, 1.0)); }
        }`,
      blending: THREE.AdditiveBlending,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const slice = new THREE.Mesh(sliceGeo, mat);
    slice.rotation.x = -Math.PI / 2;
    slice.position.y = h * HALF_H;
    slice.renderOrder = 1;
    disk.add(slice);
  }
  const setMap = (img) => {
    tex.dispose(); // the GPU copy must be reallocated when the size changes
    tex.image = img;
    tex.needsUpdate = true;
    disk.traverse((o) => { if (o.material?.uniforms?.uReady) o.material.uniforms.uReady.value = 1; });
  };
  const preview = new Image();
  const full = new Image();
  let haveFull = false;
  preview.onload = () => { if (!haveFull) setMap(preview); addStars(preview); };
  full.onload = () => { haveFull = true; setMap(full); };
  preview.src = url('milkyway_thumb.jpg');
  full.src = url('milkyway_faceon.jpg');

  // --- 3D stars sampled from the map's brightness ------------------------
  function addStars(img) {
    const n = 256;
    const c = document.createElement('canvas');
    c.width = c.height = n;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(img, 0, 0, n, n);
    const px = g.getImageData(0, 0, n, n).data;
    const stars = new ctx.PointBuffer();
    const gauss = () => {
      let u = 0; while (u === 0) u = Math.random();
      return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * Math.random());
    };
    let placed = 0, tries = 0;
    // High quality: 3x the stars, each smaller and fainter (same overall glow).
    const HQ = ctx.quality === 'high', COUNT = HQ ? 78000 : 26000, SZ = HQ ? 0.8 : 1, AL = HQ ? 0.6 : 1;
    while (placed < COUNT && tries < COUNT * 16) {
      tries++;
      const u = Math.random(), v = Math.random();
      const k = ((v * n | 0) * n + (u * n | 0)) * 4;
      const r = px[k] / 255, gg = px[k + 1] / 255, b = px[k + 2] / 255;
      const L = 0.3 * r + 0.55 * gg + 0.15 * b;
      if (Math.random() > L * L * 1.6) continue;
      const x = (u - 0.5) * W, z = (v - 0.5) * W;
      const rad = Math.hypot(x, z);
      const thick = rad < 0.09 ? 0.03 * (1 - rad / 0.12) + 0.006 : 0.004;
      const bright = 0.6 + Math.random() * 0.6;
      const tint = Math.random() < 0.15 ? [1, 0.85, 0.7] : [0.85, 0.9, 1];
      stars.add(x + (Math.random() - 0.5) * W / n, gauss() * thick, z + (Math.random() - 0.5) * W / n,
        Math.min(1, (r * 0.5 + tint[0] * 0.5) * bright), Math.min(1, (gg * 0.5 + tint[1] * 0.5) * bright),
        Math.min(1, (b * 0.5 + tint[2] * 0.5) * bright),
        (0.0016 + Math.pow(Math.random(), 6) * 0.006) * SZ, (0.55 + Math.random() * 0.4) * AL);
      placed++;
    }
    // A sparse halo of stars well above and below the disk.
    for (let i = 0; i < 1500; i++) {
      const d = new THREE.Vector3().randomDirection().multiplyScalar(Math.pow(Math.random(), 0.5) * W * 0.45);
      d.y *= 0.5;
      const t = 0.6 + Math.random() * 0.4;
      stars.add(d.x, d.y, d.z, t, t * 0.92, t * 0.8, 0.0018, 0.4);
    }
    const pts = ctx.makePoints(stars, ctx.makePointsMaterial({ falloff: 6, twinkle: 0.15 }));
    pts.renderOrder = 2;
    disk.add(pts);
  }

  // Core glow
  const core = new THREE.Sprite(new THREE.SpriteMaterial({
    map: ctx.glowTexture(), color: 0xffd9a0, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, toneMapped: false, opacity: 0.55,
  }));
  core.scale.setScalar(0.2);
  disk.add(core);

  const scene = {
    id: 'galaxy',
    title: 'Milky Way',
    blurb: 'Our galaxy · you are here',
    accent: '#9fc2ff',
    thumb: url('milkyway_thumb.jpg'),
    root,
    radius: W * 0.45,
    xrScale: 1,
    placement: 'table',
    timeBased: false,
    pickMeshes: [],
    labels: [],
    guides,
    statusTitle: 'The Milky Way',
    update(dt, env) {
      // Clockwise seen from the north galactic pole, so the arms trail.
      disk.rotation.y -= env.animDt * 0.02;
    },
  };

  // Positions read off the map (u right, v down; 0.5, 0.5 is the centre).
  const at = (u, v, y = 0) => new THREE.Vector3((u - 0.5) * W, y, (v - 0.5) * W);
  const sunPos = at(0.5, 0.5 + 26700 * LY / W);

  const sunSpot = ctx.makeHotspot(sunPos, {
    name: 'The Sun — you are here', type: 'An ordinary star in the Orion Spur',
    stats: ['26,700 light-years from the centre', 'One lap of the galaxy: ~230 million years', 'Speed: ~230 km/s around the core'],
    fact: 'Since the dinosaurs died out, we’ve gone only about a third of the way around.',
  }, '#ffd27a');
  disk.add(sunSpot.mesh);
  scene.pickMeshes.push(sunSpot.pick);
  scene.labels.push({ sprite: ctx.makeLabel('You are here', '#ffd27a'), obj: sunSpot.mesh, radius: 0.006 });

  const coreSpot = ctx.makeHotspot(new THREE.Vector3(0, 0.004, 0), {
    name: 'Sagittarius A*', type: 'Supermassive black hole at the centre',
    stats: ['Mass: ~4.3 million Suns', 'Imaged by the Event Horizon Telescope, 2022', 'Surrounded by a dense bulge of old stars'],
    fact: 'Stars near it whip around at thousands of km/s.',
  }, '#ffb347');
  disk.add(coreSpot.mesh);
  scene.pickMeshes.push(coreSpot.pick);
  scene.labels.push({ sprite: ctx.makeLabel('Sagittarius A*', '#ffcf8a'), obj: coreSpot.mesh, radius: 0.006 });

  const discSpot = ctx.makeHotspot(at(0.72, 0.62), {
    name: 'The Milky Way', type: 'Barred spiral galaxy',
    stats: ['Diameter: ~100,000 light-years', '100–400 billion stars', 'Age: ~13.6 billion years'],
    fact: 'Every star you can see with your naked eye is in this galaxy.',
  }, '#9fc2ff');
  disk.add(discSpot.mesh);
  scene.pickMeshes.push(discSpot.pick);

  // Arm names and the Sun's orbit as guides.
  const ARMS = [
    ['Perseus Arm', 0.40, 0.75], ['Sagittarius Arm', 0.36, 0.43], ['Scutum–Centaurus Arm', 0.68, 0.27],
    ['Norma Arm', 0.645, 0.47], ['Outer Arm', 0.25, 0.68], ['Orion Spur', 0.55, 0.715],
  ];
  for (const [name, u, v] of ARMS) {
    const anchor = new THREE.Object3D();
    anchor.position.copy(at(u, v, 0.012));
    disk.add(anchor);
    scene.labels.push({ sprite: ctx.makeLabel(name, '#b8c8ff'), obj: anchor, radius: 0, guide: true });
  }
  const sunR = sunPos.length();
  const orbit = new THREE.LineLoop(
    new THREE.BufferGeometry().setFromPoints(Array.from({ length: 160 }, (_, i) =>
      new THREE.Vector3(Math.cos(i / 160 * Math.PI * 2) * sunR, 0.001, Math.sin(i / 160 * Math.PI * 2) * sunR))),
    new THREE.LineBasicMaterial({ color: 0xffd27a, transparent: true, opacity: 0.35, depthWrite: false, toneMapped: false }),
  );
  guides.add(orbit);
  return scene;
}
