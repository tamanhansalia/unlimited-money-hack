// "Change this film": wishes in plain words go to the AI director that made the film or Visual Study.
import { h, icon } from '../core/dom.js';
import { button, openDialog } from '../core/components.js';
import { isActiveJob, startFilmChanges } from '../core/jobs.js';
import { state } from '../core/store.js';

const isStudyClip = clip => clip?.explainer?.renderMode === 'study' && Boolean(clip.explainer.projectDir);
export const isFilmClip = clip => clip?.explainer?.renderMode === 'film' || isStudyClip(clip);
export const changingFilm = clip => state.jobs.find(job => job.changes === clip.id && isActiveJob(job));

/** Resolves with the job that makes the changes, or '' when the dialog was closed. */
export function openFilmChanges(clip) {
  if (!isFilmClip(clip) || changingFilm(clip) || document.querySelector('#film-changes-heading')) return Promise.resolve('');
  const notes = h('textarea', { class: 'input', id: 'film-changes-notes', rows: 5, maxLength: 2000,
    placeholder: isStudyClip(clip) ? 'Make the phone bigger. The third step is too fast. Use warmer colours.' : 'Shot 7 is too dark. The guard should look angry. Show the money before the scale.' });
  const cancel = button({ label: 'Cancel', onClick: () => dialog.close() });
  const send = button({ label: isStudyClip(clip) ? 'Change the video' : 'Change the film', icon: 'magic-wand', variant: 'primary', type: 'submit' });
  let job = '';
  const form = h('form', { class: 'dialog__panel', novalidate: true, onsubmit: event => {
    event.preventDefault();
    if (notes.value.trim().length < 4) return notes.focus();
    job = startFilmChanges(clip, notes.value.trim());
    dialog.close();
  } },
    h('div', { class: 'dialog__head' },
      h('span', { class: 'dialog__icon' }, icon('magic-wand')),
      h('div', { class: 'dialog__title' }, h('h2', { id: 'film-changes-heading', text: 'What should change?' }))),
    h('div', { class: 'dialog__body' },
      h('label', { class: 'field__label', htmlFor: notes.id, text: 'Tell the director' }), notes,
      h('p', { class: 'field__msg', text: 'The words and the voice stay the same. The new version replaces this video, and it takes about 10 to 20 minutes.' })),
    h('div', { class: 'dialog__foot' }, cancel, send));
  const dialog = h('dialog', { class: 'dialog', 'aria-labelledby': 'film-changes-heading' }, form);
  return new Promise(resolve => {
    dialog.addEventListener('close', () => { dialog.remove(); resolve(job); }, { once: true });
    document.body.append(dialog);
    openDialog(dialog, notes);
  });
}
