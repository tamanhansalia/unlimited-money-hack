const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { Readable } = require('node:stream');

const statuses = ['ready', 'completed'];
const READ_CONCURRENCY = 16;
const WATCH_DEBOUNCE_MS = 250;
const WATCH_RETRY_MS = 5000;
const VIDEO_ID = /^[\w-]{11}$/;
const YOUTUBE_HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com']);
// Older clips only carry the source link inside their description text.
const DESCRIPTION_LINK = /(?:youtube\.com\/(?:watch\?(?:[^\s#]*?&)?v=|shorts\/|live\/|embed\/)|youtu\.be\/)([\w-]{11})(?![\w-])/i;
const clipVersion = clip => JSON.stringify([clip.id, clip.status, clip.updatedAt, clip.fileSizeBytes]);

function validId(id) {
  return typeof id === 'string' && id.length > 0 && id.length <= 250 &&
    !/[<>:"/\\|?*\u0000-\u001f]/.test(id) && !/[. ]$/.test(id) &&
    !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(id);
}

function optionalStat(file) {
  return fs.lstatSync(file, { throwIfNoEntry: false });
}

function text(meta, key) {
  return typeof meta[key] === 'string' ? meta[key] : '';
}

function number(value) {
  const parsed = typeof value === 'string' && value.trim() ? Number(value) : value;
  return typeof parsed === 'number' && Number.isFinite(parsed) ? parsed : null;
}

function youtubeIdFromUrl(value) {
  try {
    const url = new URL(value);
    let id = '';
    if (url.hostname === 'youtu.be') {
      id = url.pathname.split('/')[1] || '';
    } else if (YOUTUBE_HOSTS.has(url.hostname)) {
      const [, kind, second] = url.pathname.split('/');
      if (kind === 'watch') id = url.searchParams.get('v') || '';
      else if (['shorts', 'live', 'embed'].includes(kind)) id = second || '';
    }
    return VIDEO_ID.test(id) ? id : '';
  } catch {
    return '';
  }
}

// Which source video a clip was cut from; clips with the same key are shown together.
function sourceIdentity(id, meta) {
  const youtube = videoId => ({ key: 'yt:' + videoId, kind: 'youtube', id: videoId });
  const declared = text(meta, 'sourceKey').trim();
  const [, prefix, rest] = /^(yt|file|legacy|explainer):(\S.*)$/.exec(declared) || [];
  if (declared.length <= 200) {
    if (prefix === 'yt' && VIDEO_ID.test(rest)) return youtube(rest);
    if (prefix === 'explainer') return { key: declared, kind: 'explainer', id: rest.slice(0, 80) };
    if (prefix === 'file' || prefix === 'legacy') return { key: declared, kind: prefix === 'file' ? 'file' : 'legacy', id: '' };
  }
  const videoId = youtubeIdFromUrl(meta.sourceUrl) || DESCRIPTION_LINK.exec(text(meta, 'description'))?.[1];
  if (videoId) return youtube(videoId);
  return { key: 'legacy:' + (id.replace(/_\d{1,3}$/, '') || id), kind: 'legacy', id: '' };
}

/** The engine's yt-package lint of the chosen title: its title.py score, issue kinds and hook formula. */
function packaging(value) {
  if (!value || typeof value !== 'object' || !Number.isInteger(value.titleScore)) return null;
  const alternatives = Array.isArray(value.alternatives)
    ? value.alternatives
      .filter(item => item && typeof item.title === 'string' && item.title.trim() && Number.isInteger(item.score))
      .slice(0, 3)
      .map(item => ({ title: item.title.trim().slice(0, 120), score: Math.max(0, Math.min(100, item.score)) }))
    : [];
  return {
    titleScore: Math.max(0, Math.min(100, value.titleScore)),
    titleIssues: Array.isArray(value.titleIssues) ? value.titleIssues.filter(kind => typeof kind === 'string').slice(0, 10) : [],
    reviewIssues: Array.isArray(value.reviewIssues) && value.reviewIssues.every(issue => typeof issue === 'string' && issue.trim())
      ? value.reviewIssues.slice(0, 12).map(issue => issue.slice(0, 220))
      : null,
    formula: typeof value.formula === 'string' ? value.formula.slice(0, 40) : '',
    alternatives
  };
}

function explainerInfo(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return {
    topic: text(value, 'topic').slice(0, 140),
    category: text(value, 'category').slice(0, 32),
    niche: text(value, 'niche').slice(0, 100),
    format: text(value, 'format').slice(0, 24),
    theme: text(value, 'theme').slice(0, 32),
    renderMode: text(value, 'renderMode').slice(0, 16),
    voiceId: text(value, 'voiceId').slice(0, 48),
    quality: text(value, 'quality').slice(0, 24),
    sceneCount: Number.isInteger(value.sceneCount) ? value.sceneCount : null,
    wordCount: Number.isInteger(value.wordCount) ? value.wordCount : null,
    projectDir: text(value, 'projectDir').slice(0, 400),
    hookScore: value.hookScore && typeof value.hookScore === 'object' ? {
      verdict: Number.isFinite(value.hookScore.verdict) ? value.hookScore.verdict : 0,
      band: text(value.hookScore, 'band').slice(0, 20),
      formula: text(value.hookScore, 'formula').slice(0, 48)
    } : null,
    chapters: value.chapters && typeof value.chapters === 'object' ? {
      valid: Boolean(value.chapters.valid),
      block: text(value.chapters, 'block').slice(0, 1200)
    } : null
  };
}

function toClip(status, id, stat, meta, thumbStat = null) {
  const identity = sourceIdentity(id, meta);
  const creator = text(meta, 'creator') || text(meta, 'uploader');
  const duration = number(meta.durationSec);
  const created = Date.parse(text(meta, 'createdAt'));
  return {
    id, status, jobId: text(meta, 'jobId'),
    title: text(meta, 'title') || id, creator,
    hook: text(meta, 'hook'), description: text(meta, 'description'), xPost: text(meta, 'xPost'),
    firstComment: text(meta, 'firstComment'),
    hookText: text(meta, 'hookText'), hookShown: meta.hookShown === true,
    subtitleStyle: text(meta, 'subtitleStyle'), layout: text(meta, 'layout'),
    tags: Array.isArray(meta.tags) ? meta.tags.filter(tag => typeof tag === 'string').join(', ') : text(meta, 'tags'),
    durationSec: duration > 0 ? duration : null,
    fileSizeBytes: stat.size,
    videoUrl: 'clip-media://library/' + status + '/' + encodeURIComponent(id),
    thumbnailUrl: thumbStat ? 'clip-media://library/thumb/' + status + '/' + encodeURIComponent(id) + '?v=' + Math.round(thumbStat.mtimeMs) : '',
    updatedAt: stat.mtimeMs,
    createdAt: Number.isFinite(created) ? created : stat.birthtimeMs || stat.mtimeMs,
    startSec: number(meta.sourceStartSec), endSec: number(meta.sourceEndSec),
    packaging: packaging(meta.packaging),
    explainer: explainerInfo(meta.explainer),
    source: {
      ...identity,
      url: identity.id && identity.kind === 'youtube' ? 'https://www.youtube.com/watch?v=' + identity.id : '',
      title: text(meta, 'sourceTitle').trim(), creator: creator.trim(), file: text(meta, 'sourceFile').trim(),
      license: text(meta, 'sourceLicense')
    }
  };
}

async function readMetadata(file) {
  try {
    const meta = JSON.parse((await fsp.readFile(file, 'utf8')).replace(/^﻿/, ''));
    return meta && typeof meta === 'object' && !Array.isArray(meta) ? meta : {};
  } catch {
    return {};
  }
}

async function mapLimit(items, limit, task) {
  const results = new Array(items.length);
  let cursor = 0;
  async function worker() {
    while (cursor < items.length) {
      const index = cursor++;
      results[index] = await task(items[index]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

function createLibrary(engineDir) {
  // Clips are cached by video path, mtime and size plus the sidecar's mtime and size,
  // so a scan only parses files that changed since the previous one.
  let cache = new Map();
  let scanning = null;
  let followUp = null;

  // Check each component before creating children. Junctions and symlinks
  // inside the library must never redirect file operations elsewhere.
  function folder(status) {
    if (status !== undefined && !statuses.includes(status)) throw new Error('Invalid clip folder.');
    fs.mkdirSync(engineDir, { recursive: true });
    let current = fs.realpathSync(engineDir);
    for (const component of ['output', 'clips', ...(status ? [status] : [])]) {
      current = path.join(current, component);
      let stat = optionalStat(current);
      if (!stat) {
        try {
          fs.mkdirSync(current);
        } catch (error) {
          if (error.code !== 'EEXIST') throw error;
        }
        stat = fs.lstatSync(current);
      }
      if (!stat.isDirectory()) throw new Error('Invalid clip library location.');
    }
    return current;
  }

  function resolveVideo(id, status) {
    if (!statuses.includes(status) || !validId(id)) throw new Error('Invalid clip.');
    const dir = folder(status);
    const direct = path.join(dir, id + '.mp4');
    if (optionalStat(direct)?.isFile()) return direct;
    const file = fs.readdirSync(dir).find(name =>
      path.extname(name).toLowerCase() === '.mp4' && name.slice(0, -4) === id);
    if (!file || !optionalStat(path.join(dir, file))?.isFile()) throw new Error('Clip no longer exists.');
    return path.join(dir, file);
  }

  function resolveThumbnail(id, status) {
    if (!statuses.includes(status) || !validId(id)) throw new Error('Invalid clip.');
    const thumb = path.join(folder(status), id + '_thumb.png');
    if (!optionalStat(thumb)?.isFile()) throw new Error('Thumbnail does not exist.');
    return thumb;
  }

  async function loadClip({ dir, status, name }, previous, next) {
    const id = name.slice(0, -4);
    const video = path.join(dir, name);
    const sidecar = path.join(dir, id + '_meta.json');
    const thumb = path.join(dir, id + '_thumb.png');
    try {
      const [stat, sidecarStat, thumbStat] = await Promise.all([
        fsp.lstat(video),
        fsp.lstat(sidecar).catch(() => null),
        fsp.lstat(thumb).catch(() => null)
      ]);
      if (!stat.isFile()) return null;
      const hasMeta = Boolean(sidecarStat?.isFile());
      const hasThumb = Boolean(thumbStat?.isFile());
      const key = [
        video, stat.mtimeMs, stat.size,
        hasMeta ? sidecarStat.mtimeMs + ':' + sidecarStat.size : '-',
        hasThumb ? thumbStat.mtimeMs + ':' + thumbStat.size : '-'
      ].join('|');
      const clip = previous.get(key) || toClip(status, id, stat, hasMeta ? await readMetadata(sidecar) : {}, hasThumb ? thumbStat : null);
      next.set(key, clip);
      return clip;
    } catch {
      return null;
    }
  }

  async function scan() {
    const previous = cache;
    const next = new Map();
    const candidates = [];
    for (const status of statuses) {
      const dir = folder(status);
      for (const entry of await fsp.readdir(dir, { withFileTypes: true })) {
        if (entry.isFile() && path.extname(entry.name).toLowerCase() === '.mp4' && validId(entry.name.slice(0, -4))) {
          candidates.push({ dir, status, name: entry.name });
        }
      }
    }
    const clips = (await mapLimit(candidates, READ_CONCURRENCY, item => loadClip(item, previous, next))).filter(Boolean);
    cache = next;
    return clips.sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id));
  }

  // Overlapping calls share work: at most one scan runs and one more waits behind it,
  // so a call made after a change is never answered with a scan that started before it.
  function listClips() {
    if (!scanning) {
      scanning = scan().finally(() => { scanning = null; });
      return scanning;
    }
    followUp ||= scanning.catch(() => {}).then(() => {
      followUp = null;
      return listClips();
    });
    return followUp;
  }

  function moveClip(id, from, to) {
    if (from === to || !statuses.includes(to)) throw new Error('Invalid destination.');
    const video = resolveVideo(id, from);
    const dest = folder(to);
    const meta = path.join(path.dirname(video), id + '_meta.json');
    const thumb = path.join(path.dirname(video), id + '_thumb.png');
    const destMeta = path.join(dest, path.basename(meta));
    const destThumb = path.join(dest, path.basename(thumb));
    const destVideo = path.join(dest, path.basename(video));
    if (optionalStat(destVideo) || optionalStat(destMeta)) throw new Error('A clip with this name already exists in that folder.');
    const metaStat = optionalStat(meta);
    const thumbStat = optionalStat(thumb);
    if (metaStat && !metaStat.isFile()) throw new Error('Invalid clip metadata file.');
    if (metaStat) fs.renameSync(meta, destMeta);
    try {
      fs.renameSync(video, destVideo);
    } catch (error) {
      if (metaStat) fs.renameSync(destMeta, meta);
      throw error;
    }
    if (thumbStat?.isFile() && !optionalStat(destThumb)) {
      try { fs.renameSync(thumb, destThumb); } catch { /* Thumbnail move is best-effort. */ }
    }
    if (metaStat) {
      try {
        const parsed = JSON.parse(fs.readFileSync(destMeta, 'utf8'));
        if (parsed && typeof parsed === 'object' && parsed.status !== to) {
          parsed.status = to;
          fs.writeFileSync(destMeta, JSON.stringify(parsed, null, 2) + '\n');
        }
      } catch { /* Keep the moved sidecar intact if it cannot be updated. */ }
    }
    return true;
  }

  async function trashClips(targets, sourceKey, trashItem) {
    if (sourceKey === null ? targets.length !== 1 : typeof sourceKey !== 'string' || !sourceKey) {
      throw new Error('Invalid clip selection.');
    }
    const expected = new Set(targets.map(clipVersion));
    const clips = (await listClips()).filter(clip => sourceKey === null
      ? clip.id === targets[0].id && clip.status === targets[0].status
      : clip.source.key === sourceKey);
    if (clips.length !== targets.length || expected.size !== targets.length ||
        clips.some(clip => !expected.has(clipVersion(clip)))) {
      throw new Error('The selection changed. Review the library and select the clips again.');
    }

    const files = clips.map(clip => {
      const video = resolveVideo(clip.id, clip.status);
      const stat = optionalStat(video);
      if (!stat?.isFile() || stat.mtimeMs !== clip.updatedAt || stat.size !== clip.fileSizeBytes) {
        throw new Error('A clip changed on disk. Review the library and select it again.');
      }
      const metadata = path.join(path.dirname(video), clip.id + '_meta.json');
      const thumb = path.join(path.dirname(video), clip.id + '_thumb.png');
      const sidecar = optionalStat(metadata);
      const thumbStat = optionalStat(thumb);
      if (sidecar && !sidecar.isFile()) throw new Error('Invalid clip metadata file.');
      const paths = [video];
      if (sidecar) paths.push(metadata);
      if (thumbStat?.isFile()) paths.push(thumb);
      return { status: clip.status, paths };
    });

    // One Trash item keeps the videos and sidecars together and preserves their library statuses.
    const bundle = fs.mkdtempSync(path.join(folder(), '2PixelHack deleted clips-'));
    const moved = [];
    try {
      for (const { status, paths } of files) {
        const destination = path.join(bundle, status);
        fs.mkdirSync(destination, { recursive: true });
        for (const file of paths) {
          const staged = path.join(destination, path.basename(file));
          fs.renameSync(file, staged);
          moved.push({ file, staged });
        }
      }
      await trashItem(bundle);
    } catch (error) {
      let needsRecovery = false;
      for (const { file, staged } of moved.reverse()) {
        try {
          if (optionalStat(file)) throw new Error('The original path is occupied.');
          fs.renameSync(staged, file);
        } catch {
          needsRecovery = true;
        }
      }
      if (needsRecovery) throw new Error('Some files could not return to the library. Check ' + bundle + ' for recovery.');
      fs.rmSync(bundle, { recursive: true, force: true });
      throw new Error('Could not move the selection to Trash. ' + error.message);
    }
  }

  // Calls onChange (debounced) when a clip or sidecar appears, changes or disappears.
  // Temporary render folders (dot-prefixed) and unrelated files are ignored.
  function watch(onChange) {
    const watchers = new Map();
    const retries = new Set();
    let timer;
    let closed = false;
    const relevant = name => {
      if (typeof name !== 'string' || name.startsWith('.')) return false;
      const lower = name.toLowerCase();
      return lower.endsWith('.mp4') || lower.endsWith('_meta.json');
    };
    const schedule = () => {
      clearTimeout(timer);
      timer = setTimeout(() => { if (!closed) onChange(); }, WATCH_DEBOUNCE_MS);
    };
    function retryLater(status) {
      const retry = setTimeout(() => { retries.delete(retry); arm(status); }, WATCH_RETRY_MS);
      retry.unref();
      retries.add(retry);
    }
    // The folder was removed or renamed, so its clips are gone: refresh now and watch again shortly.
    function lost(status, watcher) {
      if (watchers.get(status) !== watcher) return;
      watchers.delete(status);
      watcher.close();
      schedule();
      retryLater(status);
    }
    function arm(status) {
      if (closed) return;
      try {
        const watcher = fs.watch(folder(status), { persistent: false }, (_event, name) => {
          // Windows reports a removed folder as endless events named after the folder's own full path.
          if (typeof name === 'string' && path.isAbsolute(name)) lost(status, watcher);
          else if (relevant(name)) schedule();
        });
        watcher.once('error', () => lost(status, watcher));
        watchers.set(status, watcher);
      } catch {
        retryLater(status);
      }
    }
    statuses.forEach(arm);
    return () => {
      closed = true;
      clearTimeout(timer);
      retries.forEach(clearTimeout);
      for (const watcher of watchers.values()) {
        try { watcher.close(); } catch { /* already closed */ }
      }
      watchers.clear();
    };
  }

  return { folder, listClips, moveClip, trashClips, resolveVideo, resolveThumbnail, watch };
}

function mediaResponse(request, resolveVideo, resolveThumbnail) {
  // The renderer draws poster frames from these videos to a canvas, which needs CORS.
  const cors = { 'Access-Control-Allow-Origin': '*' };
  if (!['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 405, headers: cors });
  let file;
  let size;
  let contentType = 'video/mp4';
  try {
    const url = new URL(request.url);
    const parts = url.pathname.split('/');
    if (url.host !== 'library') return new Response(null, { status: 404, headers: cors });
    if (parts.length === 4 && parts[1] === 'thumb' && typeof resolveThumbnail === 'function') {
      file = resolveThumbnail(decodeURIComponent(parts[3]), parts[2]);
      size = fs.statSync(file).size;
      contentType = 'image/png';
    } else if (parts.length === 3) {
      file = resolveVideo(decodeURIComponent(parts[2]), parts[1]);
      size = fs.statSync(file).size;
    } else {
      return new Response(null, { status: 404, headers: cors });
    }
  } catch {
    return new Response(null, { status: 404, headers: cors });
  }
  let start = 0;
  let end = size - 1;
  const range = request.headers.get('range');
  const headers = { ...cors, 'Accept-Ranges': 'bytes', 'Content-Type': contentType };
  if (range !== null) {
    const match = /^bytes=(\d*)-(\d*)$/i.exec(range);
    const invalid = () => new Response(null, { status: 416, headers: { ...cors, 'Content-Range': 'bytes */' + size } });
    if (!match || (!match[1] && !match[2]) || !size) return invalid();
    if (match[1]) {
      start = Number(match[1]);
      if (match[2]) end = Math.min(end, Number(match[2]));
    } else {
      start = Math.max(0, size - Number(match[2]));
    }
    if (!Number.isSafeInteger(start) || start > end) return invalid();
    headers['Content-Range'] = 'bytes ' + start + '-' + end + '/' + size;
  }
  headers['Content-Length'] = String(end - start + 1);
  const body = request.method === 'HEAD' || !size ? null : Readable.toWeb(fs.createReadStream(file, { start, end }));
  return new Response(body, { status: range === null ? 200 : 206, headers });
}

module.exports = { createLibrary, mediaResponse, youtubeIdFromUrl };
