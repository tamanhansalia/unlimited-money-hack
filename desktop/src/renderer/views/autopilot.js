// Autopilot page: niche profiles that find videos, cut Shorts, write the copy and schedule posts on their own.
// The list shows one compact row per autopilot. A row expands into tabs (Clips, Activity, Insights, Performance).
// New and Edit open a single-column form at #/autopilot/new and #/autopilot/edit/<id>.
import { h, icon, reconcile, setText, stagger } from '../core/dom.js';
import { state, subscribe } from '../core/store.js';
import { duration, plural } from '../core/format.js';
import { api, errorMessage } from '../core/api.js';
import { toast } from '../core/toast.js';
import { button, chip, emptyState, iconButton, openDialog, setBusy, spinner } from '../core/components.js';
import { SUPPORTED, platformInfo, refreshAccount } from '../core/account.js';
import { CLIP_LENGTHS, SUBTITLE_STYLES, clipLengthById, readGenerationSettings } from '../core/generation-settings.js';
import { getJob, isActiveJob, stageLabel } from '../core/jobs.js';
import { canRescheduleJob, canRetryJob, isRetryingJob, postingTime, publishingStatus, retryPublishingJob } from '../core/publishing-jobs.js';
import { openRescheduleDialog } from './reschedule.js';
import { attachPoster, keyOf as posterKey } from '../core/thumbs.js';
import { navigate, hrefFor } from '../core/router.js';
import {
  FRAMING_CHOICES, QUEUE_DAY_CHOICES, REPEAT_CHOICES, blankProfile, defaultPostingTimes,
  nextSuggestedTime, refreshAutopilot, removeAutopilot, revertAutopilotOptimization, saveAutopilot,
  startAutopilot, stopAutopilot, syncAutopilotLearning, hindiStandUpPreset, whatIfPreset, aiTechExplainerPreset, financeExplainerPreset
} from '../core/autopilot.js';
import { createCliFields, sourceLanguageSelect } from './cli-fields.js';
import { openClipSheet } from './sheet.js';

const ACTIVITY_PREVIEW = 8;
const CLIPS_PER_PAGE = 6;
const MAX_TIMES = 8;
const FILM_STYLE = 'film-3d';
let nextUid = 0;

/* ───────── Text helpers ───────── */

const when = iso => {
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return '';
  const today = new Date().toDateString() === date.toDateString();
  return date.toLocaleString(undefined, today
    ? { hour: 'numeric', minute: '2-digit' }
    : { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
};
const platformList = keys => keys.map(key => platformInfo(key).name).join(', ');
const repeatLabel = hours => REPEAT_CHOICES.find(choice => choice.hours === hours)?.label || 'Once';
const timeLabel = value => {
  const [hours, minutes] = value.split(':').map(Number);
  return new Date(2000, 0, 1, hours, minutes).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
};

/** The line under the name: where videos come from, how much a run makes, where clips go, how often it runs. */
function summary(profile) {
  const sources = profile.contentMode === 'explainer'
    ? `AI Explainer (${profile.explainer?.category || 'ai'} · ${profile.explainer?.format || 'short'})`
    : [profile.channels.length && plural(profile.channels.length, 'channel'),
      profile.keywords.length && plural(profile.keywords.length, 'search', 'searches')].filter(Boolean).join(' + ');
  const learned = profile.state?.timing?.learned;
  const exploring = profile.state?.timing?.exploring;
  const times = learned ? profile.state.timing.times : profile.publish.times;
  const scheduling = profile.publish.mode === 'schedule';
  const noun = profile.publish.platforms?.length === 1 && profile.publish.platforms[0] === 'facebook' ? 'Reel' : 'Short';
  const volume = scheduling && profile.publish.fillDaily
    ? `${plural(times.length, noun)}/day (${plural(profile.publish.queueDays ?? 7, 'day')} ahead)`
    : `${plural(profile.videosPerRun, 'video')} per run`;
  const timingTag = exploring ? ` (auto · testing ${timeLabel(exploring.time)})`
    : learned ? ' (learned)'
    : profile.publish.timingMode === 'auto' ? ' (auto)' : '';
  const posting = scheduling
    ? `${platformList(profile.publish.platforms) || 'Posts'} at ${times.map(timeLabel).join(', ')}${timingTag}`
    : 'Kept for review';
  return [sources || profile.niche, volume, clipLengthById(profile.length).label, posting,
    profile.repeatHours ? repeatLabel(profile.repeatHours) : 'Runs once'].filter(Boolean).join(' · ');
}

function status(profile) {
  const run = profile.state;
  if (run.stopping) return { text: 'Stopping…', kind: 'warn' };
  if (run.running) return { text: 'Running', kind: 'ready', live: true };
  if (run.enabled) {
    const parts = [
      profile.publish.mode === 'schedule' && run.openSlots === 0 && 'Schedule full',
      run.nextRunAt && `Next run ${when(run.nextRunAt)}`
    ].filter(Boolean);
    return { text: 'On', kind: 'ok', note: parts.join(' · ') };
  }
  if (run.lastError) return { text: 'Needs attention', kind: 'bad' };
  return { text: 'Off' };
}

function stats(profile) {
  const run = profile.state;
  const schedule = profile.publish.mode === 'schedule';
  const dailyTarget = run.dailyTarget || profile.publish.times.length;
  const queueDays = run.queueDays || profile.publish.queueDays || 7;
  const capacity = dailyTarget * queueDays;
  const inWindow = run.queuedInWindow ?? run.scheduled;
  const queuedValue = profile.publish.fillDaily
    ? (run.scheduled > inWindow
      ? `${inWindow.toLocaleString()} / ${capacity.toLocaleString()} (${run.scheduled.toLocaleString()} total)`
      : `${inWindow.toLocaleString()} / ${capacity.toLocaleString()}`)
    : run.scheduled.toLocaleString();
  return [
    schedule && ['Today', `${(run.scheduledToday ?? 0).toLocaleString()} / ${dailyTarget.toLocaleString()}`],
    schedule && ['Posts scheduled', queuedValue],
    schedule && ['Next post', run.nextPostAt ? when(run.nextPostAt) : '—'],
    ['Videos clipped', run.processed.toLocaleString()],
    ['Last run', run.lastRunAt ? when(run.lastRunAt) : 'Never']
  ].filter(Boolean);
}

/* ───────── Detail tabs ───────── */

function logItem(entry) {
  return h('li', { class: 'ap-row ap-log', dataset: { level: entry.level } },
    h('time', { class: 'ap-log__time', dateTime: entry.at, text: when(entry.at) }),
    h('span', { class: 'ap-log__text', text: entry.text }));
}

function activityPanel() {
  const list = h('ol', { class: 'ap-rows' });
  const empty = h('p', { class: 'ap-panel__empty', text: 'No activity yet' });
  const more = button({ label: 'Show all', variant: 'ghost', size: 'sm' });
  const el = h('div', { class: 'ap-panel' }, empty, list, more);
  let expanded = false;
  let entries = [];

  more.addEventListener('click', () => { expanded = !expanded; paint(entries); });

  function paint(activity) {
    entries = activity;
    reconcile(list, expanded ? activity : activity.slice(0, ACTIVITY_PREVIEW), entry => entry.at + entry.text, logItem);
    empty.hidden = activity.length > 0;
    list.hidden = !activity.length;
    more.hidden = activity.length <= ACTIVITY_PREVIEW;
    setText(more.querySelector('.btn__label'), expanded ? 'Show less' : `Show all ${activity.length}`);
  }

  return { el, paint };
}

function performancePanel(id) {
  const sync = button({ label: 'Sync now', icon: 'arrows-clockwise', size: 'sm' });
  const summaryLine = h('p', { class: 'ap-perf__summary', role: 'status' });
  const error = h('p', { class: 'callout callout--bad', role: 'alert' });
  const posts = h('ul', { class: 'ap-rows' });
  const el = h('div', { class: 'ap-panel' }, h('div', { class: 'ap-perf__head' }, summaryLine, sync), error, posts);

  sync.addEventListener('click', async () => {
    setBusy(sync, true, 'Syncing…');
    try { await syncAutopilotLearning(id); }
    catch (cause) {
      setBusy(sync, false);
      toast(errorMessage(cause), { kind: 'error' });
    }
  });

  function paint(history) {
    if (!history) return;
    setBusy(sync, history.syncing, 'Syncing…');
    const updated = history.lastSyncAt ? ` · Checked ${when(history.lastSyncAt)}` : '';
    const waiting = history.accessVerifiedAt ? 'No performance data yet.' : 'Analytics connection unverified.';
    summaryLine.hidden = !history.tracked && Boolean(history.error);
    setText(summaryLine, history.tracked
      ? `${plural(history.tracked, 'post')} tracked · ${history.daySamples} with a 1-day sample · ${history.weekSamples} with a 7-day sample${updated}`
      : waiting);
    error.hidden = !history.error && !history.retentionError;
    setText(error, history.error || history.retentionError);
    posts.hidden = !history.posts.length;
    reconcile(posts, history.posts, post => JSON.stringify([post.postId, post.title, post.latest?.measuredAt, post.status, post.retention]), post => {
      const external = post.videoId && button({ label: 'Open Short', size: 'sm', variant: 'ghost', onClick: () => {
        api.openExternal('https://www.youtube.com/shorts/' + post.videoId)
          .catch(cause => toast(errorMessage(cause), { kind: 'error' }));
      } });
      const latest = post.latest;
      const metrics = latest ? [plural(latest.views, 'view'), latest.likes !== null && plural(latest.likes, 'like'),
        latest.comments !== null && plural(latest.comments, 'comment')].filter(Boolean).join(' · ') : 'Publishing failed';
      const samples = [['1 day', post.checkpoints?.day], ['7 days', post.checkpoints?.week]]
        .filter(([, sample]) => sample).map(([label, sample]) => `${label} · ${plural(sample.views, 'view')}`).join('  /  ');
      const measured = [latest && `Measured ${when(latest.measuredAt)}`, samples].filter(Boolean).join('  ·  ');
      const retention = post.retention;
      const retentionText = retention && [
        `${retention.openingLoss}-point drop in the first ${retention.openingSeconds}s`,
        retention.cliff && `${retention.cliff.loss}-point drop near ${retention.cliff.seconds}s`,
        retention.middleLoss > 0 && `${retention.middleLoss}-point loss through the middle`
      ].filter(Boolean).join(' · ');
      return h('li', { class: 'ap-row ap-perf__post' },
        h('div', { class: 'ap-perf__text' }, h('strong', { class: 'ap-perf__title', text: post.title }),
          h('span', { class: 'ap-perf__metrics', text: metrics }),
          measured && h('span', { class: 'ap-perf__time', text: measured }),
          retentionText && h('span', { class: 'ap-perf__time', text: retentionText })), external);
    });
  }

  return { el, paint };
}

/** The posting-times line: learned from the channel, exploring a new hour, waiting for history, or custom times. */
function timingLine(timing) {
  const times = timing.times.map(timeLabel).join(', ');
  if (timing.learned) {
    const best = timing.best[0];
    const parts = [`Posting at ${times}, learned from ${plural(timing.posts, 'Short')} on your channel.`];
    if (best) parts.push(`Best hour: ${timeLabel(best.time)} (${best.multiple}× median).`);
    if (timing.exploring) {
      parts.push(`Testing ${timeLabel(timing.exploring.time)} in place of ${timeLabel(timing.exploring.from)} (${timing.exploring.posts}/${timing.exploring.needed} settled Shorts).`);
    }
    if (timing.weekdays?.weakest) {
      parts.push(`Weakest weekday: ${timing.weekdays.weakest.name} (${timing.weekdays.weakest.multiple}× median).`);
    }
    return parts.join(' ');
  }
  if (timing.pending) return `Posting at ${times}. The next run reads your channel history to check these times.`;
  if (timing.error) return `Posting at ${times}, using fallback times. ${timing.error}`;
  return `Posting at ${times} until ${timing.needed} Shorts have settled views (${timing.posts} so far).`;
}

/** yt-audit + Phase 4 auto-experiments + underperforming Short refresh ideas. */
function insightsPanel(id) {
  const fixTitle = h('strong');
  const fixText = h('span');
  const fixDetail = h('span', { class: 'ap-insight__detail' });
  let fixIcon = icon('lightbulb');
  const fix = h('div', { class: 'callout ap-insight__fix' }, fixIcon, h('div', { class: 'callout__body' }, fixTitle, fixText, fixDetail));
  const timing = h('p', { class: 'ap-insight__line' }, icon('clock'), h('span'));
  const optStatus = h('p', { class: 'ap-insight__line' }, icon('flask'), h('span'));
  const decisions = h('ul', { class: 'ap-rows ap-insight__list', 'aria-label': 'Auto-optimization history' });
  const revisit = h('ul', { class: 'ap-rows ap-insight__list', 'aria-label': 'Shorts to refresh titles' });
  const working = h('ul', { class: 'ap-rows ap-insight__list', 'aria-label': 'What already works' });
  const notYet = h('p', { class: 'ap-insight__line' }, icon('hourglass'), h('span'));
  const empty = h('p', { class: 'ap-panel__empty', text: 'Insights appear after this autopilot makes three clips.' });
  const el = h('div', { class: 'ap-panel' }, empty, fix, timing, optStatus, decisions, revisit, working, notYet);
  let reverting = '';

  async function revert(decision, btn) {
    if (reverting) return;
    reverting = decision.id;
    setBusy(btn, true, 'Reverting…');
    try {
      await revertAutopilotOptimization(id, decision.id);
      toast(`Reverted back to ${decision.fromLabel}.`);
    } catch (cause) {
      toast(errorMessage(cause), { kind: 'error' });
    } finally {
      reverting = '';
      setBusy(btn, false);
    }
  }

  function paint(insights, timingState, optimization, isRunningNow = false) {
    empty.hidden = Boolean(insights || timingState || optimization);
    fix.hidden = !insights;
    if (insights) {
      const urgent = Boolean(insights.fix);
      fix.className = 'callout ap-insight__fix ' + (urgent ? 'callout--info' : 'callout--ok');
      const nextIcon = icon(urgent ? 'lightbulb' : 'check-circle');
      fixIcon.replaceWith(nextIcon);
      fixIcon = nextIcon;
      setText(fixTitle, urgent ? 'Fix this first' : 'Nothing urgent to fix');
      setText(fixText, urgent ? insights.fix.text : 'Keep the current settings and let more clips come in.');
      setText(fixDetail, insights.fix?.detail || '');
      fixDetail.hidden = !insights.fix?.detail;
    }
    timing.hidden = !timingState;
    if (timingState) setText(timing.lastElementChild, timingLine(timingState));

    const optText = optimization?.active
      ? `Auto-optimize testing ${optimization.active.toLabel} vs ${optimization.active.fromLabel} (${optimization.active.variantCount}/${optimization.active.needed} variant, ${optimization.active.baselineCount}/${optimization.active.needed} baseline settled Shorts).`
      : optimization?.waitingForBaseline
        ? `Auto-optimize waits for ${optimization.waitingForBaseline.needed} settled 1-day Shorts before starting its first test (${optimization.waitingForBaseline.current} so far).`
        : '';
    optStatus.hidden = !optText;
    if (optText) setText(optStatus.lastElementChild, optText);

    const history = optimization?.decisions || [];
    decisions.hidden = !history.length;
    reconcile(decisions, history, item => `${item.id}|${item.status}|${isRunningNow}|${reverting === item.id}`, item => {
      const label = item.status === 'applied'
        ? `Adopted ${item.toLabel} over ${item.fromLabel}`
        : item.status === 'reverted'
          ? `Reverted ${item.toLabel} back to ${item.fromLabel}`
          : `Kept ${item.fromLabel} over ${item.toLabel}`;
      const detail = `${item.ratio}× median 1-day views (${item.variantCount} vs ${item.baselineCount} Shorts)`;
      const revertBtn = item.status === 'applied'
        ? button({
          label: 'Revert', size: 'sm', variant: 'ghost',
          onClick: event => void revert(item, event.currentTarget)
        })
        : null;
      if (revertBtn) {
        revertBtn.disabled = isRunningNow || Boolean(reverting);
        revertBtn.setAttribute('aria-label', `Revert ${item.toLabel} back to ${item.fromLabel}`);
        if (isRunningNow) revertBtn.title = 'Stop this autopilot before reverting';
      }
      return h('li', { class: 'ap-row ap-opt-row' },
        h('div', { class: 'ap-opt-row__text' },
          h('strong', { text: label }),
          h('span', { class: 'ap-insight__detail', text: detail })),
        revertBtn || chip(item.status === 'reverted' ? 'Reverted' : 'Kept baseline', { small: true }));
    });

    const refreshItems = insights?.revisit || [];
    revisit.hidden = !refreshItems.length;
    reconcile(revisit, refreshItems, item => `${item.clipId}|${item.views}|${item.suggestedTitle}`, item => {
      const studioBtn = button({
        label: 'Open Studio', size: 'sm', variant: 'ghost',
        onClick: () => api.openYouTubeStudio().catch(cause => toast(errorMessage(cause), { kind: 'error' }))
      });
      studioBtn.setAttribute('aria-label', `Open YouTube Studio to update ${item.title}`);
      return h('li', { class: 'ap-row ap-opt-row' },
        h('div', { class: 'ap-opt-row__text' },
          h('strong', { text: `Revisit “${item.title}” (${plural(item.views, 'view')} vs ${item.median} median)` }),
          h('span', { class: 'ap-insight__detail', text: `Try alternate title: “${item.suggestedTitle}” (score ${item.suggestedScore}/100)` })),
        studioBtn);
    });

    const items = insights?.working || [];
    working.hidden = !items.length;
    reconcile(working, items, item => item, item =>
      h('li', { class: 'ap-row ap-insight__item' }, icon('check-circle'), h('span', { text: item })));
    notYet.hidden = !insights?.notYet;
    if (insights?.notYet) setText(notYet.lastElementChild, insights.notYet);
  }

  return { el, paint };
}

function clipsPanel() {
  const list = h('ul', { class: 'ap-rows', 'aria-label': 'Clips from this autopilot' });
  const empty = h('p', { class: 'ap-panel__empty' });
  const more = button({ label: 'Show more', size: 'sm', variant: 'ghost', onClick: () => {
    limit += CLIPS_PER_PAGE;
    paint(jobIds, true);
    list.children[limit - CLIPS_PER_PAGE]?.querySelector('button')?.focus();
  } });
  const el = h('div', { class: 'ap-panel' }, empty, list, more);
  let limit = CLIPS_PER_PAGE;
  let jobIds = [];

  function addTile(clip) {
    const img = h('img', { alt: '', decoding: 'async' });
    const name = h('strong', { class: 'ap-clip__name' });
    const meta = h('span', { class: 'ap-clip__meta' });
    const posts = h('ul', { class: 'ap-clip__posts', 'aria-label': 'Posting status' });
    const preview = h('button', { type: 'button', class: 'ap-clip__preview' },
      h('span', { class: 'ap-clip__poster' }, img, icon('play', { fill: true })),
      h('span', { class: 'ap-clip__details' }, name, meta));
    preview.addEventListener('click', () => openClipSheet(item.clip.source.key, item.clip.id));
    const jobs = h('a', { class: 'btn btn--sm btn--ghost', href: hrefFor.publishingJobs(clip.id) }, 'Jobs', icon('arrow-right'));
    const item = h('li', { class: 'ap-row ap-clip' }, preview, posts, jobs);
    item.refs = { img, name, meta, posts, jobs, preview };
    return item;
  }

  function paintTile(item, clip, entries) {
    const { img, name, meta, posts, jobs, preview } = item.refs;
    if (item.clip?.videoUrl !== clip.videoUrl || !item.clip || posterKey(item.clip) !== posterKey(clip)) {
      item.detach?.();
      item.detach = attachPoster(img, clip);
    }
    item.clip = clip;
    setText(name, clip.title);
    const pkg = clip.packaging;
    const skillInfo = pkg && [
      Number.isInteger(pkg.titleScore) && `Score ${pkg.titleScore}`,
      pkg.formula,
      pkg.reviewIssues?.length && 'Review needed'
    ].filter(Boolean).join(' · ');
    setText(meta, [duration(clip.durationSec), clip.creator, skillInfo, !entries.length && (clip.status === 'ready' ? 'Ready for review' : 'Completed')]
      .filter(Boolean).join(' · '));
    preview.setAttribute('aria-label', 'Preview ' + clip.title);
    posts.hidden = jobs.hidden = !entries.length;
    jobs.setAttribute('aria-label', 'View ' + clip.title + ' in Jobs');
    reconcile(posts, entries, post => post.id, post => {
      const row = h('li');
      paintPost(row, post);
      return row;
    }, paintPost);
  }

  function paintPost(row, post) {
    const status = publishingStatus(post);
    const date = ['draft', 'cancelled', 'failed'].includes(post.status) ? '' : postingTime(post.scheduleDate);
    const editable = canRescheduleJob(post);
    const retrying = isRetryingJob(post.id);
    const retryable = retrying || canRetryJob(post);
    row.post = post;
    const key = [status.label, post.status, post.platform, date, editable ? '1' : '0', retryable ? '1' : '0', retrying ? '1' : '0'].join('|');
    if (row.dataset.key === key) return;
    row.dataset.key = key;
    const actionLabel = post.status === 'scheduled' ? 'Reschedule' : 'Schedule';
    const platformName = platformInfo(post.platform).name;
    const continueBtn = retryable && button({
      label: retrying ? 'Continuing…' : 'Continue', icon: 'arrow-clockwise', variant: 'primary', size: 'sm', cls: 'ap-clip__reschedule',
      ariaLabel: `Continue ${post.title || 'post'} on ${platformName}`,
      onClick: () => { if (row.post) void retryPublishingJob(row.post); }
    });
    if (continueBtn && retrying) setBusy(continueBtn, true, 'Continuing…');
    row.replaceChildren(...[
      chip(status.label, { kind: status.tone, live: status.live, dot: true, small: true }),
      h('span', { class: 'ap-clip__post-meta', text: [platformName, date].filter(Boolean).join(' · ') }),
      continueBtn,
      editable && button({
        label: actionLabel, icon: 'calendar-dots', variant: 'ghost', size: 'sm', cls: 'ap-clip__reschedule',
        ariaLabel: `${actionLabel} ${post.title || 'post'} on ${platformName}`,
        onClick: () => { if (row.post) void openRescheduleDialog(row.post); }
      })
    ].filter(Boolean));
  }

  /** Returns the clip count. Tiles are built only while the tab is on screen, so closed rows load no posters. */
  function paint(ids, visible) {
    jobIds = ids;
    const matching = new Set(ids);
    const clips = state.clips.filter(clip => matching.has(clip.jobId));
    if (!visible) return clips.length;
    const posts = Map.groupBy(state.publishingJobs.items.filter(post => post.status !== 'cancelled'), post => post.clipId);
    const shown = clips.slice(0, limit);
    const shownIds = new Set(shown.map(clip => clip.id));
    for (const item of list.children) if (!shownIds.has(item.clip.id)) item.detach?.();
    empty.hidden = Boolean(clips.length);
    if (!empty.hidden) setText(empty, state.clipsError || (state.clipsLoaded ? 'No clips yet' : 'Loading clips…'));
    list.hidden = !shown.length;
    more.hidden = clips.length <= limit;
    reconcile(list, shown, clip => clip.id, clip => {
      const item = addTile(clip);
      paintTile(item, clip, posts.get(clip.id) || []);
      return item;
    }, (item, clip) => paintTile(item, clip, posts.get(clip.id) || []));
    return clips.length;
  }

  return { el, paint };
}

/* ───────── Autopilot row ───────── */

function createCard(profile) {
  const uid = 'ap-' + ++nextUid;
  const name = h('h2', { class: 'ap-item__name', id: uid + '-name' });
  const meta = h('p', { class: 'ap-item__meta' });
  const statusChip = h('span', { class: 'ap-item__chip' });
  const statusNote = h('span', { class: 'ap-item__note' });
  const toggle = button({ label: 'Start', icon: 'play', variant: 'primary' });
  const runNow = button({ label: 'Run now', icon: 'play', fill: true, variant: 'primary' });
  const edit = iconButton({ icon: 'pencil-simple', label: 'Edit' });
  const remove = iconButton({ icon: 'trash', label: 'Delete', ghost: true });
  const expand = iconButton({ icon: 'caret-down', label: 'Show details', ghost: true, cls: 'ap-item__expand' });

  const workTitle = h('strong', { class: 'truncate' });
  const workDetail = h('span', { class: 'truncate' });
  const viewJob = h('a', { class: 'btn btn--sm btn--ghost' }, 'View job', icon('arrow-right'));
  const now = h('div', { class: 'ap-now', role: 'status' }, spinner(),
    h('div', { class: 'ap-now__text' }, workTitle, workDetail), viewJob);
  const errorText = h('span');
  const showLog = button({ label: 'View activity', size: 'sm', variant: 'ghost' });
  const error = h('div', { class: 'callout callout--bad ap-item__error' }, icon('warning-circle'),
    h('div', { class: 'callout__body' }, errorText), showLog);

  let noticeIcon = icon('info');
  const noticeText = h('span');
  const editSchedule = button({ label: 'Edit schedule', size: 'sm', variant: 'ghost' });
  const showNoticeLog = button({ label: 'View activity', size: 'sm', variant: 'ghost' });
  const dismissNotice = iconButton({ icon: 'x', label: 'Dismiss notice', ghost: true });
  const notice = h('div', { class: 'callout callout--warn ap-item__error', role: 'status', hidden: true },
    noticeIcon,
    h('div', { class: 'callout__body' }, noticeText),
    h('div', { class: 'ap-item__notice-actions' }, editSchedule, showNoticeLog, dismissNotice));

  const statList = h('dl', { class: 'ap-stats' });
  const clips = clipsPanel();
  const activity = activityPanel();
  const performance = performancePanel(profile.id);
  const insights = insightsPanel(profile.id);
  const tabs = [
    { key: 'clips', label: 'Clips', panel: clips.el },
    { key: 'activity', label: 'Activity', panel: activity.el },
    { key: 'insights', label: 'Insights', panel: insights.el },
    { key: 'performance', label: 'Performance', panel: performance.el }
  ];
  for (const tab of tabs) {
    tab.count = h('span', { class: 'seg__count' });
    tab.button = h('button', { class: 'seg__item', type: 'button', role: 'tab', id: `${uid}-tab-${tab.key}`,
      'aria-controls': `${uid}-panel-${tab.key}`, 'aria-selected': 'false', tabIndex: -1 }, h('span', { text: tab.label }), tab.count);
    tab.panel.id = `${uid}-panel-${tab.key}`;
    tab.panel.setAttribute('role', 'tabpanel');
    tab.panel.setAttribute('aria-labelledby', tab.button.id);
    tab.button.addEventListener('click', () => select(tab.key));
  }
  const tablist = h('div', { class: 'seg ap-tabs', role: 'tablist', 'aria-label': 'Autopilot details' }, tabs.map(tab => tab.button));
  const body = h('div', { class: 'ap-item__body', id: uid + '-body' }, statList, tablist, tabs.map(tab => tab.panel));
  expand.setAttribute('aria-controls', body.id);

  const head = h('div', { class: 'ap-item__head' },
    h('span', { class: 'ap-item__icon' }, icon('robot')),
    h('div', { class: 'ap-item__id' }, name, meta),
    h('div', { class: 'ap-item__status' }, statusChip, statusNote),
    h('div', { class: 'ap-item__actions' }, runNow, toggle, edit, remove, expand));
  const card = h('article', { class: 'ap-item glass', 'aria-labelledby': name.id }, head, now, error, notice, body);

  let current = profile;
  let expanded = false;
  let touched = false;
  let selected = 'clips';
  let busy = false;
  let dismissedNoticeAt = '';

  function setExpanded(value) {
    expanded = value;
    body.hidden = !value;
    expand.setAttribute('aria-expanded', String(value));
    expand.setAttribute('aria-label', value ? 'Hide details' : 'Show details');
    expand.title = value ? 'Hide details' : 'Show details';
    if (value) paintDetails();
  }

  function select(key, focus = true) {
    selected = key;
    for (const tab of tabs) {
      const on = tab.key === key;
      tab.button.setAttribute('aria-selected', String(on));
      tab.button.tabIndex = on ? 0 : -1;
      tab.panel.hidden = !on;
      if (on && focus) tab.button.focus();
    }
    paintDetails();
  }

  tablist.addEventListener('keydown', event => {
    const open = tabs.filter(tab => !tab.button.hidden);
    const index = open.findIndex(tab => tab.key === selected);
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      select(open[event.key === 'Home' ? 0 : open.length - 1].key);
    } else if (step) {
      event.preventDefault();
      select(open[(index + step + open.length) % open.length].key);
    }
  });

  async function act(run, label, control = toggle) {
    if (busy) return;
    busy = true;
    if (run === startAutopilot) dismissedNoticeAt = '';
    setBusy(control, true, label);
    toggle.disabled = runNow.disabled = edit.disabled = remove.disabled = true;
    try {
      await run(current.id);
      if (run === stopAutopilot) toast(`Stop requested for ${current.name}.`);
      else toast(control === runNow ? `Checking ${current.name}…` : `${current.name} started.`, { kind: 'info' });
    }
    catch (cause) { toast(errorMessage(cause), { kind: 'error' }); }
    finally {
      busy = false;
      setBusy(control, false);
      paint(current);
    }
  }

  toggle.addEventListener('click', () => {
    if (current.state.running || current.state.enabled) void act(stopAutopilot, 'Stopping…');
    else void act(startAutopilot, 'Starting…');
  });
  runNow.addEventListener('click', () => void act(startAutopilot, 'Checking…', runNow));
  edit.addEventListener('click', () => navigate(hrefFor.editAutopilot(current.id)));
  editSchedule.addEventListener('click', () => navigate(hrefFor.editAutopilot(current.id)));
  remove.addEventListener('click', () => confirmRemove(current));
  const userToggle = value => { touched = true; setExpanded(value); };
  expand.addEventListener('click', () => userToggle(!expanded));
  // A pointer can open the row from anywhere in its header. Keyboard users have the expand button.
  head.addEventListener('click', event => { if (!event.target.closest('button, a')) userToggle(!expanded); });
  const openActivity = () => {
    if (!expanded) userToggle(true);
    select('activity');
  };
  showLog.addEventListener('click', openActivity);
  showNoticeLog.addEventListener('click', openActivity);
  dismissNotice.addEventListener('click', () => {
    dismissedNoticeAt = current.state.lastNotice?.at || '';
    notice.hidden = true;
  });

  function paintWork() {
    const run = current.state;
    const job = run.jobId && getJob(run.jobId);
    now.hidden = !run.running;
    setText(workTitle, run.step || 'Working');
    const detail = !run.stopping && job && isActiveJob(job) ? stageLabel(job) : run.detail;
    setText(workDetail, detail);
    workDetail.hidden = !detail;
    viewJob.hidden = !job;
    if (job) viewJob.href = hrefFor.jobs(job.id);
  }

  function paintClips() {
    if (!expanded) return;
    const count = clips.paint(current.state.clipJobs || [], selected === 'clips');
    setText(tabs[0].count, count ? count.toLocaleString() : '');
  }

  function paintDetails() {
    if (!expanded) return;
    const run = current.state;
    statList.replaceChildren(...stats(current).map(([term, value]) =>
      h('div', { class: 'ap-stat' }, h('dt', { text: term }), h('dd', { text: value }))));
    activity.paint(run.activity);
    setText(tabs[1].count, run.activity.length ? run.activity.length.toLocaleString() : '');
    const hasInsights = Boolean(run.insights || run.timing || run.optimization);
    tabs[2].button.hidden = !hasInsights;
    tabs[3].button.hidden = !run.learning;
    if ((!run.learning && selected === 'performance') || (!hasInsights && selected === 'insights')) { select('clips', false); return; }
    insights.paint(run.insights, run.timing, run.optimization, run.running);
    setText(tabs[2].count, run.insights?.fix ? '1' : '');
    performance.paint(run.learning);
    setText(tabs[3].count, run.learning?.tracked ? run.learning.tracked.toLocaleString() : '');
    paintClips();
  }

  function paint(next) {
    current = next;
    const run = next.state;
    paintWork();
    setText(name, next.name);
    const line = summary(next);
    setText(meta, line);
    meta.title = line;
    const badge = status(next);
    const badgeKey = [badge.text, badge.kind].join('|');
    if (statusChip.dataset.key !== badgeKey) {
      statusChip.dataset.key = badgeKey;
      statusChip.replaceChildren(chip(badge.text, { kind: badge.kind, live: badge.live, dot: true }));
    }
    setText(statusNote, badge.note || '');
    statusNote.hidden = !badge.note;
    card.dataset.tone = run.running ? 'live' : run.lastError ? 'bad' : '';
    error.hidden = !run.lastError || run.running;
    if (!error.hidden) setText(errorText, run.lastError);
    const activeNotice = !run.running && !run.lastError && run.lastNotice?.text && dismissedNoticeAt !== run.lastNotice.at
      ? run.lastNotice : null;
    notice.hidden = !activeNotice;
    if (activeNotice) {
      const tone = activeNotice.level === 'warn' ? 'warn' : activeNotice.level === 'ok' ? 'ok' : 'info';
      const iconName = tone === 'warn' ? 'warning-circle' : tone === 'ok' ? 'check-circle' : 'info';
      notice.className = `callout callout--${tone} ap-item__error`;
      if (notice.dataset.icon !== iconName) {
        notice.dataset.icon = iconName;
        const nextIcon = icon(iconName);
        noticeIcon.replaceWith(nextIcon);
        noticeIcon = nextIcon;
      }
      setText(noticeText, activeNotice.text);
      editSchedule.hidden = activeNotice.kind !== 'full';
    }
    if (!busy) {
      const on = run.running || run.enabled;
      toggle.replaceChildren(icon(on ? 'stop' : 'play', { fill: true }), h('span', { class: 'btn__label', text: on ? 'Stop' : 'Start' }));
      toggle.className = 'btn ' + (on ? '' : 'btn--primary');
      toggle.disabled = run.stopping;
      runNow.disabled = false;
      runNow.title = next.publish.mode === 'schedule' && run.openSlots === 0
        ? 'All posting slots in your queue window are booked. Click to re-check or edit Queue days.'
        : 'Check for new videos and fill open slots now';
    }
    runNow.hidden = !run.enabled || run.running;
    edit.disabled = run.running || busy;
    remove.disabled = run.running || busy;
    for (const [control, verb] of [[edit, 'Edit'], [remove, 'Delete']]) {
      control.setAttribute('aria-label', `${verb} ${next.name}`);
      control.title = run.running ? `Stop ${next.name} to ${verb.toLowerCase()} it` : verb;
    }
    paintDetails();
  }

  select('clips', false);
  setExpanded(false);
  paint(profile);
  /** Rows the user has not opened or closed follow the list: open when alone, closed among several. */
  const autoExpand = value => { if (!touched && value !== expanded) setExpanded(value); };
  return { card, paint, paintWork, paintClips, autoExpand };
}

function confirmRemove(profile) {
  if (document.querySelector('#ap-remove-heading')) return;
  const cancel = button({ label: 'Cancel', onClick: () => dialog.close() });
  const confirm = button({ label: 'Delete profile', icon: 'trash', variant: 'danger' });
  const error = h('p', { class: 'callout callout--bad', role: 'alert', hidden: true });
  const dialog = h('dialog', { class: 'dialog', 'aria-labelledby': 'ap-remove-heading' },
    h('div', { class: 'dialog__panel' },
      h('div', { class: 'dialog__head' },
        h('span', { class: 'dialog__icon' }, icon('trash')),
        h('div', { class: 'dialog__title' }, h('h2', { id: 'ap-remove-heading', text: 'Delete this autopilot?' }))),
      h('div', { class: 'dialog__body' },
        h('strong', { class: 'delete-clips__name', text: profile.name }),
        h('p', { text: 'Its settings and activity are removed. Clips it made stay in the Library, and posts it already scheduled stay scheduled in Zernio.' }), error),
      h('div', { class: 'dialog__foot' }, cancel, confirm)));
  confirm.addEventListener('click', async () => {
    if (confirm.disabled) return;
    error.hidden = true;
    setBusy(confirm, true, 'Deleting…');
    cancel.disabled = true;
    try {
      await removeAutopilot(profile.id);
      toast(`${profile.name} deleted.`);
      dialog.close();
    } catch (cause) {
      setText(error, errorMessage(cause));
      error.hidden = false;
    } finally {
      setBusy(confirm, false);
      cancel.disabled = false;
      if (dialog.open) confirm.focus();
    }
  });
  dialog.addEventListener('cancel', event => { if (cancel.disabled) event.preventDefault(); });
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  document.body.append(dialog);
  openDialog(dialog, cancel);
}

/* ───────── Editor building blocks ───────── */

function section(id, title, symbol, { action, notice } = {}, ...content) {
  return h('section', { class: 'ap-section glass', 'aria-labelledby': id },
    h('header', { class: 'ap-section__head' },
      h('span', { class: 'ap-section__icon' }, icon(symbol)),
      h('h2', { class: 'ap-section__title', id, text: title }),
      action),
    notice, content);
}

/** A control with its label above and an optional hint below. */
function field(control, label, hint) {
  const hintNode = hint && h('p', { class: 'field__msg', id: control.id + '-hint', text: hint });
  if (hintNode) control.setAttribute('aria-describedby', hintNode.id);
  return h('div', { class: 'field' },
    h('label', { class: 'field__label', htmlFor: control.id, text: label }), control, hintNode);
}

/** The same layout for a group of controls: segmented buttons, platform chips, posting times. */
function group(id, label, control, hint) {
  if (!control.getAttribute('role')) control.setAttribute('role', 'group');
  control.removeAttribute('aria-label');
  control.setAttribute('aria-labelledby', id);
  return h('div', { class: 'field' },
    h('span', { class: 'field__label', id, text: label }), control, hint && h('p', { class: 'field__msg', text: hint }));
}

function toggleSwitch(id, label, hint) {
  const input = h('input', { type: 'checkbox', class: 'ap-switch__input', id, role: 'switch',
    'aria-labelledby': id + '-label', 'aria-describedby': hint ? id + '-hint' : undefined });
  const root = h('label', { class: 'ap-switch' },
    h('span', { class: 'ap-switch__text' },
      h('span', { class: 'ap-switch__label', id: id + '-label', text: label }),
      hint && h('span', { class: 'ap-switch__hint', id: id + '-hint', text: hint })),
    input);
  return { input, root };
}

const select = (id, items) => h('select', { class: 'input', id, name: id },
  items.map(([value, label]) => h('option', { value: String(value), text: label })));

function segmented(label, items) {
  const buttons = items.map(([value, text]) => h('button', { class: 'seg__item', type: 'button', 'aria-pressed': 'false', value: String(value), text }));
  const root = h('div', { class: 'seg', role: 'group', 'aria-label': label }, buttons);
  return {
    root,
    get value() { return buttons.find(item => item.getAttribute('aria-pressed') === 'true')?.value; },
    set value(next) { buttons.forEach(item => item.setAttribute('aria-pressed', String(item.value === String(next)))); },
    buttons
  };
}

/* ───────── Editor ───────── */

function createEditor(path) {
  let editing = null;
  let submitting = false;
  let desiredPlatforms = [];
  let selectedQueueDays = 2;
  let fillDailyTouched = false;
  const heading = h('h1', { class: 'page-title', id: 'ap-editor-title', tabIndex: -1 });
  const back = h('a', { class: 'btn btn--ghost btn--sm ap-editor__back', href: hrefFor.autopilot() },
    icon('arrow-left'), 'Back to Autopilot');
  const feedback = h('p', { class: 'settings-feedback ap-editor__error', role: 'alert' });
  const save = button({ label: 'Save', icon: 'check', type: 'submit' });
  const saveStart = button({ label: 'Save and start', icon: 'play', fill: true, variant: 'primary' });

  // Basics
  const nameInput = h('input', { class: 'input', id: 'ap-name', maxLength: 60, placeholder: 'AI & Tech Explainers', autocomplete: 'off' });
  const nicheInput = h('input', { class: 'input', id: 'ap-niche', maxLength: 80, placeholder: 'AI agents, software tools, or finance', autocomplete: 'off' });
  const contentMode = segmented('Content type', [['explainer', 'Create AI Explainers'], ['clipper', 'Clip YouTube Videos']]);
  const presetWhatIf = button({ label: 'What If preset', icon: 'lightbulb', size: 'sm' });
  const presetAi = button({ label: 'AI & Tech preset', icon: 'cpu', size: 'sm' });
  const presetFin = button({ label: 'Finance preset', icon: 'chart-line-up', size: 'sm' });
  const template = button({ label: 'Hindi stand-up', icon: 'magic-wand', size: 'sm' });
  const presetBar = h('div', { class: 'settings-actions' }, presetWhatIf, presetAi, presetFin, template);

  // Explainer settings
  const expCategory = select('ap-exp-cat', [['ai', 'AI & Agents'], ['tech', 'Tech & Software'], ['finance', 'Finance & Markets'], ['explainer', 'General Explainer']]);
  const expFormat = select('ap-exp-fmt', [['short', 'Short · 9:16 (1–2 min)'], ['quick', 'Quick · 9:16 (20–32s)'], ['long', 'YouTube · 16:9 (2–3 min)']]);
  const expPresenter = select('ap-exp-host', [['explainer-guy', 'Explainer Guy (Animated Host)'], ['orb-bot', 'Studio Bot (Mascot)'], ['none', 'Pure Motion']]);
  const expTheme = select('ap-exp-theme', [
    ['visual-study', 'Visual Study'],
    [FILM_STYLE, '3D Film'],
    ['editorial-reel', 'Editorial Story Reel (Viral Finance / Tech)'],
    ['zach-3d', '3D What-If (Zack D. / Afterhour)'],
    ['stick-figure', 'Stick-Figure Explainer'],
    ['cinematic-board', 'Cinematic Evidence Wall (MagnatesMedia)'],
    ['vox-collage', 'Vox / Johnny Harris Collage'],
    ['kurzgesagt', 'Kurzgesagt Vector'],
    ['dan-koe', 'Dan Koe Line-Art'],
    ['fireship-tech', 'Fireship Kinetic Tech'],
    ['3d-breakdown', '3D Isometric Breakdown']
  ]);
  const expVoice = select('ap-exp-voice', [
    ['kokoro:af_heart', 'Heart · Warm Editorial Female (Local Neural)'],
    ['caramel:male', 'Studio narrator · Male'],
    ['voicestudio:default', 'VoiceStudio · Active / Cloned (Auto)'],
    ['kokoro:am_michael', 'Michael · Studio Narrator (Local Neural)'],
    ['kokoro:am_fenrir', 'Fenrir · Deep Documentary (Local Neural)'],
    ['kokoro:am_adam', 'Adam · Viral Shorts Host (Local Neural)'],
    ['kokoro:bm_george', 'George · British Editorial (Local Neural)'],
    ['kokoro:hm_omega', 'Omega · Hindi / Hinglish Male (Local Neural)'],
    ['en-in-prabhat', 'Prabhat · Indian English (Edge)'],
    ['hi-in-madhur', 'Madhur · Hindi / Hinglish (Edge)']
  ]);
  const expCaptions = select('ap-exp-caps', [['kinetic', 'Kinetic Highlight'], ['clean', 'Editorial Clean'], ['off', 'Off']]);
  const expQuality = select('ap-exp-qual', [['draft', 'Draft (Fast)'], ['looks', 'Standard'], ['delivery', 'Delivery (HQ)']]);
  const expLanguage = select('ap-exp-lang', [['en', 'English'], ['hi', 'Hindi / Hinglish']]);
  const expVideos = select('ap-exp-videos', Array.from({ length: 5 }, (_, index) => [index + 1, plural(index + 1, 'video')]));

  // Find videos
  const channels = h('textarea', { class: 'input', id: 'ap-channels', rows: 4, placeholder: '@yourchannel\nhttps://www.youtube.com/@approvedcreator' });
  const keywords = h('textarea', { class: 'input', id: 'ap-keywords', rows: 4, placeholder: 'hindi stand up comedy\ncrowd work india' });
  channels.spellcheck = keywords.spellcheck = false;
  const videos = select('ap-videos', Array.from({ length: 10 }, (_, index) => [index + 1, plural(index + 1, 'video')]));
  const videosHint = h('p', { class: 'field__msg', id: 'ap-videos-hint', hidden: true });
  videos.setAttribute('aria-describedby', videosHint.id);
  const videosField = h('div', { class: 'field' },
    h('label', { class: 'field__label', htmlFor: videos.id, text: 'Videos per run' }), videos, videosHint);
  const minMinutes = select('ap-min', [[3, '3 minutes'], [5, '5 minutes'], [10, '10 minutes'], [20, '20 minutes'], [45, '45 minutes']]);
  const maxMinutes = select('ap-max', [10, 15, 25, 45, 60, 90, 120, 240].map(minutes => [minutes, plural(minutes, 'minute')]));
  const maxAge = select('ap-age', [[7, 'Last week'], [30, 'Last 30 days'], [60, 'Last 60 days'], [180, 'Last 6 months'], [365, 'Last year'], [3650, 'Any time']]);
  const ranking = select('ap-ranking', [['outliers', 'Breakout uploads only (1.5× median)'], ['eligible', 'All eligible uploads, ranked']]);
  const reuse = toggleSwitch('ap-creative-commons', 'Creative Commons only', 'Checks each license and credits the original upload.');
  const channelScope = toggleSwitch('ap-listed-channels', 'Search listed channels only',
    'Use keywords to find more uploads from the creators you listed.');
  const creativeCommons = reuse.input;

  // Clips
  const clips = select('ap-clips', [['auto', 'Auto'], ...Array.from({ length: 10 }, (_, index) => [index + 1, plural(index + 1, 'clip')])]);
  const length = select('ap-length', CLIP_LENGTHS.map(item => [item.id, item.label]));
  const subtitles = select('ap-subtitles', SUBTITLE_STYLES.map(style => [style.id, style.label]));
  const layout = select('ap-layout', FRAMING_CHOICES.map(item => [item.id, item.label]));
  const language = sourceLanguageSelect('ap-language');
  const hookSwitch = toggleSwitch('ap-hook', 'Hook on screen', '2 to 4 words for the first 3.5 seconds.');
  const hook = hookSwitch.input;

  // AI
  let cliPicked = false;
  const cli = createCliFields({ generationId: 'ap-cli', seoId: 'ap-seo', onChange: () => { cliPicked = true; },
    onUpdate: () => { preferClaude(); paintSubmit(); } });

  // Posting and schedule
  const repeat = segmented('How often Autopilot runs', REPEAT_CHOICES.map(choice => [choice.hours, choice.label]));
  const mode = segmented('What happens to new clips', [['review', 'Keep for review'], ['schedule', 'Schedule posts']]);
  const publishProfile = h('select', { class: 'input', id: 'ap-publish-profile', name: 'ap-publish-profile' });
  const platforms = h('div', { class: 'sheet-dests', role: 'group' });
  const dailyCount = select('ap-daily-count', Array.from({ length: MAX_TIMES }, (_, index) => {
    const count = index + 1;
    return [count, `${plural(count, 'Short')} / day`];
  }));
  const queueDays = segmented('Keep queued ahead', QUEUE_DAY_CHOICES.map(choice => [choice.days, choice.label]));
  const queueHint = h('p', { class: 'field__msg', id: 'ap-queue-days-hint' });
  queueDays.root.setAttribute('aria-describedby', queueHint.id);
  const queueGroup = h('div', { class: 'field' },
    h('span', { class: 'field__label', id: 'ap-queue-days-label', text: 'Keep queued ahead' }),
    queueDays.root, queueHint);
  queueDays.root.removeAttribute('aria-label');
  queueDays.root.setAttribute('aria-labelledby', 'ap-queue-days-label');
  const fillDailySwitch = toggleSwitch('ap-fill-daily', 'Fill daily schedule automatically',
    'Clips as many source videos as needed (up to 10 per run) until your queue is full, then stops.');
  const fillDaily = fillDailySwitch.input;
  const timingMode = segmented('Posting times mode', [['auto', 'Auto (YouTube skills)'], ['custom', 'Custom times']]);
  const autoTimesText = h('span');
  const autoTimesCard = h('p', { class: 'callout callout--info ap-auto-times' }, icon('sparkle'), autoTimesText);
  const learnSwitch = toggleSwitch('ap-learn', 'Collect YouTube performance',
    'Records views, likes, comments and retention via Direct API, public stats, or Zernio.');
  const learn = learnSwitch.input;
  const optimizeSwitch = toggleSwitch('ap-auto-optimize', 'Auto-optimize settings (YouTube skills)',
    'Tests one change at a time (clip length, hook, captions) on a 50/50 split and adopts winners with 1-click revert.');
  const autoOptimize = optimizeSwitch.input;
  const smartSwitch = toggleSwitch('ap-smart-times', 'Best posting times from my channel',
    'Reads your YouTube channel history and moves a posting time when another hour clearly earns more views.');
  const smartTimes = smartSwitch.input;
  const times = h('div', { class: 'ap-times' });
  const addTime = button({ label: 'Add time', icon: 'plus', size: 'sm', onClick: () => {
    const existing = [...times.querySelectorAll('input')].map(input => input.value).filter(Boolean);
    const added = appendTime(nextSuggestedTime(existing));
    dailyCount.value = String(times.children.length);
    paintPublishing();
    added?.focus();
  } });
  const timesGroup = group('ap-times-label', 'Custom posting times', h('div', { class: 'ap-times-field' }, times, addTime),
    'Uses this computer’s time zone. Scheduled posts go out even when 2PixelHack is closed.');
  const publishHint = h('p', { class: 'callout ap-publish-hint', hidden: true });
  const scheduleBox = h('div', { class: 'ap-section__group' },
    h('div', { class: 'ap-grid' },
      field(publishProfile, 'Publishing profile'),
      group('ap-platforms-label', 'Platforms', platforms)),
    h('div', { class: 'ap-grid' },
      field(dailyCount, 'Shorts per day', 'How many Shorts to schedule each day.'),
      queueGroup),
    group('ap-timing-mode-label', 'Posting times', timingMode.root),
    autoTimesCard,
    timesGroup,
    fillDailySwitch.root, smartSwitch.root, learnSwitch.root, optimizeSwitch.root);

  const findSection = section('ap-find-title', 'Find videos', 'magnifying-glass', {},
    h('div', { class: 'ap-grid' },
      field(channels, 'Channels', 'One @handle or channel link per line.'),
      field(keywords, 'YouTube searches', 'One search per line. Autopilot searches the niche when both source fields are blank.')),
    h('div', { class: 'ap-grid ap-grid--4' },
      videosField, field(minMinutes, 'Shortest video'),
      field(maxMinutes, 'Longest video'), field(maxAge, 'Uploaded within')),
    h('div', { class: 'ap-grid ap-grid--3 ap-grid--end' }, field(ranking, 'Video selection'), reuse.root, channelScope.root),
    h('p', { class: 'ap-note' }, icon('warning'),
      h('span', { text: 'Use videos you own, have permission to clip, or can reuse under their license.' })));
  const clipsSection = section('ap-clips-title', 'Clips', 'film-strip', {},
    h('div', { class: 'ap-grid ap-grid--3 ap-grid--end' },
      field(clips, 'Clips per video'), field(length, 'Clip length'), field(subtitles, 'Subtitles'),
      field(layout, 'Framing'), field(language, 'Spoken language'), hookSwitch.root));
  const expPresenterField = field(expPresenter, 'Animated host');
  const expNote = h('span');
  const explainerSection = section('ap-explainer-title', 'AI Explainer production', 'film-slate', {},
    h('div', { class: 'ap-grid ap-grid--4' },
      field(expCategory, 'Category'), field(expTheme, 'Look'),
      field(expFormat, 'Format'), expPresenterField),
    h('div', { class: 'ap-grid ap-grid--4' },
      field(expLanguage, 'Language'), field(expVoice, 'Voice'),
      field(expCaptions, 'Captions'), field(expVideos, 'Videos per run')),
    h('div', { class: 'ap-grid ap-grid--4' },
      field(expQuality, 'Quality')),
    h('p', { class: 'ap-note' }, icon('sparkle'), expNote));

  const form = h('form', { class: 'ap-editor', novalidate: true, 'aria-labelledby': heading.id },
    h('header', { class: 'page-head settings-head ap-editor__head' },
      h('div', { class: 'ap-editor__heading' }, back, heading),
      h('div', { class: 'settings-actions' }, feedback, save, saveStart)),
    h('fieldset', { class: 'ap-editor__fields' },
      section('ap-basics-title', 'Basics', 'robot', { action: presetBar },
        group('ap-content-mode-label', 'Production mode', contentMode.root),
        h('div', { class: 'ap-grid' }, field(nameInput, 'Name'), field(nicheInput, 'Niche'))),
      explainerSection,
      findSection,
      clipsSection,
      section('ap-publish-title', 'Posting and schedule', 'paper-plane-tilt', {},
        h('div', { class: 'ap-grid' },
          group('ap-repeat-label', 'Runs', repeat.root, 'Autopilot runs while 2PixelHack is open.'),
          group('ap-mode-label', 'New clips', mode.root)),
        publishHint, scheduleBox),
      section('ap-ai-title', 'AI', 'cpu', { action: cli.rescan, notice: cli.notice },
        h('div', { class: 'ap-grid' }, cli.generation, cli.seo))));

  const fields = form.querySelector('fieldset');
  const isCurrent = () => form.isConnected && location.hash === '#' + path;

  function close() {
    if (isCurrent()) navigate(hrefFor.autopilot());
  }

  function paintSubmit() {
    save.disabled = saveStart.disabled = submitting || cli.scanning;
    fields.disabled = submitting;
    form.setAttribute('aria-busy', String(submitting));
  }

  function relabelTimes() {
    const total = times.children.length;
    [...times.children].forEach((item, index) => {
      item.firstElementChild.setAttribute('aria-label', `Posting time ${index + 1} of ${total}`);
      item.lastElementChild.setAttribute('aria-label', `Remove posting time ${index + 1}`);
      item.lastElementChild.disabled = total === 1;
    });
  }

  function appendTime(value) {
    if (times.children.length >= MAX_TIMES) return null;
    const input = h('input', { class: 'input ap-time', type: 'time', step: 60, value, 'aria-label': 'Posting time' });
    const removeTime = h('button', { class: 'icon-btn icon-btn--sm icon-btn--ghost', type: 'button', 'aria-label': 'Remove posting time' }, icon('x'));
    const item = h('div', { class: 'ap-time-row' }, input, removeTime);
    removeTime.addEventListener('click', () => {
      const nextFocus = item.nextElementSibling?.firstElementChild || item.previousElementSibling?.firstElementChild || addTime;
      item.remove();
      dailyCount.value = String(times.children.length);
      paintPublishing();
      nextFocus?.focus();
    });
    times.append(item);
    return input;
  }

  function setTimes(values) {
    times.replaceChildren();
    values.forEach(appendTime);
    dailyCount.value = String(times.children.length);
  }

  function chosenPlatforms() {
    return [...platforms.querySelectorAll('input:checked')].map(input => input.value);
  }

  function paintPlatforms(selected) {
    const target = state.profiles.find(item => item.id === publishProfile.value);
    const linked = new Set(target?.platforms || []);
    platforms.replaceChildren(...SUPPORTED.map(key => {
      const handle = target?.destinations?.[key];
      const detail = linked.has(key) ? handle : 'Not linked';
      return h('label', { class: 'sheet-dest' },
        h('input', { type: 'checkbox', class: 'sr-only', value: key, checked: linked.has(key) && selected.includes(key), disabled: !linked.has(key) }),
        icon(platformInfo(key).icon), h('span', { text: [platformInfo(key).name, detail].filter(Boolean).join(' · ') }),
        h('span', { class: 'sheet-dest__tick' }, icon('check')));
    }));
  }

  function paintPublishing() {
    const schedule = mode.value === 'schedule';
    const noProfiles = !state.profiles.length;
    const hasYoutube = chosenPlatforms().includes('youtube');
    const isAutoTiming = timingMode.value === 'auto';
    scheduleBox.hidden = !schedule || noProfiles;
    autoTimesCard.hidden = !isAutoTiming;
    timesGroup.hidden = isAutoTiming;
    smartSwitch.root.hidden = !hasYoutube || isAutoTiming;
    learnSwitch.root.hidden = optimizeSwitch.root.hidden = !hasYoutube;
    publishHint.hidden = !schedule || (!noProfiles && state.accountStatus === 'ready');
    if (!publishHint.hidden) {
      const loading = ['idle', 'loading'].includes(state.accountStatus);
      const failed = state.accountStatus === 'error';
      publishHint.replaceChildren(...[loading ? spinner() : icon(failed ? 'warning-circle' : 'info'),
        h('span', { text: loading ? 'Loading publishing profiles…' : failed ? state.accountError : 'Add a publishing profile in Publishing first.' }),
        failed && button({ label: 'Try again', size: 'sm', onClick: () => refreshAccount({ force: true }) }),
        !loading && !failed && button({ label: 'Open Publishing', size: 'sm', onClick: () => navigate(hrefFor.publishing()) })].filter(Boolean));
    }
    const perDay = times.children.length;
    const capacity = perDay * selectedQueueDays;
    const adaptive = hasYoutube && (isAutoTiming || autoOptimize.checked);
    const bufferTip = selectedQueueDays >= 7 && adaptive ? ' Tip: 1–2 days lets YouTube skills adapt faster.' : '';
    const queueNoun = !hasYoutube && chosenPlatforms().includes('facebook') ? 'Reel' : 'Short';
    setText(queueHint, (fillDaily.checked
      ? `Keeps up to ${plural(capacity, queueNoun)} queued (${perDay}/day × ${plural(selectedQueueDays, 'day')}).`
      : `Schedules up to ${plural(selectedQueueDays, 'day')} ahead (up to ${plural(capacity, 'slot')}).`) + bufferTip);
    if (isAutoTiming) {
      const currentTimes = [...times.querySelectorAll('input')].map(input => input.value).filter(Boolean);
      const learned = editing?.state?.timing?.learned && editing.publish.times.length === perDay ? editing.state.timing : null;
      const shownTimes = (learned ? learned.times : currentTimes).map(timeLabel).join(', ');
      if (!hasYoutube) {
        setText(autoTimesText, `Evenly spaced times: ${shownTimes}. Link YouTube so YouTube skills can learn and test your best hours.`);
      } else if (learned) {
        const exp = learned.exploring ? ` Testing ${timeLabel(learned.exploring.time)} (${learned.exploring.posts}/${learned.exploring.needed} settled Shorts).` : '';
        setText(autoTimesText, `Managed by YouTube skills (${plural(learned.posts, 'Short')} checked): ${shownTimes}.${exp}`);
      } else {
        setText(autoTimesText, `Managed by YouTube skills: starts at ${shownTimes} and automatically explores & shifts to your channel’s best-performing hours after 12 settled Shorts.`);
      }
    }
    const autoFill = schedule && fillDaily.checked;
    videosHint.hidden = !autoFill;
    setText(videosHint, autoFill ? 'Minimum per run — Autopilot adds more (up to 10) if needed to fill daily slots.' : '');
    addTime.disabled = perDay >= MAX_TIMES;
    relabelTimes();
  }

  function fillProfiles(selectedId) {
    const missing = selectedId && !state.profiles.some(item => item.id === selectedId);
    publishProfile.replaceChildren(...[
      h('option', { value: '', disabled: true, text: 'Choose a publishing profile' }),
      missing && h('option', { value: selectedId, disabled: true, text: 'Saved profile unavailable' }),
      ...state.profiles.map(item => h('option', { value: item.id, text: item.name }))
    ].filter(Boolean));
    publishProfile.value = selectedId || '';
  }

  function setRangeChoice(control, value, label) {
    control.querySelector('[data-custom]')?.remove();
    control.value = String(value);
    if (control.value) return;
    control.append(h('option', { value: String(value), text: label, dataset: { custom: '' } }));
    control.value = String(value);
  }

  function paintContentMode() {
    const isExp = contentMode.value === 'explainer';
    const film = expTheme.value === FILM_STYLE;
    const study = expTheme.value === 'visual-study';
    expPresenterField.hidden = film || study;
    expFormat.querySelector('option[value="long"]').disabled = film || study;
    if ((film || study) && expFormat.value === 'long') expFormat.value = study ? 'quick' : 'short';
    for (const [value, own, usual] of [['short', '1 minute', 'Short · 9:16 (1–2 min)'], ['quick', '30 seconds', 'Quick · 9:16 (20–32s)']])
      expFormat.querySelector(`option[value="${value}"]`).textContent = study ? own : usual;
    setText(expNote, study
      ? `Each run finds a story with something at stake, tells it in ${expFormat.value === 'short' ? 'a minute' : '30 seconds'} with the Heart voice, animates it and checks every beat. Plan up to ${expFormat.value === 'short' ? '90' : '40'} minutes per video.`
      : film
        ? 'Each run finds a topic people already watch, writes and checks the script, records the voice and directs a new 3D film. Plan up to an hour per video.'
        : 'Each run finds a topic people already watch, writes the script, records the voice and renders motion graphics.');
    explainerSection.hidden = !isExp;
    findSection.hidden = isExp;
    clipsSection.hidden = isExp;
    preferClaude();
  }

  /** Explainer campaigns default to Antigravity, then Claude, until the owner picks a tool. */
  function preferClaude() {
    if (editing || cliPicked || cli.scanning) return;
    const isExp = contentMode.value === 'explainer';
    const wanted = isExp
      ? (cli.hasInstalled('antigravity') ? 'antigravity' : cli.hasInstalled('claude') ? 'claude' : readGenerationSettings().provider)
      : readGenerationSettings().provider;
    if (wanted && cli.selection({ writingOnly: true })?.provider !== wanted) cli.setValues({ provider: wanted, seoProvider: '' });
  }

  function fillCampaign(draft) {
    contentMode.value = draft.contentMode === 'explainer' ? 'explainer' : 'clipper';
    nameInput.value = draft.name;
    nicheInput.value = draft.niche;
    const exp = draft.explainer || {};
    expCategory.value = exp.category || 'ai';
    expFormat.value = exp.format || 'short';
    const legacyStyleMap = { 'studio-cream': 'stick-figure', 'paper-editorial': 'vox-collage', 'editorial-dark': 'fireship-tech', 'terminal-tech': 'fireship-tech', 'finance-ledger': 'cinematic-board' };
    const mappedStyle = legacyStyleMap[exp.style || exp.theme] || exp.style || exp.theme || 'visual-study';
    expPresenter.value = exp.presenter || 'none';
    expTheme.value = exp.renderMode === 'study' ? 'visual-study' : exp.renderMode === 'film' ? FILM_STYLE : mappedStyle;
    const lockedFemale = new Set(['caramel:female', 'kokoro:blend:liora', 'kokoro:blend:eve', 'kokoro:blend:nova', 'kokoro:af_bella', 'kokoro:hf_alpha']);
    expVoice.value = !exp.voiceId || lockedFemale.has(exp.voiceId) ? 'kokoro:af_heart' : exp.voiceId;
    expCaptions.value = exp.captions || 'kinetic';
    expQuality.value = exp.quality || 'looks';
    expLanguage.value = draft.language === 'hi' ? 'hi' : 'en';
    expVideos.value = String(Math.min(5, Math.max(1, draft.videosPerRun || 2)));
    videos.value = String(draft.videosPerRun);
    setRangeChoice(minMinutes, draft.minMinutes, plural(draft.minMinutes, 'minute'));
    const max = draft.maxMinutes ?? 240;
    setRangeChoice(maxMinutes, max, plural(max, 'minute'));
    setRangeChoice(maxAge, draft.maxAgeDays, `Last ${plural(draft.maxAgeDays, 'day')}`);
    ranking.value = draft.ranking ?? 'outliers';
    clips.value = String(draft.clips);
    length.value = clipLengthById(draft.length).id;
    subtitles.value = draft.subtitles;
    layout.value = draft.layout;
    language.value = draft.language;
    hook.checked = draft.hook;
    repeat.value = draft.repeatHours;
    paintContentMode();
  }

  function open(profile) {
    editing = profile;
    cliPicked = false;
    fillDailyTouched = false;
    const draft = profile || { ...blankProfile(), provider: readGenerationSettings().provider };
    setText(heading, profile ? `Edit ${profile.name}` : 'New autopilot');
    feedback.textContent = '';
    presetBar.hidden = Boolean(profile);
    for (const input of fields.querySelectorAll('[aria-invalid]')) input.removeAttribute('aria-invalid');
    fillCampaign(draft);
    channels.value = draft.channels.join('\n');
    keywords.value = draft.keywords.join('\n');
    creativeCommons.checked = draft.creativeCommons === true;
    channelScope.input.checked = draft.listedChannelsOnly === true;
    cli.setValues({ provider: draft.provider, seoProvider: draft.seoProvider });
    mode.value = draft.publish.mode;
    timingMode.value = draft.publish.timingMode === 'auto' ? 'auto' : 'custom';
    selectedQueueDays = draft.publish.queueDays ?? (profile ? 7 : 2);
    queueDays.value = selectedQueueDays;
    fillDaily.checked = draft.publish.fillDaily === true;
    learn.checked = draft.publish.learn === true;
    autoOptimize.checked = draft.publish.autoOptimize === true && learn.checked;
    smartTimes.checked = draft.publish.smartTimes === true || timingMode.value === 'auto';
    fillProfiles(draft.publish.profileId);
    desiredPlatforms = draft.publish.platforms.length ? draft.publish.platforms : ['youtube'];
    paintPlatforms(desiredPlatforms);
    setTimes(draft.publish.times);
    paintPublishing();
    void cli.scan();
    void refreshAccount();
    queueMicrotask(() => heading.focus({ preventScroll: true }));
  }

  function read() {
    const reject = (control, message) => {
      control?.setAttribute('aria-invalid', 'true');
      control?.focus();
      throw new Error(message);
    };
    const isExp = contentMode.value === 'explainer';
    const countLines = input => new Set(input.value.split(/\r?\n/).map(line => line.trim()).filter(Boolean)).size;
    if (!nameInput.value.trim()) reject(nameInput, 'Enter a name for this autopilot.');
    const channelCount = isExp ? 0 : countLines(channels);
    const searchCount = isExp ? 0 : countLines(keywords);
    if (isExp && !nicheInput.value.trim()) reject(nicheInput, 'Enter a niche for your AI Explainer campaign.');
    if (!isExp && !channelCount && !searchCount && !nicheInput.value.trim()) reject(nicheInput, 'Enter a niche, channel, or YouTube search.');
    if (!isExp && channelScope.input.checked && !channelCount) reject(channels, 'Add a channel to limit where Autopilot searches.');
    if (!isExp && channelCount > 20) reject(channels, 'List up to 20 channels.');
    if (!isExp && searchCount > 10) reject(keywords, 'List up to 10 searches.');
    if (!isExp && Number(maxMinutes.value) <= Number(minMinutes.value)) reject(maxMinutes, 'The longest video must be longer than the shortest video.');
    const selection = cli.selection();
    if (!selection) reject(cli.rescan, cli.notice.textContent || 'Choose an installed generation and SEO CLI.');
    const destinations = chosenPlatforms();
    const isAutoTiming = mode.value === 'schedule' && timingMode.value === 'auto';
    const timeInputs = [...times.querySelectorAll('input')];
    const selectedTimes = isAutoTiming ? defaultPostingTimes(Number(dailyCount.value)) : timeInputs.map(input => input.value);
    const validTimes = selectedTimes.filter(Boolean);
    const destination = state.profiles.find(profile => profile.id === publishProfile.value);
    if (mode.value === 'schedule') {
      if (state.accountStatus !== 'ready') reject(null, 'Load your publishing profiles before scheduling posts.');
      if (!destination || destination.needsKey) {
        reject(scheduleBox.hidden ? null : publishProfile, 'Choose a connected publishing profile before scheduling posts.');
      }
      if (!destinations.length) reject(platforms.querySelector('input:enabled'), 'Choose at least one linked platform.');
      if (!isAutoTiming) {
        if (!timeInputs.length || selectedTimes.includes('')) reject(timeInputs.find(input => !input.value), 'Enter a valid time for each scheduled post.');
        if (new Set(selectedTimes).size !== selectedTimes.length) {
          reject(timeInputs.find((input, index) => selectedTimes.indexOf(input.value) < index), 'Choose different posting times.');
        }
      }
    }
    return {
      id: editing?.id || '', name: nameInput.value, niche: nicheInput.value,
      contentMode: isExp ? 'explainer' : 'clipper',
      ...(isExp && {
        explainer: {
          category: expCategory.value, format: expFormat.value, style: expTheme.value, theme: expTheme.value,
          renderMode: expTheme.value === 'visual-study' ? 'study' : expTheme.value === FILM_STYLE ? 'film' : 'fast', presenter: expPresenter.value, soundDesign: 'studio',
          voiceId: expVoice.value, captions: expCaptions.value, quality: expQuality.value
        }
      }),
      channels: isExp ? '' : channels.value, keywords: isExp ? '' : keywords.value, listedChannelsOnly: !isExp && channelScope.input.checked,
      videosPerRun: Number(isExp ? expVideos.value : videos.value), minMinutes: Number(minMinutes.value), maxMinutes: Number(maxMinutes.value),
      maxAgeDays: Number(maxAge.value), ranking: ranking.value, creativeCommons: !isExp && creativeCommons.checked,
      clips: clips.value === 'auto' ? 'auto' : Number(clips.value), length: length.value,
      subtitles: subtitles.value, layout: layout.value, language: isExp ? expLanguage.value : language.value, hook: hook.checked,
      provider: selection.provider, seoProvider: selection.seoProvider || '',
      publish: {
        mode: mode.value, profileId: publishProfile.value, platforms: destinations,
        timingMode: mode.value === 'schedule' ? timingMode.value : 'custom',
        learn: mode.value === 'schedule' && destinations.includes('youtube') && learn.checked,
        smartTimes: mode.value === 'schedule' && destinations.includes('youtube') && (timingMode.value === 'auto' || smartTimes.checked),
        autoOptimize: mode.value === 'schedule' && destinations.includes('youtube') && learn.checked && autoOptimize.checked,
        fillDaily: mode.value === 'schedule' && fillDaily.checked,
        queueDays: selectedQueueDays,
        connectionId: destination?.connectionId,
        times: validTimes.length ? validTimes : undefined
      },
      repeatHours: Number(repeat.value)
    };
  }

  async function submit(andStart) {
    if (submitting) return;
    feedback.textContent = '';
    let input;
    try { input = read(); }
    catch (cause) { feedback.textContent = errorMessage(cause); return; }
    const buttonNode = andStart ? saveStart : save;
    submitting = true;
    setBusy(buttonNode, true, andStart ? 'Starting…' : 'Saving…');
    paintSubmit();
    let saved;
    try {
      const snapshot = await saveAutopilot(input);
      saved = snapshot.profiles.find(item => input.id ? item.id === input.id : item.name.toLowerCase() === input.name.trim().replace(/\s+/g, ' ').toLowerCase());
      if (!saved) throw new Error('Could not confirm the saved autopilot. Refresh Autopilot before trying again.');
      editing = saved;
      setText(heading, `Edit ${saved.name}`);
      if (andStart) await startAutopilot(saved.id);
      toast(andStart ? `${saved.name} started.` : 'Autopilot saved.');
      close();
    } catch (cause) {
      feedback.textContent = (saved ? 'Saved. Could not start. ' : '') + errorMessage(cause);
      if (!isCurrent()) toast(feedback.textContent, { kind: 'error' });
    } finally {
      submitting = false;
      setBusy(buttonNode, false);
      paintSubmit();
    }
  }

  function applyPreset(preset) {
    fillCampaign({ ...blankProfile(), ...preset });
    mode.value = 'review';
    timingMode.value = 'auto';
    selectedQueueDays = 2;
    queueDays.value = 2;
    fillDaily.checked = true;
    learn.checked = true;
    autoOptimize.checked = true;
    smartTimes.checked = true;
    fillDailyTouched = false;
    paintPublishing();
  }
  presetWhatIf.addEventListener('click', () => { applyPreset(whatIfPreset); nicheInput.focus(); });
  presetAi.addEventListener('click', () => { applyPreset(aiTechExplainerPreset); nicheInput.focus(); });
  presetFin.addEventListener('click', () => { applyPreset(financeExplainerPreset); nicheInput.focus(); });
  template.addEventListener('click', () => { applyPreset(hindiStandUpPreset); channels.focus(); });
  for (const item of contentMode.buttons) item.addEventListener('click', () => { contentMode.value = item.value; paintContentMode(); });
  for (const control of [expTheme, expFormat]) control.addEventListener('change', paintContentMode);
  for (const item of mode.buttons) item.addEventListener('click', () => { mode.value = item.value; paintPublishing(); });
  for (const item of repeat.buttons) item.addEventListener('click', () => { repeat.value = item.value; });
  for (const item of timingMode.buttons) {
    item.addEventListener('click', () => {
      timingMode.value = item.value;
      if (item.value === 'auto') {
        smartTimes.checked = true;
        setTimes(defaultPostingTimes(Number(dailyCount.value)));
      }
      paintPublishing();
    });
  }
  for (const item of queueDays.buttons) {
    item.addEventListener('click', () => {
      selectedQueueDays = Number(item.value);
      queueDays.value = selectedQueueDays;
      paintPublishing();
    });
  }
  dailyCount.addEventListener('change', () => {
    setTimes(defaultPostingTimes(Number(dailyCount.value)));
    if (!fillDailyTouched && !fillDaily.checked) fillDaily.checked = true;
    paintPublishing();
  });
  fillDaily.addEventListener('change', () => {
    fillDailyTouched = true;
    paintPublishing();
  });
  learn.addEventListener('change', () => {
    if (!learn.checked) autoOptimize.checked = false;
    paintPublishing();
  });
  autoOptimize.addEventListener('change', () => {
    if (autoOptimize.checked) learn.checked = true;
    paintPublishing();
  });
  publishProfile.addEventListener('change', () => { paintPlatforms(desiredPlatforms); paintPublishing(); });
  platforms.addEventListener('change', () => { desiredPlatforms = chosenPlatforms(); paintPublishing(); });
  form.addEventListener('submit', event => { event.preventDefault(); void submit(false); });
  saveStart.addEventListener('click', () => void submit(true));
  const clearInvalid = event => {
    if (event.target.classList?.contains('ap-time')) {
      for (const input of times.querySelectorAll('[aria-invalid]')) input.removeAttribute('aria-invalid');
    } else {
      event.target.removeAttribute('aria-invalid');
    }
    feedback.textContent = '';
  };
  form.addEventListener('input', clearInvalid);
  form.addEventListener('change', clearInvalid);
  form.addEventListener('keydown', event => { if (event.key === 'Escape' && !submitting && !document.querySelector('dialog[open]')) close(); });

  function refreshProfiles() {
    fillProfiles(publishProfile.value);
    paintPlatforms(desiredPlatforms);
    paintPublishing();
  }

  return { el: form, open, refreshProfiles };
}

/* ───────── View ───────── */

export function createAutopilotView() {
  const add = button({ label: 'New autopilot', icon: 'plus', variant: 'primary', onClick: () => navigate(hrefFor.newAutopilot()) });
  const count = h('p', { class: 'page-sub ap-count', hidden: true });
  const list = h('div', { class: 'ap-list' });
  const empty = h('div', { class: 'ap-empty glass', hidden: true });
  const loading = h('p', { class: 'loading-state', role: 'status', hidden: true }, spinner(), 'Loading Autopilot profiles…');
  const failure = h('div', { class: 'ap-empty glass', hidden: true });
  const heading = h('h1', { class: 'page-title', id: 'ap-title', tabIndex: -1, text: 'Autopilot' });
  const overview = h('section', { class: 'ap', 'aria-labelledby': 'ap-title' },
    h('header', { class: 'page-head' }, h('div', null, heading, count), add),
    loading, failure, empty, list);
  const el = h('div', { class: 'ap-view' }, overview);
  const cards = new Map();
  let introduced = false;
  let editorRoute = null;
  let editor = null;

  function showEditor() {
    if (!editorRoute || editor || location.hash !== '#' + editorRoute.path) return;
    const { profiles, status } = state.autopilot;
    const profile = profiles.find(item => item.id === editorRoute.profileId);
    if (editorRoute.editor === 'edit' && !profile) {
      if (status === 'ready') {
        toast('This autopilot profile is no longer available.', { kind: 'warning' });
        location.replace(hrefFor.autopilot());
      }
      return;
    }
    editor = createEditor(editorRoute.path);
    el.append(editor.el);
    overview.hidden = true;
    editor.open(profile);
  }

  function clearEditor() {
    editor?.el.remove();
    editor = null;
    editorRoute = null;
    overview.hidden = false;
  }

  function paint() {
    const { profiles, status, error } = state.autopilot;
    loading.hidden = !['idle', 'loading'].includes(status);
    failure.hidden = status !== 'error';
    add.disabled = status !== 'ready';
    if (!failure.hidden && failure.dataset.error !== error) {
      failure.dataset.error = error;
      failure.replaceChildren(emptyState({ icon: 'warning-circle', tone: 'bad', title: 'Autopilot is unavailable', text: error,
        actions: [button({ label: 'Try again', onClick: () => refreshAutopilot() })] }));
    }
    empty.hidden = status !== 'ready' || profiles.length > 0;
    if (!empty.hidden && !empty.firstChild) {
      empty.append(emptyState({ icon: 'robot', title: 'No autopilots yet',
        text: 'An autopilot finds videos in one niche, cuts clips and can schedule the posts.',
        actions: [button({ label: 'New autopilot', icon: 'plus', variant: 'primary', onClick: () => navigate(hrefFor.newAutopilot()) })] }));
    }
    const on = profiles.filter(profile => profile.state.running || profile.state.enabled).length;
    count.hidden = status !== 'ready' || !profiles.length;
    setText(count, `${plural(profiles.length, 'autopilot')} · ${on.toLocaleString()} on`);
    const created = [];
    reconcile(list, profiles, profile => profile.id, profile => {
      const entry = createCard(profile);
      cards.set(profile.id, entry);
      created.push(entry.card);
      return entry.card;
    }, (node, profile) => cards.get(profile.id)?.paint(profile));
    for (const id of cards.keys()) if (!profiles.some(profile => profile.id === id)) cards.delete(id);
    // A lone autopilot opens straight away. With several, rows stay closed so the list stays short.
    for (const entry of cards.values()) entry.autoExpand(profiles.length === 1);
    if (created.length && introduced) stagger(created);
  }

  subscribe('autopilot', () => { paint(); showEditor(); });
  subscribe('jobs', () => { if (!el.hidden) for (const card of cards.values()) card.paintWork(); });
  subscribe(['clips', 'clipsLoaded', 'clipsError', 'publishingJobs'], () => {
    if (!el.hidden) for (const card of cards.values()) card.paintClips();
  });
  subscribe(['profiles', 'account', 'accountStatus', 'accountError'], () => editor?.refreshProfiles());

  return {
    el,
    refresh: refreshAutopilot,
    enter(route, previous) {
      clearEditor();
      if (route.editor) editorRoute = route;
      if (previous?.name !== 'autopilot') {
        void refreshAutopilot();
        if (!route.editor) void refreshAccount();
      }
      paint();
      showEditor();
      if (!introduced) {
        introduced = true;
        stagger([list]);
      }
      if (!editor) queueMicrotask(() => { if (!el.hidden && !overview.hidden) heading.focus({ preventScroll: true }); });
    },
    leave: clearEditor,
    sharedElement: () => null
  };
}
