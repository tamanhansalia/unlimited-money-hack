const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const MAX_POSTS = 120;
const POSTS_PER_SYNC = 12;
const METRIC_LOOKBACK = 90 * DAY;
const RETENTION_PER_SYNC = 2;
const DEFAULT_PACE_MS = 120;
const MAX_RATE_LIMIT_WAIT_MS = 5_000;

const defaultSleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function rateLimitDelayMs(error) {
  const message = String(error?.message || '');
  if (error?.status !== 429 && !/rate[\s-]?limit/i.test(message)) return 0;
  const match = message.match(/retry\s+after\s+(\d+(?:\.\d+)?)\s*(ms|s|sec|second)/i);
  if (match) {
    const value = Number(match[1]);
    const ms = match[2].toLowerCase() === 'ms' ? value : value * 1000;
    if (Number.isFinite(ms) && ms > 0) return Math.min(MAX_RATE_LIMIT_WAIT_MS, Math.max(500, Math.ceil(ms) + 200));
  }
  return 1_500;
}

const timeOf = value => Date.parse(value) || 0;
const dateAt = value => new Date(value).toISOString();
const viewsAge = (sample, post) => timeOf(sample.measuredAt) - timeOf(post.publishedAt);

function readyToCheck(post, now) {
  if (post.status === 'failed' || post.status === 'cancelled' || timeOf(post.scheduledAt) > now) return false;
  const published = timeOf(post.publishedAt);
  if (!published) return (timeOf(post.scheduledAt || post.createdAt) || now) >= now - METRIC_LOOKBACK;
  const age = now - published;
  if (age < DAY || age > METRIC_LOOKBACK || post.checkpoints?.week) return false;
  if (!post.checkpoints?.day && age < 3 * DAY) return true;
  if (age >= 7 * DAY && age < 14 * DAY) return true;
  return age >= 14 * DAY && timeOf(post.latest?.collectedAt) < published + 14 * DAY;
}

function applyPerformance(post, result, now) {
  post.checkedAt = dateAt(now);
  if (result.status === 'failed') {
    post.status = 'failed';
    return;
  }
  if (result.videoId) post.videoId = result.videoId;
  if (result.publishedAt) post.publishedAt = result.publishedAt;
  if (!result.metrics || !post.publishedAt || !post.videoId) return;
  const measured = timeOf(result.measuredAt);
  if (!measured || measured < timeOf(post.publishedAt) || measured > now + HOUR) return;

  post.status = 'published';
  const sample = { ...result.metrics, measuredAt: dateAt(measured), collectedAt: dateAt(now) };
  if (measured >= timeOf(post.latest?.measuredAt)) post.latest = sample;
  post.checkpoints ||= {};
  const age = viewsAge(sample, post);
  if (!post.checkpoints.day && age >= DAY && age < 3 * DAY) post.checkpoints.day = sample;
  if (!post.checkpoints.week && age >= 7 * DAY && age < 14 * DAY) post.checkpoints.week = sample;
}

/** yt-retention's opening loss, steep drops and gradual middle loss, scaled to a Short. */
function summarizeRetention(result, durationSec) {
  const duration = result?.durationSec || durationSec;
  if (!Number.isFinite(duration) || duration <= 0 || !Array.isArray(result?.points)) return null;
  const byPosition = new Map();
  for (const { elapsedVideoTimeRatio: position, audienceWatchRatio: watching } of result.points.filter(Boolean)) {
    if (Number.isFinite(position) && position >= 0 && position <= 1 && Number.isFinite(watching) && watching >= 0) {
      byPosition.set(position, watching);
    }
  }
  const points = [...byPosition].sort(([a], [b]) => a - b);
  if (points.length < 8 || points[0][0] > 0.05) return null;
  const openingEnd = Math.min(15 / duration, 1 / 3);
  const opening = points.filter(([position]) => position <= openingEnd + 0.005);
  if (!opening.length || opening.at(-1)[0] < openingEnd * 0.8) return null;
  const openingLoss = Math.max(0, points[0][1] - Math.min(...opening.map(([, watching]) => watching)));
  const drops = points.slice(1).map(([position, watching], index) => ({
    position: points[index][0],
    gap: position - points[index][0],
    loss: points[index][1] - watching
  })).filter(point => point.gap <= 0.05 && point.loss >= 0.12);
  const cliff = drops.sort((a, b) => b.loss - a.loss)[0];
  const middle = points.filter(([position]) => position > openingEnd && position <= 0.85);
  const first = middle[0];
  const last = middle.at(-1);
  const slide = first && last[0] - first[0] >= 0.3 ? Math.max(0, first[1] - last[1]) : 0;
  return {
    openingLoss: Math.round(openingLoss * 100), openingSeconds: Math.round(openingEnd * duration),
    cliff: cliff ? { seconds: Math.round(cliff.position * duration), loss: Math.round(cliff.loss * 100) } : null,
    middleLoss: Math.round(slide * 100)
  };
}

function retentionFocus(posts) {
  const reports = posts.filter(post => post.retention).slice(0, 8).map(post => post.retention);
  const minimum = Math.max(2, Math.ceil(reports.length / 2));
  if (reports.some(report => report.openingLoss >= 45)) return 'opening';
  if (reports.filter(report => report.openingLoss >= 25).length >= minimum) return 'opening';
  if (reports.filter(report => report.cliff || report.middleLoss >= 20).length >= minimum) return 'pacing';
  // When retention curves are sparse or quota-limited, low median 1-day views across settled Shorts
  // signal swipe-aways in the opening seconds, so tighten clip openings proactively.
  const settledViews = posts
    .filter(post => Number.isSafeInteger(post.checkpoints?.day?.views))
    .slice(0, 10)
    .map(post => post.checkpoints.day.views)
    .sort((a, b) => a - b);
  if (settledViews.length >= 5) {
    const mid = settledViews.length >> 1;
    const medianViews = settledViews.length % 2
      ? settledViews[mid]
      : (settledViews[mid - 1] + settledViews[mid]) / 2;
    if (medianViews <= 25) return 'opening';
  }
  return '';
}

/** Build the next snapshot from durable receipts and read-only YouTube metrics. */
async function collectLearning(previous, receipts, readPerformance, now, readRetention, {
  paceMs = DEFAULT_PACE_MS,
  sleep = defaultSleep
} = {}) {
  const posts = new Map((previous?.posts || []).map(post => [post.postId, structuredClone(post)]));
  for (const receipt of receipts) {
    const known = posts.get(receipt.postId);
    if (!known) posts.set(receipt.postId, { ...receipt });
    else if (!known.publishedAt && Object.hasOwn(receipt, 'scheduledAt')) known.scheduledAt = receipt.scheduledAt;
  }
  const latest = [...posts.values()].sort((a, b) => timeOf(b.scheduledAt || b.createdAt) - timeOf(a.scheduledAt || a.createdAt))
    .slice(0, MAX_POSTS);
  const dayCheckpointDue = post => {
    const published = timeOf(post.publishedAt);
    return Boolean(published && !post.checkpoints?.day && now - published >= DAY && now - published < 3 * DAY);
  };
  const due = latest.filter(post => readyToCheck(post, now))
    .sort((a, b) => Number(dayCheckpointDue(b)) - Number(dayCheckpointDue(a)) || timeOf(a.checkedAt) - timeOf(b.checkedAt))
    .slice(0, POSTS_PER_SYNC);
  // Pace performance lookups sequentially with 429 retry so Zernio's per-second rate limit is never tripped.
  let error = '';
  for (let index = 0; index < due.length; index++) {
    const post = due[index];
    if (index > 0 && paceMs > 0) await sleep(paceMs);
    let attempts = 0;
    while (true) {
      try {
        const value = await readPerformance(post.postId);
        applyPerformance(post, value, now);
        break;
      } catch (err) {
        const waitMs = attempts < 1 ? rateLimitDelayMs(err) : 0;
        if (waitMs > 0) {
          attempts++;
          await sleep(waitMs);
          continue;
        }
        post.checkedAt = dateAt(now);
        error ||= String(err?.message || 'Could not sync YouTube performance.');
        break;
      }
    }
  }
  let retentionError = previous?.retentionError || '';
  if (readRetention) {
    const retentionDue = latest.filter(post => post.status === 'published' && post.videoId && !post.retention &&
      !post.retentionUnavailable &&
      now - timeOf(post.publishedAt) >= 4 * DAY && now - timeOf(post.publishedAt) <= METRIC_LOOKBACK &&
      now - timeOf(post.retentionCheckedAt) >= DAY)
      .sort((a, b) => timeOf(a.retentionCheckedAt) - timeOf(b.retentionCheckedAt)).slice(0, RETENTION_PER_SYNC);
    if (retentionDue.length) retentionError = '';
    for (const post of retentionDue) {
      post.retentionCheckedAt = dateAt(now);
      try {
        const report = summarizeRetention(await readRetention(post.videoId), post.durationSec);
        if (report) post.retention = report;
      } catch (error) {
        const message = String(error?.message || 'Could not read YouTube audience retention.');
        if (/video not found|not found/i.test(message)) {
          // A deleted or removed YouTube video will never have retention; stop polling it permanently.
          post.retentionUnavailable = true;
        } else {
          retentionError ||= message;
        }
      }
    }
  }
  return { posts: latest, lastSyncAt: dateAt(now), error, retentionError };
}

function publicLearning(history, syncing, error) {
  const posts = history?.posts || [];
  return {
    syncing: Boolean(syncing), error: error || history?.error || '', lastSyncAt: history?.lastSyncAt || null,
    retentionError: history?.retentionError || '',
    accessVerifiedAt: history?.accessVerifiedAt || null,
    tracked: posts.length, measured: posts.filter(post => post.latest).length,
    daySamples: posts.filter(post => post.checkpoints?.day).length,
    weekSamples: posts.filter(post => post.checkpoints?.week).length,
    posts: posts.filter(post => post.latest || post.status === 'failed').slice(0, 5).map(post => ({
      postId: post.postId, title: post.title, videoId: post.videoId, status: post.status,
      latest: post.latest, checkpoints: post.checkpoints, retention: post.retention
    }))
  };
}

module.exports = { collectLearning, publicLearning, retentionFocus };
