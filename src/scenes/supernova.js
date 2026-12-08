// A supernova: a star explodes, and its debris grows into Cassiopeia A,
// as JWST sees it today.
//
// Webb's image is spread over a set of nested, glowing spherical shells,
// front and back. Each spot of the image is shared out between the layers by
// smooth random weights, so from the front you see Webb's picture exactly,
// while walking around reveals a thick, clumpy 3D shell.

import * as THREE from 'three';

const RT = 0.44;                                   // half-size of the image in metres
const LAYERS = [0.2, 0.26, 0.31, 0.36, 0.45];      // shell radii
const GROW_START = 1.4, GROW_TIME = 7.5;           // explosion timeline (seconds)
// The image is projected from your eye position (captured when the scene is
// recentred), so every layer along your line of sight shows the same spot of
// the image: from there it is Webb's picture exactly; move and it turns 3D.
const EYE = 1.0; // typical viewing distance, used to size the weight maps
const silhouette = (r) => r * EYE / Math.sqrt(EYE * EYE - r * r);

export function createSupernovaScene(ctx) {
  const root = new THREE.Group();
  const shell = new THREE.Group();
  root.add(shell);
  const url = (name) => `assets/textures/${name}?v=${ctx.version}`;

  // --- Weight maps: how much of each image spot goes to each layer/side ---
  const N = 256, SLOTS = LAYERS.length * 2;
  const maps = [0, 1, 2].map(() => new Uint8Array(N * N * 4));
  const w = new Float32Array(SLOTS);
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const x = (i / (N - 1) - 0.5) * 2 * RT, y = (j / (N - 1) - 0.5) * 2 * RT;
      const rho = Math.hypot(x, y);
      let sum = 0;
      for (let k = 0; k < SLOTS; k++) {
        const r = silhouette(LAYERS[k >> 1]);
        const avail = THREE.MathUtils.smoothstep(r - rho, 0, r * 0.35);
        const n = ctx.fbm(x * 7 + k * 3.1, y * 7 - k * 1.7, k * 0.9, 3, 17);
        // Favour the main shell a little so bright filaments stay crisp.
        const bias = (k >> 1) === 2 ? 0.6 : 0;
        w[k] = avail * Math.exp(7 * (n - 0.5) + bias);
        sum += w[k];
      }
      for (let k = 0; k < SLOTS; k++) {
        maps[k >> 2][(j * N + i) * 4 + (k & 3)] = Math.round(sum > 0 ? (w[k] / sum) * 255 : 0);
      }
    }
  }
  const weightTex = maps.map((data) => {
    const t = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
    t.magFilter = t.minFilter = THREE.LinearFilter;
    t.needsUpdate = true;
    return t;
  });

  const image = new THREE.Texture();
  image.colorSpace = THREE.NoColorSpace;
  image.anisotropy = 8;
  const img = new Image();
  img.onload = () => { image.image = img; image.needsUpdate = true; uniforms.uReady.value = 1; };
  img.src = url('supernova.jpg');

  const uniforms = { uReady: { value: 0 }, uBright: { value: 1 }, uHeat: { value: 0 }, uEye: { value: new THREE.Vector3(0, 0.12, EYE) } };
  const sphere = new THREE.SphereGeometry(1, 96, 64);
  LAYERS.forEach((r, li) => {
    for (let side = 0; side < 2; side++) {
      const k = li * 2 + side;
      const chan = new THREE.Vector4(0, 0, 0, 0).setComponent(k & 3, 1);
      const mat = new THREE.ShaderMaterial({
        uniforms: {
          ...uniforms, // shared explosion uniforms
          uMap: { value: image },
          uW: { value: weightTex[k >> 2] },
          uChan: { value: chan },
          uSide: { value: side === 0 ? 1 : -1 },
        },
        vertexShader: /* glsl */`
          varying vec3 vP;
          varying float vFacing;
          void main() {
            vP = position * ${r.toFixed(3)};
            vec4 w = modelMatrix * vec4(vP, 1.0);
            vec3 n = normalize(mat3(modelMatrix) * position);
            vFacing = abs(dot(n, normalize(cameraPosition - w.xyz)));
            gl_Position = projectionMatrix * viewMatrix * w;
          }`,
        fragmentShader: /* glsl */`
          uniform sampler2D uMap; uniform sampler2D uW; uniform vec4 uChan; uniform float uSide;
          uniform float uReady; uniform float uBright; uniform float uHeat; uniform vec3 uEye;
          varying vec3 vP;
          varying float vFacing;
          void main() {
            if (vP.z * uSide < 0.0) discard;
            // Where the line from your eye through this point meets the image plane.
            vec2 q = uEye.xy + (vP.xy - uEye.xy) * uEye.z / max(uEye.z - vP.z, 0.05);
            vec2 uv = q / ${(2 * RT).toFixed(4)} + 0.5;
            float w = dot(texture2D(uW, uv), uChan);
            vec3 c = texture2D(uMap, uv).rgb;
            // Young debris glows white-hot, cooling to Webb's colours.
            c = mix(c, vec3(1.0, 0.95, 0.85) * (0.4 + dot(c, vec3(0.5))), uHeat);
            // Fade each layer where it turns edge-on to you, so no hard rims show.
            float limb = mix(0.35, 1.0, smoothstep(0.05, 0.55, vFacing));
            { vec3 glowC = c * w * limb * uBright * uReady; gl_FragColor = vec4(glowC, clamp(max(glowC.r, max(glowC.g, glowC.b)) * 0.3, 0.0, 1.0)); }
          }`,
        blending: THREE.AdditiveBlending,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const m = new THREE.Mesh(sphere, mat);
      m.renderOrder = 1;
      shell.add(m);
    }
  });

  // --- The star, the flash and the neutron star left behind ---------------
  const glow = (color, opacity) => new THREE.Sprite(new THREE.SpriteMaterial({
    map: ctx.glowTexture(), color, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, toneMapped: false, opacity,
  }));
  const star = glow(0xffd0a0, 1);
  root.add(star);
  const flash = glow(0xfff4e0, 0);
  flash.renderOrder = 3;
  root.add(flash);
  const neutron = glow(0xa8c8ff, 0);
  neutron.scale.setScalar(0.03);
  root.add(neutron);

  let t = 0;
  let eyeDirty = true;
  const scene = {
    id: 'supernova',
    title: 'Supernova',
    blurb: 'Cassiopeia A, exploding',
    accent: '#ff7a50',
    thumb: url('supernova_thumb.jpg'),
    root,
    radius: 0.6, // stand a little back: the image lines up from ~1 m away
    xrScale: 1,
    placement: 'standing',
    timeBased: false,
    pickMeshes: [],
    labels: [],
    guides: new THREE.Group(),
    statusTitle: 'Supernova remnant Cassiopeia A',
    action: { label: 'Replay', run: () => { t = 0; } },
    onEnter() { t = 0; },
    onRecenter() { eyeDirty = true; },
    update(dt, env) {
      t += env.animDt;
      if (eyeDirty) {
        eyeDirty = false;
        const e = root.worldToLocal(env.camPos.clone());
        e.z = Math.max(e.z, 0.7);
        uniforms.uEye.value.copy(e);
      }
      // A red supergiant swelling and flickering before it dies.
      const pre = THREE.MathUtils.clamp(t / GROW_START, 0, 1);
      star.visible = t < GROW_START + 0.1;
      star.scale.setScalar(0.05 + 0.03 * pre + 0.006 * Math.sin(t * 23));
      // The flash: a blinding burst that fades over a few seconds.
      const ft = t - GROW_START;
      flash.material.opacity = ft < 0 ? 0 : Math.exp(-ft * 1.1) * Math.min(1, ft * 8);
      flash.scale.setScalar(0.1 + Math.min(ft, 3) * 0.35);
      // The debris grows outwards, white-hot at first.
      const g = THREE.MathUtils.clamp(ft / GROW_TIME, 0, 1);
      const ease = 1 - Math.pow(1 - g, 3);
      shell.scale.setScalar(Math.max(0.02, ease));
      shell.visible = ft > 0;
      uniforms.uBright.value = ft < 0 ? 0 : Math.min(1, ft * 2) * (1 + (1 - g) * 1.5);
      uniforms.uHeat.value = 1 - THREE.MathUtils.smoothstep(g, 0, 0.75);
      neutron.material.opacity = THREE.MathUtils.smoothstep(ft, 1.5, 3) * (0.85 + 0.15 * Math.sin(env.elapsed * 9));
      for (const l of scene.labels) l.hidden = g < 0.95;
    },
  };
  root.add(scene.guides);

  // Hotspots ride on the shell, so they expand with it.
  const onShell = (u, v, r = 0.31) => {
    const x = (u - 0.5) * 2 * RT, y = (0.5 - v) * 2 * RT;
    return new THREE.Vector3(x, y, Math.sqrt(Math.max(0, r * r - x * x - y * y)) + 0.01);
  };
  const add = (pos, info, label, parent, color = '#ffb08a') => {
    const spot = ctx.makeHotspot(pos, info, color);
    parent.add(spot.mesh);
    scene.pickMeshes.push(spot.pick);
    scene.labels.push({ sprite: ctx.makeLabel(label, '#ffd8c4'), obj: spot.mesh, radius: 0.006, guide: true });
  };
  add(new THREE.Vector3(0, 0, 0.02), {
    name: 'Neutron star', type: 'The collapsed core of the star',
    stats: ['About 20 km across, heavier than the Sun', 'A teaspoon would weigh about a billion tonnes', 'Formed in the instant of the explosion'],
    fact: 'The star’s core collapsed in under a second, then rebounded and blew the rest apart.',
  }, 'Neutron star', root, '#a8c8ff');
  add(onShell(0.62, 0.53), {
    name: 'The “Green Monster”', type: 'Gas shed by the star before it died',
    stats: ['Discovered by JWST in 2023', 'Hit and lit up by the blast wave', 'Named after the green wall at Fenway Park'],
    fact: 'Its holes are where the fastest debris has punched straight through.',
  }, 'Green Monster', shell, '#a8ffb0');
  add(onShell(0.58, 0.12, 0.4), {
    name: 'Outer shock', type: 'The blast wave',
    stats: ['Still racing outwards at ~5,000 km/s', 'Heats surrounding dust, which glows in infrared'],
    fact: 'This shock front is where cosmic rays get accelerated.',
  }, 'Blast wave', shell);
  add(onShell(0.33, 0.3), {
    name: 'Ejecta knots', type: 'Debris from the star’s interior',
    stats: ['Rich in oxygen, neon and argon', 'Elements forged inside the star', 'Thrown out at millions of km/h'],
    fact: 'Elements like these went into the Earth, and into you.',
  }, 'Star stuff', shell);
  add(onShell(0.5, 0.82, 0.36), {
    name: 'Cassiopeia A', type: 'Supernova remnant',
    stats: ['Distance: ~11,000 light-years', 'Light from the blast reached Earth ~340 years ago', 'Now about 10 light-years across'],
    fact: 'It is the youngest known remnant of a supernova in our galaxy.',
  }, 'Cassiopeia A', shell);
  return scene;
}
