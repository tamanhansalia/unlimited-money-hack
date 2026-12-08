// Posting times learned from the channel's own YouTube history.
//
// yt-plan: a post goes out when the channel's own analytics say is best ("do not assume Tuesday").
// yt-viral: raw views rank channel size and luck, so each Short is scored as a multiple of the median of
// the Shorts posted around it. Channel growth and one viral hit then cannot pick the hour on their own.
// yt-audit: consistency beats bursts, so learned times stay at least two hours apart.
//
// The person's times are kept until the evidence is clear: at least 12 settled Shorts, three in an hour,
// and a learned hour must beat the slot it replaces by 20%.

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const SETTLE_MS = 2 * DAY_MS;
const LOOKBACK_MS = 90 * DAY_MS;
const NEIGHBOURS = 10;
const MIN_POSTS = 12;
const MIN_BUCKET = 3;
const MIN_MEDIAN_VIEWS = 50;
const MIN_GAIN = 1.2;
const MIN_SPACING_HOURS = 2;
const SHORT_MAX_SEC = 180;
const WEAK_WEEKDAY_MULTIPLE = 0.75;
// Prime local hours (08:00–23:00) explored one slot at a time when Auto timing is enabled.
const PRIME_EXPLORE_ORDER = [20, 22, 19, 17, 13, 16, 11, 14, 10, 23, 8, 15, 18, 21, 9, 12];
const WEEKDAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const round = value => Math.round(value * 100) / 100;
const hourOfTime = time => Number(time.slice(0, 2));
const label = hour => String(hour).padStart(2, '0') + ':00';

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/** Each settled Short as a multiple of its neighbours' median views, grouped by local hour and weekday. */
function hourStats(posts, { now, hourOf, dayOf }) {
  const usable = posts
    .map(post => ({ views: post.views, durationSec: post.durationSec, at: Date.parse(post.publishedAt) }))
    .filter(post => Number.isSafeInteger(post.views) && post.views >= 0 && Number.isFinite(post.at) &&
      post.at <= now - SETTLE_MS && post.at >= now - LOOKBACK_MS &&
      !(post.durationSec > SHORT_MAX_SEC))
    .sort((a, b) => a.at - b.at);
  const buckets = new Map();
  const weekdayBuckets = new Map();
  let scored = 0;
  usable.forEach((post, index) => {
    const around = usable.filter((_, other) => other !== index)
      .sort((a, b) => Math.abs(a.at - post.at) - Math.abs(b.at - post.at))
      .slice(0, NEIGHBOURS);
    const baseline = around.length ? median(around.map(item => item.views)) : 0;
    if (!(baseline > 0)) return;
    scored++;
    const ratio = post.views / baseline;
    const hour = hourOf(post.at);
    if (!buckets.has(hour)) buckets.set(hour, []);
    buckets.get(hour).push(ratio);
    const day = dayOf(post.at);
    if (!weekdayBuckets.has(day)) weekdayBuckets.set(day, []);
    weekdayBuckets.get(day).push(ratio);
  });
  const hours = [...buckets].map(([hour, values]) => ({ hour, posts: values.length, multiple: round(median(values)) }))
    .sort((a, b) => a.hour - b.hour);
  const weekdays = [...weekdayBuckets]
    .filter(([, values]) => values.length >= MIN_BUCKET)
    .map(([day, values]) => ({ day, name: WEEKDAY_NAMES[day] || String(day), posts: values.length, multiple: round(median(values)) }))
    .sort((a, b) => b.multiple - a.multiple || a.day - b.day);
  const overallMedian = usable.length ? median(usable.map(item => item.views)) : 0;
  return { posts: scored, hours, weekdays, medianViews: round(overallMedian) };
}

/**
 * The posting times to use: the person's `current` times, with the weakest replaced by an hour the channel's
 * history clearly favours. When `explore` is true (Auto timing mode) and every current slot has baseline data,
 * uses one weakest slot to test an untested prime hour until it gathers MIN_BUCKET settled Shorts.
 */
function learnPostingTimes(posts, current, {
  now = Date.now(),
  hourOf = at => new Date(at).getHours(),
  dayOf = at => new Date(at).getDay(),
  explore = false
} = {}) {
  const stats = hourStats(Array.isArray(posts) ? posts : [], { now, hourOf, dayOf });
  const countsByHour = new Map(stats.hours.map(bucket => [bucket.hour, bucket.posts]));
  const known = new Map(stats.hours.filter(bucket => bucket.posts >= MIN_BUCKET).map(bucket => [bucket.hour, bucket]));
  const best = [...known.values()].sort((a, b) => b.multiple - a.multiple || a.hour - b.hour);
  const weekdaySummary = stats.posts >= MIN_POSTS && stats.weekdays.length >= 2 ? {
    best: stats.weekdays[0],
    weakest: stats.weekdays.at(-1).multiple <= WEAK_WEEKDAY_MULTIPLE ? stats.weekdays.at(-1) : null
  } : null;
  const hasSignal = stats.medianViews >= MIN_MEDIAN_VIEWS;
  const result = {
    times: [...current].sort(), changes: [], exploring: null, weekdays: hasSignal ? weekdaySummary : null,
    posts: stats.posts, needed: MIN_POSTS, medianViews: stats.medianViews,
    learned: stats.posts >= MIN_POSTS && known.size > 0 && hasSignal,
    best: best.slice(0, 3).map(bucket => ({ ...bucket, time: label(bucket.hour) }))
  };
  if (!result.learned) return result;

  // With no evidence for an hour, assume it does as well as the channel's median.
  const scoreOf = time => known.get(hourOfTime(time))?.multiple ?? 1;
  const spaced = (hour, times) => times.every(time => {
    const distance = Math.abs(hourOfTime(time) - hour) % 24;
    return Math.min(distance, 24 - distance) >= MIN_SPACING_HOURS;
  });
  const times = [...current];
  const promoted = new Set();
  for (const bucket of best) {
    if (times.some(time => hourOfTime(time) === bucket.hour)) continue;
    const [weakScore, weakIndex] = times.map((time, index) => [scoreOf(time), index]).sort((a, b) => a[0] - b[0])[0];
    // Hours are ranked best first, so once one cannot clearly beat the weakest slot, none can.
    if (bucket.multiple < weakScore * MIN_GAIN) break;
    if (!spaced(bucket.hour, times.filter((_, index) => index !== weakIndex))) continue;
    result.changes.push({ from: times[weakIndex], to: label(bucket.hour), was: round(weakScore), now: bucket.multiple, posts: bucket.posts });
    times[weakIndex] = label(bucket.hour);
    promoted.add(weakIndex);
  }

  // Phase 2 (yt-plan exploration): once every active slot has baseline evidence, test one untested prime hour
  // in the weakest non-promoted slot so Autopilot can discover stronger hours it has never tried.
  if (explore && times.length >= 2 && times.every(time => known.has(hourOfTime(time)))) {
    const weakPool = times
      .map((time, index) => ({ time, index, score: scoreOf(time) }))
      .filter(entry => !promoted.has(entry.index))
      // On a tight 2-slot schedule, never sacrifice a slot already performing at or above channel median.
      .filter(entry => times.length > 2 || entry.score < 0.95)
      .sort((a, b) => a.score - b.score || a.index - b.index);
    const weak = weakPool[0];
    if (weak) {
      const others = times.filter((_, index) => index !== weak.index);
      const candidates = PRIME_EXPLORE_ORDER
        .filter(hour => (countsByHour.get(hour) || 0) < MIN_BUCKET &&
          !times.some(time => hourOfTime(time) === hour) &&
          spaced(hour, others))
        .map((hour, order) => ({ hour, posts: countsByHour.get(hour) || 0, order }))
        // Finish an in-progress hour (1–2 posts) before opening a brand-new 0-post hour.
        .sort((a, b) => b.posts - a.posts || a.order - b.order);
      if (candidates.length) {
        const chosen = candidates[0];
        result.exploring = {
          from: weak.time, time: label(chosen.hour), hour: chosen.hour,
          posts: chosen.posts, needed: MIN_BUCKET, was: round(weak.score)
        };
        times[weak.index] = label(chosen.hour);
      }
    }
  }

  result.times = [...new Set(times)].sort();
  return result;
}

module.exports = { learnPostingTimes, MIN_POSTS, MIN_BUCKET, MIN_MEDIAN_VIEWS, PRIME_EXPLORE_ORDER };
