#!/usr/bin/env node
// Universal 4-worker parallel Chrome GPU renderer for claude-animation-skills & HyperFrames templates.
// Auto-detects:
//   - stick-figure engine (window.renderFrame)
//   - GSAP HyperFrames timelines (window.__timelines.main.seek(t))
//   - WebGL/GLSL hf-seek skills (vox, breakdown, map-route, anthropic)
//
// Usage:
//   node render_skill_reel.mjs stills <workDir> <t1,t2,...> <outDir> [w=1080] [h=1920]
//   node render_skill_reel.mjs cover  <workDir> <t> <out.png> <title>   study stages: one moment with the title instead of headline and captions
//   node render_skill_reel.mjs audit  <workDir> <outDir>          study stages: measures text and motion, writes contact sheets
//   node render_skill_reel.mjs video  <workDir> <durationSec> <fps> <outMp4> [workers=4] [w=1080] [h=1920]
import { createRequire } from 'node:module';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';

const kitNM = path.join(os.homedir(), '.agents/external/claude-animation-skills/kit/node_modules');
const require = createRequire(path.join(kitNM, 'playwright/package.json'));
const { chromium } = require(path.join(kitNM, 'playwright'));

const [mode, workDirRaw, a3, a4, a5, a6, a7, a8, a9] = process.argv.slice(2);
const ROOT = path.resolve(workDirRaw);
const W = Number((mode === 'stills' ? a5 : mode === 'video' ? a7 : 0) || 1080);
const H = Number((mode === 'stills' ? a6 : mode === 'video' ? a8 : 0) || 1920);
const ANIM_DUR = mode === 'video' && a9 ? Number(a9) : 0;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.bin': 'application/octet-stream',
  '.wasm': 'application/wasm',
};

const server = http.createServer((req, res) => {
  const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
  const filePath = path.resolve(ROOT, '.' + path.posix.normalize('/' + urlPath));
  if (filePath !== ROOT && !filePath.startsWith(ROOT + path.sep)) { res.writeHead(403); res.end(); return; }
  fs.readFile(filePath, (err, data) => {
    if (err) { res.writeHead(404); res.end('Not found'); return; }
    res.writeHead(200, { 'content-type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream' });
    res.end(data);
  });
}).listen(0, '127.0.0.1');

if (!server.listening) {
  await new Promise((ok, fail) => { server.once('listening', ok); server.once('error', fail); });
}
const port = server.address().port;
const baseUrl = `http://127.0.0.1:${port}/index.html?render=1`;

const GL = process.env.GL === 'swiftshader'
  ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']
  : ['--enable-gpu', '--ignore-gpu-blocklist'];
const BR = process.env.ANIM_BROWSER || 'chrome';
const launchOpts = {
  ...(BR === 'bundled' ? {} : { channel: BR }),
  args: [...GL, '--disable-dev-shm-usage', '--autoplay-policy=no-user-gesture-required'],
};

function runCmd(cmd, args) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let err = '';
    p.stderr.on('data', d => { err += d.toString(); });
    p.on('close', code => code === 0 ? resolve() : reject(new Error(`${cmd} exited ${code}: ${err.slice(-500)}`)));
  });
}

async function openReadyPage(browser, url = baseUrl, before) {
  const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
  if (before) await page.addInitScript(before);
  let pageError;
  page.on('pageerror', error => { pageError ??= error; });
  const assertReady = () => { if (pageError) throw pageError; };
  await page.goto(url, { waitUntil: 'networkidle' });
  await page.evaluate(async () => {
    await document.fonts.ready;
    if (window.ready) await window.ready;
    if (window.__hf && window.__hf.buildReady) {
      await Promise.all(Object.values(window.__hf.buildReady));
    }
  });
  assertReady();
  await page.waitForFunction(() => window.__built !== false, undefined, { timeout: 30000 });
  assertReady();
  return { page, assertReady };
}

async function seekTo(page, t, frameIndex) {
  await page.evaluate(({ t, frameIndex }) => {
    if (typeof window.renderFrame === 'function') {
      window.renderFrame(frameIndex);
    } else if (typeof window.renderAt === 'function') {
      window.renderAt(t);
    } else if (typeof window.seek === 'function') {
      window.seek(t);
    } else if (window.__timelines && window.__timelines.main) {
      window.__timelines.main.seek(t, false);
      window.dispatchEvent(new CustomEvent('hf-seek', { detail: { time: t } }));
    } else {
      window.dispatchEvent(new CustomEvent('hf-seek', { detail: { time: t } }));
    }
  }, { t, frameIndex });
}

async function withPage(fn, before) {
  const browser = await chromium.launch(launchOpts);
  try {
    const { page, assertReady } = await openReadyPage(browser, baseUrl, before);
    const result = await fn(page);
    assertReady();
    return result;
  } finally {
    await browser.close();
  }
}

// ---- audit -------------------------------------------------------------------------------
// Runs in the page before the stage: notes every piece of text drawn straight onto the picture.
function noteTexts() {
  const draw = CanvasRenderingContext2D.prototype.fillText;
  window.__texts = null;
  CanvasRenderingContext2D.prototype.fillText = function (str, x, y, max) {
    if (window.__texts && !window.__captioning && (this.canvas.id === 'front' || this.canvas.id === 'back') && String(str).trim()) {
      const box = this.measureText(str), m = this.getTransform(), squeeze = max ? Math.min(1, max / Math.max(1, box.width)) : 1;
      const at = (px, py) => [m.a * px + m.c * py + m.e, m.b * px + m.d * py + m.f];
      const corners = [[-box.actualBoundingBoxLeft, -box.actualBoundingBoxAscent], [box.actualBoundingBoxRight, -box.actualBoundingBoxAscent], [-box.actualBoundingBoxLeft, box.actualBoundingBoxDescent], [box.actualBoundingBoxRight, box.actualBoundingBoxDescent]].map(([a, b]) => at(x + a * squeeze, y + b));
      const color = String(this.fillStyle), alpha = this.globalAlpha * (color.startsWith('rgba') ? parseFloat(color.split(',')[3]) : 1);
      window.__texts.push({
        text: String(str), size: parseFloat(/([\d.]+)px/.exec(this.font)?.[1] || 0) * Math.hypot(m.c, m.d), alpha, squeeze,
        x0: Math.min(...corners.map((c) => c[0])), x1: Math.max(...corners.map((c) => c[0])), y0: Math.min(...corners.map((c) => c[1])), y1: Math.max(...corners.map((c) => c[1])),
      });
    }
    return max === undefined ? draw.call(this, str, x, y) : draw.call(this, str, x, y, max);
  };
}

// Runs in the page: walks through the whole study five times a second.
function walk({ step }) {
  const shots = window.spec.scenes, end = shots.at(-1).startSec + shots.at(-1).durationSec;
  const layers = ['back', 'world', 'front'].map((id) => document.getElementById(id));
  const small = document.createElement('canvas');
  [small.width, small.height] = [90, 64];
  const g = small.getContext('2d', { willReadFrequently: true });
  g.imageSmoothingQuality = 'high';
  const samples = [];
  let before = null;
  for (let t = 0.05; t < end - 0.05; t += step) {
    window.__texts = [];
    window.renderAt(t);
    const texts = window.__texts.filter((x) => x.alpha > 0.3 && x.size > 2);
    window.__texts = null;
    // The hero area only: captions and headline change anyway.
    for (const layer of layers) g.drawImage(layer, 60, 530, 960, 730, 0, 0, 90, 64);
    const now = g.getImageData(0, 0, 90, 64).data;
    let moved = 0, lumaSum = 0, darkCount = 0;
    const nPx = 90 * 64;
    const lumas = new Float32Array(nPx);
    for (let i = 0, px = 0; i < now.length; i += 4, px++) {
      const lum = 0.2126 * now[i] + 0.7152 * now[i + 1] + 0.0722 * now[i + 2];
      lumas[px] = lum;
      lumaSum += lum;
      if (lum < 9) darkCount++;
      if (before && Math.abs(now[i] - before[i]) + Math.abs(now[i + 1] - before[i + 1]) + Math.abs(now[i + 2] - before[i + 2]) > 18) moved++;
    }
    const avgLuma = lumaSum / nPx;
    let varSum = 0;
    for (let px = 0; px < nPx; px++) varSum += (lumas[px] - avgLuma) ** 2;
    const spread = Math.sqrt(varSum / nPx);
    before = now;
    samples.push({ t: +t.toFixed(2), beat: Math.max(0, shots.findLastIndex((s) => s.startSec <= t)), moved: moved / nPx, avgLuma: +avgLuma.toFixed(1), darkPct: +(darkCount / nPx).toFixed(3), spread: +spread.toFixed(1), texts });
  }
  return { samples, end, film: window.film || {}, beats: shots.map((s) => ({ start: s.startSec, length: s.durationSec, headline: s.headline })) };
}

// Runs in the page: several moments side by side, each with its beat and second on top.
function sheet({ times, columns, width }) {
  const shots = window.spec.scenes, height = Math.round((width * 1920) / 1080), rows = Math.ceil(times.length / columns), bar = 34, gap = 8;
  const c = document.createElement('canvas');
  [c.width, c.height] = [columns * (width + gap) + gap, rows * (height + bar + gap) + gap];
  const g = c.getContext('2d');
  g.imageSmoothingQuality = 'high';
  g.fillStyle = '#2a2a2a';
  g.fillRect(0, 0, c.width, c.height);
  times.forEach((t, n) => {
    window.renderAt(t);
    const x = gap + (n % columns) * (width + gap), y = gap + Math.floor(n / columns) * (height + bar + gap);
    g.fillStyle = '#ffffff';
    g.font = '24px Tight';
    g.fillText(`Beat ${Math.max(0, shots.findLastIndex((s) => s.startSec <= t)) + 1}   ${t.toFixed(1)} s`, x + 4, y + 25);
    g.fillStyle = '#000';
    g.fillRect(x, y + bar, width, height);
    for (const id of ['back', 'world', 'front']) g.drawImage(document.getElementById(id), x, y + bar, width, height);
  });
  return c.toDataURL('image/jpeg', 0.9);
}

const savePicture = (file, url) => fs.writeFileSync(file, Buffer.from(url.slice(url.indexOf(',') + 1), 'base64'));

/** What a viewer on a phone could not read, or would find frozen. Times are seconds, beats count from 1. */
function judge({ samples, beats }) {
  const found = new Map(), add = (key, beat, t, text) => { const f = found.get(key) || { beat, from: t, to: t, text }; f.to = t; found.set(key, f); };
  // A label that pops in is small for a moment; what counts is the size it reaches in its beat.
  const largest = new Map(), id = (beat, text) => `${beat} ${text}`;
  for (const { beat, texts } of samples) for (const a of texts) largest.set(id(beat, a.text), Math.max(a.size, largest.get(id(beat, a.text)) || 0));
  for (const { t, beat, texts, avgLuma, darkPct, spread } of samples) {
    const n = beat + 1;
    if (avgLuma !== undefined && avgLuma < 8 && darkPct > 0.96) add(`black ${n}`, n, t, `the hero area is almost completely black (brightness ${avgLuma}/255). Check lights, camera and visibility.`);
    if (spread !== undefined && spread < 3.5 && avgLuma >= 8) add(`blank ${n}`, n, t, `the hero area looks empty and flat (contrast ${spread}). Make sure the object stands out clearly from the backdrop.`);
    let words = 0;
    for (const a of texts) {
      const name = `"${a.text}"`, letters = /\p{L}{2,}/u.test(a.text);
      if (letters && a.y0 > 515) words += a.text.split(/\s+/).length;
      if (largest.get(id(beat, a.text)) < 33.5) {
        const key = `small ${n}`;
        add(key, n, t, '');
        const f = found.get(key);
        (f.names ??= new Map()).set(a.text, Math.round(a.size));
        const names = [...f.names];
        f.text = `${names.slice(0, 6).map(([text, size]) => `"${text}" (${size} px)`).join(', ')}${names.length > 6 ? ` and ${names.length - 6} more labels` : ''}: too small to read on a phone. Draw at least 40 px, or leave it out and show it.`;
      }
      if (a.squeeze < 0.86) add(`squeezed ${n} ${a.text}`, n, t, `${name} is squeezed to ${Math.round(a.squeeze * 100)}% of its width. Shorten it or use fit().`);
      if (a.x0 < 50 || a.x1 > 1010) add(`side ${n} ${a.text}`, n, t, `${name} runs from x ${Math.round(a.x0)} to ${Math.round(a.x1)}; keep words between 75 and 980.`);
      if (a.y0 < 210) add(`top ${n} ${a.text}`, n, t, `${name} sits under the top app bar (y ${Math.round(a.y0)}); stay below 225.`);
      if (a.y1 > 1285 && a.y0 < 1430) add(`caption ${n} ${a.text}`, n, t, `${name} sits in the caption band (y ${Math.round(a.y0)} to ${Math.round(a.y1)}); stay above 1265.`);
      else if (a.y0 >= 1430) add(`low ${n} ${a.text}`, n, t, `${name} is at y ${Math.round(a.y0)}, where the app covers the picture; stay above 1265.`);
    }
    if (words > 10) add(`words ${n}`, n, t, `${words} words stand in the picture besides the headline and captions. Nobody reads that while listening; keep 4 at most, and show the rest.`);
    for (let i = 0; i < texts.length; i++) for (let j = i + 1; j < texts.length; j++) {
      const [a, b] = [texts[i], texts[j]];
      if (a.text === b.text || a.alpha < 0.55 || b.alpha < 0.55) continue;
      const w = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0), h = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
      if (w > 4 && h > 4 && w * h > 0.18 * Math.min((a.x1 - a.x0) * (a.y1 - a.y0), (b.x1 - b.x0) * (b.y1 - b.y0))) add(`overlap ${n} ${a.text}|${b.text}`, n, t, `"${a.text}" and "${b.text}" are drawn over each other.`);
    }
  }
  const problems = [...found.values()].filter((f) => f.to - f.from >= 0.15).sort((a, b) => a.from - b.from).map((f) => `Beat ${f.beat}, ${f.from.toFixed(1)}-${f.to.toFixed(1)} s: ${f.text}`);
  let since = 0;
  const still = (from, to) => { if (to - from >= 1.9) problems.push(`Beat ${samples.find((s) => s.t >= from).beat + 1}, ${from.toFixed(1)}-${to.toFixed(1)} s: nothing visible moves for ${(to - from).toFixed(1)} seconds. Let the change on this line take longer, or keep the object alive.`); };
  samples.forEach((s, i) => { if (i && s.moved > 0.004) { still(since, samples[i - 1].t); since = s.t; } });
  still(since, samples.at(-1).t);
  const motion = beats.map((_, n) => { const own = samples.filter((s) => s.beat === n); return +(own.reduce((a, s) => a + s.moved, 0) / Math.max(1, own.length)).toFixed(3); });
  return { problems, motion };
}

if (mode === 'audit') {
  const outDir = path.resolve(a3);
  fs.mkdirSync(outDir, { recursive: true });
  const report = await withPage(async (page) => {
    const seen = await page.evaluate(walk, { step: 0.2 });
    const times = seen.beats.flatMap((b) => [0.12, 0.55, 0.9].map((k) => +(b.start + b.length * k).toFixed(2)));
    const sheets = [];
    for (let i = 0; i < times.length; i += 8) {
      const file = path.join(outDir, `sheet_${sheets.length + 1}.jpg`);
      savePicture(file, await page.evaluate(sheet, { times: times.slice(i, i + 8), columns: 4, width: 380 }));
      sheets.push(file);
    }
    return { ...judge(seen), seconds: +seen.end.toFixed(2), sounds: seen.film.sounds || [], ambience: seen.film.ambience || [], beats: seen.beats.map((b) => [b.start, b.length]), cover: seen.film.cover, sheets };
  }, noteTexts);
  console.log(JSON.stringify(report));
  server.close();
  process.exit(0);
} else if (mode === 'look') {
  // look <workDir> <t1,t2,...> <out.jpg>: a few moments large, side by side
  const times = a3.split(',').map(Number).filter(Number.isFinite).slice(0, 8);
  await withPage(async (page) => savePicture(path.resolve(a4), await page.evaluate(sheet, { times, columns: Math.min(4, times.length), width: times.length > 4 ? 380 : times.length > 2 ? 500 : 760 })));
  console.log(path.resolve(a4));
  server.close();
  process.exit(0);
}

if (mode === 'storyboard') {
  // Use a fresh page per shot but launch Chrome just once for the entire board.
  const browser = await chromium.launch(launchOpts);
  try {
    for (const [index, time] of a3.split(',').map(Number).entries()) {
      const url = new URL('/shot-' + index + '/index.html?render=1', baseUrl);
      const { page, assertReady } = await openReadyPage(browser, url.href);
      await seekTo(page, time, Math.round(time * 30));
      await page.screenshot({ path: path.join(ROOT, index + '.png'), type: 'png' });
      assertReady();
      await page.context().close();
    }
  } finally {
    await browser.close();
    server.close();
  }
} else if (mode === 'cover') {
  await withPage(async page => {
    await page.evaluate(title => { window.__cover = title; }, a5 || '');
    await seekTo(page, Number(a3), Math.round(Number(a3) * 30));
    await page.screenshot({ path: path.resolve(a4), clip: { x: 0, y: 0, width: W, height: H }, type: 'png' });
  });
  server.close();
  process.exit(0);
} else if (mode === 'stills') {
  const times = a3.split(',').map(Number);
  const outDir = path.resolve(a4);
  fs.mkdirSync(outDir, { recursive: true });
  await withPage(async page => {
    for (const t of times) {
      const t0 = Date.now();
      await seekTo(page, t, Math.round(t * 30));
      const out = path.join(outDir, `t_${t.toFixed(2)}.png`);
      await page.screenshot({ path: out, clip: { x: 0, y: 0, width: W, height: H }, type: 'png' });
      console.log(`still t=${t.toFixed(2)}s -> ${out} (${Date.now() - t0}ms)`);
    }
  });
  server.close();
  process.exit(0);
} else if (mode === 'video') {
  const dur = Number(a3 || 4.0);
  const fps = Number(a4 || 30);
  const outMp4 = path.resolve(a5);
  const workers = Math.max(1, Math.min(8, Number(a6 || 4)));
  fs.mkdirSync(path.dirname(outMp4), { recursive: true });

  const totalFrames = Math.max(1, Math.round(dur * fps));
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), '2px-skill-'));
  const chunkSize = Math.ceil(totalFrames / workers);
  const T0 = Date.now();

  // Launch ONE shared Chromium browser across workers instead of spawning separate browser processes per worker.
  const sharedBrowser = await chromium.launch(launchOpts);

  async function renderWorker(wi) {
    const f0 = wi * chunkSize;
    const f1 = Math.min(totalFrames, f0 + chunkSize);
    if (f0 >= f1) return null;
    const partMp4 = path.join(tmpDir, `part_${wi}.mp4`);
    const { page, assertReady } = await openReadyPage(sharedBrowser, baseUrl);
    try {
      const ff = spawn('ffmpeg', [
        '-y', '-v', 'error',
        '-f', 'image2pipe', '-framerate', String(fps), '-c:v', 'mjpeg', '-i', '-',
        '-c:v', 'libx264', '-preset', 'fast', '-crf', '16', '-pix_fmt', 'yuv420p',
        partMp4,
      ], { stdio: ['pipe', 'ignore', 'inherit'] });
      const done = new Promise((resolve, reject) => {
        ff.once('error', reject);
        ff.once('close', code => resolve(code));
      });
      // Always close the pipe and reap the encoder, including on failed seeks.
      try {
        for (let f = f0; f < f1; f++) {
          const tSeek = ANIM_DUR > 0 ? (f / Math.max(1, totalFrames - 1)) * ANIM_DUR : (f / fps);
          await seekTo(page, tSeek, f);
          const buf = await page.screenshot({ clip: { x: 0, y: 0, width: W, height: H }, type: 'jpeg', quality: 94 });
          await new Promise((resolve, reject) => {
            ff.stdin.write(buf, err => err ? reject(err) : resolve());
          });
        }
      } finally {
        ff.stdin.end();
        const code = await done;
        if (code !== 0) throw new Error(`ffmpeg exit ${code}`);
      }
      assertReady();
    } finally {
      await page.close().catch(() => {});
    }
    return partMp4;
  }

  try {
    const results = await Promise.allSettled(Array.from({ length: workers }, (_, i) => renderWorker(i)));
    const failure = results.find(result => result.status === 'rejected');
    if (failure) throw failure.reason;
    const parts = results.map(result => result.value).filter(Boolean);
    const concatTxt = path.join(tmpDir, 'concat.txt');
    fs.writeFileSync(concatTxt, parts.map(p => `file '${p.replace(/'/g, "'\\''")}'`).join('\n') + '\n');
    await runCmd('ffmpeg', ['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', concatTxt, '-c', 'copy', outMp4]);
  } finally {
    await sharedBrowser.close().catch(() => {});
    fs.rmSync(tmpDir, { recursive: true, force: true });
    server.close();
  }
  console.log(`SKILL SHOT DONE: ${path.basename(outMp4)} (${dur.toFixed(2)}s, ${totalFrames}f) in ${((Date.now() - T0) / 1000).toFixed(1)}s`);
  process.exit(0);
} else {
  console.error('Unknown mode:', mode);
  process.exit(1);
}
