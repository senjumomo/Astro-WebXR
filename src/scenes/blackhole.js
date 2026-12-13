// A Gargantua-style black hole, ray traced in real time.
//
// Every pixel fires a light ray from your eye and bends it through curved
// space-time (the Schwarzschild metric, integrated step by step). That
// produces the "Interstellar" look for real rather than by painting it on:
// the far side of the disk lifted over the top and bottom of the shadow,
// the thin photon ring of light that has looped around the hole, and, in
// full-space mode, the starry sky warped into an Einstein ring.
//
// Units inside the shader: the Schwarzschild radius r_s = 1.

import * as THREE from 'three';
import { makeBlackHoleExtras } from './bhextras.js?v=33';

const S = 0.03;          // metres per Schwarzschild radius
const R_IN = 2.6;        // disk inner edge (r_s); the ISCO is 3 r_s
const R_OUT = 12.0;      // disk outer edge
const R_BOUND = 16.0;    // traced volume

export function createBlackHoleScene(ctx) {
  const root = new THREE.Group();
  const tilt = new THREE.Group();
  tilt.rotation.x = 0.04;
  tilt.rotation.z = -0.06;
  root.add(tilt);

  const hole = makeBlackHole(ctx, { scale: S, clouds: true });
  const volume = hole.volume;
  tilt.add(volume);

  // Soft glare around the disk.
  const halo = new THREE.Sprite(new THREE.SpriteMaterial({
    map: ctx.glowTexture(), color: 0xffa060, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, toneMapped: false, opacity: 0.18,
  }));
  halo.scale.setScalar(R_OUT * S * 2.4);
  halo.renderOrder = -1;
  root.add(halo);

  // Guides: the disk's spin axis.
  const guides = new THREE.Group();
  const axis = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, -R_BOUND * S, 0), new THREE.Vector3(0, R_BOUND * S, 0)]),
    new THREE.LineDashedMaterial({ color: 0x9fc2ff, dashSize: 0.008, gapSize: 0.006, transparent: true, opacity: 0.5, toneMapped: false }),
  );
  axis.computeLineDistances();
  guides.add(axis);
  tilt.add(guides);

  const scene = {
    id: 'blackhole',
    title: 'Black Hole',
    blurb: 'Gargantua-style, ray traced',
    accent: '#ff8a3d',
    thumb: drawBlackHoleThumb,
    root,
    radius: R_OUT * S,
    xrScale: 1.6,
    bloom: { strength: 0.28, threshold: 0.8 },
    foveation: 1, // the ray tracer is heavy: shade the periphery at lower rate
    placement: 'standing',
    timeBased: false,
    pickMeshes: [],
    labels: [],
    guides,
    get statusTitle() { return extras.narration || 'Supermassive black hole'; },
    objects: null,
    update(dt, env) {
      hole.update(env);
      extras.update(env);
    },
  };
  // Things to add: a star to tear apart, a companion, orbiting stars, a probe.
  const extras = makeBlackHoleExtras(ctx, { parent: tilt, uniforms: hole.uniforms, baseBright: GARGANTUA.bright });
  scene.objects = [...extras.objects, {
    id: 'clouds', label: 'Clouds', icon: 'clouds', group: 'Show',
    run: () => { hole.uniforms.uClouds.value = hole.uniforms.uClouds.value > 0.5 ? 0 : 1; },
    active: () => hole.uniforms.uClouds.value > 0.5,
  }];

  const spots = [
    [new THREE.Vector3(0, -0.6 * S, 2.2 * S), {
      name: 'Event horizon', label: 'Shadow', type: 'The point of no return',
      stats: ['The black disc is ~2.6× wider than the horizon itself', 'Light that gets closer than 1.5 horizon radii spirals in', 'Like Sagittarius A*: ~4.3 million Suns'],
      fact: 'Nothing, not even light, escapes from inside the horizon.',
    }],
    [new THREE.Vector3(R_OUT * S * 0.62, 0, 0), {
      name: 'Accretion disk', type: 'Gas spiralling inwards',
      stats: ['Inner edge orbits at about half the speed of light', 'Heated to millions of degrees', 'Thin and flat, like Saturn’s rings'],
      fact: 'Interstellar’s Gargantua was rendered with these same equations.',
    }],
    [new THREE.Vector3(0, 3.6 * S, 0), {
      name: 'Lensed light', label: 'Photon ring', type: 'Gravity bending light',
      stats: ['The arc over the top is the far side of the disk', 'Its underside appears below the shadow', 'The thin bright ring is light that looped around the hole'],
      fact: 'Space is curved so strongly here that you can see behind the black hole.',
    }],
  ];
  for (const [pos, info] of spots) {
    const spot = ctx.makeHotspot(pos, info, '#ffb070');
    (info.name === 'Lensed light' ? root : tilt).add(spot.mesh);
    scene.pickMeshes.push(spot.pick);
    scene.labels.push({ sprite: ctx.makeLabel(info.label || info.name, '#ffd2a8'), obj: spot.mesh, radius: 0.006, guide: true });
  }
  return scene;
}

// The ray-traced hole and disk as a reusable object (also used by the quasar).
// palette: disk colours (linear RGB) and overall brightness.
export const GARGANTUA = { hot: [1.0, 0.96, 0.9], warm: [1.0, 0.72, 0.4], cool: [0.8, 0.36, 0.12], bright: 1.9 };
export const QUASAR_DISK = { hot: [0.92, 0.96, 1.0], warm: [0.72, 0.82, 1.0], cool: [0.95, 0.6, 0.45], bright: 1.6 };

// Shared noise lattice: the shader's hash13 at each integer point, wrapping.
const NOISE_N = 64;
let noiseTex = null;
function noiseTexture() {
  if (noiseTex) return noiseTex;
  const N = NOISE_N, data = new Uint8Array(N * N * N);
  const fract = (v) => v - Math.floor(v);
  for (let z = 0; z < N; z++) for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    let px = fract(x * 0.1031), py = fract(y * 0.1031), pz = fract(z * 0.1031);
    const d = px * (pz + 31.32) + py * (py + 31.32) + pz * (px + 31.32);
    px += d; py += d; pz += d;
    data[(z * N + y) * N + x] = Math.round(fract((px + py) * pz) * 255);
  }
  noiseTex = new THREE.Data3DTexture(data, N, N, N);
  noiseTex.format = THREE.RedFormat;
  noiseTex.type = THREE.UnsignedByteType;
  noiseTex.minFilter = noiseTex.magFilter = THREE.LinearFilter;
  noiseTex.wrapS = noiseTex.wrapT = noiseTex.wrapR = THREE.RepeatWrapping;
  noiseTex.unpackAlignment = 1;
  noiseTex.generateMipmaps = false;
  noiseTex.needsUpdate = true;
  return noiseTex;
}

export function makeBlackHole(ctx, { scale = S, palette = GARGANTUA, lensSky = true, clouds = false } = {}) {
  // High quality (a PC GPU): 4 rays per pixel, finer integration steps and an
  // extra octave of filaments. Standard (the headset) is unchanged.
  const HIGH = ctx.quality === 'high';
  // Clouds: a thick, turbulent layer of dusty gas around the disk, marched
  // along the same bent rays so it is lensed too. High quality steps finely
  // with four octaves of noise; Standard (the headset) takes coarse steps
  // with two, hiding the coarseness with a per-pixel jitter.
  const CLOUDS = clouds;
  const uniforms = {
    uHot: { value: new THREE.Color(...palette.hot) },
    uWarm: { value: new THREE.Color(...palette.warm) },
    uCool: { value: new THREE.Color(...palette.cool) },
    uBright: { value: palette.bright },
    uT: { value: 0 },
    uSky: { value: 0 },
    uSkyMap: { value: null },
    uDirToSky: { value: new THREE.Matrix3() },
    uNoise: { value: noiseTexture() },
    uClouds: { value: CLOUDS && ctx.clouds !== false ? 1 : 0 },
  };

  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */`
      varying vec3 vLocal;
      varying vec3 vCam;
      void main() {
        vLocal = position;
        vCam = (inverse(modelMatrix) * vec4(cameraPosition, 1.0)).xyz;
        gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */`
      uniform float uT;
      uniform float uSky;
      uniform sampler2D uSkyMap;
      uniform mat3 uDirToSky;
      uniform vec3 uHot, uWarm, uCool;
      uniform float uBright;
      uniform float uClouds;
      varying vec3 vLocal;
      varying vec3 vCam;
      const float RIN = ${R_IN.toFixed(2)};
      const float ROUT = ${R_OUT.toFixed(2)};
      const float RB = ${R_BOUND.toFixed(2)};
      const float PI = 3.14159265;

      float hash13(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
      uniform highp sampler3D uNoise;
      // Value noise from a pre-computed lattice: hardware linear filtering at
      // smoothstep-warped coordinates gives the same smooth noise as hashing the
      // 8 corners in the shader, for one texture read.
      float vnoise(vec3 p) {
        vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return texture(uNoise, (i + f + 0.5) * ${(1 / NOISE_N).toFixed(8)}).r;
      }
      // Streaky gas: fine in radius, stretched along the orbit.
      float streaks(float r, float phi) {
        vec3 q = vec3(cos(phi) * 1.6, sin(phi) * 1.6, r * 2.2);
        float n = vnoise(q * vec3(1.0, 1.0, 3.0)) * 0.5 + vnoise(q * vec3(2.1, 2.1, 9.0)) * 0.3 + vnoise(q * vec3(4.3, 4.3, 23.0)) * 0.2;
        ${HIGH ? 'n = n * 0.88 + vnoise(q * vec3(8.7, 8.7, 61.0)) * 0.12 + vnoise(q * vec3(17.0, 17.0, 140.0)) * 0.06 - 0.03;' : ''}
        // Larger clumps of brighter and darker gas.
        float clump = vnoise(q * vec3(0.9, 0.9, 0.7) + 11.0);
        return n * (0.55 + 0.9 * clump);
      }
      // Keplerian shear, cross-faded between two phases so the streaks never wind up forever.
      float diskTexture(float r, float phi) {
        float omega = 2.2 * pow(r, -1.5);
        float T = 30.0;
        float t1 = mod(uT, T), t2 = mod(uT + T * 0.5, T);
        // Each phase restarts from zero shear when its timer wraps, so it must be
        // fully faded out at that moment: weight 0 at t = 0 and T, 1 at T/2.
        float w = abs(t1 / T * 2.0 - 1.0);   // = weight of the second phase
        return mix(streaks(r, phi - omega * t1), streaks(r + 7.0, phi - omega * t2), w);
      }

      vec4 diskColour(vec3 q, vec3 dir) {
        float r = length(q.xz);
        float x = (r - RIN) / (ROUT - RIN);
        float phi = atan(q.z, q.x);
        float n = diskTexture(r, phi);
        // Novikov-Thorne-like temperature profile.
        float temp = pow(RIN / r, 0.75) * pow(max(1.0 - sqrt(RIN * 0.92 / r), 0.0), 0.25) * 2.2;
        // Mild Doppler beaming (Interstellar's Gargantua left it out; a hint keeps it physical).
        vec3 vel = normalize(vec3(-q.z, 0.0, q.x));
        float beta = sqrt(0.5 / max(r - 1.0, 0.6));
        float g = sqrt(1.0 - beta * beta) / (1.0 - beta * dot(vel, -dir));
        float beam = mix(1.0, pow(g, 3.0), 0.3);
        float grav = sqrt(max(1.0 - 1.0 / r, 0.0));
        float I = temp * beam * grav * (0.45 + 1.1 * n * n);
        float edge = smoothstep(0.0, 0.035, x) * smoothstep(1.0, 0.55, x);
        vec3 hot = uHot, warm = uWarm, cool = uCool;
        vec3 col = mix(cool, warm, smoothstep(0.08, 0.5, I));
        col = mix(col, hot, smoothstep(0.35, 1.0, I));
        float a = clamp(edge * (0.55 + 0.6 * n) * smoothstep(0.0, 0.25, I) * 1.4, 0.0, 1.0);
        return vec4(col * I * uBright * edge, a);
      }

      ${CLOUDS ? `
      const float CL_RIN = RIN * 1.05, CL_ROUT = 13.2;
      // lod 0: all layers; higher lod drops the finest layers (far away they are
      // smaller than a pixel) and adds their average so the density stays the same.
      float cloudNoise(float r, float phi, float y, float lod) {
        vec3 q = vec3(cos(phi) * r, y * 1.7, sin(phi) * r) * 0.85;
        ${HIGH
          ? `float n = vnoise(q) * 0.52 + vnoise(q * 2.3 + 3.1) * 0.27;
        n += lod < 1.5 ? vnoise(q * 5.2 + 7.7) * 0.14 : 0.07;
        n += lod < 0.5 ? vnoise(q * 11.3 + 1.9) * 0.07 : 0.035;
        return n;`
          : `float n = vnoise(q) * 0.64;
        n += lod < 1.5 ? vnoise(q * 2.3 + 3.1) * 0.36 : 0.18;
        return n;`}
      }
      // Premultiplied colour and opacity of the cloud over a step of length ds.
      vec4 cloud(vec3 pm, float rc, float ds, float lod) {
        float H = 0.13 * rc + 0.12;                    // flares outwards
        float yh = pm.y / H;
        float prof = exp(-yh * yh * 2.2);
        float radial = smoothstep(CL_RIN, RIN * 2.8, rc) * (1.0 - smoothstep(ROUT * 0.7, CL_ROUT, rc));
        if (prof * radial < 0.02) return vec4(0.0);
        float phi = atan(pm.z, pm.x);
        float omega = 1.8 * pow(rc, -1.5);
        float T = 30.0;
        float t1 = mod(uT, T), t2 = mod(uT + T * 0.5, T);
        float w = abs(t1 / T * 2.0 - 1.0);
        float n = mix(cloudNoise(rc, phi - omega * t1, pm.y, lod), cloudNoise(rc + 5.3, phi - omega * t2, pm.y, lod), w);
        // Puffy: denser cores, thinning to wisps at the top and bottom.
        float thr = 0.36 + 0.3 * (1.0 - prof);
        float dens = smoothstep(thr, thr + 0.28, n) * radial;
        if (dens < 0.003) return vec4(0.0);
        float a = 1.0 - exp(-dens * ${HIGH ? '2.6' : '2.4'} * ds);
        // Lit by the inner disk: bright near it, dusky brown further out; thin
        // edges catch more light than the dense, self-shadowed cores.
        float light = clamp(pow(RIN * 2.2 / rc, 1.4), 0.0, 2.5);
        float edge = 0.4 + 0.85 * (1.0 - smoothstep(0.0, 0.9, dens));
        vec3 dust = vec3(0.30, 0.16, 0.07);
        vec3 col = mix(dust, uWarm, clamp(light * 0.55, 0.0, 1.0)) * light * edge * uBright * 0.42;
        return vec4(col * a, a);
      }` : ''}

      vec3 skyColour(vec3 d) {
        vec3 s = normalize(uDirToSky * d);
        float theta = acos(clamp(s.y, -1.0, 1.0));
        float phi = atan(s.z, -s.x);
        vec2 uv = vec2(fract(phi / (2.0 * PI)), 1.0 - theta / PI);
        return texture2D(uSkyMap, uv).rgb * vec3(0.565, 0.596, 0.659);
      }

      // Trace one ray; returns premultiplied colour and coverage (a < 0: missed the volume).
      vec4 trace(vec3 ro, vec3 rd) {
        // Enter the traced sphere (or start at the eye if you are inside it).
        float b = dot(ro, rd);
        float c = dot(ro, ro) - RB * RB;
        float disc = b * b - c;
        if (disc < 0.0) return vec4(0.0, 0.0, 0.0, -1.0);
        float tEnter = max(-b - sqrt(disc), 0.0);
        vec3 p = ro + rd * tEnter;
        vec3 v = rd;
        vec3 L = cross(p, v);
        float h2 = dot(L, L);
        float impact = sqrt(h2);

        vec3 col = vec3(0.0);
        float alpha = 0.0;
        bool captured = false;

        // Rays that pass far outside the disk barely bend: skip the march.
        if (impact < ROUT + 1.5) {
          ${CLOUDS ? 'float jit = hash13(rd * 4096.0 + 0.37); bool inCloud = true;' : ''}
          for (int i = 0; i < ${CLOUDS ? (HIGH ? 700 : 300) : HIGH ? 420 : 220}; i++) {
            float r = length(p);
            if (r < 1.0) { captured = true; break; }
            float dt = clamp(${HIGH ? '0.04' : '0.07'} * r * r / (r + 1.5), ${HIGH ? '0.012' : '0.02'}, 0.9);
            ${CLOUDS ? `
            float rcs = length(p.xz);
            if (uClouds > 0.5 && rcs < CL_ROUT + 0.5 && abs(p.y) < 0.13 * rcs + 0.6) dt = min(dt, inCloud ? ${HIGH ? '0.11' : '0.3'} : ${HIGH ? '0.32' : '0.5'});` : ''}
            float r2 = r * r;
            vec3 a0 = -1.5 * h2 * p / (r2 * r2 * r);
            vec3 pn = p + v * dt + 0.5 * a0 * dt * dt;
            float rn = length(pn);
            float rn2 = rn * rn;
            vec3 a1 = -1.5 * h2 * pn / (rn2 * rn2 * rn);
            v += 0.5 * (a0 + a1) * dt;
            ${CLOUDS ? `
            vec3 pm = mix(p, pn, jit);
            float rc = length(pm.xz);
            if (uClouds > 0.5 && rc > CL_RIN && rc < CL_ROUT && abs(pm.y) < 0.2 * rc + 0.3) {
              float dist = length(pm - ro);
              vec4 cc = cloud(pm, rc, dt, dist < 12.0 ? 0.0 : dist < 20.0 ? 1.0 : 2.0);
              // Small steps only while inside cloud; bigger ones through the gaps.
              inCloud = cc.a > 0.0;
              col += (1.0 - alpha) * cc.rgb;
              alpha += (1.0 - alpha) * cc.a;
              if (alpha > 0.985) break;   // solid: nothing behind can show
            } else inCloud = true;` : ''}
            // Crossing the disk plane?
            if (p.y * pn.y <= 0.0 && p.y != pn.y) {
              vec3 q = mix(p, pn, p.y / (p.y - pn.y));
              float rq = length(q.xz);
              if (rq > RIN && rq < ROUT) {
                vec4 dc = diskColour(q, normalize(v));
                col += (1.0 - alpha) * dc.rgb;
                alpha += (1.0 - alpha) * dc.a;
                if (alpha > 0.985) break;
              }
            }
            p = pn;
            if (rn > RB && dot(p, v) > 0.0) break;
          }
        } else {
          // Weak-field deflection towards the hole: 2 r_s / b.
          vec3 toward = normalize(-(p - dot(p, v) * v));
          v = normalize(v + toward * (2.0 / impact));
        }

        if (captured) {
          alpha = 1.0;
        } else if (uSky > 0.5) {
          // Full-space mode: show the lensed sky, faded out where the traced
          // volume ends so it joins the real (unlensed) sky behind.
          float fade = 1.0 - smoothstep(0.55, 0.95, impact / RB);
          col += (1.0 - alpha) * skyColour(normalize(v)) * fade;
          alpha += (1.0 - alpha) * fade;
        }
        return vec4(col, alpha);
      }

      void main() {
        vec3 ro = vCam;
        ${HIGH ? `
        // 4 rays per pixel on a rotated grid: a crisp photon ring and no
        // shimmer in the fine streaks.
        vec3 dx = dFdx(vLocal), dy = dFdy(vLocal);
        vec4 acc = vec4(0.0); float hits = 0.0;
        for (int s = 0; s < 4; s++) {
          vec2 o = s == 0 ? vec2(0.125, 0.375) : s == 1 ? vec2(-0.375, 0.125) : s == 2 ? vec2(0.375, -0.125) : vec2(-0.125, -0.375);
          vec4 t = trace(ro, normalize(vLocal + dx * o.x + dy * o.y - ro));
          if (t.a >= 0.0) { acc += t; hits += 1.0; }
        }
        if (hits == 0.0) discard;
        gl_FragColor = acc * 0.25;` : `
        vec4 t = trace(ro, normalize(vLocal - ro));
        if (t.a < 0.0) discard;
        gl_FragColor = t;`}
      }`,
    side: THREE.BackSide,
    transparent: true,
    depthWrite: false,
    // Premultiplied: the shadow is opaque black, the disk glows over your room.
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.OneFactor,
    blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
  });
  const volume = new THREE.Mesh(new THREE.SphereGeometry(R_BOUND, 48, 32), mat);
  volume.scale.setScalar(scale);
  volume.frustumCulled = false;
  ctx.bloom?.add(volume);
  const m3 = new THREE.Matrix3();
  return {
    volume,
    uniforms,
    update(env) {
      uniforms.uT.value = env.anim;
      const sky = env.sky;
      const ready = !!sky?.material.map;
      uniforms.uSky.value = lensSky && ready && !env.passthrough ? 1 : 0;
      if (ready) {
        uniforms.uSkyMap.value = sky.material.map;
        // Directions in the traced volume -> directions in the sky sphere's frame.
        volume.updateWorldMatrix(true, false);
        sky.updateWorldMatrix(true, false);
        uniforms.uDirToSky.value.setFromMatrix4(sky.matrixWorld).invert().multiply(m3.setFromMatrix4(volume.matrixWorld));
      }
    },
  };
}

export function drawBlackHoleThumb(c, w, h) {
  c.fillStyle = '#05040a';
  c.fillRect(0, 0, w, h);
  const cx = w / 2, cy = h / 2;
  // Lensed far side arching over and under the shadow.
  c.save();
  c.translate(cx, cy);
  c.scale(1, 0.85);
  for (let i = 0; i < 18; i++) {
    c.strokeStyle = `rgba(255,${170 + i * 4},${90 + i * 6},${0.05 + i * 0.03})`;
    c.lineWidth = 2;
    c.beginPath(); c.arc(0, 0, 62 - i * 1.1, 0, Math.PI * 2); c.stroke();
  }
  c.restore();
  // Disk seen nearly edge-on.
  c.save();
  c.translate(cx, cy);
  c.scale(1, 0.1);
  for (let r = 150; r > 44; r -= 2) {
    c.strokeStyle = `rgba(255,${140 + (150 - r) * 0.9},${60 + (150 - r) * 1.2},${0.05 + (150 - r) / 140})`;
    c.lineWidth = 3;
    c.beginPath(); c.arc(0, 0, r, 0, Math.PI * 2); c.stroke();
  }
  c.restore();
  c.fillStyle = '#000';
  c.beginPath(); c.arc(cx, cy, 40, 0, Math.PI * 2); c.fill();
  c.strokeStyle = 'rgba(255,240,210,0.95)';
  c.lineWidth = 1.5;
  c.beginPath(); c.arc(cx, cy, 42, 0, Math.PI * 2); c.stroke();
  // Front of the disk across the shadow.
  c.save();
  c.translate(cx, cy);
  c.scale(1, 0.1);
  c.strokeStyle = 'rgba(255,220,170,0.9)';
  c.lineWidth = 14;
  c.beginPath(); c.arc(0, 0, 70, 0, Math.PI); c.stroke();
  c.restore();
}
