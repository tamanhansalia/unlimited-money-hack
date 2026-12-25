// Slider fixed in local space. The tapes travel through its Y channels and
// the rows are offset by half a tooth pitch. The top plate lifts as one piece.
import {
  T,
  scene,
  ctx as c,
  bg,
  view,
  light,
  mesh,
  group,
  metal,
  plate,
  box,
  label,
  screen,
  texture,
  canvas,
  gradient,
  rng,
  line,
  disk,
  glow,
  clamp,
  ease,
  lerp,
} from './stage.js';
const gold = metal(0xf39731, 0.65, 0.29),
  bright = metal(0xe7bd76, 0.61, 0.31);
const shell = metal(0x9daecc, 0.86, 0.315),
  inner = metal(0x4b5673, 0.68, 0.31);
const red = metal(0xf22b13, 0.31, 0.29),
  black = metal(0x111620, 0.45, 0.33);
light(0xffebd5, 1.75, -6, 8, 9, true);
light(0x9ae3ff, 1.25, 4, -4, 3);
light(0xffc37f, 1.48, 2, 5, -3);
const main = group(),
  slider = group(main),
  lid = group(slider);
function polygon(pts) {
  const p = new T.Shape();
  p.moveTo(...pts[0]);
  for (const a of pts.slice(1)) p.lineTo(...a);
  p.closePath();
  return p;
}
const outline = polygon([
  [-1.12, -1.34],
  [1.12, -1.34],
  [1.12, -0.64],
  [1.67, 0.89],
  [1.67, 1.28],
  [1.49, 1.47],
  [-1.49, 1.47],
  [-1.67, 1.28],
  [-1.67, 0.89],
  [-1.12, -0.64],
]);
const base = plate(slider, outline, 0.13, 0.074, inner, 0, 0, -0.39);
base.receiveShadow = true;
const wedge = plate(
  slider,
  polygon([
    [0, 0.34],
    [0.335, 1.24],
    [0.245, 1.41],
    [-0.245, 1.41],
    [-0.335, 1.24],
  ]),
  0.57,
  0.065,
  red,
  0,
  0,
  -0.23,
);
wedge.castShadow = true;
const cap = plate(lid, outline, 0.16, 0.082, shell, 0, 0, 0.45);
cap.castShadow = true;
for (const sign of [-1, 1]) {
  const lip = plate(
    slider,
    polygon([
      [1.028, -1.35],
      [1.16, -1.35],
      [1.16, -0.65],
      [1.7, 0.87],
      [1.7, 1.24],
      [1.56, 1.24],
      [1.56, 0.96],
      [1.028, -0.56],
    ]),
    0.35,
    0.03,
    shell,
    0,
    0,
    0.14,
  );
  lip.scale.x = sign;
  lip.castShadow = true;
  const rail = box(lid, 0.095, 1.94, 0.04, 0.02, inner, sign * 1.17, 0.39, 0.69);
  rail.rotation.z = -sign * 0.29;
}
// Cast bow and hinged pull with an actual opening.
const bow = box(lid, 0.61, 1.28, 0.44, 0.17, shell, 0, 0.37, 0.86);
bow.castShadow = true;
box(lid, 0.28, 0.34, 0.04, 0.02, inner, 0, 0.39, 1.071);
const tab = group(lid);
tab.position.set(0, -0.06, 0.91);
const shape = polygon([
  [-0.48, 0.15],
  [-0.41, -1.43],
  [-0.54, -2.25],
  [-0.43, -2.46],
  [0.43, -2.46],
  [0.54, -2.25],
  [0.41, -1.43],
  [0.48, 0.15],
]);
shape.holes.push(
  polygon([
    [-0.27, -0.1],
    [0.27, -0.1],
    [0.225, -0.73],
    [-0.225, -0.73],
  ]),
);
shape.holes.push(
  polygon([
    [-0.215, -1.3],
    [0.215, -1.3],
    [0.255, -2.12],
    [-0.255, -2.12],
  ]),
);
plate(tab, shape, 0.1, 0.056, shell).castShadow = true;
for (let j = 0; j < 3; j++) box(tab, 0.46, 0.033, 0.025, 0.01, inner, 0, -0.93 - j * 0.085, 0.152);
// Woven herringbone tape with two raised seams. The texture moves in material
// coordinates as the mesh bends through the mouth of the slider.
function woven() {
  const r = rng(26);
  const map = texture(
    canvas(768, 768, (g) => {
      g.fillStyle = '#104bab';
      g.fillRect(0, 0, 768, 768);
      for (let x = 0; x < 768; x += 6)
        for (let y = -10; y < 778; y += 9) {
          const k = r() * 0.42;
          const up = Math.floor(x / 48) % 2 ? 1 : -1;
          const dy = y + ((x / 6) % 3) * 3;
          line(
            [
              [x, dy + up * 3],
              [x + 5, dy - up * 3],
            ],
            'rgba(1,6,42,' + (0.45 + k) + ')',
            4.9,
            g,
          );
          line(
            [
              [x + 1, dy + up * 2.7],
              [x + 4, dy - up * 2.7],
            ],
            'rgba(102,171,247,' + (0.13 + k) + ')',
            2.5,
            g,
          );
        }
      for (const x of [8, 34, 64, 103, 162]) {
        g.fillStyle = '#05184260';
        g.fillRect(x, 0, 10, 768);
        g.fillStyle = '#8fc7ff44';
        g.fillRect(x, 0, 3, 768);
      }
      for (let y = 0; y < 768; y += 48) {
        for (const x of [86, 139]) {
          line(
            [
              [x + 3, y + 3],
              [x + 3, y + 39],
            ],
            '#061630',
            10,
            g,
          );
          line(
            [
              [x, y + 3],
              [x, y + 34],
            ],
            '#87b4ec',
            6,
            g,
          );
          line(
            [
              [x - 1, y + 5],
              [x - 1, y + 32],
            ],
            '#d2e7ff',
            1.4,
            g,
          );
        }
      }
    }),
  );
  map.wrapS = map.wrapT = T.RepeatWrapping;
  return map;
}
const fabric = woven();
const pitch = 0.66;
const toothPath = polygon([
  [-0.98, -0.245],
  [-0.53, -0.245],
  [-0.38, -0.105],
  [-0.03, -0.08],
  [0.056, -0.166],
  [0.256, -0.166],
  [0.298, -0.11],
  [0.298, 0.11],
  [0.256, 0.166],
  [0.056, 0.166],
  [-0.03, 0.08],
  [-0.38, 0.105],
  [-0.53, 0.245],
  [-0.98, 0.245],
]);
const one = plate(main, toothPath, 0.213, 0.026, gold);
one.removeFromParent();
const groove = new T.BoxGeometry(0.25, 0.021, 0.01);
const rows = [-1, 1].map((sign) => {
  const tape = mesh(
    main,
    new T.PlaneGeometry(11, 38, 10, 170),
    new T.MeshStandardMaterial({ map: fabric, roughness: 0.86, side: T.DoubleSide }),
  );
  tape.receiveShadow = true;
  const pos = tape.geometry.attributes.position,
    uv = tape.geometry.attributes.uv;
  const coords = pos.array.slice();
  const teeth = Array.from({ length: 54 }, (_, j) => {
    const tooth = mesh(main, one.geometry, sign < 0 ? gold : bright);
    tooth.scale.x = -sign;
    tooth.castShadow = true;
    tooth.receiveShadow = true;
    for (let k = -1; k <= 1; k++) mesh(tooth, groove, inner, -0.768, k * 0.066, 0.24);
    return tooth;
  });
  return { sign, tape, pos, uv, coords, teeth };
});
function split(y) {
  const bend = clamp((y + 0.75) / 2.06);
  return 0.735 * bend ** 1.32 + 0.45 * Math.max(0, y - 1.31);
}
function advance(travel, tension) {
  for (const { sign, pos, coords, uv, teeth } of rows) {
    for (let j = 0; j < pos.count; j++) {
      const a = coords[j * 3] + 5.5,
        y = coords[j * 3 + 1];
      pos.setXYZ(
        j,
        sign * (0.82 + a + split(y) + tension * clamp(a * 0.3)),
        y,
        -0.108 + 0.052 * Math.cos(5 * a + y * 0.21),
      );
      uv.setXY(j, a / 4, (y + travel) / 4);
    }
    pos.needsUpdate = true;
    uv.needsUpdate = true;
    teeth.forEach((obj, j) => {
      const y = (j - 27) * pitch + (sign === 1 ? 0.33 : 0) - travel;
      obj.visible = Math.abs(y) < 11;
      obj.position.set(sign * (split(y) + 0.018 * tension), y, -0.101);
      obj.rotation.z = -sign * 0.29 * ease(-0.48, 0.93, y);
    });
  }
}
function arrow(x, y, dx, dy, color) {
  const a = Math.atan2(dy, dx);
  c.save();
  c.translate(x, y);
  c.rotate(a);
  c.shadowColor = '#101528';
  c.shadowBlur = 12;
  const len = Math.hypot(dx, dy);
  line(
    [
      [0, 0],
      [len, 0],
    ],
    color,
    17,
  );
  line(
    [
      [len - 42, -38],
      [len, 0],
      [len - 42, 38],
    ],
    color,
    17,
  );
  c.restore();
}
function guide() {
  const project = (x, y) => screen(main, x, y, 0.53);
  c.save();
  c.shadowColor = '#ff6600';
  c.shadowBlur = 27;
  for (const s of [-1, 1]) {
    const pts = [];
    for (let j = 0; j <= 32; j++) {
      const y = -0.56 + j * 0.063;
      pts.push(project(s * (0.04 + 0.96 * ((y + 0.56) / 2.016) ** 1.32), y));
    }
    line(pts, '#ffeb54', 14);
  }
  line([project(0, -0.56), project(0, -1.6)], '#ffeb54', 15);
  c.restore();
}
export function frame(t, i, p, u, s) {
  bg.fillStyle = gradient(bg, 0, 1920, ['#081634', '#163453', '#0a1027']);
  bg.fillRect(0, 0, 1080, 1920);
  if (spec.model === "zipper") i = spec.action;
  let travel = 0,
    lift = 0,
    z = 21,
    tilt = 0,
    pan = 0,
    side = 0;
  let headline = s.headline.toUpperCase();
  if (i === 0 && u < 1.55) headline = 'WHY ZIPPERS HOLD';
  const tension = i === 0 ? ease(0.13, 0.55, p) : 0;
  if (i === 0) {
    travel = -2 + 2 * ease(0, 0.29, p);
    tilt = -0.12 + 0.12 * p;
    z = 22 - 4 * p;
    pan = 0.13 + 1.37 * ease(0.035, 0.36, p);
  } else if (i === 1) {
    travel = -5.28 * ease(0.24, 0.79, p);
    pan = 1.5 - 2.9 * ease(0.17, 0.82, p);
    tilt = 0.11 * p;
    side = 2.4 * p;
    if (p > 0.43) headline = 'PULL DOWN';
  } else if (i === 2) {
    travel = -5.28;
    lift = ease(0.05, 0.36, p);
    pan = -1.4 * (1 - ease(0, 0.41, p));
    side = 2.4 + 7 * Math.sin(Math.PI * p) - 2.4 * p;
    z = 20 - 5 * ease(0.16, 0.79, p);
    tilt = 0.11 * (1 - p);
  } else if (i === 3) {
    lift = 1;
    travel = -5.28 + 4.62 * ease(0, 1, p);
    z = 15.1 + 2 * Math.sin(p * 3.14);
    side = -1.8 * p;
  } else if (i === 4) {
    lift = 1;
    travel = -0.66 + 2.64 * p;
    z = 15 - 5.25 * ease(0, 0.48, p);
    side = -1.8 + 4.65 * p;
    pan = 1.28 * ease(0.06, 0.57, p);
    tilt = -0.15 * ease(0, 0.64, p);
  } else if (i === 5) {
    lift = 1;
    travel = 1.98 - 4.62 * ease(0.2, 1, p);
    z = 9.75 + 6.75 * ease(0, 0.32, p);
    pan = 1.28 - 1.64 * ease(0, 0.31, p);
    tilt = -0.15 + 0.24 * p;
    side = 2.85 - 0.25 * p;
    if (p > 0.35) headline = 'THE WEDGE';
  } else {
    lift = 1 - ease(0, 0.19, p);
    travel = -2.64 - 3.96 * ease(0.25, 0.55, p) + 4.6 * ease(0.66, 0.95, p);
    pan = -0.36 - 1.15 * ease(0.16, 0.55, p) + 1.64 * ease(0.65, 0.98, p);
    tilt = 0.09 - 0.21 * p;
    z = 16.5 + 5.5 * ease(0.02, 0.43, p);
    side = 2.6 * (1 - p);
    headline = 'ONE AT A TIME';
  }
  main.rotation.z = tilt;
  main.position.y = pan;
  view(side, -2.25 + Math.sin(t * 0.88) * 1.75, z);
  advance(travel, tension);
  lid.position.set(6 * ease(0.21, 0.96, lift), 0.4 * lift, 3.4 * ease(0, 0.68, lift));
  lid.rotation.y = lift * 1.15;
  lid.visible = lift < 0.99;
  tab.rotation.x = -0.21 - 0.16 * Math.sin(3.5 * t) - 0.3 * ease(0.19, 0.6, p);
  tab.rotation.z = 0.14 * Math.sin(4.03 * t);
  if (i === 2 && p > 0.43) {
    c.globalAlpha = ease(0.43, 0.59, p);
    guide();
    c.globalAlpha = 1;
  }
  if (i === 0 && p > 0.15) {
    const d = 105 + 35 * Math.sin(t * 6);
    for (const sign of [-1, 1]) arrow(522 + sign * 247, 1080, sign * d, 0, '#ffdf31');
  }
  if (i === 1 && p > 0.22) arrow(846, 775 + 130 * p, 0, 168, '#ffe244');
  if (i === 3) {
    for (const sign of [-1, 1])
      arrow(521 + sign * 330, 663 + 58 * Math.sin(t * 5), -sign * 83, 149, '#ffed60');
  }
  if (i === 4 && p > 0.46) {
    const pt = screen(main, 0, -1.28, 0.33);
    c.beginPath();
    c.arc(...pt, 123 + 8 * Math.sin(t * 7), 0, Math.PI * 2);
    c.shadowColor = '#621504';
    c.shadowBlur = 14;
    c.strokeStyle = '#fffe53';
    c.lineWidth = 12;
    c.stroke();
  }
  if (i === 5 && p > 0.29) {
    const pt = screen(main, 0, 0.87, 0.5);
    arrow(pt[0] + 202, pt[1] - 148, -154, 113, '#fff566');
  }
  c.fillStyle = gradient(c, 0, 646, ['#02091cce', '#02091c88', '#02091c00']);
  c.fillRect(0, 0, 1080, 650);
  c.fillStyle = gradient(c, 1180, 1920, ['#01081900', '#0108198e', '#010819bb']);
  c.fillRect(0, 1180, 1080, 740);
  c.save();
  c.shadowBlur = 18;
  c.shadowColor = '#000';
  c.shadowOffsetY = 7;
  label(spec.model ? s.headline.toUpperCase() : headline, 515, 433, 88 + 10 * (1 - ease(0, 0.17, p)), '#ffea44', 'Wide', 832);
  c.restore();
}
