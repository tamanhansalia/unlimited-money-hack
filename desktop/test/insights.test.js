const assert = require('node:assert/strict');
const { test } = require('node:test');
const { auditCampaign } = require('../src/main/insights');

const now = Date.parse('2026-11-26T12:00:00Z');
const clip = (title, fields = {}) => ({ title, hookShown: true,
  packaging: { titleScore: 90, titleIssues: ['no-number'], formula: '' }, durationSec: 40, ...fields });
const post = (title, views, fields = {}) => ({ title, durationSec: 40, hookShown: true, checkpoints: { day: { views } }, ...fields });
const good = ['Uncle ka salary sawaal', 'Shaadi ka 3 lakh hisaab', 'Delhi metro ka fight', 'Mummy ka WhatsApp group'].map(title => clip(title));

test('says nothing until the campaign has clips or results', () => {
  assert.equal(auditCampaign({ clips: good.slice(0, 2), now }), null);
});

test('one fix: the most common packaging issue across weak titles', () => {
  const weak = ['Ek bahut lamba title jo mobile feed mein kat jaata hai yaar', 'Doosra bahut lamba title jo phone par kat jaata hai',
    'Teesra bahut lamba title jo feed mein poora nahi dikhta'].map(title =>
    clip(title, { packaging: { titleScore: 58, titleIssues: ['mobile', 'no-number'], formula: '' } }));
  const audit = auditCampaign({ clips: weak, now });
  assert.equal(audit.fix.area, 'titles');
  assert.match(audit.fix.text, /40 characters/);
  assert.match(audit.fix.detail, /3 of the last 3 titles/);
  assert.match(audit.notYet, /Collect YouTube performance/);
});

test('a missing number alone is not the fix for stand-up titles', () => {
  const audit = auditCampaign({ clips: good.map(item => ({ ...item, packaging: { ...item.packaging, titleScore: 60 } })), now });
  assert.equal(audit.fix, null);
});

test('titles that all open the same way are a format problem', () => {
  const same = ['Rajat Chauhan on shaadi', 'Rajat Chauhan on metro', 'Rajat Chauhan on salary', 'Rajat Chauhan on mummy', 'Gaadi ka hisaab']
    .map(title => clip(title));
  assert.match(auditCampaign({ clips: same, now }).fix.text, /open with “rajat chauhan”/);
});

test('then the on-screen hook, then an empty posting queue', () => {
  assert.equal(auditCampaign({ clips: good.map(item => ({ ...item, hookShown: false })), now }).fix.area, 'hook');
  const dry = auditCampaign({ clips: good, scheduling: true, enabled: true, upcoming: [now + 3 * 86_400_000], now });
  assert.equal(dry.fix.area, 'rhythm');
  assert.equal(auditCampaign({ clips: good, scheduling: true, enabled: true, upcoming: [now + 3_600_000], now }).fix, null);
});

test('what works comes from the campaign’s own results, and changes wait for five samples', () => {
  const posts = [post('Hit', 900, { durationSec: 25 }), post('A', 100, { durationSec: 25 }), post('B', 120, { durationSec: 28 }),
    post('C', 80), post('D', 100), post('E', 90)];
  const timing = { learned: true, best: [{ time: '19:00', multiple: 1.8, posts: 9 }], needed: 12, posts: 40 };
  const audit = auditCampaign({ clips: good, posts, timing, scheduling: true, now });
  assert.match(audit.working[0], /“Hit” earned 9× the campaign’s median 1-day views/);
  assert.match(audit.working[1], /Clips of 30 seconds or less earn 1.3× the 1-day views of longer clips \(3 vs 3 Shorts\)/);
  assert.match(audit.working[2], /Posts at 19:00 earn 1.8×/);
  assert.match(audit.notYet, /one setting at a time/);
  const early = auditCampaign({ clips: good, posts: posts.slice(0, 2), scheduling: true, now });
  assert.match(early.notYet, /2 of 5 Shorts have a 1-day result/);
  const disabledLearning = auditCampaign({ clips: good, scheduling: true, learning: false, now });
  assert.match(disabledLearning.notYet, /Turn on Collect YouTube performance/);
  const fbOnly = auditCampaign({ clips: good, scheduling: true, learning: false, supportsYoutubeLearning: false, now });
  assert.match(fbOnly.notYet, /Meta Business Suite/);
  const lowViews = [1, 3, 2, 4, 5].map((v, i) => post(`Clip ${i}`, v));
  assert.match(auditCampaign({ clips: good, posts: lowViews, scheduling: true, now }).fix.text, /low 1-day views/i);
});
