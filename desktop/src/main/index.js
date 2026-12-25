const { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, powerMonitor, protocol, safeStorage, session, shell } = require('electron');
const { execFile, spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { createInterface } = require('node:readline');
const { pathToFileURL } = require('node:url');
const { promisify } = require('node:util');
const { createLibrary, mediaResponse } = require('./library');
const { createExplainerPreviews } = require('./explainer-preview');
const { createGenerationQueue } = require('./generation');
const { createAutomation } = require('./automation');
const { createChat } = require('./chat');
const { createPublishing } = require('./publishing');
const { resolveSources } = require('./source-info');
const runFile = promisify(execFile);

// Root of the desktop package: desktop/ in development, app.asar when packaged.
const appRoot = path.resolve(__dirname, '..', '..');
// PIXELHACK_DIST lets development builds be tested from a separate output folder. Ignored in packaged builds.
const index = !app.isPackaged && process.env.PIXELHACK_DIST
  ? path.join(path.resolve(process.env.PIXELHACK_DIST), 'index.html')
  : path.join(appRoot, 'dist', 'index.html');
// The Python engine folder: a sibling of desktop/ in the repository, or a folder near the packaged executable.
const engineName = 'engine';
const sources = new Set();
const publishingIds = new Set();
const videoExtensions = ['mp4', 'mov', 'mkv', 'webm', 'm4v', 'avi', 'mpeg', 'mpg'];
const validProviderId = id => typeof id === 'string' && /^[a-z][a-z0-9-]{0,31}$/.test(id);
const externalHosts = new Set([
  'youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be', 'studio.youtube.com',
  'zernio.com', 'www.zernio.com', 'docs.zernio.com',
  'accounts.google.com', 'console.cloud.google.com',
  'developers.facebook.com', 'business.facebook.com',
  'facebook.com', 'www.facebook.com', 'm.facebook.com', 'fb.watch'
]);
// Height of the title bar strip the renderer draws (.titlebar in src/renderer/styles/shell.css reads it back as
// env(titlebar-area-height)). Each OS centres its window controls in it.
const titleBarHeight = 32;
// How long quitting waits for Autopilot to finish writing its settings.
const QUIT_SAVE_MS = 3000;
// Settings are written to <name>.json.<uuid>.tmp and then renamed. A file left over from an
// interrupted write is only removed once it is old enough that no write can still be using it.
const STALE_TEMP = /\.json\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.tmp$/i;
const STALE_TEMP_MS = 10 * 60_000;
let activeWindow;
const automatedJobs = new Map();
const generation = createGenerationQueue({
  onStart: id => {
    const job = automatedJobs.get(id);
    if (job) {
      job.startedAt = Date.now();
      sendToWindow('studio:automated-job', job);
    } else sendToWindow('studio:generation-started', id);
  },
  onLog: (id, chunk) => {
    const job = automatedJobs.get(id);
    if (job) job.log = (job.log + chunk).slice(-20000);
    sendToWindow('studio:log', id, chunk);
    automation?.onJobLog(id, chunk);
  }
});
let automation;
let deletion;
let stopWatching;

// The app used to be called ViralClip Studio. On the first launch under the new name, move that version's data
// folder (settings, publishing profiles, Autopilot, caches) into the new one. Chromium writes "Local State" there
// only after it has run once, so its absence means nothing of the new app's would be overwritten.
function adoptPreviousUserData() {
  const current = app.getPath('userData');
  const previous = path.join(app.getPath('appData'), 'ViralClip Studio');
  if (current === previous || !fs.existsSync(previous) || fs.existsSync(path.join(current, 'Local State'))) return;
  try {
    fs.mkdirSync(current, { recursive: true });
    for (const name of fs.readdirSync(previous)) {
      if (!fs.existsSync(path.join(current, name))) fs.renameSync(path.join(previous, name), path.join(current, name));
    }
  } catch (error) {
    console.error('Could not move data from the ViralClip Studio folder:', error.message);
    return;
  }
  try { fs.rmdirSync(previous); } catch { /* Something was left behind; keep the folder. */ }
}

// Test instances can run next to the real app with their own settings.
// This must happen before the single-instance lock, which is keyed on this folder.
if (process.env.PIXELHACK_USER_DATA) app.setPath('userData', path.resolve(process.env.PIXELHACK_USER_DATA));
else adoptPreviousUserData();

protocol.registerSchemesAsPrivileged([{
  scheme: 'clip-media',
  privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true, corsEnabled: true }
}]);

function findEngine() {
  if (process.env.PIXELHACK_ENGINE_DIR) return path.resolve(process.env.PIXELHACK_ENGINE_DIR);
  if (!app.isPackaged) return path.resolve(appRoot, '..', engineName);
  for (const start of [process.env.PORTABLE_EXECUTABLE_DIR, path.dirname(app.getPath('exe'))].filter(Boolean)) {
    let current = start;
    for (let depth = 0; depth <= 3; depth++) {
      const candidate = path.join(current, engineName);
      if (fs.existsSync(path.join(candidate, 'autoclipper.py'))) return candidate;
      current = path.dirname(current);
    }
  }
  return path.join(app.getPath('userData'), 'engine');
}

function youtubeVideoId(source) {
  try {
    const url = new URL(source);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.port) return '';
    const videoId = /^[\w-]{11}$/;
    let id;
    if (url.hostname === 'youtu.be') id = url.pathname.slice(1).replace(/\/$/, '');
    else if (['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com'].includes(url.hostname)) {
      id = url.pathname === '/watch' ? url.searchParams.get('v') : /^\/(shorts|live|embed)\/([\w-]{11})\/?$/.exec(url.pathname)?.[2];
    }
    return id && videoId.test(id) ? id : '';
  } catch {
    return '';
  }
}
const isYouTubeVideo = source => Boolean(youtubeVideoId(source));

// Returns the normalised address of a link the app may open in the browser, or throws.
function externalUrl(value) {
  if (typeof value !== 'string' || value.length > 2048) throw new Error('Enter a valid web address.');
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error('Enter a valid web address that starts with https://.');
  }
  const trustedHost = externalHosts.has(url.hostname);
  if (url.protocol !== 'https:' || url.username || url.password || url.port || !trustedHost) {
    throw new Error('Only trusted https links (YouTube, Google, Meta, or Zernio) can be opened from 2PixelHack.');
  }
  return url.href;
}

function sendToWindow(channel, ...args) {
  if (!activeWindow || activeWindow.isDestroyed() || activeWindow.webContents.isDestroyed()) return;
  activeWindow.webContents.send(channel, ...args);
}

function generatorRuntime(engineDir) {
  const scripts = app.isPackaged
    ? [path.join(process.resourcesPath, 'engine', 'autoclipper.py')]
    : [path.join(engineDir, 'autoclipper.py'), path.resolve(appRoot, '..', engineName, 'autoclipper.py')];
  const script = scripts.find(file => fs.existsSync(file));
  if (!script) throw new Error('The clip generator could not be found.');
  const pythonSubpath = process.platform === 'win32' ? ['Scripts', 'python.exe'] : ['bin', 'python'];
  const virtualPython = ['venv', '.venv'].map(dir => path.join(engineDir, dir, ...pythonSubpath)).find(file => fs.existsSync(file));
  const python = virtualPython || (process.platform === 'win32' ? 'python' : 'python3');
  const env = { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' };
  if (virtualPython) {
    const pathKey = Object.keys(env).find(key => key.toLowerCase() === 'path') || 'PATH';
    env[pathKey] = path.dirname(virtualPython) + path.delimiter + (env[pathKey] || '');
  }
  return { python, script, env };
}

function explainerRuntime(engineDir) {
  const { python, script: clipScript, env } = generatorRuntime(engineDir);
  const script = path.join(path.dirname(clipScript), 'explainer.py');
  if (!fs.existsSync(script)) throw new Error('The AI Explainer engine could not be found.');
  return { python, script, env, presetsPath: path.join(path.dirname(clipScript), 'explainer-presets.json') };
}

function checkedExplainerOptions(engineDir, raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Invalid explainer settings.');
  const { presetsPath } = explainerRuntime(engineDir);
  const presets = JSON.parse(fs.readFileSync(presetsPath, 'utf8'));
  const provider = String(raw.provider || '').trim();
  const seoProvider = String(raw.seoProvider || provider).trim();
  if (!validProviderId(provider)) throw new Error('Choose a generation AI CLI.');
  if (!validProviderId(seoProvider)) throw new Error('Choose an SEO AI CLI.');
  const category = String(raw.category || 'ai').trim();
  if (!presets.categories.some(c => c.id === category)) throw new Error('Choose a valid explainer category.');
  const format = String(raw.format || 'short').trim();
  if (!Object.hasOwn(presets.formats, format)) throw new Error('Choose a valid explainer format.');
  const rawStyle = String(raw.style || raw.theme || '').trim();
  const legacyThemes = new Set(['studio-cream', 'editorial-dark', 'terminal-tech', 'finance-ledger', 'paper-editorial']);
  if (rawStyle && rawStyle !== presets.film?.id && !Object.hasOwn(presets.themes, rawStyle) && !legacyThemes.has(rawStyle)) {
    throw new Error('Choose a valid visual style.');
  }
  const renderMode = ['study', 'film', 'director'].includes(raw.renderMode)
    ? raw.renderMode
    : rawStyle === 'visual-study' ? 'study'
    : rawStyle === presets.film?.id ? 'film'
    : 'fast';
  const style = renderMode === 'study' ? 'visual-study' : renderMode === 'film' ? presets.film.id : rawStyle;
  const theme = style;
  if (renderMode === 'film' && format === 'long') throw new Error('3D films are vertical shorts. Choose Short or Quick.');
  if (renderMode === 'study' && format === 'long') throw new Error('Visual studies are vertical shorts. Choose 30 seconds or 1 minute.');
  const presenter = ['explainer-guy', 'orb-bot', 'none'].includes(raw.presenter) ? raw.presenter : 'explainer-guy';
  const soundDesign = ['studio', 'sfx-only', 'voice-only'].includes(raw.soundDesign) ? raw.soundDesign : 'studio';
  const language = ['en', 'hi'].includes(raw.language) ? raw.language : 'en';
  const rawVoiceId = String(raw.voiceId || '').trim().slice(0, 96);
  const legacyVoices = new Set([
    'en-us-andrew', 'en-us-brian', 'en-us-ava', 'en-in-neerja', 'hi-in-swara',
    'caramel:female', 'kokoro:blend:liora', 'kokoro:blend:eve', 'kokoro:blend:nova', 'kokoro:af_bella', 'kokoro:hf_alpha'
  ]);
  const lockedFemaleLegacy = new Set(['en-us-ava', 'en-in-neerja', 'hi-in-swara', 'caramel:female', 'kokoro:blend:liora', 'kokoro:blend:eve', 'kokoro:blend:nova', 'kokoro:af_bella', 'kokoro:hf_alpha']);
  const validVoice = !rawVoiceId || rawVoiceId.startsWith('voicestudio:') || legacyVoices.has(rawVoiceId) || presets.voices.some(v => v.id === rawVoiceId);
  if (!validVoice) throw new Error('Choose a valid voice.');
  const voiceId = lockedFemaleLegacy.has(rawVoiceId) ? 'kokoro:af_heart' : rawVoiceId;
  const captions = ['kinetic', 'clean', 'off'].includes(raw.captions) ? raw.captions : 'kinetic';
  const quality = ['draft', 'looks', 'delivery'].includes(raw.quality) ? raw.quality : 'looks';
  const topic = String(raw.topic || '').trim().slice(0, 200);
  const niche = String(raw.niche || '').trim().slice(0, 100);
  const notes = String(raw.notes || '').trim().slice(0, 3000);
  const sourceUrl = String(raw.sourceUrl || '').trim().slice(0, 500);
  if (sourceUrl && !/^https?:\/\/\S+$/i.test(sourceUrl)) throw new Error('Source URL must start with https://.');
  const researchContext = raw.researchContext && typeof raw.researchContext === 'object' && !Array.isArray(raw.researchContext)
    ? raw.researchContext
    : undefined;
  const storyboard = raw.storyboard && typeof raw.storyboard === 'object' && !Array.isArray(raw.storyboard) ? raw.storyboard : undefined;
  const recent = (list, most, length) => Array.isArray(list) ? list.filter(text => typeof text === 'string').slice(0, most).map(text => text.slice(0, length)) : [];
  const recentTitles = recent(raw.recentTitles, 30, 120);
  const recentComments = recent(raw.recentComments, 10, 200);
  // A stopped film or study continues in the folder of the job that started it.
  const resumeJob = ['film', 'study'].includes(renderMode) && /^[a-f0-9]{32}$/.test(raw.resumeJob || '') ? raw.resumeJob : '';
  return {
    provider, seoProvider, category, format, style, theme, renderMode, presenter, soundDesign, language, voiceId,
    captions, quality, topic, niche, notes,
    ...(sourceUrl && { sourceUrl }),
    ...(researchContext && { researchContext }),
    ...(storyboard && { storyboard }),
    ...(recentTitles.length && { recentTitles }),
    ...(recentComments.length && { recentComments }),
    ...(resumeJob && { resumeJob })
  };
}

const TOPICS_MS = 8 * 60_000; // evidence, ideas and a web check of each
const FILM_SCRIPT_MS = 40 * 60_000; // research, writing and an editor's pass, or a listener's for a study
const studioTasks = new Map();

/** Runs one studio question to the end: its JSON answer comes back, its status lines go to the window as they appear. */
function studioTask(engineDir, name, args, { timeout, onStatus = () => {} }) {
  if (studioTasks.has(name)) throw new Error('This is already running. Wait for it to finish.');
  const { python, script, env } = explainerRuntime(engineDir);
  return new Promise((resolve, reject) => {
    const child = spawn(python, [script, ...args], {
      cwd: engineDir, env, windowsHide: true, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe']
    });
    const task = { child, stopped: '' };
    studioTasks.set(name, task);
    let out = '', errors = '', partial = '';
    const timer = setTimeout(() => stopStudioTask(name, 'This took too long and was stopped. Try again.'), timeout);
    child.stdout.setEncoding('utf8').on('data', chunk => { out += chunk; });
    child.stderr.setEncoding('utf8').on('data', chunk => {
      errors = (errors + chunk).slice(-4000);
      const lines = (partial + chunk).split(/\r?\n/);
      partial = lines.pop();
      for (const line of lines) if (line.startsWith('Explainer status: ')) onStatus(line.slice(18));
    });
    child.once('error', error => { clearTimeout(timer); studioTasks.delete(name); reject(error); });
    child.once('close', code => {
      clearTimeout(timer);
      studioTasks.delete(name);
      if (task.stopped) return reject(new Error(task.stopped));
      if (code !== 0) {
        const detail = errors.trim().split('\n').filter(line => line && !line.startsWith('Explainer status: ')).at(-1)?.replace(/^Explainer generation failed:\s*/i, '');
        return reject(new Error(detail || 'The studio engine stopped before it finished.'));
      }
      try { resolve(JSON.parse(out)); } catch { reject(new Error('The studio engine returned an unreadable answer. Try again.')); }
    });
  });
}

function stopStudioTask(name, reason = 'CANCELLED') {
  const task = studioTasks.get(name);
  if (!task || task.stopped) return false;
  task.stopped = reason;
  try {
    if (process.platform === 'win32') task.child.kill();
    else process.kill(-task.child.pid, 'SIGKILL'); // the AI tool it started belongs to the same group
  } catch (error) { if (error.code !== 'ESRCH') throw error; }
  return true;
}

function generateExplainer(engineDir, readyDir, jobId, rawOptions, preview = false) {
  const options = checkedExplainerOptions(engineDir, rawOptions);
  if (!options.topic && !options.sourceUrl && !options.storyboard) throw new Error('Enter a topic, source URL, or draft a storyboard first.');
  const { python, script, env } = explainerRuntime(engineDir);
  const serialized = JSON.stringify(options);
  if (serialized.length > 98304) throw new Error('Storyboard payload is too large.');
  const args = ['-u', script, '--job-id', jobId, '--output-dir', path.join(engineDir, 'output'), '--options', serialized];
  if (preview) args.push('--preview-render');
  return generation.submit(jobId, { python, args, cwd: engineDir, env, readyDir });
}

function checkedSource(source) {
  if (typeof source !== 'string') throw new Error('Choose a video or enter a YouTube video URL.');
  source = source.trim();
  if (isYouTubeVideo(source) || (sources.has(source) && fs.statSync(source, { throwIfNoEntry: false })?.isFile())) return source;
  throw new Error('Use a YouTube video link or choose a local video file.');
}

function generate(engineDir, readyDir, jobId, source, count, provider, language, seoProvider = provider, length = 'auto', options = {}) {
  if (count !== 'auto' && (!Number.isInteger(count) || count < 1 || count > 10)) {
    throw new Error('Choose Auto or enter a clip count from 1 to 10.');
  }
  source = checkedSource(source);
  if (!validProviderId(provider) || !['hi', 'en', 'auto'].includes(language)) {
    throw new Error('Choose a generation CLI and a source language.');
  }
  if (!validProviderId(seoProvider)) throw new Error('Choose an SEO CLI.');
  const { python, script, env } = generatorRuntime(engineDir);
  const presets = require(path.join(path.dirname(script), 'generation-presets.json'));
  if (typeof length !== 'string' || !Object.hasOwn(presets.lengths, length)) throw new Error('Choose a clip length.');
  if (!options || typeof options !== 'object' || Array.isArray(options)) throw new Error('Invalid generation settings.');
  if (options.mode !== undefined && !['auto', 'manual'].includes(options.mode)) throw new Error('Choose a clip mode.');
  if (options.mode === 'manual' && (!Array.isArray(options.ranges) || options.ranges.length !== count ||
      options.ranges.some(pair => !Array.isArray(pair) || pair.length !== 2 || !pair.every(Number.isSafeInteger) || pair[0] < 0 || pair[0] >= pair[1]))) {
    throw new Error('Enter valid start and end times for each manual clip.');
  }
  if (options.layout !== undefined && !presets.layouts.includes(options.layout)) throw new Error('Choose a layout.');
  if (options.orientation !== undefined && !presets.orientations.includes(options.orientation)) throw new Error('Choose a source orientation.');
  if (options.subtitles !== undefined && !presets.subtitles.some(style => style.id === options.subtitles)) throw new Error('Choose a subtitle style.');
  const serialized = JSON.stringify(options);
  if (serialized.length > 4096) throw new Error('Invalid generation settings.');
  const args = ['-u', script, source, '--provider', provider, '--source-language', language,
    '--clips', String(count), '--length', length, '--job-id', jobId, '--output-dir', path.join(engineDir, 'output'), '--options', serialized];
  if (seoProvider !== provider) args.push('--seo-provider', seoProvider);
  return generation.submit(jobId, { python, args, cwd: engineDir, env, readyDir });
}

async function inspectSource(engineDir, source, previewAt) {
  source = checkedSource(source);
  if (previewAt !== undefined && (!Number.isFinite(previewAt) || previewAt < 0)) throw new Error('Choose a valid preview time.');
  const { python, script, env } = generatorRuntime(engineDir);
  const args = [script, '--inspect-source'];
  if (previewAt !== undefined) args.push('--preview-at', String(previewAt));
  try {
    const { stdout } = await runFile(python, [...args, source], { cwd: engineDir, env, windowsHide: true, timeout: 25000 });
    return JSON.parse(stdout);
  } catch (error) {
    const detail = error.stderr?.trim().split('\n').filter(Boolean).at(-1)?.replace(/^ERROR:\s*/i, '');
    throw new Error(detail || 'Could not read the source video.');
  }
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 760, minHeight: 560,
    backgroundColor: '#000000', autoHideMenuBar: true, show: false,
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#00000000', symbolColor: '#f4f4f4', height: titleBarHeight },
    icon: path.join(appRoot, 'resources', process.platform === 'win32' ? 'icon.ico' : 'icon.png'),
    webPreferences: { preload: path.join(appRoot, 'src', 'preload', 'index.js'), sandbox: true, contextIsolation: true, nodeIntegration: false }
  });
  activeWindow = win;
  win.removeMenu();
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', event => event.preventDefault());
  win.once('ready-to-show', () => win.show());
  void automation?.resume().catch(error => console.error('Could not resume Autopilot:', error));
  let closeAfterDeletion = false;
  win.on('close', event => {
    if (deletion) {
      event.preventDefault();
      if (!closeAfterDeletion) {
        closeAfterDeletion = true;
        const close = () => {
          closeAfterDeletion = false;
          if (!win.isDestroyed()) win.close();
        };
        deletion.done.then(close, close);
      }
      return;
    }
    const autopilot = automation?.active();
    if (generation.size || publishingIds.size || autopilot) {
      const [message, detail] = publishingIds.size
        ? ['A clip is being published.', 'If you quit now, check the destination platform before trying again.']
        : generation.size
          ? ['Clip generation is in progress.', 'Quitting will stop running and queued jobs.' + (autopilot ? ' Autopilot resumes when you open 2PixelHack again.' : '')]
          : ['Autopilot is on.', 'Quitting pauses Autopilot. It resumes when you open 2PixelHack again.'];
      const choice = dialog.showMessageBoxSync(win, {
        type: 'question', buttons: ['Keep 2PixelHack open', 'Quit 2PixelHack'], defaultId: 0, cancelId: 0, message, detail
      });
      if (choice === 0) event.preventDefault();
    }
  });
  win.once('closed', () => { activeWindow = undefined; sources.clear(); });
  win.loadFile(index).catch(error => dialog.showErrorBox('Could not open 2PixelHack', error.message));
}

// The renderer is a hash-routed single page, so its frame URL is index.html plus a "#/..." fragment.
const indexUrl = pathToFileURL(index).href;
function isAppUrl(raw) {
  try {
    const url = new URL(raw);
    url.hash = '';
    url.search = '';
    return url.href === indexUrl;
  } catch { return false; }
}

// Ranks channel uploads and searches for Autopilot. The engine prints one JSON object.
async function findVideos(engineDir, options, { signal, onProgress }) {
  const { python, script, env } = generatorRuntime(engineDir);
  const result = runFile(python, ['-u', script, '--find-videos', '--options', JSON.stringify(options)], {
    cwd: engineDir, env, windowsHide: true, signal, killSignal: 'SIGKILL', timeout: 90_000, maxBuffer: 8 * 1024 * 1024
  });
  const lines = createInterface({ input: result.child.stderr });
  lines.on('line', line => {
    if (line.startsWith('Finder progress: ')) onProgress(line.slice(17));
  });
  try {
    const { stdout } = await result;
    return JSON.parse(stdout);
  } catch (error) {
    if (signal.aborted) throw new Error('Search cancelled.');
    if (error.killed) throw new Error('Searching YouTube took too long. Try fewer searches or use channel links.');
    const detail = error.stderr?.split('\n').findLast(line => line.startsWith('ERROR: '));
    throw new Error(detail || 'Could not search YouTube. Check your connection and try again.');
  } finally {
    lines.close();
  }
}

async function removeStaleTemps(dir) {
  const entries = await fs.promises.readdir(dir, { withFileTypes: true }).catch(() => []);
  const cutoff = Date.now() - STALE_TEMP_MS;
  for (const entry of entries) {
    if (!entry.isFile() || !STALE_TEMP.test(entry.name)) continue;
    const file = path.join(dir, entry.name);
    try {
      if ((await fs.promises.stat(file)).mtimeMs < cutoff) await fs.promises.rm(file, { force: true });
    } catch (error) {
      console.warn('Could not remove a leftover settings file:', error.message);
    }
  }
}

// Clips being published are locked against moves and deletion, whoever started the post.
async function guardedPublish(id, publish) {
  if (publishingIds.has(id)) throw new Error('This clip is already being published.');
  if (deletion?.ids.has(id)) throw new Error('This clip is being moved to Trash.');
  publishingIds.add(id);
  try { return await publish(); }
  finally { publishingIds.delete(id); }
}

function registerHandlers(engineDir, library) {
  const chat = createChat({ runtime: () => generatorRuntime(engineDir), validProvider: validProviderId, youtubeVideoId });
  const { publishClip, retryPublishingJob, reschedulePublishingJob, cancelPublishingJob, ...publishing } = createPublishing({
    engineDir, storage: app.getPath('userData'), safeStorage, ...library,
    openExternal: url => shell.openExternal(externalUrl(url)),
    notifyJobs: () => sendToWindow('studio:publishing-jobs-changed')
  });
  const previews = createExplainerPreviews(path.join(engineDir, 'output'), library.folder('ready'),
    (id, dir, options) => {
      sendToWindow('studio:preview-started', id);
      return generateExplainer(engineDir, dir, id, options, true);
    });
  protocol.handle('clip-media', request => mediaResponse(request, (id, status) =>
    status === 'preview' ? previews.resolve(id) : library.resolveVideo(id, status), library.resolveThumbnail));
  app.once('will-quit', () => {
    previews.clear();
    for (const name of studioTasks.keys()) stopStudioTask(name);
  });
  let presets = { lengths: {}, subtitles: [] };
  try {
    presets = require(path.join(path.dirname(generatorRuntime(engineDir).script), 'generation-presets.json'));
  } catch (error) {
    console.warn('Autopilot could not load the generation presets:', error.message);
  }
  automation = createAutomation({
    storage: app.getPath('userData'), presets,
    findVideos: (options, controls) => findVideos(engineDir, options, controls),
    async researchExplainerTopics(options) {
      const checked = checkedExplainerOptions(engineDir, { ...options, topic: options?.topic || 'research' });
      return studioTask(engineDir, 'autopilot-topics', ['--research-topics', '--options', JSON.stringify({ ...checked, count: options?.count || 5 })], { timeout: TOPICS_MS });
    },
    async generateExplainer(id, options, { label, autopilot }) {
      const job = {
        id, kind: 'explainer', source: 'explainer:' + label, label, autopilot, count: 1,
        provider: options.provider, language: options.language, seoProvider: options.seoProvider || options.provider,
        length: options.format || 'short', options,
        queuedAt: Date.now(), startedAt: 0, endedAt: 0, log: '', error: ''
      };
      automatedJobs.set(id, job);
      sendToWindow('studio:automated-job', job);
      try {
        return await generateExplainer(engineDir, library.folder('ready'), id, options);
      } catch (error) {
        job.error = error.message || String(error);
        throw error;
      } finally {
        job.endedAt = Date.now();
        sendToWindow('studio:automated-job', job);
      }
    },
    async generate(id, source, count, provider, language, seoProvider, length, options, { label, autopilot }) {
      const job = {
        id, kind: 'url', source, label, autopilot, count, provider, language, seoProvider, length, options,
        queuedAt: Date.now(), startedAt: 0, endedAt: 0, log: '', error: ''
      };
      automatedJobs.set(id, job);
      sendToWindow('studio:automated-job', job);
      try {
        return await generate(engineDir, library.folder('ready'), id, source, count, provider, language, seoProvider, length, options);
      } catch (error) {
        job.error = error.message || String(error);
        throw error;
      } finally {
        job.endedAt = Date.now();
        sendToWindow('studio:automated-job', job);
      }
    },
    cancel: jobId => generation.cancel(jobId),
    listClips: () => library.listClips(),
    accounts: () => publishing.accounts(),
    publishingJobs: () => publishing.publishingJobs(),
    cancelPublishingJob: request => guardedPublish(request.clipId, () => cancelPublishingJob(request)),
    youtubeLearning: (...args) => publishing.youtubeLearning(...args),
    youtubeHistory: (...args) => publishing.youtubeHistory(...args),
    publish: (id, platforms, details, profileId, scheduleDate, connectionId) =>
      guardedPublish(id, () => publishClip(id, platforms, details, profileId, connectionId, { scheduleDate, automated: true })),
    notify: snapshot => sendToWindow('studio:autopilot', snapshot)
  });
  const methods = {
    async listClips() {
      if (deletion) await deletion.done.catch(() => {});
      return library.listClips();
    },
    async openFolder(status) {
      const error = await shell.openPath(library.folder(status));
      if (error) throw new Error(error);
    },
    revealClip(id, status) {
      // resolveVideo rejects anything that is not a known status and a plain clip id.
      shell.showItemInFolder(library.resolveVideo(id, status));
    },
    async openExternal(url) {
      await shell.openExternal(externalUrl(url));
    },
    openYouTubeStudio: () => shell.openExternal('https://studio.youtube.com/'),
    chat,
    resolveSources(ids) {
      if (!Array.isArray(ids)) throw new Error('Invalid video list.');
      return resolveSources(ids);
    },
    moveClip(id, from, to) {
      if (publishingIds.has(id)) throw new Error('This clip is being published.');
      if (deletion?.ids.has(id)) throw new Error('This clip is being moved to Trash.');
      return library.moveClip(id, from, to);
    },
    async deleteClips(targets, sourceKey = null) {
      if (!Array.isArray(targets) || !targets.length || targets.some(clip => typeof clip?.id !== 'string')) {
        throw new Error('Invalid clip selection.');
      }
      if (deletion) throw new Error('A deletion is already in progress.');
      const ids = new Set(targets.map(clip => clip.id));
      if ([...ids].some(id => publishingIds.has(id))) throw new Error('Wait for publishing to finish, then try again.');
      const done = library.trashClips(targets, sourceKey, file => shell.trashItem(file));
      deletion = { ids, done };
      try { await done; }
      finally { deletion = undefined; }
    },
    async chooseVideo() {
      const { canceled, filePaths } = await dialog.showOpenDialog(activeWindow, {
        title: 'Choose a video', properties: ['openFile'], filters: [{ name: 'Video files', extensions: videoExtensions }]
      });
      if (canceled || !filePaths.length) return null;
      const file = filePaths[0];
      if (!videoExtensions.includes(path.extname(file).slice(1).toLowerCase())) throw new Error('Choose a supported video file.');
      sources.add(file);
      return file;
    },
    async listClis() {
      const { python, script, env } = generatorRuntime(engineDir);
      const { stdout } = await runFile(python, [script, '--list-clis'], {
        cwd: engineDir, env, windowsHide: true, timeout: 15000
      });
      return JSON.parse(stdout);
    },
    async testCli(provider) {
      if (!validProviderId(provider)) throw new Error('Choose an AI CLI to test.');
      const { python, script, env } = generatorRuntime(engineDir);
      try {
        await runFile(python, [script, '--test-cli', provider], {
          cwd: engineDir, env, windowsHide: true, timeout: 50000
        });
      } catch (error) {
        const message = error.stderr?.trim();
        throw new Error(message && !message.includes('\n') ? message : 'Could not test the selected AI CLI.');
      }
    },
    inspectSource: (source, previewAt) => inspectSource(engineDir, source, previewAt),
    generate(jobId, source, count, provider, language, seoProvider, length, options) {
      return generate(engineDir, library.folder('ready'), jobId, source, count, provider, language, seoProvider, length, options);
    },
    explainerPresets() {
      const { presetsPath } = explainerRuntime(engineDir);
      const data = JSON.parse(fs.readFileSync(presetsPath, 'utf8'));
      data.projects = (data.studioProjects || []).map(name => {
        if (!/^[a-z-]+$/.test(name)) throw new Error('Invalid project name.');
        return JSON.parse(fs.readFileSync(path.join(path.dirname(presetsPath), 'studies', name + '.json'), 'utf8'));
      });
      return data;
    },
    async explainerDoctor() {
      const { python, script, env } = explainerRuntime(engineDir);
      const { stdout } = await runFile(python, [script, '--doctor'], {
        cwd: engineDir, env, windowsHide: true, timeout: 45_000
      });
      return JSON.parse(stdout);
    },
    async explainerResearchTopics(rawOptions) {
      const options = checkedExplainerOptions(engineDir, { ...rawOptions, topic: rawOptions?.topic || 'research' });
      return studioTask(engineDir, 'topics', ['--research-topics', '--options', JSON.stringify({ ...options, count: 6 })], { timeout: TOPICS_MS });
    },
    async explainerDraftScript(rawOptions) {
      const options = checkedExplainerOptions(engineDir, rawOptions);
      if (!options.topic && !options.sourceUrl) throw new Error('Enter a topic or source URL to draft an explainer script.');
      return studioTask(engineDir, 'script', ['--script-only', '--options', JSON.stringify(options)], {
        timeout: ['film', 'study'].includes(options.renderMode) ? FILM_SCRIPT_MS : 250_000,
        onStatus: text => sendToWindow('studio:explainer-status', 'script', text)
      });
    },
    explainerInstallVoice: () => studioTask(engineDir, 'voice', ['--install-voice'], {
      timeout: 2 * 60 * 60_000, onStatus: text => sendToWindow('studio:explainer-status', 'voice', text)
    }),
    explainerStop: name => stopStudioTask(name),
    /** The director of a film or study reads the wishes, changes it and replaces the video of the same clip. */
    explainerReviseFilm(jobId, clipId, rawNotes) {
      const notes = String(rawNotes || '').trim().slice(0, 2000);
      if (notes.length < 4) throw new Error('Say what should change.');
      const [status, video] = ['ready', 'completed'].flatMap(name => {
        try { return [[name, library.resolveVideo(clipId, name)]]; } catch { return []; }
      })[0] || [];
      if (!video) throw new Error('Clip no longer exists.');
      const { python, script, env } = explainerRuntime(engineDir);
      const args = ['-u', script, '--job-id', jobId, '--revise', video.replace(/\.mp4$/i, '_meta.json'), '--notes=' + notes];
      return generation.submit(jobId, { python, args, cwd: engineDir, env, readyDir: library.folder(status) });
    },
    explainerGenerate(jobId, rawOptions) {
      return generateExplainer(engineDir, library.folder('ready'), jobId, rawOptions);
    },
    async explainerFrames(rawOptions) {
      const options = checkedExplainerOptions(engineDir, rawOptions);
      const { python, script, env } = explainerRuntime(engineDir);
      const payload = JSON.stringify(options);
      if (payload.length > 98304) throw new Error('Storyboard payload is too large.');
      try {
        const { stdout } = await runFile(python, [script, '--frames-only', '--options', payload], {
          cwd: engineDir, env, windowsHide: true, timeout: 150000, maxBuffer: 8 * 1024 * 1024
        });
        return JSON.parse(stdout.trimEnd().split('\n').at(-1));
      } catch (error) {
        throw new Error(error.stderr?.trim().split('\n').at(-1) || 'Could not check the scene frames.');
      }
    },
    explainerPreviewRender: options => previews.build(options),
    explainerSavePreview: token => previews.save(token),
    explainerDiscardPreview: token => previews.discard(token),
    async explainerScoreHook(text) {
      const { python, script, env } = explainerRuntime(engineDir);
      const { stdout } = await runFile(python, [script, '--score-hook', '--options',
        JSON.stringify({ text: String(text || '').slice(0, 500) })], { cwd: engineDir, env, timeout: 15000 });
      return JSON.parse(stdout);
    },
    async explainerPreviewVoice(rawOptions = {}) {
      const { python, script, env } = explainerRuntime(engineDir);
      const rawVoice = String(rawOptions?.voiceId || 'kokoro:af_heart').trim().slice(0, 96);
      const voiceId = ['caramel:female', 'kokoro:blend:liora', 'kokoro:blend:eve', 'kokoro:blend:nova', 'kokoro:af_bella', 'kokoro:hf_alpha'].includes(rawVoice) ? 'kokoro:af_heart' : rawVoice;
      const language = ['en', 'hi'].includes(rawOptions?.language) ? rawOptions.language : 'en';
      const format = ['short', 'quick', 'long'].includes(rawOptions?.format) ? rawOptions.format : 'short';
      const text = String(rawOptions?.text || '').trim().slice(0, 260);
      const topic = String(rawOptions?.topic || '').trim().slice(0, 140);
      try {
        const { stdout } = await runFile(python, [
          script, '--preview-voice', '--options', JSON.stringify({ voiceId, language, format, text, topic })
        ], { cwd: engineDir, env, windowsHide: true, timeout: 90_000, maxBuffer: 8 * 1024 * 1024 });
        return JSON.parse(stdout);
      } catch (error) {
        const detail = error.stderr?.trim().split('\n').filter(Boolean).at(-1)?.replace(/^Explainer generation failed:\s*/i, '');
        throw new Error(detail || 'Could not generate a voice preview.');
      }
    },
    async explainerLaunchVoiceStudio() {
      if (process.platform === 'darwin') {
        const appPaths = ['/Applications/VoiceStudio.app', path.join(app.getPath('home'), 'Applications', 'VoiceStudio.app')];
        const found = appPaths.find(p => fs.existsSync(p));
        if (found) {
          const err = await shell.openPath(found);
          if (err) throw new Error(err);
          return { opened: true, path: found };
        }
      }
      await shell.openExternal('https://github.com/debpalash/voicestudio');
      return { opened: false, url: 'https://github.com/debpalash/voicestudio' };
    },
    async explainerOpenProject(projectDir) {
      if (typeof projectDir !== 'string' || !projectDir.trim()) throw new Error('Project folder is unavailable.');
      const root = fs.realpathSync(path.join(engineDir, 'output', 'explainers'));
      const resolved = fs.realpathSync(projectDir);
      if (resolved !== root && !resolved.startsWith(root + path.sep)) {
        throw new Error('Only explainer projects inside the 2PixelHack workspace can be opened.');
      }
      const err = await shell.openPath(resolved);
      if (err) throw new Error(err);
    },
    cancelGeneration: jobId => !automatedJobs.has(jobId) && generation.cancel(jobId),
    automatedJobs: () => Array.from(automatedJobs.values()),
    dismissAutomatedJob: jobId => {
      if (automatedJobs.get(jobId)?.endedAt) automatedJobs.delete(jobId);
    },
    ...publishing,
    // An Autopilot mid-run would fail halfway through scheduling if its profile disappeared.
    async removeProfile(id) {
      const busy = (await automation.list()).profiles.find(item => item.publish?.profileId === id && item.state.running);
      if (busy) throw new Error(`Stop the Autopilot “${busy.name}” first. It is using this profile right now.`);
      return publishing.removeProfile(id);
    },
    async publishClip(id, platforms, details, profileId, connectionId) {
      if (typeof id !== 'string' || !Array.isArray(platforms) || typeof details !== 'object' || details === null) {
        throw new Error('The publish request is incomplete.');
      }
      return guardedPublish(id, () => publishClip(id, platforms, details, profileId, connectionId));
    },
    async retryPublishingJob(request) {
      if (!request || typeof request !== 'object' || Array.isArray(request) || typeof request.clipId !== 'string') {
        throw new Error('The continue request is incomplete.');
      }
      return guardedPublish(request.clipId, async () => {
        const plan = automation
          ? await automation.planManualRetry({
              clipId: request.clipId,
              jobId: typeof request.jobId === 'string' ? request.jobId : '',
              platform: request.platform,
              accountId: request.accountId,
              requestedScheduleDate: request.scheduleDate || null
            })
          : { scheduleDate: request.scheduleDate || null, detailsOverride: {}, autopilotProfileId: null };
        const retried = await retryPublishingJob({
          clipId: request.clipId,
          platform: request.platform,
          accountId: request.accountId,
          scheduleDate: plan.scheduleDate,
          detailsOverride: plan.detailsOverride
        });
        if (automation) {
          await automation.recordManualBooking({
            clipId: retried.clipId,
            jobId: retried.jobId,
            accountId: retried.accountId,
            scheduleDate: retried.scheduleDate,
            profileId: plan.autopilotProfileId,
            publishingProfileId: retried.profileId,
            sourceId: retried.sourceId,
            title: retried.title
          }).catch(error => {
            console.warn('Could not sync continued publishing job to Autopilot:', error.message);
          });
        }
        return retried;
      });
    },
    async reschedulePublishingJob(request) {
      if (!request || typeof request !== 'object' || Array.isArray(request) || typeof request.clipId !== 'string') {
        throw new Error('The reschedule request is incomplete.');
      }
      const updated = await guardedPublish(request.clipId, () => reschedulePublishingJob(request));
      if (automation) {
        await automation.rescheduleBooking(updated).catch(error => {
          console.warn('Could not sync rescheduled slot to Autopilot:', error.message);
        });
      }
      return updated;
    },
    async cancelPublishingJob(request) {
      if (!request || typeof request !== 'object' || Array.isArray(request) || typeof request.clipId !== 'string') {
        throw new Error('The cancel request is incomplete.');
      }
      const cancelled = await guardedPublish(request.clipId, () => cancelPublishingJob(request));
      if (automation) {
        await automation.releaseBooking(cancelled).catch(error => {
          console.warn('Could not release cancelled slot in Autopilot:', error.message);
        });
      }
      return cancelled;
    },
    autopilotList: () => automation.list(),
    autopilotSave: profile => automation.save(profile),
    autopilotRemove: id => automation.remove(String(id)),
    autopilotStart: id => automation.start(String(id)),
    autopilotStop: id => automation.stop(String(id)),
    autopilotSyncLearning: id => automation.syncLearning(String(id)),
    autopilotRevertOptimization: (id, decisionId) => automation.revertOptimization(String(id), String(decisionId))
  };
  for (const [name, handler] of Object.entries(methods)) {
    ipcMain.handle('studio:' + name, (event, ...args) => {
      if (!activeWindow || event.sender !== activeWindow.webContents ||
          event.senderFrame !== event.sender.mainFrame || !isAppUrl(event.senderFrame.url)) {
        throw new Error('The 2PixelHack window must be open.');
      }
      return handler(...args);
    });
  }
}

function configureMacChrome() {
  if (process.platform !== 'darwin') return;
  // Keep app.getName() as "2PixelHack" so userData and safeStorage stay on the same folder and
  // Keychain entry; only the user-facing dev menu, About panel, and dev .app bundle show "Dev".
  const displayName = app.isPackaged ? app.getName() : `${app.getName()} Dev`;
  if (!app.isPackaged) app.dock?.setIcon(path.join(appRoot, 'resources', 'icon.png'));
  app.setAboutPanelOptions({
    applicationName: displayName,
    applicationVersion: app.getVersion(),
    version: app.isPackaged ? app.getVersion() : 'dev'
  });
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    {
      label: displayName,
      submenu: [
        { role: 'about', label: `About ${displayName}` },
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide', label: `Hide ${displayName}` },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit', label: `Quit ${displayName}` }
      ]
    },
    { role: 'editMenu' },
    { role: 'viewMenu' },
    { role: 'windowMenu' }
  ]));
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (activeWindow?.isMinimized()) activeWindow.restore();
    activeWindow?.focus();
  });
  app.whenReady().then(() => {
    configureMacChrome();
    nativeTheme.themeSource = 'dark';
    session.defaultSession.setPermissionRequestHandler((_contents, _permission, done) => done(false));
    const storage = app.getPath('userData');
    void removeStaleTemps(storage);
    void removeStaleTemps(path.join(storage, 'publish-receipts'));
    const engineDir = findEngine();
    const library = createLibrary(engineDir);
    registerHandlers(engineDir, library);
    createWindow();
    powerMonitor.on('suspend', () => {
      void automation?.suspend();
    });
    powerMonitor.on('resume', () => {
      void automation?.resume().catch(error => console.error('Could not resume Autopilot after wake:', error));
    });
    stopWatching = library.watch(() => sendToWindow('studio:library-changed'));
  });
  // Closing the last window ends the session on every platform.
  app.on('window-all-closed', () => app.quit());
  let quitting = false;
  app.on('will-quit', event => {
    if (quitting) return;
    quitting = true;
    stopWatching?.();
    const saved = automation?.suspend();
    generation.stopAll();
    if (!saved) return;
    // Exiting mid-write would leave a partial autopilot.json.*.tmp behind and lose the last change.
    event.preventDefault();
    Promise.race([saved, new Promise(resolve => setTimeout(resolve, QUIT_SAVE_MS))]).finally(() => app.quit());
  });
}
