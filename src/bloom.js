// Selective bloom that works in WebXR, where the finished frame cannot be read
// back for post-processing.
//
// Each frame, before the main pass, the objects tagged for bloom (the Sun, the
// black hole's disk, the quasar's jets) are drawn on their own, once per eye,
// into a small HDR target. That image is thresholded, then blurred down a mip
// chain and back up (a wide, soft, physically plausible falloff). In the main
// pass a full-viewport quad adds the result over the normal image of that eye.

import * as THREE from 'three';

export const BLOOM_LAYER = 4; // not 0 (main), not 1/2 (three's per-eye XR layers)
const LEVELS = 6;

const FS_VERT = /* glsl */`
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

export class Bloom {
  constructor(renderer, scene, { strength = 0.9, threshold = 0.55, scale = 0.5 } = {}) {
    this.renderer = renderer;
    this.scene = scene;
    this.enabled = true;
    this.strength = strength;
    this.threshold = threshold;
    this.scale = scale;
    this.eyes = [];       // per eye: { src, down[], up[], vp }
    this.cam = new THREE.PerspectiveCamera();
    this.cam.matrixAutoUpdate = false;
    this.cam.matrixWorldAutoUpdate = false;
    this.cam.layers.set(BLOOM_LAYER);
    this.size = new THREE.Vector2();
    this.clear = new THREE.Color();
    this.tagged = new Set();

    this.quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
    this.quad.frustumCulled = false;
    this.quadScene = new THREE.Scene();
    this.quadScene.add(this.quad);

    // Bright-pass + first downsample (13-tap, Jimenez 2014).
    const DOWN = (bright) => new THREE.ShaderMaterial({
      uniforms: { uTex: { value: null }, uTexel: { value: new THREE.Vector2() }, uThreshold: { value: threshold } },
      vertexShader: FS_VERT,
      fragmentShader: /* glsl */`
        uniform sampler2D uTex; uniform vec2 uTexel; uniform float uThreshold;
        varying vec2 vUv;
        vec3 tap(vec2 o) { return texture2D(uTex, vUv + o * uTexel).rgb; }
        void main() {
          vec3 a = tap(vec2(-2, 2)), b = tap(vec2(0, 2)), c = tap(vec2(2, 2));
          vec3 d = tap(vec2(-2, 0)), e = tap(vec2(0, 0)), f = tap(vec2(2, 0));
          vec3 g = tap(vec2(-2, -2)), h = tap(vec2(0, -2)), i = tap(vec2(2, -2));
          vec3 j = tap(vec2(-1, 1)), k = tap(vec2(1, 1)), l = tap(vec2(-1, -1)), m = tap(vec2(1, -1));
          vec3 col = e * 0.125 + (a + c + g + i) * 0.03125 + (b + d + f + h) * 0.0625 + (j + k + l + m) * 0.125;
          ${bright ? `
          // Soft knee: only what is brighter than the threshold blooms.
          float br = max(col.r, max(col.g, col.b));
          float knee = uThreshold * 0.5;
          float soft = clamp(br - uThreshold + knee, 0.0, 2.0 * knee);
          soft = soft * soft / (4.0 * knee + 1e-4);
          col *= max(soft, br - uThreshold) / max(br, 1e-4);` : ''}
          gl_FragColor = vec4(col, 1.0);
        }`,
      depthTest: false, depthWrite: false,
    });
    this.brightMat = DOWN(true);
    this.downMat = DOWN(false);
    // Upsample: 9-tap tent of the coarser level, added to this level.
    this.upMat = new THREE.ShaderMaterial({
      uniforms: { uTex: { value: null }, uBase: { value: null }, uTexel: { value: new THREE.Vector2() } },
      vertexShader: FS_VERT,
      fragmentShader: /* glsl */`
        uniform sampler2D uTex, uBase; uniform vec2 uTexel;
        varying vec2 vUv;
        vec3 tap(vec2 o) { return texture2D(uTex, vUv + o * uTexel).rgb; }
        void main() {
          vec3 s = tap(vec2(0, 0)) * 4.0
            + (tap(vec2(-1, 0)) + tap(vec2(1, 0)) + tap(vec2(0, -1)) + tap(vec2(0, 1))) * 2.0
            + tap(vec2(-1, -1)) + tap(vec2(1, -1)) + tap(vec2(-1, 1)) + tap(vec2(1, 1));
          gl_FragColor = vec4(texture2D(uBase, vUv).rgb + s / 16.0, 1.0);
        }`,
      depthTest: false, depthWrite: false,
    });

    // Composite: drawn in the main pass over each eye's viewport.
    const comp = new THREE.ShaderMaterial({
      uniforms: { uTex: { value: null }, uStrength: { value: strength } },
      vertexShader: FS_VERT,
      fragmentShader: /* glsl */`
        uniform sampler2D uTex; uniform float uStrength;
        varying vec2 vUv;
        void main() {
          vec3 c = texture2D(uTex, vUv).rgb * uStrength;
          // Light only adds; alpha follows brightness so it also shows over passthrough.
          gl_FragColor = vec4(c, clamp(max(c.r, max(c.g, c.b)) * 0.3, 0.0, 1.0));
        }`,
      transparent: true, depthTest: false, depthWrite: false,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
      blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneFactor,
    });
    this.composite = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), comp);
    this.composite.frustumCulled = false;
    this.composite.renderOrder = 10000;
    this.composite.visible = false;
    this.composite.onBeforeRender = (r, s, camera) => {
      const i = Math.max(0, this.eyeCams?.indexOf(camera) ?? 0);
      comp.uniforms.uTex.value = this.eyes[i]?.result ?? null;
      comp.uniforms.uStrength.value = this.strength;
      comp.uniformsNeedUpdate = true;
    };
    scene.add(this.composite);
  }

  // Tag an object (and optionally its descendants) to bloom.
  add(obj, { deep = false } = {}) {
    const tag = (o) => { o.layers.enable(BLOOM_LAYER); this.tagged.add(o); };
    if (deep) obj.traverse(tag); else tag(obj);
  }

  visibleTagged() {
    for (const o of this.tagged) {
      let ok = true, inScene = false;
      for (let p = o; p; p = p.parent) {
        if (!p.visible) { ok = false; break; }
        if (p === this.scene) { inScene = true; break; }
      }
      if (ok && inScene) return true;
    }
    return false;
  }

  target(t, w, h, depth = false) {
    if (!t) {
      return new THREE.WebGLRenderTarget(w, h, {
        type: THREE.HalfFloatType, depthBuffer: depth,
        minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
      });
    }
    if (t.width !== w || t.height !== h) t.setSize(w, h);
    return t;
  }

  pass(mat, out) {
    this.quad.material = mat;
    this.renderer.setRenderTarget(out);
    this.renderer.render(this.quadScene, this.quadCam);
  }

  // Compile the bloom-pass variants of a scene's shaders in the background
  // (rendering into a float target uses a different program than the screen).
  precompile(root, camera) {
    const r = this.renderer;
    if (!this.enabled) return Promise.resolve();
    const probe = (this.probe ??= this.target(null, 16, 16, true));
    const prev = r.getRenderTarget();
    r.setRenderTarget(probe);
    const p = r.compileAsync(root, camera, this.scene);
    r.setRenderTarget(prev);
    return p.catch(() => {});
  }

  // Call right before renderer.render(scene, camera).
  render(camera) {
    const r = this.renderer;
    const active = this.enabled && this.visibleTagged();
    this.composite.visible = active;
    if (!active) return;
    let eyes, full = null;
    if (r.xr.isPresenting) {
      r.xr.updateCamera(camera);
      eyes = r.xr.getCamera().cameras;
    } else {
      camera.updateMatrixWorld();
      eyes = [camera];
      full = r.getDrawingBufferSize(this.size);
    }
    this.eyeCams = eyes;
    const prevTarget = r.getRenderTarget();
    const prevXR = r.xr.enabled;
    const prevBg = this.scene.background;
    const prevAlpha = r.getClearAlpha();
    r.getClearColor(this.clear);
    r.xr.enabled = false;
    this.scene.background = null;
    r.setClearColor(0x000000, 0);
    this.composite.visible = false;

    for (let i = 0; i < eyes.length; i++) {
      const eye = eyes[i];
      const vp = full ? { z: full.x, w: full.y } : eye.viewport;
      const e = (this.eyes[i] ??= { down: [], up: [] });
      let w = Math.max(8, Math.round(vp.z * this.scale)), h = Math.max(8, Math.round(vp.w * this.scale));
      e.src = this.target(e.src, w, h, true);

      // 1. The glowing objects alone, in HDR.
      const c = this.cam;
      c.projectionMatrix.copy(eye.projectionMatrix);
      c.projectionMatrixInverse.copy(eye.projectionMatrixInverse);
      c.matrixWorld.copy(eye.matrixWorld);
      c.matrixWorldInverse.copy(eye.matrixWorldInverse);
      r.setRenderTarget(e.src);
      r.clear(true, true, false);
      r.render(this.scene, c);

      // 2. Bright pass and downsample chain.
      let src = e.src;
      for (let l = 0; l < LEVELS; l++) {
        w = Math.max(2, w >> 1); h = Math.max(2, h >> 1);
        e.down[l] = this.target(e.down[l], w, h);
        const m = l === 0 ? this.brightMat : this.downMat;
        m.uniforms.uTex.value = src.texture;
        m.uniforms.uTexel.value.set(1 / src.width, 1 / src.height);
        m.uniforms.uThreshold && (m.uniforms.uThreshold.value = this.threshold);
        this.pass(m, e.down[l]);
        src = e.down[l];
      }
      // 3. Upsample back, summing each level.
      let up = e.down[LEVELS - 1];
      for (let l = LEVELS - 2; l >= 0; l--) {
        e.up[l] = this.target(e.up[l], e.down[l].width, e.down[l].height);
        this.upMat.uniforms.uTex.value = up.texture;
        this.upMat.uniforms.uBase.value = e.down[l].texture;
        this.upMat.uniforms.uTexel.value.set(1 / up.width, 1 / up.height);
        this.pass(this.upMat, e.up[l]);
        up = e.up[l];
      }
      e.result = up.texture;
    }

    r.setRenderTarget(prevTarget);
    r.setClearColor(this.clear, prevAlpha);
    this.scene.background = prevBg;
    r.xr.enabled = prevXR;
    this.composite.visible = true;
  }
}
