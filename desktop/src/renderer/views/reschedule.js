import { h, icon, setText, shake } from '../core/dom.js';
import { button, chip, iconButton, openDialog, setBusy } from '../core/components.js';
import { errorMessage } from '../core/api.js';
import { platformInfo } from '../core/account.js';
import { state } from '../core/store.js';
import { toast } from '../core/toast.js';
import {
  MIN_SCHEDULE_LEAD_MS,
  canCancelJob,
  canRescheduleJob,
  cancelPublishingJob,
  defaultRescheduleMs,
  findScheduleConflicts,
  localTimeZone,
  postingTime,
  publishingStatus,
  reschedulePublishingJob,
  resolveLocalSchedule,
  toLocalDateTimeParts
} from '../core/publishing-jobs.js';

const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;

function setErrorLink(input, errorId, shown) {
  const ids = (input.getAttribute('aria-describedby') || '').split(/\s+/).filter(id => id && id !== errorId);
  if (shown) ids.push(errorId);
  if (ids.length) input.setAttribute('aria-describedby', ids.join(' '));
  else input.removeAttribute('aria-describedby');
}

function attachLightDismissFallback(dialog, isBusy) {
  if ('closedBy' in HTMLDialogElement.prototype) return;
  const outside = event => {
    const rect = dialog.getBoundingClientRect();
    return event.clientX < rect.left || event.clientX > rect.right ||
      event.clientY < rect.top || event.clientY > rect.bottom;
  };
  let pressedOutside = false;
  dialog.addEventListener('pointerdown', event => { pressedOutside = outside(event); });
  dialog.addEventListener('pointerup', event => {
    if (!isBusy() && pressedOutside && outside(event)) dialog.close();
    pressedOutside = false;
  });
}

export function openRescheduleDialog(post) {
  if (!canRescheduleJob(post) || document.querySelector('#reschedule-heading')) return Promise.resolve(null);

  const platform = platformInfo(post.platform);
  const timeZone = localTimeZone();
  const isAlreadyScheduled = post.status === 'scheduled';
  const cancellable = canCancelJob(post);
  const currentTime = postingTime(post.scheduleDate, { weekday: true });
  const currentMinute = Number.isFinite(Date.parse(post.scheduleDate))
    ? Math.floor(Date.parse(post.scheduleDate) / 60_000)
    : null;
  const initialMs = defaultRescheduleMs(post.scheduleDate);
  const initialParts = toLocalDateTimeParts(initialMs, timeZone);

  const heading = h('h1', { id: 'reschedule-heading', text: isAlreadyScheduled ? 'Manage scheduled post' : 'Schedule post' });
  const subtitle = h('p', { text: post.destination ? `${platform.name} · ${post.destination}` : platform.name });
  const closeBtn = iconButton({ icon: 'x', label: 'Close', cls: 'reschedule__close', onClick: () => { if (!busy) dialog.close(); } });

  const status = publishingStatus(post);
  const currentSummary = h('div', { class: 'reschedule__summary' },
    h('div', { class: 'reschedule__summary-top' },
      h('span', { class: 'reschedule__clip-title truncate', text: post.title || 'Untitled clip', title: post.title || '' }),
      chip(status.label, { kind: status.tone, live: status.live, dot: true, small: true })),
    currentTime && h('p', { class: 'reschedule__current num', text: `Currently scheduled for ${currentTime}` }));

  const providerName = post.service === 'direct-api' ? platform.name
    : post.service === 'direct-browser' ? `${platform.name} Studio` : 'Zernio';
  const scheduleRadio = h('input', { type: 'radio', name: 'mode', id: 'reschedule-mode-time', value: 'schedule', checked: true });
  const nowRadio = h('input', { type: 'radio', name: 'mode', id: 'reschedule-mode-now', value: 'now' });
  const cancelRadio = cancellable
    ? h('input', { type: 'radio', name: 'mode', id: 'reschedule-mode-cancel', value: 'cancel' })
    : null;
  const modeGroup = h('fieldset', { class: 'reschedule__modes' + (cancellable ? ' reschedule__modes--3' : '') },
    h('legend', { class: 'sr-only', text: 'Action for this post' }),
    h('label', { class: 'reschedule__mode', for: 'reschedule-mode-time' },
      scheduleRadio,
      icon('calendar-dots'),
      h('span', { class: 'reschedule__mode-text' },
        h('strong', { text: 'Pick a new time' }),
        h('span', { text: 'Update the scheduled posting slot' }))),
    h('label', { class: 'reschedule__mode', for: 'reschedule-mode-now' },
      nowRadio,
      icon('paper-plane-tilt'),
      h('span', { class: 'reschedule__mode-text' },
        h('strong', { text: 'Publish now' }),
        h('span', { text: `Send to ${platform.name} immediately` }))),
    cancelRadio && h('label', { class: 'reschedule__mode reschedule__mode--danger', for: 'reschedule-mode-cancel' },
      cancelRadio,
      icon('trash'),
      h('span', { class: 'reschedule__mode-text' },
        h('strong', { text: 'Cancel post' }),
        h('span', { text: `Delete from ${providerName} and free slot` }))));

  const dateInput = h('input', {
    class: 'input reschedule__input', id: 'reschedule-date', name: 'date', type: 'date',
    value: initialParts.date, required: true, 'aria-invalid': 'false', 'aria-describedby': 'reschedule-hint'
  });
  const timeInput = h('input', {
    class: 'input reschedule__input', id: 'reschedule-time', name: 'time', type: 'time', step: 60,
    value: initialParts.time, required: true, 'aria-invalid': 'false', 'aria-describedby': 'reschedule-hint'
  });

  const hint = h('p', {
    class: 'reschedule__hint', id: 'reschedule-hint',
    text: `Uses your local time zone (${timeZone}). Must be at least 5 minutes from now.`
  });
  const validationText = h('span');
  const validationError = h('p', { class: 'reschedule__field-error', id: 'reschedule-error', hidden: true },
    icon('warning-circle'), validationText);

  const previewText = h('span', { class: 'num' });
  const preview = h('p', { class: 'reschedule__preview', role: 'status', 'aria-live': 'polite' },
    icon('clock'), previewText);

  const conflictText = h('span');
  const conflict = h('div', { class: 'callout callout--warn reschedule__notice', role: 'status', hidden: true },
    icon('warning'), h('div', { class: 'callout__body' }, conflictText));

  const shifts = h('div', { class: 'reschedule__shifts', role: 'group', 'aria-label': 'Quick time adjustments' },
    button({ label: '+1 hour', size: 'sm', onClick: () => shiftBy(HOUR_MS) }),
    button({ label: '+3 hours', size: 'sm', onClick: () => shiftBy(3 * HOUR_MS) }),
    button({ label: '+1 day', size: 'sm', onClick: () => shiftBy(DAY_MS) }));

  const fields = h('div', { class: 'reschedule__fields' },
    hint,
    h('div', { class: 'reschedule__grid' },
      h('div', { class: 'field' },
        h('label', { class: 'field__label', for: 'reschedule-date', text: 'Date' }),
        dateInput),
      h('div', { class: 'field' },
        h('label', { class: 'field__label', for: 'reschedule-time', text: 'Time' }),
        timeInput)),
    validationError,
    shifts,
    preview,
    conflict);

  const nowNote = h('div', { class: 'callout callout--info reschedule__notice', hidden: true },
    icon('paper-plane-tilt'),
    h('div', { class: 'callout__body' },
      h('strong', { text: `Publish to ${platform.name} right away` }),
      h('span', { text: `Publishes immediately through ${providerName} instead of waiting for the scheduled slot.` })));

  const cancelNote = h('div', { class: 'callout callout--bad reschedule__notice', id: 'reschedule-cancel-note', hidden: true },
    icon('trash'),
    h('div', { class: 'callout__body' },
      h('strong', { text: `Cancel this scheduled ${platform.name} post` }),
      h('span', { text: `Deletes the pending post from ${providerName}, frees its Autopilot posting slot, and keeps the clip in your Library.` })));

  const apiErrorText = h('span');
  const apiError = h('div', { class: 'callout callout--bad reschedule__notice', role: 'alert', hidden: true },
    icon('warning-circle'),
    h('div', { class: 'callout__body' }, h('strong', { text: 'Could not update schedule' }), apiErrorText));

  const cancel = button({ label: 'Close', onClick: () => { if (!busy) dialog.close(); } });
  const submit = button({
    label: isAlreadyScheduled ? 'Save schedule' : 'Schedule post',
    icon: 'calendar-check',
    variant: 'primary',
    type: 'submit'
  });
  const submitLabel = submit.querySelector('.btn__label');

  const form = h('form', { class: 'reschedule__form', novalidate: true, 'aria-labelledby': 'reschedule-heading' },
    h('div', { class: 'dialog__body' }, currentSummary, modeGroup, fields, nowNote, cancelNote, apiError),
    h('div', { class: 'dialog__foot' }, cancel, submit));

  const dialog = h('dialog', {
    class: 'dialog reschedule-dialog', closedby: 'any', 'aria-labelledby': 'reschedule-heading'
  }, h('div', { class: 'dialog__panel reschedule__panel' },
    h('div', { class: 'dialog__head' },
      h('span', { class: 'dialog__icon' }, icon('calendar-dots')),
      h('div', { class: 'dialog__title' }, heading, subtitle),
      closeBtn),
    form));

  let busy = false;
  let touched = false;
  let updated = null;
  const isNowMode = () => nowRadio.checked;
  const isCancelMode = () => Boolean(cancelRadio?.checked);

  function setFieldError(message, focusTarget = null) {
    const shown = Boolean(message);
    validationError.hidden = !shown;
    setText(validationText, message || '');
    for (const input of [dateInput, timeInput]) {
      input.setAttribute('aria-invalid', shown ? 'true' : 'false');
      setErrorLink(input, 'reschedule-error', shown);
    }
    if (focusTarget) {
      focusTarget.focus();
      shake(focusTarget.closest('.field') || fields);
    }
  }

  function evaluate({ strict = false } = {}) {
    if (isCancelMode()) return { ok: true, cancelPost: true };
    if (isNowMode()) return { ok: true, publishNow: true };
    if (!dateInput.value) {
      return { ok: false, message: 'Choose a date for this post.', target: dateInput };
    }
    if (!timeInput.value) {
      return { ok: false, message: 'Choose a time for this post.', target: timeInput };
    }
    const resolved = resolveLocalSchedule(dateInput.value, timeInput.value, timeZone);
    if (!resolved) {
      return { ok: false, message: 'Enter a valid date and time.', target: dateInput };
    }
    if (resolved.ms <= Date.now() + MIN_SCHEDULE_LEAD_MS) {
      return { ok: false, message: 'Choose a posting time at least 5 minutes from now.', target: timeInput };
    }
    if (strict && isAlreadyScheduled && currentMinute !== null && Math.floor(resolved.ms / 60_000) === currentMinute) {
      return { ok: false, message: 'Choose a different date or time, or select Publish now.', target: timeInput };
    }
    return { ok: true, publishNow: false, cancelPost: false, ...resolved };
  }

  function paintPreview({ showError = false } = {}) {
    const nowMode = isNowMode();
    const cancelMode = isCancelMode();
    const nonSchedule = nowMode || cancelMode;
    fields.hidden = nonSchedule;
    nowNote.hidden = !nowMode;
    cancelNote.hidden = !cancelMode;
    dateInput.disabled = busy || nonSchedule;
    timeInput.disabled = busy || nonSchedule;
    submit.classList.toggle('btn--danger', cancelMode);
    submit.classList.toggle('btn--primary', !cancelMode);
    if (cancelMode) submit.setAttribute('aria-describedby', cancelNote.id);
    else submit.removeAttribute('aria-describedby');
    if (!busy) {
      setText(submitLabel, cancelMode ? 'Cancel scheduled post' : nowMode ? 'Publish now' : (isAlreadyScheduled ? 'Save schedule' : 'Schedule post'));
    }
    if (nonSchedule) {
      setFieldError('');
      conflict.hidden = true;
      return;
    }

    const check = evaluate({ strict: false });
    if (check.ok) {
      setFieldError('');
      const formatted = postingTime(check.iso, { weekday: true });
      preview.hidden = false;
      setText(previewText, `Will post on ${formatted}`);

      const notices = [];
      if (check.dstNote) notices.push(check.dstNote);
      const clashes = findScheduleConflicts(state.publishingJobs.items, post, check.ms);
      if (clashes.length) {
        const first = clashes[0];
        const when = postingTime(first.scheduleDate);
        const extra = clashes.length > 1 ? ` (+${clashes.length - 1} more)` : '';
        notices.push(`Another ${platform.name} post (“${first.title}”) is scheduled for ${when}${extra}.`);
      }
      conflict.hidden = !notices.length;
      setText(conflictText, notices.join(' '));
    } else {
      preview.hidden = true;
      conflict.hidden = true;
      if (showError || touched) setFieldError(check.message);
    }
  }

  function shiftBy(deltaMs) {
    if (busy) return;
    const current = resolveLocalSchedule(dateInput.value, timeInput.value, timeZone);
    const minFuture = Date.now() + MIN_SCHEDULE_LEAD_MS + 60_000;
    const base = current && current.ms > Date.now() ? current.ms : Date.now();
    const nextMs = Math.max(base + deltaMs, minFuture);
    const parts = toLocalDateTimeParts(nextMs, timeZone);
    dateInput.value = parts.date;
    timeInput.value = parts.time;
    apiError.hidden = true;
    paintPreview({ showError: false });
  }

  for (const radio of [scheduleRadio, nowRadio, cancelRadio].filter(Boolean)) {
    radio.addEventListener('change', () => {
      apiError.hidden = true;
      paintPreview({ showError: false });
    });
  }
  for (const input of [dateInput, timeInput]) {
    input.addEventListener('input', () => {
      apiError.hidden = true;
      if (touched) {
        const check = evaluate({ strict: false });
        if (check.ok) setFieldError('');
      }
      paintPreview({ showError: false });
    });
    input.addEventListener('blur', () => {
      touched = true;
      paintPreview({ showError: true });
    });
  }

  dialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
  attachLightDismissFallback(dialog, () => busy);

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (busy) return;
    apiError.hidden = true;
    touched = true;
    const check = evaluate({ strict: true });
    if (!check.ok) {
      setFieldError(check.message, check.target);
      return;
    }

    busy = true;
    dialog.setAttribute('closedby', 'none');
    cancel.disabled = true;
    closeBtn.disabled = true;
    scheduleRadio.disabled = true;
    nowRadio.disabled = true;
    if (cancelRadio) cancelRadio.disabled = true;
    dateInput.disabled = true;
    timeInput.disabled = true;
    for (const btn of shifts.querySelectorAll('button')) btn.disabled = true;
    setBusy(submit, true, check.cancelPost ? 'Cancelling…' : check.publishNow ? 'Publishing…' : 'Saving schedule…');

    try {
      const result = check.cancelPost
        ? await cancelPublishingJob({
            clipId: post.clipId,
            platform: post.platform,
            accountId: post.accountId,
            postId: post.postId
          })
        : await reschedulePublishingJob({
            clipId: post.clipId,
            platform: post.platform,
            accountId: post.accountId,
            postId: post.postId,
            scheduleDate: check.publishNow ? null : check.iso,
            publishNow: check.publishNow
          });
      updated = result;
      if (check.cancelPost) {
        toast(`Cancelled scheduled ${platform.name} post.`, { kind: 'success' });
      } else if (check.publishNow) {
        toast(result.status === 'published'
          ? `Published to ${platform.name}.`
          : `Submitted to ${platform.name} to publish now.`);
      } else {
        const when = postingTime(result.scheduleDate, { weekday: true });
        toast(`Rescheduled for ${when}.`, { kind: 'success' });
      }
      dialog.close('saved');
    } catch (error) {
      setText(apiErrorText, errorMessage(error));
      apiError.hidden = false;
    } finally {
      busy = false;
      dialog.setAttribute('closedby', 'any');
      cancel.disabled = false;
      closeBtn.disabled = false;
      scheduleRadio.disabled = false;
      nowRadio.disabled = false;
      if (cancelRadio) cancelRadio.disabled = false;
      for (const btn of shifts.querySelectorAll('button')) btn.disabled = false;
      setBusy(submit, false);
      paintPreview({ showError: false });
      if (dialog.open) submit.focus();
    }
  });

  paintPreview({ showError: false });

  return new Promise(resolve => {
    dialog.addEventListener('close', () => {
      dialog.returnValue = '';
      dialog.remove();
      resolve(updated);
    }, { once: true });
    document.body.append(dialog);
    openDialog(dialog, dateInput);
  });
}
