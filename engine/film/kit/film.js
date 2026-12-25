// The film API. A film is a list of shots on the narration's clock; each shot has
// a world, a camera move and a draw function that poses everything for one moment.
import * as THREE from 'three';
import { Renderer, W, H } from './core.js';
import { World, photoDome, shadowCatcher } from './world.js';
import { Hud, drawCaptions, captionGroups, INK } from './hud.js';
import { makePerson, Person, point } from './people.js';
import * as assets from './assets.js';
import * as sets from './sets.js';
import * as things from './things.js';
import * as bodies from './bodies.js';
import { vehicle } from './vehicles.js';
import * as cities from './city.js';
import { skeleton } from './anatomy.js';

const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const plain = (s) => String(s).toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '');

export const ease = {
  linear: (x) => clamp(x),
  in: (x) => clamp(x) ** 3,
  out: (x) => 1 - (1 - clamp(x)) ** 3,
  inOut: (x) => { x = clamp(x); return x < 0.5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2; },
  // Fast arrival, then a slow drift: the usual documentary push.
  settle: (x) => { x = clamp(x); return 0.78 * (1 - Math.exp(-5.5 * x)) / (1 - Math.exp(-5.5)) + 0.22 * x; },
  back: (x) => { x = clamp(x); return 1 + 2.9 * (x - 1) ** 3 + 1.9 * (x - 1) ** 2; },
  // Falls, hits the floor and hops twice: for dropped objects.
  bounce: (x) => { x = clamp(x); const n = 7.5625, d = 2.75; if (x < 1 / d) return n * x * x; if (x < 2 / d) return n * (x -= 1.5 / d) * x + 0.75; if (x < 2.5 / d) return n * (x -= 2.25 / d) * x + 0.9375; return n * (x -= 2.625 / d) * x + 0.984375; },
};

export function noise(t, seed = 0) {
  return Math.sin(t * 1.7 + seed * 12.9) * 0.5 + Math.sin(t * 3.1 + seed * 7.3 + 1.3) * 0.3 + Math.sin(t * 5.3 + seed * 3.7 + 2.1) * 0.2;
}

export function random(seed = 1) {
  let a = (seed * 2654435761) >>> 0;
  return (lo = 0, hi = 1) => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return lo + (((t ^ (t >>> 14)) >>> 0) / 4294967296) * (hi - lo);
  };
}

class Timeline {
  constructor(data) {
    this.words = data.words.map((w) => ({ ...w, raw: w.text, text: w.text.replace(/^[^\p{L}\p{N}$€£₹%]+|[^\p{L}\p{N}%!?]+$/gu, ''), key: plain(w.text) })).filter((w) => w.key);
    this.beats = data.beats || [];
    this.duration = data.duration;
  }

  find(phrase, after = 0) {
    const goal = String(phrase).split(/\s+/).map(plain).filter(Boolean);
    const { words } = this;
    for (let i = 0; i < words.length; i++) {
      if (words[i].start < after - 1e-3) continue;
      let k = 0;
      while (k < goal.length && words[i + k]?.key === goal[k]) k++;
      if (k === goal.length) return [words[i], words[i + k - 1]];
    }
    const first = words.filter((w) => goal.includes(w.key)).slice(0, 6).map((w) => `${w.text}@${w.start.toFixed(2)}`);
    throw new Error(`The narration does not contain "${phrase}"${after ? ` after ${after.toFixed(2)}s` : ''}. Copy the words exactly as spoken.${first.length ? ` Single matches: ${first.join(', ')}.` : ''}`);
  }

  // When a phrase starts being spoken. shift moves it (negative = earlier).
  cue(phrase, shift = 0, after = 0) { return Math.max(0, this.find(phrase, after)[0].start + shift); }
  end(phrase, shift = 0, after = 0) { return this.find(phrase, after)[1].end + shift; }
}

const WHIPS = { 'whip-left': [1, 0], 'whip-right': [-1, 0], 'whip-up': [0, 1], 'whip-down': [0, -1] };

export class Film {
  constructor(data, { samples = 12, fps = 30, scale = 1 } = {}) {
    this.data = data;
    this.renderer = new Renderer({ samples, fps, scale });
    this.fps = fps;
    this.scale = scale;
    this.T = new Timeline(data);
    this.THREE = THREE;
    this.INK = INK;
    this.W = W; this.H = H;
    this.shots = [];
    this.worlds = [];
    this.people = [];
    this.listed = new Set();
    this.effects = [];
    this.score = [];
    this.silence = [];
    this.places = [];
    this.ease = ease; this.noise = noise; this.random = random; this.clamp = clamp;
    this.lerp = THREE.MathUtils.lerp;
    this.map = (v, a, b, c = 0, d = 1, e = ease.linear) => c + (d - c) * e((v - a) / (b - a || 1e-9));
    this.v = (x, y, z) => new THREE.Vector3(x, y, z);
    this.captions = data.captions || 'bold';
    this.groups = captionGroups(this.T.words);
    this.out = document.createElement('canvas');
    this.out.width = Math.round(W * scale); this.out.height = Math.round(H * scale);
    this.ctx = this.out.getContext('2d');
    this.hud = new Hud(this.ctx);
    this.lensCanvas = document.createElement('canvas');
    for (const [k, f] of Object.entries({ ...sets, ...cities, skeleton })) this[k] = (...a) => f(this, ...a);
    for (const [k, f] of Object.entries({ ...things, ...bodies })) if (typeof f === 'function') this[k] = (...a) => f(this, ...a);
    this.sd = bodies.sd;
    this.car = (options) => vehicle(this, options);
  }

  // Score: k.music('tense') from the start, k.music('epic', T.cue('...')) for a turn in the story.
  music(mood, at = 0) { this.score.push([at, mood]); }
  // Drops the music out, so that what follows hits harder.
  quiet(from, to) { this.silence.push([from, to]); }
  // Ambient sound bed for a span of film seconds, with matching spatial echo on effects.
  ambience(from, to, name, volume = 1) { this.places.push([from, to, name, volume]); }
  // The frame shown before the video plays.
  cover(at) { this.coverAt = at; }

  world(name = `world-${this.worlds.length + 1}`, options = {}) {
    const w = new World(this.renderer, { name, ...options });
    this.worlds.push(w);
    return w;
  }

  // Dual-mode helper:
  // - k.place(from, to, 'storm', volume) schedules ambient sound & room reverb (as documented in GUIDE.md)
  // - await k.place('urban_street_01', { turn, ... }) builds a photographed HDRI location world
  async place(nameOrFrom, optionsOrTo = {}, placeName, volume = 1) {
    if (typeof nameOrFrom === 'number') {
      this.ambience(nameOrFrom, optionsOrTo, placeName, volume);
      return this;
    }
    const name = nameOrFrom;
    const { turn = 0, eye = 1.65, radius = 14, power = 1, dim = 1, floor = true, shadows = 9 } = optionsOrTo || {};
    const [texture, photo] = await Promise.all([assets.hdr(name), assets.placePhoto(name)]);
    const w = this.world(name);
    w.useHdr(texture, { photo: await photo.thumb(), turn, power });
    w.scene.add(photoDome(photo.texture, { eye, radius, turn, dim }));
    w.photo = photo;
    w.gain *= dim; w.scene.environmentIntensity = w.gain;
    w.limit = radius;
    if (floor) w.scene.add(shadowCatcher(w, { radius: Math.min(shadows, radius * 0.9), samples: this.renderer.samples }));
    return w;
  }

  async person(name, options) { const p = await makePerson(name, options); this.people.push(p); return p; }
  async prop(name, { scale = 1, at = null, turn = 0, only = null, in: world = null } = {}) {
    const g = await assets.prop(name, { only });
    g.scale.setScalar(scale);
    if (at) g.position.copy(point(at));
    g.rotation.y = THREE.MathUtils.degToRad(turn);
    if (world) world.add(g);
    return g;
  }
  surface(name, options) { return assets.surface(name, options); }

  // A mesh that casts and receives shadows.
  mesh(geometry, material, at = null) {
    const m = new THREE.Mesh(geometry, typeof material === 'object' && material.isMaterial ? material : this.paint(material));
    m.castShadow = m.receiveShadow = true;
    if (at) m.position.copy(point(at));
    return m;
  }
  paint(color = '#ffffff', { rough = 0.45, metal = 0, glow = 0, clear = 0, opacity = 1, ...rest } = {}) {
    return new THREE.MeshPhysicalMaterial({ color, roughness: rough, metalness: metal, clearcoat: clear, clearcoatRoughness: 0.12,
      emissive: glow ? color : 0x000000, emissiveIntensity: glow, transparent: opacity < 1, opacity, ...rest });
  }

  shot(spec) {
    if (typeof spec.draw !== 'function' && spec.draw) throw new Error('shot.draw must be a function (s) => { ... }');
    if (!spec.world) throw new Error(`Shot ${this.shots.length + 1} has no world`);
    if (!Number.isFinite(spec.at)) throw new Error(`Shot ${this.shots.length + 1} needs a numeric "at" (seconds), for example T.cue('exact words')`);
    this.shots.push({ sfx: [], show: [], enter: 'cut', ...spec, order: this.shots.length });
  }

  build() {
    const list = this.shots.sort((a, b) => a.at - b.at || a.order - b.order);
    if (!list.length) throw new Error('The film has no shots');
    list[0].at = 0;
    list.forEach((s, i) => {
      s.index = i;
      s.end = i + 1 < list.length ? list[i + 1].at : this.T.duration;
      s.dur = s.end - s.at;
      s.show.flat().forEach((o) => this.listed.add(o.root || o));
    });
    for (const s of list) for (const o of s.show.flat()) { const n = o.root || o; if (!n.parent) s.world.scene.add(n); }
    for (const w of this.worlds) w.scene.updateMatrixWorld(true);
    // Snapshot everything, so a frame never depends on the frames before it.
    this.memory = [];
    this.paints = new Map();
    const people = new Set(this.people.map((p) => p.root));
    for (const w of this.worlds) {
      const visit = (o) => {
        if (people.has(o)) return;
        this.memory.push([o, o.position.clone(), o.quaternion.clone(), o.scale.clone(), o.visible, o.parent]);
        if (o.material) for (const m of [].concat(o.material)) if (!this.paints.has(m)) this.paints.set(m, [m.opacity, m.color?.clone(), m.emissive?.clone(), m.emissiveIntensity]);
        o.children.forEach(visit);
      };
      w.scene.children.forEach(visit);
    }
    return this;
  }

  shotAt(time) {
    const { shots } = this;
    for (let i = shots.length - 1; i >= 0; i--) if (time >= shots[i].at - 1e-6) return shots[i];
    return shots[0];
  }

  restore(shot, world) {
    for (const [o, p, q, s, v] of this.memory) { o.position.copy(p); o.quaternion.copy(q); o.scale.copy(s); o.visible = v; }
    for (const [m, [opacity, color, emissive, power]] of this.paints) {
      m.opacity = opacity; if (color) m.color.copy(color); if (emissive) { m.emissive.copy(emissive); m.emissiveIntensity = power; }
    }
    for (const off of this.effects) off();
    const shown = new Set(shot.show.flat().map((o) => o.root || o));
    for (const o of this.listed) o.visible = shown.has(o);
    for (const o of shown) if (o.parent !== world.scene && this.worlds.some((w) => w.scene === o.parent)) world.scene.add(o); // used in several worlds
    for (const p of this.people) {
      p.reset();
      if (p.root.parent !== world.scene) world.scene.add(p.root);
    }
  }

  camera(spec, s) {
    const cam = s.camera;
    const c = typeof spec === 'function' ? spec(s) : spec || {};
    const e = typeof c.ease === 'function' ? c.ease : ease[c.ease || 'settle'];
    const k = e(s.p), linear = clamp(s.p);
    const from = point(c.from || c.at || [0, 1.5, 4], new THREE.Vector3()), to = c.to ? point(c.to, new THREE.Vector3()) : from.clone();
    const look = point(c.look || [0, 1, 0], new THREE.Vector3()), lookTo = c.lookTo ? point(c.lookTo, new THREE.Vector3()) : look.clone();
    let eye;
    if (c.orbit) {
      // Swing around the look point by `orbit` degrees while moving from -> to.
      const base = from.clone().lerp(to, k).sub(look.clone().lerp(lookTo, k));
      eye = base.applyAxisAngle(new THREE.Vector3(0, 1, 0), THREE.MathUtils.degToRad(c.orbit) * (c.ease ? k : linear)).add(look.clone().lerp(lookTo, k));
    } else eye = from.lerp(to, k);
    const aim = look.lerp(lookTo, k);
    const fov = THREE.MathUtils.lerp(c.fov ?? 40, c.fovTo ?? c.fov ?? 40, k);
    const dist = Math.max(0.02, eye.distanceTo(aim));
    // Hand-held drift, scaled to the framing so macro shots do not jump about.
    const drift = (c.shake ?? 0.35) * dist * Math.tan(THREE.MathUtils.degToRad(fov) / 2) * 0.012;
    const hit = (s.shot.hits || []).reduce((sum, [at, power = 1]) => sum + (s.t >= at ? power * Math.exp(-(s.t - at) * 7) : 0), 0);
    const quake = hit * dist * Math.tan(THREE.MathUtils.degToRad(fov) / 2) * 0.05;
    // Looking straight down (or up), the top of the picture points away from the viewer.
    const steep = Math.abs(aim.y - eye.y) > dist * 0.996, up = steep ? new THREE.Vector3(0, 0, aim.y < eye.y ? -1 : 1) : new THREE.Vector3(0, 1, 0);
    const right = new THREE.Vector3().subVectors(aim, eye).cross(up).normalize();
    const n = s.abs * 0.8;
    aim.addScaledVector(right, noise(n, 1) * drift + Math.sin(s.t * 61) * quake);
    aim.y += noise(n, 2) * drift + Math.cos(s.t * 53) * quake;
    eye.addScaledVector(right, noise(n * 0.7, 3) * drift * 1.4); eye.y += noise(n * 0.7, 4) * drift * 1.4;
    cam.fov = fov;
    cam.near = c.near ?? Math.max(0.004, Math.min(0.1, dist * 0.04));
    cam.far = c.far ?? Math.max(400, dist * 60);
    cam.up.copy(up);
    cam.position.copy(eye);
    cam.lookAt(aim);
    if (c.roll || c.rollTo) cam.rotateZ(THREE.MathUtils.degToRad(THREE.MathUtils.lerp(c.roll || 0, c.rollTo ?? c.roll ?? 0, k)));
    cam.updateMatrixWorld(true);
    s.aim = aim;
    if (s.world.backdrop) {
      const size = s.world.backdropSize, need = Math.max(Math.hypot(cam.position.x, cam.position.z) / (size * 0.62), cam.position.y / (size * 1.4));
      s.world.backdrop.scale.setScalar(need > 1 ? 2 ** Math.ceil(Math.log2(need)) : 1);
    }
    const focus = c.focus ? cam.position.distanceTo(point(c.focus, new THREE.Vector3())) : dist;
    // blur 1 looks like a fast portrait lens at any scale; 0 keeps everything sharp.
    return { focus, aperture: (c.blur ?? 0.5) * focus * 0.012, reach: c.reach ?? clamp(dist * Math.tan(THREE.MathUtils.degToRad(fov) / 2) * 2.1, 0.03, s.world.long || 60), c };
  }

  // Does the camera follow something that draw() moves?
  follows(c) { return typeof c === 'function' || [c?.from, c?.at, c?.to, c?.look, c?.lookTo, c?.focus].some((p) => p && (p.isObject3D || p.root)); }

  pose(shot, time, first, view = null, settled = false) {
    const world = view?.world || shot.world;
    this.restore(shot, world);
    const t = time - shot.at;
    const s = { film: this, shot, world, t, abs: time, dur: shot.dur, p: clamp(t / shot.dur), camera: this.cam ||= new THREE.PerspectiveCamera(40, W / H, 0.05, 500), hud: this.hud, lens: () => {}, W, H };
    s.camera = view ? (this.lensCam ||= new THREE.PerspectiveCamera(40, 1, 0.05, 500)) : s.camera;
    s.between = (a, b, e = ease.inOut) => e((t - a) / (b - a || 1e-9));
    s.camera.aspect = view ? 1 : W / H;
    const drawing = first && !view;
    this.hud.on = drawing;
    if (!view) this.hud.shot = s;
    if (drawing) { this.hud.begin(this.ctx, s); this.lenses = []; s.lens = (spec) => this.lenses.push(spec); }
    // Aim first so that draw() can project points, then again in case draw() moved what the camera follows.
    const spec = view?.camera || shot.camera;
    let lens = settled ? null : this.camera(spec, s);
    s.camera.updateProjectionMatrix();
    s.camera.matrixWorldInverse.copy(s.camera.matrixWorld).invert();
    (view?.draw || shot.draw)?.(s);
    if (settled || view || this.follows(spec)) lens = this.camera(spec, s);
    const look = { world, camera: s.camera, center: s.aim, samples: shot.samples, shutter: this.shutter(shot, time), grade: shot.grade, exposure: shot.exposure, ...lens, ...(s.look || {}) };
    if (!view) this.transition(shot, time, s, look);
    return look;
  }

  transition(shot, time, s, look) {
    const next = this.shots[shot.index + 1];
    const into = shot.index ? shot.enter : 'cut', out = next?.enter || 'cut';
    const a = time - shot.at, b = shot.end - time;
    const cam = s.camera;
    const whip = (dir, k, sign) => {
      const e = k * k;
      cam.rotateY(THREE.MathUtils.degToRad(34) * e * dir[0] * sign); cam.rotateX(THREE.MathUtils.degToRad(34) * e * dir[1] * sign);
      cam.updateMatrixWorld(true);
      look.smear = [0.42 * k * dir[0], 0.42 * k * dir[1]];
    };
    if (WHIPS[into] && a < 0.2) whip(WHIPS[into], 1 - a / 0.2, -1);
    if (WHIPS[out] && b < 0.12) whip(WHIPS[out], 1 - b / 0.12, 1);
    if (into === 'zoom' && a < 0.24) { const k = 1 - a / 0.24; look.zoomBlur = 0.5 * k; cam.fov *= 1 + 0.4 * k * k; }
    if (out === 'zoom' && b < 0.14) { const k = 1 - b / 0.14; look.zoomBlur = 0.7 * k; cam.fov *= 1 - 0.55 * k * k; }
    if (into === 'flash' && a < 0.22) look.flash = (1 - a / 0.22) ** 2 * 0.9;
    if (into === 'dip' && a < 0.18) look.fade = 1 - a / 0.18;
    if (out === 'dip' && b < 0.14) look.fade = 1 - b / 0.14;
  }

  // Motion blur opens up over the first moments: the very first frame is the one people judge, so it is sharp.
  shutter(shot, time) { return time < 0.2 ? (shot.shutter ?? 0.5) * clamp(time / 0.2) ** 2 : shot.shutter; }

  // Loads the location photos this frame needs and lets go of older ones.
  async open(worlds) {
    const need = worlds.map((w) => w.photo).filter(Boolean);
    this.photos = [...(this.photos || []).filter((p) => !need.includes(p)), ...need];
    while (this.photos.length > Math.max(2, need.length)) await this.photos.shift().close();
    await Promise.all(need.map((p) => p.open()));
  }

  async render(time, frame = Math.round(time * this.fps)) {
    const shot = this.shotAt(time);
    const { renderer, ctx, scale } = this;
    // A first pose collects this frame's graphics and picture-in-picture requests.
    // A camera that follows someone is only right once they are posed, so labels wait for a second pass.
    const live = this.follows(shot.camera);
    if (live) this.pose(shot, time, false);
    this.pose(shot, time, true, null, live);
    const lenses = this.lenses.splice(0), queue = this.hud.queue.splice(0), boxes = this.hud.boxes;
    await this.open([shot.world, ...lenses.map((l) => l.world).filter(Boolean)]);
    const insets = lenses.map((spec) => {
      const size = Math.round((spec.r || 230) * 2 * scale);
      renderer.render(time, (t) => this.pose(shot, t, false, spec), { width: size, height: size, samples: Math.max(4, Math.ceil(renderer.samples / 2)), frame });
      const c = document.createElement('canvas'); c.width = c.height = size;
      c.getContext('2d').drawImage(renderer.canvas, 0, renderer.canvas.height - size, size, size, 0, 0, size, size);
      return [spec, c];
    });
    renderer.render(time, (t) => this.pose(shot, t, false), { frame });
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(renderer.canvas, 0, 0);
    ctx.scale(scale, scale);
    // The cameras moved during sampling; put them back before projecting labels.
    this.pose(shot, time, false);
    this.hud.queue = queue; this.hud.boxes = boxes;
    const t = time - shot.at;
    for (const [spec, c] of insets) this.inset(spec, c, t, shot);
    this.hud.flush();
    drawCaptions(ctx, this.groups, time, this.captions);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    return shot;
  }

  inset({ x = 780, y = 520, r = 230, color = 'white', from = 0.05, to = null, label = '', point: target = null }, canvas, t, shot) {
    const k = this.hud.show.call({ shot: { t, dur: shot.dur } }, from, to, 0.3);
    if (!k) return;
    const { ctx } = this, c = INK[color] || color;
    ctx.save();
    ctx.globalAlpha = k.alpha;
    if (target) {
      const p = this.hud.place(target);
      const a = Math.atan2(p.y - y, p.x - x);
      ctx.strokeStyle = c; ctx.lineWidth = 6; ctx.beginPath(); ctx.moveTo(x + Math.cos(a) * r, y + Math.sin(a) * r); ctx.lineTo(p.x, p.y); ctx.stroke();
      ctx.beginPath(); ctx.arc(p.x, p.y, 26, 0, 7); ctx.stroke();
    }
    ctx.translate(x, y); ctx.scale(k.pop, k.pop);
    ctx.shadowColor = 'rgba(0,0,0,0.6)'; ctx.shadowBlur = 40; ctx.fillStyle = '#000';
    ctx.beginPath(); ctx.arc(0, 0, r, 0, 7); ctx.fill(); ctx.shadowColor = 'transparent';
    ctx.save(); ctx.clip(); ctx.drawImage(canvas, -r, -r, r * 2, r * 2); ctx.restore();
    ctx.lineWidth = 12; ctx.strokeStyle = c; ctx.beginPath(); ctx.arc(0, 0, r, 0, 7); ctx.stroke();
    if (label) { ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; this.hud.outlined(ctx, label, 0, r + 6, 44, '#fff', 900); }
    ctx.restore();
  }
}

export { THREE, Person, World, INK, W, H, point };
