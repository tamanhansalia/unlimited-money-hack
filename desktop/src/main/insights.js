// yt-audit for one Autopilot campaign: ONE fix, up to three things that already work, and what not to
// change yet. It reads only what the campaign already has: its clips, the engine's packaging lint
// (yt-package's title.py), the booked posting times and, when collected, YouTube performance.
// It never opens with praise and never ends with a list of twenty things.

const { retentionFocus } = require('./learning');
const { findUnderperformers } = require('./optimizer');

const MIN_CLIPS = 3;
const TITLE_SET = 10;
const MIN_SAMPLES = 5;
const WEAK_TITLE_SCORE = 70;
const SAME_SHAPE = 0.7;
const DRY_QUEUE_MS = 36 * 3_600_000;

const ISSUE_FIXES = {
  length: 'Titles run past 60 characters, where desktop search cuts them. Keep the premise in the first 40.',
  mobile: 'Titles run past 40 characters, so a phone feed can cut the subject. Lead with the premise.',
  shouting: 'Titles use more than two all-caps words and read as spam.',
  vague: 'Titles lean on hype words like insane or best. A name, number or concrete detail lands better.',
  'front-load': 'Titles open with filler words. Move the subject into the first three words.',
  duplicate: 'The on-screen hook repeats the title. Use different words with the same promise.',
  'thumb-length': 'On-screen hooks run past four words. At feed size, three is the ceiling.'
};

const median = values => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};
const ratio = value => `${Math.round(value * 10) / 10}×`;
const quote = text => `“${String(text).slice(0, 60)}${String(text).length > 60 ? '…' : ''}”`;

/** The two words a title opens with, lower-cased, for spotting a channel where every title has one shape. */
function opening(title) {
  return String(title).toLowerCase().match(/[\p{L}\p{N}']+/gu)?.slice(0, 2).join(' ') || '';
}

function titleChecks(clips) {
  const linted = clips.filter(clip => clip.packaging).slice(0, TITLE_SET);
  const findings = { fix: null, working: null };
  if (linted.length < MIN_CLIPS) return findings;
  const average = Math.round(linted.reduce((sum, clip) => sum + clip.packaging.titleScore, 0) / linted.length);
  // title.py also asks every title for a digit. Stand-up premises rarely have one, so it does not set the fix alone.
  const counts = new Map();
  for (const clip of linted) {
    for (const kind of new Set(clip.packaging.titleIssues)) {
      if (ISSUE_FIXES[kind]) counts.set(kind, (counts.get(kind) || 0) + 1);
    }
  }
  const [kind, count] = [...counts].sort((a, b) => b[1] - a[1])[0] || [];
  if (kind && count * 2 > linted.length && average < WEAK_TITLE_SCORE) {
    findings.fix = { area: 'titles', text: ISSUE_FIXES[kind],
      detail: `${count} of the last ${linted.length} titles have this issue. Average packaging score ${average}/100.` };
    return findings;
  }
  const shapes = new Map();
  for (const clip of linted) shapes.set(opening(clip.title), (shapes.get(opening(clip.title)) || 0) + 1);
  const [shape, repeats] = [...shapes].sort((a, b) => b[1] - a[1])[0];
  if (shape && linted.length >= 5 && repeats / linted.length >= SAME_SHAPE) {
    findings.fix = { area: 'titles', text: `Most titles open with “${shape}”. A feed of identical openings reads as one video.`,
      detail: `${repeats} of the last ${linted.length} titles. Open each title with that clip’s own premise.` };
    return findings;
  }
  if (average >= 80) findings.working = `Titles pass the packaging checks: average ${average}/100 across ${linted.length} clips.`;
  return findings;
}

function hookCheck(clips) {
  const recent = clips.slice(0, TITLE_SET);
  if (recent.length < MIN_CLIPS) return null;
  const hidden = recent.filter(clip => !clip.hookShown).length;
  if (hidden * 2 > recent.length) {
    return { area: 'hook', text: 'Most clips open without on-screen text. Turn on Hook on screen so the first second says why to stay.',
      detail: `${hidden} of the last ${recent.length} clips have no on-screen hook.` };
  }
  return null;
}

function queueCheck({ scheduling, enabled, upcoming, now }) {
  if (!scheduling || !enabled) return null;
  const next = upcoming.find(date => date > now);
  if (next && next - now <= DRY_QUEUE_MS) return null;
  return { area: 'rhythm', text: 'The posting queue is empty for the next day and a half. A steady rhythm matters more than volume.',
    detail: 'Add channels or searches, choose “All eligible uploads”, or allow a longer upload window so each run finds a video.' };
}

function retentionCheck(posts) {
  const focus = retentionFocus(posts);
  const hasRetention = posts.some(post => post.retention);
  if (focus === 'opening') return hasRetention
    ? {
      area: 'retention', text: 'Viewers consistently drop early. Open with the premise immediately.',
      detail: 'The next run uses audience retention to favor clips with a faster opening.'
    }
    : {
      area: 'retention', text: 'Recent Shorts have low 1-day views. Open with the premise immediately.',
      detail: 'The next run favors clips with a faster opening while retention curve data is unavailable.'
    };
  if (focus === 'pacing') return {
    area: 'retention', text: 'Viewers consistently drop after the opening. Tighten the setup before the payoff.',
    detail: 'The next run uses audience retention to favor clips with tighter pacing.'
  };
  return null;
}

function performance(posts) {
  const measured = posts.filter(post => Number.isSafeInteger(post.checkpoints?.day?.views));
  const result = { samples: measured.length, working: [], fix: null };
  if (measured.length < MIN_SAMPLES) return result;
  const views = measured.map(post => post.checkpoints.day.views);
  const typical = median(views);
  const top = [...measured].sort((a, b) => b.checkpoints.day.views - a.checkpoints.day.views)[0];
  if (typical > 0 && top.checkpoints.day.views >= 2 * typical) {
    result.working.push(`${quote(top.title)} earned ${ratio(top.checkpoints.day.views / typical)} the campaign’s median 1-day views. Cut more moments like it.`);
  }
  // One change at a time: only compare two groups when each has enough Shorts to mean something.
  const compare = (test, yes, no) => {
    const a = measured.filter(test).map(post => post.checkpoints.day.views);
    const b = measured.filter(post => !test(post)).map(post => post.checkpoints.day.views);
    if (a.length < 3 || b.length < 3) return;
    const [ma, mb] = [median(a), median(b)];
    if (mb > 0 && ma >= 1.3 * mb) result.working.push(`${yes} earn ${ratio(ma / mb)} the 1-day views of ${no} (${a.length} vs ${b.length} Shorts).`);
    else if (ma > 0 && mb >= 1.3 * ma) result.working.push(`${no[0].toUpperCase() + no.slice(1)} earn ${ratio(mb / ma)} the 1-day views of ${yes.toLowerCase()} (${b.length} vs ${a.length} Shorts).`);
  };
  compare(post => post.durationSec > 0 && post.durationSec <= 30, 'Clips of 30 seconds or less', 'longer clips');
  compare(post => post.hookShown === true, 'Clips with an on-screen hook', 'clips without one');
  return result;
}

/**
 * The audit for one campaign, or null before it has enough to say anything honest.
 * `clips` are the campaign's ready clips, newest first. `posts` are its learning posts.
 */
function auditCampaign({ clips = [], posts = [], timing = null, scheduling = false, learning = scheduling, supportsYoutubeLearning = true, enabled = false, upcoming = [], now = Date.now() }) {
  if (clips.length < MIN_CLIPS && !posts.length) return null;
  const titles = titleChecks(clips);
  const results = performance(posts);
  const fix = titles.fix || hookCheck(clips) || retentionCheck(posts) || queueCheck({ scheduling, enabled, upcoming, now }) || null;
  const working = [...results.working];
  if (timing?.learned && timing.best?.[0]?.multiple > 1) {
    const best = timing.best[0];
    working.push(`Posts at ${best.time} earn ${ratio(best.multiple)} your channel’s median views (${best.posts} Shorts).`);
  }
  if (timing?.weekdays?.best && timing.weekdays.best.multiple >= 1.25) {
    const day = timing.weekdays.best;
    working.push(`${day.name} uploads earn ${ratio(day.multiple)} your channel’s median (${day.posts} Shorts).`);
  }
  if (titles.working) working.push(titles.working);
  let notYet;
  if (results.samples < MIN_SAMPLES) {
    if (posts.length || learning) {
      notYet = `Don’t change clip length or hook style yet. ${results.samples} of ${MIN_SAMPLES} Shorts have a 1-day result.`;
    } else if (!supportsYoutubeLearning) {
      notYet = 'Facebook Reels analytics are not synced inside 2PixelHack yet. Check Meta Business Suite for views and watch time.';
    } else if (scheduling) {
      notYet = 'Turn on Collect YouTube performance to judge clips by their results, not by guesswork.';
    } else {
      notYet = 'Schedule posts with Collect YouTube performance to judge clips by their results, not by guesswork.';
    }
  } else if (timing && !timing.learned) {
    notYet = `Posting times stay as you set them until ${timing.needed} Shorts have settled views (${timing.posts} so far).`;
  } else {
    notYet = 'Change one setting at a time and compare the next five Shorts before changing another.';
  }
  return { fix, working: working.slice(0, 3), notYet, samples: results.samples, revisit: findUnderperformers(posts, clips, now) };
}

module.exports = { auditCampaign };
