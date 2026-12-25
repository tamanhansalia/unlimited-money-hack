const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: sleep } = require('node:timers/promises');
const { test } = require('node:test');
const { createAutomation, checkProfile, channelUrl, defaultPostingTimes, nextSlot, openSlots, chooseSpreadSlots, engineMessage } = require('../src/main/automation');
const presets = require('../../engine/generation-presets.json');

const video = (id, title, multiple) => ({
  id, title, url: 'https://www.youtube.com/watch?v=' + id, channel: 'Comic', views: 500000,
  median: 100000, multiple, duration: 1200, source: 'channel'
});
const base = {
  name: 'Stand-up', niche: 'Hindi stand-up comedy', channels: ['@GauravKapoor'], keywords: [],
  provider: 'claude', videosPerRun: 2, repeatHours: 0,
  publish: { mode: 'schedule', profileId: 'pub-1', platforms: ['youtube'], times: ['19:00', '09:00'] }
};

async function setup(t, overrides = {}) {
  const storage = await fs.mkdtemp(path.join(os.tmpdir(), '2pixelhack-autopilot-test-'));
  const calls = { find: [], generate: [], publish: [], cancel: [] };
  const clips = [];
  const deps = {
    storage, presets,
    findVideos: async options => {
      calls.find.push(options);
      return { channels: [{ name: 'Comic', scanned: 30, median: 100000 }], warnings: [],
        videos: [video('aaaaaaaaaaa', 'First set', 5), video('bbbbbbbbbbb', 'Second set', 3), video('ccccccccccc', 'Third set', 2)] };
    },
    generate: async (jobId, source, ...rest) => {
      calls.generate.push([jobId, source, ...rest]);
      clips.push({ id: 'clip_' + jobId + '_01', jobId, status: 'ready', title: 'Clip of ' + source.slice(-11),
        description: 'Ek joke', tags: 'comedy', xPost: '', startSec: 10, packaging: { reviewIssues: [] } });
    },
    cancel: async jobId => { calls.cancel.push(jobId); return true; },
    listClips: async () => clips,
    accounts: async () => ({ activeId: 'other', profiles: [{ id: 'pub-1', name: 'Main', platforms: ['youtube', 'instagram'] }] }),
    publish: async (...args) => { calls.publish.push(args); },
    ...overrides
  };
  const automation = createAutomation(deps);
  t.after(async () => {
    await automation.suspend();
    await sleep(20);
    await fs.rm(storage, { recursive: true, force: true });
  });
  return { automation, calls, clips, storage };
}

async function settle(automation, id) {
  for (let i = 0; i < 200; i++) {
    const profile = (await automation.list()).profiles.find(item => item.id === id);
    if (!profile.state.running) return profile;
    await sleep(10);
  }
  throw new Error('The run did not finish.');
}

test('profiles are validated and normalised', () => {
  const profile = checkProfile({ ...base, channels: 'https://youtube.com/@GauravKapoor/videos\n@ZakirKhan\n\n' }, presets);
  assert.deepEqual(profile.channels, ['https://www.youtube.com/@GauravKapoor', 'https://www.youtube.com/@ZakirKhan']);
  assert.deepEqual(profile.publish.times, ['09:00', '19:00']);
  assert.equal(profile.clips, 'auto');
  assert.equal(profile.hook, true);
  assert.throws(() => checkProfile({ ...base, channels: [], keywords: [], niche: '' }, presets), /Enter a niche, channel, or YouTube search/);
  assert.throws(() => checkProfile({ ...base, minMinutes: 25, maxMinutes: 25 }, presets), /longest video/);
  assert.throws(() => checkProfile({ ...base, publish: { ...base.publish, platforms: [] } }, presets), /at least one platform/);
  assert.throws(() => checkProfile({ ...base, publish: { ...base.publish, profileId: '' } }, presets), /publishing profile/);
  assert.throws(() => checkProfile({ ...base, publish: { ...base.publish, times: ['25:00'] } }, presets), /posting time/);
  assert.throws(() => checkProfile({ ...base, publish: { ...base.publish, learn: true, platforms: ['instagram'] } }, presets),
    /Choose Schedule posts and YouTube/);
  assert.throws(() => checkProfile({ ...base, length: '10-13' }, presets), /clip length/);
  assert.throws(() => channelUrl('https://example.com/@someone'), /not a YouTube channel/);
  assert.throws(() => channelUrl('https://youtube.com/%E0'), /not a YouTube channel/);
  assert.equal(channelUrl('youtube.com/channel/UCkS7Vxu4PjM99w0Is6idjcg'), 'https://www.youtube.com/channel/UCkS7Vxu4PjM99w0Is6idjcg');
  assert.equal(checkProfile({ ...base, publish: { mode: 'review' } }, presets).publish.mode, 'review');
});

test('opt-in learning syncs only clips from its campaign and persists the matched Short', async t => {
  const accountId = 'account-a';
  const now = Date.parse('2026-11-23T12:00:00Z');
  const { storage, automation, calls, clips } = await setup(t, {
    now: () => now,
    accounts: async () => ({ profiles: [{ id: 'pub-1', name: 'Main', platforms: ['youtube'], accounts: { youtube: accountId } }] }),
    youtubeLearning: async (profileId, account, items) => {
      assert.equal(profileId, 'pub-1');
      assert.equal(account, accountId);
      assert.equal(items.length, 1);
      assert.equal(items[0].jobId, calls.generate[0][0]);
      return {
        posts: [{ postId: 'post1', clipId: items[0].id, title: items[0].title }],
        readPerformance: async () => ({ status: 'published', videoId: 'bbbbbbbbbbb', publishedAt: '2026-11-22T10:00:00Z',
          measuredAt: '2026-11-23T11:00:00Z', metrics: { views: 40, likes: 1, comments: 0 } })
      };
    }
  });
  clips.push({ id: 'unrelated', jobId: 'some-other-job', status: 'completed' });
  const { profiles: [profile] } = await automation.save({ ...base, videosPerRun: 1, publish: { ...base.publish, learn: true } });
  await automation.start(profile.id);
  await settle(automation, profile.id);
  const { profiles: [learned] } = await automation.syncLearning(profile.id);
  assert.equal(learned.state.lastError, '');
  assert.equal(learned.state.learning.daySamples, 1);
  assert.equal(learned.state.learning.posts[0].latest.views, 40);
  assert.ok(learned.state.insights, 'syncLearning returns updated insights');
  const stored = JSON.parse(await fs.readFile(path.join(storage, 'autopilot.json'), 'utf8'));
  assert.equal(stored.runs[profile.id].learning[0].posts[0].videoId, 'bbbbbbbbbbb');
  await automation.save({ ...profile, publish: { ...profile.publish, learn: false } });
  await assert.rejects(automation.syncLearning(profile.id), /Turn on YouTube performance/);
});

test('performance sync continues hourly for an opted-in campaign without running generation', async t => {
  const timers = new Map();
  let syncs = 0;
  let probes = 0;
  const { automation, calls } = await setup(t, {
    accounts: async () => ({ profiles: [{ id: 'pub-1', platforms: ['youtube'], accounts: { youtube: 'account-a' } }] }),
    youtubeLearning: async () => {
      syncs++;
      return { posts: [], checkAccess: async () => { probes++; }, readPerformance: async () => assert.fail('There are no posts to check') };
    },
    setTimer: (callback, delay) => {
      const timer = {};
      timers.set(timer, { callback, delay });
      return timer;
    },
    clearTimer: timer => timers.delete(timer)
  });
  const fire = async delay => {
    const [timer, entry] = [...timers].find(([, item]) => item.delay === delay);
    timers.delete(timer);
    await entry.callback();
  };
  await automation.save({ ...base, publish: { ...base.publish, learn: true } });
  await fire(15_000);
  await fire(3_600_000);
  assert.equal(syncs, 2);
  assert.equal(probes, 1, 'hourly sync does not repeat a successful access probe on an empty campaign');
  const [profile] = (await automation.list()).profiles;
  await automation.syncLearning(profile.id);
  assert.equal(probes, 2, 'a manual sync rechecks access');
  assert.equal(calls.find.length, 0);
  automation.suspend();
  assert.equal([...timers.values()].some(timer => timer.delay === 3_600_000), false);
});

test('an empty campaign surfaces Zernio access errors before the first post', async t => {
  let access = false;
  const { automation } = await setup(t, {
    accounts: async () => ({ profiles: [{ id: 'pub-1', platforms: ['youtube'], accounts: { youtube: 'account-a' } }] }),
    youtubeLearning: async () => ({
      posts: [], checkAccess: async () => {
        if (!access) throw new Error('Enable Analytics in Zernio.');
      }
    })
  });
  const [profile] = (await automation.save({ ...base, publish: { ...base.publish, learn: true } })).profiles;
  const disabled = (await automation.syncLearning(profile.id)).profiles[0].state.learning;
  assert.equal(disabled.accessVerifiedAt, null);
  assert.match(disabled.error, /Enable Analytics/);
  access = true;
  const enabled = (await automation.syncLearning(profile.id)).profiles[0].state.learning;
  assert.ok(enabled.accessVerifiedAt);
  assert.equal(enabled.tracked, 0);
  assert.equal(enabled.error, '');
});

test('reports a failed profile save and can retry after storage recovers', async t => {
  const { automation, storage } = await setup(t);
  const file = path.join(storage, 'autopilot.json');
  await automation.list();
  await fs.mkdir(file);
  await assert.rejects(automation.save(base), /Could not save Autopilot settings/);
  assert.deepEqual((await automation.list()).profiles, []);
  await fs.rmdir(file);
  const { profiles: [saved] } = await automation.save(base);
  assert.equal(saved.name, base.name);
  assert.equal(JSON.parse(await fs.readFile(file)).profiles[0].id, saved.id);
});

test('preserves unreadable settings and can reload a repaired file', async t => {
  const { automation, storage } = await setup(t);
  const file = path.join(storage, 'autopilot.json');
  await fs.writeFile(file, 'incomplete JSON');
  await assert.rejects(automation.list(), /Could not read Autopilot settings/);
  await assert.rejects(automation.save(base), /Could not read Autopilot settings/);
  assert.equal(await fs.readFile(file, 'utf8'), 'incomplete JSON');
  await fs.writeFile(file, '{"profiles":[],"runs":{}}');
  assert.deepEqual((await automation.list()).profiles, []);
});

test('posting slots skip taken times and keep a lead time', () => {
  const now = new Date(2026, 10, 23, 8, 50).getTime();
  const first = nextSlot(['09:00', '19:00'], [], now);
  assert.equal(first.getHours(), 19, '09:00 is inside the 20-minute lead time');
  const second = nextSlot(['09:00', '19:00'], [first.toISOString()], now);
  assert.equal(second.getDate(), 24);
  assert.equal(second.getHours(), 9);
});

test('engine errors are reduced to the line meant for people', () => {
  assert.equal(engineMessage(new Error('Traceback...\nValueError: x\nClip generation failed: No speech was detected.')), 'No speech was detected.');
  assert.equal(engineMessage(new Error('ERROR: [youtube] Video unavailable')), '[youtube] Video unavailable');
});

test('a scheduled run clips the top picks and books one slot per clip', async t => {
  const { automation, calls } = await setup(t);
  const { profiles: [profile] } = await automation.save(base);
  await automation.start(profile.id);
  const done = await settle(automation, profile.id);

  assert.equal(calls.find.length, 1);
  assert.deepEqual(calls.find[0].channels, ['https://www.youtube.com/@GauravKapoor']);
  assert.equal(calls.find[0].minDuration, 300);
  assert.deepEqual(calls.generate.map(call => call[1]), [
    'https://www.youtube.com/watch?v=aaaaaaaaaaa', 'https://www.youtube.com/watch?v=bbbbbbbbbbb'
  ]);
  const [jobId, , count, provider, language, seoProvider, length, options, origin] = calls.generate[0];
  assert.match(jobId, /^[a-f0-9]{32}$/);
  assert.deepEqual([count, provider, language, seoProvider, length], ['auto', 'claude', 'hi', 'claude', 'auto']);
  assert.deepEqual(options, { mode: 'auto', orientation: 'auto', layout: 'auto', subtitles: 'karaoke', niche: 'Hindi stand-up comedy',
    hook: true, fastProcessing: true, skipProtected: true });
  assert.deepEqual(origin, { label: 'First set', autopilot: 'Stand-up' });

  assert.equal(calls.publish.length, 2);
  const [clipId, platforms, details, profileId, firstSlot] = calls.publish[0];
  assert.equal(clipId, 'clip_' + jobId + '_01');
  assert.deepEqual(platforms, ['youtube']);
  assert.equal(details.title, 'Clip of aaaaaaaaaaa');
  assert.equal(details.niche, 'Hindi stand-up comedy');
  assert.equal(profileId, 'pub-1');
  assert.match(firstSlot, /^\d{4}-\d\d-\d\dT\d\d:\d\d:00Z$/);
  assert.notEqual(calls.publish[1][4], firstSlot);

  assert.equal(done.state.enabled, false, 'a run-once profile turns itself off');
  assert.equal(done.state.processed, 2);
  assert.equal(done.state.scheduled, 2);
  assert.deepEqual(done.state.clipJobs, calls.generate.map(([id]) => id));
  assert.ok(done.state.activity.some(item => /Scheduled “Clip of aaaaaaaaaaa”/.test(item.text)));

  // The next run skips videos it already clipped.
  await automation.start(profile.id);
  await settle(automation, profile.id);
  assert.deepEqual(calls.generate.slice(2).map(call => call[1]), ['https://www.youtube.com/watch?v=ccccccccccc']);
  assert.deepEqual(calls.find[1].exclude.sort(), ['aaaaaaaaaaa', 'bbbbbbbbbbb']);
});

test('a licensed 30–60-second profile schedules only verified exports in that range', async t => {
  const license = 'https://creativecommons.org/licenses/by/3.0/';
  let jobId;
  const { automation, calls } = await setup(t, {
    generate: async (id, source, count, provider, language, seoProvider, length, options) => {
      jobId = id;
      assert.equal(length, '30-60');
      assert.equal(options.creativeCommons, true);
    },
    listClips: async () => [
      { id: 'too-short', durationSec: 29.96, source: { license } },
      { id: 'in-range', durationSec: 30, source: { license } },
      { id: 'too-long', durationSec: 60.04, source: { license } },
      { id: 'unverified', durationSec: 45 }
    ].map(clip => ({ ...clip, jobId, status: 'ready', title: clip.id, packaging: { reviewIssues: [] } }))
  });
  const { profiles: [profile] } = await automation.save({ ...base, videosPerRun: 1, length: '30-60', creativeCommons: true });
  await automation.start(profile.id);
  const done = await settle(automation, profile.id);
  assert.equal(calls.find[0].creativeCommons, true);
  assert.deepEqual(calls.publish.map(([id]) => id), ['in-range']);
  assert.equal(done.state.scheduled, 1);
});

test('review mode keeps clips in the Library and a failed video does not stop the run', async t => {
  let attempt = 0;
  const { automation, calls } = await setup(t, {
    generate: async () => {
      attempt++;
      if (attempt === 1) throw new Error('Traceback\nClip generation failed: YouTube says this video is unavailable.');
    }
  });
  const { profiles: [profile] } = await automation.save({ ...base, publish: { mode: 'review' } });
  await automation.start(profile.id);
  const done = await settle(automation, profile.id);
  assert.equal(attempt, 2);
  assert.equal(calls.publish.length, 0);
  assert.ok(done.state.activity.some(item => item.level === 'error' && /unavailable/.test(item.text)));
  assert.equal(done.state.processed, 0, 'a failed or empty render is not counted as clipped');
  assert.match(done.state.lastError, /unavailable/);
  await automation.start(profile.id);
  await settle(automation, profile.id);
  assert.deepEqual(calls.find[1].exclude.sort(), ['aaaaaaaaaaa', 'bbbbbbbbbbb']);
});

test('stopping cancels the running job and keeps the profile off', async t => {
  let release;
  const { automation, calls } = await setup(t, {
    generate: () => new Promise((_resolve, reject) => { release = () => reject(new Error('CANCELLED')); })
  });
  const { profiles: [profile] } = await automation.save({ ...base, repeatHours: 24 });
  await automation.start(profile.id);
  for (let i = 0; i < 100 && !release; i++) await sleep(5);
  const { profiles: [active] } = await automation.list();
  assert.match(active.state.jobId, /^[a-f0-9]{32}$/);
  await automation.stop(profile.id);
  assert.deepEqual(calls.cancel, [active.state.jobId]);
  release();
  const done = await settle(automation, profile.id);
  assert.equal(done.state.enabled, false);
  assert.equal(done.state.nextRunAt, null);
  assert.equal(done.state.jobId, '');
  assert.equal(done.state.processed, 0, 'a stopped video is offered again next run');
});

test('repeating profiles arm the next run and resume after a restart', async t => {
  const { automation, storage } = await setup(t);
  const { profiles: [profile] } = await automation.save({ ...base, publish: { mode: 'review' }, repeatHours: 6 });
  await automation.start(profile.id);
  const done = await settle(automation, profile.id);
  assert.equal(done.state.enabled, true);
  const next = Date.parse(done.state.nextRunAt) - Date.parse(done.state.lastRunAt);
  assert.ok(Math.abs(next - 6 * 3600_000) < 2000);
  // Quitting waits on this promise, so the settings must be on disk once it resolves.
  await automation.suspend();
  assert.deepEqual((await fs.readdir(storage)).filter(name => name.endsWith('.tmp')), []);

  const restarted = createAutomation({
    storage, presets, findVideos: async () => ({ channels: [], videos: [], warnings: [] }),
    generate: async () => {}, cancel: async () => true, listClips: async () => [], accounts: async () => ({ profiles: [] }),
    publish: async () => {}
  });
  await restarted.resume();
  const [again] = (await restarted.list()).profiles;
  assert.equal(again.state.enabled, true);
  assert.equal(again.state.status, 'waiting');
  assert.ok(Date.parse(again.state.nextRunAt) > Date.now());
  assert.equal(restarted.active(), true);
  restarted.suspend();
});

test('a CLI or network failure pauses the run and keeps the video for next time', async t => {
  let attempts = 0;
  const { automation, calls } = await setup(t, {
    generate: async () => {
      attempts++;
      throw new Error('Traceback\nClip generation failed: Codex CLI failed. Check its version, sign-in and model access in a terminal, then retry.');
    }
  });
  const { profiles: [profile] } = await automation.save({ ...base, publish: { mode: 'review' } });
  await automation.start(profile.id);
  const done = await settle(automation, profile.id);
  assert.equal(attempts, 1, 'the second pick is not attempted with a broken CLI');
  assert.equal(done.state.processed, 0);
  assert.match(done.state.lastError, /Codex CLI failed/);
  assert.ok(done.state.activity.some(item => /Paused this run: .*will be tried again next run/.test(item.text)));
  assert.ok(!done.state.activity.some(item => /in the Library for review/.test(item.text)));

  await automation.start(profile.id);
  await settle(automation, profile.id);
  assert.deepEqual(calls.find[1].exclude, [], 'the paused video is eligible again');
});

test('a missing publishing profile is reported before research or rendering', async t => {
  const { automation, calls } = await setup(t, { accounts: async () => ({ profiles: [] }) });
  const { profiles: [profile] } = await automation.save({ ...base, videosPerRun: 1 });
  await automation.start(profile.id);
  const done = await settle(automation, profile.id);
  assert.equal(calls.publish.length, 0);
  assert.equal(calls.find.length, 0);
  assert.equal(calls.generate.length, 0);
  assert.ok(done.state.activity.some(item => /no longer exists/.test(item.text)));
});

test('Stop aborts live discovery and lets the profile start again', async t => {
  let first = true;
  let searching;
  const started = new Promise(resolve => { searching = resolve; });
  const { automation, calls } = await setup(t, {
    findVideos: (_options, { signal, onProgress }) => {
      if (!first) return { videos: [], channels: [], warnings: [], considered: 0 };
      first = false;
      onProgress('Checking matching videos · 2 of 12');
      searching();
      return new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('Search cancelled.')), { once: true }));
    }
  });
  const { profiles: [profile] } = await automation.save({ ...base, publish: { mode: 'review' } });
  await automation.start(profile.id);
  await started;
  assert.match((await automation.list()).profiles[0].state.detail, /2 of 12/);
  await automation.stop(profile.id);
  const stopped = await settle(automation, profile.id);
  assert.equal(stopped.state.lastError, '');
  assert.equal(calls.generate.length, 0);
  await automation.start(profile.id);
  const restarted = await settle(automation, profile.id);
  assert.match(restarted.state.activity[1].text, /No new videos/);
});

test('a run can recover finished clips or retry incomplete videos after interruption', async t => {
  const jobId = 'a'.repeat(32);
  const { storage, automation, calls, clips } = await setup(t);
  await fs.writeFile(path.join(storage, 'autopilot.json'), JSON.stringify({
    profiles: [{ ...checkProfile({ ...base, publish: { mode: 'review' } }, presets), id: 'resume' }],
    runs: {
      resume: {
        slots: [], activity: [], processed: {
          aaaaaaaaaaa: { jobId, at: 1, title: 'First set', done: false },
          bbbbbbbbbbb: { jobId: 'b'.repeat(32), at: 2, title: 'Second set', done: false }
        }
      }
    }
  }));
  clips.push({ id: `clip_${jobId}_01`, jobId, status: 'ready' });
  await automation.start('resume');
  const done = await settle(automation, 'resume');
  assert.deepEqual(calls.find[0].exclude, ['aaaaaaaaaaa']);
  assert.equal(calls.generate[0][1], 'https://www.youtube.com/watch?v=bbbbbbbbbbb');
  assert.ok(done.state.activity.some(item => /Recovered 1 clip/.test(item.text)));
});

test('restart during scheduling recovers the same clips and posting slot', async t => {
  const at = new Date(2026, 10, 23, 8, 0).getTime();
  let savedAtSubmission;
  let expectedDate;
  const first = await setup(t, { now: () => at,
    publish: async (_clip, _platforms, _copy, _target, date) => {
      savedAtSubmission = await fs.readFile(path.join(first.storage, 'autopilot.json'), 'utf8');
      expectedDate = date;
    }
  });
  const { profiles: [profile] } = await first.automation.save({ ...base, videosPerRun: 1 });
  await first.automation.start(profile.id);
  await settle(first.automation, profile.id);
  const interrupted = JSON.parse(savedAtSubmission);
  assert.equal(interrupted.runs[profile.id].processed.aaaaaaaaaaa.done, false);
  assert.equal(interrupted.bookings[0].pending, true);

  const second = await setup(t, { now: () => at + 30_000,
    findVideos: async () => ({ videos: [], channels: [], warnings: [] }) });
  second.clips.push(...first.clips);
  await fs.writeFile(path.join(second.storage, 'autopilot.json'), savedAtSubmission);
  await second.automation.start(profile.id);
  const resumed = await settle(second.automation, profile.id);
  assert.equal(second.calls.generate.length, 0);
  assert.equal(second.calls.publish.length, 1);
  assert.equal(second.calls.publish[0][0], first.clips[0].id);
  assert.equal(second.calls.publish[0][4], expectedDate);
  assert.equal(resumed.state.scheduled, 1);
});

test('two Autopilots share posting times and honor a partially accepted slot', async t => {
  const attempted = [];
  const { automation } = await setup(t, {
    accounts: async () => ({ profiles: [
      { id: 'pub-1', platforms: ['youtube', 'instagram'], accounts: { youtube: 'shared-channel', instagram: 'instagram' } },
      { id: 'pub-alias', platforms: ['youtube'], accounts: { youtube: 'shared-channel' } }
    ] }),
    publish: async (_id, _platforms, _details, _profile, date) => {
      attempted.push(date);
      if (attempted.length === 1) throw Object.assign(new Error('Instagram did not accept the clip.'), {
        scheduledDates: [date], bookings: [{ date, accountId: 'shared-channel' }]
      });
      return { scheduledDates: [date] };
    }
  });
  const { profiles: [one, two] } = await automation.save({ ...base, name: 'First', videosPerRun: 1,
    publish: { ...base.publish, platforms: ['youtube', 'instagram'] } })
    .then(() => automation.save({ ...base, name: 'Second', videosPerRun: 1, publish: { ...base.publish, profileId: 'pub-alias' } }));
  await automation.start(one.id);
  const first = await settle(automation, one.id);
  await automation.remove(one.id);
  await automation.start(two.id);
  const second = await settle(automation, two.id);
  assert.equal(new Set(attempted).size, 2);
  assert.equal(first.state.scheduled, 1);
  assert.equal(second.state.scheduled, 1);
});

test('a replaced destination stops a saved Autopilot before it clips anything', async t => {
  let youtube = 'original-channel';
  const { automation, calls } = await setup(t, {
    accounts: async () => ({ profiles: [{ id: 'pub-1', platforms: ['youtube'], accounts: { youtube } }] })
  });
  const { profiles: [profile] } = await automation.save(base);
  youtube = 'replacement-channel';
  await automation.start(profile.id);
  const run = await settle(automation, profile.id);
  assert.match(run.state.lastError, /A publishing destination changed/);
  assert.equal(calls.generate.length, 0);
  assert.equal(calls.publish.length, 0);
});

test('one large batch stays inside the seven-day scheduling window', async t => {
  const at = new Date(2026, 10, 23, 8, 0).getTime();
  const generated = Array.from({ length: 10 }, (_, i) => ({
    id: `clip-${i}`, title: `Clip ${i}`, status: 'ready', packaging: { reviewIssues: [] }
  }));
  const { automation, calls } = await setup(t, { now: () => at,
    generate: async jobId => generated.forEach(clip => { clip.jobId = jobId; }), listClips: async () => generated });
  const { profiles: [profile] } = await automation.save({ ...base, videosPerRun: 1, publish: { ...base.publish, times: ['19:00'] } });
  await automation.start(profile.id);
  const run = await settle(automation, profile.id);
  assert.equal(calls.publish.length, 7);
  assert.equal(run.state.scheduled, 7);
  assert.ok(run.state.activity.some(item => /remaining clips are in the Library/.test(item.text)));
});

test('niche-only discovery schedules clips that passed their publishing checks', async t => {
  let jobId;
  const { automation, calls } = await setup(t, {
    generate: async id => { jobId = id; },
    listClips: async () => [
      { id: 'passed', packaging: { reviewIssues: [] } },
      { id: 'weak', packaging: { reviewIssues: ['Give three viewer searches.'] } },
      { id: 'incomplete' }
    ].map(clip => ({ ...clip, jobId, title: clip.id, status: 'ready' }))
  });
  const { profiles: [profile] } = await automation.save({ ...base, videosPerRun: 1, channels: [], keywords: [] });
  await automation.start(profile.id);
  const done = await settle(automation, profile.id);
  assert.deepEqual(calls.find[0].keywords, [profile.niche]);
  assert.deepEqual(calls.publish.map(([id]) => id), ['passed']);
  assert.ok(done.state.activity.some(item => /Kept “weak” for review.*three viewer searches/.test(item.text)));
  assert.ok(done.state.activity.some(item => /“incomplete”.*publishing checks did not complete/.test(item.text)));
});

test('forwards the listed-channels setting to keyword discovery', async t => {
  const { automation, calls } = await setup(t);
  const { profiles: [profile] } = await automation.save({
    ...base, listedChannelsOnly: true, keywords: ['Hindi crowd work'], publish: { mode: 'review' }
  });
  await automation.start(profile.id);
  await settle(automation, profile.id);
  assert.equal(profile.listedChannelsOnly, true);
  assert.equal(calls.find[0].listedChannelsOnly, true);
  assert.deepEqual(calls.find[0].keywords, ['Hindi crowd work']);
  assert.throws(() => checkProfile({ ...profile, channels: [] }, presets), /Add a channel/);
});

test('smart posting times book the hour the channel history favours and fall back to the set times', async t => {
  const now = new Date(2026, 10, 26, 6, 0).getTime();
  const local = (daysAgo, hour) => new Date(2026, 10, 26 - daysAgo, hour, 0).toISOString();
  const history = [];
  for (let day = 3; day < 21; day++) {
    history.push({ publishedAt: local(day, 9), views: 1000 }, { publishedAt: local(day, 19), views: 2600 });
  }
  let reads = 0;
  let fail = false;
  const { automation, calls } = await setup(t, {
    now: () => now,
    accounts: async () => ({ profiles: [{ id: 'pub-1', name: 'Main', platforms: ['youtube'], accounts: { youtube: 'yt-1' } }] }),
    youtubeHistory: async (profileId, accountId) => {
      reads++;
      assert.deepEqual([profileId, accountId], ['pub-1', 'yt-1']);
      if (fail) throw new Error('Enable Analytics for this account in Zernio, then sync again.');
      return history;
    },
    findVideos: async options => {
      calls.find.push(options);
      return { channels: [], warnings: [], videos: [video('aaaaaaaaaaa', 'First set', 5)],
        pattern: { name: 'The Mistake', count: 3, of: 4, examples: ['The mistake every​ groom makes'] } };
    }
  });
  const { profiles: [profile] } = await automation.save({ ...base, videosPerRun: 1,
    publish: { ...base.publish, times: ['09:00'], smartTimes: true } });
  assert.equal(profile.publish.smartTimes, true);
  assert.equal(checkProfile({ ...base, publish: { mode: 'review', smartTimes: true } }, presets).publish.smartTimes, false,
    'smart times need scheduled YouTube posts');

  await automation.start(profile.id);
  const done = await settle(automation, profile.id);
  assert.equal(new Date(calls.publish[0][4]).getHours(), 19, 'the post is booked at the learned hour');
  assert.deepEqual(done.state.timing.times, ['19:00']);
  assert.equal(done.state.timing.learned, true);
  assert.ok(done.state.activity.some(item => /09:00 moved to 19:00/.test(item.text)));
  assert.ok(done.state.activity.some(item => /3 of 4 breakout uploads use “The Mistake” titles/.test(item.text)));
  assert.deepEqual(calls.generate[0][7].trend, { formula: 'The Mistake', examples: ['The mistake every groom makes'] });

  // The history is read once a day, not on every run.
  await automation.start(profile.id);
  await settle(automation, profile.id);
  assert.equal(reads, 1);

  // A changed base time invalidates the learned result. A failed read keeps the person's times.
  fail = true;
  await automation.save({ ...profile, publish: { ...profile.publish, times: ['08:30'] } });
  await automation.start(profile.id);
  const fallback = await settle(automation, profile.id);
  assert.equal(reads, 2);
  assert.equal(fallback.state.timing.learned, false);
  assert.deepEqual(fallback.state.timing.times, ['08:30']);
  assert.match(fallback.state.timing.error, /Enable Analytics/);
  assert.ok(fallback.state.activity.some(item => /Could not read the channel’s posting history/.test(item.text)));
});

test('daily schedule presets, validation, and rolling slot windows stay consistent', () => {
  for (let count = 1; count <= 8; count++) {
    const times = defaultPostingTimes(count);
    assert.equal(times.length, count);
    assert.deepEqual(times, [...new Set(times)].sort());
    const mins = times.map(t => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5)));
    for (let i = 0; i < mins.length; i++) {
      const next = i + 1 < mins.length ? mins[i + 1] : mins[0] + 24 * 60;
      assert.ok(next - mins[i] >= 120, `${count}/day preset stays at least 2 hours apart`);
    }
  }
  const daily = checkProfile({ ...base, videosPerRun: 10, publish: { ...base.publish, times: undefined, postsPerDay: 5, fillDaily: true, queueDays: 2 } }, presets);
  assert.deepEqual(daily.publish.times, ['09:00', '12:00', '15:00', '18:00', '21:00']);
  assert.equal(daily.publish.fillDaily, true);
  assert.equal(daily.publish.queueDays, 2);
  assert.equal(daily.videosPerRun, 10);
  assert.equal(checkProfile({ ...base, publish: { mode: 'review', fillDaily: true } }, presets).publish.fillDaily, false);
  assert.throws(() => checkProfile({ ...base, publish: { ...base.publish, queueDays: 0 } }, presets), /1 to 7 days/);
  assert.throws(() => checkProfile({ ...base, publish: { ...base.publish, queueDays: 8 } }, presets), /1 to 7 days/);

  const times5 = defaultPostingTimes(5);
  const at800 = new Date(2026, 10, 23, 8, 0).getTime();
  assert.equal(openSlots(times5, [], at800, 1).length, 5);
  assert.equal(openSlots(times5, [], at800, 2).length, 10);
  // Even inside the 20-minute lead time of 09:00, a 1-day rolling window still finds 5 slots.
  const at850 = new Date(2026, 10, 23, 8, 50).getTime();
  const rolling = openSlots(times5, [], at850, 1);
  assert.equal(rolling.length, 5);
  assert.deepEqual(rolling.map(slot => [slot.getDate(), slot.getHours()]), [[23, 12], [23, 15], [23, 18], [23, 21], [24, 9]]);
});

test('daily 5 Shorts/day mode works with all YouTube skills, replaces failed clips, and skips when full', async t => {
  const now = new Date(2026, 10, 26, 8, 0).getTime();
  const local = (daysAgo, hour) => new Date(2026, 10, 26 - daysAgo, hour, 0).toISOString();
  const history = [];
  for (let day = 3; day < 21; day++) {
    history.push(
      { publishedAt: local(day, 9), views: 900 },
      { publishedAt: local(day, 12), views: 1000 },
      { publishedAt: local(day, 15), views: 1000 },
      { publishedAt: local(day, 18), views: 1100 },
      { publishedAt: local(day, 21), views: 1100 },
      { publishedAt: local(day, 23), views: 2600 }
    );
  }
  const sourceVideos = Array.from({ length: 6 }, (_, i) => video(`vid0000000${i}`, `Comic Set ${i + 1}`, 4 - i * 0.3));
  let genIndex = 0;
  const { automation, calls, clips } = await setup(t, {
    now: () => now,
    accounts: async () => ({ profiles: [{ id: 'pub-1', name: 'Main', platforms: ['youtube'], accounts: { youtube: 'yt-1' } }] }),
    youtubeHistory: async () => history,
    findVideos: async options => {
      calls.find.push(options);
      return {
        channels: [{ name: 'Comic', scanned: 30, median: 100000 }], warnings: [],
        videos: sourceVideos,
        pattern: { name: 'The Question', count: 4, of: 5, examples: ['Why did the waiter freeze?'] }
      };
    },
    generate: async (jobId, source, count, ...rest) => {
      calls.generate.push([jobId, source, count, ...rest]);
      genIndex++;
      if (genIndex === 1) {
        // Video 1 produces 1 passing clip and 1 clip that fails YouTube SEO/packaging checks.
        clips.push(
          { id: `clip_${jobId}_01`, jobId, status: 'ready', title: 'Waiter twist', description: 'Desc', tags: 'comedy', xPost: '',
            startSec: 10, durationSec: 40, hookShown: true, createdAt: now + 1,
            packaging: { titleScore: 92, titleIssues: [], reviewIssues: [] } },
          { id: `clip_${jobId}_02`, jobId, status: 'ready', title: 'Weak clip', description: 'Desc', tags: 'comedy', xPost: '',
            startSec: 80, durationSec: 40, hookShown: true, createdAt: now + 2,
            packaging: { titleScore: 55, titleIssues: ['vague'], reviewIssues: ['Give three viewer searches.'] } }
        );
      } else {
        for (let k = 1; k <= count; k++) {
          clips.push({
            id: `clip_${jobId}_0${k}`, jobId, status: 'ready', title: `Set ${genIndex} joke ${k}`, description: 'Desc', tags: 'comedy', xPost: '',
            startSec: k * 30, durationSec: 42, hookShown: true, createdAt: now + genIndex * 10 + k,
            packaging: { titleScore: 90, titleIssues: [], reviewIssues: [] }
          });
        }
      }
    }
  });
  // Even with videosPerRun: 1, fillDaily pulls enough videos to fill all 5 daily slots.
  const { profiles: [profile] } = await automation.save({
    ...base, videosPerRun: 1, clips: 2, repeatHours: 24,
    publish: { ...base.publish, times: defaultPostingTimes(5), smartTimes: true, fillDaily: true, queueDays: 1 }
  });
  await automation.start(profile.id);
  const done = await settle(automation, profile.id);

  assert.equal(calls.generate.length, 3, 'stops after 3 videos once 5 passing clips fill all 5 slots');
  assert.deepEqual(calls.generate.map(call => call[2]), [2, 2, 2]);
  // Every video receives the yt-viral breakout pattern, and later videos receive earlier clips' titles.
  assert.equal(calls.generate[0][7].trend.formula, 'The Question');
  assert.equal(calls.generate[2][7].trend.formula, 'The Question');
  assert.ok(calls.generate[1][7].recentTitles.includes('Waiter twist'));

  assert.equal(calls.publish.length, 5);
  assert.deepEqual(calls.publish.map(call => new Date(call[4]).getHours()).sort((a, b) => a - b), [12, 15, 18, 21, 23],
    'books all 5 learned yt-plan posting hours');
  // Phase 3 source spreading: Video 2's two clips (indices 1 and 2) are not booked in adjacent slots.
  assert.deepEqual(calls.publish.map(call => new Date(call[4]).getHours()), [12, 15, 21, 18, 23]);
  assert.equal(done.state.scheduled, 5);
  assert.equal(done.state.scheduledToday, 5);
  assert.equal(done.state.dailyTarget, 5);
  assert.equal(done.state.queueDays, 1);
  assert.ok(done.state.insights, 'yt-audit insights still run after a daily-fill batch');
  assert.ok(done.state.activity.some(item => /Kept “Weak clip” for review/.test(item.text)));
  assert.ok(done.state.activity.some(item => /Schedule filled: 5 Shorts\/day booked for the next 1 day/.test(item.text)));

  // Running again while the 1-day queue is full skips discovery and generation completely.
  await automation.start(profile.id);
  const skipped = await settle(automation, profile.id);
  assert.equal(calls.find.length, 1);
  assert.equal(calls.generate.length, 3);
  assert.ok(skipped.state.activity.some(item => /All 5 daily posting times for the next 1 day are booked/.test(item.text)));
});

test('2-day buffer caps the final clip request and tops up only the new day after 24 hours', async t => {
  let currentNow = new Date(2026, 10, 26, 8, 0).getTime();
  const sourceVideos = Array.from({ length: 10 }, (_, i) => video(`buf0000000${i}`, `Buffer Set ${i + 1}`, 3));
  const { automation, calls, clips } = await setup(t, {
    now: () => currentNow,
    findVideos: async options => {
      calls.find.push(options);
      const excluded = new Set(options.exclude || []);
      return { channels: [], warnings: [], videos: sourceVideos.filter(item => !excluded.has(item.id)) };
    },
    generate: async (jobId, source, count) => {
      calls.generate.push([jobId, source, count]);
      for (let k = 1; k <= count; k++) {
        clips.push({
          id: `clip_${jobId}_0${k}`, jobId, status: 'ready', title: `${source.slice(-4)} #${k}`,
          description: 'Desc', tags: 'comedy', xPost: '', startSec: k * 20,
          packaging: { titleScore: 90, titleIssues: [], reviewIssues: [] }
        });
      }
    }
  });
  const { profiles: [profile] } = await automation.save({
    ...base, videosPerRun: 2, clips: 3, repeatHours: 0,
    publish: { ...base.publish, times: defaultPostingTimes(5), fillDaily: true, queueDays: 2 }
  });

  // Day 1: 10 open slots (5 today + 5 tomorrow). Requests 3, 3, 3, then caps the 4th video at 1.
  await automation.start(profile.id);
  const day1 = await settle(automation, profile.id);
  assert.deepEqual(calls.generate.map(call => call[2]), [3, 3, 3, 1]);
  assert.equal(calls.publish.length, 10);
  assert.equal(day1.state.scheduledToday, 5);
  assert.equal(day1.state.scheduled, 10);

  // Day 2 (+24h): Day 1's 5 posts went out, Day 2's 5 are booked, so only Day 3's 5 slots need filling (3 + 2).
  currentNow += 24 * 3_600_000;
  await automation.start(profile.id);
  const day2 = await settle(automation, profile.id);
  assert.deepEqual(calls.generate.slice(4).map(call => call[2]), [3, 2]);
  assert.equal(calls.publish.length, 15);
  assert.equal(day2.state.scheduledToday, 5);
  assert.equal(day2.state.scheduled, 10);
});

test('daily fill warns clearly when source videos run out before all slots are booked', async t => {
  const now = new Date(2026, 10, 26, 8, 0).getTime();
  const { automation, calls } = await setup(t, {
    now: () => now,
    findVideos: async options => {
      calls.find.push(options);
      return { channels: [], warnings: [], videos: [video('only0000001', 'Only One', 3), video('only0000002', 'Only Two', 2)] };
    }
  });
  const { profiles: [profile] } = await automation.save({
    ...base, videosPerRun: 1, clips: 1, repeatHours: 0,
    publish: { ...base.publish, times: defaultPostingTimes(5), fillDaily: true, queueDays: 1 }
  });
  await automation.start(profile.id);
  const done = await settle(automation, profile.id);
  assert.equal(calls.publish.length, 2);
  assert.equal(done.state.scheduledToday, 2);
  assert.ok(done.state.activity.some(item => /Scheduled 2 Shorts; 3 posting slots still open for the next 1 day/.test(item.text)));
});

test('auto timing explores new hours, spreads clips within each day, and auto-optimizes with 1-click revert', async t => {
  const at = new Date(2026, 10, 26, 8, 0).getTime();
  const times5 = defaultPostingTimes(5);
  const twoDayOpen = openSlots(times5, [], at, 2);
  const spread = chooseSpreadSlots(twoDayOpen, [], 3, 'vidA');
  assert.equal(spread.length, 3);
  assert.deepEqual(spread.map(slot => [slot.getDate(), slot.getHours()]), [[26, 9], [26, 15], [26, 21]],
    'fills today first while spacing clips from one source non-adjacently');

  // Auto timing enables smartTimes automatically; autoOptimize requires schedule + YouTube + learn.
  const autoChecked = checkProfile({ ...base, publish: { ...base.publish, timingMode: 'auto', smartTimes: false, learn: true, autoOptimize: true } }, presets);
  assert.equal(autoChecked.publish.timingMode, 'auto');
  assert.equal(autoChecked.publish.smartTimes, true);
  assert.equal(autoChecked.publish.autoOptimize, true);
  assert.throws(() => checkProfile({ ...base, publish: { ...base.publish, learn: false, autoOptimize: true } }, presets),
    /Collect YouTube performance/);

  // End-to-end Phase 4: baseline -> experiment 50/50 split -> adopt winner -> 1-click revert.
  let currentNow = at;
  const viewsByClip = new Map();
  let videoCounter = 0;
  const { automation, calls, clips } = await setup(t, {
    now: () => currentNow,
    accounts: async () => ({ profiles: [{ id: 'pub-1', name: 'Main', platforms: ['youtube'], accounts: { youtube: 'yt-1' } }] }),
    findVideos: async options => {
      calls.find.push(options);
      const excluded = new Set(options.exclude || []);
      const batch = Array.from({ length: 12 }, (_, i) => video(`opt000000${String(i).padStart(2, '0')}`, `Opt Set ${i + 1}`, 3))
        .filter(item => !excluded.has(item.id));
      return { channels: [], warnings: [], videos: batch };
    },
    generate: async (jobId, source, count, provider, language, seoProvider, length, options) => {
      calls.generate.push([jobId, source, count, provider, language, seoProvider, length, options]);
      videoCounter++;
      const durationSec = 45;
      for (let k = 1; k <= count; k++) {
        const id = `clip_${jobId}_0${k}`;
        viewsByClip.set(id, options?.subtitles === 'punch' ? 320 : 120);
        clips.push({
          id, jobId, status: 'ready', title: `Clip ${videoCounter}-${k}`, description: 'Desc', tags: 'comedy', xPost: '',
          startSec: k * 20, durationSec, hookShown: true, createdAt: currentNow + videoCounter * 10 + k,
          packaging: { titleScore: 92, titleIssues: [], reviewIssues: [], alternatives: [] }
        });
      }
    },
    youtubeLearning: async (_profileId, _accountId, items) => ({
      posts: items.map(clip => ({ postId: 'post-' + clip.id, clipId: clip.id, title: clip.title, durationSec: clip.durationSec, hookShown: true })),
      checkAccess: async () => {},
      readPerformance: async postId => {
        const clipId = postId.replace(/^post-/, '');
        return {
          status: 'published', videoId: 'y' + clipId.slice(-10).padStart(10, '0'),
          publishedAt: new Date(currentNow - 30 * 3_600_000).toISOString(),
          measuredAt: new Date(currentNow - 3_600_000).toISOString(),
          metrics: { views: viewsByClip.get(clipId) || 120, likes: 10, comments: 1 }
        };
      }
    })
  });

  const { profiles: [profile] } = await automation.save({
    ...base, videosPerRun: 4, clips: 1, length: '30-60', subtitles: 'karaoke', repeatHours: 0,
    publish: { ...base.publish, times: times5, timingMode: 'auto', learn: true, autoOptimize: true, fillDaily: false, queueDays: 7 }
  });

  // Run 1 creates 4 baseline clips (30-60s). Syncing establishes the baseline and launches the captions test without changing 30-60s length.
  await automation.start(profile.id);
  await settle(automation, profile.id);
  const afterBaseline = (await automation.syncLearning(profile.id)).profiles[0];
  assert.equal(afterBaseline.state.optimization.active.field, 'subtitles');
  assert.equal(afterBaseline.state.optimization.active.toLabel, 'Punch captions');

  // Runs 2 & 3 produce 8 clips split 50/50 between punch (variant) and karaoke (baseline), all keeping 30-60s length.
  await automation.start(profile.id);
  await settle(automation, profile.id);
  await automation.start(profile.id);
  await settle(automation, profile.id);
  const expCalls = calls.generate.slice(4, 12);
  assert.ok(expCalls.every(call => call[6] === '30-60'), 'auto-optimize never shortens 30-60s clips to 15-30s');
  assert.equal(expCalls.filter(call => call[7]?.subtitles === 'punch').length, 4);
  assert.equal(expCalls.filter(call => call[7]?.subtitles === 'karaoke').length, 4);

  // Sync performance (2 calls since POSTS_PER_SYNC=6): evaluates the 8 experiment clips and adopts Punch captions!
  await automation.syncLearning(profile.id);
  const adopted = (await automation.syncLearning(profile.id)).profiles[0];
  assert.equal(adopted.length, '30-60');
  assert.equal(adopted.subtitles, 'punch', 'auto-optimize updates the live profile to the winning caption style');
  const decision = adopted.state.optimization.decisions.find(item => item.field === 'subtitles');
  assert.equal(decision.status, 'applied');
  assert.ok(adopted.state.activity.some(item => /Auto-optimize adopted Punch captions/.test(item.text)));

  // 1-click revert restores Karaoke captions and marks the decision reverted.
  const reverted = (await automation.revertOptimization(profile.id, decision.id)).profiles[0];
  assert.equal(reverted.subtitles, 'karaoke');
  assert.equal(reverted.state.optimization.decisions.find(item => item.id === decision.id).status, 'reverted');
  assert.ok(reverted.state.activity.some(item => /Reverted auto-optimize change back to Karaoke captions/.test(item.text)));
});

test('5 Shorts/day fills today first and respects pre-existing bookings at other hours', async t => {
  const times5 = defaultPostingTimes(5); // 09:00, 12:00, 15:00, 18:00, 21:00
  const monNoon = new Date(2026, 10, 30, 11, 45).getTime();

  // Regression: 3 clips generated at 11:45 AM with a 3-day queue MUST fill Mon's 3 remaining slots (15, 21, 18), not scatter across 3 dates!
  const { automation, calls, clips } = await setup(t, {
    now: () => monNoon,
    findVideos: async () => ({ channels: [], warnings: [], videos: [video('aakash00001', 'Single Set', 2)] }),
    generate: async jobId => {
      for (let k = 1; k <= 3; k++) {
        clips.push({
          id: `clip_${jobId}_0${k}`, jobId, status: 'ready', title: `Joke ${k}`, description: 'Desc', tags: 'comedy', xPost: '',
          startSec: k * 40, durationSec: 42, hookShown: true, packaging: { titleScore: 94, titleIssues: [], reviewIssues: [] }
        });
      }
    }
  });
  const { profiles: [profile] } = await automation.save({
    ...base, videosPerRun: 1, clips: 'auto', repeatHours: 0,
    publish: { ...base.publish, times: times5, timingMode: 'auto', fillDaily: true, queueDays: 3 }
  });
  await automation.start(profile.id);
  const done = await settle(automation, profile.id);
  assert.equal(calls.publish.length, 3);
  assert.deepEqual(calls.publish.map(call => [new Date(call[4]).getDate(), new Date(call[4]).getHours()]),
    [[30, 15], [30, 21], [30, 18]], 'all 3 clips fill today instead of jumping to future dates');
  assert.equal(done.state.scheduledToday, 3);

  // Regression: legacy 19:00 bookings on Mon/Tue/Wed count toward the 5/day cap and suppress colliding 18:00 slots.
  const legacy = [
    new Date(2026, 10, 30, 19, 0).toISOString(),
    new Date(2026, 11, 1, 19, 0).toISOString(),
    new Date(2026, 11, 2, 19, 0).toISOString()
  ];
  const slots = openSlots(times5, legacy, monNoon, 3);
  const byDate = new Map();
  for (const slot of slots) {
    const key = slot.getDate();
    if (!byDate.has(key)) byDate.set(key, []);
    byDate.get(key).push(slot.getHours());
  }
  assert.deepEqual(byDate.get(30), [15, 21], 'Mon skips 18:00 because 19:00 is already booked 1 hour later');
  assert.deepEqual(byDate.get(1), [9, 12, 15, 21], 'Tue gets exactly 4 open slots (+ existing 19:00 = 5 total)');
  assert.deepEqual(byDate.get(2), [9, 12, 15, 21], 'Wed gets exactly 4 open slots (+ existing 19:00 = 5 total)');
});

test('rescheduling a booked post frees the old Autopilot slot and reserves the new one', async t => {
  const start = new Date(2026, 7, 10, 10, 0, 0).getTime();
  const { automation, calls } = await setup(t, { now: () => start });
  const { profiles: [profile] } = await automation.save({
    ...base,
    videosPerRun: 1,
    clips: 1,
    repeatHours: 0,
    publish: { ...base.publish, times: ['19:00'], fillDaily: false }
  });
  await automation.start(profile.id);
  await settle(automation, profile.id);
  assert.equal(calls.publish.length, 1);
  const [clipId, , , , firstSlot] = calls.publish[0];
  const dayOne19 = new Date(2026, 7, 10, 19, 0, 0).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const dayTwo19 = new Date(2026, 7, 11, 19, 0, 0).toISOString().replace(/\.\d{3}Z$/, 'Z');
  assert.equal(firstSlot, dayOne19);

  // Move day 1's 19:00 clip to day 2's 19:00 slot.
  const changed = await automation.rescheduleBooking({
    clipId, accountId: 'yt-1', previousScheduleDate: firstSlot, scheduleDate: dayTwo19, status: 'scheduled'
  });
  assert.equal(changed, true);

  const afterMove = (await automation.list()).profiles[0];
  assert.equal(afterMove.state.scheduledToday, 0, 'today slot was freed');
  assert.equal(afterMove.state.scheduled, 1, 'future slot is counted');

  // Next Autopilot run books the freed day-1 19:00 slot and skips day-2 19:00!
  await automation.start(profile.id);
  await settle(automation, profile.id);
  assert.equal(calls.publish.length, 2);
  assert.equal(calls.publish[1][4], dayOne19);

  // Publishing the moved clip immediately clears it from future upcoming slots.
  await automation.rescheduleBooking({
    clipId, accountId: 'yt-1', previousScheduleDate: dayTwo19, scheduleDate: new Date(start).toISOString(), status: 'published'
  });
  const afterPublishNow = (await automation.list()).profiles[0];
  assert.equal(afterPublishNow.state.scheduled, 1, 'only the remaining scheduled clip is upcoming');
});

test('fillDaily with auto clip count spreads clips across multiple sources instead of monopolizing with one video', async t => {
  const start = new Date(2026, 10, 26, 8, 0, 0).getTime();
  const sources = [
    video('src00000001', 'Comic One', 5),
    video('src00000002', 'Comic Two', 4),
    video('src00000003', 'Comic Three', 3),
    video('src00000004', 'Comic Four', 2)
  ];
  const { automation, calls, clips } = await setup(t, {
    now: () => start,
    accounts: async () => ({ profiles: [{ id: 'pub-1', name: 'Main', platforms: ['youtube'], accounts: { youtube: 'yt-1' } }] }),
    findVideos: async () => ({ channels: [], warnings: [], videos: sources }),
    generate: async (jobId, source, count) => {
      calls.generate.push([jobId, source, count]);
      for (let k = 1; k <= count; k++) {
        clips.push({
          id: `clip_${jobId}_0${k}`, jobId, status: 'ready', title: `${source.slice(-4)} #${k}`,
          description: 'Desc', tags: 'comedy', xPost: '', startSec: k * 20,
          packaging: { titleScore: 90, titleIssues: [], reviewIssues: [] }
        });
      }
    }
  });
  const { profiles: [profile] } = await automation.save({
    ...base, videosPerRun: 2, clips: 'auto', repeatHours: 0,
    publish: { ...base.publish, times: ['09:00', '16:00', '19:00'], fillDaily: true, queueDays: 2 }
  });
  await automation.start(profile.id);
  const done = await settle(automation, profile.id);
  // 6 open slots across 4 picks -> capped by ceil(remainingSlots/remainingPicks) so all 4 distinct sources participate.
  assert.deepEqual(calls.generate.map(call => call[2]), [2, 2, 1, 1]);
  assert.equal(calls.publish.length, 6);
  assert.equal(done.state.scheduled, 6);
});

test('releaseBooking frees a cancelled post slot and marks unpublished learning entries cancelled', async t => {
  const start = new Date(2026, 7, 10, 10, 0, 0).getTime();
  const { automation, calls } = await setup(t, { now: () => start });
  const { profiles: [profile] } = await automation.save({
    ...base, videosPerRun: 1, clips: 1, repeatHours: 0,
    publish: { ...base.publish, times: ['19:00'], fillDaily: false }
  });
  await automation.start(profile.id);
  await settle(automation, profile.id);
  const [clipId, , , , slot] = calls.publish[0];
  assert.equal((await automation.list()).profiles[0].state.scheduled, 1);

  const released = await automation.releaseBooking({ clipId, accountId: 'yt-1', previousScheduleDate: slot });
  assert.equal(released, true);
  const afterCancel = (await automation.list()).profiles[0];
  assert.equal(afterCancel.state.scheduled, 0);
  assert.equal(afterCancel.state.scheduledToday, 0);

  // The next run reuses the exact slot that was cancelled.
  await automation.start(profile.id);
  await settle(automation, profile.id);
  assert.equal(calls.publish.length, 2);
  assert.equal(calls.publish[1][4], slot);
});

test('Autopilot refuses to schedule protected OTT clips and cancels future scheduled OTT posts on resume', async t => {
  const start = new Date(2026, 11, 2, 15, 0, 0).getTime();
  const futureSlot = new Date(start + 2 * 3_600_000).toISOString();
  const pastSlot = new Date(start - 2 * 3_600_000).toISOString();
  const cancelledCalls = [];
  const storedClips = [
    {
      id: 'clip_netflix_future', jobId: 'j1', status: 'completed', title: 'Netflix Future Short',
      creator: 'Zakir Khan', description: 'Clip desc',
      source: { title: 'Papa Yaar | Only on Netflix', creator: 'Zakir Khan' }
    },
    {
      id: 'clip_netflix_past', jobId: 'j1', status: 'completed', title: 'Netflix Past Short',
      creator: 'Zakir Khan', description: 'Clip desc',
      source: { title: 'Papa Yaar | Only on Netflix', creator: 'Zakir Khan' }
    },
    {
      id: 'clip_indie_future', jobId: 'j2', status: 'completed', title: 'Indie Comic Short',
      creator: 'Naman Jain', description: 'Live set',
      source: { title: 'JAADOO TONA | Naman Jain', creator: 'Naman Jain' }
    }
  ];
  const { automation, calls, clips } = await setup(t, {
    now: () => start,
    accounts: async () => ({ profiles: [{ id: 'pub-1', name: 'Main', platforms: ['youtube'], accounts: { youtube: 'yt-1' } }] }),
    findVideos: async () => ({
      channels: [], warnings: [],
      videos: [video('net00000001', 'Special Promo | Only on Netflix', 10)]
    }),
    generate: async jobId => {
      clips.push({
        id: `clip_${jobId}_01`, jobId, status: 'ready', title: 'Hidden OTT Clip',
        creator: 'Comic', description: 'Desc', tags: 'comedy', xPost: '', startSec: 10, durationSec: 45,
        source: { title: 'Special Promo | Only on Netflix', creator: 'Comic', license: 'https://creativecommons.org/licenses/by/3.0/' },
        packaging: { titleScore: 95, titleIssues: [], reviewIssues: [] }
      });
    },
    listClips: async () => [...storedClips, ...clips],
    publishingJobs: async () => ({
      jobs: [
        { clipId: 'clip_netflix_future', platform: 'youtube', accountId: 'yt-1', postId: 'p-net-future', status: 'scheduled', scheduleDate: futureSlot },
        { clipId: 'clip_netflix_past', platform: 'youtube', accountId: 'yt-1', postId: 'p-net-past', status: 'scheduled', scheduleDate: pastSlot },
        { clipId: 'clip_indie_future', platform: 'youtube', accountId: 'yt-1', postId: 'p-indie-future', status: 'scheduled', scheduleDate: futureSlot }
      ]
    }),
    cancelPublishingJob: async req => {
      cancelledCalls.push(req);
      return { ...req, status: 'cancelled', previousScheduleDate: futureSlot };
    }
  });
  const { profiles: [profile] } = await automation.save({
    ...base, videosPerRun: 1, clips: 1, repeatHours: 0,
    publish: { ...base.publish, times: ['19:00'], fillDaily: false }
  });

  // resume() cancels ONLY future protected OTT posts, never past posts or independent creators.
  await automation.resume();
  assert.deepEqual(cancelledCalls.map(item => item.postId), ['p-net-future']);
  const afterResume = (await automation.list()).profiles[0];
  assert.ok(afterResume.state.activity.some(entry => /Cancelled scheduled post “Netflix Future Short”/.test(entry.text)));

  // Even if an OTT clip reaches finishClips, Autopilot holds it for review and never schedules it.
  await automation.start(profile.id);
  const done = await settle(automation, profile.id);
  assert.equal(calls.publish.length, 0);
  assert.ok(done.state.activity.some(entry => /Kept “Hidden OTT Clip” for review because its source is protected OTT\/studio content/.test(entry.text)));
});

test('removing a posting time cancels only upcoming Autopilot posts booked at the removed time', async t => {
  const start = new Date(2026, 11, 9, 10, 0, 0).getTime();
  const cancelledCalls = [];
  const { automation, calls } = await setup(t, {
    now: () => start,
    accounts: async () => ({ profiles: [{ id: 'pub-1', name: 'Main', platforms: ['youtube'], accounts: { youtube: 'yt-1' } }] }),
    publishingJobs: async () => ({
      jobs: calls.publish.map(([clipId, , , , slot]) => ({
        clipId, platform: 'youtube', accountId: 'yt-1', postId: 'p-' + clipId, status: 'scheduled', scheduleDate: slot
      }))
    }),
    cancelPublishingJob: async req => {
      cancelledCalls.push(req);
      const job = calls.publish.find(([clipId]) => clipId === req.clipId);
      return { ...req, status: 'cancelled', previousScheduleDate: job[4] };
    }
  });
  const { profiles: [profile] } = await automation.save({
    ...base, videosPerRun: 2, clips: 1, repeatHours: 0,
    publish: { ...base.publish, times: ['19:00', '21:00'], fillDaily: false }
  });
  await automation.start(profile.id);
  await settle(automation, profile.id);
  const booked = calls.publish.map(([clipId, , , , slot]) => [clipId, new Date(slot).getHours()]);
  assert.deepEqual(booked.map(([, hour]) => hour).sort(), [19, 21]);
  const [lateClip] = booked.find(([, hour]) => hour === 21);
  const [keptClip] = booked.find(([, hour]) => hour === 19);

  // Saving other settings with the same times leaves every post alone.
  await automation.save({ ...profile, name: 'Stand-up renamed', publish: { ...profile.publish, times: ['19:00', '21:00'] } });
  assert.equal(cancelledCalls.length, 0);

  // Dropping 21:00 (e.g. 4 -> 2 Shorts/day) cancels the 21:00 post, frees its booking and keeps the 19:00 post.
  await automation.save({ ...profile, publish: { ...profile.publish, times: ['19:00'] } });
  assert.deepEqual(cancelledCalls.map(item => item.clipId), [lateClip]);
  assert.equal(cancelledCalls[0].postId, 'p-' + lateClip);
  const after = (await automation.list()).profiles[0];
  assert.equal(after.state.scheduled, 1);
  assert.ok(after.state.activity.some(entry => entry.text.includes('21:00 is no longer one of your posting times')));
  assert.ok(!cancelledCalls.some(item => item.clipId === keptClip));
});

test('removing a posting time never cancels a post that goes live within 15 minutes', async t => {
  const start = new Date(2026, 11, 9, 18, 0, 0).getTime();
  let clock = start;
  const cancelledCalls = [];
  const { automation, calls } = await setup(t, {
    now: () => clock,
    accounts: async () => ({ profiles: [{ id: 'pub-1', name: 'Main', platforms: ['youtube'], accounts: { youtube: 'yt-1' } }] }),
    publishingJobs: async () => ({
      jobs: calls.publish.map(([clipId, , , , slot]) => ({
        clipId, platform: 'youtube', accountId: 'yt-1', postId: 'p-' + clipId, status: 'scheduled', scheduleDate: slot
      }))
    }),
    cancelPublishingJob: async req => { cancelledCalls.push(req); return { ...req, status: 'cancelled' }; }
  });
  const { profiles: [profile] } = await automation.save({
    ...base, videosPerRun: 1, clips: 1, repeatHours: 0,
    publish: { ...base.publish, times: ['19:00', '09:00'], fillDaily: false }
  });
  await automation.start(profile.id);
  await settle(automation, profile.id);
  assert.equal(new Date(calls.publish[0][4]).getHours(), 19);
  clock = new Date(2026, 11, 9, 18, 50, 0).getTime();
  await automation.save({ ...profile, publish: { ...profile.publish, times: ['09:00'] } });
  assert.equal(cancelledCalls.length, 0);
});

test('forwards clip-specific firstComment to publishing and recentComments to generation', async t => {
  const clips = [];
  const generateOptions = [];
  const { automation, calls } = await setup(t, {
    findVideos: async () => ({
      channels: [], warnings: [],
      videos: [video('aaaaaaaaaaa', 'Set one', 4), video('bbbbbbbbbbb', 'Set two', 3)]
    }),
    generate: async (jobId, url, _count, _provider, _lang, _seo, _length, options) => {
      generateOptions.push(options);
      const first = url.endsWith('aaaaaaaaaaa');
      clips.push({
        id: first ? 'clip-a' : 'clip-b',
        jobId,
        status: 'ready',
        title: first ? '75 lakh ka package?' : 'Exam hall ka rule',
        description: 'Hindi stand-up bit.',
        tags: 'comedy',
        xPost: '',
        firstComment: first ? '23 ki umar mein 75 lakh mile toh pehli cheez kya loge?' : '',
        createdAt: Date.now() + clips.length,
        packaging: { reviewIssues: [] }
      });
    },
    listClips: async () => clips
  });
  const { profiles: [profile] } = await automation.save({
    ...base, videosPerRun: 2, clips: 1, repeatHours: 0,
    publish: { ...base.publish, times: ['19:00'], fillDaily: false }
  });
  await automation.start(profile.id);
  await settle(automation, profile.id);

  assert.equal(calls.publish.length, 2);
  assert.equal(calls.publish[0][2].firstComment, '23 ki umar mein 75 lakh mile toh pehli cheez kya loge?');
  assert.equal('firstComment' in calls.publish[1][2], false, 'omits firstComment when empty');
  assert.deepEqual(generateOptions[1].recentComments, ['23 ki umar mein 75 lakh mile toh pehli cheez kya loge?']);
});

test('start() immediately reports running state and surfaces lastNotice + openSlots when schedule is full', async t => {
  const start = new Date(2026, 11, 10, 10, 0, 0).getTime();
  const { automation } = await setup(t, { now: () => start });
  const { profiles: [profile] } = await automation.save({
    ...base, videosPerRun: 1, clips: 1, repeatHours: 6,
    publish: { ...base.publish, times: ['19:00'], fillDaily: true, queueDays: 1 }
  });
  assert.equal(profile.state.openSlots, 1);

  // First start immediately returns running=true so the UI shows live progress without a blank gap.
  const firstStart = await automation.start(profile.id);
  assert.equal(firstStart.profiles[0].state.running, true);
  assert.equal(firstStart.profiles[0].state.step, 'Checking schedule');
  const filled = await settle(automation, profile.id);
  assert.equal(filled.state.openSlots, 0);
  assert.equal(filled.state.lastNotice?.kind, 'done');

  // Clicking Run now when schedule is already full still shows checking state immediately, then surfaces a warn notice.
  const secondStart = await automation.start(profile.id);
  assert.equal(secondStart.profiles[0].state.running, true);
  assert.equal(secondStart.profiles[0].state.lastNotice, null);
  const skipped = await settle(automation, profile.id);
  assert.equal(skipped.state.openSlots, 0);
  assert.equal(skipped.state.lastNotice?.level, 'warn');
  assert.equal(skipped.state.lastNotice?.kind, 'full');
  assert.match(skipped.state.lastNotice?.text || '', /booked\. Skipping this run\./);

  // Extending queueDays clears the stale notice and exposes the newly open slots.
  const updated = await automation.save({ ...profile, publish: { ...profile.publish, queueDays: 2 } });
  assert.equal(updated.profiles[0].state.lastNotice, null);
  assert.equal(updated.profiles[0].state.openSlots, 1);
});

test('recoverable browser/upload publish failures keep rendered clips queued for recovery on the next run', async t => {
  const start = new Date(2026, 11, 21, 10, 0, 0).getTime();
  let publishAttempts = 0;
  const { automation, calls, clips } = await setup(t, {
    now: () => start,
    accounts: async () => ({ activeId: 'pub-1', profiles: [{ id: 'pub-1', name: 'ATX Direct', platforms: ['youtube', 'facebook'], accounts: { facebook: 'browser-fb:123' } }] }),
    publish: async (clipId, platforms, details, targetId, date) => {
      calls.publish.push([clipId, platforms, details, targetId, date]);
      publishAttempts++;
      if (publishAttempts === 1) {
        throw new Error('facebook: Chrome profile “ATX” is not connected to BrowserSkill. Open your “ATX” Chrome window and retry.');
      }
      const clip = clips.find(item => item.id === clipId);
      if (clip) clip.status = 'completed';
      return { scheduledDates: [date] };
    }
  });
  const { profiles: [profile] } = await automation.save({
    ...base,
    videosPerRun: 1,
    clips: 1,
    repeatHours: 6,
    publish: { ...base.publish, platforms: ['facebook'], times: ['19:00'], fillDaily: true, queueDays: 1 }
  });

  // First run generates the clip, then fails to publish because Chrome wasn't connected.
  await automation.start(profile.id);
  const first = await settle(automation, profile.id);
  assert.equal(calls.generate.length, 1);
  assert.equal(calls.publish.length, 1);
  assert.equal(first.state.scheduled, 0);
  assert.match(first.state.lastError, /will retry on the next run/i);

  // Next run recovers the already-rendered clip from the Library and schedules it without re-generating.
  await automation.start(profile.id);
  const second = await settle(automation, profile.id);
  assert.equal(calls.generate.length, 1, 'must reuse rendered Library clip instead of re-generating');
  assert.equal(calls.publish.length, 2);
  assert.equal(second.state.scheduled, 1);
  assert.equal(second.state.lastNotice?.kind, 'done');
});

test('planManualRetry picks the next free Autopilot slot when original time passed and recordManualBooking syncs it', async t => {
  const start = new Date(2026, 11, 22, 12, 0, 0).getTime();
  const { automation } = await setup(t, {
    now: () => start,
    accounts: async () => ({
      activeId: 'pub-1',
      profiles: [{ id: 'pub-1', name: 'ATX Direct', platforms: ['facebook'], accounts: { facebook: 'browser-fb:123' } }]
    })
  });
  const { profiles: [profile] } = await automation.save({
    ...base,
    publish: { ...base.publish, platforms: ['facebook'], times: ['19:00', '21:00'], fillDaily: true, queueDays: 2 }
  });

  // Keep a valid future slot when it is free.
  const tonight9 = new Date(2026, 11, 22, 21, 0, 0).toISOString();
  const kept = await automation.planManualRetry({
    clipId: 'clip-a', platform: 'facebook', accountId: 'browser-fb:123', requestedScheduleDate: tonight9
  });
  assert.equal(Date.parse(kept.scheduleDate), Date.parse(tonight9));
  assert.equal(kept.autopilotProfileId, profile.id);
  assert.equal(kept.detailsOverride.niche, profile.niche);

  // Record tonight 9pm as booked, then ask to retry a clip whose original time is already in the past.
  await automation.recordManualBooking({
    clipId: 'clip-a', accountId: 'browser-fb:123', scheduleDate: kept.scheduleDate,
    profileId: profile.id, publishingProfileId: 'pub-1', title: 'Clip A'
  });
  const past = new Date(2026, 11, 21, 19, 0, 0).toISOString();
  const next = await automation.planManualRetry({
    clipId: 'clip-b', platform: 'facebook', accountId: 'browser-fb:123', requestedScheduleDate: past
  });
  // Tonight 7pm is still open and comes before tonight 9pm (already booked).
  assert.equal(Date.parse(next.scheduleDate), new Date(2026, 11, 22, 19, 0, 0).getTime());
});
