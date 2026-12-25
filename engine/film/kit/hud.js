// On-screen graphics, drawn in 2D over the finished frame so text stays razor sharp.
// Every call describes what should be visible now; timing (from/to, in seconds of
// the current shot) handles its own entrance and exit.
import * as THREE from 'three';
import { point } from './people.js';
import { W, H } from './core.js';

export const INK = { white: '#ffffff', yellow: '#ffd60a', red: '#ff3b30', green: '#2fe06d', blue: '#2f9bff', cyan: '#4fe3ff', orange: '#ff9f0a', black: '#0a0c10' };
export const FONT = '"Montserrat", "Helvetica Neue", Arial, sans-serif';
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const outBack = (x) => { const c = 1.9; return 1 + (c + 1) * (x - 1) ** 3 + c * (x - 1) ** 2; };
const outCubic = (x) => 1 - (1 - x) ** 3;
const ink = (c) => INK[c] || c;

export class Hud {
  constructor(ctx) { this.ctx = ctx; this.boxes = []; this.on = true; }

  begin(ctx, shot) { this.shot = shot; this.queue = []; this.boxes = []; }

  // Projects a world point (or passes through {x, y} screen pixels).
  place(at) {
    if (at && !at.isVector3 && !Array.isArray(at) && !at.isObject3D && !at.root && at.x != null && at.z == null) return { x: at.x, y: at.y, behind: false };
    const p = point(at, new THREE.Vector3()).project(this.shot.camera);
    return { x: (p.x * 0.5 + 0.5) * W, y: (0.5 - p.y * 0.5) * H, behind: p.z > 1 };
  }

  show(from = 0.05, to = null, inFor = 0.28, outFor = 0.16) {
    const { t, dur } = this.shot;
    const end = to ?? dur + 1;
    if (t < from || t > end) return null;
    const a = clamp((t - from) / inFor), b = clamp((end - t) / outFor);
    return { alpha: Math.min(clamp(a * 2), b), pop: outBack(a), ease: outCubic(a), out: b, age: t - from };
  }

  draw(fn) { if (this.on) this.queue.push(fn); }
  flush() { for (const fn of this.queue) { this.ctx.save(); fn(this.ctx); this.ctx.restore(); } }
  font(size, weight = 800) { this.ctx.font = `${weight} ${size}px ${FONT}`; }
  note(kind, text, x, y, w, h) { this.boxes.push({ kind, text, x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) }); }

  pill(ctx, x, y, w, h, r, fill = 'rgba(10,13,20,0.82)', stroke = 'rgba(255,255,255,0.28)') {
    ctx.beginPath(); ctx.roundRect(x, y, w, h, r);
    ctx.shadowColor = 'rgba(0,0,0,0.45)'; ctx.shadowBlur = 26; ctx.shadowOffsetY = 8;
    ctx.fillStyle = fill; ctx.fill();
    ctx.shadowColor = 'transparent';
    if (stroke) { ctx.lineWidth = 2; ctx.strokeStyle = stroke; ctx.stroke(); }
  }

  outlined(ctx, text, x, y, size, color, weight = 900, stroke = 0.16) {
    ctx.font = `${weight} ${size}px ${FONT}`;
    ctx.lineJoin = 'round';
    ctx.lineWidth = size * stroke * 2; ctx.strokeStyle = 'rgba(5,7,12,0.95)';
    ctx.shadowColor = 'rgba(0,0,0,0.55)'; ctx.shadowBlur = size * 0.22; ctx.shadowOffsetY = size * 0.05;
    ctx.strokeText(text, x, y);
    ctx.shadowColor = 'transparent';
    ctx.fillStyle = color; ctx.fillText(text, x, y);
  }

  // Label with a leader line to a thing in the scene. dx/dy: where the label sits relative to it, in pixels.
  callout(at, text, { sub = '', dx = 210, dy = -230, color = 'cyan', from, to, size = 46 } = {}) {
    const k = this.show(from, to); if (!k) return;
    if (typeof at === 'string') [at, text] = [text, at];
    const p = this.place(at); if (p.behind) return;
    this.draw((ctx) => {
      const c = ink(color);
      ctx.globalAlpha = k.alpha;
      this.font(size, 800);
      const wText = ctx.measureText(text).width;
      this.font(size * 0.62, 600);
      const wSub = sub ? ctx.measureText(sub).width : 0;
      const w = Math.max(wText, wSub) + 56, h = size * (sub ? 2.15 : 1.5);
      const y = clamp(p.y + dy - h / 2, 230, 1240 - h);
      const maxX = y + h > 800 ? 920 - w : W - 40 - w;
      const x = clamp(p.x + dx - (dx < 0 ? w : 0), 40, Math.max(40, maxX));
      const ax = clamp(p.x, x + 26, x + w - 26), ay = p.y < y ? y : p.y > y + h ? y + h : y + h / 2;
      ctx.lineWidth = 5; ctx.lineCap = 'round'; ctx.strokeStyle = c;
      ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(p.x + (ax - p.x) * k.ease, p.y + (ay - p.y) * k.ease); ctx.stroke();
      ctx.beginPath(); ctx.arc(p.x, p.y, 11, 0, 7); ctx.fillStyle = c; ctx.fill();
      ctx.beginPath(); ctx.arc(p.x, p.y, 11 + ((k.age * 1.4) % 1) * 34, 0, 7);
      ctx.globalAlpha = k.alpha * (1 - ((k.age * 1.4) % 1)); ctx.lineWidth = 4; ctx.stroke();
      ctx.globalAlpha = k.alpha;
      ctx.translate(x + w / 2, y + h / 2); ctx.scale(k.pop, k.pop); ctx.translate(-w / 2, -h / 2);
      this.pill(ctx, 0, 0, w, h, 20, 'rgba(10,13,20,0.86)', c);
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#fff';
      ctx.font = `800 ${size}px ${FONT}`; ctx.fillText(text, w / 2, sub ? h * 0.36 : h * 0.53);
      if (sub) { ctx.font = `600 ${size * 0.62}px ${FONT}`; ctx.fillStyle = c; ctx.fillText(sub, w / 2, h * 0.73); }
      this.note('callout', text, x, y, w, h);
    });
  }

  // Big headline number or word. y is the centre line in pixels.
  big(text, { sub = '', x = W / 2, y = 420, size = 170, color = 'white', subColor = 'white', from, to, shake = 0 } = {}) {
    const k = this.show(from, to); if (!k) return;
    this.draw((ctx) => {
      ctx.globalAlpha = k.alpha;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.font = `900 ${size}px ${FONT}`;
      const w0 = ctx.measureText(text).width, fit = Math.min(1, (W - 110) / w0), s = size * fit;
      const j = shake * Math.exp(-k.age * 5);
      ctx.translate(x + Math.sin(k.age * 71) * j, y + Math.cos(k.age * 83) * j); ctx.scale(k.pop, k.pop);
      this.outlined(ctx, text, 0, 0, s, ink(color));
      if (sub) this.outlined(ctx, sub, 0, s * 0.82, Math.min(58, s * 0.4), ink(subColor), 800, 0.14);
      const w = w0 * fit;
      this.note('big', text, x - w / 2, y - s / 2, w, s * (sub ? 1.5 : 1));
    });
  }

  // Number that runs from `start` to `end` between `from` and `from + run`.
  count({ start = 0, end = 100, run = 1.2, prefix = '', suffix = '', decimals = 0, label = '', x = W / 2, y = 420, size = 150, color = 'white', from = 0.05, to, power = 1, value = null } = {}) {
    const k = this.show(from, to); if (!k) return;
    const p = outCubic(clamp(k.age / run));
    const v = value ?? (power === 1 ? start + (end - start) * p : start + (end - start) * p ** power);
    const text = prefix + v.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals }) + suffix;
    this.big(text, { sub: label, x, y, size, color, from, to });
  }

  // Compact instrument panel: rows of [label, value, unit]. Good for depth, speed, temperature.
  panel(rows, { x = 60, y = 260, color = 'cyan', from, to, size = 54 } = {}) {
    const k = this.show(from, to); if (!k) return;
    this.draw((ctx) => {
      const c = ink(color), rowH = size * 1.95, w = Math.max(...rows.map(([l, v, u]) => {
        ctx.font = `800 ${size}px ${FONT}`; const a = ctx.measureText(String(v)).width;
        ctx.font = `700 ${size * 0.55}px ${FONT}`; return Math.max(a + ctx.measureText(` ${u || ''}`).width + 14, ctx.measureText(l).width);
      })) + 64, h = rowH * rows.length + 26;
      const left = x < 0 ? W + x - w : x;
      ctx.globalAlpha = k.alpha;
      ctx.translate(left + (x < 0 ? 1 : -1) * (1 - k.ease) * 60, y);
      this.pill(ctx, 0, 0, w, h, 22, 'rgba(8,12,20,0.78)', 'rgba(255,255,255,0.22)');
      ctx.fillStyle = c; ctx.fillRect(0, 22, 6, h - 44);
      rows.forEach(([label, value, unit], i) => {
        const yy = 20 + i * rowH;
        ctx.textAlign = 'left'; ctx.textBaseline = 'top';
        ctx.font = `700 ${size * 0.5}px ${FONT}`; ctx.fillStyle = c; ctx.fillText(label.toUpperCase(), 32, yy);
        ctx.font = `800 ${size}px ${FONT}`; ctx.fillStyle = '#fff'; ctx.fillText(String(value), 32, yy + size * 0.62);
        const vw = ctx.measureText(String(value)).width;
        ctx.font = `700 ${size * 0.55}px ${FONT}`; ctx.fillStyle = 'rgba(255,255,255,0.72)'; ctx.fillText(unit || '', 32 + vw + 12, yy + size * 1.02);
      });
      this.note('panel', rows.map((r) => r.join(' ')).join(' / '), left, y, w, h);
    });
  }

  // Curved arrow that draws itself from one point to another.
  arrow(a, b, { color = 'yellow', bend = 0.22, width = 16, from, to, head = 1 } = {}) {
    const k = this.show(from, to, 0.4); if (!k) return;
    const p = this.place(a), q = this.place(b); if (p.behind || q.behind) return;
    this.draw((ctx) => {
      const mx = (p.x + q.x) / 2 - (q.y - p.y) * bend, my = (p.y + q.y) / 2 + (q.x - p.x) * bend;
      const at = (t) => [(1 - t) ** 2 * p.x + 2 * (1 - t) * t * mx + t * t * q.x, (1 - t) ** 2 * p.y + 2 * (1 - t) * t * my + t * t * q.y];
      ctx.globalAlpha = k.alpha; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      const end = k.ease, [ex, ey] = at(end), [bx, by] = at(Math.max(0, end - 0.06)), ang = Math.atan2(ey - by, ex - bx), L = width * 3 * head;
      const path = () => { ctx.beginPath(); for (let i = 0; i <= 26; i++) { const [x, y] = at((i / 26) * Math.max(0.001, end - 0.03)); if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); } };
      const tip = () => { ctx.beginPath(); ctx.moveTo(ex + Math.cos(ang) * L * 0.35, ey + Math.sin(ang) * L * 0.35);
        ctx.lineTo(ex - Math.cos(ang - 0.6) * L, ey - Math.sin(ang - 0.6) * L); ctx.lineTo(ex - Math.cos(ang + 0.6) * L, ey - Math.sin(ang + 0.6) * L); ctx.closePath(); };
      ctx.shadowColor = 'rgba(0,0,0,0.5)'; ctx.shadowBlur = 18;
      ctx.strokeStyle = 'rgba(5,7,12,0.9)'; ctx.lineWidth = width + 12; path(); ctx.stroke(); tip(); ctx.lineWidth = 12; ctx.stroke();
      ctx.shadowColor = 'transparent';
      ctx.strokeStyle = ctx.fillStyle = ink(color); ctx.lineWidth = width; path(); ctx.stroke(); tip(); ctx.fill();
    });
  }

  // Pulsing circle around something worth noticing. r in pixels.
  ring(at, { r = 120, color = 'yellow', from, to, width = 12 } = {}) {
    const k = this.show(from, to); if (!k) return;
    const p = this.place(at); if (p.behind) return;
    this.draw((ctx) => {
      ctx.globalAlpha = k.alpha;
      const s = r * (2 - clamp(k.pop, 0, 1.08)) * (1 + Math.sin(k.age * 7) * 0.03);
      ctx.lineWidth = width + 8; ctx.strokeStyle = 'rgba(5,7,12,0.75)';
      ctx.beginPath(); ctx.arc(p.x, p.y, s, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * k.ease); ctx.stroke();
      ctx.lineWidth = width; ctx.strokeStyle = ink(color); ctx.stroke();
    });
  }

  // Tick, cross, question or exclamation mark that slams in.
  mark(kind, { at = { x: W / 2, y: 520 }, size = 230, from, to } = {}) {
    const k = this.show(from, to, 0.24); if (!k) return;
    const p = this.place(at); if (p.behind) return;
    this.draw((ctx) => {
      ctx.globalAlpha = k.alpha; ctx.translate(p.x, p.y); ctx.scale(k.pop, k.pop);
      if (kind === '?' || kind === '!') { ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; this.outlined(ctx, kind, 0, 0, size * 1.5, INK.yellow); return; }
      const r = size / 2, good = kind === 'tick';
      const path = () => { ctx.beginPath(); if (good) { ctx.moveTo(-r * 0.75, r * 0.05); ctx.lineTo(-r * 0.2, r * 0.6); ctx.lineTo(r * 0.8, -r * 0.6); } else { ctx.moveTo(-r * 0.65, -r * 0.65); ctx.lineTo(r * 0.65, r * 0.65); ctx.moveTo(r * 0.65, -r * 0.65); ctx.lineTo(-r * 0.65, r * 0.65); } };
      ctx.lineCap = ctx.lineJoin = 'round'; path(); ctx.lineWidth = size * 0.34; ctx.strokeStyle = 'rgba(5,7,12,0.92)'; ctx.stroke();
      ctx.lineWidth = size * 0.2; ctx.strokeStyle = good ? INK.green : INK.red; ctx.stroke();
    });
  }

  // Live line chart. values: array of numbers; progress: 0..1 of the line drawn.
  chart(values, { x = 90, y = 300, w = 900, h = 460, color = 'green', from, to, run = 1.4, labels = null, title = '', progress = null } = {}) {
    const k = this.show(from, to); if (!k) return;
    this.draw((ctx) => {
      const c = ink(color), p = progress ?? outCubic(clamp(k.age / run)), top = Math.max(...values), low = Math.min(0, ...values);
      ctx.globalAlpha = k.alpha;
      this.pill(ctx, x - 40, y - (title ? 96 : 40), w + 80, h + (title ? 96 : 40) + (labels ? 84 : 40), 28);
      if (title) { ctx.font = `800 44px ${FONT}`; ctx.fillStyle = '#fff'; ctx.textBaseline = 'middle'; ctx.fillText(title, x, y - 48); }
      ctx.strokeStyle = 'rgba(255,255,255,0.14)'; ctx.lineWidth = 2;
      for (let i = 0; i <= 4; i++) { const yy = y + (h * i) / 4; ctx.beginPath(); ctx.moveTo(x, yy); ctx.lineTo(x + w, yy); ctx.stroke(); }
      const at = (f) => { const i = Math.min(values.length - 2, Math.floor(f)), m = f - i; const v = values[i] + (values[i + 1] - values[i]) * m; return [x + (w * f) / (values.length - 1), y + h - (h * (v - low)) / (top - low || 1)]; };
      const end = p * (values.length - 1);
      const line = () => { ctx.beginPath(); ctx.moveTo(...at(0)); for (let i = 1; i <= 160; i++) ctx.lineTo(...at((end * i) / 160)); };
      line(); const [ex, ey] = at(end); ctx.lineTo(ex, y + h); ctx.lineTo(x, y + h); ctx.closePath();
      const g = ctx.createLinearGradient(0, y, 0, y + h); g.addColorStop(0, `${c}66`); g.addColorStop(1, `${c}00`); ctx.fillStyle = g; ctx.fill();
      line(); ctx.lineWidth = 11; ctx.lineJoin = ctx.lineCap = 'round'; ctx.strokeStyle = c; ctx.shadowColor = c; ctx.shadowBlur = 24; ctx.stroke(); ctx.shadowColor = 'transparent';
      ctx.beginPath(); ctx.arc(ex, ey, 17, 0, 7); ctx.fillStyle = '#fff'; ctx.fill();
      if (labels) { ctx.font = `700 32px ${FONT}`; ctx.fillStyle = 'rgba(255,255,255,0.75)'; ctx.textBaseline = 'top'; labels.forEach((l, i) => { ctx.textAlign = i === 0 ? 'left' : i === labels.length - 1 ? 'right' : 'center'; ctx.fillText(l, x + (w * i) / (labels.length - 1), y + h + 18); }); }
      this.note('chart', title, x - 40, y - 40, w + 80, h + 80);
    });
  }
}

// Two or three words at a time, on the beat of the voice.
export function drawCaptions(ctx, groups, time, style = 'bold') {
  if (style === 'off') return;
  const g = groups.find((x) => time >= x.start && time < x.end);
  if (!g) return;
  const age = time - g.start, pop = outBack(clamp(age / 0.14));
  const size = style === 'clean' ? 66 : 92, y = 1345;
  ctx.save();
  ctx.font = `900 ${size}px ${FONT}`;
  const words = g.words.map((w) => ({ ...w, text: style === 'clean' ? w.text : w.text.toUpperCase() }));
  const gap = size * 0.27;
  let total = words.reduce((s, w) => s + ctx.measureText(w.text).width, 0) + gap * (words.length - 1);
  const fit = Math.min(1, 840 / total);
  ctx.translate(495, y); ctx.scale(pop * fit, pop * fit); ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
  let x = -total / 2;
  const hud = new Hud(ctx);
  const currentIdx = words.findLastIndex((w) => time >= w.start - 0.02);
  for (const [idx, w] of words.entries()) {
    const active = idx === currentIdx;
    const spoken = idx <= currentIdx;
    const fill = style === 'clean'
      ? (active ? INK.cyan : spoken ? '#ffffff' : 'rgba(255,255,255,0.72)')
      : (active || w.key ? INK.yellow : spoken ? '#ffffff' : 'rgba(255,255,255,0.72)');
    hud.outlined(ctx, w.text, x, 0, size, fill, 900, 0.13);
    ctx.font = `900 ${size}px ${FONT}`;
    x += ctx.measureText(w.text).width + gap;
  }
  ctx.restore();
}

export function captionGroups(words, { max = 3 } = {}) {
  const groups = [];
  let g = [];
  const flush = () => { if (g.length) groups.push({ start: g[0].start, end: g[g.length - 1].end, words: g }); g = []; };
  for (const w of words) {
    const chars = g.reduce((s, x) => s + x.text.length + 1, 0) + w.text.length;
    if (g.length && (g.length >= max || chars > 17 || w.start - g[g.length - 1].end > 0.32 || /[.!?,;:]$/.test(g[g.length - 1].raw))) flush();
    g.push({ ...w, key: /\d/.test(w.text) });
  }
  flush();
  for (let i = 0; i < groups.length; i++) {
    const next = groups[i + 1];
    groups[i].end = next ? Math.min(next.start, groups[i].end + 0.45) : groups[i].end + 0.5;
  }
  return groups;
}
