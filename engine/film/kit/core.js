// Film renderer: every output frame is the average of many jittered renders.
// Jittering the pixel, the lens, the shutter time and the lights in the same
// loop gives anti-aliasing, depth of field, motion blur and soft shadows that
// agree with each other, without screen-space tricks.
import * as THREE from 'three';

export const W = 1080;
export const H = 1920;

// Image light alone cannot be blocked, so scenes look flat. Most of the ambient
// light comes from the jittered sky light (which casts shadows) instead; this
// keeps reflections at full strength while dimming only the diffuse part.
THREE.ShaderChunk.lights_fragment_maps = THREE.ShaderChunk.lights_fragment_maps.replace(
  'iblIrradiance += getIBLIrradiance( geometryNormal );',
  'iblIrradiance += getIBLIrradiance( geometryNormal ) * 0.42;');

const halton = (i, base) => {
  let f = 1, r = 0;
  for (let n = i + 1; n > 0; n = Math.floor(n / base)) { f /= base; r += f * (n % base); }
  return r;
};

const FULLSCREEN = `
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

function pass(fragmentShader, uniforms, extra = {}) {
  return new THREE.ShaderMaterial({
    vertexShader: FULLSCREEN, fragmentShader, uniforms,
    depthTest: false, depthWrite: false, toneMapped: false, ...extra,
  });
}

const target = (w, h, extra = {}) => new THREE.WebGLRenderTarget(w, h, {
  type: THREE.HalfFloatType, format: THREE.RGBAFormat, colorSpace: THREE.LinearSRGBColorSpace,
  minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false, ...extra,
});

// Fills the gaps between lens samples so a 12-sample blur looks like a real one,
// and tames single-pixel highlights before they are averaged.
const LENS = `
  varying vec2 vUv;
  uniform sampler2D tColor, tDepth;
  uniform vec2 px;
  uniform float near, far, focus, coc, weight, turn, maxLight;
  float viewZ(vec2 uv) {
    float d = texture2D(tDepth, uv).x;
    return near * far / (far - d * (far - near));
  }
  vec3 tap(vec2 uv) { return min(texture2D(tColor, uv).rgb, vec3(maxLight)); }
  void main() {
    vec3 c = tap(vUv);
    if (coc > 0.0) {
      float z = viewZ(vUv);
      float r = min(26.0, abs(1.0 - focus / z) * coc);
      if (r > 0.6) {
        float sum = 1.0;
        for (int i = 0; i < 12; i++) {
          float a = turn + float(i) * 2.39996;
          vec2 uv = vUv + vec2(cos(a), sin(a)) * sqrt((float(i) + 0.6) / 12.0) * r * px;
          float zt = viewZ(uv);
          // A sharp object in front must not smear into the blur behind it.
          float w = zt < z - 0.02 * z ? clamp(abs(1.0 - focus / zt) * coc / r, 0.0, 1.0) : 1.0;
          c += tap(uv) * w; sum += w;
        }
        c /= sum;
      }
    }
    gl_FragColor = vec4(c * weight, weight);
  }`;

const DOWN = `
  varying vec2 vUv; uniform sampler2D tMap; uniform vec2 px; uniform float knee;
  vec3 s(vec2 o) { return texture2D(tMap, vUv + o * px).rgb; }
  void main() {
    vec3 c = s(vec2(0.0)) * 0.125;
    c += (s(vec2(-1.0,-1.0)) + s(vec2(1.0,-1.0)) + s(vec2(-1.0,1.0)) + s(vec2(1.0,1.0))) * 0.125;
    c += (s(vec2(-2.0,0.0)) + s(vec2(2.0,0.0)) + s(vec2(0.0,-2.0)) + s(vec2(0.0,2.0))) * 0.0625;
    c += (s(vec2(-2.0,-2.0)) + s(vec2(2.0,-2.0)) + s(vec2(-2.0,2.0)) + s(vec2(2.0,2.0))) * 0.03125;
    if (knee > 0.0) {
      float l = max(c.r, max(c.g, c.b));
      c *= smoothstep(knee * 0.7, knee * 2.2, l);
    }
    gl_FragColor = vec4(c, 1.0);
  }`;

const UP = `
  varying vec2 vUv; uniform sampler2D tMap; uniform vec2 px; uniform float gain;
  vec3 s(float x, float y) { return texture2D(tMap, vUv + vec2(x, y) * px).rgb; }
  void main() {
    vec3 c = s(0.0,0.0) * 4.0 + (s(-1.0,0.0) + s(1.0,0.0) + s(0.0,-1.0) + s(0.0,1.0)) * 2.0
           + s(-1.0,-1.0) + s(1.0,-1.0) + s(-1.0,1.0) + s(1.0,1.0);
    gl_FragColor = vec4(c / 16.0 * gain, 1.0);
  }`;

const FINISH = `
  varying vec2 vUv;
  uniform sampler2D tMap, tBloom;
  uniform vec2 smear, zoomAt;
  uniform vec3 lift, gain, tint;
  uniform float exposure, bloom, contrast, saturation, vignette, grain, seed, flash, fade, zoom, aberration;
  float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32 + seed); return fract(p.x * p.y); }
  vec3 fetch(vec2 uv) {
    vec2 d = (uv - 0.5) * aberration;
    return vec3(texture2D(tMap, uv + d).r, texture2D(tMap, uv).g, texture2D(tMap, uv - d).b);
  }
  // Khronos PBR Neutral: keeps product colours and skin saturated up to the highlights.
  vec3 neutral(vec3 c) {
    float x = min(c.r, min(c.g, c.b));
    float o = x < 0.08 ? x - 6.25 * x * x : 0.04;
    c -= o;
    float peak = max(c.r, max(c.g, c.b));
    if (peak < 0.76) return c;
    float d = 0.24;
    float p = 1.0 - d * d / (peak + d - 0.76);
    c *= p / peak;
    return mix(c, vec3(p), 1.0 - 1.0 / (0.15 * (peak - p) + 1.0));
  }
  void main() {
    vec3 c = vec3(0.0);
    float amount = length(smear) + abs(zoom);
    if (amount > 0.0004) {
      float jitter = hash(vUv * 700.0) - 0.5;
      for (int i = 0; i < 24; i++) {
        float k = (float(i) + 0.5 + jitter) / 24.0 - 0.5;
        c += texture2D(tMap, clamp(vUv + smear * k + (vUv - zoomAt) * zoom * k, 0.001, 0.999)).rgb;
      }
      c /= 24.0;
    } else c = fetch(vUv);
    c += texture2D(tBloom, vUv).rgb * bloom;
    c = c * exposure * tint;
    c = neutral(max(c, 0.0));
    c = pow(max(c, 0.0), vec3(1.0 / 2.2));
    c = c * (gain - lift) + lift;
    c = mix(vec3(0.5), c, contrast);
    float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
    c = mix(vec3(l), c, saturation);
    vec2 q = (vUv - 0.5) * vec2(0.86, 1.0);
    c *= 1.0 - vignette * smoothstep(0.18, 0.75, dot(q, q) * 2.0);
    c += (hash(vUv * vec2(1080.0, 1920.0)) - 0.5) * grain;
    c = mix(c, vec3(1.0), flash);
    c = mix(c, vec3(0.0), fade);
    gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
  }`;

export class Renderer {
  constructor({ samples = 12, fps = 30, scale = 1 } = {}) {
    this.scale = scale;
    this.w = Math.round(W * scale); this.h = Math.round(H * scale);
    this.fps = fps;
    this.samples = samples;
    this.canvas = document.createElement('canvas');
    const gl = this.gl = new THREE.WebGLRenderer({
      canvas: this.canvas, antialias: false, alpha: false, stencil: false,
      preserveDrawingBuffer: true, powerPreference: 'high-performance',
    });
    gl.setPixelRatio(1);
    gl.setSize(this.w, this.h, false);
    gl.autoClear = true;
    gl.toneMapping = THREE.NoToneMapping;
    gl.shadowMap.enabled = true;
    gl.shadowMap.type = THREE.PCFShadowMap;
    gl.shadowMap.autoUpdate = true;
    this.pmrem = new THREE.PMREMGenerator(gl);
    this.sizes = new Map();
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), null);
    this.quad.frustumCulled = false;
    this.flat = new THREE.Scene();
    this.flat.add(this.quad);
    this.ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.lens = pass(LENS, {
      tColor: { value: null }, tDepth: { value: null }, px: { value: new THREE.Vector2() },
      near: { value: 0.1 }, far: { value: 100 }, focus: { value: 1 }, coc: { value: 0 },
      weight: { value: 1 }, turn: { value: 0 }, maxLight: { value: 14 },
    }, { transparent: true, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor });
    this.down = pass(DOWN, { tMap: { value: null }, px: { value: new THREE.Vector2() }, knee: { value: 0 } });
    this.up = pass(UP, { tMap: { value: null }, px: { value: new THREE.Vector2() }, gain: { value: 1 } },
      { transparent: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor });
    this.finish = pass(FINISH, {
      tMap: { value: null }, tBloom: { value: null }, smear: { value: new THREE.Vector2() },
      zoomAt: { value: new THREE.Vector2(0.5, 0.5) }, zoom: { value: 0 },
      lift: { value: new THREE.Vector3() }, gain: { value: new THREE.Vector3(1, 1, 1) }, tint: { value: new THREE.Vector3(1, 1, 1) },
      exposure: { value: 1 }, bloom: { value: 0.12 }, contrast: { value: 1.05 }, saturation: { value: 1.08 },
      vignette: { value: 0.22 }, grain: { value: 0.018 }, seed: { value: 0 }, flash: { value: 0 }, fade: { value: 0 },
      aberration: { value: 0.0006 },
    });
  }

  targets(w, h) {
    const key = `${w}x${h}`;
    if (!this.sizes.has(key)) {
      const scene = target(w, h, { depthBuffer: true });
      scene.depthTexture = new THREE.DepthTexture(w, h, THREE.UnsignedIntType);
      const chain = [];
      for (let i = 0, cw = w, ch = h; i < 6; i++) {
        cw = Math.max(4, cw >> 1); ch = Math.max(4, ch >> 1);
        chain.push(target(cw, ch));
      }
      this.sizes.set(key, { scene, sum: target(w, h), chain });
    }
    return this.sizes.get(key);
  }

  blit(material, out, clear = false) {
    this.quad.material = material;
    this.gl.setRenderTarget(out);
    this.gl.autoClear = clear;
    this.gl.render(this.flat, this.ortho);
    this.gl.autoClear = true;
  }

  // draw(time, isMiddle) poses the world and returns { world, camera, focus, aperture, ... }.
  render(time, draw, { width = this.w, height = this.h, samples = this.samples, frame = 0 } = {}) {
    const { gl } = this;
    const { scene: rt, sum, chain } = this.targets(width, height);
    let look = draw(time, true);
    const n = Math.max(1, look.samples ?? samples);
    const shutter = (look.shutter ?? 0.5) / this.fps;
    gl.setViewport(0, 0, width, height);
    gl.setRenderTarget(sum);
    gl.setClearColor(0x000000, 0);
    gl.clear();
    for (let i = 0; i < n; i++) {
      const jt = n === 1 ? 0 : (i + 0.5) / n - 0.5;
      if (n > 1) look = draw(time + jt * shutter, false);
      const { world, camera } = look;
      camera.aspect = width / height;
      const spread = n === 1 ? 0 : 1;
      camera.setViewOffset(width, height, (halton(i, 2) - 0.5) * spread, (halton(i, 3) - 0.5) * spread, width, height);
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld(true);
      const focus = Math.max(0.01, look.focus || 5);
      const radius = (look.aperture || 0) * spread;
      let coc = 0;
      if (radius > 0) {
        const a = i * 2.39996, r = Math.sqrt((i + 0.5) / n) * radius;
        const dx = Math.cos(a) * r, dy = Math.sin(a) * r;
        const e = camera.projectionMatrix.elements;
        e[8] -= e[0] * dx / focus;
        e[9] -= e[5] * dy / focus;
        camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
        camera.matrixAutoUpdate = false;
        camera.translateX(dx); camera.translateY(dy);
        camera.updateMatrix(); camera.updateMatrixWorld(true);
        // Circle of confusion of one lens sample, in pixels.
        coc = radius / focus * e[5] * height * 0.5 / Math.sqrt(n) * 1.25;
      }
      world.light(look, i, n);
      gl.setRenderTarget(rt);
      gl.render(world.scene, camera);
      camera.matrixAutoUpdate = true;
      const u = this.lens.uniforms;
      u.tColor.value = rt.texture; u.tDepth.value = rt.depthTexture;
      u.px.value.set(1 / width, 1 / height);
      u.near.value = camera.near; u.far.value = camera.far; u.focus.value = focus;
      u.coc.value = coc; u.weight.value = 1 / n; u.turn.value = i * 1.7;
      this.blit(this.lens, sum);
    }
    if (n > 1) look = { ...draw(time, false), hud: look.hud };

    let source = sum;
    for (let i = 0; i < chain.length; i++) {
      const u = this.down.uniforms;
      u.tMap.value = source.texture; u.px.value.set(1 / source.width, 1 / source.height);
      u.knee.value = i === 0 ? (look.world.grade.bloomFrom ?? 1.1) : 0;
      this.blit(this.down, chain[i], true);
      source = chain[i];
    }
    for (let i = chain.length - 1; i > 0; i--) {
      const u = this.up.uniforms;
      u.tMap.value = chain[i].texture; u.px.value.set(1 / chain[i].width, 1 / chain[i].height); u.gain.value = 0.85;
      this.blit(this.up, chain[i - 1]);
    }

    const g = { ...look.world.grade, ...(look.grade || {}) };
    const f = this.finish.uniforms;
    f.tMap.value = sum.texture; f.tBloom.value = chain[0].texture;
    f.exposure.value = (g.exposure ?? 1) * (look.exposure ?? 1);
    f.bloom.value = g.bloom ?? 0.12;
    f.contrast.value = g.contrast ?? 1.06;
    f.saturation.value = g.saturation ?? 1.1;
    f.vignette.value = g.vignette ?? 0.22;
    f.grain.value = g.grain ?? 0.016;
    f.tint.value.fromArray(g.tint ?? [1, 1, 1]);
    f.lift.value.fromArray(g.lift ?? [0, 0, 0]);
    f.gain.value.fromArray(g.gain ?? [1, 1, 1]);
    f.seed.value = (frame % 61) * 0.137;
    f.flash.value = look.flash ?? 0;
    f.fade.value = look.fade ?? 0;
    f.smear.value.fromArray(look.smear ?? [0, 0]);
    f.zoom.value = look.zoomBlur ?? 0;
    this.blit(this.finish, null, true);
    return look;
  }
}
