const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

const { createPublishing, DIRECT_API, DIRECT_BROWSER } = require('../src/main/publishing');
const directApi = require('../src/main/direct-api');
const directBrowser = require('../src/main/direct-browser');

const YT_CLIENT_ID = '1234567890-testapp.apps.googleusercontent.com';
const YT_CLIENT_SECRET = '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9';
const YT_REFRESH_TOKEN = '1//0g-super-secret-refresh-token-888';
const YT_ACCESS_TOKEN = 'ya29.super-secret-access-token-777';
const YT_CHANNEL_ID = 'UCY8hOUAT5g62cCSKtQjfNNA';
const FB_PAGE_ID = '102938475612345';
const FB_ACCESS_TOKEN = 'EAAGsuperSecretFacebookPageTokenValue1234567890';

const safeStorage = {
  isAsyncEncryptionAvailable: async () => true,
  encryptStringAsync: async value => Buffer.from(value.split('').reverse().join('')),
  decryptStringAsync: async buffer => ({ result: buffer.toString().split('').reverse().join('') })
};

async function setup(t, extras = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), '2pixelhack-direct-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const engineDir = path.join(root, 'engine');
  const storage = path.join(root, 'app-data');
  const file = path.join(root, 'clip_01.mp4');
  await fs.mkdir(storage);
  await fs.writeFile(file, 'fake mp4 binary bytes');
  await fs.writeFile(path.join(root, 'clip_01_meta.json'), JSON.stringify({ durationSec: 42.0 }));
  const moveClip = t.mock.fn();
  const listClips = async () => {
    const { size, mtimeMs } = await fs.stat(file);
    return [{ id: 'clip_01', title: 'Test Short', fileSizeBytes: size, updatedAt: mtimeMs, durationSec: 42 }];
  };
  const open = () => createPublishing({
    engineDir, storage, safeStorage, resolveVideo: () => file, moveClip, listClips, ...extras
  });
  return { root, engineDir, storage, file, open, moveClip };
}

function fakeDirectApis(t, { lockedPrivate = false, failFacebookFinish = false } = {}) {
  const log = {
    ytInit: [], ytUploads: 0, ytThumbnails: [], ytPlaylists: [], ytComments: [], ytUpdates: [], ytDeletes: [],
    fbStarts: [], fbUploads: 0, fbFinishes: [], fbDeletes: []
  };

  t.mock.method(globalThis, 'fetch', async (input, init = {}) => {
    const url = new URL(input);

    // Google OAuth token refresh
    if (url.href === 'https://oauth2.googleapis.com/token') {
      const params = new URLSearchParams(init.body);
      assert.equal(params.get('client_id'), YT_CLIENT_ID);
      assert.equal(params.get('client_secret'), YT_CLIENT_SECRET);
      assert.equal(params.get('refresh_token'), YT_REFRESH_TOKEN);
      return Response.json({ access_token: YT_ACCESS_TOKEN, expires_in: 3600 });
    }

    // YouTube Data API v3
    if (url.hostname === 'www.googleapis.com') {
      assert.equal(init.headers.Authorization, `Bearer ${YT_ACCESS_TOKEN}`);

      if (url.pathname === '/youtube/v3/channels') {
        return Response.json({
          items: [{
            id: YT_CHANNEL_ID,
            snippet: { title: 'ATX Comedy', customUrl: '@atxcomedyshorts' },
            contentDetails: { relatedPlaylists: { uploads: 'UUY8hOUAT5g62cCSKtQjfNNA' } }
          }]
        });
      }

      if (url.pathname === '/upload/youtube/v3/videos' && init.method === 'POST') {
        const payload = JSON.parse(init.body);
        log.ytInit.push(payload);
        return new Response(null, {
          status: 200,
          headers: { location: 'https://www.googleapis.com/upload/youtube/v3/session/abc123' }
        });
      }

      if (url.pathname === '/upload/youtube/v3/session/abc123' && init.method === 'PUT') {
        log.ytUploads++;
        const lastInit = log.ytInit.at(-1);
        const privacy = lockedPrivate ? 'private' : lastInit.status.privacyStatus;
        return Response.json({ id: 'dQw4w9WgXcQ', status: { privacyStatus: privacy } });
      }

      if (url.pathname === '/upload/youtube/v3/thumbnails/set' && init.method === 'POST') {
        log.ytThumbnails.push({ videoId: url.searchParams.get('videoId'), contentType: init.headers['Content-Type'] });
        return Response.json({ items: [{ default: { url: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/default.jpg' } }] });
      }

      if (url.pathname === '/youtube/v3/playlistItems' && init.method === 'POST') {
        log.ytPlaylists.push(JSON.parse(init.body));
        return Response.json({ id: 'pli_1' });
      }

      if (url.pathname === '/youtube/v3/playlistItems' && (!init.method || init.method === 'GET')) {
        return Response.json({
          items: [{ contentDetails: { videoId: 'dQw4w9WgXcQ', videoPublishedAt: new Date(Date.now() - 86_400_000).toISOString() } }]
        });
      }

      if (url.pathname === '/youtube/v3/commentThreads' && init.method === 'POST') {
        log.ytComments.push(JSON.parse(init.body));
        return Response.json({ id: 'cmt_1' });
      }

      if (url.pathname === '/youtube/v3/videos' && init.method === 'PUT') {
        const body = JSON.parse(init.body);
        log.ytUpdates.push(body);
        return Response.json(body);
      }

      if (url.pathname === '/youtube/v3/videos' && init.method === 'DELETE') {
        log.ytDeletes.push(url.searchParams.get('id'));
        return new Response(null, { status: 204 });
      }

      if (url.pathname === '/youtube/v3/videos' && (!init.method || init.method === 'GET')) {
        return Response.json({
          items: [{
            id: 'dQw4w9WgXcQ',
            snippet: { publishedAt: new Date(Date.now() - 86_400_000).toISOString() },
            status: { privacyStatus: 'public' },
            contentDetails: { duration: 'PT42S' },
            statistics: { viewCount: '420', likeCount: '33', commentCount: '5' }
          }]
        });
      }
    }

    // YouTube Analytics v2
    if (url.hostname === 'youtubeanalytics.googleapis.com') {
      assert.equal(init.headers.Authorization, `Bearer ${YT_ACCESS_TOKEN}`);
      return Response.json({
        rows: [[0.0, 1.0], [0.25, 0.85], [0.5, 0.72], [1.0, 0.55]]
      });
    }

    // Facebook Graph API v25.0
    if (url.hostname === 'graph.facebook.com') {
      if (url.pathname === `/v25.0/${FB_PAGE_ID}` && (!init.method || init.method === 'GET')) {
        assert.equal(url.searchParams.get('access_token'), FB_ACCESS_TOKEN);
        return Response.json({ id: FB_PAGE_ID, name: 'ATX Comedy Page' });
      }

      if (url.pathname === `/v25.0/${FB_PAGE_ID}/video_reels` && init.method === 'POST') {
        const body = JSON.parse(init.body);
        assert.equal(body.access_token, FB_ACCESS_TOKEN);
        if (body.upload_phase === 'start') {
          log.fbStarts.push(body);
          return Response.json({
            video_id: '998877665544',
            upload_url: 'https://rupload.facebook.com/video-upload/v25.0/998877665544'
          });
        }
        if (body.upload_phase === 'finish') {
          log.fbFinishes.push(body);
          if (failFacebookFinish) {
            return Response.json({
              error: { message: `Invalid token ${FB_ACCESS_TOKEN} rejected by Meta` }
            }, { status: 400 });
          }
          return Response.json({ success: true });
        }
      }

      if (url.pathname === '/v25.0/998877665544' && init.method === 'DELETE') {
        log.fbDeletes.push('998877665544');
        return Response.json({ success: true });
      }
    }

    // Facebook rupload
    if (url.hostname === 'rupload.facebook.com') {
      assert.equal(init.method, 'POST');
      assert.equal(init.headers.Authorization, `OAuth ${FB_ACCESS_TOKEN}`);
      assert.equal(init.headers.offset, '0');
      log.fbUploads++;
      return Response.json({ success: true });
    }

    throw new Error(`Unexpected fetch: ${init.method || 'GET'} ${url.href}`);
  });

  return log;
}

test('parseIsoDuration parses YouTube ISO-8601 durations cleanly', () => {
  assert.equal(directApi.parseIsoDuration('PT45S'), 45);
  assert.equal(directApi.parseIsoDuration('PT1M12S'), 72);
  assert.equal(directApi.parseIsoDuration('PT1H2M3S'), 3723);
  assert.equal(directApi.parseIsoDuration('invalid'), null);
});

test('Direct API connects YouTube + Facebook together, encrypts secrets, and publishes to both platforms', async t => {
  const { storage, open, moveClip } = await setup(t);
  const log = fakeDirectApis(t);
  const pub = open();

  const state = await pub.addDirectApiProfile('ATX Direct API', {
    youtube: { enabled: true, clientId: YT_CLIENT_ID, clientSecret: YT_CLIENT_SECRET, refreshToken: YT_REFRESH_TOKEN },
    facebook: { enabled: true, pageId: FB_PAGE_ID, accessToken: FB_ACCESS_TOKEN }
  });

  const profile = state.profiles.find(p => p.id === state.activeId);
  assert.equal(profile.service, DIRECT_API);
  assert.deepEqual(profile.platforms, ['youtube', 'facebook']);
  assert.equal(profile.accounts.youtube, `yt-api:${YT_CHANNEL_ID}`);
  assert.equal(profile.accounts.facebook, `fb-api:${FB_PAGE_ID}`);
  assert.equal(profile.destinations.youtube, '@atxcomedyshorts');
  assert.equal(profile.destinations.facebook, 'ATX Comedy Page');

  // Secrets must NOT appear in plaintext on disk or in the renderer summary.
  const diskRaw = await fs.readFile(path.join(storage, 'publishing-profiles.json'), 'utf8');
  const summaryRaw = JSON.stringify(state);
  for (const secret of [YT_CLIENT_SECRET, YT_REFRESH_TOKEN, FB_ACCESS_TOKEN]) {
    assert.ok(!diskRaw.includes(secret), 'secret must not appear in publishing-profiles.json');
    assert.ok(!summaryRaw.includes(secret), 'secret must not appear in renderer summary');
  }

  // Publish simultaneously to YouTube + Facebook in a single call!
  const result = await pub.publishClip('clip_01', ['youtube', 'facebook'], {
    title: '75 lakh ka package? | Rajat Chauhan',
    description: 'Crowd work joke.\n\nCredit: Rajat Chauhan',
    tags: ['hindi comedy', 'rajat chauhan'],
    niche: 'Hindi stand-up comedy',
    language: 'hi',
    playlistId: 'PLFC_xVoGOD_A123',
    firstComment: '23 saal mein 75 lakh sunke aapka reaction kya hota?'
  }, profile.id, profile.connectionId);

  assert.match(result.message, /Published directly via API to youtube, facebook\./);
  assert.equal(log.ytUploads, 1);
  assert.equal(log.ytInit[0].snippet.categoryId, '24');
  assert.match(log.ytInit[0].snippet.description, /#shorts #hindicomedy #standupcomedy/);
  assert.equal(log.ytInit[0].status.selfDeclaredMadeForKids, false);
  assert.equal(log.ytPlaylists.length, 1);
  assert.equal(log.ytPlaylists[0].snippet.playlistId, 'PLFC_xVoGOD_A123');
  assert.equal(log.ytComments.length, 1);
  assert.match(log.ytComments[0].snippet.topLevelComment.snippet.textOriginal, /75 lakh/);

  assert.equal(log.fbStarts.length, 1);
  assert.equal(log.fbUploads, 1);
  assert.equal(log.fbFinishes.length, 1);
  assert.equal(log.fbFinishes[0].video_state, 'PUBLISHED');
  assert.equal(moveClip.mock.callCount(), 1);

  // Publishing jobs must preserve the full accountId (even with colons inside accountId).
  const { jobs } = await pub.publishingJobs(false);
  assert.equal(jobs.length, 2);
  const ytJob = jobs.find(j => j.platform === 'youtube');
  const fbJob = jobs.find(j => j.platform === 'facebook');
  assert.equal(ytJob.accountId, `yt-api:${YT_CHANNEL_ID}`);
  assert.equal(ytJob.postId, 'dQw4w9WgXcQ');
  assert.equal(fbJob.accountId, `fb-api:${FB_PAGE_ID}`);
  assert.equal(fbJob.postId, '998877665544');

  // Updating profile without re-typing secrets preserves encrypted credentials.
  const updated = await pub.updateDirectApiProfile(profile.id, {
    youtube: { enabled: true, clientId: YT_CLIENT_ID, clientSecret: '', refreshToken: '' },
    facebook: { enabled: true, pageId: FB_PAGE_ID, accessToken: '' }
  });
  assert.deepEqual(updated.profiles[0].platforms, ['youtube', 'facebook']);
});

test('Direct API supports scheduling, YouTube reschedule, YouTube + Facebook cancel, and free analytics/history', async t => {
  const { open } = await setup(t);
  const log = fakeDirectApis(t);
  const pub = open();

  const state = await pub.addDirectApiProfile('ATX Schedule API', {
    youtube: { enabled: true, clientId: YT_CLIENT_ID, clientSecret: YT_CLIENT_SECRET, refreshToken: YT_REFRESH_TOKEN },
    facebook: { enabled: true, pageId: FB_PAGE_ID, accessToken: FB_ACCESS_TOKEN }
  });
  const profile = state.profiles[0];
  const slot1 = new Date(Date.now() + 2 * 3600_000).toISOString();
  const slot2 = new Date(Date.now() + 5 * 3600_000).toISOString();

  const pubRes = await pub.publishClip('clip_01', ['youtube', 'facebook'], {
    title: 'Scheduled Joke', description: 'Credit: Comic'
  }, profile.id, profile.connectionId, { scheduleDate: slot1 });

  assert.match(pubRes.message, /Scheduled directly via API for youtube, facebook\./);
  assert.equal(log.ytInit[0].status.privacyStatus, 'private');
  assert.equal(log.ytInit[0].status.publishAt, slot1);
  assert.equal(log.fbFinishes[0].video_state, 'SCHEDULED');
  assert.equal(log.fbFinishes[0].scheduled_publish_time, Math.floor(Date.parse(slot1) / 1000));

  // Reschedule YouTube in place.
  const resched = await pub.reschedulePublishingJob({
    clipId: 'clip_01', platform: 'youtube', accountId: profile.accounts.youtube,
    postId: 'dQw4w9WgXcQ', scheduleDate: slot2
  });
  assert.equal(resched.status, 'scheduled');
  assert.equal(log.ytUpdates.length, 1);

  // Facebook in-place reschedule returns clear guidance.
  await assert.rejects(() => pub.reschedulePublishingJob({
    clipId: 'clip_01', platform: 'facebook', accountId: profile.accounts.facebook,
    postId: '998877665544', scheduleDate: slot2
  }), /cannot be rescheduled in place/i);

  // Direct YouTube learning & history work natively without Zernio.
  const clips = [{ id: 'clip_01', title: 'Scheduled Joke', fileSizeBytes: 21, updatedAt: (await pub.publishingJobs(false)).jobs[0] && undefined }];
  // Fetch actual clip list via setup stat for exact receipt match:
  const perfLearn = await pub.youtubeLearning(profile.id, profile.accounts.youtube, []);
  await perfLearn.checkAccess();
  const perf = await perfLearn.readPerformance('dQw4w9WgXcQ');
  assert.equal(perf.status, 'published');
  assert.equal(perf.metrics.views, 420);
  const ret = await perfLearn.readRetention('dQw4w9WgXcQ');
  assert.equal(ret.points.length, 4);
  const history = await pub.youtubeHistory(profile.id, profile.accounts.youtube);
  assert.equal(history.length, 1);
  assert.equal(history[0].durationSec, 42);
  void clips;

  // Cancel BOTH scheduled YouTube & Facebook posts.
  const ytCancel = await pub.cancelPublishingJob({
    clipId: 'clip_01', platform: 'youtube', accountId: profile.accounts.youtube, postId: 'dQw4w9WgXcQ'
  });
  const fbCancel = await pub.cancelPublishingJob({
    clipId: 'clip_01', platform: 'facebook', accountId: profile.accounts.facebook, postId: '998877665544'
  });
  assert.equal(ytCancel.status, 'cancelled');
  assert.equal(fbCancel.status, 'cancelled');
  assert.deepEqual(log.ytDeletes, ['dQw4w9WgXcQ']);
  assert.deepEqual(log.fbDeletes, ['998877665544']);
});

test('Direct API surfaces lockedPrivate warning and redacts secret tokens on failure', async t => {
  const { open } = await setup(t);
  fakeDirectApis(t, { lockedPrivate: true, failFacebookFinish: true });
  const pub = open();

  const state = await pub.addDirectApiProfile('ATX Redact Test', {
    youtube: { enabled: true, clientId: YT_CLIENT_ID, clientSecret: YT_CLIENT_SECRET, refreshToken: YT_REFRESH_TOKEN },
    facebook: { enabled: true, pageId: FB_PAGE_ID, accessToken: FB_ACCESS_TOKEN }
  });
  const profile = state.profiles[0];

  // Publishing YouTube alone surfaces lockedPrivate warning cleanly.
  const ytOnly = await pub.publishClip('clip_01', ['youtube'], {
    title: 'Private Audit Warning Test', description: 'Test'
  }, profile.id, profile.connectionId);
  assert.match(ytOnly.message, /Compliance Audit/);

  // Publishing Facebook fails and must redact FB_ACCESS_TOKEN from thrown error and saved job row.
  await assert.rejects(
    () => pub.publishClip('clip_01', ['facebook'], { title: 'FB Fail', description: 'Test' }, profile.id, profile.connectionId),
    err => {
      assert.ok(!err.message.includes(FB_ACCESS_TOKEN), 'Facebook token leaked in error');
      assert.match(err.message, /\[redacted\]/);
      return true;
    }
  );
});

test('Direct Browser helpers parse bsk browser list and round schedule times cleanly', () => {
  const raw = [
    'INSTANCE  BROWSER           EXT    LABEL         SESSIONS',
    '74698871  chrome 158.0.0.0  0.6.0  ATX           0',
    'efd608a4  chrome 158.0.0.0  0.6.0  work profile  1',
    'd02bea3e  chrome 158.0.0.0  0.6.0  -             0'
  ].join('\n');
  const parsed = directBrowser.parseBrowsersTable(raw);
  assert.equal(parsed.length, 3);
  assert.deepEqual(parsed[0], { instance: '74698871', browser: 'chrome 158.0.0.0', ext: '0.6.0', label: 'ATX', selector: 'ATX', sessions: 0 });
  assert.deepEqual(parsed[1], { instance: 'efd608a4', browser: 'chrome 158.0.0.0', ext: '0.6.0', label: 'work profile', selector: 'work profile', sessions: 1 });
  assert.deepEqual(parsed[2], { instance: 'd02bea3e', browser: 'chrome 158.0.0.0', ext: '0.6.0', label: '', selector: 'd02bea3e', sessions: 0 });

  // bsk 0.7.0+ adds ENGINE and ENHANCED columns before EXT / LABEL / SESSIONS.
  const raw07 = [
    'INSTANCE  BROWSER           ENGINE    ENHANCED  EXT    LABEL         SESSIONS',
    'efd608a4  chrome 159.0.0.0  chromium  -         0.7.0  work profile  0',
    '74698871  chrome 159.0.0.0  chromium  -         0.7.0  ATX           2'
  ].join('\n');
  const parsed07 = directBrowser.parseBrowsersTable(raw07);
  assert.equal(parsed07.length, 2);
  assert.deepEqual(parsed07[0], { instance: 'efd608a4', browser: 'chrome 159.0.0.0', ext: '0.7.0', label: 'work profile', selector: 'work profile', sessions: 0 });
  assert.deepEqual(parsed07[1], { instance: '74698871', browser: 'chrome 159.0.0.0', ext: '0.7.0', label: 'ATX', selector: 'ATX', sessions: 2 });

  const formatted = directBrowser.formatLocalSchedule('2026-12-15T13:37:00.000Z');
  assert.match(formatted.studioDate, /^[A-Z][a-z]{2} \d{1,2}, 2026$/);
  assert.match(formatted.usDate, /^\d{2}\/\d{2}\/2026$/);
  assert.match(formatted.time24, /^\d{2}:(00|15|30|45)$/);
  assert.match(formatted.time12, /^\d{1,2}:(00|15|30|45) (AM|PM)$/);
  assert.equal(typeof formatted.iso, 'string');

  // Midnight rollover (23:55 -> 00:00) must advance to the next calendar day instead of jumping backwards 24h.
  const late = new Date(2026, 11, 18, 23, 55, 0, 0);
  const rolled = directBrowser.formatLocalSchedule(late.toISOString());
  assert.equal(rolled.isoDay, '2026-12-19');
  assert.equal(rolled.time24, '00:00');

  // Facebook Reel captions prioritize the spoiler-free comment/share CTA over long summary paragraphs.
  const fbCap = directBrowser.buildFacebookReelCaption({
    title: 'Bangalore Interview Mein C++, Java Aur Kannada?! 😂 | Harshit Mahawar',
    description: 'Long plot summary...\n\nCredit: Harshit Mahawar',
    firstComment: 'Interview mein tum kaunsi language bologe?'
  });
  assert.match(fbCap, /👇 Interview mein tum kaunsi language bologe\? Comment & share with a friend!/);
  assert.match(fbCap, /Credit: Harshit Mahawar/);
  assert.match(fbCap, /#reels #hindicomedy/);
  assert.doesNotMatch(fbCap, /Long plot summary/);

  const fbFallback = directBrowser.buildFacebookReelCaption({
    title: 'Quick Clip',
    description: 'Short summary'
  });
  assert.match(fbFallback, /Quick Clip[\s\S]+Short summary[\s\S]+#reels/);
});

test('Direct Browser verifyBrowser connects YouTube + Facebook and always closes bsk sessions (even on error)', async () => {
  const scopesOpened = [];
  const scopesClosed = [];

  const mockRun = async args => {
    const cmd = args[0];
    if (cmd === 'browsers') {
      return {
        stdout: [
          'INSTANCE  BROWSER           EXT    LABEL  SESSIONS',
          '74698871  chrome 158.0.0.0  0.6.0  ATX    0'
        ].join('\n'),
        stderr: ''
      };
    }
    if (cmd === 'open') {
      scopesOpened.push(args[args.indexOf('--scope') + 1]);
      return { stdout: 'ok', stderr: '' };
    }
    if (cmd === 'close') {
      scopesClosed.push(args[args.indexOf('--scope') + 1]);
      return { stdout: 'ok', stderr: '' };
    }
    if (cmd === 'sync') {
      return { stdout: JSON.stringify({ ctx: 'c1', obs: 'o1', observation: { text: '' } }), stderr: '' };
    }
    if (cmd === 'evaluate') {
      const expr = args.at(-1);
      if (expr.includes('Your channel')) {
        return {
          stdout: JSON.stringify({
            href: `https://studio.youtube.com/channel/${YT_CHANNEL_ID}`,
            channelId: YT_CHANNEL_ID,
            name: 'ATX Comedy'
          }),
          stderr: ''
        };
      }
      return {
        stdout: JSON.stringify({
          href: `https://business.facebook.com/latest/reels_composer?asset_id=${FB_PAGE_ID}`,
          assetId: FB_PAGE_ID,
          loggedOut: false,
          title: 'Meta Business Suite'
        }),
        stderr: ''
      };
    }
    throw new Error('Unexpected bsk cmd: ' + args.join(' '));
  };

  const verified = await directBrowser.verifyBrowser({
    browser: 'ATX', enableYoutube: true, enableFacebook: true, run: mockRun
  });

  assert.equal(verified.browser, 'ATX');
  assert.deepEqual(verified.platforms, ['youtube', 'facebook']);
  assert.equal(verified.accounts.youtube, `browser:${YT_CHANNEL_ID}`);
  assert.equal(verified.accounts.facebook, `browser-fb:${FB_PAGE_ID}`);
  assert.equal(scopesOpened.length, 2);
  assert.deepEqual(scopesClosed, scopesOpened);

  // Verify signed-out YouTube Studio throws clearly AND still closes the bsk session.
  const failingRun = async args => {
    if (args[0] === 'evaluate') {
      return { stdout: JSON.stringify({ href: 'https://accounts.google.com/ServiceLogin', channelId: '', name: '' }), stderr: '' };
    }
    return mockRun(args);
  };
  await assert.rejects(
    () => directBrowser.verifyBrowser({ browser: 'ATX', enableYoutube: true, enableFacebook: false, run: failingRun }),
    /not signed in/i
  );
  assert.equal(scopesOpened.length, 3);
  assert.deepEqual(scopesClosed, scopesOpened);

  // Verify transient `shared page control or observation changed` on `bsk open` retries cleanly and closes failed scope.
  let openAttempts = 0;
  const flakyOpenRun = async args => {
    if (args[0] === 'open' && ++openAttempts === 1) {
      scopesOpened.push(args[args.indexOf('--scope') + 1]);
      throw new Error('error: shared page control or observation changed (The initial task tab changed; synchronize before acting)');
    }
    return mockRun(args);
  };
  const recovered = await directBrowser.verifyBrowser({
    browser: 'ATX', enableYoutube: true, enableFacebook: false, run: flakyOpenRun
  });
  assert.equal(recovered.youtubeChannelId, YT_CHANNEL_ID);
  assert.equal(openAttempts, 2);
  assert.deepEqual(scopesClosed, scopesOpened);
});

test('Direct Browser profile publishes to YouTube + Facebook, lists jobs, and cancels scheduled YouTube posts', async t => {
  const calls = { yt: [], fb: [], cancelYt: [] };
  const fakeBrowserBackend = {
    listBrowsers: async () => [{ instance: '74698871', label: 'ATX', browser: 'chrome', selector: 'ATX' }],
    verifyBrowser: async input => ({
      browser: input.browser,
      youtubeChannelId: YT_CHANNEL_ID,
      facebookPageId: FB_PAGE_ID,
      enableYoutube: true,
      enableFacebook: true,
      platforms: ['youtube', 'facebook'],
      accounts: { youtube: `browser:${YT_CHANNEL_ID}`, facebook: `browser-fb:${FB_PAGE_ID}` },
      destinations: { youtube: 'ATX Comedy (ATX)', facebook: `Page ${FB_PAGE_ID} (ATX)` }
    }),
    publishYoutubeViaBrowser: async opts => {
      calls.yt.push(opts);
      return {
        id: 'AbCdEfGhIjK', videoId: 'AbCdEfGhIjK',
        status: opts.scheduleDate ? 'scheduled' : 'published',
        scheduleDate: opts.scheduleDate ? new Date(opts.scheduleDate).toISOString() : null
      };
    },
    publishFacebookViaBrowser: async opts => {
      calls.fb.push(opts);
      return {
        id: 'fb-112233445566',
        status: opts.scheduleDate ? 'scheduled' : 'published',
        scheduleDate: opts.scheduleDate ? new Date(opts.scheduleDate).toISOString() : null
      };
    },
    cancelYoutubeViaBrowser: async opts => { calls.cancelYt.push(opts); },
    readPublicYoutubePerformance: async () => ({ status: 'published', videoId: 'AbCdEfGhIjK', publishedAt: new Date().toISOString(), measuredAt: new Date().toISOString(), metrics: { views: 88, likes: 4, comments: 1 } }),
    readPublicYoutubeHistory: async () => [{ publishedAt: new Date().toISOString(), views: 88, durationSec: 42 }]
  };

  const { open, moveClip } = await setup(t, { directBrowser: fakeBrowserBackend });
  const pub = open();

  const browsers = await pub.listBrowsers();
  assert.equal(browsers[0].label, 'ATX');

  const state = await pub.addDirectBrowserProfile('ATX Chrome Direct', {
    browser: 'ATX', enableYoutube: true, enableFacebook: true, chromeProfileDir: 'Profile 7'
  });
  const profile = state.profiles[0];
  assert.equal(profile.service, DIRECT_BROWSER);
  assert.deepEqual(profile.platforms, ['youtube', 'facebook']);
  assert.equal(profile.directBrowser.chromeProfileDir, 'Profile 7');

  const futureSlot = new Date(Date.now() + 3 * 3600_000).toISOString();
  const res = await pub.publishClip('clip_01', ['youtube', 'facebook'], {
    title: 'Browser Direct Test',
    description: 'Credit: Comic',
    niche: 'Hindi stand-up comedy',
    language: 'hi',
    firstComment: 'Konsa joke sabse best laga?'
  }, profile.id, profile.connectionId, { scheduleDate: futureSlot });

  assert.match(res.message, /Scheduled directly via browser for youtube, facebook\./);
  assert.equal(calls.yt.length, 1);
  assert.equal(calls.yt[0].browser, 'ATX');
  assert.equal(calls.yt[0].categoryId, '24');
  assert.match(calls.yt[0].description, /#shorts #hindicomedy #standupcomedy/);
  assert.equal(calls.fb.length, 1);
  assert.equal(calls.fb[0].facebookPageId, FB_PAGE_ID);
  assert.equal(moveClip.mock.callCount(), 1);

  const { jobs } = await pub.publishingJobs(false);
  assert.equal(jobs.length, 2);
  assert.equal(jobs.find(j => j.platform === 'youtube').accountId, `browser:${YT_CHANNEL_ID}`);
  assert.equal(jobs.find(j => j.platform === 'facebook').accountId, `browser-fb:${FB_PAGE_ID}`);

  // Cancel YouTube via browser works; Facebook cancel gives clear message.
  const cancelled = await pub.cancelPublishingJob({
    clipId: 'clip_01', platform: 'youtube', accountId: profile.accounts.youtube, postId: 'AbCdEfGhIjK'
  });
  assert.equal(cancelled.status, 'cancelled');
  assert.equal(calls.cancelYt.length, 1);
  assert.equal(calls.cancelYt[0].videoId, 'AbCdEfGhIjK');

  await assert.rejects(() => pub.cancelPublishingJob({
    clipId: 'clip_01', platform: 'facebook', accountId: profile.accounts.facebook, postId: 'fb-112233445566'
  }), /Meta Business Suite/);
});

test('Direct Browser past-due scheduled YouTube + Facebook posts settle to published on refresh', async t => {
  const pastIso = new Date(Date.now() - 30 * 60_000).toISOString();
  const fakeBrowserBackend = {
    listBrowsers: async () => [{ label: 'ATX', browser: 'Chrome', connected: true }],
    verifyBrowser: async input => ({
      browser: input.browser,
      enableYoutube: true,
      enableFacebook: true,
      platforms: ['youtube', 'facebook'],
      accounts: { youtube: `browser:${YT_CHANNEL_ID}`, facebook: `browser-fb:${FB_PAGE_ID}` },
      destinations: { youtube: 'ATX Comedy (ATX)', facebook: 'ATX Comedy Page (ATX)' },
      youtubeChannelId: YT_CHANNEL_ID,
      facebookPageId: FB_PAGE_ID
    }),
    publishYoutubeViaBrowser: async () => ({ id: 'AbCdEfGhIjK', videoId: 'AbCdEfGhIjK', status: 'scheduled', scheduleDate: pastIso }),
    publishFacebookViaBrowser: async () => ({ id: 'fb-112233445566', status: 'scheduled', scheduleDate: pastIso })
  };

  t.mock.method(globalThis, 'fetch', async input => {
    const url = new URL(typeof input === 'string' ? input : input.url);
    if (url.hostname === 'www.youtube.com' && url.pathname === '/oembed') {
      return Response.json({ title: 'Live Short', author_name: 'ATX Comedy' });
    }
    throw new Error(`Unexpected fetch: ${url.href}`);
  });

  const { open } = await setup(t, { directBrowser: fakeBrowserBackend });
  const pub = open();
  const state = await pub.addDirectBrowserProfile('ATX Chrome Direct', {
    browser: 'ATX', enableYoutube: true, enableFacebook: true
  });
  const profile = state.profiles[0];

  await pub.publishClip('clip_01', ['youtube', 'facebook'], {
    title: 'Past Due Test', description: 'Credit: Comic', niche: 'Hindi stand-up comedy', language: 'hi'
  }, profile.id, profile.connectionId, { scheduleDate: new Date(Date.now() + 3600_000).toISOString() });

  const { jobs: refreshed } = await pub.publishingJobs(true);
  assert.equal(refreshed.find(j => j.platform === 'youtube').status, 'published');
  assert.equal(refreshed.find(j => j.platform === 'facebook').status, 'published');

  // Persisted to receipt file: a fresh publishing instance sees published without re-fetching.
  const { jobs: reloaded } = await open().publishingJobs(false);
  assert.equal(reloaded.find(j => j.platform === 'youtube').status, 'published');
  assert.equal(reloaded.find(j => j.platform === 'facebook').status, 'published');
});

test('Direct Browser opens with --no-focus, suppresses beforeunload, and auto-accepts pending Leave dialogs', async () => {
  assert.deepEqual(directBrowser.extractDialogIds({ dialog: { id: 'dlg-1', type: 'beforeunload' } }), ['dlg-1']);
  assert.deepEqual(directBrowser.extractDialogIds({ dialogs: [{ dialog_id: 'd2' }, { dialogId: 'd3' }] }), ['d2', 'd3']);
  assert.deepEqual(directBrowser.extractDialogIds({ pending: [] }), []);

  const openCalls = [];
  const acceptedDialogs = [];
  let sawBeforeUnloadBlocker = false;
  const mockRun = async args => {
    if (args[0] === 'browsers') {
      return { stdout: 'INSTANCE  BROWSER           EXT    LABEL  SESSIONS\n74698871  chrome 158.0.0.0  0.6.0  ATX    0\n', stderr: '' };
    }
    if (args[0] === 'open') {
      openCalls.push(args);
      return { stdout: '', stderr: '' };
    }
    if (args[0] === 'sync') {
      return { stdout: JSON.stringify({ ctx: 'c1', obs: 'o1', observation: { text: '' } }), stderr: '' };
    }
    if (args[0] === 'evaluate') {
      const code = args.at(-1) || '';
      if (code.includes('stopImmediatePropagation') && code.includes('beforeunload')) {
        sawBeforeUnloadBlocker = true;
        return { stdout: 'ok', stderr: '' };
      }
      return {
        stdout: JSON.stringify({
          href: `https://studio.youtube.com/channel/${YT_CHANNEL_ID}`,
          channelId: YT_CHANNEL_ID,
          name: 'ATX Comedy'
        }),
        stderr: ''
      };
    }
    if (args[0] === 'dialog' && args[1] === 'status') {
      return { stdout: JSON.stringify({ dialogs: [{ id: 'leave-42', type: 'beforeunload' }] }), stderr: '' };
    }
    if (args[0] === 'dialog' && args[1] === 'accept') {
      acceptedDialogs.push(args.at(-1));
      return { stdout: 'ok', stderr: '' };
    }
    if (args[0] === 'close') {
      return { stdout: '', stderr: '' };
    }
    throw new Error('Unexpected bsk cmd: ' + args.join(' '));
  };

  const verified = await directBrowser.verifyBrowser({
    browser: 'ATX', enableYoutube: true, enableFacebook: false, run: mockRun
  });
  assert.equal(verified.youtubeChannelId, YT_CHANNEL_ID);
  assert.equal(openCalls.length, 1);
  assert.ok(openCalls[0].includes('--no-focus'), 'bsk open must pass --no-focus');
  assert.equal(sawBeforeUnloadBlocker, true, 'must inject capture-phase beforeunload blocker');
  assert.deepEqual(acceptedDialogs, ['leave-42'], 'must auto-accept pending beforeunload dialog before closing');
});

test('Direct Browser finds Chrome profiles and wakes closed profiles without --no-startup-window', async t => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), '2px-chrome-state-'));
  t.after(() => fs.rm(tmpDir, { recursive: true, force: true }));
  const localStatePath = path.join(tmpDir, 'Local State');
  await fs.writeFile(localStatePath, JSON.stringify({
    profile: {
      info_cache: {
        Default: { name: 'Your Chrome', gaia_name: 'Taman' },
        'Profile 1': { name: 'ATX', gaia_name: 'ATX Studio' }
      }
    }
  }));

  assert.equal(directBrowser.findChromeProfileDir('ATX', { localStatePath }), 'Profile 1');
  assert.equal(directBrowser.findChromeProfileDir('atx studio', { localStatePath }), 'Profile 1');
  assert.equal(directBrowser.findChromeProfileDir('Profile 1', { localStatePath }), 'Profile 1');
  assert.equal(directBrowser.findChromeProfileDir('Missing', { localStatePath }), '');

  // Case 1: Chrome is already running with another profile; waking ATX spawns Chrome with a real window (not --no-startup-window) and keeps it behind.
  const spawned = [];
  let keepBehindCalls = 0;
  let browserPolls = 0;
  const wokeRunning = await directBrowser.tryWakeChromeProfile('ATX', async args => {
    assert.equal(args[0], 'browsers');
    browserPolls++;
    const connected = spawned.length > 0 && browserPolls >= 2
      ? 'INSTANCE  BROWSER           ENGINE    ENHANCED  EXT    LABEL         SESSIONS\nefd608a4  chrome 159.0.0.0  chromium  -         0.7.1  work profile  0\n74698871  chrome 159.0.0.0  chromium  -         0.7.1  ATX           0\n'
      : 'INSTANCE  BROWSER           ENGINE    ENHANCED  EXT    LABEL         SESSIONS\nefd608a4  chrome 159.0.0.0  chromium  -         0.7.1  work profile  0\n';
    return { stdout: connected, stderr: '' };
  }, { frontApp: '2PixelHack', chromeRunning: true, chromeIds: ['100'] }, {
    platform: 'darwin',
    localStatePath,
    chromeBin: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    spawnFn: (bin, args) => { spawned.push({ bin, args }); return { unref() {} }; },
    keepBehindFn: async () => { keepBehindCalls++; },
    daemonGraceMs: 20,
    wakeTimeoutMs: 500,
    pollMs: 10,
    settleMs: 0
  });
  assert.equal(wokeRunning, true);
  assert.equal(spawned.length, 1);
  assert.equal(spawned[0].bin, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
  assert.ok(spawned[0].args.includes('--profile-directory=Profile 1'));
  assert.ok(spawned[0].args.includes('--new-window'));
  assert.ok(!spawned[0].args.includes('--no-startup-window'), 'must not use --no-startup-window when waking a closed profile');
  assert.ok(keepBehindCalls >= 1, 'must push woken Chrome window behind the active app');

  // Case 2: Chrome is not running at all on macOS; cold-launch uses `open -g` so Chrome starts in the background.
  const coldSpawned = [];
  const wokeCold = await directBrowser.tryWakeChromeProfile('ATX', async () => ({
    stdout: coldSpawned.length
      ? 'INSTANCE  BROWSER  EXT  LABEL  SESSIONS\n74698871  chrome   0.7  ATX    0\n'
      : 'INSTANCE  BROWSER  EXT  LABEL  SESSIONS\n',
    stderr: ''
  }), { frontApp: '2PixelHack', chromeRunning: false, chromeIds: [] }, {
    platform: 'darwin',
    localStatePath,
    chromeBin: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    spawnFn: (bin, args) => { coldSpawned.push({ bin, args }); return { unref() {} }; },
    keepBehindFn: async () => {},
    daemonGraceMs: 20,
    wakeTimeoutMs: 500,
    pollMs: 10,
    settleMs: 0
  });
  assert.equal(wokeCold, true);
  assert.equal(coldSpawned.length, 1);
  assert.equal(coldSpawned[0].bin, '/usr/bin/open');
  assert.deepEqual(coldSpawned[0].args.slice(0, 4), ['-g', '-a', 'Google Chrome', '--args']);
  assert.ok(coldSpawned[0].args.includes('--profile-directory=Profile 1'));

  // Case 3: bsk daemon just cold-started and ATX reconnects on its own during the grace window -> zero Chrome spawns.
  let gracePolls = 0;
  const graceSpawned = [];
  const wokeGrace = await directBrowser.tryWakeChromeProfile('ATX', async () => ({
    stdout: ++gracePolls >= 2
      ? 'INSTANCE  BROWSER  EXT  LABEL  SESSIONS\n74698871  chrome   0.7  ATX    0\n'
      : 'INSTANCE  BROWSER  EXT  LABEL  SESSIONS\n',
    stderr: ''
  }), { frontApp: '2PixelHack', chromeRunning: true, chromeIds: ['100'] }, {
    platform: 'darwin',
    localStatePath,
    chromeBin: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    spawnFn: (bin, args) => { graceSpawned.push({ bin, args }); return { unref() {} }; },
    keepBehindFn: async () => {},
    daemonGraceMs: 200,
    wakeTimeoutMs: 500,
    pollMs: 10,
    settleMs: 0
  });
  assert.equal(wokeGrace, true);
  assert.equal(graceSpawned.length, 0, 'should wait for daemon cold-start reconnect before spawning a new window');

  // Case 4: verifyBrowser wakes an offline profile and connects seamlessly.
  let online = false;
  let wakeCalled = 0;
  const verified = await directBrowser.verifyBrowser({
    browser: 'ATX',
    enableYoutube: true,
    enableFacebook: false,
    wakeProfile: async label => { wakeCalled++; online = label === 'ATX'; return online; },
    run: async args => {
      if (args[0] === 'browsers') {
        return {
          stdout: online
            ? 'INSTANCE  BROWSER  EXT  LABEL  SESSIONS\n74698871  chrome   0.7  ATX    0\n'
            : 'INSTANCE  BROWSER  EXT  LABEL  SESSIONS\n',
          stderr: ''
        };
      }
      if (args[0] === 'open' || args[0] === 'close') return { stdout: 'ok', stderr: '' };
      if (args[0] === 'sync') return { stdout: JSON.stringify({ ctx: 'c1', obs: 'o1', observation: { text: '' } }), stderr: '' };
      if (args[0] === 'evaluate') {
        return {
          stdout: JSON.stringify({
            href: `https://studio.youtube.com/channel/${YT_CHANNEL_ID}`,
            channelId: YT_CHANNEL_ID,
            name: 'ATX Comedy'
          }),
          stderr: ''
        };
      }
      if (args[0] === 'dialog') return { stdout: '{}', stderr: '' };
      throw new Error('Unexpected bsk cmd: ' + args.join(' '));
    }
  });
  assert.equal(wakeCalled, 1);
  assert.equal(verified.youtubeChannelId, YT_CHANNEL_ID);
});

test('Direct Browser asks bsk for the full page text and falls back on versions without --full', async t => {
  const clip = path.join(await fs.mkdtemp(path.join(os.tmpdir(), '2px-sync-full-')), 'clip.mp4');
  await fs.writeFile(clip, 'mp4');
  t.after(() => fs.rm(path.dirname(clip), { recursive: true, force: true }));
  const page = '@e8 button "Add video"';

  // `compact` behaves like bsk 0.7.1: unchanged pages come back without text unless --full is passed.
  const attempt = async supportsFull => {
    const syncs = [];
    let clicked = '';
    const run = async args => {
      if (args[0] === 'sync') {
        syncs.push(args.includes('--full'));
        if (args.includes('--full') && !supportsFull) throw new Error("error: unexpected argument '--full' found");
        const omitted = supportsFull && !args.includes('--full');
        return { stdout: JSON.stringify({ ctx: 'c1', obs: 'o1', ...(omitted ? { unchanged: true, vom_omitted: true } : { observation: { text: page } }) }), stderr: '' };
      }
      if (args[0] === 'click') { clicked = args.join(' '); return { stdout: 'ok', stderr: '' }; }
      if (args[0] === 'dialog') return { stdout: '{}', stderr: '' };
      if (args[0] === 'evaluate') {
        const js = args.at(-1);
        if (js.includes('HOOKED')) return { stdout: 'HOOKED', stderr: '' };
        if (js.includes('loggedOut')) return { stdout: JSON.stringify({ href: 'https://business.facebook.com/latest/reels_composer', loggedOut: false }), stderr: '' };
        return { stdout: '', stderr: '' };
      }
      return { stdout: 'ok', stderr: '' };
    };
    await assert.rejects(() => directBrowser.publishFacebookViaBrowser({ browser: 'ATX', file: clip, title: 'T', description: 'D', run }),
      /did not accept the video file/);
    assert.match(clicked, /@e8/, 'the Add video button must be found');
    return syncs;
  };

  assert.ok((await attempt(true)).every(Boolean));
  const legacy = await attempt(false);
  assert.equal(legacy.filter(Boolean).length, 1, 'an unsupported flag is tried once, then dropped');
});

test('Direct Browser opens the saved Chrome profile when macOS blocks the profile list', async t => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), '2px-chrome-blocked-'));
  const localStatePath = path.join(tmpDir, 'Local State');
  await fs.writeFile(localStatePath, '{}');
  await fs.chmod(localStatePath, 0o000);
  t.after(async () => {
    directBrowser.rememberChromeProfileDir('Blocked', '');
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  assert.deepEqual(directBrowser.lookupChromeProfileDir('Blocked', { localStatePath }), { dir: '', blocked: true });

  const spawned = [];
  const wake = () => directBrowser.tryWakeChromeProfile('Blocked', async () => ({
    stdout: spawned.length
      ? 'INSTANCE  BROWSER  EXT  LABEL    SESSIONS\n74698871  chrome   0.7  Blocked  0\n'
      : 'INSTANCE  BROWSER  EXT  LABEL    SESSIONS\nd02bea3e  chrome   0.7  -        0\n',
    stderr: ''
  }), { frontApp: '2PixelHack', chromeRunning: true, chromeIds: ['100'] }, {
    platform: 'darwin', localStatePath, chromeBin: '/chrome',
    spawnFn: (bin, args) => { spawned.push(args); return { unref() {} }; },
    keepBehindFn: async () => {}, daemonGraceMs: 0, wakeTimeoutMs: 60, pollMs: 10, settleMs: 0
  });

  assert.equal(await wake(), false, 'without a folder there is nothing to open');
  assert.equal(spawned.length, 0);

  directBrowser.rememberChromeProfileDir('Blocked', 'Profile 7');
  assert.equal(await wake(), true);
  assert.ok(spawned[0].includes('--profile-directory=Profile 7'));

  spawned.length = 0;
  directBrowser.rememberChromeProfileDir('Blocked', '--evil-flag');
  assert.equal(await wake(), false, 'a folder that looks like a flag is ignored');
  assert.equal(spawned.length, 0);
});

test('Direct Browser YouTube upload handles DOM navigation fallback and rejects fatal upload errors quickly', async t => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), '2px-yt-browser-'));
  t.after(() => fs.rm(tmpDir, { recursive: true, force: true }));
  const clipPath = path.join(tmpDir, 'clip.mp4');
  await fs.writeFile(clipPath, 'fake mp4 bytes');

  let step = 'details';
  let scheduleDateVal = '';
  const schedIso = new Date(2026, 11, 22, 19, 0, 0, 0).toISOString();
  const formatted = directBrowser.formatLocalSchedule(schedIso);

  const mockRun = async args => {
    const cmd = args[0];
    if (cmd === 'open' || cmd === 'close' || cmd === 'press') return { stdout: 'ok', stderr: '' };
    if (cmd === 'dialog') return { stdout: '{}', stderr: '' };
    if (cmd === 'sync') {
      const obsText = step === 'home'
        ? '@e1 button "Create"\n@e2 menuitem "Upload videos"'
        : step === 'visibility'
          ? `@e9 button "${formatted.studioDate}"\n@e10 button "Schedule"`
          : '';
      return { stdout: JSON.stringify({ ctx: 'c1', obs: 'o1', observation: { text: obsText } }), stderr: '' };
    }
    if (cmd === 'click') {
      if (args.includes('@e2')) step = 'details';
      if (args.includes('@e10')) step = 'confirmed';
      return { stdout: 'ok', stderr: '' };
    }
    if (cmd === 'evaluate') {
      const js = args.at(-1) || '';
      if (js === 'location.href') {
        step = 'home';
        return { stdout: `https://studio.youtube.com/channel/${YT_CHANNEL_ID}`, stderr: '' };
      }
      if (js.includes('window.__2pxChunks = []') || js.includes('window.__2pxChunks.push')) return { stdout: '1', stderr: '' };
      if (js.includes('new DataTransfer()')) return { stdout: 'OK:14', stderr: '' };
      if (js.includes('#title-textarea #textbox') && js.includes('youtu.be/')) return { stdout: 'AbCdEfGhIjK', stderr: '' };
      if (js.includes('CLICKED_BADGE3')) {
        if (step !== 'visibility') {
          step = 'visibility';
          return { stdout: 'CLICKED_BADGE3', stderr: '' };
        }
        return { stdout: 'VISIBLE', stderr: '' };
      }
      if (js.includes('DONE_READY')) return { stdout: 'AbCdEfGhIjK', stderr: '' };
      if (js.includes('ensureScheduleExpanded') || js.includes('clicked-radio')) {
        scheduleDateVal = formatted.studioDate;
        return { stdout: 'open', stderr: '' };
      }
      if (js.includes('#datepicker-trigger') && js.includes('innerText')) {
        return { stdout: scheduleDateVal, stderr: '' };
      }
      if (js.includes('hasDialogConfirm')) return { stdout: step === 'confirmed' ? 'CONFIRMED' : '', stderr: '' };
      if (js.includes("return 'yes'") && js.includes('#done-button')) return { stdout: '', stderr: '' };
      return { stdout: 'ok', stderr: '' };
    }
    throw new Error('Unexpected bsk cmd: ' + args.join(' '));
  };

  const result = await directBrowser.publishYoutubeViaBrowser({
    browser: 'ATX',
    youtubeChannelId: YT_CHANNEL_ID,
    file: clipPath,
    title: 'Kapdon Mein Patriarchy? | Manjeet Thakur',
    description: 'Stand-up clip.',
    tags: ['Manjeet Thakur'],
    categoryId: '24',
    scheduleDate: schedIso,
    run: mockRun
  });
  assert.equal(result.videoId, 'AbCdEfGhIjK');
  assert.equal(result.status, 'scheduled');
  assert.equal(result.scheduleDate, formatted.iso);
});

/** YouTube Studio in a few lines: `presses` says how many presses of "Schedule" the panel ignores, `closes` how often it closes without scheduling. */
function studio({ ignored = 0, closes = 0 } = {}) {
  const schedIso = new Date(2026, 11, 22, 19, 0, 0, 0).toISOString();
  const { studioDate } = directBrowser.formatLocalSchedule(schedIso);
  const state = { step: 'home', presses: 0, uploads: 0, visited: [], schedIso };
  const press = () => {
    state.presses++;
    if (ignored-- > 0) return;
    state.step = closes-- > 0 ? 'closed' : 'scheduled';
  };
  state.run = async args => {
    const [cmd] = args, js = args.at(-1) || '', out = stdout => ({ stdout, stderr: '' });
    if (cmd === 'navigate') { state.visited.push(js); return out('ok'); }
    if (cmd === 'sync') {
      const text = state.step === 'home' ? '@e1 button "Create"\n@e2 menuitem "Upload videos"' : state.step === 'visibility' ? `@e9 button "${studioDate}"\n@e10 button "Schedule"` : '';
      return out(JSON.stringify({ ctx: 'c1', obs: 'o1', observation: { text } }));
    }
    if (cmd === 'click') {
      if (args.includes('@e2')) { state.step = 'details'; state.uploads++; }
      if (args.includes('@e10')) press();
      return out('ok');
    }
    if (cmd !== 'evaluate') return out(cmd === 'dialog' ? '{}' : 'ok');
    if (js === 'location.href') return out(`https://studio.youtube.com/channel/${YT_CHANNEL_ID}`);
    if (js.includes('new DataTransfer()')) return out('OK:14');
    if (js.includes('window.__2pxChunks')) return out('1');
    if (js.includes('#title-textarea #textbox') && js.includes('youtu.be/')) return out('AbCdEfGhIjK');
    if (js.includes('CLICKED_BADGE3')) {
      if (state.step === 'visibility') return out('VISIBLE');
      state.step = 'visibility';
      return out('CLICKED_BADGE3');
    }
    if (js.includes('DONE_READY')) return out('AbCdEfGhIjK');
    if (js.includes('clicked-radio')) return out('open');
    if (js.includes('ytcp-video-metadata-visibility')) return out(state.step === 'scheduled' ? 'Visibility Scheduled' : 'Draft');
    if (js.includes('#datepicker-trigger') && js.includes('innerText')) return out(studioDate);
    if (js.includes('hasDialogConfirm')) return out({ visibility: 'OPEN', closed: 'CLOSED', scheduled: 'CONFIRMED' }[state.step] || '');
    if (js.includes("return 'yes'") && js.includes('#done-button')) return out('');
    if (js.includes('d.click()')) { press(); return out('ok'); }
    return out('ok');
  };
  return state;
}

async function scheduleIn(t, page) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), '2px-yt-panel-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'clip.mp4');
  await fs.writeFile(file, 'fake mp4 bytes');
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  t.mock.method(console, 'error', () => {});
  let over = false;
  const posted = directBrowser.publishYoutubeViaBrowser({
    browser: 'ATX', youtubeChannelId: YT_CHANNEL_ID, file, title: 'Coins', description: '', scheduleDate: page.schedIso, run: page.run
  }).finally(() => { over = true; });
  posted.catch(() => {});
  while (!over) {
    await new Promise(setImmediate);
    t.mock.timers.tick(500);
  }
  return posted;
}

test('YouTube scheduling presses "Schedule" again while the panel stays open', async t => {
  const page = studio({ ignored: 2 });
  const result = await scheduleIn(t, page);
  assert.equal(result.videoId, 'AbCdEfGhIjK');
  assert.equal(page.presses, 3);
  assert.equal(page.uploads, 1);
});

test('YouTube scheduling finishes a draft instead of calling it scheduled or uploading it again', async t => {
  const page = studio({ closes: 1 });
  const result = await scheduleIn(t, page);
  assert.equal(result.status, 'scheduled');
  assert.equal(page.step, 'scheduled');
  assert.equal(page.uploads, 1);
  assert.deepEqual(page.visited, ['https://studio.youtube.com/video/AbCdEfGhIjK/edit']);
});

test('YouTube scheduling goes to the open panel, not to the button behind it', async t => {
  const page = studio();
  const mock = page.run;
  const clicked = [], panel = new Set(['#step-badge-3', '#next-button']);
  let open = false;
  // The page's own scripts run here. "Review and publish" stays visible behind the panel, as it does in YouTube Studio.
  const document = {
    querySelectorAll: () => [],
    querySelector: list => {
      const id = list.split(',').map(part => part.trim()).find(part => part === '#review-and-publish' || (open && panel.has(part)));
      return id ? {
        closest: () => null, scrollIntoView() {}, hasAttribute: () => false, getAttribute: () => null,
        getBoundingClientRect: () => ({ width: 90, height: 36 }),
        click() {
          clicked.push(id);
          if (id === '#review-and-publish') open = true;
          if (id === '#step-badge-3') page.step = 'visibility';
        }
      } : null;
    }
  };
  const getComputedStyle = () => ({ display: 'block', visibility: 'visible', opacity: '1' });
  page.run = async args => {
    const js = args.at(-1) || '';
    if (args[0] === 'evaluate' && js.includes('CLICKED_BADGE3') && page.step !== 'visibility') return { stdout: String(vm.runInNewContext(js, { document, getComputedStyle })), stderr: '' };
    return mock(args);
  };
  const result = await scheduleIn(t, page);
  assert.equal(result.status, 'scheduled');
  assert.deepEqual(clicked, ['#review-and-publish', '#step-badge-3']);
});

test('YouTube scheduling that never takes effect says so in plain words', async t => {
  const page = studio({ closes: 9 });
  await assert.rejects(scheduleIn(t, page), err => {
    assert.equal(err.message, 'Timed out waiting for YouTube publish confirmation. The clip is saved as a draft in YouTube Studio.');
    return true;
  });
  assert.equal(page.uploads, 1);
});

test('A hidden page keeps drawing, and each frame runs once', async () => {
  const window = {
    requestAnimationFrame: () => 7, cancelAnimationFrame: () => {}, addEventListener: () => {}
  };
  const context = vm.createContext({ window, document: { hidden: true }, setTimeout, clearTimeout, performance, Event: class { preventDefault() {} }, Object, Map, String });
  assert.equal(vm.runInContext(directBrowser.BEFOREUNLOAD_SUPPRESS_JS, context), 'ok');
  vm.runInContext(directBrowser.BEFOREUNLOAD_SUPPRESS_JS, context); // a second visit changes nothing
  let drawn = 0, dropped = 0;
  window.requestAnimationFrame(() => { drawn++; });
  window.cancelAnimationFrame(window.requestAnimationFrame(() => { dropped++; }));
  await new Promise(done => setTimeout(done, 90));
  assert.deepEqual([drawn, dropped], [1, 0]);
});

test('Direct API uploads custom thumbnails for long-form YouTube videos and defers firstComment until live', async t => {
  const { root, open } = await setup(t);
  const log = fakeDirectApis(t);
  const thumbFile = path.join(root, 'clip_01_thumb.png');
  await fs.writeFile(thumbFile, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]));

  // Direct API: long-form upload attaches custom thumbnail and defers firstComment when scheduled
  const creds = {
    clientId: YT_CLIENT_ID, clientSecret: YT_CLIENT_SECRET,
    refreshToken: YT_REFRESH_TOKEN, channelId: YT_CHANNEL_ID
  };
  const futureIso = new Date(Date.now() + 86_400_000).toISOString();
  const scheduled = await directApi.publishYoutube(creds, {
    file: path.join(root, 'clip_01.mp4'),
    thumbnailFile: thumbFile,
    title: 'How Jet Engines Work',
    description: 'Deep dive.',
    firstComment: 'Which engine stage surprised you most?',
    scheduleDate: futureIso
  });
  assert.equal(scheduled.status, 'scheduled');
  assert.equal(log.ytThumbnails.length, 1);
  assert.equal(log.ytThumbnails[0].videoId, 'dQw4w9WgXcQ');
  assert.equal(log.ytComments.length, 0, 'scheduled private video must defer firstComment');
  assert.equal(scheduled.commentPosted, false);

  // Once live, postYoutubeFirstComment posts it cleanly
  const posted = await directApi.postYoutubeFirstComment(creds, {
    videoId: scheduled.videoId,
    firstComment: 'Which engine stage surprised you most?'
  });
  assert.equal(posted, true);
  assert.equal(log.ytComments.length, 1);
  assert.equal(log.ytComments[0].snippet.topLevelComment.snippet.textOriginal, 'Which engine stage surprised you most?');
});
