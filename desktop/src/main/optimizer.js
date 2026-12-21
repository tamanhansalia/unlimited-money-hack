// Phase 4: controlled, reversible auto-optimization experiments driven by real YouTube 1-day results.
//
// Follows yt-audit's core rule: test ONE setting at a time using a balanced 50/50 split of comparable Shorts,
// adopt a change only when the variant beats baseline by a clear margin (1.25× median 1-day views with at least
// 4 settled samples per arm), and keep a full decision log so any adopted change can be reverted in one click.

const { randomUUID } = require('node:crypto');

const MIN_BASELINE_SAMPLES = 4;
const MIN_ARM_SAMPLES = 4;
const MAX_VARIANT_SAMPLES = 5;
const MIN_MEDIAN_VIEWS = 50;
const MIN_GAIN = 1.25;
const LOSS_STOP = 0.75;
const MAX_ASSIGNMENTS = 240;
const MAX_DECISIONS = 20;
const UNDERPERFORM_RATIO = 0.45;
const MIN_UNDERPERFORM_POSTS = 5;
const SETTLE_MS = 48 * 3_600_000;

const round = value => Math.round(value * 100) / 100;

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

const LENGTH_LABELS = { '15-30': '15–30s clips', '30-60': '30–60s clips', '30': '30s clips', auto: 'Auto length' };
const SUBTITLE_LABELS = { karaoke: 'Karaoke captions', punch: 'Punch captions', spotlight: 'Spotlight captions', classic: 'Classic captions', clean: 'Clean captions', box: 'Box captions', off: 'No captions' };

function formatSetting(field, value) {
  if (field === 'hook') return value ? 'Hook on screen' : 'No on-screen hook';
  if (field === 'length') return LENGTH_LABELS[value] || String(value);
  if (field === 'subtitles') return SUBTITLE_LABELS[value] || String(value);
  return String(value);
}

/** Candidate single-variable experiments ordered by Shorts impact. Respects 30–60s and never shortens clips to 15–30s. */
function candidateExperiments(profile) {
  const candidates = [];
  if (profile.hook === false) {
    candidates.push({ field: 'hook', from: false, to: true, label: 'Turn on on-screen hook' });
  }
  if (profile.length === '15-30' || profile.length === 'auto' || profile.length === '30') {
    candidates.push({ field: 'length', from: profile.length, to: '30-60', label: 'Longer clips (30–60s)' });
  }
  if (profile.subtitles && profile.subtitles !== 'off') {
    if (profile.subtitles === 'karaoke') {
      candidates.push({ field: 'subtitles', from: 'karaoke', to: 'punch', label: 'Punch motion captions' });
    } else {
      candidates.push({ field: 'subtitles', from: profile.subtitles, to: 'karaoke', label: 'Karaoke motion captions' });
    }
  }
  if (profile.hook === true) {
    candidates.push({ field: 'hook', from: true, to: false, label: 'Test without on-screen hook' });
  }
  return candidates;
}

function isEligibleExperiment(active, profile) {
  return Boolean(active) && profile[active.field] === active.from && candidateExperiments(profile).some(
    candidate => candidate.field === active.field && candidate.from === active.from && candidate.to === active.to
  );
}

function emptyState() {
  return { active: null, decisions: [], assignments: {} };
}

function normalizeState(saved) {
  if (!saved || typeof saved !== 'object') return emptyState();
  return {
    active: saved.active && typeof saved.active === 'object' ? { ...saved.active } : null,
    decisions: Array.isArray(saved.decisions) ? saved.decisions.map(item => ({ ...item })) : [],
    assignments: saved.assignments && typeof saved.assignments === 'object' ? { ...saved.assignments } : {}
  };
}

function measuredDayViews(posts) {
  return (Array.isArray(posts) ? posts : []).filter(post => Number.isSafeInteger(post.checkpoints?.day?.views));
}

function armViews(posts, assignments, experimentId) {
  const baseline = [];
  const variant = [];
  for (const post of measuredDayViews(posts)) {
    const tag = assignments[post.clipId];
    if (!tag || tag.experimentId !== experimentId) continue;
    if (tag.arm === 'variant') variant.push(post.checkpoints.day.views);
    else if (tag.arm === 'baseline') baseline.push(post.checkpoints.day.views);
  }
  return { baseline, variant };
}

/**
 * Evaluate the active experiment or launch the next eligible one once the campaign has baseline samples.
 * Returns { state, apply, event }. When `apply` is non-null, the caller updates `profile[apply.field] = apply.value`.
 */
function evaluateOptimization(savedState, profile, posts, now = Date.now()) {
  const state = normalizeState(savedState);
  const at = new Date(now).toISOString();
  const measured = measuredDayViews(posts);

  if (state.active) {
    const active = state.active;
    if (!isEligibleExperiment(active, profile)) {
      state.active = null;
      return { state, apply: null, event: { kind: 'cancelled', experiment: active } };
    }
    const { baseline, variant } = armViews(posts, state.assignments, active.id);
    if (baseline.length >= MIN_ARM_SAMPLES && variant.length >= MIN_ARM_SAMPLES) {
      const bm = median(baseline);
      const vm = median(variant);
      if (Math.max(bm, vm) < MIN_MEDIAN_VIEWS) return { state, apply: null, event: null };
      const ratio = bm > 0 ? round(vm / bm) : (vm >= MIN_MEDIAN_VIEWS ? MIN_GAIN : 0);
      const won = (bm > 0 && ratio >= MIN_GAIN) || (bm === 0 && vm >= MIN_MEDIAN_VIEWS);
      const lost = !won && ((bm > 0 && ratio <= LOSS_STOP) || variant.length >= MAX_VARIANT_SAMPLES);
      if (won || lost) {
        const decision = {
          id: active.id,
          at,
          field: active.field,
          label: active.label,
          from: active.from,
          to: active.to,
          fromLabel: formatSetting(active.field, active.from),
          toLabel: formatSetting(active.field, active.to),
          status: won ? 'applied' : 'kept-baseline',
          baselineMedian: Math.round(bm),
          variantMedian: Math.round(vm),
          ratio,
          baselineCount: baseline.length,
          variantCount: variant.length
        };
        state.active = null;
        state.decisions = [decision, ...state.decisions].slice(0, MAX_DECISIONS);
        return {
          state,
          apply: won ? { field: active.field, value: active.to, decision } : null,
          event: { kind: won ? 'applied' : 'kept-baseline', decision }
        };
      }
    }
    return { state, apply: null, event: null };
  }

  if (measured.length < MIN_BASELINE_SAMPLES) return { state, apply: null, event: null };
  // Avoid running A/B tests (e.g. disabling hooks) when Shorts have not yet reached meaningful views.
  if (median(measured.map(post => post.checkpoints.day.views)) < MIN_MEDIAN_VIEWS) {
    return { state, apply: null, event: null };
  }

  const tried = item => state.decisions.some(decision =>
    decision.field === item.field && decision.from === item.from && decision.to === item.to);
  const next = candidateExperiments(profile).find(candidate => !tried(candidate));
  if (!next) return { state, apply: null, event: null };

  state.active = {
    id: randomUUID(),
    startedAt: at,
    ...next,
    fromLabel: formatSetting(next.field, next.from),
    toLabel: formatSetting(next.field, next.to),
    nextArm: 'variant',
    baselineAssigned: 0,
    variantAssigned: 0
  };
  return { state, apply: null, event: { kind: 'started', experiment: state.active } };
}

/** Choose generation settings for the next video in a run (50/50 balanced split during an active experiment). */
function pickRunSettings(savedState, profile) {
  const base = {
    arm: null, experimentId: null, field: null,
    length: profile.length, hook: profile.hook, subtitles: profile.subtitles
  };
  if (!savedState?.active) return base;
  const active = savedState.active;
  if (!isEligibleExperiment(active, profile)) return base;
  const bCount = active.baselineAssigned || 0;
  const vCount = active.variantAssigned || 0;
  const arm = vCount < bCount ? 'variant' : bCount < vCount ? 'baseline' : (active.nextArm || 'variant');
  active.nextArm = arm === 'variant' ? 'baseline' : 'variant';
  const result = { ...base, arm, experimentId: active.id, field: active.field };
  if (arm === 'variant') result[active.field] = active.to;
  return result;
}

/** Tag newly produced clips with their experiment arm so 1-day YouTube analytics score them accurately. */
function recordExperimentClips(savedState, experimentId, arm, clipIds) {
  if (!savedState || !experimentId || !arm || !Array.isArray(clipIds) || !clipIds.length) return;
  savedState.assignments ||= {};
  for (const clipId of clipIds) {
    if (!clipId) continue;
    savedState.assignments[clipId] = { experimentId, arm };
  }
  const keys = Object.keys(savedState.assignments);
  if (keys.length > MAX_ASSIGNMENTS) {
    for (const old of keys.slice(0, keys.length - MAX_ASSIGNMENTS)) delete savedState.assignments[old];
  }
  if (savedState.active?.id === experimentId) {
    if (arm === 'variant') savedState.active.variantAssigned = (savedState.active.variantAssigned || 0) + clipIds.length;
    else if (arm === 'baseline') savedState.active.baselineAssigned = (savedState.active.baselineAssigned || 0) + clipIds.length;
  }
}

/** Revert an applied decision back to its previous setting and mark it reverted so it won't re-apply. */
function revertDecision(savedState, decisionId, now = Date.now()) {
  const state = normalizeState(savedState);
  const decision = state.decisions.find(item => item.id === decisionId);
  if (!decision || decision.status !== 'applied') {
    throw new Error('That auto-optimization change cannot be reverted.');
  }
  decision.status = 'reverted';
  decision.revertedAt = new Date(now).toISOString();
  if (state.active?.field === decision.field) state.active = null;
  return {
    state,
    restore: { field: decision.field, value: decision.from },
    decision
  };
}

/** Renderer-facing summary of active experiment progress and recent decisions. */
function publicOptimization(savedState, posts) {
  const state = normalizeState(savedState);
  const measured = measuredDayViews(posts);
  let active = null;
  if (state.active) {
    const { baseline, variant } = armViews(posts, state.assignments, state.active.id);
    active = {
      id: state.active.id,
      field: state.active.field,
      label: state.active.label,
      fromLabel: state.active.fromLabel || formatSetting(state.active.field, state.active.from),
      toLabel: state.active.toLabel || formatSetting(state.active.field, state.active.to),
      startedAt: state.active.startedAt,
      baselineCount: baseline.length,
      variantCount: variant.length,
      needed: MIN_ARM_SAMPLES
    };
  }
  return {
    active,
    waitingForBaseline: !active && measured.length < MIN_BASELINE_SAMPLES
      ? { current: measured.length, needed: MIN_BASELINE_SAMPLES }
      : null,
    decisions: state.decisions.slice(0, 8)
  };
}

/**
 * Published campaign Shorts (>= 48h old) that earned <= 45% of the campaign median and have a strong
 * pre-scored alternative title from yt-package ready to try in YouTube Studio.
 */
function findUnderperformers(posts, clips, now = Date.now()) {
  const measured = measuredDayViews(posts);
  if (measured.length < MIN_UNDERPERFORM_POSTS) return [];
  const typical = median(measured.map(post => post.checkpoints.day.views));
  if (!(typical > 0)) return [];
  const byId = new Map((Array.isArray(clips) ? clips : []).map(clip => [clip.id, clip]));
  const flagged = [];
  for (const post of measured) {
    const published = Date.parse(post.publishedAt || '');
    if (!Number.isFinite(published) || now - published < SETTLE_MS) continue;
    const views = post.checkpoints.day.views;
    if (views > typical * UNDERPERFORM_RATIO) continue;
    const clip = byId.get(post.clipId);
    const alt = clip?.packaging?.alternatives?.find(item => item.title && item.title !== post.title);
    if (!alt) continue;
    flagged.push({
      clipId: post.clipId,
      videoId: post.videoId || '',
      title: post.title,
      views,
      median: Math.round(typical),
      suggestedTitle: alt.title,
      suggestedScore: alt.score
    });
  }
  return flagged.sort((a, b) => a.views - b.views).slice(0, 2);
}

module.exports = {
  evaluateOptimization, pickRunSettings, recordExperimentClips, revertDecision,
  publicOptimization, findUnderperformers, candidateExperiments,
  MIN_BASELINE_SAMPLES, MIN_ARM_SAMPLES, MAX_VARIANT_SAMPLES, MIN_MEDIAN_VIEWS, MIN_GAIN
};
