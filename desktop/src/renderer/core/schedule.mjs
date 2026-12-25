export const MIN_SCHEDULE_LEAD_MS = 5 * 60_000;
export const CONFLICT_WINDOW_MS = 30 * 60_000;

const RESCHEDULABLE = new Set(['scheduled', 'draft', 'cancelled', 'failed']);
const CANCELLABLE = new Set(['scheduled', 'draft']);
const RETRYABLE = new Set(['failed', 'waiting']);
const pad2 = n => String(n).padStart(2, '0');

export const canRescheduleJob = job => {
  if (!job?.postId || !RESCHEDULABLE.has(job.status)) return false;
  if (job.service === 'direct-browser') return false;
  if (job.service === 'direct-api' && job.platform !== 'youtube') return false;
  return true;
};
export const canCancelJob = job => {
  if (!job?.postId || !CANCELLABLE.has(job.status)) return false;
  if (job.service === 'direct-browser' && job.platform !== 'youtube') return false;
  return true;
};
export const canRetryJob = (job, clip) => {
  if (!job || !RETRYABLE.has(job.status)) return false;
  if (!job.clipId || !job.platform || !job.accountId) return false;
  if (job.postId) return false;
  if (clip !== undefined && !clip) return false;
  return true;
};

export function localTimeZone() {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
}

export function postingTime(iso, { weekday = false } = {}) {
  const time = new Date(iso);
  if (!iso || !Number.isFinite(time.getTime())) return '';
  return time.toLocaleString(undefined, {
    ...(weekday && { weekday: 'short' }),
    day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZoneName: 'short'
  });
}

export function toLocalDateTimeParts(isoOrMs, timeZone = localTimeZone()) {
  const ms = typeof isoOrMs === 'number' ? isoOrMs : Date.parse(isoOrMs);
  if (!Number.isFinite(ms)) return { date: '', time: '' };
  if (typeof Temporal !== 'undefined') {
    const zdt = Temporal.Instant.fromEpochMilliseconds(Math.trunc(ms)).toZonedDateTimeISO(timeZone);
    return {
      date: `${String(zdt.year).padStart(4, '0')}-${pad2(zdt.month)}-${pad2(zdt.day)}`,
      time: `${pad2(zdt.hour)}:${pad2(zdt.minute)}`
    };
  }
  const d = new Date(ms);
  return {
    date: `${String(d.getFullYear()).padStart(4, '0')}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`,
    time: `${pad2(d.getHours())}:${pad2(d.getMinutes())}`
  };
}

export function defaultRescheduleMs(currentScheduleIso, nowMs = Date.now()) {
  const parsed = currentScheduleIso ? Date.parse(currentScheduleIso) : NaN;
  if (Number.isFinite(parsed) && parsed > nowMs + MIN_SCHEDULE_LEAD_MS) return parsed;
  const quarter = 15 * 60_000;
  return Math.ceil((nowMs + 30 * 60_000) / quarter) * quarter;
}

/**
 * Resolve a local YYYY-MM-DD + HH:MM wall-clock input in an IANA time zone into an exact UTC ISO instant.
 * Uses Temporal.ZonedDateTime when available to detect DST skipped/repeated-hour transitions cleanly.
 */
export function resolveLocalSchedule(dateStr, timeStr, timeZone = localTimeZone()) {
  if (typeof dateStr !== 'string' || typeof timeStr !== 'string') return null;
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  const timeMatch = /^(\d{2}):(\d{2})(?::\d{2})?$/.exec(timeStr.trim());
  if (!dateMatch || !timeMatch) return null;
  const [year, month, day] = dateMatch.slice(1).map(Number);
  const [hour, minute] = timeMatch.slice(1).map(Number);
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) return null;

  if (typeof Temporal !== 'undefined') {
    const wall = `${dateMatch[1]}-${dateMatch[2]}-${dateMatch[3]}T${timeMatch[1]}:${timeMatch[2]}[${timeZone}]`;
    let dstConflict = false;
    let zdt;
    try {
      zdt = Temporal.ZonedDateTime.from(wall, { disambiguation: 'reject' });
    } catch (error) {
      if (!(error instanceof RangeError)) return null;
      dstConflict = true;
      try { zdt = Temporal.ZonedDateTime.from(wall, { disambiguation: 'compatible' }); }
      catch { return null; }
    }
    const instant = zdt.toInstant();
    const ms = instant.epochMilliseconds;
    const resolved = zdt.toLocaleString(undefined, { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
    return {
      ms,
      iso: instant.toString().replace(/\.\d{3,}Z$/, 'Z'),
      dstConflict,
      dstNote: dstConflict ? `Clock change in ${timeZone}: this time resolves to ${resolved}.` : ''
    };
  }

  const local = new Date(year, month - 1, day, hour, minute, 0, 0);
  if (!Number.isFinite(local.getTime())) return null;
  const dstConflict = local.getFullYear() !== year || local.getMonth() !== month - 1 ||
    local.getDate() !== day || local.getHours() !== hour || local.getMinutes() !== minute;
  const ms = local.getTime();
  const resolved = local.toLocaleString(undefined, { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
  return {
    ms,
    iso: local.toISOString().replace(/\.\d{3}Z$/, 'Z'),
    dstConflict,
    dstNote: dstConflict ? `Clock change in ${timeZone}: this time resolves to ${resolved}.` : ''
  };
}

export function findScheduleConflicts(jobs, targetPost, targetMs, windowMs = CONFLICT_WINDOW_MS) {
  if (!Array.isArray(jobs) || !targetPost || !Number.isFinite(targetMs)) return [];
  return jobs
    .filter(job => job.id !== targetPost.id && job.status === 'scheduled' &&
      job.platform === targetPost.platform && job.accountId === targetPost.accountId &&
      Number.isFinite(Date.parse(job.scheduleDate)) && Math.abs(Date.parse(job.scheduleDate) - targetMs) <= windowMs)
    .sort((a, b) => Math.abs(Date.parse(a.scheduleDate) - targetMs) - Math.abs(Date.parse(b.scheduleDate) - targetMs));
}
