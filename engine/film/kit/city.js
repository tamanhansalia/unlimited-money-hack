// Buildings with real depth (recessed windows, sills, cornices, shop fronts, lit rooms), a street to walk and drive in,
// and a whole city for views from above. A building's front faces +z, stands on y = 0 and is centred on x = 0.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as assets from './assets.js';
import { outdoors } from './sets.js';
import { LightProbe } from './light.js';

const { degToRad: rad, radToDeg: deg } = THREE.MathUtils;
const { PI, sin, cos, round, floor, max, min, abs } = Math;
const Box = THREE.BoxGeometry;

// Collects simple parts and joins everything that shares a material.
class Parts {
  constructor(group) { this.group = group; this.sets = new Map(); this.face(); }
  // The parts that follow belong to a wall that is turned (degrees) and moved to x, z.
  face(turn = 0, x = 0, z = 0) { this.turn = rad(turn); this.x = x; this.z = z; return this; }
  put(material, geometry, x = 0, y = 0, z = 0) {
    const g = geometry.index ? geometry.toNonIndexed() : geometry;
    g.translate(x, y, z); if (this.turn) g.rotateY(this.turn); g.translate(this.x, 0, this.z);
    if (!material.userData.uv) g.deleteAttribute('uv');
    if (!this.sets.has(material)) this.sets.set(material, []);
    this.sets.get(material).push(g);
    return this;
  }
  box(material, w, h, d, x = 0, y = 0, z = 0) { return w > 0 && h > 0 && d > 0 ? this.put(material, new Box(w, h, d), x, y, z) : this; }
  // A lit window: one of the rooms painted on the atlas.
  room(material, w, h, x, y, z, cell) {
    const g = new THREE.PlaneGeometry(w, h), uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, (cell % 4 + 0.02 + uv.getX(i) * 0.96) / 4, (floor(cell / 4) + 0.02 + uv.getY(i) * 0.96) / 4);
    return this.put(material, g, x, y, z);
  }
  done() {
    for (const [material, list] of this.sets) { const m = new THREE.Mesh(mergeGeometries(list), material); m.castShadow = m.receiveShadow = !material.transparent; this.group.add(m); }
    return this.group;
  }
}

// Sixteen rooms seen through a window: living rooms (0-7), offices (8-15).
function rooms(film) {
  if (film.cityRooms) return film.cityRooms;
  const c = document.createElement('canvas'), S = 256, x = (c.width = c.height = S * 4, c.getContext('2d')), r = film.random(77);
  for (let i = 0; i < 16; i++) {
    const cx = (i % 4) * S, cy = (3 - floor(i / 4)) * S;
    x.save(); x.beginPath(); x.rect(cx, cy, S, S); x.clip(); x.translate(cx, cy);
    const fill = (color, a, b, w, h) => { x.fillStyle = color; x.fillRect(a, b, w, h); };
    if (i < 8) {
      const [top, low] = [['#ffd68a', '#c97c2e'], ['#ffe3b0', '#d99a4e'], ['#f7c46f', '#a9601f'], ['#cfe2ff', '#5673a8'], ['#ffdca0', '#b8742c'], ['#ffeccb', '#dda766'], ['#ffcf7d', '#b5651d'], ['#e9f0ff', '#8fa3c4']][i], g = x.createLinearGradient(0, 0, 0, S);
      g.addColorStop(0, top); g.addColorStop(1, low); fill(g, 0, 0, S, S);
      if (i % 2) { fill('rgba(60,30,10,.55)', 150, 70, 78, 120); for (let k = 0; k < 24; k++) fill(['#7a3b2a', '#2f5a6b', '#c7a14a', '#4b6b3a'][k % 4], 156 + (k % 8) * 9, 78 + floor(k / 8) * 38, 7, 26); }
      else { fill('rgba(70,40,20,.5)', 60, 60, 60, 44); fill('rgba(255,250,230,.35)', 66, 66, 48, 32); }
      const glow = x.createRadialGradient(190, 120, 4, 190, 120, 120); glow.addColorStop(0, 'rgba(255,248,220,.95)'); glow.addColorStop(1, 'rgba(255,230,170,0)'); fill(glow, 0, 0, S, S);
      if (i === 2 || i === 5) { x.fillStyle = 'rgba(30,18,12,.82)'; x.beginPath(); x.arc(112, 128, 20, 0, 7); x.fill(); x.beginPath(); x.ellipse(112, 212, 44, 62, 0, 0, 7); x.fill(); }
      for (const side of [0, 1]) for (let k = 0; k < 7; k++) fill(`rgba(${k % 2 ? '255,240,214' : '214,184,140'},.92)`, side ? S - 8 - k * 7 : k * 7 + 1, 0, 7, S);
    } else {
      const g = x.createLinearGradient(0, 0, 0, S); g.addColorStop(0, i % 3 ? '#e8f1ff' : '#fff1d2'); g.addColorStop(1, i % 3 ? '#7f93ad' : '#b39468'); fill(g, 0, 0, S, S);
      for (let k = 0; k < 3; k++) { x.fillStyle = '#ffffff'; x.beginPath(); const y = 14 + k * 20, w = 40 - k * 9; for (const o of [-1, 1]) { const m = S / 2 + o * (62 - k * 12); x.rect(m - w / 2, y, w, 9 - k * 2); } x.fill(); }
      for (let k = 0; k < 4; k++) { const a = 18 + k * 60; fill('rgba(30,38,50,.8)', a, 182, 48, 9); fill('rgba(20,26,36,.85)', a + 10, 148, 28, 24); fill(['#7fc4ff', '#dfe9f5', '#9be3b0'][floor(r() * 3)], a + 13, 151, 22, 17); }
    }
    x.restore();
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return (film.cityRooms = t);
}

// Turns the sky so that its sun (or moon) stands at this angle: 0 = behind a camera that looks towards -z, 90 = from the right.
const facing = async (sky, angle) => { const d = new LightProbe(await assets.hdr(sky)).key.direction; return angle - deg(Math.atan2(d.x, d.z)); };

const pick = (r, list) => list[floor(r() * list.length) % list.length];
const SHOPS = ['BAKERY', 'CAFE', 'BOOKS', 'FLOWERS', 'PHARMACY', 'HARDWARE', 'MARKET', 'LAUNDRY', 'BARBER', 'PIZZA', 'MUSIC', 'TAILOR'];
const COLORS = ['#b5382c', '#1f5c4a', '#23456f', '#c98a1b', '#6a2f5c', '#2d2f36', '#a34b1f', '#3a6b8a'];

async function kitOf(film, { r, night, wall, color, trim }) {
  const [name, tint] = wall ? [wall, color || '#ffffff'] : color ? ['plastered_wall', color] : pick(r, [['red_brick_03', '#ffffff'], ['brick_wall_001', '#f2e6da'], ['plastered_wall', '#e9cf9f'], ['plastered_wall', '#cf9a80'], ['plastered_wall', '#c9d4c0'], ['plastered_wall', '#b9c9d6'], ['white_bricks', '#efe7da'], ['plastered_wall', '#e7e2d6']]);
  const lit = new THREE.MeshStandardMaterial({ color: 0x000000, emissive: 0xffffff, emissiveMap: rooms(film), emissiveIntensity: night ? 1.5 : 0.75, roughness: 0.15 }); lit.userData.uv = true;
  const m = { wall: await assets.surface(name, { tint }), trim: film.paint(trim || pick(r, ['#e6dfd0', '#d5cbb8', '#efeae0', '#c9c2b4']), { rough: 0.85 }), frame: film.paint(pick(r, ['#f3f1ea', '#2b2d31', '#ece8dd', '#3b2f26']), { rough: 0.5 }), lit,
    glass: film.paint('#16232b', { rough: 0.07, clear: 1 }), curtain: film.paint('#a9a698', { rough: 0.55, clear: 1 }), pane: film.paint('#dfeef5', { rough: 0.04, clear: 1, opacity: 0.16, depthWrite: false }), dark: film.paint('#1d2024', { rough: 0.6 }), iron: film.paint('#17191c', { rough: 0.45, metal: 0.6 }), roof: film.paint('#4a4d52', { rough: 0.95 }), steel: film.paint('#aab2b9', { rough: 0.35, metal: 0.9 }),
    lamp: film.paint(night ? '#fff0cf' : '#ffffff', { glow: night ? 4 : 1.2 }), accent: film.paint(pick(r, COLORS), { rough: 0.45, clear: 0.4 }), cream: film.paint('#f6efdf', { rough: 0.7 }) };
  m.lit.name = 'lit'; m.share = night ? 0.5 : 0.05; m.night = night;
  return m;
}

// A wall w metres wide with real openings: piers between the windows, bands between the floors, everything else set back.
function facade(p, m, r, { w, floors, high = 3.1, y0 = 0, bays = max(1, round(w / 2.9)), win = [1.15, 1.7], sill = 0.85, balcony = 0, door = null, detail = true, courses = 0 }) {
  const bay = w / bays, [ww, wh] = win, H = floors * high, T = 0.34, at = (i) => -w / 2 + (i + 0.5) * bay;
  for (let i = 0; i <= bays; i++) { const a = i ? at(i - 1) + ww / 2 : -w / 2, b = i < bays ? at(i) - ww / 2 : w / 2; p.box(m.wall, b - a, H, T, (a + b) / 2, y0 + H / 2, -T / 2); }
  for (let f = 0; f <= floors; f++) { const a = f ? (f - 1) * high + sill + wh : 0, b = f < floors ? f * high + sill : H; p.box(m.wall, w - 0.02, b - a, T - 0.03, 0, y0 + (a + b) / 2, -T / 2 - 0.015); }
  if (courses) for (let y = courses, odd = 0; y < H - 0.1; y += courses, odd ^= 1) for (let i = 0; i <= bays; i++) {
    const a = i ? at(i - 1) + ww / 2 : -w / 2, b = i < bays ? at(i) - ww / 2 : w / 2;
    p.box(m.joint, b - a, 0.022, 0.012, (a + b) / 2, y0 + y, 0); for (let x = a + (odd ? 0.45 : 0.9); x < b - 0.2; x += 0.9) p.box(m.joint, 0.018, courses, 0.01, x, y0 + y - courses / 2, 0);
  }
  for (let f = 0; f < floors; f++) for (let i = 0; i < bays; i++) {
    const x = at(i), y = y0 + f * high + sill, k = r();
    if (door && f === 0 && i === door.bay) continue;
    if (k < m.share) p.room(m.lit, ww, wh, x, y + wh / 2, -0.2, floor(r() * 8)); else p.box(k < m.share + 0.28 ? m.curtain : m.glass, ww, wh, 0.02, x, y + wh / 2, -0.21);
    if (detail) {
      for (const o of [-1, 1]) p.box(m.frame, 0.06, wh, 0.09, x + o * (ww / 2 - 0.03), y + wh / 2, -0.16);
      for (const o of [0.03, wh - 0.03]) p.box(m.frame, ww, 0.06, 0.09, x, y + o, -0.16);
      p.box(m.frame, 0.045, wh, 0.06, x, y + wh / 2, -0.17); p.box(m.frame, ww, 0.04, 0.05, x, y + wh * 0.62, -0.17);
      p.box(m.trim, ww + 0.22, 0.08, 0.32, x, y - 0.04, -0.04); p.box(m.trim, ww + 0.26, 0.2, 0.12, x, y + wh + 0.1, 0);
    }
    if (balcony && f && (i + f) % balcony === 0) {
      p.box(m.trim, 1.9, 0.12, 0.95, x, y - sill + 0.32, 0.46); p.box(m.iron, 1.9, 0.045, 0.045, x, y - sill + 1.36, 0.9);
      for (let k2 = 0; k2 <= 14; k2++) p.box(m.iron, 0.02, 1, 0.02, x - 0.93 + k2 * 0.133, y - sill + 0.86, 0.9);
      for (const o of [-1, 1]) { p.box(m.iron, 0.045, 0.045, 0.9, x + o * 0.93, y - sill + 1.36, 0.46); for (let k2 = 0; k2 < 6; k2++) p.box(m.iron, 0.02, 1, 0.02, x + o * 0.93, y - sill + 0.86, 0.1 + k2 * 0.15); }
    }
  }
}

// Flat roof with a parapet and the machines that stand on every real roof.
function roofTop(p, m, r, { w, d, y, wall = m.wall, tank = false }) {
  p.face(); p.box(m.roof, w - 0.1, 0.2, d - 0.1, 0, y - 0.05, -d / 2);
  for (const [a, b, x, z] of [[w, 0.3, 0, -0.15], [w, 0.3, 0, -d + 0.15], [0.3, d, -w / 2 + 0.15, -d / 2], [0.3, d, w / 2 - 0.15, -d / 2]]) p.box(wall, a, 0.8, b, x, y + 0.4, z);
  for (let i = 0; i < 3 + floor(w / 8); i++) { const x = (r() - 0.5) * (w - 4), z = -2 - r() * (d - 4); p.box(m.steel, 1.4, 1, 1.1, x, y + 0.6, z); p.put(m.dark, new THREE.CylinderGeometry(0.38, 0.38, 0.08, 20), x, y + 1.13, z); }
  if (tank) { const x = (r() - 0.5) * (w - 5), z = -d * 0.55; for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) p.box(m.iron, 0.12, 2.2, 0.12, x + a, y + 1.1, z + b); p.put(m.wood, new THREE.CylinderGeometry(1.5, 1.5, 2.6, 28), x, y + 3.5, z); p.put(m.dark, new THREE.ConeGeometry(1.65, 1.1, 28), x, y + 5.35, z); }
}

function shopFront(p, m, r, film, { x, w, sign, goods, boards }) {
  const high = 2.95, d = 3.2, open = w - 0.9, inside = m.night ? 0.8 : 0.1;
  const paint = film.paint(pick(r, COLORS), { rough: 0.4, clear: 0.5 }), back = film.paint(pick(r, ['#f1d9b5', '#c9e0d5', '#f3e7e0', '#d6dcec', '#f2cfae']), { rough: 0.9, glow: inside });
  p.box(paint, open + 0.3, 0.72, 0.16, x, high + 0.42, 0.05); p.box(paint, open + 0.4, 0.09, 0.3, x, high + 0.82, 0.08);
  for (const o of [-1, 1]) p.box(paint, 0.22, high, 0.24, x + o * (open / 2 + 0.04), high / 2, -0.02);
  const doorX = x + (r() < 0.5 ? -1 : 1) * (open / 2 - 0.62), side = doorX < x ? 1 : -1, glassW = open - 1.25, glassX = x + side * 0.62;
  p.box(paint, glassW, 0.45, 0.2, glassX, 0.225, -0.06); p.box(m.pane, glassW, high - 0.5, 0.02, glassX, 0.45 + (high - 0.5) / 2, -0.08);
  for (const t of [-0.5, 0, 0.5]) p.box(paint, 0.06, high - 0.45, 0.1, glassX + t * glassW, 0.45 + (high - 0.45) / 2, -0.08); p.box(paint, glassW, 0.05, 0.1, glassX, 2.3, -0.08);
  p.box(m.pane, 0.86, 2.1, 0.02, doorX, 1.1, -0.1); for (const o of [-0.47, 0.47]) p.box(paint, 0.09, 2.35, 0.1, doorX + o, 1.17, -0.1); for (const y of [0.12, 2.28]) p.box(paint, 0.95, 0.16, 0.1, doorX, y, -0.1); p.box(m.pane, 1, high - 2.4, 0.02, doorX, 2.4 + (high - 2.4) / 2, -0.1); p.box(m.steel, 0.03, 0.5, 0.05, doorX + side * 0.33, 1.1, -0.02);
  // The room behind the glass, with lamps and full shelves.
  p.box(back, open, high, 0.05, x, high / 2, -d); for (const o of [-1, 1]) p.box(back, 0.05, high, d - 0.3, x + o * open / 2, high / 2, -d / 2 - 0.15);
  p.box(m.wood, open, 0.05, d - 0.3, x, 0.03, -d / 2 - 0.15); p.box(m.cream, open, 0.05, d - 0.3, x, high - 0.03, -d / 2 - 0.15);
  for (let i = 0; i < 3; i++) p.box(m.lamp, 0.9, 0.03, 0.22, x + (i - 1) * open * 0.3, high - 0.07, -1.5);
  for (let s = 0; s < 4; s++) { const y = 0.5 + s * 0.55; p.box(m.wood, open - 0.4, 0.04, 0.35, x, y, -d + 0.22); for (let a = -open / 2 + 0.35; a < open / 2 - 0.35; a += 0.17 + r() * 0.12) { const h = 0.16 + r() * 0.24; if (r() < 0.5) p.box(pick(r, goods), 0.13, h, 0.16, x + a, y + 0.02 + h / 2, -d + 0.24); else p.put(pick(r, goods), new THREE.CylinderGeometry(0.05, 0.062, h, 12), x + a, y + 0.02 + h / 2, -d + 0.24); } }
  p.box(m.wood, 1.7, 0.95, 0.6, x - side * 0.4, 0.5, -1.9);
  if (r() < 0.75) { const n = max(4, round(open / 0.5)), sw = (open + 0.2) / n; for (let i = 0; i < n; i++) { const g = new Box(sw, 0.03, 1.25); g.rotateX(0.42); p.put(i % 2 ? m.cream : paint, g, x - (open + 0.2) / 2 + (i + 0.5) * sw, high - 0.12, 0.62); p.box(i % 2 ? m.cream : paint, sw, 0.2, 0.02, x - (open + 0.2) / 2 + (i + 0.5) * sw, high - 0.47, 1.19); } }
  boards.push([sign, x, high + 0.42, 0.14, min(open, 0.5 * sign.length + 0.4)]);
}

function signs(film, group, list, night) {
  for (const [text, x, y, z, w, h = 0.5, ink = '#fff4d9', back = null] of list) {
    const b = film.board((c, W, H) => { c.clearRect(0, 0, W, H); if (back) { c.fillStyle = back; c.fillRect(0, 0, W, H); } c.fillStyle = ink; c.textAlign = 'center'; c.textBaseline = 'middle'; c.font = `800 ${H * 0.86}px Montserrat, sans-serif`; const k = min(1, W * 0.94 / c.measureText(text).width); c.translate(W / 2, H * 0.54); c.scale(k, 1); c.fillText(text, 0, 0); }, { width: w, height: h, px: 768, glow: night ? 1.1 : 0, rough: 0.6 });
    b.position.set(x, y, z);
    for (const mat of [].concat(b.material || [])) if (!back) { mat.transparent = true; mat.alphaTest = 0.4; }
    group.add(b);
  }
}

// kind: 'apartments' | 'shops' (apartments over shops) | 'office' | 'tower' | 'house' | 'bank' | 'warehouse'
export async function building(film, options = {}) {
  const { kind = 'apartments', seed = 1, night = false, sign = null } = typeof options === 'string' ? { kind: options } : options;
  const o = typeof options === 'string' ? {} : options, r = film.random(seed * 97 + 13), g = new THREE.Group(), p = new Parts(g), boards = [];
  g.name = kind;
  const size = { apartments: [14, 12, 5], shops: [14, 12, 4], office: [22, 18, 12], tower: [30, 30, 42], house: [9.5, 8, 2], bank: [21, 16, 2], warehouse: [26, 18, 1] }[kind];
  if (!size) throw new Error(`There is no building called "${kind}". Buildings: apartments, shops, office, tower, house, bank, warehouse`);
  const w = o.width || size[0], d = o.depth || size[1], floors = o.floors || size[2];
  const defaults = { bank: { color: '#ddd0b4', trim: '#efe6d3' }, warehouse: { wall: pick(r, ['corrugated_iron_02', 'box_profile_metal_sheet']), color: pick(r, ['#9fb4c2', '#c2cbd0', '#b56a4a', '#7f9a86']) } }[kind] || {};
  const m = await kitOf(film, { r, night, wall: o.wall || (o.color ? null : defaults.wall), color: o.color || defaults.color, trim: defaults.trim });
  if (o.lit != null) m.share = o.lit;
  if (kind === 'bank' && !o.wall) { m.wall = film.paint(o.color || '#d9ccb0', { rough: 0.85 }); m.joint = film.paint('#a3977d', { rough: 0.95 }); }
  m.wood = await assets.surface('dark_wood', { size: 1.5 });
  let top = 0;

  if (kind === 'apartments' || kind === 'shops') {
    const ground = kind === 'shops' ? 4 : 0, high = 3.1, H = top = ground + floors * high, side = max(2, round(d / 3.4));
    p.face(0, 0, 0); facade(p, m, r, { w, floors, high, y0: ground, balcony: r() < 0.55 ? 2 + floor(r() * 2) : 0, door: ground ? null : { bay: floor(round(w / 2.9) / 2) } });
    for (const [turn, x] of [[90, w / 2], [-90, -w / 2]]) { p.face(turn, x, -d / 2); facade(p, m, r, { w: d, floors, high, y0: ground, bays: side, detail: true }); if (ground) p.box(m.wall, d, ground, 0.34, 0, ground / 2, -0.17); }
    p.face(180, 0, -d); p.box(m.wall, w, H, 0.34, 0, H / 2, -0.17);
    p.face(); p.box(m.trim, w + 0.7, 0.32, 0.75, 0, H + 0.12, 0.05); p.box(m.trim, w + 0.4, 0.2, 0.45, 0, H - 0.14, 0.02);
    for (let x = -w / 2 + 0.2; x < w / 2; x += 0.45) p.box(m.trim, 0.2, 0.2, 0.22, x, H - 0.32, 0.12);
    if (ground) {
      p.box(m.trim, w + 0.14, 0.28, 0.2, 0, ground, 0.04);
      const n = max(1, round(w / 6.5)), each = w / n, names = [...SHOPS].sort(() => r() - 0.5), goods = ['#d8432f', '#f0b323', '#2f7d4f', '#2c5f9e', '#f2efe6', '#8a4b2a'].map((c) => film.paint(c, { rough: 0.5, glow: night ? 0.5 : 0 }));
      for (let i = 0; i <= n; i++) p.box(m.wall, i === 0 || i === n ? 0.45 : 0.9, ground, 0.34, i === 0 ? -w / 2 + 0.225 : i === n ? w / 2 - 0.225 : -w / 2 + i * each, ground / 2, -0.17);
      p.box(m.wall, w - 0.02, ground - 2.95, 0.31, 0, 2.95 + (ground - 2.95) / 2, -0.185);
      for (let i = 0; i < n; i++) shopFront(p, m, r, film, { x: -w / 2 + (i + 0.5) * each, w: each, sign: (i === floor((n - 1) / 2) && sign) || names[i], goods, boards });
    } else { // front door with steps and a small roof
      const bays = round(w / 2.9), x = -w / 2 + (floor(bays / 2) + 0.5) * w / bays;
      p.box(m.accent, 1.15, 2.55, 0.08, x, 1.3, -0.12); for (const q of [-0.27, 0.27]) for (const y of [0.75, 1.75]) p.box(m.dark, 0.36, 0.7, 0.02, x + q, y, -0.07);
      p.box(m.trim, 0.2, 2.8, 0.3, x - 0.68, 1.4, -0.02); p.box(m.trim, 0.2, 2.8, 0.3, x + 0.68, 1.4, -0.02); p.box(m.trim, 1.9, 0.24, 1, x, 2.9, 0.35); p.box(m.trim, 1.9, 0.16, 0.9, x, 0.08, 0.4); p.box(m.trim, 1.6, 0.16, 0.5, x, 0.24, 0.2); p.box(m.lamp, 0.3, 0.05, 0.2, x, 2.75, 0.4); p.box(m.steel, 0.05, 0.05, 0.08, x + 0.44, 1.2, -0.05);
    }
    roofTop(p, m, r, { w, d, y: H, tank: r() < 0.45 });
  } else if (kind === 'office' || kind === 'tower') {
    const skin = film.paint(pick(r, ['#7f9fb3', '#6d8c9c', '#8fa9a6', '#7690b4']), { rough: 0.05, metal: 0.92 }), panel = film.paint(pick(r, ['#d7dce0', '#8f999f', '#2c3238', '#b7a98f']), { rough: 0.4, metal: 0.45 });
    const lobby = 5.2, high = 3.7, fins = r() < 0.5, steps = kind === 'tower' ? [[1, 0.55], [0.76, 0.3], [0.5, 0.15]] : [[1, 1]];
    let y = lobby, used = 0;
    const hall = 6, inside = night ? 0.75 : 0.12, stone = film.paint('#cfc9bd', { rough: 0.25, clear: 0.4, glow: inside * 0.35 }), back = film.paint(pick(r, ['#8a5a34', '#c9b79a', '#4d6472']), { rough: 0.5, glow: inside });
    p.box(skin, w - 1.6, lobby, d - 0.8 - hall, 0, lobby / 2, -hall - (d - 0.8 - hall) / 2); p.box(panel, w + 0.1, 0.7, d + 0.1, 0, lobby - 0.35, -d / 2);
    for (const [turn, x, z, len] of [[0, 0, 0, w], [90, w / 2, -d / 2, d], [-90, -w / 2, -d / 2, d], [180, 0, -d, w]]) { p.face(turn, x, z); const n = max(2, round(len / 5.5)); for (let i = 0; i <= n; i++) p.box(panel, 0.6, lobby, 0.6, -len / 2 + 0.3 + (i * (len - 0.6)) / n, lobby / 2, -0.3); if (turn && turn !== 180) p.box(skin, hall, lobby - 0.7, 0.05, (turn > 0 ? 1 : -1) * (len / 2 - 0.8 - hall / 2), (lobby - 0.7) / 2, -0.8); }
    // The entrance hall: glass front with a double door, desk, lamps and plants.
    p.face(); const tall = lobby - 0.7, room = w - 1.7;
    p.box(m.pane, room, tall, 0.03, 0, tall / 2, -0.55); for (let x = -room / 2; x <= room / 2 + 0.01; x += room / (4 * round(w / 5.5))) p.box(m.dark, 0.06, tall, 0.12, x, tall / 2, -0.55); p.box(m.dark, room, 0.08, 0.12, 0, 2.6, -0.55); p.box(m.dark, room, 0.12, 0.14, 0, 0.06, -0.55); for (const x of [-0.12, 0.12]) p.box(m.steel, 0.04, 1.1, 0.07, x, 1.25, -0.46);
    p.box(stone, room, 0.04, hall - 0.6, 0, 0.02, -hall / 2 - 0.3); p.box(film.paint('#f1efe9', { rough: 0.9, glow: inside * 0.6 }), room, 0.05, hall - 0.6, 0, tall - 0.03, -hall / 2 - 0.3); p.box(back, room, tall, 0.06, 0, tall / 2, -hall + 0.05);
    for (let x = -room / 2 + 0.3; x < room / 2; x += 0.42) p.box(m.wood, 0.1, tall, 0.07, x, tall / 2, -hall + 0.13);
    for (let i = 0; i < round(w / 3); i++) p.box(m.lamp, 0.16, 0.04, hall - 2, -room / 2 + (i + 0.5) * room / round(w / 3), tall - 0.07, -hall / 2 - 0.3);
    p.box(m.wood, 4.2, 1.08, 0.8, 0, 0.56, -hall + 1.7); p.box(stone, 4.4, 0.06, 1, 0, 1.13, -hall + 1.7); p.box(m.dark, 0.5, 0.34, 0.04, -0.9, 1.36, -hall + 1.6); p.box(m.dark, 0.5, 0.34, 0.04, 0.9, 1.36, -hall + 1.6);
    const plant = await assets.prop('potted_plant_04'); for (const x of [-1, 1]) for (const z of [-1.5, -hall + 1]) { const q = plant.clone(true); q.scale.multiplyScalar(1.7 / plant.userData.size.y); q.position.set(x * (room / 2 - 0.9), 0.04, z); g.add(q); }
    p.face(); p.box(panel, 5, 0.2, 2.6, 0, 3.2, 0.9); p.box(m.lamp, 3.6, 0.04, 1.4, 0, 3.08, 0.8);
    for (const [k, share] of steps) {
      const W = w * k, D = d * k, n = kind === 'tower' ? max(2, round(floors * share)) : floors, H = n * high, z0 = -(d - D) / 2;
      p.face(); p.box(skin, W - 0.1, H, D - 0.1, 0, y + H / 2, -d / 2);
      for (const [turn, x, z, len] of [[0, 0, z0, W], [90, W / 2, -d / 2, D], [-90, -W / 2, -d / 2, D], [180, 0, z0 - D, W]]) {
        p.face(turn, x, z); const cells = max(3, round(len / 1.6)), cw = len / cells;
        for (let f = 0; f <= n; f++) p.box(panel, len + 0.04, fins ? 0.35 : 0.95, 0.12, 0, y + f * high + (f === n ? 0 : 0.1), 0);
        for (let i = 0; i <= cells; i++) p.box(panel, i % 4 && !fins ? 0.05 : 0.14, H, fins ? 0.42 : 0.16, -len / 2 + i * cw, y + H / 2, fins ? 0.14 : 0.02);
        for (let f = 0; f < n; f++) for (let i = 0; i < cells; i++) if (r() < m.share * 0.8) p.room(m.lit, cw, high - 0.5, -len / 2 + (i + 0.5) * cw, y + f * high + high / 2 + 0.25, -0.03, 8 + floor(r() * 8));
      }
      y += H; used += n;
      p.face(0, 0, z0); roofTop(p, m, r, { w: W, d: D, y, wall: panel });
    }
    p.face(); top = y; p.box(panel, w * steps.at(-1)[0] * 0.5, 3.4, d * steps.at(-1)[0] * 0.5, 0, y + 1.7, -d / 2);
    if (kind === 'tower') { p.put(m.steel, new THREE.CylinderGeometry(0.12, 0.5, 26, 12), 0, y + 16, -d / 2); g.beacon = film.mesh(new THREE.SphereGeometry(0.5, 16, 12), film.paint('#ff2418', { glow: 6 }), [0, y + 29, -d / 2]); g.add(g.beacon); top = y + 29; }
  } else if (kind === 'house') {
    const high = 2.9, H = floors * high, rise = d * 0.36, slope = Math.atan2(rise, d / 2), len = Math.hypot(rise, d / 2) + 0.55, shade = o.roof || pick(r, ['#8a4a36', '#474c55', '#5b4636']), tiles = [0.88, 1, 1.12].map((k) => { const c = new THREE.Color(shade); c.multiplyScalar(k); return film.paint(`#${c.getHexString()}`, { rough: 0.8 }); });
    p.face(0, 0, 0); facade(p, m, r, { w, floors, high, bays: 3, win: [1.3, 1.45], door: { bay: 1 } });
    for (const [turn, x] of [[90, w / 2], [-90, -w / 2]]) { p.face(turn, x, -d / 2); facade(p, m, r, { w: d, floors, high, bays: 2, win: [1.2, 1.4] }); const t = new THREE.Shape([[-d / 2, 0], [d / 2, 0], [0, rise]].map(([a, b]) => new THREE.Vector2(a, b))); p.put(m.wall, new THREE.ExtrudeGeometry(t, { depth: 0.3, bevelEnabled: false }), 0, H, -0.3); p.box(m.trim, 0.9, 0.9, 0.08, 0, H + rise * 0.38, 0.02); p.box(m.glass, 0.7, 0.7, 0.04, 0, H + rise * 0.38, 0.06); }
    p.face(180, 0, -d); p.box(m.wall, w, H, 0.34, 0, H / 2, -0.17); p.face();
    const rows = round(len / 0.32);
    for (const s of [1, -1]) for (let i = 0; i < rows; i++) for (let c = 0; c < round((w + 0.9) / 0.6); c++) { const b = new Box(0.585, 0.045, 0.4); b.rotateX(s * (slope - 0.07)); const q = (i + 0.5) / rows * len, y = H + rise + 0.09 - sin(slope) * q, z = -d / 2 + s * cos(slope) * q; p.put(tiles[floor(r() * 3)], b, -(w + 0.9) / 2 + 0.3 + c * 0.6, y, z); }
    p.box(tiles[0], w + 0.95, 0.16, 0.34, 0, H + rise + 0.12, -d / 2); for (const s of [1, -1]) p.box(m.trim, w + 0.9, 0.16, 0.14, 0, H - sin(slope) * 0.5 + 0.02, -d / 2 + s * (d / 2 + 0.5));
    p.box(m.brick = await assets.surface('red_brick_03'), 0.8, 2.6, 0.8, w * 0.28, H + rise * 0.75, -d * 0.62); p.box(m.trim, 1, 0.14, 1, w * 0.28, H + rise * 0.75 + 1.35, -d * 0.62);
    p.box(m.accent, 1, 2, 0.08, 0, 1.1, -0.1); for (const y of [0.6, 1.5]) for (const x of [-0.23, 0.23]) p.box(m.accent, 0.34, 0.62, 0.05, x, y, -0.05); p.box(m.steel, 0.05, 0.05, 0.1, 0.4, 1.05, -0.02); p.box(m.trim, 1.3, 0.08, 0.2, 0, 2.13, -0.04); p.box(m.pane, 1.06, 0.2, 0.03, 0, 2.24, -0.1); for (const s of [-1, 1]) p.box(m.trim, 0.14, 2.4, 0.24, s * 0.58, 1.2, -0.03);
    p.box(m.trim, 2.6, 0.16, 1.7, 0, 0.08, 0.75); for (const s of [-1, 1]) p.put(m.trim, new THREE.CylinderGeometry(0.08, 0.1, 2.4, 20), s * 1.1, 1.36, 1.4); p.box(m.trim, 2.8, 0.18, 1.9, 0, 2.64, 0.75); p.box(tiles[1], 3, 0.08, 2.05, 0, 2.77, 0.75); p.box(m.lamp, 0.22, 0.05, 0.22, 0, 2.52, 0.8);
    top = H + rise;
  } else if (kind === 'bank') {
    const base = 0.96, H = 8.4, porch = 3.2, bronze = film.paint('#7a5a2c', { rough: 0.35, metal: 0.8 });
    for (let i = 0; i < 6; i++) p.box(m.trim, w + 1.6 - i * 0.2, 0.16, porch + 2.6 - i * 0.42, 0, 0.08 + i * 0.16, (porch + 2.6 - i * 0.42) / 2 - porch - 0.2);
    p.face(0, 0, -porch); facade(p, m, r, { w, floors: 1, high: H, y0: base, bays: 5, win: [1.7, 4.6], sill: 1.5, door: { bay: 2 }, courses: 0.56 });
    p.box(bronze, 2.3, 4.6, 0.14, 0, base + 2.3, -0.02); for (const x of [-0.56, 0.56]) for (let i = 0; i < 4; i++) p.box(m.dark, 0.8, 0.82, 0.03, x, base + 0.68 + i * 1.08, 0.06); p.box(m.trim, 3.1, 0.4, 0.5, 0, base + 4.85, 0.1); for (const x of [-0.12, 0.12]) p.box(m.steel, 0.05, 0.6, 0.08, x, base + 1.9, 0.1);
    for (const [turn, x] of [[90, w / 2], [-90, -w / 2]]) { p.face(turn, x, -d / 2 - porch / 2); facade(p, m, r, { w: d - porch, floors: 1, high: H, y0: base, bays: 4, win: [1.5, 4.4], sill: 1.6, courses: 0.56 }); }
    p.face(180, 0, -d); p.box(m.wall, w, H, 0.34, 0, base + H / 2, -0.17); p.face();
    const tall = H - 1.2, n = 6;
    for (let i = 0; i < n; i++) {
      const x = -w / 2 + 1.3 + (i * (w - 2.6)) / (n - 1), c = new THREE.CylinderGeometry(0.44, 0.54, tall, 120, 1), q = c.attributes.position;
      for (let k = 0; k < q.count; k++) { const a = Math.atan2(q.getZ(k), q.getX(k)), R = Math.hypot(q.getX(k), q.getZ(k)); if (R > 0.1) { const f = 1 - 0.09 * abs(sin(a * 10)); q.setX(k, q.getX(k) * f); q.setZ(k, q.getZ(k) * f); } }
      c.computeVertexNormals(); p.put(m.trim, c, x, base + 0.4 + tall / 2, -0.75);
      p.box(m.trim, 1.35, 0.22, 1.35, x, base + 0.11, -0.75); p.put(m.trim, new THREE.TorusGeometry(0.54, 0.12, 14, 40).rotateX(PI / 2), x, base + 0.32, -0.75); p.put(m.trim, new THREE.CylinderGeometry(0.72, 0.44, 0.34, 40), x, base + tall + 0.42, -0.75); p.box(m.trim, 1.45, 0.24, 1.45, x, base + tall + 0.7, -0.75);
    }
    const y = base + H; p.box(m.wall, w + 0.2, 1.3, d, 0, y + 0.35, -d / 2 + 0.05); p.box(m.trim, w + 1, 0.3, d + 0.6, 0, y + 1.15, -d / 2 + 0.05);
    const peak = 2.7, tri = (W, h2, depth) => new THREE.ExtrudeGeometry(new THREE.Shape([[-W / 2, 0], [W / 2, 0], [0, h2]].map(([a, b]) => new THREE.Vector2(a, b))), { depth, bevelEnabled: false });
    p.put(m.wall, tri(w + 0.4, peak - 0.15, 1), 0, y + 1.3, -1.1); for (const s of [-1, 1]) { const L = Math.hypot(w / 2 + 0.5, peak), b = new Box(L, 0.3, 1.6); b.rotateZ(-s * Math.atan2(peak, w / 2 + 0.5)); p.put(m.trim, b, s * (w / 4 + 0.25), y + 1.3 + peak / 2, -0.55); }
    p.put(m.trim, new THREE.TorusGeometry(0.62, 0.1, 14, 48), 0, y + 2.25, 0); p.put(bronze, new THREE.CylinderGeometry(0.52, 0.52, 0.08, 40).rotateX(PI / 2), 0, y + 2.25, -0.04);
    for (let x = -w / 2; x <= w / 2; x += 0.5) p.box(m.trim, 0.24, 0.2, 0.2, x, y + 0.92, 0.12);
    boards.push([sign || 'BANK', 0, y + 0.32, 0.17, min(w * 0.7, (sign || 'BANK').length * 1.1 + 1), 0.85, '#5d4520']);
    top = y + 1.3 + peak;
  } else {
    const H = o.height || 7, rise = 1.9, half = w / 2 + 0.5, slope = Math.atan2(rise, half), L = Math.hypot(rise, half);
    m.brick = await assets.surface('red_brick_03');
    const doors = max(1, floor(w / 9)), at = (i) => -w / 2 + ((i + 0.5) * w) / doors, frame = film.paint(o.trim || pick(r, ['#e3b12b', '#2c3a47', '#c7502c', '#e8e6df']), { rough: 0.5 }), slat = film.paint('#c3c9cd', { rough: 0.45, metal: 0.45 });
    for (let i = 0; i <= doors; i++) { const a = i ? at(i - 1) + 2.1 : -w / 2, b = i < doors ? at(i) - 2.1 : w / 2; p.box(m.wall, b - a, H, 0.25, (a + b) / 2, H / 2, -0.125); p.box(m.brick, b - a + 0.02, 1.1, 0.34, (a + b) / 2, 0.55, -0.12); }
    p.box(m.wall, w - 0.02, H - 4.1, 0.2, 0, 4.1 + (H - 4.1) / 2, -0.13);
    for (let i = 0; i < doors; i++) { for (let y = 0.06; y < 4.1; y += 0.11) { const b = new THREE.CylinderGeometry(0.062, 0.062, 4.2, 10); b.rotateZ(PI / 2); p.put(slat, b, at(i), y, -0.2); } p.box(m.dark, 4.2, 0.07, 0.12, at(i), 0.035, -0.17); p.box(frame, 4.6, 0.26, 0.36, at(i), 4.2, -0.05); for (const x of [-2.2, 2.2]) { p.box(frame, 0.2, 4.2, 0.36, at(i) + x, 2.1, -0.05); p.put(film.cityBollard ||= film.paint('#e3b12b', { rough: 0.5 }), new THREE.CylinderGeometry(0.09, 0.09, 1, 18), at(i) + x * 1.1, 0.5, 0.55); } p.box(m.iron, 0.08, 0.08, 0.7, at(i), 5.05, 0.3); p.box(m.lamp, 0.42, 0.06, 0.3, at(i), 4.98, 0.6); p.box(m.iron, 0.5, 0.1, 0.38, at(i), 5.06, 0.6); }
    for (let i = 0; i < round(w / 3); i++) p.box(i % 3 ? m.glass : m.curtain, 2.2, 0.9, 0.06, -w / 2 + 1.5 + i * 3, H - 0.9, 0.01);
    for (const [turn, x, z, len] of [[90, w / 2, -d / 2, d], [-90, -w / 2, -d / 2, d], [180, 0, -d, w]]) { p.face(turn, x, z); p.box(m.wall, len, H, 0.25, 0, H / 2, -0.125); p.box(m.brick, len + 0.02, 1.1, 0.34, 0, 0.55, -0.12); }
    p.face(); for (const z of [0, -d + 0.25]) p.put(m.wall, new THREE.ExtrudeGeometry(new THREE.Shape([[-w / 2, 0], [w / 2, 0], [0, rise - 0.05]].map(([a, b]) => new THREE.Vector2(a, b))), { depth: 0.25, bevelEnabled: false }), 0, H, z - 0.25);
    for (const s of [-1, 1]) { const b = new Box(L, 0.12, d + 0.8); b.rotateZ(-s * slope); p.put(m.wall, b, s * half / 2, H + rise / 2 + 0.06, -d / 2); }
    if (sign) boards.push([sign, 0, H + 0.55, 0.06, min(w * 0.5, sign.length * 0.8 + 1), 0.9, '#ffffff', '#1f2a33']);
    top = H + rise;
  }
  p.done(); signs(film, g, boards, night);
  g.size = { width: w, depth: d, height: top };
  return g;
}

function lampPost(film, night) {
  const g = new THREE.Group(), p = new Parts(g), iron = film.paint('#2a2e33', { rough: 0.45, metal: 0.7 }), glow = film.paint(night ? '#ffdca0' : '#e8ecef', { glow: night ? 9 : 0.1, rough: 0.3 });
  p.put(iron, new THREE.CylinderGeometry(0.055, 0.085, 6.4, 18), 0, 3.2, 0); p.put(iron, new THREE.CylinderGeometry(0.13, 0.16, 0.7, 18), 0, 0.35, 0);
  const arm = new THREE.TubeGeometry(new THREE.CatmullRomCurve3([[0, 6.3, 0], [0, 6.75, 0.25], [0, 6.9, 0.9], [0, 6.92, 1.7]].map((v) => new THREE.Vector3(...v))), 24, 0.04, 12); p.put(iron, arm);
  p.box(iron, 0.3, 0.1, 0.75, 0, 6.93, 1.75); p.box(glow, 0.22, 0.02, 0.55, 0, 6.87, 1.78);
  return p.done();
}

// A street along z: road, kerbs, pavements, houses on both sides, lamps, trees and parked cars. Returns the world.
// street.lanes.towards / .away: x of the lane that comes towards +z and of the one that leaves. street.walk: x of the pavements (y = 0.15).
export async function street(film, { night = false, sky = null, length = 120, buildings = ['shops', 'apartments', 'shops', 'office', 'shops', 'apartments'], parked = 8, trees = true, crossing = null, sun = 18, seed = 4, power = null, wet = night ? 0.45 : 0 } = {}) {
  sky ||= night ? 'qwantani_moon_noon_puresky' : 'kloofendal_48d_partly_cloudy_puresky';
  const r = film.random(seed * 31 + 7), w = await outdoors(film, { sky, ground: 'concrete_pavement', turn: await facing(sky, sun), size: 300, haze: night ? 0.006 : 0.0022, power: power ?? (night ? 0.42 : 1) });
  w.name = 'street'; w.ground.position.y = -0.2;
  if (night) Object.assign(w.grade, { tint: [0.9, 0.97, 1.1], bloom: 0.16 });
  const half = 5.6, walk = 4.2, group = new THREE.Group(), p = new Parts(group); w.add(group);
  const tar = await assets.surface('clean_asphalt', { rough: 1 - wet * 0.75, tint: night ? '#8d939c' : '#b4b6ba' }), paving = await assets.surface('concrete_pavement'), kerb = film.paint('#a9a59c', { rough: 0.9 }), white = film.paint(night ? '#bdbab1' : '#e9e7df', { rough: 0.8 }), yellow = film.paint('#e2b12c', { rough: 0.8 }), iron = film.paint('#24272b', { rough: 0.7, metal: 0.5 });
  p.box(tar, half * 2, 0.2, length + 40, 0, -0.1, 0);
  for (const s of [-1, 1]) { p.box(kerb, 0.18, 0.17, length, s * (half + 0.09), 0.065, 0); p.box(paving, walk, 0.15, length, s * (half + 0.18 + walk / 2), 0.075, 0); p.box(white, 0.1, 0.006, length, s * (half - 2.25), 0.003, 0); }
  for (let z = -length / 2 + 2; z < length / 2; z += 7) if (crossing == null || abs(z - crossing) > 4.5) p.box(yellow, 0.12, 0.006, 3.2, 0, 0.003, z);
  if (crossing != null) for (let x = -half + 0.5; x < half; x += 1.02) p.box(white, 0.55, 0.007, 3.2, x, 0.0035, crossing);
  for (let z = -length / 2 + 9; z < length / 2; z += 26) p.put(iron, new THREE.CylinderGeometry(0.36, 0.36, 0.01, 32), 1.5, 0.004, z);
  p.done();
  // Houses shoulder to shoulder, with one across each end so that the street never runs into emptiness.
  let n = 0;
  const jobs = [];
  for (const s of [-1, 1]) for (let z = -length / 2; z < length / 2 - 6;) {
    const kind = buildings[n % buildings.length], width = kind === 'house' ? 10 : kind === 'office' ? 18 : kind === 'bank' ? 20 : 11 + floor(r() * 3) * 2.5, floors = { shops: 3 + floor(r() * 3), apartments: 4 + floor(r() * 3), office: 7 + floor(r() * 4) }[kind];
    jobs.push([{ kind, width, floors, night, seed: seed * 10 + n }, s * (half + 0.18 + walk), z + width / 2, s < 0 ? 90 : -90]); z += width + (kind === 'house' ? 4 : 0); n++;
  }
  for (const s of [-1, 1]) for (const x of [-15, 0, 15]) jobs.push([{ kind: 'apartments', width: 15, floors: 6 + (x ? 0 : 1), night, seed: seed * 10 + 50 + n++ }, x, s * (length / 2 + 12), s < 0 ? 0 : 180]);
  w.houses = [];
  for (const [options, x, z, angle] of jobs) { const b = await building(film, options); b.position.set(x, 0.1, z); b.rotation.y = rad(angle); w.add(b); w.houses.push(b); }
  const post = lampPost(film, night), tree = trees ? await assets.prop('tree_small_02') : null, hydrant = await assets.prop('fire_hydrant', { only: 0 });
  let k = 0;
  for (let z = -length / 2 + 6; z < length / 2 - 4; z += 13) for (const s of [-1, 1]) {
    const odd = (k++ >> 1) % 2 === (s > 0 ? 1 : 0), x = s * (half + 0.75);
    if (odd) { const l = post.clone(); l.position.set(x, 0.15, z); l.rotation.y = s > 0 ? -PI / 2 : PI / 2; w.add(l); if (night && abs(z) < 24) w.lamp({ at: [x - s * 1.75, 6.95, z], to: [x - s * 2.1, 0, z], size: 0.5, color: '#ffc27a', power: 95, angle: 68 }); }
    else if (tree) { const t = tree.clone(true); t.position.set(x + s * 0.2, 0.15, z); t.rotation.y = r() * 6.3; t.scale.multiplyScalar(0.95 + r() * 0.35); w.add(t); }
  }
  hydrant.position.set(half + 0.7, 0.15, 3.5); w.add(hydrant);
  w.parked = [];
  for (let i = 0, spot = 0; i < parked && spot < 60; spot++) {
    const s = spot % 2 ? 1 : -1, z = (floor(spot / 4) + 1) * 6.4 * (spot % 4 < 2 ? 1 : -1) + r() * 0.6;
    if (abs(z) > length / 2 - 6 || r() < 0.3) continue;
    const c = film.car({ kind: pick(r, ['sedan', 'hatch', 'suv', 'sedan', 'hatch', 'van']), color: pick(r, ['#c9ced3', '#20252b', '#7d1f22', '#24466e', '#f0f1ef', '#4a5a4c', '#8b8f94', '#b08a3c']) });
    c.position.set(s * (half - 1.12), 0, z); c.rotation.y = s > 0 ? PI : 0; w.add(c); w.parked.push(c); i++;
  }
  w.lanes = { towards: -1.7, away: 1.7 }; w.walk = [-(half + 2.4), half + 2.4]; w.kerb = half;
  return w;
}

// Facade tiles for buildings that are only seen from far away: 8 windows by 8 floors, 25.6 m square.
function tiles(film, style, night) {
  const S = 1024, n = 8, u = S / n, r = film.random(style * 9 + 5), make = () => { const c = document.createElement('canvas'); c.width = c.height = S; return [c, c.getContext('2d')]; };
  const [a, x] = make(), [b, y] = make(), [c, z] = make();
  const [wall, glass] = [['#c8bba4', '#22313b'], ['#7d4a38', '#1c2830'], ['#9fb2bf', '#1a3442'], ['#d9d6cf', '#2a3a45']][style % 4], band = style % 4 === 2;
  x.fillStyle = wall; x.fillRect(0, 0, S, S); y.fillStyle = '#00e600'; y.fillRect(0, 0, S, S); z.fillStyle = '#000'; z.fillRect(0, 0, S, S);
  for (let i = 0; i < 9000; i++) { x.fillStyle = `rgba(${r() < 0.5 ? '0,0,0' : '255,255,255'},${r() * 0.05})`; x.fillRect(r() * S, r() * S, 1 + r() * 14, 1 + r() * 5); }
  for (let f = 0; f < n; f++) for (let i = 0; i < n; i++) {
    const px = i * u + (band ? 3 : u * 0.2), py = f * u + u * (band ? 0.16 : 0.2), w = band ? u - 6 : u * 0.6, h = u * (band ? 0.62 : 0.56), lit = r() < (night ? 0.42 : 0.03);
    x.fillStyle = 'rgba(0,0,0,.35)'; x.fillRect(px - 4, py - 5, w + 8, h + 6); x.fillStyle = band ? '#dfe5e9' : 'rgba(255,255,255,.55)'; x.fillRect(px - 6, py + h, w + 12, 7);
    const g = x.createLinearGradient(px, py, px + w * 0.4, py + h); g.addColorStop(0, glass); g.addColorStop(1, '#48606e'); x.fillStyle = g; x.fillRect(px, py, w, h);
    x.fillStyle = 'rgba(240,240,235,.75)'; for (const q of band ? [0.33, 0.66] : [0.5]) x.fillRect(px + w * q - 2, py, 4, h);
    y.fillStyle = '#002200'; y.fillRect(px, py, w, h);
    if (lit) { z.fillStyle = pick(r, ['#ffcf7a', '#ffe3ae', '#ffd08a', '#dfeaff', '#ffb85c']); z.fillRect(px, py, w, h); z.fillStyle = 'rgba(60,30,0,.4)'; z.fillRect(px, py + h * (0.45 + r() * 0.3), w, h); z.fillStyle = '#000'; for (const q of band ? [0.33, 0.66] : [0.5]) z.fillRect(px + w * q - 2, py, 4, h); }
  }
  const tex = (canvas, srgb) => { const t = new THREE.CanvasTexture(canvas); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; if (srgb) t.colorSpace = THREE.SRGBColorSpace; return t; };
  const m = new THREE.MeshStandardMaterial({ map: tex(a, true), roughnessMap: tex(b), emissiveMap: tex(c, true), emissive: 0xffffff, emissiveIntensity: night ? 1.7 : 0.6, roughness: 1, metalness: 0 });
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace('#include <uv_vertex>', `
      vec3 far = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz)), q = position * far;
      vec2 at = (abs(normal.x) > abs(normal.z) ? q.zy * vec2(sign(normal.x) * -1.0, 1.0) : q.xy * vec2(sign(normal.z + 0.0001), 1.0)) / 25.6 + floor(fract(instanceMatrix[3].xz * 0.137) * 8.0) / 8.0 + (abs(normal.x) > abs(normal.z) ? 0.375 : 0.0);
      vMapUv = at; vRoughnessMapUv = at; vEmissiveMapUv = at;`);
  };
  m.customProgramCacheKey = () => 'city-tiles';
  return m;
}

// A whole city for views from above, from a roof or across a skyline: towers in the middle, lower houses outside, moving traffic.
// city.top: [x, height, z] of the highest roof. Call city.update(s.t) to let the traffic move.
export async function city(film, { night = false, sky = null, blocks = 9, tall = 1, sun = 48, seed = 6, power = null, haze = null } = {}) {
  sky ||= night ? 'qwantani_moon_noon_puresky' : 'kloofendal_48d_partly_cloudy_puresky';
  const r = film.random(seed * 17 + 3), w = await outdoors(film, { sky, ground: 'clean_asphalt', turn: await facing(sky, sun), size: 2000, tile: 9, haze: haze ?? (night ? 0.0013 : 0.00085), power: power ?? (night ? 0.5 : 1) });
  w.name = 'city'; w.dome.scale.setScalar(6); w.long = 300;
  if (night) Object.assign(w.grade, { tint: [0.92, 0.98, 1.1], bloom: 0.16 });
  const pitch = 64, mid = (blocks - 1) / 2, sets = [[], [], [], []], roofs = [], boxes = [], slabs = [], heights = [];
  for (let i = 0; i < blocks; i++) for (let j = 0; j < blocks; j++) {
    const x = (i - mid) * pitch, z = (j - mid) * pitch, far = Math.hypot(i - mid, j - mid) / mid;
    slabs.push([x, 0.1, z, 48, 0.2, 48]);
    for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const width = 19 + r() * 3, deep = 19 + r() * 3, big = max(0, 1 - far * 1.15), floors = round(4 + r() * 5 + big * (8 + r() ** 1.6 * 46) * tall), h = floors * 3.2, px = x + a * 11.6, pz = z + b * 11.6, style = floors > 22 ? (r() < 0.7 ? 2 : 3) : floor(r() * 4);
      sets[style].push([px, 0.2, pz, width, h, deep]); heights.push([px, h, pz]);
      roofs.push([px, h + 0.45, pz, width + 0.5, 0.9, deep + 0.5]); boxes.push([px + (r() - 0.5) * 6, h + 2.1, pz + (r() - 0.5) * 6, 5 + r() * 4, 2.6, 4 + r() * 4]);
      if (floors > 24) { const k = 0.66, up = round(floors * 0.28) * 3.2; sets[style].push([px, h, pz, width * k, up, deep * k]); roofs.push([px, h + up + 0.4, pz, width * k + 0.4, 0.8, deep * k + 0.4]); boxes.push([px, h + up + 7, pz, 0.5, 13, 0.5]); heights.push([px, h + up, pz]); }
    }
  }
  const ring = 24; for (let i = -ring; i <= ring; i++) for (let j = -ring; j <= ring; j++) if (max(abs(i), abs(j)) > mid + 0.5 && Math.hypot(i, j) < ring + 0.5) {
    const x = (i + (blocks % 2 ? 0 : 0.5)) * pitch, z = (j + (blocks % 2 ? 0 : 0.5)) * pitch;
    for (const a of [-1, 1]) { const h = (3 + floor(r() * r() * 11)) * 3.2, across = 21 + r() * 2, deep = 38 + r() * 9; sets[floor(r() * 4)].push([x + a * 12, 0.2, z, across, h, deep]); roofs.push([x + a * 12, h + 0.45, z, across + 0.5, 0.9, deep + 0.5]); }
  }
  const unit = new Box(1, 1, 1).translate(0, 0.5, 0), centred = new Box(1, 1, 1), M = new THREE.Matrix4(), Q = new THREE.Quaternion(), tint = new THREE.Color();
  const many = (geometry, material, list, vary = 0) => { if (!list.length) return null; const m = new THREE.InstancedMesh(geometry, material, list.length); list.forEach(([x, y, z, a, b, c], i) => { m.setMatrixAt(i, M.compose(new THREE.Vector3(x, y, z), Q, new THREE.Vector3(a, b, c))); if (vary) m.setColorAt(i, tint.setHSL(0.08 + r() * 0.06, vary * r(), 0.72 + r() * 0.28)); }); m.castShadow = m.receiveShadow = true; m.frustumCulled = false; w.add(m); return m; };
  sets.forEach((list, i) => many(unit, tiles(film, i, night), list, 0.35));
  many(centred, film.paint('#6b6e72', { rough: 0.95 }), roofs); many(centred, film.paint('#8b9298', { rough: 0.6, metal: 0.3 }), boxes); many(centred, await assets.surface('concrete_pavement'), slabs);
  const dashes = [], reach = (blocks * pitch) / 2; for (let i = 0; i <= blocks; i++) { const c = (i - mid - 0.5) * pitch; for (let q = -reach; q < reach; q += 9) dashes.push([c, 0.02, q, 0.22, 0.02, 3.4], [q, 0.02, c, 3.4, 0.02, 0.22]); } many(centred, film.paint('#e8e4d6', { rough: 0.8, glow: night ? 0.08 : 0 }), dashes);
  if (night) { const spots = []; for (let i = 0; i <= blocks; i++) for (let q = -reach; q < reach; q += 21) { const c = (i - mid - 0.5) * pitch; spots.push([c + 6.5, 7, q, 0.9, 0.4, 0.9], [q, 7, c + 6.5, 0.9, 0.4, 0.9]); } many(centred, film.paint('#ffc46b', { glow: 7 }), spots); for (const a of [-1, 1]) for (const b of [-1, 1]) w.lamp({ at: [a * pitch, 90, b * pitch], to: [a * pitch, 0, b * pitch], size: 6, color: '#ffb560', power: 1500, angle: 60, shadow: false }); }
  // Traffic: bodies by day, head and tail lamps by night.
  const cars = Array.from({ length: blocks * 44 }, () => ({ line: floor(r() * (blocks + 1)), along: r() < 0.5, way: r() < 0.5 ? 1 : -1, from: r() * reach * 2, speed: 9 + r() * 6 })), group = new THREE.Group(), pair = (h, z) => mergeGeometries([-0.62, 0.62].map((x) => new Box(0.42, h, 0.12).translate(x, 0.72, z)));
  const body = mergeGeometries([new Box(1.84, 0.62, 4.5).translate(0, 0.62, 0), new Box(1.5, 0.08, 1.7).translate(0, 1.46, -0.25)]), cabin = new Box(1.62, 0.55, 2.5).translate(0, 1.18, -0.25);
  const kinds = [[body, film.paint('#ffffff', { rough: 0.3, clear: 1 })], [cabin, film.paint('#10161b', { rough: 0.08, clear: 1 })], [pair(0.2, 2.22), film.paint('#fff4dc', { glow: night ? 16 : 0.4 })], [pair(0.18, -2.24), film.paint('#ff1a0a', { glow: night ? 9 : 0.3 })]];
  const traffic = kinds.map(([g, m]) => { const o = new THREE.InstancedMesh(g, m, cars.length); o.frustumCulled = false; o.castShadow = true; group.add(o); return o; }); w.add(group);
  cars.forEach((_, i) => traffic[0].setColorAt(i, tint.set(pick(r, ['#d9dcdf', '#1c2025', '#8e1c1f', '#254a78', '#f2f2f0', '#6b7075', '#d8a21b', '#b9bec2']))));
  w.update = (t = 0) => { const e = new THREE.Euler(); cars.forEach((c, i) => { const q = ((c.from + t * c.speed) % (reach * 2)) - reach, line = (c.line - mid - 0.5) * pitch + c.way * -2.2 * (c.along ? 1 : -1), a = c.along ? (c.way > 0 ? 0 : PI) : (c.way > 0 ? PI / 2 : -PI / 2), v = q * c.way; M.compose(new THREE.Vector3(c.along ? line : v, 0, c.along ? v : line), Q.setFromEuler(e.set(0, a, 0)), new THREE.Vector3(1, 1, 1)); for (const m of traffic) m.setMatrixAt(i, M); }); Q.identity(); for (const m of traffic) m.instanceMatrix.needsUpdate = true; return w; };
  w.update(0);
  w.top = heights.sort((a, b) => b[1] - a[1])[0]; w.heights = heights; w.pitch = pitch;
  return w;
}
