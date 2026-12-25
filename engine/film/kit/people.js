// A rigged person that is posed from scratch every frame: pick a motion clip,
// then bend, look, reach and hold on top of it. Nothing carries over between
// frames, so any moment of the film can be rendered on its own.
import * as THREE from 'three';
import { rig, motion, manifest } from './assets.js';

const V = () => new THREE.Vector3();
const Q = () => new THREE.Quaternion();
const v1 = V(), v2 = V(), v3 = V(), v4 = V(), v5 = V(), v6 = V(), v7 = V(), q1 = Q(), q2 = Q(), q3 = Q(), m1 = new THREE.Matrix4();
const rad = THREE.MathUtils.degToRad;
const UPPER = /Spine|Neck|Head|Clavicle|Arm|Forearm|Hand|Finger/;

export const point = (p, out = V()) => {
  if (!p) return out.set(0, 0, 0);
  if (p.isVector3) return out.copy(p);
  if (Array.isArray(p)) return out.fromArray(p);
  if (p.isObject3D) { p.updateWorldMatrix(true, false); return out.setFromMatrixPosition(p.matrixWorld); }
  if (p.root?.isObject3D) return p.spot('Head', out);
  return out.set(p.x || 0, p.y || 0, p.z || 0);
};

const CORNEA = new THREE.SphereGeometry(0.0118, 20, 14);
const WET = new THREE.MeshPhysicalMaterial({ color: 0x000000, roughness: 0.04, ior: 1.6, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });

const FACES = {
  smile: { MouthSmileLeft: 0.85, MouthSmileRight: 0.85, CheekSquintLeft: 0.5, CheekSquintRight: 0.5, MouthDimpleLeft: 0.3, MouthDimpleRight: 0.3 },
  grin: { MouthSmileLeft: 1, MouthSmileRight: 1, JawOpen: 0.22, CheekSquintLeft: 0.7, CheekSquintRight: 0.7, MouthUpperUpLeft: 0.4, MouthUpperUpRight: 0.4 },
  shock: { JawOpen: 0.75, EyeWideLeft: 1, EyeWideRight: 1, BrowInnerUp: 1, BrowOuterUpLeft: 0.9, BrowOuterUpRight: 0.9, MouthFunnel: 0.25 },
  fear: { JawOpen: 0.35, EyeWideLeft: 1, EyeWideRight: 1, BrowInnerUp: 1, MouthStretchLeft: 0.9, MouthStretchRight: 0.9, MouthFrownLeft: 0.4, MouthFrownRight: 0.4 },
  angry: { BrowDownLeft: 1, BrowDownRight: 1, EyeSquintLeft: 0.5, EyeSquintRight: 0.5, MouthPressLeft: 0.6, MouthPressRight: 0.6, NoseSneerLeft: 0.5, NoseSneerRight: 0.5 },
  sad: { BrowInnerUp: 0.9, MouthFrownLeft: 0.9, MouthFrownRight: 0.9, MouthShrugLower: 0.5, EyeSquintLeft: 0.2, EyeSquintRight: 0.2 },
  pain: { BrowDownLeft: 0.8, BrowDownRight: 0.8, EyeSquintLeft: 1, EyeSquintRight: 1, EyeBlinkLeft: 0.6, EyeBlinkRight: 0.6, MouthStretchLeft: 1, MouthStretchRight: 1, JawOpen: 0.3 },
  think: { BrowDownLeft: 0.6, BrowOuterUpRight: 0.8, MouthPressLeft: 0.4, MouthPressRight: 0.4, MouthLeft: 0.4 },
  sleep: { EyeBlinkLeft: 1, EyeBlinkRight: 1 },
  effort: { JawOpen: 0.2, MouthStretchLeft: 0.8, MouthStretchRight: 0.8, BrowDownLeft: 0.7, BrowDownRight: 0.7, EyeSquintLeft: 0.7, EyeSquintRight: 0.7 },
};

export async function makePerson(name, { scale = 1 } = {}) {
  const [model, clips, info] = await Promise.all([rig(name), motion(), manifest()]);
  return new Person(name, model, clips, info.people[name], scale);
}

export class Person {
  constructor(name, model, clips, info, scale) {
    this.name = name;
    this.info = info;
    this.motion = clips;
    this.gender = info.motion || 'm';
    this.root = new THREE.Group();
    this.root.name = name;
    this.root.scale.setScalar(scale);
    // `root` carries place and heading; `body` tips the whole person about the hips.
    this.body = new THREE.Group();
    this.root.add(this.body);
    this.body.add(model);
    this.model = model;
    this.bones = {};
    this.faces = [];
    model.traverse((o) => {
      if (o.isBone || /^Bip01/.test(o.name)) this.bones[o.name] = o;
      if (o.isMesh) {
        o.frustumCulled = false;
        if (o.morphTargetDictionary) this.faces.push(o);
        // Hair and lash cards: cut-outs resolve cleanly once many samples are averaged.
        for (const m of [].concat(o.material)) {
          if (m.transparent || m.alphaTest) { m.transparent = false; m.alphaTest = 0.42; m.depthWrite = true; m.side = THREE.DoubleSide; }
          m.envMapIntensity = 0.9;
        }
      }
    });
    // Wet corneas: reflections only, so the painted eye underneath stays visible.
    for (const side of ['L', 'R']) {
      const bone = this.bones[`Bip01_${side}Eye`];
      if (!bone) continue;
      const cornea = new THREE.Mesh(CORNEA, WET);
      cornea.position.set(0.0012, 0.0022, 0);
      cornea.name = 'cornea';
      bone.add(cornea);
    }
    this.rest = Object.fromEntries(Object.entries(this.bones).map(([k, b]) => [k, { q: b.quaternion.clone(), p: b.position.clone() }]));
    this.held = [];
    this.placed = {}; // hands put somewhere on purpose: { L: elbow direction, R: ... }
    this.short = {}; // how far a hand stopped from what it should touch
    this.root.visible = false;
  }

  get height() { return (this.info.height || 1.78) * this.root.scale.y; }

  // 1 for a grown man; hands, arms and loads of smaller people shrink with it.
  get size() { return this.height / 1.78; }

  reset() {
    this.root.visible = false;
    this.root.position.set(0, 0, 0);
    this.root.rotation.set(0, 0, 0);
    this.body.position.set(0, 0, 0);
    this.body.rotation.set(0, 0, 0);
    this.posed = false;
    this.placed = {}; this.short = {};
    for (const [k, b] of Object.entries(this.bones)) { b.quaternion.copy(this.rest[k].q); b.position.copy(this.rest[k].p); }
    for (const f of this.faces) f.morphTargetInfluences.fill(0);
    for (const h of this.held) h.visible = false;
  }

  // ---- placing -------------------------------------------------------------
  at(x, y = 0, z = 0) {
    this.root.visible = true;
    if (typeof x === 'object') this.root.position.copy(point(x)); else this.root.position.set(x, y, z);
    return this;
  }

  // Degrees (0 faces +z, 90 faces +x) or a target to turn towards.
  face(to) {
    if (typeof to === 'number') this.root.rotation.y = rad(to);
    else { point(to, v1).sub(this.root.position); this.root.rotation.y = Math.atan2(v1.x, v1.z); }
    return this;
  }

  lean(x = 0, y = 0, z = 0) { this.root.rotation.x += rad(x); this.root.rotation.y += rad(y); this.root.rotation.z += rad(z); return this; }

  // Turns the whole body about its hips, in degrees and in its own space, whatever way it faces:
  // x pitches forward (90 is face down, -90 on the back), y twists, z rolls sideways.
  tip(x = 0, y = 0, z = 0) {
    const hips = v6.set(0, this.rest.Bip01_Pelvis.p.y, 0);
    this.body.quaternion.setFromEuler(new THREE.Euler(rad(x), rad(y), rad(-z), 'YXZ'));
    this.body.position.copy(hips).sub(v5.copy(hips).applyQuaternion(this.body.quaternion));
    this.root.updateWorldMatrix(true, true);
    return this;
  }

  // ---- motion --------------------------------------------------------------
  clip(name) {
    const { clips } = this.motion;
    const found = clips[`${this.gender}:${name}`] || clips[`${this.gender === 'm' ? 'f' : 'm'}:${name}`];
    if (!found) throw new Error(`There is no motion called "${name}". Motions: ${[...new Set(Object.keys(clips).map((k) => k.slice(2)))].join(', ')}`);
    return found;
  }

  // time in seconds. travel: true moves the person along with the clip's own steps.
  play(name, time = 0, { speed = 1, weight = 1, part = 'all', travel = false, start = 0 } = {}) {
    const c = this.clip(name);
    const { bones, turns, pelvis } = this.motion;
    const last = c.frames - 1, length = last / c.fps;
    let s = Math.max(0, time * speed + start), laps = 0;
    if (c.loop) { laps = Math.floor(s / length); s -= laps * length; }
    else if (s > length && !c.travel[2]) { const k = s % (2 * length); s = k > length ? 2 * length - k : k; } // cut-down idles swing back and forth
    else s = Math.min(s, length);
    const f = Math.min(last, s * c.fps), i = Math.min(last - 1, Math.floor(f)), k = f - i;
    const nb = bones.length, a0 = (c.start + i) * nb * 4, a1 = a0 + nb * 4;
    for (let b = 0; b < nb; b++) {
      const bone = this.bones[bones[b]];
      if (!bone || (part === 'upper' && !UPPER.test(bones[b])) || (part === 'lower' && UPPER.test(bones[b]))) continue;
      q1.fromArray(turns, a0 + b * 4).normalize(); q2.fromArray(turns, a1 + b * 4).normalize();
      q1.slerp(q2, k).normalize();
      if (weight >= 1) bone.quaternion.copy(q1); else bone.quaternion.slerp(q1, weight);
    }
    if (part !== 'lower') { this.placed = {}; this.short = {}; }
    if (part !== 'upper') {
      const p0 = (c.start + i) * 3;
      v1.fromArray(pelvis, p0).lerp(v2.fromArray(pelvis, p0 + 3), k);
      const legs = this.rest.Bip01_Pelvis.p.y / (this.gender === 'm' ? 0.895 : 0.905);
      v1.multiplyScalar(legs);
      const walked = c.loop && c.travel[2] ? (s / length) * c.travel[2] * legs : 0;
      const far = (laps * c.travel[2]) * legs;
      v1.z += travel ? far : -walked;
      const hip = this.bones.Bip01_Pelvis;
      if (weight >= 1) hip.position.copy(v1); else hip.position.lerp(v1, weight);
    }
    this.posed = true;
    return this;
  }

  // Metres per second the clip's feet cover, so a moving person does not slide.
  pace(name) { const c = this.clip(name); return (c.travel[2] / ((c.frames - 1) / c.fps)) * this.root.scale.y; }

  // Walks (or runs) from a to b starting at `time` 0. Stops with an idle on arrival.
  go(from, to, time, { clip = 'walk', speed = 1, then = 'idle' } = {}) {
    point(from, v3); point(to, v4);
    const dist = v3.distanceTo(v4), pace = this.pace(clip) * speed, arrive = dist / pace;
    const t = Math.min(Math.max(0, time), arrive);
    this.at(v5.copy(v3).lerp(v4, dist ? t / arrive : 0));
    this.root.rotation.y = Math.atan2(v4.x - v3.x, v4.z - v3.z);
    this.play(clip, t, { speed });
    if (time > arrive - 0.25) this.play(then, time, { weight: THREE.MathUtils.smoothstep(time, arrive - 0.25, arrive + 0.2) });
    return this;
  }

  // ---- pose adjustments ----------------------------------------------------
  bone(name) {
    const b = this.bones[`Bip01_${name}`] || this.bones[name];
    if (!b) throw new Error(`There is no bone called "${name}". Useful ones: Head, Neck, Spine, Spine2, Pelvis, L_UpperArm, L_Forearm, L_Hand, L_Thigh, L_Calf, L_Foot (and R_).`);
    return b;
  }

  spot(name, out = V()) { const b = this.bone(name); b.updateWorldMatrix(true, false); return out.setFromMatrixPosition(b.matrixWorld); }

  // World-space eye position and the top of the head: handy camera targets.
  get eyes() { const p = this.spot('Head'); this.body.getWorldQuaternion(q3); return p.add(v1.set(0, 0.075, 0.09).multiplyScalar(this.root.scale.y).applyQuaternion(q3)); }

  // Degrees in the person's own space: x nods/bends forward, y turns to their left, z tips to their left... 
  bend(name, x = 0, y = 0, z = 0) {
    const b = this.bone(name);
    b.updateWorldMatrix(true, false);
    this.body.getWorldQuaternion(q1);
    q2.setFromEuler(new THREE.Euler(rad(x), rad(y), rad(-z), 'YXZ'));
    q2.premultiply(q1).multiply(q1.invert());
    b.parent.getWorldQuaternion(q3);
    b.quaternion.premultiply(q3.clone().invert().multiply(q2).multiply(q3));
    return this;
  }

  look(target, weight = 1) {
    point(target, v1);
    this.root.updateWorldMatrix(true, true);
    const local = this.body.worldToLocal(v1.clone());
    const eye = this.body.worldToLocal(this.spot('Head', v2).clone());
    local.sub(eye);
    const yaw = THREE.MathUtils.clamp(Math.atan2(local.x, local.z), -1.25, 1.25) * weight;
    const pitch = THREE.MathUtils.clamp(-Math.atan2(local.y - 0.07, Math.hypot(local.x, local.z)), -0.8, 0.8) * weight;
    const d = THREE.MathUtils.radToDeg;
    return this.keepHands(() => {
      this.straighten('Head', weight * 0.85);
      this.bend('Spine2', d(pitch) * 0.12, d(yaw) * 0.18);
      this.bend('Neck', d(pitch) * 0.3, d(yaw) * 0.3);
      this.bend('Head', d(pitch) * 0.58, d(yaw) * 0.52);
    });
  }

  // Changes the trunk while hands that were put somewhere stay exactly there.
  keepHands(change) {
    const placed = Object.entries(this.placed).map(([side, elbow]) => ({ side, elbow, at: this.spot(`${side}_Hand`).clone(), turn: this.bone(`${side}_Hand`).getWorldQuaternion(Q()) }));
    change();
    for (const { side, elbow, at, turn } of placed) {
      this.reach(side, at, { elbow });
      const hand = this.bone(`${side}_Hand`);
      hand.quaternion.copy(hand.parent.getWorldQuaternion(q1).invert().multiply(turn));
    }
    return this;
  }

  // Removes most of the clip's own head turn so look() lands on its target.
  straighten(name, weight) {
    const b = this.bone(name);
    b.updateWorldMatrix(true, false);
    v3.set(0, 0, 1).applyQuaternion(this.body.getWorldQuaternion(q1));
    const forward = this.forwardOf(name, v4);
    q2.setFromUnitVectors(forward, v3);
    q3.identity().slerp(q2, weight);
    b.parent.getWorldQuaternion(q1);
    b.quaternion.premultiply(q1.clone().invert().multiply(q3).multiply(q1));
  }

  forwardOf(name, out) {
    const b = this.bone(name);
    // The rest pose faces +z, so the bone's own forward axis is whatever +z was at rest.
    if (!this.axes) {
      const now = Object.fromEntries(Object.entries(this.bones).map(([k, x]) => [k, x.quaternion.clone()]));
      for (const [k, x] of Object.entries(this.bones)) x.quaternion.copy(this.rest[k].q);
      this.root.updateWorldMatrix(true, true);
      this.body.getWorldQuaternion(q1).invert();
      this.axes = {};
      for (const [k, x] of Object.entries(this.bones)) this.axes[k] = V().set(0, 0, 1).applyQuaternion(x.getWorldQuaternion(Q()).premultiply(q1).invert());
      for (const [k, x] of Object.entries(this.bones)) x.quaternion.copy(now[k]);
      this.root.updateWorldMatrix(true, true);
    }
    return out.copy(this.axes[b.name]).applyQuaternion(b.getWorldQuaternion(Q()));
  }

  limb(top, mid, end, target, pole, weight) {
    const A = this.bone(top), B = this.bone(mid), C = this.bone(end);
    A.updateWorldMatrix(true, true);
    const a = v1.setFromMatrixPosition(A.matrixWorld).clone(), b = v2.setFromMatrixPosition(B.matrixWorld).clone(), c = v3.setFromMatrixPosition(C.matrixWorld).clone();
    const goal = c.clone().lerp(target, weight);
    const la = a.distanceTo(b), lb = b.distanceTo(c);
    const dir = goal.clone().sub(a);
    const d = THREE.MathUtils.clamp(dir.length(), Math.abs(la - lb) + 1e-3, la + lb - 1e-3);
    dir.normalize();
    const side = pole.clone().addScaledVector(dir, -pole.dot(dir)).normalize();
    const cos = (la * la + d * d - lb * lb) / (2 * la * d);
    const joint = a.clone().addScaledVector(dir, la * cos).addScaledVector(side, la * Math.sqrt(Math.max(0, 1 - cos * cos)));
    const turn = (bone, from, to) => {
      q1.setFromUnitVectors(from.normalize(), to.normalize());
      bone.parent.getWorldQuaternion(q2);
      bone.quaternion.premultiply(q2.clone().invert().multiply(q1).multiply(q2));
      bone.updateWorldMatrix(false, true);
    };
    turn(A, b.clone().sub(a), joint.clone().sub(a));
    b.setFromMatrixPosition(B.matrixWorld); c.setFromMatrixPosition(C.matrixWorld);
    turn(B, c.clone().sub(b), a.clone().addScaledVector(dir, d).sub(b));
    return this;
  }

  // Puts a wrist on a world point. side: 'L' or 'R'. elbow: direction the elbow points, in the person's space.
  reach(side, target, { weight = 1, elbow = null } = {}) {
    this.root.updateWorldMatrix(true, false);
    const out = side === 'L' ? 1 : -1;
    const pole = point(elbow || [out * 0.7, -0.75, -0.45], V()).applyQuaternion(this.body.getWorldQuaternion(q1));
    this.placed[side] = elbow;
    return this.limb(`${side}_UpperArm`, `${side}_Forearm`, `${side}_Hand`, point(target), pole, weight);
  }

  step(side, target, { weight = 1, knee = [0, 0.15, 1] } = {}) {
    this.root.updateWorldMatrix(true, false);
    const pole = point(knee, V()).applyQuaternion(this.body.getWorldQuaternion(q1));
    return this.limb(`${side}_Thigh`, `${side}_Calf`, `${side}_Foot`, point(target), pole, weight);
  }

  // Aims the fingers and palm in world space.
  hand(side, { fingers = null, palm = null, weight = 1 } = {}) {
    const b = this.bone(`${side}_Hand`);
    b.updateWorldMatrix(true, true);
    const wrist = this.spot(`${side}_Hand`).clone(), mid = this.spot(`${side}_Finger2`).clone();
    const along = mid.sub(wrist).normalize();
    const index = this.spot(`${side}_Finger1`).clone(), little = this.spot(`${side}_Finger4`).clone();
    const across = index.sub(little).normalize();
    const normal = V().crossVectors(across, along).multiplyScalar(side === 'L' ? -1 : 1).normalize(); // out of the palm
    const goalAlong = fingers ? point(fingers, V()).normalize() : along.clone();
    const goalPalm = palm ? point(palm, V()) : normal.clone();
    goalPalm.addScaledVector(goalAlong, -goalPalm.dot(goalAlong)).normalize();
    const from = new THREE.Matrix4().makeBasis(along, normal, V().crossVectors(along, normal));
    const to = new THREE.Matrix4().makeBasis(goalAlong, goalPalm, V().crossVectors(goalAlong, goalPalm));
    q1.setFromRotationMatrix(to.multiply(from.invert()));
    q3.identity().slerp(q1, weight);
    b.parent.getWorldQuaternion(q2);
    b.quaternion.premultiply(q2.clone().invert().multiply(q3).multiply(q2));
    return this;
  }

  // 0 is an open hand, 1 a closed fist. `point` keeps the index finger straight.
  grip(side, amount = 1, { point: pointing = false } = {}) {
    for (let f = 0; f < 5; f++) {
      if (pointing && f === 1) continue;
      ['', '1', '2'].forEach((j, k) => {
        const b = this.bones[`Bip01_${side}_Finger${f}${j}`];
        if (!b) return;
        const deg = f === 0 ? [18, 22, 30][k] : [62, 78, 48][k];
        q1.setFromAxisAngle(v1.set(0, 0, 1), rad(f === 0 ? deg : deg) * amount);
        b.quaternion.copy(this.rest[b.name].q).multiply(q1);
      });
    }
    return this;
  }

  // The hand reaches past the wrist: `goal` is where the palm (or the closed fist) has to be, not the wrist.
  palmOn(side, goal, along, palm, { long, deep, elbow, weight }) {
    const { size } = this;
    const wrist = goal.clone().addScaledVector(along, -long * size).addScaledVector(palm, -deep * size);
    this.reach(side, wrist, { elbow, weight }).hand(side, { fingers: along, palm, weight });
    this.short[side] = weight > 0.9 ? this.spot(`${side}_Hand`).distanceTo(wrist) : 0;
    return this;
  }

  // Lays the palm flat on a surface point. palm: where the palm faces, into the surface. fingers: where they point.
  touch(side, target, { palm = null, fingers = null, grip = 0.1, elbow = null, weight = 1 } = {}) {
    this.root.updateWorldMatrix(true, true);
    const goal = point(target, V());
    const face = palm ? point(palm, V()) : goal.clone().sub(this.spot(`${side}_UpperArm`));
    face.normalize();
    const along = fingers ? point(fingers, V()) : Math.abs(face.y) < 0.7 ? V().set(0, 1, 0) : V().set(0, 0, 1).applyQuaternion(this.body.getWorldQuaternion(q1));
    along.addScaledVector(face, -along.dot(face)).normalize();
    this.palmOn(side, goal, along, face, { long: 0.075, deep: 0.016, elbow, weight });
    return this.grip(side, grip);
  }

  // Closes the hand round a bar, handle, rope, strap or edge that passes through a point. axis: which way that thing runs.
  grasp(side, target, axis = [0, 1, 0], { grip = 0.85, elbow = null, weight = 1 } = {}) {
    this.root.updateWorldMatrix(true, true);
    const goal = point(target, V()), bar = point(axis, V()).normalize(), left = side === 'L';
    const heading = this.body.getWorldQuaternion(Q());
    // Thumbs point up on an upright bar and towards each other on a level one.
    const thumb = bar.clone().multiplyScalar(bar.dot(V().set(left ? -0.6 : 0.6, 0, 0).applyQuaternion(heading).add(v1.set(0, 1, 0))) < 0 ? -1 : 1);
    const along = V(), palm = V();
    for (const from of [`${side}_UpperArm`, `${side}_Forearm`, `${side}_Forearm`]) {
      along.copy(goal).sub(this.spot(from)).normalize();
      along.addScaledVector(bar, -along.dot(bar));
      if (along.length() < 0.2) along.set(0, 0, 1).applyQuaternion(heading).addScaledVector(bar, -v1.set(0, 0, 1).applyQuaternion(heading).dot(bar));
      along.normalize();
      palm.crossVectors(along, thumb).multiplyScalar(left ? 1 : -1).normalize();
      this.palmOn(side, goal, along, palm, { long: 0.082, deep: 0.03, elbow, weight });
    }
    return this.grip(side, grip);
  }

  // Holds up a flat thing (phone, card, letter, photo) with its +z face turned to a point, by default the
  // person's own eyes. at: where its middle is. The hand lies behind its lower corner, thumb along the edge.
  holdUp(object, side, at, { to = null, grip = 0.42, elbow = null, thick = 0.008 } = {}) {
    this.root.updateWorldMatrix(true, true);
    const middle = point(at, V()), o = side === 'L' ? 1 : -1, { size } = this;
    const front = (to ? point(to, V()) : this.eyes.clone()).sub(middle).normalize();
    const up = V().set(0, 1, 0).addScaledVector(front, -front.y).normalize(), right = V().crossVectors(up, front);
    object.quaternion.setFromRotationMatrix(m1.makeBasis(right, up, front));
    object.position.copy(middle);
    object.visible = true;
    const along = up.clone().multiplyScalar(0.8).addScaledVector(right, o * 0.6);
    const palmAt = middle.clone().addScaledVector(up, -0.03 * size).addScaledVector(right, -o * 0.012 * size).addScaledVector(front, -thick / 2);
    this.palmOn(side, palmAt, along, front, { long: 0.078, deep: 0.02, elbow });
    this.grip(side, grip);
    if (!object.parent) this.root.parent?.add(object);
    if (!this.held.includes(object)) this.held.push(object);
    return this;
  }

  // Carries a box, bag, stack or animal in front of the chest with both palms on its sides.
  // drop: how far its middle hangs below the chest. The object keeps its own scale.
  carry(object, { drop = 0.2, away = 0, turn = 0, tilt = 0, grip = 0.22 } = {}) {
    this.root.updateWorldMatrix(true, true);
    this.sizes ||= new Map();
    if (!this.sizes.has(object)) {
      const at = object.position.clone(), q = object.quaternion.clone(), parent = object.parent;
      parent?.remove(object);
      object.position.set(0, 0, 0); object.quaternion.identity(); object.updateMatrixWorld(true);
      this.sizes.set(object, new THREE.Box3().setFromObject(object));
      object.position.copy(at); object.quaternion.copy(q); parent?.add(object);
    }
    const box = this.sizes.get(object), size = box.getSize(V()), middle = box.getCenter(V()), scale = this.size;
    const heading = this.body.getWorldQuaternion(Q());
    const side = V().set(1, 0, 0).applyQuaternion(heading), ahead = V().set(0, 0, 1).applyQuaternion(heading), up = V().set(0, 1, 0).applyQuaternion(heading);
    const quarter = Math.abs(Math.sin(rad(turn))), wide = size.x * (1 - quarter) + size.z * quarter, deep = size.z * (1 - quarter) + size.x * quarter;
    const centre = this.spot('Spine2').clone().addScaledVector(ahead, 0.14 * scale + deep / 2 + away).addScaledVector(up, -drop * scale);
    object.quaternion.copy(heading).multiply(q1.setFromEuler(new THREE.Euler(rad(tilt), rad(turn), 0, 'YXZ')));
    object.position.copy(centre).sub(middle.applyQuaternion(object.quaternion));
    object.visible = true;
    if (!object.parent) this.root.parent?.add(object);
    const under = wide > 0.8 * scale; // too wide for the arms: fingers go under the front edge
    for (const [name, o] of [['L', 1], ['R', -1]]) {
      const at = centre.clone().addScaledVector(side, o * (under ? 0.27 * scale : wide / 2)).addScaledVector(up, under ? -size.y / 2 : -size.y * 0.14).addScaledVector(ahead, under ? 0 : -deep * 0.06);
      const palm = under ? up.clone() : side.clone().multiplyScalar(-o * 0.9).addScaledVector(up, 0.3);
      this.touch(name, at, { palm, fingers: ahead.clone().multiplyScalar(0.85).addScaledVector(up, under ? 0 : -0.45), elbow: [o * 0.85, -0.6, -0.5], grip });
    }
    if (!this.held.includes(object)) this.held.push(object);
    return this;
  }

  // Bearing a weight or fighting a resistance, on top of any motion: hips sink, the back bends, the feet stay
  // where they are, the body trembles and the face shows it. 0.3 is a heavy bag, 0.6 a sack of cement, 1 the limit.
  strain(amount = 1, time = 0) {
    this.root.updateWorldMatrix(true, true);
    const shake = (Math.sin(time * 41) * 0.6 + Math.sin(time * 26.7 + 1) * 0.4) * amount;
    const feet = ['L', 'R'].map((side) => ({ side, at: this.spot(`${side}_Foot`).clone(), turn: this.bone(`${side}_Foot`).getWorldQuaternion(Q()) }));
    this.keepHands(() => {
      const hip = this.bone('Pelvis');
      const legs = this.rest.Bip01_Pelvis.p.y / 0.9;
      hip.position.y -= (0.14 * amount + 0.004 * shake) * legs;
      hip.position.z -= 0.07 * amount * legs;
      this.bend('Spine', 21 * amount + shake * 0.7, 0, shake * 0.5); this.bend('Spine2', 17 * amount, shake * 0.6);
      this.bend('Neck', -15 * amount); this.bend('Head', -7 * amount + shake * 1.1);
      for (const { side, at, turn } of feet) {
        this.step(side, at, { knee: [side === 'L' ? 0.22 : -0.22, 0.1, 1] });
        const foot = this.bone(`${side}_Foot`);
        foot.quaternion.copy(foot.parent.getWorldQuaternion(q1).invert().multiply(turn));
      }
    });
    return this.mood('effort', Math.min(1, 0.35 + amount * 0.65));
  }

  // Keeps a prop in the hand. offset is in metres and turn in degrees, relative to the palm.
  hold(object, side = 'R', { offset = [0, 0, 0], turn = [0, 0, 0], grip = 0.75 } = {}) {
    this.grip(side, grip);
    const wrist = this.bone(`${side}_Hand`);
    wrist.updateWorldMatrix(true, true);
    const at = this.spot(`${side}_Hand`).clone(), mid = this.spot(`${side}_Finger2`).clone();
    const along = mid.clone().sub(at).normalize();
    const across = this.spot(`${side}_Finger1`).clone().sub(this.spot(`${side}_Finger4`)).normalize();
    const palm = V().crossVectors(across, along).multiplyScalar(side === 'L' ? -1 : 1).normalize();
    const up = V().crossVectors(palm, along).multiplyScalar(side === 'L' ? 1 : -1); // towards the thumb
    m1.makeBasis(up.clone().cross(palm), up, palm);
    object.quaternion.setFromRotationMatrix(m1).multiply(q1.setFromEuler(new THREE.Euler(rad(turn[0]), rad(turn[1]), rad(turn[2]))));
    object.position.copy(at).lerp(mid, 0.95).addScaledVector(palm, 0.03)
      .add(v1.fromArray(offset).applyQuaternion(object.quaternion));
    object.visible = true;
    if (object.parent && object.parent !== this.root.parent) this.root.parent?.add(object);
    if (!object.parent) this.root.parent?.add(object);
    if (!this.held.includes(object)) this.held.push(object);
    return this;
  }

  // ---- face ----------------------------------------------------------------
  shape(name, value) {
    for (const f of this.faces) {
      const key = Object.keys(f.morphTargetDictionary).find((k) => k === name || k.endsWith(`_${name}`));
      if (key) f.morphTargetInfluences[f.morphTargetDictionary[key]] = value;
    }
    return this;
  }

  mood(name, amount = 1) {
    const face = FACES[name];
    if (!face) throw new Error(`There is no mood called "${name}". Moods: ${Object.keys(FACES).join(', ')}`);
    for (const [k, v] of Object.entries(face)) this.shape(k, v * amount);
    return this;
  }

  // Natural blinking and small eye movement. Safe to call on every shot.
  alive(time, seed = 0) {
    const cycle = (time + seed * 1.37 + 0.4) % 2.9;
    const lid = cycle < 0.16 ? Math.sin((cycle / 0.16) * Math.PI) : 0;
    if (lid > 0) { this.shape('EyeBlinkLeft', lid); this.shape('EyeBlinkRight', lid); }
    return this;
  }

  talk(time, amount = 1) {
    const s = Math.abs(Math.sin(time * 9.1) * 0.6 + Math.sin(time * 15.7 + 1) * 0.4);
    this.shape('JawOpen', s * 0.42 * amount);
    this.shape('AA_VI_13_O', Math.max(0, Math.sin(time * 6.3)) * 0.45 * amount);
    this.shape('AA_VI_11_E', Math.max(0, Math.sin(time * 7.7 + 2)) * 0.45 * amount);
    return this;
  }

  // ---- whole-body acts that no motion clip covers ----------------------------
  // Falling. style: 'flail' feet first, running in the air with windmilling arms; 'back' on the back
  // with arms and legs trailing up, best from above; 'belly' like a skydiver, best from below or the
  // side; 'tumble' head over heels. panic 0 is limp, 1 is frantic.
  fall(time, { style = 'flail', panic = 1 } = {}) {
    this.play('idle', 0);
    const w = (speed, phase = 0) => Math.sin(time * speed + phase);
    if (style === 'flail') {
      const k = 6.6, swing = 46 * panic;
      this.tip(-12 + w(1.7) * 7, w(1.3) * 14, w(1.9, 1) * 9);
      this.bend('Spine', 10 + w(k / 2) * 6, w(k, 0.6) * 11 * panic, w(k / 2, 2) * 5);
      this.bend('L_Thigh', -34 + w(k) * swing, 0, -9); this.bend('R_Thigh', -34 - w(k) * swing, 0, 9);
      this.bend('L_Calf', 58 + w(k, 1.2) * 32 * panic); this.bend('R_Calf', 58 - w(k, 1.2) * 32 * panic);
      this.bend('L_Foot', 24); this.bend('R_Foot', 24);
      this.bend('Neck', 14); this.bend('Head', 12 + w(2.3) * 6, w(1.9) * 12);
      // Each arm swings its own circle, half a turn apart, so the two never mirror each other.
      this.arms((o) => { const a = -time * k * 0.92 + (o > 0 ? 0.4 : 3.3); return [0.4 + 0.12 * Math.cos(a * 0.5), 1.52 + Math.sin(a) * 0.4, 0.12 + Math.cos(a) * 0.34]; }, (o) => [o * 0.8, -0.2, -0.5]);
    } else if (style === 'back') {
      this.tip(-82 + w(1.4) * 7, w(1.1) * 6, w(1.7, 1) * 8);
      this.bend('Spine', 13 + w(2.1) * 3); this.bend('Neck', 16); this.bend('Head', 12);
      this.bend('L_Thigh', -62 + w(3.7) * 15 * panic, 0, -13); this.bend('R_Thigh', -44 - w(3.7, 0.5) * 17 * panic, 0, 11);
      this.bend('L_Calf', 46 + w(3.7, 1) * 17 * panic); this.bend('R_Calf', 34 - w(3.7, 1.4) * 17 * panic);
      this.arms((o) => [0.36 + w(2.9, o) * 0.09 * panic, 1.62 + w(4.3, o * 1.7) * 0.14 * panic, 0.48 + w(3.9, o * 2.2) * 0.07], (o) => [o, -0.5, 0.1]);
    } else if (style === 'belly') {
      this.tip(80 + w(1.6) * 5, w(1.2) * 6, w(1.5, 1) * 10);
      this.bend('Spine', -12); this.bend('Spine2', -8); this.bend('Neck', -20); this.bend('Head', -22, w(1.1) * 14);
      this.bend('L_Thigh', 9 + w(4.4) * 5 * panic, 0, -22); this.bend('R_Thigh', 9 - w(4.4) * 5 * panic, 0, 22);
      this.bend('L_Calf', 44 + w(4.4, 1) * 11 * panic); this.bend('R_Calf', 44 - w(4.4, 1) * 11 * panic);
      this.arms((o) => [0.58 + w(3.1, o) * 0.03, 1.6 + w(4.9, o * 2) * 0.07 * panic, -0.1 + w(5.3, o * 1.3) * 0.08 * panic], (o) => [o, -0.7, -0.2]);
    } else if (style === 'tumble') {
      this.tip(time * 210, w(0.8) * 25, w(1.3) * 16);
      this.bend('Spine', 22); this.bend('Neck', 14); this.bend('Head', 12);
      this.bend('L_Thigh', -74 + w(4) * 18 * panic, 0, -8); this.bend('R_Thigh', -52 - w(4) * 18 * panic, 0, 10);
      this.bend('L_Calf', 82 + w(4, 1) * 14 * panic); this.bend('R_Calf', 62 - w(4, 1) * 14 * panic);
      this.arms((o) => [0.46 + w(3.4, o) * 0.1 * panic, 1.4 + w(4.6, o * 2.1) * 0.3 * panic, 0.3 + w(4.1, o) * 0.16 * panic], (o) => [o, -0.3, -0.4]);
    } else throw new Error(`fall() has no style "${style}". Styles: flail, back, belly, tumble`);
    return this;
  }

  // Weightless drift.
  float(time) {
    this.play('idle', 0);
    const w = (speed, phase = 0) => Math.sin(time * speed + phase);
    this.tip(w(0.5) * 10, w(0.4, 1) * 14, w(0.45, 2) * 12);
    this.bend('Spine', 12 + w(0.9) * 4, w(0.63) * 5); this.bend('Head', 6 + w(0.7) * 6, w(0.55, 1) * 14);
    this.bend('L_Thigh', -46 + w(0.9) * 8, 0, -9); this.bend('R_Thigh', -20 - w(0.9) * 8, 0, 9);
    this.bend('L_Calf', 62 + w(0.9, 1.5) * 9); this.bend('R_Calf', 36 - w(0.9, 1.5) * 9);
    this.bend('L_Foot', 26); this.bend('R_Foot', 26);
    this.arms((o) => [(o > 0 ? 0.46 : 0.56) + w(0.9, o) * 0.05, (o > 0 ? 1.32 : 1.1) + w(1, o) * 0.08, 0.34 + w(0.9, o * 2) * 0.06], (o) => [o, -0.2, -0.3], 0.35);
    return this;
  }

  // Both wrists at points in the body's own space (metres for a grown-up; x is outwards).
  arms(where, elbow, curl = 0.18) {
    this.root.updateWorldMatrix(true, true);
    for (const side of ['L', 'R']) {
      const o = side === 'L' ? 1 : -1, [x, y, z] = where(o);
      this.reach(side, this.body.localToWorld(v7.set(o * x, y, z)).clone(), { elbow: elbow(o) });
      this.grip(side, curl);
    }
    return this;
  }

  // Flat on the back (or front), head towards -z.
  lie({ front = false } = {}) {
    if (!this.posed) this.play('idle', 0);
    this.body.rotation.set(front ? Math.PI / 2 : -Math.PI / 2, 0, 0);
    this.body.position.set(0, front ? 0.1 : 0.065, 0);
    this.root.updateWorldMatrix(true, true);
    return this;
  }
}
