#!/usr/bin/env node
// Renders a film.js written with the film kit.
//
//   node render_film.mjs check <dir>                      validate and report problems as JSON
//   node render_film.mjs sheet <dir> [--shots 1-6]        contact sheet of every shot
//   node render_film.mjs still <dir> --at 1.2,3.4         full-size stills
//   node render_film.mjs video <dir> --out film.mp4       the finished picture, no sound
//   node render_film.mjs look <kind/name ...> --out x.jpg  picture of any location, prop, person or surface
//   node render_film.mjs catalog                          list people, places, props and surfaces
//   node render_film.mjs fetch [kind/name ...]            download assets ahead of time
//
// <dir> holds film.js and data.json (narration words and duration).
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MODULES = process.env.FILM_NODE_MODULES || path.join(os.homedir(), '.agents/external/claude-animation-skills/kit/node_modules');
const CACHE = process.env.FILM_CACHE || path.join(os.homedir(), '.cache/2pixelhack/film');
const FFMPEG = process.env.FFMPEG || 'ffmpeg';
const manifest = JSON.parse(fs.readFileSync(path.join(HERE, 'assets.json'), 'utf8'));

const args = process.argv.slice(2);
const command = args.shift();
const flags = {};
const rest = [];
while (args.length) { const a = args.shift(); if (a.startsWith('--')) flags[a.slice(2)] = args[0] && !args[0].startsWith('--') ? args.shift() : true; else rest.push(a); }
let dir = rest[0] && !['fetch', 'look'].includes(command) ? path.resolve(rest[0]) : null;
const say = (...a) => process.stderr.write(`${a.join(' ')}\n`);

// ---- assets ------------------------------------------------------------------
const run = (cmd, list) => new Promise((ok, no) => {
  const p = spawn(cmd, list, { stdio: ['ignore', 'ignore', 'pipe'] });
  let err = '';
  p.stderr.on('data', (d) => { err = (err + d).slice(-600); });
  p.once('error', no); p.once('close', (c) => (c ? no(new Error(`${path.basename(cmd)} failed: ${err.trim()}`)) : ok()));
});

async function download(url, check, headers = {}) {
  let last;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const r = await fetch(url, { headers: { 'user-agent': 'film-kit/1.0', ...headers }, signal: AbortSignal.timeout(180000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const body = Buffer.from(await r.arrayBuffer());
      return check(body);
    } catch (error) { last = error; await new Promise((ok) => setTimeout(ok, 600 * (attempt + 1))); }
  }
  throw new Error(`Could not download ${url.split('/').pop()}: ${last.message}`);
}

const digest = (kind, want) => (body) => {
  if (createHash(kind).update(body).digest('hex') !== want) throw new Error('the file does not match its checksum');
  return body;
};

async function save(file, body) {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const part = `${file}.${process.pid}.part`;
  await fsp.writeFile(part, body);
  await fsp.rename(part, file);
}

const busy = new Map();
function ensure(kind, name) {
  const key = `${kind}/${name}`;
  if (!busy.has(key)) busy.set(key, fetchAsset(kind, name).catch((e) => { busy.delete(key); throw e; }));
  return busy.get(key);
}

async function fetchAsset(kind, name) {
  const info = manifest[kind]?.[name];
  if (!info) throw new Error(`There is no ${kind} asset called "${name}"`);
  const exists = (f) => fs.existsSync(f);
  if (kind === 'places') {
    const hdr = path.join(CACHE, 'places', `${name}.hdr`), jpg = path.join(CACHE, 'places', `${name}.jpg`);
    await Promise.all([
      exists(hdr) || download(info.hdr.url, digest('md5', info.hdr.md5)).then((b) => save(hdr, b)),
      exists(jpg) || (async () => {
        say(`Downloading location ${name} (${Math.round(info.photo.size / 1e6)} MB)`);
        const full = path.join(CACHE, 'places', `${name}.${process.pid}.full.jpg`), part = path.join(CACHE, 'places', `${name}.${process.pid}.part.jpg`);
        await save(full, await download(info.photo.url, digest('md5', info.photo.md5)));
        await run(FFMPEG, ['-y', '-v', 'error', '-i', full, '-vf', 'scale=8192:4096:flags=lanczos', '-q:v', '3', part]);
        await fsp.rename(part, jpg); await fsp.rm(full, { force: true });
      })(),
    ]);
  } else if (kind === 'maps') {
    const file = path.join(CACHE, 'maps', `${name}.jpg`);
    if (exists(file)) return;
    say(`Downloading map ${name}`);
    const body = await download(info.url, digest('sha256', info.sha256));
    if (info.size < 6e6) { await save(file, body); return; }
    const full = `${file}.${process.pid}.full.jpg`, part = `${file}.${process.pid}.part.jpg`;
    await save(full, body); await run(FFMPEG, ['-y', '-v', 'error', '-i', full, '-vf', 'scale=8192:-2:flags=lanczos', '-q:v', '3', part]);
    await fsp.rename(part, file); await fsp.rm(full, { force: true });
  } else if (kind === 'people') {
    const file = path.join(CACHE, 'people', `${name}.glb`);
    if (exists(file)) return;
    say(`Downloading person ${name}`);
    const [start, size, method] = info.zip;
    await save(file, await download(manifest.peopleZip, (body) => {
      if (body.length !== size) throw new Error('the server did not honour the byte range');
      return digest('sha256', info.sha256)(method === 8 ? zlib.inflateRawSync(body) : body);
    }, { range: `bytes=${start}-${start + size - 1}` }));
  } else {
    const root = path.join(CACHE, kind, name);
    const files = info.glb ? { [`${name}.glb`]: info.glb } : info.files;
    const missing = Object.entries(files).filter(([f]) => !exists(path.join(root, f)));
    if (missing.length) say(`Downloading ${kind.slice(0, -1)} ${name}`);
    await Promise.all(missing.map(async ([f, x]) => {
      const file = path.resolve(root, f);
      if (!file.startsWith(root + path.sep)) throw new Error('Unsafe asset path');
      await save(file, await download(x.url, x.sha256 ? digest('sha256', x.sha256) : digest('md5', x.md5)));
    }));
  }
}

// ---- page server ---------------------------------------------------------------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json', '.jpg': 'image/jpeg', '.png': 'image/png', '.woff2': 'font/woff2', '.gltf': 'model/gltf+json', '.glb': 'model/gltf-binary' };
const ROOTS = { kit: path.join(HERE, 'kit'), 'kit-motion': path.join(HERE, 'motion'), three: path.join(MODULES, 'three'), fonts: path.join(MODULES, '@fontsource/montserrat/files'), textures: path.join(HERE, '../skill_templates/textures') };
const sinks = new Map();

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://film');
  const fail = (code, text) => { res.writeHead(code, { 'content-type': 'text/plain; charset=utf-8' }); res.end(text); };
  try {
    if (req.method === 'POST' && url.pathname === '/frame') {
      const parts = []; for await (const c of req) parts.push(c);
      const sink = sinks.get(url.searchParams.get('worker') ?? 'still');
      if (!sink) return fail(410, 'No one is waiting for this frame');
      await sink(Buffer.concat(parts), url.searchParams);
      res.writeHead(204); return res.end();
    }
    const [, top, ...more] = decodeURIComponent(url.pathname).split('/');
    let root = top === 'film' ? dir : ROOTS[top], file = root && path.resolve(root, more.join('/'));
    if (!top) { root = ROOTS.kit; file = path.join(root, 'index.html'); }
    if (top === 'kit' && more[0] === 'assets.json') { root = HERE; file = path.join(HERE, 'assets.json'); }
    if (top === 'assets') {
      const [kind, item] = more;
      await ensure(kind, item.replace(/\.(hdr|jpg|glb)$/, ''));
      root = path.join(CACHE, kind); file = path.resolve(root, more.slice(1).join('/'));
    }
    if (!root || !(file === root || file.startsWith(root + path.sep))) return fail(404, 'Not found');
    const body = await fsp.readFile(file);
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(body);
  } catch (error) { fail(error.code === 'ENOENT' ? 404 : 500, error.code === 'ENOENT' ? `${url.pathname} was not found` : error.message); }
});

async function open(browser, { samples, scale = 1, fps = 30, captions = '' }) {
  const page = await browser.newPage({ viewport: { width: 200, height: 200 } });
  const logs = [];
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type()) && !/GPU stall|\[\.WebGL|Failed to load resource/.test(m.text())) logs.push(m.text().replace(/\s+/g, ' ').slice(0, flags.debug ? 3000 : 400)); });
  page.on('pageerror', (e) => logs.push(String(e.message).slice(0, 300)));
  const capParam = captions ? `&captions=${encodeURIComponent(captions)}` : '';
  await page.goto(`http://127.0.0.1:${server.address().port}/?samples=${samples}&scale=${scale}&fps=${fps}${capParam}`);
  await page.waitForFunction(() => window.api, undefined, { timeout: 20000 }).catch(() => { throw new Error(`film.js could not be loaded. ${logs.slice(0, 3).join(' | ')}`); });
  const state = await page.evaluate(() => window.api.ready);
  if (!state.ok) throw new Error(state.error + (logs.length ? `\n${[...new Set(logs)].slice(0, 4).join('\n')}` : ''));
  page.logs = logs;
  return page;
}

const launch = () => createRequire(path.join(MODULES, 'playwright/package.json'))(path.join(MODULES, 'playwright')).chromium
  .launch({ channel: process.env.FILM_BROWSER || 'chrome', args: ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=metal', '--disable-dev-shm-usage', '--force-color-profile=srgb',
    // A film only ever needs its own server; nothing it contains may reach the internet.
    '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1'].filter((a) => process.platform === 'darwin' || !a.includes('metal')) });

const pick = (shots, spec) => {
  if (!spec) return shots.map((s, i) => [s, i]);
  const want = new Set(String(spec).split(',').flatMap((p) => { const [a, b = a] = p.split('-').map(Number); return Array.from({ length: b - a + 1 }, (_, i) => a + i); }));
  return shots.map((s, i) => [s, i]).filter(([, i]) => want.has(i + 1));
};

// ---- commands -------------------------------------------------------------------
async function stills(page, times, outDir, name = (t) => `still-${t.toFixed(2)}.jpg`) {
  const files = [];
  for (const t of times) {
    const file = path.join(outDir, name(t));
    sinks.set('still', (body) => save(file, body));
    const r = await page.evaluate((x) => window.api.still(x), t);
    if (!r.ok) throw new Error(`${r.error} at ${t.toFixed(2)}s`);
    files.push({ file, boxes: r.boxes });
  }
  return files;
}

// Pastes stills into one labelled picture.
async function compose(page, cells, file, { cols = 8, w = 216, h = 384 } = {}) {
  const tab = await page.context().browser().newPage({ viewport: { width: Math.min(cols, cells.length) * w, height: Math.ceil(cells.length / cols) * h } });
  const html = cells.map((c) => `<div style="position:relative;width:${w}px;height:${h}px;float:left;background:url(data:image/jpeg;base64,${fs.readFileSync(c.file).toString('base64')}) center/cover"><b style="position:absolute;left:4px;top:4px;background:#000c;color:#fff;padding:2px 6px;border-radius:4px">${c.label}</b></div>`).join('');
  await tab.setContent(`<body style="margin:0;font:700 15px Helvetica">${html}</body>`);
  await fsp.mkdir(path.dirname(file), { recursive: true });
  await tab.screenshot({ path: file, type: 'jpeg', quality: 84 });
  await tab.close();
  return file;
}

// A picture of catalogue items, so a director can choose with their eyes.
async function look(browser) {
  const items = rest.map((r) => { const [kind, name] = r.split('/'); if (!manifest[kind]?.[name]) throw new Error(`There is no "${r}". Use kind/name, for example places/subway_station, props/${Object.keys(manifest.props)[0]}, people/Male_Adult_08, surfaces/brown_mud.`); return [kind, name]; });
  if (!items.length || items.length > 12) throw new Error('Name 1 to 12 items to look at');
  dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'film-look-'));
  try {
    const labels = items.flatMap(([kind, name]) => (kind === 'places' ? [0, 90, 180, 270].map((t) => `${name} turn ${t}`) : kind === 'props' ? [0, 60, 180].map((t) => `${name} ${t}°`) : kind === 'people' ? [name, 'face'] : [name]));
    await fsp.writeFile(path.join(dir, 'data.json'), JSON.stringify({ duration: labels.length, captions: 'off', words: [], beats: [] }));
    await fsp.writeFile(path.join(dir, 'film.js'), `import { film } from 'film-kit';
export default film(async (k) => {
  const items = ${JSON.stringify(items)}; let n = 0;
  const guy = items.some(([kind]) => kind === 'places') ? await k.person('Male_Adult_08') : null;
  for (const [kind, name] of items) {
    if (kind === 'places') for (const turn of [0, 90, 180, 270]) {
      const world = await k.place(name, { turn });
      k.shot({ at: n++, world, camera: { from: [0.5, 1.5, 4.4], look: [0, 1.15, 0], fov: 46 }, draw() { guy.at(-0.5, 0, 0).face(12).play('idle', 1); } });
    } else if (kind === 'props') {
      const world = await k.studio({ color: '#5d6b80' }), prop = await k.prop(name), box = new k.THREE.Box3().setFromObject(prop), size = box.getSize(k.v()), mid = box.getCenter(k.v()), r = Math.max(size.x, size.y, size.z) * 1.9;
      for (const turn of [0, 60, 180]) k.shot({ at: n++, world, show: [prop], camera: { from: [mid.x, mid.y + r * 0.45, mid.z + r * 1.35], look: mid.toArray(), fov: 40, blur: 0 }, draw(s) { prop.rotation.y = turn * Math.PI / 180; if (!turn) s.hud.big([size.x, size.y, size.z].map((v) => v >= 1 ? v.toFixed(1) + 'm' : (v * 100).toFixed(0) + 'cm').join(' x '), { y: 1720, size: 80 }); } });
    } else if (kind === 'people') {
      const world = await k.studio({ color: '#5d6b80' }), p = await k.person(name);
      k.shot({ at: n++, world, camera: { from: [0.6, 1.3, 4.6], look: [0, 0.95, 0], fov: 30 }, draw() { p.at(0, 0, 0).face(8).play('idle', 1); } });
      k.shot({ at: n++, world, camera: () => ({ from: p.eyes.clone().add(k.v(0.12, 0.02, 0.85)), look: p.eyes, fov: 28 }), draw() { p.at(0, 0, 0).face(8).play('idle', 1).look([0.1, 1.7, 3]); } });
    } else {
      const world = await k.studio({ color: '#5d6b80' }), m = await k.surface(name), slab = k.mesh(new k.THREE.BoxGeometry(2, 0.1, 2), m, [0, 0.05, 0]), ball = k.mesh(new k.THREE.SphereGeometry(0.45, 64, 48), m, [0, 0.55, 0]);
      k.shot({ at: n++, world, show: [slab, ball], camera: { from: [0, 1.6, 3.2], look: [0, 0.35, 0], fov: 38, blur: 0 }, draw() {} });
    }
  }
});`);
    const page = await open(browser, { samples: 6, scale: 0.4 });
    const files = await stills(page, labels.map((_, i) => i + 0.5), dir);
    return { ok: true, picture: await compose(page, files.map((f, i) => ({ file: f.file, label: labels[i] })), path.resolve(flags.out || 'look.jpg')) };
  } finally { await fsp.rm(dir, { recursive: true, force: true }); }
}

async function sheet(page) {
  const info = await page.evaluate(() => window.api.info());
  const chosen = pick(info.shots, flags.shots);
  const outDir = path.join(dir, 'stills');
  await fsp.rm(outDir, { recursive: true, force: true });
  const cells = [];
  for (const [s, i] of chosen) {
    const at = s.dur > 1.2 ? [0.12, 0.55, 0.93] : [0.2, 0.85];
    if (!i) at[0] = 0; // the frame that has to stop the thumb
    const files = await stills(page, at.map((k) => s.at + s.dur * k), outDir, (t) => `shot-${String(i + 1).padStart(2, '0')}-${t.toFixed(2)}.jpg`);
    files.forEach((f, k) => cells.push({ file: f.file, label: `${k === 0 ? `#${i + 1} ` : ''}${(s.at + s.dur * at[k]).toFixed(1)}s` }));
  }
  const per = 24, sheets = [];
  for (let n = 0; n < cells.length; n += per) sheets.push(await compose(page, cells.slice(n, n + per), path.join(dir, `sheet-${sheets.length + 1}.jpg`)));
  return { sheets, stills: outDir, shots: chosen.map(([s, i]) => ({ shot: i + 1, name: s.name, at: +s.at.toFixed(2), dur: +s.dur.toFixed(2), enter: s.enter })) };
}

// A film draws pictures; it has no business reaching out of its page.
const UNSAFE = [[/\b(fetch|XMLHttpRequest|WebSocket|EventSource|Worker|SharedWorker|importScripts|sendBeacon|RTCPeerConnection)\b/, 'network calls or workers'], [/\bimport\s*\(/, 'import()'], [/\beval\b|\bFunction\s*\(/, 'eval'],
  [/\b(localStorage|sessionStorage|indexedDB|navigator|window|globalThis|postMessage)\b|\bdocument\s*\.\s*(cookie|write|location)/, 'browser storage or page control'],
  [/Math\s*\.\s*random|\bDate\s*[.(]|\bperformance\b|\b(setTimeout|setInterval|requestAnimationFrame)\b/, 'clocks, timers or Math.random (use s.t, k.noise and k.random)']];
function guard(source) {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/.*$/gm, '$1');
  const other = [...code.matchAll(/\bfrom\s*['"]([^'"]+)['"]/g)].map((m) => m[1]).filter((name) => name !== 'film-kit');
  const bare = code.replace(/'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"/g, "''");
  const bad = UNSAFE.filter(([test]) => test.test(bare)).map(([, what]) => what);
  if (other.length) bad.push(`imports other than film-kit (${other.join(', ')})`);
  if (bad.length) throw new Error(`film.js may not use ${bad.join(', ')}.`);
}

async function check(page) {
  const info = await page.evaluate(() => window.api.info());
  const problems = [], notes = [];
  const library = JSON.parse(fs.readFileSync(path.join(HERE, 'sounds/sounds.json'), 'utf8'));
  for (const name of new Set(info.sfx.map((x) => x.name))) if (!library.sounds[name]) problems.push(`There is no sound called "${name}". Pick one from the sound list.`);
  for (const [, mood] of info.music) if (!library.music[mood]) problems.push(`There is no music mood "${mood}". Choose ${Object.keys(library.music).join(', ')}.`);
  for (const [, , place] of info.places) if (!library.ambience[place]) problems.push(`There is no place called "${place}". Choose ${Object.keys(library.ambience).join(', ')}.`);
  if (!info.music.length) problems.push("The film has no music. Add k.music('tense') or another mood that fits.");
  if (!info.places.length && info.duration > 10) problems.push("The film has no ambient place sound. Add k.ambience(0, T.duration, 'place') or k.place(0, T.duration, 'place').");
  if (info.sfx.length < info.shots.length * 0.5) problems.push(`Only ${info.sfx.length} sounds for ${info.shots.length} shots. Give every visible event its sound.`);
  for (const x of info.sfx) if (x.at < -0.2 || x.at > info.duration) problems.push(`The sound "${x.name}" at ${x.at.toFixed(2)}s is outside the film.`);
  const W = 1080, mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
  const diff = (a, b) => a.reduce((s, v, i) => s + Math.abs(v - b[i]), 0) / a.length;
  let previous = null;
  for (const [i, s] of info.shots.entries()) {
    const tag = `Shot ${i + 1}${s.name ? ` (${s.name})` : ''} at ${s.at.toFixed(2)}s`;
    if (s.dur < 0.4) problems.push(`${tag} lasts only ${s.dur.toFixed(2)}s. Give every shot at least 0.5s.`);
    if (s.dur > 4.2) problems.push(`${tag} lasts ${s.dur.toFixed(2)}s. Cut to a new angle or subject within 3.5s.`);
    const frames = [], empty = new Set();
    const stops = i === 0 ? [0.02, 0.5, 0.88] : [0.15, 0.5, 0.88];
    for (const k of stops) {
      const t = s.at + s.dur * k;
      const r = await page.evaluate((x) => window.api.peek(x), t);
      if (!r.ok) { problems.push(`${tag}: ${r.error}`); break; }
      frames.push(r);
      const l = mean(r.luma), bright = r.luma.filter((v) => v > 250).length / r.luma.length, dark = r.luma.filter((v) => v < 9).length / r.luma.length;
      if (l < 12 && dark > 0.93) problems.push(`${tag} is almost black at ${t.toFixed(2)}s (average brightness ${l.toFixed(0)}/255).`);
      const spread = Math.sqrt(mean(r.luma.map((v) => (v - l) ** 2)));
      if (spread < 7 && l >= 12) problems.push(`${tag} looks empty at ${t.toFixed(2)}s: nothing stands out from the background. Check that the subject is listed in show, inside the frame and not behind a wall.`);
      if (bright > 0.45) problems.push(`${tag} is blown out to white at ${t.toFixed(2)}s.`);
      for (const h of r.short) if (!empty.has(h.who + h.side)) { empty.add(h.who + h.side); problems.push(`${tag}: the ${h.side} hand of ${h.who} stops ${Math.round(h.gap * 100)} cm short of what it should touch at ${t.toFixed(2)}s. Bring the person closer, or bend the spine and knees.`); }
      for (const b of r.boxes) {
        if (b.x < 0 || b.x + b.w > W) problems.push(`${tag}: the text "${b.text}" runs off the ${b.x < 0 ? 'left' : 'right'} edge.`);
        if (b.x + b.w > 930 && b.y + b.h > 820) problems.push(`${tag}: the text "${b.text}" sits behind the right-side Shorts buttons (x > 930). Shift left.`);
        if (b.y < 190) problems.push(`${tag}: the text "${b.text}" sits under the app's top bar. Keep y at 230 or lower on the screen.`);
        if (b.y + b.h > 1290 && b.y < 1420) problems.push(`${tag}: the text "${b.text}" covers the captions (y 1290-1420).`);
        if (b.y + b.h >= 1420) problems.push(`${tag}: the text "${b.text}" sits under the bottom Shorts UI (y >= 1420). Keep it above 1290.`);
      }
      for (let a = 0; a < r.boxes.length; a++) for (let c = a + 1; c < r.boxes.length; c++) {
        const p = r.boxes[a], q = r.boxes[c];
        const w = Math.min(p.x + p.w, q.x + q.w) - Math.max(p.x, q.x), h = Math.min(p.y + p.h, q.y + q.h) - Math.max(p.y, q.y);
        if (w > 12 && h > 12) problems.push(`${tag}: "${p.text}" and "${q.text}" overlap.`);
      }
    }
    if (frames.length === 3) {
      const move = diff(frames[0].luma, frames[1].luma) + diff(frames[1].luma, frames[2].luma);
      if (move < 3.2 && s.dur > 0.9) problems.push(`${tag} barely moves (change ${move.toFixed(1)}). Add subject motion and a stronger camera move.`);
      if (previous && diff(previous, frames[0].luma) < 5) problems.push(`${tag} looks almost the same as the shot before it. Change the angle, scale or subject.`);
      previous = frames[2].luma;
    }
  }
  const lengths = info.shots.map((s) => s.dur);
  const average = mean(lengths);
  if (average > 2.6) problems.push(`Shots average ${average.toFixed(1)}s. Aim for 1.2 to 2.2s so the picture keeps changing.`);
  if (new Set(info.shots.map((s) => s.world)).size < 3 && info.duration > 20) problems.push('The whole film uses fewer than 3 different worlds. Take the viewer to more places.');
  for (const log of new Set(page.logs)) (/Shader Error|not defined|undefined/.test(log) ? problems : notes).push(log);
  return { ok: !problems.length, problems: [...new Set(problems)], notes: notes.slice(0, 8), duration: info.duration, shots: info.shots.length, averageShot: +average.toFixed(2), sfx: info.sfx.length, gpu: info.gpu };
}

async function video(browser) {
  const out = path.resolve(flags.out || path.join(dir, 'picture.mp4')), fps = Number(flags.fps || 30);
  const samples = Number(flags.samples || { draft: 5, looks: 10, delivery: 16 }[flags.quality || 'looks']);
  const data = JSON.parse(await fsp.readFile(path.join(dir, 'data.json'), 'utf8'));
  const first = Math.round(Number(flags.from || 0) * fps), last = Math.round(Number(flags.to || data.duration) * fps);
  const workers = Math.max(1, Math.min(6, Number(flags.workers || 3)));
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'film-'));
  const started = Date.now();
  let done = 0, shown = -1;
  // Short runs of frames keep every worker busy until the end.
  const size = Math.max(30, Math.ceil((last - first) / (workers * 4)));
  const jobs = []; for (let f = first; f < last; f += size) jobs.push([jobs.length, f, Math.min(last, f + size)]);
  const total = jobs.length;
  let info = null;
  const work = async (id) => {
    let page = null;
    while (jobs.length) {
      const [index, from, to] = jobs.shift();
      page ||= await open(browser, { samples, fps });
      info ||= await page.evaluate(() => window.api.info());
      const ff = spawn(FFMPEG, ['-y', '-v', 'error', '-f', 'image2pipe', '-framerate', String(fps), '-c:v', 'mjpeg', '-i', '-',
        '-vf', 'scale=in_range=pc:out_range=tv:in_color_matrix=bt601:out_color_matrix=bt709,format=yuv420p',
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '12', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', path.join(tmp, `${String(index).padStart(4, '0')}.mp4`)], { stdio: ['pipe', 'ignore', 'pipe'] });
      let err = ''; ff.stderr.on('data', (d) => { err = (err + d).slice(-500); });
      const closed = new Promise((ok, no) => { ff.once('error', no); ff.once('close', (c) => (c ? no(new Error(`ffmpeg failed: ${err}`)) : ok())); });
      closed.catch(() => {});
      sinks.set(String(id), (body) => new Promise((ok, no) => {
        ff.stdin.write(body, (e) => (e ? no(e) : ok()));
        done++;
        const pct = Math.floor((done / (last - first)) * 100);
        if (pct >= shown + 5) { shown = pct; say(`Rendering picture ${pct}%`); }
      }));
      const r = await page.evaluate(([a, b, c]) => window.api.run(a, b, c), [id, from, to]);
      ff.stdin.end();
      if (!r.ok) throw new Error(r.error);
      await closed;
    }
  };
  try {
    await Promise.all(Array.from({ length: Math.min(workers, total) }, (_, i) => work(i)));
    const list = path.join(tmp, 'parts.txt');
    await fsp.writeFile(list, Array.from({ length: total }, (_, i) => `file '${path.join(tmp, `${String(i).padStart(4, '0')}.mp4`)}'`).join('\n'));
    await fsp.mkdir(path.dirname(out), { recursive: true });
    await run(FFMPEG, ['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', out]);
  } finally { await fsp.rm(tmp, { recursive: true, force: true }); }
  return { ok: true, out, frames: last - first, seconds: +((Date.now() - started) / 1000).toFixed(1), samples, info };
}

// Everything a film can use, one line per kind.
function catalog() {
  const size = (p) => (p.fit ? `${p.fit}m` : p.size?.map((v) => (v >= 1 ? v.toFixed(1) : v.toFixed(2))).join('x') || '');
  const list = (kind, extra = () => '') => Object.entries(manifest[kind]).map(([n, v]) => `${n} (${v.note || ''}${extra(v)})`).join(', ');
  return [`PEOPLE: ${list('people', (v) => (v.age === 'child' ? ', child' : ''))}`, `PLACES for k.place: ${Object.entries(manifest.places).filter(([, v]) => v.kind === 'place').map(([n, v]) => `${n} (${v.note})`).join(', ')}`,
    `SKIES for outdoors/cutaway: ${Object.entries(manifest.places).filter(([, v]) => v.kind === 'sky').map(([n, v]) => `${n} (${v.note})`).join(', ')}`,
    `STUDIO LIGHTS: ${Object.entries(manifest.places).filter(([, v]) => v.kind === 'studio').map(([n, v]) => `${n} (${v.note})`).join(', ')}`,
    `SURFACES: ${Object.keys(manifest.surfaces).join(', ')}`, `PROPS, with width x depth x height in metres: ${list('props', (v) => ` ${size(v)}`)}`].join('\n\n');
}

let browser;
try {
  if (command === 'catalog') console.log(catalog());
  else if (command === 'fetch') {
    const list = rest.length ? rest.map((r) => r.split('/')) : Object.keys(manifest).filter((k) => ['places', 'surfaces', 'props', 'people', 'maps'].includes(k)).flatMap((k) => Object.keys(manifest[k]).map((n) => [k, n]));
    let next = 0; await Promise.all(Array.from({ length: 6 }, async () => { while (next < list.length) await ensure(...list[next++]); }));
    console.log(JSON.stringify({ ok: true, fetched: list.length }));
  } else {
    if (command !== 'look' && (!dir || !fs.existsSync(path.join(dir, 'film.js')))) throw new Error('There is no film.js in this folder');
    if (command !== 'look') guard(fs.readFileSync(path.join(dir, 'film.js'), 'utf8'));
    await new Promise((ok, no) => { server.once('error', no); server.listen(0, '127.0.0.1', ok); });
    browser = await launch();
    let result;
    if (command === 'look') result = await look(browser);
    else if (command === 'check') result = await check(await open(browser, { samples: 2, scale: 0.25 }));
    else if (command === 'sheet') result = await sheet(await open(browser, { samples: Number(flags.samples || 6), scale: 0.4 }));
    else if (command === 'still') result = { stills: (await stills(await open(browser, { samples: Number(flags.samples || 16), captions: String(flags.captions || '') }), String(flags.at || '0').split(',').map(Number), path.resolve(flags.out || path.join(dir, 'stills')))).map((s) => s.file) };
    else if (command === 'info') result = await (await open(browser, { samples: 1, scale: 0.1 })).evaluate(() => window.api.info());
    else if (command === 'video') result = await video(browser);
    else throw new Error(`Unknown command: ${command}`);
    if (flags.debug) for (const c of browser.contexts()) for (const p of c.pages()) if (p.logs?.length) say([...new Set(p.logs)].join('\n'));
    console.log(JSON.stringify(result, null, command === 'video' ? 0 : 1));
  }
} catch (error) {
  console.log(JSON.stringify({ ok: false, error: error.message }));
  process.exitCode = 1;
} finally {
  // Chrome sometimes wakes Google's updater, which keeps Chrome's output pipe open for minutes after Chrome is gone.
  // close() waits for that pipe, so it gets two seconds; leaving the process ends whatever is still running.
  await Promise.race([browser?.close().catch(() => {}), new Promise((ok) => setTimeout(ok, 2000))]);
  server.close();
  server.closeAllConnections?.();
}
process.stdout.write('', () => process.exit(process.exitCode || 0));
