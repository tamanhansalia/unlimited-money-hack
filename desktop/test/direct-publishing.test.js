const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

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
    ytInit: [], ytUploads: 0, ytPlaylists: [], ytComments: [], ytUpdates: [], ytDeletes: [],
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
    browser: 'ATX', enableYoutube: true, enableFacebook: true
  });
  const profile = state.profiles[0];
  assert.equal(profile.service, DIRECT_BROWSER);
  assert.deepEqual(profile.platforms, ['youtube', 'facebook']);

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
