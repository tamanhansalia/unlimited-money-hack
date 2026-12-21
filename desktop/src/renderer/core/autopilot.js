// Autopilot profiles and their live run state. The main process owns the runner and pushes snapshots.

import { state, set } from './store.js';
import { api, errorMessage } from './api.js';
import { toast } from './toast.js';
import { hrefFor, navigate } from './router.js';

export const REPEAT_CHOICES = [
  { hours: 0, label: 'Once' },
  { hours: 6, label: 'Every 6 hours' },
  { hours: 12, label: 'Every 12 hours' },
  { hours: 24, label: 'Every day' }
];

export const QUEUE_DAY_CHOICES = [
  { days: 1, label: '1 day' },
  { days: 2, label: '2 days' },
  { days: 3, label: '3 days' },
  { days: 7, label: '7 days' }
];

export const DAILY_POST_PRESETS = {
  1: ['19:00'],
  2: ['12:00', '19:00'],
  3: ['10:00', '14:00', '19:00'],
  4: ['09:00', '13:00', '17:00', '21:00'],
  5: ['09:00', '12:00', '15:00', '18:00', '21:00'],
  6: ['08:00', '11:00', '14:00', '17:00', '20:00', '22:00'],
  7: ['08:00', '10:30', '13:00', '15:30', '18:00', '20:30', '22:30'],
  8: ['07:00', '09:30', '12:00', '14:30', '17:00', '19:30', '21:30', '23:30']
};

export function defaultPostingTimes(count) {
  return [...(DAILY_POST_PRESETS[count] || DAILY_POST_PRESETS[3])];
}

export function nextSuggestedTime(existing) {
  const taken = new Set(existing);
  const preset = DAILY_POST_PRESETS[Math.min(8, existing.length + 1)] || [];
  const fromPreset = preset.find(time => !taken.has(time));
  if (fromPreset) return fromPreset;
  for (let hour = 9; hour <= 23; hour++) {
    const value = String(hour).padStart(2, '0') + ':00';
    if (!taken.has(value)) return value;
  }
  for (let hour = 0; hour < 9; hour++) {
    const value = String(hour).padStart(2, '0') + ':00';
    if (!taken.has(value)) return value;
  }
  return '12:00';
}

export const FRAMING_CHOICES = [
  { id: 'auto', label: 'Auto' },
  { id: 'fill', label: 'Fill frame' },
  { id: 'fit', label: 'Fit full frame' },
  { id: 'reframe', label: 'Follow the speaker' }
];

/** A starting point for the editor. Stand-up and podcast clips work best with motion captions. */
export function blankProfile() {
  return {
    id: '', name: '', niche: '', contentMode: 'clipper', channels: [], keywords: [],
    explainer: { category: 'ai', format: 'short', style: 'stick-figure', theme: 'stick-figure', renderMode: 'fast', presenter: 'explainer-guy', soundDesign: 'studio', voiceId: 'voicestudio:default', captions: 'kinetic', quality: 'looks' },
    videosPerRun: 2, minMinutes: 5, maxMinutes: 240, maxAgeDays: 60, ranking: 'outliers', creativeCommons: false,
    clips: 'auto', length: 'auto', subtitles: 'karaoke', layout: 'auto', language: 'hi',
    provider: 'antigravity', seoProvider: '', hook: true,
    publish: {
      mode: 'review', profileId: '', platforms: [], times: ['10:00', '14:00', '19:00'],
      timingMode: 'auto', smartTimes: true, learn: true, autoOptimize: true, queueDays: 2, fillDaily: true
    },
    repeatHours: 24
  };
}

export const hindiStandUpPreset = {
  name: 'Hindi stand-up comedy', niche: 'Indian Hindi and Hinglish stand-up comedy and crowd work',
  contentMode: 'clipper',
  videosPerRun: 1, minMinutes: 5, maxMinutes: 25, maxAgeDays: 180, ranking: 'eligible', creativeCommons: true,
  clips: 2, length: '30-60', subtitles: 'karaoke', layout: 'reframe', language: 'hi', repeatHours: 0
};

export const aiTechExplainerPreset = {
  name: 'AI & Tech Explainers', niche: 'AI agents, LLMs, developer tools and software systems',
  contentMode: 'explainer',
  explainer: { category: 'ai', format: 'short', style: 'editorial-reel', theme: 'editorial-reel', renderMode: 'fast', presenter: 'explainer-guy', soundDesign: 'studio', voiceId: 'kokoro:blend:eve', captions: 'kinetic', quality: 'looks' },
  videosPerRun: 2, language: 'en', provider: 'antigravity', repeatHours: 24
};

export const financeExplainerPreset = {
  name: 'Finance & Markets Explainers', niche: 'Personal finance, investing math, macroeconomics and business breakdowns',
  contentMode: 'explainer',
  explainer: { category: 'finance', format: 'short', style: 'editorial-reel', theme: 'editorial-reel', renderMode: 'fast', presenter: 'explainer-guy', soundDesign: 'studio', voiceId: 'kokoro:blend:liora', captions: 'kinetic', quality: 'looks' },
  videosPerRun: 2, language: 'en', provider: 'antigravity', repeatHours: 24
};

function apply(snapshot) {
  if (!Array.isArray(snapshot?.profiles) || snapshot.profiles.some(profile => !profile?.id || !profile.state ||
      !Array.isArray(profile.state.activity) || !Array.isArray(profile.channels) || !Array.isArray(profile.keywords) ||
      !Array.isArray(profile.publish?.platforms) || !Array.isArray(profile.publish?.times))) {
    throw new Error('Autopilot returned an unexpected profile list.');
  }
  const previous = new Map(state.autopilot.profiles.map(profile => [profile.id, profile.state]));
  set({ autopilot: { profiles: snapshot.profiles, status: 'ready', error: '' } });
  for (const { id, name, state: run } of snapshot.profiles) {
    if (!previous.has(id) || run.running) continue;
    const prev = previous.get(id);
    if (run.lastError && prev.lastError !== run.lastError) {
      toast(`${name} needs attention. ${run.lastError}`, { kind: 'warning',
        action: { label: 'Open Autopilot', run: () => navigate(hrefFor.autopilot()) } });
      continue;
    }
    const notice = run.lastNotice;
    if (notice?.text && prev.lastNotice?.at !== notice.at) {
      const kind = notice.level === 'warn' ? 'warning' : notice.level === 'ok' ? 'success' : 'info';
      const action = notice.kind === 'full'
        ? { label: 'Edit schedule', run: () => navigate(hrefFor.editAutopilot(id)) }
        : undefined;
      toast(`${name}: ${notice.text}`, { kind, action });
    }
  }
  return snapshot;
}

let loading;

export function refreshAutopilot() {
  if (loading) return loading;
  set({ autopilot: { ...state.autopilot, status: 'loading', error: '' } });
  loading = api.autopilotList()
    .then(snapshot => { if (state.autopilot.status === 'loading') apply(snapshot); })
    .catch(error => {
      if (state.autopilot.status === 'loading') set({ autopilot: { ...state.autopilot, status: 'error', error: errorMessage(error) } });
    })
    .finally(() => { loading = undefined; });
  return loading;
}

export const saveAutopilot = profile => api.autopilotSave(profile).then(apply);
export const removeAutopilot = id => api.autopilotRemove(id).then(apply);
export const startAutopilot = id => api.autopilotStart(id).then(apply);
export const stopAutopilot = id => api.autopilotStop(id).then(apply);
export const syncAutopilotLearning = id => api.autopilotSyncLearning(id).then(apply);
export const revertAutopilotOptimization = (id, decisionId) => api.autopilotRevertOptimization(id, decisionId).then(apply);

export function startAutopilotSync() {
  api.onAutopilot(snapshot => {
    try { apply(snapshot); }
    catch (error) { set({ autopilot: { ...state.autopilot, status: 'error', error: errorMessage(error) } }); }
  });
  return refreshAutopilot();
}

export const isRunning = profile => profile.state?.running || profile.state?.enabled;
