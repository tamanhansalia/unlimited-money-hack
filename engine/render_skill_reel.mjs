#!/usr/bin/env node
// Universal 4-worker parallel Chrome GPU renderer for claude-animation-skills & HyperFrames templates.
// Auto-detects:
//   - stick-figure engine (window.renderFrame)
//   - GSAP HyperFrames timelines (window.__timelines.main.seek(t))
//   - WebGL/GLSL hf-seek skills (vox, breakdown, map-route, anthropic)
//
// Usage:
//   node render_skill_reel.mjs stills <workDir> <t1,t2,...> <outDir> [w=1080] [h=1920]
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
const W = Number((mode === 'stills' ? a5 : a7) || 1080);
const H = Number((mode === 'stills' ? a6 : a8) || 1920);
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

async function openReadyPage(browser) {
  const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
  page.on('pageerror', e => console.error('[pageerror]', e.message));
  await page.goto(baseUrl, { waitUntil: 'networkidle' });
  await page.evaluate(async () => {
    await document.fonts.ready;
    if (window.ready) await window.ready;
    if (window.__hf && window.__hf.buildReady) {
      await Promise.all(Object.values(window.__hf.buildReady));
    }
  });
  await page.waitForFunction(() => {
    if (typeof window.__built === 'boolean' && !window.__built) return false;
    return true;
  }, { timeout: 30000 });
  return page;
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

if (mode === 'stills') {
  const times = a3.split(',').map(Number);
  const outDir = path.resolve(a4);
  fs.mkdirSync(outDir, { recursive: true });
  const browser = await chromium.launch(launchOpts);
  const page = await openReadyPage(browser);
  for (const t of times) {
    const t0 = Date.now();
    await seekTo(page, t, Math.round(t * 30));
    const out = path.join(outDir, `t_${t.toFixed(2)}.png`);
    await page.screenshot({ path: out, clip: { x: 0, y: 0, width: W, height: H }, type: 'png' });
    console.log(`still t=${t.toFixed(2)}s -> ${out} (${Date.now() - t0}ms)`);
  }
  await browser.close();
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

  async function renderWorker(wi) {
    const f0 = wi * chunkSize;
    const f1 = Math.min(totalFrames, f0 + chunkSize);
    if (f0 >= f1) return null;
    const partMp4 = path.join(tmpDir, `part_${wi}.mp4`);
    const browser = await chromium.launch(launchOpts);
    const page = await openReadyPage(browser);

    const ff = spawn('ffmpeg', [
      '-y', '-v', 'error',
      '-f', 'image2pipe', '-framerate', String(fps), '-c:v', 'mjpeg', '-i', '-',
      '-c:v', 'libx264', '-preset', 'fast', '-crf', '16', '-pix_fmt', 'yuv420p',
      partMp4,
    ], { stdio: ['pipe', 'ignore', 'inherit'] });
    const doneFf = new Promise((ok, fail) => ff.on('close', c => c === 0 ? ok() : fail(new Error(`ffmpeg exit ${c}`))));

    for (let f = f0; f < f1; f++) {
      const tSeek = ANIM_DUR > 0 ? (f / Math.max(1, totalFrames - 1)) * ANIM_DUR : (f / fps);
      await seekTo(page, tSeek, f);
      const buf = await page.screenshot({ clip: { x: 0, y: 0, width: W, height: H }, type: 'jpeg', quality: 94 });
      if (!ff.stdin.write(buf)) await new Promise(r => ff.stdin.once('drain', r));
    }
    ff.stdin.end();
    await doneFf;
    await browser.close();
    return partMp4;
  }

  const parts = (await Promise.all(Array.from({ length: workers }, (_, i) => renderWorker(i)))).filter(Boolean);
  const concatTxt = path.join(tmpDir, 'concat.txt');
  fs.writeFileSync(concatTxt, parts.map(p => `file '${p.replace(/'/g, "'\\''")}'`).join('\n') + '\n');
  await runCmd('ffmpeg', ['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', concatTxt, '-c', 'copy', outMp4]);
  fs.rmSync(tmpDir, { recursive: true, force: true });
  server.close();
  console.log(`SKILL SHOT DONE: ${path.basename(outMp4)} (${dur.toFixed(2)}s, ${totalFrames}f) in ${((Date.now() - T0) / 1000).toFixed(1)}s`);
  process.exit(0);
} else {
  console.error('Unknown mode:', mode);
  process.exit(1);
}
