// Turns an HDR photo of a location into real lights. The brightest region becomes
// the key light; every render sample also takes one direction from the rest of the
// photo, so windows, lamps and open sky all cast their own soft shadows.
import * as THREE from 'three';

const GW = 256, GH = 128;
const lum = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

const radicalInverse = (i, base) => {
  let f = 1, r = 0;
  for (let n = i; n > 0; n = Math.floor(n / base)) { f /= base; r += f * (n % base); }
  return r;
};

// Matches three's equirectangular lookup: u = atan(z, x) / 2pi + 0.5.
export function skyDirection(u, v, out = new THREE.Vector3()) {
  const phi = (u - 0.5) * Math.PI * 2, y = Math.sin((0.5 - v) * Math.PI), c = Math.cos((0.5 - v) * Math.PI);
  return out.set(Math.cos(phi) * c, y, Math.sin(phi) * c);
}

function shrink({ data, width, height, channels, half }) {
  const grid = new Float32Array(GW * GH * 3);
  const read = half ? (i) => THREE.DataUtils.fromHalfFloat(data[i]) : (i) => data[i];
  const sx = width / GW, sy = height / GH;
  for (let y = 0; y < GH; y++) for (let x = 0; x < GW; x++) {
    let r = 0, g = 0, b = 0, n = 0;
    for (let yy = Math.floor(y * sy); yy < (y + 1) * sy; yy++) for (let xx = Math.floor(x * sx); xx < (x + 1) * sx; xx++) {
      const i = (yy * width + xx) * channels;
      r += read(i); g += read(i + 1); b += read(i + 2); n++;
    }
    const o = (y * GW + x) * 3;
    grid[o] = r / n; grid[o + 1] = g / n; grid[o + 2] = b / n;
  }
  return grid;
}

export class LightProbe {
  constructor(texture) {
    const { image, type } = texture;
    this.grid = shrink({ ...image, channels: 4, half: type === THREE.HalfFloatType });
    const { grid } = this;
    const area = (y) => Math.cos((0.5 - (y + 0.5) / GH) * Math.PI) * (Math.PI / GH) * (2 * Math.PI / GW);
    let best = -1, bx = 0, by = 0;
    for (let y = 0; y < GH / 2; y++) for (let x = 0; x < GW; x++) {
      const o = (y * GW + x) * 3, l = lum(grid[o], grid[o + 1], grid[o + 2]);
      if (l > best) { best = l; bx = x; by = y; }
    }
    const peak = skyDirection((bx + 0.5) / GW, (by + 0.5) / GH);
    const mean = new THREE.Vector3(), dir = new THREE.Vector3();
    let energy = 0;
    this.key = { color: [0, 0, 0], direction: peak.clone(), spread: 0.02 };
    const inKey = new Uint8Array(GW * GH);
    for (let y = 0; y < GH / 2; y++) for (let x = 0; x < GW; x++) {
      const o = (y * GW + x) * 3, l = lum(grid[o], grid[o + 1], grid[o + 2]);
      skyDirection((x + 0.5) / GW, (y + 0.5) / GH, dir);
      if (l > best * 0.12 && dir.dot(peak) > 0.95) {
        const w = area(y);
        inKey[y * GW + x] = 1;
        this.key.color[0] += grid[o] * w; this.key.color[1] += grid[o + 1] * w; this.key.color[2] += grid[o + 2] * w;
        mean.addScaledVector(dir, l * w); energy += l * w;
      }
    }
    mean.normalize();
    this.key.direction.copy(mean);
    let spread = 0;
    for (let y = 0; y < GH / 2; y++) for (let x = 0; x < GW; x++) if (inKey[y * GW + x]) {
      const o = (y * GW + x) * 3;
      skyDirection((x + 0.5) / GW, (y + 0.5) / GH, dir);
      spread += Math.acos(Math.min(1, dir.dot(mean))) ** 2 * lum(grid[o], grid[o + 1], grid[o + 2]) * area(y);
    }
    this.key.spread = Math.min(0.3, Math.max(0.012, Math.sqrt(spread / Math.max(1e-6, energy)) * 0.9));

    // Cumulative table over the rest of the upper half of the photo.
    this.table = new Float32Array(GW * GH);
    this.total = 0;
    this.up = [0, 0, 0];
    this.down = [0, 0, 0];
    for (let y = 0; y < GH; y++) for (let x = 0; x < GW; x++) {
      const i = y * GW + x, o = i * 3, w = area(y), sin = Math.sin((0.5 - (y + 0.5) / GH) * Math.PI);
      const part = sin > 0 ? this.up : this.down;
      for (let c = 0; c < 3; c++) part[c] += grid[o + c] * w * Math.abs(sin);
      if (sin > 0.06 && !inKey[i]) this.total += lum(grid[o], grid[o + 1], grid[o + 2]) * w;
      this.table[i] = this.total;
    }
    this.cache = new Map();
  }

  sky(i, n) {
    if (!this.cache.has(n)) {
      const list = [];
      for (let k = 0; k < n; k++) {
        const goal = ((k + 0.5) / n) * this.total;
        let lo = 0, hi = GW * GH - 1;
        while (lo < hi) { const m = (lo + hi) >> 1; if (this.table[m] < goal) lo = m + 1; else hi = m; }
        // Rows are ordered, so equal steps already spread vertically; shuffle within the row by re-drawing the column.
        const y = Math.floor(lo / GW);
        const start = y ? this.table[y * GW - 1] : 0, end = this.table[(y + 1) * GW - 1];
        const inRow = start + radicalInverse(k + 1, 2) * (end - start);
        lo = y * GW; hi = (y + 1) * GW - 1;
        while (lo < hi) { const m = (lo + hi) >> 1; if (this.table[m] < inRow) lo = m + 1; else hi = m; }
        const o = lo * 3, { grid } = this;
        const l = Math.max(1e-6, lum(grid[o], grid[o + 1], grid[o + 2]));
        // Pull the tint halfway to grey: one saturated pixel should not colour a whole sample.
        const tint = [0, 1, 2].map((c) => (grid[o + c] / l * 0.75 + 0.25) * this.total);
        list.push({ direction: skyDirection(((lo % GW) + 0.5) / GW, (y + 0.5) / GH), color: tint });
      }
      this.cache.set(n, list);
    }
    return this.cache.get(n)[i];
  }
}

// How much brighter the photo looks on screen than its raw HDR values.
export function photoGain(photo, probe) {
  const c = document.createElement('canvas');
  c.width = GW; c.height = GH;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(photo, 0, 0, GW, GH);
  const px = ctx.getImageData(0, 0, GW, GH).data;
  const ratios = [];
  const lin = (v) => (v / 255) ** 2.2;
  for (let i = 0; i < GW * GH; i++) {
    const a = lum(lin(px[i * 4]), lin(px[i * 4 + 1]), lin(px[i * 4 + 2]));
    const b = lum(probe.grid[i * 3], probe.grid[i * 3 + 1], probe.grid[i * 3 + 2]);
    if (a > 0.03 && a < 0.5 && b > 1e-4) ratios.push(a / b);
  }
  ratios.sort((a, b) => a - b);
  return ratios.length ? ratios[ratios.length >> 1] : 1;
}
