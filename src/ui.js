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

export class Button extends CanvasPlane {
  constructor(label, action, widthM = 0.07, heightM = 0.032) {
    super(widthM, heightM);
    this.label = label;
    this.action = action;
    this.hovered = false;
    this.active = false;
    this.flash = 0;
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
    ctx.clearRect(0, 0, w, h);
    roundRect(ctx, 3, 3, w - 6, h - 6, h * 0.3);
    ctx.fillStyle = this.flash > 0 ? 'rgba(255,214,120,0.95)'
      : this.active ? 'rgba(80,150,255,0.85)'
      : this.hovered ? 'rgba(70,80,110,0.95)' : 'rgba(22,26,40,0.85)';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = this.hovered ? 'rgba(255,255,255,0.9)' : 'rgba(255,255,255,0.25)';
    ctx.stroke();
    ctx.fillStyle = this.flash > 0 ? '#1a1a1a' : '#fff';
    ctx.font = `600 ${Math.round(h * 0.42)}px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(this.label, w / 2, h / 2 + 2);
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
