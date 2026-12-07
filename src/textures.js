// Procedural planet textures, painted on canvases at startup so the app needs
// no image downloads. Noise is sampled on the unit sphere, so the maps have
// no seam and no pinching at the poles.

import * as THREE from 'three';

function hash(x, y, z, seed) {
  let h = (x * 374761393 + y * 668265263 + z * 2147483647 + seed * 144269504) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function smooth(t) { return t * t * (3 - 2 * t); }

export function noise3(x, y, z, seed) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const xf = smooth(x - xi), yf = smooth(y - yi), zf = smooth(z - zi);
  const lerp = (a, b, t) => a + (b - a) * t;
  const c = (dx, dy, dz) => hash(xi + dx, yi + dy, zi + dz, seed);
  return lerp(
    lerp(lerp(c(0, 0, 0), c(1, 0, 0), xf), lerp(c(0, 1, 0), c(1, 1, 0), xf), yf),
    lerp(lerp(c(0, 0, 1), c(1, 0, 1), xf), lerp(c(0, 1, 1), c(1, 1, 1), xf), yf),
    zf);
}

export function fbm(x, y, z, octaves = 5, seed = 1) {
  let sum = 0, amp = 0.5, freq = 1, norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * noise3(x * freq, y * freq, z * freq, seed + i * 17);
    norm += amp;
    amp *= 0.5;
    freq *= 2.03;
  }
  return sum / norm;
}

const clamp01 = (t) => Math.min(1, Math.max(0, t));
const sstep = (a, b, t) => smooth(clamp01((t - a) / (b - a)));
const mix = (c1, c2, t) => [c1[0] + (c2[0] - c1[0]) * t, c1[1] + (c2[1] - c1[1]) * t, c1[2] + (c2[2] - c1[2]) * t];

function paint(w, h, fn) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(w, h);
  const d = img.data;
  for (let j = 0; j < h; j++) {
    const lat = (0.5 - (j + 0.5) / h) * Math.PI;
    const cl = Math.cos(lat), y = Math.sin(lat);
    for (let i = 0; i < w; i++) {
      const lon = ((i + 0.5) / w) * 2 * Math.PI;
      const c = fn(cl * Math.cos(lon), y, cl * Math.sin(lon), lat, lon);
      const k = (j * w + i) * 4;
      d[k] = c[0]; d[k + 1] = c[1]; d[k + 2] = c[2]; d[k + 3] = c.length > 3 ? c[3] : 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

function toTexture(canvas) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

const painters = {
  mercury: (x, y, z) => {
    const n = fbm(x * 3, y * 3, z * 3, 5, 11);
    const r = fbm(x * 12, y * 12, z * 12, 3, 12);
    const crater = sstep(0.62, 0.7, r) * 0.25;
    const v = 0.35 + n * 0.45 - crater;
    return mix([90, 86, 82], [205, 198, 188], clamp01(v));
  },
  venus: (x, y, z, lat) => {
    const warp = fbm(x * 2, y * 2, z * 2, 4, 21) * 3;
    const n = fbm(x * 1.5 + warp, y * 5, z * 1.5 + warp, 5, 22);
    const band = 0.5 + 0.5 * Math.sin(lat * 9 + warp * 2);
    return mix([196, 150, 82], [246, 226, 170], clamp01(n * 0.8 + band * 0.3));
  },
  earth: (x, y, z, lat) => {
    const n = fbm(x * 1.8, y * 1.8, z * 1.8, 6, 31);
    const alat = Math.abs(lat) / (Math.PI / 2);
    if (alat > 0.8 + (n - 0.5) * 0.15) return [236, 242, 248];
    if (n < 0.52) {
      const depth = sstep(0.3, 0.52, n);
      return mix([12, 40, 110], [36, 104, 170], depth);
    }
    const dry = fbm(x * 4, y * 4, z * 4, 4, 32);
    const desert = sstep(0.55, 0.75, dry) * (1 - sstep(0.15, 0.45, Math.abs(alat - 0.3)));
    const high = sstep(0.66, 0.75, n);
    let c = mix([52, 112, 48], [96, 128, 60], dry);
    c = mix(c, [196, 168, 110], desert);
    c = mix(c, [130, 112, 96], high * 0.7);
    return c;
  },
  earthClouds: (x, y, z) => {
    const n = fbm(x * 3 + 7, y * 4.5, z * 3, 6, 41);
    const a = sstep(0.5, 0.72, n);
    return [255, 255, 255, Math.round(a * 220)];
  },
  mars: (x, y, z, lat) => {
    const n = fbm(x * 2.5, y * 2.5, z * 2.5, 6, 51);
    const alat = Math.abs(lat) / (Math.PI / 2);
    if (alat > 0.86 + (n - 0.5) * 0.12) return [240, 232, 224];
    const dark = sstep(0.5, 0.62, fbm(x * 1.6, y * 1.6, z * 1.6, 4, 52));
    let c = mix([170, 82, 42], [222, 132, 80], n);
    return mix(c, [110, 58, 38], dark * 0.7);
  },
  jupiter: (x, y, z, lat, lon) => {
    const t = fbm(x * 4, y * 4, z * 4, 5, 61);
    const b = Math.sin(y * 24 + t * 3.2);
    let c = mix([168, 108, 70], [238, 224, 200], 0.5 + 0.5 * b);
    c = mix(c, [200, 160, 120], fbm(x * 10, y * 30, z * 10, 3, 62) * 0.3);
    // Great Red Spot
    let dl = lon - 1.2;
    dl = Math.atan2(Math.sin(dl), Math.cos(dl));
    const spot = Math.hypot((lat + 22 * Math.PI / 180) / 0.07, dl / 0.16);
    c = mix(c, [192, 88, 58], 1 - sstep(0.6, 1.05, spot));
    return c;
  },
  saturn: (x, y, z) => {
    const t = fbm(x * 3, y * 3, z * 3, 4, 71);
    const b = Math.sin(y * 30 + t * 2);
    return mix([196, 164, 110], [240, 222, 172], 0.5 + 0.5 * b * 0.7);
  },
  uranus: (x, y, z) => {
    const t = fbm(x * 2, y * 8, z * 2, 3, 81);
    return mix([140, 206, 214], [184, 232, 236], t * 0.6 + (y + 1) * 0.2);
  },
  neptune: (x, y, z, lat, lon) => {
    const t = fbm(x * 3, y * 3, z * 3, 4, 91);
    const b = Math.sin(y * 14 + t * 3);
    let c = mix([40, 72, 180], [80, 124, 230], 0.5 + 0.5 * b * 0.6);
    let dl = lon - 4.0;
    dl = Math.atan2(Math.sin(dl), Math.cos(dl));
    const spot = Math.hypot((lat + 0.35) / 0.08, dl / 0.18);
    return mix(c, [20, 34, 100], (1 - sstep(0.6, 1, spot)) * 0.8);
  },
  pluto: (x, y, z, lat) => {
    const n = fbm(x * 2.5, y * 2.5, z * 2.5, 5, 111);
    const dark = sstep(0.55, 0.65, fbm(x * 1.2, y * 1.2, z * 1.2, 4, 112)) * (1 - sstep(0.1, 0.5, Math.abs(lat + 0.1)));
    return mix(mix([200, 178, 158], [236, 222, 206], n), [110, 50, 36], dark * 0.8);
  },
  charon: (x, y, z, lat) => {
    const n = fbm(x * 3, y * 3, z * 3, 5, 121);
    const pole = sstep(1.0, 1.3, lat);
    return mix(mix([120, 118, 116], [176, 172, 168], n), [120, 72, 56], pole * 0.8);
  },
  moon: (x, y, z) => {
    const maria = sstep(0.5, 0.6, fbm(x * 1.4, y * 1.4, z * 1.4, 4, 101));
    const n = fbm(x * 6, y * 6, z * 6, 4, 102);
    return mix(mix([150, 148, 144], [214, 212, 206], n), [86, 86, 90], maria * 0.75);
  },
};

// Low-res placeholders: the photographic maps replace them once loaded.
const sizes = { earth: 256, earthClouds: 256 };

export function planetTexture(id) {
  const w = sizes[id] || 256;
  return toTexture(paint(w, w / 2, painters[id]));
}

export function saturnRingTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 4;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(512, 4);
  for (let i = 0; i < 512; i++) {
    const r = i / 511;
    const fine = noise3(r * 80, 0.5, 0.5, 7) * 0.5 + noise3(r * 220, 0.5, 0.5, 8) * 0.5;
    let a = 0.25 + 0.7 * fine;
    if (r > 0.58 && r < 0.63) a *= 0.08; // Cassini division
    if (r < 0.12) a *= r / 0.12 * 0.5; // faint inner C ring
    if (r > 0.95) a *= (1 - r) / 0.05;
    const c = mix([150, 132, 104], [236, 220, 186], fine);
    for (let j = 0; j < 4; j++) {
      const k = (j * 512 + i) * 4;
      img.data[k] = c[0]; img.data[k + 1] = c[1]; img.data[k + 2] = c[2];
      img.data[k + 3] = Math.round(clamp01(a) * 255);
    }
  }
  ctx.putImageData(img, 0, 0);
  return toTexture(canvas);
}

export function glowTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(128, 128, 0, 128, 128, 128);
  g.addColorStop(0.0, 'rgba(255,240,200,1)');
  g.addColorStop(0.18, 'rgba(255,200,110,0.65)');
  g.addColorStop(0.4, 'rgba(255,140,40,0.18)');
  g.addColorStop(1.0, 'rgba(255,100,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
