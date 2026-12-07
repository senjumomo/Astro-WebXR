// The Milky Way from above: a barred spiral built from ~140k glowing points.
// Scale: 1 m = 100,000 light-years at the default size.

import * as THREE from 'three';

const LY = 1 / 100000; // metres per light-year at scale 1

export function createGalaxyScene(ctx) {
  const root = new THREE.Group();
  const disk = new THREE.Group();
  root.add(disk);
  const guides = new THREE.Group();
  disk.add(guides);

  const R0 = 0.11;            // where arms leave the bar
  const pitch = 12.5 * Math.PI / 180;
  const k = 1 / Math.tan(pitch);
  const ARMS = [
    { name: 'Perseus Arm', offset: 0.0, weight: 1.0 },
    { name: 'Sagittarius Arm', offset: Math.PI * 0.5, weight: 0.6 },
    { name: 'Scutum–Centaurus Arm', offset: Math.PI, weight: 1.0 },
    { name: 'Norma Arm', offset: Math.PI * 1.5, weight: 0.6 },
  ];
  const armAngle = (arm, r) => arm.offset + Math.log(r / R0) * k;
  const gauss = () => {
    let u = 0, v = 0;
    while (u === 0) u = Math.random();
    while (v === 0) v = Math.random();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };
  const rnd = Math.random;

  const glow = new ctx.PointBuffer();
  const dust = new ctx.PointBuffer();
  const pink = new ctx.PointBuffer();

  // Bulge and bar
  const barAngle = 0.45;
  for (let i = 0; i < 16000; i++) {
    const bar = i < 7000;
    let x = gauss() * (bar ? 0.075 : 0.032);
    let z = gauss() * (bar ? 0.026 : 0.032);
    const y = gauss() * (bar ? 0.012 : 0.022);
    const c = Math.cos(barAngle), s = Math.sin(barAngle);
    [x, z] = [x * c - z * s, x * s + z * c];
    const t = 0.75 + rnd() * 0.25;
    glow.add(x, y, z, 1.0 * t, 0.82 * t, 0.58 * t, 0.0035 + rnd() * 0.003, 0.45);
  }
  // Old, smooth disk
  for (let i = 0; i < 38000; i++) {
    const r = Math.min(-Math.log(1 - rnd() * 0.98) * 0.13, 0.52);
    const a = rnd() * Math.PI * 2;
    const t = 0.55 + rnd() * 0.3;
    glow.add(Math.cos(a) * r, gauss() * 0.006, Math.sin(a) * r, 1.0 * t, 0.9 * t, 0.78 * t, 0.0028, 0.3);
  }
  // Spiral arms: young blue stars, pink star-forming nebulae, dark dust lanes
  for (const arm of ARMS) {
    const n = Math.round(26000 * arm.weight);
    for (let i = 0; i < n; i++) {
      const r = R0 + Math.pow(rnd(), 0.85) * (0.5 - R0);
      const spread = 0.012 + r * 0.05;
      const a = armAngle(arm, r) + gauss() * spread / r;
      const rr = r + gauss() * spread * 0.4;
      const x = Math.cos(a) * rr, z = Math.sin(a) * rr, y = gauss() * 0.004;
      const t = 0.7 + rnd() * 0.3;
      glow.add(x, y, z, 0.72 * t, 0.84 * t, 1.0 * t, 0.003 + rnd() * 0.003, 0.5);
      if (rnd() < 0.035) pink.add(x, y, z, 1.0, 0.42, 0.62, 0.006 + rnd() * 0.008, 0.55);
      if (rnd() < 0.3) {
        const ad = armAngle(arm, r) - 0.09 + gauss() * 0.03;
        dust.add(Math.cos(ad) * r, gauss() * 0.002, Math.sin(ad) * r, 0.09, 0.06, 0.04, 0.008 + rnd() * 0.006, 0.35);
      }
    }
  }

  // The Sun sits ~26,700 ly out, in the Orion Spur between Sagittarius and Perseus.
  const sunR = 26700 * LY;
  const sunA = armAngle(ARMS[0], sunR) + Math.PI / 4; // midway between Perseus and Sagittarius
  const sunPos = new THREE.Vector3(Math.cos(sunA) * sunR, 0, Math.sin(sunA) * sunR);
  for (let i = 0; i < 5000; i++) {
    const t = (rnd() - 0.5) * 0.16;
    const r = sunR + t * 0.35 + gauss() * 0.008;
    const a = sunA + t + gauss() * 0.02;
    const c = 0.65 + rnd() * 0.3;
    glow.add(Math.cos(a) * r, gauss() * 0.003, Math.sin(a) * r, 0.78 * c, 0.86 * c, 1.0 * c, 0.003, 0.45);
  }

  disk.add(ctx.makePoints(dust, ctx.makePointsMaterial({ mode: 'dust', falloff: 2.5 })));
  disk.add(ctx.makePoints(glow, ctx.makePointsMaterial({ falloff: 4.5 })));
  disk.add(ctx.makePoints(pink, ctx.makePointsMaterial({ falloff: 3, twinkle: 0.1 })));

  // Core glow
  const core = new THREE.Sprite(new THREE.SpriteMaterial({
    map: ctx.glowTexture(), color: 0xffd9a0, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, toneMapped: false, opacity: 0.9,
  }));
  core.scale.setScalar(0.16);
  disk.add(core);

  const scene = {
    id: 'galaxy',
    title: 'Milky Way',
    blurb: 'Our galaxy · you are here',
    accent: '#9fc2ff',
    thumb: (c, w, h) => drawGalaxyThumb(c, w, h),
    root,
    radius: 0.52,
    xrScale: 1,
    placement: 'table',
    timeBased: false,
    pickMeshes: [],
    labels: [],
    guides,
    statusTitle: 'The Milky Way',
    update(dt, env) {
      disk.rotation.y -= env.animDt * 0.02;
    },
  };

  const sunSpot = ctx.makeHotspot(sunPos, {
    name: 'The Sun — you are here', type: 'An ordinary star in the Orion Spur',
    stats: ['26,700 light-years from the centre', 'One lap of the galaxy: ~230 million years', 'Speed: ~230 km/s around the core'],
    fact: 'Since the dinosaurs died out, we’ve gone only about a third of the way around.',
  }, '#ffd27a');
  disk.add(sunSpot.mesh);
  scene.pickMeshes.push(sunSpot.pick);
  scene.labels.push({ sprite: ctx.makeLabel('You are here', '#ffd27a'), obj: sunSpot.mesh, radius: 0.006 });

  const coreSpot = ctx.makeHotspot(new THREE.Vector3(0, 0.002, 0), {
    name: 'Sagittarius A*', type: 'Supermassive black hole at the centre',
    stats: ['Mass: ~4.3 million Suns', 'Imaged by the Event Horizon Telescope, 2022', 'Surrounded by a dense bulge of old stars'],
    fact: 'Stars near it whip around at thousands of km/s.',
  }, '#ffb347');
  disk.add(coreSpot.mesh);
  scene.pickMeshes.push(coreSpot.pick);
  scene.labels.push({ sprite: ctx.makeLabel('Sagittarius A*', '#ffcf8a'), obj: coreSpot.mesh, radius: 0.006 });

  const discSpot = ctx.makeHotspot(new THREE.Vector3(Math.cos(sunA + Math.PI) * 0.4, 0.0, Math.sin(sunA + Math.PI) * 0.4), {
    name: 'The Milky Way', type: 'Barred spiral galaxy',
    stats: ['Diameter: ~100,000 light-years', '100–400 billion stars', 'Age: ~13.6 billion years'],
    fact: 'Every star you can see with your naked eye is in this galaxy.',
  }, '#9fc2ff');
  disk.add(discSpot.mesh);
  scene.pickMeshes.push(discSpot.pick);

  // Arm names and the Sun's orbit as guides.
  for (const arm of ARMS) {
    const r = 0.42;
    const a = armAngle(arm, r);
    const anchor = new THREE.Object3D();
    anchor.position.set(Math.cos(a) * r, 0.01, Math.sin(a) * r);
    disk.add(anchor);
    scene.labels.push({ sprite: ctx.makeLabel(arm.name, '#b8c8ff'), obj: anchor, radius: 0, guide: true });
  }
  const spur = new THREE.Object3D();
  spur.position.copy(sunPos).multiplyScalar(1.12);
  disk.add(spur);
  scene.labels.push({ sprite: ctx.makeLabel('Orion Spur', '#b8c8ff'), obj: spur, radius: 0, guide: true });
  const orbit = new THREE.LineLoop(
    new THREE.BufferGeometry().setFromPoints(Array.from({ length: 128 }, (_, i) =>
      new THREE.Vector3(Math.cos(i / 128 * Math.PI * 2) * sunR, 0, Math.sin(i / 128 * Math.PI * 2) * sunR))),
    new THREE.LineBasicMaterial({ color: 0xffd27a, transparent: true, opacity: 0.35, depthWrite: false, toneMapped: false }),
  );
  guides.add(orbit);
  return scene;
}

export function drawGalaxyThumb(c, w, h) {
  c.fillStyle = '#03040b';
  c.fillRect(0, 0, w, h);
  const g = c.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, h * 0.5);
  g.addColorStop(0, 'rgba(255,225,170,1)');
  g.addColorStop(0.15, 'rgba(255,200,140,0.6)');
  g.addColorStop(1, 'rgba(80,110,200,0)');
  c.fillStyle = g;
  c.fillRect(0, 0, w, h);
  for (let arm = 0; arm < 4; arm++) {
    for (let i = 0; i < 700; i++) {
      const t = Math.random();
      const r = 18 + t * 150;
      const a = arm * Math.PI / 2 + Math.log(r / 18) * 2.2 + (Math.random() - 0.5) * 0.35;
      const x = w / 2 + Math.cos(a) * r, y = h / 2 + Math.sin(a) * r * 0.55;
      c.fillStyle = `rgba(${180 + Math.random() * 75},${200 + Math.random() * 55},255,${0.25 + Math.random() * 0.5})`;
      c.fillRect(x, y, 2, 2);
    }
  }
}
