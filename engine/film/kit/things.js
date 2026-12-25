// Ready-made subjects and effects. Everything is a pure function of time.
import * as THREE from 'three';
import { point } from './people.js';

const dummy = new THREE.Object3D();
const tint = new THREE.Color();

// Real grass blades. Dense near `around`, none outside.
export function grass(film, { around = [0, 0, 0], spread = 7, count = 42000, height = 0.11, box = null, skip = null, seed = 5, colors = ['#2f5a17', '#5d8a2c', '#86a845'] } = {}) {
  const blade = new THREE.BufferGeometry();
  blade.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, -0.36, 0.5, 0.12, 0.36, 0.5, 0.12, 0, 1, 0.42], 3));
  blade.setIndex([0, 1, 2, 2, 1, 3, 2, 3, 4]);
  blade.setAttribute('normal', new THREE.Float32BufferAttribute([0, 1, 0.4, 0, 1, 0.4, 0, 1, 0.3, 0, 1, 0.3, 0, 1, 0.1], 3));
  const m = new THREE.InstancedMesh(blade, new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: 0.75 }), count);
  const r = film.random(seed), c = point(around), a = colors.map((x) => new THREE.Color(x));
  for (let i = 0; i < count; i++) {
    let x, z;
    if (box) { x = r(-box[0] / 2, box[0] / 2) * (r() < 0.7 ? 0.35 : 1); z = -(r() ** 1.6) * box[1]; if (skip && x > skip[0] && x < skip[1] && z > -(skip[1] - skip[0])) x += skip[1] - skip[0]; } else { const q = Math.sqrt(r()) * spread, t = r(0, 6.283); x = Math.cos(t) * q; z = Math.sin(t) * q; }
    const h = height * (0.55 + r() * 0.8);
    dummy.position.set(c.x * (box ? 0 : 1) + x, c.y, (box ? 0 : c.z) + z);
    dummy.rotation.set(r(-0.25, 0.25), r(0, 6.283), r(-0.25, 0.25));
    dummy.scale.set(0.006 + r() * 0.006, h, h * 0.8);
    dummy.updateMatrix(); m.setMatrixAt(i, dummy.matrix);
    const k = r() * 1.999, j = Math.floor(k); m.setColorAt(i, tint.copy(a[j]).lerp(a[j + 1], k - j));
  }
  m.receiveShadow = true; m.castShadow = false; m.frustumCulled = false; m.name = 'grass';
  return m;
}

// Many copies of one object. place(i, t, o) sets o.position / o.rotation / o.scale and may return a colour; return false to hide it.
export function swarm(film, geometry, material, count, place) {
  const m = new THREE.InstancedMesh(geometry, material?.isMaterial ? material : film.paint(material), count);
  m.castShadow = m.receiveShadow = true; m.frustumCulled = false;
  const update = (t = 0) => {
    for (let i = 0; i < count; i++) {
      dummy.position.set(0, 0, 0); dummy.rotation.set(0, 0, 0); dummy.scale.set(1, 1, 1);
      const c = place(i, t, dummy);
      if (c === false) dummy.scale.set(0, 0, 0);
      dummy.updateMatrix(); m.setMatrixAt(i, dummy.matrix);
      if (c && c !== true) m.setColorAt(i, tint.set(c));
    }
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
    return m;
  };
  m.update = update;
  update(0);
  return m;
}

// ---- surfaces drawn in code ------------------------------------------------------
// A live 2D canvas on a surface: screens, signs, labels, faces of coins.
// draw(ctx, w, h, t). Call board.update(t) inside a shot to animate it.
export function board(film, draw, { width = 1, height = 0.6, px = 1024, glow = 0, rough = 0.5, curve = 0, clear = 0 } = {}) {
  const c = document.createElement('canvas');
  c.width = px; c.height = Math.round(px * height / width);
  const x = c.getContext('2d');
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 8;
  const m = new THREE.MeshPhysicalMaterial({ map, roughness: rough, clearcoat: clear, clearcoatRoughness: 0.05 });
  if (glow) { m.emissive = new THREE.Color(0xffffff); m.emissiveMap = map; m.emissiveIntensity = glow; m.color.set(0x111111); }
  const g = new THREE.PlaneGeometry(width, height, curve ? 32 : 1, 1);
  if (curve) { const p = g.attributes.position; for (let i = 0; i < p.count; i++) { const u = p.getX(i) / (width / 2); p.setZ(i, -curve * u * u); } g.computeVertexNormals(); }
  const mesh = new THREE.Mesh(g, m);
  mesh.receiveShadow = true;
  let last = null;
  mesh.update = (t = 0) => {
    const key = Math.round(t * 60);
    if (key === last) return mesh;
    last = key;
    x.save(); x.clearRect(0, 0, c.width, c.height); draw(x, c.width, c.height, t); x.restore();
    map.needsUpdate = true;
    return mesh;
  };
  mesh.update(0);
  return mesh;
}

function rounded(w, h, r) {
  const s = new THREE.Shape(), x = -w / 2, y = -h / 2;
  s.moveTo(x + r, y); s.lineTo(x + w - r, y); s.absarc(x + w - r, y + r, r, -Math.PI / 2, 0); s.lineTo(x + w, y + h - r); s.absarc(x + w - r, y + h - r, r, 0, Math.PI / 2);
  s.lineTo(x + r, y + h); s.absarc(x + r, y + h - r, r, Math.PI / 2, Math.PI); s.lineTo(x, y + r); s.absarc(x + r, y + r, r, Math.PI, Math.PI * 1.5);
  return s;
}

export function slab(film, w, h, d, r = 0.1, material = '#ffffff', bevel = null) {
  const b = bevel ?? Math.min(d * 0.35, r * 0.5);
  const g = new THREE.ExtrudeGeometry(rounded(w - b * 2, h - b * 2, Math.max(0.0001, r - b)), { depth: d - b * 2, bevelThickness: b, bevelSize: b, bevelSegments: 5, curveSegments: 18 });
  g.translate(0, 0, -(d - b * 2) / 2); g.computeVertexNormals();
  return film.mesh(g, material);
}

// A modern smartphone standing upright, screen towards +z. Real size is 7.2 x 14.9 cm; use size to enlarge.
// screen(ctx, w, h, t) paints the display. parts: glass, body, board, battery, lenses can be spread with phone.explode(0..1).
export function phone(film, { size = 1, color = '#2b3340', screen = null, glow = 1.15 } = {}) {
  const g = new THREE.Group(), W = 0.072, H = 0.149, D = 0.0078;
  const metal = film.paint('#aab4c2', { metal: 1, rough: 0.24 });
  const body = new THREE.Group(), frame = slab(film, W, H, D, 0.0122, metal), back = slab(film, W * 0.972, H * 0.986, 0.0008, 0.0112, film.paint(color, { rough: 0.32, clear: 0.6 }));
  back.position.z = -D / 2 - 0.00015; body.add(frame, back);
  const paint = screen || ((x, w, h, t) => {
    const a = x.createLinearGradient(0, 0, w, h); a.addColorStop(0, '#1b4dff'); a.addColorStop(0.5, '#7b2cff'); a.addColorStop(1, '#ff5e8a'); x.fillStyle = a; x.fillRect(0, 0, w, h);
    x.fillStyle = '#fff'; x.textAlign = 'center'; x.font = `600 ${w * 0.24}px Montserrat`; x.fillText('9:41', w / 2, h * 0.24); void t;
  });
  const display = board(film, (x, w, h, t) => {
    x.beginPath(); x.roundRect(0, 0, w, h, w * 0.14); x.clip(); x.save(); paint(x, w, h, t); x.restore();
    x.fillStyle = '#000'; x.beginPath(); x.roundRect(w / 2 - w * 0.15, h * 0.018, w * 0.3, h * 0.038, h * 0.02); x.fill();
  }, { width: W * 0.935, height: H * 0.968, px: 720, glow, rough: 0.12, clear: 1 });
  display.material.transparent = true;
  display.position.z = D / 2 + 0.0004;
  const bezel = slab(film, W * 0.978, H * 0.988, 0.0007, 0.0116, film.paint('#050608', { rough: 0.08, clear: 1 }));
  bezel.position.z = D / 2 - 0.0001;
  const front = new THREE.Group(); front.add(bezel, display);
  // Inside: board, battery, camera.
  const inside = new THREE.Group();
  const battery = slab(film, W * 0.5, H * 0.56, 0.0026, 0.002, film.paint('#1d2127', { rough: 0.5 })); battery.position.set(-W * 0.19, -H * 0.12, 0);
  const pcb = slab(film, W * 0.36, H * 0.6, 0.0012, 0.0015, film.paint('#0f5a3a', { rough: 0.45 })); pcb.position.set(W * 0.27, -H * 0.05, 0);
  inside.add(battery, pcb);
  const r = film.random(7), chipM = film.paint('#15181d', { rough: 0.35 }), gold = film.paint('#d8b25a', { metal: 1, rough: 0.25 });
  for (let i = 0; i < 16; i++) { const w = r(0.003, 0.011), h = r(0.003, 0.011); const m = film.mesh(new THREE.BoxGeometry(w, h, 0.0012), i % 4 ? chipM : gold); m.position.set(W * 0.27 + r(-0.0085, 0.0085), -H * 0.05 + r(-0.038, 0.038), 0.0012); inside.add(m); }
  const cams = new THREE.Group(), plate = slab(film, 0.036, 0.036, 0.0022, 0.009, film.paint(color, { rough: 0.25, clear: 1 }));
  plate.position.set(W * 0.23, H * 0.36, -D / 2 - 0.0014); cams.add(plate);
  const lensM = film.paint('#05070c', { rough: 0.05, clear: 1 });
  for (const [x, y] of [[-0.008, 0.008], [-0.008, -0.008], [0.0085, 0]]) {
    const ring = film.mesh(new THREE.CylinderGeometry(0.0072, 0.0072, 0.003, 40).rotateX(Math.PI / 2), metal), eye = film.mesh(new THREE.SphereGeometry(0.0062, 32, 16), lensM);
    ring.position.set(W * 0.23 + x, H * 0.36 + y, -D / 2 - 0.0032); eye.position.copy(ring.position); eye.position.z -= 0.0002; eye.scale.z = 0.35; cams.add(ring, eye);
  }
  g.add(front, body, inside, cams);
  inside.visible = false;
  g.scale.setScalar(size);
  Object.assign(g, { display, front, body, inside, cams, explode(k) { inside.visible = k > 0.001; front.position.z = 0.05 * k; inside.position.z = 0.018 * k; cams.position.z = -0.034 * k; back.position.z = -D / 2 - 0.00015 - 0.022 * k; return g; }, update(t) { display.update(t); return g; } });
  return g;
}

// ---- money -------------------------------------------------------------------------
const metalOf = { penny: '#c9713a', copper: '#c9713a', gold: '#f2b73c', silver: '#cfd6de' };
function coinFace(kind) {
  const S = 512, c = document.createElement('canvas'); c.width = c.height = S; const x = c.getContext('2d');
  x.fillStyle = '#808080'; x.fillRect(0, 0, S, S); x.translate(S / 2, S / 2);
  x.strokeStyle = '#ffffff'; x.lineWidth = 26; x.beginPath(); x.arc(0, 0, S / 2 - 15, 0, 7); x.stroke();
  x.lineWidth = 5; x.strokeStyle = '#d0d0d0'; x.beginPath(); x.arc(0, 0, S / 2 - 52, 0, 7); x.stroke();
  x.fillStyle = '#f4f4f4'; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.font = `900 ${kind === 'penny' ? 210 : 230}px Montserrat, Arial`; x.fillText(kind === 'penny' || kind === 'copper' ? '1¢' : '$', 0, 8);
  for (let i = 0; i < 24; i++) { x.save(); x.rotate((i / 24) * Math.PI * 2); x.translate(0, -(S / 2 - 34)); x.beginPath(); x.arc(0, 0, 4.5, 0, 7); x.fill(); x.restore(); }
  return c;
}
const coinMats = new Map();
function coinMaterials(film, kind) {
  if (!coinMats.has(kind)) {
    const h = coinFace(kind), bump = new THREE.CanvasTexture(h); bump.anisotropy = 8;
    const face = new THREE.MeshPhysicalMaterial({ color: metalOf[kind] || kind, metalness: 1, roughness: 0.28, bumpMap: bump, bumpScale: 2.2 });
    const edge = new THREE.MeshPhysicalMaterial({ color: metalOf[kind] || kind, metalness: 1, roughness: 0.34 });
    coinMats.set(kind, [edge, face, face]);
  }
  return coinMats.get(kind);
}
const coinShape = (r, d) => new THREE.CylinderGeometry(r, r, d, 56);
export function coin(film, kind = 'gold', { r = 0.012, d = null } = {}) {
  const m = new THREE.Mesh(coinShape(r, d ?? r * 0.16), coinMaterials(film, kind));
  m.castShadow = m.receiveShadow = true;
  return m;
}
// Stacks of coins. counts: how many in each stack. stack.fill(k) grows them from 0 to 1 (coins drop in).
export function coins(film, counts, { kind = 'gold', r = 0.012, gap = 2.5, columns = null, seed = 4 } = {}) {
  const list = [].concat(counts), d = r * 0.16, total = list.reduce((a, b) => a + b, 0), cols = columns || Math.ceil(Math.sqrt(list.length));
  const m = new THREE.InstancedMesh(coinShape(r, d), coinMaterials(film, kind), total);
  m.castShadow = m.receiveShadow = true; m.frustumCulled = false;
  const rnd = film.random(seed), slots = [];
  list.forEach((n, s) => { const cx = ((s % cols) - (cols - 1) / 2) * r * gap, cz = (Math.floor(s / cols) - (Math.ceil(list.length / cols) - 1) / 2) * r * gap; for (let i = 0; i < n; i++) slots.push([cx + rnd(-0.05, 0.05) * r, (i + 0.5) * d, cz + rnd(-0.05, 0.05) * r, rnd(0, 6.283), i / Math.max(1, n)]); });
  m.fill = (k = 1, drop = r * 6) => {
    slots.forEach(([x, y, z, a, o], i) => {
      const p = Math.min(1, Math.max(0, (k * 1.12 - o) / 0.12));
      dummy.position.set(x, y + (1 - p) ** 2 * drop, z); dummy.rotation.set((1 - p) * 1.1, a, (1 - p) * 0.7); dummy.scale.setScalar(p > 0 ? 1 : 0); dummy.updateMatrix(); m.setMatrixAt(i, dummy.matrix);
    });
    m.instanceMatrix.needsUpdate = true; return m;
  };
  m.height = Math.max(...list) * d;
  return m.fill(1);
}
let noteTex = null;
function noteTexture() {
  if (noteTex) return noteTex;
  const c = document.createElement('canvas'); c.width = 1024; c.height = 436; const x = c.getContext('2d');
  const g = x.createLinearGradient(0, 0, 1024, 436); g.addColorStop(0, '#c9d8b6'); g.addColorStop(0.5, '#e6ead2'); g.addColorStop(1, '#b9ceaa'); x.fillStyle = g; x.fillRect(0, 0, 1024, 436);
  x.strokeStyle = '#3d6b47'; x.lineWidth = 14; x.strokeRect(22, 22, 980, 392); x.lineWidth = 3; x.strokeRect(42, 42, 940, 352);
  for (let i = 0; i < 46; i++) { x.strokeStyle = 'rgba(61,107,71,0.22)'; x.lineWidth = 2; x.beginPath(); for (let u = 0; u <= 60; u++) { const px = 50 + u * 15.5, py = 218 + Math.sin(u * 0.26 + i * 0.2) * (10 + i * 3.6); if (u) x.lineTo(px, py); else x.moveTo(px, py); } x.stroke(); }
  x.fillStyle = '#e8ecd8'; x.beginPath(); x.ellipse(512, 218, 118, 150, 0, 0, 7); x.fill(); x.strokeStyle = '#2f5a3a'; x.lineWidth = 8; x.stroke();
  x.fillStyle = '#4b7a56'; x.beginPath(); x.arc(512, 182, 50, 0, 7); x.fill(); x.beginPath(); x.ellipse(512, 318, 86, 74, 0, Math.PI, 0); x.fill();
  x.fillStyle = '#27502f'; x.font = '900 92px Georgia, serif'; x.textBaseline = 'middle'; for (const [px, py, a] of [[66, 96, 'left'], [958, 96, 'right'], [66, 344, 'left'], [958, 344, 'right']]) { x.textAlign = a; x.fillText('100', px, py); }
  noteTex = new THREE.CanvasTexture(c); noteTex.colorSpace = THREE.SRGBColorSpace; noteTex.anisotropy = 8; return noteTex;
}
// One banknote, lying flat. bend curls it.
export function bill(film, { bend = 0.012, size = 1 } = {}) {
  const g = new THREE.PlaneGeometry(0.156, 0.066, 24, 6).rotateX(-Math.PI / 2), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) p.setY(i, Math.sin((p.getX(i) / 0.156 + 0.5) * Math.PI) * bend + Math.sin(p.getZ(i) * 40) * bend * 0.12);
  g.computeVertexNormals(); g.scale(size, size, size);
  const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ map: noteTexture(), roughness: 0.85, side: THREE.DoubleSide }));
  m.castShadow = m.receiveShadow = true; return m;
}
// Bundles of banknotes laid out in a block: [across, deep, high]. cash.fill(k) builds it up.
export function cash(film, [nx, nz, ny] = [1, 1, 1], { gap = 0.004, seed = 9 } = {}) {
  const w = 0.156, d = 0.066, h = 0.012, count = nx * nz * ny, side = document.createElement('canvas'); side.width = 256; side.height = 64;
  const x = side.getContext('2d'); x.fillStyle = '#dfe5d2'; x.fillRect(0, 0, 256, 64); const r = film.random(seed);
  for (let i = 0; i < 40; i++) { x.fillStyle = `rgba(${90 + r(0, 50)},${120 + r(0, 40)},${90 + r(0, 40)},${r(0.15, 0.5)})`; x.fillRect(0, r(0, 64), 256, r(0.6, 1.6)); }
  x.fillStyle = '#e9b949'; x.fillRect(104, 0, 48, 64);
  const sideMap = new THREE.CanvasTexture(side); sideMap.colorSpace = THREE.SRGBColorSpace;
  const topC = document.createElement('canvas'); topC.width = 1024; topC.height = 436; const y = topC.getContext('2d'); y.drawImage(noteTexture().image, 0, 0); y.fillStyle = '#e9b949'; y.fillRect(424, 0, 176, 436); y.fillStyle = '#7a5a10'; y.font = '800 54px Montserrat'; y.textAlign = 'center'; y.save(); y.translate(512, 218); y.rotate(Math.PI / 2); y.fillText('$10,000', 0, 18); y.restore();
  const topMap = new THREE.CanvasTexture(topC); topMap.colorSpace = THREE.SRGBColorSpace; topMap.anisotropy = 8;
  const s = new THREE.MeshStandardMaterial({ map: sideMap, roughness: 0.9 }), t = new THREE.MeshStandardMaterial({ map: topMap, roughness: 0.8 });
  const m = new THREE.InstancedMesh(new THREE.BoxGeometry(w, h, d), [s, s, t, t, s, s], count);
  m.castShadow = m.receiveShadow = true; m.frustumCulled = false;
  const slots = []; for (let j = 0; j < ny; j++) for (let k = 0; k < nz; k++) for (let i = 0; i < nx; i++) slots.push([(i - (nx - 1) / 2) * (w + gap) + r(-1, 1) * 0.0015, (j + 0.5) * h, (k - (nz - 1) / 2) * (d + gap) + r(-1, 1) * 0.0015, r(-0.03, 0.03)]);
  m.fill = (k = 1, drop = 0.25) => { slots.forEach(([a, b, c, e], i) => { const p = Math.min(1, Math.max(0, k * (count + 6) - i) / 6); dummy.position.set(a, b + (1 - p) ** 2 * drop, c); dummy.rotation.set(0, e, 0); dummy.scale.setScalar(p > 0 ? 1 : 0); dummy.updateMatrix(); m.setMatrixAt(i, dummy.matrix); }); m.instanceMatrix.needsUpdate = true; return m; };
  m.size = new THREE.Vector3(nx * (w + gap), ny * h, nz * (d + gap));
  return m.fill(1);
}

// ---- light and energy --------------------------------------------------------------
// Glowing line from a to b. beam.set(a, b, power) moves it.
export function beam(film, { color = '#39d0ff', width = 0.01, power = 6 } = {}) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 14, 1, true).translate(0, 0.5, 0).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(power), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
  const base = new THREE.Color(color);
  m.frustumCulled = false;
  m.set = (a, b, p = power, w = width) => { const A = point(a), B = point(b); m.position.copy(A); m.lookAt(B); m.scale.set(w, w, Math.max(1e-4, A.distanceTo(B))); m.material.color.copy(base).multiplyScalar(p); m.visible = p > 0; return m; };
  return m;
}

// Tube along points that can draw itself: path.grow(0..1). Good for cables, routes, nerves, pipes, trails.
export function path(film, points, { r = 0.02, color = '#ffd60a', glow = 0, closed = false, rough = 0.4, steps = null } = {}) {
  const curve = new THREE.CatmullRomCurve3(points.map((p) => point(p)), closed), n = steps || Math.max(40, points.length * 24);
  const g = new THREE.TubeGeometry(curve, n, r, 12, closed), m = film.mesh(g, glow ? new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(glow) }) : film.paint(color, { rough }));
  m.curve = curve; m.at = (k) => curve.getPointAt(Math.min(1, Math.max(0, k)));
  m.grow = (k, from = 0) => { const a = Math.floor(from * n) * 72, b = Math.floor(Math.min(1, Math.max(0, k)) * n) * 72; g.setDrawRange(a, Math.max(0, b - a)); return m; };
  m.frustumCulled = false;
  return m;
}

// Soft glowing dots: infrared dots, signals, electrons, sparkles. place(i, t) returns [x, y, z, size, brightness].
export function dots(film, count, place, { color = '#ff4d4d', size = 0.01, power = 4, soft = true } = {}) {
  const g = new THREE.BufferGeometry(), pos = new Float32Array(count * 3), extra = new Float32Array(count * 2);
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('extra', new THREE.BufferAttribute(extra, 2));
  const m = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { color: { value: new THREE.Color(color).multiplyScalar(power) }, size: { value: size }, h: { value: film.renderer.h } },
    vertexShader: 'attribute vec2 extra; varying float vB; uniform float size, h; void main(){ vB=extra.y; vec4 p=modelViewMatrix*vec4(position,1.0); gl_Position=projectionMatrix*p; gl_PointSize=max(1.0, size*extra.x*projectionMatrix[1][1]*h/gl_Position.w); }',
    fragmentShader: `varying float vB; uniform vec3 color; void main(){ float d=length(gl_PointCoord-0.5)*2.0; if(d>1.0||vB<=0.0) discard; gl_FragColor=vec4(color*vB*${soft ? 'pow(1.0-d,1.8)' : 'smoothstep(1.0,0.7,d)'},1.0); }` });
  const p = new THREE.Points(g, m); p.frustumCulled = false; p.renderOrder = 5;
  p.update = (t = 0) => { for (let i = 0; i < count; i++) { const v = place(i, t); if (!v) { extra[i * 2 + 1] = 0; continue; } pos[i * 3] = v[0]; pos[i * 3 + 1] = v[1]; pos[i * 3 + 2] = v[2]; extra[i * 2] = v[3] ?? 1; extra[i * 2 + 1] = v[4] ?? 1; } g.attributes.position.needsUpdate = g.attributes.extra.needsUpdate = true; return p; };
  p.update(0);
  return p;
}

// Expanding rings: radio waves, sound, shock. waves.update(t)
export function waves(film, { color = '#39d0ff', rings = 5, reach = 1, speed = 0.7, power = 3, width = 0.03, arc = Math.PI * 2 } = {}) {
  const g = new THREE.Group();
  for (let i = 0; i < rings; i++) { const m = new THREE.Mesh(new THREE.RingGeometry(1 - width, 1, 90, 1, -arc / 2 + Math.PI / 2, arc), new THREE.MeshBasicMaterial({ color, transparent: true, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false })); g.add(m); }
  const base = new THREE.Color(color);
  g.update = (t) => { g.children.forEach((m, i) => { const k = ((t * speed + i / rings) % 1 + 1) % 1; m.scale.setScalar(Math.max(1e-3, k * reach)); m.material.color.copy(base).multiplyScalar(power * (1 - k) ** 1.4 * Math.min(1, k * 8)); }); return g; };
  return g.update(0);
}

// ---- smoke, fire, dust, debris, water ------------------------------------------------
let puffTex = null;
function puff() {
  if (puffTex) return puffTex;
  const S = 256, c = document.createElement('canvas'); c.width = c.height = S; const x = c.getContext('2d'), img = x.createImageData(S, S);
  const n = (a, b) => { const s = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453; return s - Math.floor(s); };
  const sm = (a, b) => { const i = Math.floor(a), j = Math.floor(b), u = a - i, v = b - j, f = u * u * (3 - 2 * u), g = v * v * (3 - 2 * v); return (n(i, j) * (1 - f) + n(i + 1, j) * f) * (1 - g) + (n(i, j + 1) * (1 - f) + n(i + 1, j + 1) * f) * g; };
  for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
    const dx = (i / S - 0.5) * 2, dy = (j / S - 0.5) * 2, d = Math.hypot(dx, dy); let f = 0, a = 0.5, k = 4;
    for (let o = 0; o < 5; o++) { f += sm(i / S * k + o * 7, j / S * k + o * 3) * a; a *= 0.5; k *= 2; }
    const v = Math.max(0, Math.min(1, (1 - d) * 1.5)) * Math.max(0, Math.min(1, (f - 0.24) * 2.3 + (1 - d) * 0.45)), o = (j * S + i) * 4;
    img.data[o] = img.data[o + 1] = img.data[o + 2] = 150 + f * 105; img.data[o + 3] = v * 255;
  }
  x.putImageData(img, 0, 0); puffTex = new THREE.CanvasTexture(c); puffTex.colorSpace = THREE.SRGBColorSpace; return puffTex;
}
// kind: 'smoke' | 'dust' | 'steam' | 'fire'. at: source; it rises/spreads for `life` seconds per puff.
// Call fx.update(t) with seconds since it started; before 0 nothing shows.
export function plume(film, kind = 'smoke', { count = 60, size = 0.5, spread = 0.25, rise = 0.8, life = 1.8, loop = true, color = null, opacity = 0.5, seed = 6, wind = [0.1, 0, 0] } = {}) {
  const fire = kind === 'fire', g = new THREE.PlaneGeometry(1, 1), geo = new THREE.InstancedBufferGeometry(); geo.index = g.index; geo.attributes.position = g.attributes.position; geo.attributes.uv = g.attributes.uv;
  const at = new Float32Array(count * 4), info = new Float32Array(count * 4); geo.setAttribute('at', new THREE.InstancedBufferAttribute(at, 4)); geo.setAttribute('info', new THREE.InstancedBufferAttribute(info, 4)); geo.instanceCount = count;
  const base = new THREE.Color(color || { smoke: '#8d939c', dust: '#c9ad88', steam: '#f2f6fa', fire: '#ff7a1a' }[kind]);
  const m = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: fire ? THREE.AdditiveBlending : THREE.NormalBlending, uniforms: { map: { value: puff() }, color: { value: base }, opacity: { value: opacity } },
    vertexShader: 'attribute vec4 at, info; varying vec2 vUv; varying vec4 vI; void main(){ vUv=uv; vI=info; vec4 p=modelViewMatrix*vec4(at.xyz,1.0); float c=cos(info.x), s=sin(info.x); p.xy+=mat2(c,-s,s,c)*position.xy*at.w*length(modelMatrix[0].xyz); gl_Position=projectionMatrix*p; }',
    fragmentShader: `varying vec2 vUv; varying vec4 vI; uniform sampler2D map; uniform vec3 color; uniform float opacity; void main(){ vec4 t=texture2D(map,vUv); float a=t.a*vI.y*opacity; if(a<0.004) discard; ${fire ? 'vec3 hot=mix(vec3(1.0,0.10,0.01),vec3(1.0,0.62,0.16),clamp(vI.z,0.0,1.0)); float core=smoothstep(0.35,0.95,t.a); gl_FragColor=vec4(hot*color.r*t.rgb*(1.1+core*1.5)*a,1.0);' : 'gl_FragColor=vec4(color*t.rgb*(0.75+0.5*vUv.y),a);'} }` });
  const mesh = new THREE.Mesh(geo, m); mesh.frustumCulled = false; mesh.renderOrder = 6;
  const r = film.random(seed), P = Array.from({ length: count }, (_, i) => ({ o: i / count, a: r(0, 6.283), q: Math.sqrt(r()), s: r(0.6, 1.3), w: r(-1.2, 1.2), v: r(0.75, 1.25) }));
  mesh.update = (t = 0) => {
    P.forEach((p, i) => {
      let k = t / life - p.o * (loop ? 1 : 0.18); const alive = t >= 0 && k >= 0 && (loop || k <= 1); k = loop ? k - Math.floor(k) : k;
      const grow = kind === 'dust' ? 1 - (1 - k) ** 3 : k;
      at[i * 4] = Math.cos(p.a) * p.q * spread * (0.4 + grow * (fire ? 0.5 : 2.2)) + wind[0] * k * life; at[i * 4 + 1] = (kind === 'dust' ? grow * rise * 0.5 * p.v : k * rise * p.v * life * 0.6) + size * (fire ? 0.42 : 0.2); at[i * 4 + 2] = Math.sin(p.a) * p.q * spread * (0.4 + grow * (fire ? 0.5 : 2.2)) + wind[2] * k * life;
      at[i * 4 + 3] = size * p.s * (fire ? 1.1 - k * 0.7 : 0.35 + grow * 1.3); info[i * 4] = p.a + p.w * k; info[i * 4 + 1] = alive ? Math.min(1, k * 7) * (1 - k) ** (fire ? 0.8 : 1.4) : 0; info[i * 4 + 2] = 1 - k * 1.25;
    });
    geo.attributes.at.needsUpdate = geo.attributes.info.needsUpdate = true; return mesh;
  };
  return mesh.update(-1);
}

// Chunks thrown out of a point under gravity. burst.update(t) with seconds since the burst.
export function burst(film, { count = 70, speed = 3, size = 0.05, color = '#7a6a58', material = null, gravity = 9.8, up = 1, floor = 0, spark = false, seed = 8 } = {}) {
  const r = film.random(seed), g = spark ? new THREE.BoxGeometry(0.12, 0.12, 1) : new THREE.IcosahedronGeometry(0.5, 0), m = material || (spark ? new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(8) }) : film.paint(color, { rough: 0.95 }));
  if (!spark) { const p = g.attributes.position; for (let i = 0; i < p.count; i++) { const k = 0.7 + 0.5 * Math.abs(Math.sin(p.getX(i) * 9 + p.getY(i) * 7 + p.getZ(i) * 5)); p.setXYZ(i, p.getX(i) * k, p.getY(i) * k, p.getZ(i) * k); } g.computeVertexNormals(); }
  const P = Array.from({ length: count }, () => { const a = r(0, 6.283), e = Math.acos(r(-0.15, 1)); return { v: [Math.cos(a) * Math.sin(e) * speed * r(0.4, 1), Math.cos(e) * speed * r(0.5, 1.1) * up, Math.sin(a) * Math.sin(e) * speed * r(0.4, 1)], s: size * r(0.35, 1.3), w: [r(-9, 9), r(-9, 9), r(-9, 9)] }; });
  const s = swarm(film, g, m, count, (i, t, o) => {
    if (t < 0) return false; const p = P[i]; let y = p.v[1] * t - gravity * t * t / 2, k = t;
    if (y < floor) { const land = (p.v[1] + Math.sqrt(p.v[1] ** 2 - 2 * gravity * floor)) / gravity; k = Math.min(t, land); y = floor + p.s * 0.3; }
    o.position.set(p.v[0] * k, y, p.v[2] * k);
    if (spark) { const vy = p.v[1] - gravity * k; o.lookAt(p.v[0] * k + p.v[0], y + vy, p.v[2] * k + p.v[2]); const f = Math.max(0, 1 - t / 0.9); o.scale.set(p.s * f, p.s * f, p.s * 6 * f); } else { o.rotation.set(p.w[0] * k, p.w[1] * k, p.w[2] * k); o.scale.setScalar(p.s); }
    return true;
  });
  if (spark) s.castShadow = false;
  return s;
}

// Rippling water sheet. water.update(t)
export function water(film, { width = 40, depth = 40, color = '#0b4f6c', height = 0.12, clear = 0.72, rough = 0.06, cells = 160 } = {}) {
  const g = new THREE.PlaneGeometry(width, depth, cells, cells).rotateX(-Math.PI / 2), p = g.attributes.position, base = p.array.slice();
  const m = film.mesh(g, new THREE.MeshPhysicalMaterial({ color, roughness: rough, metalness: 0, transparent: clear > 0, opacity: 1 - clear * 0.35, ior: 1.33, side: THREE.DoubleSide }));
  m.castShadow = false;
  const clock = { value: 0 };
  m.material.onBeforeCompile = (sh) => {
    sh.uniforms.clock = clock;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vSea;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvSea = position;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
      varying vec3 vSea; uniform float clock;
      vec2 ripple(vec2 p) { vec2 g = vec2(0.0); float a = 0.3, f = 2.6; mat2 r = mat2(0.8, 0.6, -0.6, 0.8);
        for (int i = 0; i < 6; i++) { float s = p.x * f + clock * (1.4 + float(i) * 0.55) + sin(p.y * f * 0.7 + clock); g += vec2(cos(s), 0.7 * cos(s) * cos(p.y * f * 0.7 + clock)) * a; p = r * p; g = r * g; f *= 1.75; a *= 0.72; } return g; }`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        vec2 rp = ripple(vSea.xz) * 0.22; normal = normalize(normal + (viewMatrix * vec4(rp.x, 0.0, rp.y, 0.0)).xyz);`);
  };
  m.level = (x, z, t) => height * (Math.sin(x * 0.9 + t * 1.6) * 0.4 + Math.sin(z * 1.3 - t * 1.9 + x * 0.4) * 0.3 + Math.sin((x + z) * 2.3 + t * 2.7) * 0.16 + Math.sin(x * 4.1 - z * 3.3 + t * 3.4) * 0.07);
  m.update = (t = 0) => { clock.value = t; for (let i = 0; i < p.count; i++) p.array[i * 3 + 1] = m.level(base[i * 3], base[i * 3 + 2], t); p.needsUpdate = true; g.computeVertexNormals(); return m; };
  return m.update(0);
}

// ---- looks applied to other things -----------------------------------------------------
const RIGGED = (varyings, uniforms, end) => `
#include <common>
#include <skinning_pars_vertex>
#include <morphtarget_pars_vertex>
${varyings}
${uniforms}
void main() {
#include <beginnormal_vertex>
#include <morphinstance_vertex>
#include <morphnormal_vertex>
#include <skinbase_vertex>
#include <skinnormal_vertex>
#include <defaultnormal_vertex>
#include <begin_vertex>
#include <morphtarget_vertex>
#include <skinning_vertex>
#include <project_vertex>
${end}
}`;

// Glowing edge around a person or prop: const edge = k.outline(guy). Hidden until edge.visible = true in draw.
export function outline(film, subject, { color = '#ffd60a', width = 5, power = 1.6 } = {}) {
  const root = subject.model || subject, group = [], targets = [];
  root.traverse((o) => { if (o.isMesh && !o.isInstancedMesh && !o.userData.inner && o.name !== 'cornea' && !o.material.alphaTest) targets.push(o); });
  for (const o of targets) {
    const m = new THREE.ShaderMaterial({ side: THREE.BackSide, uniforms: { color: { value: new THREE.Color(color).multiplyScalar(power) }, px: { value: new THREE.Vector2(width / film.W, width / film.H) } },
      vertexShader: RIGGED('', 'uniform vec2 px;', 'vec2 on = (projectionMatrix * vec4(-normalize(transformedNormal), 0.0)).xy; gl_Position.xy += normalize(on + 1e-6) * px * 2.0 * gl_Position.w;'),
      fragmentShader: 'uniform vec3 color; void main() { gl_FragColor = vec4(color, 1.0); }' });
    let c;
    if (o.isSkinnedMesh) { c = new THREE.SkinnedMesh(o.geometry, m); c.bind(o.skeleton, o.bindMatrix); } else c = new THREE.Mesh(o.geometry, m);
    if (o.morphTargetInfluences) { c.morphTargetInfluences = o.morphTargetInfluences; c.morphTargetDictionary = o.morphTargetDictionary; }
    c.position.copy(o.position); c.quaternion.copy(o.quaternion); c.scale.copy(o.scale);
    c.frustumCulled = false; c.castShadow = false; c.visible = false; c.name = 'outline';
    o.parent.add(c); group.push(c);
  }
  film.effects.push(() => { for (const m of group) m.visible = false; });
  return { get visible() { return !!group[0]?.visible; }, set visible(v) { for (const m of group) m.visible = v; } };
}

// X-ray look: k.ghost(person or prop). Off until x.on = true in draw. Put organs, wires or parts inside and they show through.
export function ghost(film, subject, { color = '#7fd4ff', opacity = 0.1, edge = 1.5 } = {}) {
  const root = subject.model || subject, saved = [];
  const glass = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { color: { value: new THREE.Color(color) }, base: { value: opacity }, edge: { value: edge } },
    vertexShader: RIGGED('varying vec3 vN, vV;', '', 'vN = normalize(transformedNormal); vV = normalize(-mvPosition.xyz);'),
    fragmentShader: 'varying vec3 vN, vV; uniform vec3 color; uniform float base, edge; void main() { float f = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 2.2); gl_FragColor = vec4(color * (base + f * edge), 1.0); }' });
  root.traverse((o) => { if (o.isMesh && !o.userData.inner && !['cornea', 'outline'].includes(o.name)) saved.push([o, o.material, o.castShadow]); });
  let on = false;
  const set = (v) => { if (v === on) return; on = v; for (const [o, m, c] of saved) { o.material = v ? glass : m; o.castShadow = v ? false : c; } };
  film.effects.push(() => set(false));
  return { material: glass, get on() { return on; }, set on(v) { set(v); } };
}
