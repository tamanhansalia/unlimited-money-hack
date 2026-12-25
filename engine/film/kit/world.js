// A World is one location: its scene, its lights and its colour grade.
import * as THREE from 'three';
import { LightProbe, photoGain } from './light.js';

const UP = new THREE.Vector3(0, 1, 0);
const tmp = new THREE.Vector3();
const FILL = 0.42; // see core.js: diffuse share left to unshadowed image light

function shadowLight(size) {
  const light = new THREE.DirectionalLight(0xffffff, 1);
  light.castShadow = true;
  light.shadow.mapSize.set(size, size);
  light.shadow.bias = -0.0006;
  return light;
}

function tangent(dir, a, b) {
  a.crossVectors(Math.abs(dir.y) > 0.9 ? tmp.set(1, 0, 0) : UP, dir).normalize();
  b.crossVectors(dir, a);
}

export class World {
  constructor(renderer, { name = 'world', shadowSize = 2048 } = {}) {
    this.name = name;
    this.renderer = renderer;
    this.scene = new THREE.Scene();
    this.key = shadowLight(shadowSize);
    this.fill = shadowLight(1024);
    // A crew would hold a reflector next to the lens; without one, faces in hard sun go black.
    this.bounce = new THREE.DirectionalLight(0xffffff, 0);
    this.scene.add(this.key, this.key.target, this.fill, this.fill.target, this.bounce, this.bounce.target);
    this.keyDir = new THREE.Vector3(0.5, 0.8, 0.4).normalize();
    this.keyColor = new THREE.Color(1, 1, 1);
    this.keyPower = 3;
    this.keySpread = 0.02;
    this.skyColor = new THREE.Color(0.8, 0.9, 1);
    this.skyPower = 1.2;
    this.probe = null;
    this.gain = 1;
    this.turn = 0;
    this.lamps = [];
    this.reach = null;
    this.grade = { exposure: 1, bloom: 0.1, contrast: 1.06, saturation: 1.1, vignette: 0.22, grain: 0.014, bloomFrom: 1.1 };
  }

  add(...objects) { this.scene.add(...objects); return objects[0]; }

  // Directional key light. azimuth/elevation in degrees; softness is the light's apparent radius in degrees.
  sun({ azimuth = 40, elevation = 50, color = 0xffffff, power = 3, softness = 1.2 } = {}) {
    const a = THREE.MathUtils.degToRad(azimuth), e = THREE.MathUtils.degToRad(elevation);
    this.keyDir.set(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e));
    this.keyColor.set(color); this.keyPower = power; this.keySpread = THREE.MathUtils.degToRad(softness);
    this.keyFixed = true;
    return this;
  }

  sky({ color = 0xdfeaff, power = 1.2 } = {}) {
    this.skyColor.set(color); this.skyPower = power; this.skyFixed = true;
    return this;
  }

  // A soft lamp with a real size: { at, to, size, color, power, angle }. Power is roughly the brightness at 2 m.
  lamp({ at = [0, 3, 2], to = [0, 1, 0], size = 0.6, color = 0xffffff, power = 4, angle = 60, shadow = true } = {}) {
    const light = new THREE.SpotLight(new THREE.Color(color), power * 4, 0, THREE.MathUtils.degToRad(angle), 0.7, 2);
    light.castShadow = shadow;
    light.shadow.mapSize.set(1024, 1024);
    light.shadow.bias = -0.0012;
    light.shadow.radius = 3;
    light.position.fromArray(at);
    light.target.position.fromArray(to);
    this.scene.add(light, light.target);
    const lamp = { light, at: new THREE.Vector3().fromArray(at), to: new THREE.Vector3().fromArray(to), size, power,
      set(next) {
        if (next.at) lamp.at.fromArray(next.at.toArray ? next.at.toArray() : next.at);
        if (next.to) lamp.to.fromArray(next.to.toArray ? next.to.toArray() : next.to);
        if (next.power != null) light.intensity = next.power * 4;
        if (next.color != null) light.color.set(next.color);
        light.target.position.copy(lamp.to);
        return lamp;
      } };
    this.lamps.push(lamp);
    return lamp;
  }

  useHdr(texture, { photo = null, turn = 0, power = 1 } = {}) {
    this.probe = new LightProbe(texture);
    this.gain = photo ? photoGain(photo, this.probe) : 1;
    // Bring every location to a usable exposure: a white shirt stays below clipping
    // and a dim cellar still shows a face. Hard sun is softened towards the sky light.
    const sum = (c) => (c[0] + c[1] + c[2]) / 3;
    const level = sum(this.groundLight(16)) || 1;
    this.gain *= THREE.MathUtils.clamp(level, 1.5, 3.9) / level;
    const key = this.probe.key, direct = sum(key.color) * Math.max(0.15, key.direction.y) * this.gain;
    const most = 0.56 * Math.min(level, 3.9);
    this.keySoft = direct > most ? most / direct : 1;
    this.level = THREE.MathUtils.clamp(level, 1.5, 3.9);
    this.gain *= power;
    this.turn = THREE.MathUtils.degToRad(turn);
    texture.mapping = THREE.EquirectangularReflectionMapping;
    this.scene.environment = this.renderer.pmrem.fromEquirectangular(texture).texture;
    this.scene.environmentIntensity = this.gain;
    this.scene.environmentRotation.set(0, this.turn, 0);
    return this;
  }

  // Total light on level ground, used to blend real shadows into a photo of the ground.
  groundLight(n) {
    const total = [0, 0, 0];
    const add = (c, k) => { total[0] += c[0] * k; total[1] += c[1] * k; total[2] += c[2] * k; };
    if (this.probe) {
      const p = this.probe;
      add(p.key.color, Math.max(0, p.key.direction.y) * this.gain * (this.keySoft ?? 1));
      for (let i = 0; i < n; i++) { const s = p.sky(i, n); add(s.color, s.direction.y * this.gain / n); }
      add(p.up, this.gain * FILL);
    }
    return total;
  }

  // Called once per render sample.
  light(look, i, n) {
    const r = Math.max(0.05, look.reach ?? this.reach ?? 6);
    const c = look.center;
    const a = World.a, b = World.b, d = World.d;
    const angle = i * 2.39996, rad = Math.sqrt((i + 0.5) / n);

    if (this.probe && !this.keyFixed) {
      const k = this.probe.key;
      d.copy(k.direction).applyAxisAngle(UP, this.turn);
      tangent(d, a, b);
      d.addScaledVector(a, Math.cos(angle) * rad * k.spread * 1.6).addScaledVector(b, Math.sin(angle) * rad * k.spread * 1.6).normalize();
      const g = this.gain * (this.keySoft ?? 1);
      this.key.color.setRGB(k.color[0] * g, k.color[1] * g, k.color[2] * g);
      this.key.intensity = 1;
    } else {
      d.copy(this.keyDir);
      tangent(d, a, b);
      d.addScaledVector(a, Math.cos(angle) * rad * this.keySpread).addScaledVector(b, Math.sin(angle) * rad * this.keySpread).normalize();
      this.key.color.copy(this.keyColor);
      this.key.intensity = this.keyPower;
    }
    this.aim(this.key, d, c, r, this.key.shadow.mapSize.x);

    if (this.probe && !this.skyFixed) {
      const s = this.probe.sky(i, n);
      d.copy(s.direction).applyAxisAngle(UP, this.turn);
      this.fill.color.setRGB(s.color[0] * this.gain, s.color[1] * this.gain, s.color[2] * this.gain);
      this.fill.intensity = 1;
    } else {
      const t = Math.sqrt((i + 0.5) / n) * 0.94;
      d.set(Math.cos(angle + 0.7) * t, Math.sqrt(1 - t * t), Math.sin(angle + 0.7) * t);
      this.fill.color.copy(this.skyColor);
      this.fill.intensity = this.skyPower * 1.5;
    }
    this.aim(this.fill, d, c, r, 1024);

    this.bounce.position.copy(look.camera.position); this.bounce.position.y += 0.35 * look.camera.position.distanceTo(c);
    this.bounce.target.position.copy(c); this.bounce.target.updateMatrixWorld();
    this.bounce.intensity = (look.bounce ?? this.bouncePower ?? 0.3) * (this.level ?? 2.4) * this.gainNow();

    for (const lamp of this.lamps) {
      d.copy(lamp.to).sub(lamp.at).normalize();
      tangent(d, a, b);
      lamp.light.position.copy(lamp.at)
        .addScaledVector(a, Math.cos(angle) * rad * lamp.size * 0.5)
        .addScaledVector(b, Math.sin(angle) * rad * lamp.size * 0.5);
    }
  }

  gainNow() { return this.probe ? 1 : 0.4; }

  aim(light, dir, center, r, size) {
    const cam = light.shadow.camera;
    const far = r * 8 + 4;
    light.target.position.copy(center);
    light.position.copy(center).addScaledVector(dir, far * 0.5);
    light.target.updateMatrixWorld();
    light.visible = light.intensity > 0;
    if (cam.right !== r || cam.far !== far) {
      cam.left = -r; cam.right = r; cam.top = r; cam.bottom = -r; cam.near = 0.01; cam.far = far;
      cam.updateProjectionMatrix();
    }
    light.shadow.normalBias = (2 * r / size) * 1.6;
    light.shadow.radius = light === this.fill ? 5 : 1.6;
  }
}
World.a = new THREE.Vector3(); World.b = new THREE.Vector3(); World.d = new THREE.Vector3();

// Multiplies the photo underneath by the share of light that still arrives, so
// people and props cast matching shadows onto photographed ground.
export function shadowCatcher(world, { radius = 8, strength = 1, samples = 12 } = {}) {
  const total = world.groundLight(samples);
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff, roughness: 1, metalness: 0, transparent: true, depthWrite: false,
    blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.ZeroFactor, blendDst: THREE.SrcColorFactor,
    blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
  });
  const norm = new THREE.Vector3(Math.PI / Math.max(1e-4, total[0]), Math.PI / Math.max(1e-4, total[1]), Math.PI / Math.max(1e-4, total[2]));
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.catcher = { value: norm };
    shader.uniforms.reach = { value: radius };
    shader.uniforms.strength = { value: strength };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vFloor;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFloor = position.xy;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vFloor; uniform vec3 catcher; uniform float reach, strength;')
      .replace('#include <opaque_fragment>', `
        vec3 share = (reflectedLight.directDiffuse + reflectedLight.indirectDiffuse) * catcher;
        float edge = 1.0 - smoothstep(reach * 0.62, reach * 0.98, length(vFloor));
        gl_FragColor = vec4(mix(vec3(1.0), share, edge * strength), 1.0);`)
      .replace('#include <tonemapping_fragment>', '').replace('#include <colorspace_fragment>', '');
  };
  const mesh = new THREE.Mesh(new THREE.CircleGeometry(radius, 64), mat);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = 0.002;
  mesh.receiveShadow = true;
  mesh.renderOrder = -5;
  mesh.name = 'shadow-catcher';
  return mesh;
}

// The photo itself: a dome whose lower half is flattened onto the floor so that
// people can stand in it and the camera can move a few metres.
export function photoDome(texture, { eye = 1.6, radius = 14, turn = 0, glow = 2.2, dim = 1, flat = true, open = false } = {}) {
  const geo = new THREE.SphereGeometry(radius, 160, 80);
  geo.scale(1, 1, -1);
  const pos = geo.getAttribute('position');
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    if (flat && v.y < 0) {
      const y1 = -eye * 1.5;
      const f = v.y < y1 ? -eye / v.y : 1 - (v.y * v.y) / (3 * y1 * y1);
      v.multiplyScalar(f).toArray(pos.array, 3 * i);
    }
  }
  geo.computeVertexNormals();
  const mat = new THREE.ShaderMaterial({
    uniforms: { map: { value: texture }, turn: { value: THREE.MathUtils.degToRad(turn) }, eye: { value: eye }, glow: { value: glow }, dim: { value: dim }, open: { value: open ? 1 : 0 } },
    vertexShader: `varying vec3 vDir; uniform float turn;
      void main() { float c = cos(turn), s = sin(turn);
        vDir = vec3(c * position.x - s * position.z, position.y, s * position.x + c * position.z);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `varying vec3 vDir; uniform sampler2D map; uniform float glow, dim, open;
      void main() { vec3 d = normalize(vDir);
        float drop = d.y;
        if (open > 0.5 && d.y < 0.0) d = vec3(-d.x, -d.y, -d.z);
        vec2 uv = vec2(atan(d.z, d.x) * 0.15915494 + 0.5, asin(clamp(d.y, -1.0, 1.0)) * 0.31830989 + 0.5);
        // The seam behind +-180 degrees must not pick the smallest mip level.
        vec2 dx = dFdx(uv), dy = dFdy(uv);
        dx.x = dx.x - floor(dx.x + 0.5); dy.x = dy.x - floor(dy.x + 0.5);
        vec3 c = textureGrad(map, uv, dx, dy).rgb;
        if (open > 0.5) {
          // One haze colour for both halves, so no line shows where they meet.
          vec3 haze = 0.5 * (textureGrad(map, vec2(uv.x, 0.53), vec2(0.12, 0.0), vec2(0.0, 0.03)).rgb
            + textureGrad(map, vec2(fract(uv.x + 0.5), 0.53), vec2(0.12, 0.0), vec2(0.0, 0.03)).rgb);
          c = mix(haze, c, smoothstep(0.0, 0.3, abs(drop)) * (drop < 0.0 ? 0.8 : 1.0));
        }
        float l = max(c.r, max(c.g, c.b));
        gl_FragColor = vec4(c * dim * (1.0 + glow * smoothstep(0.86, 1.0, l)), 1.0); }`,
    side: THREE.FrontSide, toneMapped: false,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.y = flat ? eye : 0;
  mesh.renderOrder = -10;
  mesh.name = 'photo';
  mesh.frustumCulled = false;
  return mesh;
}
