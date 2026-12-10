// Gigapixel viewer: ESA/Hubble and ESA/Webb zoomable images, streamed tile by
// tile (Zoomify pyramids from their CDNs, which allow cross-origin use) onto a
// curved screen that wraps around you. Only the tiles in view, at the detail
// the screen can show, are loaded; coarser ones fill in while they arrive.
//
// Controls: pinch (or trigger) and drag to pan; pinch with both hands and pull
// apart to zoom; thumbstick or mouse wheel to zoom; the menu has the rest.

import * as THREE from 'three';
import { TextPanel } from '../ui.js?v=30';

const HUBBLE = 'https://cdn.esahubble.org/archives/images/zoomable/';
const WEBB = 'https://cdn.esawebb.org/archives/images/zoomable/';
// Roman's first images are Deep Zoom pyramids on STScI's servers, which only
// let STScI's own viewer read them; wsrv.nl (an open-source image proxy) relays
// the tiles with the cross-origin header WebGL needs.
const ROMAN = 'https://wsrv.nl/?q=92&output=jpg&url=stsci-opo.org/STScI-';
const ROMAN_CREDIT = 'NASA, STScI';
const roman = (id, w, h, title, note, fmt = 'jpg') => ({ id, dzi: true, fmt, base: ROMAN, w, h, title, note: `Roman · ${note}`, credit: ROMAN_CREDIT, group: 'Roman Space Telescope · first images' });
export const GIGAPIXEL_IMAGES = [
  roman('01M8S7KHFSSGZG3Y26GBBRKDS8', 97501, 107819, 'Milky Way Core', '10.5 gigapixels · 300 million stars'),
  roman('01M8PTVR3M16AVNEX6S6D1HV45', 55320, 57844, 'Orion Nebula', 'eight fields of view stitched together'),
  roman('01M84PD57MCHYM3B4JF4878WPS', 52205, 31171, 'Large Magellanic Cloud', 'a satellite galaxy of our Milky Way'),
  roman('01M8T3MQVVB82KNJ2RBHKEM0ND', 45680, 28406, 'Carina Nebula Complex', 'a billion-pixel star field'),
  roman('01M8G3A09A2C9YBP30DJNDAQNK', 31000, 21000, 'Abell 3128', 'a galaxy cluster 800 million light-years away'),
  roman('01M89HW1PJ88FH3T7X9EATNR95', 30237, 19976, 'Fornax A', 'a galactic odd couple, 65 million light-years away', 'png'),
  { id: 'heic1502a', base: HUBBLE, w: 69536, h: 22230, title: 'Andromeda Galaxy', short: 'Andromeda', note: 'Hubble · 1.5 gigapixels · over 100 million stars', credit: 'NASA, ESA, J. Dalcanton, B.F. Williams, L.C. Johnson (University of Washington), the PHAT team, R. Gendler' },
  { id: 'heic2501a', base: HUBBLE, w: 42208, h: 9870, title: 'Andromeda panorama (2025)', short: 'Andromeda 2025', note: 'Hubble · the largest photomosaic of Andromeda', credit: 'NASA, ESA, B.F. Williams (University of Washington), Z. Chen, L.C. Johnson, D. Lang' },
  { id: 'heic0707a', base: HUBBLE, w: 29566, h: 14321, title: 'Carina Nebula', note: 'Hubble · star birth in the extreme', credit: 'NASA, ESA, N. Smith (University of California, Berkeley), The Hubble Heritage Team (STScI/AURA)' },
  { id: 'heic0601a', base: HUBBLE, w: 18000, h: 18000, title: 'Orion Nebula', note: 'Hubble · 3000 stars, many just born', credit: 'NASA, ESA, M. Robberto (STScI/ESA) and the Hubble Space Telescope Orion Treasury Project Team' },
  { id: 'heic1206a', base: HUBBLE, w: 20323, h: 16259, title: 'Tarantula Nebula', note: 'Hubble · the biggest stellar nursery near us', credit: 'NASA, ESA, D. Lennon and E. Sabbi (ESA/STScI), J. Anderson, S. E. de Mink, R. van der Marel, T. Sohn, N. Walborn (STScI), et al.' },
  { id: 'heic0506a', base: HUBBLE, w: 11477, h: 7965, title: 'Whirlpool Galaxy', note: 'Hubble · M51 and its companion', credit: 'NASA, ESA, S. Beckwith (STScI) and The Hubble Heritage Team (STScI/AURA)' },
  { id: 'heic1509a', base: HUBBLE, w: 8919, h: 6683, title: 'Westerlund 2', note: 'Hubble · 25th anniversary image', credit: 'NASA, ESA, the Hubble Heritage Team (STScI/AURA), A. Nota (ESA/STScI), and the Westerlund 2 Science Team' },
  { id: 'weic2205a', base: WEBB, w: 14575, h: 8441, title: 'Cosmic Cliffs', note: 'Webb · the edge of a star-forming cavity in Carina', credit: 'NASA, ESA, CSA, STScI' },
  { id: 'weic2212a', base: WEBB, w: 14557, h: 8418, title: 'Tarantula Nebula (Webb)', short: 'Tarantula (Webb)', note: 'Webb · in infrared, through the dust', credit: 'NASA, ESA, CSA, STScI, Webb ERO Production Team' },
  { id: 'weic2301a', base: WEBB, w: 7884, h: 11451, title: 'NGC 346', note: 'Webb · a star cluster in the Small Magellanic Cloud', credit: 'NASA, ESA, CSA, O. De Marchi (ESA), M. Meixner, A. Pagan (STScI)' },
];

const D = 1.8;                    // screen radius (m): you sit at its centre
const ARC0 = 1.75, H0 = 1.5;      // screen size with the whole image in view (~100 deg x 1.5 m)
const MAX_ARC = 5.8;              // it grows as you zoom, up to ~330 degrees around you...
const MAX_H = 2 * D * Math.tan(Math.PI / 4); // ...and 90 degrees top to bottom
const PX_PER_RAD = 1200;          // detail we load: image pixels per radian (~21 per degree)
const TILE = 256;
const MAX_LOADS = 6, MAX_TEXTURES = 420, POOL = 480;

const TILE_VS = /* glsl */`
  uniform vec4 uRect;   // screen x0, y0, x1, y1 (0..1, y down)
  uniform vec4 uUv;     // tile u0, v0, u1, v1 (0..1, v down)
  uniform float uArc, uH;
  varying vec2 vUv;
  void main() {
    vec2 t = vec2(uv.x, 1.0 - uv.y);
    vec2 s = mix(uRect.xy, uRect.zw, t);
    float a = (s.x - 0.5) * uArc;
    vec3 p = vec3(sin(a) * ${D.toFixed(3)}, (0.5 - s.y) * uH, ${D.toFixed(3)} - cos(a) * ${D.toFixed(3)});
    vUv = mix(uUv.xy, uUv.zw, t);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
  }`;
const TILE_FS = /* glsl */`
  uniform sampler2D map;
  uniform float uFade;
  varying vec2 vUv;
  void main() {
    gl_FragColor = vec4(texture2D(map, vec2(vUv.x, 1.0 - vUv.y)).rgb * uFade, 1.0);
    #include <colorspace_fragment>
  }`;

export function createGigapixelScene(ctx) {
  const root = new THREE.Group();
  root.position.y = 0.12; // centre the screen on your eyes (the scene sits 12 cm low)
  const geo = new THREE.PlaneGeometry(1, 1, 24, 4);
  const shape = { uArc: { value: ARC0 }, uH: { value: H0 } }; // shared by every tile

  // Dark backing so the room does not show around a narrow image.
  const backing = new THREE.Mesh(new THREE.PlaneGeometry(1, 1, 128, 2), new THREE.ShaderMaterial({
    uniforms: { ...shape, uRect: { value: new THREE.Vector4(-0.003, -0.006, 1.003, 1.006) }, uUv: { value: new THREE.Vector4() } },
    vertexShader: TILE_VS,
    fragmentShader: 'void main() { gl_FragColor = vec4(0.012, 0.014, 0.024, 1.0); }',
    depthWrite: false, depthTest: false, side: THREE.DoubleSide,
  }));
  backing.renderOrder = -10;
  backing.frustumCulled = false;
  root.add(backing);

  const pool = [];
  for (let i = 0; i < POOL; i++) {
    const m = new THREE.Mesh(geo, new THREE.ShaderMaterial({
      uniforms: { ...shape, map: { value: null }, uRect: { value: new THREE.Vector4() }, uUv: { value: new THREE.Vector4() }, uFade: { value: 1 } },
      vertexShader: TILE_VS, fragmentShader: TILE_FS, depthWrite: false, depthTest: false, side: THREE.DoubleSide,
    }));
    m.frustumCulled = false;
    m.visible = false;
    root.add(m);
    pool.push(m);
  }

  // Title and credit under the screen (hidden once the screen fills your view).
  const caption = new TextPanel(1.2, 0.06);
  root.add(caption.mesh);

  let img = null, levels = [], view = null, imageIndex = 0, baseLevel = 0;
  const cache = new Map();   // key -> { tex, state: 'loading' | 'ready' | 'failed', used, born }
  let loading = 0, frame = 0;

  function setImage(index) {
    imageIndex = (index + GIGAPIXEL_IMAGES.length) % GIGAPIXEL_IMAGES.length;
    img = GIGAPIXEL_IMAGES[imageIndex];
    for (const e of cache.values()) e.tex?.dispose();
    cache.clear();
    // Zoomify levels, coarsest first: halve until it fits in one tile.
    levels = [];
    let w = img.w, h = img.h;
    for (;;) { levels.unshift({ w, h }); if (w <= TILE && h <= TILE) break; w = Math.ceil(w / 2); h = Math.ceil(h / 2); }
    let offset = 0;
    const maxN = Math.ceil(Math.log2(Math.max(img.w, img.h)));
    levels.forEach((l, i) => { l.n = img.dzi ? maxN - (levels.length - 1 - i) : i; });
    for (const l of levels) { l.cols = Math.ceil(l.w / TILE); l.rows = Math.ceil(l.h / TILE); l.offset = offset; offset += l.cols * l.rows; }
    // Base: the finest level with at most 4x3 tiles, loaded first and always drawn.
    baseLevel = 0;
    levels.forEach((l, i) => { if (l.cols <= 4 && l.rows <= 3) baseLevel = i; });
    fit();
    caption.setLines([
      { text: `${img.title}  ·  ${(img.w * img.h / 1e6).toFixed(0)} megapixels (${img.w.toLocaleString()} × ${img.h.toLocaleString()})`, size: 0.36, weight: 700 },
      { text: `${img.note}  ·  Credit: ${img.credit}`, size: 0.24, color: '#b8c2dc' },
    ]);
  }

  // The view: image point at the screen's centre, and zoom as image pixels per
  // radian of your view. The screen is as big as the image at that zoom, up to
  // its limits; past them you pan around inside it.
  const fitPpr = () => Math.max(img.w / ARC0, img.h * D / H0);
  function fit() { view = { cx: img.w / 2, cy: img.h / 2, ppr: fitPpr() }; }
  let arc = ARC0, sh = H0, vw = 1, vh = 1;
  function clampView() {
    view.ppr = THREE.MathUtils.clamp(view.ppr, Math.min(PX_PER_RAD / 3, fitPpr()), fitPpr()); // bigger = zoomed out
    arc = Math.min(img.w / view.ppr, MAX_ARC);
    sh = Math.min(img.h * D / view.ppr, MAX_H);
    vw = arc * view.ppr;
    vh = sh / D * view.ppr;
    view.cx = THREE.MathUtils.clamp(view.cx, vw / 2, Math.max(img.w - vw / 2, vw / 2));
    view.cy = THREE.MathUtils.clamp(view.cy, vh / 2, Math.max(img.h - vh / 2, vh / 2));
  }

  function tileUrl(L, x, y) {
    const l = levels[L];
    if (img.dzi) return `${img.base}${img.id}/manifest_files/${l.n}/${x}_${y}.${img.fmt}`;
    const group = Math.floor((l.offset + y * l.cols + x) / 256);
    return `${img.base}${img.id}/TileGroup${group}/${L}-${x}-${y}.jpg`;
  }
  function request(L, x, y, key) {
    const entry = { tex: null, state: 'loading', used: frame, born: 0 };
    cache.set(key, entry);
    loading++;
    const forImage = img;
    const im = new Image();
    im.crossOrigin = 'anonymous';
    im.onload = () => {
      loading--;
      if (forImage !== img || cache.get(key) !== entry) return;
      const tex = new THREE.Texture(im);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.generateMipmaps = true;
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
      tex.anisotropy = 4;
      tex.needsUpdate = true;
      entry.tex = tex;
      entry.state = 'ready';
      entry.born = performance.now();
    };
    im.onerror = () => { loading--; entry.state = 'failed'; };
    im.src = tileUrl(L, x, y);
  }
  function evict() {
    if (cache.size <= MAX_TEXTURES) return;
    const old = [...cache.entries()].filter(([k, e]) => e.state !== 'loading' && e.used !== frame && !k.startsWith(baseLevel + '-'))
      .sort((a, b) => a[1].used - b[1].used);
    for (let i = 0; i < old.length && cache.size > MAX_TEXTURES; i++) { old[i][1].tex?.dispose(); cache.delete(old[i][0]); }
  }

  // Tiles of level L that cover the view; fn(x, y, px0, py0, px1, py1) in full-res pixels.
  function visibleTiles(L, fn) {
    const l = levels[L];
    const kx = img.w / l.w, ky = img.h / l.h;
    const x0 = Math.max(0, Math.floor((view.cx - vw / 2) / kx / TILE)), x1 = Math.min(l.cols - 1, Math.floor((view.cx + vw / 2) / kx / TILE));
    const y0 = Math.max(0, Math.floor((view.cy - vh / 2) / ky / TILE)), y1 = Math.min(l.rows - 1, Math.floor((view.cy + vh / 2) / ky / TILE));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const o = img.dzi ? 1 : 0; // Deep Zoom tiles carry a 1-pixel overlap on inner edges
      fn(x, y, (x * TILE - (x ? o : 0)) * kx, (y * TILE - (y ? o : 0)) * ky, Math.min((x + 1) * TILE + o, l.w) * kx, Math.min((y + 1) * TILE + o, l.h) * ky);
    }
  }

  let used = 0;
  function place(tex, px0, py0, px1, py1, order, fade) {
    if (used >= POOL) return;
    const sx0 = 0.5 + (px0 - view.cx) / vw, sx1 = 0.5 + (px1 - view.cx) / vw;
    const sy0 = 0.5 + (py0 - view.cy) / vh, sy1 = 0.5 + (py1 - view.cy) / vh;
    if (sx1 <= 0 || sx0 >= 1 || sy1 <= 0 || sy0 >= 1) return;
    // Clip to the screen, and the tile's texture coordinates with it.
    const cx0 = Math.max(sx0, 0), cx1 = Math.min(sx1, 1), cy0 = Math.max(sy0, 0), cy1 = Math.min(sy1, 1);
    const m = pool[used++];
    m.visible = true;
    m.renderOrder = order;
    const u = m.material.uniforms;
    u.map.value = tex;
    u.uRect.value.set(cx0, cy0, cx1, cy1);
    u.uUv.value.set((cx0 - sx0) / (sx1 - sx0), (cy0 - sy0) / (sy1 - sy0), (cx1 - sx0) / (sx1 - sx0), (cy1 - sy0) / (sy1 - sy0));
    u.uFade.value = fade;
  }

  function targetLevel() {
    for (let L = 0; L < levels.length; L++) if (levels[L].w / img.w * view.ppr >= PX_PER_RAD * 0.85) return L;
    return levels.length - 1;
  }

  let statusText = '';
  function update() {
    frame++;
    clampView();
    shape.uArc.value = arc;
    shape.uH.value = sh;
    caption.mesh.visible = sh < 1.6;
    caption.mesh.position.set(0, -sh / 2 - 0.05, 0.05);
    const Lt = Math.max(targetLevel(), baseLevel);
    // Requests: the base level first, then the target level from the centre out.
    const wanted = [];
    const want = (L) => visibleTiles(L, (x, y, a, b, c, d) => {
      const key = `${L}-${x}-${y}`;
      const e = cache.get(key);
      if (e) { e.used = frame; return; }
      wanted.push({ L, x, y, key, dist: (L === baseLevel ? -1e12 : 0) + Math.hypot((a + c) / 2 - view.cx, (b + d) / 2 - view.cy) });
    });
    want(baseLevel);
    if (Lt > baseLevel) want(Lt);
    if (loading < MAX_LOADS) {
      wanted.sort((p, q) => p.dist - q.dist);
      for (const t of wanted) { if (loading >= MAX_LOADS) break; request(t.L, t.x, t.y, t.key); }
    }
    // Draw coarse to fine (the base, then the last three levels); finer tiles
    // cover coarser ones as they arrive.
    used = 0;
    const now = performance.now();
    for (let L = baseLevel; L <= Lt; L++) {
      if (L !== baseLevel && L < Lt - 2) continue;
      visibleTiles(L, (x, y, a, b, c, d) => {
        const e = cache.get(`${L}-${x}-${y}`);
        if (e?.state !== 'ready') return;
        e.used = frame;
        place(e.tex, a, b, c, d, L, L === baseLevel ? 1 : Math.min((now - e.born) / 250, 1) * 0.999 + 0.001);
      });
    }
    for (let i = used; i < POOL; i++) pool[i].visible = false;
    evict();
    const zoom = fitPpr() / view.ppr;
    const deg = Math.round(arc * 180 / Math.PI);
    statusText = zoom < 1.05 ? `${img.title} · the whole image` : `${img.title} · ${zoom.toFixed(zoom < 10 ? 1 : 0)}× zoom · screen ${deg}° wide`;
  }

  // Pan and zoom by grabbing the image. Points are hand/controller positions in
  // world space; their directions from your head say where on the screen they are.
  const tmp = new THREE.Vector3(), headL = new THREE.Vector3();
  let grab = null;
  function dirAngles(p, head) {
    root.worldToLocal(tmp.copy(p));
    root.worldToLocal(headL.copy(head));
    tmp.sub(headL);
    return { yaw: Math.atan2(tmp.x, -tmp.z), pitch: Math.atan2(tmp.y, Math.hypot(tmp.x, tmp.z)) };
  }
  function handleGrab(points, head, start) {
    if (start || !grab || grab.n !== points.length) {
      grab = points.length ? { n: points.length, view: { ...view }, a: points.map((p) => dirAngles(p, head)), d: points.length > 1 ? points[0].distanceTo(points[1]) : 1 } : null;
      return;
    }
    const v0 = grab.view;
    if (points.length === 1) {
      const a = dirAngles(points[0], head), a0 = grab.a[0];
      view.cx = v0.cx + (a0.yaw - a.yaw) * v0.ppr;
      view.cy = v0.cy + (Math.tan(a.pitch) - Math.tan(a0.pitch)) * v0.ppr;
    } else {
      view.ppr = v0.ppr * grab.d / Math.max(points[0].distanceTo(points[1]), 0.005);
      clampView();
      const mid = (arr) => ({ yaw: (arr[0].yaw + arr[1].yaw) / 2, pitch: (arr[0].pitch + arr[1].pitch) / 2 });
      const m0 = mid(grab.a), m = mid(points.map((p) => dirAngles(p, head)));
      // Keep the image point that was between your hands between them.
      const ax = v0.cx + m0.yaw * v0.ppr, ay = v0.cy - Math.tan(m0.pitch) * v0.ppr;
      view.cx = ax - m.yaw * view.ppr;
      view.cy = ay + Math.tan(m.pitch) * view.ppr;
    }
  }
  function zoomBy(k) { view.ppr *= k; }
  // Move the view by angles (rad): +x right, +y down.
  function panBy(dx, dy) { view.cx += dx * view.ppr; view.cy += dy * view.ppr; }

  setImage(0);

  const scene = {
    id: 'gigapixel',
    title: 'Gigapixel',
    blurb: 'Hubble & Webb, fully zoomable',
    accent: '#7fd4ff',
    root,
    radius: 1.5,           // puts the screen's centre of curvature at your eyes
    xrScale: 1,
    placement: 'standing',
    timeBased: false,
    pickMeshes: [],
    labels: [],
    guides: new THREE.Group(),
    foveation: 0.33,
    bloom: { strength: 0, threshold: 1 },
    get statusTitle() { return statusText; },
    handleGrab,
    zoomBy,
    panBy,
    update() { update(); },
    objects: [
      ...GIGAPIXEL_IMAGES.map((im, i) => ({
        id: im.id, label: im.short || im.title, group: im.group || 'Hubble & Webb', perRow: 5,
        thumb: im.dzi ? `${im.base}${im.id}/manifest_files/8/0_0.${im.fmt}` : `${im.base.replace('zoomable/', 'thumb300y/')}${im.id}.jpg`,
        run: () => setImage(i), active: () => imageIndex === i,
      })),
      { id: 'out', label: 'Zoom out', icon: 'zoomout', group: 'View', run: () => zoomBy(1.6) },
      { id: 'in', label: 'Zoom in', icon: 'zoomin', group: 'View', run: () => zoomBy(1 / 1.6) },
      { id: 'fit', label: 'Whole image', icon: 'fit', group: 'View', run: () => fit() },
    ],
  };
  return scene;
}

export function drawGigapixelThumb(c, w, h) {
  const g = c.createRadialGradient(w * 0.5, h * 0.5, 2, w * 0.5, h * 0.5, w * 0.6);
  g.addColorStop(0, '#fff2d8'); g.addColorStop(0.08, '#f0c890'); g.addColorStop(0.35, '#6a5a78'); g.addColorStop(1, '#070812');
  c.fillStyle = '#070812'; c.fillRect(0, 0, w, h);
  c.save(); c.translate(w / 2, h / 2); c.rotate(-0.5); c.scale(1, 0.32); c.fillStyle = g; c.beginPath(); c.arc(0, 0, w * 0.48, 0, Math.PI * 2); c.fill(); c.restore();
  for (let i = 0; i < 160; i++) { c.fillStyle = `rgba(255,255,255,${Math.random() * 0.8})`; c.fillRect(Math.random() * w, Math.random() * h, 1.5, 1.5); }
  // A zoom box, to say "zoomable".
  c.strokeStyle = '#7fd4ff'; c.lineWidth = 4; c.strokeRect(w * 0.6, h * 0.2, w * 0.18, h * 0.22);
  c.beginPath(); c.moveTo(w * 0.78, h * 0.42); c.lineTo(w * 0.92, h * 0.62); c.stroke();
}
