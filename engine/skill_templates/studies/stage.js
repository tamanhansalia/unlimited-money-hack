// One clock for the optical layers, the 3D stage and the caption track.
// Every property is a function of absolute time so workers can seek out of order.
import * as T from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
export { T };
export const W = 1080,
  H = 1920,
  ctx = document.querySelector('#front').getContext('2d'),
  bg = document.querySelector('#back').getContext('2d');
export const lerp = (a, b, t) => a + (b - a) * t,
  clamp = (t) => Math.max(0, Math.min(1, t));
export function ease(a, b, v) {
  let t = clamp((v - a) / (b - a));
  return t * t * (3 - 2 * t);
}
export function rng(seed) {
  return () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
}
export function canvas(w, h, paint) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  paint(c.getContext('2d'), w, h);
  return c;
}
export function texture(c) {
  const t = new T.CanvasTexture(c);
  t.colorSpace = T.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
export function label(
  str,
  x,
  y,
  size,
  fill = '#fff',
  font = 'Tight',
  maxWidth = 850,
  align = 'center',
  spacing = -0.035,
) {
  ctx.save();
  ctx.font = size + 'px ' + font;
  ctx.letterSpacing = spacing * size + 'px';
  ctx.fillStyle = fill;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillText(str, x, y, maxWidth);
  ctx.restore();
}
export function line(points, color, width = 4, c = ctx) {
  c.beginPath();
  for (const [x, y] of points) c.lineTo(x, y);
  c.strokeStyle = color;
  c.lineWidth = width;
  c.lineJoin = c.lineCap = 'round';
  c.stroke();
}
export function disk(c, x, y, r, color) {
  c.beginPath();
  c.arc(x, y, r, 0, 2 * Math.PI);
  c.fillStyle = color;
  c.fill();
}
export function gradient(c, y1, y2, colors) {
  const g = c.createLinearGradient(0, y1, 0, y2);
  colors.forEach((col, i) => g.addColorStop(i / (colors.length - 1), col));
  return g;
}
export function glow(c, x, y, r, color) {
  const g = c.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, color);
  g.addColorStop(1, color.slice(0, 7) + '00');
  disk(c, x, y, r, g);
}
// ---- looks -------------------------------------------------------------------------------
// The colours of a study. night and paper are the looks of the first two studies; the rest are siblings.
const LOOKS = {
  night: { ground: ['#030614', '#151943', '#291b48', '#030616'], glows: ['#1055ffc4', '#cd326796'], dust: '#dee8ff60', ink: '#ffffff', soft: '#b9c3e6', accent: '#86ebff', second: '#ffaf5a', good: '#7dffc8', warn: '#ff7a8a', panel: '#0d1230' },
  ember: { ground: ['#0f0306', '#3a0f17', '#5b2413', '#0e0304'], glows: ['#ff6a1fa8', '#b3205f8c'], dust: '#ffd9a94a', ink: '#ffffff', soft: '#f0c9b4', accent: '#ffc266', second: '#7fe3ff', good: '#9dffb0', warn: '#ff6b5e', panel: '#2a0c10' },
  lagoon: { ground: ['#01100f', '#04332f', '#0a4256', '#010b10'], glows: ['#10c79c94', '#2f6bff8c'], dust: '#c8fff040', ink: '#ffffff', soft: '#b4ddd5', accent: '#7dffce', second: '#ffd166', good: '#b9ff8a', warn: '#ff8a70', panel: '#06272a' },
  graphite: { ground: ['#0a0b0e', '#1d2026', '#2b2f38', '#0a0b0e'], glows: ['#8fa3c847', '#ffd84d26'], dust: '#ffffff26', ink: '#ffffff', soft: '#b7bdc9', accent: '#ffd84d', second: '#6fc1ff', good: '#7ff0a8', warn: '#ff7566', panel: '#16181d' },
  paper: { light: true, ground: ['#faf5e5', '#faf5e5'], dots: '#41381a26', ink: '#182242', soft: '#5d6684', accent: '#1559ee', second: '#ff681f', good: '#047358', warn: '#ae3816', panel: '#fffef7' },
  sky: { light: true, ground: ['#cfe8ff', '#e6f4ff', '#f7fbff'], glows: ['#ffffffd9', '#8fc9ff66'], ink: '#0c2747', soft: '#4d6a8c', accent: '#0b62d6', second: '#ff5a36', good: '#0a7a55', warn: '#c5341a', panel: '#ffffff' },
  mint: { light: true, ground: ['#e3f6ea', '#eefaf2'], dots: '#0a5a3a22', ink: '#10352b', soft: '#4f7568', accent: '#0a8a58', second: '#ff5b57', good: '#0a6f8f', warn: '#c2362f', panel: '#fbfffc' },
  peach: { light: true, ground: ['#ffd9bf', '#ffe9d9', '#fff5ec'], glows: ['#ffb98a80', '#ff9fb166'], ink: '#3a1420', soft: '#8a5c62', accent: '#c92a5f', second: '#1f5fd6', good: '#0b7a5e', warn: '#b83a12', panel: '#fffaf5' },
};
const named = typeof spec !== 'undefined' && LOOKS[spec.look];
export const look = { id: named ? spec.look : typeof spec !== 'undefined' && spec.light ? 'paper' : 'night', ...(named || LOOKS[typeof spec !== 'undefined' && spec.light ? 'paper' : 'night']) };
const soft = (color, alpha) => color.slice(0, 7) + Math.round(clamp(alpha) * 255).toString(16).padStart(2, '0');
export { soft as fade };

let wall;
/** The look's background. Call it first in frame(). */
export function backdrop() {
  wall ??= canvas(W, H, (g) => {
    const r = rng(77);
    g.fillStyle = look.ground.length > 1 ? gradient(g, 0, H, look.ground) : look.ground[0];
    g.fillRect(0, 0, W, H);
    if (look.dots) for (let y = 2; y < H; y += 31) for (let x = 2; x < W; x += 31) disk(g, x, y, 1.36, look.dots);
    if (look.glows) {
      glow(g, 115, 983, 635, look.glows[0]);
      glow(g, 1000, 856, 561, look.glows[1]);
    }
    if (look.dust) for (let j = 0; j < 420; j++) disk(g, r() * W, r() * H, r() * 1.45, look.dust);
  });
  bg.drawImage(wall, 0, 0);
}

// ---- words on the picture ----------------------------------------------------------------
/** The largest size, up to `size`, at which `str` fits into `width`. */
export function fit(str, size, width = 850, font = 'Tight', spacing = -0.035) {
  ctx.save();
  ctx.font = size + 'px ' + font;
  ctx.letterSpacing = spacing * size + 'px';
  const wide = ctx.measureText(str).width;
  ctx.restore();
  return wide > width ? Math.floor((size * width) / wide) : size;
}
/** Headline and second line of the beat, in the look's own setting. `second` replaces s.subtext, for a change within the beat. */
export function header(s, p, second = s.subtext || '') {
  if (window.__cover) return coverTitle(window.__cover);
  const i = spec.scenes.indexOf(s), up = 16 * (1 - ease(0, 0.12, p));
  if (look.light) {
    for (let j = 0; j < spec.scenes.length; j++) {
      ctx.fillStyle = j <= i ? look.ink : soft(look.ink, 0.14);
      ctx.fillRect(516 + (j - (spec.scenes.length - 1) / 2) * 35 - 12.5, 235, 25, 13);
    }
    if (spec.kicker) label(spec.kicker, 516, 307, 34, look.good, 'Mono', 816, 'center', 0.1);
    label(s.headline, 516, 407 + up, fit(s.headline, 96), look.ink, 'Tight', 856);
    if (second) label(second, 516, 492 + up, fit(second, 60, 850, 'Book', 0), look.accent, 'Book', 850, 'center', 0);
    return;
  }
  ctx.save();
  ctx.shadowColor = look.ground[0];
  ctx.shadowBlur = 30;
  label(s.headline, 516, (second ? 390 : 430) + up, fit(s.headline, 92, 838), look.ink, 'Tight', 838);
  if (second) label(second, 516, 484 + up, fit(second, 78, 828, 'Book'), look.accent, 'Book', 828);
  ctx.restore();
}
/** The cover shows the question, in one or two lines of about the same length, where the headline stands in the film. */
function coverTitle(title) {
  const words = title.split(' ');
  let lines = [title];
  if (title.length > 16) for (let i = 1, best = Infinity; i < words.length; i++) {
    const pair = [words.slice(0, i).join(' '), words.slice(i).join(' ')], longest = Math.max(...pair.map(l => l.length));
    if (longest < best) { best = longest; lines = pair; }
  }
  const size = Math.min(...lines.map(l => fit(l, 118, 880)));
  const shade = ctx.createLinearGradient(0, 150, 0, 690), ground = look.ground[0];
  for (const [at, k] of [[0, 0], [0.3, 0.8], [0.7, 0.8], [1, 0]]) shade.addColorStop(at, soft(ground, k));
  ctx.save();
  ctx.fillStyle = shade;
  ctx.fillRect(0, 150, 1080, 540);
  if (!look.light) { ctx.shadowColor = look.ground[0]; ctx.shadowBlur = 34; }
  lines.forEach((l, i) => label(l, 516, 420 + (i - (lines.length - 1) / 2) * size * 1.06, size, i || lines.length === 1 ? look.accent : look.ink, 'Tight', 880));
  ctx.restore();
}
/** A solid pill with a word or number in it. Returns its width. k grows it in from 0 to 1. */
export function chip(str, x, y, { size = 46, fill = look.accent, color = look.light ? '#ffffff' : '#080b18', font = 'Tight', k = 1 } = {}) {
  if (k <= 0.01) return 0;
  ctx.save();
  ctx.font = size + 'px ' + font;
  ctx.letterSpacing = -0.02 * size + 'px';
  const w = ctx.measureText(str).width + size * 1.15, h = size * 1.62;
  ctx.translate(Math.max(75 + w / 2, Math.min(980 - w / 2, x)), y);
  ctx.scale(k, k);
  ctx.fillStyle = fill;
  ctx.shadowColor = '#00000055';
  ctx.shadowBlur = 22;
  ctx.shadowOffsetY = 8;
  ctx.beginPath();
  ctx.roundRect(-w / 2, -h / 2, w, h, h / 2);
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(str, 0, size * 0.05);
  ctx.restore();
  return w;
}
/** An arrow from [x, y] to [x, y] that draws itself with k from 0 to 1. bend curves it sideways in pixels. */
export function arrow(from, to, { color = look.accent, width = 9, k = 1, bend = 0 } = {}) {
  if (k <= 0.02) return;
  const dx = to[0] - from[0], dy = to[1] - from[1], len = Math.hypot(dx, dy) || 1;
  const mid = [(from[0] + to[0]) / 2 - (dy / len) * bend * 2, (from[1] + to[1]) / 2 + (dx / len) * bend * 2];
  const spot = (t) => [0, 1].map((a) => (1 - t) ** 2 * from[a] + 2 * t * (1 - t) * mid[a] + t * t * to[a]);
  const path = Array.from({ length: 25 }, (_, j) => spot((j / 24) * k)), [ex, ey] = path[24], [px, py] = path[22];
  const angle = Math.atan2(ey - py, ex - px), head = width * 3.1;
  line(path, color, width);
  line([-1, 1].map((side) => [ex - head * Math.cos(angle + side * 0.55), ey - head * Math.sin(angle + side * 0.55)]).toSpliced(1, 0, [ex, ey]), color, width);
}
/** Seconds after the start of beat s at which the voice says `word` (the n-th time). Use it to land a change on its word. */
export function cue(s, word, n = 0) {
  const plain = (w) => w.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  const hit = s.words.filter((w) => plain(w.word) === plain(word))[n];
  if (!hit) throw new Error(`Beat ${spec.scenes.indexOf(s) + 1} does not say "${word}"${n ? ` ${n + 1} times` : ''}. Its words: ${s.words.map((w) => w.word).join(' ')}`);
  return hit.start - s.startSec;
}

// ---- 3D stage ----------------------------------------------------------------------------
export const scene = new T.Scene(),
  camera = new T.PerspectiveCamera(32, W / H, 0.05, 200);
const gl = new T.WebGLRenderer({ canvas: document.querySelector('#world'), antialias: true, alpha: true });
gl.setSize(W, H, false);
gl.setClearColor(0, 0);
gl.shadowMap.enabled = true;
gl.shadowMap.type = T.PCFSoftShadowMap;
const env = new T.PMREMGenerator(gl);
scene.environment = env.fromScene(new RoomEnvironment(), 0.045).texture;
scene.environmentIntensity = 0.95;
env.dispose();
export const render = () => gl.render(scene, camera);
export function light(color, intensity, x, y, z, shadows = false) {
  const l = new T.DirectionalLight(color, intensity);
  l.position.set(x, y, z);
  if (shadows) {
    l.castShadow = true;
    l.shadow.mapSize.set(2048, 2048);
    Object.assign(l.shadow.camera, { left: -6, right: 6, top: 6, bottom: -6, near: 0.1, far: 45 });
    l.shadow.normalBias = 0.012;
    l.shadow.bias = -0.00015;
  }
  scene.add(l);
  return l;
}
export function group(parent = scene) {
  const g = new T.Group();
  parent?.add(g);
  return g;
}
export const metal = (color, m = 0.72, r = 0.25) =>
  new T.MeshStandardMaterial({ color, metalness: m, roughness: r });
export function mesh(parent, geo, mat, x = 0, y = 0, z = 0) {
  const obj = new T.Mesh(geo, mat);
  obj.position.set(x, y, z);
  parent.add(obj);
  return obj;
}
export const box = (parent, w, h, d, r, mat, ...pos) =>
  mesh(parent, new RoundedBoxGeometry(w, h, d, 3, r), mat, ...pos);
export function plate(parent, shape, thick, bevel, mat, ...pos) {
  const g = new T.ExtrudeGeometry(shape, {
    depth: thick,
    bevelSize: bevel,
    bevelThickness: bevel,
    bevelSegments: 4,
    curveSegments: 16,
  });
  return mesh(parent, g, mat, ...pos);
}
export function screen(obj, x = 0, y = 0, z = 0) {
  const v = obj.localToWorld(new T.Vector3(x, y, z)).project(camera);
  return [((v.x + 1) * W) / 2, ((1 - v.y) * H) / 2];
}
export function view(x, y, z, tx = 0, ty = 0, tz = 0) {
  camera.position.set(x, y, z);
  camera.lookAt(tx, ty, tz);
  camera.updateMatrixWorld();
}
let loader;
/** A real, textured object from the prop library (`study add <name>` first). Load it at the top of film.js: const mug = await prop('jug_01', { size: 4 }).
 *  It is centred on its middle, `size` is its longest side, and it returns a group you can move, turn and hide. */
export async function prop(name, { size = 3, parent = scene } = {}) {
  if (!loader) {
    const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
    loader = new GLTFLoader();
    try {
      const { DRACOLoader } = await import('three/addons/loaders/DRACOLoader.js');
      const draco = new DRACOLoader();
      draco.setDecoderPath('vendor/three/addons/libs/draco/gltf/');
      loader.setDRACOLoader(draco);
    } catch {}
    try {
      const { MeshoptDecoder } = await import('three/addons/libs/meshopt_decoder.module.js');
      loader.setMeshoptDecoder(MeshoptDecoder);
    } catch {}
  }
  let loaded;
  try {
    loaded = await loader.loadAsync(`props/${name}/${name}.glb`);
  } catch {
    loaded = await loader.loadAsync(`props/${name}/${name}.gltf`);
  }
  const { scene: model } = loaded;
  const bounds = new T.Box3().setFromObject(model), span = bounds.getSize(new T.Vector3());
  model.position.sub(bounds.getCenter(new T.Vector3()));
  const inner = group(null), outer = group(parent);
  inner.add(model);
  inner.scale.setScalar(size / Math.max(span.x, span.y, span.z, 1e-6));
  outer.add(inner);
  outer.traverse((o) => { if (o.isMesh) o.castShadow = o.receiveShadow = true; });
  return outer;
}
/** An invisible floor at height y that only shows shadows. Needs light(..., true). */
export function shadowFloor(y, strength = 0.35) {
  const f = mesh(scene, new T.PlaneGeometry(60, 60), new T.ShadowMaterial({ opacity: strength }), 0, y, 0);
  f.rotation.x = -Math.PI / 2;
  f.receiveShadow = true;
  return f;
}
const chunks = new Map();
function phrases(s) {
  // Balance short clauses, keeping punctuation and pauses with the right scene.
  const words = s.words,
    out = [];
  for (let i = 0; i < words.length;) {
    let j = i + 1;
    while (
      j < words.length &&
      j - i < 5 &&
      !/[.?!,]$/.test(words[j - 1].word) &&
      words[j].start - words[j - 1].end < 0.38 &&
      words
        .slice(i, j + 1)
        .map((w) => w.word)
        .join(' ').length <= 23
    )
      j++;
    if (words.length - j === 1 && j - i > 2 && !/[.?!,]$/.test(words[j - 1].word)) j--;
    out.push(words.slice(i, j));
    i = j;
  }
  return out;
}
export function captions(s, t) {
  if (!chunks.has(s)) chunks.set(s, phrases(s));
  const active = chunks.get(s).findLast((a) => a[0].start <= t + 0.025);
  if (!active || t > active.at(-1).end + 0.32) return;
  const light = named ? Boolean(look.light) : spec.light !== undefined ? Boolean(spec.light) : ['rebound', 'pixel-runs'].includes(spec.study),
    zip = spec.study === 'zipper';
  const text = active.map((w) => (zip ? w.word.toUpperCase() : w.word));
  const current = active.findLastIndex((w) => w.start <= t + 0.025);
  const y = 1351 + 9 * (1 - ease(0, 0.1, t - active[0].start));
  ctx.save();
  ctx.translate(514, y);
  ctx.font = zip ? '60px Wide' : '66px Tight';
  ctx.letterSpacing = '-1.3px';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  const space = ctx.measureText(' ').width;
  let width = text.reduce((a, w) => a + ctx.measureText(w).width + space, -space);
  const k = Math.min(1, 838 / width);
  ctx.scale(k, k);
  let x = -width / 2;
  for (const [j, w] of text.entries()) {
    const selected = j === current && spec.captions === 'kinetic';
    ctx.lineJoin = 'round';
    ctx.lineWidth = zip ? 14 : 9;
    ctx.strokeStyle = named ? (light ? look.panel : look.ground[0]) : light ? '#f6f0e4' : '#050912';
    ctx.fillStyle = named
      ? selected ? (light ? look.good : look.accent) : look.ink
      : light
        ? selected
          ? '#047358'
          : '#151e21'
        : selected
          ? zip
            ? '#ffde42'
            : '#7be9ff'
          : '#ffffff';
    ctx.strokeText(w, x, 0);
    ctx.fillText(w, x, 0);
    x += ctx.measureText(w).width + space;
  }
  ctx.restore();
}
