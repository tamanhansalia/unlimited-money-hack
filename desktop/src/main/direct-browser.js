// Direct native browser publishing via BrowserSkill (`bsk`) — zero API keys, zero Zernio, works Public today.
// Drives the user's already-logged-in Chrome profile (e.g. `ATX`) for:
// - YouTube Studio native Shorts upload, scheduling, category/tags/playlist, firstComment, and cancel
// - Meta Business Suite native Facebook Reels upload and scheduling

const { execFile, spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { promisify } = require('node:util');

const execFileAsync = promisify(execFile);

const YT_VIDEO_ID = /^[\w-]{11}$/;
const YT_CHANNEL_ID = /^UC[\w-]{22}$/;
const YOUTUBE_CATEGORY_NAMES = {
  '1': 'Film & Animation',
  '2': 'Autos & Vehicles',
  '10': 'Music',
  '15': 'Pets & Animals',
  '17': 'Sports',
  '19': 'Travel & Events',
  '20': 'Gaming',
  '22': 'People & Blogs',
  '23': 'Comedy',
  '24': 'Entertainment',
  '25': 'News & Politics',
  '26': 'Howto & Style',
  '27': 'Education',
  '28': 'Science & Technology',
  '29': 'Nonprofits & Activism'
};

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function resolveExecutable(name, extraPaths = []) {
  const pathDirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  const home = os.homedir();
  const candidates = [
    ...extraPaths,
    ...pathDirs.map(dir => path.join(dir, name)),
    path.join(home, '.local', 'bin', name),
    '/opt/homebrew/bin/' + name,
    '/usr/local/bin/' + name
  ];
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
    } catch { /* try next */ }
  }
  return name;
}

// Chrome stops drawing a page nobody can see, and the publishing tab always sits behind other windows. YouTube
// Studio opens its panels inside requestAnimationFrame, so there they stay half open and "Schedule" does nothing.
// This hands every frame to a timer when the browser does not deliver it.
const KEEP_DRAWING_JS = `
  if (!window.__2pxFrames && typeof window.requestAnimationFrame === 'function') {
    window.__2pxFrames = true;
    const real = window.requestAnimationFrame.bind(window), stop = window.cancelAnimationFrame.bind(window), waiting = new Map();
    let last = 1e9;
    const drop = id => {
      const item = waiting.get(id);
      if (!item) return false;
      waiting.delete(id);
      stop(item.frame);
      clearTimeout(item.timer);
      return true;
    };
    window.requestAnimationFrame = draw => {
      const id = ++last, run = () => { if (drop(id)) draw(performance.now()); };
      waiting.set(id, { frame: real(run), timer: setTimeout(run, document.hidden ? 24 : 250) });
      return id;
    };
    window.cancelAnimationFrame = id => { if (!drop(id)) stop(id); };
  }
`;

const BEFOREUNLOAD_SUPPRESS_JS = `(() => {
  try {${KEEP_DRAWING_JS}} catch {}
  // Clear existing Blink onbeforeunload listener FIRST before locking the setter.
  try { window.onbeforeunload = null; } catch {}
  try {
    Object.defineProperty(window, 'onbeforeunload', {
      get() { return null; },
      set() {},
      configurable: true
    });
  } catch {}
  try {
    const origPD = Event.prototype.preventDefault;
    if (origPD && !origPD.__2pxWrapped) {
      const wrapped = function() {
        if (this && this.type === 'beforeunload') return;
        return origPD.apply(this, arguments);
      };
      wrapped.__2pxWrapped = true;
      Event.prototype.preventDefault = wrapped;
    }
  } catch {}
  try {
    if (typeof BeforeUnloadEvent !== 'undefined') {
      BeforeUnloadEvent.prototype.preventDefault = function() {};
      Object.defineProperty(BeforeUnloadEvent.prototype, 'returnValue', {
        get() { return ''; },
        set() {},
        configurable: true
      });
    }
  } catch {}
  if (!window.__2pxNoUnload) {
    window.__2pxNoUnload = true;
    const origAdd = window.addEventListener.bind(window);
    origAdd('beforeunload', (e) => {
      e.stopImmediatePropagation();
    }, true);
    window.addEventListener = function(type, listener, options) {
      if (String(type || '').toLowerCase() === 'beforeunload') return;
      return origAdd(type, listener, options);
    };
  }
  return 'ok';
})()`;

function defaultRunner() {
  const bskBin = resolveExecutable(process.platform === 'win32' ? 'bsk.exe' : 'bsk');
  const runner = async (args, { timeout = 90_000 } = {}) => {
    try {
      const { stdout, stderr } = await execFileAsync(bskBin, args, {
        timeout,
        maxBuffer: 12 * 1024 * 1024,
        windowsHide: true,
        env: {
          ...process.env,
          PATH: [process.env.PATH, path.join(os.homedir(), '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin']
            .filter(Boolean).join(path.delimiter)
        }
      });
      return { stdout: String(stdout || ''), stderr: String(stderr || '') };
    } catch (error) {
      if (error.code === 'ENOENT') {
        throw new Error('BrowserSkill (`bsk`) was not found. Install BrowserSkill and connect Chrome to use Direct Browser publishing.');
      }
      const detail = String(error.stderr || error.stdout || error.message || '').trim().split('\n')[0];
      throw new Error(detail || 'BrowserSkill command failed.');
    }
  };
  runner.isDefault = true;
  return runner;
}

function extractDialogIds(payload) {
  if (!payload || typeof payload !== 'object') return [];
  const ids = new Set();
  const add = item => {
    if (!item || typeof item !== 'object') return;
    const raw = item.dialog_id ?? item.dialogId ?? item.id;
    if (typeof raw === 'string' && raw.trim()) ids.add(raw.trim());
    else if (typeof raw === 'number' && Number.isFinite(raw)) ids.add(String(raw));
  };
  add(payload);
  add(payload.dialog);
  for (const list of [payload.dialogs, payload.pending, payload.items]) {
    if (Array.isArray(list)) list.forEach(add);
  }
  return [...ids];
}

async function dismissPendingDialogs(scope, run) {
  try {
    const { stdout } = await run(['dialog', 'status', '--scope', scope, '--json'], { timeout: 5_000 });
    const parsed = JSON.parse(String(stdout || '{}'));
    const ids = extractDialogIds(parsed);
    for (const id of ids) {
      await run(['dialog', 'accept', '--scope', scope, id], { timeout: 5_000 }).catch(() => {});
    }
    return ids.length;
  } catch {
    return 0;
  }
}

async function captureMacWindowState() {
  if (process.platform !== 'darwin') return null;
  try {
    const script = `
tell application "System Events"
  set frontProc to first application process whose frontmost is true
  set frontApp to name of frontProc
  set frontBundle to ""
  try
    set frontBundle to bundle identifier of frontProc
  end try
end tell
set chromeIds to ""
set frontChrome to ""
set chromeRunning to "0"
if application "Google Chrome" is running then
  set chromeRunning to "1"
  tell application "Google Chrome"
    if (count of windows) > 0 then
      set frontChrome to (id of window 1 as text)
      set idList to {}
      repeat with w in windows
        set end of idList to (id of w as text)
      end repeat
      set AppleScript's text item delimiters to ","
      set chromeIds to idList as text
    end if
  end tell
end if
return frontApp & linefeed & frontBundle & linefeed & frontChrome & linefeed & chromeIds & linefeed & chromeRunning`;
    const { stdout } = await execFileAsync('/usr/bin/osascript', ['-e', script], { timeout: 2500 });
    const [frontApp = '', frontBundle = '', frontChrome = '', idsRaw = '', runningRaw = '0'] = String(stdout || '').split(/\r?\n/);
    const chromeIds = idsRaw.split(',').map(s => s.trim()).filter(Boolean);
    return {
      frontApp: frontApp.trim(),
      frontBundle: frontBundle.trim(),
      frontChrome: frontChrome.trim(),
      chromeIds,
      chromeRunning: runningRaw.trim() === '1'
    };
  } catch {
    return null;
  }
}

async function keepNewChromeWindowsBehind(beforeState, { restoreOnly = false } = {}) {
  if (process.platform !== 'darwin' || !beforeState) return;
  try {
    const script = `
on run argv
  set frontApp to item 1 of argv
  set frontBundle to item 2 of argv
  set frontChrome to item 3 of argv
  set knownCsv to item 4 of argv
  set restoreOnly to (item 5 of argv) is "1"
  if not restoreOnly and application "Google Chrome" is running then
    tell application "Google Chrome"
      set totalWins to count of windows
      if totalWins > 1 then
        set knownList to {}
        if knownCsv is not "" then
          set AppleScript's text item delimiters to ","
          set knownList to text items of knownCsv
        end if
        repeat with w in (every window)
          set wid to (id of w as text)
          if wid is not in knownList then
            try
              set index of w to totalWins
            end try
          end if
        end repeat
        if frontApp is "Google Chrome" and frontChrome is not "" then
          repeat with w in (every window)
            if (id of w as text) is frontChrome then
              try
                set index of w to 1
              end try
              exit repeat
            end if
          end repeat
        end if
      end if
    end tell
  end if
  if frontApp is not "" and frontApp is not "Google Chrome" then
    try
      tell application "System Events"
        set currentFront to name of first application process whose frontmost is true
        if currentFront is "Google Chrome" then
          if frontBundle is not "" then
            try
              set frontmost of (first application process whose bundle identifier is frontBundle) to true
              return
            end try
          end if
          set frontmost of process frontApp to true
        end if
      end tell
    end try
  end if
end run`;
    await execFileAsync('/usr/bin/osascript', [
      '-e', script, '--',
      beforeState.frontApp || '',
      beforeState.frontBundle || '',
      beforeState.frontChrome || '',
      (beforeState.chromeIds || []).join(','),
      restoreOnly ? '1' : '0'
    ], { timeout: 2500 });
  } catch { /* best-effort backgrounding */ }
}

/** Parse `bsk browsers` table output into connected browser records. */
function parseBrowsersTable(output) {
  const lines = String(output || '').split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const browsers = [];
  let headerIdx = null;
  for (const line of lines) {
    if (/^INSTANCE\b/i.test(line)) {
      const headers = line.split(/\s{2,}/).map(h => h.trim().toUpperCase());
      headerIdx = {
        instance: headers.indexOf('INSTANCE'),
        browser: headers.indexOf('BROWSER'),
        ext: headers.indexOf('EXT'),
        label: headers.indexOf('LABEL'),
        sessions: headers.indexOf('SESSIONS')
      };
      continue;
    }
    if (/^-+$/.test(line) || /^note:/i.test(line)) continue;
    const cols = line.split(/\s{2,}/);
    if (cols.length < 4) continue;
    const pick = (name, fallbackIdx) => {
      const i = headerIdx && headerIdx[name] >= 0 ? headerIdx[name] : fallbackIdx;
      return i >= 0 && i < cols.length ? cols[i] : '';
    };
    const isV07 = !headerIdx && cols.length >= 7;
    const instance = pick('instance', 0);
    const browser = pick('browser', 1);
    const ext = pick('ext', isV07 ? 4 : 2);
    const label = pick('label', isV07 ? 5 : 3);
    const sessions = pick('sessions', isV07 ? 6 : 4);
    const cleanLabel = label && label !== '-' ? label.trim() : '';
    if (!instance.trim()) continue;
    browsers.push({
      instance: instance.trim(),
      browser: browser.trim(),
      ext: ext.trim(),
      label: cleanLabel,
      selector: cleanLabel || instance.trim(),
      sessions: Number(sessions) || 0
    });
  }
  return browsers;
}

async function listBrowsers({ run = defaultRunner() } = {}) {
  const { stdout } = await run(['browsers'], { timeout: 15_000 });
  return parseBrowsersTable(stdout);
}

// bsk 0.7.1 leaves the page text out of a sync reply when nothing changed since the last one, which looks
// like an empty page to findRef. `--full` always sends the text; older versions don't know the flag.
let syncFull = true;

function createBskSession(scope, run) {
  async function sync() {
    const args = ['sync', '--scope', scope, '--json'];
    if (syncFull) {
      try {
        const { stdout } = await run([...args, '--full'], { timeout: 30_000 });
        return JSON.parse(stdout);
      } catch (error) {
        if (!/unexpected argument|unrecognized|unknown (option|argument)/i.test(error?.message || '')) throw error;
        syncFull = false;
      }
    }
    const { stdout } = await run(args, { timeout: 30_000 });
    return JSON.parse(stdout);
  }

  async function nav(url, { waitMs = 2500, waitUntil = 'load' } = {}) {
    await evaluate(BEFOREUNLOAD_SUPPRESS_JS, { unverified: true, timeout: 5_000 }).catch(() => {});
    const s = await sync();
    try {
      await run(['navigate', '--scope', scope, '--context', s.ctx, '--observation', s.obs, '--wait-until', waitUntil, url], { timeout: 45_000 });
    } catch (err) {
      if (/dialog|beforeunload/i.test(err.message || '')) {
        await dismissPendingDialogs(scope, run);
        const s2 = await sync();
        await run(['navigate', '--scope', scope, '--context', s2.ctx, '--observation', s2.obs, '--wait-until', waitUntil, url], { timeout: 45_000 });
      } else {
        throw err;
      }
    }
    if (waitMs > 0) await sleep(waitMs);
    await evaluate(BEFOREUNLOAD_SUPPRESS_JS, { unverified: true, timeout: 5_000 }).catch(() => {});
  }

  async function evaluate(js, { unverified = false, timeout = 30_000 } = {}) {
    if (unverified) {
      try {
        const { stdout } = await run(['evaluate', '--scope', scope, '--unverified', js], { timeout });
        return stdout.trim();
      } catch (err) {
        if (/control context|observation/i.test(err.message || '')) {
          await sync();
          const { stdout } = await run(['evaluate', '--scope', scope, '--unverified', js], { timeout });
          return stdout.trim();
        }
        throw err;
      }
    }
    try {
      const s = await sync();
      const { stdout } = await run(['evaluate', '--scope', scope, '--context', s.ctx, '--observation', s.obs, js], { timeout });
      return stdout.trim();
    } catch (err) {
      if (/explicit current observation|strict observation changed|control context/i.test(err.message || '')) {
        await sync();
        const { stdout } = await run(['evaluate', '--scope', scope, '--unverified', js], { timeout });
        return stdout.trim();
      }
      throw err;
    }
  }

  async function click(target, { waitMs = 900 } = {}) {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const s = await sync();
        await run(['click', '--scope', scope, '--context', s.ctx, '--observation', s.obs, target], { timeout: 25_000 });
        if (waitMs > 0) await sleep(waitMs);
        return;
      } catch (err) {
        if (attempt < 2 && /clock|actionable|observation|control context/i.test(err.message || '')) {
          await sleep(800);
          continue;
        }
        throw err;
      }
    }
  }

  async function fill(target, value, { waitMs = 400, noClear = false } = {}) {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const s = await sync();
        const args = ['fill', '--scope', scope, '--context', s.ctx, '--observation', s.obs];
        if (noClear) args.push('--no-clear');
        args.push('--value', String(value), target);
        await run(args, { timeout: 25_000 });
        if (waitMs > 0) await sleep(waitMs);
        return;
      } catch (err) {
        if (attempt < 2 && /clock|observation|control context/i.test(err.message || '')) {
          await sleep(500);
          continue;
        }
        throw err;
      }
    }
  }

  async function press(key, { waitMs = 100 } = {}) {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const s = await sync();
        await run(['press', '--scope', scope, '--context', s.ctx, '--observation', s.obs, String(key)], { timeout: 15_000 });
        if (waitMs > 0) await sleep(waitMs);
        return;
      } catch (err) {
        if (attempt < 2 && /observation|control context|clock/i.test(err.message || '')) {
          await sleep(350);
          continue;
        }
        throw err;
      }
    }
  }

  async function attachFileViaDataTransfer(selector, filePath) {
    const buf = await fs.promises.readFile(filePath);
    const b64 = buf.toString('base64');
    const CHUNK = process.platform === 'win32' ? 20 * 1024 : process.platform === 'linux' ? 96 * 1024 : 512 * 1024;
    await sync();
    await evaluate('window.__2pxChunks = []; "ok"', { unverified: true });
    for (let offset = 0; offset < b64.length; offset += CHUNK) {
      const part = b64.slice(offset, offset + CHUNK);
      await evaluate(`window.__2pxChunks.push(${JSON.stringify(part)}); window.__2pxChunks.length`, { unverified: true });
    }
    const filename = path.basename(filePath);
    const attached = await evaluate(`(() => {
      const joined = (window.__2pxChunks || []).join('');
      window.__2pxChunks = null;
      const bin = atob(joined);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const fileObj = new File([bytes], ${JSON.stringify(filename)}, { type: 'video/mp4' });
      const dt = new DataTransfer();
      dt.items.add(fileObj);
      const input = document.querySelector(${JSON.stringify(selector)});
      if (!input) return 'NO_INPUT';
      input.files = dt.files;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
      return 'OK:' + fileObj.size;
    })()`, { timeout: 60_000 });
    if (!attached.startsWith('OK:')) {
      throw new Error(`Could not attach video file to upload input (${attached || 'missing input'}).`);
    }
  }

  async function uploadFile(selectorOrRef, filePath, { isRef = false, fallbackSelector = '' } = {}) {
    if (!isRef) {
      await attachFileViaDataTransfer(selectorOrRef, filePath);
      return;
    }
    const s = await sync();
    try {
      await run(['upload', '--scope', scope, '--context', s.ctx, '--observation', s.obs, '--file', filePath, '--ref', selectorOrRef], { timeout: 180_000 });
    } catch (err) {
      if (/Not allowed|could not attach|file drop/i.test(err.message || '')) {
        await sync();
        await attachFileViaDataTransfer(fallbackSelector || 'input[type="file"]', filePath);
        return;
      }
      throw err;
    }
  }

  async function findRef(pattern, { last = false } = {}) {
    const s = await sync();
    const text = s?.observation?.text || '';
    const re = pattern instanceof RegExp ? pattern : new RegExp(pattern, 'i');
    const matches = [];
    for (const line of text.split('\n')) {
      if (!re.test(line)) continue;
      const match = /@e\d+/.exec(line);
      if (match) matches.push(match[0]);
    }
    return matches.length ? (last ? matches.at(-1) : matches[0]) : null;
  }

  async function waitFor(checkFn, { timeoutMs = 45_000, intervalMs = 1500, label = 'page element' } = {}) {
    const deadline = Date.now() + timeoutMs;
    let lastError = null;
    while (Date.now() < deadline) {
      try {
        const value = await checkFn();
        if (value) return value;
      } catch (err) {
        lastError = err;
      }
      await sleep(intervalMs);
    }
    throw new Error(`Timed out waiting for ${label}${lastError ? ` (${lastError.message})` : ''}.`);
  }

  return { sync, nav, evaluate, click, fill, press, uploadFile, findRef, waitFor };
}

function isBrowserConnected(connected, browserLabel) {
  const wanted = String(browserLabel || '').trim().toLowerCase();
  if (!wanted || !Array.isArray(connected)) return false;
  return connected.some(item =>
    String(item?.label || '').trim().toLowerCase() === wanted ||
    String(item?.instance || '').trim().toLowerCase() === wanted
  );
}

function defaultChromeLocalStatePath(platform = process.platform) {
  if (platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', 'Google', 'Chrome', 'Local State');
  }
  if (platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    return path.join(localAppData, 'Google', 'Chrome', 'User Data', 'Local State');
  }
  return path.join(os.homedir(), '.config', 'google-chrome', 'Local State');
}

function resolveChromeBinary(platform = process.platform) {
  if (platform === 'darwin') {
    const candidates = [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      path.join(os.homedir(), 'Applications', 'Google Chrome.app', 'Contents', 'MacOS', 'Google Chrome')
    ];
    return candidates.find(candidate => fs.existsSync(candidate)) || '';
  }
  if (platform === 'win32') {
    const candidates = [
      process.env.PROGRAMFILES && path.join(process.env.PROGRAMFILES, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      process.env['PROGRAMFILES(X86)'] && path.join(process.env['PROGRAMFILES(X86)'], 'Google', 'Chrome', 'Application', 'chrome.exe'),
      process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Google', 'Chrome', 'Application', 'chrome.exe')
    ].filter(Boolean);
    return candidates.find(candidate => fs.existsSync(candidate)) || '';
  }
  for (const bin of ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser']) {
    const resolved = resolveExecutable(bin);
    if (resolved !== bin || fs.existsSync(resolved)) return resolved;
  }
  return '';
}

/** Chrome profile folders saved with each publishing profile, keyed by its BrowserSkill label. */
const savedProfileDirs = new Map();
const CHROME_PROFILE_DIR = /^[\w][\w .-]{0,63}$/;

function rememberChromeProfileDir(browserLabel, dir) {
  const key = String(browserLabel || '').trim().toLowerCase();
  const value = String(dir || '').trim();
  if (!key) return;
  if (CHROME_PROFILE_DIR.test(value)) savedProfileDirs.set(key, value);
  else savedProfileDirs.delete(key);
}

/** Find a Chrome profile directory (e.g. "Profile 1") matching the BrowserSkill label or profile name.
 *  macOS denies the app access to Chrome's profile list unless it was started from a terminal, so callers
 *  need to tell "blocked" apart from "no such profile". */
function lookupChromeProfileDir(browserLabel, { platform = process.platform, localStatePath = defaultChromeLocalStatePath(platform) } = {}) {
  const wanted = String(browserLabel || '').trim().toLowerCase();
  if (!wanted || !localStatePath || !fs.existsSync(localStatePath)) return { dir: '', blocked: false };
  try {
    const data = JSON.parse(fs.readFileSync(localStatePath, 'utf8'));
    const cache = data?.profile?.info_cache || {};
    const entries = Object.entries(cache);
    for (const field of ['name', 'shortcut_name', 'gaia_name']) {
      for (const [dir, meta] of entries) {
        if (String(meta?.[field] || '').trim().toLowerCase() === wanted) return { dir, blocked: false };
      }
    }
    for (const [dir] of entries) {
      if (String(dir || '').trim().toLowerCase() === wanted) return { dir, blocked: false };
    }
  } catch (error) {
    return { dir: '', blocked: error?.code === 'EPERM' || error?.code === 'EACCES' };
  }
  return { dir: '', blocked: false };
}

const findChromeProfileDir = (browserLabel, options) => lookupChromeProfileDir(browserLabel, options).dir;

function chromeProfileFor(browserLabel, options) {
  const saved = savedProfileDirs.get(String(browserLabel || '').trim().toLowerCase());
  return saved ? { dir: saved, blocked: false } : lookupChromeProfileDir(browserLabel, options);
}

function offlineMessage(browser) {
  const base = `Chrome profile “${browser}” is not connected to BrowserSkill.`;
  return chromeProfileFor(browser).blocked
    ? `${base} macOS won't let 2PixelHack look up its folder, so it can't open that window for you. Add the Chrome profile folder in Publishing → Edit connection, or open your “${browser}” Chrome window and retry.`
    : `${base} Open your “${browser}” Chrome window and retry.`;
}

async function tryWakeChromeProfile(browserLabel, run, beforeState = null, {
  platform = process.platform,
  localStatePath = defaultChromeLocalStatePath(platform),
  chromeBin = resolveChromeBinary(platform),
  spawnFn = spawn,
  keepBehindFn = keepNewChromeWindowsBehind,
  daemonGraceMs = 4_000,
  wakeTimeoutMs = 25_000,
  pollMs = 1_000,
  settleMs = 500
} = {}) {
  if (!browserLabel) return false;

  // 1. Check current BrowserSkill connections first. When `bsk` daemon just cold-started, already-open Chrome
  //    profiles need a few seconds for their extension WebSocket to reconnect before launching a new window.
  let connected = [];
  try {
    connected = await listBrowsers({ run });
    if (isBrowserConnected(connected, browserLabel)) return true;
  } catch {
    connected = [];
  }

  if (connected.length === 0 && daemonGraceMs > 0 && beforeState?.chromeRunning !== false) {
    const graceDeadline = Date.now() + daemonGraceMs;
    while (Date.now() < graceDeadline) {
      await sleep(Math.min(800, pollMs));
      try {
        connected = await listBrowsers({ run });
        if (isBrowserConnected(connected, browserLabel)) return true;
        if (connected.length > 0) break; // Other profiles already reconnected; target profile is likely closed.
      } catch { /* keep waiting */ }
    }
  }

  // 2. Open a real window in the target Chrome profile (never --no-startup-window: on modern Chrome with
  //    DestroyProfileOnBrowserClose, a windowless profile does not load or keep BrowserSkill connected).
  //    Keep it behind the active app so focus is not stolen.
  const profileDir = chromeProfileFor(browserLabel, { platform, localStatePath }).dir;
  let launched = false;
  if (profileDir) {
    try {
      let child;
      if (platform === 'darwin' && beforeState?.chromeRunning === false) {
        // Cold-launching Chrome via `open -g` keeps it in the background from frame 0.
        child = spawnFn('/usr/bin/open', [
          '-g', '-a', 'Google Chrome', '--args', `--profile-directory=${profileDir}`, '--new-window', 'about:blank'
        ], { detached: true, stdio: 'ignore' });
      } else if (chromeBin) {
        // When Chrome is already running, macOS `open --args` is ignored; spawn Chrome directly so its
        // ProcessSingleton opens a window for the target profile, then push that window behind.
        child = spawnFn(chromeBin, [`--profile-directory=${profileDir}`, '--new-window', 'about:blank'], {
          detached: true, stdio: 'ignore'
        });
      }
      if (child) {
        child.unref?.();
        launched = true;
      }
    } catch {
      launched = false;
    }
  }

  if (launched && platform === 'darwin' && beforeState) {
    await sleep(Math.min(450, pollMs));
    await keepBehindFn(beforeState);
  }

  // 3. Wait for the profile's BrowserSkill extension to connect (or for a cold-started daemon to hear from it).
  const waitMs = launched ? wakeTimeoutMs : Math.min(wakeTimeoutMs, 12_000);
  const deadline = Date.now() + waitMs;
  let ticks = 0;
  while (Date.now() < deadline) {
    await sleep(pollMs);
    ticks++;
    if (launched && platform === 'darwin' && beforeState && ticks <= 3) {
      await keepBehindFn(beforeState);
    }
    try {
      connected = await listBrowsers({ run });
      if (isBrowserConnected(connected, browserLabel)) {
        if (platform === 'darwin' && beforeState) await keepBehindFn(beforeState);
        if (settleMs > 0) await sleep(settleMs);
        return true;
      }
    } catch { /* keep waiting */ }
  }
  return false;
}

const browserQueues = new Map();

function withBrowserLock(browser, task) {
  const key = String(browser || '').trim().toLowerCase() || 'default';
  const prev = browserQueues.get(key) || Promise.resolve();
  const next = prev.catch(() => {}).then(task);
  // The caller handles a failure of `next`; this bookkeeping copy must not surface it as unhandled.
  const tracked = next.catch(() => {}).finally(() => {
    if (browserQueues.get(key) === tracked) browserQueues.delete(key);
  });
  browserQueues.set(key, tracked);
  return next;
}

async function withBskSession({ browser, url, run = defaultRunner(), waitMs = 2500, wakeProfile = null }, fn) {
  if (String(browser || '').trim().startsWith('-')) {
    throw new Error('Invalid Chrome browser selector.');
  }
  return withBrowserLock(browser, async () => {
  let scope = '';
  let wokeProfile = false;
  const beforeState = run.isDefault ? await captureMacWindowState() : null;
  const wake = wakeProfile || (run.isDefault ? (label, runner, state) => tryWakeChromeProfile(label, runner, state) : null);
  for (let attempt = 0; attempt < 5; attempt++) {
    scope = '2px-' + randomUUID().slice(0, 8);
    try {
      await run(['open', '--no-focus', '--browser', browser, '--scope', scope, '--wait-until', 'load', '--timeout-ms', '30000', url], { timeout: 45_000 });
      await keepNewChromeWindowsBehind(beforeState);
      break;
    } catch (err) {
      await dismissPendingDialogs(scope, run).catch(() => {});
      await run(['close', '--scope', scope], { timeout: 15_000 }).catch(() => {});
      await keepNewChromeWindowsBehind(beforeState, { restoreOnly: true });
      const msg = err.message || '';
      const offlineErr = /requested resource does not exist|no online browser matches|browser is not connected/i.test(msg);
      if (!wokeProfile && (offlineErr || /extension disconnected|transport closed/i.test(msg))) {
        wokeProfile = true;
        if (wake && await wake(browser, run, beforeState)) continue;
        if (offlineErr) {
          throw new Error(offlineMessage(browser));
        }
      }
      if (attempt < 4 && /shared page control|observation changed|initial task tab changed|cannot be observed|main page failed to load|extension disconnected|transport closed/i.test(msg)) {
        await sleep(2000);
        continue;
      }
      if (offlineErr) {
        throw new Error(offlineMessage(browser));
      }
      throw err;
    }
  }
  if (waitMs > 0) await sleep(waitMs);
  const session = createBskSession(scope, run);
  await session.evaluate(BEFOREUNLOAD_SUPPRESS_JS, { unverified: true, timeout: 5_000 }).catch(() => {});
  try {
    return await fn(session);
  } finally {
    await session.evaluate(BEFOREUNLOAD_SUPPRESS_JS, { unverified: true, timeout: 5_000 }).catch(() => {});
    await dismissPendingDialogs(scope, run).catch(() => {});
    try {
      await run(['close', '--scope', scope], { timeout: 15_000 });
    } catch {
      await dismissPendingDialogs(scope, run).catch(() => {});
      await run(['close', '--scope', scope], { timeout: 15_000 }).catch(() => {});
    }
    await keepNewChromeWindowsBehind(beforeState, { restoreOnly: true });
  }
  });
}

/* ───────── Verification ───────── */

async function verifyBrowser({
  browser, enableYoutube = true, enableFacebook = false,
  youtubeChannelId = '', facebookPageId = '',
  run = defaultRunner(), wakeProfile = null
}) {
  const targetBrowser = String(browser || '').trim();
  if (!targetBrowser) throw new Error('Choose a connected BrowserSkill Chrome profile (e.g. ATX).');
  if (!enableYoutube && !enableFacebook) throw new Error('Enable at least one destination (YouTube Studio or Facebook Reels).');

  const findMatch = list => list.find(item =>
    item.label.toLowerCase() === targetBrowser.toLowerCase() ||
    item.instance.toLowerCase() === targetBrowser.toLowerCase()
  );
  let connected = await listBrowsers({ run });
  let match = findMatch(connected);
  if (!match) {
    const wake = wakeProfile || (run.isDefault ? (label, runner, state) => tryWakeChromeProfile(label, runner, state) : null);
    if (wake) {
      const beforeState = run.isDefault ? await captureMacWindowState() : null;
      if (await wake(targetBrowser, run, beforeState)) {
        connected = await listBrowsers({ run });
        match = findMatch(connected);
      }
    }
  }
  if (!match) {
    const available = connected.map(item => item.label || item.instance).filter(Boolean).join(', ');
    throw new Error(available
      ? `Browser “${targetBrowser}” is not connected to BrowserSkill. Connected browsers: ${available}.`
      : 'No Chrome browser is connected to BrowserSkill. Open Chrome with the BrowserSkill extension enabled.');
  }
  const resolvedBrowser = match.selector;
  const platforms = [];
  const accounts = {};
  const destinations = {};
  let detectedChannelId = String(youtubeChannelId || '').trim();
  let detectedFacebookPageId = String(facebookPageId || '').trim();

  if (enableYoutube) {
    const startUrl = YT_CHANNEL_ID.test(detectedChannelId)
      ? `https://studio.youtube.com/channel/${detectedChannelId}`
      : 'https://studio.youtube.com/';
    const yt = await withBskSession({ browser: resolvedBrowser, url: startUrl, run, waitMs: 3000, wakeProfile }, async bsk => {
      const raw = await bsk.evaluate(`(() => {
        const href = location.href;
        const m = href.match(/\\/channel\\/(UC[\\w-]{22})/);
        const lines = (document.body.innerText || '').split('\\n').map(s => s.trim()).filter(Boolean);
        const idx = lines.indexOf('Your channel');
        const name = idx >= 0 && lines[idx + 1] ? lines[idx + 1] : '';
        return JSON.stringify({ href, channelId: m ? m[1] : '', name });
      })()`);
      return JSON.parse(raw);
    });
    if (/accounts\.google\.com/i.test(yt.href || '')) {
      throw new Error(`YouTube Studio is not signed in inside browser “${resolvedBrowser}”. Sign in to studio.youtube.com in Chrome, then verify again.`);
    }
    detectedChannelId = yt.channelId || detectedChannelId;
    if (!YT_CHANNEL_ID.test(detectedChannelId)) {
      throw new Error(`Could not detect your YouTube Studio channel ID in browser “${resolvedBrowser}”. Open studio.youtube.com once and try again.`);
    }
    platforms.push('youtube');
    accounts.youtube = 'browser:' + detectedChannelId;
    destinations.youtube = (yt.name || detectedChannelId) + ` (${resolvedBrowser})`;
  }

  if (enableFacebook) {
    const fbUrl = detectedFacebookPageId
      ? `https://business.facebook.com/latest/reels_composer?asset_id=${encodeURIComponent(detectedFacebookPageId)}`
      : 'https://business.facebook.com/latest/reels_composer';
    const fb = await withBskSession({ browser: resolvedBrowser, url: fbUrl, run, waitMs: 3500, wakeProfile }, async bsk => {
      const raw = await bsk.evaluate(`(() => {
        const href = location.href;
        const url = new URL(href);
        const assetId = url.searchParams.get('asset_id') || '';
        const text = (document.body.innerText || '').slice(0, 800);
        const loggedOut = /\\/login|checkpoint/i.test(href) || /Log in to Facebook|Create new account/i.test(text);
        const lines = text.split('\\n').map(s => s.replace(/\\u200b/g, '').trim()).filter(Boolean);
        const postToIdx = lines.lastIndexOf('Post to');
        const pageName = postToIdx >= 0 && lines[postToIdx + 1] && lines[postToIdx + 1].length <= 80 ? lines[postToIdx + 1] : '';
        return JSON.stringify({ href, assetId, loggedOut, pageName, title: document.title || '' });
      })()`);
      return JSON.parse(raw);
    });
    if (fb.loggedOut) {
      throw new Error(`Meta Business Suite / Facebook is not signed in inside browser “${resolvedBrowser}”. Sign in at business.facebook.com in Chrome, then verify again.`);
    }
    detectedFacebookPageId = fb.assetId || detectedFacebookPageId || 'default';
    platforms.push('facebook');
    accounts.facebook = 'browser-fb:' + detectedFacebookPageId;
    const fbLabel = fb.pageName || (detectedFacebookPageId !== 'default' ? `Page ${detectedFacebookPageId}` : 'Facebook Reels');
    destinations.facebook = `${fbLabel} (${resolvedBrowser})`;
  }

  return {
    browser: resolvedBrowser,
    youtubeChannelId: detectedChannelId,
    facebookPageId: detectedFacebookPageId === 'default' ? '' : detectedFacebookPageId,
    enableYoutube: Boolean(enableYoutube),
    enableFacebook: Boolean(enableFacebook),
    platforms,
    accounts,
    destinations
  };
}

/* ───────── Native YouTube Studio Upload via BrowserSkill ───────── */

function formatLocalSchedule(isoDate) {
  const base = new Date(isoDate);
  // Round to nearest 15-minute increment and let Date roll midnight (e.g. 23:55 -> 00:00 next day) cleanly.
  const roundedMins = Math.round((base.getHours() * 60 + base.getMinutes()) / 15) * 15;
  const dt = new Date(base.getFullYear(), base.getMonth(), base.getDate(), 0, roundedMins, 0, 0);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const fullMonths = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const studioDate = `${months[dt.getMonth()]} ${dt.getDate()}, ${dt.getFullYear()}`;
  const fullDate = `${dt.getDate()} ${fullMonths[dt.getMonth()]} ${dt.getFullYear()}`;
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  const dd = String(dt.getDate()).padStart(2, '0');
  const yyyy = dt.getFullYear();
  const h24 = dt.getHours();
  const min = dt.getMinutes();
  const hh24 = String(h24).padStart(2, '0');
  const mStr = String(min).padStart(2, '0');
  const h12 = h24 % 12 || 12;
  const ampm = h24 >= 12 ? 'PM' : 'AM';
  return {
    studioDate,
    fullDate,
    usDate: `${mm}/${dd}/${yyyy}`,
    euDate: `${dd}/${mm}/${yyyy}`,
    isoDay: `${yyyy}-${mm}-${dd}`,
    iso: dt.toISOString(),
    hour24: hh24,
    hour12: String(h12),
    minute: mStr,
    ampm,
    time24: `${hh24}:${mStr}`,
    time12: `${h12}:${mStr} ${ampm}`
  };
}

async function resolvePlaylistTitle(playlistId) {
  if (!playlistId) return '';
  try {
    const url = `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/playlist?list=${playlistId}`)}&format=json`;
    const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) return '';
    const data = await res.json();
    return typeof data?.title === 'string' ? data.title.trim() : '';
  } catch {
    return '';
  }
}

async function publishYoutubeViaBrowser({
  browser, youtubeChannelId, file, title, description, tags = [], categoryId = '',
  playlistId = '', firstComment = '', scheduleDate = null, run = defaultRunner()
}) {
  const studioUrl = YT_CHANNEL_ID.test(youtubeChannelId || '')
    ? `https://studio.youtube.com/channel/${youtubeChannelId}`
    : 'https://studio.youtube.com/';
  const playlistTitle = playlistId ? await resolvePlaylistTitle(playlistId) : '';

  return withBskSession({ browser, url: studioUrl, run, waitMs: 3000 }, async bsk => {
    const href = await bsk.evaluate('location.href');
    if (/accounts\.google\.com/i.test(href)) {
      throw new Error(`YouTube Studio is signed out in browser “${browser}”. Sign in to Chrome and retry.`);
    }
    if (YT_CHANNEL_ID.test(youtubeChannelId || '')) {
      const mCh = String(href || '').match(/\/channel\/(UC[\w-]{10,})/);
      if (mCh && mCh[1] !== youtubeChannelId) {
        throw new Error(`YouTube Studio switched to channel ${mCh[1]} instead of target ${youtubeChannelId}. Switch to the target channel in Chrome and retry.`);
      }
    }

    // 1. Open Upload dialog via Create -> Upload videos (wait for Studio Polymer header to hydrate).
    const createRef = await bsk.waitFor(async () => {
      return await bsk.findRef(/button "Create"/i) || null;
    }, { timeoutMs: 25_000, intervalMs: 1500, label: 'Create button in YouTube Studio' }).catch(() => null);
    if (createRef) {
      await bsk.click(createRef, { waitMs: 900 });
    } else {
      const clickedDom = await bsk.evaluate(`(() => {
        const btn = document.querySelector('#create-icon button, #create-icon, ytcp-button[id="create-icon"]');
        if (!btn) return '';
        btn.click();
        return 'ok';
      })()`, { unverified: true }).catch(() => '');
      if (clickedDom !== 'ok') throw new Error('Could not find the Create button in YouTube Studio.');
      await sleep(900);
    }
    const uploadMenuRef = await bsk.findRef(/menuitem "Upload videos"/i);
    if (uploadMenuRef) await bsk.click(uploadMenuRef, { waitMs: 1200 });
    else {
      await bsk.evaluate(`(() => {
        const item = [...document.querySelectorAll('tp-yt-paper-item, [role="menuitem"]')].find(el => /Upload videos/i.test(el.innerText || ''));
        if (item) item.click();
        return 'ok';
      })()`);
      await sleep(1200);
    }

    // 2. Upload local MP4 through Studio's file input (with fast DataTransfer for Chrome 158+).
    await bsk.uploadFile('input[type="file"][name="Filedata"], ytcp-uploads-file-picker input[type="file"], input[type="file"]', file);

    // 3. Wait for Details form + assigned video ID (scoped to the upload dialog so dashboard cards behind it are ignored).
    const videoId = await bsk.waitFor(async () => {
      const raw = await bsk.evaluate(`(() => {
        const titleBox = document.querySelector('#title-textarea #textbox');
        if (!titleBox) return '';
        const scope = document.querySelector('ytcp-uploads-dialog, ytcp-video-metadata-editor') || titleBox.closest('ytcp-uploads-dialog') || document;
        const link = scope.querySelector('a[href*="youtu.be/"], a[href*="youtube.com/shorts/"], a[href*="youtube.com/watch"]');
        const href = link ? link.getAttribute('href') || '' : '';
        const m = href.match(/(?:youtu\\.be\\/|\\/shorts\\/|v=)([\\w-]{11})/);
        return m ? m[1] : 'READY';
      })()`);
      return raw || null;
    }, { timeoutMs: 60_000, intervalMs: 1500, label: 'YouTube Studio upload dialog' });

    // 4. Fill Title & Description natively inside Studio's contenteditable boxes and verify they took effect.
    const cleanTitle = String(title || '').trim().slice(0, 100);
    const cleanDesc = String(description || '').trim().slice(0, 5000);
    await bsk.evaluate(`((titleVal, descVal) => {
      const setBox = (sel, val) => {
        const el = document.querySelector(sel);
        if (!el) return false;
        el.scrollIntoView({ block: 'center' });
        el.focus();
        const range = document.createRange();
        range.selectNodeContents(el);
        const selObj = window.getSelection();
        selObj.removeAllRanges();
        selObj.addRange(range);
        document.execCommand('insertText', false, val);
        if ((el.innerText || '').trim() !== val.trim()) {
          el.textContent = val;
        }
        el.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, data: val }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        el.blur();
        return true;
      };
      setBox('#title-textarea #textbox', ${JSON.stringify(cleanTitle)});
      setBox('#description-textarea #textbox', ${JSON.stringify(cleanDesc)});
      return 'ok';
    })()`, { unverified: true });
    await sleep(1000);

    // 5. Optional: Add to Playlist via VOM clicks (scroll into view -> Select playlists -> playlist button -> Done).
    if (playlistId) {
      await bsk.evaluate(`document.querySelector('ytcp-video-metadata-playlists')?.scrollIntoView({ block: 'center' }); 'ok'`, { unverified: true });
      await sleep(400);
      const plTriggerRef = await bsk.findRef(/button "Select playlists"/i);
      if (plTriggerRef) {
        await bsk.click(plTriggerRef, { waitMs: 1100 });
        let targetBtnRef = null;
        if (playlistTitle) {
          const escaped = playlistTitle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          targetBtnRef = (await bsk.findRef(new RegExp(`(button|checkbox) "${escaped}"`, 'i'), { last: true })) || null;
          if (targetBtnRef) await bsk.click(targetBtnRef, { waitMs: 500 }).catch(() => {});
        }
        const plDoneRef = (await bsk.findRef(/button "Done"/i)) || (await bsk.findRef(/button "Cancel"/i));
        if (plDoneRef) await bsk.click(plDoneRef, { waitMs: 800 });
      }
    }

    // 6. Audience: ensure "No, it's not made for kids" is checked (unverified so upload ticks never double-run).
    await bsk.evaluate(`(() => {
      const rb = document.querySelector('tp-yt-paper-radio-button[name="VIDEO_MADE_FOR_KIDS_NOT_MFK"]');
      if (rb && rb.getAttribute('aria-checked') !== 'true') {
        rb.scrollIntoView({ block: 'center' });
        rb.click();
      }
      return 'ok';
    })()`, { unverified: true });
    await sleep(500);

    // 7. Tags & Category under "Show more" / "Show advanced settings".
    if (tags.length || (categoryId && YOUTUBE_CATEGORY_NAMES[categoryId])) {
      await bsk.evaluate(`(() => {
        const isVis = el => {
          if (!el) return false;
          const st = getComputedStyle(el);
          const r = el.getBoundingClientRect();
          return st.display !== 'none' && st.visibility !== 'hidden' && r.width > 0 && r.height > 0;
        };
        if (isVis(document.querySelector('#tags-container')) || isVis(document.querySelector('#category'))) {
          return 'already-open';
        }
        const btn = document.querySelector('#toggle-button button, #toggle-button');
        if (btn) {
          btn.scrollIntoView({ block: 'center' });
          btn.click();
          return 'clicked';
        }
        return 'missing';
      })()`, { unverified: true });
      await sleep(1000);
      if (tags.length) {
        await bsk.evaluate(`((tagList) => {
          const input = document.querySelector('#tags-container input#text-input, ytcp-chip-bar input');
          if (!input) return 'no-tag-input';
          input.scrollIntoView({ block: 'center' });
          const existing = new Set([...document.querySelectorAll('#tags-container ytcp-chip, ytcp-chip-bar ytcp-chip')]
            .map(el => (el.innerText || '').trim().toLowerCase()).filter(Boolean));
          for (const rawTag of tagList) {
            const tag = String(rawTag || '').trim();
            if (!tag || existing.has(tag.toLowerCase())) continue;
            input.focus();
            input.value = tag;
            input.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
            input.dispatchEvent(new KeyboardEvent('keydown', { key: ',', code: 'Comma', keyCode: 188, which: 188, bubbles: true }));
            input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
            input.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
            existing.add(tag.toLowerCase());
          }
          input.blur();
          return 'ok:' + tagList.length;
        })(${JSON.stringify(tags)})`, { unverified: true });
        await sleep(600);
      }
      const catName = YOUTUBE_CATEGORY_NAMES[categoryId];
      if (catName) {
        const needsCatChange = await bsk.evaluate(`((wanted) => {
          const cat = document.querySelector('#category ytcp-dropdown-trigger');
          if (!cat) return 'missing';
          const txt = (cat.innerText || '').trim().toLowerCase();
          if (txt.includes(wanted.toLowerCase())) return 'already';
          cat.scrollIntoView({ block: 'center' });
          cat.click();
          return 'opened';
        })(${JSON.stringify(catName)})`, { unverified: true });
        if (needsCatChange === 'opened') {
          await sleep(700);
          await bsk.evaluate(`((wanted) => {
            const items = [...document.querySelectorAll('tp-yt-paper-item, ytcp-text-menu tp-yt-paper-item')];
            const hit = items.find(el => (el.innerText || '').trim().toLowerCase() === wanted.toLowerCase());
            if (hit) hit.click();
            return hit ? 'set' : 'not-found';
          })(${JSON.stringify(catName)})`, { unverified: true });
          await sleep(500);
        }
      }
    }

    // 8. Navigate reliably to the Visibility step (handles both 2026 full-page editor and classic 4-step modal).
    //    Uses direct DOM selectors (#save, #review-and-publish, #step-badge-3, #next-button) plus VOM fallback
    //    so expanding "Show more" never hides the Visibility/Next controls behind a truncated VOM snapshot.
    const finishInPanel = async () => {
      await bsk.evaluate(`(() => {
        const target = document.querySelector('#review-and-publish, #save, #step-badge-3, #next-button');
        if (target) target.scrollIntoView({ block: 'center' });
        else window.scrollTo(0, 0);
        return 'ok';
      })()`, { unverified: true });
      await sleep(400);

      const ytDiagScript = `(() => {
        const isVis = el => {
          if (!el || el.closest('[aria-hidden="true"], [hidden]')) return false;
          const st = getComputedStyle(el);
          const r = el.getBoundingClientRect();
          return st.display !== 'none' && st.visibility !== 'hidden' && Number(st.opacity) !== 0 && r.width > 0 && r.height > 0;
        };
        const isDis = el => !el || el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true';
        const done = document.querySelector('#done-button');
        const rev = document.querySelector('#review-and-publish');
        const save = document.querySelector('#save');
        const next = document.querySelector('#next-button');
        const badge3 = document.querySelector('#step-badge-3');
        const scopeEl = document.querySelector('ytcp-uploads-dialog, ytcp-video-upload-progress, main') || document.body;
        const scopeTxt = (scopeEl?.innerText || '').replace(/\\s+/g, ' ');
        const progress = scopeTxt.match(/(?:Uploading\\s+\\d+%|Processing[^.\\n]{0,40}|Checks[^.\\n]{0,40})/i)?.[0] || '';
        const errs = [...document.querySelectorAll('.error-short, [role="alert"], .error-message, ytcp-ve-error-message')]
          .map(e => (e.innerText || '').trim()).filter(Boolean).slice(0, 3);
        return JSON.stringify({
          href: location.href,
          doneVis: isVis(done),
          doneDis: done ? isDis(done) : null,
          doneTxt: done ? (done.innerText || '').trim() : null,
          revVis: isVis(rev),
          revDis: rev ? isDis(rev) : null,
          saveVis: isVis(save),
          saveDis: save ? isDis(save) : null,
          nextVis: isVis(next),
          nextDis: next ? isDis(next) : null,
          badge3Vis: isVis(badge3),
          progress,
          errs
        });
      })()`;

      let lastSaveClickAt = 0;
      let lastNavClickAt = 0;
      let navAttempts = 0;
      let visState;
      try {
        visState = await bsk.waitFor(async () => {
          const nowMs = Date.now();
          const canSave = nowMs - lastSaveClickAt >= 8000;
          const canNav = nowMs - lastNavClickAt >= 1800;
          const raw = await bsk.evaluate(`((canSave, canNav) => {
            const isVis = el => {
              if (!el || el.closest('[aria-hidden="true"], [hidden]')) return false;
              const st = getComputedStyle(el);
              const r = el.getBoundingClientRect();
              return st.display !== 'none' && st.visibility !== 'hidden' && Number(st.opacity) !== 0 && r.width > 0 && r.height > 0;
            };
            const isEnabled = el => isVis(el) && !el.hasAttribute('disabled') && el.getAttribute('aria-disabled') !== 'true';
            const errs = [...document.querySelectorAll('.error-short, [role="alert"], .error-message, ytcp-ve-error-message')]
              .map(e => (e.innerText || '').trim()).filter(Boolean);
            const fatal = errs.find(t => /Daily upload limit|Upload failed|Processing abandoned|Duplicate upload|Video is too long|not supported/i.test(t));
            if (fatal) return 'ERR:' + fatal.slice(0, 180);

            const done = document.querySelector('#done-button');
            const sched = document.querySelector('#second-container-expand-button, #schedule-radio-button, #datepicker-trigger');
            const pub = document.querySelector('tp-yt-paper-radio-button[name="PUBLIC"]');
            if (isVis(done) || isVis(sched) || isVis(pub)) return 'VISIBLE';

            if (!canNav) return '';
            // The panel lies over the page, so "Save" and "Review and publish" stay visible behind it. Its own tabs come first.
            const badge3 = document.querySelector('#step-badge-3');
            if (isEnabled(badge3)) {
              badge3.scrollIntoView({ block: 'center' });
              badge3.click();
              return 'CLICKED_BADGE3';
            }
            const nextHost = document.querySelector('#next-button');
            const next = document.querySelector('#next-button button, #next-button');
            if (next && isEnabled(nextHost || next)) {
              next.scrollIntoView({ block: 'center' });
              next.click();
              return 'CLICKED_NEXT';
            }
            const saveHost = document.querySelector('#save');
            const save = document.querySelector('#save button, #save');
            if (canSave && save && isEnabled(saveHost || save)) {
              save.scrollIntoView({ block: 'center' });
              save.click();
              return 'CLICKED_SAVE';
            }
            const revHost = document.querySelector('#review-and-publish');
            const rev = document.querySelector('#review-and-publish button, #review-and-publish');
            if (rev && isEnabled(revHost || rev)) {
              rev.scrollIntoView({ block: 'center' });
              rev.click();
              return 'CLICKED_REV';
            }
            return 'WAITING';
          })(${canSave}, ${canNav})`, { unverified: true });

          if (raw === 'VISIBLE') return 'VISIBLE';
          if (String(raw || '').startsWith('ERR:')) return raw;
          if (raw === 'CLICKED_SAVE') {
            lastSaveClickAt = nowMs;
            lastNavClickAt = nowMs;
            return null;
          }
          if (raw === 'CLICKED_REV' || raw === 'CLICKED_BADGE3' || raw === 'CLICKED_NEXT') {
            lastNavClickAt = nowMs;
            return null;
          }
          navAttempts++;
          if (navAttempts % 3 === 1 && canNav) {
            const fallbackRef =
              (await bsk.findRef(/(tab|button) "(?:4\.\s*)?Visibility"/i)) ||
              (await bsk.findRef(/button "Next"/i)) ||
              (await bsk.findRef(/button "Review and publish"/i)) ||
              (await bsk.findRef(/button "Save(?: draft)?"/i));
            if (fallbackRef) {
              lastNavClickAt = Date.now();
              await bsk.click(fallbackRef, { waitMs: 1200 }).catch(() => {});
            }
          }
          return null;
        }, { timeoutMs: 120_000, intervalMs: 1500, label: 'YouTube Studio Visibility step' });
      } catch (visErr) {
        const diag = await bsk.evaluate(ytDiagScript, { unverified: true }).catch(() => '');
        if (diag) console.error('YouTube Studio Visibility step:', diag);
        throw visErr;
      }
      if (String(visState || '').startsWith('ERR:')) {
        throw new Error(`YouTube Studio rejected the upload: ${visState.slice(4)}`);
      }

      // 9. Set Public or Schedule (handles both 2026 expandable Schedule section and classic Schedule radio).
      const ensureScheduleExpanded = async () => {
        for (let attempt = 0; attempt < 4; attempt++) {
          const openState = await bsk.evaluate(`(() => {
            const isVis = el => {
              if (!el || el.closest('[aria-hidden="true"], [hidden]')) return false;
              const st = getComputedStyle(el);
              const r = el.getBoundingClientRect();
              return st.display !== 'none' && st.visibility !== 'hidden' && Number(st.opacity) !== 0 && r.width > 0 && r.height > 0;
            };
            const dp = document.querySelector('#datepicker-trigger');
            const doneTxt = (document.querySelector('#done-button')?.innerText || '').trim();
            if (isVis(dp) && /Schedule/i.test(doneTxt)) return 'open';
            if (isVis(dp)) {
              const radio = document.querySelector('#schedule-radio-button');
              if (radio && radio.getAttribute('aria-checked') !== 'true') {
                radio.scrollIntoView({ block: 'center' });
                radio.click();
                return 'clicked-radio';
              }
              return 'open';
            }
            const el = document.querySelector('#second-container-expand-button button, #second-container-expand-button, #schedule-radio-button');
            if (el) {
              el.scrollIntoView({ block: 'center' });
              el.click();
              return 'clicked-dom';
            }
            return 'missing';
          })()`, { unverified: true });
          if (openState === 'open') return true;
          if (openState === 'missing') {
            const expandRef = await bsk.findRef(/radio "Schedule"|button "Click to expand"/i, { last: true });
            if (expandRef) await bsk.click(expandRef, { waitMs: 1000 }).catch(() => {});
            else await sleep(800);
          } else {
            await sleep(1000);
          }
        }
        return false;
      };

      if (scheduleDate) {
        const sched = formatLocalSchedule(scheduleDate);
        await ensureScheduleExpanded();

        // Open datepicker via VOM ref and enter exact studioDate ("Dec 11, 2026")
        await bsk.evaluate(`document.querySelector('#datepicker-trigger')?.scrollIntoView({ block: 'center' }); 'ok'`, { unverified: true });
        await sleep(300);
        const dpRef = await bsk.findRef(/button "(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d+, \d{4}"/i, { last: true });
        const curYtDate = String(await bsk.evaluate(`document.querySelector('#datepicker-trigger')?.innerText?.trim() || ''`, { unverified: true }) || '');
        if (curYtDate.toLowerCase() !== sched.studioDate.toLowerCase()) {
          if (dpRef) await bsk.click(dpRef, { waitMs: 700 });
          else {
            await bsk.evaluate(`document.querySelector('#datepicker-trigger')?.click(); 'ok'`, { unverified: true });
            await sleep(700);
          }
          const ytDateInpRef = await bsk.findRef(/textbox "(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d+, \d{4}"|textbox .*202\d/i, { last: true });
          if (ytDateInpRef) {
            await bsk.fill(ytDateInpRef, sched.studioDate, { waitMs: 300 }).catch(() => {});
            await bsk.press('Enter', { waitMs: 600 }).catch(() => {});
          } else {
            await bsk.evaluate(`((dateStr) => {
              const inp = document.querySelector('ytcp-date-picker input');
              if (!inp) return 'no-date-inp';
              inp.focus();
              inp.select();
              inp.value = dateStr;
              inp.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
              inp.dispatchEvent(new Event('change', { bubbles: true }));
              inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
              inp.blur();
              return 'ok:' + inp.value;
            })(${JSON.stringify(sched.studioDate)})`, { unverified: true });
            await sleep(800);
          }
        }

        // Set time in 12-hour format ("7:00 PM") inside #time-of-day-container input + pick matching dropdown item
        await bsk.evaluate(`((timeStr) => {
          const inp = document.querySelector('#time-of-day-container input');
          if (!inp) return 'no-time-inp';
          inp.scrollIntoView({ block: 'center' });
          inp.click();
          inp.focus();
          inp.select();
          inp.value = timeStr;
          inp.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
          inp.dispatchEvent(new Event('change', { bubbles: true }));
          inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
          return 'ok:' + inp.value;
        })(${JSON.stringify(sched.time12)})`, { unverified: true });
        await sleep(600);
        await bsk.evaluate(`((timeStr) => {
          const norm = s => String(s || '').replace(/\\s+/g, ' ').trim().toUpperCase();
          const items = [...document.querySelectorAll('tp-yt-paper-item, ytcp-text-menu tp-yt-paper-item')];
          const hit = items.find(el => norm(el.innerText) === norm(timeStr));
          if (hit) { hit.scrollIntoView({ block: 'center' }); hit.click(); return 'picked'; }
          document.querySelector('#time-of-day-container input')?.blur();
          return 'typed';
        })(${JSON.stringify(sched.time12)})`, { unverified: true });
        await sleep(600);
        // Dismiss any lingering time dropdown overlay so it cannot intercept the final Schedule click.
        const timeMenuOpen = await bsk.evaluate(`document.querySelector('ytcp-text-menu[open], tp-yt-iron-dropdown[aria-hidden="false"] tp-yt-paper-item') ? 'open' : ''`, { unverified: true });
        if (timeMenuOpen === 'open') await bsk.press('Escape', { waitMs: 350 }).catch(() => {});
        await sleep(400);
        const readBackYtDate = String(await bsk.evaluate(`document.querySelector('#datepicker-trigger')?.innerText?.replace(/\\s+/g, ' ').trim() || ''`, { unverified: true }) || '');
        if (!readBackYtDate || !readBackYtDate.toLowerCase().includes(sched.studioDate.toLowerCase())) {
          await bsk.evaluate(`((dateStr) => {
            document.querySelector('#datepicker-trigger')?.click();
            const inp = document.querySelector('ytcp-date-picker input');
            if (!inp) return 'no-inp';
            inp.focus(); inp.select(); inp.value = dateStr;
            inp.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
            inp.dispatchEvent(new Event('change', { bubbles: true }));
            inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
            inp.blur();
            return 'retried';
          })(${JSON.stringify(sched.studioDate)})`, { unverified: true }).catch(() => {});
          await sleep(800);
          const recheckDate = String(await bsk.evaluate(`document.querySelector('#datepicker-trigger')?.innerText?.replace(/\\s+/g, ' ').trim() || ''`, { unverified: true }) || '');
          if (!recheckDate || !recheckDate.toLowerCase().includes(sched.studioDate.toLowerCase())) {
            throw new Error(`Could not set YouTube schedule date to ${sched.studioDate} (picker stayed "${recheckDate || 'empty'}").`);
          }
        }
      } else {
        const pubRef = await bsk.findRef(/radio "Public"/i);
        if (pubRef) await bsk.click(pubRef, { waitMs: 700 });
        else {
          await bsk.evaluate(`(() => { const el = document.querySelector('tp-yt-paper-radio-button[name="PUBLIC"]'); if (el) { el.scrollIntoView({ block: 'center' }); el.click(); } return 'ok'; })()`, { unverified: true });
          await sleep(700);
        }
      }

      // 10. Capture final video ID before clicking Publish / Schedule, wait until upload & checks finish.
      const waitStart = Date.now();
      try {
        finalVideoId = await bsk.waitFor(async () => {
          const waitedMs = Date.now() - waitStart;
          const raw = await bsk.evaluate(`((waited, isSched) => {
            const isVis = el => {
              if (!el || el.closest('[aria-hidden="true"], [hidden]')) return false;
              const st = getComputedStyle(el);
              const r = el.getBoundingClientRect();
              return st.display !== 'none' && st.visibility !== 'hidden' && Number(st.opacity) !== 0 && r.width > 0 && r.height > 0;
            };
            const errs = [...document.querySelectorAll('.error-short, [role="alert"], .error-message, ytcp-ve-error-message')]
              .map(e => (e.innerText || '').trim()).filter(Boolean);
            const fatal = errs.find(t => /Daily upload limit|Upload failed|Processing abandoned|Duplicate upload|Video is too long|not supported/i.test(t));
            if (fatal) return 'ERR:' + fatal.slice(0, 180);

            const done = document.querySelector('#done-button');
            if (!isVis(done)) {
              // Same order as above: the open panel's tabs before the button behind it.
              for (const id of ['#step-badge-3', '#next-button', '#review-and-publish']) {
                const host = document.querySelector(id);
                if (!host || !isVis(host) || host.hasAttribute('disabled') || host.getAttribute('aria-disabled') === 'true') continue;
                (document.querySelector(id + ' button') || host).click();
                break;
              }
              return '';
            }
            const doneTxt = (done.innerText || '').trim();
            const dp = document.querySelector('#datepicker-trigger');
            if (isSched && !/Schedule/i.test(doneTxt)) {
              if (!isVis(dp)) {
                const schedBtn = document.querySelector('#second-container-expand-button button, #second-container-expand-button, #schedule-radio-button');
                if (schedBtn) schedBtn.click();
              } else {
                const radio = document.querySelector('#schedule-radio-button');
                if (radio && radio.getAttribute('aria-checked') !== 'true') radio.click();
              }
              return '';
            }
            if (done.hasAttribute('disabled') || done.getAttribute('aria-disabled') === 'true') return '';
            const uploadScope = document.querySelector('ytcp-uploads-dialog, ytcp-video-upload-progress, ytcp-uploads-still-processing-dialog') || document.body;
            const txt = uploadScope.innerText || '';
            if (/Uploading \\d+%/i.test(txt)) return '';
            // Give YouTube checks up to 35s to finish cleanly so "still checking" dialog does not interrupt scheduling.
            if (waited < 35000 && /Checking/i.test(txt) && !/Checks complete/i.test(txt)) return '';
            const linkScope = document.querySelector('ytcp-uploads-dialog, ytcp-video-metadata-editor') || uploadScope;
            const link = linkScope.querySelector('a[href*="youtu.be/"], a[href*="youtube.com/shorts/"], a[href*="youtube.com/watch"]');
            const href = link ? link.getAttribute('href') || '' : '';
            const m = href.match(/(?:youtu\\.be\\/|\\/shorts\\/|v=)([\\w-]{11})/);
            // Without a link the upload is not registered yet, and "Schedule" would do nothing.
            return m ? m[1] : waited > 45000 ? 'DONE_READY' : '';
          })(${waitedMs}, ${Boolean(scheduleDate)})`, { unverified: true });
          return raw || null;
        }, { timeoutMs: 240_000, intervalMs: 2000, label: 'YouTube upload processing to finish' });
      } catch (ytProcErr) {
        const diag = await bsk.evaluate(ytDiagScript, { unverified: true }).catch(() => '');
        if (diag) console.error('YouTube upload processing:', diag);
        throw ytProcErr;
      }
      if (String(finalVideoId || '').startsWith('ERR:')) {
        throw new Error(`YouTube Studio rejected the upload: ${finalVideoId.slice(4)}`);
      }

      const doneRef = await bsk.findRef(scheduleDate ? /button "Schedule"/i : /button "Publish"/i, { last: true });
      if (doneRef) await bsk.click(doneRef, { waitMs: 2200 }).catch(() => {});
      for (let clickTry = 0; clickTry < 2; clickTry++) {
        // Confirm any "still checking" interstitial before retrying #done-button.
        const stillCheckClicked = await bsk.evaluate(`(() => {
          const modal = document.querySelector('ytcp-uploads-still-processing-dialog');
          if (!modal) return '';
          const st = getComputedStyle(modal);
          if (st.display === 'none' || st.visibility === 'hidden') return '';
          const btn = modal.querySelector('#publish-anyway-button button, #publish-anyway-button, #confirm-button button, #confirm-button')
            || [...modal.querySelectorAll('ytcp-button, button')].find(b => /(Schedule|Publish)( anyway)?|Continue|Proceed/i.test(b.innerText || ''));
          if (!btn) return '';
          btn.click();
          return 'clicked';
        })()`, { unverified: true }).catch(() => '');
        if (stillCheckClicked === 'clicked') { await sleep(2200); break; }
        const stillHasDone = await bsk.evaluate(`(() => {
          const d = document.querySelector('#done-button');
          if (!d || d.closest('[aria-hidden="true"], [hidden]')) return '';
          const st = getComputedStyle(d);
          const r = d.getBoundingClientRect();
          if (st.display === 'none' || st.visibility === 'hidden' || Number(st.opacity) === 0 || r.width === 0 || r.height === 0) return '';
          if (d.hasAttribute('disabled') || d.getAttribute('aria-disabled') === 'true') return '';
          return 'yes';
        })()`, { unverified: true });
        if (stillHasDone !== 'yes') break;
        await bsk.evaluate(`(() => {
          const d = document.querySelector('#done-button button') || document.querySelector('#done-button');
          if (d) { d.scrollIntoView({ block: 'center' }); d.click(); }
          return 'ok';
        })()`, { unverified: true });
        await sleep(2200);
      }

      // If YouTube shows a "still checking" interstitial ("Schedule anyway" / "Publish anyway"), confirm it.
      const anywayRef = await bsk.findRef(/button "(Schedule|Publish) anyway"/i, { last: true });
      if (anywayRef) await bsk.click(anywayRef, { waitMs: 2500 }).catch(() => {});

      // Wait for the confirmation. Studio sometimes ignores a press while the panel is still settling, so press again as long as it stays open.
      let lastPress = Date.now(), presses = 0, closed = 0;
      try {
        const seen = await bsk.waitFor(async () => {
          const raw = await bsk.evaluate(`(() => {
            const shown = el => {
              if (!el || el.closest('[aria-hidden="true"], [hidden]')) return false;
              const st = getComputedStyle(el), r = el.getBoundingClientRect();
              return st.display !== 'none' && st.visibility !== 'hidden' && Number(st.opacity) !== 0 && r.width > 0 && r.height > 0;
            };
            const stillModal = document.querySelector('ytcp-uploads-still-processing-dialog');
            if (stillModal && getComputedStyle(stillModal).display !== 'none') {
              const btn = stillModal.querySelector('#publish-anyway-button button, #publish-anyway-button, #confirm-button button, #confirm-button')
                || [...stillModal.querySelectorAll('ytcp-button, button')].find(b => /(Schedule|Publish)( anyway)?|Continue|Proceed/i.test(b.innerText || ''));
              if (btn) { btn.click(); return ''; }
            }
            const shareDlg = document.querySelector('ytcp-video-share-dialog');
            const hasShareDlg = Boolean(shareDlg && getComputedStyle(shareDlg).display !== 'none' && getComputedStyle(shareDlg).visibility !== 'hidden');
            const hasDialogConfirm = hasShareDlg || /Video published|Video scheduled|Shorts published|Video will be made public|scheduled to become public/i.test(document.body.innerText || '');
            if (hasDialogConfirm) return 'CONFIRMED';
            const done = document.querySelector('#done-button');
            if (!shown(done)) return 'CLOSED';
            return done.hasAttribute('disabled') || done.getAttribute('aria-disabled') === 'true' ? '' : 'OPEN';
          })()`, { unverified: true });
          if (raw === 'OPEN' && presses < 5 && Date.now() - lastPress > 7000) {
            presses++;
            const again = await bsk.findRef(scheduleDate ? /button "Schedule"/i : /button "Publish"/i, { last: true });
            if (again && presses % 2) await bsk.click(again, { waitMs: 1200 }).catch(() => {});
            else await bsk.evaluate(`(() => { const d = document.querySelector('#done-button button') || document.querySelector('#done-button'); if (d) d.click(); return 'ok'; })()`, { unverified: true });
            lastPress = Date.now();
          }
          closed = raw === 'CLOSED' ? closed + 1 : 0; // the panel is gone for a moment before the confirmation shows
          return raw === 'CONFIRMED' || closed > 2 ? raw : null;
        }, { timeoutMs: 60_000, intervalMs: 1500, label: 'YouTube publish confirmation' });
        return seen === 'CONFIRMED';
      } catch {
        return false; // the page of the video has the last word
      }
    };

    // The panel can close without having scheduled anything, so only YouTube's own status counts.
    let finalVideoId = '';
    const knownId = () => [finalVideoId, videoId].find(v => YT_VIDEO_ID.test(v || '')) || '';
    const isLive = async id => {
      if (!id) return false;
      await bsk.nav(`https://studio.youtube.com/video/${id}/edit`, { waitMs: 3500 });
      const status = await bsk.waitFor(async () => {
        const raw = String(await bsk.evaluate(`(() => {
          const status = (document.querySelector('ytcp-video-metadata-visibility')?.innerText || '').replace(/\\s+/g, ' ').trim();
          return status || (document.querySelector('#review-and-publish') ? 'Draft' : '');
        })()`, { unverified: true }) || '');
        return raw || null;
      }, { timeoutMs: 25_000, intervalMs: 1500, label: 'the video status' }).catch(() => '');
      return (scheduleDate ? /\bScheduled\b/i : /\bPublic\b/i).test(status);
    };

    let confirmed = false, failure = null;
    try {
      confirmed = await finishInPanel();
    } catch (err) {
      if (/rejected the upload/i.test(err.message)) throw err;
      failure = err;
    }
    if (!confirmed && knownId()) {
      // Finish the draft that is already there instead of leaving it behind and uploading the clip again.
      confirmed = await isLive(knownId());
      if (!confirmed) {
        failure = null;
        confirmed = await finishInPanel().catch(err => { failure = err; return false; }) || await isLive(knownId());
      }
    }
    if (!confirmed) {
      throw failure || new Error(`Timed out waiting for YouTube publish confirmation. The clip is ${knownId() ? 'saved as a draft' : 'not visible yet'} in YouTube Studio.`);
    }
    const confirmedId = knownId();

    const resolvedId = [confirmedId, finalVideoId, videoId].find(v => YT_VIDEO_ID.test(v || '')) || ('yt-' + randomUUID().slice(0, 11));

    // 11. Optional: Post clip-specific firstComment right on the watch page when published immediately.
    let commentError = '';
    let commentPosted = false;
    if (firstComment && !scheduleDate && YT_VIDEO_ID.test(resolvedId)) {
      try {
        commentPosted = await postCommentOnOpenSession(bsk, resolvedId, firstComment);
      } catch (err) {
        commentError = err.message;
      }
    }

    const effectiveScheduleDate = scheduleDate ? formatLocalSchedule(scheduleDate).iso : null;
    return {
      id: resolvedId,
      videoId: YT_VIDEO_ID.test(resolvedId) ? resolvedId : '',
      status: scheduleDate ? 'scheduled' : 'published',
      scheduleDate: effectiveScheduleDate,
      url: YT_VIDEO_ID.test(resolvedId) ? `https://youtube.com/shorts/${resolvedId}` : '',
      ...(commentPosted && { commentPosted: true }),
      ...(commentError && { commentError })
    };
  });
}

async function postCommentOnOpenSession(bsk, videoId, firstComment, { skipNav = false } = {}) {
  const clean = String(firstComment || '').trim().slice(0, 500);
  if (!clean || !YT_VIDEO_ID.test(videoId || '')) return false;
  if (!skipNav) await bsk.nav(`https://www.youtube.com/watch?v=${videoId}`, { waitMs: 3500 });
  await bsk.evaluate('window.scrollBy(0, 600); "ok"');
  await sleep(1500);
  const boxReady = await bsk.waitFor(async () => {
    const ok = await bsk.evaluate(`(() => {
      const p = document.querySelector('#placeholder-area');
      if (p) { p.click(); return 'ok'; }
      return '';
    })()`);
    return ok || null;
  }, { timeoutMs: 15_000, intervalMs: 1200, label: 'YouTube comment box' });
  if (!boxReady) return false;
  await sleep(600);
  const inserted = await bsk.evaluate(`((text) => {
    const root = document.querySelector('#contenteditable-root');
    if (!root) return 'no-root';
    root.focus();
    document.execCommand('insertText', false, text);
    root.dispatchEvent(new InputEvent('input', { bubbles: true }));
    return 'ok';
  })(${JSON.stringify(clean)})`);
  if (inserted !== 'ok') return false;
  await sleep(600);
  await bsk.evaluate(`(() => {
    const btn = document.querySelector('#submit-button button, #submit-button');
    if (btn) btn.click();
    return 'ok';
  })()`);
  await sleep(1500);
  return true;
}

async function postYoutubeFirstCommentViaBrowser({ browser, videoId, firstComment, run = defaultRunner() }) {
  if (!YT_VIDEO_ID.test(videoId || '')) throw new Error('Invalid YouTube video ID.');
  return withBskSession({ browser, url: `https://www.youtube.com/watch?v=${videoId}`, run, waitMs: 2500 }, async bsk => {
    const ok = await postCommentOnOpenSession(bsk, videoId, firstComment, { skipNav: true });
    if (!ok) throw new Error('Could not submit first comment on YouTube.');
    return { posted: true };
  });
}

/* ───────── Native Facebook Reels Upload (Meta Business Suite) via BrowserSkill ───────── */

/**
 * Build a spoiler-free, engagement-first Facebook Reels caption.
 * Uses the clip's clip-specific `firstComment` question right under the title to drive comments & DM shares
 * (Meta's top ranking signals past the 200–300 view test gate) while keeping creator attribution & clean hashtags.
 */
function buildFacebookReelCaption({ title = '', description = '', firstComment = '', creator = '' } = {}) {
  const cleanTitle = String(title || '').trim();
  const cleanDesc = String(description || '').trim();
  const cleanPrompt = String(firstComment || '').trim();
  const creditMatch = cleanDesc.match(/^Credit:\s*(.+)$/im);
  const creditName = String(creator || (creditMatch ? creditMatch[1] : '') || '').trim();
  const defaultTags = '#reels #hindicomedy #standupcomedy #comedyreels #entertainment';
  const existingHashtags = (cleanDesc.match(/#[a-z0-9_]+/gi) || []).join(' ');

  if (cleanPrompt) {
    const ctaLine = /comment|share|tag/i.test(cleanPrompt)
      ? `👇 ${cleanPrompt}`
      : `👇 ${cleanPrompt} Comment & share with a friend!`;
    const parts = [cleanTitle, ctaLine];
    if (creditName) parts.push(`Credit: ${creditName}`);
    parts.push(/#reels\b/i.test(existingHashtags) ? existingHashtags : defaultTags);
    return parts.filter(Boolean).join('\n\n').slice(0, 2200);
  }

  const baseCaption = [cleanTitle, cleanDesc].filter(Boolean).join('\n\n');
  return (/#reels\b/i.test(baseCaption) ? baseCaption : `${baseCaption}\n\n${defaultTags}`).slice(0, 2200);
}

async function publishFacebookViaBrowser({
  browser, facebookPageId = '', file, title, description, firstComment = '', creator = '',
  tags = [], scheduleDate = null, run = defaultRunner()
}) {
  const composerUrl = facebookPageId
    ? `https://business.facebook.com/latest/reels_composer?asset_id=${encodeURIComponent(facebookPageId)}`
    : 'https://business.facebook.com/latest/reels_composer';

  return withBskSession({ browser, url: composerUrl, run, waitMs: 3500 }, async bsk => {
    const statusCheck = JSON.parse(await bsk.evaluate(`(() => {
      const href = location.href;
      const text = (document.body.innerText || '').slice(0, 500);
      return JSON.stringify({ href, loggedOut: /\\/login|checkpoint/i.test(href) || /Log in to Facebook/i.test(text) });
    })()`));
    if (statusCheck.loggedOut) {
      throw new Error(`Facebook / Meta Business Suite is signed out in browser “${browser}”. Sign in at business.facebook.com and retry.`);
    }
    if (facebookPageId && statusCheck.href && /[?&]asset_id=([^&]+)/.test(statusCheck.href)) {
      const actualAsset = decodeURIComponent(statusCheck.href.match(/[?&]asset_id=([^&]+)/)[1]);
      if (actualAsset && actualAsset !== String(facebookPageId)) {
        throw new Error(`Meta Business Suite opened a different Page (${actualAsset}) instead of ${facebookPageId}.`);
      }
    }

    // Dismiss promotional mobile-app QR dialog if Meta Business Suite displays one.
    const promoDone = await bsk.findRef(/button "Done"/i);
    if (promoDone) await bsk.click(promoDone, { waitMs: 800 }).catch(() => {});

    // 1. Stream local MP4 into page memory and intercept Meta Business Suite's dynamic input[type=file].click().
    const buf = await fs.promises.readFile(file);
    const b64 = buf.toString('base64');
    const CHUNK = process.platform === 'win32' ? 20 * 1024 : process.platform === 'linux' ? 96 * 1024 : 512 * 1024;
    await bsk.sync();
    await bsk.evaluate('window.__2pxChunks = []; "ok"', { unverified: true });
    for (let offset = 0; offset < b64.length; offset += CHUNK) {
      await bsk.evaluate(`window.__2pxChunks.push(${JSON.stringify(b64.slice(offset, offset + CHUNK))}); window.__2pxChunks.length`, { unverified: true });
    }
    const hookState = await bsk.evaluate(`(() => {
      const joined = (window.__2pxChunks || []).join('');
      window.__2pxChunks = null;
      const bin = atob(joined);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const fileObj = new File([bytes], ${JSON.stringify(path.basename(file))}, { type: 'video/mp4' });
      const existing = document.querySelector('input[type="file"]');
      if (existing) {
        const dt = new DataTransfer();
        dt.items.add(fileObj);
        existing.files = dt.files;
        existing.dispatchEvent(new Event('input', { bubbles: true }));
        existing.dispatchEvent(new Event('change', { bubbles: true }));
        return 'DIRECT';
      }
      window.__2pxFile = fileObj;
      window.__2pxAttached = false;
      const origClick = HTMLInputElement.prototype.click;
      window.__2pxOrigClick = origClick;
      HTMLInputElement.prototype.click = function(...args) {
        if (this.type === 'file' && window.__2pxFile) {
          HTMLInputElement.prototype.click = origClick;
          const dt = new DataTransfer();
          dt.items.add(window.__2pxFile);
          window.__2pxFile = null;
          Object.defineProperty(this, 'files', { value: dt.files, configurable: true });
          this.dispatchEvent(new Event('input', { bubbles: true }));
          this.dispatchEvent(new Event('change', { bubbles: true }));
          window.__2pxAttached = true;
          return;
        }
        return origClick.apply(this, args);
      };
      return 'HOOKED';
    })()`, { unverified: true, timeout: 60_000 });

    if (hookState === 'HOOKED') {
      const addBtn = await bsk.waitFor(async () => {
        const ref = await bsk.findRef(/button "Add video"|button "Upload video"/i);
        if (ref) return ref;
        const lateDone = await bsk.findRef(/button "Done"/i);
        if (lateDone) await bsk.click(lateDone, { waitMs: 500 }).catch(() => {});
        return null;
      }, { timeoutMs: 25_000, intervalMs: 1500, label: 'Add video button in Meta Business Suite' })
        .catch(() => null);
      if (!addBtn) throw new Error('Could not find the Add video button in Meta Business Suite.');
      await bsk.click(addBtn, { waitMs: 2200 });
      await bsk.evaluate(`if (window.__2pxOrigClick) HTMLInputElement.prototype.click = window.__2pxOrigClick; 'ok'`, { unverified: true });
      const attached = await bsk.evaluate(`window.__2pxAttached ? 'yes' : ''`, { unverified: true });
      if (!attached) throw new Error('Meta Business Suite did not accept the video file.');
    }

    // 2. Fill Reel caption / description via real CDP input (Meta Lexical ignores synthetic JS paste events).
    const caption = buildFacebookReelCaption({ title, description, firstComment, creator });
    await bsk.waitFor(async () => {
      const ok = await bsk.evaluate(`document.querySelector('[contenteditable="true"][role="textbox"], textarea') ? 'ready' : ''`, { unverified: true });
      return ok || null;
    }, { timeoutMs: 45_000, intervalMs: 1500, label: 'Facebook Reel caption editor' });

    await bsk.evaluate(`document.querySelector('[contenteditable="true"][role="textbox"], textarea')?.scrollIntoView({ block: 'center' }); 'ok'`, { unverified: true });
    await sleep(400);
    const capRef = await bsk.findRef(/textbox "Write in the dialogue box|textbox "Describe your reel|textbox .*post/i);
    if (capRef) {
      await bsk.click(capRef, { waitMs: 350 }).catch(() => {});
      await bsk.fill(capRef, caption, { waitMs: 600, noClear: true }).catch(() => {});
      await bsk.press('Escape', { waitMs: 250 }).catch(() => {});
      await bsk.evaluate(`document.activeElement?.blur(); 'ok'`, { unverified: true }).catch(() => {});
    }
    const filledLen = Number(await bsk.evaluate(`(document.querySelector('[contenteditable="true"][role="textbox"], textarea')?.innerText || document.querySelector('textarea')?.value || '').trim().length`, { unverified: true })) || 0;
    if (!filledLen) {
      await bsk.evaluate(`((text) => {
        const el = document.querySelector('[contenteditable="true"][role="textbox"], textarea');
        if (!el) return 'none';
        el.scrollIntoView({ block: 'center' });
        el.focus();
        if (el.tagName === 'TEXTAREA') {
          el.value = text;
          el.dispatchEvent(new Event('input', { bubbles: true }));
        } else {
          document.execCommand('selectAll', false, null);
          document.execCommand('insertText', false, text);
          el.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true }));
        }
        return 'ok';
      })(${JSON.stringify(caption)})`, { unverified: true });
      await sleep(600);
    }

    // 2b. Optional: Add up to 5 discovery Tags into Meta's Tags combobox so Facebook indexes the topic.
    const cleanTags = (Array.isArray(tags) ? tags : []).map(t => String(t || '').trim()).filter(Boolean).slice(0, 5);
    if (cleanTags.length) {
      await bsk.evaluate(`document.querySelector('input[placeholder*="keywords" i], [role="combobox"][aria-label="Tags"]')?.scrollIntoView({ block: 'center' }); 'ok'`, { unverified: true });
      await sleep(300);
      const tagsRef = await bsk.findRef(/combobox "Tags"/i);
      if (tagsRef) {
        for (const tag of cleanTags) {
          await bsk.click(tagsRef, { waitMs: 300 }).catch(() => {});
          await bsk.fill(tagsRef, tag, { waitMs: 300 }).catch(() => {});
          await bsk.press('Enter', { waitMs: 450 }).catch(() => {});
        }
      }
    }
    await sleep(600);

    // 3. Wait until video finishes uploading so footer "Next" becomes enabled (skip Thumbnail carousel's Next arrow),
    //    then step Create -> Edit -> Share. Fail fast if Meta's server hits a transient thumbnail error (95% stall).
    let thumbFailSince = 0;
    const uploadReady = await bsk.waitFor(async () => {
      const state = await bsk.evaluate(`(() => {
        const nextBtns = [...document.querySelectorAll('[role="button"], button')]
          .filter(x => /^Next$/i.test((x.innerText || '').trim()) && x.offsetParent !== null);
        const footerNext = nextBtns.at(-1);
        if (footerNext && footerNext.getAttribute('aria-disabled') !== 'true' && !footerNext.hasAttribute('disabled')) return 'ready';
        if (/The thumbnail you selected could not be added/i.test(document.body.innerText || '')) return 'thumb-err';
        return '';
      })()`, { unverified: true });
      if (state === 'ready') return 'ready';
      if (state === 'thumb-err') {
        thumbFailSince ||= Date.now();
        if (Date.now() - thumbFailSince >= 20_000) return 'META_THUMB_ERROR';
      } else {
        thumbFailSince = 0;
      }
      return null;
    }, { timeoutMs: 240_000, intervalMs: 2000, label: 'Facebook Reel video upload' });
    if (uploadReady === 'META_THUMB_ERROR') {
      throw new Error('Meta Business Suite hit a temporary upload error (stuck at 95% thumbnail processing). Retry shortly.');
    }

    // Advance Create -> Edit -> Share reliably (wait until Scheduling options appear rather than fixed 2 clicks).
    let lastNextAt = 0;
    await bsk.waitFor(async () => {
      const state = await bsk.evaluate(`((canClick) => {
        const txt = document.body.innerText || '';
        const hasShareStep = /Share now/i.test(txt) && /Schedule/i.test(txt) &&
          [...document.querySelectorAll('[role="button"], button, [role="radio"]')].some(x => /^Share now$/i.test((x.innerText || '').trim()) && x.offsetParent !== null);
        if (hasShareStep) return 'share';
        if (!canClick) return '';
        const nextBtns = [...document.querySelectorAll('[role="button"], button')]
          .filter(x => /^Next$/i.test((x.innerText || '').trim()) && x.offsetParent !== null &&
            x.getAttribute('aria-disabled') !== 'true' && !x.hasAttribute('disabled'));
        const b = nextBtns.at(-1);
        if (b) {
          b.scrollIntoView({ block: 'center' });
          b.click();
          return 'clicked-next';
        }
        return '';
      })(${Date.now() - lastNextAt >= 2200})`, { unverified: true });
      if (state === 'share') return 'share';
      if (state === 'clicked-next') lastNextAt = Date.now();
      return null;
    }, { timeoutMs: 45_000, intervalMs: 1200, label: 'Facebook Reel Share step' });
    await sleep(800);

    // 4. Select Schedule or Share now, set date/time via native keyboard fill (so React spinbuttons commit), and submit.
    if (scheduleDate) {
      const sched = formatLocalSchedule(scheduleDate);
      await bsk.evaluate(`(() => {
        const el = [...document.querySelectorAll('[role="button"], button, [role="radio"]')].find(x => /^Schedule$/i.test((x.innerText || '').trim()) && x.offsetParent !== null);
        if (el) { el.setAttribute('data-2px-sched-opt', '1'); el.scrollIntoView({ block: 'center' }); el.click(); return 'ok'; }
        return 'none';
      })()`, { unverified: true });
      await sleep(1200);

      const dateInfo = JSON.parse(await bsk.evaluate(`(() => {
        const inp = [...document.querySelectorAll('input')].find(i => /dd\\/mm|mm\\/dd|date/i.test((i.placeholder || '') + ' ' + (i.getAttribute('aria-label') || '')));
        if (inp) inp.scrollIntoView({ block: 'center' });
        return JSON.stringify({
          placeholder: (inp?.placeholder || '').toLowerCase(),
          value: (inp?.value || '').trim()
        });
      })()`, { unverified: true }) || '{}');
      const datePlaceholder = String(dateInfo.placeholder || '');
      const curDateVal = String(dateInfo.value || '').trim().toLowerCase();
      const dateVal = datePlaceholder.startsWith('dd') ? sched.euDate
        : datePlaceholder.startsWith('mm') ? sched.usDate : sched.fullDate;
      const readDateVal = async () => String(await bsk.evaluate(`(() => {
        const inp = [...document.querySelectorAll('input')].find(i => /dd\\/mm|mm\\/dd|date/i.test((i.placeholder || '') + ' ' + (i.getAttribute('aria-label') || '')));
        return (inp?.value || '').trim();
      })()`, { unverified: true }) || '').trim().toLowerCase();
      const dateMatchesTarget = val => Boolean(val) && [sched.fullDate, sched.euDate, sched.usDate, sched.studioDate]
        .some(candidate => candidate && val === String(candidate).toLowerCase());

      if (!dateMatchesTarget(curDateVal)) {
        const escapedFullDate = sched.fullDate.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        let matched = false;
        for (let dTry = 0; dTry < 3 && !matched; dTry++) {
          await bsk.evaluate(`(() => {
            const inp = [...document.querySelectorAll('input')].find(i => /dd\\/mm|mm\\/dd|date/i.test((i.placeholder || '') + ' ' + (i.getAttribute('aria-label') || '')));
            if (inp) inp.scrollIntoView({ block: 'center' });
            return 'ok';
          })()`, { unverified: true }).catch(() => {});
          await sleep(250);
          // Click the visible Date textbox directly (Meta's "Date picker" button sits covered behind the textbox).
          const dateRef = await bsk.findRef(/textbox .*Date picker|textbox .*placeholder="(dd\/mm\/yyyy|mm\/dd\/yyyy)"|textbox .*202\d/i);
          if (!dateRef) {
            await sleep(500);
            continue;
          }
          await bsk.click(dateRef, { waitMs: 900 }).catch(() => {});
          // Pick the topmost clickable full-date button in Meta's open calendar grid (e.g. button "Friday, 18 December 2026").
          const sCal = await bsk.sync();
          const dayLine = (sCal?.observation?.text || '').split('\n')
            .find(l => new RegExp(`button "[^"]*\\b${escapedFullDate}"`, 'i').test(l) && !/\[disabled\]/i.test(l));
          const dayRef = /@e\d+/.exec(dayLine || '')?.[0] || null;
          if (dayRef) {
            await bsk.click(dayRef, { waitMs: 800 }).catch(() => {});
          }
          if (dateMatchesTarget(await readDateVal())) {
            matched = true;
            break;
          }
          // Fallback for dates in another month or when calendar click missed: refresh ref and use CDP fill.
          const freshDateRef = await bsk.findRef(/textbox .*Date picker|textbox .*placeholder="(dd\/mm\/yyyy|mm\/dd\/yyyy)"|textbox .*202\d/i);
          if (freshDateRef) {
            await bsk.click(freshDateRef, { waitMs: 250 }).catch(() => {});
            await bsk.fill(freshDateRef, dateVal, { waitMs: 400 }).catch(() => {});
            await bsk.press('Enter', { waitMs: 450 }).catch(() => {});
            if (dateMatchesTarget(await readDateVal())) {
              matched = true;
              break;
            }
            const freshDateRef2 = await bsk.findRef(/textbox .*Date picker|textbox .*placeholder="(dd\/mm\/yyyy|mm\/dd\/yyyy)"|textbox .*202\d/i);
            if (freshDateRef2) {
              await bsk.fill(freshDateRef2, sched.fullDate, { waitMs: 400 }).catch(() => {});
              await bsk.press('Enter', { waitMs: 450 }).catch(() => {});
              if (dateMatchesTarget(await readDateVal())) {
                matched = true;
                break;
              }
            }
          }
          await bsk.press('Escape', { waitMs: 350 }).catch(() => {});
        }
        const finalDateVal = await readDateVal();
        if (!matched && !dateMatchesTarget(finalDateVal)) {
          throw new Error(`Could not set Facebook Reel schedule date to ${sched.fullDate} (input stayed "${finalDateVal || 'empty'}").`);
        }
        await bsk.press('Escape', { waitMs: 250 }).catch(() => {});
      }

      await bsk.evaluate(`document.querySelector('input[role="spinbutton"], [role="spinbutton"]')?.scrollIntoView({ block: 'center' }); 'ok'`, { unverified: true });
      await sleep(300);
      const sSched = await bsk.sync();
      const spinRefs = (sSched?.observation?.text || '').split('\n')
        .filter(l => /spinbutton/i.test(l))
        .map(l => /@e\d+/.exec(l)?.[0])
        .filter(Boolean);
      const meridiemRef = await bsk.findRef(/spinbutton "meridiem"|textbox "meridiem"|combobox "meridiem"/i);
      const hoursRef = (await bsk.findRef(/spinbutton "hours"|textbox "hours"/i)) || spinRefs[0] || null;
      const minsRef = (await bsk.findRef(/spinbutton "minutes"|textbox "minutes"/i)) || spinRefs[1] || null;
      const targetHour = meridiemRef ? sched.hour12.padStart(2, '0') : sched.hour24;
      const typeDigits = async (ref, str) => {
        if (!ref) return;
        await bsk.click(ref, { waitMs: 250 }).catch(() => {});
        for (const ch of String(str)) {
          await bsk.press(ch, { waitMs: 110 }).catch(() => {});
        }
        await sleep(220);
      };
      for (let tTry = 0; tTry < 2; tTry++) {
        await typeDigits(hoursRef, targetHour);
        await typeDigits(minsRef, sched.minute);
        if (meridiemRef) {
          await bsk.click(meridiemRef, { waitMs: 200 }).catch(() => {});
          await bsk.press(sched.ampm[0].toLowerCase(), { waitMs: 250 }).catch(() => {});
        }
        await bsk.press('Tab', { waitMs: 400 }).catch(() => {});
        const timeOk = await bsk.evaluate(`((h, m) => {
          const txt = (document.body.innerText || '').replace(/\\s+/g, ' ');
          const mTxt = txt.match(/Time input[^A-Za-z0-9]*(\\d{1,2})\\s*:\\s*(\\d{2})/i);
          if (!mTxt) return 'ok';
          return (Number(mTxt[1]) === Number(h) && mTxt[2] === m) ? 'ok' : '';
        })(${JSON.stringify(targetHour)}, ${JSON.stringify(sched.minute)})`, { unverified: true });
        if (timeOk === 'ok') break;
        await sleep(300);
      }
      await sleep(500);
    } else {
      await bsk.evaluate(`(() => {
        const el = [...document.querySelectorAll('[role="button"], button, [role="radio"]')].find(x => /^Share now$/i.test((x.innerText || '').trim()) && x.offsetParent !== null);
        if (el) { el.scrollIntoView({ block: 'center' }); el.click(); }
        return 'ok';
      })()`, { unverified: true });
      await sleep(800);
    }

    const submitWord = scheduleDate ? 'Schedule' : 'Share';
    // Wait for the FOOTER submit CTA specifically (excluding the scheduling-option card tagged above,
    // and checking disabled BEFORE selecting .at(-1)), so a disabled footer "Schedule" button never
    // falls back to clicking the "Schedule" option card.
    try {
      await bsk.waitFor(async () => {
        const ok = await bsk.evaluate(`((word) => {
          const all = [...document.querySelectorAll('[role="button"], button')].filter(x =>
            new RegExp('^' + word + '$', 'i').test((x.innerText || '').trim()) &&
            x.offsetParent !== null &&
            x.getAttribute('data-2px-sched-opt') !== '1'
          );
          const footerBtn = all.at(-1);
          if (!footerBtn) return '';
          const disabled = footerBtn.getAttribute('aria-disabled') === 'true' || footerBtn.hasAttribute('disabled');
          return disabled ? '' : 'ready';
        })(${JSON.stringify(submitWord)})`, { unverified: true });
        return ok || null;
      }, { timeoutMs: 120_000, intervalMs: 2000, label: 'Facebook Reel publish button' });
    } catch (btnErr) {
      const diag = await bsk.evaluate(`(() => {
        const inp = [...document.querySelectorAll('input')].find(i => /dd\\/mm|mm\\/dd|date/i.test((i.placeholder || '') + ' ' + (i.getAttribute('aria-label') || '')));
        const timeTxt = (document.body.innerText || '').match(/Time input[\\s\\S]{0,60}/)?.[0] || '';
        const alerts = [...document.querySelectorAll('[role="alert"], [aria-live]')]
          .map(e => (e.innerText || '').trim()).filter(Boolean).slice(0, 3);
        return JSON.stringify({ dateVal: inp?.value || '', timeTxt, alerts });
      })()`, { unverified: true }).catch(() => '');
      throw new Error(`${btnErr.message}${diag ? ` [${diag}]` : ''}`);
    }

    // Click the footer CTA (next to "Back") via real CDP click when distinguishable, else DOM click.
    const submitSnap = await bsk.sync();
    const submitRe = new RegExp(`button "${submitWord}"`, 'i');
    const submitRefs = (submitSnap?.observation?.text || '').split('\n')
      .filter(l => submitRe.test(l))
      .map(l => /@e\d+/.exec(l)?.[0])
      .filter(Boolean);
    const footerSubmitRef = (!scheduleDate || submitRefs.length >= 2) ? (submitRefs.at(-1) || null) : null;
    if (footerSubmitRef) {
      await bsk.click(footerSubmitRef, { waitMs: 1500 }).catch(() => {});
    } else {
      await bsk.evaluate(`((word) => {
        const all = [...document.querySelectorAll('[role="button"], button')].filter(x =>
          new RegExp('^' + word + '$', 'i').test((x.innerText || '').trim()) &&
          x.offsetParent !== null &&
          x.getAttribute('data-2px-sched-opt') !== '1'
        );
        const btn = all.at(-1);
        if (btn && btn.getAttribute('aria-disabled') !== 'true' && !btn.hasAttribute('disabled')) {
          btn.scrollIntoView({ block: 'center' });
          btn.click();
          return 'clicked';
        }
        return 'none';
      })(${JSON.stringify(submitWord)})`, { unverified: true });
    }

    // Wait for Meta Business Suite to accept and leave reels_composer (or show confirmation).
    try {
      await bsk.waitFor(async () => {
        const state = await bsk.evaluate(`(() => {
          if (!/reels_composer/i.test(location.href) && location.hostname === 'business.facebook.com' && !/\\/login|checkpoint|loginpage/i.test(location.href)) return 'REDIRECTED';
          const txt = document.body.innerText || '';
          if (/has been scheduled|Reel scheduled|Your reel is being processed|Your reel has been shared|View in Planner/i.test(txt)) return 'CONFIRMED';
          return '';
        })()`, { unverified: true });
        return state || null;
      }, { timeoutMs: 60_000, intervalMs: 2000, label: 'Facebook Reel confirmation' });
    } catch (confirmErr) {
      const diag = await bsk.evaluate(`(() => {
        const alerts = [...document.querySelectorAll('[role="alert"], [aria-live]')]
          .map(e => (e.innerText || '').trim()).filter(Boolean).slice(0, 3);
        const btns = [...document.querySelectorAll('[role="button"], button')]
          .filter(x => /^(Schedule|Share|Next|Back)$/i.test((x.innerText || '').trim()) && x.offsetParent !== null)
          .map(x => (x.innerText || '').trim() + (x.getAttribute('aria-disabled') === 'true' || x.hasAttribute('disabled') ? ':disabled' : ':enabled'));
        return JSON.stringify({ href: location.href, alerts, btns });
      })()`, { unverified: true }).catch(() => '');
      throw new Error(`${confirmErr.message}${diag ? ` [${diag}]` : ''}`);
    }

    return {
      id: 'fb-' + randomUUID().slice(0, 12),
      status: scheduleDate ? 'scheduled' : 'published',
      scheduleDate: scheduleDate ? formatLocalSchedule(scheduleDate).iso : null
    };
  });
}

/* ───────── Cancel YouTube Video via BrowserSkill ───────── */

async function cancelYoutubeViaBrowser({ browser, videoId, run = defaultRunner() }) {
  if (!YT_VIDEO_ID.test(videoId || '')) throw new Error('Invalid YouTube video ID.');
  await withBskSession({ browser, url: `https://studio.youtube.com/video/${videoId}/edit`, run, waitMs: 2500 }, async bsk => {
    const optRef = await bsk.findRef(/button "Options"/i);
    if (!optRef) throw new Error('Could not find the Options menu on YouTube Studio for this video.');
    await bsk.click(optRef, { waitMs: 700 });
    const delItem = await bsk.findRef(/menuitem "Delete forever"/i);
    if (!delItem) throw new Error('Could not find Delete forever in YouTube Studio.');
    await bsk.click(delItem, { waitMs: 800 });
    const confirmBox = await bsk.findRef(/checkbox/i);
    if (confirmBox) await bsk.click(confirmBox, { waitMs: 400 });
    const confirmBtn = await bsk.findRef(/button "Delete forever"/i);
    if (!confirmBtn) throw new Error('Could not confirm deletion in YouTube Studio.');
    await bsk.click(confirmBtn, { waitMs: 2000 });
  });
}

/* ───────── Free Public YouTube Stats & History via yt-dlp (Zero API Quota) ───────── */

function findYtDlp(engineDir) {
  const venvBin = process.platform === 'win32'
    ? path.join(engineDir, '.venv', 'Scripts', 'yt-dlp.exe')
    : path.join(engineDir, '.venv', 'bin', 'yt-dlp');
  return resolveExecutable(process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp', [venvBin]);
}

async function readPublicYoutubePerformance(engineDir, videoId) {
  if (!YT_VIDEO_ID.test(videoId || '')) return { status: 'pending' };
  const bin = findYtDlp(engineDir);
  try {
    const { stdout } = await execFileAsync(bin, ['-J', '--skip-download', `https://www.youtube.com/watch?v=${videoId}`], {
      timeout: 30_000, maxBuffer: 8 * 1024 * 1024, windowsHide: true
    });
    const info = JSON.parse(stdout);
    const ts = Number(info.timestamp);
    const publishedAt = Number.isFinite(ts) && ts > 0
      ? new Date(ts * 1000).toISOString()
      : (info.upload_date && /^\d{8}$/.test(info.upload_date)
        ? `${info.upload_date.slice(0, 4)}-${info.upload_date.slice(4, 6)}-${info.upload_date.slice(6, 8)}T00:00:00.000Z`
        : null);
    const views = info.view_count === null || info.view_count === undefined ? NaN : Number(info.view_count);
    if (!publishedAt || !Number.isSafeInteger(views) || views < 0) return { status: 'pending', videoId, publishedAt };
    return {
      status: 'published',
      videoId,
      publishedAt,
      measuredAt: new Date().toISOString(),
      metrics: {
        views,
        likes: Number.isSafeInteger(info.like_count) ? info.like_count : null,
        comments: Number.isSafeInteger(info.comment_count) ? info.comment_count : null
      }
    };
  } catch (err) {
    const msg = err.stderr || err.message || '';
    if (/Private video/i.test(msg)) {
      return { status: 'pending', videoId };
    }
    if (/Video unavailable|This video has been removed/i.test(msg)) {
      return { status: 'failed', videoId };
    }
    throw new Error('Could not read public YouTube stats for this Short.');
  }
}

async function readPublicYoutubeHistory(engineDir, channelId) {
  if (!YT_CHANNEL_ID.test(channelId || '')) return [];
  const bin = findYtDlp(engineDir);
  const { stdout } = await execFileAsync(bin, [
    '--flat-playlist', '--extractor-args', 'youtubetab:approximate_date', '-J',
    `https://www.youtube.com/channel/${channelId}/shorts`
  ], {
    timeout: 45_000, maxBuffer: 12 * 1024 * 1024, windowsHide: true
  });
  const data = JSON.parse(stdout);
  const cutoff = Date.now() - 90 * 86_400_000;
  const posts = [];
  for (const entry of (data.entries || []).slice(0, 60)) {
    const ts = Number(entry?.timestamp);
    const views = Number(entry?.view_count);
    if (!Number.isFinite(ts) || ts * 1000 < cutoff || !Number.isSafeInteger(views) || views < 0) continue;
    posts.push({
      publishedAt: new Date(ts * 1000).toISOString(),
      views,
      durationSec: Number.isFinite(entry.duration) && entry.duration > 0 ? entry.duration : null
    });
  }
  return posts;
}

module.exports = {
  YOUTUBE_CATEGORY_NAMES,
  BEFOREUNLOAD_SUPPRESS_JS,
  extractDialogIds,
  dismissPendingDialogs,
  parseBrowsersTable,
  formatLocalSchedule,
  buildFacebookReelCaption,
  findChromeProfileDir,
  lookupChromeProfileDir,
  rememberChromeProfileDir,
  tryWakeChromeProfile,
  listBrowsers,
  verifyBrowser,
  publishYoutubeViaBrowser,
  postYoutubeFirstCommentViaBrowser,
  publishFacebookViaBrowser,
  cancelYoutubeViaBrowser,
  readPublicYoutubePerformance,
  readPublicYoutubeHistory
};
