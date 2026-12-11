// Direct native browser publishing via BrowserSkill (`bsk`) — zero API keys, zero Zernio, works Public today.
// Drives the user's already-logged-in Chrome profile (e.g. `ATX`) for:
// - YouTube Studio native Shorts upload, scheduling, category/tags/playlist, firstComment, and cancel
// - Meta Business Suite native Facebook Reels upload and scheduling

const { execFile } = require('node:child_process');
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

function defaultRunner() {
  const bskBin = resolveExecutable(process.platform === 'win32' ? 'bsk.exe' : 'bsk');
  return async (args, { timeout = 90_000 } = {}) => {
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
}

/** Parse `bsk browsers` table output into connected browser records. */
function parseBrowsersTable(output) {
  const lines = String(output || '').split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const browsers = [];
  for (const line of lines) {
    if (/^INSTANCE\b/i.test(line) || /^-+$/.test(line)) continue;
    const cols = line.split(/\s{2,}/);
    if (cols.length < 4) continue;
    const [instance, browser, ext, label, sessions] = cols;
    const cleanLabel = label && label !== '-' ? label.trim() : '';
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

function createBskSession(scope, run) {
  async function sync() {
    const { stdout } = await run(['sync', '--scope', scope, '--json'], { timeout: 30_000 });
    return JSON.parse(stdout);
  }

  async function nav(url, { waitMs = 2500, waitUntil = 'load' } = {}) {
    const s = await sync();
    await run(['navigate', '--scope', scope, '--context', s.ctx, '--observation', s.obs, '--wait-until', waitUntil, url], { timeout: 45_000 });
    if (waitMs > 0) await sleep(waitMs);
  }

  async function evaluate(js) {
    const s = await sync();
    const { stdout } = await run(['evaluate', '--scope', scope, '--context', s.ctx, '--observation', s.obs, js], { timeout: 30_000 });
    return stdout.trim();
  }

  async function click(target, { waitMs = 900 } = {}) {
    const s = await sync();
    await run(['click', '--scope', scope, '--context', s.ctx, '--observation', s.obs, target], { timeout: 25_000 });
    if (waitMs > 0) await sleep(waitMs);
  }

  async function fill(target, value, { waitMs = 400 } = {}) {
    const s = await sync();
    await run(['fill', '--scope', scope, '--context', s.ctx, '--observation', s.obs, target, String(value)], { timeout: 25_000 });
    if (waitMs > 0) await sleep(waitMs);
  }

  async function uploadFile(selectorOrRef, filePath, { isRef = false } = {}) {
    const s = await sync();
    const args = ['upload', '--scope', scope, '--context', s.ctx, '--observation', s.obs, '--file', filePath];
    if (isRef) args.push('--ref', selectorOrRef);
    else args.push('--selector', selectorOrRef);
    await run(args, { timeout: 180_000 });
  }

  async function findRef(pattern) {
    const s = await sync();
    const text = s?.observation?.text || '';
    const re = pattern instanceof RegExp ? pattern : new RegExp(pattern, 'i');
    for (const line of text.split('\n')) {
      if (!re.test(line)) continue;
      const match = /@e\d+/.exec(line);
      if (match) return match[0];
    }
    return null;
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

  return { sync, nav, evaluate, click, fill, uploadFile, findRef, waitFor };
}

async function withBskSession({ browser, url, run = defaultRunner(), waitMs = 2500 }, fn) {
  const scope = '2px-' + randomUUID().slice(0, 8);
  await run(['open', '--browser', browser, '--scope', scope, '--wait-until', 'load', '--timeout-ms', '30000', url], { timeout: 45_000 });
  if (waitMs > 0) await sleep(waitMs);
  const session = createBskSession(scope, run);
  try {
    return await fn(session);
  } finally {
    await run(['close', '--scope', scope], { timeout: 15_000 }).catch(() => {});
  }
}

/* ───────── Verification ───────── */

async function verifyBrowser({
  browser, enableYoutube = true, enableFacebook = false,
  youtubeChannelId = '', facebookPageId = '',
  run = defaultRunner()
}) {
  const targetBrowser = String(browser || '').trim();
  if (!targetBrowser) throw new Error('Choose a connected BrowserSkill Chrome profile (e.g. ATX).');
  if (!enableYoutube && !enableFacebook) throw new Error('Enable at least one destination (YouTube Studio or Facebook Reels).');

  const connected = await listBrowsers({ run });
  const match = connected.find(item =>
    item.label.toLowerCase() === targetBrowser.toLowerCase() ||
    item.instance.toLowerCase() === targetBrowser.toLowerCase()
  );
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
    const yt = await withBskSession({ browser: resolvedBrowser, url: startUrl, run, waitMs: 3000 }, async bsk => {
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
    const fb = await withBskSession({ browser: resolvedBrowser, url: fbUrl, run, waitMs: 3500 }, async bsk => {
      const raw = await bsk.evaluate(`(() => {
        const href = location.href;
        const url = new URL(href);
        const assetId = url.searchParams.get('asset_id') || '';
        const text = (document.body.innerText || '').slice(0, 600);
        const loggedOut = /\\/login|checkpoint/i.test(href) || /Log in to Facebook|Create new account/i.test(text);
        return JSON.stringify({ href, assetId, loggedOut, title: document.title || '' });
      })()`);
      return JSON.parse(raw);
    });
    if (fb.loggedOut) {
      throw new Error(`Meta Business Suite / Facebook is not signed in inside browser “${resolvedBrowser}”. Sign in at business.facebook.com in Chrome, then verify again.`);
    }
    detectedFacebookPageId = fb.assetId || detectedFacebookPageId || 'default';
    platforms.push('facebook');
    accounts.facebook = 'browser-fb:' + detectedFacebookPageId;
    destinations.facebook = (detectedFacebookPageId !== 'default' ? `Page ${detectedFacebookPageId}` : 'Facebook Reels') + ` (${resolvedBrowser})`;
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
  const dt = new Date(isoDate);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const studioDate = `${months[dt.getMonth()]} ${dt.getDate()}, ${dt.getFullYear()}`;
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  const dd = String(dt.getDate()).padStart(2, '0');
  const yyyy = dt.getFullYear();
  // Round to nearest 15-minute increment for YouTube Studio's schedule dropdown.
  const totalMins = Math.round((dt.getHours() * 60 + dt.getMinutes()) / 15) * 15;
  const h24 = Math.floor(totalMins / 60) % 24;
  const min = totalMins % 60;
  const hh24 = String(h24).padStart(2, '0');
  const mStr = String(min).padStart(2, '0');
  const h12 = h24 % 12 || 12;
  const ampm = h24 >= 12 ? 'PM' : 'AM';
  return {
    studioDate,
    usDate: `${mm}/${dd}/${yyyy}`,
    isoDay: `${yyyy}-${mm}-${dd}`,
    time24: `${hh24}:${mStr}`,
    time12: `${h12}:${mStr} ${ampm}`
  };
}

async function publishYoutubeViaBrowser({
  browser, youtubeChannelId, file, title, description, tags = [], categoryId = '',
  playlistId = '', firstComment = '', scheduleDate = null, run = defaultRunner()
}) {
  const studioUrl = YT_CHANNEL_ID.test(youtubeChannelId || '')
    ? `https://studio.youtube.com/channel/${youtubeChannelId}`
    : 'https://studio.youtube.com/';

  return withBskSession({ browser, url: studioUrl, run, waitMs: 3000 }, async bsk => {
    const href = await bsk.evaluate('location.href');
    if (/accounts\.google\.com/i.test(href)) {
      throw new Error(`YouTube Studio is signed out in browser “${browser}”. Sign in to Chrome and retry.`);
    }

    // 1. Open Upload dialog via Create -> Upload videos.
    const createRef = await bsk.findRef(/button "Create"/i);
    if (!createRef) throw new Error('Could not find the Create button in YouTube Studio.');
    await bsk.click(createRef, { waitMs: 900 });
    const uploadMenuRef = await bsk.findRef(/menuitem "Upload videos"/i);
    if (uploadMenuRef) await bsk.click(uploadMenuRef, { waitMs: 1200 });

    // 2. Upload local MP4 through Studio's native file input.
    await bsk.uploadFile('input[type="file"][name="Filedata"], ytcp-uploads-file-picker input[type="file"], input[type="file"]', file);

    // 3. Wait for Details dialog + assigned video ID.
    const videoId = await bsk.waitFor(async () => {
      const raw = await bsk.evaluate(`(() => {
        const dialog = document.querySelector('ytcp-uploads-dialog');
        if (!dialog) return '';
        const titleBox = dialog.querySelector('#title-textarea #textbox');
        if (!titleBox) return '';
        const link = dialog.querySelector('a[href*="youtu.be/"], a[href*="youtube.com/shorts/"], a[href*="youtube.com/watch"]');
        const href = link ? link.getAttribute('href') || '' : '';
        const m = href.match(/(?:youtu\\.be\\/|\\/shorts\\/|v=)([\\w-]{11})/);
        return m ? m[1] : 'READY';
      })()`);
      return raw || null;
    }, { timeoutMs: 60_000, intervalMs: 1500, label: 'YouTube Studio upload dialog' });

    // 4. Fill Title & Description natively inside Studio's contenteditable boxes.
    const cleanTitle = String(title || '').trim().slice(0, 100);
    const cleanDesc = String(description || '').trim().slice(0, 5000);
    await bsk.evaluate(`((titleVal, descVal) => {
      const setBox = (sel, val) => {
        const el = document.querySelector(sel);
        if (!el) return false;
        el.focus();
        document.execCommand('selectAll', false, null);
        document.execCommand('insertText', false, val);
        el.dispatchEvent(new InputEvent('input', { bubbles: true }));
        return true;
      };
      setBox('ytcp-uploads-dialog #title-textarea #textbox', ${JSON.stringify(cleanTitle)});
      setBox('ytcp-uploads-dialog #description-textarea #textbox', ${JSON.stringify(cleanDesc)});
      return 'ok';
    })()`);
    await sleep(800);

    // 5. Audience: Not made for kids.
    const notForKidsRef = await bsk.findRef(/radio "No, it['’]s not made for kids"/i);
    if (notForKidsRef) await bsk.click(notForKidsRef, { waitMs: 500 });
    else {
      await bsk.evaluate(`(() => {
        const rb = document.querySelector('tp-yt-paper-radio-button[name="VIDEO_MADE_FOR_KIDS_NOT_MFK"]');
        if (rb) rb.click();
        return 'ok';
      })()`);
      await sleep(500);
    }

    // 6. Optional: Tags & Category under "Show more".
    if (tags.length || (categoryId && YOUTUBE_CATEGORY_NAMES[categoryId])) {
      const showMoreRef = await bsk.findRef(/button "Show more"/i);
      if (showMoreRef) await bsk.click(showMoreRef, { waitMs: 900 });
      if (tags.length) {
        const tagLine = tags.join(', ');
        await bsk.evaluate(`((tagText) => {
          const input = document.querySelector('ytcp-uploads-dialog #tags-container input#text-input, ytcp-uploads-dialog ytcp-chip-bar input');
          if (!input) return 'no-tag-input';
          input.focus();
          input.value = tagText;
          input.dispatchEvent(new Event('input', { bubbles: true }));
          input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true }));
          return 'ok';
        })(${JSON.stringify(tagLine)})`);
        await sleep(500);
      }
      const catName = YOUTUBE_CATEGORY_NAMES[categoryId];
      if (catName) {
        await bsk.evaluate(`((wanted) => {
          const cat = document.querySelector('ytcp-uploads-dialog #category ytcp-dropdown-trigger');
          if (cat && !cat.innerText.includes(wanted)) cat.click();
          return 'ok';
        })(${JSON.stringify(catName)})`);
        await sleep(500);
        const catItem = await bsk.findRef(new RegExp(`"${catName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"`, 'i'));
        if (catItem) await bsk.click(catItem, { waitMs: 400 });
      }
    }

    // 7. Optional: Add to Playlist if playlistId is set (best-effort; match by first/only playlist or ID).
    if (playlistId) {
      await bsk.evaluate(`(() => {
        const trigger = document.querySelector('ytcp-uploads-dialog ytcp-video-metadata-playlists ytcp-dropdown-trigger');
        if (trigger) trigger.click();
        return 'ok';
      })()`);
      await sleep(700);
      await bsk.evaluate(`((wantedId) => {
        const dlg = document.querySelector('ytcp-playlist-dialog');
        if (!dlg) return 'none';
        const items = [...dlg.querySelectorAll('ytcp-checkbox-group ytcp-checkbox-lit, li')];
        const target = items.find(el => (el.innerHTML || '').includes(wantedId)) || (items.length === 1 ? items[0] : null);
        if (target) target.click();
        const done = dlg.querySelector('.done-button, ytcp-button[label="Done"]');
        if (done) done.click();
        return 'ok';
      })(${JSON.stringify(playlistId)})`);
      await sleep(500);
    }

    // 8. Step forward to Visibility (Details -> Video elements -> Checks -> Visibility).
    for (let step = 0; step < 3; step++) {
      const nextRef = await bsk.findRef(/button "Next"/i);
      if (nextRef) await bsk.click(nextRef, { waitMs: 900 });
      else break;
    }

    // 9. Set Public or Schedule.
    if (scheduleDate) {
      const sched = formatLocalSchedule(scheduleDate);
      const schedRef = await bsk.findRef(/radio "Schedule"|button "Schedule"/i);
      if (schedRef) await bsk.click(schedRef, { waitMs: 800 });
      else {
        await bsk.evaluate(`(() => { const el = document.querySelector('#schedule-radio-button'); if (el) el.click(); return 'ok'; })()`);
        await sleep(800);
      }
      await bsk.evaluate(`((dateStr, timeStr) => {
        const dateBtn = document.querySelector('#datepicker-trigger');
        if (dateBtn) dateBtn.click();
        return 'ok';
      })(${JSON.stringify(sched.studioDate)}, ${JSON.stringify(sched.time24)})`);
      await sleep(500);
      await bsk.evaluate(`((dateStr, timeStr) => {
        const setInput = (sel, val) => {
          const inp = document.querySelector(sel);
          if (!inp) return false;
          inp.focus();
          inp.value = val;
          inp.dispatchEvent(new Event('input', { bubbles: true }));
          inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true }));
          inp.blur();
          return true;
        };
        setInput('ytcp-date-picker input', dateStr);
        setInput('#time-of-day-container input', timeStr);
        return 'ok';
      })(${JSON.stringify(sched.studioDate)}, ${JSON.stringify(sched.time24)})`);
      await sleep(800);
    } else {
      const pubRef = await bsk.findRef(/radio "Public"/i);
      if (pubRef) await bsk.click(pubRef, { waitMs: 600 });
      else {
        await bsk.evaluate(`(() => { const el = document.querySelector('tp-yt-paper-radio-button[name="PUBLIC"]'); if (el) el.click(); return 'ok'; })()`);
        await sleep(600);
      }
    }

    // 10. Capture final video ID before clicking Publish / Schedule, wait until upload finishes.
    const finalVideoId = await bsk.waitFor(async () => {
      const raw = await bsk.evaluate(`(() => {
        const dialog = document.querySelector('ytcp-uploads-dialog');
        if (!dialog) return '';
        const done = dialog.querySelector('#done-button');
        if (!done || done.hasAttribute('disabled') || done.getAttribute('aria-disabled') === 'true') return '';
        const link = dialog.querySelector('a[href*="youtu.be/"], a[href*="youtube.com/shorts/"], a[href*="youtube.com/watch"]');
        const href = link ? link.getAttribute('href') || '' : '';
        const m = href.match(/(?:youtu\\.be\\/|\\/shorts\\/|v=)([\\w-]{11})/);
        return m ? m[1] : 'DONE_READY';
      })()`);
      return raw || null;
    }, { timeoutMs: 120_000, intervalMs: 2000, label: 'YouTube upload processing to finish' });

    const doneRef = await bsk.findRef(scheduleDate ? /button "Schedule"/i : /button "Publish"/i);
    if (doneRef) await bsk.click(doneRef, { waitMs: 2500 });
    else {
      await bsk.evaluate(`(() => { const d = document.querySelector('#done-button'); if (d) d.click(); return 'ok'; })()`);
      await sleep(2500);
    }

    // Wait for published/scheduled confirmation dialog.
    const confirmedId = await bsk.waitFor(async () => {
      const raw = await bsk.evaluate(`(() => {
        const txt = document.body.innerText || '';
        const ok = /Video published|Video scheduled|Shorts published|Video will be made public/i.test(txt);
        const link = document.querySelector('ytcp-video-share-dialog a[href*="youtu.be/"], ytcp-video-share-dialog a[href*="youtube.com/shorts/"]');
        const href = link ? link.getAttribute('href') || '' : '';
        const m = href.match(/(?:youtu\\.be\\/|\\/shorts\\/|v=)([\\w-]{11})/);
        if (m) return m[1];
        return ok ? 'CONFIRMED' : '';
      })()`);
      return raw || null;
    }, { timeoutMs: 45_000, intervalMs: 1500, label: 'YouTube publish confirmation' });

    const resolvedId = [confirmedId, finalVideoId, videoId].find(v => YT_VIDEO_ID.test(v || '')) || ('yt-' + randomUUID().slice(0, 11));

    // 11. Optional: Post clip-specific firstComment right on the watch page when published immediately.
    let commentError = '';
    if (firstComment && !scheduleDate && YT_VIDEO_ID.test(resolvedId)) {
      try {
        await bsk.nav(`https://www.youtube.com/watch?v=${resolvedId}`, { waitMs: 3500 });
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
        if (boxReady) {
          await sleep(600);
          await bsk.evaluate(`((text) => {
            const root = document.querySelector('#contenteditable-root');
            if (!root) return 'no-root';
            root.focus();
            document.execCommand('insertText', false, text);
            root.dispatchEvent(new InputEvent('input', { bubbles: true }));
            return 'ok';
          })(${JSON.stringify(String(firstComment).slice(0, 500))})`);
          await sleep(600);
          await bsk.evaluate(`(() => {
            const btn = document.querySelector('#submit-button button, #submit-button');
            if (btn) btn.click();
            return 'ok';
          })()`);
          await sleep(1500);
        }
      } catch (err) {
        commentError = err.message;
      }
    }

    return {
      id: resolvedId,
      videoId: YT_VIDEO_ID.test(resolvedId) ? resolvedId : '',
      status: scheduleDate ? 'scheduled' : 'published',
      scheduleDate: scheduleDate ? new Date(scheduleDate).toISOString() : null,
      url: YT_VIDEO_ID.test(resolvedId) ? `https://youtube.com/shorts/${resolvedId}` : '',
      ...(commentError && { commentError })
    };
  });
}

/* ───────── Native Facebook Reels Upload (Meta Business Suite) via BrowserSkill ───────── */

async function publishFacebookViaBrowser({
  browser, facebookPageId = '', file, title, description, scheduleDate = null, run = defaultRunner()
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

    // 1. Upload MP4 via native file input (Meta Business Suite mounts an input[type=file] for Add video).
    const hasFileInput = await bsk.evaluate(`document.querySelector('input[type="file"]') ? 'yes' : ''`);
    if (!hasFileInput) {
      const addBtn = await bsk.findRef(/button "Add video"|button "Upload video"/i);
      if (addBtn) await bsk.click(addBtn, { waitMs: 1000 });
    }
    await bsk.uploadFile('input[type="file"]', file);

    // 2. Fill Reel caption / description.
    const caption = [String(title || '').trim(), String(description || '').trim()].filter(Boolean).join('\n\n').slice(0, 2200);
    await bsk.waitFor(async () => {
      const ok = await bsk.evaluate(`document.querySelector('[contenteditable="true"][role="textbox"], textarea') ? 'ready' : ''`);
      return ok || null;
    }, { timeoutMs: 45_000, intervalMs: 1500, label: 'Facebook Reel caption editor' });

    await bsk.evaluate(`((text) => {
      const el = document.querySelector('[contenteditable="true"][role="textbox"], textarea');
      if (!el) return 'none';
      el.focus();
      if (el.tagName === 'TEXTAREA') {
        el.value = text;
        el.dispatchEvent(new Event('input', { bubbles: true }));
      } else {
        document.execCommand('selectAll', false, null);
        document.execCommand('insertText', false, text);
        el.dispatchEvent(new InputEvent('input', { bubbles: true }));
      }
      return 'ok';
    })(${JSON.stringify(caption)})`);
    await sleep(800);

    // 3. Advance to Share / Schedule step (Create -> Edit -> Share).
    for (let step = 0; step < 2; step++) {
      const nextRef = await bsk.findRef(/button "Next"/i);
      if (!nextRef) break;
      await bsk.click(nextRef, { waitMs: 1400 });
    }

    // 4. Wait until video upload completes so Share / Schedule button is enabled.
    if (scheduleDate) {
      const sched = formatLocalSchedule(scheduleDate);
      const schedTab = await bsk.findRef(/radio "Schedule"|button "Schedule"/i);
      if (schedTab) await bsk.click(schedTab, { waitMs: 800 });
      await bsk.evaluate(`((dateStr, timeStr) => {
        const inputs = [...document.querySelectorAll('input')];
        const dateInp = inputs.find(i => /date|mm\\/dd|dd\\/mm/i.test((i.placeholder || '') + ' ' + (i.getAttribute('aria-label') || '')));
        const timeInp = inputs.find(i => /time|hh:mm/i.test((i.placeholder || '') + ' ' + (i.getAttribute('aria-label') || '')));
        const setVal = (inp, val) => {
          if (!inp) return;
          inp.focus();
          inp.value = val;
          inp.dispatchEvent(new Event('input', { bubbles: true }));
          inp.dispatchEvent(new Event('change', { bubbles: true }));
          inp.blur();
        };
        setVal(dateInp, dateStr);
        setVal(timeInp, timeStr);
        return 'ok';
      })(${JSON.stringify(sched.usDate)}, ${JSON.stringify(sched.time12)})`);
      await sleep(800);
    } else {
      const shareNow = await bsk.findRef(/radio "Share now"/i);
      if (shareNow) await bsk.click(shareNow, { waitMs: 600 });
    }

    const submitPattern = scheduleDate ? /button "Schedule"/i : /button "Share"|button "Publish"/i;
    const submitRef = await bsk.waitFor(async () => {
      const s = await bsk.sync();
      const text = s?.observation?.text || '';
      for (const line of text.split('\n')) {
        if (!submitPattern.test(line) || /\[disabled\]/i.test(line)) continue;
        const m = /@e\d+/.exec(line);
        if (m) return m[0];
      }
      return null;
    }, { timeoutMs: 120_000, intervalMs: 2000, label: 'Facebook Reel publish button' });

    await bsk.click(submitRef, { waitMs: 3000 });
    return {
      id: 'fb-' + randomUUID().slice(0, 12),
      status: scheduleDate ? 'scheduled' : 'published',
      scheduleDate: scheduleDate ? new Date(scheduleDate).toISOString() : null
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
    const views = Number(info.view_count);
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
    if (/Private video|Video unavailable/i.test(err.stderr || err.message || '')) {
      return { status: 'pending', videoId };
    }
    throw new Error('Could not read public YouTube stats for this Short.');
  }
}

async function readPublicYoutubeHistory(engineDir, channelId) {
  if (!YT_CHANNEL_ID.test(channelId || '')) return [];
  const bin = findYtDlp(engineDir);
  const { stdout } = await execFileAsync(bin, ['--flat-playlist', '-J', `https://www.youtube.com/channel/${channelId}/shorts`], {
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
  parseBrowsersTable,
  formatLocalSchedule,
  listBrowsers,
  verifyBrowser,
  publishYoutubeViaBrowser,
  publishFacebookViaBrowser,
  cancelYoutubeViaBrowser,
  readPublicYoutubePerformance,
  readPublicYoutubeHistory
};
