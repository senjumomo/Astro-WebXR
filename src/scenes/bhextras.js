// Things you can add around the black hole, with simple but honest physics:
//
//  - Drop a star: a tidal disruption event. The star holds together until the
//    tidal radius, then each bit of it follows its own orbit (the "frozen-in"
//    approximation): it is stretched into a stream, roughly half is flung away
//    and half is bound; the bound gas swings back, hits the disk and it flares.
//  - Companion: a star in orbit, pulled into a teardrop, its gas pouring
//    through the inner Lagrange point onto the disk (like Cygnus X-1).
//  - Star orbits: stars on tight elliptical orbits (like the S-stars around
//    Sagittarius A*). Gravity includes the leading general-relativity term, so
//    each orbit slowly turns, tracing a rosette.
//  - Probe: falls in. Seen from outside, its clock runs slow and its light
//    reddens and fades; it never quite crosses the horizon.
//
// Units: the Schwarzschild radius r_s = 1, as in the ray tracer. Orbits run
// much faster than real ones so you can watch them.

import * as THREE from 'three';
import { TextPanel } from '../ui.js?v=26';

const GM = 600;              // sets the time scale: a circular orbit at r = 20 takes ~23 s
const C2 = GM / 0.5;         // c^2, from r_s = 2GM/c^2 = 1
const R_IN = 2.6, R_OUT = 12.0;
const CAP = 12000;           // points drawn per frame, at most

// Newtonian gravity plus the Schwarzschild correction 3GM L^2 / (c^2 r^4):
// it makes orbits precess, and lets low angular momentum orbits plunge.
function accel(px, py, pz, vx, vy, vz, out) {
  const r2 = px * px + py * py + pz * pz;
  const r = Math.sqrt(r2);
  const lx = py * vz - pz * vy, ly = pz * vx - px * vz, lz = px * vy - py * vx;
  const L2 = lx * lx + ly * ly + lz * lz;
  const k = -GM / (r2 * r) * (1 + 3 * L2 / (C2 * r2));
  out[0] = px * k; out[1] = py * k; out[2] = pz * k;
}

// Advance one body (arrays p, v at offset i) by dt, in adaptive leapfrog steps.
const acc = [0, 0, 0];
function integrate(p, v, i, dt) {
  const r = Math.hypot(p[i], p[i + 1], p[i + 2]);
  const hMax = 0.04 * Math.pow(Math.max(r, 1.2), 1.5) / Math.sqrt(GM);
  const n = Math.min(Math.ceil(Math.abs(dt) / hMax), 40);
  const h = dt / n;
  for (let s = 0; s < n; s++) {
    accel(p[i], p[i + 1], p[i + 2], v[i], v[i + 1], v[i + 2], acc);
    v[i] += acc[0] * h * 0.5; v[i + 1] += acc[1] * h * 0.5; v[i + 2] += acc[2] * h * 0.5;
    p[i] += v[i] * h; p[i + 1] += v[i + 1] * h; p[i + 2] += v[i + 2] * h;
    accel(p[i], p[i + 1], p[i + 2], v[i], v[i + 1], v[i + 2], acc);
    v[i] += acc[0] * h * 0.5; v[i + 1] += acc[1] * h * 0.5; v[i + 2] += acc[2] * h * 0.5;
  }
}

const POINTS_VS = /* glsl */`
  attribute vec4 aColor;
  attribute float aSize;
  uniform float uScale;
  uniform float uViewportH;
  uniform vec3 uCamLocal;
  varying vec4 vColor;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    float px = aSize * uScale * uViewportH * 0.5 * projectionMatrix[1][1] / max(-mv.z, 0.01);
    gl_PointSize = clamp(px, 2.0, 96.0);
    // Hidden behind the shadow; dimmed behind the disk.
    vec3 d = position - uCamLocal;
    float len = length(d);
    vec3 dir = d / max(len, 1e-4);
    float occ = 1.0;
    float tc = dot(-uCamLocal, dir);
    if (tc > 0.0 && tc < len) occ *= smoothstep(2.35, 2.85, length(uCamLocal + dir * tc));
    if (uCamLocal.y * position.y < 0.0) {
      vec3 q = uCamLocal + d * (uCamLocal.y / (uCamLocal.y - position.y));
      float rq = length(q.xz);
      if (rq > ${R_IN.toFixed(1)} && rq < ${R_OUT.toFixed(1)}) occ *= 0.4;
    }
    vColor = vec4(aColor.rgb, aColor.a * occ * min(px / 2.0, 1.0));
  }`;
const POINTS_FS = /* glsl */`
  varying vec4 vColor;
  void main() {
    vec2 c = gl_PointCoord * 2.0 - 1.0;
    float r2 = dot(c, c);
    if (r2 > 1.0) discard;
    float f = exp(-r2 * 3.2) + 0.6 * exp(-r2 * 14.0);
    vec3 col = vColor.rgb * f * vColor.a;
    // Additive light over the room: keep alpha small (see the passthrough rule).
    gl_FragColor = vec4(col, clamp(max(col.r, max(col.g, col.b)) * 0.3, 0.0, 1.0));
  }`;

// The companion: a hot blue star stretched towards the hole.
const STAR_VS = /* glsl */`
  uniform vec3 uToHole;
  uniform float uStretch;
  varying vec3 vN;
  varying vec3 vView;
  varying vec3 vP;
  void main() {
    vec3 p = position;
    float k = max(dot(normalize(p), uToHole), 0.0);
    p += uToHole * pow(k, 5.0) * uStretch;
    vP = position;
    vN = normalize(normalMatrix * normal);
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    vView = -mv.xyz;
    gl_Position = projectionMatrix * mv;
  }`;
const STAR_FS = /* glsl */`
  uniform float uT;
  varying vec3 vN;
  varying vec3 vView;
  varying vec3 vP;
  float h(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
  float n3(vec3 p) {
    vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(h(i), h(i + vec3(1,0,0)), f.x), mix(h(i + vec3(0,1,0)), h(i + vec3(1,1,0)), f.x), f.y),
               mix(mix(h(i + vec3(0,0,1)), h(i + vec3(1,0,1)), f.x), mix(h(i + vec3(0,1,1)), h(i + vec3(1,1,1)), f.x), f.y), f.z);
  }
  void main() {
    float mu = max(dot(normalize(vN), normalize(vView)), 0.0);
    float limb = 0.35 + 0.65 * pow(mu, 0.6);
    float g = n3(vP * 3.0 + vec3(0.0, uT * 0.3, 0.0)) * 0.6 + n3(vP * 7.0 - vec3(uT * 0.2)) * 0.4;
    vec3 col = vec3(0.62, 0.76, 1.0) * (1.15 + 0.35 * g) * limb + vec3(0.25, 0.3, 0.4) * pow(1.0 - mu, 3.0);
    gl_FragColor = vec4(col, 1.0);
  }`;

export function makeBlackHoleExtras(ctx, { parent, uniforms, baseBright }) {
  const S = 0.03;
  const group = new THREE.Group();
  group.scale.setScalar(S);
  parent.add(group);

  // One point cloud for everything: gas, stars, trails and the probe.
  const pos = new Float32Array(CAP * 3), col = new Float32Array(CAP * 4), size = new Float32Array(CAP);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('aColor', new THREE.BufferAttribute(col, 4).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1).setUsage(THREE.DynamicDrawUsage));
  const ptUniforms = { uScale: { value: 1 }, uViewportH: ctx.sharedUniforms.uViewportH, uCamLocal: { value: new THREE.Vector3() } };
  const points = new THREE.Points(geo, new THREE.ShaderMaterial({
    uniforms: ptUniforms, vertexShader: POINTS_VS, fragmentShader: POINTS_FS,
    transparent: true, depthWrite: false, depthTest: false, toneMapped: false,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
    blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneFactor,
  }));
  points.frustumCulled = false;
  points.renderOrder = 4; // after the ray-traced volume
  group.add(points);
  ctx.bloom?.add(points);
  let count = 0;
  function emit(x, y, z, r, g, b, a, s) {
    if (count >= CAP) return;
    pos[count * 3] = x; pos[count * 3 + 1] = y; pos[count * 3 + 2] = z;
    col[count * 4] = r; col[count * 4 + 1] = g; col[count * 4 + 2] = b; col[count * 4 + 3] = a;
    size[count] = s;
    count++;
  }

  const camLocal = new THREE.Vector3();
  let flare = 0;
  const say = { text: null, until: 0 };
  let clock = 0;
  function narrate(text, seconds = 6) { say.text = text; say.until = clock + seconds; }

  // ------------------------------------------------------------ star orbits
  const orbitColours = [[0.75, 0.85, 1.0], [1.0, 0.92, 0.8], [0.85, 0.9, 1.0], [1.0, 0.85, 0.7]];
  const ORBITS = [
    { a: 20, e: 0.62, tilt: 0.5, turn: 0.3 },
    { a: 26, e: 0.5, tilt: -0.9, turn: 2.1 },
    { a: 16, e: 0.45, tilt: 1.25, turn: 4.0 },
    { a: 31, e: 0.7, tilt: 0.2, turn: 5.2 },
  ];
  const TRAIL = 900, TRAIL_DT = 1 / 18;
  const orbits = { on: false, p: new Float32Array(ORBITS.length * 3), v: new Float32Array(ORBITS.length * 3),
    trail: ORBITS.map(() => new Float32Array(TRAIL * 3)), head: 0, filled: 0, acc: 0 };
  function startOrbits() {
    ORBITS.forEach((o, i) => {
      // Start at apocentre, on a tilted plane.
      const n = new THREE.Vector3(Math.sin(o.tilt) * Math.cos(o.turn), Math.cos(o.tilt), Math.sin(o.tilt) * Math.sin(o.turn));
      const u = new THREE.Vector3(1, 0, 0).cross(n).normalize();
      const w = new THREE.Vector3().crossVectors(n, u);
      const ra = o.a * (1 + o.e), va = Math.sqrt(GM * (1 - o.e) / (o.a * (1 + o.e)));
      orbits.p.set([u.x * ra, u.y * ra, u.z * ra], i * 3);
      orbits.v.set([w.x * va, w.y * va, w.z * va], i * 3);
    });
    orbits.head = 0; orbits.filled = 0; orbits.acc = 0;
    orbits.on = true;
    narrate('Each orbit slowly turns: an effect of relativity Newton’s gravity cannot explain', 9);
  }
  function updateOrbits(dt) {
    if (!orbits.on) return;
    for (let i = 0; i < ORBITS.length; i++) integrate(orbits.p, orbits.v, i * 3, dt);
    orbits.acc += Math.abs(dt);
    while (orbits.acc >= TRAIL_DT) {
      orbits.acc -= TRAIL_DT;
      ORBITS.forEach((_, i) => orbits.trail[i].set(orbits.p.subarray(i * 3, i * 3 + 3), orbits.head * 3));
      orbits.head = (orbits.head + 1) % TRAIL;
      orbits.filled = Math.min(orbits.filled + 1, TRAIL);
    }
    ORBITS.forEach((_, i) => {
      const c = orbitColours[i];
      for (let k = 0; k < orbits.filled; k += 2) {
        const idx = (orbits.head - 1 - k + TRAIL) % TRAIL;
        const age = k / TRAIL;
        const t = orbits.trail[i];
        emit(t[idx * 3], t[idx * 3 + 1], t[idx * 3 + 2], c[0], c[1], c[2], 0.5 * (1 - age) * (1 - age), 0.16);
      }
      emit(orbits.p[i * 3], orbits.p[i * 3 + 1], orbits.p[i * 3 + 2], c[0], c[1], c[2], 1.6, 1.1);
    });
  }

  // ------------------------------------------------------------ companion star
  const D = 26, STAR_R = 2.6, STRETCH = 3.0;
  const starUniforms = { uToHole: { value: new THREE.Vector3() }, uStretch: { value: STRETCH }, uT: { value: 0 } };
  const companion = new THREE.Mesh(new THREE.SphereGeometry(STAR_R, 48, 32), new THREE.ShaderMaterial({
    uniforms: starUniforms, vertexShader: STAR_VS, fragmentShader: STAR_FS, toneMapped: false,
  }));
  companion.renderOrder = -2; // before the volume, which then shades it where it is behind the hole
  companion.visible = false;
  group.add(companion);
  ctx.bloom?.add(companion);
  const OMEGA = Math.sqrt(GM / (D * D * D));
  const MAXSTREAM = 2400;
  const stream = { on: false, phase: 1.2, p: new Float32Array(MAXSTREAM * 3), v: new Float32Array(MAXSTREAM * 3),
    age: new Float32Array(MAXSTREAM), fade: new Float32Array(MAXSTREAM), n: 0, emitAcc: 0 };
  function startCompanion() {
    stream.on = true; stream.n = 0;
    companion.visible = true;
    narrate('The star overflows its Roche lobe: gas pours onto the disk, like Cygnus X-1', 9);
  }
  function stopCompanion() { stream.on = false; stream.n = 0; companion.visible = false; }
  function updateCompanion(dt, t) {
    if (!stream.on) return;
    starUniforms.uT.value = t;
    stream.phase += OMEGA * dt;
    const cx = Math.cos(stream.phase) * D, cz = Math.sin(stream.phase) * D;
    companion.position.set(cx, 0.4, cz);
    starUniforms.uToHole.value.set(-cx, -0.4, -cz).normalize();
    if (dt <= 0) { drawStream(); return; }
    // Emit from the teardrop's tip (the inner Lagrange point), co-rotating.
    stream.emitAcc += dt * 160;
    const tipR = D - STAR_R - STRETCH;
    while (stream.emitAcc >= 1) {
      stream.emitAcc -= 1;
      if (stream.n >= MAXSTREAM) break;
      const i = stream.n++;
      const ux = cx / D, uz = cz / D;
      const j = () => (Math.random() - 0.5);
      stream.p.set([ux * tipR + j() * 0.6, 0.4 + j() * 0.5, uz * tipR + j() * 0.6], i * 3);
      const vt = OMEGA * tipR;
      stream.v.set([-uz * vt - ux * 0.6 + j() * 0.4, j() * 0.25, ux * vt - uz * 0.6 + j() * 0.4], i * 3);
      stream.age[i] = 0; stream.fade[i] = 1;
    }
    for (let i = 0; i < stream.n; i++) {
      integrate(stream.p, stream.v, i * 3, dt);
      stream.age[i] += dt;
      const r = Math.hypot(stream.p[i * 3], stream.p[i * 3 + 2]);
      // Merges into the disk at its outer edge.
      if (r < R_OUT + 0.5 && Math.abs(stream.p[i * 3 + 1]) < 2) stream.fade[i] -= dt * 2.5;
      if (stream.fade[i] <= 0 || stream.age[i] > 30) {
        const last = --stream.n;
        stream.p.copyWithin(i * 3, last * 3, last * 3 + 3);
        stream.v.copyWithin(i * 3, last * 3, last * 3 + 3);
        stream.age[i] = stream.age[last]; stream.fade[i] = stream.fade[last];
        i--;
      }
    }
    drawStream();
  }
  function drawStream() {
    for (let i = 0; i < stream.n; i++) {
      const r = Math.hypot(stream.p[i * 3], stream.p[i * 3 + 2]);
      const hot = THREE.MathUtils.clamp((24 - r) / 12, 0, 1); // heats up as it falls
      emit(stream.p[i * 3], stream.p[i * 3 + 1], stream.p[i * 3 + 2],
        0.7 + 0.3 * hot, 0.78 - 0.08 * hot, 1.0 - 0.55 * hot, 0.55 * Math.max(stream.fade[i], 0), 0.32);
    }
  }

  // ------------------------------------------------------------ tidal disruption
  const NT = 1800, R_STAR = 1.5, R_TIDE = 10, TDE_SPEED = 2;
  const tde = { state: 'idle', p: new Float32Array(NT * 3), v: new Float32Array(NT * 3), off: new Float32Array(NT * 3),
    alive: new Uint8Array(NT), out: new Uint8Array(NT), fade: new Float32Array(NT),
    c: new Float32Array(3), cv: new Float32Array(3), t: 0, left: 0 };
  for (let i = 0; i < NT; i++) {
    // Uniform in a ball.
    let x, y, z;
    do { x = Math.random() * 2 - 1; y = Math.random() * 2 - 1; z = Math.random() * 2 - 1; } while (x * x + y * y + z * z > 1);
    tde.off.set([x * R_STAR, y * R_STAR, z * R_STAR], i * 3);
  }
  function dropStar() {
    // In from the far side, on an orbit that grazes past r ~ 6, inside the tidal radius.
    const az = Math.atan2(camLocal.z, camLocal.x) + Math.PI * (0.55 + Math.random() * 0.3);
    const r0 = 46;
    const p = new THREE.Vector3(Math.cos(az) * r0 * 0.95, r0 * 0.3, Math.sin(az) * r0 * 0.95).setLength(r0);
    const n = new THREE.Vector3(Math.sin(0.4), Math.cos(0.4), 0).applyAxisAngle(new THREE.Vector3(0, 1, 0), az + 1.2);
    const tdir = new THREE.Vector3().crossVectors(n, p).normalize();
    const L = Math.sqrt(2 * GM * 6.5);
    const v = Math.sqrt(2 * GM / r0) * 0.985;
    const vt = L / r0, vr = Math.sqrt(Math.max(v * v - vt * vt, 0));
    const vel = tdir.multiplyScalar(vt).addScaledVector(p.clone().normalize(), -vr);
    tde.c.set([p.x, p.y, p.z]); tde.cv.set([vel.x, vel.y, vel.z]);
    tde.state = 'falling'; tde.t = 0;
    narrate('A star falls towards the black hole');
  }
  function updateTde(dt) {
    if (tde.state === 'idle') return;
    if (dt > 0) {
      const h = dt * TDE_SPEED;
      tde.t += h;
      if (tde.state === 'falling') {
        integrate(tde.c, tde.cv, 0, h);
        const r = Math.hypot(tde.c[0], tde.c[1], tde.c[2]);
        if (r < R_TIDE) {
          // Tides win: from here every bit of the star is on its own orbit.
          const stretchDir = [tde.c[0] / r, tde.c[1] / r, tde.c[2] / r];
          for (let i = 0; i < NT; i++) {
            const o = tde.off.subarray(i * 3, i * 3 + 3);
            const along = o[0] * stretchDir[0] + o[1] * stretchDir[1] + o[2] * stretchDir[2];
            for (let k = 0; k < 3; k++) {
              tde.p[i * 3 + k] = tde.c[k] + o[k] + stretchDir[k] * along * 0.6;
              tde.v[i * 3 + k] = tde.cv[k];
            }
            tde.alive[i] = 1; tde.out[i] = 0; tde.fade[i] = 1;
          }
          tde.left = NT; tde.state = 'torn'; tde.t = 0;
          narrate('Tides stretch the star into a long thin stream: spaghettification');
        }
      } else {
        let absorbed = 0;
        for (let i = 0; i < NT; i++) {
          if (!tde.alive[i]) continue;
          integrate(tde.p, tde.v, i * 3, h);
          const x = tde.p[i * 3], y = tde.p[i * 3 + 1], z = tde.p[i * 3 + 2];
          const r = Math.hypot(x, y, z);
          if (r > 15) tde.out[i] = 1;
          if (tde.fade[i] < 1 || (tde.out[i] && r < R_OUT && Math.abs(y) < 1.5) || r < 1.6) {
            if (tde.fade[i] === 1) absorbed++;
            tde.fade[i] -= h * 1.5;
          }
          if (tde.fade[i] <= 0 || r > 90) { tde.alive[i] = 0; tde.left--; }
        }
        flare = Math.min(flare + absorbed / 220, 1.6);
        if (tde.t > 5 && tde.t < 5.2) narrate('Half the gas is flung away for good; the other half is bound');
        if (absorbed > 4 && say.text?.startsWith('Half')) narrate('The bound gas swings back and hits the disk: it flares', 10);
        if (tde.left <= 0) tde.state = 'idle';
      }
    }
    // Draw
    if (tde.state === 'falling') {
      const r = Math.hypot(tde.c[0], tde.c[1], tde.c[2]);
      const s = 1 + 1.2 * Math.pow(R_TIDE / r, 3); // already stretching as it nears
      const d = [tde.c[0] / r, tde.c[1] / r, tde.c[2] / r];
      for (let i = 0; i < NT; i += 3) {
        const o = tde.off.subarray(i * 3, i * 3 + 3);
        const along = (o[0] * d[0] + o[1] * d[1] + o[2] * d[2]) * (s - 1);
        emit(tde.c[0] + o[0] + d[0] * along, tde.c[1] + o[1] + d[1] * along, tde.c[2] + o[2] + d[2] * along, 1, 0.93, 0.8, 0.35, 0.5);
      }
      emit(tde.c[0], tde.c[1], tde.c[2], 1, 0.95, 0.85, 2.2, 3.2);
    } else if (tde.state === 'torn') {
      const cool = Math.min(tde.t / 25, 1);
      for (let i = 0; i < NT; i++) {
        if (!tde.alive[i]) continue;
        emit(tde.p[i * 3], tde.p[i * 3 + 1], tde.p[i * 3 + 2], 1, 0.9 - 0.25 * cool, 0.78 - 0.45 * cool,
          0.7 * Math.max(tde.fade[i], 0), 0.34);
      }
    }
  }

  // ------------------------------------------------------------ Alpha Centauri
  // A hierarchical triple: A and B on a tight eccentric orbit (e = 0.52, like
  // the real pair), Proxima looping around them both, the whole system in orbit
  // around the hole. Full three-body gravity between the stars, plus the hole.
  const TRI = [
    { name: 'A', gm: 19, colour: [1.0, 0.93, 0.72], size: 1.15 },
    { name: 'B', gm: 16, colour: [1.0, 0.76, 0.45], size: 0.95 },
    { name: 'Proxima', gm: 1.5, colour: [1.0, 0.42, 0.3], size: 0.55 },
  ];
  const TRI_TRAIL = 700, TRI_DT = 1 / 30, TRI_H = 0.003;
  const tri = { on: false, p: new Float64Array(9), v: new Float64Array(9), trail: TRI.map(() => new Float32Array(TRI_TRAIL * 3)),
    head: 0, filled: 0, acc: 0 };
  function startTriple() {
    const R = 44, phi = Math.atan2(camLocal.z, camLocal.x) - 1.1;
    const C = new THREE.Vector3(Math.cos(phi) * R, 2, Math.sin(phi) * R);
    const V = new THREE.Vector3(-Math.sin(phi), 0, Math.cos(phi)).multiplyScalar(Math.sqrt(GM / R));
    // Binary plane tilted 35 degrees to the disk.
    const n = new THREE.Vector3(Math.sin(0.6), Math.cos(0.6), 0).normalize();
    const u = new THREE.Vector3(0, 0, 1).cross(n).normalize(), w = new THREE.Vector3().crossVectors(n, u);
    const gAB = TRI[0].gm + TRI[1].gm, a = 1.2, e = 0.52;
    const ra = a * (1 + e), va = Math.sqrt(gAB * (1 - e) / (a * (1 + e)));
    const fA = TRI[1].gm / gAB, fB = TRI[0].gm / gAB;
    const set = (i, p, v) => { tri.p.set([p.x, p.y, p.z], i * 3); tri.v.set([v.x, v.y, v.z], i * 3); };
    set(0, u.clone().multiplyScalar(ra * fA), w.clone().multiplyScalar(va * fA));
    set(1, u.clone().multiplyScalar(-ra * fB), w.clone().multiplyScalar(-va * fB));
    // Proxima: around both, slightly out of plane. (Checked: stays bound for minutes.)
    const aP = 4.8, vP = Math.sqrt((gAB + TRI[2].gm) / aP);
    set(2, w.clone().multiplyScalar(aP).addScaledVector(n, 0.5), u.clone().multiplyScalar(vP));
    // Move to the system's centre of mass, on its orbit around the hole.
    const gTot = gAB + TRI[2].gm;
    for (let k = 0; k < 3; k++) {
      let cp = 0, cv = 0;
      for (let i = 0; i < 3; i++) { cp += tri.p[i * 3 + k] * TRI[i].gm; cv += tri.v[i * 3 + k] * TRI[i].gm; }
      for (let i = 0; i < 3; i++) {
        tri.p[i * 3 + k] += C.getComponent(k) - cp / gTot;
        tri.v[i * 3 + k] += V.getComponent(k) - cv / gTot;
      }
    }
    tri.head = 0; tri.filled = 0; tri.acc = 0; tri.on = true;
    narrate('Alpha Centauri: A and B circle each other, Proxima loops around both. Three-body gravity has no exact solution', 10);
  }
  const triAcc = new Float64Array(9);
  function triForces() {
    for (let i = 0; i < 3; i++) {
      accel(tri.p[i * 3], tri.p[i * 3 + 1], tri.p[i * 3 + 2], tri.v[i * 3], tri.v[i * 3 + 1], tri.v[i * 3 + 2], acc);
      triAcc[i * 3] = acc[0]; triAcc[i * 3 + 1] = acc[1]; triAcc[i * 3 + 2] = acc[2];
      for (let j = 0; j < 3; j++) {
        if (j === i) continue;
        const dx = tri.p[j * 3] - tri.p[i * 3], dy = tri.p[j * 3 + 1] - tri.p[i * 3 + 1], dz = tri.p[j * 3 + 2] - tri.p[i * 3 + 2];
        const d2 = dx * dx + dy * dy + dz * dz + 0.01;
        const k = TRI[j].gm / (d2 * Math.sqrt(d2));
        triAcc[i * 3] += dx * k; triAcc[i * 3 + 1] += dy * k; triAcc[i * 3 + 2] += dz * k;
      }
    }
  }
  function updateTriple(dt) {
    if (!tri.on) return;
    const n = Math.min(Math.ceil(Math.abs(dt) / TRI_H), 200);
    const h = n ? dt / n : 0;
    for (let s = 0; s < n; s++) {
      triForces();
      for (let k = 0; k < 9; k++) tri.v[k] += triAcc[k] * h * 0.5;
      for (let k = 0; k < 9; k++) tri.p[k] += tri.v[k] * h;
      triForces();
      for (let k = 0; k < 9; k++) tri.v[k] += triAcc[k] * h * 0.5;
    }
    tri.acc += Math.abs(dt);
    while (tri.acc >= TRI_DT) {
      tri.acc -= TRI_DT;
      TRI.forEach((_, i) => tri.trail[i].set(tri.p.subarray(i * 3, i * 3 + 3), tri.head * 3));
      tri.head = (tri.head + 1) % TRI_TRAIL;
      tri.filled = Math.min(tri.filled + 1, TRI_TRAIL);
    }
    TRI.forEach((star, i) => {
      const c = star.colour, t = tri.trail[i];
      for (let k = 0; k < tri.filled; k += 2) {
        const idx = (tri.head - 1 - k + TRI_TRAIL) % TRI_TRAIL;
        const age = k / TRI_TRAIL;
        emit(t[idx * 3], t[idx * 3 + 1], t[idx * 3 + 2], c[0], c[1], c[2], 0.45 * (1 - age) * (1 - age), 0.12);
      }
      emit(tri.p[i * 3], tri.p[i * 3 + 1], tri.p[i * 3 + 2], c[0], c[1], c[2], 1.8, star.size);
    });
    // Too close to the hole and it is torn apart (the Hills mechanism flings one star away).
    const r = Math.hypot(tri.p[0], tri.p[1], tri.p[2]);
    if (r > 200) tri.on = false;
  }

  // ------------------------------------------------------------ probe
  const probe = { on: false, p: new Float32Array(3), v: new Float32Array(3), blink: 0, t: 0, trail: [], labelT: 0 };
  const probeLabel = new TextPanel(0.13, 0.034);
  probeLabel.mesh.visible = false;
  group.add(probeLabel.mesh);
  function sendProbe() {
    const az = Math.atan2(camLocal.z, camLocal.x) + 0.5;
    const r0 = 30;
    probe.p.set([Math.cos(az) * r0, 4, Math.sin(az) * r0]);
    const vc = Math.sqrt(GM / r0) * 0.22;
    probe.v.set([-Math.sin(az) * vc, -0.3, Math.cos(az) * vc]);
    probe.on = true; probe.t = 0; probe.blink = 0; probe.trail = [];
    narrate('Watch its beacon: near the hole its clock runs slow, and its light reddens and fades', 10);
  }
  const tmpW = new THREE.Vector3();
  function updateProbe(dt) {
    if (!probe.on) { probeLabel.mesh.visible = false; return; }
    const r = Math.hypot(probe.p[0], probe.p[1], probe.p[2]);
    const g = Math.sqrt(Math.max(1 - 1 / r, 0)); // clock rate seen from far away
    if (dt > 0) {
      // Seen from outside, it slows to a stop at the horizon.
      integrate(probe.p, probe.v, 0, dt * Math.max(g * g, 0.0));
      probe.t += dt;
      probe.blink += dt * g * 2.5;
      if (probe.trail.length === 0 || Math.hypot(probe.p[0] - probe.trail[probe.trail.length - 1][0], probe.p[2] - probe.trail[probe.trail.length - 1][2]) > 0.4) {
        probe.trail.push([probe.p[0], probe.p[1], probe.p[2]]);
        if (probe.trail.length > 200) probe.trail.shift();
      }
    }
    const fadeOut = g * g;
    if (fadeOut < 0.006 || probe.t > 90) { probe.on = false; probeLabel.mesh.visible = false; return; }
    const on = (probe.blink % 1) < 0.35;
    // Redshift: cyan, then amber, then deep red, dimming.
    const cr = THREE.MathUtils.lerp(1.0, 0.45, g), cg = THREE.MathUtils.lerp(0.15, 0.95, g * g), cb = THREE.MathUtils.lerp(0.05, 1.0, g * g * g);
    probe.trail.forEach((q, k) => emit(q[0], q[1], q[2], 0.45, 0.8, 1.0, 0.25 * (k / probe.trail.length) * fadeOut, 0.12));
    emit(probe.p[0], probe.p[1], probe.p[2], cr, cg, cb, (on ? 2.2 : 0.5) * fadeOut, on ? 0.9 : 0.5);
    // Readout above it.
    probe.labelT -= dt;
    if (probe.labelT <= 0) {
      probe.labelT = 0.2;
      probeLabel.setLines([
        { text: `Probe · ${r.toFixed(r < 2 ? 3 : 1)} rₛ from centre`, size: 0.34, weight: 700, color: '#bfe6ff' },
        { text: `its clock runs at ${(g * 100).toFixed(g < 0.1 ? 1 : 0)}% of yours`, size: 0.3, color: g < 0.5 ? '#ffb38a' : '#dfe6f5' },
      ], { align: 'left' });
    }
    probeLabel.mesh.visible = true;
    const ws = group.getWorldScale(tmpW).x;
    probeLabel.mesh.scale.setScalar(1 / ws);
    probeLabel.mesh.position.set(probe.p[0], probe.p[1] + 0.035 / ws, probe.p[2]);
  }

  // ------------------------------------------------------------ per frame
  function update(env) {
    const dt = env.animDt;
    clock += Math.abs(dt);
    group.updateWorldMatrix(true, false);
    camLocal.copy(env.camPos);
    group.worldToLocal(camLocal);
    ptUniforms.uCamLocal.value.copy(camLocal);
    ptUniforms.uScale.value = group.getWorldScale(tmpW).x;
    count = 0;
    updateOrbits(dt);
    updateCompanion(dt, env.elapsed);
    updateTde(dt);
    updateTriple(dt);
    updateProbe(dt);
    if (probe.on) probeLabel.mesh.lookAt(env.camPos);
    geo.setDrawRange(0, count);
    geo.attributes.position.needsUpdate = true;
    geo.attributes.aColor.needsUpdate = true;
    geo.attributes.aSize.needsUpdate = true;
    points.visible = count > 0;
    // The disk flares with the gas it swallows, then settles.
    flare *= Math.exp(-Math.abs(dt) / 9);
    uniforms.uBright.value = baseBright * (1 + 0.9 * flare);
    if (say.text && clock > say.until) say.text = null;
  }

  const objects = [
    { id: 'star', label: 'Drop star', icon: 'drop', run: dropStar, busy: () => tde.state !== 'idle' },
    { id: 'companion', label: 'Companion', icon: 'binary', toggle: true, run: () => (stream.on ? stopCompanion() : startCompanion()), active: () => stream.on },
    { id: 'orbits', label: 'Star orbits', icon: 'orbit', toggle: true, run: () => (orbits.on ? (orbits.on = false) : startOrbits()), active: () => orbits.on },
    { id: 'triple', label: 'Alpha Cen', icon: 'triple', toggle: true, run: () => (tri.on ? (tri.on = false) : startTriple()), active: () => tri.on },
    { id: 'probe', label: 'Probe', icon: 'probe', run: sendProbe, busy: () => probe.on },
    { id: 'clear', label: 'Clear', icon: 'clear', run: () => { stopCompanion(); orbits.on = false; tri.on = false; tde.state = 'idle'; probe.on = false; flare = 0; say.text = null; } },
  ];
  return { group, update, objects, get narration() { return say.text; } };
}
