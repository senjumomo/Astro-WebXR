// A JWST image shown at full photographic quality, sculpted into 3D.
//
// The real Webb image (4096 px) is draped over a finely tessellated surface.
// A depth map is estimated from the picture itself: dense, warm-coloured dust
// (the cliffs, the pillars) comes towards you, the glowing blue cavity behind
// falls away, and bright rims stand out in relief. The borders dissolve into
// space, so you see a floating piece of the nebula, not a poster.

import * as THREE from 'three';

export function createNebulaScene(ctx, cfg) {
  const root = new THREE.Group();
  const content = new THREE.Group();
  root.add(content);
  const url = (name) => `assets/textures/${name}?v=${ctx.version}`;
  const scene = {
    id: cfg.id,
    title: cfg.title,
    blurb: cfg.blurb,
    accent: cfg.accent,
    thumb: url(cfg.thumb),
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
      // A very slow sway, so the depth reads even when you stand still.
      content.rotation.y = Math.sin(env.anim * 0.06) * 0.07;
      content.rotation.x = Math.sin(env.anim * 0.043) * 0.025;
    },
  };
  root.add(scene.guides);

  // Build from the small thumbnail at once; swap in the 4K image when it arrives.
  let mesh = null;
  const preview = new Image();
  const full = new Image();
  preview.onload = () => { if (!mesh) build(preview); };
  full.onload = () => {
    if (!mesh) { build(full); return; }
    const old = mesh.material.map;
    mesh.material.map = makeTexture(full);
    mesh.material.needsUpdate = true;
    old.dispose();
  };
  preview.src = url(cfg.thumb);
  full.src = url(cfg.image);

  function makeTexture(image) {
    const t = new THREE.Texture(image);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    t.needsUpdate = true;
    return t;
  }

  function build(image) {
    const aspect = image.width / image.height;
    const W = cfg.width, H = W / aspect, D = cfg.depth;

    // --- Depth map from colour and brightness ---------------------------
    const gw = 320, gh = Math.round(gw / aspect);
    const canvas = document.createElement('canvas');
    canvas.width = gw; canvas.height = gh;
    const c2d = canvas.getContext('2d', { willReadFrequently: true });
    c2d.drawImage(image, 0, 0, gw, gh);
    const px = c2d.getImageData(0, 0, gw, gh).data;
    const raw = new Float32Array(gw * gh);
    for (let i = 0; i < gw * gh; i++) {
      const r = px[i * 4] / 255, g = px[i * 4 + 1] / 255, b = px[i * 4 + 2] / 255;
      const L = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const warm = THREE.MathUtils.smoothstep(r - b, cfg.warmLo, cfg.warmHi);
      raw[i] = cfg.dustWeight * warm + cfg.lumWeight * L;
    }
    const broad = blur(raw, gw, gh, Math.round(gw / 40), 3);
    const fine = blur(raw, gw, gh, 1, 2);
    const h = new Float32Array(gw * gh);
    for (let i = 0; i < h.length; i++) h[i] = broad[i] + (fine[i] - broad[i]) * cfg.relief;
    normalise(h);

    // Relief, flattened towards the edges and gently bowed, so the piece
    // reads as a volume rather than a sheet.
    const height = (u, v) => {
      const x = Math.min(gw - 1.001, Math.max(0, u * (gw - 1)));
      const y = Math.min(gh - 1.001, Math.max(0, v * (gh - 1)));
      const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
      const k = y0 * gw + x0;
      const a = h[k] + (h[k + 1] - h[k]) * fx;
      const b = h[k + gw] + (h[k + gw + 1] - h[k + gw]) * fx;
      const val = a + (b - a) * fy;
      const edge = THREE.MathUtils.smoothstep(Math.min(u, 1 - u, v, 1 - v) * 2, 0, 0.5);
      const bowl = ((u - 0.5) ** 2 + (v - 0.5) ** 2) * 0.6;
      return (val - 0.5) * D * (0.35 + 0.65 * edge) - bowl * D;
    };

    // --- Surface ---------------------------------------------------------
    const segX = cfg.segments, segY = Math.round(segX / aspect);
    const geo = new THREE.PlaneGeometry(W, H, segX, segY);
    const pos = geo.attributes.position, uv = geo.attributes.uv;
    for (let i = 0; i < pos.count; i++) pos.setZ(i, height(uv.getX(i), 1 - uv.getY(i)));
    geo.computeVertexNormals();
    geo.computeBoundingSphere();

    mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
      map: makeTexture(image),
      alphaMap: edgeMask(cfg.seed, 0.1),
      transparent: true,
      side: THREE.DoubleSide,
      toneMapped: false,
    }));
    content.add(mesh);

    // A soft glow of the same image behind, spilling past the dissolved edges.
    const glow = new THREE.Mesh(new THREE.PlaneGeometry(W * 1.15, H * 1.15), new THREE.MeshBasicMaterial({
      map: makeTexture(preview.complete && preview.naturalWidth ? preview : image),
      alphaMap: edgeMask(cfg.seed + 1, 0.3),
      transparent: true, opacity: 0.3, toneMapped: false, depthWrite: false,
      blending: THREE.AdditiveBlending,
    }));
    glow.position.z = -D * 0.8;
    glow.renderOrder = -1;
    content.add(glow);

    // --- Hotspots ---------------------------------------------------------
    for (const s of cfg.hotspots) {
      const p = new THREE.Vector3((s.u - 0.5) * W, (0.5 - s.v) * H, height(s.u, s.v) + 0.015);
      const spot = ctx.makeHotspot(p, s, cfg.accent);
      content.add(spot.mesh);
      scene.pickMeshes.push(spot.pick);
      scene.labels.push({ sprite: ctx.makeLabel(s.label || s.name, '#ffe6b0'), obj: spot.mesh, radius: 0.006, guide: true });
    }
    ctx.onSceneBuilt(scene);
  }

  return scene;
}

// Box blur, repeated (approximates a Gaussian).
function blur(src, w, h, r, passes) {
  const a = Float32Array.from(src), b = new Float32Array(src.length);
  const n = 2 * r + 1;
  for (let p = 0; p < passes; p++) {
    for (let y = 0; y < h; y++) {
      const row = y * w;
      let s = 0;
      for (let x = -r; x <= r; x++) s += a[row + Math.min(w - 1, Math.max(0, x))];
      for (let x = 0; x < w; x++) {
        b[row + x] = s / n;
        s += a[row + Math.min(w - 1, x + r + 1)] - a[row + Math.max(0, x - r)];
      }
    }
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let y = -r; y <= r; y++) s += b[Math.min(h - 1, Math.max(0, y)) * w + x];
      for (let y = 0; y < h; y++) {
        a[y * w + x] = s / n;
        s += b[Math.min(h - 1, y + r + 1) * w + x] - b[Math.max(0, y - r) * w + x];
      }
    }
  }
  return a;
}

// Stretch to 0..1 between the 3rd and 97th percentiles.
function normalise(h) {
  const sorted = Float32Array.from(h).sort();
  const lo = sorted[Math.floor(sorted.length * 0.03)], hi = sorted[Math.floor(sorted.length * 0.97)];
  for (let i = 0; i < h.length; i++) h[i] = Math.min(1, Math.max(0, (h[i] - lo) / (hi - lo + 1e-6)));
}

// Alpha mask that fades the borders out raggedly, like the edge of a cloud.
function edgeMask(seed, margin) {
  const n = 256;
  const c = document.createElement('canvas');
  c.width = c.height = n;
  const g = c.getContext('2d');
  const img = g.createImageData(n, n);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const u = x / (n - 1), v = y / (n - 1);
      const d = Math.min(u, 1 - u, v, 1 - v);
      const wobble = (Math.sin(u * 23 + seed) * Math.sin(v * 19 - seed * 2) + Math.sin((u + v) * 41 + seed * 3) * 0.5) * margin * 0.3;
      const a = THREE.MathUtils.smoothstep(d + wobble, margin * 0.1, margin);
      const k = (y * n + x) * 4;
      img.data[k] = img.data[k + 1] = img.data[k + 2] = Math.round(a * 255);
      img.data[k + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  return new THREE.CanvasTexture(c);
}

export const CARINA = {
  id: 'carina',
  title: 'Carina Nebula',
  blurb: 'JWST’s Cosmic Cliffs in 3D',
  accent: '#ff9a4a',
  image: 'carina.jpg',
  thumb: 'carina_thumb.jpg',
  width: 1.6,
  depth: 0.42,
  segments: 420,
  warmLo: -0.08,
  warmHi: 0.3,
  dustWeight: 0.7,
  lumWeight: 0.3,
  relief: 0.35,
  seed: 3,
  hotspots: [
    { u: 0.47, v: 0.40, name: 'The Cosmic Cliffs', label: 'Cosmic Cliffs', type: 'Edge of a giant gas cavity, NGC 3324',
      stats: ['Distance: ~7,600 light-years', 'Tallest “peaks”: ~7 light-years high', 'Seen in infrared by JWST’s NIRCam'],
      fact: 'Radiation from hot young stars above is eroding this wall of gas and dust.' },
    { u: 0.58, v: 0.12, name: 'Ionised cavity', type: 'Hot, glowing gas',
      stats: ['Carved by ultraviolet light and stellar winds', 'Glows blue from energised hydrogen and oxygen'],
      fact: 'The massive stars that hollowed it out sit just above the top of this view.' },
    { u: 0.406, v: 0.194, name: 'Foreground star', type: 'A star between us and the nebula',
      stats: ['The six spikes come from JWST’s hexagonal mirrors'],
      fact: 'Every bright star in a Webb image has this six-pointed signature.' },
    { u: 0.30, v: 0.62, name: 'Stellar nurseries', type: 'Protostars hidden in dust',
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
  thumb: 'pillars_thumb.jpg',
  width: 0.9,
  depth: 0.32,
  segments: 260,
  warmLo: -0.02,
  warmHi: 0.35,
  dustWeight: 0.8,
  lumWeight: 0.2,
  relief: 0.3,
  seed: 7,
  hotspots: [
    { u: 0.22, v: 0.62, name: 'Pillars of Creation', label: 'The Pillars', type: 'Columns of cold gas and dust, M16',
      stats: ['Distance: ~6,500 light-years', 'Left pillar: ~4 light-years tall', 'Part of the Eagle Nebula'],
      fact: 'Light we see left them 6,500 years ago; they are slowly being eroded away.' },
    { u: 0.26, v: 0.745, name: 'Lava-red jets', type: 'Outflows from newborn stars',
      stats: ['Supersonic jets hitting surrounding gas', 'Glow from excited hydrogen molecules'],
      fact: 'These stars are only a few hundred thousand years old.' },
    { u: 0.86, v: 0.34, name: 'Pillar tip', type: 'Star-forming knot',
      stats: ['Dense clumps collapse to form stars'],
      fact: 'The crimson glow marks a young star still wrapped in its birth cloud.' },
    { u: 0.72, v: 0.2, name: 'Top pillar', type: 'Eroding column',
      stats: ['Shaped by ultraviolet light from nearby hot stars'],
      fact: 'Its ragged edge shows gas being boiled off into space.' },
  ],
};
