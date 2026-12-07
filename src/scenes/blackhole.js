// A supermassive black hole: an inky shadow, a Doppler-beamed accretion disk,
// and the gravitationally lensed image of the disk's far side wrapping over
// and under the shadow (the look made famous by "Interstellar").
//
// It is an artistic but physically motivated approximation, not a ray tracer:
// cheap enough to run in both eyes on a standalone headset.

import * as THREE from 'three';

export function createBlackHoleScene(ctx) {
  const R = 0.06; // apparent shadow radius in metres
  const root = new THREE.Group();
  const tilt = new THREE.Group();
  tilt.rotation.x = 0.18;
  tilt.rotation.z = -0.08;
  root.add(tilt);

  // The shadow: pure black, so it blots out your room in mixed reality.
  const shadow = new THREE.Mesh(new THREE.SphereGeometry(R, 96, 48), new THREE.MeshBasicMaterial({ color: 0x000000 }));
  tilt.add(shadow);

  const NOISE = /* glsl */`
    float hash12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
    float vnoise2(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
      return mix(mix(hash12(i), hash12(i + vec2(1, 0)), f.x), mix(hash12(i + vec2(0, 1)), hash12(i + vec2(1, 1)), f.x), f.y); }
    float fbm2(vec2 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 5; i++) { s += a * vnoise2(p); p *= 2.03; a *= 0.5; } return s; }
    // Wrap-safe noise around the disk: sample on a circle.
    float diskNoise(float r, float ang, float t) {
      vec2 q = vec2(cos(ang), sin(ang));
      return fbm2(q * 3.0 + vec2(r * 7.0, t)) * 0.6 + fbm2(q * 9.0 + vec2(r * 22.0, -t * 1.7)) * 0.4;
    }
    vec3 heat(float x) { // 0 = cool red, 1 = white-hot
      return mix(mix(vec3(0.55, 0.08, 0.02), vec3(1.0, 0.45, 0.1), smoothstep(0.0, 0.45, x)),
                 vec3(1.0, 0.93, 0.8), smoothstep(0.45, 1.0, x));
    }`;

  // Accretion disk
  const inner = 1.35 * R, outer = 5.2 * R;
  const diskMat = new THREE.ShaderMaterial({
    uniforms: { uTime: ctx.sharedUniforms.uTime, uInner: { value: inner }, uOuter: { value: outer } },
    vertexShader: /* glsl */`
      varying vec2 vP; varying vec3 vW; varying vec3 vTan;
      void main() {
        vP = position.xy;
        vec4 w = modelMatrix * vec4(position, 1.0);
        vW = w.xyz;
        // Orbital direction (counter-clockwise seen from the disk's +normal).
        vTan = normalize(mat3(modelMatrix) * vec3(-position.y, position.x, 0.0));
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */`
      uniform float uTime; uniform float uInner; uniform float uOuter;
      varying vec2 vP; varying vec3 vW; varying vec3 vTan;
      ${NOISE}
      void main() {
        float r = length(vP);
        float x = (r - uInner) / (uOuter - uInner);
        float ang = atan(vP.y, vP.x);
        // Keplerian shear: inner gas laps the outer gas.
        float omega = 0.9 / pow(max(r / uInner, 1.0), 1.5);
        float n = diskNoise(x, ang - uTime * omega, uTime * 0.05);
        float streaks = 0.55 + 0.9 * pow(n, 1.6);
        float temp = clamp(1.05 - x * 1.15 + (n - 0.5) * 0.35, 0.0, 1.0);
        float fall = pow(1.0 - x, 1.6) * smoothstep(0.0, 0.04, x);
        // Doppler beaming: the side swinging towards you is much brighter and bluer.
        vec3 V = normalize(cameraPosition - vW);
        float beta = dot(normalize(vTan), V) * 0.55;
        float beam = pow(1.0 + beta, 3.5);
        vec3 col = heat(clamp(temp + beta * 0.35, 0.0, 1.0)) * streaks * fall * beam * 2.2;
        float a = clamp(fall * streaks, 0.0, 1.0);
        gl_FragColor = vec4(col, a * 0.5);
      }`,
    ...ctx.glowBlend,
    side: THREE.DoubleSide,
  });
  const disk = new THREE.Mesh(new THREE.RingGeometry(inner, outer, 256, 24), diskMat);
  disk.rotation.x = -Math.PI / 2;
  tilt.add(disk);

  // Lensed far side + photon ring: a camera-facing billboard around the shadow.
  const lensMat = new THREE.ShaderMaterial({
    uniforms: { uTime: ctx.sharedUniforms.uTime, uR: { value: R }, uEdgeOn: { value: 1 }, uUp: { value: new THREE.Vector2(0, 1) } },
    vertexShader: /* glsl */`
      varying vec2 vP;
      void main() { vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */`
      uniform float uTime; uniform float uR; uniform float uEdgeOn; uniform vec2 uUp;
      varying vec2 vP;
      ${NOISE}
      void main() {
        float rho = length(vP) / uR;
        if (rho < 0.98) discard;
        vec2 d = normalize(vP);
        float ang = atan(d.y, d.x);
        // Where the disk's projected axis points: the lensed arcs bulge over its top and bottom.
        float axis = abs(dot(d, uUp));
        float arcWidth = mix(0.5, 0.75, uEdgeOn);
        float arc = smoothstep(1.0 + arcWidth, 1.06, rho) * smoothstep(0.99, 1.08, rho);
        float n = diskNoise(rho * 0.3, ang - uTime * 0.6, uTime * 0.05);
        float lens = arc * (0.25 + 0.75 * mix(1.0, pow(axis, 0.7), uEdgeOn)) * (0.6 + 0.8 * n);
        float photon = exp(-pow((rho - 1.02) * 38.0, 2.0)) * 1.4;
        float halo = exp(-(rho - 1.0) * 2.2) * 0.12;
        vec3 col = heat(0.75) * lens * 1.8 + vec3(1.0, 0.86, 0.66) * photon + vec3(1.0, 0.6, 0.3) * halo;
        float a = clamp(lens + photon + halo, 0.0, 1.0);
        gl_FragColor = vec4(col, a * 0.5);
      }`,
    ...ctx.glowBlend,
  });
  const lens = new THREE.Mesh(new THREE.PlaneGeometry(R * 4.2, R * 4.2), lensMat);
  lens.renderOrder = 5;
  root.add(lens);

  // Faint glow around it all.
  const halo = new THREE.Sprite(new THREE.SpriteMaterial({
    map: ctx.glowTexture(), color: 0xff9050, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, toneMapped: false, opacity: 0.35,
  }));
  halo.scale.setScalar(R * 14);
  root.add(halo);

  // Guides: the disk's spin axis.
  const guides = new THREE.Group();
  const axis = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, -R * 4, 0), new THREE.Vector3(0, R * 4, 0)]),
    new THREE.LineDashedMaterial({ color: 0x9fc2ff, dashSize: 0.008, gapSize: 0.006, transparent: true, opacity: 0.6, toneMapped: false }),
  );
  axis.computeLineDistances();
  guides.add(axis);
  tilt.add(guides);

  const scene = {
    id: 'blackhole',
    title: 'Black Hole',
    blurb: 'Warped light around Sgr A*',
    accent: '#ff8a3d',
    thumb: drawBlackHoleThumb,
    root,
    radius: outer,
    xrScale: 1.6,
    placement: 'standing',
    timeBased: false,
    pickMeshes: [],
    labels: [],
    guides,
    statusTitle: 'Supermassive black hole',
    update(dt, env) {
      // Face the lensing billboard to you and orient its arcs to the disk.
      lens.lookAt(env.camPos);
      lens.updateMatrixWorld();
      const n = new THREE.Vector3(0, 1, 0).applyQuaternion(tilt.getWorldQuaternion(new THREE.Quaternion()));
      const toCam = env.camPos.clone().sub(root.getWorldPosition(new THREE.Vector3())).normalize();
      lensMat.uniforms.uEdgeOn.value = 1 - Math.abs(n.dot(toCam));
      const inv = new THREE.Matrix4().copy(lens.matrixWorld).invert();
      const nLocal = n.clone().transformDirection(inv);
      const up = new THREE.Vector2(nLocal.x, nLocal.y);
      if (up.lengthSq() > 1e-6) lensMat.uniforms.uUp.value.copy(up.normalize());
    },
  };

  const spots = [
    [new THREE.Vector3(0, 0, R * 1.03), {
      name: 'Event horizon', label: 'Shadow', type: 'Sagittarius A*, the Milky Way’s black hole',
      stats: ['Mass: ~4.3 million Suns', 'Horizon diameter: ~25 million km', 'Distance: ~26,700 light-years'],
      fact: 'Nothing, not even light, escapes from inside the horizon.',
    }],
    [new THREE.Vector3(outer * 0.62, 0, 0), {
      name: 'Accretion disk', type: 'Gas spiralling inwards',
      stats: ['Inner edge moves at a sizeable fraction of light speed', 'Heated to millions of degrees', 'The side coming towards you looks brighter (Doppler beaming)'],
      fact: 'Sgr A*’s real disk is dim; this shows a bright, quasar-like disk for clarity.',
    }],
    [new THREE.Vector3(0, R * 1.35, 0), {
      name: 'Lensed light', label: 'Photon ring', type: 'Gravity bending light',
      stats: ['The arc over the top is the far side of the disk', 'The thin bright ring is light that looped around the hole'],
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

export function drawBlackHoleThumb(c, w, h) {
  c.fillStyle = '#05040a';
  c.fillRect(0, 0, w, h);
  const cx = w / 2, cy = h / 2;
  c.save();
  c.translate(cx, cy);
  c.scale(1, 0.28);
  for (let r = 120; r > 40; r -= 2) {
    c.strokeStyle = `rgba(255,${120 + (120 - r)},${40 + (120 - r) * 0.8},${0.08 + (120 - r) / 160})`;
    c.lineWidth = 3;
    c.beginPath(); c.arc(0, 0, r, 0, Math.PI * 2); c.stroke();
  }
  c.restore();
  c.strokeStyle = 'rgba(255,200,140,0.9)';
  c.lineWidth = 6;
  c.beginPath(); c.arc(cx, cy, 46, Math.PI * 1.05, Math.PI * 1.95); c.stroke();
  c.fillStyle = '#000';
  c.beginPath(); c.arc(cx, cy, 40, 0, Math.PI * 2); c.fill();
  c.strokeStyle = 'rgba(255,240,210,0.95)';
  c.lineWidth = 2;
  c.beginPath(); c.arc(cx, cy, 41, 0, Math.PI * 2); c.stroke();
}
