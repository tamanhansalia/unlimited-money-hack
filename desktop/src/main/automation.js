// Autopilot: per-niche profiles that find source videos, cut clips through the generation queue and
// either keep them for review or schedule them with the profile's publishing account.
//
// Every side effect (engine, queue, library, publishing, clock and timers) is injected, so the run loop
// can be tested without Electron, Python or the network.

const fs = require('node:fs/promises');
const path = require('node:path');
const { randomBytes, randomUUID } = require('node:crypto');
const { collectLearning, publicLearning, retentionFocus } = require('./learning');
const { learnPostingTimes } = require('./timing');
const { auditCampaign } = require('./insights');
const { evaluateOptimization, pickRunSettings, recordExperimentClips, revertDecision, publicOptimization } = require('./optimizer');
const { protectedSourceReason } = require('./rights');

const FILE = 'autopilot.json';
const FILM_STYLE = 'film-3d';
const MAX_FILM_RESTARTS = 3;
const SUPPORTED_PLATFORMS = ['youtube', 'instagram', 'facebook', 'twitter'];
const LAYOUTS = ['auto', 'fit', 'fill', 'reframe'];
const LANGUAGES = ['hi', 'en', 'auto'];
const REPEAT_HOURS = [0, 6, 12, 24];
const MAX_PROFILES = 20;
const MAX_ACTIVITY = 200;
const MAX_EXCLUDE = 800;
const MAX_SLOT_DAYS = 60;
const BACKLOG_DAYS = 7;
const MAX_CLIPS = 10;
const MAX_VIDEOS_PER_RUN = 10;
const MAX_FILL_VIDEOS = 10;
const DEFAULT_POST_TIMES = {
  1: ['19:00'],
  2: ['12:00', '19:00'],
  3: ['10:00', '14:00', '19:00'],
  4: ['09:00', '13:00', '17:00', '21:00'],
  5: ['09:00', '12:00', '15:00', '18:00', '21:00'],
  6: ['08:00', '11:00', '14:00', '17:00', '20:00', '22:00'],
  7: ['08:00', '10:30', '13:00', '15:30', '18:00', '20:30', '22:30'],
  8: ['07:00', '09:30', '12:00', '14:30', '17:00', '19:30', '21:30', '23:30']
};
const SLOT_LEAD_MS = 20 * 60_000;
// Posts this close to going live are not cancelled automatically (Zernio may already be publishing them).
const CANCEL_LEAD_MS = 15 * 60_000;
const RETRY_SLOT_LEAD_MS = 5 * 60_000;
const FOREIGN_SLOT_GAP_MS = 90 * 60_000;
const RESUME_DELAY_MS = 15_000;
const RESUME_STAGGER_MS = 60_000;
const HOUR_MS = 3_600_000;

function processedAt(entry) {
  if (entry && typeof entry === 'object' && Number.isFinite(entry.at)) return entry.at;
  if (typeof entry === 'string') {
    const parsed = Date.parse(entry);
    if (Number.isFinite(parsed)) return parsed;
  }
  return 0;
}

function clipNoun(profile) {
  const plats = profile?.publish?.platforms || [];
  return plats.length === 1 && plats[0] === 'facebook' ? 'Reel' : 'Short';
}
const LEARNING_CLIP_LIMIT = 120;
const TIMING_MS = 24 * HOUR_MS;
const TIMING_RETRY_MS = 6 * HOUR_MS;
const NOTIFY_MS = 120;
const VIDEO_ID = /^[\w-]{11}$/;
const HANDLE = /^@[\p{L}\p{N}_.-]{3,100}$/u;
const providerId = id => typeof id === 'string' && /^[a-z][a-z0-9-]{0,31}$/.test(id);
// Failures of the AI CLI or the network, not of the video. Matches the engine's cli_error sentences and
// common yt-dlp network errors. The run pauses and the video stays eligible for the next run.
const TRANSIENT = new RegExp([
  'timed out', 'temporarily unavailable', 'reached a usage limit', 'needs you to sign in', 'needs a newer version',
  'needs an active plan', 'could not access its configured model', 'failed\\. Check its version', 'was not found\\. Install it',
  'could not start\\. Check its installation', 'Unable to download', 'getaddrinfo', 'Connection (?:reset|refused|aborted)',
  'Network is unreachable', 'name resolution', 'HTTP Error 5\\d\\d', 'Couldn.t reach YouTube', 'clip engine stopped responding',
  'No module named', 'FFmpeg and add it to PATH', 'Python could not be started', 'No space left', 'read-only file system'
].join('|'), 'i');
// Recoverable browser / transport / upload-timeout errors during scheduling. Keeping the entry unfinished
// (up to MAX_PUBLISH_RETRIES) lets the next Autopilot run schedule the already-rendered Library clips
// instead of abandoning them and searching for new videos.
const MAX_PUBLISH_RETRIES = 3;
const RECOVERABLE_PUBLISH_ERROR = new RegExp([
  'not connected to BrowserSkill', 'No Chrome browser is connected', 'BrowserSkill',
  'Timed out waiting for', 'Could not find the Add video button', 'Could not find the Create button',
  'temporary upload error', 'extension disconnected', 'transport closed', 'shared page control',
  'did not respond in time', 'Could not reach'
].join('|'), 'i');

const PROGRESS = [
  [/Downloading the YouTube video/i, () => 'Downloading the video'],
  [/^Download progress: (\d+)%/i, match => `Downloading the video · ${match[1]}%`],
  [/Transcribing speech/i, () => 'Transcribing speech'],
  [/Using \d+ timed captions/i, () => 'Using captions from the original upload'],
  [/^Transcription progress: (\d+)%/i, match => `Transcribing speech · ${match[1]}%`],
  [/^Selecting highlights/i, () => 'Finding the strongest moments'],
  [/^Analyzing transcript window (\d+) of (\d+)/i, match => `Finding highlights · part ${match[1]} of ${match[2]}`],
  [/Found (\d+) highlight/i, match => `${match[1]} moment${match[1] === '1' ? '' : 's'} found`],
  [/^Checking related YouTube search results for SEO/i, () => 'Checking YouTube search results for SEO'],
  [/^Writing (subtitles and SEO|subtitles|SEO) for clip (\d+)/i, match => `Writing ${match[1]} for clip ${match[2]}`],
  [/Rendering clip (\d+) of (\d+)/i, match => `Rendering clip ${match[1]} of ${match[2]}`],
  [/^Explainer status:\s*(.+)$/, match => match[1].slice(0, 120)],
  [/^Explainer stage:\s*script$/i, () => 'Writing the script'],
  [/^Explainer stage:\s*voice$/i, () => 'Recording the narration'],
  [/^Explainer stage:\s*direct$/i, () => 'The director is starting'],
  [/^Synthesizing voiceover scene (\d+) of (\d+)/i, match => `Synthesizing voiceover scene ${match[1]} of ${match[2]}`],
  [/^Explainer stage:\s*package$/i, () => 'Writing title and description'],
  [/^Explainer stage:\s*compile$/i, () => 'Compiling HyperFrames motion scenes'],
  [/^Explainer stage:\s*render$/i, () => 'Rendering the video'],
  [/^Render progress:\s*(\d+)%$/i, match => `Rendering explainer video · ${match[1]}%`]
];

/* ───────── Profile validation ───────── */

function fail(message) {
  throw new Error(message);
}

function text(value, min, max, message) {
  const result = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
  if (result.length < min || result.length > max || /[\u0000-\u001f]/.test(result)) fail(message);
  return result;
}

function integer(value, min, max, fallback, message) {
  const result = value === undefined || value === null || value === '' ? fallback : Number(value);
  if (!Number.isInteger(result) || result < min || result > max) fail(message);
  return result;
}

function list(value, max, message) {
  const items = Array.isArray(value) ? value : String(value ?? '').split(/\r?\n/);
  const cleaned = [...new Set(items.map(item => String(item).trim()).filter(Boolean))];
  if (cleaned.length > max) fail(message);
  return cleaned;
}

/** Normalise @handle, a channel link, /channel/UC…, /c/… or /user/… to one canonical channel URL. */
function channelUrl(value) {
  const raw = String(value).trim();
  if (HANDLE.test(raw)) return 'https://www.youtube.com/' + raw;
  let url;
  try { url = new URL(/^[a-z]+:\/\//i.test(raw) ? raw : 'https://' + raw); } catch { url = null; }
  const parts = url?.pathname.split('/').filter(Boolean) ?? [];
  if (url && ['https:', 'http:'].includes(url.protocol) && ['youtube.com', 'www.youtube.com', 'm.youtube.com'].includes(url.hostname) &&
      !url.username && !url.password && !url.port) {
    let first = '';
    try { first = decodeURIComponent(parts[0] || ''); } catch { /* Report the invalid channel below. */ }
    if (HANDLE.test(first)) return 'https://www.youtube.com/' + first;
    if (parts[0] === 'channel' && /^UC[\w-]{22}$/.test(parts[1] || '')) return 'https://www.youtube.com/channel/' + parts[1];
    if (['c', 'user'].includes(parts[0]) && /^[\w.-]{1,100}$/.test(parts[1] || '')) return `https://www.youtube.com/${parts[0]}/${parts[1]}`;
  }
  return fail(`“${raw.slice(0, 60)}” is not a YouTube channel. Use @handle or a channel link.`);
}

function postTimes(value) {
  const times = [...new Set(list(value, 8, 'Choose up to 8 posting times.'))].sort();
  if (!times.length || times.some(time => !/^([01]\d|2[0-3]):[0-5]\d$/.test(time))) fail('Choose at least one posting time, like 18:30.');
  return times;
}

/** Returns a clean profile or throws a message the editor can show next to the form. */
function checkProfile(input, presets, previous) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) fail('Invalid autopilot profile.');
  const contentMode = input.contentMode === 'explainer' ? 'explainer' : 'clipper';
  const explainerInput = input.explainer && typeof input.explainer === 'object' ? input.explainer : {};
  const allowedStyles = [
    'visual-study', FILM_STYLE, 'editorial-reel', 'zach-3d', 'stick-figure', 'cinematic-board', 'vox-collage', 'kurzgesagt', 'dan-koe', 'fireship-tech', '3d-breakdown',
    'studio-cream', 'editorial-dark', 'terminal-tech', 'finance-ledger', 'paper-editorial'
  ];
  const rawStyle = explainerInput.style || explainerInput.theme || '';
  const chosenStyle = explainerInput.renderMode === 'study' ? 'visual-study'
    : explainerInput.renderMode === 'film' ? FILM_STYLE
    : allowedStyles.includes(rawStyle) ? rawStyle : '';
  if (contentMode === 'explainer' && chosenStyle === FILM_STYLE && explainerInput.format === 'long') {
    fail('3D films are vertical shorts. Choose Short or Quick.');
  }
  if (contentMode === 'explainer' && chosenStyle === 'visual-study' && explainerInput.format === 'long') {
    fail('Visual studies are vertical shorts. Choose 30 seconds or 1 minute.');
  }
  const explainer = contentMode === 'explainer' ? {
    category: ['tech', 'ai', 'finance', 'explainer'].includes(explainerInput.category) ? explainerInput.category : 'ai',
    format: ['short', 'quick', 'long'].includes(explainerInput.format) ? explainerInput.format : 'quick',
    style: chosenStyle,
    theme: chosenStyle,
    renderMode: chosenStyle === 'visual-study' ? 'study' : chosenStyle === FILM_STYLE ? 'film' : explainerInput.renderMode === 'director' ? 'director' : 'fast',
    presenter: ['explainer-guy', 'orb-bot', 'none'].includes(explainerInput.presenter) ? explainerInput.presenter : 'explainer-guy',
    soundDesign: ['studio', 'sfx-only', 'voice-only'].includes(explainerInput.soundDesign) ? explainerInput.soundDesign : 'studio',
    voiceId: typeof explainerInput.voiceId === 'string' ? explainerInput.voiceId.slice(0, 96) : '',
    captions: ['kinetic', 'clean', 'off'].includes(explainerInput.captions) ? explainerInput.captions : 'kinetic',
    quality: ['draft', 'looks', 'delivery'].includes(explainerInput.quality) ? explainerInput.quality : 'looks'
  } : undefined;
  const lengths = Object.entries(presets.lengths).filter(([, item]) => !item.hidden).map(([id]) => id);
  const subtitles = presets.subtitles.map(style => style.id);
  const channels = contentMode === 'explainer' ? [] : [...new Set(list(input.channels, 20, 'List up to 20 channels.').map(channelUrl))];
  const keywords = contentMode === 'explainer' ? [] : list(input.keywords, 10, 'List up to 10 searches.')
    .map(keyword => text(keyword, 1, 80, 'Keep each search between 1 and 80 characters.'));
  const niche = text(input.niche ?? '', 0, 80, 'Describe the niche in 80 characters or fewer.');
  if (contentMode === 'explainer' && !niche) fail('Enter a niche for your AI Explainer campaign.');
  if (contentMode === 'clipper' && !channels.length && !keywords.length && !niche) fail('Enter a niche, channel, or YouTube search.');
  const listedChannelsOnly = input.listedChannelsOnly === true;
  if (listedChannelsOnly && !channels.length) fail('Add a channel to limit where Autopilot searches.');
  const minMinutes = integer(input.minMinutes, 1, 239, 5, 'Choose a minimum video length from 1 to 239 minutes.');
  const maxMinutes = integer(input.maxMinutes, 2, 240, 240, 'Choose a maximum video length from 2 to 240 minutes.');
  if (minMinutes >= maxMinutes) fail('The longest video must be longer than the shortest video.');
  const ranking = input.ranking ?? 'outliers';
  if (!['outliers', 'eligible'].includes(ranking)) fail('Choose how to rank the videos.');
  const clips = input.clips === 'auto' || input.clips === undefined ? 'auto'
    : integer(input.clips, 1, 10, 'auto', 'Choose Auto or 1 to 10 clips per video.');
  const length = input.length ?? 'auto';
  if (!lengths.includes(length)) fail('Choose a clip length.');
  const subtitleStyle = input.subtitles ?? 'karaoke';
  if (!subtitles.includes(subtitleStyle)) fail('Choose a subtitle style.');
  const layout = input.layout ?? 'auto';
  if (!LAYOUTS.includes(layout)) fail('Choose a framing option.');
  const language = input.language ?? 'hi';
  if (!LANGUAGES.includes(language)) fail('Choose the spoken language.');
  if (!providerId(input.provider)) fail('Choose a generation CLI.');
  const seoProvider = input.seoProvider || '';
  if (seoProvider && !providerId(seoProvider)) fail('Choose an SEO CLI.');
  const repeatHours = Number(input.repeatHours ?? 24);
  if (!REPEAT_HOURS.includes(repeatHours)) fail('Choose how often Autopilot runs.');

  const publishInput = input.publish && typeof input.publish === 'object' ? input.publish : {};
  const mode = publishInput.mode === 'schedule' ? 'schedule' : 'review';
  const platforms = [...new Set(Array.isArray(publishInput.platforms) ? publishInput.platforms : [])];
  if (platforms.some(platform => !SUPPORTED_PLATFORMS.includes(platform))) fail('Choose supported platforms.');
  const queueDays = integer(publishInput.queueDays, 1, BACKLOG_DAYS, BACKLOG_DAYS,
    `Choose 1 to ${BACKLOG_DAYS} days to schedule ahead.`);
  const rawTimes = publishInput.times ?? (publishInput.postsPerDay !== undefined
    ? defaultPostingTimes(publishInput.postsPerDay)
    : ['10:00', '14:00', '19:00']);
  const timingMode = mode === 'schedule' && publishInput.timingMode === 'auto' ? 'auto' : 'custom';
  const learn = publishInput.learn === true;
  const autoOptimize = publishInput.autoOptimize === true;
  const rawPlaylistId = typeof (publishInput.youtubePlaylistId ?? previous?.publish?.youtubePlaylistId) === 'string'
    ? String(publishInput.youtubePlaylistId ?? previous?.publish?.youtubePlaylistId).trim()
    : '';
  const youtubePlaylistId = /^[A-Za-z0-9_-]{12,64}$/.test(rawPlaylistId) ? rawPlaylistId : '';
  const publish = {
    mode,
    learn,
    timingMode,
    // yt-plan: learn the posting hours from the channel's own YouTube history. Only YouTube reports it.
    smartTimes: (timingMode === 'auto' || publishInput.smartTimes === true) && mode === 'schedule' && platforms.includes('youtube'),
    autoOptimize: autoOptimize && mode === 'schedule' && platforms.includes('youtube') && learn,
    fillDaily: publishInput.fillDaily === true && mode === 'schedule',
    queueDays,
    profileId: typeof publishInput.profileId === 'string' ? publishInput.profileId.slice(0, 64) : '',
    ...(youtubePlaylistId && { youtubePlaylistId }),
    platforms,
    times: postTimes(rawTimes)
  };
  if (mode === 'schedule' && !publish.profileId) fail('Choose the publishing profile Autopilot posts with.');
  if (mode === 'schedule' && !platforms.length) fail('Choose at least one platform to schedule posts on.');
  if (publish.learn && (mode !== 'schedule' || !platforms.includes('youtube'))) {
    fail('Choose Schedule posts and YouTube to collect performance.');
  }
  if (autoOptimize && (mode !== 'schedule' || !platforms.includes('youtube') || !learn)) {
    fail('Choose Schedule posts, YouTube, and Collect YouTube performance to turn on auto-optimization.');
  }

  const now = new Date().toISOString();
  return {
    id: previous?.id || randomUUID(),
    name: text(input.name, 1, 60, 'Enter a name of 1 to 60 characters.'),
    niche,
    ...(contentMode === 'explainer' && { contentMode, explainer }),
    channels, keywords, listedChannelsOnly,
    videosPerRun: integer(input.videosPerRun, 1, MAX_VIDEOS_PER_RUN, 2, `Choose 1 to ${MAX_VIDEOS_PER_RUN} videos per run.`),
    minMinutes, maxMinutes, ranking, creativeCommons: contentMode === 'explainer' ? false : input.creativeCommons === true,
    maxAgeDays: integer(input.maxAgeDays, 1, 3650, 60, 'Choose a video age of 1 to 3650 days.'),
    clips, length, subtitles: subtitleStyle, layout, language,
    provider: input.provider, seoProvider, hook: input.hook !== false,
    publish, repeatHours,
    createdAt: previous?.createdAt || now, updatedAt: now
  };
}

/* ───────── Scheduling ───────── */

/** Default evenly spaced posting times (at least 2 hours apart so yt-plan spacing stays satisfied). */
function defaultPostingTimes(count) {
  const total = integer(count, 1, 8, 3, 'Choose 1 to 8 Shorts per day.');
  return [...DEFAULT_POST_TIMES[total]];
}

/** The first posting time at least SLOT_LEAD_MS ahead that no earlier post already uses. */
function nextSlot(times, used, now) {
  const taken = new Set(used.map(iso => Math.floor(Date.parse(iso) / 60_000)));
  for (let day = 0; day < MAX_SLOT_DAYS; day++) {
    for (const time of times) {
      const [hours, minutes] = time.split(':').map(Number);
      const slot = new Date(now);
      slot.setDate(slot.getDate() + day);
      slot.setHours(hours, minutes, 0, 0);
      const at = slot.getTime();
      if (at >= now + SLOT_LEAD_MS && !taken.has(Math.floor(at / 60_000))) return slot;
    }
  }
  return fail(`Every posting time in the next ${MAX_SLOT_DAYS} days is taken.`);
}

/** All free posting times from SLOT_LEAD_MS ahead across the next `days` 24-hour periods. */
function openSlots(times, used, now, days = BACKLOG_DAYS) {
  const start = now + SLOT_LEAD_MS;
  const end = start + days * 24 * HOUR_MS;
  const timeSet = new Set(times);
  const taken = new Set();
  const bookedByDay = new Map();
  for (const iso of used) {
    const ms = Date.parse(iso);
    if (!Number.isFinite(ms)) continue;
    const minute = Math.floor(ms / 60_000);
    if (taken.has(minute)) continue;
    taken.add(minute);
    const date = new Date(ms);
    const key = localDayKey(date);
    const hhmm = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
    if (!bookedByDay.has(key)) bookedByDay.set(key, []);
    bookedByDay.get(key).push({ ms, foreign: !timeSet.has(hhmm) });
  }
  const seen = new Set();
  const candidatesByDay = new Map();
  const maxDay = Math.min(MAX_SLOT_DAYS, days + 2);
  for (let day = 0; day <= maxDay; day++) {
    for (const time of times) {
      const [hours, minutes] = time.split(':').map(Number);
      const slot = new Date(now);
      slot.setDate(slot.getDate() + day);
      slot.setHours(hours, minutes, 0, 0);
      const at = slot.getTime();
      const minute = Math.floor(at / 60_000);
      if (at >= start && at < end && !taken.has(minute) && !seen.has(minute)) {
        seen.add(minute);
        const key = localDayKey(slot);
        if (!candidatesByDay.has(key)) candidatesByDay.set(key, []);
        candidatesByDay.get(key).push(slot);
      }
    }
  }
  const slots = [];
  for (const [dayKey, candidates] of candidatesByDay) {
    const dayBooked = bookedByDay.get(dayKey) || [];
    const allowance = Math.max(0, times.length - dayBooked.length);
    if (!allowance) continue;
    let available = [...candidates].sort((a, b) => a.getTime() - b.getTime());
    const foreign = dayBooked.filter(item => item.foreign);
    if (foreign.length) {
      // Drop any candidate slot too close (<90m) to an existing booking at a different hour (e.g. legacy 19:00 vs 18:00).
      const covered = new Set();
      for (const existing of foreign) {
        let closest = null;
        let closestGap = FOREIGN_SLOT_GAP_MS;
        for (const cand of available) {
          if (covered.has(cand)) continue;
          const gap = Math.abs(cand.getTime() - existing.ms);
          if (gap < closestGap) {
            closestGap = gap;
            closest = cand;
          }
        }
        if (closest) covered.add(closest);
      }
      available = available.filter(cand => !covered.has(cand));
      // Never exceed `times.length` total posts on a day; if still over allowance, drop slots closest to foreign bookings.
      while (available.length > allowance) {
        let dropIdx = 0;
        let minGap = Infinity;
        for (let i = 0; i < available.length; i++) {
          const gap = Math.min(...foreign.map(item => Math.abs(available[i].getTime() - item.ms)));
          if (gap < minGap) {
            minGap = gap;
            dropIdx = i;
          }
        }
        available.splice(dropIdx, 1);
      }
    }
    slots.push(...available.slice(0, allowance));
  }
  return slots.sort((a, b) => a.getTime() - b.getTime());
}

function localDayKey(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function clockTime(date) {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

/**
 * Pick `count` slots from `open`, filling the earliest day with open slots first so today's daily quota
 * is never skipped for future dates, while avoiding back-to-back clips from `sourceId` within each day.
 * `booked` is an array of { at: number, sourceId: string }.
 */
function chooseSpreadSlots(open, booked, count, sourceId, { preferSpread = true } = {}) {
  if (!preferSpread || !sourceId || count <= 0 || open.length <= count) return open.slice(0, count);
  const timeline = [
    ...booked.filter(item => Number.isFinite(item.at)).map(item => ({ at: item.at, sourceId: item.sourceId || '' })),
    ...open.map(slot => ({ at: slot.getTime(), sourceId: '' }))
  ].sort((a, b) => a.at - b.at);
  const slotByMinute = new Map(timeline.map((item, idx) => [Math.floor(item.at / 60_000), { item, idx }]));
  const dayOrder = [...new Set(open.map(localDayKey))];
  const dayRank = new Map(dayOrder.map((key, idx) => [key, idx]));
  const remaining = open.map((slot, index) => ({
    slot, index, dayRank: dayRank.get(localDayKey(slot)) ?? index, minute: Math.floor(slot.getTime() / 60_000)
  }));
  const picked = [];
  while (picked.length < count && remaining.length) {
    let bestPos = 0;
    let bestScore = null;
    for (let i = 0; i < remaining.length; i++) {
      const cand = remaining[i];
      const entry = slotByMinute.get(cand.minute);
      const prev = entry && entry.idx > 0 ? timeline[entry.idx - 1] : null;
      const next = entry && entry.idx + 1 < timeline.length ? timeline[entry.idx + 1] : null;
      const adjacentSame = (prev?.sourceId === sourceId || next?.sourceId === sourceId) ? 1 : 0;
      const score = [cand.dayRank, adjacentSame, cand.index];
      if (!bestScore || score[0] < bestScore[0] ||
          (score[0] === bestScore[0] && score[1] < bestScore[1]) ||
          (score[0] === bestScore[0] && score[1] === bestScore[1] && score[2] < bestScore[2])) {
        bestScore = score;
        bestPos = i;
      }
    }
    const [chosen] = remaining.splice(bestPos, 1);
    picked.push(chosen.slot);
    const entry = slotByMinute.get(chosen.minute);
    if (entry) entry.item.sourceId = sourceId;
  }
  return picked;
}

/** The engine's last meaningful line, without the Python traceback around it. */
function engineMessage(error) {
  const lines = String(error?.message || error || '').split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const failed = [...lines].reverse().find(line => /(?:Clip|Explainer) generation failed:/i.test(line));
  let message = failed ? failed.replace(/^.*?(?:Clip|Explainer) generation failed:\s*/i, '')
    : [...lines].reverse().find(line => /^(?:[\w.]*(?:Error|Exception)|ERROR):/.test(line)) || lines.at(-1) || 'The run stopped.';
  message = message.replace(/^(?:(?:[\w.]*(?:Error|Exception)|ERROR):\s*)+/, '').trim();
  return message.length > 220 ? message.slice(0, 217) + '…' : message;
}

/** The posting times a run uses, and the channel evidence behind them, for the renderer. */
function publicTiming(timing, profile) {
  const base = profile.publish.times;
  const explore = profile.publish.timingMode === 'auto';
  const current = timing && timing.accountId === profile.publish.accountIds?.youtube &&
    JSON.stringify(timing.base) === JSON.stringify(base) &&
    Boolean(timing.explore) === explore;
  if (!current) return { times: base, learned: false, pending: true, posts: 0, best: [], changes: [], exploring: null, weekdays: null };
  return {
    times: timing.learned ? timing.times : base, learned: timing.learned, pending: false, posts: timing.posts,
    needed: timing.needed, best: timing.best || [], changes: timing.changes || [],
    exploring: timing.exploring || null, weekdays: timing.weekdays || null,
    computedAt: timing.computedAt, error: timing.error || ''
  };
}

const compact = value => Number.isFinite(value)
  ? new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(value) : '';
const when = date => new Date(date).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const platformNames = { youtube: 'YouTube', instagram: 'Instagram', facebook: 'Facebook', twitter: 'X' };
const plural = (count, word, many = word + 's') => `${count} ${count === 1 ? word : many}`;

/* ───────── Runner ───────── */

function createAutomation({
  storage, presets, findVideos, generate, researchExplainerTopics, generateExplainer, cancel, listClips, accounts, publish, youtubeLearning, youtubeHistory,
  publishingJobs = null, cancelPublishingJob = null,
  notify = () => {}, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout
}) {
  const file = path.join(storage, FILE);
  let data;
  let loading;
  let writing = Promise.resolve();
  let changing = Promise.resolve();
  let notifyTimer;
  let learningTimer;
  let suspended = false;
  const live = new Map();
  const jobs = new Map();
  const learningSyncs = new Map();

  function load() {
    if (data) return Promise.resolve(data);
    if (loading) return loading;
    loading = fs.readFile(file, 'utf8').then(raw => {
      const saved = JSON.parse(raw);
      if (!Array.isArray(saved?.profiles) || (saved.runs && (typeof saved.runs !== 'object' || Array.isArray(saved.runs)))) {
        throw new Error('Unexpected Autopilot settings format.');
      }
      return saved;
    }).catch(error => {
      if (error.code === 'ENOENT') return { profiles: [], runs: {} };
      console.error('Could not read Autopilot settings:', error.message);
      throw new Error('Could not read Autopilot settings on this device. Check the app’s storage and try again.');
    }).then(saved => {
      data = { profiles: saved.profiles, runs: saved.runs ?? {}, bookings: Array.isArray(saved.bookings) ? saved.bookings : [] };
      return data;
    }).finally(() => { loading = undefined; });
    return loading;
  }

  function save() {
    const attempt = writing.then(async () => {
      const snapshot = JSON.stringify({ version: 1, ...data });
      await fs.mkdir(storage, { recursive: true });
      const temp = file + '.' + randomUUID() + '.tmp';
      try {
        await fs.writeFile(temp, snapshot, { mode: 0o600 });
        await fs.rename(temp, file);
      } finally {
        await fs.rm(temp, { force: true }).catch(error => console.warn('Could not clean up Autopilot settings:', error.message));
      }
    }).catch(error => {
      console.error('Could not save Autopilot settings:', error.message);
      throw new Error('Could not save Autopilot settings on this device.');
    });
    writing = attempt.catch(() => {});
    return attempt;
  }

  function change(operation, ...args) {
    const attempt = changing.then(() => operation(...args));
    changing = attempt.catch(() => {});
    return attempt;
  }

  function record(id) {
    data.runs[id] ||= { enabled: false, lastRunAt: null, nextRunAt: null, lastError: '', lastNotice: null, processed: {}, slots: [], activity: [] };
    return data.runs[id];
  }

  function state(id) {
    if (!live.has(id)) live.set(id, { running: false, status: 'idle', step: '', detail: '', jobId: '', stopping: false, timer: null, finder: null });
    return live.get(id);
  }

  function snapshot() {
    const at = now();
    const dayStart = new Date(at);
    dayStart.setHours(0, 0, 0, 0);
    const dayEnd = new Date(dayStart);
    dayEnd.setDate(dayEnd.getDate() + 1);
    const startMs = dayStart.getTime();
    const endMs = dayEnd.getTime();
    return {
      profiles: data.profiles.map(profile => {
        const run = record(profile.id);
        const current = state(profile.id);
        const timing = profile.publish.smartTimes ? publicTiming(run.timing, profile) : null;
        const activeTimes = timing?.learned ? timing.times : profile.publish.times;
        const dates = [...run.slots, ...data.bookings.filter(item => item.profileId === profile.id).map(item => item.date)];
        const uniqueDates = new Map();
        for (const date of dates) {
          const ms = Date.parse(date);
          if (Number.isFinite(ms)) uniqueDates.set(Math.floor(ms / 60_000), ms);
        }
        const booked = [...uniqueDates.values()].sort((a, b) => a - b);
        const upcoming = booked.filter(date => date > at);
        const scheduledToday = booked.filter(date => date >= startMs && date < endMs).length;
        const queueDays = profile.publish.queueDays ?? BACKLOG_DAYS;
        const windowEnd = at + SLOT_LEAD_MS + queueDays * 24 * HOUR_MS;
        const queuedInWindow = upcoming.filter(date => date < windowEnd).length;
        const openSlotCount = profile.publish.mode === 'schedule'
          ? openSlots(activeTimes, dates, at, queueDays).length
          : null;
        const posts = learningHistory(profile)?.posts || [];
        const optimization = profile.publish.autoOptimize || run.optimization?.decisions?.length
          ? publicOptimization(run.optimization, posts)
          : null;
        return {
          ...profile,
          state: {
            enabled: run.enabled, running: current.running, stopping: current.stopping,
            status: current.running ? current.status : run.enabled ? 'waiting' : 'idle',
            step: current.running ? current.step : '', detail: current.running ? current.detail : '',
            jobId: current.jobId,
            clipJobs: [...new Set(Object.values(run.processed).map(entry => entry.jobId).filter(Boolean))],
            lastRunAt: run.lastRunAt, nextRunAt: run.enabled && !current.running ? run.nextRunAt : null,
            lastError: run.lastError,
            lastNotice: !current.running && !run.lastError && run.lastNotice?.text ? run.lastNotice : null,
            processed: Object.values(run.processed).filter(entry => entry && typeof entry === 'object' && entry.clips > 0).length,
            scheduled: upcoming.length,
            queuedInWindow,
            openSlots: openSlotCount,
            scheduledToday,
            dailyTarget: profile.publish.mode === 'schedule' ? activeTimes.length : 0,
            queueDays: profile.publish.mode === 'schedule' ? queueDays : 0,
            nextPostAt: upcoming.length ? new Date(upcoming[0]).toISOString() : null,
            learning: profile.publish.learn ? publicLearning(learningHistory(profile), learningSyncs.has(profile.id), current.learningError) : null,
            timing,
            optimization,
            insights: current.insights || null,
            activity: run.activity.slice(-60).reverse()
          }
        };
      })
    };
  }

  function emit() {
    if (notifyTimer) return;
    notifyTimer = setTimer(() => {
      notifyTimer = null;
      notify(snapshot());
    }, NOTIFY_MS);
  }

  function log(id, level, message) {
    if (!find(id)) return; // A run that outlives its deleted profile must not recreate its history.
    const run = record(id);
    run.activity.push({ at: new Date(now()).toISOString(), level, text: message });
    if (run.activity.length > MAX_ACTIVITY) run.activity.splice(0, run.activity.length - MAX_ACTIVITY);
    emit();
  }

  function progress(id, fields) {
    Object.assign(state(id), fields);
    emit();
  }

  function find(id) {
    return data.profiles.find(profile => profile.id === id);
  }

  function learningHistory(profile) {
    return record(profile.id).learning?.find(item => item.accountId === profile.publish.accountIds?.youtube);
  }

  /** Phase 4: evaluate any running auto-experiment against 1-day YouTube results, or launch the next one. */
  async function syncOptimization(id) {
    const savedProfile = find(id);
    if (!savedProfile?.publish.autoOptimize || !savedProfile.publish.learn) return;
    const run = record(id);
    const posts = learningHistory(savedProfile)?.posts || [];
    const { state: nextState, apply, event } = evaluateOptimization(run.optimization, savedProfile, posts, now());
    if (!event && JSON.stringify(nextState) === JSON.stringify(run.optimization || null)) return;
    const previousState = run.optimization;
    const previousValue = apply ? savedProfile[apply.field] : undefined;
    const previousUpdated = savedProfile.updatedAt;
    run.optimization = nextState;
    if (apply) {
      savedProfile[apply.field] = apply.value;
      savedProfile.updatedAt = new Date(now()).toISOString();
    }
    try { await save(); }
    catch (error) {
      run.optimization = previousState;
      if (apply) {
        savedProfile[apply.field] = previousValue;
        savedProfile.updatedAt = previousUpdated;
      }
      throw error;
    }
    if (event?.kind === 'applied') {
      const { decision } = event;
      log(id, 'ok', `Auto-optimize adopted ${decision.toLabel} over ${decision.fromLabel} (${decision.ratio}× median 1-day views across ${decision.variantCount} vs ${decision.baselineCount} Shorts).`);
    } else if (event?.kind === 'kept-baseline') {
      const { decision } = event;
      log(id, 'info', `Auto-optimize kept ${decision.fromLabel} after testing ${decision.toLabel} (${decision.ratio}× median 1-day views across ${decision.variantCount} vs ${decision.baselineCount} Shorts).`);
    } else if (event?.kind === 'started') {
      const { experiment } = event;
      log(id, 'info', `Auto-optimize started testing ${experiment.toLabel} against ${experiment.fromLabel} (50/50 split).`);
    } else if (event?.kind === 'cancelled') {
      const { experiment } = event;
      log(id, 'info', `Auto-optimize ended the ${experiment.toLabel} test because you changed that setting.`);
    }
  }

  async function refreshLearning(profile, verifyAccess) {
    const id = profile.id;
    const accountId = profile.publish.accountIds?.youtube;
    const publishingProfileId = profile.publish.profileId;
    const current = () => {
      const saved = find(id);
      return !suspended && saved?.publish.learn && saved.publish.profileId === publishingProfileId &&
        saved.publish.accountIds?.youtube === accountId;
    };
    state(id).learningError = '';
    try {
      const run = record(id);
      const jobs = new Set(Object.values(run.processed).filter(entry => entry.jobId).map(entry => entry.jobId));
      const clips = (await listClips()).filter(clip => jobs.has(clip.jobId))
        .sort((a, b) => b.createdAt - a.createdAt).slice(0, LEARNING_CLIP_LIMIT);
      if (!current()) return;
      const source = await youtubeLearning(publishingProfileId, accountId, clips);
      if (!current()) return;
      const previousHistory = learningHistory(profile);
      let accessVerifiedAt = previousHistory?.accessVerifiedAt;
      if (!source.posts.length && !previousHistory?.posts?.length && (verifyAccess || !accessVerifiedAt)) {
        await source.checkAccess();
        if (!current()) return;
        accessVerifiedAt = new Date(now()).toISOString();
      }
      const history = await collectLearning(previousHistory, source.posts, source.readPerformance, now(), source.readRetention);
      if (!current()) return;
      const previous = run.learning;
      run.learning = [...(previous || []).filter(item => item.accountId !== accountId), { accountId, ...history, accessVerifiedAt }];
      try { await save(); }
      catch (error) { run.learning = previous; throw error; }
      if (current()) await syncOptimization(id);
    } catch (error) {
      if (current()) state(id).learningError = engineMessage(error);
    }
  }

  async function syncLearning(id, verifyAccess = true) {
    await load();
    const profile = find(id);
    if (!profile?.publish.learn) fail('Turn on YouTube performance for this Autopilot first.');
    if (!profile.publish.accountIds?.youtube || !youtubeLearning) fail('Save the YouTube destination before syncing performance.');
    if (!learningSyncs.has(id)) {
      learningSyncs.set(id, refreshLearning(profile, verifyAccess).finally(async () => {
        learningSyncs.delete(id);
        await refreshInsights(id);
        emit();
      }));
      emit();
    }
    await learningSyncs.get(id);
    return snapshot();
  }

  function armLearning(delay) {
    if (learningTimer || suspended || !data.profiles.some(profile => profile.publish.learn)) return;
    learningTimer = setTimer(async () => {
      const timer = learningTimer;
      try {
        for (const profile of data.profiles.filter(item => item.publish.learn)) {
          if (suspended) break;
          await syncLearning(profile.id, false).catch(error => console.warn('Could not sync Autopilot performance:', error.message));
        }
      } finally {
        if (learningTimer === timer) {
          learningTimer = null;
          armLearning(HOUR_MS);
        }
      }
    }, delay);
    learningTimer?.unref?.();
  }

  function arm(id, at) {
    const current = state(id);
    clearTimer(current.timer);
    const run = record(id);
    run.nextRunAt = new Date(at).toISOString();
    current.timer = setTimer(() => {
      current.timer = null;
      void execute(id).catch(error => console.error('Could not run Autopilot:', error));
    }, Math.max(0, at - now()));
    current.timer?.unref?.();
  }

  /* One run: plan from the finder, clip each pick, then hand clips to review or the schedule. */
  async function runOnce(id, current) {
    const run = record(id);
    if (find(id)?.publish.autoOptimize && find(id)?.publish.learn) {
      await syncOptimization(id);
    }
    const profile = structuredClone(find(id));
    log(id, 'info', `Run started for ${profile.name}.`);

    const scheduling = profile.publish.mode === 'schedule';
    let target;
    if (scheduling) {
      progress(id, { status: 'publishing', step: 'Checking publishing profile' });
      target = await publishingTarget(profile);
      if (current.stopping) return;
      if (!profile.publish.accountIds && Object.keys(target.accounts || {}).length) {
        const savedProfile = find(id);
        profile.publish.accountIds = destinationIds(profile, target);
        savedProfile.publish.accountIds = profile.publish.accountIds;
        try { await save(); }
        catch (error) { delete savedProfile.publish.accountIds; throw error; }
      }
      if (profile.publish.smartTimes) profile.publish.times = await postingTimes(id, profile);
      if (current.stopping) return;
    }

    const publishTarget = scheduling ? JSON.stringify([target.id, Object.entries(destinationIds(profile, target)).sort()]) : null;
    const retention = profile.publish.learn ? retentionFocus(learningHistory(profile)?.posts || []) : '';
    const queueDays = profile.publish.queueDays ?? BACKLOG_DAYS;
    const fillDaily = scheduling && profile.publish.fillDaily === true;
    let scheduledInRun = 0;
    let halted = false;
    async function finishClips(entry, clips) {
      entry.clips = clips.length;
      let ready = clips.filter(clip => clip.status === 'ready').sort((a, b) => (a.startSec ?? 0) - (b.startSec ?? 0));
      if (scheduling) {
        const length = presets.lengths[entry.length || profile.length];
        const safe = ready.filter(clip => {
          const reason = protectedSourceReason({
            title: clip.title,
            sourceTitle: clip.source?.title || entry.title,
            creator: clip.creator || clip.source?.creator || entry.channel,
            description: clip.description
          });
          if (!reason) return true;
          log(id, 'warn', `Kept “${clip.title}” for review because its source is protected OTT/studio content (${reason}).`);
          return false;
        });
        const checked = safe.filter(clip =>
          (!profile.creativeCommons || clip.source?.license === 'https://creativecommons.org/licenses/by/3.0/') &&
          (!length?.minimum || (clip.durationSec >= length.minimum && clip.durationSec <= length.maximum)));
        if (checked.length !== safe.length) {
          log(id, 'warn', `${plural(safe.length - checked.length, 'clip')} kept for review because its license or duration could not be verified.`);
        }
        ready = checked.filter(clip => {
          const issues = clip.packaging?.reviewIssues;
          if (Array.isArray(issues) && !issues.length) return true;
          if (!Array.isArray(issues) && !entry.reviewPackaging) return true;
          log(id, 'warn', `Kept “${clip.title}” for review. ${issues?.[0] || 'The publishing checks did not complete.'}`);
          return false;
        });
      }
      const targetChanged = entry.publishTarget && entry.publishTarget !== publishTarget;
      let keepGoing = true;
      let retryLater = false;
      if (scheduling && ready.length && !targetChanged) {
        await save();
        const sourceId = entry.sourceId || ready[0]?.source?.key || '';
        const result = await schedule(id, profile, ready, current, target, sourceId);
        keepGoing = result.keepGoing;
        scheduledInRun += result.scheduled;
        if (result.halted) halted = true;
        if (current.stopping) {
          retryLater = true;
        } else if (result.retryable) {
          const tries = (entry.publishRetries || 0) + 1;
          entry.publishRetries = tries;
          if (tries < MAX_PUBLISH_RETRIES) retryLater = true;
        }
      } else if (scheduling && ready.length && targetChanged) {
        log(id, 'warn', `The publishing destination changed after clipping “${entry.title}”. Its clips stay in the Library.`);
      }
      if (!retryLater) {
        entry.done = true;
        delete entry.publishTarget;
        delete entry.publishRetries;
      }
      await save();
      return keepGoing;
    }

    const interrupted = Object.values(run.processed).filter(entry => entry.done === false && entry.jobId);
    if (interrupted.length) {
      const library = await listClips();
      for (const entry of interrupted) {
        if (current.stopping) return;
        const clips = library.filter(clip => clip.jobId === entry.jobId);
        if (!clips.length) continue;
        const readyCount = clips.filter(clip => clip.status === 'ready').length;
        if (readyCount) log(id, 'ok', `Recovered ${plural(readyCount, 'clip')} from “${entry.title}” in the Library.`);
        if (!await finishClips(entry, clips)) return;
      }
    }
    if (scheduling) await guardProtectedScheduledPosts();
    const initialOpen = scheduling ? freeSlots(profile, target) : [];
    if (scheduling && !initialOpen.length) {
      if (scheduledInRun > 0) {
        const noun = clipNoun(profile);
        const notice = `Schedule filled: ${plural(profile.publish.times.length, noun)}/day booked for the next ${plural(queueDays, 'day')}.`;
        log(id, 'ok', notice);
        run.lastNotice = { level: 'ok', kind: 'done', text: notice, at: new Date(now()).toISOString() };
        return;
      }
      const count = profile.publish.times.length;
      const notice = queueDays === BACKLOG_DAYS
        ? 'The next seven days of posting times are booked. Skipping this run.'
        : count === 1
          ? `The daily posting time for the next ${plural(queueDays, 'day')} is booked. Skipping this run.`
          : `All ${plural(count, 'daily posting time')} for the next ${plural(queueDays, 'day')} are booked. Skipping this run.`;
      log(id, 'warn', notice);
      run.lastNotice = { level: 'warn', kind: 'full', text: notice, at: new Date(now()).toISOString() };
      return;
    }

    if (profile.contentMode === 'explainer') {
      if (typeof researchExplainerTopics !== 'function' || typeof generateExplainer !== 'function') {
        throw new Error('AI Explainer automation is not configured in this build.');
      }
      const exp = profile.explainer || {};
      const expLang = profile.language === 'hi' ? 'hi' : 'en';
      const targetCount = fillDaily
        ? Math.min(Math.max(profile.videosPerRun, initialOpen.length), 6)
        : Math.min(profile.videosPerRun, 5);
      progress(id, { status: 'finding', step: 'Finding topics people watch', detail: profile.niche });
      const libraryClips = await listClips().catch(() => []);
      const shorts = libraryClips.filter(clip => clip.explainer).sort((a, b) => b.createdAt - a.createdAt);
      let recentTitles = shorts.map(clip => String(clip.title || '').trim().slice(0, 80)).filter(Boolean).slice(0, 20);
      let recentComments = [...new Set(shorts.map(clip => String(clip.firstComment || '').trim().slice(0, 120)).filter(Boolean))].slice(0, 10);
      // A film or study that was stopped halfway (app closed, usage limit) is finished before a new one is started.
      const unfinished = ['film', 'study'].includes(exp.renderMode)
        ? Object.values(run.processed).filter(entry => entry?.done === false && entry.jobId && !entry.clips &&
            String(entry.sourceId || '').startsWith('exp:') && (entry.restarts || 0) < MAX_FILM_RESTARTS)
          .slice(0, targetCount).map(entry => ({ topic: entry.title, unfinished: entry }))
        : [];
      const wanted = targetCount - unfinished.length;
      const research = wanted < 1 ? null : await researchExplainerTopics({
        provider: profile.provider,
        seoProvider: profile.seoProvider || profile.provider,
        category: exp.category || 'ai',
        niche: profile.niche,
        language: expLang,
        format: exp.format || 'short',
        style: exp.style || exp.theme || '',
        theme: exp.theme || exp.style || '',
        renderMode: exp.renderMode || '',
        voiceId: exp.voiceId || '',
        recentTitles,
        count: Math.min(8, Math.max(4, wanted + 2))
      });
      if (current.stopping) return;
      const slugOf = value => String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 56) || 'topic';
      const freshTopics = [...unfinished, ...(research?.topics || []).filter(item => {
        const key = 'exp:' + slugOf(item.topic);
        return item.topic && (!run.processed[key] || run.processed[key].done === false);
      }).slice(0, Math.max(0, wanted))];
      if (!freshTopics.length) {
        const notice = 'No fresh explainer topics were found this run.';
        log(id, 'info', notice);
        run.lastNotice = { level: 'info', kind: 'empty', text: notice, at: new Date(now()).toISOString() };
        return;
      }
      log(id, 'info', `Plan: create ${plural(freshTopics.length, 'AI explainer video')}: ` +
        freshTopics.map(t => `“${t.topic}”${t.unfinished ? ' (continued)' : ''}`).join(', ') + '.');

      for (const [index, pick] of freshTopics.entries()) {
        if (current.stopping) break;
        const remainingSlots = fillDaily ? freeSlots(profile, target).length : 1;
        if (fillDaily && !remainingSlots) break;
        const topicKey = 'exp:' + slugOf(pick.topic);
        const jobId = randomBytes(16).toString('hex');
        const entry = {
          at: now(), title: pick.topic, channel: '2PixelHack Explainer Studio', sourceId: topicKey,
          length: exp.format || 'short', clips: 0, done: false, jobId, publishTarget, reviewPackaging: false,
          // The script, voice and shots stay in the folder of the job that began the film.
          ...(pick.unfinished && { filmJob: pick.unfinished.filmJob || pick.unfinished.jobId, restarts: (pick.unfinished.restarts || 0) + 1 })
        };
        if (pick.unfinished) delete run.processed[pick.unfinished.sourceId];
        run.processed[topicKey] = entry;
        await save();
        jobs.set(jobId, id);
        progress(id, {
          status: 'clipping', jobId,
          step: `Explainer ${index + 1} of ${freshTopics.length}: ${pick.topic}`,
          detail: 'Writing the script'
        });
        try {
          await generateExplainer(jobId, {
            topic: pick.topic,
            notes: [pick.angle, pick.visualHook ? `Visual: ${pick.visualHook}` : ''].filter(Boolean).join('\n'),
            ...(pick.dossier && { researchContext: pick.dossier }),
            ...(entry.filmJob && { resumeJob: entry.filmJob }),
            category: exp.category || 'ai',
            niche: profile.niche,
            format: exp.format || 'short',
            style: exp.style || exp.theme || '',
            theme: exp.style || exp.theme || '',
            renderMode: exp.renderMode || 'fast',
            presenter: exp.presenter || 'explainer-guy',
            soundDesign: exp.soundDesign || 'studio',
            language: expLang,
            voiceId: exp.voiceId || '',
            captions: exp.captions || 'kinetic',
            quality: exp.quality || 'looks',
            provider: profile.provider,
            seoProvider: profile.seoProvider || profile.provider,
            recentTitles, recentComments
          }, { label: pick.topic, autopilot: profile.name });
        } catch (error) {
          const message = engineMessage(error);
          if (current.stopping || TRANSIENT.test(message)) {
            await save();
            if (!current.stopping) {
              halted = true;
              run.lastError = message;
              log(id, 'error', `Paused this run: ${message}`);
            }
            break;
          }
          run.processed[topicKey].done = true;
          run.lastError = message;
          log(id, 'error', `Could not generate explainer “${pick.topic}”: ${message}`);
          continue;
        } finally {
          jobs.delete(jobId);
          progress(id, { jobId: '' });
        }
        const clips = (await listClips()).filter(clip => clip.jobId === jobId && clip.status === 'ready');
        if (clips.length) {
          recentTitles = [...clips.map(c => String(c.title || '').slice(0, 80)), ...recentTitles].slice(0, 20);
          recentComments = [...new Set([...clips.map(c => String(c.firstComment || '').slice(0, 120)).filter(Boolean), ...recentComments])].slice(0, 10);
          log(id, 'ok', `Created “${clips[0].title}”${clips[0].durationSec ? ` (${Math.round(clips[0].durationSec)} s)` : ''}.`);
          if (!await finishClips(entry, clips)) break;
        } else {
          entry.done = true;
          await save();
        }
      }
      return;
    }

    const searches = profile.channels.length || profile.keywords.length ? profile.keywords : [profile.niche];
    progress(id, { status: 'finding', step: 'Finding videos', detail: [
      profile.channels.length && plural(profile.channels.length, 'channel'),
      searches.length && plural(searches.length, 'search', 'searches')
    ].filter(Boolean).join(' · ') });
    const processed = Object.entries(run.processed)
      .filter(([, entry]) => entry?.done !== false)
      .sort((a, b) => processedAt(b[1]) - processedAt(a[1]));
    const libraryClips = await listClips().catch(() => []);
    const excludeIds = new Set(processed.map(([videoId]) => videoId).filter(videoId => VIDEO_ID.test(videoId)));
    const excludeTitleList = processed
      .map(([, entry]) => entry && typeof entry === 'object' ? entry.title : '')
      .filter(title => typeof title === 'string' && title.trim());
    for (const clip of libraryClips) {
      const sid = clip?.source?.id || clip?.sourceId || '';
      if (VIDEO_ID.test(sid)) excludeIds.add(sid);
      const stitle = clip?.source?.title || clip?.sourceTitle || '';
      if (typeof stitle === 'string' && stitle.trim()) excludeTitleList.push(stitle);
    }
    const finder = current.finder = new AbortController();
    let found;
    try {
      found = await findVideos({
        channels: profile.channels, keywords: searches,
        recent: profile.creativeCommons === true ? 50 : 30,
        searchLimit: profile.creativeCommons === true ? 20 : 12,
        minDuration: Math.min(profile.minMinutes, 239) * 60, maxDuration: (profile.maxMinutes ?? 240) * 60,
        maxAgeDays: profile.maxAgeDays, ranking: profile.ranking ?? 'outliers',
        creativeCommons: profile.creativeCommons === true,
        listedChannelsOnly: profile.listedChannelsOnly === true,
        exclude: [...excludeIds].slice(0, MAX_EXCLUDE),
        excludeTitles: [...new Set(excludeTitleList)].slice(0, 80).map(title => title.slice(0, 120)),
        recentChannels: [...new Set(processed.filter(([, entry]) => entry && typeof entry === 'object' && entry.clips > 0 && typeof entry.channel === 'string' && entry.channel.trim())
          .slice(0, 6).map(([, entry]) => entry.channel.trim().slice(0, 120)))].slice(0, 4)
      }, {
        signal: finder.signal,
        onProgress: detail => {
          if (!current.stopping) progress(id, { detail });
        }
      });
    } finally {
      current.finder = null;
    }
    if (current.stopping) return;
    for (const channel of found.channels.slice(0, 20)) {
      log(id, 'info', channel.median
        ? `${channel.name}: ${channel.scanned} recent uploads, median ${compact(channel.median)} views.`
        : `${channel.name}: too few uploads with view counts to rank against.`);
    }
    for (const warning of found.warnings) log(id, 'warn', warning);
    // yt-viral: name the ONE shape the breakout titles share, and let the packaging try it when it fits.
    const pattern = found.pattern;
    const trend = pattern?.name ? {
      formula: pattern.name,
      examples: (pattern.examples || []).map(title => String(title).replace(/[\p{C}]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 100))
        .filter(Boolean).slice(0, 3)
    } : null;
    if (trend) {
      log(id, 'info', `What’s working: ${pattern.count} of ${pattern.of} breakout uploads use “${pattern.name}” titles. ` +
        'New titles try that shape when it fits the clip.');
    }
    const hasRetentionReports = (learningHistory(profile)?.posts || []).some(post => post.retention);
    if (retention) log(id, 'info', retention === 'opening'
      ? (hasRetentionReports
        ? 'Audience retention shows repeated early drop-offs. This run prioritizes clips that get to the premise faster.'
        : 'Recent Shorts have low 1-day views. This run prioritizes clips that get to the premise faster.')
      : 'Audience retention shows repeated drops after the opening. This run prioritizes clips with tighter pacing.');

    const available = found.videos.filter(video => !run.processed[video.id] || run.processed[video.id].done === false);
    const maxVideos = fillDaily
      ? Math.min(available.length, Math.max(profile.videosPerRun, MAX_FILL_VIDEOS))
      : profile.videosPerRun;
    const picks = available.slice(0, maxVideos);
    if (!picks.length) {
      const hint = [
        profile.maxAgeDays <= 60 && `widen “Uploaded within” beyond ${plural(profile.maxAgeDays, 'day')}`,
        profile.listedChannelsOnly && 'turn off “Search listed channels only”',
        profile.channels.length <= 2 && 'add more channels'
      ].filter(Boolean).join(', ');
      const notice = found.considered
        && profile.ranking !== 'eligible'
        ? `Found ${plural(found.considered, 'new video')}, but none reached ${found.minMultiple}× its channel median. Try a wider upload window or “All eligible uploads”.`
        : 'No new videos matched the filters this time.' + (hint ? ` Try to ${hint}.` : '');
      log(id, 'info', notice);
      run.lastNotice = { level: 'info', kind: 'empty', text: notice, at: new Date(now()).toISOString() };
      return;
    }
    const describeVideo = video => `“${video.title}” (${
      video.multiple ? `${video.multiple}× its channel median` : `${compact(video.views)} views`}, ${Math.ceil(video.duration / 60)} min${
      video.formula && video.formula !== 'Unclassified' ? `, title pattern: ${video.formula}` : ''})`;
    const noun = clipNoun(profile);
    if (fillDaily) {
      log(id, 'info', `Plan: fill ${plural(initialOpen.length, 'open posting slot')} (${plural(profile.publish.times.length, noun)}/day, ${plural(queueDays, 'day')} ahead) using up to ${plural(picks.length, 'video')}. ` +
        picks.slice(0, 3).map(describeVideo).join(', ') + (picks.length > 3 ? `, and ${picks.length - 3} more.` : '.'));
    } else {
      log(id, 'info', `Plan: clip ${plural(picks.length, 'video')}. ` + picks.map(describeVideo).join(', ') + '.');
    }

    const previousJobs = new Set(Object.values(run.processed).map(entry => entry && typeof entry === 'object' ? entry.jobId : '').filter(Boolean));
    const previousClips = previousJobs.size ? libraryClips.filter(clip => previousJobs.has(clip.jobId))
      .sort((a, b) => b.createdAt - a.createdAt) : [];
    const capTitle = value => String(value || '').replace(/\s+/g, ' ').trim().slice(0, 80);
    const capComment = value => String(value || '').replace(/\s+/g, ' ').trim().slice(0, 120);
    let recentTitles = previousClips.map(clip => capTitle(clip.title)).filter(Boolean).slice(0, 10);
    let recentComments = [...new Set(previousClips.map(clip => capComment(clip.firstComment)).filter(Boolean))].slice(0, 10);
    let made = 0;
    for (const [index, video] of picks.entries()) {
      if (current.stopping) break;
      const remainingSlots = fillDaily ? freeSlots(profile, target).length : 0;
      if (fillDaily && !remainingSlots) break;
      const remainingPicks = picks.length - index;
      const autoCap = remainingPicks > 1 ? Math.max(1, Math.ceil(remainingSlots / remainingPicks)) : MAX_CLIPS;
      const requestedClips = !fillDaily ? profile.clips
        : profile.clips === 'auto' ? Math.min(MAX_CLIPS, remainingSlots, autoCap)
        : Math.min(profile.clips, remainingSlots);
      const runSettings = profile.publish.autoOptimize
        ? pickRunSettings(run.optimization, profile)
        : { arm: null, experimentId: null, length: profile.length, hook: profile.hook, subtitles: profile.subtitles };
      const jobId = randomBytes(16).toString('hex');
      const entry = { at: now(), title: video.title, channel: video.channel, sourceId: video.id,
        length: runSettings.length, clips: 0, done: false, jobId, publishTarget, reviewPackaging: true };
      run.processed[video.id] = entry;
      try { await save(); }
      catch (error) { delete run.processed[video.id]; throw error; }
      if (current.stopping) {
        delete run.processed[video.id];
        await save();
        break;
      }
      jobs.set(jobId, id);
      progress(id, { status: 'clipping', jobId,
        step: fillDaily ? `Filling schedule (${plural(remainingSlots, 'slot')} left): ${video.title}` : `Video ${index + 1} of ${picks.length}: ${video.title}`,
        detail: 'Waiting for a generation slot' });
      try {
        await generate(jobId, video.url, requestedClips, profile.provider, profile.language,
          profile.seoProvider || profile.provider, runSettings.length,
          { mode: 'auto', orientation: 'auto', layout: profile.layout, subtitles: runSettings.subtitles,
            niche: profile.niche, hook: runSettings.hook, fastProcessing: true, skipProtected: true,
            ...(trend && { trend }), ...(retention && { retention }), ...(recentTitles.length && { recentTitles }),
            ...(recentComments.length && { recentComments }),
            ...(profile.creativeCommons && { creativeCommons: true }) },
          { label: video.title, autopilot: profile.name });
      } catch (error) {
        const message = engineMessage(error);
        if (current.stopping || TRANSIENT.test(message)) {
          // Stopped by the person, or the CLI or network failed: the video is fine, so offer it again next run.
          await save();
          if (!current.stopping) {
            halted = true;
            run.lastError = message;
            log(id, 'error', `Paused this run: ${message} “${video.title}” will be tried again next run.`);
          }
          break;
        }
        run.processed[video.id].done = true;
        run.lastError = message;
        log(id, 'error', `Could not clip “${video.title}”: ${message}`);
        continue;
      } finally {
        jobs.delete(jobId);
        progress(id, { jobId: '' });
      }
      const clips = (await listClips()).filter(clip => clip.jobId === jobId && clip.status === 'ready');
      if (!clips.length) {
        log(id, 'warn', `No moment in “${video.title}” was strong enough to clip.`);
      } else {
        made += clips.length;
        recentTitles = [...clips.map(clip => capTitle(clip.title)).filter(Boolean), ...recentTitles].slice(0, 10);
        recentComments = [...new Set([...clips.map(clip => capComment(clip.firstComment)).filter(Boolean), ...recentComments])].slice(0, 10);
        if (runSettings.experimentId && runSettings.arm) {
          recordExperimentClips(run.optimization, runSettings.experimentId, runSettings.arm, clips.map(clip => clip.id));
        }
        log(id, 'ok', `${plural(clips.length, 'clip')} ready from “${video.title}”.`);
      }
      if (!await finishClips(entry, clips)) break;
    }
    if (fillDaily && !current.stopping && !halted) {
      const left = freeSlots(profile, target).length;
      if (!left) {
        const notice = `Schedule filled: ${plural(profile.publish.times.length, noun)}/day booked for the next ${plural(queueDays, 'day')}.`;
        log(id, 'ok', notice);
        run.lastNotice = { level: 'ok', kind: 'done', text: notice, at: new Date(now()).toISOString() };
      } else if (scheduledInRun > 0) {
        const notice = `Scheduled ${plural(scheduledInRun, noun)}; ${plural(left, 'posting slot')} still open for the next ${plural(queueDays, 'day')}. Add more channels or searches, or run again to top up.`;
        log(id, 'warn', notice);
        run.lastNotice = { level: 'warn', kind: 'partial', text: notice, at: new Date(now()).toISOString() };
      } else if (made > 0) {
        const notice = `${plural(made, 'clip')} kept in the Library for review; ${plural(left, 'posting slot')} still open.`;
        run.lastNotice = { level: 'warn', kind: 'review', text: notice, at: new Date(now()).toISOString() };
      }
    }
    if (profile.publish.mode === 'review' && made) {
      const notice = `${plural(made, 'new clip')} in the Library for review.`;
      log(id, 'info', notice);
      run.lastNotice = { level: 'ok', kind: 'done', text: notice, at: new Date(now()).toISOString() };
    }
  }

  function destinationIds(profile, target) {
    return Object.fromEntries(profile.publish.platforms.map(platform => [platform, target.accounts?.[platform]]));
  }

  async function publishingTarget(profile) {
    const registry = (await accounts()).profiles;
    const target = registry.find(item => item.id === profile.publish.profileId);
    if (!target) fail('The chosen publishing profile no longer exists. Choose a Zernio profile in Autopilot.');
    if (target.needsKey) fail(`${target.name} needs a Zernio API key. Update it in Publishing.`);
    const missing = profile.publish.platforms.filter(platform => !target.platforms?.includes(platform));
    if (missing.length) fail(`${target.name} is missing ${missing.map(platform => platformNames[platform]).join(', ')}. Reconnect it in Publishing or edit the destinations in Autopilot.`);
    const destinationAccounts = Object.values(destinationIds(profile, target)).filter(Boolean);
    if (profile.publish.platforms.some(platform => profile.publish.accountIds?.[platform] &&
        profile.publish.accountIds[platform] !== target.accounts?.[platform])) {
      fail('A publishing destination changed. Review the account handles and save this Autopilot again before starting it.');
    }
    const sharedProfiles = new Set(registry.filter(item => item.id === target.id ||
      Object.values(item.accounts || {}).some(account => destinationAccounts.includes(account))).map(item => item.id));
    return { ...target, destinationAccounts, sharedProfiles };
  }

  /**
   * yt-plan: post when the channel's own analytics say is best. Reads the YouTube history once a day and
   * keeps the person's times until the evidence is clear (see timing.js). Never stops a run.
   */
  async function postingTimes(id, profile) {
    const run = record(id);
    const base = profile.publish.times;
    const explore = profile.publish.timingMode === 'auto';
    const accountId = profile.publish.accountIds?.youtube;
    const saved = run.timing;
    const age = now() - Date.parse(saved?.computedAt || '');
    if (saved && saved.accountId === accountId && JSON.stringify(saved.base) === JSON.stringify(base) &&
        Boolean(saved.explore) === explore && age >= 0 && age < (saved.error ? TIMING_RETRY_MS : TIMING_MS)) {
      return saved.learned ? saved.times : base;
    }
    if (!accountId || !youtubeHistory) {
      log(id, 'warn', 'Save this Autopilot with a YouTube destination to learn posting times. Using your posting times.');
      return base;
    }
    progress(id, { status: 'publishing', step: 'Reading your channel’s posting history', detail: 'Last 90 days on YouTube' });
    const computedAt = new Date(now()).toISOString();
    let timing;
    try {
      const learned = learnPostingTimes(await youtubeHistory(profile.publish.profileId, accountId), base, { now: now(), explore });
      timing = { accountId, base, explore, computedAt, ...learned };
      const list = timing.times.join(', ');
      if (!learned.learned) {
        log(id, 'info', learned.posts >= learned.needed && (learned.medianViews ?? 0) < 50
          ? `Channel median is ${learned.medianViews ?? 0} views across ${plural(learned.posts, 'Short')} (need 50+ views before shifting posting times). Keeping ${base.join(', ')}.`
          : `${learned.posts} of ${learned.needed} settled Shorts needed to learn posting times. Using ${base.join(', ')} for now.`);
      } else if (learned.changes.length) {
        log(id, 'ok', `Posting times from ${plural(learned.posts, 'Short')} on your channel: ${list}. ` + learned.changes.map(change =>
          `${change.from} moved to ${change.to} (${change.now}× the channel median vs ${change.was}×, ${plural(change.posts, 'Short')})`).join('; ') + '.');
      } else {
        log(id, 'info', `Your posting times ${list} already match your channel’s best hours (${plural(learned.posts, 'Short')} checked).`);
      }
      if (learned.exploring) {
        log(id, 'info', `Exploring ${learned.exploring.time} in place of ${learned.exploring.from} (${learned.exploring.posts} of ${learned.exploring.needed} settled Shorts needed).`);
      }
    } catch (error) {
      timing = { accountId, base, explore, computedAt, learned: false, times: base, posts: 0, best: [], changes: [], exploring: null, weekdays: null, error: engineMessage(error) };
      log(id, 'warn', `Could not read the channel’s posting history: ${timing.error} Using your posting times.`);
    }
    const previous = run.timing;
    run.timing = timing;
    try { await save(); }
    catch (error) { run.timing = previous; throw error; }
    return timing.learned ? timing.times : base;
  }

  /** yt-audit for the campaign: one fix, what works, what not to change yet. Shown on the Insights tab. */
  async function refreshInsights(id) {
    const profile = find(id);
    if (!profile) return;
    const run = record(id);
    const campaignJobs = new Set(Object.values(run.processed).map(entry => entry.jobId).filter(Boolean));
    let clips;
    try { clips = (await listClips()).filter(clip => campaignJobs.has(clip.jobId)); }
    catch (error) {
      console.warn('Could not read clips for Autopilot insights:', error.message);
      return;
    }
    if (!find(id)) return;
    const at = now();
    const upcoming = [...run.slots, ...data.bookings.filter(item => item.profileId === id).map(item => item.date)]
      .map(date => Date.parse(date)).filter(date => date > at).sort((a, b) => a - b);
    state(id).insights = auditCampaign({
      clips: clips.sort((a, b) => b.createdAt - a.createdAt), posts: learningHistory(profile)?.posts || [],
      timing: profile.publish.smartTimes ? publicTiming(run.timing, profile) : null,
      scheduling: profile.publish.mode === 'schedule', learning: profile.publish.learn,
      supportsYoutubeLearning: profile.publish.platforms.includes('youtube'),
      enabled: run.enabled && profile.repeatHours > 0, upcoming, now: at
    });
    emit();
  }

  function bookedEntries(target) {
    const entries = [];
    for (const item of data.profiles.filter(entry => target.sharedProfiles.has(entry.publish.profileId))) {
      for (const date of record(item.id).slots) {
        const at = Date.parse(date);
        if (Number.isFinite(at)) entries.push({ at, date, sourceId: '' });
      }
    }
    for (const booking of data.bookings) {
      if (booking.accounts.some(account => target.destinationAccounts.includes(account)) ||
          (!booking.accounts.length && booking.publishingProfileId === target.id)) {
        const at = Date.parse(booking.date);
        if (Number.isFinite(at)) entries.push({ at, date: booking.date, sourceId: booking.sourceId || '' });
      }
    }
    return entries;
  }

  function usedSlots(target) {
    return bookedEntries(target).map(item => item.date);
  }

  function freeSlots(profile, target) {
    const days = profile.publish.queueDays ?? BACKLOG_DAYS;
    return openSlots(profile.publish.times, usedSlots(target), now(), days);
  }

  function postingSlot(profile, target) {
    return freeSlots(profile, target)[0] || null;
  }

  /** Returns { keepGoing, scheduled, halted }; when keepGoing is false, remaining clips stay in the Library. */
  async function schedule(id, profile, clips, current, target, sourceId = '') {
    const run = record(id);
    const queueDays = profile.publish.queueDays ?? BACKLOG_DAYS;
    let scheduled = 0;
    const report = message => {
      if (!current.stopping) {
        run.lastError = message;
        log(id, 'error', message);
      }
      return { keepGoing: false, scheduled, halted: true };
    };
    const platforms = profile.publish.platforms;
    const names = platforms.map(platform => platformNames[platform] || platform).join(', ');
    const preferSpread = profile.publish.fillDaily === true && Boolean(sourceId);
    const pendingFor = clip => data.bookings.find(item => item.pending && item.clipId === clip.id && item.profileId === id &&
      item.publishingProfileId === target.id && Date.parse(item.date) > now() + RETRY_SLOT_LEAD_MS);
    const freshCount = clips.filter(clip => !pendingFor(clip)).length;
    const plannedSlots = preferSpread && freshCount > 0
      ? chooseSpreadSlots(freeSlots(profile, target), bookedEntries(target), freshCount, sourceId, { preferSpread: true })
      : [];
    let plannedIndex = 0;
    for (const clip of clips) {
      if (current.stopping) return { keepGoing: false, scheduled, halted: true };
      const prior = pendingFor(clip);
      const planned = !prior && preferSpread ? plannedSlots[plannedIndex++] || null : null;
      const slot = prior ? new Date(prior.date) : (planned || postingSlot(profile, target));
      if (!slot) {
        log(id, 'warn', queueDays === BACKLOG_DAYS
          ? 'The next seven days of posting times are booked. The remaining clips are in the Library.'
          : `All posting times for the next ${plural(queueDays, 'day')} are booked. The remaining clips are in the Library.`);
        return { keepGoing: false, scheduled, halted: false };
      }
      const reservation = slot.toISOString();
      const reserved = prior || { date: reservation, accounts: target.destinationAccounts, clipId: clip.id, profileId: id,
        publishingProfileId: target.id, ...(sourceId && { sourceId }), pending: true };
      progress(id, { status: 'publishing', step: `Scheduling “${clip.title}”`, detail: `${when(slot)} · ${names}` });
      if (!prior) data.bookings.push(reserved);
      let dates = [];
      let bookings;
      try {
        await save();
        if (current.stopping) return { keepGoing: false, scheduled, halted: true };
        const published = await publish(clip.id, platforms,
          {
            title: clip.title, description: clip.description, tags: clip.tags, xPost: clip.xPost,
            niche: profile.niche, language: profile.language,
            ...(profile.publish.youtubePlaylistId && { playlistId: profile.publish.youtubePlaylistId }),
            ...(clip.creator && { creator: clip.creator }),
            ...(clip.firstComment && { firstComment: clip.firstComment })
          },
          target.id, slot.toISOString().replace(/\.\d{3}Z$/, 'Z'), target.connectionId);
        dates = published?.scheduledDates ?? [reservation];
        bookings = published?.bookings;
      } catch (error) {
        dates = error.scheduledDates ?? [];
        bookings = error.bookings;
        const message = engineMessage(error);
        const retryable = !dates.length && RECOVERABLE_PUBLISH_ERROR.test(message);
        return {
          ...report(`Could not schedule “${clip.title}”. ${message}${retryable ? ' Autopilot will retry on the next run.' : ' Check the clip in the Library.'}`),
          retryable
        };
      } finally {
        const cutoff = now() - 3 * 24 * HOUR_MS;
        run.slots = run.slots.filter(date => Date.parse(date) > cutoff);
        data.bookings = data.bookings.filter(item => item !== reserved && Date.parse(item.date) > cutoff);
        const confirmed = bookings?.map(item => ({ ...reserved, date: item.date, accounts: [item.accountId], pending: false })) ||
          dates.map(date => ({ ...reserved, date, pending: false }));
        data.bookings.push(...confirmed.filter(item => Date.parse(item.date) > cutoff));
        await save();
      }
      scheduled++;
      const upcoming = dates.filter(date => Date.parse(date) > now());
      log(id, 'ok', upcoming.length
        ? `Scheduled “${clip.title}” for ${upcoming.map(when).join(', ')} on ${names}.`
        : `Already accepted “${clip.title}” on ${names}.`);
    }
    return { keepGoing: true, scheduled, halted: false };
  }

  async function execute(id, { prestarted = false } = {}) {
    await load();
    if (!find(id)) return;
    const current = state(id);
    const run = record(id);
    if (prestarted) {
      if (suspended || !run.enabled) {
        Object.assign(current, { running: false, status: 'idle', step: '', detail: '', jobId: '' });
        emit();
        return;
      }
    } else {
      if (suspended || !run.enabled || current.running) return;
      current.running = true;
      current.stopping = false;
      current.status = 'starting';
      current.step = 'Checking schedule';
      current.detail = '';
      run.nextRunAt = null;
      run.lastError = '';
      run.lastNotice = null;
      emit();
    }
    try {
      await runOnce(id, current);
    } catch (error) {
      if (!current.stopping) {
        run.lastError = engineMessage(error);
        log(id, 'error', `Run failed: ${run.lastError}`);
      }
    } finally {
      const profile = find(id);
      run.lastRunAt = new Date(now()).toISOString();
      if (current.stopping || !profile) {
        current.stopping = false;
      } else if (run.enabled && profile.repeatHours) {
        arm(id, now() + profile.repeatHours * HOUR_MS);
        log(id, 'info', `Next run ${when(run.nextRunAt)}.`);
      } else {
        run.enabled = false;
        log(id, 'info', 'Run finished.');
      }
      try { await save(); }
      catch (error) {
        if (profile) {
          run.lastError = error.message;
          log(id, 'error', run.lastError);
        }
      } finally {
        if (!profile) live.delete(id);
        else await refreshInsights(id);
        Object.assign(current, { running: false, status: 'idle', step: '', detail: '', jobId: '' });
        emit();
      }
    }
  }

  /* ───────── Public API ───────── */

  async function list() {
    await load();
    const unread = data.profiles.filter(profile => state(profile.id).insights === undefined);
    for (const profile of unread) state(profile.id).insights = null;
    await Promise.all(unread.map(profile => refreshInsights(profile.id)));
    return snapshot();
  }

  async function saveProfile(input) {
    await load();
    const previous = input?.id ? find(input.id) : null;
    if (input?.id && !previous) fail('That autopilot profile no longer exists.');
    if (!previous && data.profiles.length >= MAX_PROFILES) fail(`You can keep up to ${MAX_PROFILES} autopilot profiles.`);
    const profile = checkProfile(input, presets, previous);
    if (data.profiles.some(item => item.id !== profile.id && item.name.toLowerCase() === profile.name.toLowerCase())) {
      fail('Another autopilot profile already uses this name.');
    }
    if (profile.publish.mode === 'schedule') {
      const target = (await accounts()).profiles.find(item => item.id === profile.publish.profileId);
      if (input.publish.connectionId && target?.connectionId !== input.publish.connectionId) {
        fail('The publishing account changed. Refresh the profiles and review the destinations before saving.');
      }
      if (profile.publish.learn && (target?.needsKey || !target?.accounts?.youtube)) {
        fail('Connect a YouTube account in Publishing before turning on performance.');
      }
      if (Object.keys(target?.accounts || {}).length) profile.publish.accountIds = destinationIds(profile, target);
    }
    const previousProfiles = data.profiles;
    data.profiles = previous ? previousProfiles.map(item => item.id === profile.id ? profile : item) : [...previousProfiles, profile];
    const run = record(profile.id);
    const activity = [...run.activity];
    const previousNotice = run.lastNotice;
    run.lastNotice = null;
    log(profile.id, 'info', previous ? 'Settings updated. They apply from the next run.' : 'Profile created.');
    const entry = run.activity.at(-1);
    try { await save(); }
    catch (error) {
      data.profiles = previousProfiles;
      if (previous) {
        run.lastNotice = previousNotice;
        const latest = run.activity.filter(item => item !== entry && !activity.includes(item));
        run.activity = [...activity, ...latest].slice(-MAX_ACTIVITY);
      } else delete data.runs[profile.id];
      emit();
      throw error;
    }
    if (previous && previous.publish?.accountIds?.youtube !== profile.publish?.accountIds?.youtube) {
      run.timing = null;
    }
    if (previous && run.enabled && !state(profile.id).running && previous.repeatHours !== profile.repeatHours) {
      const current = state(profile.id);
      clearTimer(current.timer);
      current.timer = null;
      if (profile.repeatHours) arm(profile.id, Date.parse(run.lastRunAt || new Date(now()).toISOString()) + profile.repeatHours * HOUR_MS);
      else run.nextRunAt = null;
      await save().catch(() => {});
    }
    if (previous) {
      try { await cancelRemovedTimeBookings(profile, previous.publish?.times); }
      catch (error) { log(profile.id, 'warn', `Could not check posts booked at removed posting times: ${error.message}`); }
    }
    state(profile.id).learningError = '';
    armLearning(RESUME_DELAY_MS);
    await refreshInsights(profile.id);
    return snapshot();
  }

  async function start(id) {
    await load();
    if (!find(id)) fail('That autopilot profile no longer exists.');
    const current = state(id);
    if (current.running) fail('This autopilot is already running.');
    const run = record(id);
    const wasEnabled = run.enabled;
    const previousNotice = run.lastNotice;
    run.enabled = true;
    run.lastNotice = null;
    try { await save(); }
    catch (error) { run.enabled = wasEnabled; run.lastNotice = previousNotice; emit(); throw error; }
    clearTimer(current.timer);
    current.timer = null;
    // Mark running before returning the snapshot so the UI shows live progress immediately on click.
    current.running = true;
    current.stopping = false;
    current.status = 'starting';
    current.step = 'Checking schedule';
    current.detail = '';
    run.nextRunAt = null;
    run.lastError = '';
    const initial = snapshot();
    void execute(id, { prestarted: true }).catch(error => console.error('Could not run Autopilot:', error));
    return initial;
  }

  async function halt(id, { disable }) {
    const current = state(id);
    const run = record(id);
    clearTimer(current.timer);
    current.timer = null;
    if (disable) {
      run.enabled = false;
      run.nextRunAt = null;
    }
    if (current.running) {
      current.stopping = true;
      current.detail = 'Stopping';
      current.finder?.abort();
      if (current.jobId) await cancel(current.jobId).catch(() => false);
    }
  }

  async function stop(id) {
    await load();
    if (!find(id)) fail('That autopilot profile no longer exists.');
    await halt(id, { disable: true });
    log(id, 'warn', 'Stopped. Clips that finished before the stop stay in the Library.');
    try { await save(); }
    catch {
      throw new Error('Autopilot stopped for this session. Its settings could not be saved for the next launch.');
    }
    return snapshot();
  }

  async function remove(id) {
    await load();
    if (!find(id)) fail('That autopilot profile no longer exists.');
    await halt(id, { disable: true });
    const previousProfiles = data.profiles;
    const run = record(id);
    data.profiles = data.profiles.filter(profile => profile.id !== id);
    delete data.runs[id];
    try { await save(); }
    catch (error) {
      data.profiles = previousProfiles;
      data.runs[id] = run;
      emit();
      throw error;
    }
    if (!state(id).running) live.delete(id);
    emit();
    return snapshot();
  }

  /**
   * Window closed or app quitting: stop work but keep each profile's on/off choice for next time.
   * Resolves (never rejects) once the settings are written, so quitting can wait for the save.
   */
  function suspend() {
    suspended = true;
    clearTimer(learningTimer);
    learningTimer = null;
    if (!data) return Promise.resolve();
    for (const profile of data.profiles) void halt(profile.id, { disable: false });
    return save().catch(() => {});
  }

  /** Upcoming posts Zernio still holds (YouTube reports early-uploaded scheduled posts as 'published'). */
  async function upcomingPublishingJobs() {
    const result = await publishingJobs();
    const jobsList = Array.isArray(result?.jobs) ? result.jobs : Array.isArray(result) ? result : [];
    const currentNow = now();
    return jobsList.filter(job =>
      job?.clipId && job.postId && job.platform && job.accountId &&
      Number.isFinite(Date.parse(job.scheduleDate)) && Date.parse(job.scheduleDate) > currentNow &&
      (job.status === 'scheduled' || (job.platform === 'youtube' && job.status === 'published'))
    );
  }

  /**
   * After the posting times change, cancel this profile's upcoming posts that were booked at a time the user
   * removed (e.g. 21:00 after moving from 4 to 2 Shorts/day). Posts at kept times, posts the user moved to
   * other times, and posts within CANCEL_LEAD_MS of going live are left alone.
   */
  async function cancelRemovedTimeBookings(profile, previousTimes) {
    if (!publishingJobs || !cancelPublishingJob || profile.publish?.mode !== 'schedule') return 0;
    const kept = new Set(profile.publish.times || []);
    const removed = new Set((previousTimes || []).filter(time => !kept.has(time)));
    if (!removed.size) return 0;
    const cutoff = now() + CANCEL_LEAD_MS;
    const stale = data.bookings.filter(booking => {
      const at = Date.parse(booking.date);
      return booking.profileId === profile.id && !booking.pending && Number.isFinite(at) && at > cutoff &&
        removed.has(clockTime(new Date(at)));
    });
    if (!stale.length) return 0;
    const scheduled = await upcomingPublishingJobs();
    const clipsById = new Map((await listClips()).map(clip => [clip.id, clip]));
    let cancelled = 0;
    for (const booking of stale) {
      const minute = Math.floor(Date.parse(booking.date) / 60_000);
      const matches = scheduled.filter(job => job.clipId === booking.clipId &&
        (!booking.accounts?.length || booking.accounts.includes(job.accountId)) &&
        Math.floor(Date.parse(job.scheduleDate) / 60_000) === minute);
      for (const job of matches) {
        const title = clipsById.get(job.clipId)?.title || job.title || job.clipId;
        try {
          const result = await cancelPublishingJob({
            clipId: job.clipId, platform: job.platform, accountId: job.accountId, postId: job.postId
          });
          await releaseBooking({
            clipId: job.clipId, accountId: job.accountId, postId: job.postId,
            previousScheduleDate: result?.previousScheduleDate || job.scheduleDate || null
          });
          log(profile.id, 'warn', `Cancelled “${title}” at ${when(job.scheduleDate)} because ${clockTime(new Date(job.scheduleDate))} is no longer one of your posting times. The clip stays in the Library.`);
          cancelled++;
        } catch (error) {
          log(profile.id, 'warn', `Could not cancel “${title}” at ${when(job.scheduleDate)} (no longer a posting time): ${error.message}`);
        }
      }
    }
    if (cancelled) {
      await save().catch(() => {});
      emit();
    }
    return cancelled;
  }

  /** Cancel any upcoming scheduled posts whose source matches OTT/studio Content-ID protection rules. */
  async function guardProtectedScheduledPosts() {
    if (!publishingJobs || !cancelPublishingJob) return 0;
    await load();
    let scheduled;
    try {
      scheduled = await upcomingPublishingJobs();
    } catch (error) {
      console.error('Could not check scheduled posts for protected OTT/studio sources:', error.message);
      return 0;
    }
    if (!scheduled.length) return 0;
    const clipsById = new Map((await listClips()).map(clip => [clip.id, clip]));
    let cancelled = 0;
    for (const job of scheduled) {
      const clip = clipsById.get(job.clipId);
      if (!clip) continue;
      const reason = protectedSourceReason({
        title: clip.title,
        sourceTitle: clip.source?.title,
        creator: clip.creator || clip.source?.creator,
        description: clip.description
      });
      if (!reason) continue;
      try {
        const result = await cancelPublishingJob({
          clipId: job.clipId,
          platform: job.platform,
          accountId: job.accountId,
          postId: job.postId
        });
        await releaseBooking({
          clipId: job.clipId,
          accountId: job.accountId,
          postId: job.postId,
          previousScheduleDate: result?.previousScheduleDate || job.scheduleDate || null
        });
        const matchedProfiles = data.profiles.filter(profile =>
          Object.values(profile.publish?.accountIds || {}).includes(job.accountId)
        );
        for (const profile of matchedProfiles) {
          log(profile.id, 'warn', `Cancelled scheduled post “${clip.title}” (protected OTT/studio source: ${reason}) to prevent a Content ID block.`);
        }
        cancelled++;
      } catch (error) {
        console.error(`Could not cancel protected scheduled post ${job.postId}:`, error.message);
      }
    }
    if (cancelled) {
      await save().catch(() => {});
      emit();
    }
    return cancelled;
  }

  /** On launch: cancel any scheduled OTT/studio posts before they fire, then carry on enabled profiles. */
  async function resume() {
    suspended = false;
    await load();
    await guardProtectedScheduledPosts();
    let overdueIndex = 0;
    let updatedSchedule = false;
    for (const profile of data.profiles) {
      const run = record(profile.id);
      const current = state(profile.id);
      if (!run.enabled || current.running) continue;
      const due = Date.parse(run.nextRunAt || '') || now();
      if (current.timer && due > now() + RESUME_DELAY_MS) continue;
      const minStart = now() + RESUME_DELAY_MS + (due <= now() + RESUME_DELAY_MS ? overdueIndex++ * RESUME_STAGGER_MS : 0);
      const targetAt = Math.max(due, minStart);
      if (run.nextRunAt !== new Date(targetAt).toISOString()) updatedSchedule = true;
      arm(profile.id, targetAt);
      log(profile.id, 'info', `Autopilot is on. Next run ${when(run.nextRunAt)}.`);
    }
    if (updatedSchedule) await save().catch(() => {});
    armLearning(RESUME_DELAY_MS);
    emit();
  }

  function onJobLog(jobId, chunk) {
    const id = jobs.get(jobId);
    if (!id) return;
    for (const line of String(chunk).split(/\r?\n/)) {
      for (const [pattern, label] of PROGRESS) {
        const match = pattern.exec(line.trim());
        if (match) progress(id, { detail: label(match) });
      }
    }
  }

  async function revertOptimization(id, decisionId) {
    await load();
    const profile = find(id);
    if (!profile) fail('That autopilot profile no longer exists.');
    if (state(id).running) fail('Stop this autopilot before reverting an optimization change.');
    const run = record(id);
    const { state: nextState, restore, decision } = revertDecision(run.optimization, decisionId, now());
    const previousState = run.optimization;
    const previousValue = profile[restore.field];
    const previousUpdated = profile.updatedAt;
    run.optimization = nextState;
    profile[restore.field] = restore.value;
    profile.updatedAt = new Date(now()).toISOString();
    log(id, 'info', `Reverted auto-optimize change back to ${decision.fromLabel}.`);
    try { await save(); }
    catch (error) {
      run.optimization = previousState;
      profile[restore.field] = previousValue;
      profile.updatedAt = previousUpdated;
      throw error;
    }
    await refreshInsights(id);
    emit();
    return snapshot();
  }

  async function rescheduleBooking({ clipId, accountId, previousScheduleDate = null, scheduleDate = null, status = 'scheduled' } = {}) {
    await load();
    if (!clipId) return false;
    const nextDate = status === 'published' ? new Date(now()).toISOString() : scheduleDate;
    if (!nextDate || !Number.isFinite(Date.parse(nextDate))) return false;
    let changed = false;
    const touchedProfiles = new Set();
    for (const booking of data.bookings) {
      const sameAccount = !accountId || !booking.accounts?.length || booking.accounts.includes(accountId);
      if (booking.clipId !== clipId || !sameAccount) continue;
      if (booking.date !== nextDate || booking.pending) {
        booking.date = nextDate;
        booking.pending = false;
        changed = true;
        if (booking.profileId) touchedProfiles.add(booking.profileId);
      }
    }
    // Also update legacy pre-booking slot lists when no per-clip booking matched.
    if (!changed && previousScheduleDate && Number.isFinite(Date.parse(previousScheduleDate))) {
      const prevMinute = Math.floor(Date.parse(previousScheduleDate) / 60_000);
      for (const profile of data.profiles) {
        const accountIds = Object.values(profile.publish?.accountIds || {});
        if (accountId && accountIds.length && !accountIds.includes(accountId)) continue;
        const run = record(profile.id);
        const index = run.slots.findIndex(date => Math.floor(Date.parse(date) / 60_000) === prevMinute);
        if (index >= 0) {
          run.slots[index] = nextDate;
          changed = true;
          touchedProfiles.add(profile.id);
        }
      }
    }
    if (!changed) return false;
    for (const profileId of touchedProfiles) record(profileId).lastNotice = null;
    await save();
    for (const profileId of touchedProfiles) await refreshInsights(profileId);
    emit();
    return true;
  }

  async function releaseBooking({ clipId, accountId, postId = '', previousScheduleDate = null } = {}) {
    await load();
    if (!clipId && !previousScheduleDate) return false;
    let changed = false;
    const touchedProfiles = new Set();
    const before = data.bookings.length;
    data.bookings = data.bookings.filter(booking => {
      const sameAccount = !accountId || !booking.accounts?.length || booking.accounts.includes(accountId);
      const matches = Boolean(clipId && booking.clipId === clipId && sameAccount);
      if (matches && booking.profileId) touchedProfiles.add(booking.profileId);
      return !matches;
    });
    if (data.bookings.length !== before) changed = true;
    if (previousScheduleDate && Number.isFinite(Date.parse(previousScheduleDate))) {
      const prevMinute = Math.floor(Date.parse(previousScheduleDate) / 60_000);
      for (const profile of data.profiles) {
        const accountIds = Object.values(profile.publish?.accountIds || {});
        if (accountId && accountIds.length && !accountIds.includes(accountId)) continue;
        const run = record(profile.id);
        const nextSlots = run.slots.filter(date => Math.floor(Date.parse(date) / 60_000) !== prevMinute);
        if (nextSlots.length !== run.slots.length) {
          run.slots = nextSlots;
          changed = true;
          touchedProfiles.add(profile.id);
        }
      }
    }
    for (const profile of data.profiles) {
      const run = record(profile.id);
      for (const bucket of run.learning || []) {
        if (accountId && bucket.accountId !== accountId) continue;
        for (const post of bucket.posts || []) {
          if (post.publishedAt) continue;
          if ((postId && post.postId === postId) || (clipId && post.clipId === clipId)) {
            if (post.status !== 'cancelled') {
              post.status = 'cancelled';
              changed = true;
              touchedProfiles.add(profile.id);
            }
          }
        }
      }
    }
    if (!changed) return false;
    for (const profileId of touchedProfiles) record(profileId).lastNotice = null;
    await save();
    for (const profileId of touchedProfiles) await refreshInsights(profileId);
    emit();
    return true;
  }

  async function planManualRetry({ clipId = '', jobId = '', platform = '', accountId = '', requestedScheduleDate = null } = {}) {
    await load();
    const matchesJob = profile => jobId && Object.values(record(profile.id).processed || {}).some(entry => entry?.jobId === jobId);
    const matchesDestination = profile => profile.publish?.platforms?.includes(platform) &&
      (!accountId || !profile.publish?.accountIds?.[platform] || profile.publish.accountIds[platform] === accountId);
    const profile = data.profiles.find(item => matchesJob(item) && matchesDestination(item)) ||
      data.profiles.find(matchesDestination) || null;
    const detailsOverride = profile ? {
      ...(profile.niche && { niche: profile.niche }),
      ...(profile.language && { language: profile.language }),
      ...(platform === 'youtube' && profile.publish?.youtubePlaylistId && { playlistId: profile.publish.youtubePlaylistId })
    } : {};

    const wantsSchedule = Boolean(requestedScheduleDate) || profile?.publish?.mode === 'schedule';
    let scheduleDate = null;
    if (wantsSchedule) {
      const bookedDates = [];
      for (const booking of data.bookings) {
        if (booking.clipId === clipId) continue;
        if (accountId && booking.accounts?.length && !booking.accounts.includes(accountId)) continue;
        if (Number.isFinite(Date.parse(booking.date))) bookedDates.push(booking.date);
      }
      if (profile) {
        for (const item of data.profiles.filter(entry => entry.publish.profileId === profile.publish.profileId && entry.publish.platforms.includes(platform))) {
          for (const date of record(item.id).slots) {
            if (Number.isFinite(Date.parse(date))) bookedDates.push(date);
          }
        }
      }
      const reqMs = requestedScheduleDate ? Date.parse(requestedScheduleDate) : NaN;
      const bookedMs = bookedDates.map(date => Date.parse(date)).filter(Number.isFinite);
      const reqFree = Number.isFinite(reqMs) && reqMs > now() + Math.max(RETRY_SLOT_LEAD_MS, 10 * 60_000) &&
        !bookedMs.some(at => Math.abs(at - reqMs) < 5 * 60_000);
      if (reqFree) {
        scheduleDate = new Date(reqMs).toISOString().replace(/\.\d{3}Z$/, 'Z');
      } else if (profile?.publish?.times?.length) {
        const slot = openSlots(profile.publish.times, bookedDates, now(), MAX_SLOT_DAYS)[0];
        if (slot) scheduleDate = slot.toISOString().replace(/\.\d{3}Z$/, 'Z');
      }
      if (!scheduleDate) {
        const quarter = 15 * 60_000;
        const fallbackMs = Math.ceil((now() + 30 * 60_000) / quarter) * quarter;
        scheduleDate = new Date(fallbackMs).toISOString().replace(/\.\d{3}Z$/, 'Z');
      }
    }
    return { scheduleDate, detailsOverride, autopilotProfileId: profile?.id || null };
  }

  async function recordManualBooking({ clipId, jobId = '', accountId, scheduleDate = null, profileId = null, publishingProfileId = null, sourceId = '', title = '' } = {}) {
    await load();
    if (!clipId) return false;
    let changed = false;
    if (scheduleDate && Number.isFinite(Date.parse(scheduleDate))) {
      const normalized = new Date(Date.parse(scheduleDate)).toISOString();
      data.bookings = data.bookings.filter(booking => !(booking.clipId === clipId && booking.pending &&
        (!accountId || !booking.accounts?.length || booking.accounts.includes(accountId))));
      const exists = data.bookings.some(booking => booking.clipId === clipId && !booking.pending &&
        (!accountId || !booking.accounts?.length || booking.accounts.includes(accountId)));
      if (!exists) {
        data.bookings.push({
          date: normalized,
          accounts: accountId ? [accountId] : [],
          clipId,
          ...(profileId && { profileId }),
          ...(publishingProfileId && { publishingProfileId }),
          ...(sourceId && { sourceId }),
          pending: false
        });
        changed = true;
      }
    }
    if (profileId && find(profileId)) {
      const run = record(profileId);
      run.lastError = '';
      run.lastNotice = null;
      log(profileId, 'ok', scheduleDate
        ? `Continued and scheduled “${title || clipId}” for ${when(scheduleDate)}.`
        : `Continued and published “${title || clipId}”.`);
      if (jobId) {
        const matchingEntry = Object.values(run.processed || {}).find(entry => entry?.jobId === jobId && entry.done === false);
        if (matchingEntry) {
          const remaining = (await listClips().catch(() => [])).filter(clip => clip.jobId === jobId && clip.status === 'ready');
          if (!remaining.length) {
            matchingEntry.done = true;
            delete matchingEntry.publishTarget;
            delete matchingEntry.publishRetries;
          }
        }
      }
      changed = true;
    }
    if (!changed) return false;
    await save();
    if (profileId && find(profileId)) await refreshInsights(profileId);
    emit();
    return true;
  }

  const active = () => Boolean(data?.profiles.some(profile => record(profile.id).enabled || state(profile.id).running));

  return {
    list, syncLearning, save: input => change(saveProfile, input), start: id => change(start, id),
    stop: id => change(stop, id), remove: id => change(remove, id),
    revertOptimization: (id, decisionId) => change(revertOptimization, id, decisionId),
    rescheduleBooking: update => change(rescheduleBooking, update),
    releaseBooking: update => change(releaseBooking, update),
    planManualRetry,
    recordManualBooking: update => change(recordManualBooking, update),
    suspend, resume, onJobLog, active
  };
}

module.exports = { createAutomation, checkProfile, channelUrl, defaultPostingTimes, nextSlot, openSlots, chooseSpreadSlots, engineMessage };
