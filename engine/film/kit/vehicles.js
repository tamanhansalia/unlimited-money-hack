// Cars, vans and trucks: curved panels with real wheel arches, see-through windows with seats behind them,
// lights that switch on and wheels that roll. The nose points to +z and the wheels stand on y = 0.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const { clamp, lerp } = THREE.MathUtils;
const { PI, sin, pow, abs, min, max, sqrt, sign } = Math;
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const bump = (x, middle, width) => Math.exp(-(((x - middle) / width) ** 2));
const part = (x) => clamp(x, 0, 1);

// Lengths in metres. z = 0 is halfway between the axles. belt: height of the shoulder along the length.
// roof: side view of the cabin from the windscreen's foot over both roof corners to the foot of the rear window,
// round: how softly the two corners bend, panes: side windows, pillar: how wide the last pillar gets.
const KINDS = {
  sedan: { long: 4.75, wide: 1.84, high: 1.43, wheel: 0.335, base: 2.82, nose: 0.94, low: 0.18, belt: [[-2.4, 0.95], [-1.9, 0.985], [-0.9, 0.955], [0.5, 0.905], [1.2, 0.865], [1.9, 0.78], [2.36, 0.69]],
    roof: [[1.08, 0], [0.02, -0.035], [-1.0, -0.065], [-1.95, 0]], round: [[0.42, 0.6], [0.6, 0.42]], side: 0.775, top: 0.57, doors: [0.8, -0.3, -1.14], panes: [[0.95, -0.262], [-0.338, -1.52]], pillar: [-0.75, -1.35, 0.17] },
  hatch: { square: 9, long: 4.1, wide: 1.79, high: 1.49, wheel: 0.32, base: 2.6, nose: 0.82, low: 0.18, belt: [[-1.98, 1.0], [-1.5, 1.01], [-0.6, 0.97], [0.5, 0.92], [1.1, 0.885], [1.7, 0.8], [2.13, 0.7]],
    roof: [[1.05, 0], [0.06, -0.035], [-1.46, -0.08], [-1.87, 0]], round: [[0.4, 0.6], [0.4, 0.2]], side: 0.755, top: 0.575, doors: [0.78, -0.28, -1.05], panes: [[0.95, -0.242], [-0.318, -1.02], [-1.09, -1.6]], pillar: [-1.1, -1.6, 0.12] },
  suv: { square: 9, long: 4.7, wide: 1.92, high: 1.71, wheel: 0.375, base: 2.75, nose: 0.92, low: 0.235, clad: true, belt: [[-2.4, 1.1], [-1.9, 1.13], [-0.8, 1.1], [0.5, 1.06], [1.2, 1.03], [1.9, 0.97], [2.3, 0.86]],
    roof: [[1.1, 0], [0.16, -0.035], [-1.95, -0.07], [-2.32, 0]], round: [[0.36, 0.6], [0.3, 0.2]], side: 0.81, top: 0.64, doors: [0.82, -0.28, -1.2], panes: [[0.98, -0.242], [-0.318, -1.16], [-1.235, -1.98]], pillar: [-1.3, -1.9, 0.09] },
  van: { square: 12, long: 5.6, wide: 2.0, high: 2.42, wheel: 0.36, base: 3.4, nose: 0.96, low: 0.22, clad: true, panel: true, belt: [[-2.95, 1.2], [-1, 1.2], [0.9, 1.19], [1.6, 1.13], [2.2, 1.02], [2.66, 0.86]],
    roof: [[2.0, 0], [0.92, -0.04], [-2.74, -0.05], [-2.84, 0]], round: [[0.5, 0.6], [0.16, 0.16]], side: 0.93, top: 0.84, doors: [1.6, 0.62, -1.0], panes: [[1.75, 0.68]], pillar: [-9, -10, 0.06] },
};
KINDS.taxi = { ...KINDS.sedan, sign: 'TAXI', color: '#f7b500' };
KINDS.police = { ...KINDS.sedan, siren: true, color: '#f4f6f8', second: '#14171c' };

// Smooth curve through [x, y] pairs without overshooting.
function curve(list) {
  const n = list.length, d = [], m = [];
  for (let i = 0; i < n - 1; i++) d.push((list[i + 1][1] - list[i][1]) / (list[i + 1][0] - list[i][0]));
  for (let i = 0; i < n; i++) m.push(i === 0 ? d[0] : i === n - 1 ? d[n - 2] : d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2);
  return (x) => {
    if (x <= list[0][0]) return list[0][1];
    if (x >= list[n - 1][0]) return list[n - 1][1];
    let i = 0; while (x > list[i + 1][0]) i++;
    const [x0, y0] = list[i], [x1, y1] = list[i + 1], h = x1 - x0, t = (x - x0) / h, t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * y0 + (t3 - 2 * t2 + t) * h * m[i] + (-2 * t3 + 3 * t2) * y1 + (t3 - t2) * h * m[i + 1];
  };
}

// The outline seen from above, measured in metres from the middle of the nose along one side to the middle of the tail.
function plan({ long, wide, front, back, square = 5.6 }) {
  const middle = (front + back) / 2, half = long / 2, steps = 900, table = [];
  const at = (z) => { const u = (z - middle) / half, n = u > 0 ? 4.2 : square; return (wide / 2) * pow(max(0, 1 - pow(abs(u), n)), 1 / n); };
  let length = 0, last = null;
  for (let i = 0; i <= steps; i++) {
    // Finer steps where the outline turns the corners.
    const z = middle + half * Math.cos((i / steps) * PI), p = [at(z), z];
    if (last) length += Math.hypot(p[0] - last[0], p[1] - last[1]);
    table.push([length, ...p]); last = p;
  }
  const find = (key, value, down) => { let a = 0, b = steps; while (b - a > 1) { const c = (a + b) >> 1; if (down ? table[c][key] > value : table[c][key] < value) a = c; else b = c; } return [a, b]; };
  return {
    length,
    at(m) {
      const [a, b] = find(0, clamp(m, 0, length)), A = table[a], B = table[b], k = (clamp(m, 0, length) - A[0]) / (B[0] - A[0] || 1);
      const p = table[max(0, a - 3)], q = table[min(steps, b + 3)], dx = q[1] - p[1], dz = q[2] - p[2], l = Math.hypot(dx, dz) || 1;
      return { x: lerp(A[1], B[1], k), z: lerp(A[2], B[2], k), nx: a < 3 || b > steps - 3 ? max(0, -dz / l) * (a < 3 ? m / 0.05 : (length - m) / 0.05) : -dz / l, nz: dx / l };
    },
    from(z) { const [a, b] = find(2, z, true), k = (z - table[a][2]) / (table[b][2] - table[a][2] || 1); return lerp(table[a][0], table[b][0], k); },
  };
}

// The side view of the cabin: a line with two rounded corners. at(t) walks along it, y(z) gives its height.
function arch(points, round) {
  const line = [points[0]];
  for (let i = 1; i < points.length - 1; i++) {
    const [a, c, b] = [points[i - 1], points[i], points[i + 1]].map(([z, y]) => new THREE.Vector2(z, y));
    a.sub(c).setLength(round[i - 1][0]).add(c); b.sub(c).setLength(round[i - 1][1]).add(c);
    for (let k = 0; k <= 20; k++) { const t = k / 20, u = 1 - t; line.push([u * u * a.x + 2 * u * t * c.x + t * t * b.x, u * u * a.y + 2 * u * t * c.y + t * t * b.y]); }
  }
  line.push(points.at(-1));
  const far = [0]; for (let i = 1; i < line.length; i++) far.push(far[i - 1] + Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]));
  const mix = (i, k) => [lerp(line[i][0], line[i + 1][0], k), lerp(line[i][1], line[i + 1][1], k)], last = line.length - 2;
  const at = (t) => { const d = clamp(t, 0, 1) * far.at(-1); let i = 0; while (i < last && d > far[i + 1]) i++; return mix(i, part((d - far[i]) / (far[i + 1] - far[i] || 1))); };
  const y = (z) => { let i = 0; while (i < last && z < line[i + 1][0]) i++; return mix(i, part((line[i][0] - z) / (line[i][0] - line[i + 1][0] || 1)))[1]; };
  const find = (test, from = 0, to = 1) => { for (let i = 0; i <= 1000; i++) { const t = lerp(from, to, i / 1000); if (test(...at(t))) return t; } return to; };
  return { at, y, find, rise: (z) => min(3, sqrt(1 + ((y(z + 0.012) - y(z - 0.012)) / 0.024) ** 2)) };
}

// Joins the parts of a group that share a material, so a street full of cars stays quick to draw.
function join(group, soft = []) {
  group.updateMatrixWorld(true);
  const inverse = group.matrixWorld.clone().invert(), sets = new Map(), gone = [], bends = new Set(soft), joined = [];
  group.traverse((o) => {
    if (!o.isMesh || o.material.map) return;
    let g = o.geometry.clone().applyMatrix4(new THREE.Matrix4().multiplyMatrices(inverse, o.matrixWorld));
    const bend = bends.has(o);
    if (!bend && g.index) g = g.toNonIndexed();
    for (const name of Object.keys(g.attributes)) if (name !== 'position' && name !== 'normal') g.deleteAttribute(name);
    const key = `${o.material.uuid}${bend}`;
    if (!sets.has(key)) sets.set(key, { material: o.material, bend, list: [] });
    sets.get(key).list.push(g); gone.push(o);
  });
  gone.forEach((o) => o.removeFromParent());
  for (const { material, bend, list } of sets.values()) {
    const m = new THREE.Mesh(mergeGeometries(list), material);
    m.castShadow = m.receiveShadow = !material.transparent;
    group.add(m); if (bend) joined.push(m);
  }
  return joined;
}

// A surface from a function of two numbers. Normals come from the function itself, so reflections stay smooth, and point away from the car.
function sheet(fn, us, vs, material, soft) {
  const position = [], normal = [], index = [], n = vs.length, e = 0.005, turned = (us.at(-1) < us[0]) !== (vs.at(-1) < vs[0]);
  const slope = (at, p, q) => { const d = p.map((x, i) => x - at[i]), c = q.map((x, i) => at[i] - x), l = (w) => Math.hypot(...w); return l(d) < 1e-7 || (l(c) > 1e-7 && l(c) * 3 < l(d)) ? c : l(c) < 1e-7 || l(d) * 3 < l(c) ? d : d.map((x, i) => x + c[i]); };
  let out = 0;
  for (const u of us) for (const v of vs) {
    const p = fn(u, v), a = slope(p, fn(u + e, v), fn(u - e, v)), b = slope(p, fn(u, v + e), fn(u, v - e));
    const x = a[1] * b[2] - a[2] * b[1], y = a[2] * b[0] - a[0] * b[2], z = a[0] * b[1] - a[1] * b[0], l = Math.hypot(x, y, z) || 1;
    position.push(...p); normal.push(x / l, y / l, z / l);
    out += (x * p[0] + y * (p[1] - 0.6) + z * p[2] * 0.3) / l;
  }
  const flip = out < 0;
  if (flip) for (let i = 0; i < normal.length; i++) normal[i] *= -1;
  for (let i = 0; i < us.length - 1; i++) for (let j = 0; j < n - 1; j++) { const a = i * n + j, b = a + n; index.push(...(flip !== turned ? [a, a + 1, b, b, a + 1, b + 1] : [a, b, a + 1, b, b + 1, a + 1])); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3)); g.setIndex(index);
  const m = new THREE.Mesh(g, material); m.castShadow = m.receiveShadow = true;
  if (soft) soft.push(m);
  return m;
}
const steps = (a, b, n) => Array.from({ length: n + 1 }, (_, i) => a + ((b - a) * i) / n);

function wheel(film, r, look) {
  const g = new THREE.Group(), w = r * 0.62, rim = r * 0.7;
  const tyre = [[rim, -w / 2 + 0.012], [rim + 0.012, -w / 2], [r * 0.9, -w / 2 - 0.004], [r - 0.012, -w / 2 + 0.014], [r, -w / 2 + 0.04]];
  for (const x of [-0.24, 0, 0.24]) tyre.push([r, x * w - 0.007], [r - 0.008, x * w - 0.005], [r - 0.008, x * w + 0.005], [r, x * w + 0.007]);
  tyre.push([r, w / 2 - 0.04], [r - 0.012, w / 2 - 0.014], [r * 0.9, w / 2 + 0.004], [rim + 0.012, w / 2], [rim, w / 2 - 0.012]);
  const lathe = (list, material, n = 64) => { const m = film.mesh(new THREE.LatheGeometry(list.map(([x, y]) => new THREE.Vector2(x, y)), n), material); m.rotation.z = -PI / 2; g.add(m); return m; };
  lathe(tyre, film.paint('#141416', { rough: 0.88 })).material.side = THREE.DoubleSide;
  const metal = film.paint(look === 'steel' ? '#a9afb5' : '#c3c9cf', { rough: 0.28, metal: 0.95 }), dark = film.paint('#17191c', { rough: 0.6, metal: 0.4 });
  lathe([[rim + 0.004, -w / 2 + 0.01], [rim - 0.01, -w * 0.3], [rim - 0.02, w * 0.3], [rim - 0.012, w / 2 - 0.02], [rim + 0.004, w / 2 - 0.004], [rim + 0.012, w / 2 - 0.002]], metal).material.side = THREE.DoubleSide;
  lathe([[0, w * 0.02], [rim * 0.92, w * 0.02]], dark);
  lathe([[0.03, w * 0.1], [rim * 0.74, w * 0.1], [rim * 0.74, w * 0.16], [0.03, w * 0.16]], film.paint('#7f868c', { rough: 0.35, metal: 1 }));
  for (let i = 0; i < 10; i++) {
    const a = ((i >> 1) / 5) * PI * 2 + (i % 2 ? 0.17 : -0.17), spoke = film.slab(0.026, rim - 0.03, 0.03, 0.008, metal), arm = new THREE.Group();
    spoke.position.set(0, (rim - 0.03) / 2 + 0.015, 0); spoke.rotation.x = 0.1; arm.add(spoke); arm.rotation.z = a; arm.position.z = w * 0.33;
    const turn = new THREE.Group(); turn.add(arm); turn.rotation.y = PI / 2; g.add(turn);
  }
  const hub = lathe([[0, w * 0.4], [0.03, w * 0.395], [0.042, w * 0.36], [0.05, w * 0.26]], metal, 32); hub.material = metal;
  return g;
}

export class Vehicle extends THREE.Group {
  constructor(film, { kind = 'sedan', color = null, windows = 0.45 } = {}) {
    super();
    const spec = KINDS[kind];
    if (!spec) throw new Error(`There is no vehicle called "${kind}". Vehicles: ${[...Object.keys(KINDS), 'truck'].join(', ')}`);
    this.name = kind;
    this.film = film;
    const S = this.spec = { ...spec, front: spec.base / 2 + spec.nose };
    S.back = S.front - S.long;
    const paint = film.paint(color || spec.color || '#c3202b', { rough: 0.3, metal: 0.25, clear: 1 });
    paint.clearcoatRoughness = 0.07;
    const second = spec.second ? film.paint(spec.second, { rough: 0.3, metal: 0.25, clear: 1 }) : paint;
    const black = film.paint('#101214', { rough: 0.55 }), dark = film.paint('#17191d', { rough: 0.8 }), chrome = film.paint('#cfd5da', { rough: 0.16, metal: 1 });
    const glass = film.paint('#0b1216', { rough: 0.09, clear: 1, clearcoatRoughness: 0.07, opacity: clamp(1 - windows, 0.12, 1), depthWrite: false }); glass.side = THREE.DoubleSide;
    for (const m of [paint, second, black, dark, chrome]) { m.side = THREE.DoubleSide; m.shadowSide = THREE.BackSide; }
    this.paint = paint; this.glass = glass;
    this.soft = []; // everything a crash can crumple
    this.wheels = []; this.pivots = [];
    this.body = new THREE.Group(); this.add(this.body);

    const out = plan(S), belt = curve(S.belt), R = S.wheel, Ra = R + (S.clad ? 0.07 : 0.05), axles = [S.base / 2, -S.base / 2];
    // Lower edge of the skin: the sill, or the wheel arch above it.
    const sill = (o) => {
      const ends = max(0, (abs(o.z - (S.front + S.back) / 2) / (S.long / 2) - 0.8) / 0.2);
      let low = S.low + 0.05 * ends * ends;
      if (o.x > S.wide * 0.32) for (const a of axles) { const d = abs(o.z - a); if (d < Ra) low = max(low, R + sqrt(Ra * Ra - d * d)); }
      return low;
    };
    // A point on the skin: m metres round the outline from the middle of the nose (negative: the other side), h 0 at the sill to 1 at the shoulder.
    const skin = this.skin = (m, h, off = 0) => {
      const o = out.at(abs(m)), top = belt(o.z), y = lerp(sill(o), top, h), g = part((y - S.low) / (top - S.low));
      const f = o.nz > 0 ? o.nz * o.nz : 0, r = o.nz < 0 ? o.nz * o.nz : 0;
      let inset = 0.06 * pow(part(1 - g / 0.28), 2) + 0.055 * pow(part((g - 0.8) / 0.2), 2.4) - 0.011 * bump(g, 0.75, 0.045) + 0.014 * bump(g, 0.42, 0.17);
      inset += f * (0.115 * pow(part((g - 0.42) / 0.58), 1.6) + 0.03 * part(1 - g / 0.3)) + r * (0.075 * pow(part((g - 0.5) / 0.5), 1.4) + 0.03 * part(1 - g / 0.3));
      if (o.x > S.wide * 0.32) for (const a of axles) inset -= 0.02 * bump(Math.hypot(o.z - a, y - R) - Ra, 0.02, 0.055) * (1 - max(f, r));
      const k = off - inset;
      return [(m < 0 ? -1 : 1) * max(0, o.x + o.nx * k), y, o.z + o.nz * k];
    };
    // Columns are close together where the outline bends and exactly on the arch edges.
    const marks = new Set();
    for (let m = 0; m < out.length; m += m < 1.15 || m > out.length - 1.15 ? 0.035 : 0.06) marks.add(m);
    for (const a of axles) for (const d of [-1.0001, -0.9999, -0.985, -0.95, -0.9, -0.8, 0.8, 0.9, 0.95, 0.985, 0.9999, 1.0001]) marks.add(out.from(a + Ra * d));
    for (const i of [0, 3]) marks.add(out.from(S.roof[i][0]));
    marks.add(out.length);
    const half = [...marks].sort((a, b) => a - b), columns = [...half.slice(1).reverse().map((m) => -m), ...half];
    const rows = [0, 0.03, 0.08, 0.15, 0.22, 0.3, 0.4, 0.5, 0.6, 0.67, 0.71, 0.75, 0.79, 0.84, 0.88, 0.92, 0.96, 1];
    this.body.add(sheet(skin, columns, rows, paint, this.soft));
    if (spec.second) { // two-tone doors
      const a = out.from(S.doors[0]), b = out.from(S.doors[2]);
      for (const s of [-1, 1]) this.body.add(sheet((m, h) => skin(s * m, h, 0.002), steps(a, b, 40), rows, second, this.soft));
    }
    // Bonnet and boot: rounded at their front and back edge, flatter in the middle.
    const [[zf], [zr], [zs], [zb]] = S.roof;
    const swell = (z) => (z > 0 ? 0.075 * pow(part((S.front - z) / 0.55), 0.55) : 0.05 * pow(part((z - S.back) / 0.4), 0.55));
    const lid = (list, material = paint, b0 = -1, b1 = 1, off = 0, n = 24) => { const m = sheet((c, b) => { const [x, y, z] = skin(c, 1); return [x * b, y + swell(z) * (1 - pow(abs(b), 2.6)) + off, z]; }, list, steps(b0, b1, n), material, this.soft); this.body.add(m); return m; };
    const cowl = out.from(zf), rear = out.from(zb), between = (z0, z1, n = 30) => steps(out.from(z0), out.from(z1), n);
    lid(half.filter((m) => m <= cowl + 1e-6)); if (rear < out.length - 0.02) lid(half.filter((m) => m >= rear - 1e-6));
    for (const s of [-1, 1]) {
      lid(between(S.front - 0.13, zf + 0.02), black, s * 0.892, s * 0.9, 0.0015, 1);
      if (!S.panel && zb - S.back > 0.4) lid(between(zb - 0.03, S.back + 0.05), black, s * 0.862, s * 0.87, 0.0015, 1);
      this.body.add(sheet((m, b) => { const [x, y, z] = skin(s * m, 1); return [lerp(x, s * (S.side - 0.02), b), y + 0.014 * b, z]; }, half.filter((m) => m >= cowl - 1e-6 && m <= rear + 1e-6), [0, 0.3, 0.6, 1], paint));
    }
    this.body.add(sheet((m, b) => { const o = out.at(m); return [max(0, o.x - o.nx * 0.1) * b, S.low + 0.06, o.z - o.nz * 0.1]; }, half, [-1, 0, 1], dark));

    // ---- cabin: one surface over the top and one on each side, joined along the rounded side view ----
    const foot = (z) => belt(z) + 0.012, top = S.high - 0.05;
    const rail = arch(S.roof.map(([z, y], i) => [z, i % 3 ? S.high + y : foot(z)]), S.round);
    const room = curve(steps(S.back + 0.02, S.front - 0.3, 60).map((z) => [z, min(S.side, skin(out.from(z), 1)[0] - 0.02)])); // never wider than the body below it
    const wide = (y, z) => { const h = part((y - foot(z)) / (top - foot(z))), w = room(z); return lerp(w, min(S.top, w), pow(h, 1.15)) + 0.022 * sin(PI * h); };
    const over = (t, b, off = 0) => { const [z, y] = rail.at(t), h = part((y - foot(z)) / (top - foot(z))); return [b * wide(y, z), y + lerp(0.015, 0.05, h) * (1 - pow(abs(b), 2.6)) + off, z + (z > (zr + zs) / 2 ? 0.11 : -0.07) * (1 - h) * (1 - b * b)]; };
    const add = (fn, u, v, material, nu = 10, nv = 8) => { const m = sheet(fn, steps(...u, nu), steps(...v, nv), material); this.body.add(m); return m; };
    const edge = (z) => lerp(0.05, S.pillar[2], THREE.MathUtils.smoothstep(-z, -S.pillar[0], -S.pillar[1]));
    const head = (z) => rail.y(z) - edge(z) * rail.rise(z), lip = (z) => foot(z) + 0.035, panes = S.panes.map((p) => [...p]);
    while (head(panes[0][0]) < lip(panes[0][0]) + 0.012) panes[0][0] -= 0.01;
    while (head(panes.at(-1)[1]) < lip(panes.at(-1)[1]) + 0.012) panes.at(-1)[1] += 0.01;
    const za = panes[0][0], ze = panes.at(-1)[1];
    for (const s of [-1, 1]) {
      const strip = (z0, z1, lo, hi, material, off = 0, n = 24, k = 5) => {
        const a = rail.find((z) => z <= z0), b = rail.find((z) => z <= z1), list = steps(a, b, n).map((t) => rail.at(t)[0]); list[0] = z0; list[n] = z1; // close together where the roof bends
        this.body.add(sheet((z, v) => { const y = lerp(lo(z), hi(z), v); return [s * (wide(y, z) + off), y, z]; }, list, steps(0, 1, k), material));
      };
      strip(zf, za, foot, rail.y, paint); strip(za, ze, (z) => max(head(z), lip(z)), rail.y, paint, 0, 80, 4); strip(ze, zb, foot, rail.y, paint, 0, 40, 8);
      strip(za, ze, foot, lip, black, 0.002, 40, 1); strip(za, ze, (z) => foot(z) - 0.002, (z) => foot(z) + 0.009, chrome, 0.006, 40, 1);
      strip(za, ze, (z) => max(lip(z), head(z) - 0.014), (z) => head(z) + 0.003, black, 0.003, 80, 1);
      panes.forEach(([a, b], i) => { strip(a, b, (z) => lip(z) - 0.01, (z) => head(z) + 0.012, glass, -0.006, 40); if (i) strip(panes[i - 1][1], a, lip, head, black, 0.003, 2, 6); });
      add((t, b) => over(t, b, 0.002), [rail.find((z, y) => y > S.high - 0.09), rail.find((z, y) => y > S.high - 0.11, 1, 0)], [s * 0.955, s * 0.968], black, 40, 1);
    }
    const t0 = 0.008, t1 = rail.find((z, y) => y > S.high - 0.1), t2 = rail.find((z, y) => y > S.high - 0.125, 1, 0), t3 = rail.find((z, y) => y > foot(z) + 0.06, 1, 0), g0 = 0.925, g1 = 0.88;
    add(over, [t0, t1], [-g0, g0], glass, 24, 20); add(over, [t1, t2], [-1, 1], paint, 40, 24); add(over, [t3, 1], [-1, 1], paint, 4, 20);
    for (const s of [-1, 1]) {
      add(over, [0, t1], [s * g0, s], paint, 24, 3); add((t, b) => over(t, b, 0.002), [t0, t1], [s * (g0 - 0.045), s * g0], black, 24, 1);
      if (!S.panel) { add(over, [t2, t3], [s * g1, s], paint, 24, 5); add((t, b) => over(t, b, 0.002), [t2, t3], [s * (g1 - 0.04), s * g1], black, 24, 1); }
    }
    add((t, b) => over(t, b, 0.002), [t1 - 0.012, t1], [-g0, g0], black, 1, 20); add((t, b) => over(t, b, 0.003), [t0, t0 + 0.014], [-g0, g0], black, 1, 20);
    if (!S.panel) add(over, [t2, t3], [-g1, g1], glass, 20, 16);
    else {
      add(over, [t2, t3], [-1, 1], paint, 24, 20);
      const shade = film.paint('#0b1216', { rough: 0.05, clear: 1 }), a = rail.find((z, y) => y > S.high - 0.3, 1, 0), b = rail.find((z, y) => y > S.high - 0.85, 1, 0);
      for (const s of [-1, 1]) add((t, q) => { const v = over(t, q); return [v[0], v[1], v[2] - 0.006]; }, [a, b], [s * 0.08, s * 0.84], shade, 8, 8);
      const gap = add((t, q) => { const v = over(t, q); return [v[0], v[1], v[2] - 0.004]; }, [t2, 1], [-0.006, 0.006], black, 12, 1); gap.material = black;
    }
    const fin = film.mesh(new THREE.SphereGeometry(1, 24, 16), black); fin.scale.set(0.014, 0.034, 0.07); fin.position.set(...over(rail.find((z) => z < zs + 0.2), 0, 0.012)); if (!S.panel) this.body.add(fin);

    // ---- inside ----
    const floor = S.low + 0.1, hip = this.hip = S.panel ? 0.95 : S.high * 0.36, trim = film.paint('#24272c', { rough: 0.85 }), cloth = film.paint('#3a3f47', { rough: 0.95 });
    const put = (m, x, y, z, rx = 0) => { m.position.set(x, y, z); m.rotation.x = rx; this.body.add(m); return m; };
    const front = this.rowZ = S.doors[1] + (S.panel ? 0.2 : 0.1), stern = S.panel ? front - 0.45 : max(zb, S.back + 0.25), dash = belt(zf);
    for (const s of [-1, 1]) add((z, v) => [s * (room(z) - 0.05), lerp(floor, foot(z), v), z], [stern, zf - 0.03], [0, 1], trim, 30, 2).material.side = THREE.DoubleSide;
    const broad = 2 * (min(room(zf - 0.02), room(zf - 0.45)) - 0.07);
    put(film.slab(broad, dash - floor, 0.05, 0.01, trim), 0, (dash + floor) / 2 - 0.02, zf - 0.06);
    put(film.slab(broad, 0.17, 0.46, 0.06, trim), 0, dash - 0.07, zf - 0.26);
    put(film.slab(S.side * 2 - 0.12, S.panel ? S.high - 0.3 - floor : belt(stern) - floor - 0.02, 0.04, 0.01, trim), 0, ((S.panel ? S.high - 0.3 : belt(stern) - 0.02) + floor) / 2, stern);
    const seat = (x, z, w = 0.5) => { put(film.slab(w, 0.17, 0.5, 0.06, cloth), x, hip - 0.1, z + 0.12); put(film.slab(w * 0.96, 0.62, 0.13, 0.06, cloth), x, hip + 0.2, z - 0.2, -0.2); for (const q of w > 1 ? [-0.36, 0.36] : [0]) put(film.slab(0.26, 0.17, 0.09, 0.04, cloth), x + q, hip + 0.58, z - 0.29, -0.15); };
    seat(0.37, front); seat(-0.37, front);
    if (!S.panel) seat(0, front - 0.84, 1.26);
    const ring = put(new THREE.Group(), 0.37, dash + 0.02, min(front + 0.44, zf - 0.42), -0.42);
    ring.add(film.mesh(new THREE.TorusGeometry(0.18, 0.014, 12, 48), black), film.slab(0.34, 0.035, 0.02, 0.01, black), film.mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.03, 24).rotateX(PI / 2), black));

    // ---- wheels in their arches ----
    const track = S.wide / 2 - 0.03 - R * 0.31, leg = R - S.low;
    const onto = (s, z, y, off = 0) => { const m = out.from(z), o = out.at(m), low = sill(o); return skin(s * m, part((y - low) / (belt(o.z) - low)), off); };
    axles.forEach((z, i) => { for (const s of [1, -1]) {
      const pivot = new THREE.Group(), w = wheel(film, R, S.panel ? 'steel' : 'alloy');
      join(w); pivot.position.set(s * track, R, z); if (s < 0) w.scale.x = -1;
      pivot.add(w); this.add(pivot); this.wheels.push(w); if (!i) this.pivots.push(pivot);
      // Up one side of the opening, over the wheel and down again.
      const path = (q, r) => { const l = 2 * leg + PI * r, d = q * l; if (d <= leg) return [z + r, S.low + d]; if (d >= l - leg) return [z - r, S.low + l - d]; const a = (d - leg) / r; return [z + r * Math.cos(a), R + r * sin(a)]; };
      const well = s * (S.wide / 2 - 0.4);
      add((q, v) => { const e = path(q, Ra + 0.002), [x, y] = onto(s, ...e); return [lerp(x, well, v), y, e[0]]; }, [0, 1], [0, 1], black, 60, 2);
      add((q, v) => { const e = path(q, Ra + 0.002); return [well, lerp(R, e[1], v), lerp(z, e[0], v)]; }, [0, 1], [0, 1], black, 40, 1);
      add((q, v) => onto(s, ...path(q, Ra + 0.002 + v * (S.clad ? 0.06 : 0.012)), S.clad ? 0.012 : 0.005), [0, 1], [0, 1], S.clad ? black : paint, 70, 2);
    } });

    // ---- lights, grille, gaps, handles, mirrors ----
    const L = out.length, onSkin = (m0, m1, h0, h1, material, off = 0.006, nu = 14, nv = 6, sides = [1, -1]) => { for (const s of sides) this.body.add(sheet((m, h) => skin(s * m, h, off), steps(m0, m1, nu), steps(h0, h1, nv), material, this.soft)); };
    const across = (reach, h0, h1, material, off, tail = false) => this.body.add(sheet((m, h) => skin(tail ? (m < 0 ? -1 : 1) * (L - abs(m)) : m, h, off), steps(-reach, reach, 28), steps(h0, h1, 6), material, this.soft));
    const H = S.wide / 2, lamp = (color, glow, emissive = color) => { const m = film.paint(color, { glow, rough: 0.12, clear: 1, emissive }); m.side = THREE.DoubleSide; return m; };
    this.lamps = { head: lamp('#eef4ff', 0.5), tail: lamp('#8e0a0e', 0.5, '#ff1408'), left: lamp('#e07a10', 0.12, '#ff8a10'), right: lamp('#e07a10', 0.12, '#ff8a10') };
    const lens = film.paint('#0c0e11', { rough: 0.08, clear: 1 }), red = film.paint('#4d0509', { rough: 0.1, clear: 1 }), plate = film.paint('#eceee8', { rough: 0.5 });
    lens.side = red.side = plate.side = THREE.DoubleSide;
    across(H * 0.55, 0.51, 0.745, black, 0.005);
    for (let i = 0; i < 6; i++) { const h = lerp(0.53, 0.725, i / 5); across(H * 0.54, h - 0.005, h + 0.005, chrome, 0.012); }
    across(H * 0.82, 0.09, 0.27, black, 0.004); across(0.26, 0.31, 0.45, plate, 0.014); across(H * 0.86, 0.968, 0.976, black, 0.001);
    onSkin(H * 0.55, H * 1.18, 0.6, 0.79, lens, 0.005); onSkin(H * 0.58, H * 1.03, 0.752, 0.773, this.lamps.head, 0.008);
    for (const m of [0.66, 0.79, 0.92]) onSkin(H * (m - 0.047), H * (m + 0.047), 0.64, 0.72, this.lamps.head, 0.008, 4, 4);
    [['left', 1], ['right', -1]].forEach(([n, s]) => { onSkin(H * 1.05, H * 1.15, 0.65, 0.773, this.lamps[n], 0.008, 5, 3, [s]); onSkin(L - H * 1.1, L - H * 0.88, S.panel ? 0.42 : 0.735, S.panel ? 0.5 : 0.765, this.lamps[n], 0.009, 6, 3, [s]); });
    if (S.panel) { onSkin(L - H * 1.12, L - H * 0.86, 0.4, 0.98, red, 0.006); onSkin(L - H * 1.1, L - H * 0.88, 0.7, 0.96, this.lamps.tail, 0.009); }
    else { onSkin(L - H * 1.15, L - H * 0.48, 0.715, 0.88, red, 0.006); for (const h of [0.785, 0.845]) onSkin(L - H * 1.12, L - H * 0.5, h - 0.011, h + 0.011, this.lamps.tail, 0.009); across(H * 0.48, 0.835, 0.85, chrome, 0.008, true); }
    across(0.27, S.panel ? 0.24 : 0.48, S.panel ? 0.33 : 0.61, plate, 0.012, true); across(H * 0.85, 0.02, 0.2, black, 0.004, true);
    const seam = (z) => { const m = out.from(z); onSkin(m - 0.0035, m + 0.0035, 0.06, 1, black, 0.0015, 1, 24); };
    S.doors.forEach((z, i) => { if (!(S.panel && i === 2)) seam(z); });
    onSkin(out.from(S.doors[0]), out.from(S.doors[S.panel ? 1 : 2]), 0.075, 0.082, black, 0.0015, 24, 1);
    if (S.clad) onSkin(out.from(axles[0] - Ra - 0.02), out.from(axles[1] + Ra + 0.02), 0, 0.13, black, 0.008, 24, 3);
    for (const s of [-1, 1]) {
      for (const z of S.panel ? [S.doors[1] + 0.12] : [S.doors[1] + 0.14, S.doors[2] + 0.2]) { const h = film.slab(0.03, 0.026, 0.18, 0.012, chrome); h.position.set(...skin(s * out.from(z), 0.83, 0.012)); this.body.add(h); }
      const tall = S.panel ? 0.3 : 0.135, z = zf - (S.panel ? 0.3 : 0.4), y = foot(z) + (S.panel ? 0.22 : 0.095), x = s * (S.side + 0.135);
      const mirror = film.slab(0.21, tall, 0.1, 0.05, paint, 0.03), glassy = film.slab(0.17, tall - 0.035, 0.006, 0.035, film.paint('#aebcc6', { rough: 0.02, metal: 1 })), arm = film.slab(0.14, 0.025, 0.05, 0.01, black);
      mirror.position.set(x, y, z); mirror.rotation.y = s * 0.12; glassy.position.z = -0.05; mirror.add(glassy); arm.position.set(s * (S.side + 0.03), y - tall / 2 + 0.012, z + 0.01); this.body.add(mirror, arm);
      const wiper = film.slab(0.012, 0.01, 0.52, 0.004, black), p = V(...over(0.025, s * 0.18 + 0.3, 0.012)), q = V(...over(0.05, s * 0.18 - 0.42, 0.012)); wiper.position.copy(p).lerp(q, 0.5); wiper.lookAt(q); this.body.add(wiper);
    }
    const cap = out.from(-S.base / 2 - Ra * 0.5); this.filler = V(...skin(-cap, 0.86, 0.004));
    for (const m of [cap - 0.075, cap + 0.071]) onSkin(m, m + 0.004, 0.76, 0.96, black, 0.0015, 1, 8, [-1]); for (const h of [0.76, 0.955]) onSkin(cap - 0.075, cap + 0.075, h, h + 0.006, black, 0.0015, 8, 1, [-1]);
    const pipe = film.mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.14, 24, 1, true).rotateX(PI / 2), chrome); pipe.position.set(-0.55, S.low + 0.03, S.back + 0.1); this.body.add(pipe);
    if (S.sign) {
      const box = film.board((c, w, h) => { c.fillStyle = '#fff6d8'; c.fillRect(0, 0, w, h); c.fillStyle = '#16181c'; c.font = `900 ${h * 0.74}px Montserrat, sans-serif`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(S.sign, w / 2, h * 0.54); }, { width: 0.42, height: 0.15, glow: 0.9 });
      box.position.set(0, S.high + 0.1, zr - 0.35); const other = box.clone(); other.rotation.y = PI; other.position.z -= 0.13; const core = film.slab(0.44, 0.17, 0.125, 0.02, film.paint('#fff6d8', { rough: 0.5 })); core.position.set(0, S.high + 0.1, zr - 0.415);
      this.body.add(box, other, core);
    }
    if (S.siren) {
      this.flash = [lamp('#a80d0d', 0.3, '#ff1a10'), lamp('#0d2fa8', 0.3, '#1450ff')];
      const bar = film.slab(1.1, 0.045, 0.22, 0.02, black); bar.position.set(0, S.high + 0.035, zr - 0.45); this.body.add(bar);
      this.flash.forEach((m, i) => { const l = film.slab(0.5, 0.075, 0.2, 0.03, m); l.position.set(i ? -0.28 : 0.28, S.high + 0.085, zr - 0.45); this.body.add(l); });
    }
    ring.removeFromParent();
    this.soft = join(this.body, this.soft);
    this.body.add(ring); this.ring = ring; join(ring);
    film.effects.push(() => this.crushed && this.crash(0)); // every frame starts with a car that is whole
  }

  // Wheels turned by a distance driven, front wheels steered by degrees.
  drive(metres = 0, { steer = 0 } = {}) {
    for (const w of this.wheels) w.rotation.x = (metres / this.spec.wheel) % (PI * 2);
    for (const p of this.pivots) p.rotation.y = steer * PI / 180;
    if (this.ring) this.ring.rotation.z = steer * 0.12;
    return this;
  }

  // Drives along a straight line: nose forward, wheels rolling, stopping over the last `brake` metres. speed is in metres per second.
  go(from, to, time, { speed = 12, brake = 0, reverse = false, steer = 0 } = {}) {
    const point = (v) => (v.isVector3 ? v : v.position || new THREE.Vector3(...v)), a = point(from), way = point(to).clone().sub(a), length = way.length() || 1e-6;
    const t = Math.max(0, time), slow = Math.min(brake, length), cruise = (length - slow) / speed, rest = slow ? Math.min(1, (t - cruise) * speed / (2 * slow)) : 1;
    const run = t < cruise ? t * speed : length - slow * (1 - rest) ** 2;
    this.position.copy(a).addScaledVector(way, run / length); this.rotation.y = Math.atan2(way.x, way.z) + (reverse ? Math.PI : 0);
    return this.drive(reverse ? -run : run, { steer });
  }

  // head 0..1, brake 0..1, blink 'left' | 'right' | 'both', siren: all driven by the time given.
  lights(time = 0, { head = 0, brake = 0, blink = null, siren = false } = {}) {
    const on = (time * 1.5) % 1 < 0.5 ? 1 : 0;
    this.lamps.head.emissiveIntensity = 0.5 + head * 7;
    this.lamps.tail.emissiveIntensity = 0.5 + head * 1.2 + brake * 5;
    for (const side of ['left', 'right']) this.lamps[side].emissiveIntensity = blink === side || blink === 'both' ? 0.12 + on * 6 : 0.12;
    this.flash?.forEach((m, i) => { m.emissiveIntensity = siren && ((time * 3 + i * 0.5) % 1) < 0.5 ? 9 : 0.3; });
    return this;
  }

  // Crumples the front: 0 is new, 1 a head-on crash at speed.
  crash(amount = 0) {
    if (this.crushed === amount) return this;
    this.crushed = amount;
    const from = this.spec.base / 2 - 0.12, end = this.spec.front;
    for (const m of this.soft) {
      const p = m.geometry.attributes.position; m.userData.new ||= p.array.slice();
      const o = m.userData.new;
      for (let i = 0; i < p.count; i++) {
        const x = o[i * 3], y = o[i * 3 + 1], z = o[i * 3 + 2], d = max(0, z - from), k = d / (end - from), w = amount * k;
        const fold = sin(y * 23 + x * 5) * 0.6 + sin(x * 17 - y * 9 + 1) * 0.4;
        p.setXYZ(i, x + w * (0.07 * sin(y * 14 + z * 6) + 0.05 * sign(x) * sin(z * 19)), y + w * (0.16 * sin(k * PI) * part((y - 0.55) * 5) + 0.05 * sin(x * 11 + z * 9)), z - amount * d * 0.52 + w * 0.09 * fold);
      }
      p.needsUpdate = true; m.geometry.computeVertexNormals();
    }
    return this;
  }

  // Where somebody sits: 'driver', 'passenger', 'back left', 'back right'. A world point at hip height.
  seat(place = 'driver') {
    const side = /passenger|right/.test(place) ? -1 : 1, back = /back/.test(place) ? 0.86 : 0;
    this.updateWorldMatrix(true, false);
    return this.localToWorld(V(side * 0.37, this.hip, this.rowZ - back));
  }

  // Seats a person, with the driver's hands on the wheel. Use it instead of at, face and play; look, mood and bend come after it.
  sit(person, place = 'driver', time = 0) {
    const hips = this.seat(place), q = this.getWorldQuaternion(new THREE.Quaternion()), ahead = V(0, 0, 1).applyQuaternion(q), left = V(1, 0, 0).applyQuaternion(q), up = V(0, 1, 0).applyQuaternion(q);
    const roof = this.getWorldPosition(V()).addScaledVector(up, this.spec.high - 0.1), floor = this.getWorldPosition(V()).addScaledVector(up, this.spec.low + 0.14);
    person.at(hips.x, 0, hips.z).face(Math.atan2(ahead.x, ahead.z) * 180 / PI).play('sit_chair', time).bend('Spine', -14).bend('Spine1', 4).bend('Neck', 8);
    const move = V().copy(hips).sub(person.spot('Pelvis')), tall = person.spot('Head').add(move).addScaledVector(up, 0.22 * person.size).sub(roof).dot(up);
    move.addScaledVector(up, -max(0, tall)); person.root.position.add(move);
    for (const [side, o] of [['L', 1], ['R', -1]]) person.step(side, V().copy(hips).addScaledVector(ahead, 0.66 * person.size).addScaledVector(left, o * 0.13).addScaledVector(up, floor.clone().sub(hips).dot(up)), { knee: [left.x * o * 0.25 + up.x, left.y * o * 0.25 + up.y, left.z * o * 0.25 + up.z] });
    if (place === 'driver') {
      this.ring.updateWorldMatrix(true, false);
      const turn = this.ring.getWorldQuaternion(new THREE.Quaternion());
      for (const [side, a] of [['L', 2.5], ['R', 0.65]]) person.grasp(side, this.ring.localToWorld(V(-Math.cos(a) * 0.18, sin(a) * 0.18, 0)), V(sin(a), Math.cos(a), 0).applyQuaternion(turn), { grip: 0.9 });
    } else for (const side of ['L', 'R']) person.touch(side, person.spot(`${side}_Thigh`).lerp(person.spot(`${side}_Calf`), 0.62).addScaledVector(up, 0.085 * person.size), { palm: up.clone().negate(), fingers: ahead, grip: 0.2 });
    return person;
  }

  // World point of the fuel filler, driver window, bonnet, boot, roof, nose or tail.
  spot(name) {
    const S = this.spec, y = S.belt.at(-1)[1], list = { filler: this.filler, window: V(S.side, S.high - 0.2, this.rowZ + 0.1), bonnet: V(0, y + 0.15, (S.front + S.roof[0][0]) / 2), boot: V(0, S.belt[0][1] + 0.05, S.back + 0.25), roof: V(0, S.high, (S.roof[1][0] + S.roof[2][0]) / 2), nose: V(0, 0.55, S.front), tail: V(0, 0.65, S.back) };
    if (!list[name]) throw new Error(`A vehicle has no spot called "${name}". Spots: ${Object.keys(list).join(', ')}`);
    this.updateWorldMatrix(true, false);
    return this.localToWorld(list[name].clone());
  }
}

export const vehicle = (film, options) => new Vehicle(film, typeof options === 'string' ? { kind: options } : options);
