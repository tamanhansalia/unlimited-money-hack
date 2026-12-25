// General portrait scene. The geometry comes from the actual storyboard data.
// Only supplied values are used to draw a chart.
import {
  ctx as c,
  bg,
  view,
  ease,
  lerp,
  label,
  line,
  disk,
  glow,
  gradient,
} from './stage.js';
const { style, scenes } = spec,
  s = scenes[0],
  d = s.data || {};
const dark = !['editorial-reel', 'vox-collage'].includes(style);
const paper = style === 'vox-collage',
  bold = style === 'zach-3d';
const ink = dark ? '#fafbff' : '#142421';
const accent = bold ? '#ffe146' : dark ? '#71e3ff' : paper ? '#ad2b18' : '#056951';
// Feed each diagram with the script's own labels. Keep the current subject
// visible through the transition to the next shot.
function explain(p) {
  const { beats = [], beat = 0 } = spec;
  const parts = d.parts?.filter(Boolean) || [];
  const result = d.metric || d.takeaway || s.subtext;
  if (parts.length >= 2) {
    const gap = 448 / (parts.length - 1);
    for (let j = 0; j < parts.length; j++) {
      const y = 686 + j * gap;
      const a = ease(0, 0.84, p) * (parts.length - 1) - j + 1;
      const k = Math.max(0, Math.min(1, a));
      if (j) {
        line([[164, y-gap], [164,y]], ink + '36', 4);
        line([[164, y-gap], [164, y-gap + k * gap]], accent, 7);
      }
      disk(c,164,y,19 + 9 * Math.sin(Math.PI*k),k > 0.94 ? accent : ink);
      label(parts[j], 218, y, 62, k > 0.94 ? accent : ink, 'Tight', 692, 'left');
    }
    return;
  }
  const y = 909, start = Math.max(0, Math.min(beat - 1, beats.length - 3));
  const rows = beats.slice(start, start + 3);
  if (result && result !== s.headline) {
    const size = d.metric ? 148 : 76;
    title(result,y,size,'Tight',accent);
    line([[115,1147],[115 + 798 * ease(0,0.78,p),1147]],accent,7);
    return;
  }
  for (let j = 0; j < rows.length; j++) {
    const py = y + (j - 1) * 166, active = start+j === beat;
    c.save();
    c.globalAlpha = active ? 1 : 0.5;
    if (active) {
      c.fillStyle = accent;
      c.fillRect(86,py-64,860 * ease(0,0.23,p),126);
    }
    const color = active && p > 0.12 ? (dark ? '#101626' : '#fff') : ink;
    label(String(start+j+1).padStart(2,'0'),162,py,37,color,'Mono');
    label(rows[j],234,py,active ? 60 : 47,color,'Tight',675,'left');
    c.restore();
  }
}
const rows = d.bars || d.points,
  items = d.steps || d.events;

function title(text, center, size, face = 'Tight', color = ink) {
  const words = String(text).trim().split(/\s+/);
  const lines = [''];
  c.font = size + 'px ' + face;
  for (const w of words) {
    const line = (lines.at(-1) + ' ' + w).trim();
    if (lines.at(-1) && c.measureText(line).width > 848 && lines.length < 3) lines.push(w);
    else lines[lines.length - 1] = line;
  }
  lines.forEach((str, j) =>
    label(str, 514, center + (j - (lines.length - 1) / 2) * size * 1.01, size, color, face, 845),
  );
}
function formatted(row) {
  const unit = d.unit || '';
  const raw = String(row.display || row.value);
  if (!unit || raw.includes(unit) || (row.display && Number(raw) !== Number(row.value))) return raw;
  return ['€', '£', '$', '₹'].includes(unit) ? unit + raw : raw + unit;
}
function chart(p) {
  const low = Math.min(0, ...rows.map((x) => x.value)),
    high = Math.max(0, ...rows.map((x) => x.value));
  const y = (v) => 1080 - ((v - low) / (high - low || 1)) * 350;
  const cell = 834 / rows.length,
    zero = y(0),
    x = (j) => 100 + cell * (j + 0.5);
  line(
    [
      [96, zero],
      [930, zero],
    ],
    ink,
    3,
  );
  rows.forEach((row, j) => {
    const progress = ease(0.06 + (0.45 * j) / rows.length, 0.37 + (0.45 * j) / rows.length, p);
    const tip = y(row.value),
      col = row.highlight ? accent : ink;
    if (d.bars) {
      c.fillStyle = col;
      c.fillRect(x(j) - 0.29 * cell, zero, 0.58 * cell, (tip - zero) * progress);
    } else {
      if (j)
        line(
          [
            [x(j - 1), y(rows[j - 1].value)],
            [lerp(x(j - 1), x(j), progress), lerp(y(rows[j - 1].value), tip, progress)],
          ],
          accent,
          10,
        );
      disk(c, x(j), tip, progress * 15, accent);
    }
    label(row.label, x(j), 1196, 36, ink, 'Tight', cell * 0.94);
    c.save();
    c.globalAlpha = progress;
    label(formatted(row), x(j), tip + (row.value < 0 ? 45 : -48), 46, accent, 'Tight', cell * 0.93);
    c.restore();
  });
}
export function frame(t, i, p, u, s) {
  bg.fillStyle = dark
    ? gradient(bg, 0, 1920, [bold ? '#16407b' : '#070a18', '#121833', '#050711'])
    : paper
      ? '#f6edd5'
      : '#f1eee3';
  bg.fillRect(0, 0, 1080, 1920);
  glow(bg, 520, 920, 720, dark ? '#2083eb55' : '#ffc99665');
  const k = ease(0, 0.22, p);
  c.translate(0, 24 * (1 - k));
  if (paper) {
    bg.save();
    bg.translate(510, 480);
    bg.rotate(-0.04);
    bg.fillStyle = '#ffdc36';
    bg.fillRect(-420, -22, 848 * ease(0, 0.32, p), 80);
    bg.restore();
  }
  title(s.headline || '', 490, 83, bold ? 'Wide' : paper ? 'Book' : 'Tight');
  view(0.3, 2.3, 11);
  if (rows) {
    chart(p);
    if (d.source) label(d.source, 515, 1264, 29, ink, 'Mono', 830);
    return;
  }
  if (items) {
    const step = 496 / (items.length - 1 || 1);
    items.forEach((item, j) => {
      const y = 680 + step * j,
        lit = j <= p * items.length;
      if (j)
        line(
          [
            [133, y - step],
            [133, y],
          ],
          accent,
          6,
        );
      disk(c, 133, y, lit ? 19 : 8, lit ? accent : ink);
      label(
        [item.date, item.title].filter(Boolean).join('  '),
        192,
        y - 15,
        54,
        lit ? accent : ink,
        'Tight',
        720,
        'left',
      );
      if (item.detail) label(item.detail, 192, y + 40, 33, ink, 'Tight', 725, 'left');
    });
    return;
  }
  if (d.value) {
    label(formatted(d), 515, 893, 192 + 32 * k, accent);
    title(d.label || s.subtext || '', 1140, 52);
    return;
  }
  if (d.left) {
    [d.left, d.right].forEach((item, j) => {
      const y = 770 + 290 * j;
      label(item.title, 515, y, 86, j ? accent : ink);
      const points = item.points || [];
      const point = Math.min(points.length - 1, Math.floor(p * points.length));
      label(points[point] || '', 515, y + 88, 43, ink);
    });
    return;
  }
  if (d.lines) {
    if (d.filename) label(d.filename, 109, 625, 31, accent, 'Mono', 804, 'left', 0);
    d.lines.forEach((str, j) =>
      label(str, 109, 705 + j * 91, 37, j === d.highlightLine ? accent : ink, 'Mono', 804, 'left', 0),
    );
    return;
  }
  if (d.quote) {
    title(d.quote, 909, 69, 'Book');
    label(d.attribution || '', 515, 1196, 34, accent, 'Mono');
    return;
  }
  explain(p);
}
