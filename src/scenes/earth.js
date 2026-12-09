// Earth & Moon: a large globe lit exactly as Earth is right now. The sunlit
// half, the night side and its city lights, and the Moon's phase all follow
// the simulation clock (sidereal time and Earth's real orbital position).

import * as THREE from 'three';
import { makeScatteringAtmosphere, makeAurora } from '../atmosphere.js?v=24';

const EARTH_R = 0.16;
const MOON_DIST = 0.6;
const OBLIQUITY = 23.44 * Math.PI / 180;

export function createEarthScene(ctx) {
  const root = new THREE.Group();
  const guides = new THREE.Group();
  root.add(guides);

  // Lighting: sunlight is a directional light in this scene.
  const sunLight = new THREE.DirectionalLight(0xfff4e6, 3.4);
  root.add(sunLight);
  root.add(sunLight.target);

  // Earth, its axial tilt fixed in space (the scene's frame is the ecliptic).
  const tilt = new THREE.Group();
  tilt.rotation.x = OBLIQUITY;
  root.add(tilt);
  const earthMat = ctx.makeEarthMaterial(ctx.planetTexture('earth'));
  const earth = new THREE.Mesh(new THREE.SphereGeometry(EARTH_R, 192, 96), earthMat);
  tilt.add(earth);
  const cloudMat = new THREE.MeshStandardMaterial({
    color: 0xffffff, alphaMap: ctx.planetTexture('earthClouds'), transparent: true, depthWrite: false, roughness: 1, metalness: 0,
  });
  const clouds = new THREE.Mesh(new THREE.SphereGeometry(EARTH_R * 1.008, 192, 96), cloudMat);
  tilt.add(clouds);
  // Real light scattering through the air: blue limb, red twilight, sun glare.
  root.add(makeScatteringAtmosphere(EARTH_R, EARTH_R * 1.035, ctx.sharedUniforms.uSun, { intensity: 11, segments: 160, ...(ctx.quality === 'high' ? { steps: 32, lightSteps: 8 } : {}) }));
  // Auroras around both poles, on the night side.
  const aurora = makeAurora(EARTH_R, ctx.sharedUniforms.uSun);
  tilt.add(aurora);

  const extra = earthMat.userData.extra;
  ctx.loadTexture('earth_day.jpg', (t) => { earthMat.map = t; earthMat.needsUpdate = true; });
  ctx.loadTexture('earth_night.jpg', (t) => {
    earthMat.emissiveMap = t; earthMat.emissive.set(0xffd9a0); earthMat.emissiveIntensity = 2.4; earthMat.needsUpdate = true;
  });
  ctx.loadTexture('earth_normal.jpg', (t) => { earthMat.normalMap = t; earthMat.normalScale.set(1.2, 1.2); earthMat.needsUpdate = true; }, { srgb: false });
  ctx.loadTexture('earth_roughness.jpg', (t) => { earthMat.roughnessMap = t; earthMat.roughness = 1; earthMat.needsUpdate = true; }, { srgb: false });
  ctx.loadTexture('earth_clouds.jpg', (t) => {
    cloudMat.alphaMap = t; cloudMat.needsUpdate = true; extra.uClouds.value = t; extra.uCloudShadow.value = 0.5;
  }, { srgb: false });

  // Spin axis guide
  const axis = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, -EARTH_R * 1.5, 0), new THREE.Vector3(0, EARTH_R * 1.5, 0)]),
    new THREE.LineDashedMaterial({ color: 0x9fc2ff, dashSize: 0.01, gapSize: 0.008, transparent: true, opacity: 0.6, toneMapped: false }),
  );
  axis.computeLineDistances();
  tilt.add(axis);

  // Moon
  const moonR = EARTH_R * 0.273;
  const moonOrbit = new THREE.Group();
  moonOrbit.rotation.x = 5.14 * Math.PI / 180;
  root.add(moonOrbit);
  const moon = new THREE.Mesh(new THREE.SphereGeometry(moonR, 96, 48), ctx.surfaceMaterial('moon'));
  moonOrbit.add(moon);
  const orbitLine = new THREE.LineLoop(
    new THREE.BufferGeometry().setFromPoints(Array.from({ length: 160 }, (_, i) =>
      new THREE.Vector3(Math.cos(i / 160 * Math.PI * 2) * MOON_DIST, 0, Math.sin(i / 160 * Math.PI * 2) * MOON_DIST))),
    new THREE.LineBasicMaterial({ color: 0x9aa4c0, transparent: true, opacity: 0.35, depthWrite: false, toneMapped: false }),
  );
  moonOrbit.add(orbitLine);

  // "To the Sun" pointer
  const sunArrowAnchor = new THREE.Object3D();
  root.add(sunArrowAnchor);
  const sunLine = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, 0)]),
    new THREE.LineDashedMaterial({ color: 0xffd27a, dashSize: 0.012, gapSize: 0.01, transparent: true, opacity: 0.7, toneMapped: false }),
  );
  root.add(sunLine);

  const tmp = new THREE.Vector3();
  const sunDir = new THREE.Vector3();

  const scene = {
    id: 'earth',
    title: 'Earth & Moon',
    blurb: 'Live day & night, real phase',
    accent: '#5aa8ff',
    thumb: drawEarthThumb,
    root,
    radius: MOON_DIST + moonR,
    xrScale: 0.85,
    placement: 'standing',
    timeBased: true,
    foveation: 1,
    defaultSpeed: 5,
    pickMeshes: [],
    labels: [],
    guides,
    update(dt, env) {
      const jd = env.jd;
      aurora.uniforms.uTime.value = env.elapsed;
      // Direction from Earth to the Sun, in the ecliptic frame.
      ctx.heliocentric('earth', jd, tmp);
      sunDir.copy(tmp).multiplyScalar(-1).normalize();
      sunLight.position.copy(sunDir).multiplyScalar(3);
      // Greenwich sidereal time sets which side of Earth faces the Sun.
      const gmst = THREE.MathUtils.degToRad((280.46061837 + 360.98564736629 * (jd - 2451545.0)) % 360);
      earth.rotation.y = gmst;
      clouds.rotation.y = gmst + (jd * 0.35) % (2 * Math.PI); // weather drifts slowly
      extra.uCloudOffset.value = (clouds.rotation.y - earth.rotation.y) / (2 * Math.PI);
      // Moon by phase: new moon when it lines up with the Sun.
      const sunLon = Math.atan2(-sunDir.z, sunDir.x);
      const phase = (((jd - 2451550.1) / 29.530588853) % 1 + 1) % 1;
      const lon = sunLon + phase * 2 * Math.PI;
      moon.position.set(Math.cos(lon) * MOON_DIST, 0, -Math.sin(lon) * MOON_DIST);
      moon.rotation.y = lon + Math.PI;
      scene.moonPhase = phase;
      // Sun pointer
      const p = sunLine.geometry.attributes.position;
      p.setXYZ(0, sunDir.x * EARTH_R * 1.3, sunDir.y * EARTH_R * 1.3, sunDir.z * EARTH_R * 1.3);
      p.setXYZ(1, sunDir.x * 0.45, sunDir.y * 0.45, sunDir.z * 0.45);
      p.needsUpdate = true;
      sunLine.computeLineDistances();
      sunArrowAnchor.position.copy(sunDir).multiplyScalar(0.45);
      sunLine.visible = env.guides;
      axis.visible = env.guides;
      orbitLine.visible = env.guides;
    },
    uniforms() {
      // Shaders take the Sun's world position: put it far along the light direction.
      root.getWorldPosition(ctx.sharedUniforms.uSun.value);
      tmp.copy(sunDir).transformDirection(root.matrixWorld).multiplyScalar(1000);
      ctx.sharedUniforms.uSun.value.add(tmp);
    },
  };

  const earthBody = {
    kind: 'info', holder: earth, radius: EARTH_R,
    data: {
      name: 'Earth', type: 'Our home planet', color: 0x5b9bff,
      stats: ['Diameter: 12,742 km', 'Day/night shown for the date above', 'Axis tilted 23.4°, which gives us seasons'],
      fact: 'City lights on the night side are real satellite data.',
    },
  };
  const earthPick = new THREE.Mesh(new THREE.SphereGeometry(EARTH_R * 1.05, 24, 12));
  earthPick.visible = false;
  earthPick.userData.body = earthBody;
  root.add(earthPick);
  scene.pickMeshes.push(earthPick);
  scene.labels.push({ sprite: ctx.makeLabel('Earth', '#8fbcff'), obj: earth, radius: EARTH_R });

  const moonBody = {
    kind: 'info', holder: moon, radius: moonR,
    data: {
      name: 'The Moon', type: 'Earth’s natural satellite', color: 0xd0d0d0,
      stats: ['Distance: 384,400 km (scaled down here)', 'Orbit: 27.3 days; phases repeat every 29.5', 'Diameter: 3,474 km'],
      fact: 'Its phase here matches the real Moon on the date shown.',
    },
  };
  const moonPick = new THREE.Mesh(new THREE.SphereGeometry(moonR * 1.4, 16, 8));
  moonPick.visible = false;
  moonPick.userData.body = moonBody;
  moon.add(moonPick);
  scene.pickMeshes.push(moonPick);
  scene.labels.push({ sprite: ctx.makeLabel('Moon', '#e0e0e0'), obj: moon, radius: moonR });
  scene.labels.push({ sprite: ctx.makeLabel('To the Sun', '#ffd27a'), obj: sunArrowAnchor, radius: 0, guide: true });
  return scene;
}

export function drawEarthThumb(c, w, h) {
  c.fillStyle = '#02030a';
  c.fillRect(0, 0, w, h);
  const g = c.createRadialGradient(w * 0.4, h * 0.45, 10, w * 0.45, h * 0.5, 110);
  g.addColorStop(0, '#6fb0ff');
  g.addColorStop(0.6, '#1f5fb0');
  g.addColorStop(0.95, '#0a2244');
  g.addColorStop(1, 'rgba(10,34,68,0)');
  c.fillStyle = g;
  c.beginPath(); c.arc(w * 0.45, h * 0.5, 100, 0, Math.PI * 2); c.fill();
  c.fillStyle = 'rgba(60,140,70,0.8)';
  c.beginPath(); c.ellipse(w * 0.4, h * 0.42, 34, 22, 0.6, 0, Math.PI * 2); c.fill();
  c.beginPath(); c.ellipse(w * 0.5, h * 0.62, 20, 30, -0.3, 0, Math.PI * 2); c.fill();
  c.fillStyle = 'rgba(0,0,0,0.55)';
  c.beginPath(); c.arc(w * 0.45 + 60, h * 0.5, 100, -Math.PI / 2, Math.PI / 2); c.fill();
  c.fillStyle = '#cfcfcf';
  c.beginPath(); c.arc(w * 0.85, h * 0.28, 18, 0, Math.PI * 2); c.fill();
}
