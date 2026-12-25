// Loads people, props, surfaces and locations by name. Every file comes from the
// local film cache; the render server downloads a missing one and checks its hash.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { clone as cloneRig } from 'three/addons/utils/SkeletonUtils.js';

const gltf = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).setDRACOLoader(new DRACOLoader().setDecoderPath('/three/examples/jsm/libs/draco/gltf/'));
const cache = new Map();
const once = (key, make) => { if (!cache.has(key)) cache.set(key, make()); return cache.get(key); };

async function get(url, as) {
  const r = await fetch(url);
  if (!r.ok) throw new Error((await r.text()) || `${url} is not available`);
  return as === 'json' ? r.json() : as === 'text' ? r.text() : r.arrayBuffer();
}

export const manifest = () => once('manifest', () => get('/kit/assets.json', 'json'));

async function named(kind, name) {
  const list = (await manifest())[kind];
  if (!list[name]) {
    const words = String(name).toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2);
    const near = Object.keys(list).filter((k) => words.some((w) => k.toLowerCase().includes(w))).slice(0, 8);
    throw new Error(`There is no ${kind} asset called "${name}".${near.length ? ` Close matches: ${near.join(', ')}.` : ` Some choices: ${Object.keys(list).slice(0, 12).join(', ')}.`}`);
  }
  return list[name];
}

export async function image(url, { color = true, repeat = false, anisotropy = 8 } = {}) {
  const r = await fetch(url);
  if (!r.ok) throw new Error((await r.text()) || `${url} is not available`);
  const bitmap = await createImageBitmap(await r.blob(), { imageOrientation: 'flipY' });
  const t = new THREE.Texture(bitmap);
  t.flipY = false;
  t.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = anisotropy;
  t.needsUpdate = true;
  return t;
}

export async function hdr(name) {
  await named('places', name);
  return once(`hdr:${name}`, async () => {
    const loader = new RGBELoader().setDataType(THREE.HalfFloatType);
    const parsed = loader.parse(await get(`/assets/places/${name}.hdr`));
    const t = new THREE.DataTexture(parsed.data, parsed.width, parsed.height, THREE.RGBAFormat, THREE.HalfFloatType);
    t.colorSpace = THREE.LinearSRGBColorSpace;
    t.minFilter = t.magFilter = THREE.LinearFilter;
    // RGBELoader rows run top-down, which is what LightProbe expects; flip only for the GPU.
    t.flipY = true;
    t.needsUpdate = true;
    return t;
  });
}

// A location photo fills 130 MB once decoded, so only the ones on screen stay in memory.
class Photo {
  constructor(blob) {
    this.blob = blob;
    this.texture = new THREE.Texture();
    Object.assign(this.texture, { flipY: false, colorSpace: THREE.SRGBColorSpace, anisotropy: 8 });
  }
  thumb() { return createImageBitmap(this.blob, { imageOrientation: 'flipY', resizeWidth: 1024, resizeHeight: 512 }); }
  open() {
    return this.opening ||= createImageBitmap(this.blob, { imageOrientation: 'flipY' }).then((bitmap) => { this.texture.image = bitmap; this.texture.needsUpdate = true; });
  }
  async close() {
    if (!this.opening) return;
    await this.opening; this.opening = null;
    this.texture.dispose(); this.texture.image.close(); this.texture.image = null;
  }
}

export async function placePhoto(name) {
  await named('places', name);
  return once(`photo:${name}`, async () => {
    const r = await fetch(`/assets/places/${name}.jpg`);
    if (!r.ok) throw new Error((await r.text()) || `${name} is not available`);
    return new Photo(await r.blob());
  });
}

export async function surface(name, { size = null, tint = 0xffffff, rough = 1, bump = 1, metal = null } = {}) {
  const info = await named('surfaces', name);
  const maps = await once(`surface:${name}`, async () => {
    const [map, normal, arm] = await Promise.all([
      image(`/assets/surfaces/${name}/diff.jpg`, { repeat: true }),
      image(`/assets/surfaces/${name}/nor.jpg`, { repeat: true, color: false }),
      image(`/assets/surfaces/${name}/arm.jpg`, { repeat: true, color: false }),
    ]);
    return { map, normal, arm };
  });
  const m = new THREE.MeshStandardMaterial({
    map: maps.map, normalMap: maps.normal, roughnessMap: maps.arm, metalnessMap: maps.arm, aoMap: maps.arm,
    color: tint, roughness: rough, metalness: metal ?? 1, normalScale: new THREE.Vector2(bump, bump),
  });
  // Textures are laid out in metres, so a 10 m wall repeats them the right number of times.
  worldUv(m, size ?? info.size ?? 2);
  return m;
}

// Projects a material's textures along the dominant axis in object space, in metres.
export function worldUv(material, metres = 1) {
  const previous = material.onBeforeCompile;
  material.onBeforeCompile = (shader, r) => {
    previous?.call(material, shader, r);
    shader.uniforms.uvMetres = { value: metres };
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nuniform float uvMetres;')
      .replace('#include <uv_vertex>', `
        vec3 boxN = abs(normal);
        vec3 axisScale = vec3(length(modelMatrix[0].xyz), length(modelMatrix[1].xyz), length(modelMatrix[2].xyz));
        vec3 boxP = position;
        #ifdef USE_INSTANCING
          axisScale *= vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
        #endif
        boxP *= axisScale / uvMetres;
        vec2 boxUv = boxN.y > boxN.x && boxN.y > boxN.z ? boxP.xz * vec2(1.0, -1.0) : boxN.x > boxN.z ? boxP.zy * vec2(sign(normal.x) * -1.0, 1.0) : boxP.xy * vec2(sign(normal.z + 0.0001), 1.0);
        ${['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap'].map((n) => {
    const D = { map: 'MAP', normalMap: 'NORMALMAP', roughnessMap: 'ROUGHNESSMAP', metalnessMap: 'METALNESSMAP', aoMap: 'AOMAP' }[n];
    const V = { map: 'vMapUv', normalMap: 'vNormalMapUv', roughnessMap: 'vRoughnessMapUv', metalnessMap: 'vMetalnessMapUv', aoMap: 'vAoMapUv' }[n];
    return `\n#ifdef USE_${D}\n${V} = boxUv;\n#endif`;
  }).join('')}`);
  };
  material.customProgramCacheKey = () => `box-uv-${previous ? previous.toString().length : 0}`;
  return material;
}

function prepare(root) {
  root.traverse((o) => {
    if (!o.isMesh) return;
    o.castShadow = true; o.receiveShadow = true;
    o.frustumCulled = !o.isSkinnedMesh;
    for (const m of [].concat(o.material)) for (const k of ['map', 'normalMap', 'roughnessMap', 'metalnessMap']) if (m[k]) m[k].anisotropy = 8;
  });
  return root;
}

export async function map(name) {
  await named('maps', name);
  return once(`map:${name}`, () => image(`/assets/maps/${name}.jpg`));
}

// only: keep one piece of a file that holds several (its name or number).
export async function prop(name, { only = null } = {}) {
  const info = await named('props', name);
  const base = await once(`prop:${name}`, async () => {
    const loaded = await gltf.loadAsync(`/assets/props/${name}/${name}.${info.glb ? 'glb' : 'gltf'}`);
    if (!info.fit) return prepare(loaded.scene);
    // Models from elsewhere come in any unit and origin: stand them on the floor at real size.
    const holder = new THREE.Group(), box = new THREE.Box3().setFromObject(loaded.scene), size = box.getSize(new THREE.Vector3()), k = info.fit / Math.max(size.x, size.y, size.z);
    loaded.scene.position.set(-(box.min.x + size.x / 2) * k, -box.min.y * k, -(box.min.z + size.z / 2) * k);
    loaded.scene.scale.multiplyScalar(k);
    holder.add(loaded.scene);
    return prepare(holder);
  });
  const copy = base.clone(true);
  const group = new THREE.Group();
  group.name = name;
  group.add(copy);
  const parts = copy.children.map((c) => c.name);
  if (only != null) {
    const keep = typeof only === 'number' ? copy.children[only] : copy.children.find((c) => c.name.includes(only));
    if (!keep) throw new Error(`"${name}" has no part ${JSON.stringify(only)}. Parts: ${parts.map((p, i) => `${i} ${p}`).join(', ')}`);
    for (const c of [...copy.children]) if (c !== keep) copy.remove(c);
    const b = new THREE.Box3().setFromObject(copy), c = b.getCenter(new THREE.Vector3());
    copy.position.sub(new THREE.Vector3(c.x, b.min.y, c.z));
  }
  group.userData.parts = parts;
  const box = new THREE.Box3().setFromObject(copy);
  group.userData.size = box.getSize(new THREE.Vector3());
  group.userData.box = box;
  return group;
}

export async function rig(name) {
  await named('people', name);
  const base = await once(`rig:${name}`, async () => prepare((await gltf.loadAsync(`/assets/people/${name}.glb`)).scene));
  return cloneRig(base);
}

export const motion = () => once('motion', async () => {
  const [info, buffer] = await Promise.all([get('/kit-motion/motion.json', 'json'), get('/kit-motion/motion.bin')]);
  const count = new DataView(buffer).getUint32(0, true);
  return { ...info, pelvis: new Float32Array(buffer, 4, count), turns: new Int16Array(buffer, 4 + count * 4) };
});
