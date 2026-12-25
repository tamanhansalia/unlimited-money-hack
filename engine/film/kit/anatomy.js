// The inside of a person: a skeleton built on the joints of the rig, so it fits every body and follows every pose,
// and organs in their real places. Used with k.ghost(person) for X-ray shots. Own work, no scanned or licensed model.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { sd, sculpt, organ, intestine } from './bodies.js';

const { PI, sin, cos, exp, abs, hypot, max, min } = Math;
const vec = (x, y, z) => new THREE.Vector3(x, y, z), UP = vec(0, 1, 0);
const mix = (a, b, t) => a + (b - a) * t;

// ---- shapes that are the same in every body, in metres for a grown man ---------------
const side = (p) => [abs(p[0]), p[1], p[2]];
const SHAPES = {
  // Origin between the eyes, face towards +z.
  skull: { size: [0.08, 0.108, 0.098], center: [0, 0.018, -0.078], detail: 132, shape: (p) => {
    const q = side(p);
    let d = sd.egg(p, [0, 0.045, -0.08], [0.0705, 0.0705, 0.09]);
    d = sd.join(d, sd.egg(p, [0, 0.024, -0.02], [0.054, 0.04, 0.03]), 0.03);
    d = sd.join(d, sd.rod(q, [0.008, 0.0185, 0.0125], [0.047, 0.0205, -0.006], 0.0075, 0.0062), 0.012);
    d = sd.join(d, sd.egg(p, [0, -0.034, -0.014], [0.031, 0.04, 0.03]), 0.016);
    d = sd.join(d, sd.rod(q, [0.026, -0.027, 0.004], [0.053, -0.018, -0.014], 0.0088, 0.0078), 0.012);
    d = sd.join(d, sd.rod(q, [0.051, 0.015, -0.006], [0.054, -0.016, -0.013], 0.0052), 0.008);
    d = sd.join(d, sd.rod(p, [0, 0.013, 0.0075], [0, -0.008, 0.0165], 0.0058, 0.0042), 0.008);
    d = sd.join(d, sd.box(p, [0, -0.06, -0.012], [0.0265, 0.012, 0.021], 0.012), 0.012);
    d = sd.join(d, sd.egg(q, [0.052, -0.036, -0.088], [0.0105, 0.021, 0.013]), 0.012);
    d = sd.cut(d, sd.egg(q, [0.0325, -0.0005, 0.016], [0.0198, 0.0168, 0.046]), 0.005);
    d = sd.cut(d, sd.join(sd.egg(q, [0.0058, -0.0345, 0.016], [0.0078, 0.0105, 0.04]), sd.egg(p, [0, -0.018, 0.016], [0.0052, 0.0125, 0.034]), 0.008), 0.003);
    d = sd.cut(d, sd.egg(q, [0.0845, 0.004, -0.04], [0.021, 0.034, 0.032]), 0.014);
    d = min(d, sd.tube(q, [[0.053, -0.018, -0.014], [0.0655, -0.0205, -0.036], [0.0655, -0.021, -0.066]], 0.0046, 0.0044));
    return sd.cut(d, sd.egg(p, [0, -0.075, -0.056], [0.03, 0.03, 0.03]), 0.012);
  } },
  jaw: { size: [0.062, 0.05, 0.062], center: [0, -0.066, -0.036], detail: 96, shape: (p) => {
    const q = side(p);
    let d = sd.tube(q, [[0.0545, -0.031, -0.073], [0.0525, -0.057, -0.068], [0.0475, -0.081, -0.057]], 0.0075, 0.009);
    d = sd.join(d, sd.rod(q, [0.0505, -0.034, -0.046], [0.05, -0.07, -0.05], 0.004, 0.008), 0.012);
    d = sd.join(d, sd.tube(q, [[0.0475, -0.081, -0.057], [0.04, -0.09, -0.03], [0.026, -0.096, -0.005], [0.011, -0.099, 0.0065], [0, -0.0995, 0.008]], 0.0088, 0.0095), 0.01);
    d = sd.join(d, sd.tube(q, [[0.036, -0.081, -0.028], [0.023, -0.085, -0.004], [0, -0.087, 0.0055]], 0.0052), 0.01);
    return sd.join(d, sd.egg(p, [0, -0.106, 0.0095], [0.016, 0.007, 0.0075]), 0.01);
  } },
  // Origin in the middle between the hip joints.
  pelvis: { size: [0.15, 0.125, 0.105], center: [0, 0.018, -0.022], detail: 120, shape: (p) => {
    const q = side(p), wing = sd.egg(q, [0.083, 0.062, -0.03], [0.058, 0.076, 0.066]);
    let d = sd.cut(wing, sd.egg(q, [0.062, 0.082, -0.004], [0.06, 0.092, 0.068]), 0.008);
    d = sd.join(d, sd.ball(q, [0.092, 0.002, -0.002], 0.029), 0.016);
    d = sd.join(d, sd.rod(q, [0.09, 0.0, 0.004], [0.017, -0.034, 0.052], 0.0125, 0.0105), 0.012);
    d = sd.join(d, sd.rod(q, [0.088, -0.012, -0.012], [0.066, -0.078, -0.022], 0.0165, 0.0155), 0.014);
    d = sd.join(d, sd.rod(q, [0.064, -0.08, -0.018], [0.017, -0.05, 0.048], 0.009, 0.0085), 0.01);
    d = sd.join(d, sd.egg(p, [0, -0.04, 0.053], [0.017, 0.017, 0.009]), 0.008);
    d = sd.cut(d, sd.ball(q, [0.106, 0, 0.004], 0.0255), 0.004);
    let s = sd.join(sd.egg(p, [0, 0.062, -0.058], [0.047, 0.032, 0.022]), sd.egg(p, [0, 0.012, -0.084], [0.03, 0.042, 0.015]), 0.03);
    s = sd.join(s, sd.rod(p, [0, -0.028, -0.086], [0, -0.054, -0.07], 0.0085, 0.0045), 0.014);
    for (const y of [0.054, 0.03, 0.008, -0.012]) s = sd.cut(s, sd.rod(q, [0.018 - (0.054 - y) * 0.08, y, -0.02], [0.018 - (0.054 - y) * 0.08, y, -0.13], 0.0034), 0.004);
    return sd.join(d, s, 0.012);
  } },
  // The person's left shoulder blade: origin at the shoulder joint, its plate runs towards the spine (-x).
  blade: { size: [0.07, 0.092, 0.045], center: [-0.048, -0.05, -0.034], detail: 88, shape: (p) => {
    // Corners: top near the spine, bottom tip, shoulder.
    const A = [-0.1, 0.014], B = [-0.088, -0.124], C = [-0.016, -0.004], edge = (m, n) => ((p[0] - m[0]) * (n[1] - m[1]) - (p[1] - m[1]) * (n[0] - m[0])) / hypot(n[0] - m[0], n[1] - m[1]);
    const inside = max(edge(A, B), edge(B, C), edge(C, A)) - 0.006, bow = -0.018 + p[0] * 0.42 - 0.012 * (1 - ((p[1] + 0.05) / 0.08) ** 2);
    let d = max(inside, abs(p[2] - bow) - 0.0024) * 0.8;
    d = sd.join(d, sd.tube(p, [[-0.02, -0.008, -0.026], [-0.09, -0.12, -0.054]], 0.0055, 0.0045), 0.008); d = sd.join(d, sd.tube(p, [[-0.1, 0.012, -0.058], [-0.092, -0.12, -0.056]], 0.0038), 0.006);
    d = sd.join(d, sd.rod(p, [-0.012, -0.002, -0.006], [-0.03, -0.012, -0.03], 0.0155, 0.01), 0.014);
    d = sd.join(d, sd.tube(p, [[-0.1, -0.012, -0.07], [-0.05, 0.004, -0.058], [-0.008, 0.02, -0.032], [0.012, 0.0285, -0.006]], 0.0045, 0.0085), 0.009);
    return sd.join(d, sd.tube(p, [[-0.03, 0.002, -0.02], [-0.028, 0.017, 0.0], [-0.016, 0.013, 0.018]], 0.006, 0.0055), 0.008);
  } },
  breastbone: { size: [0.03, 0.108, 0.016], center: [0, -0.09, 0], detail: 84, shape: (p) => {
    let d = sd.box(p, [0, -0.02, 0], [0.0255 - p[1] * -0.12, 0.022, 0.0058], 0.006); d = sd.join(d, sd.box(p, [0, -0.098, 0], [0.0135 + max(0, -p[1] - 0.05) * 0.07, 0.054, 0.0048], 0.005), 0.012);
    d = sd.cut(d, sd.ball(p, [0, 0.012, 0], 0.013), 0.006); return sd.join(d, sd.rod(p, [0, -0.15, 0], [0, -0.184, 0.002], 0.0062, 0.003), 0.01);
  } },
};
const shape = (film, name) => (film.boneShapes ||= {})[name] ||= (() => { const s = SHAPES[name], g = sculpt(film, s.shape, { size: s.size, center: s.center, detail: s.detail }).geometry.toNonIndexed(); g.deleteAttribute('uv'); return g; })();

// ---- building blocks -------------------------------------------------------------------
const plain = (g) => { const n = g.index ? g.toNonIndexed() : g; n.deleteAttribute('uv'); return n; };
// A long bone from a to b: thick ends, slim shaft, rounded tips.
function shaft(a, b, r1, r2, middle, flare = 0.11) {
  const L = a.distanceTo(b), pts = [], n = 26;
  for (let i = 0; i <= n; i++) {
    const t = (1 - cos((PI * i) / n)) / 2, y = t * L, r = middle + (r1 - middle) * exp(-((t / flare) ** 2)) + (r2 - middle) * exp(-(((1 - t) / flare) ** 2));
    const cap = min(1, Math.sqrt(max(0, 1 - max(0, 1 - y / (r1 * 0.8)) ** 2)), Math.sqrt(max(0, 1 - max(0, 1 - (L - y) / (r2 * 0.8)) ** 2)));
    pts.push(new THREE.Vector2(i === 0 || i === n ? 0 : r * cap, y));
  }
  const g = plain(new THREE.LatheGeometry(pts, 14));
  return g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, b.clone().sub(a).normalize())).translate(a.x, a.y, a.z);
}
const egg = (c, rx, ry, rz, turn = null) => { const g = plain(new THREE.SphereGeometry(1, 18, 12)).scale(rx, ry, rz); if (turn) g.applyQuaternion(turn); return g.translate(c.x, c.y, c.z); };
// A flat, slightly oval rod through points: ribs, cartilage, collar bones.
function strap(points, r, flat = 0.62, steps = 30) {
  const curve = new THREE.CatmullRomCurve3(points), g = new THREE.TubeGeometry(curve, steps, 1, 9), p = g.attributes.position, c = vec(), t = vec(), o = vec(), up = vec();
  for (let i = 0; i <= steps; i++) {
    curve.getPointAt(i / steps, c); curve.getTangentAt(i / steps, t); up.copy(UP).addScaledVector(t, -t.y).normalize();
    for (let j = 0; j <= 9; j++) { const k = i * 10 + j; o.fromBufferAttribute(p, k).sub(c); const v = o.dot(up); o.addScaledVector(up, -v).multiplyScalar(r * flat).addScaledVector(up, v * r); p.setXYZ(k, c.x + o.x, c.y + o.y, c.z + o.z); }
  }
  g.computeVertexNormals();
  const ends = [[0, points[0]], [1, points.at(-1)]].map(([, q]) => egg(q, r * 0.75, r, r * 0.75));
  return mergeGeometries([plain(g), ...ends]);
}

// ---- the skeleton ------------------------------------------------------------------------
// const bones = k.skeleton(guy); in draw: bones.on = true (with k.ghost(guy).on = true for an X-ray).
export function skeleton(film, person, { color = '#dccfb4', glow = 0.2 } = {}) {
  person.reset();
  const root = person.root, shown = root.visible, J = {}, parts = new Map(), THIN = '#b7cfd9';
  root.visible = true; root.updateWorldMatrix(true, true);
  const back = root.matrixWorld.clone().invert();
  for (const [name, b] of Object.entries(person.bones)) J[name.replace('Bip01_', '')] = vec().setFromMatrixPosition(b.matrixWorld).applyMatrix4(back);
  const b = (J.Neck.y - J.Pelvis.y) / 0.626, u = J.LEye.x / 0.032, eye = J.LEye.clone().setX(0);
  // put('thigh', 'L_Thigh', geometry): geometry in the person's own space, carried by that joint.
  const put = (part, joint, ...list) => { const key = `${part}|${person.bones[`Bip01_${joint}`] ? joint : 'Pelvis'}`; if (!parts.has(key)) parts.set(key, []); parts.get(key).push(...list); };
  // The spine is shared by its joints: every vertebra follows the two nearest ones, so the back curves instead of breaking.
  const line = ['Pelvis', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head'], supple = new Map(), curl = (part, y, g) => {
    let i = 0; while (i < 4 && y > (J[line[i + 1]].y + J[line[i + 2]].y) / 2) i++;
    const w = THREE.MathUtils.smoothstep(y, J[line[i + 1]].y - 0.072 * b, J[line[i + 1]].y + 0.072 * b), n = g.attributes.position.count, at = new Uint16Array(n * 4), much = new Float32Array(n * 4);
    for (let k = 0; k < n; k++) { at[k * 4] = i; at[k * 4 + 1] = i + 1; much[k * 4] = 1 - w; much[k * 4 + 1] = w; }
    g.setAttribute('skinIndex', new THREE.BufferAttribute(at, 4)); g.setAttribute('skinWeight', new THREE.BufferAttribute(much, 4));
    if (!supple.has(part)) supple.set(part, []); supple.get(part).push(g);
  };
  const placed = (name, at, k, flip = false) => { const g = shape(film, name).clone().scale(flip ? -k : k, k, k).translate(at.x, at.y, at.z); if (flip) { for (const a of Object.values(g.attributes)) for (let i = 0; i < a.count; i += 3) { const x = [a.getX(i + 1), a.getY(i + 1), a.getZ(i + 1)]; a.setXYZ(i + 1, a.getX(i + 2), a.getY(i + 2), a.getZ(i + 2)); a.setXYZ(i + 2, ...x); } } return g; };

  // Head. The teeth stand on two arches.
  put('skull', 'Head', placed('skull', eye, u)); put('jaw', 'Head', placed('jaw', eye, u));
  for (const [x, y, z, a, c, d] of [[0.0325, -0.0005, -0.0135, 0.0186, 0.0158, 0.0075], [-0.0325, -0.0005, -0.0135, 0.0186, 0.0158, 0.0075], [0, -0.029, -0.008, 0.0125, 0.0185, 0.006]]) put('hollow', 'Head', egg(vec(x, y, z).multiplyScalar(u).add(eye), a * u, c * u, d * u));
  for (const [part, y, tall, w] of [['teeth', -0.0735, 0.0052, 0.0265], ['teeth', -0.0815, 0.0048, 0.0248]]) for (let i = 0; i < 14; i++) {
    const a = ((i - 6.5) / 6.5) * 1.42, wide = 0.0024 + abs(i - 6.5) * 0.00022, x = sin(a) * w, z = -0.0245 + cos(a) * 0.0335 * (y < -0.08 ? 0.965 : 1), g = plain(new THREE.SphereGeometry(1, 10, 8)).scale(wide, tall, 0.0028); g.rotateY(a * 0.9); put(part, 'Head', g.translate(x, y, z).scale(u, u, u).translate(eye.x, eye.y, eye.z));
  }

  // Spine: the natural double curve, behind the joints of the rig.
  const chain = [J.Pelvis, J.Spine, J.Spine1, J.Spine2, J.Neck, J.Head], rigZ = (y) => { for (let i = 0; i < 5; i++) if (y <= chain[i + 1].y || i === 4) return mix(chain[i].z, chain[i + 1].z, max(0, (y - chain[i].y) / (chain[i + 1].y - chain[i].y))); return 0; };
  const curve = new THREE.CatmullRomCurve3([[0.13, -0.03], [0.23, -0.021], [0.39, -0.034], [0.5, -0.049], [0.68, -0.064], [0.93, -0.044], [0.98, -0.033], [1.06, -0.016], [1.165, -0.024]].map(([t, z]) => { const y = J.Pelvis.y + t * 0.626 * b; return vec(0, y, rigZ(y) + z * b); }));
  const heights = []; { let h = 0; for (let i = 0; i < 24; i++) { const s = i < 5 ? mix(0.0335, 0.0295, i / 4) : i < 17 ? mix(0.0275, 0.021, (i - 5) / 11) : mix(0.0195, 0.0165, (i - 17) / 6); heights.push([h, s]); h += s; } for (const e of heights) { e[0] = (e[0] + e[1] / 2) / h; e[1] *= b * (curve.getLength() / b / h); } }
  const T = [];
  heights.forEach(([t, h], i) => {
    const c = curve.getPointAt(t), way = curve.getTangentAt(t), turn = new THREE.Quaternion().setFromUnitVectors(UP, way), low = i < 5, chest = i >= 5 && i < 17, r = (low ? mix(0.0235, 0.021, i / 4) : chest ? mix(0.0195, 0.0145, (i - 5) / 11) : mix(0.0125, 0.0105, (i - 17) / 6)) * b;
    const part = low ? 'lower back' : chest ? 'spine' : 'neck', set = [];
    const barrel = [[0, -0.37], [0.93, -0.37], [1, -0.33], [0.86, 0], [1, 0.33], [0.93, 0.37], [0, 0.37]].map(([x, y]) => new THREE.Vector2(x * r, y * h));
    set.push(plain(new THREE.LatheGeometry(barrel, 20)).scale(1.12, 1, 0.84));
    const rear = r * 0.84, long = (low ? 0.03 : chest ? 0.036 : i === 17 ? 0.03 : 0.018) * b, sink = low ? 0.1 : chest ? 0.75 : 0.35;
    for (const s of [-1, 1]) { set.push(shaft(vec(s * r * 0.55, 0.05 * h, -rear * 0.7), vec(s * r * 0.35, 0, -rear - 0.012 * b), 0.0045 * b, 0.0045 * b, 0.004 * b)); set.push(shaft(vec(s * r * 0.5, 0, -rear * 0.95), vec(s * (r + (low ? 0.021 : chest ? 0.019 : 0.009) * b), 0.002 * b, -rear - (chest ? 0.014 : 0.003) * b), 0.004 * b, 0.0042 * b, 0.0033 * b)); }
    set.push(shaft(vec(0, 0, -rear - 0.007 * b), vec(0, -long * sink, -rear - 0.007 * b - long * (1 - sink * 0.35)), 0.0055 * b, 0.0045 * b, 0.0036 * b).scale(low ? 1.0 : 0.9, 1, 1));
    for (const g of set) curl(part, c.y, g.applyQuaternion(turn).translate(c.x, c.y, c.z));
    if (i < 23) { const n = heights[i + 1], q = curve.getPointAt((t * n[1] + n[0] * h) / (h + n[1])); curl('discs', q.y, plain(new THREE.CylinderGeometry(r * 1.0, r * 1.0, h * 0.26, 22)).scale(1.1, 1, 0.83).applyQuaternion(turn).translate(q.x, q.y, q.z)); }
    if (chest) T.unshift({ c, r: r * 1.1 });
  });
  put('pelvis', 'Pelvis', placed('pelvis', J.L_Thigh.clone().setX(0), (J.L_Thigh.x / 0.088 + b) / 2));

  // Rib cage. The chest of the rig decides how far the front stands out.
  const top = vec(0, J.Neck.y - 0.094 * b, rigZ(J.Neck.y - 0.09 * b) + 0.05 * b), tilt = 0.24, breast = (y) => vec(0, y, top.z + (top.y - y) * tilt);
  put('breastbone', 'Spine2', shape(film, 'breastbone').clone().rotateX(-Math.atan(tilt)).scale(b, b, b).translate(top.x, top.y + 0.004 * b, top.z));
  const WIDE = [0.06, 0.09, 0.111, 0.124, 0.133, 0.139, 0.142, 0.142, 0.138, 0.128, 0.11, 0.078], DROP = [0.034, 0.052, 0.064, 0.074, 0.083, 0.09, 0.096, 0.098, 0.092, 0.08, 0.05, 0.03];
  for (const s of [1, -1]) {
    let last = null;
    for (let i = 0; i < 12; i++) {
      const v = T[i], w = WIDE[i] * b, drop = DROP[i] * b, joint = i > 9 ? 'Spine1' : 'Spine2', front = i < 7 ? breast(top.y - (0.012 + i * 0.0225) * b) : breast(top.y - 0.155 * b), z0 = v.c.z - v.r * 0.5, zf = front.z + (i < 7 ? 0.004 : -0.004 - (i - 7) * 0.012) * b, far = [150, 150, 148, 146, 143, 138, 132, 124, 114, 104, 88, 62][i] * PI / 180, start = 0.24, list = [];
      const half = (zf - z0) / 2 + 0.013 * b, mid = (zf + z0) / 2 - 0.009 * b;
      list.push(vec(s * v.r * 0.95, v.c.y + 0.004 * b, v.c.z - v.r * 0.55));
      for (let a = start; a <= far + 1e-6; a += (far - start) / 9) list.push(vec(s * w * sin(a) ** 0.86, v.c.y - drop * (a / PI) ** 1.35 + 0.004 * b, mid - half * cos(a)));
      put('ribs', joint, strap(list, (i === 0 ? 0.0072 : 0.0064) * b));
      const end = list.at(-1), before = list.at(-2), on = end.clone().add(end.clone().sub(before).multiplyScalar(0.9));
      if (i < 7) put('cartilage', joint, strap([end, on.lerp(front, 0.25), vec(s * 0.034 * b, front.y - (i > 3 ? 0.012 : 0.002) * b, front.z - 0.001 * b), vec(s * (i ? 0.016 : 0.022) * b, front.y, front.z)], 0.0058 * b, 0.7, 14));
      else if (i < 10) put('cartilage', joint, strap([end, on.lerp(last, 0.35), last], 0.0054 * b, 0.7, 12));
      last = i < 6 ? null : i === 6 ? vec(s * 0.05 * b, front.y - 0.02 * b, front.z - 0.004 * b) : end.clone().lerp(last, 0.5);
    }
  }

  // Limbs.
  for (const S of ['L', 'R']) {
    const s = S === 'L' ? 1 : -1, P = (n) => J[`${S}_${n}`], shoulder = P('UpperArm'), elbow = P('Forearm'), wrist = P('Hand');
    put(`${S} shoulder blade`, `${S}_Clavicle`, placed('blade', shoulder.clone().add(vec(s * -0.006 * b, 0.004 * b, -0.002 * b)), b, s < 0));
    put(`${S} collarbone`, `${S}_Clavicle`, strap([vec(s * 0.02 * b, top.y + 0.003 * b, top.z + 0.002 * b), vec(s * 0.062 * b, top.y + 0.012 * b, top.z + 0.008 * b), vec(s * 0.12 * b, top.y + 0.022 * b, mix(top.z, shoulder.z, 0.55)), shoulder.clone().add(vec(s * 0.0 * b, 0.031 * b, -0.002 * b))], 0.0066 * b, 0.9, 26));
    const arm = elbow.clone().sub(shoulder).normalize(), out = P('Finger4').clone().sub(P('Finger1')), across = out.clone().addScaledVector(arm, -out.dot(arm)).normalize();
    put(`${S} upper arm`, `${S}_UpperArm`, egg(shoulder.clone().addScaledVector(arm, 0.006 * b), 0.0215 * b, 0.0215 * b, 0.0215 * b), shaft(shoulder.clone().addScaledVector(arm, 0.004 * b), elbow.clone().addScaledVector(arm, -0.004 * b), 0.0195 * b, 0.0175 * b, 0.0105 * b, 0.12), egg(elbow.clone().addScaledVector(across, 0.014 * b), 0.0125 * b, 0.0125 * b, 0.0125 * b), egg(elbow.clone().addScaledVector(across, -0.014 * b), 0.0125 * b, 0.0125 * b, 0.0125 * b));
    const fore = wrist.clone().sub(elbow).normalize(), apart = out.clone().addScaledVector(fore, -out.dot(fore)).normalize();
    put(`${S} forearm`, `${S}_Forearm`, shaft(elbow.clone().addScaledVector(fore, 0.012 * b).addScaledVector(apart, -0.011 * b), wrist.clone().addScaledVector(fore, -0.012 * b).addScaledVector(apart, -0.009 * b), 0.0105 * b, 0.0145 * b, 0.0066 * b, 0.1), shaft(elbow.clone().addScaledVector(fore, -0.016 * b).addScaledVector(apart, 0.008 * b), wrist.clone().addScaledVector(fore, -0.014 * b).addScaledVector(apart, 0.014 * b), 0.0135 * b, 0.0078 * b, 0.0062 * b, 0.13));
    // Hand: wrist stones, palm bones, finger bones.
    const palm = P('Finger2').clone().sub(wrist).normalize(), h = P('Finger2').distanceTo(wrist) / 0.095, wide = out.clone().addScaledVector(palm, -out.dot(palm)).normalize();
    for (let i = 0; i < 8; i++) put(`${S} hand`, `${S}_Hand`, egg(wrist.clone().addScaledVector(palm, ((i < 4 ? 0.001 : 0.0135) + sin(i * 5.1) * 0.0018) * h).addScaledVector(wide, ((i % 4) - 1.5) * 0.0106 * h), (0.0078 + sin(i * 3.7) * 0.0012) * h, (0.0084 + cos(i * 2.9) * 0.0012) * h, 0.0076 * h));
    for (let f = 0; f < 5; f++) {
      const chainOf = [P(`Finger${f}`), P(`Finger${f}1`), P(`Finger${f}2`)], k = (f ? 1 : 1.2) * h; if (chainOf.some((p) => !p)) continue;
      const tip = chainOf[2].clone().add(chainOf[2].clone().sub(chainOf[1]).multiplyScalar(f ? 0.95 : 0.85));
      if (f) put(`${S} hand`, `${S}_Hand`, shaft(wrist.clone().addScaledVector(palm, 0.022 * h).addScaledVector(wide, (f - 2.5) * 0.0118 * h), chainOf[0].clone(), 0.0062 * h, 0.0072 * h, 0.0042 * h, 0.14));
      put(`${S} hand`, `${S}_Finger${f}`, shaft(chainOf[0], chainOf[1], 0.0064 * k, 0.0054 * k, 0.004 * k, 0.16)); put(`${S} hand`, `${S}_Finger${f}1`, shaft(chainOf[1], chainOf[2], 0.0054 * k, 0.0046 * k, 0.0035 * k, 0.17)); put(`${S} hand`, `${S}_Finger${f}2`, shaft(chainOf[2], tip, 0.0046 * k, 0.0038 * k, 0.0029 * k, 0.18));
    }
    const hip = P('Thigh'), knee = P('Calf'), ankle = P('Foot'), toe = P('Toe0'), leg = hip.y - knee.y, l = leg / 0.4, turn = hip.clone().add(vec(s * 0.046 * l, -0.03 * l, -0.006 * l)), low = knee.clone().add(vec(0, 0.012 * l, 0));
    put(`${S} thigh`, `${S}_Thigh`, egg(hip, 0.0235 * l, 0.0235 * l, 0.0235 * l), shaft(hip, turn, 0.0165 * l, 0.018 * l, 0.0135 * l, 0.2), egg(turn.clone().add(vec(s * 0.004 * l, 0.006 * l, 0)), 0.0175 * l, 0.024 * l, 0.019 * l), shaft(turn, low, 0.0185 * l, 0.021 * l, 0.0138 * l, 0.09), egg(low.clone().add(vec(0.021 * l, -0.008 * l, -0.004 * l)), 0.0195 * l, 0.0215 * l, 0.0265 * l), egg(low.clone().add(vec(-0.021 * l, -0.008 * l, -0.004 * l)), 0.0195 * l, 0.0215 * l, 0.0265 * l));
    const shin = knee.clone().add(vec(0, -0.026 * l, 0)), foot = ankle.clone().add(vec(0, 0.008 * l, 0));
    put(`${S} kneecap`, `${S}_Calf`, egg(knee.clone().add(vec(0, 0.012 * l, 0.035 * l)), 0.0185 * l, 0.0215 * l, 0.0095 * l));
    put(`${S} shin`, `${S}_Calf`, egg(shin.clone().add(vec(0, -0.004 * l, -0.002 * l)), 0.037 * l, 0.0135 * l, 0.026 * l), shaft(shin, foot, 0.029 * l, 0.019 * l, 0.0118 * l, 0.1), egg(foot.clone().add(vec(-s * 0.019 * l, -0.01 * l, 0)), 0.0085 * l, 0.0145 * l, 0.0115 * l), shaft(shin.clone().add(vec(s * 0.031 * l, -0.018 * l, -0.012 * l)), foot.clone().add(vec(s * 0.025 * l, -0.016 * l, -0.004 * l)), 0.0105 * l, 0.0105 * l, 0.0058 * l, 0.08));
    // Foot: heel, ankle stones, five long bones, toes.
    const f = toe.clone().sub(ankle).setY(0), n = f.length() / 0.138, forward = f.clone().normalize(), sideways = vec(forward.z, 0, -forward.x).multiplyScalar(s), floor = min(toe.y, 0.004), at = (go, x, y) => ankle.clone().setY(floor + y * n).addScaledVector(forward, go * n).addScaledVector(sideways, x * n), look = new THREE.Quaternion().setFromUnitVectors(vec(0, 0, 1), forward);
    put(`${S} foot`, `${S}_Foot`, egg(at(-0.032, 0.003, 0.034), 0.021 * n, 0.026 * n, 0.041 * n, look), egg(at(0.004, 0, 0.07), 0.0215 * n, 0.022 * n, 0.033 * n, look), egg(at(0.036, -0.01, 0.06), 0.02 * n, 0.0165 * n, 0.0125 * n, look), egg(at(0.032, 0.02, 0.042), 0.0135 * n, 0.0135 * n, 0.019 * n, look));
    for (let i = 0; i < 3; i++) put(`${S} foot`, `${S}_Foot`, egg(at(0.056, -0.022 + i * 0.0145, 0.056 - i * 0.005), 0.0088 * n, 0.012 * n, 0.012 * n, look));
    for (let i = 0; i < 5; i++) {
      const big = i === 0 ? 1.55 : 1, x = -0.024 + i * 0.0145, reach = [0.13, 0.136, 0.13, 0.121, 0.11][i], ball = at(reach, x * 1.15 - 0.002, 0.0135), t1 = [0.03, 0.026, 0.023, 0.02, 0.018][i], t2 = [0.026, 0.022, 0.02, 0.018, 0.016][i];
      put(`${S} foot`, `${S}_Foot`, shaft(at(0.064, x * 0.86, 0.05 - i * 0.006), ball, 0.0072 * n, 0.0066 * n * (i ? 1 : 1.3), 0.0043 * n * (i ? 1 : 1.5), 0.13));
      put(`${S} foot`, `${S}_Toe0`, shaft(ball.clone(), at(reach + t1, x * 1.18 - 0.002, 0.0125), 0.0056 * n * big, 0.0046 * n * big, 0.0034 * n * big, 0.2), shaft(at(reach + t1, x * 1.18 - 0.002, 0.0125), at(reach + t1 + t2, x * 1.2 - 0.002, 0.009), 0.0046 * n * big, 0.0036 * n * big, 0.0028 * n * big, 0.2));
    }
  }

  // One mesh per part and joint, one material per part so that single bones can light up.
  const materials = {}, meshes = [], tone = new THREE.Color(color);
  const hang = (object, joint) => { const bone = person.bones[`Bip01_${joint}`] || person.bones.Bip01_Pelvis; object.updateMatrix(); object.matrix.premultiply(root.matrixWorld).premultiply(bone.matrixWorld.clone().invert()); object.matrix.decompose(object.position, object.quaternion, object.scale); bone.add(object); object.visible = false; };
  const paint = (part) => (materials[part] ||= (() => { const soft = part === 'discs' || part === 'cartilage'; return new THREE.MeshPhysicalMaterial(part === 'hollow' ? { color: '#1c130d', roughness: 1 } : { color: soft ? THIN : part === 'teeth' ? '#f6f1e2' : tone, roughness: part === 'teeth' ? 0.25 : 0.6, clearcoat: 0.18, clearcoatRoughness: 0.45, emissive: soft ? THIN : tone, emissiveIntensity: 0.02 }); })());
  const keep = (mesh, part) => { mesh.name = `bone ${part}`; mesh.castShadow = true; mesh.frustumCulled = false; mesh.userData.inner = true; meshes.push(mesh); return mesh; };
  for (const [key, list] of parts) { const [part, joint] = key.split('|'); hang(keep(new THREE.Mesh(mergeGeometries(list), paint(part)), part), joint); }
  const joints = line.map((n) => person.bones[`Bip01_${n}`]), frame = new THREE.Skeleton(joints, joints.map((o) => o.matrixWorld.clone().invert()));
  for (const [part, list] of supple) { const m = keep(new THREE.SkinnedMesh(mergeGeometries(list), paint(part)), part); m.visible = false; root.add(m); m.updateMatrixWorld(true); m.bind(frame, root.matrixWorld.clone()); }
  const skin = []; person.model.traverse((o) => { if (o.isMesh && !meshes.includes(o)) skin.push(o); });
  person.reset(); root.visible = shown;

  // Organs in their places: [joint, x, y, z, scale], x towards the person's left, y up from the hips, z forward of the spine curve.
  const PLACES = { brain: ['Head'], heart: ['Spine2', 0.012, 0.415, 0.022, 0.92], lungs: ['Spine2', 0, 0.42, -0.012, 0.86], liver: ['Spine1', -0.028, 0.292, 0.02, 0.86], stomach: ['Spine1', 0.028, 0.268, 0.022, 0.72], kidneys: ['Spine', 0.052, 0.225, -0.05, 0.85], intestine: ['Pelvis', 0, 0.115, 0.022, 1] };
  const organs = {};
  let on = false, alone = false;
  const lit = new Set(), show = () => { for (const m of meshes) { m.visible = on; if (!lit.has(m.material) && m.material !== materials.hollow) m.material.emissiveIntensity = alone ? 0.02 : glow; } for (const o of Object.values(organs)) o.visible = !!o.userData.shown; };
  const saved = Object.entries(materials).map(([, m]) => [m, m.color.clone(), m.emissive.clone(), m.emissiveIntensity]);
  const pick = (name) => { const hits = Object.entries(materials).filter(([k]) => k === name || k.replace(/^[LR] /, '') === name).map(([, m]) => m); if (!hits.length) throw new Error(`There is no bone called "${name}". Bones: ${[...new Set(Object.keys(materials).map((k) => k.replace(/^[LR] /, '')))].join(', ')}; "L hand" or "R hand" for one side.`); return hits; };
  film.effects.push(() => { on = alone = false; lit.clear(); for (const o of Object.values(organs)) { o.userData.shown = false; o.position.copy(o.userData.at[0]); o.quaternion.copy(o.userData.at[1]); o.scale.copy(o.userData.at[2]); } for (const o of skin) o.visible = o.name !== 'outline'; for (const [m, c, e, i] of saved) { m.color.copy(c); m.emissive.copy(e); m.emissiveIntensity = i; m.visible = true; } show(); });
  return {
    materials, meshes,
    get on() { return on; }, set on(v) { on = !!v; show(); },
    // Only the bones, without the body around them.
    get alone() { return alone; }, set alone(v) { alone = !!v; on = on || alone; show(); for (const o of skin) if (o.name !== 'outline') o.visible = !alone; },
    // Lets one bone glow: light('ribs'), light('L thigh', '#ff3b30', 2).
    light(name, tint = '#ff3b30', power = 1.4) { for (const m of pick(name)) { lit.add(m); m.emissive.set(tint); m.emissiveIntensity = power; m.color.lerp(new THREE.Color(tint), 0.5); } return this; },
    // Takes a bone away for this frame, for example the skull to show the brain.
    hide(name) { for (const m of pick(name)) m.visible = false; if (name === 'skull') materials.hollow.visible = false; return this; },
    // An organ at its place inside this body. Move, scale or recolour it in draw; it returns to its place on the next frame.
    organ(name) {
      if (organs[name]) { organs[name].userData.shown = true; organs[name].visible = true; return organs[name]; }
      const spec = PLACES[name]; if (!spec) throw new Error(`There is no place for "${name}". Organs: ${Object.keys(PLACES).join(', ')}.`);
      const pose = Object.fromEntries(Object.entries(person.bones).map(([k, o]) => [k, [o.quaternion.clone(), o.position.clone()]])), place = [root.position.clone(), root.quaternion.clone(), person.body.position.clone(), person.body.quaternion.clone()];
      for (const [k, o] of Object.entries(person.bones)) { o.quaternion.copy(person.rest[k].q); o.position.copy(person.rest[k].p); }
      root.position.set(0, 0, 0); root.quaternion.identity(); person.body.position.set(0, 0, 0); person.body.quaternion.identity(); root.updateWorldMatrix(true, true);
      const o = new THREE.Group(), [joint, x, y, z, k] = spec;
      if (name === 'brain') { o.add(organ(film, 'brain')); o.scale.setScalar(0.83 * u); o.position.set(0, eye.y + 0.05 * u, eye.z - 0.079 * u); }
      else if (name === 'kidneys') for (const q of [1, -1]) { const m = organ(film, 'kidney'); m.scale.x = q; m.material.side = THREE.DoubleSide; m.position.set(q * -0 + q * x, 0, 0); m.rotation.y = q > 0 ? PI : 0; m.scale.x = 1; o.add(m); }
      else o.add(name === 'intestine' ? intestine(film) : organ(film, name));
      if (name !== 'brain') { const h = J.Pelvis.y + y * b; o.scale.setScalar(k * b); o.position.set(name === 'kidneys' ? 0 : x * b, h, rigZ(h) + z * b); }
      hang(o, joint); o.userData.at = [o.position.clone(), o.quaternion.clone(), o.scale.clone()]; o.userData.shown = true; o.visible = true; o.traverse((m) => { if (m.isMesh) { m.frustumCulled = false; m.userData.inner = true; } });
      for (const [q, [turn, at]] of Object.entries(pose)) { person.bones[q].quaternion.copy(turn); person.bones[q].position.copy(at); }
      root.position.copy(place[0]); root.quaternion.copy(place[1]); person.body.position.copy(place[2]); person.body.quaternion.copy(place[3]); root.updateWorldMatrix(true, true);
      return (organs[name] = o);
    },
  };
}
