// The Andromeda Galaxy (M31), our nearest big neighbour.
//
// A real photograph (NOIRLab / Kitt Peak, T.A. Rector & B.A. Wolpa) is mapped
// onto a tilted 3D disk exactly as we see it from Earth: 77° from face-on.
// Stand in front of it and you see the famous view. Walk around and it
// becomes a disk with a swollen 3D bulge. Its two bright companion galaxies,
// M32 and M110, float beside it at their own depths.

import * as THREE from 'three';

const PW = 1.4;                       // photo width in metres (the disk's diameter)
const PH = PW * 1536 / 4096;          // photo height
const R = PW / 2;                     // disk radius
const TILT = 13 * Math.PI / 180;      // we see the disk 13° from edge-on
const HALF_H = 0.075;                 // slice stack half-height
const SLICES = 13;

export function createAndromedaScene(ctx) {
  const root = new THREE.Group();
  const disk = new THREE.Group();
  // Tip the disk so the default viewer (in front, at eye level) has Earth's view.
  disk.rotation.x = TILT;
  root.add(disk);
  const guides = new THREE.Group();
  disk.add(guides);
  const url = (name) => `assets/textures/${name}?v=${ctx.version}`;

  const tex = new THREE.Texture();
  tex.colorSpace = THREE.NoColorSpace;
  tex.anisotropy = 8;
  const sinT = Math.sin(TILT), cosT = Math.cos(TILT);
  const geo = new THREE.CircleGeometry(R, 96);
  const dh = 2 / (SLICES - 1);
  for (let i = 0; i < SLICES; i++) {
    const h = -1 + i * dh;
    const mat = new THREE.ShaderMaterial({
      uniforms: { uMap: { value: tex }, uH: { value: h }, uDh: { value: dh }, uReady: { value: 0 } },
      vertexShader: /* glsl */`
        varying vec3 vP;
        void main() {
          // Disk coordinates: x right, z towards Earth, y up out of the disk.
          vP = vec3(position.x, ${(HALF_H).toFixed(4)} * ${h.toFixed(4)}, -position.y);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: /* glsl */`
        uniform sampler2D uMap; uniform float uH; uniform float uDh; uniform float uReady;
        varying vec3 vP;
        void main() {
          // Where this point appears in the photo, seen from Earth.
          float py = vP.y * ${cosT.toFixed(5)} - vP.z * ${sinT.toFixed(5)};
          vec2 uv = vec2(vP.x / ${PW.toFixed(4)} + 0.5, py / ${PH.toFixed(4)} + 0.5);
          if (uv.y < 0.0 || uv.y > 1.0) discard;
          // Bulge: thick and roundish; disk: thin.
          float r = length(vec2(vP.x, vP.z)) / ${R.toFixed(4)};
          float t = mix(0.45, 0.09 + r * 0.06, smoothstep(0.02, 0.14, r));
          float w = exp(-pow(uH / t, 2.0)) / (t * 1.7725 / uDh);
          vec3 col = texture2D(uMap, uv).rgb;
          { vec3 glowC = col * w * uReady; gl_FragColor = vec4(glowC, clamp(max(glowC.r, max(glowC.g, glowC.b)) * 0.3, 0.0, 1.0)); }
        }`,
      blending: THREE.AdditiveBlending,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const slice = new THREE.Mesh(geo, mat);
    slice.rotation.x = -Math.PI / 2;
    slice.position.y = h * HALF_H;
    slice.renderOrder = 1;
    disk.add(slice);
  }

  const setMap = (img) => {
    tex.dispose();
    tex.image = img;
    tex.needsUpdate = true;
    disk.traverse((o) => { if (o.material?.uniforms?.uReady) o.material.uniforms.uReady.value = 1; });
  };
  const full = new Image();
  full.onload = () => { setMap(full); addStars(full); };
  full.src = url('andromeda.jpg');

  // 3D stars and star clouds sampled from the photo, spread through the disk.
  function addStars(img) {
    const cw = 1024, ch = 384;
    const c = document.createElement('canvas');
    c.width = cw; c.height = ch;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(img, 0, 0, cw, ch);
    const px = g.getImageData(0, 0, cw, ch).data;
    const stars = new ctx.PointBuffer();
    const gauss = () => {
      let u = 0; while (u === 0) u = Math.random();
      return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * Math.random());
    };
    let placed = 0, tries = 0;
    const HQ = ctx.quality === 'high', COUNT = HQ ? 66000 : 22000, SZ = HQ ? 0.8 : 1, AL = HQ ? 0.6 : 1;
    while (placed < COUNT && tries < COUNT * 18) {
      tries++;
      const a = Math.random() * Math.PI * 2, rr = Math.sqrt(Math.random()) * R * 0.95;
      const x = Math.cos(a) * rr, z = Math.sin(a) * rr;
      const rn = rr / R;
      const y = gauss() * (rn < 0.15 ? 0.03 * (1 - rn / 0.2) + 0.005 : 0.005);
      const py = y * cosT - z * sinT;
      const u = x / PW + 0.5, v = 0.5 - py / PH;
      if (v < 0 || v > 1) continue;
      const k = ((v * (ch - 1) | 0) * cw + (u * (cw - 1) | 0)) * 4;
      const r = px[k] / 255, gg = px[k + 1] / 255, b = px[k + 2] / 255;
      const L = 0.3 * r + 0.55 * gg + 0.15 * b;
      if (Math.random() > L * 1.2) continue;
      const bright = 0.7 + Math.random() * 0.5;
      stars.add(x, y, z, Math.min(1, (r * 0.6 + 0.35) * bright), Math.min(1, (gg * 0.6 + 0.35) * bright), Math.min(1, (b * 0.6 + 0.4) * bright),
        (0.0014 + Math.pow(Math.random(), 6) * 0.004) * SZ, (0.35 + Math.random() * 0.35) * AL);
      placed++;
    }
    const pts = ctx.makePoints(stars, ctx.makePointsMaterial({ falloff: 6, twinkle: 0.12 }));
    pts.renderOrder = 2;
    disk.add(pts);
  }

  // Companion galaxies as glowing cut-outs from the same photo.
  // Photo coordinates (x right, y up, metres) and a depth towards Earth.
  const companion = (file, px, py, depth, size) => {
    const y = (py + depth * sinT) / cosT;      // inverse of the photo projection
    const pos = new THREE.Vector3(px, y, depth);
    const spr = new THREE.Sprite(new THREE.SpriteMaterial({
      transparent: true, depthWrite: false, toneMapped: false,
      blending: THREE.AdditiveBlending, rotation: 0.889, opacity: 0.55, color: 0xd8d0c8,
    }));
    const im = new Image();
    im.onload = () => { const t = new THREE.Texture(im); t.colorSpace = THREE.SRGBColorSpace; t.needsUpdate = true; spr.material.map = t; spr.material.needsUpdate = true; };
    im.src = url(file);
    spr.scale.setScalar(size);
    spr.position.copy(pos);
    disk.add(spr);
    return pos;
  };
  const m32Pos = companion('m32.png', 0.38, -0.262, 0.15, 0.075);
  const m110Pos = companion('m110.png', 0.024, 0.583, -0.2, 0.13);

  const core = new THREE.Sprite(new THREE.SpriteMaterial({
    map: ctx.glowTexture(), color: 0xffe2b8, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, toneMapped: false, opacity: 0.18,
  }));
  core.scale.set(0.22, 0.12, 1);
  disk.add(core);

  const scene = {
    id: 'andromeda',
    title: 'Andromeda',
    blurb: 'Our giant neighbour galaxy',
    accent: '#e8c8a0',
    thumb: url('andromeda_thumb.jpg'),
    root,
    radius: 0.95, // stand back far enough to take in the whole disk
    xrScale: 1,
    placement: 'standing',
    timeBased: false,
    pickMeshes: [],
    labels: [],
    guides,
    statusTitle: 'The Andromeda Galaxy',
    update(dt, env) {
      spin.rotation.y += env.animDt * 0.004;
    },
  };
  // Only the guide ring turns, so the photo stays exactly as seen from Earth.
  const spin = new THREE.Group();
  guides.add(spin);

  const add = (pos, info, label, color = '#ffd8a8', guide = false) => {
    const spot = ctx.makeHotspot(pos, info, color);
    disk.add(spot.mesh);
    scene.pickMeshes.push(spot.pick);
    scene.labels.push({ sprite: ctx.makeLabel(label, '#ffe6c4'), obj: spot.mesh, radius: 0.006, guide });
  };
  add(new THREE.Vector3(0, 0.012, 0), {
    name: 'Andromeda Galaxy (M31)', type: 'Spiral galaxy, the largest in our Local Group',
    stats: ['Distance: ~2.5 million light-years', 'Diameter: ~220,000 light-years', 'About 1 trillion stars'],
    fact: 'It is the most distant thing you can see with your naked eye.',
  }, 'Andromeda');
  add(m32Pos, {
    name: 'M32', type: 'Compact elliptical satellite galaxy',
    stats: ['~6,500 light-years across', 'Hundreds of millions of stars', 'Has its own supermassive black hole'],
    fact: 'It may be the core of a bigger galaxy that Andromeda stripped bare.',
  }, 'M32', '#ffe0b0', true);
  add(m110Pos, {
    name: 'M110', type: 'Dwarf elliptical satellite galaxy',
    stats: ['~17,000 light-years across', 'Mostly old stars', 'Orbits Andromeda'],
    fact: 'Andromeda has more than 30 known satellite galaxies.',
  }, 'M110', '#ffe0b0', true);
  add(new THREE.Vector3(-R * 0.62, 0.004, R * 0.1), {
    name: 'Ring of fire', type: 'Star-forming ring of gas and dust',
    stats: ['~32,000 light-years from the centre', 'Pink clumps are newborn-star nebulae', 'Possibly stirred up by a collision with M32'],
    fact: 'Most of Andromeda’s new stars are being born in this one ring.',
  }, 'Star-forming ring', '#ffb0c0', true);
  add(new THREE.Vector3(R * 0.7, 0.004, -R * 0.2), {
    name: 'Collision course', type: 'Andromeda and the Milky Way',
    stats: ['Approaching at ~110 km/s', 'First close pass: in roughly 4–5 billion years', 'They may merge into one big elliptical galaxy'],
    fact: 'Stars are so far apart that almost none will actually collide.',
  }, 'Coming our way', '#9fc2ff', true);

  // Guide: the disk's outline, so the tilt is easy to read.
  const outline = new THREE.LineLoop(
    new THREE.BufferGeometry().setFromPoints(Array.from({ length: 160 }, (_, i) =>
      new THREE.Vector3(Math.cos(i / 160 * Math.PI * 2) * R * 0.92, 0, Math.sin(i / 160 * Math.PI * 2) * R * 0.92))),
    new THREE.LineBasicMaterial({ color: 0xe8c8a0, transparent: true, opacity: 0.25, depthWrite: false, toneMapped: false }),
  );
  spin.add(outline);
  return scene;
}
