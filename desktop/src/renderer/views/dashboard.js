import { h, icon, clear } from '../core/dom.js';
import { state, subscribe } from '../core/store.js';
import { button, chip } from '../core/components.js';
import { navigate, hrefFor } from '../core/router.js';
import { api } from '../core/api.js';
import { toast } from '../core/toast.js';
import { refreshLibrary } from '../core/library.js';
import { refreshPublishingJobs } from '../core/publishing-jobs.js';
import { refreshAutopilot } from '../core/autopilot.js';
import { ago, bytes, plural } from '../core/format.js';

const compactFmt = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 });
const compact = n => compactFmt.format(Number(n) || 0);

const SVG_NS = 'http://www.w3.org/2000/svg';

function svgEl(tag, attrs = {}, text = '') {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  if (text !== '') el.textContent = text;
  return el;
}

function dayKey(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function shortDay(date) {
  return date.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

function shortClock(iso) {
  const d = new Date(iso || NaN);
  if (!Number.isFinite(d.getTime())) return '';
  return d.toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

function openExternalSafe(url) {
  void api.openExternal(url).catch(err => toast(err?.message || 'Could not open link.', { kind: 'error' }));
}

function buildDailyChart(jobs) {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const days = [];
  for (let offset = -6; offset <= 2; offset++) {
    const d = new Date(today);
    d.setDate(d.getDate() + offset);
    days.push({ key: dayKey(d), label: shortDay(d), isToday: offset === 0, future: offset > 0, fb: 0, yt: 0 });
  }
  const byKey = new Map(days.map(d => [d.key, d]));
  for (const job of jobs) {
    if (!['published', 'scheduled'].includes(job.status)) continue;
    const ms = Date.parse(job.scheduleDate || '') || (Number.isFinite(job.updatedAt) ? job.updatedAt : NaN);
    if (!Number.isFinite(ms)) continue;
    const bucket = byKey.get(dayKey(new Date(ms)));
    if (!bucket) continue;
    if (job.platform === 'facebook') bucket.fb += 1;
    else if (job.platform === 'youtube') bucket.yt += 1;
  }

  const maxTotal = Math.max(4, ...days.map(d => d.fb + d.yt));
  const W = 560, H = 196, padL = 24, padR = 8, padT = 22, padB = 28;
  const cw = W - padL - padR, ch = H - padT - padB;
  const svg = svgEl('svg', { class: 'dash-svg', viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': 'Posts per day for YouTube and Facebook' });

  for (let g = 0; g <= maxTotal; g++) {
    if (maxTotal > 6 && g % 2 !== 0 && g !== maxTotal) continue;
    const y = padT + ch - (g / maxTotal) * ch;
    svg.append(svgEl('line', { class: 'dash-svg__grid', x1: padL, y1: y, x2: W - padR, y2: y }));
    svg.append(svgEl('text', { class: 'dash-svg__axis', x: padL - 6, y: y + 3.5, 'text-anchor': 'end' }, String(g)));
  }

  const step = cw / days.length;
  const bw = Math.min(34, step * 0.56);
  days.forEach((d, i) => {
    const cx = padL + step * i + step / 2;
    if (d.isToday) {
      svg.append(svgEl('rect', { class: 'dash-svg__today-bg', x: padL + step * i + 3, y: padT - 6, width: step - 6, height: ch + 10, rx: 8 }));
    }
    const ytH = (d.yt / maxTotal) * ch;
    const fbH = (d.fb / maxTotal) * ch;
    let cursor = padT + ch;
    const opacity = d.future ? '0.68' : '1';
    if (d.fb > 0) {
      cursor -= fbH;
      svg.append(svgEl('rect', { class: 'dash-svg__fb', x: cx - bw / 2, y: cursor, width: bw, height: Math.max(3, fbH - 1), rx: 4, opacity }));
    }
    if (d.yt > 0) {
      cursor -= ytH;
      svg.append(svgEl('rect', { class: 'dash-svg__yt', x: cx - bw / 2, y: cursor, width: bw, height: Math.max(3, ytH - 1), rx: 4, opacity }));
    }
    const total = d.fb + d.yt;
    if (total > 0) {
      svg.append(svgEl('text', { class: 'dash-svg__val', x: cx, y: cursor - 6, 'text-anchor': 'middle' }, String(total)));
    }
    svg.append(svgEl('text', {
      class: 'dash-svg__axis' + (d.isToday ? ' dash-svg__axis--today' : ''),
      x: cx, y: H - 8, 'text-anchor': 'middle'
    }, d.isToday ? 'Today' : d.label));
  });
  return svg;
}

function parseBytes(clips) {
  let bytes = 0;
  for (const c of clips) {
    if (Number.isFinite(c.fileSizeBytes)) { bytes += c.fileSizeBytes; continue; }
    const m = /^([\d.]+)\s*(KB|MB|GB)$/i.exec(String(c.fileSize || '').trim());
    if (!m) continue;
    const unit = m[2].toUpperCase();
    bytes += Number(m[1]) * (unit === 'GB' ? 1e9 : unit === 'MB' ? 1e6 : 1e3);
  }
  return bytes;
}

function kpiCard(label, iconName, value, sub, badge) {
  return h('section', { class: 'dash-kpi glass' },
    h('div', { class: 'dash-kpi__top' },
      h('span', { text: label }),
      badge || icon(iconName)),
    h('div', { class: 'dash-kpi__val', text: value }),
    h('div', { class: 'dash-kpi__sub', text: sub }));
}

export function createDashboardView() {
  let visible = false;
  const kpis = h('div', { class: 'dash-kpis' });
  const dailySlot = h('div');
  const ytBars = h('div', { class: 'dash-bars' });
  const ytSyncNote = h('p', { class: 'dash-note' });
  const autopilotList = h('div', { class: 'dash-list' });
  const queueList = h('div', { class: 'dash-list' });
  const healthList = h('div', { class: 'dash-list' });
  const subtitle = h('p', { class: 'dash-head__sub', text: 'Loading workspace status…' });

  async function refresh() {
    await Promise.allSettled([
      refreshLibrary({ quiet: true }),
      refreshPublishingJobs({ checkZernio: true }),
      refreshAutopilot()
    ]);
    paint();
  }

  const refreshBtn = button({ label: 'Refresh', icon: 'arrow-clockwise', onClick: refresh });
  const ytBtn = button({ label: 'YouTube Studio', icon: 'arrow-square-out', variant: 'ghost', onClick: () => openExternalSafe('https://studio.youtube.com/') });
  const fbBtn = button({ label: 'Meta Business Suite', icon: 'arrow-square-out', variant: 'ghost', onClick: () => openExternalSafe('https://business.facebook.com/') });

  const el = h('div', { class: 'page' },
    h('header', { class: 'dash-head' },
      h('div', null,
        h('h1', { class: 'dash-head__title', text: 'Dashboard' }),
        subtitle),
      h('div', { class: 'dash-head__actions' }, ytBtn, fbBtn, refreshBtn)),
    kpis,
    h('div', { class: 'dash-charts' },
      h('section', { class: 'dash-card glass' },
        h('div', { class: 'dash-card__head' },
          h('div', null,
            h('h2', { class: 'dash-card__title', text: 'Publishing Activity' }),
            h('p', { class: 'dash-card__sub', text: 'Last 7 days published + next 2 days scheduled' })),
          h('div', { class: 'dash-legend' },
            h('span', { class: 'dash-legend__item' }, h('span', { class: 'dash-swatch dash-swatch--fb' }), 'Facebook'),
            h('span', { class: 'dash-legend__item' }, h('span', { class: 'dash-swatch dash-swatch--yt' }), 'YouTube'))),
        dailySlot),
      h('section', { class: 'dash-card glass' },
        h('div', { class: 'dash-card__head' },
          h('div', null,
            h('h2', { class: 'dash-card__title', text: 'Recent YouTube Views' }),
            h('p', { class: 'dash-card__sub', text: 'Latest tracked Shorts from Autopilot learning' })),
          button({ label: 'Autopilot', size: 'sm', variant: 'ghost', onClick: () => navigate(hrefFor.autopilot()) })),
        ytBars,
        ytSyncNote)),
    h('div', { class: 'dash-grid' },
      h('section', { class: 'dash-card glass' },
        h('div', { class: 'dash-card__head' },
          h('div', null,
            h('h2', { class: 'dash-card__title', text: 'Autopilot Profiles' }),
            h('p', { class: 'dash-card__sub', text: 'Live schedules and next run times' })),
          button({ label: 'Manage', size: 'sm', variant: 'ghost', onClick: () => navigate(hrefFor.autopilot()) })),
        autopilotList),
      h('section', { class: 'dash-card glass' },
        h('div', { class: 'dash-card__head' },
          h('div', null,
            h('h2', { class: 'dash-card__title', text: 'Upcoming Queue' }),
            h('p', { class: 'dash-card__sub', text: 'Posts scheduled to go live next' })),
          button({ label: 'Jobs', size: 'sm', variant: 'ghost', onClick: () => navigate(hrefFor.jobs()) })),
        queueList),
      h('section', { class: 'dash-card glass' },
        h('div', { class: 'dash-card__head' },
          h('div', null,
            h('h2', { class: 'dash-card__title', text: 'System Health' }),
            h('p', { class: 'dash-card__sub', text: 'Connections, failures, and storage' })),
          button({ label: 'Settings', size: 'sm', variant: 'ghost', onClick: () => navigate('#/settings') })),
        healthList)));

  function paint() {
    if (!visible) return;
    const jobs = state.publishingJobs.items || [];
    const clips = state.clips || [];
    const profiles = state.autopilot.profiles || [];
    const published = jobs.filter(j => j.status === 'published');
    const scheduled = jobs.filter(j => j.status === 'scheduled')
      .sort((a, b) => (Date.parse(a.scheduleDate || '') || 0) - (Date.parse(b.scheduleDate || '') || 0));
    const failed = jobs.filter(j => j.status === 'failed' || Boolean(j.error));
    const pubYt = published.filter(j => j.platform === 'youtube').length;
    const pubFb = published.filter(j => j.platform === 'facebook').length;
    const enabledCount = profiles.filter(p => p.state?.enabled).length;
    const openSlotsTotal = profiles.reduce((sum, p) => sum + (p.state?.openSlots || 0), 0);
    const readyCount = clips.filter(c => c.status === 'ready').length;
    const totalBytes = parseBytes(clips);
    const sizeLabel = bytes(totalBytes);

    const accName = state.account?.name || 'No active publishing profile';
    subtitle.textContent = `${accName} · ${plural(profiles.length, 'autopilot')} · ${plural(scheduled.length, 'scheduled post')}`;

    kpis.replaceChildren(
      kpiCard('Published', 'check-circle', String(published.length), `${pubYt} YouTube · ${pubFb} Facebook`, chip('Live', { kind: 'ok', small: true })),
      kpiCard('Scheduled', 'clock', String(scheduled.length), scheduled[0] ? `Next: ${shortClock(scheduled[0].scheduleDate)}` : 'Nothing queued', chip('Queue', { kind: scheduled.length ? 'scheduled' : 'warn', small: true })),
      kpiCard('Autopilot', 'robot', `${enabledCount} / ${profiles.length}`, openSlotsTotal ? `${plural(openSlotsTotal, 'open slot')} to fill` : 'All upcoming slots full', chip(enabledCount ? 'On' : 'Off', { kind: enabledCount ? 'ok' : undefined, dot: true, small: true })),
      kpiCard('Clip Library', 'film-strip', String(clips.length), `${readyCount} ready · ${clips.length - readyCount} completed · ${sizeLabel}`)
    );

    dailySlot.replaceChildren(buildDailyChart(jobs));

    const ytPosts = [];
    let lastSyncAt = '';
    for (const p of profiles) {
      const learning = p.state?.learning;
      if (learning?.lastSyncAt && learning.lastSyncAt > lastSyncAt) lastSyncAt = learning.lastSyncAt;
      for (const post of (learning?.posts || [])) {
        if (post.latest && Number.isFinite(post.latest.views)) ytPosts.push(post);
      }
    }
    const maxViews = Math.max(1, ...ytPosts.map(p => p.latest.views));
    clear(ytBars);
    if (!ytPosts.length) {
      ytBars.append(h('div', { class: 'dash-empty', text: 'No YouTube views synced yet. Turn on performance tracking in Autopilot.' }));
    } else {
      for (const post of ytPosts.slice(0, 6)) {
        const pct = Math.max(4, Math.round((post.latest.views / maxViews) * 100));
        ytBars.append(h('div', { class: 'dash-bar-row' },
          h('span', { class: 'dash-bar-row__label', text: post.title || post.postId, title: post.title || post.postId }),
          h('div', { class: 'dash-bar-track' }, h('div', { class: 'dash-bar-fill', style: { width: `${pct}%` } })),
          h('span', { class: 'dash-bar-row__num', text: compact(post.latest.views) })));
      }
    }
    ytSyncNote.textContent = (lastSyncAt ? `Last synced ${ago(Date.parse(lastSyncAt))}. ` : '') +
      'For Facebook Reels views and watch time, open Meta Business Suite above.';

    clear(autopilotList);
    if (!profiles.length) {
      autopilotList.append(h('div', { class: 'dash-empty', text: 'No Autopilot profiles yet.' }));
    } else {
      for (const p of profiles) {
        const st = p.state || {};
        const noun = p.publish?.platforms?.length === 1 && p.publish.platforms[0] === 'facebook' ? 'Reel' : 'Short';
        const statusChipEl = st.running
          ? chip(st.step || 'Running', { kind: 'ready', dot: true, live: true, small: true })
          : st.enabled
            ? chip(st.openSlots ? `${st.openSlots} open` : 'Full', { kind: st.openSlots ? 'warn' : 'ok', dot: true, small: true })
            : chip('Off', { small: true });
        autopilotList.append(h('div', { class: 'dash-row' },
          h('div', { class: 'dash-row__main' },
            h('span', { class: 'dash-row__title', text: p.name }),
            h('span', { class: 'dash-row__meta', text: `${plural(p.publish?.times?.length || 0, noun)}/day · ${st.nextRunAt ? 'Next ' + shortClock(st.nextRunAt) : 'Paused'}` })),
          h('div', { class: 'dash-row__right' }, statusChipEl)));
      }
    }

    clear(queueList);
    if (!scheduled.length) {
      queueList.append(h('div', { class: 'dash-empty', text: 'No scheduled posts yet.' }));
    } else {
      for (const job of scheduled.slice(0, 6)) {
        const isFb = job.platform === 'facebook';
        queueList.append(h('div', { class: 'dash-row' },
          h('div', { class: 'dash-row__main' },
            h('span', { class: 'dash-row__title', text: job.title || job.clipId, title: job.title || '' }),
            h('span', { class: 'dash-row__meta', text: shortClock(job.scheduleDate) })),
          h('div', { class: 'dash-row__right' },
            chip(isFb ? 'FB' : 'YT', { kind: isFb ? 'ready' : 'bad', small: true }))));
      }
    }

    const verifiedMs = Date.parse(state.account?.lastVerified || '');
    healthList.replaceChildren(
      h('div', { class: 'dash-row' },
        h('div', { class: 'dash-row__main' },
          h('span', { class: 'dash-row__title', text: 'Publishing Profile' }),
          h('span', { class: 'dash-row__meta', text: Number.isFinite(verifiedMs) ? `Verified ${ago(verifiedMs)}` : 'Not verified yet' })),
        chip(state.account ? 'Connected' : 'Missing', { kind: state.account ? 'ok' : 'warn', dot: true, small: true })),
      h('div', { class: 'dash-row' },
        h('div', { class: 'dash-row__main' },
          h('span', { class: 'dash-row__title', text: 'Failed Jobs' }),
          h('span', { class: 'dash-row__meta', text: `${jobs.length} total publishing records` })),
        chip(String(failed.length), { kind: failed.length ? 'bad' : 'ok', small: true })),
      h('div', { class: 'dash-row' },
        h('div', { class: 'dash-row__main' },
          h('span', { class: 'dash-row__title', text: 'Disk Usage' }),
          h('span', { class: 'dash-row__meta', text: `${plural(clips.length, 'clip')} stored locally` })),
        chip(sizeLabel, { kind: totalBytes > 1.5e9 ? 'warn' : undefined, small: true })),
      h('div', { class: 'dash-row' },
        h('div', { class: 'dash-row__main' },
          h('span', { class: 'dash-row__title', text: 'Autopilot Errors' }),
          h('span', { class: 'dash-row__meta', text: profiles.some(p => p.state?.lastError) ? 'Check Activity tab' : 'None reported' })),
        chip(profiles.some(p => p.state?.lastError) ? 'Check' : 'Clean', { kind: profiles.some(p => p.state?.lastError) ? 'warn' : 'ok', small: true }))
    );
  }

  subscribe(['clips', 'publishingJobs', 'autopilot', 'account', 'accountStatus'], paint);

  return {
    el,
    enter() { visible = true; paint(); },
    leave() { visible = false; },
    refresh
  };
}
