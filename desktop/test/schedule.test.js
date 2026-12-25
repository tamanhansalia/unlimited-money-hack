const assert = require('node:assert/strict');
const { test } = require('node:test');

async function loadSchedule() {
  return import('../src/renderer/core/schedule.mjs');
}

test('identifies which publishing jobs can be rescheduled', async () => {
  const { canCancelJob, canRescheduleJob, canRetryJob } = await loadSchedule();
  assert.equal(canRescheduleJob({ postId: 'p1', status: 'scheduled' }), true);
  assert.equal(canRescheduleJob({ postId: 'p1', status: 'draft' }), true);
  assert.equal(canRescheduleJob({ postId: 'p1', status: 'cancelled' }), true);
  assert.equal(canRescheduleJob({ postId: 'p1', status: 'failed' }), true);
  assert.equal(canRescheduleJob({ postId: 'p1', status: 'published' }), false);
  assert.equal(canRescheduleJob({ postId: 'p1', status: 'publishing' }), false);
  assert.equal(canRescheduleJob({ postId: 'p1', status: 'sending' }), false);
  assert.equal(canRescheduleJob({ postId: '', status: 'scheduled' }), false);

  assert.equal(canCancelJob({ postId: 'p1', status: 'scheduled' }), true);
  assert.equal(canCancelJob({ postId: 'p1', status: 'draft' }), true);
  assert.equal(canCancelJob({ postId: 'p1', status: 'published' }), false);
  assert.equal(canCancelJob({ postId: 'p1', status: 'publishing' }), false);
  assert.equal(canCancelJob({ postId: 'p1', status: 'cancelled' }), false);
  assert.equal(canCancelJob({ postId: '', status: 'scheduled' }), false);
  // Direct Browser does not support in-place rescheduling, and cannot cancel Facebook Reels.
  assert.equal(canRescheduleJob({ postId: 'p1', status: 'scheduled', service: 'direct-browser', platform: 'youtube' }), false);
  assert.equal(canRescheduleJob({ postId: 'p1', status: 'scheduled', service: 'direct-browser', platform: 'facebook' }), false);
  assert.equal(canRescheduleJob({ postId: 'p1', status: 'scheduled', service: 'direct-api', platform: 'facebook' }), false);
  assert.equal(canRescheduleJob({ postId: 'p1', status: 'scheduled', service: 'direct-api', platform: 'youtube' }), true);
  assert.equal(canCancelJob({ postId: 'p1', status: 'scheduled', service: 'direct-browser', platform: 'facebook' }), false);
  assert.equal(canCancelJob({ postId: 'p1', status: 'scheduled', service: 'direct-browser', platform: 'youtube' }), true);

  // Failed/waiting jobs without a provider postId can be continued directly when their clip exists.
  const failedDirect = { clipId: 'c1', platform: 'facebook', accountId: 'browser-fb:1', status: 'failed', postId: '', service: 'direct-browser' };
  assert.equal(canRetryJob(failedDirect), true);
  assert.equal(canRetryJob(failedDirect, { id: 'c1' }), true);
  assert.equal(canRetryJob(failedDirect, null), false);
  assert.equal(canRetryJob({ ...failedDirect, status: 'waiting' }), true);
  assert.equal(canRetryJob({ ...failedDirect, postId: 'already-posted' }), false);
  assert.equal(canRetryJob({ ...failedDirect, status: 'scheduled' }), false);
  assert.equal(canRetryJob({ ...failedDirect, status: 'sending' }), false);
});

test('computes default reschedule time and formats local date/time parts', async () => {
  const { defaultRescheduleMs, toLocalDateTimeParts } = await loadSchedule();
  const now = Date.UTC(2026, 10, 30, 12, 7, 0);
  const future = new Date(now + 4 * 3600_000).toISOString();
  assert.equal(defaultRescheduleMs(future, now), Date.parse(future));

  // Past or imminent dates round up to the next 15-minute slot at least 30 minutes out.
  const fallback = defaultRescheduleMs(new Date(now - 60_000).toISOString(), now);
  assert.equal(fallback, Date.UTC(2026, 10, 30, 12, 45, 0));

  const parts = toLocalDateTimeParts(Date.UTC(2026, 10, 30, 13, 30, 0), 'Asia/Kolkata');
  if (typeof Temporal !== 'undefined') {
    assert.deepEqual(parts, { date: '2026-11-30', time: '19:00' });
  } else {
    assert.match(parts.date, /^\d{4}-\d{2}-\d{2}$/);
    assert.match(parts.time, /^\d{2}:\d{2}$/);
  }
});

test('resolves local schedules cleanly and detects same-destination conflicts', async () => {
  const { resolveLocalSchedule, findScheduleConflicts } = await loadSchedule();
  const resolved = resolveLocalSchedule('2026-12-01', '19:00', 'UTC');
  assert.ok(resolved);
  assert.equal(Number.isFinite(resolved.ms), true);
  assert.match(resolved.iso, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
  assert.equal(resolveLocalSchedule('bad', '19:00', 'UTC'), null);
  assert.equal(resolveLocalSchedule('2026-12-01', '25:99', 'UTC'), null);

  if (typeof Temporal !== 'undefined') {
    // Spring-forward skipped hour in America/New_York (2025-03-09 02:30 does not exist).
    const dst = resolveLocalSchedule('2025-03-09', '02:30', 'America/New_York');
    assert.ok(dst);
    assert.equal(dst.dstConflict, true);
    assert.match(dst.dstNote, /Clock change/);
  }

  const targetMs = Date.UTC(2026, 11, 1, 13, 30, 0);
  const target = { id: 'self', platform: 'youtube', accountId: 'yt-1' };
  const jobs = [
    { ...target, status: 'scheduled', scheduleDate: new Date(targetMs).toISOString(), title: 'Self' },
    { id: 'near', platform: 'youtube', accountId: 'yt-1', status: 'scheduled', scheduleDate: new Date(targetMs + 15 * 60_000).toISOString(), title: 'Near Short' },
    { id: 'far', platform: 'youtube', accountId: 'yt-1', status: 'scheduled', scheduleDate: new Date(targetMs + 90 * 60_000).toISOString(), title: 'Later Short' },
    { id: 'other-acc', platform: 'youtube', accountId: 'yt-2', status: 'scheduled', scheduleDate: new Date(targetMs).toISOString(), title: 'Other Channel' },
    { id: 'published', platform: 'youtube', accountId: 'yt-1', status: 'published', scheduleDate: new Date(targetMs).toISOString(), title: 'Done' }
  ];
  const clashes = findScheduleConflicts(jobs, target, targetMs);
  assert.deepEqual(clashes.map(item => item.id), ['near']);
});
