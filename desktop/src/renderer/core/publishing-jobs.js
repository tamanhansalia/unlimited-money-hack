import { api, errorMessage } from './api.js';
import { state, set, subscribe } from './store.js';
import { debounce } from './dom.js';
export {
  MIN_SCHEDULE_LEAD_MS,
  CONFLICT_WINDOW_MS,
  canCancelJob,
  canRescheduleJob,
  defaultRescheduleMs,
  findScheduleConflicts,
  localTimeZone,
  postingTime,
  resolveLocalSchedule,
  toLocalDateTimeParts
} from './schedule.mjs';

const STATUS = {
  sending: { label: 'Sending', tone: 'ready', live: true },
  scheduled: { label: 'Scheduled', tone: 'scheduled' },
  publishing: { label: 'Publishing', tone: 'ready', live: true },
  published: { label: 'Published', tone: 'ok' },
  failed: { label: 'Failed', tone: 'bad' },
  waiting: { label: 'Needs attention', tone: 'warn' },
  unconfirmed: { label: 'Awaiting confirmation', tone: 'warn' },
  draft: { label: 'Draft' },
  cancelled: { label: 'Cancelled' }
};

export const isPublishingActive = job => job.status === 'sending' || job.status === 'publishing';

export function publishingStatus(job) {
  if (job.status === 'scheduled' && Date.parse(job.scheduleDate) <= Date.now()) return STATUS.unconfirmed;
  return STATUS[job.status] || STATUS.unconfirmed;
}

export async function reschedulePublishingJob(request) {
  const result = await api.reschedulePublishingJob(request);
  await refreshPublishingJobs();
  return result;
}

export async function cancelPublishingJob(request) {
  const result = await api.cancelPublishingJob(request);
  await refreshPublishingJobs();
  return result;
}

let pending;
let queued = false;

export function refreshPublishingJobs({ checkZernio = false } = {}) {
  if (pending) {
    if (checkZernio) return pending.then(() => refreshPublishingJobs({ checkZernio }));
    queued = true;
    return pending;
  }
  const previous = state.publishingJobs;
  set({ publishingJobs: { ...previous, status: previous.status === 'idle' ? 'loading' : previous.status, checking: checkZernio } });
  pending = api.publishingJobs(checkZernio).then(({ jobs, warning }) => {
    if (!Array.isArray(jobs)) throw new Error('The publishing history returned an unexpected response.');
    const message = checkZernio
      ? (warning ? 'Some statuses may be out of date.' : '')
      : (previous.status === 'ready' ? previous.message : '');
    set({ publishingJobs: { items: jobs, status: 'ready', message, checking: false } });
  }).catch(error => {
    set({ publishingJobs: { items: previous.items, status: 'error', message: errorMessage(error), checking: false } });
  }).finally(() => {
    pending = undefined;
    if (queued) {
      queued = false;
      void refreshPublishingJobs();
    }
  });
  return pending;
}

export async function startPublishingJobsSync() {
  const refresh = debounce(() => void refreshPublishingJobs(), 150);
  api.onPublishingJobsChanged(refresh);
  subscribe('clips', refresh);
  await refreshPublishingJobs();
  if (state.publishingJobs.items.some(job => job.postId)) await refreshPublishingJobs({ checkZernio: true });
}
