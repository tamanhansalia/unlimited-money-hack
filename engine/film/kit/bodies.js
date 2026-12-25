// Planets, organs, cells and molecules, plus the sculpting tool they are made with.
import * as THREE from 'three';
import * as assets from './assets.js';

// ---- sculpting ----------------------------------------------------------------------
// Distance functions: negative inside, positive outside, in metres (or any unit).
const len = Math.hypot;
// Waves of one length in many directions: their zero lines wander like the grooves of a brain.
const MAZE = Array.from({ length: 11 }, (_, i) => { const y = 1 - (2 * (i + 0.5)) / 11, a = i * 2.39996 + 0.4, r = Math.sqrt(1 - y * y); return [Math.cos(a) * r, y, Math.sin(a) * r, i * 1.7]; });
export const sd = {
  ball: (p, c, r) => len(p[0] - c[0], p[1] - c[1], p[2] - c[2]) - r,
  egg: (p, c, r) => { const x = (p[0] - c[0]) / r[0], y = (p[1] - c[1]) / r[1], z = (p[2] - c[2]) / r[2], k = len(x, y, z); return (k - 1) * Math.min(r[0], r[1], r[2]) * (k < 1 ? 1 : Math.min(1.6, k)); },
  // Tapered rod from a to b: r1 at a, r2 at b.
  rod: (p, a, b, r1, r2 = r1) => { const x = b[0] - a[0], y = b[1] - a[1], z = b[2] - a[2], q = Math.min(1, Math.max(0, ((p[0] - a[0]) * x + (p[1] - a[1]) * y + (p[2] - a[2]) * z) / (x * x + y * y + z * z || 1e-9))); return len(p[0] - a[0] - x * q, p[1] - a[1] - y * q, p[2] - a[2] - z * q) - (r1 + (r2 - r1) * q); },
  tube: (p, pts, r1, r2 = r1) => { let d = 1e9; const n = pts.length - 1; for (let i = 0; i < n; i++) d = Math.min(d, sd.rod(p, pts[i], pts[i + 1], r1 + (r2 - r1) * (i / n), r1 + (r2 - r1) * ((i + 1) / n))); return d; },
  box: (p, c, h, r = 0) => { const x = Math.abs(p[0] - c[0]) - h[0] + r, y = Math.abs(p[1] - c[1]) - h[1] + r, z = Math.abs(p[2] - c[2]) - h[2] + r; return len(Math.max(x, 0), Math.max(y, 0), Math.max(z, 0)) + Math.min(Math.max(x, y, z), 0) - r; },
  // Smooth joins: k is the width of the blend.
  join: (a, b, k = 0.05) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k * 0.25; },
  cut: (a, b, k = 0.02) => { const h = Math.max(k - Math.abs(a + b), 0) / k; return Math.max(a, -b) + h * h * k * 0.25; },
  // Winding ridges about `width` apart, like a brain, coral or a walnut: 0 in the grooves, 1 on the ridges.
  maze: (p, width) => { let f = 0; const k = 3.1416 / width; for (const [x, y, z, o] of MAZE) f += Math.cos((p[0] * x + p[1] * y + p[2] * z) * k + o); return Math.min(1, Math.abs(f) * 0.42); },
  // Soft bumps in -1..1.
  folds: (p, s) => { const x = p[0] * s, y = p[1] * s, z = p[2] * s, w = Math.sin(y * 0.7 + z * 0.5) * 1.1; return Math.sin(x + w) * Math.cos(y) + Math.sin(y + w) * Math.cos(z) + Math.sin(z) * Math.cos(x + w); },
};

// Turns a distance function into a smooth mesh. size: half-extent [x, y, z] or one number; detail: cells along the longest side.
// paint(p) may return a colour per point.
export function sculpt(film, shape, { size = 1, center = [0, 0, 0], detail = 64, color = '#c8463f', material = null, paint = null, rough = 0.35, clear = 0.5 } = {}) {
  const half = Array.isArray(size) ? size : [size, size, size], cell = (Math.max(...half) * 2) / detail;
  const n = half.map((h) => Math.ceil((h * 2) / cell) + 2), o = half.map((h, i) => center[i] - h - cell / 2);
  const nx = n[0] + 1, ny = n[1] + 1, nz = n[2] + 1, v = new Float32Array(nx * ny * nz), at = (x, y, z) => x + nx * (y + ny * z);
  const p = [0, 0, 0];
  for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) { p[0] = o[0] + x * cell; p[1] = o[1] + y * cell; p[2] = o[2] + z * cell; v[at(x, y, z)] = shape(p); }
  const index = new Int32Array(nx * ny * nz).fill(-1), pos = [], tri = [];
  const E = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
  for (let z = 0; z < n[2]; z++) for (let y = 0; y < n[1]; y++) for (let x = 0; x < n[0]; x++) {
    const c = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => v[at(x + (i & 1), y + ((i >> 1) & 1), z + (i >> 2))]);
    let sx = 0, sy = 0, sz = 0, k = 0;
    for (const [a, b] of E) if (c[a] < 0 !== c[b] < 0) { const t = c[a] / (c[a] - c[b]); sx += (a & 1) + ((b & 1) - (a & 1)) * t; sy += ((a >> 1) & 1) + (((b >> 1) & 1) - ((a >> 1) & 1)) * t; sz += (a >> 2) + ((b >> 2) - (a >> 2)) * t; k++; }
    if (!k) continue;
    index[at(x, y, z)] = pos.length / 3; pos.push(o[0] + (x + sx / k) * cell, o[1] + (y + sy / k) * cell, o[2] + (z + sz / k) * cell);
  }
  const quad = (a, b, c, d, flip) => { if (a < 0 || b < 0 || c < 0 || d < 0) return; if (flip) tri.push(a, b, c, a, c, d); else tri.push(a, c, b, a, d, c); };
  for (let z = 1; z < n[2]; z++) for (let y = 1; y < n[1]; y++) for (let x = 1; x < n[0]; x++) {
    const a = v[at(x, y, z)] < 0;
    if (a !== v[at(x + 1, y, z)] < 0) quad(index[at(x, y - 1, z - 1)], index[at(x, y, z - 1)], index[at(x, y, z)], index[at(x, y - 1, z)], a);
    if (a !== v[at(x, y + 1, z)] < 0) quad(index[at(x - 1, y, z - 1)], index[at(x - 1, y, z)], index[at(x, y, z)], index[at(x, y, z - 1)], a);
    if (a !== v[at(x, y, z + 1)] < 0) quad(index[at(x - 1, y - 1, z)], index[at(x, y - 1, z)], index[at(x, y, z)], index[at(x - 1, y, z)], a);
  }
  if (!tri.length) throw new Error('sculpt() produced nothing: the shape is outside `size`, or never negative');
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(tri);
  const nor = [], col = [], e = cell * 0.6, tint = new THREE.Color();
  for (let i = 0; i < pos.length; i += 3) {
    const q = [pos[i], pos[i + 1], pos[i + 2]], d = [0, 1, 2].map((j) => { const a = [...q], b = [...q]; a[j] += e; b[j] -= e; return shape(a) - shape(b); }), l = len(...d) || 1;
    nor.push(d[0] / l, d[1] / l, d[2] / l);
    if (paint) { tint.set(paint(q) || color); col.push(tint.r, tint.g, tint.b); }
  }
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); if (paint) g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  const m = material || new THREE.MeshPhysicalMaterial({ color: paint ? '#ffffff' : color, vertexColors: !!paint, roughness: rough, clearcoat: clear, clearcoatRoughness: 0.25, sheen: 0.5, sheenColor: new THREE.Color(color).lerp(new THREE.Color('#ffb0a0'), 0.5), sheenRoughness: 0.5 });
  return film.mesh(g, m);
}

// ---- organs (about life size, centred on the origin, facing +z) --------------------------
const ORGANS = {
  brain: { size: [0.078, 0.076, 0.095], detail: 150, color: '#e0a3a0', shape: (p) => {
    const q = [Math.abs(p[0]) - 0.033, p[1], p[2]];
    let d = sd.egg(q, [0, 0.01, 0.002], [0.034, 0.05, 0.079]); d = sd.join(d, sd.egg(q, [0.008, -0.022, 0.014], [0.027, 0.026, 0.05]), 0.02);
    if (Math.abs(d) < 0.012) d += (1 - sd.maze(p, 0.0095)) ** 2 * 0.0052 - 0.0012;
    d = Math.max(d, 0.0011 - Math.abs(p[0]));
    let c = sd.egg([Math.abs(p[0]) - 0.021, p[1], p[2]], [0, -0.041, -0.047], [0.027, 0.018, 0.027]); if (Math.abs(c) < 0.006) c += Math.max(0, Math.sin((p[1] + Math.abs(p[0]) * 0.25) * 1500)) * 0.0011;
    return sd.join(Math.min(d, c), sd.rod(p, [0, -0.02, -0.018], [0, -0.072, -0.034], 0.013, 0.0085), 0.008); },
  paint: (p) => (p[1] < -0.045 && Math.abs(p[0]) < 0.0145 && p[2] > -0.05 ? '#dcc0ac' : p[1] < -0.024 && p[2] < -0.018 && Math.abs(p[0]) < 0.05 ? '#cf8f86' : sd.maze(p, 0.0095) < 0.3 ? '#b86f70' : '#e8b3ad') },
  heart: { size: [0.062, 0.078, 0.052], detail: 96, color: '#a81f24', shape: (p) => {
    let d = sd.rod(p, [-0.004, 0.012, 0], [0.024, -0.052, 0.012], 0.037, 0.012); d = sd.join(d, sd.egg(p, [-0.018, 0.004, 0.008], [0.03, 0.036, 0.027]), 0.02);
    d = sd.join(d, sd.egg(p, [-0.026, 0.032, -0.002], [0.019, 0.02, 0.019]), 0.008); d = sd.join(d, sd.egg(p, [0.024, 0.032, -0.006], [0.018, 0.017, 0.018]), 0.008);
    d -= Math.max(0, Math.sin(p[0] * 150 + p[1] * 120 + Math.sin(p[1] * 90) * 2)) ** 8 * 0.0011;
    d = sd.join(d, sd.tube(p, [[0, 0.03, 0], [-0.004, 0.056, 0], [0.004, 0.068, -0.004], [0.018, 0.066, -0.012], [0.022, 0.05, -0.02]], 0.0105, 0.009), 0.006);
    d = sd.join(d, sd.tube(p, [[0.008, 0.028, 0.012], [0.012, 0.05, 0.008], [0.034, 0.056, -0.004]], 0.0095, 0.007), 0.005);
    return sd.join(d, sd.tube(p, [[-0.027, 0.03, -0.004], [-0.027, 0.072, -0.006]], 0.0085), 0.005); },
  paint: (p) => (p[1] > 0.045 && p[0] < -0.016 ? '#2d4f9e' : p[1] > 0.036 && p[2] > -0.003 && p[0] > 0.006 ? '#3a5bb0' : p[1] > 0.046 ? '#d6403a' : Math.sin(p[0] * 150 + p[1] * 120 + Math.sin(p[1] * 90) * 2) > 0.93 ? '#e0a24a' : '#a81f24') },
  lungs: { size: [0.14, 0.15, 0.075], detail: 84, color: '#e08a86', shape: (p) => {
    const side = p[0] > 0 ? 1 : -1, q = [Math.abs(p[0]), p[1], p[2]];
    let d = sd.egg(q, [0.072, -0.02, 0], [0.056, 0.118, 0.058]); d = sd.cut(d, sd.egg(p, [0.022, -0.06, 0.035], [0.05, 0.055, 0.05]), 0.02); d = sd.cut(d, sd.box(q, [0.07, -0.158, 0], [0.09, 0.03, 0.09]), 0.03);
    d = sd.cut(d, Math.abs(p[1] + 0.02 + p[2] * 0.9 + side * 0.004) - 0.0016, 0.005) + Math.sin(p[0] * 260) * Math.sin(p[1] * 240) * Math.sin(p[2] * 250) * 0.0012;
    let t = sd.rod(p, [0, 0.148, 0], [0, 0.045, 0], 0.0095); t = sd.join(t, sd.rod(q, [0, 0.05, 0], [0.045, 0.0, 0], 0.0075, 0.005), 0.006); return Math.min(d, t + Math.sin(p[1] * 700) * 0.0007); },
  paint: (p) => (Math.abs(p[0]) < 0.012 && p[1] > 0.03 ? '#efd9c4' : '#e08a86') },
  stomach: { size: [0.1, 0.12, 0.05], detail: 80, color: '#d8766c', shape: (p) => {
    let d = sd.egg(p, [0.03, 0.03, 0], [0.042, 0.05, 0.036]); d = sd.join(d, sd.rod(p, [0.03, 0.0, 0], [-0.005, -0.05, 0.006], 0.034, 0.026), 0.03); d = sd.join(d, sd.rod(p, [-0.005, -0.05, 0.006], [-0.058, -0.035, 0], 0.024, 0.013), 0.02);
    d = sd.join(d, sd.rod(p, [0.008, 0.06, 0], [0.0, 0.115, 0], 0.01), 0.012); d = sd.join(d, sd.rod(p, [-0.058, -0.035, 0], [-0.078, -0.085, -0.004], 0.0125), 0.01); return d - Math.max(0, Math.sin(p[0] * 120 - p[1] * 70)) ** 3 * 0.0012; } },
  liver: { size: [0.12, 0.07, 0.06], detail: 70, color: '#7d2a22', shape: (p) => { let d = sd.egg(p, [-0.035, 0, 0], [0.075, 0.056, 0.05]); d = sd.join(d, sd.egg(p, [0.055, 0.012, 0.004], [0.055, 0.03, 0.034]), 0.04); return sd.cut(d, sd.egg(p, [0, -0.075, -0.02], [0.12, 0.05, 0.06]), 0.02); } },
  kidney: { size: [0.036, 0.062, 0.03], detail: 60, color: '#8e2f2a', shape: (p) => { let d = sd.egg(p, [0, 0, 0], [0.028, 0.054, 0.022]); d = sd.cut(d, sd.ball(p, [0.032, 0, 0], 0.016), 0.014); return sd.join(d, sd.rod(p, [0.014, 0, 0], [0.034, -0.05, 0], 0.0045), 0.006); }, paint: (p) => (p[0] > 0.018 ? '#e2b04c' : '#8e2f2a') },
  tooth: { size: [0.008, 0.014, 0.007], detail: 60, color: '#fbf7ee', shape: (p) => { let d = sd.box(p, [0, 0.005, 0], [0.0052, 0.0042, 0.0046], 0.0026); for (const x of [-0.0026, 0.0026]) d = sd.join(d, sd.rod(p, [x, 0.001, 0], [x * 1.25, -0.0115, 0], 0.0026, 0.0009), 0.003); return d - Math.cos(p[0] * 1100) * Math.cos(p[2] * 1200) * Math.max(0, p[1] - 0.006) * 0.12; }, paint: (p) => (p[1] < 0.0005 ? '#ead9b4' : '#fdfaf3') },
  bone: { size: [0.05, 0.24, 0.05], detail: 90, color: '#ece2cc', shape: (p) => { let d = sd.rod(p, [0, -0.18, 0], [0, 0.18, 0], 0.0145); d = sd.join(d, sd.rod(p, [0, 0.16, 0], [0, 0.19, 0], 0.014, 0.022), 0.03); d = sd.join(d, sd.ball(p, [0.024, 0.205, 0.004], 0.0215), 0.02); for (const x of [-0.02, 0.02]) d = sd.join(d, sd.egg(p, [x, -0.2, 0.002], [0.019, 0.022, 0.024]), 0.025); return d; } },
};
export function organ(film, name, { size = 1, color = null } = {}) {
  const o = ORGANS[name]; if (!o) throw new Error(`There is no organ called "${name}". Organs: ${Object.keys(ORGANS).join(', ')}, or build one with k.sculpt().`);
  const m = sculpt(film, o.shape, { size: o.size, detail: o.detail, color: color || o.color, paint: color ? null : o.paint, rough: name === 'bone' || name === 'tooth' ? 0.4 : name === 'brain' ? 0.42 : 0.3, clear: name === 'brain' ? 0.25 : 0.5 });
  m.scale.setScalar(size); m.name = name; return m;
}

// Coiled gut as one long tube; grow(0..1) and at(0..1) follow food through it.
export function intestine(film, { r = 0.012, turns = 7, width = 0.085, color = '#dd8a80' } = {}) {
  const pts = []; for (let i = 0; i <= turns; i++) { const y = 0.09 - i * (0.18 / turns), s = i % 2 ? 1 : -1; for (let k = 0; k < 4; k++) pts.push([s * width * (1 - k / 1.5) * (1 - Math.abs(i / turns - 0.5) * 0.35), y - k * 0.004, Math.sin(i * 2.1 + k) * 0.014]); }
  return film.path(pts, { r, color, rough: 0.3, steps: 420 });
}

// Human eyeball looking along +z. iris: colour. lid 0..1 shrinks the pupil.
export function eyeball(film, { r = 0.012, iris = '#3f7fbf', pupil = 0.4 } = {}) {
  const g = new THREE.Group(), white = film.mesh(new THREE.SphereGeometry(r, 64, 48, 0, 6.2832, 0.6, Math.PI - 0.6).rotateX(Math.PI / 2), film.paint('#efe6df', { rough: 0.3, clear: 0.6 }));
  const disc = film.board((x, w, h) => { const c = w / 2; const grd = x.createRadialGradient(c, c, w * 0.1, c, c, w * 0.5); grd.addColorStop(0, '#0b1a26'); grd.addColorStop(0.35, iris); grd.addColorStop(0.85, iris); grd.addColorStop(1, '#101820'); x.fillStyle = grd; x.beginPath(); x.arc(c, c, c, 0, 7); x.fill();
    for (let i = 0; i < 220; i++) { const a = i * 0.0286 * 1.0 + Math.sin(i * 7) * 0.02; x.strokeStyle = `rgba(255,255,255,${0.05 + 0.16 * Math.abs(Math.sin(i * 12.9))})`; x.lineWidth = 2; x.beginPath(); x.moveTo(c + Math.cos(a) * w * 0.2, c + Math.sin(a) * w * 0.2); x.lineTo(c + Math.cos(a) * w * (0.36 + 0.1 * Math.abs(Math.sin(i * 3.3))), c + Math.sin(a) * w * (0.36 + 0.1 * Math.abs(Math.sin(i * 3.3)))); x.stroke(); }
    void h; }, { width: r * 1.12, height: r * 1.12, px: 512, rough: 0.7 });
  disc.material.transparent = true; disc.position.z = r * 0.86;
  const hole = film.mesh(new THREE.CircleGeometry(r * 0.28, 48), new THREE.MeshBasicMaterial({ color: 0x020304 })); hole.position.z = r * 0.868; hole.castShadow = false;
  const cornea = new THREE.Mesh(new THREE.SphereGeometry(r * 0.64, 48, 32, 0, 6.2832, 0, 1.12).rotateX(Math.PI / 2), new THREE.MeshPhysicalMaterial({ color: 0x000000, roughness: 0.03, envMapIntensity: 0.3, specularIntensity: 0.6, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false })); cornea.position.z = r * 0.56;
  g.add(white, disc, hole, cornea); g.pupil = (k) => { hole.scale.setScalar(0.45 + k * 1.2); return g; }; return g.pupil(pupil);
}

// ---- the very small --------------------------------------------------------------------
const lathe = (pts) => new THREE.LatheGeometry(pts.map(([x, y]) => new THREE.Vector2(x, y)), 48);
export function redCell(film, { r = 1, color = '#b8141a' } = {}) { const p = []; for (let i = 0; i <= 40; i++) { const a = (i / 40) * Math.PI, x = Math.sin(a), h = Math.sqrt(Math.max(0, 1 - x * x)) * (0.104 + x * x - 0.56 * x ** 4); p.push([Math.max(0, x * r), -Math.sign(Math.cos(a)) * h * r]); } const g = lathe(p); g.computeVertexNormals(); return film.mesh(g, film.paint(color, { rough: 0.38, clear: 0.35 })); }
export function whiteCell(film, { r = 1, seed = 1 } = {}) { return sculpt(film, (p) => sd.ball(p, [0, 0, 0], r * 0.86) - Math.sin(p[0] * 7 / r + seed) * Math.sin(p[1] * 7 / r) * Math.sin(p[2] * 7 / r) * r * 0.09, { size: r * 1.05, detail: 56, color: '#e9e6f4', rough: 0.4 }); }
export function virus(film, { r = 1, color = '#8f2f4e', spike = '#e2536b', spikes = 70 } = {}) {
  const g = new THREE.Group(); g.add(film.mesh(new THREE.IcosahedronGeometry(r * 0.72, 12), film.paint(color, { rough: 0.55 })));
  const s = new THREE.ConeGeometry(r * 0.085, r * 0.3, 10).rotateX(-Math.PI / 2); g.add(film.swarm(s, film.paint(spike, { rough: 0.4 }), spikes, (i, t, o) => { const y = 1 - (2 * (i + 0.5)) / spikes, a = i * 2.39996, q = Math.sqrt(1 - y * y); o.position.set(Math.cos(a) * q, y, Math.sin(a) * q).multiplyScalar(r * 0.84); o.lookAt(0, 0, 0); return true; }));
  return g;
}
export function bacteria(film, { r = 0.35, length = 1.4, color = '#5fae4a', tails = 5 } = {}) {
  const g = new THREE.Group(); g.add(film.mesh(new THREE.CapsuleGeometry(r, length, 12, 32).rotateZ(Math.PI / 2), film.paint(color, { rough: 0.35, clear: 0.6 })));
  const list = []; for (let i = 0; i < tails; i++) { const m = film.mesh(new THREE.BufferGeometry(), film.paint(color, { rough: 0.5 })); list.push(m); g.add(m); }
  g.update = (t = 0) => { list.forEach((m, i) => { const a = (i / tails) * 6.283; m.geometry.dispose(); m.geometry = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(Array.from({ length: 9 }, (_, k) => new THREE.Vector3(-length / 2 - r * 0.7 - k * 0.2, Math.sin(a) * r * 0.6 + Math.sin(k * 0.9 - t * 9 + i) * 0.03 * k, Math.cos(a) * r * 0.6 + Math.cos(k * 0.9 - t * 9 + i) * 0.03 * k))), 36, r * 0.05, 6); }); return g; };
  return g.update(0);
}
export function dna(film, { length = 6, r = 0.6, turns = 3, a = '#2f7bff', b = '#ff4d5e' } = {}) {
  const g = new THREE.Group(), n = turns * 10, strand = (o) => Array.from({ length: turns * 16 + 1 }, (_, i) => { const k = i / (turns * 16), q = k * turns * 6.283 + o; return [Math.cos(q) * r, (k - 0.5) * length, Math.sin(q) * r]; });
  g.add(film.path(strand(0), { r: r * 0.11, color: a }), film.path(strand(Math.PI), { r: r * 0.11, color: b }));
  const colors = ['#ffd23f', '#3ddc84', '#ff8a3d', '#9b6bff'];
  g.add(film.swarm(new THREE.CylinderGeometry(r * 0.06, r * 0.06, r, 10).rotateZ(Math.PI / 2), '#ffffff', n * 2, (i, t, o) => { const k = (Math.floor(i / 2) + 0.5) / n, q = k * turns * 6.283, s = i % 2 ? 1 : -1; o.position.set(Math.cos(q) * r * 0.5 * s, (k - 0.5) * length, Math.sin(q) * r * 0.5 * s); o.rotation.y = -q; return colors[(Math.floor(i / 2) * 7 + (i % 2) * 2) % 4]; }));
  return g;
}
const ATOMS = { H: ['#f4f6fa', 0.31], C: ['#2b2f36', 0.5], O: ['#e5342b', 0.48], N: ['#2f62ff', 0.49], Na: ['#a45cff', 0.6], Cl: ['#35c94a', 0.58], S: ['#ffd23f', 0.58], P: ['#ff9a2e', 0.56], Fe: ['#c8602c', 0.62], Si: ['#d9b48a', 0.58] };
const MOLECULES = {
  H2O: [['O', 0, 0, 0], ['H', -0.62, -0.44, 0], ['H', 0.62, -0.44, 0]], CO2: [['C', 0, 0, 0], ['O', -0.95, 0, 0], ['O', 0.95, 0, 0]], O2: [['O', -0.42, 0, 0], ['O', 0.42, 0, 0]], N2: [['N', -0.42, 0, 0], ['N', 0.42, 0, 0]],
  CH4: [['C', 0, 0, 0], ['H', 0.5, 0.5, 0.5], ['H', -0.5, -0.5, 0.5], ['H', -0.5, 0.5, -0.5], ['H', 0.5, -0.5, -0.5]], NaCl: [['Na', -0.55, 0, 0], ['Cl', 0.55, 0, 0]], NH3: [['N', 0, 0.1, 0], ['H', 0.62, -0.25, 0], ['H', -0.31, -0.25, 0.54], ['H', -0.31, -0.25, -0.54]],
  soap: [['O', -0.4, 0.3, 0], ['C', 0, 0, 0], ['O', -0.1, -0.6, 0], ...Array.from({ length: 11 }, (_, i) => ['C', 0.6 + i * 0.55, i % 2 ? 0.16 : -0.16, 0])],
};
// Ball-and-stick molecule: 'H2O', 'CO2', 'O2', 'soap'... or a list of [element, x, y, z].
export function molecule(film, spec = 'H2O', { size = 1 } = {}) {
  const list = Array.isArray(spec) ? spec : MOLECULES[spec]; if (!list) throw new Error(`There is no molecule called "${spec}". Choices: ${Object.keys(MOLECULES).join(', ')}, or pass a list of [element, x, y, z].`);
  const g = new THREE.Group(), stick = film.paint('#c4cad4', { rough: 0.35 });
  list.forEach(([e, x, y, z]) => { const [c, r] = ATOMS[e] || ['#ff5ec7', 0.45]; const m = film.mesh(new THREE.SphereGeometry(r, 40, 28), film.paint(c, { rough: 0.22, clear: 0.8 }), [x, y, z]); g.add(m); });
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) { const a = new THREE.Vector3(...list[i].slice(1)), b = new THREE.Vector3(...list[j].slice(1)), d = a.distanceTo(b); if (d < 1.05) { const m = film.mesh(new THREE.CylinderGeometry(0.11, 0.11, d, 14), stick); m.position.copy(a).lerp(b, 0.5); m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize()); g.add(m); } }
  g.scale.setScalar(size); return g;
}
// Nerve cell with branches. fire(k) sends a glowing pulse from the body (0) to the tip (1).
export function neuron(film, { size = 1, color = '#5b7cff', seed = 3 } = {}) {
  const g = new THREE.Group(), r = film.random(seed), m = film.paint(color, { rough: 0.3, clear: 0.6 });
  g.add(sculpt(film, (p) => { let d = sd.ball(p, [0, 0, 0], 0.26); for (let i = 0; i < 7; i++) { const a = i * 0.9 + 0.5; d = sd.join(d, sd.rod(p, [0, 0, 0], [Math.cos(a) * 0.45 - 0.1, Math.sin(a) * 0.45, Math.sin(i * 2.2) * 0.2], 0.1, 0.03), 0.12); } return d; }, { size: [0.62, 0.55, 0.34], detail: 60, material: m }));
  for (let i = 0; i < 7; i++) { let q = i * 0.9 + 0.5, x = Math.cos(q) * 0.42 - 0.1, y = Math.sin(q) * 0.42, z = Math.sin(i * 2.2) * 0.2; for (let b = 0; b < 3; b++) { const pts = [[x, y, z]]; let a = q + (b - 1) * 0.5, X = x, Y = y, Z = z; for (let k = 0; k < 5; k++) { a += r(-0.35, 0.35); X += Math.cos(a) * 0.14; Y += Math.sin(a) * 0.14; Z += r(-0.05, 0.05); pts.push([X, Y, Z]); } g.add(film.path(pts, { r: 0.018, color })); } }
  const line = [[0.2, 0, 0], [0.8, 0.06, 0], [1.6, -0.05, 0.05], [2.5, 0.05, 0], [3.3, 0, 0]], axon = film.path(line, { r: 0.045, color }); g.add(axon);
  g.add(film.swarm(new THREE.CapsuleGeometry(0.085, 0.3, 8, 20).rotateZ(Math.PI / 2), '#f0d9a8', 6, (i, t, o) => { o.position.copy(axon.at(0.14 + i * 0.145)); return true; }));
  for (let b = 0; b < 5; b++) { const a = (b - 2) * 0.35; g.add(film.path([[3.3, 0, 0], [3.5, Math.sin(a) * 0.18, r(-0.1, 0.1)], [3.8, Math.sin(a) * 0.42, r(-0.15, 0.15)]], { r: 0.022, color })); }
  const pulse = film.dots(26, () => null, { color: '#fff1a8', size: 0.3, power: 5 }); g.add(pulse);
  g.fire = (k) => { pulse.geometry.attributes.extra.array.fill(0); if (k > 0 && k < 1) { const p = axon.at(k), P = pulse.geometry.attributes.position, E = pulse.geometry.attributes.extra; for (let i = 0; i < 26; i++) { const q = axon.at(Math.max(0, k - i * 0.008)); P.setXYZ(i, q.x, q.y, q.z); E.setXY(i, 1 - i / 30, 1 - i / 26); } void p; } pulse.geometry.attributes.position.needsUpdate = pulse.geometry.attributes.extra.needsUpdate = true; return g; };
  g.scale.setScalar(size); return g.fire(-1);
}

// ---- planets -----------------------------------------------------------------------------
const air = (color, power, r) => new THREE.Mesh(new THREE.SphereGeometry(r, 96, 64), new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.BackSide, blending: THREE.AdditiveBlending, uniforms: { color: { value: new THREE.Color(color) }, power: { value: power }, sun: { value: new THREE.Vector3(1, 0.3, 1).normalize() } },
  vertexShader: 'varying vec3 vN, vP; void main(){ vN=normalize(mat3(modelMatrix)*normal); vec4 w=modelMatrix*vec4(position,1.0); vP=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }',
  fragmentShader: 'varying vec3 vN, vP; uniform vec3 color, sun; uniform float power; void main(){ vec3 v=normalize(cameraPosition-vP); float f=pow(clamp(-dot(vN,v)*2.6,0.0,1.0),2.4); float d=smoothstep(-0.35,0.55,dot(vN,sun)); gl_FragColor=vec4(color*f*power*(0.06+d),1.0); }' }));
const PLANETS = { earth: ['#4d9bff', 1.5], mars: ['#ff9a66', 0.5], venus: ['#ffd9a0', 0.9], neptune: ['#5a86ff', 0.9], jupiter: ['#ffdfb8', 0.25], saturn: ['#ffe6b8', 0.25] };
const PALE = { saturn: '#d8d2c8', jupiter: '#e8e4de', mars: '#f0ded2' };
// k.planet('earth' | 'moon' | 'mars' | 'jupiter' | 'saturn' | 'venus' | 'neptune' | 'pluto' | 'sun', { r, world }).
export async function planet(film, name = 'earth', { r = 1, world = null, clouds = true, detail = 128 } = {}) {
  const g = new THREE.Group(); g.name = name;
  if (name === 'sun') {
    const m = new THREE.ShaderMaterial({ uniforms: { t: { value: 0 } }, vertexShader: 'varying vec3 vP, vN, vV; void main(){ vP=normalize(position); vN=normalize(normalMatrix*normal); vec4 p=modelViewMatrix*vec4(position,1.0); vV=normalize(-p.xyz); gl_Position=projectionMatrix*p; }',
      fragmentShader: `varying vec3 vP, vN, vV; uniform float t; float h(vec3 p){ return fract(sin(dot(p,vec3(12.9,78.2,37.7)))*43758.5); } float n(vec3 p){ vec3 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(mix(h(i),h(i+vec3(1,0,0)),f.x),mix(h(i+vec3(0,1,0)),h(i+vec3(1,1,0)),f.x),f.y),mix(mix(h(i+vec3(0,0,1)),h(i+vec3(1,0,1)),f.x),mix(h(i+vec3(0,1,1)),h(i+vec3(1,1,1)),f.x),f.y),f.z); }
      void main(){ vec3 p=vP*7.0; float a=0.5, s=0.0; for(int i=0;i<5;i++){ s+=a*n(p+t*0.25); p=p*2.03+1.7; a*=0.5; } float e=pow(1.0-max(0.0,dot(vN,vV)),1.5); vec3 c=mix(vec3(0.95,0.16,0.01),vec3(1.0,0.62,0.12),smoothstep(0.3,0.75,s)); c=mix(c,vec3(1.0,0.25,0.02),e*0.7); gl_FragColor=vec4(c*(1.5+0.9*smoothstep(0.6,0.85,s)),1.0); }` });
    const ball = new THREE.Mesh(new THREE.SphereGeometry(r, 96, 64), m); g.add(ball); const glow = air('#ff7a18', 1.5, r * 1.18); glow.material.uniforms.sun.value.set(0, 0, 0); g.add(glow); g.update = (t) => { m.uniforms.t.value = t; return g; }; return g;
  }
  const map = await assets.map(name), m = new THREE.MeshStandardMaterial({ map, roughness: 0.92, color: PALE[name] || 0xffffff });
  if (['saturn', 'jupiter'].includes(name)) m.onBeforeCompile = (s) => { s.fragmentShader = s.fragmentShader.replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.rgb = mix(vec3(dot(diffuseColor.rgb, vec3(0.35, 0.55, 0.1))) * vec3(1.0, 0.95, 0.86), diffuseColor.rgb, 0.5);'); };
  if (['moon', 'mars', 'pluto'].includes(name)) { m.bumpMap = map; m.bumpScale = 5; }
  const ball = film.mesh(new THREE.SphereGeometry(r, detail, detail * 0.75), m); g.add(ball); g.surface = ball;
  const sun = (world?.keyDir || new THREE.Vector3(0.6, 0.35, 0.7)).clone().normalize();
  if (name === 'earth') {
    const [spec, night, cloud] = await Promise.all([assets.image('/textures/earth_spec.jpg', { color: false }), assets.map('earth_night'), clouds ? assets.image('/textures/earth_clouds.png', { color: false }) : null]);
    m.onBeforeCompile = (s) => { s.uniforms.seaMap = { value: spec }; s.uniforms.nightMap = { value: night }; s.uniforms.sunAt = { value: sun }; s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWN;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvWN = normalize(mat3(modelMatrix) * normal);');
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vWN; uniform sampler2D seaMap, nightMap; uniform vec3 sunAt;').replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(0.95, 0.38, texture2D(seaMap, vMapUv).r);').replace('#include <emissivemap_fragment>', 'float dusk = smoothstep(0.12, -0.18, dot(normalize(vWN), sunAt)); vec3 city = texture2D(nightMap, vMapUv).rgb; totalEmissiveRadiance += pow(max(city - 0.09, 0.0), vec3(1.5)) * vec3(1.0, 0.72, 0.38) * 7.0 * dusk;'); };
    if (cloud) { const c = film.mesh(new THREE.SphereGeometry(r * 1.008, detail, detail * 0.75), new THREE.MeshStandardMaterial({ color: 0xffffff, alphaMap: cloud, transparent: true, depthWrite: false, roughness: 1 })); c.castShadow = false; g.add(c); g.clouds = c; }
  }
  if (name === 'saturn') { const ring = film.mesh(new THREE.RingGeometry(r * 1.24, r * 2.27, 160, 1), new THREE.MeshStandardMaterial({ color: '#e6d3ad', side: THREE.DoubleSide, transparent: true, roughness: 1 })); ring.material.onBeforeCompile = (s) => { s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying float vR;').replace('#include <begin_vertex>', `#include <begin_vertex>\nvR = (length(position.xy) - ${(r * 1.24).toFixed(5)}) / ${(r * 1.03).toFixed(5)};`); s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vR;').replace('#include <color_fragment>', 'float b = 0.55 + 0.25 * sin(vR * 90.0) + 0.2 * sin(vR * 231.0 + 1.0); b *= smoothstep(0.0, 0.12, vR) * (1.0 - smoothstep(0.93, 1.0, vR)) * (1.0 - 0.92 * smoothstep(0.012, 0.0, abs(vR - 0.67) - 0.018)); diffuseColor.a = b;'); }; ring.rotation.x = Math.PI / 2 - 0.45; g.add(ring); }
  const a = PLANETS[name]; if (a) { const h = air(a[0], a[1], r * 1.045); h.material.uniforms.sun.value.copy(sun); g.add(h); }
  g.spin = (deg) => { ball.rotation.y = THREE.MathUtils.degToRad(deg); if (g.clouds) g.clouds.rotation.y = ball.rotation.y * 1.06; return g; };
  return g;
}

// Earth with a slice removed: crust, mantle, outer core, glowing inner core at true proportions.
// The cut opens towards +z. layers: names and radii (fraction of r) for callouts: earth.layer('Outer core') gives a point on the cut face.
export async function earthCut(film, { r = 1, open = 95, world = null } = {}) {
  const g = new THREE.Group(), a = THREE.MathUtils.degToRad(open), start = Math.PI / 2 + a / 2 - Math.PI, map = await assets.map('earth');
  // Sphere longitudes: x = -cos(phi), z = sin(phi); leave the gap around +z (phi = 90 degrees).
  const p0 = Math.PI / 2 + a / 2, shell = film.mesh(new THREE.SphereGeometry(r, 160, 100, p0, Math.PI * 2 - a), new THREE.MeshStandardMaterial({ map, roughness: 0.8, side: THREE.DoubleSide })); void start;
  { const uv = shell.geometry.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setX(i, (p0 + uv.getX(i) * (Math.PI * 2 - a)) / (Math.PI * 2)); }
  g.add(shell);
  const L = [['Inner core', 0.191, '#fff3b0', 2.4], ['Outer core', 0.546, '#ffb02e', 1.25], ['Lower mantle', 0.895, '#e2481c', 0.42], ['Upper mantle', 0.992, '#a82a14', 0.2], ['Crust', 1, '#5d4433', 0]];
  const S = 1024, c = document.createElement('canvas'), e = document.createElement('canvas'); c.width = c.height = e.width = e.height = S; const x = c.getContext('2d'), y = e.getContext('2d'), rnd = film.random(12);
  for (const [n, k, col, glow] of [...L].reverse()) { void n; x.fillStyle = col; x.beginPath(); x.arc(0, S / 2, k * S / 2, 0, 7); x.fill(); const q = new THREE.Color(col).multiplyScalar(Math.min(1, glow)); y.fillStyle = `#${q.getHexString()}`; y.beginPath(); y.arc(0, S / 2, k * S / 2, 0, 7); y.fill(); }
  for (let i = 0; i < 2600; i++) { const q = Math.sqrt(rnd()) * 0.985, t = rnd(-1.57, 1.57), w = rnd(4, 26) * (0.4 + q), px = Math.cos(t) * q * S / 2, py = S / 2 + Math.sin(t) * q * S / 2; const lum = rnd() < 0.5; for (const ctx of [x, y]) { ctx.save(); ctx.translate(px, py); ctx.rotate(t + Math.PI / 2); ctx.fillStyle = lum ? 'rgba(255,220,150,0.05)' : 'rgba(60,8,0,0.07)'; ctx.beginPath(); ctx.ellipse(0, 0, w, w * 0.32, 0, 0, 7); ctx.fill(); ctx.restore(); } }
  const tex = new THREE.CanvasTexture(c), glowTex = new THREE.CanvasTexture(e); tex.colorSpace = glowTex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
  const face = new THREE.MeshStandardMaterial({ map: tex, emissive: 0xffffff, emissiveMap: glowTex, emissiveIntensity: 0.85, roughness: 0.75, side: THREE.DoubleSide });
  for (const phi of [Math.PI / 2 - a / 2, Math.PI / 2 + a / 2]) { const d = new THREE.CircleGeometry(r * 0.9985, 96, -Math.PI / 2, Math.PI), uv = d.attributes.uv, p = d.attributes.position; for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) / r * 0.5, 0.5 + p.getY(i) / r * 0.5); const m = film.mesh(d, face); m.rotation.y = phi + Math.PI; m.castShadow = false; g.add(m); }
  const core = film.mesh(new THREE.SphereGeometry(r * 0.191, 64, 48), new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffe9a0').multiplyScalar(1.9) })); core.castShadow = false; g.add(core); g.core = core;
  const h = air('#4d9bff', 1.2, r * 1.045); if (world) h.material.uniforms.sun.value.copy(world.keyDir); g.add(h);
  g.bands = Object.fromEntries(L.map(([n, k], i) => [n, [i ? L[i - 1][1] : 0, k]]));
  // side: -1 left face, 1 right face. up: height angle in degrees.
  g.layer = (name, side = 1, up = 0) => { const q = g.bands[name]; if (!q) throw new Error(`Earth layers: ${Object.keys(g.bands).join(', ')}`); const k = (q[0] + q[1]) / 2 * r, t = THREE.MathUtils.degToRad(up), f = side * a / 2; return new THREE.Vector3(Math.sin(f) * Math.cos(t) * k, Math.sin(t) * k, Math.cos(f) * Math.cos(t) * k).applyQuaternion(g.quaternion).multiplyScalar(g.scale.x).add(g.position); };
  return g;
}
