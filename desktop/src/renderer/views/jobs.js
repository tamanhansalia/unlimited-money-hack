import { debounce, h, icon, isTyping, reconcile, setText } from '../core/dom.js';
import { button, chip, emptyState, progressBar, setBusy, setProgress, spinner } from '../core/components.js';
import { plural } from '../core/format.js';
import { canResumeFilm, cancelJob, dismissJob, getJob, isActiveJob, refreshJobs, resumeFilm, stageLabel } from '../core/jobs.js';
import { hrefFor, openGeneration, openExplainer } from '../core/router.js';
import { state, subscribe } from '../core/store.js';
import { platformInfo } from '../core/account.js';
import {
  canRescheduleJob, canRetryJob, isPublishingActive, isRetryingJob, postingTime,
  publishingStatus, refreshPublishingJobs, retryPublishingJob
} from '../core/publishing-jobs.js';
import { openClipSheet } from './sheet.js';
import { openRescheduleDialog } from './reschedule.js';

const FILTERS = [
  { label: 'All jobs', empty: 'No jobs yet' },
  { label: 'Active', empty: 'No active jobs' },
  { label: 'History', empty: 'No finished jobs' },
  { label: 'Publishing', empty: 'No publishing jobs yet' }
];
const PUBLISHING = FILTERS.length - 1;

const STATUSES = {
  queued: { label: 'Queued' },
  running: { label: 'Running', kind: 'ready', live: true },
  done: { label: 'Completed', kind: 'ok' },
  error: { label: 'Failed', kind: 'bad' },
  cancelled: { label: 'Cancelled' }
};

function jobMessage(job) {
  switch (job.status) {
    case 'queued': return job.cancelling ? stageLabel(job) : '';
    case 'done': return job.changes ? 'Film changed' : job.addedCount ? `${plural(job.addedCount, 'clip')} generated` : 'No clips found.';
    case 'error': return job.error || 'Generation failed.';
    case 'cancelled': return job.saved ? `${plural(job.saved, 'clip')} saved` : '';
    default: return stageLabel(job);
  }
}

function summaryText(generation, publishing) {
  const total = generation.length + publishing.length;
  if (!total) return '';
  const active = generation.filter(item => item.active).length + publishing.filter(item => item.active).length;
  const parts = [];
  if (active) parts.push(`${active} active`);
  if (publishing.length) parts.push(`${publishing.length} publishing`);
  parts.push(`${total} total`);
  return parts.join(' · ');
}

function createRow(job, sourceKey) {
  const lead = h('span', { class: 'job__source-icon' }, icon(job.kind === 'url' ? 'youtube-logo' : job.kind === 'explainer' ? 'film-slate' : 'file-video'));
  const title = h('span', { class: 'job__title', id: `job-${job.id}`, tabindex: -1 });
  const target = h('td', { class: 'job__cell-source', dataset: { label: 'Target' } });
  const badge = h('td', { class: 'job__cell-status', dataset: { label: 'Status' } });
  const stage = h('span', { class: 'job__stage truncate' });
  const percent = h('span', { class: 'job__percent num', 'aria-hidden': 'true' });
  const bar = progressBar({ thin: true });
  bar.setAttribute('aria-labelledby', title.id);
  const progress = h('div', { class: 'job__progress' },
    h('div', { class: 'job__progress-head' }, stage, percent),
    bar);
  const detail = h('p', { class: 'job__detail selectable', role: 'status' });
  const detailCell = h('td', { class: 'job__cell-detail', dataset: { label: 'Details' } }, progress, detail);

  const stop = button({ label: 'Stop', icon: 'stop', variant: 'danger', size: 'sm', onClick: () => cancelJob(job.id) });
  const stopLabel = stop.querySelector('.btn__label');
  const view = h('a', { class: 'btn btn--sm' }, 'View clips', icon('arrow-right'));
  const retry = button({ label: 'Reuse settings', size: 'sm', onClick: () => {
    const previous = getJob(job.id);
    if (!previous) return;
    if (previous.kind === 'explainer') openExplainer(previous.options || { topic: previous.label });
    else openGeneration(previous);
  } });
  const resume = button({ label: 'Continue film', icon: 'play', variant: 'primary', size: 'sm',
    title: 'Keeps the script, the narration and the shots that are done', onClick: () => {
      const previous = getJob(job.id);
      if (previous && resumeFilm(previous)) void dismissJob(previous.id);
    } });
  const manage = h('a', { class: 'btn btn--sm', href: hrefFor.autopilot() }, 'Manage in Autopilot', icon('arrow-right'));
  const dismiss = button({ label: 'Dismiss', variant: 'ghost', size: 'sm', onClick: () => dismissJob(job.id) });
  const actionsCell = h('td', { class: 'job__cell-actions', dataset: { label: 'Actions' } },
    h('div', { class: 'job__actions' }, stop, view, resume, retry, manage, dismiss));

  const row = h('tr', { class: 'job', 'aria-labelledby': title.id },
    h('th', { scope: 'row', class: 'job__cell-main' },
      h('div', { class: 'job__main' }, lead, title)),
    target,
    badge,
    detailCell,
    actionsCell);
  row.refs = { title, target, badge, stage, percent, bar, progress, detail, stop, stopLabel, view, resume, retry, manage, dismiss };
  paintRow(row, job, sourceKey);
  return row;
}

function paintRow(row, job, sourceKey) {
  if (row.job === job && row.sourceKey === sourceKey) return;
  const { title, target, badge, stage, percent, bar, progress, detail, stop, stopLabel, view, resume, retry, manage, dismiss } = row.refs;
  if (row.job?.status !== job.status) {
    const status = STATUSES[job.status];
    badge.replaceChildren(chip(status.label, { kind: status.kind, live: status.live, dot: true }));
  }
  if (row.job?.autopilot !== job.autopilot || row.job?.kind !== job.kind) {
    target.replaceChildren(job.autopilot
      ? h('span', { class: 'job__target-auto', title: `Autopilot · ${job.autopilot}` },
          icon('robot'), h('span', { class: 'truncate', text: job.autopilot }))
      : h('span', { class: 'job__target-text', text: job.kind === 'url' ? 'YouTube' : job.kind === 'explainer' ? 'AI Explainer' : 'Local file' }));
  }
  row.job = job;
  row.sourceKey = sourceKey;

  const label = job.label || 'Video';
  setText(title, label);
  title.title = label;

  const active = isActiveJob(job);
  const running = job.status === 'running';
  const message = jobMessage(job);
  progress.hidden = !running;
  detail.hidden = running;
  bar.classList.toggle('is-active', running);
  if (running) {
    const value = Math.round(job.progress * 100);
    setProgress(bar, job.progress);
    bar.setAttribute('aria-valuenow', String(value));
    setText(stage, message || 'Working…');
    stage.title = message || '';
    setText(percent, `${value}%`);
  } else {
    detail.classList.toggle('job__detail--error', job.status === 'error');
    detail.classList.toggle('muted', !message);
    setText(detail, message || '—');
    detail.title = message || '';
  }

  const focused = document.activeElement;
  stop.hidden = !active || Boolean(job.autopilot);
  setBusy(stop, job.cancelling, 'Stopping…');
  stop.disabled = job.cancelling || job.finalizing;
  stop.setAttribute('aria-label', `${job.status === 'queued' ? 'Cancel' : 'Stop'} job for ${title.textContent}`);
  setText(stopLabel, job.cancelling ? 'Stopping…' : job.status === 'queued' ? 'Cancel' : 'Stop');
  dismiss.hidden = active;
  setBusy(dismiss, job.dismissing, 'Dismissing…');
  resume.hidden = !canResumeFilm(job);
  retry.hidden = active || Boolean(job.autopilot) || Boolean(job.changes);
  manage.hidden = !active || !job.autopilot;
  view.hidden = active || !sourceKey;
  if (sourceKey) view.href = hrefFor.source(sourceKey);
  if (focused === stop && stop.disabled) title.focus({ preventScroll: true });
  else if ([stop, manage, view].includes(focused) && focused.hidden) dismiss.focus({ preventScroll: true });
}

function createPublishingRow(post, clip) {
  const platform = platformInfo(post.platform);
  const lead = h('span', { class: 'job__source-icon', role: 'img', 'aria-label': platform.name, title: platform.name },
    icon(platform.icon));
  const title = h('span', { class: 'job__title', tabindex: -1 });
  const destination = h('span', { class: 'job__target-text truncate' });
  const target = h('td', { class: 'job__cell-source', dataset: { label: 'Target' } }, destination);
  const badge = h('td', { class: 'job__cell-status', dataset: { label: 'Status' } });
  const time = h('time', { class: 'job__posting-time' });
  const error = h('p', { class: 'job__detail job__publishing-error selectable', role: 'status' });
  const fallback = h('span', { class: 'job__detail muted', text: '—' });
  const detailCell = h('td', { class: 'job__cell-detail', dataset: { label: 'Details' } }, error, time, fallback);
  const retryBtn = button({ label: 'Continue', icon: 'arrow-clockwise', variant: 'primary', size: 'sm', onClick: () => {
    if (row.post) void retryPublishingJob(row.post);
  } });
  const reschedule = button({ label: 'Reschedule', icon: 'calendar-dots', size: 'sm', onClick: () => {
    if (row.post) void openRescheduleDialog(row.post);
  } });
  const rescheduleLabel = reschedule.querySelector('.btn__label');
  const preview = button({ label: 'Preview clip', icon: 'play', size: 'sm', onClick: () => {
    const current = state.clips.find(item => item.id === row.post?.clipId);
    if (current) openClipSheet(current.source.key, current.id);
  } });
  const actionsCell = h('td', { class: 'job__cell-actions', dataset: { label: 'Actions' } },
    h('div', { class: 'job__actions' }, retryBtn, reschedule, preview));

  const row = h('tr', { class: 'job', 'aria-label': 'Publishing job' },
    h('th', { scope: 'row', class: 'job__cell-main' },
      h('div', { class: 'job__main' }, lead, title)),
    target,
    badge,
    detailCell,
    actionsCell);
  row.refs = { title, destination, badge, time, error, fallback, retryBtn, reschedule, rescheduleLabel, preview };
  paintPublishingRow(row, post, clip);
  return row;
}

function paintPublishingRow(row, post, clip) {
  const { title, destination, badge, time, error, fallback, retryBtn, reschedule, rescheduleLabel, preview } = row.refs;
  const platform = platformInfo(post.platform);
  const status = publishingStatus(post);
  if (row.statusLabel !== status.label) badge.replaceChildren(chip(status.label, { kind: status.tone, live: status.live, dot: true }));
  row.statusLabel = status.label;
  row.post = post;

  setText(title, post.title);
  title.title = post.title || '';

  const targetText = post.destination ? `${platform.name} · ${post.destination}` : platform.name;
  setText(destination, targetText);
  destination.title = targetText;

  const date = postingTime(post.scheduleDate);
  const showError = Boolean(post.error);
  const showTime = !showError && Boolean(date) && !['draft', 'cancelled', 'failed'].includes(post.status);
  error.hidden = !showError;
  setText(error, post.error);
  error.title = post.error || '';
  time.hidden = !showTime;
  if (showTime) {
    time.dateTime = post.scheduleDate;
    setText(time, date);
    time.title = date;
  }
  fallback.hidden = showError || showTime;
  const focused = document.activeElement;
  const retrying = isRetryingJob(post.id);
  const canRetry = retrying || canRetryJob(post, clip);
  retryBtn.hidden = !canRetry;
  setBusy(retryBtn, retrying, 'Continuing…');
  if (canRetry) retryBtn.setAttribute('aria-label', `Continue ${post.title || 'post'} on ${platform.name}`);
  const editable = canRescheduleJob(post);
  reschedule.hidden = !editable;
  if (editable) {
    const actionLabel = post.status === 'scheduled' ? 'Reschedule' : 'Schedule';
    setText(rescheduleLabel, actionLabel);
    reschedule.setAttribute('aria-label', `${actionLabel} ${post.title || 'post'} on ${platform.name}`);
  }
  preview.hidden = !clip?.source?.key;
  if (focused === retryBtn && retryBtn.hidden) (preview.hidden ? title : preview).focus({ preventScroll: true });
}

function itemHaystack(item) {
  if (item.job) {
    const { job } = item;
    return [job.label, job.autopilot, STATUSES[job.status]?.label, jobMessage(job), job.kind === 'url' ? 'youtube' : job.kind === 'explainer' ? 'ai explainer' : 'local file']
      .filter(Boolean).join('\n').toLowerCase();
  }
  const { post } = item;
  return [post.title, platformInfo(post.platform).name, post.destination, publishingStatus(post).label, post.error, postingTime(post.scheduleDate)]
    .filter(Boolean).join('\n').toLowerCase();
}

export function createJobsView() {
  let selected = 0;
  let query = '';
  let terms = [];
  let currentJobId;
  let currentClipId;
  let clips;
  const clipSources = new Map();
  const clipsById = new Map();

  const heading = h('h1', { class: 'page-title', id: 'jobs-title', tabindex: -1, text: 'Jobs' });
  const summary = h('p', { class: 'page-sub num', hidden: true });
  const filters = h('div', { class: 'seg jobs__filters', role: 'group', 'aria-label': 'Filter jobs' });
  const search = h('input', {
    class: 'jobs__search-input', id: 'jobs-search', type: 'search',
    placeholder: 'Search jobs', autocomplete: 'off', 'aria-label': 'Search jobs'
  });
  search.spellcheck = false;
  const searchClear = h('button', { class: 'icon-btn icon-btn--sm icon-btn--ghost', type: 'button', 'aria-label': 'Clear search', hidden: true }, icon('x'));
  const slash = h('kbd', { class: 'kbd jobs__search-kbd', 'aria-hidden': 'true', text: '/' });
  const searchBox = h('div', { class: 'search jobs__search', role: 'search' }, icon('magnifying-glass'), search, slash, searchClear);

  const list = h('tbody', { class: 'jobs__rows' });
  const table = h('table', { class: 'jobs-table' },
    h('caption', { class: 'sr-only', text: 'Generation and publishing jobs' }),
    h('colgroup', null,
      h('col', { class: 'jobs-col--job' }),
      h('col', { class: 'jobs-col--source' }),
      h('col', { class: 'jobs-col--status' }),
      h('col', { class: 'jobs-col--detail' }),
      h('col', { class: 'jobs-col--actions' })),
    h('thead', null,
      h('tr', null,
        h('th', { scope: 'col', text: 'Job' }),
        h('th', { scope: 'col', text: 'Target' }),
        h('th', { scope: 'col', text: 'Status' }),
        h('th', { scope: 'col', text: 'Details' }),
        h('th', { scope: 'col', class: 'jobs-th--actions', text: 'Actions' }))),
    list);
  const panel = h('div', { class: 'jobs-panel surface', tabindex: 0, role: 'region', 'aria-labelledby': heading.id }, table);

  const clearSearchBtn = button({ label: 'Clear search', icon: 'x', onClick: clearSearch });
  const empty = emptyState({ icon: 'queue', title: FILTERS[0].empty, actions: [clearSearchBtn] });
  empty.classList.add('jobs__empty', 'surface');
  const emptyTitle = empty.querySelector('h2');
  const emptyActions = empty.querySelector('.empty__actions');

  const loading = h('p', { class: 'loading-state', role: 'status', hidden: true }, spinner(), 'Loading jobs…');
  const failureText = h('span');
  const failure = h('div', { class: 'callout callout--bad', role: 'alert', hidden: true },
    icon('warning-circle'), h('div', { class: 'callout__body' }, h('strong', { text: 'Could not load job history' }), failureText),
    button({ label: 'Try again', size: 'sm', onClick: refreshJobs }));
  const missing = h('p', { class: 'callout callout--warn', role: 'status', hidden: true },
    icon('warning'), 'This job is no longer available.');
  const publishingMessage = h('p', { class: 'jobs__sync-status', role: 'status', hidden: true });
  const check = button({ label: 'Refresh status', icon: 'arrows-clockwise', onClick: () => refreshPublishingJobs({ checkZernio: true }) });
  const options = FILTERS.map(({ label }, index) => {
    const count = h('span', { class: 'seg__count' });
    const control = h('button', { class: 'seg__item', type: 'button', onclick: () => {
      selected = index;
      currentJobId = currentClipId = undefined;
      render();
    } }, h('span', { text: label }), count);
    filters.append(control);
    return { control, count };
  });
  const toolbar = h('div', { class: 'jobs__toolbar' }, filters, searchBox);
  const el = h('section', { class: 'jobs', 'aria-labelledby': heading.id },
    h('header', { class: 'page-head' },
      h('div', null, heading, summary),
      h('div', { class: 'jobs__sync' }, publishingMessage, check)),
    toolbar, loading, failure, missing, empty, panel);

  function clearSearch() {
    query = '';
    terms = [];
    search.value = '';
    searchClear.hidden = true;
    slash.hidden = false;
    render();
  }

  function render() {
    const generation = state.jobs.map(job => ({ key: 'generation:' + job.id, job, at: job.queuedAt, active: isActiveJob(job) }));
    const publishing = state.publishingJobs.items
      .filter(post => post.status !== 'cancelled')
      .map(post => ({ key: 'publishing:' + post.id, post, at: post.updatedAt, active: isPublishingActive(post) }));
    const all = [...generation, ...publishing];
    if (clips !== state.clips) {
      clips = state.clips;
      clipSources.clear();
      clipsById.clear();
      for (const clip of clips) {
        if (clip.jobId && clip.source?.key) clipSources.set(clip.jobId, clip.source.key);
        clipsById.set(clip.id, clip);
      }
    }
    const groups = [all, all.filter(item => item.active), all.filter(item => !item.active), publishing];
    const groupItems = groups[selected];
    const items = terms.length ? groupItems.filter(item => {
      const text = itemHaystack(item);
      return terms.every(term => text.includes(term));
    }) : groupItems;

    const overview = summaryText(generation, publishing);
    summary.hidden = !overview;
    setText(summary, overview);

    const focused = document.activeElement?.closest('.job');
    const index = focused ? Array.from(list.children).indexOf(focused) : -1;
    const posting = state.publishingJobs;
    setBusy(check, posting.checking, 'Refreshing…');
    const showPublishing = selected === PUBLISHING || all.some(item => item.post);
    check.hidden = !showPublishing && !(selected === 0 && posting.status === 'error');
    options.forEach(({ control, count }, option) => {
      control.setAttribute('aria-pressed', String(option === selected));
      setText(count, groups[option].length);
    });
    const hasQuery = search.value !== '';
    searchClear.hidden = !hasQuery;
    slash.hidden = hasQuery;
    searchBox.hidden = !all.length;

    panel.hidden = !items.length;
    loading.hidden = selected === PUBLISHING
      ? !['idle', 'loading'].includes(posting.status)
      : !['idle', 'loading'].includes(state.jobsStatus) && !['idle', 'loading'].includes(posting.status);
    failure.hidden = selected === PUBLISHING || state.jobsStatus !== 'error';
    setText(failureText, state.jobsError);
    publishingMessage.hidden = check.hidden || !posting.message;
    setText(publishingMessage, posting.message);
    empty.hidden = Boolean(items.length) || !loading.hidden || !failure.hidden || (selected === PUBLISHING && posting.status === 'error');
    missing.hidden = !((currentJobId && state.jobsStatus === 'ready' && !getJob(currentJobId)) ||
      (currentClipId && posting.status === 'ready' && !publishing.some(item => item.post.clipId === currentClipId)));

    const filteredEmpty = Boolean(terms.length && groupItems.length);
    setText(emptyTitle, filteredEmpty ? `No jobs match "${query}"` : FILTERS[selected].empty);
    emptyActions.hidden = !filteredEmpty;

    const sorted = items.toReversed().sort((a, b) => b.at - a.at);
    const rows = reconcile(list, sorted, item => item.key,
      ({ job, post }) => job ? createRow(job, clipSources.get(job.id)) : createPublishingRow(post, clipsById.get(post.clipId)),
      (row, { job, post }) => job ? paintRow(row, job, clipSources.get(job.id)) : paintPublishingRow(row, post, clipsById.get(post.clipId)));
    for (const row of rows) {
      row.toggleAttribute('data-current', Boolean(currentJobId && row.job?.id === currentJobId ||
        currentClipId && row.post?.clipId === currentClipId));
    }
    if (index >= 0 && !focused.isConnected) {
      const next = rows[Math.min(index, rows.length - 1)]?.refs.title;
      (next ?? options[selected].control).focus();
    }
  }

  const applyQuery = debounce(() => {
    query = search.value.trim();
    terms = query.toLowerCase().split(/\s+/).filter(Boolean);
    render();
  }, 120);
  search.addEventListener('input', () => {
    searchClear.hidden = search.value === '';
    slash.hidden = search.value !== '';
    applyQuery();
  });
  search.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    if (search.value) { applyQuery.cancel(); clearSearch(); }
    else search.blur();
  });
  searchClear.addEventListener('click', () => { applyQuery.cancel(); clearSearch(); search.focus(); });

  function onKeydown(event) {
    if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey) return;
    if (isTyping(event.target) || document.querySelector('dialog[open]') || searchBox.hidden) return;
    event.preventDefault();
    search.focus();
    search.select();
  }

  subscribe(['jobs', 'clips', 'jobsStatus', 'jobsError', 'publishingJobs'], () => {
    if (el.hidden) return;
    const hadTarget = Boolean(list.querySelector('[data-current]'));
    render();
    if (!hadTarget && document.activeElement === heading) list.querySelector('[data-current] .job__title')?.focus();
  });
  return {
    el,
    refresh: () => Promise.all([refreshJobs(), refreshPublishingJobs({ checkZernio: true })]),
    enter(route) {
      currentJobId = route.jobId;
      currentClipId = route.clipId;
      selected = route.publishing ? PUBLISHING : 0;
      if (currentJobId || currentClipId) {
        applyQuery.cancel();
        query = '';
        terms = [];
        search.value = '';
      }
      document.addEventListener('keydown', onKeydown);
      void refreshPublishingJobs();
      render();
      queueMicrotask(() => {
        if (!el.hidden && state.route.path === route.path) (list.querySelector('[data-current] .job__title') ?? heading).focus();
      });
    },
    leave() {
      document.removeEventListener('keydown', onKeydown);
    }
  };
}
