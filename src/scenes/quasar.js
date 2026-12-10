// A quasar: a feeding supermassive black hole at a galaxy's heart, so
// bright it outshines all the galaxy's stars.
//
// The hole and its white-hot disk use the same real-time ray tracer as the
// black-hole scene. Around it sits a ray-marched ring of dust clouds, two jets of plasma
// shoot out along the spin axis at nearly light speed, and they balloon into
// giant radio lobes. This is an artist's model: no telescope can resolve a
// quasar's engine.

import * as THREE from 'three';
import { makeBlackHole, QUASAR_DISK } from './blackhole.js?v=31';

const S = 0.011;           // metres per Schwarzschild radius
const JET = 0.72;          // jet length (m)

const NOISE = /* glsl */`
  float hash13(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
  float vnoise(vec3 p) {
    vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(hash13(i), hash13(i + vec3(1,0,0)), f.x), mix(hash13(i + vec3(0,1,0)), hash13(i + vec3(1,1,0)), f.x), f.y),
               mix(mix(hash13(i + vec3(0,0,1)), hash13(i + vec3(1,0,1)), f.x), mix(hash13(i + vec3(0,1,1)), hash13(i + vec3(1,1,1)), f.x), f.y), f.z);
  }
  float fbm(vec3 p) { return vnoise(p) * 0.55 + vnoise(p * 2.1) * 0.3 + vnoise(p * 4.3) * 0.15; }`;

export function createQuasarScene(ctx) {
  const root = new THREE.Group();
  const engine = new THREE.Group();
  // Jets point up-right and slightly towards you; the disk is seen at a slant.
  engine.rotation.set(0.95, 0, -0.9);
  root.add(engine);

  const hole = makeBlackHole(ctx, { scale: S, palette: QUASAR_DISK, lensSky: false });
  engine.add(hole.volume);

  // Blinding core glow.
  const glow = (color, size, opacity) => {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({
      map: ctx.glowTexture(), color, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, toneMapped: false, opacity,
    }));
    s.scale.setScalar(size);
    return s;
  };
  const coreGlow = glow(0xdfe8ff, 0.34, 0.55);
  coreGlow.renderOrder = 4;
  root.add(coreGlow);
  root.add(glow(0x9fb4ff, 0.9, 0.22));

  // --- Dusty torus: a ray-marched cloud, lit from the inside -------------
  // The "torus" of a real active nucleus is a clumpy, flared ring of dust
  // clouds. Here it is a true volume: each pixel marches through the dust,
  // which is lit by the engine at the centre and shadowed by the clouds
  // between. Seen edge-on it swallows the core (a "type 2" quasar); from
  // above you look straight down its throat.
  const TR = 0.255, TA = 0.085, TB = 0.05;   // ring radius, radial and vertical half-size
  const BOX = new THREE.Vector3(TR + TA * 1.9, TB * 3.2, TR + TA * 1.9);
  const HOLE_R = 16.0 * S;                    // the black hole's traced sphere
  const torusMat = new THREE.ShaderMaterial({
    uniforms: { uT: { value: 0 }, uBox: { value: BOX }, uBack: { value: 0 } },
    vertexShader: /* glsl */`
      varying vec3 vL; varying vec3 vCam;
      void main() {
        vL = position;
        vCam = (inverse(modelMatrix) * vec4(cameraPosition, 1.0)).xyz;
        gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */`
      uniform float uT; uniform vec3 uBox; uniform float uBack;
      varying vec3 vL; varying vec3 vCam;
      const float TR = ${TR.toFixed(4)}, TA = ${TA.toFixed(4)}, TB = ${TB.toFixed(4)};
      const float HOLE = ${HOLE_R.toFixed(4)};
      ${NOISE}
      // Smooth envelope of the ring: flared, thicker on the outside.
      float envelope(vec3 p, out float rho) {
        rho = length(p.xz);
        float b = TB * (0.75 + 1.6 * clamp((rho - TR + TA) / (2.0 * TA), 0.0, 1.0));
        vec2 q = vec2((rho - TR) / TA, p.y / b);
        return exp(-dot(q, q) * 1.6);
      }
      vec3 spinP(vec3 p) {
        // The ring turns slowly; clouds are carried round with it.
        float a = uT * 0.05, c = cos(a), s = sin(a);
        return vec3(c * p.x - s * p.z, p.y, s * p.x + c * p.z);
      }
      float clumps(vec3 p) {
        vec3 r = spinP(p);
        float n = vnoise(r * 22.0) * 0.6 + vnoise(r * 47.0 + 3.1) * 0.28 + vnoise(r * 105.0 + 7.7) * 0.12;
        ${ctx.quality === 'high' ? 'n = n * 0.92 + vnoise(r * 230.0 + 1.3) * 0.08;' : ''}
        return smoothstep(0.38, 0.78, n);
      }
      float clumpsCoarse(vec3 p) {
        return smoothstep(0.3, 0.75, vnoise(spinP(p) * 22.0));
      }
      // Optical depth from the centre out to radius rho at height y, through
      // the smooth envelope (closed form, via a tanh approximation to erf).
      float tauToCore(float rho, float y) {
        float b = TB * 1.7;
        float vy = exp(-(y * y) / (b * b) * 1.6);
        float x = (rho - TR) / TA * 1.265;
        return vy * (tanh(x * 1.13) + 1.0) * 0.5 * 14.0;
      }
      vec2 box(vec3 ro, vec3 rd) {
        vec3 inv = 1.0 / rd;
        vec3 t0 = (-uBox - ro) * inv, t1 = (uBox - ro) * inv;
        vec3 tn = min(t0, t1), tf = max(t0, t1);
        return vec2(max(max(tn.x, tn.y), tn.z), min(min(tf.x, tf.y), tf.z));
      }
      void main() {
        vec3 ro = vCam, rd = normalize(vL - vCam);
        vec2 tb = box(ro, rd);
        float t0 = max(tb.x, 0.0), t1 = tb.y;
        // Two passes split each ray where it meets the black hole's traced
        // sphere: dust behind it is drawn before the hole (so the disk and the
        // shadow cover it), dust in front is drawn after.
        float bq = dot(ro, rd), cq = dot(ro, ro) - HOLE * HOLE, h = bq * bq - cq;
        float th = h > 0.0 ? -bq - sqrt(h) : -1.0;
        bool hits = th > t0 && th < t1;
        if (uBack > 0.5) { if (!hits) discard; t0 = th; }
        else if (hits) t1 = th;
        if (t1 <= t0) discard;
        const int N = ${ctx.quality === 'high' ? 72 : 36};
        float dt = (t1 - t0) / float(N);
        float t = t0 + dt * hash13(vec3(gl_FragCoord.xy, uT * 60.0));
        vec3 col = vec3(0.0); float T = 1.0;
        for (int i = 0; i < N; i++) {
          vec3 p = ro + rd * t;
          float rho; float env = envelope(p, rho);
          if (env > 0.02) {
            float cl = clumps(p);
            float dens = env * (0.03 + 3.0 * cl) * 85.0;
            if (dens > 0.01) {
              // Light from the engine: dimmed by the smooth ring between, by
              // the clouds just inward of this point, and by distance.
              vec3 inward = vec3(-p.x, 0.0, -p.z) / max(rho, 1e-3);
              float shadow = ${ctx.quality === 'high' ? 'clumps' : 'clumpsCoarse'}(p + inward * 0.012) * env;
              float tl = tauToCore(rho, p.y) + shadow * 3.5;
              float rIn = rho / (TR - TA);
              float L = exp(-tl) / (rIn * rIn);
              // Hot inner wall glows yellow-white; deeper dust goes orange, then red-brown.
              vec3 hot = mix(vec3(1.0, 0.42, 0.14), vec3(1.0, 0.8, 0.55), clamp(L * 1.4, 0.0, 1.0));
              vec3 emit = hot * L * 3.6 + vec3(0.035, 0.016, 0.01) * env;
              // The disk's light also catches the top and bottom faces.
              emit += vec3(0.55, 0.6, 0.75) * 0.08 * smoothstep(0.0, 1.0, abs(p.y) / TB) * exp(-tl * 0.5);
              float a = 1.0 - exp(-dens * dt);
              col += T * a * emit;
              T *= 1.0 - a;
              if (T < 0.02) break;
            }
          }
          t += dt;
        }
        float alpha = 1.0 - T;
        if (alpha < 0.003) discard;
        gl_FragColor = vec4(col, alpha);
      }`,
    side: THREE.BackSide,
    transparent: true,
    depthWrite: false,
    depthTest: false,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.OneFactor,
    blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
  });
  const torusGeo = new THREE.BoxGeometry(BOX.x * 2, BOX.y * 2, BOX.z * 2);
  const torus = new THREE.Mesh(torusGeo, torusMat);
  // Drawn last, so it can hide the jets' roots and the core glow behind dust.
  torus.renderOrder = 5;
  engine.add(torus);
  const torusBackMat = torusMat.clone();
  torusBackMat.uniforms.uBack.value = 1;
  torusBackMat.uniforms.uT = torusMat.uniforms.uT;
  const torusBack = new THREE.Mesh(torusGeo, torusBackMat);
  torusBack.renderOrder = -1;
  engine.add(torusBack);

  // --- Jets ----------------------------------------------------------------
  const jetMat = new THREE.ShaderMaterial({
    uniforms: { uT: { value: 0 } },
    vertexShader: /* glsl */`
      varying float vS; varying vec3 vN; varying vec3 vW; varying vec3 vP;
      void main() {
        vS = position.y / ${JET.toFixed(3)};
        vP = position;
        vN = normalize(mat3(modelMatrix) * normal);
        vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */`
      uniform float uT;
      varying float vS; varying vec3 vN; varying vec3 vW; varying vec3 vP;
      ${NOISE}
      void main() {
        vec3 V = normalize(cameraPosition - vW);
        float facing = abs(dot(vN, V));
        float core = pow(facing, 3.0);
        // Knots of plasma racing outwards.
        float ang = atan(vP.z, vP.x);
        float knots = fbm(vec3(vS * 9.0 - uT * 1.6, cos(ang), sin(ang)));
        float fade = smoothstep(0.0, 0.03, vS) * pow(1.0 - vS, 0.6);
        vec3 col = mix(vec3(0.85, 0.92, 1.0), vec3(0.55, 0.45, 1.0), smoothstep(0.0, 0.9, vS));
        float I = core * fade * (0.35 + 1.1 * knots * knots) * 1.3;
        { vec3 glowC = col * I; gl_FragColor = vec4(glowC, clamp(max(glowC.r, max(glowC.g, glowC.b)) * 0.3, 0.0, 1.0)); }
      }`,
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const jetGeo = new THREE.CylinderGeometry(0.028, 0.004, JET, 32, 64, true);
  jetGeo.translate(0, JET / 2, 0);
  for (const dir of [1, -1]) {
    const jet = new THREE.Mesh(jetGeo, jetMat);
    jet.rotation.z = dir > 0 ? 0 : Math.PI;
    jet.renderOrder = 2;
    engine.add(jet);
    ctx.bloom?.add(jet);
  }

  // --- Radio lobes: billowing clouds where the jets slam into space -------
  const lobes = new ctx.PointBuffer();
  const gauss = () => {
    let u = 0; while (u === 0) u = Math.random();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * Math.random());
  };
  for (const dir of [1, -1]) {
    for (let i = 0; i < 2600; i++) {
      const y = dir * (JET + 0.06 + Math.abs(gauss()) * 0.05 - Math.random() * 0.12);
      const spread = 0.04 + Math.abs(y - dir * (JET - 0.06)) * 0.9;
      const x = gauss() * spread, z = gauss() * spread;
      const hot = Math.max(0, 1 - Math.hypot(x, z) / 0.14);
      lobes.add(x, y, z, 0.75 + 0.25 * hot, 0.28 + 0.4 * hot, 0.6 + 0.2 * hot, 0.02 + Math.random() * 0.03, 0.08 + 0.12 * hot);
    }
    // Back-flow along the jet.
    for (let i = 0; i < 900; i++) {
      const s = 0.45 + Math.random() * 0.55;
      lobes.add(gauss() * 0.03 * s * 2, dir * s * JET, gauss() * 0.03 * s * 2, 0.6, 0.35, 0.85, 0.015 + Math.random() * 0.02, 0.06);
    }
  }
  const lobePts = ctx.makePoints(lobes, ctx.makePointsMaterial({ falloff: 2.2 }));
  lobePts.renderOrder = 3;
  engine.add(lobePts);

  // The host galaxy, faint and swamped by the quasar's glare.
  const host = glow(0xffe0b0, 1.6, 0.12);
  host.scale.set(1.6, 0.9, 1);
  host.renderOrder = -2;
  root.add(host);

  const guides = new THREE.Group();
  const axis = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, -JET * 1.15, 0), new THREE.Vector3(0, JET * 1.15, 0)]),
    new THREE.LineDashedMaterial({ color: 0x9fc2ff, dashSize: 0.01, gapSize: 0.008, transparent: true, opacity: 0.45, toneMapped: false }),
  );
  axis.computeLineDistances();
  guides.add(axis);
  engine.add(guides);

  const scene = {
    id: 'quasar',
    title: 'Quasar',
    blurb: 'A black hole outshining galaxies',
    accent: '#9fb8ff',
    thumb: drawQuasarThumb,
    root,
    radius: 0.45,
    xrScale: 1,
    bloom: { strength: 0.3, threshold: 0.75 },
    foveation: 1,
    placement: 'standing',
    timeBased: false,
    pickMeshes: [],
    labels: [],
    guides,
    statusTitle: 'Quasar (artist’s model)',
    update(dt, env) {
      hole.update(env);
      torusMat.uniforms.uT.value = env.anim;
      jetMat.uniforms.uT.value = env.anim;
      engine.rotation.y += env.animDt * 0.03;
      coreGlow.material.opacity = 0.5 + 0.08 * Math.sin(env.anim * 1.7) + 0.04 * Math.sin(env.anim * 4.3);
    },
  };

  const add = (pos, info, label, parent, color = '#b8c8ff') => {
    const spot = ctx.makeHotspot(pos, info, color);
    parent.add(spot.mesh);
    scene.pickMeshes.push(spot.pick);
    scene.labels.push({ sprite: ctx.makeLabel(label, '#d8e0ff'), obj: spot.mesh, radius: 0.006, guide: true });
  };
  add(new THREE.Vector3(0, 0.05, 0), {
    name: 'Quasar engine', type: 'Supermassive black hole + accretion disk',
    stats: ['Up to billions of times the Sun’s mass', 'Can outshine 1,000 Milky Ways', 'Brightest known (J0529-4351): ~500 trillion Suns'],
    fact: 'The light comes from gas heated as it spirals in, not from the hole itself.',
  }, 'Black hole & disk', engine);
  add(new THREE.Vector3(0.25, 0.07, 0), {
    name: 'Dusty torus', type: 'A clumpy ring of dust clouds',
    stats: ['Light-years across', 'Glows in infrared, heated by the disk', 'Walk round it: edge-on, the dust hides the core'],
    fact: 'Depending on our viewing angle, the same object can look like a quasar or a much dimmer galaxy core.',
  }, 'Dust torus', engine, '#ffb98a');
  add(new THREE.Vector3(0, JET * 0.55, 0.03), {
    name: 'Relativistic jet', type: 'Plasma beamed out by magnetic fields',
    stats: ['Moving at over 99% of light speed', 'Can stretch for millions of light-years', 'Shines by synchrotron radiation'],
    fact: 'Jets pointed at us appear to move faster than light, an illusion of their speed.',
  }, 'Jet', engine);
  add(new THREE.Vector3(0, -JET - 0.05, 0), {
    name: 'Radio lobe', type: 'Where the jet slams into intergalactic gas',
    stats: ['Often bigger than the host galaxy', 'Bright in radio telescopes', 'Fed for millions of years'],
    fact: 'Lobes like these were how many quasars were first found, in radio surveys of the 1950s.',
  }, 'Radio lobe', engine, '#ff9ad8');
  add(new THREE.Vector3(0.5, -0.3, -0.1), {
    name: 'About quasars', type: 'Quasi-stellar radio sources',
    stats: ['3C 273: the first identified (1963), 2.4 billion light-years away', 'Most are billions of light-years away', 'They were common when the universe was young'],
    fact: 'Through a telescope a quasar looks like a single star, hence the name.',
  }, 'What is a quasar?', root, '#ffe08a');
  return scene;
}

export function drawQuasarThumb(c, w, h) {
  c.fillStyle = '#04040c';
  c.fillRect(0, 0, w, h);
  const cx = w / 2, cy = h / 2;
  c.save();
  c.translate(cx, cy);
  c.rotate(-0.95);
  // jets and lobes
  for (const d of [1, -1]) {
    const g = c.createLinearGradient(0, 0, 0, d * 150);
    g.addColorStop(0, 'rgba(220,230,255,0.95)');
    g.addColorStop(1, 'rgba(140,110,255,0.1)');
    c.fillStyle = g;
    c.beginPath(); c.moveTo(-6, 0); c.lineTo(6, 0); c.lineTo(1.5, d * 150); c.lineTo(-1.5, d * 150); c.fill();
    const lg = c.createRadialGradient(0, d * 158, 0, 0, d * 158, 46);
    lg.addColorStop(0, 'rgba(255,140,220,0.7)');
    lg.addColorStop(1, 'rgba(255,100,200,0)');
    c.fillStyle = lg;
    c.beginPath(); c.arc(0, d * 158, 46, 0, Math.PI * 2); c.fill();
  }
  // torus
  c.scale(1, 0.38);
  c.strokeStyle = 'rgba(150,80,40,0.95)';
  c.lineWidth = 26;
  c.beginPath(); c.arc(0, 0, 52, 0, Math.PI * 2); c.stroke();
  c.restore();
  const core = c.createRadialGradient(cx, cy, 0, cx, cy, 70);
  core.addColorStop(0, 'rgba(255,255,255,1)');
  core.addColorStop(0.2, 'rgba(200,215,255,0.8)');
  core.addColorStop(1, 'rgba(120,140,255,0)');
  c.fillStyle = core;
  c.beginPath(); c.arc(cx, cy, 70, 0, Math.PI * 2); c.fill();
}
