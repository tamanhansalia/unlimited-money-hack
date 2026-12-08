const assert = require('node:assert/strict');
const { test } = require('node:test');
const {
  evaluateOptimization, pickRunSettings, recordExperimentClips, revertDecision,
  publicOptimization, findUnderperformers, candidateExperiments
} = require('../src/main/optimizer');

const now = Date.parse('2026-11-30T12:00:00Z');
const profile = { length: '30-60', hook: true, subtitles: 'karaoke' };
const dayPost = (clipId, views, publishedAt = '2026-11-26T12:00:00Z', title = clipId) => ({
  clipId, videoId: 'vid' + clipId.slice(-8).padStart(8, '0'), title, publishedAt,
  checkpoints: { day: { views } }
});

test('waits for baseline samples, respects 30-60s length, and balances 50/50 arms on captions', () => {
  const early = evaluateOptimization(null, profile, [dayPost('c1', 100), dayPost('c2', 110)], now);
  assert.equal(early.state.active, null);
  assert.equal(publicOptimization(early.state, [dayPost('c1', 100)]).waitingForBaseline.needed, 4);

  const baselinePosts = ['b1', 'b2', 'b3', 'b4'].map(id => dayPost(id, 100));
  const started = evaluateOptimization(early.state, profile, baselinePosts, now);
  assert.equal(started.event.kind, 'started');
  assert.equal(started.state.active.field, 'subtitles');
  assert.equal(started.state.active.from, 'karaoke');
  assert.equal(started.state.active.to, 'punch');

  const first = pickRunSettings(started.state, profile);
  assert.equal(first.arm, 'variant');
  assert.equal(first.length, '30-60');
  assert.equal(first.subtitles, 'punch');
  recordExperimentClips(started.state, first.experimentId, first.arm, ['v1']);

  const second = pickRunSettings(started.state, profile);
  assert.equal(second.arm, 'baseline');
  assert.equal(second.length, '30-60');
  assert.equal(second.subtitles, 'karaoke');
  recordExperimentClips(started.state, second.experimentId, second.arm, ['a1']);
});

test('never proposes 15-30s length tests and cancels any stale 15-30s experiment', () => {
  assert.ok(!candidateExperiments(profile).some(item => item.to === '15-30'));
  assert.ok(!candidateExperiments(profile).some(item => item.field === 'length'));
  assert.equal(candidateExperiments({ length: 'auto', hook: true, subtitles: 'karaoke' })[0].to, '30-60');
  assert.equal(candidateExperiments({ length: '15-30', hook: true, subtitles: 'karaoke' })[0].to, '30-60');

  const stale = {
    active: { id: 'old-exp', field: 'length', from: '30-60', to: '15-30', label: 'Shorter clips (15–30s)', nextArm: 'variant' },
    decisions: [],
    assignments: {}
  };
  assert.equal(pickRunSettings(stale, profile).length, '30-60');
  assert.equal(pickRunSettings(stale, profile).arm, null);

  const cleaned = evaluateOptimization(stale, profile, ['p1', 'p2', 'p3', 'p4'].map(id => dayPost(id, 100)), now);
  assert.equal(cleaned.event.kind, 'cancelled');
  assert.equal(cleaned.state.active, null);
});

test('adopts a winning variant (1.25x+) and supports 1-click revert without re-testing', () => {
  const started = evaluateOptimization(null, profile, ['p1', 'p2', 'p3', 'p4'].map(id => dayPost(id, 100)), now);
  const expId = started.state.active.id;
  recordExperimentClips(started.state, expId, 'baseline', ['a1', 'a2', 'a3', 'a4']);
  recordExperimentClips(started.state, expId, 'variant', ['v1', 'v2', 'v3', 'v4']);

  const posts = [
    dayPost('a1', 100), dayPost('a2', 110), dayPost('a3', 95), dayPost('a4', 105),
    dayPost('v1', 180), dayPost('v2', 170), dayPost('v3', 190), dayPost('v4', 165)
  ];
  const evaluated = evaluateOptimization(started.state, profile, posts, now);
  assert.equal(evaluated.event.kind, 'applied');
  assert.deepEqual({ field: evaluated.apply.field, value: evaluated.apply.value }, { field: 'subtitles', value: 'punch' });
  assert.equal(evaluated.state.active, null);
  assert.equal(evaluated.state.decisions[0].status, 'applied');
  assert.ok(evaluated.state.decisions[0].ratio >= 1.6);

  const reverted = revertDecision(evaluated.state, evaluated.apply.decision.id, now + 60_000);
  assert.deepEqual(reverted.restore, { field: 'subtitles', value: 'karaoke' });
  assert.equal(reverted.state.decisions[0].status, 'reverted');

  // Next evaluation skips the reverted subtitles experiment and moves to hook instead.
  const next = evaluateOptimization(reverted.state, profile, posts, now + 120_000);
  assert.equal(next.event.kind, 'started');
  assert.equal(next.state.active.field, 'hook');
});

test('keeps baseline when a variant underperforms and prioritizes missing on-screen hooks', () => {
  const noHookProfile = { length: '30-60', hook: false, subtitles: 'karaoke' };
  const started = evaluateOptimization(null, noHookProfile, ['p1', 'p2', 'p3', 'p4'].map(id => dayPost(id, 200)), now);
  assert.equal(started.state.active.field, 'hook');
  assert.equal(started.state.active.to, true);

  const expId = started.state.active.id;
  recordExperimentClips(started.state, expId, 'baseline', ['a1', 'a2', 'a3', 'a4']);
  recordExperimentClips(started.state, expId, 'variant', ['v1', 'v2', 'v3', 'v4']);
  const posts = [
    dayPost('a1', 200), dayPost('a2', 210), dayPost('a3', 190), dayPost('a4', 205),
    dayPost('v1', 120), dayPost('v2', 130), dayPost('v3', 110), dayPost('v4', 125)
  ];
  const kept = evaluateOptimization(started.state, noHookProfile, posts, now);
  assert.equal(kept.event.kind, 'kept-baseline');
  assert.equal(kept.apply, null);
  assert.equal(kept.state.decisions[0].status, 'kept-baseline');
});

test('flags settled underperforming Shorts with a pre-scored alternative title to revisit', () => {
  const posts = [
    dayPost('c1', 400, '2026-11-26T10:00:00Z', 'Strong 1'),
    dayPost('c2', 350, '2026-11-26T12:00:00Z', 'Strong 2'),
    dayPost('c3', 300, '2026-11-26T15:00:00Z', 'Strong 3'),
    dayPost('c4', 320, '2026-11-26T18:00:00Z', 'Strong 4'),
    dayPost('c5', 80, '2026-11-26T21:00:00Z', 'Weak title')
  ];
  const clips = [
    { id: 'c5', packaging: { titleScore: 76, alternatives: [{ title: 'Better concrete premise?', score: 96 }] } }
  ];
  const suggestions = findUnderperformers(posts, clips, now);
  assert.equal(suggestions.length, 1);
  assert.equal(suggestions[0].suggestedTitle, 'Better concrete premise?');
  assert.equal(suggestions[0].views, 80);
});

test('refuses to start experiments when baseline Shorts have fewer than 50 median views', () => {
  const noisy = ['n1', 'n2', 'n3', 'n4', 'n5'].map((id, idx) => dayPost(id, idx * 2));
  const result = evaluateOptimization(null, profile, noisy, now);
  assert.equal(result.state.active, null);
  assert.equal(result.event, null);
});
