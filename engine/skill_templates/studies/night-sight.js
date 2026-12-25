// An original night skyline. Each exposure samples the same detail with
// independent noise. The merge uses the running pixel average of those frames.
import {
  T,
  ctx as c,
  bg,
  view,
  mesh,
  group,
  box,
  plate,
  light,
  metal,
  rng,
  texture,
  canvas,
  clamp,
  lerp,
  ease,
  label,
  line,
  disk,
  glow,
  gradient,
} from './stage.js';
const cyan = '#86ebff',
  gold = '#ffaf5a';
const r = rng(918);
const city = canvas(900, 1200, (g, w, h) => {
  g.fillStyle = gradient(g, 0, h, ['#061239', '#113ea2', '#a14699', '#fe6848', '#271855']);
  g.fillRect(0, 0, w, h);
  glow(g, 465, 590, 510, '#ff609082');
  for (let i = 0; i < 880; i++) disk(g, r() * w, r() * 600, r() ** 4 * 2 + 0.14, '#fbf4ffc2');
  glow(g, 623, 294, 240, '#ff907998');
  disk(g, 623, 294, 101, gradient(g, 190, 395, ['#fffcce', '#ff8c50']));
  g.save();
  g.beginPath();
  g.arc(623, 294, 101, 0, 7);
  g.clip();
  for (let j = 0; j < 1900; j++) disk(g, 520 + r() * 204, 184 + r() * 211, r() ** 5 * 11, '#ce3e260c');
  g.restore();
  for (let j = 0; j < 68; j++) {
    const x = r() * w,
      y = 280 + r() * 333;
    g.fillStyle = j % 2 ? '#ff93713a' : '#42388136';
    g.beginPath();
    g.ellipse(x, y, 25 + r() * 174, r() * 4, 0.013, 0, Math.PI * 2);
    g.fill();
  }
  function building(x, y, b, bottom, base, front) {
    g.fillStyle = base;
    g.fillRect(x, y, b, bottom - y);
    g.fillRect(x + b * 0.13, y - 5, b * 0.57, 6);
    if (r() > 0.54) {
      const len = r() * 55;
      g.fillRect(x + b * 0.38, y - len, 2, len);
      disk(g, x + b * 0.38, y - len, 1.5, '#ff6257');
    }
    g.fillStyle = '#040b285c';
    g.fillRect(x, y, b * 0.28, bottom - y);
    const sz = front ? 7 : 4;
    for (let k = x + 4; k < x + b - 3; k += sz) {
      for (let v = y + 5; v < bottom - 4; v += sz * 1.53) {
        if (r() < 0.55) continue;
        g.fillStyle = ['#ffd683', '#ff7951', '#816cb3', '#57cfff', '#fff3c7'][Math.floor(r() * 5)];
        g.globalAlpha = 0.3 + r() * 0.68;
        g.fillRect(k, v, sz * 0.56, sz * 0.66);
      }
    }
    g.globalAlpha = 1;
    if (front && r() > 0.35) {
      const l = r() > 0.5 ? '#46dcff' : '#f73e71';
      g.fillStyle = l;
      g.fillRect(x + b * 0.82, y + 8, 3, 42);
      glow(g, x + b * 0.82, y + 22, 25, l + 'aa');
    }
  }
  for (let k = 0; k < 2; k++)
    for (let x = 0; x < w;) {
      const b = 14 + r() * 34;
      building(x, 545 + k * 100 + r() * 130, b, 935, k ? '#211c50' : '#41317b', false);
      x += b - 1;
    }
  // Needle, lattice, two observation decks and a navigation beacon.
  g.save();
  g.translate(408, 0);
  glow(g, 0, 560, 287, '#ff631d6a');
  const span = (y) => 5 + Math.pow((y - 305) / 530, 2.45) * 108;
  for (let y = 305; y < 837; y += 20) {
    const a = span(y),
      b = span(y + 20);
    line(
      [
        [-a, y],
        [a, y],
      ],
      '#ffaf5b',
      2,
      g,
    );
    for (const sign of [-1, 1]) {
      line(
        [
          [a * sign, y],
          [b * sign, y + 20],
        ],
        '#ff4b12',
        6,
        g,
      );
      line(
        [
          [a * sign, y],
          [-b * sign, y + 20],
        ],
        '#ff8830',
        3,
        g,
      );
      disk(g, a * sign, y, 2.4, '#fff49a');
    }
  }
  for (let y = 213; y < 314; y += 9) {
    g.fillStyle = y % 2 ? '#ff3521' : '#ffecba';
    g.fillRect(-3, y, 6, 10);
  }
  for (const [y, a] of [
    [387, 23],
    [586, 67],
    [616, 62],
  ]) {
    g.fillStyle = '#37143e';
    g.fillRect(-a, y, 2 * a, 22);
    for (let x = -a; x < a; x += 6) {
      g.fillStyle = '#ffffbb';
      g.fillRect(x, y + 5, 4, 8);
    }
    line(
      [
        [-a, y],
        [a, y],
      ],
      '#ff672a',
      6,
      g,
    );
    line(
      [
        [-a, y + 19],
        [a, y + 19],
      ],
      '#ffb561',
      4,
      g,
    );
    glow(g, 0, y, 75, '#ff691a8c');
  }
  glow(g, 0, 213, 30, '#ff4808');
  disk(g, 0, 213, 5, '#fff4d2');
  g.restore();
  for (let x = -26; x < w;) {
    const b = 31 + r() * 55;
    building(x, Math.min(845, 765 + r() * 103 - Math.abs(x - 400) * r() * 0.7), b, 926, '#0a1035', true);
    x += b - 1;
  }
  g.fillStyle = '#060b24';
  g.fillRect(0, 919, w, 281);
  for (let x = 0; x < w; x += 7) {
    const col = r() > 0.5 ? '#ffc06b' : '#ff846a';
    disk(g, x, 921, r() * 3, col);
    glow(g, x, 921, 13, col + 'a3');
  }
  for (let y = 924; y < 1200; y += 2) {
    g.globalAlpha = 0.65 - (0.4 * (y - 924)) / 276;
    g.drawImage(g.canvas, -18 + r() * 36, Math.max(0, 918 - (y - 924) * 1.37), 900, 2, 0, y, 900, 2);
  }
  g.globalAlpha = 1;
  for (let j = 0; j < 2200; j++) {
    const x = r() * w,
      y = 925 + r() * 275;
    g.fillStyle = Math.abs(x - 410) < 38 ? '#ff81368e' : r() > 0.5 ? '#4276f457' : '#ff95612e';
    g.fillRect(x, y, 1 + r() * 21, 1.8);
  }
});
const frames = [],
  averages = [];
const base = city.getContext('2d').getImageData(0, 0, 900, 1200);
const sum = new Uint16Array(base.data.length);
for (let j = 0; j < 8; j++) {
  const raw = new ImageData(900, 1200),
    avg = new ImageData(900, 1200);
  for (let k = 0; k < base.data.length; k += 4) {
    const noise = 95 * (r() + r() - 1);
    for (let a = 0; a < 3; a++) {
      raw.data[k + a] = base.data[k + a] + noise + 48 * (r() - 0.5);
      sum[k + a] += raw.data[k + a];
      avg.data[k + a] = sum[k + a] / (j + 1);
    }
    raw.data[k + 3] = avg.data[k + 3] = 255;
  }
  frames.push(canvas(900, 1200, (g) => g.putImageData(raw, 0, 0)));
  averages.push(canvas(900, 1200, (g) => g.putImageData(avg, 0, 0)));
}
const phone = group(),
  stack = group();
light(0xe5e7ff, 2.4, -5, 3, 8);
light(0x80ccff, 3.4, 1, -5, 2);
const alloy = metal(0x91a2cb, 0.85, 0.19),
  black = metal(0x0d0e17, 0.28, 0.3);
box(phone, 3.62, 7.32, 0.39, 0.19, alloy);
box(phone, 3.54, 7.24, 0.205, 0.102, black, 0, 0, 0.131);
for (const [x, y, h] of [
  [-1.83, 1.33, 0.55],
  [-1.83, 0.57, 0.55],
  [1.83, 0.71, 0.94],
])
  box(phone, 0.07, h, 0.123, 0.03, alloy, x, y, 0);
const display = canvas(680, 1400, () => {}),
  map = texture(display);
const screen = mesh(
  phone,
  new T.PlaneGeometry(3.4, 7),
  new T.MeshBasicMaterial({ map, transparent: true }),
  0,
  0,
  0.242,
);
const planes = frames.map((f, j) => {
  const card = group(stack);
  box(card, 3.96, 5.25, 0.036, 0.016, metal(0x859eb2, 0.52, 0.29));
  mesh(card, new T.PlaneGeometry(3.9, 5.2), new T.MeshBasicMaterial({ map: texture(f) }), 0, 0, 0.023);
  return card;
});
function phoneScreen(t, last) {
  const g = display.getContext('2d');
  g.reset();
  g.beginPath();
  g.roundRect(0, 0, 680, 1400, 80);
  g.clip();
  g.fillStyle = '#050813';
  g.fillRect(0, 0, 680, 1400);
  g.drawImage(last ? averages[7] : frames[1], 0, 165, 680, 906);
  g.textAlign = 'center';
  g.font = '30px Tight';
  g.fillStyle = '#dadfff';
  g.fillText(last ? 'Gallery' : 'Night Sight', 340, 108);
  g.fillStyle = '#191e32';
  g.beginPath();
  g.roundRect(266, 19, 148, 32, 20);
  g.fill();
  if (!last) {
    disk(g, 340, 1230, 76, 'white');
    disk(g, 340, 1230, 69, '#080b18');
    disk(g, 340, 1230, 59 - 12 * Math.exp(-100 * (t - 0.77) ** 2), 'white');
    g.lineWidth = 9;
    g.strokeStyle = cyan;
    g.beginPath();
    g.arc(340, 1230, 84, -1.57, -1.57 + 6.28 * ease(0.8, 3.44, t));
    g.stroke();
    if (t > 0.84) {
      g.fillStyle = '#040717cd';
      g.fillRect(198, 243, 284, 75);
      g.fillStyle = '#fff';
      g.font = '44px Tight';
      g.fillText('Hold still', 340, 296);
    }
    g.fillStyle = '#fff';
    g.globalAlpha = 0.93 * Math.exp(-23 * Math.abs(t - 0.84));
    g.fillRect(0, 0, 680, 1400);
  } else {
    g.fillStyle = '#ffffff';
    g.font = '69px Book';
    g.fillText('One photo.', 340, 1226);
    g.fillStyle = '#bac3df';
    g.font = '26px Mono';
    g.fillText('NIGHT SIGHT', 340, 1296);
  }
  map.needsUpdate = true;
}
const sky = canvas(1080, 1920, (g) => {
  g.fillStyle = gradient(g, 0, 1920, ['#030614', '#151943', '#291b48', '#030616']);
  g.fillRect(0, 0, 1080, 1920);
  for (let j = 0; j < 520; j++) disk(g, r() * 1080, r() * 1920, r() * 1.45, '#dee8ff60');
  glow(g, 115, 983, 635, '#1055ffc4');
  glow(g, 1000, 856, 561, '#cd326796');
});
function header(a, b, p) {
  c.save();
  c.shadowColor = '#04051c';
  c.shadowBlur = 30;
  label(a, 516, 406, 91, '#fff', 'Tight', 838);
  label(b, 516, 498 - 12 * ease(0, 0.29, p), 81, cyan, 'Book', 828);
  c.restore();
}
function focus(x, y, a) {
  c.save();
  c.globalAlpha = a;
  for (const i of [-1, 1])
    for (const j of [-1, 1]) {
      line(
        [
          [x + i * 32, y + j * 78],
          [x + i * 78, y + j * 78],
          [x + i * 78, y + j * 32],
        ],
        '#fff573',
        7,
      );
    }
  c.restore();
}
const jitter = [
  [26, 8],
  [-41, 17],
  [22, -39],
  [38, 38],
  [-51, 9],
  [13, 31],
  [-9, 6],
  [42, -22],
];
export function frame(t, i, p, u, s) {
  bg.drawImage(sky, 0, 0);
  const last = i === 6;
  phone.visible = i === 0 || i === 1 || last;
  stack.visible = i === 1 || last;
  view(0, 0, 0.01 + 22.3);
  if (phone.visible) {
    const fan = i === 1 ? ease(0, 0.55, p) : last ? 1 - ease(0.035, 0.34, p) : 0;
    phoneScreen(t, last);
    phone.rotation.set(
      0.045 * Math.sin(t * 2),
      0.4 * Math.cos(t * 1.3) - fan * 0.72,
      0.085 * Math.cos(t * 1.2),
    );
    phone.position.set(0.24 * Math.sin(t * 2) - fan * 2.45, 0.3 + fan * 0.6, -1.1 - 2 * fan);
    const size = last ? 0.665 + 0.021 * Math.cos(p * 6) : 0.679 + 0.017 * Math.cos(1.4 * t);
    phone.scale.setScalar(size * (1 - 0.37 * fan));
    if (stack.visible) {
      stack.rotation.set(0.18 * fan, -0.79 * fan + 0.19 * Math.sin(1.5 * t), -0.16 * fan);
      stack.position.set(lerp(-0.12, 0.11, fan), 0.27, -1.45);
      stack.scale.setScalar(0.78);
      planes.forEach((card, j) => {
        const f = i === 1 ? ease(0.015 + j * 0.065, 0.26 + j * 0.072, p) : fan;
        card.visible = f > 0.01;
        card.position.set(
          (last ? -0.45 : -3) * (1 - f),
          (-0.6 + (1.17 * j) / 7) * f,
          lerp(-1.1, 2.85 - j * 0.82, f),
        );
        card.scale.setScalar(f * (0.82 + 0.025 * Math.cos(t + j)));
      });
    }
    if (i === 0) header('One tap.', p > 0.54 ? 'Why hold still?' : 'One picture?', p);
    if (i === 1) header('Night Sight', 'captures a burst', p);
    if (last) header('One photo.', 'Many moments.', p);
    return;
  }
  const k = Math.floor(4 * t) % 8;
  const motion = i === 2 ? 1 : i === 3 ? 1 - ease(0.1, 0.47, p) : 0;
  const magnify =
    i === 2
      ? ease(0, 0.44, p)
      : i === 3
        ? 1 - ease(0.62, 1, p)
        : i === 4
          ? 0.6 * (1 - ease(0.35, 0.9, p))
          : 0;
  const scale = 1.8 + magnify * 1.91;
  const shiftX = motion * lerp(jitter[k][0], jitter[(k + 1) % 8][0], ease(0, 1, (4 * t) % 1));
  const shiftY = motion * lerp(jitter[k][1], jitter[(k + 1) % 8][1], ease(0, 1, (4 * t) % 1));
  const x = 520 - 408 * scale + shiftX,
    y = 817 - 213 * scale + shiftY - (i === 4 ? 98 * ease(0, 0.62, p) : i > 4 ? 98 : 0);
  bg.fillStyle = '#061239';
  bg.fillRect(0, 0, 1080, 1920);
  const n = i === 4 ? Math.floor(7 * ease(0.37, 0.87, p)) : 7;
  const pic = i < 4 || (i === 4 && p < 0.37) ? frames[k] : averages[n];
  bg.drawImage(pic, x, y, 900 * scale, 1200 * scale);
  if (i >= 4) {
    const amber = i === 4 ? ease(0.65, 1, p) : 1;
    bg.save();
    bg.globalCompositeOperation = 'multiply';
    bg.globalAlpha = 0.91 * amber;
    bg.fillStyle = '#ffa045';
    bg.fillRect(0, 0, 1080, 1920);
    bg.restore();
    if (i === 5) {
      const cut = 1080 * ease(0.28, 0.86, p);
      bg.save();
      bg.beginPath();
      bg.rect(0, 0, cut, 1920);
      bg.clip();
      bg.drawImage(pic, x, y, 900 * scale, 1200 * scale);
      bg.restore();
      if (cut > 0 && cut < 1080)
        line(
          [
            [cut, 0],
            [cut, 1920],
          ],
          '#f8ffff',
          5,
        );
    }
  }
  c.fillStyle = gradient(c, 0, 738, ['#040825', '#080d32be', '#080d3200']);
  c.fillRect(0, 0, 1080, 738);
  c.fillStyle = gradient(c, 1150, 1920, ['#04061700', '#040617ba', '#040617']);
  c.fillRect(0, 1150, 1080, 770);
  if (i === 2 || i === 3) {
    focus(520, 817, i === 2 ? ease(0.31, 0.7, p) : 1);
    header(
      i === 2 ? 'Camera shake' : 'Frame alignment',
      i === 2 ? 'Watch the tip' : p < 0.45 ? 'Line up the tower' : 'Locked in place',
      p,
    );
    const x0 = 127;
    for (let j = 0; j < 8; j++) {
      const dx = x0 + 110 * j,
        dy = 1142;
      c.drawImage(
        frames[j],
        306 - jitter[j][0] * motion,
        115 - jitter[j][1] * motion,
        203,
        203,
        dx - 40,
        dy - 40,
        84,
        84,
      );
      c.strokeStyle = k === j ? '#fff275' : '#ffffffa3';
      c.lineWidth = k === j ? 7 : 2;
      c.strokeRect(dx - 40, dy - 40, 84, 84);
    }
  }
  if (i === 4)
    header(n === 0 ? 'Random noise' : 'Less noise', n === 0 ? 'One frame' : n + 1 + ' frames averaged', p);
  if (i === 5) header('AI color correction', 'White balance', p);
}
