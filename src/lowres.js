// Reduced-resolution rendering for expensive volumes (the black-hole ray
// tracer). Each frame the volume is drawn on its own, once per eye, into a
// small render target; in the main pass a stand-in with the same geometry,
// order, blending and depth test samples that target, so the volume costs
// scale^2 of what it did while composing exactly as before.
//
// LowResRenderer also picks the scale on the fly from the frame rate: it drops
// when frames run long and climbs back when there is headroom.

import * as THREE from 'three';

const LAYER = 5; // not 0 (main) and not 1/2 (three's per-eye XR layers)
const SCALES = [1, 0.75, 0.5, 0.35];

export class LowResRenderer {
  constructor(renderer, scene) {
    this.renderer = renderer;
    this.scene = scene;
    this.volumes = [];
    this.level = 0;            // index into SCALES
    this.minLevel = 0;         // best quality allowed (set per session)
    this.auto = true;
    this.cam = new THREE.PerspectiveCamera();
    this.cam.matrixAutoUpdate = false;
    this.cam.matrixWorldAutoUpdate = false;
    this.cam.layers.set(LAYER);
    this.size = new THREE.Vector2();
    this.clear = new THREE.Color();
    // Frame-time tracking.
    this.avg = 0;
    this.best = Infinity;
    this.slowFor = 0;
    this.fastFor = 0;
    this.upWait = 4;           // seconds of headroom before trying a sharper level
    this.sinceUp = Infinity;
  }

  get scale() { return SCALES[this.level]; }

  // Session presets: standalone mixed reality starts at half resolution, a
  // PC (or a desktop tab) at full.
  reset(startLevel, minLevel = 0) {
    this.level = startLevel;
    this.minLevel = minLevel;
    this.avg = 0; this.best = Infinity; this.slowFor = 0; this.fastFor = 0;
    this.upWait = 4; this.sinceUp = Infinity;
  }

  // Wrap a volume mesh. Returns the stand-in that the main pass draws.
  add(volume) {
    volume.layers.set(0);
    const entry = { volume, targets: [], vp: [] };
    const mat = new THREE.ShaderMaterial({
      uniforms: { uTex: { value: null }, uVP: { value: new THREE.Vector4(0, 0, 1, 1) } },
      vertexShader: /* glsl */`
        void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */`
        uniform sampler2D uTex; uniform vec4 uVP;
        void main() { gl_FragColor = texture2D(uTex, (gl_FragCoord.xy - uVP.xy) / uVP.zw); }`,
      side: volume.material.side,
      transparent: true,
      depthWrite: false,
      depthTest: volume.material.depthTest,
      blending: volume.material.blending,
      blendSrc: volume.material.blendSrc,
      blendDst: volume.material.blendDst,
      blendSrcAlpha: volume.material.blendSrcAlpha,
      blendDstAlpha: volume.material.blendDstAlpha,
    });
    const stand = new THREE.Mesh(volume.geometry, mat);
    stand.visible = false;
    stand.frustumCulled = false;
    stand.renderOrder = volume.renderOrder;
    stand.onBeforeRender = (renderer, scene, camera) => {
      const i = Math.max(0, entry.eyes?.indexOf(camera) ?? 0);
      mat.uniforms.uTex.value = entry.targets[i]?.texture ?? null;
      mat.uniforms.uVP.value.copy(entry.vp[i] ?? mat.uniforms.uVP.value);
      mat.uniformsNeedUpdate = true;
    };
    volume.add(stand);
    entry.stand = stand;
    this.volumes.push(entry);
    return stand;
  }

  attached(obj) {
    for (let o = obj; o; o = o.parent) {
      if (!o.visible) return false;
      if (o === this.scene) return true;
    }
    return false;
  }

  // Feed the real frame interval (seconds) once per frame.
  track(dt) {
    if (!this.auto || !(dt > 0) || dt > 0.25) return;
    this.avg = this.avg ? this.avg * 0.9 + dt * 0.1 : dt;
    // The display's refresh period: exact from the headset when it says
    // (Quest: 72/90/120 Hz), otherwise the shortest frame seen this session.
    this.best = Math.min(this.best, dt);
    const rate = this.renderer.xr.isPresenting ? this.renderer.xr.getSession()?.frameRate : 0;
    const target = rate ? 1 / rate : this.best;
    this.sinceUp += dt;
    if (!this.volumes.some((e) => this.attached(e.volume))) return;
    if (this.avg > target * 1.25) { this.slowFor += dt; this.fastFor = 0; }
    else if (this.avg < target * 1.08) { this.fastFor += dt; this.slowFor = 0; }
    else { this.slowFor = 0; this.fastFor = 0; }
    if (this.slowFor > 0.6 && this.level < SCALES.length - 1) {
      // Slow again right after sharpening: wait longer before the next try.
      if (this.sinceUp < 3) this.upWait = Math.min(this.upWait * 2, 32);
      this.level++; this.slowFor = 0; this.fastFor = 0;
    }
    if (this.fastFor > this.upWait && this.level > this.minLevel) {
      this.level--; this.fastFor = 0; this.sinceUp = 0;
    }
  }

  // Call right before renderer.render(scene, camera).
  render(camera) {
    const active = this.volumes.filter((e) => this.attached(e.volume));
    if (!active.length) return;
    // At full scale the volume draws itself in the main pass: no extra pass,
    // and no second shader variant to compile.
    const direct = this.scale === 1;
    for (const e of active) {
      e.volume.layers.set(direct ? 0 : LAYER);
      e.stand.visible = !direct;
    }
    if (direct) return;
    const r = this.renderer;
    let eyes, full = null;
    if (r.xr.isPresenting) {
      r.xr.updateCamera(camera);
      eyes = r.xr.getCamera().cameras;
    } else {
      eyes = [camera];
      full = r.getDrawingBufferSize(this.size);
    }
    const prevTarget = r.getRenderTarget();
    const prevXR = r.xr.enabled;
    const prevBg = this.scene.background;
    const prevAlpha = r.getClearAlpha();
    r.getClearColor(this.clear);
    r.xr.enabled = false;
    this.scene.background = null;
    r.setClearColor(0x000000, 0);
    const s = this.scale;
    for (const e of active) {
      e.eyes = eyes;
      e.stand.visible = false;
      for (let i = 0; i < eyes.length; i++) {
        const eye = eyes[i];
        const vp = full ? new THREE.Vector4(0, 0, full.x, full.y) : eye.viewport;
        const w = Math.max(16, Math.round(vp.z * s)), h = Math.max(16, Math.round(vp.w * s));
        let t = e.targets[i];
        if (!t) {
          t = e.targets[i] = new THREE.WebGLRenderTarget(w, h, {
            // 8-bit, like the screen: values clamp to 1 before the upscale filters
            // them (a float target would smear over-bright streaks into white).
            type: THREE.UnsignedByteType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
          });
        } else if (t.width !== w || t.height !== h) t.setSize(w, h);
        (e.vp[i] ??= new THREE.Vector4()).copy(vp);
        const c = this.cam;
        c.projectionMatrix.copy(eye.projectionMatrix);
        c.projectionMatrixInverse.copy(eye.projectionMatrixInverse);
        c.matrixWorld.copy(eye.matrixWorld);
        c.matrixWorldInverse.copy(eye.matrixWorldInverse);
        r.setRenderTarget(t);
        r.clear(true, false, false);
        r.render(this.scene, c);
      }
      e.stand.visible = true;
    }
    r.setRenderTarget(prevTarget);
    r.setClearColor(this.clear, prevAlpha);
    this.scene.background = prevBg;
    r.xr.enabled = prevXR;
  }
}
