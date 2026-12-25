// Publishing through Zernio (https://docs.zernio.com): local profiles that each hold an encrypted Zernio API
// key, an optional Zernio profile, and the connected account found for every supported platform.

const fs = require('node:fs/promises');
const { openAsBlob } = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { youtubeIdFromUrl } = require('./library');
const defaultDirectApi = require('./direct-api');
const defaultDirectBrowser = require('./direct-browser');

const SUPPORTED = ['youtube', 'instagram', 'facebook', 'twitter'];
const API = 'https://zernio.com/api/v1';
const SERVICE = 'zernio';
const DIRECT_API = 'direct-api';
const DIRECT_BROWSER = 'direct-browser';
const ACTIVE_SERVICES = new Set([SERVICE, DIRECT_API, DIRECT_BROWSER]);
const OBJECT_ID = /^[a-f0-9]{24}$/i;
const REQUEST_MS = 120_000;
const PUBLISH_NOW_MS = 15 * 60_000; // publishNow uploads to the platform inside the request
const UPLOAD_MS = 30 * 60_000;
const ANALYTICS_MS = 12_000;
const HISTORY_DAYS = 90;
const HISTORY_PAGE = 50;
const HISTORY_PAGES = 4;
const IDEMPOTENCY_MS = 24 * 60 * 60_000;
const FACEBOOK_REEL_SECONDS = 60;
const X_LIMIT = 280;
const YOUTUBE_TAGS = 500;
const YOUTUBE_CATEGORY_IDS = new Set(['1', '2', '10', '15', '17', '19', '20', '22', '23', '24', '25', '26', '27', '28', '29']);
const YOUTUBE_CATEGORY_RULES = [
  ['24', /\b(entertainment|comedy|comedian|stand[\s-]?up|crowd[\s-]?work|jokes?|funny|humou?r|roast|skits?|memes?|satire|parody|comic|mimicry|podcasts?|celebrity|interviews?|talk show|reaction)\b/i],
  ['20', /\b(gaming|gamer|gameplay|esports|minecraft|valorant|fortnite|pubg|bgmi|gta|playstation|xbox|nintendo|twitch)\b/i],
  ['10', /\b(music|songs?|singer|rapper|hip[\s-]?hop|guitar|piano|concert|lyrics|remix)\b/i],
  ['17', /\b(sports?|cricket|football|soccer|basketball|nba|ipl|ufc|mma|boxing|tennis|fitness|workout|gym)\b/i],
  ['28', /\b(tech|technology|coding|programming|software|artificial intelligence|gadgets?|smartphones?|iphone|android|developer|science|robotics)\b/i],
  ['27', /\b(education|tutorials?|lessons?|courses?|study|exams?|upsc|jee|neet|explainer|investing|finance)\b/i],
  ['25', /\b(news|politics|election|geopolitics|current affairs|journalism)\b/i],
  ['26', /\b(how[\s-]?to|diy|recipes?|cooking|makeup|skincare|fashion|style|life hacks?)\b/i],
  ['19', /\b(travel|vlogs?|backpacking|tourism)\b/i],
  ['2', /\b(cars?|supercars?|motorcycles?|automotive|automobile)\b/i],
  ['15', /\b(pets?|dogs?|cats?|puppy|kitten|wildlife|animals?)\b/i],
  ['1', /\b(movies?|cinema|anime|animation|trailers?|bollywood|hollywood)\b/i]
];
const LEGACY_MESSAGE = 'This profile was set up for Ayrshare. Add a Zernio API key to it in Publishing to keep using it.';
// Accepted on Zernio's side: published now, scheduled for later, or still uploading to the platform.
const ACCEPTED = new Set(['published', 'scheduled', 'publishing']);

async function readJson(file) {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

async function saveJson(file, value) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temp = file + '.' + randomUUID() + '.tmp';
  try {
    await fs.writeFile(temp, JSON.stringify(value), { mode: 0o600 });
    await fs.rename(temp, file);
  } finally {
    await fs.rm(temp, { force: true });
  }
}

/** A Zernio error envelope ({ error, type, code }) as an Error, with the API key removed from the text. */
function zernioError(status, data, key, submitting) {
  let message = String(data?.error || data?.message || `Zernio rejected this request (HTTP ${status}).`);
  if (['invalid_credentials', 'missing_credentials'].includes(data?.code) || status === 401) {
    message = 'Zernio did not accept this API key. Create a new key at zernio.com/dashboard/api-keys.';
  }
  if (key) message = message.replaceAll(key, '[redacted]');
  const error = new Error(message);
  error.status = status;
  error.code = typeof data?.code === 'string' ? data.code : '';
  error.data = data;
  // A refused request created nothing, so a corrected retry may use a new idempotency key.
  error.rejected = submitting && status >= 400 && status < 500 && ![408, 409, 425, 429].includes(status);
  return error;
}

async function call(key, endpoint, { method = 'GET', body, headers = {}, timeout = REQUEST_MS } = {}) {
  let response;
  try {
    response = await fetch(API + endpoint, {
      method, redirect: 'error', signal: AbortSignal.timeout(timeout),
      headers: { Authorization: 'Bearer ' + key, ...(body !== undefined && { 'Content-Type': 'application/json' }), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
  } catch (cause) {
    // The request may still have reached Zernio, so callers keep their idempotency key.
    throw new Error(cause?.name === 'TimeoutError' ? 'Zernio did not answer in time. ' +
      (method === 'POST' && endpoint === '/posts' ? 'The post may still be processing.' : 'Try again.')
      : 'Could not reach Zernio. Check your internet connection and try again.');
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw zernioError(response.status, data, key, method === 'POST' && endpoint === '/posts');
  return { status: response.status, data };
}

function httpsUrl(value) {
  try {
    if (typeof value === 'string' && new URL(value).protocol === 'https:') return value;
  } catch { /* fall through */ }
  throw new Error('Zernio returned an invalid media address.');
}

/** Presigned upload: Zernio returns a PUT URL and the public URL that posts reference. */
async function upload(key, video) {
  const file = await openAsBlob(video, { type: 'video/mp4' });
  const { data } = await call(key, '/media/presign', {
    method: 'POST', body: { filename: path.basename(video), contentType: 'video/mp4', size: file.size }
  });
  const publicUrl = httpsUrl(data.publicUrl);
  const response = await fetch(httpsUrl(data.uploadUrl), {
    method: 'PUT', body: file, redirect: 'error',
    headers: { 'Content-Type': 'video/mp4' }, signal: AbortSignal.timeout(UPLOAD_MS)
  });
  if (!response.ok) throw new Error('Video upload to Zernio failed (HTTP ' + response.status + ').');
  return publicUrl;
}

/** YouTube counts the separating commas and quotes around tags that contain spaces. */
function youtubeTags(value) {
  const tags = [];
  const used = new Set();
  let total = 0;
  const terms = (Array.isArray(value) ? value : [value]).filter(item => typeof item === 'string').flatMap(item => item.split(','));
  for (const term of terms) {
    const tag = term.trim().replace(/^#+\s*/, '').replace(/\s+/g, ' ');
    const key = tag.toLowerCase().replace(/(?<=[\p{L}\p{N}])\s*[-‐‑–—]\s*(?=[\p{L}\p{N}])/gu, ' ');
    if (!tag || tag.length > 100 || used.has(key)) continue;
    const cost = tag.length + Number(tags.length > 0) + (tag.includes(' ') ? 2 : 0);
    if (total + cost > YOUTUBE_TAGS) break;
    tags.push(tag);
    used.add(key);
    total += cost;
  }
  return tags;
}

function matchYoutubeCategory(text) {
  const sample = String(text || '').trim();
  if (!sample) return '';
  for (const [id, pattern] of YOUTUBE_CATEGORY_RULES) {
    if (pattern.test(sample)) return id;
  }
  return '';
}

function youtubeCategoryId(details) {
  const explicit = String(details?.categoryId ?? '').trim();
  if (YOUTUBE_CATEGORY_IDS.has(explicit)) return explicit;
  const fromNiche = matchYoutubeCategory(details?.niche);
  if (fromNiche) return fromNiche;
  const tags = Array.isArray(details?.tags) ? details.tags.join(' ') : String(details?.tags || '');
  return matchYoutubeCategory([details?.title, details?.description, tags].filter(Boolean).join(' '));
}

function clip(text, limit) {
  return text.length <= limit ? text : text.slice(0, limit - 1).trimEnd() + '…';
}

const YOUTUBE_PLAYLIST_ID = /^[A-Za-z0-9_-]{12,64}$/;
const YOUTUBE_SHORTS_MAX_SEC = 65;

function youtubeShortsHashtags(details, categoryId, durationSec) {
  if (!(durationSec > 0 && durationSec <= YOUTUBE_SHORTS_MAX_SEC)) return [];
  if (!details?.niche && !details?.language) return [];
  const tags = ['#shorts'];
  const lang = String(details.language || '').toLowerCase();
  const niche = String(details.niche || '').toLowerCase();
  const isHindi = lang === 'hi' || /\b(hindi|hinglish|indian|desi)\b/.test(niche);
  const isComedy = categoryId === '23' || /\b(comedy|stand[\s-]?up|crowd[\s-]?work)\b/.test(niche);
  if (isHindi && isComedy) tags.push('#hindicomedy', '#standupcomedy');
  else if (isComedy) tags.push('#standupcomedy', '#comedy');
  else if (isHindi) tags.push('#hindishorts');
  return tags;
}

function youtubePayload(details, durationSec) {
  const title = String(details?.title || '').trim();
  const description = String(details?.description || '').trim();
  const categoryId = youtubeCategoryId(details);
  let ytDescription = description || title;
  const hashtags = youtubeShortsHashtags(details, categoryId, durationSec)
    .filter(tag => !ytDescription.toLowerCase().includes(tag.toLowerCase()));
  if (hashtags.length) {
    ytDescription = ytDescription ? `${ytDescription}\n\n${hashtags.join(' ')}` : hashtags.join(' ');
  }
  const playlistId = typeof details?.playlistId === 'string' && YOUTUBE_PLAYLIST_ID.test(details.playlistId.trim())
    ? details.playlistId.trim() : '';
  const firstComment = typeof details?.firstComment === 'string' ? details.firstComment.trim().slice(0, 500) : '';
  const tags = youtubeTags(details?.tags);
  const language = typeof details?.language === 'string' ? details.language.trim() : '';
  return { title: title.slice(0, 100), description: ytDescription, tags, categoryId, playlistId, firstComment, language };
}

/** One post per platform, so each platform keeps its own receipt and idempotency key. */
function postBody(platform, accountId, details, mediaUrl, scheduleDate, durationSec) {
  const title = String(details.title || '').trim();
  const description = String(details.description || '').trim();
  const caption = [title, description].filter(Boolean).join('\n\n');
  const entry = { platform, accountId };
  const body = { content: caption, mediaItems: [{ type: 'video', url: mediaUrl }], platforms: [entry] };
  if (platform === 'youtube') {
    const yt = youtubePayload(details, durationSec);
    body.content = yt.description;
    entry.platformSpecificData = {
      title: yt.title, visibility: 'public', madeForKids: false,
      ...(yt.categoryId && { categoryId: yt.categoryId }),
      ...(yt.playlistId && { playlistId: yt.playlistId }),
      ...(yt.firstComment && { firstComment: yt.firstComment })
    };
    if (yt.tags.length) body.tags = yt.tags;
  } else if (platform === 'twitter') {
    body.content = clip(String(details.xPost || '').trim() || caption, X_LIMIT);
  } else if (platform === 'facebook' && durationSec > 0 && durationSec <= FACEBOOK_REEL_SECONDS) {
    entry.platformSpecificData = { contentType: 'reel' };
  }
  if (scheduleDate) body.scheduledFor = scheduleDate;
  else body.publishNow = true;
  return body;
}

async function clipDuration(file, id) {
  try {
    const meta = JSON.parse(await fs.readFile(path.join(path.dirname(file), id + '_meta.json'), 'utf8'));
    return Number.isFinite(meta.durationSec) ? meta.durationSec : 0;
  } catch {
    return 0;
  }
}

function createPublishing({
  engineDir, storage, safeStorage, resolveVideo, moveClip, listClips, notifyJobs = () => {},
  openExternal = null, directApi = defaultDirectApi, directBrowser = defaultDirectBrowser
}) {
  const profilesFile = path.join(storage, 'publishing-profiles.json');
  const receiptDir = path.join(storage, 'publish-receipts');
  let operations = Promise.resolve();
  let receiptOperations = Promise.resolve();
  const sending = new Map();
  const checkedPosts = new Map();

  // Local receipt identity follows the clip and external account, including across credential rotation.
  const digest = values => createHash('sha256').update(JSON.stringify(values)).digest('hex');
  const receiptKey = (platform, accountId) => `${platform}:${accountId}`;
  const jobKey = (clipId, destination) => JSON.stringify([clipId, destination]);
  const receiptFile = version => path.join(receiptDir, `destinations-${digest(version)}.json`);
  const legacyReceipt = (version, key, profileId) => path.join(receiptDir, `${digest([...version, key, profileId])}.json`);
  const clipVersion = (clip, service = SERVICE) => [engineDir, clip.id, clip.fileSizeBytes, clip.updatedAt, service];

  function withReceipts(operation) {
    const result = receiptOperations.then(operation);
    receiptOperations = result.then(() => {}, () => {});
    return result;
  }

  function loadReceipts(file, legacyFile, legacyAccounts, credential) {
    return withReceipts(async () => {
      const saved = await readJson(file) || {};
      const legacy = await readJson(legacyFile);
      let changed = false;
      for (const [platform, receipt] of Object.entries(legacy || {})) {
        const knownAccount = receipt.accountId || receipt.body?.platforms?.[0]?.accountId;
        const account = knownAccount || legacyAccounts[platform];
        if (!account || Object.hasOwn(saved, receiptKey(platform, account))) continue;
        saved[receiptKey(platform, account)] = { ...receipt, credential, ...(receipt.accepted && !knownAccount && { checkAccount: true }) };
        changed = true;
      }
      if (changed) await saveJson(file, saved);
      return saved;
    });
  }

  function saveReceipt(file, destination, receipt, activity) {
    return withReceipts(async () => {
      const saved = await readJson(file) || {};
      // A null entry also prevents a superseded legacy receipt from being imported again.
      saved[destination] = receipt;
      if (activity) (saved.jobs ||= {})[destination] = activity;
      await saveJson(file, saved);
    });
  }

  async function publishingJobs(refreshProvider = false) {
    const files = new Set(await fs.readdir(receiptDir).catch(error => {
      if (error.code === 'ENOENT') return [];
      throw error;
    }));
    const allProfiles = (await loadProfiles()).profiles.filter(profile => ACTIVE_SERVICES.has(profile.service));
    const zernioProfileList = allProfiles.filter(profile => profile.service === SERVICE);
    const activeServices = [...new Set([SERVICE, ...allProfiles.map(profile => profile.service)])];
    const needsLegacy = [...files].some(name => /^[a-f0-9]{64}\.json$/.test(name));
    const credentialsById = new Map();
    async function forProfile(profile) {
      if (!credentialsById.has(profile.id)) credentialsById.set(profile.id, credentials(profile).catch(() => null));
      return credentialsById.get(profile.id);
    }
    const rows = new Map();
    const receiptLocations = new Map();
    const readStored = file => files.has(path.basename(file)) ? readJson(file) : null;
    for (const clip of await listClips()) {
      for (const svc of activeServices) {
        const version = clipVersion(clip, svc);
        const fileForVersion = receiptFile(version);
        const saved = await readStored(fileForVersion) || {};
        const attempts = saved.jobs || {};
        const sources = new Map([...new Set([...Object.keys(saved), ...Object.keys(attempts)])]
          .filter(key => key.includes(':')).map(key => [key, saved[key]]));
        if (svc === SERVICE && needsLegacy) {
          for (const profile of zernioProfileList) {
            const auth = await forProfile(profile);
            if (!auth) continue;
            const older = await readStored(legacyReceipt(version, auth.key, auth.zernioProfileId));
            for (const [platform, receipt] of Object.entries(older || {})) {
              const account = receipt.accountId || receipt.body?.platforms?.[0]?.accountId || (profile.accountPins || profile.accounts)?.[platform];
              const key = receiptKey(platform, account);
              if (account && !sources.has(key)) sources.set(key, receipt);
            }
          }
        }
        for (const [destination, receipt] of sources) {
          const sep = destination.indexOf(':');
          const platform = sep > 0 ? destination.slice(0, sep) : '';
          const accountId = sep > 0 ? destination.slice(sep + 1) : '';
          const attempt = attempts[destination];
          if (!SUPPORTED.includes(platform) || !accountId || (!receipt && !attempt)) continue;
          const profile = allProfiles.find(item => item.accounts?.[platform] === accountId);
          const id = jobKey(clip.id, destination);
          const observed = checkedPosts.get(receipt?.id);
          if (receipt) receiptLocations.set(id, { file: fileForVersion, destination, receipt, attempt });
          rows.set(id, {
            id, clipId: clip.id, jobId: clip.jobId, sourceKey: clip.source?.key, platform, accountId,
            service: profile?.service || svc,
            title: attempt?.title || clip.title || clip.id, destination: attempt?.destination || profile?.destinations?.[platform] || '',
            status: receipt?.status || attempt?.status || (receipt ? 'unconfirmed' : 'failed'),
            scheduleDate: receipt?.scheduleDate || attempt?.scheduleDate || null,
            postId: receipt?.id || '', updatedAt: attempt?.updatedAt || receipt?.createdAt || clip.createdAt || clip.updatedAt,
            error: attempt?.error || '', ...observed
          });
        }
      }
    }

    let warning = '';
    if (refreshProvider === true) {
      const recent = [...rows.values()].filter(row => row.postId && !sending.has(row.id) && row.service === SERVICE)
        .sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 20);
      for (let index = 0; index < recent.length; index += 4) {
        await Promise.all(recent.slice(index, index + 4).map(async row => {
          const profile = zernioProfileList.find(item => item.accounts?.[row.platform] === row.accountId);
          const auth = profile && await forProfile(profile);
          try {
            if (!auth) throw new Error('The publishing profile is unavailable.');
            const { data } = await call(auth.key, '/posts/' + encodeURIComponent(row.postId), { timeout: ANALYTICS_MS });
            const { post } = data;
            const target = post?.platforms?.find(item => item.platform === row.platform &&
              (item.accountId?._id || item.accountId) === row.accountId);
            if (!target) throw new Error('Unexpected Zernio destination.');
            const status = ['published', 'failed', 'cancelled'].includes(target.status) ? target.status : post.status;
            if (!['draft', 'scheduled', 'publishing', 'published', 'failed', 'cancelled'].includes(status)) return;
            const date = target.scheduledFor || post.scheduledFor;
            const observed = {
              status, scheduleDate: Number.isFinite(Date.parse(date)) ? new Date(date).toISOString() : row.scheduleDate,
              error: String(target.errorMessage || '').replaceAll(auth.key, '[redacted]').slice(0, 240)
            };
            checkedPosts.set(row.postId, observed);
            Object.assign(row, observed);
          } catch {
            warning = 'Some posts could not be checked in Zernio. Their last known status is shown.';
          }
        }));
      }

      // Direct Browser / Direct API scheduled posts: confirm past-due YouTube Shorts via public oEmbed and settle
      // past-due Facebook Reels accepted natively by Meta Business Suite / Graph API so they do not stick on Awaiting confirmation.
      const nowMs = Date.now();
      const dueDirect = [...rows.values()].filter(row =>
        row.postId && !sending.has(row.id) &&
        (row.service === DIRECT_BROWSER || row.service === DIRECT_API) &&
        row.status === 'scheduled' &&
        Number.isFinite(Date.parse(row.scheduleDate)) &&
        Date.parse(row.scheduleDate) <= nowMs
      ).slice(0, 20);
      for (let index = 0; index < dueDirect.length; index += 4) {
        await Promise.all(dueDirect.slice(index, index + 4).map(async row => {
          let isLive = false;
          if (row.platform === 'youtube' && /^[A-Za-z0-9_-]{11}$/.test(row.postId)) {
            try {
              const url = `https://www.youtube.com/oembed?url=${encodeURIComponent('https://www.youtube.com/watch?v=' + row.postId)}&format=json`;
              const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
              if (res.ok) isLive = true;
            } catch { /* keep current status when offline */ }
          } else if (row.platform === 'facebook' && Date.parse(row.scheduleDate) + 10 * 60_000 <= nowMs) {
            isLive = true;
          }
          if (!isLive) return;
          const observed = { status: 'published', scheduleDate: row.scheduleDate, error: '' };
          checkedPosts.set(row.postId, observed);
          Object.assign(row, observed);
          const loc = receiptLocations.get(row.id);
          if (loc?.receipt) {
            await saveReceipt(loc.file, loc.destination, { ...loc.receipt, status: 'published' }, loc.attempt).catch(() => {});
          }
        }));
      }
    }
    for (const [id, job] of sending) rows.set(id, { ...rows.get(id), ...job });
    return { jobs: [...rows.values()], warning };
  }

  async function encryptKey(key) {
    if (!await safeStorage.isAsyncEncryptionAvailable() || safeStorage.getSelectedStorageBackend?.() === 'basic_text') {
      throw new Error('OS credential encryption is unavailable.');
    }
    return (await safeStorage.encryptStringAsync(key)).toString('base64');
  }

  async function credentials(profile) {
    if (profile.service !== SERVICE) throw new Error(LEGACY_MESSAGE);
    try {
      const { result } = await safeStorage.decryptStringAsync(Buffer.from(profile.cipher, 'base64'));
      if (!result) throw new Error('Empty credential.');
      return { key: result, zernioProfileId: profile.zernioProfile?.id || '' };
    } catch {
      throw new Error('Could not read this profile’s saved API key. Update its key in Publishing.');
    }
  }

  async function directApiCredentials(profile) {
    if (profile.service !== DIRECT_API || !profile.cipher) {
      throw new Error('This profile is missing Direct API credentials. Update its connection in Publishing.');
    }
    try {
      const { result } = await safeStorage.decryptStringAsync(Buffer.from(profile.cipher, 'base64'));
      const parsed = JSON.parse(result);
      if (!parsed || typeof parsed !== 'object') throw new Error('Invalid credential payload.');
      return parsed;
    } catch {
      throw new Error('Could not read this profile’s Direct API credentials. Update its connection in Publishing.');
    }
  }

  // Profiles saved by the Ayrshare version stay listed (Autopilot and the clip sheet refer to their ids)
  // but cannot publish until they get a Zernio key.
  const loadProfiles = async () => {
    const registry = (await readJson(profilesFile)) || { activeId: null, profiles: [] };
    for (const profile of registry.profiles) {
      if (profile.service === DIRECT_BROWSER && profile.chromeProfileDir) {
        directBrowser.rememberChromeProfileDir?.(profile.browser, profile.chromeProfileDir);
      }
    }
    return registry;
  };

  function withProfiles(operation) {
    const result = operations.then(async () => operation(await loadProfiles()));
    operations = result.then(() => {}, () => {});
    return result;
  }

  function summary({ activeId, profiles }) {
    return {
      activeId,
      profiles: profiles.map(profile => {
        const service = ACTIVE_SERVICES.has(profile.service) ? profile.service : 'ayrshare';
        const ready = service !== 'ayrshare';
        return {
          id: profile.id, name: profile.name, service, needsKey: !ready,
          zernioProfile: service === SERVICE ? profile.zernioProfile || null : null,
          ...(service === DIRECT_API && {
            directApi: {
              hasYoutube: Boolean(profile.accounts?.youtube),
              hasFacebook: Boolean(profile.accounts?.facebook),
              youtubeClientId: profile.youtubeClientId || '',
              facebookPageId: profile.facebookPageId || ''
            }
          }),
          ...(service === DIRECT_BROWSER && {
            directBrowser: {
              browser: profile.browser || '',
              enableYoutube: profile.enableYoutube !== false,
              enableFacebook: Boolean(profile.enableFacebook),
              youtubeChannelId: profile.youtubeChannelId || '',
              facebookPageId: profile.facebookPageId || '',
              chromeProfileDir: profile.chromeProfileDir || ''
            }
          }),
          platforms: ready ? profile.platforms || [] : [], destinations: ready ? profile.destinations || {} : {},
          accounts: ready ? profile.accounts || {} : {},
          lastVerified: ready ? profile.lastVerified || null : null, connectionId: profile.connectionId
        };
      })
    };
  }

  function findProfile(registry, id) {
    const profile = registry.profiles.find(item => item.id === id);
    if (!profile) throw new Error('That publishing profile is no longer saved.');
    return profile;
  }

  function profileName(registry, input, id) {
    const name = typeof input === 'string' ? input.trim() : '';
    if (!name || name.length > 60) throw new Error('Enter a profile name of 1 to 60 characters.');
    if (registry.profiles.some(item => item.id !== id && item.name.toLowerCase() === name.toLowerCase())) {
      throw new Error('A profile already uses this name.');
    }
    return name;
  }

  function checkedKey(input) {
    const key = typeof input === 'string' ? input.trim() : '';
    if (!/^[!-~]{20,512}$/.test(key)) throw new Error('Enter a valid Zernio API key. It starts with sk_.');
    return key;
  }

  function checkedProfileId(input) {
    const id = typeof input === 'string' ? input.trim() : '';
    if (id && !OBJECT_ID.test(id)) throw new Error('Choose a Zernio profile from the list.');
    return id;
  }

  async function listZernioProfiles(key) {
    const { data } = await call(key, '/profiles');
    if (!Array.isArray(data.profiles)) throw new Error('Zernio did not return a list of profiles.');
    return data.profiles
      .filter(item => typeof item?._id === 'string' && OBJECT_ID.test(item._id))
      .map(item => ({ id: item._id, name: String(item.name || 'Untitled profile').slice(0, 80), isDefault: Boolean(item.isDefault) }));
  }

  async function verify(key, zernioProfileId, previous = {}) {
    let zernioProfile = null;
    if (zernioProfileId) {
      const match = (await listZernioProfiles(key)).find(item => item.id === zernioProfileId);
      if (!match) throw new Error('That Zernio profile no longer exists. Choose another one.');
      zernioProfile = { id: match.id, name: match.name };
    }
    const query = new URLSearchParams({ status: 'connected' });
    if (zernioProfileId) query.set('profileId', zernioProfileId);
    const { data } = await call(key, '/accounts?' + query);
    if (!Array.isArray(data.accounts)) throw new Error('Zernio did not return a list of connected accounts.');
    const accountPins = { ...previous };
    const accounts = {};
    const destinations = {};
    for (const platform of SUPPORTED) {
      const connected = data.accounts.filter(account => account?.platform === platform && typeof account._id === 'string' &&
        account._id && account.isActive !== false && account.enabled !== false);
      if (!accountPins[platform] && connected.length > 1) {
        throw new Error(`More than one ${platform === 'youtube' ? 'YouTube' : platform} account is connected. Choose its Zernio profile in Publishing.`);
      }
      const account = accountPins[platform] ? connected.find(item => item._id === accountPins[platform]) : connected[0];
      if (!account) continue;
      accounts[platform] = account._id.slice(0, 64);
      accountPins[platform] = accounts[platform];
      const label = [account.username, account.displayName].find(value => typeof value === 'string' && value.trim());
      if (label) destinations[platform] = label.trim().slice(0, 120);
    }
    return {
      service: SERVICE, zernioProfile, accounts, accountPins, platforms: SUPPORTED.filter(platform => accounts[platform]),
      destinations, lastVerified: new Date().toISOString(), connectionId: randomUUID()
    };
  }

  async function connect(profile, key, zernioProfileId) {
    const sameProfile = profile.service === SERVICE && (profile.zernioProfile?.id || '') === zernioProfileId;
    const connection = await verify(key, zernioProfileId, sameProfile ? profile.accountPins || profile.accounts : undefined);
    const cipher = await encryptKey(key);
    delete profile.profileCipher;
    delete profile.youtubeClientId;
    delete profile.youtubeChannelId;
    delete profile.facebookPageId;
    delete profile.browser;
    delete profile.enableYoutube;
    delete profile.enableFacebook;
    Object.assign(profile, connection, { cipher });
  }

  function redactText(text, secrets = []) {
    let out = String(text || '');
    for (const secret of secrets) {
      if (typeof secret === 'string' && secret.length >= 6) out = out.replaceAll(secret, '[redacted]');
    }
    return out;
  }

  async function connectDirectApi(profile, input = {}, previousCreds = null) {
    const ytIn = input?.youtube && typeof input.youtube === 'object' ? input.youtube : {};
    const fbIn = input?.facebook && typeof input.facebook === 'object' ? input.facebook : {};
    const ytEnabled = ytIn.enabled !== undefined
      ? Boolean(ytIn.enabled)
      : Boolean(ytIn.clientId || ytIn.clientSecret || ytIn.refreshToken);
    const fbEnabled = fbIn.enabled !== undefined
      ? Boolean(fbIn.enabled)
      : Boolean(fbIn.pageId || fbIn.accessToken);
    if (!ytEnabled && !fbEnabled) {
      throw new Error('Enable at least one platform (YouTube Data API or Facebook Page Reels API).');
    }

    const creds = {};
    const accounts = {};
    const destinations = {};
    const platforms = [];
    let youtubeClientId = '';
    let youtubeChannelId = '';
    let facebookPageId = '';

    if (ytEnabled) {
      const clientId = String(ytIn.clientId ?? previousCreds?.youtube?.clientId ?? '').trim();
      const clientSecret = String(ytIn.clientSecret || previousCreds?.youtube?.clientSecret || '').trim();
      const refreshToken = String(ytIn.refreshToken || previousCreds?.youtube?.refreshToken || '').trim();
      if (!clientId || !clientSecret || !refreshToken) {
        throw new Error('Enter your YouTube OAuth Client ID, Client Secret, and sign in with Google first.');
      }
      const ytCreds = { clientId, clientSecret, refreshToken };
      const channel = await directApi.verifyYoutube(ytCreds);
      creds.youtube = ytCreds;
      accounts.youtube = 'yt-api:' + channel.id;
      destinations.youtube = channel.title.slice(0, 120);
      platforms.push('youtube');
      youtubeClientId = clientId;
      youtubeChannelId = channel.id;
    }

    if (fbEnabled) {
      const pageId = String(fbIn.pageId ?? previousCreds?.facebook?.pageId ?? '').trim();
      const accessToken = String(fbIn.accessToken || previousCreds?.facebook?.accessToken || '').trim();
      if (!pageId || !accessToken) {
        throw new Error('Enter both your Facebook Page ID and Page Access Token.');
      }
      const fbCreds = { pageId, accessToken };
      const page = await directApi.verifyFacebook(fbCreds);
      creds.facebook = fbCreds;
      accounts.facebook = 'fb-api:' + page.id;
      destinations.facebook = page.name.slice(0, 120);
      platforms.push('facebook');
      facebookPageId = page.id;
    }

    const cipher = await encryptKey(JSON.stringify(creds));
    delete profile.profileCipher;
    delete profile.zernioProfile;
    delete profile.accountPins;
    delete profile.browser;
    delete profile.enableYoutube;
    delete profile.enableFacebook;
    Object.assign(profile, {
      service: DIRECT_API,
      cipher,
      youtubeClientId,
      youtubeChannelId,
      facebookPageId,
      accounts,
      platforms,
      destinations,
      lastVerified: new Date().toISOString(),
      connectionId: randomUUID()
    });
  }

  async function connectDirectBrowser(profile, input = {}) {
    const chromeProfileDir = String(input?.chromeProfileDir || '').trim() ||
      directBrowser.findChromeProfileDir?.(input?.browser) || '';
    directBrowser.rememberChromeProfileDir?.(input?.browser, chromeProfileDir);
    const verified = await directBrowser.verifyBrowser({
      browser: input?.browser,
      enableYoutube: input?.enableYoutube !== false,
      enableFacebook: Boolean(input?.enableFacebook),
      youtubeChannelId: String(input?.youtubeChannelId || '').trim(),
      facebookPageId: String(input?.facebookPageId || '').trim()
    });
    delete profile.cipher;
    delete profile.profileCipher;
    delete profile.zernioProfile;
    delete profile.accountPins;
    delete profile.youtubeClientId;
    Object.assign(profile, {
      service: DIRECT_BROWSER,
      ...verified,
      chromeProfileDir,
      lastVerified: new Date().toISOString(),
      connectionId: randomUUID()
    });
  }

  async function saveProfiles(registry) {
    await saveJson(profilesFile, registry);
    return summary(registry);
  }

  const addProfile = (input, inputKey, inputZernioProfileId = '') => withProfiles(async registry => {
    const profile = { id: randomUUID(), name: profileName(registry, input) };
    await connect(profile, checkedKey(inputKey), checkedProfileId(inputZernioProfileId));
    registry.profiles.push(profile);
    registry.activeId = profile.id;
    return saveProfiles(registry);
  });

  const addDirectApiProfile = (inputName, config) => withProfiles(async registry => {
    const profile = { id: randomUUID(), name: profileName(registry, inputName) };
    await connectDirectApi(profile, config, null);
    registry.profiles.push(profile);
    registry.activeId = profile.id;
    return saveProfiles(registry);
  });

  const updateDirectApiProfile = (id, config) => withProfiles(async registry => {
    const profile = findProfile(registry, id);
    const previousCreds = profile.service === DIRECT_API ? await directApiCredentials(profile).catch(() => null) : null;
    await connectDirectApi(profile, config, previousCreds);
    return saveProfiles(registry);
  });

  const addDirectBrowserProfile = (inputName, config) => withProfiles(async registry => {
    const profile = { id: randomUUID(), name: profileName(registry, inputName) };
    await connectDirectBrowser(profile, config);
    registry.profiles.push(profile);
    registry.activeId = profile.id;
    return saveProfiles(registry);
  });

  const updateDirectBrowserProfile = (id, config) => withProfiles(async registry => {
    const profile = findProfile(registry, id);
    await connectDirectBrowser(profile, config);
    return saveProfiles(registry);
  });

  const listBrowsers = () => directBrowser.listBrowsers();

  const startYoutubeOAuth = (clientId, clientSecret) =>
    directApi.startYoutubeOAuth({ clientId, clientSecret, openUrl: openExternal });

  const selectProfile = id => withProfiles(registry => {
    findProfile(registry, id);
    if (registry.activeId === id) return summary(registry);
    registry.activeId = id;
    return saveProfiles(registry);
  });

  const renameProfile = (id, input) => withProfiles(registry => {
    findProfile(registry, id).name = profileName(registry, input, id);
    return saveProfiles(registry);
  });

  const removeProfile = id => withProfiles(registry => {
    findProfile(registry, id);
    registry.profiles = registry.profiles.filter(item => item.id !== id);
    if (registry.activeId === id) registry.activeId = registry.profiles[0]?.id ?? null;
    return saveProfiles(registry);
  });

  const verifyProfile = id => withProfiles(async registry => {
    const profile = findProfile(registry, id);
    if (profile.service === DIRECT_API) {
      const creds = await directApiCredentials(profile);
      await connectDirectApi(profile, {
        youtube: creds.youtube ? { enabled: true, ...creds.youtube } : { enabled: false },
        facebook: creds.facebook ? { enabled: true, ...creds.facebook } : { enabled: false }
      }, creds);
      return saveProfiles(registry);
    }
    if (profile.service === DIRECT_BROWSER) {
      await connectDirectBrowser(profile, {
        browser: profile.browser,
        enableYoutube: profile.enableYoutube !== false,
        enableFacebook: Boolean(profile.enableFacebook),
        youtubeChannelId: profile.youtubeChannelId || '',
        facebookPageId: profile.facebookPageId || '',
        chromeProfileDir: profile.chromeProfileDir || ''
      });
      return saveProfiles(registry);
    }
    const { key, zernioProfileId } = await credentials(profile);
    Object.assign(profile, await verify(key, zernioProfileId, profile.accountPins || profile.accounts));
    return saveProfiles(registry);
  });

  // Also how a profile from the Ayrshare version becomes a Zernio profile, keeping its id and name.
  const updateProfileKeys = (id, inputKey, inputZernioProfileId = '') => withProfiles(async registry => {
    const profile = findProfile(registry, id);
    const key = checkedKey(inputKey);
    const profileId = checkedProfileId(inputZernioProfileId);
    const old = profile.service === SERVICE ? await credentials(profile).catch(() => null) : null;
    if (old && (old.key !== key || old.zernioProfileId !== profileId)) await migrateReceipts(profile, old);
    await connect(profile, key, profileId);
    return saveProfiles(registry);
  });

  const zernioProfiles = inputKey => listZernioProfiles(checkedKey(inputKey));

  async function migrateReceipts(profile, { key, zernioProfileId }) {
    if (!listClips) return;
    const files = await fs.readdir(receiptDir).catch(error => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
    const legacy = new Set(files.filter(name => /^[a-f0-9]{64}\.json$/.test(name)));
    if (!legacy.size) return;
    for (const clip of await listClips()) {
      const version = clipVersion(clip);
      const previous = legacyReceipt(version, key, zernioProfileId);
      if (legacy.has(path.basename(previous))) {
        await loadReceipts(receiptFile(version), previous, profile.accountPins || profile.accounts || {}, digest([key]));
      }
    }
  }

  async function youtubeLearning(profileId, expectedAccountId, clips) {
    const ctx = await withProfiles(async registry => {
      const profile = findProfile(registry, profileId);
      const accountId = profile.accounts?.youtube;
      if (!accountId || accountId !== expectedAccountId) {
        throw new Error('Review the YouTube publishing destination and save this Autopilot before syncing.');
      }
      if (profile.service === DIRECT_API) {
        const creds = await directApiCredentials(profile);
        if (!creds.youtube) throw new Error('YouTube Direct API is not connected on this profile.');
        return { service: DIRECT_API, ytCreds: creds.youtube, accountId };
      }
      if (profile.service === DIRECT_BROWSER) {
        return { service: DIRECT_BROWSER, accountId, browser: profile.browser };
      }
      return { service: SERVICE, ...await credentials(profile), accountId };
    });

    if (ctx.service === DIRECT_API || ctx.service === DIRECT_BROWSER) {
      const posts = [];
      const receiptMetaByPostId = new Map();
      const destination = receiptKey('youtube', ctx.accountId);
      for (const clip of clips) {
        const version = clipVersion(clip, ctx.service);
        const fileName = receiptFile(version);
        const current = await readJson(fileName);
        const receipt = current && Object.hasOwn(current, destination) ? current[destination] : null;
        if (typeof receipt?.id !== 'string' || !receipt.id) continue;
        receiptMetaByPostId.set(receipt.id, { fileName, destination, receipt, attempt: current?.jobs?.[destination] || null });
        posts.push({
          postId: receipt.id, clipId: clip.id, title: clip.title, sourceKey: clip.source?.key || '',
          startSec: clip.startSec, endSec: clip.endSec, durationSec: clip.durationSec,
          hookText: clip.hookText, hookShown: clip.hookShown, subtitleStyle: clip.subtitleStyle, layout: clip.layout,
          createdAt: clip.createdAt ? new Date(clip.createdAt).toISOString() : null, scheduledAt: receipt.scheduleDate
        });
      }
      if (ctx.service === DIRECT_API) {
        return {
          posts,
          async checkAccess() { await directApi.verifyYoutube(ctx.ytCreds); },
          async readPerformance(id) {
            const result = await directApi.readYoutubeVideoPerformance(ctx.ytCreds, id);
            const loc = receiptMetaByPostId.get(id);
            if (result?.status === 'published' && loc?.receipt?.pendingFirstComment &&
                !loc.receipt.firstCommentPostedAt && (loc.receipt.firstCommentAttempts || 0) < 2 &&
                typeof directApi.postYoutubeFirstComment === 'function') {
              const attempts = (loc.receipt.firstCommentAttempts || 0) + 1;
              try {
                await directApi.postYoutubeFirstComment(ctx.ytCreds, { videoId: id, firstComment: loc.receipt.pendingFirstComment });
                const updated = { ...loc.receipt, firstCommentPostedAt: new Date().toISOString(), firstCommentAttempts: attempts, firstCommentError: '' };
                delete updated.pendingFirstComment;
                loc.receipt = updated;
                await saveReceipt(loc.fileName, loc.destination, updated, loc.attempt).catch(() => {});
              } catch (err) {
                const updated = { ...loc.receipt, firstCommentAttempts: attempts, firstCommentError: String(err?.message || err).slice(0, 200) };
                loc.receipt = updated;
                await saveReceipt(loc.fileName, loc.destination, updated, loc.attempt).catch(() => {});
              }
            }
            return result;
          },
          readRetention: videoId => directApi.readYoutubeRetention(ctx.ytCreds, videoId)
        };
      }
      return {
        posts,
        async checkAccess() {},
        async readPerformance(id) {
          const result = await directBrowser.readPublicYoutubePerformance(engineDir, id);
          const loc = receiptMetaByPostId.get(id);
          if (result?.status === 'published' && ctx.browser && loc?.receipt?.pendingFirstComment &&
              !loc.receipt.firstCommentPostedAt && (loc.receipt.firstCommentAttempts || 0) < 2 &&
              typeof directBrowser.postYoutubeFirstCommentViaBrowser === 'function') {
            const attempts = (loc.receipt.firstCommentAttempts || 0) + 1;
            try {
              await directBrowser.postYoutubeFirstCommentViaBrowser({
                browser: ctx.browser, videoId: id, firstComment: loc.receipt.pendingFirstComment
              });
              const updated = { ...loc.receipt, firstCommentPostedAt: new Date().toISOString(), firstCommentAttempts: attempts, firstCommentError: '' };
              delete updated.pendingFirstComment;
              loc.receipt = updated;
              await saveReceipt(loc.fileName, loc.destination, updated, loc.attempt).catch(() => {});
            } catch (err) {
              const updated = { ...loc.receipt, firstCommentAttempts: attempts, firstCommentError: String(err?.message || err).slice(0, 200) };
              loc.receipt = updated;
              await saveReceipt(loc.fileName, loc.destination, updated, loc.attempt).catch(() => {});
            }
          }
          return result;
        },
        readRetention: async () => null
      };
    }

    const { key, zernioProfileId, accountId } = ctx;
    const posts = [];
    for (const clip of clips) {
      const version = clipVersion(clip);
      const current = await readJson(receiptFile(version));
      const destination = receiptKey('youtube', accountId);
      const receipt = current && Object.hasOwn(current, destination) ? current[destination]
        : (await readJson(legacyReceipt(version, key, zernioProfileId)))?.youtube;
      const knownAccount = receipt?.accountId || receipt?.body?.platforms?.[0]?.accountId;
      if (typeof receipt?.id !== 'string' || !receipt.id || (knownAccount && knownAccount !== accountId)) continue;
      posts.push({
        postId: receipt.id, clipId: clip.id, title: clip.title, sourceKey: clip.source?.key || '',
        startSec: clip.startSec, endSec: clip.endSec, durationSec: clip.durationSec,
        hookText: clip.hookText, hookShown: clip.hookShown, subtitleStyle: clip.subtitleStyle, layout: clip.layout,
        createdAt: clip.createdAt ? new Date(clip.createdAt).toISOString() : null, scheduledAt: receipt.scheduleDate
      });
    }
    return {
      posts,
      async checkAccess() {
        const { status, data } = await readYoutubeAnalytics(key, accountId, { limit: '1' });
        if (status !== 202 && !Array.isArray(data.posts)) throw new Error('Zernio returned an unexpected analytics response.');
      },
      readPerformance: id => youtubePerformance(key, accountId, id),
      async readRetention(videoId) {
        if (!/^[\w-]{11}$/.test(videoId)) throw new Error('Could not identify the published YouTube Short.');
        const query = new URLSearchParams({ accountId, videoId });
        let response;
        try {
          response = await call(key, '/analytics/youtube/video-retention?' + query, { timeout: ANALYTICS_MS });
        } catch (error) {
          if (error.code === 'youtubeanalyticsscope_missing' || error.status === 412) {
            throw new Error('Reconnect YouTube in Zernio with Analytics access to measure audience retention.');
          }
          throw error;
        }
        const { data, status } = response;
        if (status === 202) return null;
        if (data.accountId !== accountId || data.videoId !== videoId || !Array.isArray(data.retentionCurve)) {
          throw new Error('Could not verify the YouTube audience retention data for this Short.');
        }
        return { durationSec: data.durationSeconds, points: data.retentionCurve };
      }
    };
  }

  /**
   * The channel's own YouTube posts from the last 90 days, including ones published outside Zernio, as
   * { publishedAt, views, durationSec }. Autopilot learns posting times from them. Read-only.
   */
  async function youtubeHistory(profileId, expectedAccountId) {
    const ctx = await withProfiles(async registry => {
      const profile = findProfile(registry, profileId);
      const accountId = profile.accounts?.youtube;
      if (!accountId || accountId !== expectedAccountId) {
        throw new Error('Review the YouTube publishing destination and save this Autopilot again.');
      }
      if (profile.service === DIRECT_API) {
        const creds = await directApiCredentials(profile);
        if (!creds.youtube) throw new Error('YouTube Direct API is not connected on this profile.');
        return { service: DIRECT_API, ytCreds: creds.youtube };
      }
      if (profile.service === DIRECT_BROWSER) {
        const channelId = profile.youtubeChannelId || accountId.replace(/^browser:/, '');
        return { service: DIRECT_BROWSER, channelId };
      }
      return { service: SERVICE, ...await credentials(profile), accountId };
    });
    if (ctx.service === DIRECT_API) return directApi.readYoutubeHistory(ctx.ytCreds);
    if (ctx.service === DIRECT_BROWSER) return directBrowser.readPublicYoutubeHistory(engineDir, ctx.channelId);

    const { key, accountId } = ctx;
    const fromDate = new Date(Date.now() - HISTORY_DAYS * 86_400_000).toISOString().slice(0, 10);
    const posts = [];
    for (let page = 1; page <= HISTORY_PAGES; page++) {
      const { status, data } = await readYoutubeAnalytics(key, accountId,
        { source: 'all', fromDate, view: 'summary', sortBy: 'date', limit: String(HISTORY_PAGE), page: String(page) });
      if (status === 202) {
        if (page === 1) throw new Error('Zernio is still syncing your YouTube history.');
        break; // Partial pages arrived; use what is ready.
      }
      if (!Array.isArray(data.posts)) throw new Error('Zernio returned an unexpected analytics response.');
      for (const item of data.posts) {
        const post = historyPost(item, accountId);
        if (post) posts.push(post);
      }
      if (data.posts.length < HISTORY_PAGE) break;
    }
    return posts;
  }

  function historyPost(item, accountId) {
    if (!item || typeof item !== 'object' || (item.status && item.status !== 'published')) return null;
    const youtube = Array.isArray(item.platformAnalytics)
      ? item.platformAnalytics.find(entry => entry?.platform === 'youtube') : null;
    if (youtube && (youtube.accountId !== accountId || (youtube.status && youtube.status !== 'published'))) return null;
    const metrics = youtube?.analytics || item.analytics;
    const publishedAt = youtube?.publishedAt || item.publishedAt;
    const views = metrics?.views;
    if (!Number.isSafeInteger(views) || views < 0 || !Number.isFinite(Date.parse(publishedAt))) return null;
    const duration = metrics?.videoDurationSeconds;
    return { publishedAt: new Date(publishedAt).toISOString(), views,
      durationSec: Number.isFinite(duration) && duration > 0 ? duration : null };
  }

  async function readYoutubeAnalytics(key, accountId, filter) {
    const query = new URLSearchParams({ ...filter, accountId, platform: 'youtube' });
    try {
      return await call(key, '/analytics?' + query, { timeout: ANALYTICS_MS });
    } catch (error) {
      if (error.code === 'analytics_addon_required' || error.status === 402) {
        throw new Error('Enable Analytics for this account in Zernio, then sync again.');
      }
      throw error;
    }
  }

  async function youtubePerformance(key, accountId, postId) {
    let response;
    try {
      response = await readYoutubeAnalytics(key, accountId, { postId });
    } catch (error) {
      if (error.status === 424) return { status: 'failed' };
      if (error.status === 404) return { status: 'pending' };
      throw error;
    }
    const { data, status } = response;
    if (status === 202) return { status: 'pending' };
    if (['failed', 'cancelled'].includes(data.status)) return { status: 'failed' };
    const youtube = Array.isArray(data.platformAnalytics) && data.platformAnalytics.find(item =>
      item?.platform === 'youtube' && item.accountId === accountId);
    if (!youtube || youtube.status !== 'published') {
      throw new Error('Could not verify the YouTube account for this Zernio post.');
    }
    const videoId = /^[\w-]{11}$/.test(youtube.platformPostId || '') ? youtube.platformPostId
      : youtubeIdFromUrl(youtube.platformPostUrl);
    const publishedAt = youtube.publishedAt || data.publishedAt;
    const metrics = youtube.analytics;
    const syncStatus = youtube.syncStatus || data.syncStatus;
    const synced = !syncStatus || syncStatus === 'synced';
    const validCount = value => Number.isSafeInteger(value) && value >= 0;
    if (!videoId || !Number.isFinite(Date.parse(publishedAt)) || !synced || !validCount(metrics?.views) ||
        !Number.isFinite(Date.parse(metrics?.lastUpdated))) return { status: 'pending', videoId, publishedAt };
    return {
      status: 'published', videoId, publishedAt, measuredAt: metrics.lastUpdated,
      metrics: { views: metrics.views, likes: validCount(metrics.likes) ? metrics.likes : null,
        comments: validCount(metrics.comments) ? metrics.comments : null }
    };
  }

  function readPost(post, { platform, accountId }, { existing = false, waiting = false, scheduleDate = null } = {}) {
    const target = post?.platforms?.find(item => {
      const account = typeof item?.accountId === 'object' ? item.accountId?._id : item?.accountId;
      return item?.platform === platform && (account === accountId || (!existing && !account));
    });
    if (typeof post?._id !== 'string' || ((existing || post.platforms?.length) && !target)) {
      throw new Error('Could not confirm the existing Zernio post for this account. Check Zernio before retrying.');
    }
    if (post.status === 'failed' || post.status === 'cancelled' || ['failed', 'cancelled'].includes(target?.status)) {
      return { id: post._id, status: 'failed', message: target?.errorMessage || 'The platform did not accept this post.' };
    }
    const blocked = waiting || (platform === 'twitter' && target?.status === 'pending' &&
      /balance|funds|insufficient_balance/i.test(`${target.errorMessage || ''} ${target.errorCategory || ''}`));
    const status = blocked ? 'waiting' : target?.status === 'published' ? 'published' : post.status;
    if (!ACCEPTED.has(status) && status !== 'waiting') throw new Error('Zernio has not confirmed the post status. Check Zernio before retrying.');
    const date = target?.scheduledFor || post.scheduledFor || scheduleDate;
    return { id: post._id, status, scheduleDate: Number.isFinite(Date.parse(date)) ? new Date(date).toISOString() : null };
  }

  async function getPost(key, postId, destination) {
    const { data } = await call(key, '/posts/' + encodeURIComponent(postId));
    return readPost(data.post, destination, { existing: true });
  }

  async function sendPost(key, receipt, destination, credential) {
    const { body, token, scheduleDate, createdAt } = receipt;
    const changedKey = receipt.credential !== credential;
    if (changedKey || Date.now() - createdAt >= IDEMPOTENCY_MS) {
      const query = new URLSearchParams({ externalId: body.externalId });
      const { data } = await call(key, '/posts?' + query);
      if (data.posts?.length === 1) return readPost(data.posts[0], destination, { existing: true });
      const reason = changedKey ? 'after the API key changed' : 'after the retry window ended';
      throw new Error(`Could not safely confirm the previous submission ${reason}. Check Zernio before trying to post again.`);
    }
    let response;
    try {
      response = await call(key, '/posts', {
        method: 'POST', body, headers: { 'Idempotency-Key': token }, timeout: scheduleDate ? REQUEST_MS : PUBLISH_NOW_MS
      });
    } catch (error) {
      const existingId = error.data?.existingPostId || error.data?.details?.existingPostId;
      if (error.code === 'duplicate_content' && typeof existingId === 'string') {
        return getPost(key, existingId, destination);
      }
      if (error.code === 'idempotency_conflict') error.message = 'Zernio is still processing this post. Try again in a minute.';
      throw error;
    }
    return readPost(response.data.post, destination, { waiting: response.status === 202, scheduleDate });
  }

  // `automated` posts come from Autopilot in the main process. They name their profile explicitly, so they
  // skip the check that the clip sheet's confirmed profile is still the one selected in the sidebar.
  async function publishClip(id, requested, details, profileId, connectionId, { scheduleDate = null, automated = false, allowCompleted = false } = {}) {
    if (scheduleDate !== null && (typeof scheduleDate !== 'string' || !(Date.parse(scheduleDate) > Date.now() + 5 * 60_000))) {
      throw new Error('Choose a posting time at least five minutes from now.');
    }
    const resolved = await withProfiles(async registry => {
      const profile = findProfile(registry, profileId);
      if (!automated && (profile.id !== registry.activeId || profile.connectionId !== connectionId)) {
        throw new Error('Your publishing profile changed. Review the destinations and confirm again.');
      }
      if (automated && connectionId && profile.connectionId !== connectionId) {
        throw new Error('The publishing profile changed during this run. Review the destinations before starting Autopilot again.');
      }
      const common = {
        service: profile.service,
        platforms: profile.platforms || [],
        accounts: profile.accounts || {},
        accountPins: profile.accountPins || profile.accounts || {},
        labels: profile.destinations || {}
      };
      if (profile.service === DIRECT_API) {
        return { ...common, apiCreds: await directApiCredentials(profile) };
      }
      if (profile.service === DIRECT_BROWSER) {
        return {
          ...common,
          browserConfig: {
            browser: profile.browser || '',
            youtubeChannelId: profile.youtubeChannelId || '',
            facebookPageId: profile.facebookPageId || ''
          }
        };
      }
      return { ...common, ...await credentials(profile) };
    });
    const { service, platforms, accounts, accountPins, labels } = resolved;
    if (!Array.isArray(requested) || !requested.length || requested.some(p => !platforms.includes(p) || !accounts[p])) {
      throw new Error('Select a connected platform.');
    }
    const destinations = [...new Set(requested)];
    const title = String(details?.title || '').trim();
    if (!title) throw new Error('Enter a clip title before publishing.');
    let clipStatus = 'ready';
    let file;
    try {
      file = await resolveVideo(id, 'ready');
    } catch (error) {
      if (!allowCompleted) throw error;
      file = await resolveVideo(id, 'completed');
      clipStatus = 'completed';
    }
    const { size, mtimeMs } = await fs.stat(file);
    const durationSec = await clipDuration(file, id);

    if (service === DIRECT_API || service === DIRECT_BROWSER) {
      const version = [engineDir, id, size, mtimeMs, service];
      const fileName = receiptFile(version);
      const saved = await withReceipts(async () => (await readJson(fileName)) || {});
      const receipts = Object.fromEntries(destinations.map(platform => [platform, saved[receiptKey(platform, accounts[platform])]]));
      const scheduledBookings = () => destinations.flatMap(platform => {
        const date = receipts[platform]?.scheduleDate;
        return date ? [{ accountId: accounts[platform], date }] : [];
      });
      const scheduleInfo = () => {
        const bookings = scheduledBookings();
        return { bookings, scheduledDates: [...new Set(bookings.map(item => item.date))] };
      };
      const secrets = service === DIRECT_API ? [
        resolved.apiCreds?.youtube?.clientSecret,
        resolved.apiCreds?.youtube?.refreshToken,
        resolved.apiCreds?.facebook?.accessToken
      ].filter(Boolean) : [];
      let lockedPrivateNotice = false;

      for (const platform of destinations) {
        const accountId = accounts[platform];
        const keyForAccount = receiptKey(platform, accountId);
        const idForJob = jobKey(id, keyForAccount);
        const activity = { title, destination: labels[platform] || '', scheduleDate, updatedAt: Date.now() };
        const store = async (receipt, error = '') => {
          receipts[platform] = receipt;
          await saveReceipt(fileName, keyForAccount, receipt, { ...activity, error });
        };
        if (receipts[platform]?.accepted) continue;
        sending.set(idForJob, { id: idForJob, clipId: id, platform, accountId, service, status: 'sending', ...activity, error: '' });
        notifyJobs();
        try {
          let post;
          if (platform === 'youtube') {
            const yt = youtubePayload(details, durationSec);
            if (service === DIRECT_API) {
              if (!resolved.apiCreds?.youtube) throw new Error('YouTube Direct API is not connected on this profile.');
              let thumbnailFile = '';
              if (details?.layout === 'long') {
                const candidate = path.join(path.dirname(file), `${id}_thumb.png`);
                try { if ((await fs.stat(candidate)).isFile()) thumbnailFile = candidate; } catch {}
              }
              post = await directApi.publishYoutube(resolved.apiCreds.youtube, { file, ...yt, scheduleDate, ...(thumbnailFile && { thumbnailFile }) });
            } else {
              post = await directBrowser.publishYoutubeViaBrowser({
                browser: resolved.browserConfig.browser,
                youtubeChannelId: resolved.browserConfig.youtubeChannelId,
                file, ...yt, scheduleDate
              });
            }
          } else if (platform === 'facebook') {
            const fbDesc = String(details?.description || '').trim();
            const fbPrompt = String(details?.firstComment || '').trim();
            const fbCreator = String(details?.creator || '').trim();
            if (service === DIRECT_API) {
              if (!resolved.apiCreds?.facebook) throw new Error('Facebook Page Reels API is not connected on this profile.');
              const caption = directBrowser.buildFacebookReelCaption({ title, description: fbDesc, firstComment: fbPrompt, creator: fbCreator });
              post = await directApi.publishFacebook(resolved.apiCreds.facebook, { file, title: '', description: caption, scheduleDate });
            } else {
              post = await directBrowser.publishFacebookViaBrowser({
                browser: resolved.browserConfig.browser,
                facebookPageId: resolved.browserConfig.facebookPageId,
                file, title, description: fbDesc, firstComment: fbPrompt, creator: fbCreator,
                tags: youtubeTags(details?.tags), scheduleDate
              });
            }
          } else {
            throw new Error(`Direct publishing does not support ${platform} yet.`);
          }
          if (post.lockedPrivate) lockedPrivateNotice = true;
          checkedPosts.delete(post.id);
          const pendingFirstComment = platform === 'youtube' && (service === DIRECT_BROWSER || service === DIRECT_API) && scheduleDate &&
            !post.commentPosted && String(details?.firstComment || '').trim()
            ? String(details.firstComment).trim().slice(0, 500)
            : '';
          await store({
            ...post, accountId, service, accepted: true, createdAt: Date.now(),
            ...(pendingFirstComment && { pendingFirstComment })
          });
        } catch (error) {
          const clean = redactText(error.message || 'Direct publish failed.', secrets).slice(0, 240);
          await store(receipts[platform] || null, clean).catch(() => {});
          const sent = destinations.filter(name => receipts[name]?.accepted);
          throw Object.assign(
            new Error(platform + ': ' + clean + (sent.length ? ' Already accepted: ' + sent.join(', ') + '.' : '')),
            scheduleInfo()
          );
        } finally {
          sending.delete(idForJob);
          notifyJobs();
        }
      }
      if (clipStatus === 'ready') {
        try { await moveClip(id, 'ready', 'completed'); }
        catch (error) { throw Object.assign(error, scheduleInfo()); }
      }
      const result = scheduleInfo();
      const via = service === DIRECT_API ? 'directly via API' : 'directly via browser';
      const verb = result.scheduledDates.some(date => Date.parse(date) > Date.now()) ? `Scheduled ${via} for ` : `Published ${via} to `;
      const extra = lockedPrivateNotice
        ? ' Note: YouTube kept the video Private until your Google API project passes YouTube’s free Compliance Audit.'
        : '';
      return { message: verb + destinations.join(', ') + '.' + extra, ...result };
    }

    const { key, zernioProfileId } = resolved;
    const version = [engineDir, id, size, mtimeMs, SERVICE];
    const fileName = receiptFile(version);
    const credential = digest([key]);
    const saved = await loadReceipts(fileName, legacyReceipt(version, key, zernioProfileId), accountPins, credential);
    const receipts = Object.fromEntries(destinations.map(platform => [platform, saved[receiptKey(platform, accounts[platform])]]));
    const scheduledBookings = () => destinations.flatMap(platform => {
      const date = receipts[platform]?.scheduleDate;
      return date ? [{ accountId: accounts[platform], date }] : [];
    });
    const scheduleInfo = () => {
      const bookings = scheduledBookings();
      return { bookings, scheduledDates: [...new Set(bookings.map(item => item.date))] };
    };
    let mediaUrl;
    for (const platform of destinations) {
      const accountId = accounts[platform];
      const destination = { platform, accountId };
      const keyForAccount = receiptKey(platform, accountId);
      const idForJob = jobKey(id, keyForAccount);
      const activity = { title, destination: labels[platform] || '', scheduleDate, updatedAt: Date.now() };
      const store = async (receipt, error = '') => {
        receipts[platform] = receipt;
        await saveReceipt(fileName, keyForAccount, receipt, { ...activity, error });
      };
      let receipt = receipts[platform];
      const scheduled = ['publishing', 'scheduled'].includes(receipt?.status);
      const check = receipt?.id && (!receipt.accepted || receipt.checkAccount || (scheduled && !(Date.parse(receipt.scheduleDate) > Date.now())));
      if (receipt?.accepted && !check) continue;
      sending.set(idForJob, { id: idForJob, clipId: id, platform, accountId, status: 'sending', ...activity, error: '' });
      notifyJobs();
      let newSubmission = false;
      try {
        if (receipt && !check && (!receipt.createdAt || !receipt.body?.externalId)) {
          throw new Error('An older submission could not be confirmed. Check this clip in Zernio before posting it again.');
        }
        if (!receipt) {
          mediaUrl ||= await upload(key, file);
          const body = postBody(platform, accountId, details, mediaUrl, scheduleDate, durationSec);
          const token = randomUUID();
          body.externalId = token;
          receipt = { token, body, credential, createdAt: Date.now(), scheduleDate };
          // A timeout is ambiguous. Resend the original payload and key if this destination is retried.
          await store(receipt);
          newSubmission = true;
        }
        const post = await (check ? getPost(key, receipt.id, destination) : sendPost(key, receipt, destination, credential));
        if (post.status === 'failed') throw Object.assign(new Error(post.message), { terminal: true });
        const requestedSchedule = receipt.body ? receipt.body.scheduledFor : receipt.scheduleDate;
        const processing = ['publishing', 'scheduled'].includes(post.status) &&
          (!requestedSchedule || !(Date.parse(post.scheduleDate) > Date.now()));
        if (post.status === 'waiting' || processing) {
          await store({ ...receipt, ...post, accepted: false });
          throw new Error(post.status === 'waiting'
            ? 'X is waiting for funds. Add funds in Zernio Billing, then retry to check the same post.'
            : 'Zernio is still processing this post. Retry to check its status.');
        }
        checkedPosts.delete(post.id);
        await store({ ...post, accepted: true });
      } catch (error) {
        // A read error or a rejection of a replay does not settle the original submission.
        const message = String(error.message || '').replaceAll(key, '[redacted]').slice(0, 240);
        if (error.terminal || (newSubmission && error.rejected)) await store(null, message);
        else await store(receipts[platform] || null, message).catch(() => {});
        const sent = destinations.filter(name => receipts[name]?.accepted);
        throw Object.assign(new Error(platform + ': ' + error.message + (sent.length ? ' Already accepted: ' + sent.join(', ') + '.' : '')),
          scheduleInfo());
      } finally {
        sending.delete(idForJob);
        notifyJobs();
      }
    }
    if (clipStatus === 'ready') {
      try { await moveClip(id, 'ready', 'completed'); }
      catch (error) { throw Object.assign(error, scheduleInfo()); }
    }
    const result = scheduleInfo();
    const pending = destinations.some(platform => ['publishing', 'scheduled'].includes(receipts[platform]?.status));
    const message = result.scheduledDates.some(date => Date.parse(date) > Date.now()) ? 'Scheduled with Zernio for '
      : pending ? 'Zernio is still processing ' : 'Posted through Zernio to ';
    return { message: message + destinations.join(', ') + '.', ...result };
  }

  async function reschedulePublishingJob({ clipId, platform, accountId, postId, scheduleDate = null, publishNow = false } = {}) {
    if (typeof clipId !== 'string' || !clipId.trim() || !SUPPORTED.includes(platform) ||
        typeof accountId !== 'string' || !accountId.trim() || typeof postId !== 'string' || !postId.trim()) {
      throw new Error('The reschedule request is incomplete.');
    }
    const immediate = publishNow === true;
    let requestedSchedule = null;
    if (!immediate) {
      const targetMs = typeof scheduleDate === 'string' ? Date.parse(scheduleDate) : NaN;
      if (!Number.isFinite(targetMs) || !(targetMs > Date.now() + 5 * 60_000)) {
        throw new Error('Choose a posting time at least five minutes from now.');
      }
      requestedSchedule = new Date(targetMs).toISOString().replace(/\.\d{3}Z$/, 'Z');
    }
    const targetCtx = await withProfiles(async registry => {
      const profile = registry.profiles.find(item => ACTIVE_SERVICES.has(item.service) && item.accounts?.[platform] === accountId) ||
        registry.profiles.find(item => item.service === SERVICE && item.accountPins?.[platform] === accountId);
      if (!profile) throw new Error('The publishing profile for this destination is no longer connected.');
      const base = { service: profile.service, label: profile.destinations?.[platform] || '' };
      if (profile.service === DIRECT_API) return { ...base, apiCreds: await directApiCredentials(profile) };
      if (profile.service === DIRECT_BROWSER) return { ...base, browser: profile.browser || '' };
      return {
        ...base,
        ...await credentials(profile),
        accountPins: profile.accountPins || profile.accounts || {}
      };
    });
    const clip = (await listClips()).find(item => item.id === clipId);
    if (!clip) throw new Error('That clip is no longer in your library.');
    const keyForAccount = receiptKey(platform, accountId);

    if (targetCtx.service === DIRECT_BROWSER) {
      throw new Error('Rescheduling directly via browser is not supported yet. Update the time in YouTube Studio / Meta Business Suite, or cancel and schedule again.');
    }
    if (targetCtx.service === DIRECT_API) {
      if (platform !== 'youtube') {
        throw new Error('Facebook Reels cannot be rescheduled in place via the Graph API. Cancel this post and schedule a new time instead.');
      }
      if (!targetCtx.apiCreds?.youtube) throw new Error('YouTube Direct API is not connected on this profile.');
      const version = clipVersion(clip, DIRECT_API);
      const fileName = receiptFile(version);
      const saved = await withReceipts(async () => (await readJson(fileName)) || {});
      const receipt = saved[keyForAccount];
      const attempt = saved.jobs?.[keyForAccount];
      if (!receipt || receipt.id !== postId) {
        throw new Error('Could not find the saved Direct API post for this clip. Refresh status and try again.');
      }
      const observed = checkedPosts.get(postId);
      const knownStatus = observed?.status || receipt.status;
      if (knownStatus === 'published') throw new Error('This post has already been published and cannot be rescheduled.');
      const idForJob = jobKey(clipId, keyForAccount);
      if (knownStatus === 'publishing' || sending.has(idForJob)) throw new Error('This post is already being published.');
      const previousScheduleDate = observed?.scheduleDate || receipt.scheduleDate || attempt?.scheduleDate || null;
      const title = attempt?.title || clip.title || clip.id;
      const destinationLabel = attempt?.destination || targetCtx.label;
      sending.set(idForJob, {
        id: idForJob, clipId, jobId: clip.jobId, sourceKey: clip.source?.key, platform, accountId, postId,
        service: DIRECT_API, title, destination: destinationLabel, status: immediate ? 'publishing' : 'sending',
        scheduleDate: immediate ? previousScheduleDate : requestedSchedule, updatedAt: Date.now(), error: ''
      });
      notifyJobs();
      try {
        const post = await directApi.rescheduleYoutube(targetCtx.apiCreds.youtube, {
          videoId: postId, scheduleDate: requestedSchedule, publishNow: immediate
        });
        checkedPosts.set(post.id, { status: post.status, scheduleDate: post.scheduleDate, error: '' });
        await saveReceipt(fileName, keyForAccount, { ...receipt, ...post, accepted: true }, {
          title, destination: destinationLabel, scheduleDate: post.scheduleDate, updatedAt: Date.now(), error: ''
        });
        return {
          id: idForJob, clipId, platform, accountId, postId: post.id, status: post.status,
          previousScheduleDate, scheduleDate: post.scheduleDate
        };
      } finally {
        sending.delete(idForJob);
        notifyJobs();
      }
    }

    const { key, zernioProfileId, accountPins, label } = targetCtx;
    const version = clipVersion(clip);
    const fileName = receiptFile(version);
    const credential = digest([key]);
    const saved = await loadReceipts(fileName, legacyReceipt(version, key, zernioProfileId), accountPins, credential);
    const receipt = saved[keyForAccount];
    const attempt = saved.jobs?.[keyForAccount];
    if (!receipt || receipt.id !== postId) {
      throw new Error('Could not find the saved Zernio post for this clip. Refresh status and try again.');
    }
    const observed = checkedPosts.get(postId);
    const knownStatus = observed?.status || receipt.status;
    if (knownStatus === 'published') throw new Error('This post has already been published and cannot be rescheduled.');
    const idForJob = jobKey(clipId, keyForAccount);
    if (knownStatus === 'publishing' || sending.has(idForJob)) throw new Error('This post is already being published.');

    const previousScheduleDate = observed?.scheduleDate || receipt.scheduleDate || attempt?.scheduleDate || null;
    const title = attempt?.title || clip.title || clip.id;
    const destinationLabel = attempt?.destination || label;
    const destination = { platform, accountId };
    sending.set(idForJob, {
      id: idForJob, clipId, jobId: clip.jobId, sourceKey: clip.source?.key, platform, accountId, postId,
      title, destination: destinationLabel, status: immediate ? 'publishing' : 'sending',
      scheduleDate: immediate ? previousScheduleDate : requestedSchedule, updatedAt: Date.now(), error: ''
    });
    notifyJobs();
    try {
      const body = immediate
        ? { publishNow: true, isDraft: false }
        : { scheduledFor: requestedSchedule, isDraft: false };
      const response = await call(key, '/posts/' + encodeURIComponent(postId), {
        method: 'PUT', body, timeout: immediate ? PUBLISH_NOW_MS : REQUEST_MS
      });
      const post = readPost(response.data.post, destination, {
        existing: true, waiting: response.status === 202, scheduleDate: immediate ? null : requestedSchedule
      });
      if (post.status === 'failed') {
        const message = String(post.message || 'The platform did not accept this post.').replaceAll(key, '[redacted]').slice(0, 240);
        checkedPosts.set(post.id, { status: 'failed', scheduleDate: previousScheduleDate, error: message });
        await saveReceipt(fileName, keyForAccount, { ...receipt, id: post.id, status: 'failed', accepted: false }, {
          title, destination: destinationLabel, scheduleDate: previousScheduleDate, updatedAt: Date.now(), error: message
        });
        throw new Error(message);
      }
      if (post.status === 'waiting') {
        const message = 'X is waiting for funds. Add funds in Zernio Billing, then try again.';
        checkedPosts.set(post.id, { status: 'waiting', scheduleDate: previousScheduleDate, error: message });
        await saveReceipt(fileName, keyForAccount, { ...receipt, ...post, accepted: false }, {
          title, destination: destinationLabel, scheduleDate: post.scheduleDate || previousScheduleDate, updatedAt: Date.now(), error: message
        });
        throw new Error(message);
      }
      const finalScheduleDate = post.scheduleDate || (immediate ? new Date().toISOString() : requestedSchedule);
      checkedPosts.set(post.id, { status: post.status, scheduleDate: finalScheduleDate, error: '' });
      await saveReceipt(fileName, keyForAccount, { ...receipt, ...post, scheduleDate: finalScheduleDate, accepted: true }, {
        title, destination: destinationLabel, scheduleDate: finalScheduleDate, updatedAt: Date.now(), error: ''
      });
      if (!immediate && post.status === 'published') {
        throw new Error('This post was already published and could not be rescheduled.');
      }
      return {
        id: idForJob, clipId, platform, accountId, postId: post.id, status: post.status,
        previousScheduleDate, scheduleDate: finalScheduleDate
      };
    } catch (error) {
      if (error.status === 404) {
        throw new Error('This post was no longer found in Zernio. Refresh status to see its latest state.');
      }
      throw error;
    } finally {
      sending.delete(idForJob);
      notifyJobs();
    }
  }

  async function cancelPublishingJob({ clipId, platform, accountId, postId } = {}) {
    if (typeof clipId !== 'string' || !clipId.trim() || !SUPPORTED.includes(platform) ||
        typeof accountId !== 'string' || !accountId.trim() || typeof postId !== 'string' || !postId.trim()) {
      throw new Error('The cancel request is incomplete.');
    }
    const targetCtx = await withProfiles(async registry => {
      const profile = registry.profiles.find(item => ACTIVE_SERVICES.has(item.service) && item.accounts?.[platform] === accountId) ||
        registry.profiles.find(item => item.service === SERVICE && item.accountPins?.[platform] === accountId);
      if (!profile) throw new Error('The publishing profile for this destination is no longer connected.');
      const base = { service: profile.service, label: profile.destinations?.[platform] || '' };
      if (profile.service === DIRECT_API) return { ...base, apiCreds: await directApiCredentials(profile) };
      if (profile.service === DIRECT_BROWSER) return { ...base, browser: profile.browser || '' };
      return {
        ...base,
        ...await credentials(profile),
        accountPins: profile.accountPins || profile.accounts || {}
      };
    });
    const clip = (await listClips()).find(item => item.id === clipId);
    if (!clip) throw new Error('That clip is no longer in your library.');
    const keyForAccount = receiptKey(platform, accountId);

    if (targetCtx.service === DIRECT_API || targetCtx.service === DIRECT_BROWSER) {
      const version = clipVersion(clip, targetCtx.service);
      const fileName = receiptFile(version);
      const saved = await withReceipts(async () => (await readJson(fileName)) || {});
      const receipt = saved[keyForAccount];
      const attempt = saved.jobs?.[keyForAccount];
      if (!receipt || receipt.id !== postId) {
        throw new Error('Could not find the saved direct post for this clip. Refresh status and try again.');
      }
      const observed = checkedPosts.get(postId);
      const knownStatus = observed?.status || receipt.status;
      const previousScheduleDate = observed?.scheduleDate || receipt.scheduleDate || attempt?.scheduleDate || null;
      const stillScheduledInFuture = Number.isFinite(Date.parse(previousScheduleDate)) && Date.parse(previousScheduleDate) > Date.now();
      if (knownStatus === 'published' && !stillScheduledInFuture) {
        throw new Error('This post has already been published and cannot be cancelled.');
      }
      const idForJob = jobKey(clipId, keyForAccount);
      if (knownStatus === 'publishing' || sending.has(idForJob)) throw new Error('This post is already being published.');
      const title = attempt?.title || clip.title || clip.id;
      const destinationLabel = attempt?.destination || targetCtx.label;
      sending.set(idForJob, {
        id: idForJob, clipId, jobId: clip.jobId, sourceKey: clip.source?.key, platform, accountId, postId,
        service: targetCtx.service, title, destination: destinationLabel, status: 'sending',
        scheduleDate: previousScheduleDate, updatedAt: Date.now(), error: ''
      });
      notifyJobs();
      try {
        if (targetCtx.service === DIRECT_API) {
          if (platform === 'youtube') {
            if (!targetCtx.apiCreds?.youtube) throw new Error('YouTube Direct API is not connected on this profile.');
            await directApi.cancelYoutube(targetCtx.apiCreds.youtube, { videoId: postId });
          } else if (platform === 'facebook') {
            if (!targetCtx.apiCreds?.facebook) throw new Error('Facebook Page Reels API is not connected on this profile.');
            await directApi.cancelFacebook(targetCtx.apiCreds.facebook, { videoId: postId });
          } else {
            throw new Error(`Direct cancellation is not supported for ${platform}.`);
          }
        } else if (platform === 'youtube') {
          await directBrowser.cancelYoutubeViaBrowser({ browser: targetCtx.browser, videoId: postId });
        } else {
          throw new Error('Cancel scheduled Facebook Reels directly in Meta Business Suite.');
        }
        checkedPosts.delete(postId);
        await saveReceipt(fileName, keyForAccount, null, {
          title, destination: destinationLabel, status: 'cancelled', scheduleDate: null, updatedAt: Date.now(), error: ''
        });
        return {
          id: idForJob, clipId, platform, accountId, postId, status: 'cancelled', previousScheduleDate
        };
      } finally {
        sending.delete(idForJob);
        notifyJobs();
      }
    }

    const { key, zernioProfileId, accountPins, label } = targetCtx;
    const version = clipVersion(clip);
    const fileName = receiptFile(version);
    const credential = digest([key]);
    const saved = await loadReceipts(fileName, legacyReceipt(version, key, zernioProfileId), accountPins, credential);
    const receipt = saved[keyForAccount];
    const attempt = saved.jobs?.[keyForAccount];
    if (!receipt || receipt.id !== postId) {
      throw new Error('Could not find the saved Zernio post for this clip. Refresh status and try again.');
    }
    const observed = checkedPosts.get(postId);
    const knownStatus = observed?.status || receipt.status;
    const previousScheduleDate = observed?.scheduleDate || receipt.scheduleDate || attempt?.scheduleDate || null;
    const stillScheduledInFuture = Number.isFinite(Date.parse(previousScheduleDate)) && Date.parse(previousScheduleDate) > Date.now();
    // Zernio uploads scheduled YouTube videos early as private with native publishAt, so a post that has not
    // gone live yet can report status='published' and must be removed via POST /posts/:id/unpublish.
    const unpublishPendingYoutube = platform === 'youtube' && stillScheduledInFuture;
    if (knownStatus === 'published' && !unpublishPendingYoutube) {
      throw new Error('This post has already been published and cannot be cancelled.');
    }
    const idForJob = jobKey(clipId, keyForAccount);
    if (knownStatus === 'publishing' || sending.has(idForJob)) throw new Error('This post is already being published.');

    const title = attempt?.title || clip.title || clip.id;
    const destinationLabel = attempt?.destination || label;
    sending.set(idForJob, {
      id: idForJob, clipId, jobId: clip.jobId, sourceKey: clip.source?.key, platform, accountId, postId,
      title, destination: destinationLabel, status: 'sending',
      scheduleDate: previousScheduleDate, updatedAt: Date.now(), error: ''
    });
    notifyJobs();
    try {
      const unpublish = async () => {
        try {
          await call(key, '/posts/' + encodeURIComponent(postId) + '/unpublish', {
            method: 'POST', body: { platform }, timeout: REQUEST_MS
          });
        } catch (error) {
          if (error.status === 404) return;
          if (error.status === 400) {
            await call(key, '/posts/' + encodeURIComponent(postId) + '/unpublish', {
              method: 'POST', body: {}, timeout: REQUEST_MS
            });
            return;
          }
          throw error;
        }
      };
      if (knownStatus === 'published' && unpublishPendingYoutube) {
        await unpublish();
      } else {
        try {
          await call(key, '/posts/' + encodeURIComponent(postId), { method: 'DELETE', timeout: REQUEST_MS });
        } catch (error) {
          if (error.status === 404) {
            // Already deleted in Zernio.
          } else if (unpublishPendingYoutube && /unpublish|published posts cannot be deleted/i.test(error.message || '')) {
            await unpublish();
          } else {
            throw error;
          }
        }
      }
      checkedPosts.delete(postId);
      await saveReceipt(fileName, keyForAccount, null, {
        title, destination: destinationLabel, status: 'cancelled', scheduleDate: null, updatedAt: Date.now(), error: ''
      });
      return {
        id: idForJob, clipId, platform, accountId, postId, status: 'cancelled', previousScheduleDate
      };
    } finally {
      sending.delete(idForJob);
      notifyJobs();
    }
  }

  async function retryPublishingJob({ clipId, platform, accountId, scheduleDate = null, detailsOverride = {} } = {}) {
    if (typeof clipId !== 'string' || !clipId.trim() || !SUPPORTED.includes(platform) ||
        typeof accountId !== 'string' || !accountId.trim()) {
      throw new Error('The continue request is incomplete.');
    }
    const clip = (await listClips()).find(item => item.id === clipId);
    if (!clip) throw new Error('This clip is no longer in your Library.');
    const profile = await withProfiles(async registry => {
      const matched = registry.profiles.find(item => ACTIVE_SERVICES.has(item.service) && item.accounts?.[platform] === accountId);
      if (matched) return matched;
      const active = registry.profiles.find(item => item.id === registry.activeId && ACTIVE_SERVICES.has(item.service) && item.platforms?.includes(platform));
      if (active) return active;
      throw new Error('Connect a publishing profile for this destination first.');
    });
    const details = {
      title: clip.title || clip.id,
      description: clip.description || '',
      tags: clip.tags || '',
      xPost: clip.xPost || '',
      ...(clip.creator && { creator: clip.creator }),
      ...(clip.firstComment && { firstComment: clip.firstComment }),
      ...(detailsOverride && typeof detailsOverride === 'object' ? detailsOverride : {})
    };
    const published = await publishClip(clip.id, [platform], details, profile.id, profile.connectionId, {
      scheduleDate: scheduleDate || null,
      automated: true,
      allowCompleted: true
    });
    const effectiveScheduleDate = published.scheduledDates?.[0] || scheduleDate || null;
    return {
      clipId: clip.id,
      jobId: clip.jobId || '',
      platform,
      accountId: profile.accounts?.[platform] || accountId,
      profileId: profile.id,
      destination: profile.destinations?.[platform] || '',
      title: details.title,
      sourceId: clip.source?.id || clip.source?.key || '',
      scheduleDate: effectiveScheduleDate,
      status: effectiveScheduleDate ? 'scheduled' : 'published',
      message: published.message
    };
  }

  return {
    accounts: () => withProfiles(summary), addProfile, addDirectApiProfile, updateDirectApiProfile,
    addDirectBrowserProfile, updateDirectBrowserProfile, listBrowsers, startYoutubeOAuth,
    selectProfile, renameProfile, removeProfile, verifyProfile, updateProfileKeys, zernioProfiles,
    publishClip, retryPublishingJob, reschedulePublishingJob, cancelPublishingJob, youtubeLearning, youtubeHistory, publishingJobs
  };
}

module.exports = {
  createPublishing, postBody, youtubePayload, youtubeCategoryId, youtubeTags, youtubeShortsHashtags,
  SERVICE, DIRECT_API, DIRECT_BROWSER
};
