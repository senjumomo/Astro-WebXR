// Small canvas-texture UI widgets that work in both XR and on desktop.

import * as THREE from 'three';

const PX_PER_M = 2000;
const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

class CanvasPlane {
  constructor(widthM, heightM, pxPerM = PX_PER_M) {
    this.canvas = document.createElement('canvas');
    this.canvas.width = Math.round(widthM * pxPerM);
    this.canvas.height = Math.round(heightM * pxPerM);
    this.ctx = this.canvas.getContext('2d');
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = 4;
    this.mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(widthM, heightM),
      new THREE.MeshBasicMaterial({ map: this.texture, transparent: true, depthTest: false, depthWrite: false, toneMapped: false }),
    );
    this.mesh.renderOrder = 20;
  }
  commit() { this.texture.needsUpdate = true; }
}

// Simple line icons, drawn in a box of size s centred on (cx, cy).
export function drawIcon(ctx, name, cx, cy, s, color) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(s / 24, s / 24);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 2.2;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const tri = (x, dir) => { ctx.beginPath(); ctx.moveTo(x, -7); ctx.lineTo(x + 9 * dir, 0); ctx.lineTo(x, 7); ctx.closePath(); ctx.fill(); };
  const circle = (x, y, r, fill) => { ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); fill ? ctx.fill() : ctx.stroke(); };
  switch (name) {
    case 'slower': tri(1, -1); tri(10, -1); break;
    case 'faster': tri(-10, 1); tri(-1, 1); break;
    case 'play': tri(-4, 1.3); break;
    case 'pause': ctx.fillRect(-7, -8, 5, 16); ctx.fillRect(2, -8, 5, 16); break;
    case 'today': circle(0, 0, 9); ctx.beginPath(); ctx.moveTo(0, -5); ctx.lineTo(0, 0); ctx.lineTo(4, 3); ctx.stroke(); break;
    case 'action': ctx.beginPath(); ctx.arc(0, 0, 8, -2.4, 2.2); ctx.stroke(); tri(5, 1); break;
    case 'scenes': for (const [x, y] of [[-8, -8], [1, -8], [-8, 1], [1, 1]]) { ctx.beginPath(); ctx.roundRect(x, y, 7, 7, 1.5); ctx.fill(); } break;
    case 'labels': ctx.beginPath(); ctx.moveTo(-9, -6); ctx.lineTo(3, -6); ctx.lineTo(9, 0); ctx.lineTo(3, 6); ctx.lineTo(-9, 6); ctx.closePath(); ctx.stroke(); circle(-4, 0, 1.6, true); break;
    case 'guides': ctx.setLineDash([3, 3]); ctx.beginPath(); ctx.moveTo(0, -10); ctx.lineTo(0, 10); ctx.stroke(); ctx.setLineDash([]); ctx.beginPath(); ctx.ellipse(0, 0, 9, 3.5, 0, 0, Math.PI * 2); ctx.stroke(); break;
    case 'passthrough': ctx.beginPath(); ctx.moveTo(-10, 0); ctx.quadraticCurveTo(0, -10, 10, 0); ctx.quadraticCurveTo(0, 10, -10, 0); ctx.stroke(); circle(0, 0, 3.2, true); break;
    case 'recenter': circle(0, 0, 7); for (const a of [0, 1, 2, 3]) { ctx.save(); ctx.rotate(a * Math.PI / 2); ctx.beginPath(); ctx.moveTo(0, -11); ctx.lineTo(0, -5); ctx.stroke(); ctx.restore(); } circle(0, 0, 1.8, true); break;
    case 'drop': {
      ctx.beginPath();
      for (let k = 0; k < 10; k++) { const r = k % 2 ? 2.6 : 6, a = -Math.PI / 2 + k * Math.PI / 5; ctx.lineTo(Math.cos(a) * r, -4 + Math.sin(a) * r); }
      ctx.closePath(); ctx.fill();
      ctx.beginPath(); ctx.moveTo(0, 4); ctx.lineTo(0, 11); ctx.moveTo(-3, 8); ctx.lineTo(0, 11); ctx.lineTo(3, 8); ctx.stroke();
      break;
    }
    case 'binary': circle(-5, 0, 5.5, true); circle(7, 0, 2.6); ctx.beginPath(); ctx.moveTo(0, 0); ctx.quadraticCurveTo(3, -4, 5, -1); ctx.stroke(); break;
    case 'orbit': ctx.beginPath(); ctx.ellipse(0, 0, 10, 5, -0.5, 0, Math.PI * 2); ctx.stroke(); ctx.beginPath(); ctx.ellipse(0, 0, 10, 5, 0.6, 0, Math.PI * 2); ctx.stroke(); circle(0, 0, 2.4, true); break;
    case 'triple': circle(-4, -2, 3.6, true); circle(4, -2, 3, true); circle(0, 7, 1.8, true); ctx.beginPath(); ctx.ellipse(0, 0, 11, 9, 0, 0, Math.PI * 2); ctx.stroke(); break;
    case 'probe': ctx.beginPath(); ctx.moveTo(0, -5); ctx.lineTo(4, 0); ctx.lineTo(0, 5); ctx.lineTo(-4, 0); ctx.closePath(); ctx.fill(); ctx.beginPath(); ctx.arc(0, 0, 9, -0.7, 0.7); ctx.stroke(); ctx.beginPath(); ctx.arc(0, 0, 9, Math.PI - 0.7, Math.PI + 0.7); ctx.stroke(); break;
    case 'prev': tri(3, -1); ctx.fillRect(-9, -7, 2.5, 14); break;
    case 'next': tri(-3, 1); ctx.fillRect(6.5, -7, 2.5, 14); break;
    case 'zoomin': case 'zoomout':
      circle(-2, -2, 7); ctx.beginPath(); ctx.moveTo(3, 3); ctx.lineTo(9, 9); ctx.moveTo(-5.5, -2); ctx.lineTo(1.5, -2);
      if (name === 'zoomin') { ctx.moveTo(-2, -5.5); ctx.lineTo(-2, 1.5); }
      ctx.stroke(); break;
    case 'fit': for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { ctx.beginPath(); ctx.moveTo(x * 9, y * 4); ctx.lineTo(x * 9, y * 8); ctx.lineTo(x * 5, y * 8); ctx.stroke(); } break;
    case 'clouds': ctx.beginPath(); ctx.arc(-4, 1, 5, Math.PI * 0.5, Math.PI * 1.5); ctx.arc(1, -3, 6, Math.PI, Math.PI * 1.85); ctx.arc(6, 2, 4, -Math.PI * 0.5, Math.PI * 0.5); ctx.closePath(); ctx.stroke(); break;
    case 'clear': ctx.beginPath(); ctx.moveTo(-7, -7); ctx.lineTo(7, 7); ctx.moveTo(7, -7); ctx.lineTo(-7, 7); ctx.stroke(); break;
    default: break;
  }
  ctx.restore();
}

// A rounded tile with an optional icon above its label. Hover lifts it towards
// you; a press dips it.
export class Button extends CanvasPlane {
  constructor(label, action, widthM = 0.07, heightM = 0.032, icon = null) {
    super(widthM, heightM, 3000);
    this.label = label;
    this.action = action;
    this.icon = icon;
    this.hovered = false;
    this.active = false;
    this.disabled = false;
    this.flash = 0;
    this.lift = 0;
    this.mesh.userData.button = this;
    this.draw();
  }
  set(props) {
    let dirty = false;
    for (const k in props) if (this[k] !== props[k]) { this[k] = props[k]; dirty = true; }
    if (dirty) this.draw();
  }
  draw() {
    const { ctx, canvas } = this;
    const w = canvas.width, h = canvas.height;
    const r = Math.min(w, h) * 0.24;
    ctx.clearRect(0, 0, w, h);
    roundRect(ctx, 4, 4, w - 8, h - 8, r);
    if (this.flash > 0) ctx.fillStyle = 'rgba(255,214,140,0.95)';
    else if (this.active) {
      const g = ctx.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, this.hovered ? 'rgba(120,180,255,0.98)' : 'rgba(92,156,255,0.95)');
      g.addColorStop(1, this.hovered ? 'rgba(70,120,235,0.98)' : 'rgba(52,100,220,0.95)');
      ctx.fillStyle = g;
    } else ctx.fillStyle = this.hovered ? 'rgba(255,255,255,0.2)' : 'rgba(255,255,255,0.07)';
    ctx.fill();
    ctx.lineWidth = this.hovered ? 5 : 3;
    ctx.strokeStyle = this.hovered ? 'rgba(255,255,255,0.85)' : this.active ? 'rgba(170,205,255,0.6)' : 'rgba(255,255,255,0.14)';
    ctx.stroke();
    const fg = this.flash > 0 ? '#1d1608' : this.disabled ? 'rgba(255,255,255,0.35)' : '#f4f6ff';
    ctx.fillStyle = fg;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (this.thumb) {
      // A picture tile: the image fills the button, its name on a strip below.
      const im = this.thumbImage;
      const pad = 10, iw = w - pad * 2, ih = h - pad * 2;
      ctx.save();
      roundRect(ctx, pad, pad, iw, ih, r * 0.7);
      ctx.clip();
      if (im?.complete && im.naturalWidth) {
        const k = Math.max(iw / im.naturalWidth, ih / im.naturalHeight);
        const dw = im.naturalWidth * k, dh = im.naturalHeight * k;
        ctx.drawImage(im, pad + (iw - dw) / 2, pad + (ih - dh) / 2, dw, dh);
      } else { ctx.fillStyle = '#0b0e1a'; ctx.fillRect(pad, pad, iw, ih); }
      const sh = h * 0.27;
      ctx.fillStyle = 'rgba(6,8,16,0.78)';
      ctx.fillRect(pad, h - pad - sh, iw, sh);
      ctx.restore();
      if (this.active || this.hovered) {
        roundRect(ctx, 5, 5, w - 10, h - 10, r);
        ctx.lineWidth = 9;
        ctx.strokeStyle = this.active ? '#7fd4ff' : 'rgba(255,255,255,0.85)';
        ctx.stroke();
      }
      ctx.fillStyle = this.flash > 0 ? '#ffd68c' : '#f4f6ff';
      let size = Math.round(h * 0.14);
      ctx.font = `600 ${size}px ${FONT}`;
      while (ctx.measureText(this.label).width > iw - 16 && size > 10) ctx.font = `600 ${--size}px ${FONT}`;
      ctx.fillText(this.label, w / 2, h - pad - sh / 2);
    } else if (this.icon) {
      drawIcon(ctx, this.icon, w / 2, h * 0.4, h * 0.36, fg);
      ctx.font = `600 ${Math.round(h * 0.19)}px ${FONT}`;
      ctx.fillText(this.label, w / 2, h * 0.78);
    } else {
      ctx.font = `600 ${Math.round(h * 0.38)}px ${FONT}`;
      ctx.fillText(this.label, w / 2, h / 2 + 2);
    }
    this.commit();
  }
  setThumb(url) {
    this.thumb = url;
    this.thumbImage = new Image();
    this.thumbImage.crossOrigin = 'anonymous';
    this.thumbImage.onload = () => this.draw();
    this.thumbImage.src = url;
  }
  press() {
    if (this.disabled) return;
    this.flash = 0.15;
    this.draw();
    this.action();
  }
  update(dt) {
    if (this.flash > 0) {
      this.flash -= dt;
      if (this.flash <= 0) this.draw();
    }
    const target = this.flash > 0 ? -0.5 : this.hovered ? 1 : 0;
    this.lift += (target - this.lift) * Math.min(dt * 14, 1);
    this.mesh.position.z = (this.baseZ ?? 0) + this.lift * 0.004;
    this.mesh.scale.setScalar(1 + this.lift * 0.035);
  }
}

// Frosted backing for a group of controls, with an accent line at the top.
export class GlassPanel extends CanvasPlane {
  constructor(widthM, heightM) {
    super(widthM, heightM, 1500);
    this.mesh.renderOrder = 19;
    this.accent = '#9fc2ff';
    this.captions = [];
    this.draw();
  }
  resize(widthM, heightM) {
    this.mesh.geometry.dispose();
    this.mesh.geometry = new THREE.PlaneGeometry(widthM, heightM);
    this.canvas.width = Math.round(widthM * 1500);
    this.canvas.height = Math.round(heightM * 1500);
    this.heightM = heightM;
    this.texture.dispose();
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.mesh.material.map = this.texture;
    this.draw();
  }
  // captions: [{ text, y (metres from the top) }]
  set(props) { Object.assign(this, props); this.draw(); }
  draw() {
    const { ctx, canvas } = this;
    const w = canvas.width, h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    const r = Math.min(w, h) * 0.08;
    roundRect(ctx, 4, 4, w - 8, h - 8, r);
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, 'rgba(30,36,58,0.9)');
    g.addColorStop(1, 'rgba(12,15,26,0.92)');
    ctx.fillStyle = g;
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(255,255,255,0.16)';
    ctx.stroke();
    ctx.save();
    roundRect(ctx, 4, 4, w - 8, h - 8, r);
    ctx.clip();
    ctx.fillStyle = this.accent;
    ctx.globalAlpha = 0.9;
    ctx.fillRect(0, 0, w, 6);
    ctx.globalAlpha = 0.12;
    const glow = ctx.createLinearGradient(0, 0, 0, h * 0.35);
    glow.addColorStop(0, this.accent);
    glow.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h * 0.35);
    ctx.restore();
    const pxPerM = canvas.width / (this.mesh.geometry.parameters.width);
    ctx.font = `700 ${Math.round(0.0085 * pxPerM)}px ${FONT}`;
    ctx.fillStyle = 'rgba(200,212,240,0.6)';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    for (const c of this.captions) ctx.fillText(c.text.toUpperCase(), 0.016 * pxPerM, c.y * pxPerM);
    this.commit();
  }
}

export class TextPanel extends CanvasPlane {
  constructor(widthM, heightM) {
    super(widthM, heightM);
  }
  // lines: [{ text, size (fraction of height), color, weight }]
  setLines(lines, { align = 'center', background = 'rgba(12,14,24,0.82)' } = {}) {
    const key = JSON.stringify(lines);
    if (key === this._key) return;
    this._key = key;
    const { ctx, canvas } = this;
    const w = canvas.width, h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    if (background) {
      roundRect(ctx, 3, 3, w - 6, h - 6, Math.min(w, h) * 0.12);
      ctx.fillStyle = background;
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(255,255,255,0.22)';
      ctx.stroke();
    }
    const pad = h * 0.08;
    let y = pad;
    ctx.textAlign = align;
    ctx.textBaseline = 'top';
    const x = align === 'center' ? w / 2 : pad * 1.4;
    for (const line of lines) {
      const size = Math.round(h * (line.size || 0.1));
      ctx.font = `${line.weight || 500} ${size}px ${FONT}`;
      ctx.fillStyle = line.color || '#fff';
      y = this.wrap(line.text, x, y, w - pad * 2.8, size * 1.25);
      y += (line.gap || 0.03) * h;
    }
    this.commit();
  }
  wrap(text, x, y, maxW, lineH) {
    const words = String(text).split(' ');
    let line = '';
    for (const word of words) {
      const test = line ? line + ' ' + word : word;
      if (this.ctx.measureText(test).width > maxW && line) {
        this.ctx.fillText(line, x, y);
        y += lineH;
        line = word;
      } else line = test;
    }
    this.ctx.fillText(line, x, y);
    return y + lineH;
  }
}

export function makeLabel(text, color = '#ffffff') {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  const size = 64;
  ctx.font = `600 ${size}px ${FONT}`;
  const tw = Math.ceil(ctx.measureText(text).width);
  canvas.width = tw + 48;
  canvas.height = size + 32;
  ctx.font = `600 ${size}px ${FONT}`;
  roundRect(ctx, 2, 2, canvas.width - 4, canvas.height - 4, canvas.height * 0.45);
  ctx.fillStyle = 'rgba(10,12,22,0.6)';
  ctx.fill();
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, canvas.width / 2, canvas.height / 2 + 3);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, depthWrite: false, transparent: true, toneMapped: false }));
  sprite.renderOrder = 15;
  const h = 0.018;
  sprite.scale.set(h * canvas.width / canvas.height, h, 1);
  sprite.center.set(0.5, 0);
  return sprite;
}

// A scene card for the picker: thumbnail, title and a one-line blurb.
export class Card extends CanvasPlane {
  constructor({ title, blurb, accent = '#ffb347', thumb }, action, widthM = 0.1, heightM = 0.066) {
    super(widthM, heightM, 4000);
    this.title = title;
    this.blurb = blurb;
    this.accent = accent;
    this.thumb = null;
    this.action = action;
    this.hovered = false;
    this.active = false;
    this.flash = 0;
    this.mesh.userData.button = this;
    if (typeof thumb === 'function') {
      this.thumb = document.createElement('canvas');
      this.thumb.width = 400; this.thumb.height = 260;
      thumb(this.thumb.getContext('2d'), 400, 260);
    } else if (thumb) {
      const img = new Image();
      img.onload = () => { this.thumb = img; this.draw(); };
      img.src = thumb;
    }
    this.draw();
  }
  set(props) {
    let dirty = false;
    for (const k in props) if (this[k] !== props[k]) { this[k] = props[k]; dirty = true; }
    if (dirty) this.draw();
  }
  draw() {
    const { ctx, canvas } = this;
    const w = canvas.width, h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    ctx.save();
    roundRect(ctx, 4, 4, w - 8, h - 8, h * 0.1);
    ctx.clip();
    ctx.fillStyle = '#0c0f1c';
    ctx.fillRect(0, 0, w, h);
    if (this.thumb) {
      const iw = this.thumb.width, ih = this.thumb.height;
      const k = Math.max(w / iw, h / ih);
      ctx.drawImage(this.thumb, (w - iw * k) / 2, (h - ih * k) / 2, iw * k, ih * k);
    }
    const g = ctx.createLinearGradient(0, h * 0.35, 0, h);
    g.addColorStop(0, 'rgba(6,8,16,0)');
    g.addColorStop(1, 'rgba(6,8,16,0.92)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    if (this.flash > 0) { ctx.fillStyle = 'rgba(255,214,120,0.35)'; ctx.fillRect(0, 0, w, h); }
    ctx.fillStyle = '#fff';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.font = `700 ${Math.round(h * 0.15)}px ${FONT}`;
    ctx.fillText(this.title, w * 0.06, h * 0.78);
    ctx.font = `500 ${Math.round(h * 0.095)}px ${FONT}`;
    ctx.fillStyle = 'rgba(220,228,246,0.85)';
    ctx.fillText(this.blurb, w * 0.06, h * 0.92);
    ctx.restore();
    roundRect(ctx, 4, 4, w - 8, h - 8, h * 0.1);
    ctx.lineWidth = this.active || this.hovered ? 10 : 4;
    ctx.strokeStyle = this.active ? this.accent : this.hovered ? 'rgba(255,255,255,0.9)' : 'rgba(255,255,255,0.22)';
    ctx.stroke();
    this.commit();
  }
  press() {
    this.flash = 0.15;
    this.draw();
    this.action();
  }
  update(dt) {
    if (this.flash > 0) {
      this.flash -= dt;
      if (this.flash <= 0) this.draw();
    }
  }
}
