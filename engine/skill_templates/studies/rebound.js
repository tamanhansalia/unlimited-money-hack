// Each token represents $25 of the original $100. The plotted values and
// the tip readout share one interpolation, including the downward leg.
import {
  T,
  ctx as c,
  bg,
  group,
  view,
  mesh,
  metal,
  light,
  canvas,
  texture,
  clamp,
  ease,
  lerp,
  label,
  line,
  disk,
  rng,
} from './stage.js';
const paper = '#f6f0e4',
  green = '#027355',
  ink = '#102922',
  red = '#ca402d',
  muted = '#675f50';
const rnd = rng(8192);
const page = canvas(1080, 1920, (g) => {
  g.fillStyle = paper;
  g.fillRect(0, 0, 1080, 1920);
  for (let n = 0; n < 165000; n++) {
    g.fillStyle = n % 2 ? '#8248140d' : '#ffffff6b';
    g.fillRect(rnd() * 1080, rnd() * 1920, 1 + rnd() * 2, 1.3);
  }
  g.lineWidth = 1.2;
  for (let j = 0; j < 110; j++) {
    g.beginPath();
    for (let x = -10; x < 1100; x += 6)
      g.lineTo(x, 1550 + 4 * j + 110 * Math.sin(x * 0.004 + j * 0.018) + 32 * Math.sin(x * 0.014 - j * 0.01));
    g.strokeStyle = '#176d5128';
    g.stroke();
  }
});
const face = texture(
  canvas(720, 720, (g) => {
    g.fillStyle = '#ffc553';
    g.fillRect(0, 0, 720, 720);
    g.translate(360, 360);
    for (let i = 0; i < 17000; i++) {
      g.fillStyle = i % 2 ? '#fffbde45' : '#71340022';
      g.fillRect(rnd() * 720 - 360, rnd() * 720 - 360, 1.6, 1.6);
    }
    for (let j = 0; j < 88; j++) {
      g.rotate((2 * Math.PI) / 88);
      g.fillStyle = '#b56519';
      g.fillRect(-3, 287, 6, 20);
      g.fillStyle = '#ffe99e';
      g.fillRect(3, 287, 3, 20);
    }
    for (const r of [260, 269, 320, 338]) {
      g.strokeStyle = r % 2 ? '#fff2bd' : '#b66913';
      g.lineWidth = 4;
      g.beginPath();
      g.arc(0, 0, r, 0, 2 * Math.PI);
      g.stroke();
    }
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = '245px Tight';
    g.letterSpacing = '-15px';
    for (const [col, dy] of [
      ['#975416', 12],
      ['#fff6be', -6],
      ['#8d5012', 1],
    ]) {
      g.fillStyle = col;
      g.fillText('$25', -6, 14 + dy);
    }
    g.fillStyle = '#955318';
    g.font = '32px Mono';
    g.letterSpacing = '5px';
    g.fillText('VALUE', 0, 164);
    for (let j = -1; j <= 1; j++) disk(g, 50 * j, -150, 8, '#fff4bc');
  }),
);
const rib = texture(
  canvas(1200, 50, (g) => {
    for (let x = 0; x < 1200; x++) {
      g.fillStyle = ['#a55c13', '#ffed9b', '#ffba36', '#d18315'][Math.floor(x / 3) % 4];
      g.fillRect(x, 0, 1, 50);
    }
  }),
);
const top = new T.MeshStandardMaterial({ map: face, metalness: 0.42, roughness: 0.36 });
const side = new T.MeshStandardMaterial({ map: rib, metalness: 0.52, roughness: 0.28 });
const pile = group();
const coins = Array.from({ length: 4 }, () => {
  const o = group(pile);
  mesh(o, new T.CylinderGeometry(1, 1, 0.235, 128), [side, top, top]).castShadow = true;
  for (const sign of [-1, 1]) {
    const rim = mesh(o, new T.TorusGeometry(0.974, 0.032, 12, 112), metal(0xffc44c), 0, 0.115 * sign, 0);
    rim.rotation.x = Math.PI / 2;
  }
  return o;
});
light(0xfff2d9, 1.45, -5, 7, 4, true);
light(0xffcb65, 1.25, 4, 1, -4);
const shadow = mesh(pile, new T.PlaneGeometry(18, 18), new T.ShadowMaterial({ opacity: 0.19 }), 0, -0.18, 0);
shadow.rotation.x = -Math.PI / 2;
shadow.receiveShadow = true;
const points = spec.scenes[4].data.points;
function plot(p) {
  const progress = 2 * ease(0, 0.26, p),
    a = Math.min(1, Math.floor(progress)),
    h = progress - a;
  const xs = [166, 517, 868],
    ys = points.map((d) => 1190 - 4.65 * d.value);
  const val = lerp(points[a].value, points[a + 1].value, h),
    x = lerp(xs[a], xs[a + 1], h),
    y = lerp(ys[a], ys[a + 1], h);
  label('$' + Math.round(val), 516, 540, 172, ink);
  c.setLineDash([7, 10]);
  line(
    [
      [120, ys[0]],
      [940, ys[0]],
    ],
    '#908775',
    3,
  );
  c.setLineDash([]);
  for (let i = 0; i <= a; i++) {
    line([[xs[i], ys[i]], i === a ? [x, y] : [xs[i + 1], ys[i + 1]]], i ? green : red, 14);
    disk(c, xs[i], ys[i], 13, ink);
  }
  disk(c, x, y, 24, green);
  disk(c, x, y, 10, paper);
  points.forEach((d, i) => {
    label(d.label, xs[i], 1122, 42, muted, 'Mono', 205, 'center', 0.01);
    if (i <= progress + 0.02) label('$' + d.value, xs[i], ys[i] + 64, 48, ink);
  });
  c.globalAlpha = ease(0.42, 0.56, p);
  line(
    [
      [865, ys[0] + 7],
      [865, ys[2] - 32],
    ],
    red,
    4,
  );
  label('$25 gap', 711, ys[0] - 44, 52, red);
  c.globalAlpha = 1;
}
export function frame(t, i, p, u, s) {
  bg.drawImage(page, 0, 0);
  // A guilloche pattern echoes the lettering on the tokens.
  for (let j = 0; j < 58; j++) {
    bg.beginPath();
    bg.ellipse(735, 40, 700, 150 + j * 3, 0.12 * Math.sin(t * 0.45 + j / 52), 0, Math.PI * 2);
    bg.strokeStyle = '#14553d20';
    bg.stroke();
  }
  const overhead = i === 2 ? ease(0.08, 0.87, p) : i === 3 ? 1 - ease(0.15, 0.52, p) : 0;
  const tilt = 0.49 + 0.105 * Math.sin(0.88 * t) + overhead * 0.82;
  view(0.91 * Math.sin(t * 0.74), 13.3 * Math.sin(tilt), 13.3 * Math.cos(tilt), 0, 0.51, 0);
  pile.visible = i !== 4;
  if (i === 4) {
    plot(p);
    return;
  }
  const rise = ease(0.32, 1.06, u),
    second = ease(2.36, 3.12, u);
  let title,
    small,
    accent = ink;
  if (i === 0) {
    small = u > 3.95 ? 'BACK TO EVEN?' : 'THE PERCENTAGE TRAP';
    title = u < 2.26 ? '−50%' : '−50%   +50%';
    accent = red;
  } else if (i === 1) {
    small = u < 1.8 ? 'STARTING BALANCE' : 'AFTER A 50% LOSS';
    title = '$' + Math.round(100 - 50 * ease(1.8, 2.49, u));
    accent = u < 1.8 ? ink : red;
  } else if (i === 2) {
    title = '$50';
    small = 'YOUR NEW STARTING POINT';
    accent = green;
  } else if (i === 3) {
    title = u < 2.25 ? '½ × $50' : '+$25';
    small = 'A 50% GAIN';
    accent = green;
  } else if (i === 5) {
    title = u < 1.28 ? '$50' : '$50 → $100';
    small = 'TO BREAK EVEN';
    accent = green;
  } else {
    title = '+100%';
    small = 'THE GAIN YOU NEED';
    accent = green;
  }
  label(small, 513, 409, 34, ink, 'Mono', 838, 'center', 0.085);
  if (i === 0 && u >= 2.26) {
    label('−50%', 303, 548, 142, red);
    label('+50%', 734, 548, 142, green);
  } else label(title, 517, 548, title.length > 7 ? 145 : 192, accent);
  const hero = i === 0;
  const magnify = i === 2 ? ease(0, 0.44, p) : 0;
  pile.scale.setScalar((hero ? 1.06 : 1.15) + magnify * 0.12);
  pile.position.set(-0.06, 0, 0);
  pile.rotation.y = 0.09 * Math.sin(t * 1.3);
  coins.forEach((coin, j) => {
    let drop = 0;
    if (hero) drop = j === 3 ? rise : j === 2 ? rise - second : 0;
    if (i === 1)
      drop =
        1 -
        ease(0.04 + j * 0.12, 0.48 + j * 0.12, u) +
        (j > 1 ? ease(1.7 + 0.11 * j, 2.14 + 0.11 * j, u) : 0);
    if (i === 2) drop = j > 1 ? 1 : 0;
    if (i === 3) drop = j === 3 ? 1 : j === 2 ? 1 - ease(2.14, 2.66, u) : 0;
    if (i === 5) drop = j > 1 ? 1 - ease(1.78 + 0.17 * j, 2.28 + 0.17 * j, u) : 0;
    const x = hero ? -0.08 : 0;
    // Fan the remaining two tokens apart to show the new calculation base.
    const split = i === 2 ? ease(0.23, 0.77, p) : i === 3 ? 1 - ease(0.17, 0.48, p) : 0;
    const peel = (j === 1 ? 1 : -1) * split * 0.755;
    const reduced = 1 - split * 0.36;
    coin.scale.setScalar(reduced);
    coin.position.set(x + peel + drop * (j % 2 ? 4 : -4), j * 0.285 * (1 - split) - 0.36 * drop, 0);
    coin.rotation.set(0.065 + drop * 0.5, Math.PI / 2 + 0.12 * Math.sin(t + j) + drop * 2, drop * 0.45);
    coin.visible = drop < 0.975;
  });
  if (i === 2 && p < 0.45) {
    const lineY = 1004 + 20 * Math.sin(t * 3.8);
    line(
      [
        [171, lineY + 62],
        [99, lineY],
        [171, lineY - 62],
      ],
      green,
      13,
    );
    line(
      [
        [854, lineY + 62],
        [926, lineY],
        [854, lineY - 62],
      ],
      green,
      13,
    );
  }
  if (i === 6) {
    const k = ease(0.1, 0.48, p);
    c.save();
    c.translate(521, 898);
    c.rotate(-0.105);
    c.globalAlpha = k;
    c.fillStyle = green;
    c.fillRect(-307, -64, 614, 128);
    label('EVEN AGAIN', 0, 3, 76, '#fff8dc', 'Wide');
    c.restore();
  }
}
