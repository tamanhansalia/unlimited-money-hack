// Publishing details: field limits and validation, per-clip drafts, and the publish call.
// `values` is always { title, description, tags, xPost, firstComment } with string fields (tags is comma separated).

import { state, subscribe } from './store.js';
import { api } from './api.js';
import { refreshLibrary } from './library.js';

export const LIMITS = { title: 100, description: 2200, tags: 500, xPost: 280, firstComment: 180 };

const FIELDS = ['title', 'description', 'tags', 'xPost', 'firstComment'];
const X_PLATFORMS = ['twitter', 'x'];

const text = (values, field) => String(values?.[field] ?? '').trim();

/** Unique, trimmed, non-empty tags. Duplicates are matched ignoring case, keeping the first spelling. */
export function parseTags(value) {
  const seen = new Set();
  const tags = [];
  for (const part of [].concat(value ?? []).join(',').split(',')) {
    const tag = part.trim();
    const key = tag.toLowerCase();
    if (!tag || seen.has(key)) continue;
    seen.add(key);
    tags.push(tag);
  }
  return tags;
}

/** The text posted to X: the dedicated "Post for X" if there is one, else the title and description. */
export function xPostText(values) {
  return text(values, 'xPost') || [text(values, 'title'), text(values, 'description')].filter(Boolean).join('\n\n');
}

function isTouched(touched, field) {
  if (!touched) return false;
  if (touched instanceof Set) return touched.has(field);
  if (Array.isArray(touched)) return touched.includes(field);
  return Boolean(touched[field]);
}

/**
 * Validate the publishing fields.
 * → { errors, warnings, counts, ok, firstInvalid }
 *   errors / warnings: field → message. Errors are only listed for touched fields unless `force`, but `ok`
 *   always reflects real validity. `touched` may be a Set, an array or a { field: true } object.
 *   Pass `platforms` to also check the default X post (title and description) when X is a destination.
 */
export function validateDetails(values, { force = false, touched, platforms = [] } = {}) {
  const title = text(values, 'title');
  const description = text(values, 'description');
  const xPost = text(values, 'xPost');
  const firstComment = text(values, 'firstComment');
  const tags = parseTags(values?.tags);
  const tagsLength = tags.join(',').length + 2 * tags.filter(tag => tag.includes(' ')).length;
  const counts = { title: title.length, description: description.length, tags: tagsLength, xPost: xPost.length, firstComment: firstComment.length };

  const problems = {};
  if (!title) problems.title = 'Add a title before publishing.';
  if (platforms.includes('youtube') && tagsLength > LIMITS.tags) {
    problems.tags = `Tags use ${tagsLength} of YouTube’s ${LIMITS.tags} characters. Remove ${tagsLength - LIMITS.tags} or shorten some.`;
  }
  if (platforms.includes('youtube') && firstComment.length > LIMITS.firstComment) {
    problems.firstComment = `Shorten the first YouTube comment to ${LIMITS.firstComment} characters or fewer.`;
  }
  if (platforms.some(name => X_PLATFORMS.includes(name)) && xPostText(values).length > LIMITS.xPost) {
    problems.xPost = xPost
      ? `Shorten the post for X to ${LIMITS.xPost} characters or fewer.`
      : `Write a post for X of ${LIMITS.xPost} characters or fewer. Your title and description are too long for X.`;
  }

  const warnings = {};
  if (platforms.includes('youtube') && title.length > LIMITS.title) {
    warnings.title = `YouTube keeps only the first ${LIMITS.title} characters of the title.`;
  }
  const caption = [title, description].filter(Boolean).join('\n\n');
  if (platforms.includes('instagram') && caption.length > LIMITS.description) {
    problems.description = `Shorten the title and description to ${LIMITS.description.toLocaleString()} characters total for Instagram.`;
  }

  const errors = {};
  for (const field of FIELDS) {
    if (problems[field] && (force || isTouched(touched, field))) errors[field] = problems[field];
  }
  const firstInvalid = FIELDS.find(field => problems[field]) || null;
  return { errors, warnings, counts, ok: firstInvalid === null, firstInvalid };
}

/* ───────── Drafts ───────── */

const drafts = new Map(); // clip id -> values; in memory only, so a restart starts from the saved metadata

const copyValues = values => Object.fromEntries(FIELDS.map(field => [field, String(values?.[field] ?? '')]));

export function getDraft(clip) {
  const draft = drafts.get(clip.id);
  return draft ? { ...draft } : null;
}
export function setDraft(clip, values) { drafts.set(clip.id, copyValues(values)); }
export function clearDraft(clip) { drafts.delete(clip.id); }
export const hasDraft = clip => drafts.has(clip.id);

// Forget drafts of clips that no longer exist.
subscribe('clips', () => {
  if (!state.clipsLoaded || !state.clips.length || !drafts.size) return;
  const ids = new Set(state.clips.map(clip => clip.id));
  for (const id of [...drafts.keys()]) if (!ids.has(id)) drafts.delete(id);
});

/* ───────── Publish ───────── */

const publishing = new Set();

/**
 * Publish a Ready clip to the given platforms, then refresh the library (the main process moves the clip to
 * Completed on success). Rejects with a readable message; the draft is kept on failure.
 */
export async function publishClip(clip, platforms, values, profile) {
  if (!clip?.id) throw new Error('Choose a clip to publish.');
  if (clip.status !== 'ready') throw new Error('Only clips in Ready can be published. Restore this clip to Ready first.');
  if (!profile?.id || !profile.connectionId) throw new Error('Verify the publishing profile before posting.');
  const targets = [...new Set([].concat(platforms ?? []).map(String))];
  if (!targets.length) throw new Error('Choose at least one destination.');
  const check = validateDetails(values, { force: true, platforms: targets });
  if (!check.ok) throw new Error(check.errors[check.firstInvalid]);
  if (publishing.has(clip.id)) throw new Error('This clip is already being published.');

  publishing.add(clip.id);
  try {
    const result = await api.publishClip(clip.id, targets, {
      title: text(values, 'title'),
      description: text(values, 'description'),
      tags: parseTags(values?.tags).join(', '),
      xPost: text(values, 'xPost'),
      firstComment: text(values, 'firstComment'),
      ...(clip.creator && { creator: clip.creator })
    }, profile.id, profile.connectionId);
    clearDraft(clip);
    const refreshed = await refreshLibrary({ quiet: true });
    return { ...result, refreshed };
  } catch (error) {
    void refreshLibrary({ quiet: true });
    throw error;
  } finally {
    publishing.delete(clip.id);
  }
}
