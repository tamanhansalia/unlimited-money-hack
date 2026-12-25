export const DRAFT_KEY = '2pixelhack:explainer-draft:v1';
export const HOOK_LABELS = {
  SPECIFICITY: 'Specificity', ADDRESS: 'Address', STAKES: 'Stakes', CURIOSITY: 'Curiosity', BREVITY: 'Brevity'
};

export function hookBars(score) {
  return Object.entries(HOOK_LABELS).filter(([key]) => Number.isFinite(score?.properties?.[key]))
    .map(([key, label]) => [label, score.properties[key]]);
}

/** A 3D film's script is a list of spoken lines, each with what the viewer sees. Other styles have scenes. */
export const isFilmBoard = board => board?.renderMode === 'film';

/** A Visual Study's script is seven or twelve beats, each with a headline, the spoken line and one change in the picture. */
export const isStudyBoard = board => board?.renderMode === 'study' && !board.study;
/** How long a study can be: its beats, and the most words that keep their pace in that time. */
export const STUDY_LENGTHS = {
  quick: { id: 'quick', label: '30 seconds', hint: 'Seven beats, 25 to 35 seconds', beats: 7, words: 120 },
  short: { id: 'short', label: '1 minute', hint: 'Twelve beats, 52 to 65 seconds, with a second hook halfway', beats: 12, words: 215 }
};
export const studyLength = board => Object.values(STUDY_LENGTHS).find(({ beats }) => beats === board?.scenes?.length);

/** The kind of script a board holds. A look that needs another kind needs its own script. */
export const boardKind = board => isFilmBoard(board) ? 'film' : isStudyBoard(board) ? 'study' : 'scenes';

const FILM_WORDS = { quick: 170, short: 400 };

export function updateTiming(board, format) {
  board.wordCount = board.scenes.reduce((n, scene) => n + (scene.narration?.match(/\S+/g)?.length || 0), 0);
  const wordsPerSecond = isFilmBoard(board) ? 3.2 : isStudyBoard(board) ? 3.3 : format === 'long' ? 2.55 : 2.85;
  board.estimatedDurationSec = +(board.wordCount / wordsPerSecond).toFixed(1);
}

/** What stops the whole script from being filmed, or an empty string. */
export function filmError(board, format) {
  const { length } = board.scenes;
  if (length < 3 || length > 45) return 'A film needs 3 to 45 lines.';
  const most = FILM_WORDS[format] || FILM_WORDS.short;
  const words = board.scenes.reduce((n, scene) => n + (scene.narration?.match(/\S+/g)?.length || 0), 0);
  return words > most ? `The narration has ${words} words. Keep it under ${most}.` : '';
}

/** What stops a study's script from being animated, or an empty string. */
export function studyError(board) {
  const length = studyLength(board);
  if (!length) return `A Visual Study has 7 or 12 beats. This script has ${board.scenes.length}.`;
  const words = board.scenes.reduce((n, scene) => n + (scene.narration?.match(/\S+/g)?.length || 0), 0);
  return words > length.words ? `The narration has ${words} words. Keep it under ${length.words}, so it keeps its pace and stays easy to follow.` : '';
}

/** The sources behind a film's facts, one entry per address. */
export function factSources(facts = []) {
  const found = facts.flatMap(fact => String(fact?.source || '').match(/https?:\/\/[^\s;,)\]]+/g) || []);
  return [...new Set(found)];
}

const newest = (clips, field, limit) => clips.filter(clip => clip.explainer && clip[field])
  .toSorted((a, b) => b.createdAt - a.createdAt).slice(0, limit).map(clip => clip[field]);

/** Titles of the newest shorts, so new topics and titles do not repeat them. */
export const recentTitles = (clips, limit = 30) => newest(clips, 'title', limit);

/** First comments of the newest shorts, so the next one asks something new. */
export const recentComments = (clips, limit = 10) => newest(clips, 'firstComment', limit);

const REMOVED_FEMALE_VOICES = new Set([
  'caramel:female', 'kokoro:blend:liora', 'kokoro:blend:eve', 'kokoro:blend:nova', 'kokoro:af_bella', 'kokoro:hf_alpha'
]);

export function normalizeVoiceId(voiceId) {
  return REMOVED_FEMALE_VOICES.has(voiceId) ? 'kokoro:af_heart' : (voiceId || 'kokoro:af_heart');
}

export function readDraft(storage) {
  try {
    const draft = JSON.parse(storage.getItem(DRAFT_KEY));
    if (!draft?.form || !['topic', 'sourceUrl', 'notes'].every(k => typeof draft.form[k] === 'string')) return null;
    if (draft.storyboard && (!Array.isArray(draft.storyboard.scenes) || !draft.storyboard.scenes.every(
      s => s && typeof s.narration === 'string' && typeof s.headline === 'string'))) return null;
    if (draft.form.voiceId) draft.form.voiceId = normalizeVoiceId(draft.form.voiceId);
    if (draft.storyboard?.voiceId) draft.storyboard.voiceId = normalizeVoiceId(draft.storyboard.voiceId);
    if (isStudyBoard(draft.storyboard)) for (const scene of draft.storyboard.scenes) scene.visualType = 'study';
    return draft;
  } catch { return null; }
}

export function previewAudio(dataUrl) {
  const prefix = 'data:audio/mpeg;base64,';
  if (!dataUrl?.startsWith(prefix)) throw new Error('Expected an MP3 voice sample.');
  const bytes = Uint8Array.from(atob(dataUrl.slice(prefix.length)), c => c.charCodeAt(0));
  if (!bytes.length) throw new Error('The voice sample was empty.');
  return URL.createObjectURL(new Blob([bytes], { type: 'audio/mpeg' }));
}

const hasText = v => !!String(v ?? '').trim();
export function sceneError(scene) {
  if (!hasText(scene.narration)) return 'Add narration.';
  if (scene.visualType === 'film') return scene.narration.length > 400 ? 'Split this line. Keep each one under 400 characters.' : '';
  if (!hasText(scene.headline)) return 'Add a headline.';
  if (scene.narration.length > 500 || scene.headline.length > 66) return 'Limit narration to 500 characters and the headline to 66.';
  const d = scene.data || {};
  const valid = (items, fn) => Array.isArray(items) && items.length >= 2 && items.every(fn);
  switch (scene.visualType) {
    case 'stat_counter': return hasText(d.value) ? '' : 'Enter a value for the counter.';
    case 'bar_chart':
    case 'line_chart': {
      const rows = scene.visualType === 'bar_chart' ? d.bars : d.points;
      return valid(rows, r => hasText(r.label) && hasText(r.value) && Number.isFinite(Number(r.value)))
        ? '' : 'Enter at least two labeled numbers. Use the unit field for symbols.';
    }
    case 'process_flow': return valid(d.steps, item => hasText(item.title)) ? '' : 'Name at least two steps.';
    case 'timeline_steps': return valid(d.events, item => hasText(item.date) && hasText(item.title)) ? '' : 'Enter at least two dates and events.';
    case 'comparison_split': return [d.left, d.right].every(v => hasText(v?.title) && v.points?.some(hasText))
      ? '' : 'Give both sides a title and a point.';
    case 'code_terminal': return d.lines?.some(hasText) ? '' : 'Enter at least one line of code.';
    case 'quote_callout': return hasText(d.quote) ? '' : 'Enter the quotation.';
    default: return '';
  }
}

export function newScene() {
  return { visualType: 'hook_hero', headline: '', visualCue: '', narration: '', data: {} };
}

export function newBeat() {
  return { visualType: 'study', headline: '', subtext: '', narration: '', visualCue: '', data: {} };
}

export function newLine() {
  return { visualType: 'film', headline: '', narration: '', show: '', data: {} };
}

export function switchVisual(scene, next) {
  scene.variants ||= {};
  scene.variants[scene.visualType] = scene.data || {};
  scene.visualType = next;
  scene.data = scene.variants[next] || {};
  delete scene.variants[next];
}

// Do not send inactive editor state or stale packaging with a render.
export function renderBoard(board) {
  if (!board) return undefined;
  if (isFilmBoard(board)) {
    const { topic, renderMode, workingTitle, facts, directorNotes, researchDossier } = board;
    return { topic, renderMode, workingTitle, facts, directorNotes, researchDossier, userEdited: true,
      scenes: board.scenes.map(({ variants, ...scene }) => scene) };
  }
  if (board.renderMode === 'study' || board.style === 'visual-study') {
    const { topic, workingTitle, studyLook, studyKicker, studyObject, studyQuestion, studyAnswer, studyWho, studyStake, studySecret, studyMusic, studyMusicEnd, listener, facts, researchDossier } = board;
    return { topic, renderMode: 'study', style: 'visual-study', workingTitle, studyLook, studyKicker, studyObject, studyQuestion, studyAnswer, studyWho, studyStake, studySecret, studyMusic, studyMusicEnd, listener, facts, researchDossier, userEdited: true,
      scenes: board.scenes.map(({ variants, ...scene }) => scene) };
  }
  return { topic: board.topic, study: board.study, userEdited: true,
    scenes: board.scenes.map(({ variants, ...scene }) => scene) };
}
