// Direct official APIs (zero third-party middleman):
// - YouTube Data API v3 (OAuth 2.0 desktop PKCE + resumable upload + playlist + firstComment + Analytics v2)
// - Facebook Page Reels Graph API v25.0 (3-step resumable upload via graph.facebook.com + rupload.facebook.com)

const fs = require('node:fs/promises');
const { openAsBlob } = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { createHash, randomBytes } = require('node:crypto');

const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const YT_API = 'https://www.googleapis.com/youtube/v3';
const YT_UPLOAD_API = 'https://www.googleapis.com/upload/youtube/v3/videos';
const YT_ANALYTICS_API = 'https://youtubeanalytics.googleapis.com/v2/reports';
const FB_GRAPH_API = 'https://graph.facebook.com/v25.0';

const YT_SCOPES = [
  'https://www.googleapis.com/auth/youtube.upload',
  'https://www.googleapis.com/auth/youtube.force-ssl',
  'https://www.googleapis.com/auth/yt-analytics.readonly'
].join(' ');

const REQUEST_MS = 60_000;
const UPLOAD_MS = 30 * 60_000;
const OAUTH_TIMEOUT_MS = 3 * 60_000;
const HISTORY_DAYS = 90;
const YT_VIDEO_ID = /^[\w-]{11}$/;
const FB_PAGE_ID = /^\d{4,32}$/;

function redact(text, secrets = []) {
  let out = String(text || '');
  for (const secret of secrets) {
    if (typeof secret === 'string' && secret.length >= 6) out = out.replaceAll(secret, '[redacted]');
  }
  return out;
}

function base64Url(buffer) {
  return buffer.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

async function jsonFetch(url, { method = 'GET', headers = {}, body, timeout = REQUEST_MS, secrets = [] } = {}) {
  let response;
  try {
    response = await fetch(url, {
      method,
      headers,
      body,
      redirect: 'error',
      signal: AbortSignal.timeout(timeout)
    });
  } catch (cause) {
    throw new Error(cause?.name === 'TimeoutError'
      ? 'The platform API did not respond in time. Try again.'
      : 'Could not reach the platform API. Check your internet connection and try again.');
  }
  const text = await response.text().catch(() => '');
  let data = {};
  try { data = text ? JSON.parse(text) : {}; } catch { /* non-json body */ }
  if (!response.ok) {
    const raw = data?.error?.message || data?.error_description || data?.error || text || `HTTP ${response.status}`;
    const err = new Error(redact(raw, secrets).slice(0, 260));
    err.status = response.status;
    err.code = data?.error?.code || data?.error?.errors?.[0]?.reason || data?.error || '';
    err.data = data;
    throw err;
  }
  return { status: response.status, data, headers: response.headers };
}

/* ───────── Google / YouTube OAuth 2.0 ───────── */

/**
 * Interactive desktop OAuth 2.0 loopback sign-in with PKCE.
 * Opens Google's consent screen in the user's browser and waits for the localhost redirect.
 */
async function startYoutubeOAuth({ clientId, clientSecret, openUrl, timeoutMs = OAUTH_TIMEOUT_MS } = {}) {
  const id = String(clientId || '').trim();
  const secret = String(clientSecret || '').trim();
  if (!id || !secret) throw new Error('Enter your Google OAuth Client ID and Client Secret first.');
  if (typeof openUrl !== 'function') throw new Error('Browser launcher is unavailable.');

  const verifier = base64Url(randomBytes(32));
  const challenge = base64Url(createHash('sha256').update(verifier).digest());
  const stateToken = base64Url(randomBytes(16));

  let resolveCode;
  let rejectCode;
  const codePromise = new Promise((resolve, reject) => {
    resolveCode = resolve;
    rejectCode = reject;
  });

  const server = http.createServer((req, res) => {
    try {
      const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
      if (reqUrl.pathname !== '/oauth2callback') {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const returnedState = reqUrl.searchParams.get('state');
      const error = reqUrl.searchParams.get('error');
      const code = reqUrl.searchParams.get('code');
      if (returnedState !== stateToken) {
        res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<h2>Invalid OAuth state.</h2><p>Close this tab and try again from 2PixelHack.</p>');
        rejectCode(new Error('Google sign-in state mismatch. Try signing in again.'));
        return;
      }
      if (error || !code) {
        res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<h2>Google sign-in was cancelled.</h2><p>You can close this tab and return to 2PixelHack.</p>');
        rejectCode(new Error(error === 'access_denied' ? 'Google sign-in was cancelled.' : `Google sign-in failed (${error || 'no code'}).`));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<h2>YouTube connected!</h2><p>You can close this tab and return to 2PixelHack.</p>');
      resolveCode(code);
    } catch (err) {
      rejectCode(err);
    }
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });

  const { port } = server.address();
  const redirectUri = `http://127.0.0.1:${port}/oauth2callback`;
  const authUrl = new URL(GOOGLE_AUTH_URL);
  authUrl.searchParams.set('client_id', id);
  authUrl.searchParams.set('redirect_uri', redirectUri);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('scope', YT_SCOPES);
  authUrl.searchParams.set('access_type', 'offline');
  authUrl.searchParams.set('prompt', 'consent');
  authUrl.searchParams.set('state', stateToken);
  authUrl.searchParams.set('code_challenge', challenge);
  authUrl.searchParams.set('code_challenge_method', 'S256');

  let timer;
  try {
    await openUrl(authUrl.toString());
    const code = await Promise.race([
      codePromise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('Google sign-in timed out. Try again and approve access in your browser.')), timeoutMs);
      })
    ]);
    const form = new URLSearchParams({
      client_id: id,
      client_secret: secret,
      code,
      code_verifier: verifier,
      grant_type: 'authorization_code',
      redirect_uri: redirectUri
    });
    const { data } = await jsonFetch(GOOGLE_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
      secrets: [secret]
    });
    const refreshToken = String(data.refresh_token || '').trim();
    const accessToken = String(data.access_token || '').trim();
    if (!refreshToken) {
      throw new Error('Google did not return a refresh token. Remove 2PixelHack in your Google account security settings and sign in again.');
    }
    const channel = await fetchYoutubeChannel(accessToken, [secret, refreshToken, accessToken]);
    return { refreshToken, channelId: channel.id, channelTitle: channel.title };
  } finally {
    clearTimeout(timer);
    server.close();
  }
}

async function refreshYoutubeAccessToken({ clientId, clientSecret, refreshToken }) {
  const id = String(clientId || '').trim();
  const secret = String(clientSecret || '').trim();
  const token = String(refreshToken || '').trim();
  if (!id || !secret || !token) {
    throw new Error('YouTube Direct API credentials are incomplete. Sign in with Google in Publishing.');
  }
  const form = new URLSearchParams({
    client_id: id,
    client_secret: secret,
    refresh_token: token,
    grant_type: 'refresh_token'
  });
  const { data } = await jsonFetch(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form.toString(),
    secrets: [secret, token]
  });
  if (!data.access_token) throw new Error('Google did not return an access token. Re-sign in with Google in Publishing.');
  return String(data.access_token);
}

async function fetchYoutubeChannel(accessToken, secrets = []) {
  const { data } = await jsonFetch(`${YT_API}/channels?part=snippet,contentDetails&mine=true`, {
    headers: { Authorization: `Bearer ${accessToken}` },
    secrets: [...secrets, accessToken]
  });
  const item = Array.isArray(data.items) ? data.items[0] : null;
  if (!item?.id) throw new Error('No YouTube channel was found on that Google account.');
  return {
    id: String(item.id),
    title: String(item.snippet?.customUrl || item.snippet?.title || item.id).trim(),
    uploadsPlaylistId: String(item.contentDetails?.relatedPlaylists?.uploads || '')
  };
}

async function verifyYoutube(ytCreds) {
  const accessToken = await refreshYoutubeAccessToken(ytCreds);
  return fetchYoutubeChannel(accessToken, [ytCreds.clientSecret, ytCreds.refreshToken]);
}

/* ───────── YouTube Data API v3 Publishing, Reschedule, Cancel & Analytics ───────── */

async function publishYoutube(ytCreds, {
  file, title, description, tags = [], categoryId = '', language = '',
  playlistId = '', firstComment = '', scheduleDate = null, thumbnailFile = ''
}) {
  const accessToken = await refreshYoutubeAccessToken(ytCreds);
  const secrets = [ytCreds.clientSecret, ytCreds.refreshToken, accessToken];
  const stat = await fs.stat(file);
  const snippet = {
    title: String(title || '').trim().slice(0, 100),
    description: String(description || '').trim().slice(0, 5000),
    ...(tags.length && { tags }),
    ...(categoryId && { categoryId }),
    ...(language && language !== 'auto' && { defaultLanguage: language })
  };
  const status = {
    selfDeclaredMadeForKids: false,
    ...(scheduleDate
      ? { privacyStatus: 'private', publishAt: new Date(scheduleDate).toISOString() }
      : { privacyStatus: 'public' })
  };

  // Step 1: Start resumable upload session.
  const initRes = await jsonFetch(`${YT_UPLOAD_API}?uploadType=resumable&part=snippet,status`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json; charset=UTF-8',
      'X-Upload-Content-Length': String(stat.size),
      'X-Upload-Content-Type': 'video/mp4'
    },
    body: JSON.stringify({ snippet, status }),
    secrets
  });
  const uploadUrl = initRes.headers.get('location');
  if (!uploadUrl || !uploadUrl.startsWith('https://')) {
    throw new Error('YouTube did not return a valid resumable upload URL.');
  }

  // Step 2: PUT video bytes to upload session URL.
  const blob = await openAsBlob(file, { type: 'video/mp4' });
  const uploadRes = await jsonFetch(uploadUrl, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'video/mp4',
      'Content-Length': String(stat.size)
    },
    body: blob,
    timeout: UPLOAD_MS,
    secrets
  });
  const videoId = String(uploadRes.data?.id || '').trim();
  if (!YT_VIDEO_ID.test(videoId)) throw new Error('YouTube upload succeeded without a valid video ID.');

  // Step 3 (optional): Add Short to playlist. Soft-fail so the uploaded video is never orphaned/duplicated.
  let playlistError = '';
  if (playlistId) {
    try {
      await jsonFetch(`${YT_API}/playlistItems?part=snippet`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          snippet: { playlistId, resourceId: { kind: 'youtube#video', videoId } }
        }),
        secrets
      });
    } catch (err) {
      playlistError = err.message;
    }
  }

  // Step 4 (optional): Upload custom 16:9 thumbnail when supplied (soft-fail so the video is never orphaned).
  let thumbnailError = '';
  if (thumbnailFile) {
    try {
      const thumbStat = await fs.stat(thumbnailFile);
      if (thumbStat.isFile() && thumbStat.size > 0 && thumbStat.size <= 2 * 1024 * 1024) {
        const ext = path.extname(String(thumbnailFile)).toLowerCase();
        const mime = ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : 'image/png';
        const thumbBlob = await openAsBlob(thumbnailFile, { type: mime });
        await jsonFetch(`https://www.googleapis.com/upload/youtube/v3/thumbnails/set?videoId=${encodeURIComponent(videoId)}`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': mime },
          body: thumbBlob,
          secrets
        });
      }
    } catch (err) {
      thumbnailError = err.message;
    }
  }

  // Step 5 (optional): Post clip-specific first comment (only works once public; YouTube rejects comments on private scheduled videos).
  let commentError = '';
  let commentPosted = false;
  if (firstComment && !scheduleDate) {
    try {
      await jsonFetch(`${YT_API}/commentThreads?part=snippet`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          snippet: { videoId, topLevelComment: { snippet: { textOriginal: String(firstComment).slice(0, 500) } } }
        }),
        secrets
      });
      commentPosted = true;
    } catch (err) {
      commentError = err.message;
    }
  }

  const finalPrivacy = uploadRes.data?.status?.privacyStatus || status.privacyStatus;
  const lockedPrivate = !scheduleDate && finalPrivacy === 'private';
  return {
    id: videoId,
    videoId,
    status: scheduleDate ? 'scheduled' : 'published',
    scheduleDate: scheduleDate ? new Date(scheduleDate).toISOString() : null,
    url: `https://youtube.com/shorts/${videoId}`,
    lockedPrivate,
    commentPosted,
    ...(playlistError && { playlistError }),
    ...(thumbnailError && { thumbnailError }),
    ...(commentError && { commentError })
  };
}

async function postYoutubeFirstComment(ytCreds, { videoId, firstComment }) {
  if (!YT_VIDEO_ID.test(videoId || '')) throw new Error('Invalid YouTube video ID.');
  const text = String(firstComment || '').trim().slice(0, 500);
  if (!text) return false;
  const accessToken = await refreshYoutubeAccessToken(ytCreds);
  const secrets = [ytCreds.clientSecret, ytCreds.refreshToken, accessToken];
  await jsonFetch(`${YT_API}/commentThreads?part=snippet`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      snippet: { videoId, topLevelComment: { snippet: { textOriginal: text } } }
    }),
    secrets
  });
  return true;
}

async function rescheduleYoutube(ytCreds, { videoId, scheduleDate = null, publishNow = false }) {
  if (!YT_VIDEO_ID.test(videoId || '')) throw new Error('Invalid YouTube video ID.');
  const accessToken = await refreshYoutubeAccessToken(ytCreds);
  const secrets = [ytCreds.clientSecret, ytCreds.refreshToken, accessToken];
  const status = publishNow
    ? { privacyStatus: 'public', selfDeclaredMadeForKids: false }
    : { privacyStatus: 'private', publishAt: new Date(scheduleDate).toISOString(), selfDeclaredMadeForKids: false };
  await jsonFetch(`${YT_API}/videos?part=status`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: videoId, status }),
    secrets
  });
  return {
    id: videoId,
    status: publishNow ? 'published' : 'scheduled',
    scheduleDate: publishNow ? new Date().toISOString() : new Date(scheduleDate).toISOString()
  };
}

async function cancelYoutube(ytCreds, { videoId }) {
  if (!YT_VIDEO_ID.test(videoId || '')) throw new Error('Invalid YouTube video ID.');
  const accessToken = await refreshYoutubeAccessToken(ytCreds);
  const secrets = [ytCreds.clientSecret, ytCreds.refreshToken, accessToken];
  try {
    await jsonFetch(`${YT_API}/videos?id=${encodeURIComponent(videoId)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${accessToken}` },
      secrets
    });
  } catch (err) {
    if (err.status !== 404) throw err;
  }
}

function parseIsoDuration(iso) {
  const m = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(String(iso || ''));
  if (!m) return null;
  const total = Number(m[1] || 0) * 3600 + Number(m[2] || 0) * 60 + Number(m[3] || 0);
  return total > 0 ? total : null;
}

async function readYoutubeVideoPerformance(ytCreds, videoId) {
  if (!YT_VIDEO_ID.test(videoId || '')) return { status: 'pending' };
  const accessToken = await refreshYoutubeAccessToken(ytCreds);
  const secrets = [ytCreds.clientSecret, ytCreds.refreshToken, accessToken];
  const { data } = await jsonFetch(
    `${YT_API}/videos?part=statistics,snippet,status&id=${encodeURIComponent(videoId)}`,
    { headers: { Authorization: `Bearer ${accessToken}` }, secrets }
  );
  const item = Array.isArray(data.items) ? data.items[0] : null;
  if (!item) return { status: 'failed' };
  const privacy = item.status?.privacyStatus;
  if (privacy === 'private' && item.status?.publishAt && Date.parse(item.status.publishAt) > Date.now()) {
    return { status: 'pending', videoId, publishedAt: item.status.publishAt };
  }
  const views = Number(item.statistics?.viewCount ?? 0);
  const likes = item.statistics?.likeCount !== undefined ? Number(item.statistics.likeCount) : null;
  const comments = item.statistics?.commentCount !== undefined ? Number(item.statistics.commentCount) : null;
  const publishedAt = item.snippet?.publishedAt || item.status?.publishAt;
  if (!Number.isSafeInteger(views) || views < 0 || !Number.isFinite(Date.parse(publishedAt))) {
    return { status: 'pending', videoId, publishedAt };
  }
  return {
    status: 'published',
    videoId,
    publishedAt: new Date(publishedAt).toISOString(),
    measuredAt: new Date().toISOString(),
    metrics: {
      views,
      likes: Number.isSafeInteger(likes) && likes >= 0 ? likes : null,
      comments: Number.isSafeInteger(comments) && comments >= 0 ? comments : null
    }
  };
}

async function readYoutubeRetention(ytCreds, videoId) {
  if (!YT_VIDEO_ID.test(videoId || '')) throw new Error('Could not identify the published YouTube Short.');
  const accessToken = await refreshYoutubeAccessToken(ytCreds);
  const secrets = [ytCreds.clientSecret, ytCreds.refreshToken, accessToken];
  const endDate = new Date().toISOString().slice(0, 10);
  const startDate = new Date(Date.now() - 365 * 86_400_000).toISOString().slice(0, 10);
  const query = new URLSearchParams({
    ids: 'channel==MINE',
    startDate,
    endDate,
    metrics: 'audienceWatchRatio',
    dimensions: 'elapsedVideoTimeRatio',
    filters: `video==${videoId}`
  });
  const { data } = await jsonFetch(`${YT_ANALYTICS_API}?${query}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
    secrets
  });
  const rows = Array.isArray(data.rows) ? data.rows : [];
  if (!rows.length) return null;
  const points = rows
    .filter(row => Array.isArray(row) && Number.isFinite(row[0]) && Number.isFinite(row[1]))
    .map(row => ({ elapsedVideoTimeRatio: row[0], audienceWatchRatio: row[1] }));
  return { durationSec: null, points };
}

async function readYoutubeHistory(ytCreds) {
  const accessToken = await refreshYoutubeAccessToken(ytCreds);
  const secrets = [ytCreds.clientSecret, ytCreds.refreshToken, accessToken];
  const channel = await fetchYoutubeChannel(accessToken, secrets);
  if (!channel.uploadsPlaylistId) return [];

  const cutoff = Date.now() - HISTORY_DAYS * 86_400_000;
  const videoIds = [];
  let pageToken = '';
  for (let page = 0; page < 4; page++) {
    const query = new URLSearchParams({
      part: 'contentDetails',
      playlistId: channel.uploadsPlaylistId,
      maxResults: '50',
      ...(pageToken && { pageToken })
    });
    const { data } = await jsonFetch(`${YT_API}/playlistItems?${query}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
      secrets
    });
    for (const item of data.items || []) {
      const id = item?.contentDetails?.videoId;
      const published = Date.parse(item?.contentDetails?.videoPublishedAt || '');
      if (YT_VIDEO_ID.test(id || '') && (!Number.isFinite(published) || published >= cutoff)) {
        videoIds.push(id);
      }
    }
    pageToken = data.nextPageToken || '';
    if (!pageToken) break;
  }

  const posts = [];
  for (let i = 0; i < videoIds.length; i += 50) {
    const batch = videoIds.slice(i, i + 50);
    const { data } = await jsonFetch(
      `${YT_API}/videos?part=snippet,statistics,contentDetails,status&id=${batch.join(',')}`,
      { headers: { Authorization: `Bearer ${accessToken}` }, secrets }
    );
    for (const item of data.items || []) {
      if (item.status?.privacyStatus !== 'public') continue;
      const publishedAt = item.snippet?.publishedAt;
      const views = Number(item.statistics?.viewCount ?? -1);
      if (!Number.isFinite(Date.parse(publishedAt)) || Date.parse(publishedAt) < cutoff || views < 0) continue;
      posts.push({
        publishedAt: new Date(publishedAt).toISOString(),
        views,
        durationSec: parseIsoDuration(item.contentDetails?.duration)
      });
    }
  }
  return posts;
}

/* ───────── Facebook Page Reels Graph API v25.0 ───────── */

async function verifyFacebook({ pageId, accessToken }) {
  const pid = String(pageId || '').trim();
  const token = String(accessToken || '').trim();
  if (!FB_PAGE_ID.test(pid)) throw new Error('Enter a numeric Facebook Page ID (e.g. 123456789012345).');
  if (token.length < 20) throw new Error('Enter a valid Facebook Page Access Token.');
  const query = new URLSearchParams({ fields: 'id,name', access_token: token });
  const { data } = await jsonFetch(`${FB_GRAPH_API}/${encodeURIComponent(pid)}?${query}`, {
    secrets: [token]
  });
  if (!data?.id) throw new Error('Facebook did not return that Page. Check the Page ID and Page Access Token.');
  return { id: String(data.id), name: String(data.name || data.id).trim() };
}

async function publishFacebook({ pageId, accessToken }, { file, title, description, scheduleDate = null }) {
  const pid = String(pageId || '').trim();
  const token = String(accessToken || '').trim();
  const secrets = [token];
  const stat = await fs.stat(file);
  const caption = [String(title || '').trim(), String(description || '').trim()].filter(Boolean).join('\n\n').slice(0, 2200);

  // Phase 1: Initialize Reels upload session.
  const startRes = await jsonFetch(`${FB_GRAPH_API}/${encodeURIComponent(pid)}/video_reels`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ upload_phase: 'start', access_token: token }),
    secrets
  });
  const videoId = String(startRes.data?.video_id || '').trim();
  const uploadUrl = String(startRes.data?.upload_url || '').trim();
  if (!videoId || !uploadUrl.startsWith('https://')) {
    throw new Error('Facebook did not return a Reels upload session.');
  }

  // Phase 2: Upload MP4 bytes to rupload.facebook.com.
  const blob = await openAsBlob(file, { type: 'application/octet-stream' });
  await jsonFetch(uploadUrl, {
    method: 'POST',
    headers: {
      Authorization: `OAuth ${token}`,
      offset: '0',
      file_size: String(stat.size),
      'Content-Type': 'application/octet-stream'
    },
    body: blob,
    timeout: UPLOAD_MS,
    secrets
  });

  // Phase 3: Finish & publish (or schedule — Facebook requires scheduled_publish_time >= 10 minutes ahead).
  const finishBody = {
    upload_phase: 'finish',
    video_id: videoId,
    description: caption,
    access_token: token,
    ...(scheduleDate
      ? { video_state: 'SCHEDULED', scheduled_publish_time: Math.floor(Date.parse(scheduleDate) / 1000) }
      : { video_state: 'PUBLISHED' })
  };
  await jsonFetch(`${FB_GRAPH_API}/${encodeURIComponent(pid)}/video_reels`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(finishBody),
    secrets
  });

  return {
    id: videoId,
    status: scheduleDate ? 'scheduled' : 'published',
    scheduleDate: scheduleDate ? new Date(scheduleDate).toISOString() : null
  };
}

async function cancelFacebook({ accessToken }, { videoId }) {
  const token = String(accessToken || '').trim();
  if (!videoId) throw new Error('Invalid Facebook Reel ID.');
  try {
    const query = new URLSearchParams({ access_token: token });
    await jsonFetch(`${FB_GRAPH_API}/${encodeURIComponent(videoId)}?${query}`, {
      method: 'DELETE',
      secrets: [token]
    });
  } catch (err) {
    if (err.status !== 404) throw err;
  }
}

module.exports = {
  YT_SCOPES,
  FB_PAGE_ID,
  YT_VIDEO_ID,
  startYoutubeOAuth,
  refreshYoutubeAccessToken,
  verifyYoutube,
  publishYoutube,
  postYoutubeFirstComment,
  rescheduleYoutube,
  cancelYoutube,
  readYoutubeVideoPerformance,
  readYoutubeRetention,
  readYoutubeHistory,
  verifyFacebook,
  publishFacebook,
  cancelFacebook,
  parseIsoDuration
};
