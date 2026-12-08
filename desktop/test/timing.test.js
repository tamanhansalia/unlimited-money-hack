const assert = require('node:assert/strict');
const { test } = require('node:test');
const { learnPostingTimes } = require('../src/main/timing');

const DAY = 86_400_000;
const now = Date.parse('2026-11-26T00:00:00Z');
const hourOf = at => new Date(at).getUTCHours();
const at = (daysAgo, hour) => new Date(now - daysAgo * DAY + hour * 3_600_000).toISOString();

/** A channel that posts at 10:00, 14:00 and 19:00 UTC every day, where 19:00 does clearly better. */
function history(days = 18) {
  const posts = [];
  for (let day = 3; day < 3 + days; day++) {
    posts.push({ publishedAt: at(day, 10), views: 1000 }, { publishedAt: at(day, 14), views: 1100 },
      { publishedAt: at(day, 19), views: 2500 });
  }
  return posts;
}

test('the weakest posting time moves to the hour the channel history clearly favours', () => {
  const result = learnPostingTimes(history(), ['10:00', '14:00'], { now, hourOf });
  assert.equal(result.learned, true);
  assert.deepEqual(result.times, ['14:00', '19:00']);
  assert.equal(result.changes.length, 1);
  assert.deepEqual([result.changes[0].from, result.changes[0].to, result.changes[0].posts], ['10:00', '19:00', 18]);
  assert.ok(result.changes[0].now > 2 && result.changes[0].was < 1);
  assert.equal(result.best[0].time, '19:00');
});

test('times stay as set until there is enough settled history', () => {
  const young = history(2).map(post => ({ ...post, publishedAt: new Date(Date.parse(post.publishedAt) + 2 * DAY).toISOString() }));
  for (const posts of [history(3), young, []]) {
    const result = learnPostingTimes(posts, ['10:00'], { now, hourOf });
    assert.equal(result.learned, false);
    assert.deepEqual(result.times, ['10:00']);
    assert.deepEqual(result.changes, []);
  }
  assert.equal(learnPostingTimes(history(3), ['10:00'], { now, hourOf }).posts, 9);
});

test('long videos and posts still gathering views are ignored', () => {
  const posts = history().map(post => ({ ...post, durationSec: 600 }));
  assert.equal(learnPostingTimes(posts, ['10:00'], { now, hourOf }).posts, 0);
  const fresh = history().map(post => ({ ...post, publishedAt: new Date(now - 3_600_000).toISOString() }));
  assert.equal(learnPostingTimes(fresh, ['10:00'], { now, hourOf }).posts, 0);
});

test('a small advantage does not move a time, and learned times stay two hours apart', () => {
  const close = history().map(post => post.publishedAt.endsWith('T19:00:00.000Z') ? { ...post, views: 1150 } : post);
  assert.deepEqual(learnPostingTimes(close, ['10:00', '14:00'], { now, hourOf }).times, ['10:00', '14:00']);
  // 10:00 is the weakest slot, but 19:00 would sit an hour after the 18:00 post, so both stay.
  const crowded = learnPostingTimes(history(), ['18:00', '10:00'], { now, hourOf });
  assert.deepEqual(crowded.times, ['10:00', '18:00']);
  assert.deepEqual(crowded.changes, []);
});

test('a five-Shorts-per-day schedule preserves five spaced posting slots when learning', () => {
  const posts = [];
  for (let day = 3; day < 21; day++) {
    posts.push(
      { publishedAt: at(day, 9), views: 900 },
      { publishedAt: at(day, 12), views: 1000 },
      { publishedAt: at(day, 15), views: 1000 },
      { publishedAt: at(day, 18), views: 1100 },
      { publishedAt: at(day, 21), views: 1100 },
      { publishedAt: at(day, 23), views: 2500 }
    );
  }
  const result = learnPostingTimes(posts, ['09:00', '12:00', '15:00', '18:00', '21:00'], { now, hourOf });
  assert.equal(result.learned, true);
  assert.equal(result.times.length, 5);
  assert.deepEqual(result.times, ['12:00', '15:00', '18:00', '21:00', '23:00']);
  assert.deepEqual([result.changes[0].from, result.changes[0].to], ['09:00', '23:00']);
});

test('auto timing explores one untested prime hour in the weakest slot while keeping 2-hour spacing', () => {
  const posts = [];
  // All 5 current slots (09, 12, 15, 18, 21) have baseline data; 09:00 is clearly weakest.
  for (let day = 3; day < 12; day++) {
    posts.push(
      { publishedAt: at(day, 9), views: 600 },
      { publishedAt: at(day, 12), views: 1100 },
      { publishedAt: at(day, 15), views: 1200 },
      { publishedAt: at(day, 18), views: 1300 },
      { publishedAt: at(day, 21), views: 1400 }
    );
  }
  const exploring = learnPostingTimes(posts, ['09:00', '12:00', '15:00', '18:00', '21:00'], { now, hourOf, explore: true });
  assert.equal(exploring.learned, true);
  assert.equal(exploring.times.length, 5);
  assert.ok(exploring.exploring, 'picks an untested prime hour to explore');
  assert.equal(exploring.exploring.from, '09:00', 'replaces the weakest slot with the explorer hour');
  assert.ok(exploring.times.includes(exploring.exploring.time));
  assert.ok(!exploring.times.includes('09:00'));

  // Keeps finishing an in-progress explorer hour (1-2 posts) before switching to another hour.
  const inProgress = [...posts, { publishedAt: at(4, 10), views: 1500 }, { publishedAt: at(5, 10), views: 1600 }];
  const continued = learnPostingTimes(inProgress, ['09:00', '12:00', '15:00', '18:00', '21:00'], { now, hourOf, explore: true });
  assert.equal(continued.exploring.time, '10:00');
  assert.equal(continued.exploring.posts, 2);
});

test('does not shift or explore posting times on low-view noise (<50 median views)', () => {
  const lowViews = [];
  for (let day = 3; day < 11; day++) {
    lowViews.push(
      { publishedAt: at(day, 9), views: 6 },
      { publishedAt: at(day, 19), views: 3 }
    );
  }
  const result = learnPostingTimes(lowViews, ['09:00', '19:00'], { now, hourOf, explore: true });
  assert.equal(result.learned, false);
  assert.deepEqual(result.times, ['09:00', '19:00']);
  assert.equal(result.exploring, null);
});

test('preserves proven above-median slots on a 2-slot schedule instead of replacing them to explore', () => {
  const posts = [];
  for (let day = 3; day < 12; day++) {
    posts.push(
      { publishedAt: at(day, 9), views: 400 },
      { publishedAt: at(day, 13), views: 100 },
      { publishedAt: at(day, 19), views: 300 }
    );
  }
  const result = learnPostingTimes(posts, ['09:00', '19:00'], { now, hourOf, explore: true });
  assert.equal(result.learned, true);
  assert.deepEqual(result.times, ['09:00', '19:00']);
  assert.equal(result.exploring, null);
});
