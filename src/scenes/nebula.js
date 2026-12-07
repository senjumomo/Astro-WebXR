// A JWST image turned into a 3D, walk-around cloud of glowing gas.
//
// Every pixel becomes a soft particle that keeps the image's colour. Depth is
// inferred: warm, dusty material is pushed towards you, the blue ionised
// cavity falls back, noise adds billowing relief, and bright point-like
// pixels become twinkling stars scattered through the volume.

import * as THREE from 'three';

export function createNebulaScene(ctx, cfg) {
  const root = new THREE.Group();
  const content = new THREE.Group();
  root.add(content);
  const scene = {
    id: cfg.id,
    title: cfg.title,
    blurb: cfg.blurb,
    accent: cfg.accent,
    thumb: `assets/textures/${cfg.image}?v=${ctx.version}`,
    root,
    radius: cfg.width * 0.55,
    xrScale: 1,
    placement: 'standing',
    timeBased: false,
    pickMeshes: [],
    labels: [],
    guides: new THREE.Group(),
    statusTitle: cfg.title,
    update(dt, env) {
      // Slow, gentle drift so the cloud feels alive.
      content.rotation.y = Math.sin(env.anim * 0.05) * 0.12;
      content.position.y = Math.sin(env.anim * 0.21) * 0.004;
    },
  };
  root.add(scene.guides);

  const img = new Image();
  img.onload = () => build(img);
  img.src = scene.thumb;

  function build(image) {
    const aspect = image.width / image.height;
    const cols = cfg.cols;
    const rows = Math.round(cols / aspect);
    const W = cfg.width, H = W / aspect, D = cfg.depth;
    const spacing = W / cols;
    const canvas = document.createElement('canvas');
    canvas.width = cols; canvas.height = rows;
    const c2d = canvas.getContext('2d', { willReadFrequently: true });
    c2d.drawImage(image, 0, 0, cols, rows);
    const px = c2d.getImageData(0, 0, cols, rows).data;
    const lum = (k) => (0.2126 * px[k] + 0.7152 * px[k + 1] + 0.0722 * px[k + 2]) / 255;

    const gas = new ctx.PointBuffer();
    const stars = new ctx.PointBuffer();
    const rnd = Math.random;
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        const k = (j * cols + i) * 4;
        const r = px[k] / 255, g = px[k + 1] / 255, b = px[k + 2] / 255;
        const L = lum(k);
        if (L < cfg.floor) continue;
        const x = (i / cols - 0.5) * W + (rnd() - 0.5) * spacing;
        const y = (0.5 - j / rows) * H + (rnd() - 0.5) * spacing;
        const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
        const sat = mx > 0 ? (mx - mn) / mx : 0;

        // Point-like bright pixel: a star.
        let peak = L > 0.62 && sat < 0.45;
        if (peak && i > 0 && j > 0 && i < cols - 1 && j < rows - 1) {
          for (const o of [-4, 4, -cols * 4, cols * 4]) if (lum(k + o) > L) { peak = false; break; }
        } else peak = false;
        if (peak) {
          const sz = spacing * (3 + L * 7);
          stars.add(x, y, (rnd() - 0.5) * D * 1.6, Math.min(1, r * 1.1), Math.min(1, g * 1.1), Math.min(1, b * 1.15), sz, 1);
          continue;
        }

        const n = ctx.fbm(i * 0.035, j * 0.035, 0.5, 4, cfg.seed);
        const dust = THREE.MathUtils.clamp((r - b) * 2.2 + 0.2, 0, 1);
        let z = (n - 0.5) * D * 0.9 + dust * D * 0.45 - (1 - dust) * D * 0.35;
        const alpha = THREE.MathUtils.smoothstep(L, cfg.floor, 0.55) * 0.85;
        const boost = 1.15;
        const layers = L > 0.3 ? 2 : 1;
        for (let l = 0; l < layers; l++) {
          gas.add(x, y, z + (l ? (rnd() - 0.5) * D * 0.25 : 0),
            Math.min(1, r * boost), Math.min(1, g * boost), Math.min(1, b * boost),
            spacing * (2.0 + rnd() * 1.4), alpha / layers + (l ? 0 : 0.05));
        }
      }
    }
    content.add(ctx.makePoints(gas, ctx.makePointsMaterial({ falloff: 3.2 })));
    content.add(ctx.makePoints(stars, ctx.makePointsMaterial({ twinkle: 0.25, falloff: 6 })));

    for (const h of cfg.hotspots) {
      const pos = new THREE.Vector3((h.u - 0.5) * W, (0.5 - h.v) * H, (h.z ?? 0.4) * D);
      const spot = ctx.makeHotspot(pos, h, cfg.accent);
      content.add(spot.mesh);
      scene.pickMeshes.push(spot.pick);
      scene.labels.push({ sprite: ctx.makeLabel(h.label || h.name, '#ffe6b0'), obj: spot.mesh, radius: 0.006, guide: true });
    }
    ctx.onSceneBuilt(scene);
  }

  return scene;
}

export const CARINA = {
  id: 'carina',
  title: 'Carina Nebula',
  blurb: 'JWST’s Cosmic Cliffs in 3D',
  accent: '#ff9a4a',
  image: 'carina.jpg',
  width: 1.3,
  depth: 0.34,
  cols: 360,
  floor: 0.07,
  seed: 3,
  hotspots: [
    { u: 0.47, v: 0.40, z: 0.6, name: 'The Cosmic Cliffs', label: 'Cosmic Cliffs', type: 'Edge of a giant gas cavity, NGC 3324',
      stats: ['Distance: ~7,600 light-years', 'Tallest “peaks”: ~7 light-years high', 'Seen in infrared by JWST’s NIRCam'],
      fact: 'Radiation from hot young stars above is eroding this wall of gas and dust.' },
    { u: 0.58, v: 0.12, z: -0.6, name: 'Ionised cavity', type: 'Hot, glowing gas',
      stats: ['Carved by ultraviolet light and stellar winds', 'Glows blue from energised hydrogen and oxygen'],
      fact: 'The massive stars that hollowed it out sit just above the top of this view.' },
    { u: 0.406, v: 0.194, z: 0.2, name: 'Foreground star', type: 'A star between us and the nebula',
      stats: ['The six spikes come from JWST’s hexagonal mirrors'],
      fact: 'Every bright star in a Webb image has this six-pointed signature.' },
    { u: 0.30, v: 0.58, z: 0.55, name: 'Stellar nurseries', type: 'Protostars hidden in dust',
      stats: ['Dozens of baby stars found here', 'Jets and outflows punch through the cliffs'],
      fact: 'Infrared light lets JWST see stars forming inside dust that blocks visible light.' },
  ],
};

export const PILLARS = {
  id: 'pillars',
  title: 'Pillars of Creation',
  blurb: 'Star birth in the Eagle Nebula',
  accent: '#ffc07a',
  image: 'pillars.jpg',
  width: 0.75,
  depth: 0.26,
  cols: 230,
  floor: 0.07,
  seed: 7,
  hotspots: [
    { u: 0.22, v: 0.62, z: 0.6, name: 'Pillars of Creation', label: 'The Pillars', type: 'Columns of cold gas and dust, M16',
      stats: ['Distance: ~6,500 light-years', 'Left pillar: ~4 light-years tall', 'Part of the Eagle Nebula'],
      fact: 'Light we see left them 6,500 years ago; they are slowly being eroded away.' },
    { u: 0.26, v: 0.745, z: 0.7, name: 'Lava-red jets', type: 'Outflows from newborn stars',
      stats: ['Supersonic jets hitting surrounding gas', 'Glow from excited hydrogen molecules'],
      fact: 'These stars are only a few hundred thousand years old.' },
    { u: 0.86, v: 0.34, z: 0.5, name: 'Pillar tip', type: 'Star-forming knot',
      stats: ['Dense clumps collapse to form stars'],
      fact: 'The crimson glow marks a young star still wrapped in its birth cloud.' },
    { u: 0.72, v: 0.2, z: 0.3, name: 'Top pillar', type: 'Eroding column',
      stats: ['Shaped by ultraviolet light from nearby hot stars'],
      fact: 'Its ragged edge shows gas being boiled off into space.' },
  ],
};
