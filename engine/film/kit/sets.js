// Built locations. Each returns a World ready for people, props and a camera.
import * as THREE from 'three';
import * as assets from './assets.js';
import { photoDome } from './world.js';
import { point } from './people.js';

// Seamless coloured backdrop with studio lighting: product shots, coins, chips, anything macro.
export async function studio(film, { color = '#2f6bff', floor = null, light = 'studio_small_08', turn = 0, power = 1, shine = 0.15, size = 12, horizon = 0.5 } = {}) {
  const w = film.world('studio');
  w.useHdr(await assets.hdr(light), { turn, power: 1 });
  // Studio photos differ a lot in exposure; bring every one to the same level.
  const up = w.probe.up.reduce((a, b) => a + b, 0) / 3 + Math.max(0, w.probe.key.direction.y) * w.probe.key.color.reduce((a, b) => a + b, 0) / 3;
  w.gain = (3.4 / Math.max(0.05, up)) * power;
  w.scene.environmentIntensity = w.gain;
  // Floor to wall in one sweep whose bend eases in and out, so no horizon line shows.
  const curve = [];
  let x = 0, y = 0;
  for (let i = 0; i < 64; i++) { curve.push(new THREE.Vector2(x, y)); const k = i / 63, a = k * k * (3 - 2 * k) * Math.PI / 2, step = 1 / 50; x += Math.cos(a) * step; y += Math.sin(a) * step; }
  const reach = x, shape = [new THREE.Vector2(0, 0), ...curve.map((p) => new THREE.Vector2(size * (0.4 + 0.6 * p.x / reach), size * 0.6 * p.y / reach)),
    ...Array.from({ length: 13 }, (_, i) => new THREE.Vector2(size * Math.max(0.001, Math.cos(i * Math.PI / 24)), size * (2 + Math.sin(i * Math.PI / 24))))]; // closed overhead for low angles
  const base = new THREE.Color(floor || color), back = new THREE.Color(color);
  const mat = new THREE.MeshPhysicalMaterial({ color: base, roughness: 1 - shine * 0.75, metalness: 0, side: THREE.DoubleSide, envMapIntensity: 0.55 });
  const sweep = new THREE.Mesh(new THREE.LatheGeometry(shape, 96), mat);
  sweep.receiveShadow = true; sweep.name = 'backdrop';
  if (floor) mat.onBeforeCompile = (sh) => {
    sh.uniforms.backColor = { value: back }; sh.uniforms.blendAt = { value: size * horizon * 0.2 };
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying float vUp;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvUp = position.y;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vUp; uniform vec3 backColor; uniform float blendAt;')
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = mix(diffuseColor.rgb, backColor, smoothstep(0.0, blendAt, vUp));');
  };
  w.add(sweep);
  // The backdrop grows with the shot, so the camera never ends up behind the wall.
  w.backdrop = sweep; w.backdropSize = size;
  return w;
}

// Black sky, thousands of stars, one hard sun.
export function space(film, { stars = 5000, azimuth = 55, elevation = 20, power = 4.2, ambient = 0.05, seed = 3 } = {}) {
  const w = film.world('space');
  w.sun({ azimuth, elevation, color: 0xfff6ea, power, softness: 0.4 });
  w.sky({ color: 0x9db8ff, power: ambient });
  w.scene.background = new THREE.Color(0x010207);
  const r = film.random(seed), pos = [], col = [], size = [];
  for (let i = 0; i < stars; i++) {
    const u = r(-1, 1), a = r(0, Math.PI * 2), s = Math.sqrt(1 - u * u), R = 300;
    pos.push(Math.cos(a) * s * R, u * R, Math.sin(a) * s * R);
    const warm = r(), b = 0.35 + r() ** 6 * 5;
    col.push(b * (0.75 + warm * 0.3), b * 0.88, b * (1.15 - warm * 0.35)); size.push(1.4 + r() ** 8 * 4);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setAttribute('size', new THREE.Float32BufferAttribute(size, 1));
  const m = new THREE.ShaderMaterial({ uniforms: { scale: { value: film.scale } }, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: 'attribute float size; uniform float scale; varying vec3 vC; void main(){ vC=color; vec4 p=projectionMatrix*mat4(mat3(viewMatrix))*vec4(position,1.0); gl_Position=p.xyww; gl_Position.z=p.w*0.99999; gl_PointSize=max(1.0,size*1.5*scale); }',
    fragmentShader: 'varying vec3 vC; void main(){ float d=length(gl_PointCoord-0.5); gl_FragColor=vec4(vC*smoothstep(0.5,0.0,d),1.0); }' });
  const p = new THREE.Points(g, m); p.frustumCulled = false; p.renderOrder = -20;
  w.add(p);
  w.grade.bloom = 0.2; w.grade.vignette = 0.3;
  return w;
}

// Open ground under a real sky. ground: a surface name; grass: true adds blades near `around`.
export async function outdoors(film, { sky = 'kloofendal_48d_partly_cloudy_puresky', ground = 'aerial_grass_rock', turn = 0, grass = false, around = [0, 0, 0], spread = 7, size = 160, tint = 0xffffff, haze = 0.0055, power = 1, tile = null } = {}) {
  const [texture, photo] = await Promise.all([assets.hdr(sky), assets.placePhoto(sky)]);
  const w = film.world(`outdoors ${sky}`);
  w.useHdr(texture, { photo: await photo.thumb(), turn, power });
  // Without ground the lower half of the photo (a grey smear) becomes clouds far below.
  const dome = photoDome(photo.texture, { radius: 380, turn, flat: false, open: !ground });
  w.photo = photo;
  w.add(dome); w.dome = dome;
  if (ground) {
    const m = await assets.surface(ground, { tint, rough: 1, size: tile });
    const plane = new THREE.Mesh(new THREE.CircleGeometry(size, 96).rotateX(-Math.PI / 2), m);
    plane.receiveShadow = true; plane.name = 'ground';
    w.add(plane); w.ground = plane;
  }
  if (haze) { const c = w.probe.grid, o = (62 * 256 + 128) * 3; w.scene.fog = new THREE.FogExp2(new THREE.Color(Math.min(1, c[o] * w.gain), Math.min(1, c[o + 1] * w.gain), Math.min(1, c[o + 2] * w.gain)), haze); }
  if (grass) w.add(film.grass({ around, spread }));
  return w;
}

// The ground sliced open like a cake: grass on top, then named layers going down.
// layers: [{ surface, depth, tint }]; the cut face is at z = 0, looking from +z.
export async function cutaway(film, { layers = [{ surface: 'brown_mud', depth: 1.2 }, { surface: 'excavated_soil_wall', depth: 3 }, { surface: 'rock_face', depth: 8 }], width = 40, deep = 20, sky = 'kloofendal_48d_partly_cloudy_puresky', turn = 0, grass = true, hole = null } = {}) {
  const w = await outdoors(film, { sky, ground: null, turn, haze: 0 });
  w.dome.material.uniforms.open.value = 0;
  let y = 0;
  w.layers = [];
  for (const [i, l] of layers.entries()) {
    const m = await assets.surface(l.surface, { tint: l.tint ?? 0xffffff, size: l.tile, bump: 1.4 });
    m.side = THREE.DoubleSide;
    const block = (x0, x1) => {
      const g = new THREE.BoxGeometry(x1 - x0, l.depth, deep, 1, 1, 1);
      const b = new THREE.Mesh(g, m); b.position.set((x0 + x1) / 2, y - l.depth / 2, -deep / 2); b.castShadow = b.receiveShadow = true; w.add(b); return b;
    };
    // hole: { x, width, depth } leaves a shaft you can see into.
    if (hole && -y < hole.depth) {
      const a = hole.x - hole.width / 2, b = hole.x + hole.width / 2, back = hole.width;
      block(-width / 2, a); block(b, width / 2);
      const g = new THREE.BoxGeometry(hole.width, l.depth, deep - back);
      const m3 = new THREE.Mesh(g, m); m3.position.set(hole.x, y - l.depth / 2, -back - (deep - back) / 2); m3.castShadow = m3.receiveShadow = true; w.add(m3);
      if (-y + l.depth > hole.depth) { const h = -y + l.depth - hole.depth; const f = new THREE.Mesh(new THREE.BoxGeometry(hole.width, h, back), m); f.position.set(hole.x, y - l.depth + h / 2, -back / 2); f.receiveShadow = true; w.add(f); }
    } else block(-width / 2, width / 2);
    w.layers.push({ ...l, top: y, bottom: y - l.depth });
    y -= l.depth;
    void i;
  }
  if (grass) w.add(film.grass({ around: [0, 0, -3], spread: 9, box: [width, 6], skip: hole ? [hole.x - hole.width / 2, hole.x + hole.width / 2] : null }));
  return w;
}

// A plain room, open towards the camera (+z). Good for beds, desks, sofas.
export async function room(film, { width = 5, depth = 4.5, height = 2.8, wall = '#c9d3df', floor = 'laminate_floor_02', light = 'lebombo', turn = 0, power = 1, night = false } = {}) {
  const w = film.world('room');
  w.useHdr(await assets.hdr(light), { turn, power: 1 });
  const up = w.probe.up.reduce((a, b) => a + b, 0) / 3 + Math.max(0, w.probe.key.direction.y) * w.probe.key.color.reduce((a, b) => a + b, 0) / 3;
  w.gain = ((night ? 0.35 : 2.6) / Math.max(0.05, up)) * power;
  w.scene.environmentIntensity = w.gain;
  const paint = String(wall).startsWith('#') ? film.paint(wall, { rough: 0.92 }) : await assets.surface(wall);
  const slab = (g, m, x, y, z, cast = false) => { const b = new THREE.Mesh(g, m); b.position.set(x, y, z); b.receiveShadow = true; b.castShadow = cast; w.add(b); return b; };
  slab(new THREE.BoxGeometry(width, 0.1, depth + 3), await assets.surface(floor), 0, -0.05, 1.5);
  slab(new THREE.BoxGeometry(width, height, 0.1), paint, 0, height / 2, -depth / 2);
  slab(new THREE.BoxGeometry(0.1, height, depth + 3), paint, -width / 2, height / 2, 1.5);
  slab(new THREE.BoxGeometry(0.1, height, depth + 3), paint, width / 2, height / 2, 1.5);
  slab(new THREE.BoxGeometry(width, 0.1, depth + 3), film.paint('#f4f6f8', { rough: 0.95 }), 0, height + 0.05, 1.5);
  const trim = film.paint('#f2f4f7', { rough: 0.5 });
  slab(new THREE.BoxGeometry(width, 0.12, 0.03), trim, 0, 0.06, -depth / 2 + 0.065);
  if (night) w.grade.tint = [0.86, 0.94, 1.12];
  return w;
}

// Inside a tube: blood vessel, pipe, wire, tunnel, optical fibre. The camera travels along -z.
// kind: 'vein' (soft, wet), 'pipe' (metal rings), 'fibre' (glowing glass), 'plain'.
export function tube(film, { kind = 'vein', radius = 1, length = 60, color = null, light = null, rough = null, bumps = null, rings = null, power = 1, seed = 2 } = {}) {
  const look = { vein: ['#9c1a1c', '#ffd2b8', 0.42, 0.22, 0], pipe: ['#8a949e', '#dcecff', 0.34, 0.01, 5], fibre: ['#0b3c8f', '#7fd0ff', 0.12, 0.02, 0], plain: ['#8a8f98', '#ffffff', 0.6, 0.04, 0] }[kind] || ['#9c1a1c', '#ffd2b8', 0.42, 0.22, 0];
  color ??= look[0]; light ??= look[1]; rough ??= look[2]; bumps ??= look[3]; rings ??= look[4];
  const w = film.world('tube');
  const g = new THREE.CylinderGeometry(radius, radius, length, 128, Math.min(900, Math.round(length * 14)), true).rotateX(Math.PI / 2);
  const p = g.attributes.position, v = new THREE.Vector3(), col = [], c = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const a = Math.atan2(v.y, v.x), z = v.z / radius;
    const wide = Math.sin(a * 3 + z * 1.3 + seed) * 0.5 + Math.sin(a * 5 - z * 2.1) * 0.3 + Math.sin(z * 4.3 + a * 2) * 0.2;
    const fine = Math.sin(a * 23 + Math.sin(z * 9) * 2) * Math.sin(z * 17 + Math.sin(a * 7) * 2);
    const ring = rings ? Math.max(0, Math.sin(z * rings)) ** 14 : 0;
    const k = 1 - bumps * (wide * 0.5 + fine * 0.07) - ring * 0.07;
    p.setXYZ(i, v.x * k, v.y * k, v.z);
    // Thin branching vessels and darker hollows, so the wall reads as tissue and speed is visible.
    const vein = kind === 'vein' ? Math.max(0, 1 - Math.abs(Math.sin(a * 4 + Math.sin(z * 1.7) * 1.8 + Math.sin(z * 5.1) * 0.35)) * 9) : 0;
    c.set(color).multiplyScalar(1 + wide * 0.22 + fine * 0.08 + ring * 0.5).lerp(new THREE.Color('#4a0610'), vein * 0.55); col.push(c.r, c.g, c.b);
  }
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  const m = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: rough, metalness: kind === 'pipe' ? 0.7 : 0, side: THREE.BackSide, clearcoat: kind === 'vein' ? 0.35 : 0, clearcoatRoughness: 0.3 });
  const t = new THREE.Mesh(g, m); t.receiveShadow = true; w.add(t); w.wall = t;
  w.sky({ color: light, power: 0.7 * power });
  w.sun({ azimuth: 0, elevation: 80, power: 0.001 });
  w.head = w.lamp({ at: [0, 0, 1], to: [0, 0, -6], size: 0.4 * radius, power: 3.4 * power * radius * radius, angle: 80, color: light });
  const far = new THREE.Color(color).lerp(new THREE.Color(light), 0.35);
  w.scene.fog = new THREE.Fog(far, radius * 7, radius * 30);
  w.scene.background = far;
  // Keep the light with the camera: call w.follow(s) inside draw.
  w.follow = (s) => { const q = s.camera.position; w.head.set({ at: [q.x + radius * 0.3, q.y + radius * 0.4, q.z + 0.2 * radius], to: [q.x, q.y - radius * 0.2, q.z - 6 * radius] }); };
  return w;
}

export function aim(film, a, b) { return point(b).sub(point(a)).normalize(); }
