const assert = require('node:assert/strict');
const { test } = require('node:test');
const { collectLearning, publicLearning, retentionFocus } = require('../src/main/learning');

const DAY = 86_400_000;
const published = Date.parse('2026-11-20T12:00:00Z');
const date = at => new Date(at).toISOString();
const receipt = { postId: 'post', clipId: 'clip', title: 'Crowd work', sourceKey: 'yt:aaaaaaaaaaa', startSec: 10, endSec: 55 };
const measured = (age, views) => ({
  status: 'published', videoId: 'bbbbbbbbbbb', publishedAt: date(published),
  measuredAt: date(published + age), metrics: { views, likes: 3, comments: null }
});

test('preserves the attribution and captures each checkpoint once after its actual publication age', async () => {
  const initial = await collectLearning(undefined, [receipt, { ...receipt }], async () => measured(0.9 * DAY, 25), published + DAY);
  assert.equal(initial.posts.length, 1);
  assert.equal(initial.posts[0].latest.views, 25);
  assert.equal(initial.posts[0].checkpoints.day, undefined);
  const day = await collectLearning(initial, [], async () => measured(1.2 * DAY, 87), published + 1.3 * DAY);
  const week = await collectLearning(day, [], async () => measured(7.2 * DAY, 250), published + 7.3 * DAY);
  assert.equal(week.posts[0].checkpoints.day.views, 87);
  assert.equal(week.posts[0].checkpoints.week.views, 250);
  assert.equal(week.posts[0].startSec, 10);
  assert.equal(initial.posts[0].checkpoints.day, undefined, 'new samples do not mutate the persisted input');
  const sync = publicLearning(week);
  assert.equal(sync.daySamples, 1);
  assert.equal(sync.weekSamples, 1);
  assert.equal(sync.posts[0].videoId, 'bbbbbbbbbbb');
});

test('leaves future posts alone, retries pending posts, and avoids inventing missed checkpoints', async () => {
  const future = { ...receipt, postId: 'future', scheduledAt: date(published + 30 * DAY) };
  const pending = await collectLearning(undefined, [receipt, future], async id => {
    assert.equal(id, receipt.postId);
    return { status: 'pending' };
  }, published + 20 * DAY);
  assert.equal(pending.posts[0].checkedAt, undefined);
  const synced = await collectLearning(pending, [], async () => measured(20 * DAY, 900), published + 20 * DAY);
  const state = publicLearning(synced);
  assert.equal(state.tracked, 2);
  assert.equal(state.measured, 1);
  assert.equal(state.daySamples, 0);
  assert.equal(state.weekSamples, 0);
  assert.equal(state.posts[0].latest.views, 900);
});

test('exposes read failures separately and retains samples from other posts', async () => {
  const data = await collectLearning(undefined, [receipt, { ...receipt, postId: 'other' }], async id => {
    if (id === 'post') throw new Error('Analytics unavailable.');
    return measured(DAY, 500);
  }, published + 2 * DAY);
  assert.equal(data.error, 'Analytics unavailable.');
  assert.equal(publicLearning(data).measured, 1);
});

test('takes a later snapshot after missing week one even if a day-one sample exists', async () => {
  const day = await collectLearning(undefined, [receipt], async () => measured(1.1 * DAY, 35), published + 1.2 * DAY);
  const resumed = await collectLearning(day, [], async () => measured(19 * DAY, 900), published + 20 * DAY);
  assert.equal(resumed.posts[0].latest.views, 900);
  assert.equal(resumed.posts[0].checkpoints.day.views, 35);
  assert.equal(resumed.posts[0].checkpoints.week, undefined);
  const checked = await collectLearning(resumed, [], async () => assert.fail('The late snapshot was already collected'), published + 21 * DAY);
  assert.equal(checked.posts[0].latest.views, 900);
});

test('uses the updated publishing time for a rescheduled receipt', async () => {
  const original = await collectLearning(undefined, [{ ...receipt, scheduledAt: date(published + DAY) }],
    async () => assert.fail('Original slot is in the future'), published - DAY);
  const updated = await collectLearning(original, [{ ...receipt, scheduledAt: date(published - DAY) }],
    async () => ({ status: 'pending' }), published);
  assert.equal(updated.posts[0].scheduledAt, date(published - DAY));
  assert.equal(updated.posts[0].checkedAt, date(published));
});

test('uses settled retention to guide future clips and skips calls when data is fresh', async () => {
  const calls = [];
  const points = Array.from({ length: 100 }, (_, index) => ({
    elapsedVideoTimeRatio: (index + 1) / 100,
    audienceWatchRatio: index < 10 ? 1.05 : index < 35 ? 0.7 : 0.55
  }));
  const readRetention = async id => { calls.push(id); return { durationSec: 45, points }; };
  const readPerformance = async id => ({
    ...measured(DAY, 600), videoId: id === 'post' ? 'bbbbbbbbbbb' : 'ccccccccccc'
  });
  const receipts = [receipt, { ...receipt, postId: 'other' }];
  const young = await collectLearning(undefined, receipts, readPerformance, published + 2 * DAY, readRetention);
  assert.deepEqual(calls, []);
  const synced = await collectLearning(young, [], readPerformance, published + 4 * DAY, readRetention);
  assert.deepEqual(calls, ['bbbbbbbbbbb', 'ccccccccccc']);
  assert.equal(retentionFocus(synced.posts), 'opening');
  assert.equal(publicLearning(synced).posts[0].retention.openingLoss, 35);
  await collectLearning(synced, [], readPerformance, published + 5 * DAY, readRetention);
  assert.equal(calls.length, 2);
});

test('retention permission errors do not discard performance and empty curves are retried later', async () => {
  const at = published + 5 * DAY;
  const report = await collectLearning(undefined, [receipt], async () => measured(DAY, 100), at, async () => {
    throw new Error('Reconnect with Analytics access.');
  });
  assert.equal(report.error, '');
  assert.equal(publicLearning(report).retentionError, 'Reconnect with Analytics access.');
  assert.equal(publicLearning(report).daySamples, 1);
  const retry = await collectLearning(report, [], async () => measured(DAY, 100), at + DAY, async () => ({
    durationSec: 45, points: []
  }));
  assert.equal(retry.retentionError, '');
  assert.equal(retry.posts[0].retention, undefined);
  assert.equal(retry.posts[0].retentionCheckedAt, date(at + DAY));
});
