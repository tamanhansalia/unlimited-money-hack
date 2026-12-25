// Explainer Studio: topic, script and voice, look, create.
// 3D Film is the main mode: an AI director builds one film per topic, so its script is a list of spoken lines
// with what the viewer sees. The other styles turn scenes with headlines and charts into motion graphics.

import { h, icon, setText, stagger } from '../core/dom.js';
import { attachPoster } from '../core/thumbs.js';
import { refreshLibrary } from '../core/library.js';
import { DRAFT_KEY, STUDY_LENGTHS, boardKind, factSources, filmError, hookBars, isFilmBoard, isStudyBoard, newBeat, newLine, newScene, normalizeVoiceId, previewAudio, readDraft, recentTitles, renderBoard, sceneError, studyError, studyLength, switchVisual, updateTiming } from '../core/explainer-draft.mjs';
import { sceneDataFields } from './explainer-fields.js';
import { state, set, subscribe } from '../core/store.js';
import { api, errorMessage } from '../core/api.js';
import { toast } from '../core/toast.js';
import { button, chip, iconButton, setBusy, spinner } from '../core/components.js';
import { startExplainerJob } from '../core/jobs.js';
import { hrefFor, navigate } from '../core/router.js';
import { createCliFields } from './cli-fields.js';
import { readGenerationSettings } from '../core/generation-settings.js';
import filmStills from '../assets/film-3d.jpg';
import studyStills from '../assets/visual-study.jpg';

const CATEGORY_ICONS = {
  tech: 'code',
  ai: 'cpu',
  finance: 'chart-line-up',
  explainer: 'lightbulb'
};

const VISUAL_TYPE_LABELS = {
  hook_hero: 'Hook Hero',
  stat_counter: 'Stat Counter',
  bar_chart: 'Bar Chart',
  line_chart: 'Line Chart',
  comparison_split: 'A vs B Split',
  process_flow: 'Process Flow',
  code_terminal: 'Code / Terminal',
  timeline_steps: 'Timeline',
  quote_callout: 'Quote Callout',
  takeaway_close: 'Takeaway Close'
};

const FALLBACK_PRESETS = {
  film: { id: 'film-3d', label: '3D Film', reference: 'Zack D. Films · Afterhour', hint: 'Realistic people and places. An AI director builds every shot, looks at the pictures and fixes the weak ones.', time: 'Expect about an hour.', bg: '#0A1B33', surface: '#12294D', accent: '#2F8CFF', secondary: '#7CC4FF', tertiary: '#FFC94A', text: '#FFFFFF', mode: 'dark' },
  categories: [
    { id: 'ai', label: 'AI & Agents', hint: 'LLMs, agents, workflows', defaultStyle: 'stick-figure', niche: 'AI and machine learning explainers' },
    { id: 'tech', label: 'Tech & Software', hint: 'Systems, code, developer tools', defaultStyle: 'fireship-tech', niche: 'Tech and software engineering explainers' },
    { id: 'finance', label: 'Finance & Markets', hint: 'Markets, investing, compounding', defaultStyle: 'vox-collage', niche: 'Finance, investing and economics explainers' },
    { id: 'explainer', label: 'General Explainer', hint: 'Science, business, how things work', defaultStyle: 'stick-figure', niche: 'Visual educational explainers' }
  ],
  formats: {
    short: { id: 'short', label: 'Short · 9:16 (1–2 min)', hint: '1080×1920 · 60–115s · 8–12 cinematic story beats', width: 1080, height: 1920, targetSeconds: 78 },
    quick: { id: 'quick', label: 'Quick · 9:16', hint: '1080×1920 · 18–32s · 4–7 scenes', width: 1080, height: 1920, targetSeconds: 24 },
    long: { id: 'long', label: 'YouTube · 16:9', hint: '1920×1080 · 2–3 min + Chapters', width: 1920, height: 1080, targetSeconds: 130 }
  },
  styles: [
    { id: 'visual-study', label: 'Visual Study', reference: 'Like “Night Sight” and “12 Pixels”', hint: 'A gripping story in 30 seconds or a minute: something at stake from the first line, the answer at the very end. The AI director checks its own pictures.', bg: '#0B1130', surface: '#16204A', accent: '#86EBFF', secondary: '#FFAF5A', tertiary: '#1559EE', text: '#FFFFFF', mode: 'dark' },
    { id: 'editorial-reel', label: 'Editorial Story Reel', reference: 'Viral Finance / Tech Reels', hint: 'Warm beige giant animated pie charts, zoomed news clippings with orange highlighter & dark-studio 3D objects', bg: '#E4DFD3', surface: '#FFFFFF', accent: '#F06A00', secondary: '#1D2430', tertiary: '#2563EB', text: '#17191E', mode: 'light' },
    { id: 'zach-3d', label: '3D What-If (Zack D. / Afterhour)', reference: 'Zack D. Films · Three.js 3D', hint: 'Fast 3D objects, bold type and diagrams for vertical shorts. Use Director for custom mechanisms.', bg: '#2B78D6', surface: '#141C2E', accent: '#EF4444', secondary: '#38BDF8', tertiary: '#FBBF24', text: '#FFFFFF', mode: 'dark' },
    { id: 'stick-figure', label: 'Stick-Figure Explainer', reference: 'Casually Explained · Viral Stickman', hint: 'Full-body animated cartoon stickman, articulated IK arms, hand-drawn props & bold captions', bg: '#F7F3E9', surface: '#FFFFFF', accent: '#E0392F', secondary: '#2F63C9', tertiary: '#F2B52A', text: '#18181B', mode: 'light' },
    { id: 'cinematic-board', label: 'Cinematic Evidence Wall', reference: 'MagnatesMedia · Fern · cinematic-skill', hint: 'Dark cork documentary wall, radial spotlight, yellow cold-open tape, red string & pen circles', bg: '#1B1612', surface: '#EAE3D2', accent: '#E5C21B', secondary: '#C8232C', tertiary: '#47A8BD', text: '#F5EFE4', mode: 'dark' },
    { id: 'vox-collage', label: 'Vox / Johnny Harris', reference: 'Vox · Johnny Harris Documentary', hint: 'Warm cream archival paper desk, torn cut-outs, yellow marker highlighter & red yarn', bg: '#F1E6D0', surface: '#FBF7EE', accent: '#B8312A', secondary: '#F2C230', tertiary: '#1D4ED8', text: '#14213D', mode: 'light' },
    { id: 'kurzgesagt', label: 'Kurzgesagt Vector', reference: 'Kurzgesagt – In a Nutshell', hint: 'Deep twilight cosmic worlds, glowing flat-vector planets, elastic scaling & clean pill tags', bg: '#0B1026', surface: '#161F42', accent: '#38BDF8', secondary: '#F472B6', tertiary: '#FBBF24', text: '#F8FAFC', mode: 'dark' },
    { id: 'dan-koe', label: 'Dan Koe Line-Art', reference: 'Dan Koe · Editorial Minimalist Reels', hint: 'Stark obsidian & ivory canvas where a dot grows into branching hairline geometric trees', bg: '#09090B', surface: '#141418', accent: '#F5F3EE', secondary: '#E11D48', tertiary: '#38BDF8', text: '#F5F3EE', mode: 'dark' },
    { id: 'fireship-tech', label: 'Fireship Kinetic Tech', reference: 'Fireship · Linear · Apple Launch', hint: 'Dark carbon kinetic typography slams, syntax code diffs, glowing neon curves & motion blur', bg: '#05080F', surface: '#0E1729', accent: '#38BDF8', secondary: '#10B981', tertiary: '#A78BFA', text: '#F8FAFC', mode: 'dark' },
    { id: '3d-breakdown', label: '3D Isometric Breakdown', reference: 'Zack D. Films · Hardware Teardown', hint: 'True CSS 3D isometric stacked layers separating in Z-depth with animated numbered leader pins', bg: '#080B14', surface: '#141D33', accent: '#A78BFA', secondary: '#38BDF8', tertiary: '#F59E0B', text: '#F8FAFC', mode: 'dark' }
  ],
  renderModes: [
    { id: 'study', label: 'Visual Study', hint: 'A gripping story in 30 seconds or a minute: something at stake from the first line, the answer at the very end. The AI director checks its own pictures.' },
    { id: 'fast', label: 'Style Engine (Fast)', hint: 'Full-bleed motion engine + Whisper word sync (~40s render, zero broken frames)' },
    { id: 'director', label: 'AI Motion Director', hint: 'Your AI CLI codes custom topic-specific HyperFrames scenes + auto-verifies via check' }
  ],
  presenters: [
    { id: 'explainer-guy', label: 'Full-Stage Character' },
    { id: 'none', label: 'Pure Visuals' }
  ],
  soundDesigns: [
    { id: 'studio', label: 'Studio Mix (SFX + Ambient Bed)' },
    { id: 'sfx-only', label: 'Transition SFX Only' },
    { id: 'voice-only', label: 'Voiceover Only' }
  ],
  voices: [
    { id: 'kokoro:af_heart', label: 'Heart · Warm Editorial Female (Local Neural)', language: 'en' },
    { id: 'caramel:male', label: 'Caramel · Natural Storyteller Male (Studio)', language: 'en' },
    { id: 'voicestudio:default', label: 'VoiceStudio · Active / Cloned Voice (Auto)', language: 'en' },
    { id: 'kokoro:am_michael', label: 'Michael · Studio Narrator (Local Neural)', language: 'en' },
    { id: 'kokoro:am_fenrir', label: 'Fenrir · Deep Documentary (Local Neural)', language: 'en' },
    { id: 'kokoro:am_adam', label: 'Adam · Viral Shorts Host (Local Neural)', language: 'en' },
    { id: 'kokoro:bm_george', label: 'George · British Editorial (Local Neural)', language: 'en' },
    { id: 'kokoro:hm_omega', label: 'Omega · Hindi / Hinglish Male (Local Neural)', language: 'hi' },
    { id: 'en-in-prabhat', label: 'Prabhat · Indian English Male (Edge)', language: 'en' },
    { id: 'hi-in-madhur', label: 'Madhur · Hindi / Hinglish Male (Edge)', language: 'hi' }
  ],
  captions: [
    { id: 'kinetic', label: 'Kinetic word highlighting' },
    { id: 'clean', label: 'Editorial Clean' },
    { id: 'off', label: 'Off' }
  ],
  qualities: [
    { id: 'draft', label: 'Draft (Fast preview)' },
    { id: 'looks', label: 'Standard (Balanced)' },
    { id: 'delivery', label: 'Delivery (Publish HQ)' }
  ],
  visualTypes: Object.keys(VISUAL_TYPE_LABELS)
};

const STEPS = [
  { id: 1, title: 'Topic', sub: 'Your idea or a proven one' },
  { id: 2, title: 'Script & voice', sub: 'Read, edit and listen' },
  { id: 3, title: 'Look', sub: 'Style, captions and quality' },
  { id: 4, title: 'Create', sub: 'Check and make the video' }
];

// What the quality setting means for a film or study: how often a second pair of eyes sends it back.
const FILM_QUALITY = { draft: 'Draft · no review', looks: 'Standard · reviewed once', delivery: 'Best · reviewed twice' };

const minutesText = ms => {
  const seconds = Math.floor(ms / 1000);
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
};

function hookBandTone(band) {
  if (band === 'STRONG') return 'ok';
  if (band === 'WORKABLE') return 'warn';
  return 'bad';
}

function styleVisualPreview(st) {
  // Pure CSSOM miniature thumbnail representing each real YouTube visual style (zero CSP string styles!)
  const frameStyle = { background: st.bg, color: st.text, borderColor: st.accent };
  if (st.id === FALLBACK_PRESETS.film.id) {
    return h('div', { class: 'exp-sty-thumb exp-sty-thumb--film', style: frameStyle },
      h('img', { src: filmStills, alt: '' }));
  }
  if (st.id === 'visual-study') {
    return h('div', { class: 'exp-sty-thumb exp-sty-thumb--film', style: frameStyle },
      h('img', { src: studyStills, alt: '' }));
  }
  if (st.id === 'editorial-reel') {
    return h('div', { class: 'exp-sty-thumb exp-sty-thumb--er', style: frameStyle },
      h('span', { class: 'exp-sty-er-pie', style: { background: `conic-gradient(${st.accent} 0deg 260deg, ${st.secondary} 260deg 360deg)` } }),
      h('span', { class: 'exp-sty-er-hl', style: { background: st.accent, color: '#FFFFFF' }, text: '23H' }));
  }
  if (st.id === 'zach-3d') {
    return h('div', { class: 'exp-sty-thumb exp-sty-thumb--z3d', style: frameStyle },
      h('span', { class: 'exp-sty-z3d-ring', style: { borderColor: st.accent } }),
      h('span', { class: 'exp-sty-z3d-orb', style: { background: st.secondary } }),
      h('span', { class: 'exp-sty-z3d-cap', text: 'WHAT IF' }));
  }
  if (st.id === 'stick-figure') {
    return h('div', { class: 'exp-sty-thumb exp-sty-thumb--sf', style: frameStyle },
      h('div', { class: 'exp-sty-sf-burst', style: { background: '#FFE047', color: '#18181B' }, text: '10×' }),
      h('div', { class: 'exp-sty-sf-man' },
        h('span', { class: 'exp-sty-sf-head' }),
        h('span', { class: 'exp-sty-sf-body', style: { background: st.accent } })),
      h('div', { class: 'exp-sty-sf-floor' }));
  }
  if (st.id === 'cinematic-board') {
    return h('div', { class: 'exp-sty-thumb exp-sty-thumb--cb', style: frameStyle },
      h('div', { class: 'exp-sty-cb-tape', style: { background: st.accent, color: '#15110E' }, text: 'EXHIBIT 01' }),
      h('div', { class: 'exp-sty-cb-row' },
        h('span', { class: 'exp-sty-cb-doc', style: { background: st.surface } }),
        h('span', { class: 'exp-sty-cb-str', style: { background: st.secondary } }),
        h('span', { class: 'exp-sty-cb-circle', style: { borderColor: st.secondary, color: st.text }, text: '$50K' })));
  }
  if (st.id === 'vox-collage') {
    return h('div', { class: 'exp-sty-thumb exp-sty-thumb--vox', style: frameStyle },
      h('div', { class: 'exp-sty-vox-strip', style: { background: st.surface, color: st.text } },
        h('span', { class: 'exp-sty-vox-pin', style: { background: st.accent } }),
        h('span', { class: 'exp-sty-vox-hl', style: { background: st.secondary }, text: 'FIG. 01' })));
  }
  if (st.id === 'kurzgesagt') {
    return h('div', { class: 'exp-sty-thumb exp-sty-thumb--kz', style: frameStyle },
      h('span', { class: 'exp-sty-kz-ring', style: { borderColor: st.accent } }),
      h('span', { class: 'exp-sty-kz-orb', style: { background: st.accent } }),
      h('span', { class: 'exp-sty-kz-moon', style: { background: st.tertiary } }));
  }
  if (st.id === 'dan-koe') {
    return h('div', { class: 'exp-sty-thumb exp-sty-thumb--dk', style: frameStyle },
      h('span', { class: 'exp-sty-dk-txt', text: 'one choice.' }),
      h('div', { class: 'exp-sty-dk-lines' },
        h('span', { style: { background: st.text } }),
        h('span', { style: { background: st.text } }),
        h('span', { style: { background: st.secondary } })));
  }
  if (st.id === 'fireship-tech') {
    return h('div', { class: 'exp-sty-thumb exp-sty-thumb--fs', style: frameStyle },
      h('div', { class: 'exp-sty-fs-code', style: { borderColor: st.accent } },
        h('span', { style: { color: st.accent }, text: 'const ai = fast();' }),
        h('span', { style: { color: st.secondary }, text: '+ 12.4x speed' })));
  }
  // 3d-breakdown
  return h('div', { class: 'exp-sty-thumb exp-sty-thumb--iso', style: frameStyle },
    h('span', { class: 'exp-sty-iso-l1', style: { borderColor: st.accent, background: 'rgba(167,139,250,0.22)' } }),
    h('span', { class: 'exp-sty-iso-l2', style: { borderColor: st.secondary, background: 'rgba(56,189,248,0.22)' } }),
    h('span', { class: 'exp-sty-iso-l3', style: { borderColor: st.tertiary, background: 'rgba(245,158,11,0.22)' } }));
}

export function createExplainerView() {
  const saved = readGenerationSettings();
  let presets = FALLBACK_PRESETS;
  let presetsLoaded = false;
  let doctorState = { status: 'idle', data: null };
  let activeStep = 1;
  let researchItems = [];
  let researchSources = [];
  let selectedIdeaIndex = -1;
  let suggestedNotes = '';
  const isFilm = () => form.renderMode === 'film';
  /** A Visual Study made for its own topic. The bundled projects have finished scripts and pictures. */
  const isStudy = () => form.renderMode === 'study' && !storyboard?.study;
  /** An AI director makes these from scratch, so they run in Jobs and share one flow. */
  const isDirected = () => isFilm() || isStudy();
  /** The length of the script there is, or of the one to be written. */
  const studyLabel = () => (studyLength(storyboard) || STUDY_LENGTHS[form.format] || STUDY_LENGTHS.quick).label;
  const formKind = () => isFilm() ? 'film' : isStudy() ? 'study' : 'scenes';
  const draftInputs = () => JSON.stringify([form.topic.trim(), form.sourceUrl.trim(), form.notes.trim(),
    form.category, form.format, form.language, form.researchContext, formKind()]);
  let storyboard = null;
  let drafting = false;
  let draftClock;
  let installingVoice = false;
  let researching = false;
  let previewingVoice = false;
  let audioUrl = '';
  let voiceVersion = 0;
  let scriptKey = '';
  let scoreTimer;
  let preview = null;
  let frames = null;
  let checkingFrames = false;
  let rendering = false;
  let saving = false;
  let previewJob = '';
  let restoring = true;
  let lastDraft = '';
  const restored = readDraft(localStorage);
  const providerPrefs = restored?.providers || { provider: saved.provider, seoProvider: saved.seoProvider, picked: false };
  let submitting = false;
  let introduced = false;

  const form = {
    category: 'explainer',
    format: 'quick',
    studyFormat: 'quick',
    style: 'visual-study',
    renderMode: 'study',
    presenter: 'none',
    soundDesign: 'studio',
    language: 'en',
    voiceId: 'kokoro:af_heart',
    captions: 'kinetic',
    quality: 'delivery',
    topic: '',
    sourceUrl: '',
    notes: '',
    researchContext: null
  };

  const defaults = { ...form };
  const draftStatus = h('span', { class: 'exp-draft-status', role: 'status' });
  // An empty draft from an earlier version would only bring back old defaults.
  if (restored && (restored.storyboard || restored.form.topic.trim() || restored.form.sourceUrl.trim())) {
    Object.assign(form, restored.form);
    storyboard = restored.storyboard;
    scriptKey = restored.scriptKey || draftInputs();
    const inputs = JSON.parse(scriptKey);
    // Older drafts noted the kind of script as yes or no for a film, or not at all.
    if (typeof inputs[7] !== 'string') scriptKey = JSON.stringify([...inputs.slice(0, 7), boardKind(storyboard)]);
    // Choosing a category used to give a study the look of another style.
    if (form.renderMode === 'study') Object.assign(form, { style: 'visual-study', format: STUDY_LENGTHS[form.studyFormat]?.id || 'quick' });
    draftStatus.textContent = 'Draft restored';
  }
  // Ideas took a few minutes to find, so they outlive a restart and a new draft.
  if (Array.isArray(restored?.ideas?.items)) {
    researchItems = restored.ideas.items.filter(item => typeof item?.topic === 'string');
    researchSources = restored.ideas.sources || [];
    selectedIdeaIndex = researchItems.findIndex(item => item.topic === form.topic.trim());
    if (restored.ideas.category) form.category = restored.ideas.category;
  }

  function remember() {
    if (restoring) return;
    const data = JSON.stringify({ form, storyboard, scriptKey, providers: providerPrefs,
      ...(researchItems.length && { ideas: { category: form.category, items: researchItems, sources: researchSources } }) });
    if (data === lastDraft) return;
    try {
      localStorage.setItem(DRAFT_KEY, data);
      lastDraft = data;
      draftStatus.textContent = 'Saved on this device';
    } catch { draftStatus.textContent = 'Unable to save draft'; }
  }

  function loadProject(options, step = 2) {
    if (drafting || saving || rendering) return toast('Wait for the current task to finish.', { kind: 'info' });
    if ((storyboard || form.topic || form.sourceUrl || form.notes) &&
      !window.confirm('Replace your current draft? This also replaces the saved copy on this device.')) return;
    clearVoice();
    discardPreview();
    if (options.category !== form.category) researchItems = [];
    selectedIdeaIndex = -1;
    suggestedNotes = '';
    for (const key of Object.keys(defaults)) form[key] = options[key] ?? defaults[key];
    if (options.style && !options.renderMode) form.renderMode = options.style === filmPreset().id ? 'film' : 'fast';
    if (isFilm()) form.style = filmPreset().id;
    if (form.renderMode === 'study') form.studyFormat = form.format = studyLength(options.storyboard)?.id || STUDY_LENGTHS[form.format]?.id || 'quick';
    storyboard = options.storyboard ? structuredClone(options.storyboard) : null;
    if (storyboard?.study && !storyboard.source) {
      const project = presets.projects?.find(item => item.study === storyboard.study);
      if (project) storyboard = { ...structuredClone(project), scenes: storyboard.scenes };
    }
    renderStatus.textContent = '';
    if (options.provider && options.provider !== 'local') {
      Object.assign(providerPrefs, { provider: options.provider, seoProvider: options.seoProvider || '' });
      cliFields.setValues(providerPrefs);
    }
    scriptKey = storyboard ? draftInputs() : '';
    if (storyboard) updateTiming(storyboard, form.format);
    goToStep(step);
    if (storyboard && !storyboard.hookScore) scheduleScore();
    remember();
  }

  function getStyles() {
    return Array.isArray(presets.styles) && presets.styles.length ? presets.styles : FALLBACK_PRESETS.styles;
  }

  function filmPreset() {
    return presets.film || FALLBACK_PRESETS.film;
  }

  function currentStyle() {
    return isFilm() ? filmPreset() : getStyles().find(s => s.id === form.style) || getStyles()[0];
  }

  /** Films, studies and scene styles need different scripts, so the choice is part of the draft's inputs. */
  function chooseStyle(id) {
    const film = id === filmPreset().id;
    const studyStyle = id === 'visual-study';
    if ((film || studyStyle) && form.format === 'long') {
      form.format = 'short';
      toast(`${studyStyle ? 'Visual studies' : '3D films'} are vertical, so this will be a vertical short.`, { kind: 'info' });
    }
    form.style = id;
    if (studyStyle) {
      form.renderMode = 'study';
      form.format = form.studyFormat;
    } else if (film) {
      form.renderMode = 'film';
    } else if (isFilm() || form.renderMode === 'study') {
      form.renderMode = 'fast';
    }
    void scanTools();
    if (storyboard && formKind() === 'scenes' && boardKind(storyboard) === 'scenes') Object.assign(storyboard, { style: id, theme: id, renderMode: form.renderMode });
    paintAll();
  }

  function currentFormat() {
    return presets.formats?.[form.format] || FALLBACK_PRESETS.formats.short;
  }

  function currentCategory() {
    return (presets.categories || FALLBACK_PRESETS.categories).find(c => c.id === form.category) || FALLBACK_PRESETS.categories[0];
  }

  /* ───────── Top Header & Health Bar ───────── */

  const healthSlot = h('div', { class: 'exp-health' });
  const voiceStudioBtn = button({
    label: 'Open VoiceStudio', icon: 'microphone-stage', variant: 'ghost', size: 'sm',
    onClick: async () => {
      try {
        const res = await api.explainerLaunchVoiceStudio();
        toast(res?.opened
          ? 'Opening VoiceStudio — click Check engine once its local server starts.'
          : 'Opened VoiceStudio download page.', { kind: 'info' });
      } catch (err) {
        toast(errorMessage(err), { kind: 'error' });
      }
    }
  });
  const refreshHealthBtn = button({ label: 'Check engine', icon: 'arrow-clockwise', variant: 'ghost', size: 'sm', onClick: () => void runDoctor() });
  const header = h('header', { class: 'page-head exp-head' },
    h('div', null,
      h('h1', { class: 'page-title', id: 'exp-title', text: 'Explainer Studio' }),
      h('p', { class: 'page-sub', text: 'From a topic to a finished short with script, voice, picture and sound.' })),
    h('div', { class: 'exp-head__right' }, draftStatus,
      button({ label: 'New draft', size: 'sm', onClick: () => loadProject({ category: form.category }, 1) }),
      healthSlot, voiceStudioBtn, refreshHealthBtn));

  /* ───────── 4-Step Studio Stepper Bar ───────── */

  const stepperEl = h('nav', { class: 'exp-stepper', 'aria-label': 'Explainer workflow steps' });

  function goToStep(stepNum) {
    if (stepNum !== 2) voiceAudioSlot.querySelector('audio')?.pause();
    if (stepNum !== 4) stageMockupEl.querySelector('video')?.pause();
    activeStep = Math.max(1, Math.min(4, stepNum));
    paintAll();
    stepperEl.scrollIntoView({ block: 'nearest' });
  }

  /* ───────── STEP 1: Topic & Last30Days Research ───────── */

  const catGroup = h('div', { class: 'exp-cats', role: 'group', 'aria-label': 'Category' });
  const kindGroup = h('div', { class: 'seg exp-formats', role: 'group', 'aria-label': 'Kind of video' });
  const formatGroup = h('div', { class: 'seg exp-formats', role: 'group', 'aria-label': 'Video format' });
  const topicInput = h('textarea', {
    class: 'input exp-topic', id: 'exp-topic', rows: 2,
    placeholder: 'What should the short explain? Example: What happens if every elevator cable snaps?'
  });
  const sourceUrlInput = h('input', {
    class: 'input', id: 'exp-source-url', type: 'url',
    placeholder: 'An article, post or repository the script should use'
  });
  const notesInput = h('textarea', {
    class: 'input exp-notes', id: 'exp-notes', rows: 2,
    placeholder: 'An angle, a fact or an ending you want in the script'
  });

  const researchBtn = button({
    label: 'Find topics', icon: 'magnifying-glass', size: 'sm',
    title: 'Learns from Shorts that beat their channel’s usual views, and from the news of the last 30 days',
    onClick: () => void doResearch()
  });
  const ideasWrap = h('div', { class: 'exp-ideas', hidden: true });
  const dossierWrap = h('details', { class: 'exp-dossier', hidden: true });

  const step1NextBtn = button({
    label: 'Next', icon: 'arrow-right', variant: 'ghost',
    onClick: () => {
      if (!form.topic.trim() && !form.sourceUrl.trim()) {
        toast('Enter a topic, pick an idea or paste a link first.', { kind: 'info' });
        topicInput.focus();
        return;
      }
      goToStep(2);
    }
  });
  const step1DraftNowBtn = button({
    label: 'Write the script', icon: 'sparkle', variant: 'primary',
    onClick: () => {
      if (!form.topic.trim() && !form.sourceUrl.trim()) {
        toast('Enter a topic or pick an idea first.', { kind: 'info' });
        topicInput.focus();
        return;
      }
      goToStep(2);
      void doDraftScript();
    }
  });

  const starters = h('div', { class: 'exp-starters', hidden: true });
  const writerNote = h('div', { class: 'exp-writer' });
  const recent = h('div', { class: 'exp-recent', hidden: true, 'aria-label': 'Recent shorts' });
  function paintRecent() {
    const shorts = state.clips.filter(clip => clip.explainer && ['short', 'quick'].includes(clip.explainer.format || clip.layout))
      .sort((a, b) => b.createdAt - a.createdAt).slice(0, 3);
    recent.hidden = !shorts.length;
    recent.replaceChildren(...shorts.map(clip =>
      h('a', { class: 'exp-recent__link', href: hrefFor.source(clip.source.key), title: clip.title },
        h('img', { alt: '' }),
        h('span', null,
          h('small', { text: [clip.explainer.category, clip.durationSec && Math.round(clip.durationSec) + 's'].filter(Boolean).join(' · ') }),
          h('strong', { text: clip.title })))));
    recent.querySelectorAll('img').forEach((img, i) => attachPoster(img, shorts[i]));
  }
  subscribe('clips', paintRecent);
  paintRecent();

  const step1Pane = h('section', { class: 'exp-pane surface' },
    h('div', { class: 'exp-pane__head' },
      h('div', null,
        h('h2', { class: 'exp-pane__title', text: 'What is the short about?' })),
      researchBtn),
    h('div', { class: 'exp-row-split' },
      h('div', { class: 'field' }, h('span', { class: 'field__label', text: 'Category' }), catGroup),
      h('div', { class: 'field' }, h('span', { class: 'field__label', text: 'Kind of video' }), kindGroup, formatGroup)),
    ideasWrap,
    h('div', { class: 'field' },
      h('label', { class: 'field__label', for: 'exp-topic', text: 'Topic' }),
      topicInput),
    dossierWrap,
    h('div', { class: 'exp-row-split' },
      h('div', { class: 'field' },
        h('label', { class: 'field__label', for: 'exp-source-url', text: 'Link (optional)' }),
        sourceUrlInput),
      h('div', { class: 'field' },
        h('label', { class: 'field__label', for: 'exp-notes', text: 'Your notes (optional)' }),
        notesInput)),
    h('div', { class: 'exp-pane__foot' }, writerNote, step1DraftNowBtn, step1NextBtn),
    starters, recent);

  /* ───────── STEP 2: Script, Hooks & Voice Preview ───────── */

  const lockedBanner = h('div', { class: 'exp-locked-banner' });
  const langSelect = h('select', { class: 'input', id: 'exp-lang' },
    h('option', { value: 'en', text: 'English' }),
    h('option', { value: 'hi', text: 'Hindi & Hinglish' }));
  const voiceSelect = h('select', { class: 'input', id: 'exp-voice' });
  const soundSelect = h('select', { class: 'input', id: 'exp-sound' });

  const previewVoiceBtn = button({
    label: 'Listen', icon: 'speaker-high', variant: 'ghost', size: 'sm',
    onClick: () => void doPreviewVoice()
  });
  const voiceAudioSlot = h('div', { class: 'exp-voice-player', hidden: true });

  const draftBtn = button({
    label: 'Write the script', icon: 'sparkle', variant: 'primary',
    onClick: () => void doDraftScript()
  });
  const draftStep = h('strong');
  const draftTime = h('span', { class: 'num' });
  const draftRun = h('div', { class: 'exp-run', role: 'status', hidden: true }, spinner(), h('div', null, draftStep, draftTime),
    button({ label: 'Stop', icon: 'stop', size: 'sm', onClick: () => void api.explainerStop('script').catch(() => {}) }));
  const voiceSetup = h('div', { class: 'exp-run', hidden: true });
  const scriptStage = h('div', { class: 'exp-script-stage' });

  const step2BackBtn = button({ label: 'Back', icon: 'arrow-left', variant: 'ghost', onClick: () => goToStep(1) });
  const step2NextBtn = button({ label: 'Next', icon: 'arrow-right', variant: 'primary', onClick: () => goToStep(3) });

  const step2Pane = h('section', { class: 'exp-pane surface' },
    h('div', { class: 'exp-pane__head' },
      h('div', null,
        h('h2', { class: 'exp-pane__title', text: 'Script and voice' })),
      draftBtn),
    lockedBanner,
    h('div', { class: 'exp-voice-box' },
      h('div', { class: 'exp-voice-box__head' },
        h('strong', { text: 'Narrator and sound' }),
        previewVoiceBtn),
      h('div', { class: 'exp-grid-3' },
        h('div', { class: 'field' }, h('label', { class: 'field__label', for: 'exp-voice', text: 'Voice' }), voiceSelect),
        h('div', { class: 'field' }, h('label', { class: 'field__label', for: 'exp-lang', text: 'Language' }), langSelect),
        h('div', { class: 'field' }, h('label', { class: 'field__label', for: 'exp-sound', text: 'Sound' }), soundSelect)),
      voiceSetup, voiceAudioSlot),
    draftRun, scriptStage,
    h('div', { class: 'exp-pane__foot' }, step2BackBtn, step2NextBtn));

  /* ───────── STEP 3: Visual Style Gallery & Director Mode ───────── */

  const styleGallery = h('div', { class: 'exp-looks', role: 'group', 'aria-label': 'Look' });
  const otherLooks = h('details', { class: 'exp-looks__more' });
  const renderModeGroup = h('div', { class: 'exp-mode-grid', role: 'group', 'aria-label': 'Rendering engine mode' });
  const presenterSelect = h('select', { class: 'input', id: 'exp-presenter' });
  const captionSelect = h('select', { class: 'input', id: 'exp-captions' });
  const qualitySelect = h('select', { class: 'input', id: 'exp-quality' });

  const step3BackBtn = button({ label: 'Back', icon: 'arrow-left', variant: 'ghost', onClick: () => goToStep(2) });
  const step3NextBtn = button({ label: 'Next', icon: 'arrow-right', variant: 'primary', onClick: () => goToStep(4) });

  const step3Pane = h('section', { class: 'exp-pane surface' },
    h('div', { class: 'exp-pane__head' },
      h('div', null,
        h('h2', { class: 'exp-pane__title', text: 'How should it look?' }))),
    h('p', { class: 'exp-direction-note' }),
    styleGallery,
    h('div', { class: 'field' },
      h('span', { class: 'field__label', text: 'Animation' }),
      renderModeGroup),
    h('div', { class: 'exp-grid-3' },
      h('div', { class: 'field' }, h('label', { class: 'field__label', for: 'exp-presenter', text: 'Host' }), presenterSelect),
      h('div', { class: 'field' }, h('label', { class: 'field__label', for: 'exp-captions', text: 'Captions' }), captionSelect),
      h('div', { class: 'field' }, h('label', { class: 'field__label', for: 'exp-quality', text: 'Quality' }), qualitySelect)),
    h('div', { class: 'exp-pane__foot' }, step3BackBtn, step3NextBtn));

  /* ───────── STEP 4: Review Spec & Render ───────── */

  const cliFields = createCliFields({
    generationId: 'exp-cli',
    seoId: 'exp-seo',
    onChange: (key, value) => {
      providerPrefs[key] = value;
      providerPrefs.picked = true;
      discardPreview();
      remember();
      paintStep4();
    },
    onUpdate: () => paintActionStates()
  });
  const specSummaryEl = h('div', { class: 'exp-spec-grid' });
  const stageMockupEl = h('div', { class: 'exp-stage-preview' });
  const step4BackBtn = button({ label: 'Back', icon: 'arrow-left', variant: 'ghost', onClick: () => goToStep(3) });
  const generateBtn = button({
    label: 'Export directly', icon: 'arrow-right', variant: 'ghost',
    onClick: () => void doGenerate(generateBtn)
  });
  const filmBtn = button({ label: 'Create film', icon: 'film-slate', variant: 'primary', onClick: () => void doGenerate(filmBtn) });

  const renderBtn = button({ label: 'Build video preview', icon: 'play', variant: 'primary', onClick: buildPreview });
  const saveBtn = button({ label: 'Save to Library', variant: 'primary', onClick: savePreview });
  const renderStatus = h('div', { class: 'exp-render-status', role: 'status' });
  const editNotice = h('div', { class: 'exp-edit-notice', hidden: true });
  const specIssues = h('div', { class: 'exp-validation' });
  const cancelBtn = button({ label: 'Stop preview', size: 'sm', onClick: async () => {
    if (previewJob) await api.cancelGeneration(previewJob).catch(err => toast(errorMessage(err), { kind: 'error' }));
  } });
  api.onLog((id, text) => {
    if (id !== previewJob) return;
    const stage = text.trim().split('\n').filter(line => /^(Explainer stage|Synthesizing voiceover|Rendering skill shot|SKILL SHOT DONE)/.test(line)).at(-1);
    if (stage) renderStatus.textContent = stage.split(' -> ')[0].slice(0, 90);
  });
  // setValues synchronously publishes status, so all action buttons must exist.
  cliFields.setValues(providerPrefs);

  const step4Pane = h('section', { class: 'exp-pane surface' },
    h('div', { class: 'exp-pane__head' },
      h('div', null,
        h('h2', { class: 'exp-pane__title', text: 'Check and create' }))),
    h('div', { class: 'exp-review-layout' },
      h('div', { class: 'exp-review-left' },
        specSummaryEl, specIssues,
        h('div', { class: 'exp-cli-box' },
          h('div', { class: 'exp-voice-box__head' },
            h('strong', { class: 'exp-cli-box__title', text: 'AI tools' }),
            cliFields.rescan),
          h('div', { class: 'exp-row-split' }, cliFields.generation, cliFields.seo),
          cliFields.notice)),
      stageMockupEl),
    h('div', { class: 'exp-pane__foot' }, step4BackBtn, renderStatus, cancelBtn, generateBtn, renderBtn, saveBtn, filmBtn));

  const body = h('div', { class: 'exp-body' }, stepperEl, editNotice, step1Pane, step2Pane, step3Pane, step4Pane);
  const el = h('section', { class: 'page exp', 'aria-labelledby': 'exp-title' }, header, body);

  /* ───────── Input Events ───────── */

  // Preserve the last storyboard until a replacement is accepted. All edits
  // invalidate renders by content, including changes while the worker is busy.
  topicInput.maxLength = 140;
  sourceUrlInput.maxLength = 500;
  notesInput.maxLength = 3000;
  topicInput.addEventListener('input', () => {
    form.topic = topicInput.value;
    if (form.researchContext && researchItems[selectedIdeaIndex]?.topic !== form.topic.trim()) clearResearch();
    clearVoice();
    paintStep1();
    changed();
  });
  function clearResearch() {
    if (form.notes === suggestedNotes) form.notes = '';
    suggestedNotes = '';
    selectedIdeaIndex = -1;
    form.researchContext = null;
  }
  sourceUrlInput.addEventListener('input', () => {
    form.sourceUrl = sourceUrlInput.value;
    form.researchContext = researchItems[selectedIdeaIndex]?.dossier || null;
    paintStep1();
    changed();
  });
  notesInput.addEventListener('input', () => { form.notes = notesInput.value; changed(); });
  langSelect.addEventListener('change', () => {
    form.language = langSelect.value;
    const match = allVoices().find(v => v.language === form.language && !v.id.startsWith('voicestudio:'));
    if (match && !form.voiceId.startsWith('voicestudio:')) form.voiceId = match.id;
    clearVoice();
    paintSelects();
    changed();
  });
  for (const [control, key] of [[voiceSelect,'voiceId'], [soundSelect,'soundDesign'], [presenterSelect,'presenter'],
    [captionSelect,'captions'], [qualitySelect,'quality']]) {
    control.addEventListener('change', () => {
      form[key] = control.value;
      if (control === voiceSelect) clearVoice();
      changed();
    });
  }

  function stale() { return storyboard && scriptKey !== draftInputs(); }

  function changed() {
    if (preview && preview.key !== renderKey()) discardPreview();
    if (frames && frames.key !== renderKey()) frames = null;
    const conflict = stale();
    editNotice.hidden = !conflict;
    if (conflict) editNotice.replaceChildren(
      h('span', { text: boardKind(storyboard) === formKind()
        ? 'Your inputs changed. The previous script is still saved. Keeping it preserves its wording and language.'
        : `This script was written for ${{ film: 'a 3D film', study: 'a Visual Study' }[boardKind(storyboard)] || 'another style'}. The new look needs its own script.` }),
      button({ label: 'Restore inputs', size: 'sm', onClick: () => {
        let kind;
        [form.topic, form.sourceUrl, form.notes, form.category, form.format, form.language, form.researchContext, kind] = JSON.parse(scriptKey);
        if (kind === 'study' && STUDY_LENGTHS[form.format]) form.studyFormat = form.format;
        if (kind !== formKind()) chooseStyle({ film: filmPreset().id, study: 'visual-study' }[kind] || storyboard.style || currentCategory().defaultStyle);
        if (storyboard.voiceId) form.voiceId = storyboard.voiceId;
        else if (!allVoices().some(v => v.id === form.voiceId && v.language === form.language))
          form.voiceId = allVoices().find(v => v.language === form.language)?.id || form.voiceId;
        if (storyboard.style && !isDirected()) form.style = storyboard.style;
        clearVoice();
        paintAll();
      } }),
      !storyboard.study && boardKind(storyboard) === formKind() && button({ label: 'Keep script', size: 'sm', onClick: () => {
        const previousLanguage = JSON.parse(scriptKey)[5];
        if (isStudyBoard(storyboard) && studyLength(storyboard)) form.studyFormat = form.format = studyLength(storyboard).id;
        if (form.language !== previousLanguage &&
          !window.confirm('Keep the existing narration with the new voice language? This does not translate the script.')) return;
        scriptKey = draftInputs();
        storyboard.topic = form.topic.trim();
        storyboard.userEdited = true;
        delete storyboard.topicAlignment;
        updateTiming(storyboard, form.format);
        paintAll();
      } }),
      button({ label: 'Redraft', size: 'sm', onClick: () => { goToStep(2); void doDraftScript(); } }));
    remember();
    paintActionStates();
  }

  /* ───────── Voices & Health Helpers ───────── */

  function allVoices() {
    const base = presets.voices || FALLBACK_PRESETS.voices;
    const vsVoices = doctorState.data?.voicestudio?.voices || [];
    const seen = new Set();
    const merged = [];
    for (const item of [...vsVoices, ...base]) {
      if (!item?.id || seen.has(item.id)) continue;
      seen.add(item.id);
      merged.push(item);
    }
    return merged;
  }

  /** Antigravity first, then Claude, until the owner picks a tool. The choice is kept. */
  async function scanTools() {
    await cliFields.scan();
    if (providerPrefs.picked) return;
    const preferred = cliFields.hasInstalled('antigravity') ? 'antigravity' : cliFields.hasInstalled('claude') ? 'claude' : '';
    if (!preferred || providerPrefs.provider === preferred) return;
    Object.assign(providerPrefs, { provider: preferred, seoProvider: '' });
    cliFields.setValues(providerPrefs);
    remember();
  }

  function paintHealth() {
    voiceStudioBtn.hidden = isDirected();
    const { status, data } = doctorState;
    if (status === 'loading') {
      healthSlot.replaceChildren(h('span', { class: 'exp-health__note' }, spinner(), h('span', { text: 'Checking engines…' })));
      return;
    }
    if (status === 'error') {
      healthSlot.replaceChildren(chip('Engine check failed', { kind: 'bad' }));
      return;
    }
    if (!data) {
      healthSlot.replaceChildren();
      return;
    }
    const items = [];
    if (isFilm()) {
      items.push(data.film?.ready ? chip('3D Film ready', { kind: 'ok', icon: 'check-circle' })
        : chip('3D Film needs setup', { kind: 'warn', icon: 'warning', title: data.film?.reason }));
      items.push(data.studioVoice?.ready ? chip('Studio voice ready', { kind: 'ok', icon: 'microphone-stage' })
        : chip('Basic voice', { kind: 'warn', icon: 'speaker-high', title: data.studioVoice?.reason }));
      healthSlot.replaceChildren(...items);
      return;
    }
    if (isStudy()) {
      const ready = data.cinemaLibraries?.claudeAnimationSkills;
      healthSlot.replaceChildren(
        ready ? chip('Visual Study ready', { kind: 'ok', icon: 'check-circle' }) : chip('Visual Study needs setup', { kind: 'warn', icon: 'warning', title: 'The animation kit is missing in ~/.agents/external/claude-animation-skills.' }),
        data.kokoro?.ready ? chip('Heart voice ready', { kind: 'ok', icon: 'microphone-stage' }) : chip('Basic voice', { kind: 'warn', icon: 'speaker-high', title: 'The local Heart voice is not installed.' }));
      return;
    }
    items.push(data.renderReady
      ? chip(`HyperFrames ${data.version || 'ready'}`, { kind: 'ok', icon: 'check-circle' })
      : chip('HyperFrames needs setup', { kind: 'warn', icon: 'warning' }));
    if (data.voicestudio?.running) {
      const count = data.voicestudio.voices?.length || 0;
      items.push(chip(`VoiceStudio Live${count ? ` · ${count} voices` : ''}`, { kind: 'ok', icon: 'microphone-stage' }));
    } else if (data.kokoro?.ready) {
      items.push(chip('Kokoro Local Neural TTS', { kind: 'ok', icon: 'speaker-high' }));
    } else if (data.edgeTts) {
      items.push(chip('Edge Neural TTS', { kind: 'ok', icon: 'speaker-high' }));
    }
    if (data.skills?.last30days) {
      const mCount = data.skills.motionSkillsCount || 0;
      items.push(chip(`Last30Days${mCount ? ` + ${mCount} Motion Skills` : ''}`, { kind: 'ok', icon: 'sparkle' }));
    }
    healthSlot.replaceChildren(...items);
  }

  function paintStepper() {
    const done1 = Boolean(form.topic.trim() || form.sourceUrl.trim());
    const done2 = Boolean(storyboard?.scenes?.length);
    stepperEl.replaceChildren(...STEPS.map(s => {
      const isCurrent = activeStep === s.id;
      const isDone = (s.id === 1 && done1 && activeStep > 1) || (s.id === 2 && done2 && activeStep > 2) || (s.id === 3 && activeStep > 3);
      return h('button', {
        type: 'button',
        class: `exp-step ${isCurrent ? 'is-active' : ''} ${isDone ? 'is-done' : ''}`,
        'aria-current': isCurrent ? 'step' : null,
        onClick: () => goToStep(s.id)
      },
      h('span', { class: 'exp-step__num', text: isDone ? '✓' : String(s.id) }),
      h('span', { class: 'exp-step__meta' },
        h('strong', { text: s.title }),
        h('small', { text: s.sub })));
    }));
    step1Pane.hidden = activeStep !== 1;
    step2Pane.hidden = activeStep !== 2;
    step3Pane.hidden = activeStep !== 3;
    step4Pane.hidden = activeStep !== 4;
  }

  function paintStep1() {
    starters.hidden = !presets.projects?.length;
    starters.replaceChildren(h('span', { class: 'field__label', text: 'Start with an editable project' }),
      ...(presets.projects || []).map(project => button({
        label: project.topic, size: 'sm', icon: 'film-slate',
        onClick: () => loadProject({
          topic: project.topic, category: project.category, style: project.style, sourceUrl: project.source,
          format: 'quick', voiceId: project.voiceId, presenter: 'none', quality: 'delivery',
          researchContext: { sources: [project.source] }, storyboard: project
        })
      })));
    const categories = presets.categories || FALLBACK_PRESETS.categories;
    catGroup.replaceChildren(...categories.map(cat => h('button', {
      type: 'button',
      class: 'exp-cat',
      'aria-pressed': String(form.category === cat.id),
      onClick: () => {
        if (form.category === cat.id) return;
        form.category = cat.id;
        // A category may suggest a scene style. It never turns a study or a film into something else.
        if (cat.defaultStyle && !['film', 'study'].includes(form.renderMode)) form.style = cat.defaultStyle;
        // Clear old category research cards so stale topics never linger across categories
        clearResearch();
        researchItems = [];
        researchSources = [];
        selectedIdeaIndex = -1;
        paintAll();
      }
    }, icon(CATEGORY_ICONS[cat.id] || 'sparkle'), h('span', { text: cat.label }))));

    const kinds = [
      ['study', 'Visual Study', 'visual-study', 'A gripping story: something at stake at once, the answer at the very end'],
      ['film', '3D Film', filmPreset().id, 'A longer story with realistic people and places'],
      ['scenes', 'Motion graphics', currentCategory().defaultStyle, 'Headlines, charts and diagrams in the style you choose in step 3']
    ];
    const kind = form.renderMode === 'study' ? 'study' : formKind();
    kindGroup.replaceChildren(...kinds.map(([id, label, styleId, hint]) => h('button', {
      type: 'button',
      class: 'seg__item',
      'aria-pressed': String(kind === id),
      title: hint,
      onClick: () => {
        if (kind === id) return;
        clearVoice();
        chooseStyle(styleId);
      }
    }, label)));

    // A study has its own two lengths and a film is always vertical, so only the choices that are left are shown.
    const formats = kind === 'study' ? Object.values(STUDY_LENGTHS)
      : Object.values(presets.formats || FALLBACK_PRESETS.formats).filter(f => f.id !== 'long' || kind === 'scenes');
    formatGroup.replaceChildren(...formats.map(f => h('button', {
      type: 'button',
      class: 'seg__item',
      'aria-pressed': String(form.format === f.id),
      title: f.hint,
      onClick: () => {
        if (form.format === f.id) return;
        form.format = f.id;
        if (kind === 'study') form.studyFormat = f.id; // the ideas suit both lengths
        else {
          researchItems = [];
          selectedIdeaIndex = -1;
        }
        clearVoice();
        paintAll();
      }
    }, f.label)));

    if (topicInput.value !== form.topic) topicInput.value = form.topic;
    if (sourceUrlInput.value !== form.sourceUrl) sourceUrlInput.value = form.sourceUrl;
    if (notesInput.value !== form.notes) notesInput.value = form.notes;

    if (!researchItems.length) {
      ideasWrap.hidden = true;
      ideasWrap.replaceChildren();
    } else {
      ideasWrap.hidden = false;
      const srcNote = researchSources.length ? ` · ${researchSources.join(' + ')}` : '';
      ideasWrap.replaceChildren(
        h('div', { class: 'exp-ideas__head' },
          h('span', { text: `${researchItems.length} ideas${srcNote}` }),
          h('button', {
            type: 'button', class: 'btn btn--ghost btn--sm', text: 'Clear',
            onClick: () => { researchItems = []; selectedIdeaIndex = -1; paintStep1(); remember(); }
          })),
        h('div', { class: 'exp-ideas__list' },
          ...researchItems.map((item, idx) => {
            const isSelected = selectedIdeaIndex === idx || (form.topic.trim() && form.topic.trim() === item.topic);
            const factCount = item.dossier?.facts?.length || 0;
            return h('button', {
              type: 'button',
              class: `exp-idea ${isSelected ? 'is-selected' : ''}`,
              onClick: () => {
                selectedIdeaIndex = idx;
                form.topic = item.topic;
                form.notes = [item.angle, item.visualHook ? `Visual hook: ${item.visualHook}` : ''].filter(Boolean).join('\n');
                suggestedNotes = form.notes;
                form.researchContext = item.dossier || { topic: item.topic, angle: item.angle, facts: [item.angle].filter(Boolean), sources: [] };
                // Keep the draft available until the creator accepts a replacement.
                clearVoice();
                paintAll();
              }
            },
            h('div', { class: 'exp-idea__top' },
              h('span', { class: 'exp-idea__title', text: item.topic }),
              h('div', { class: 'exp-idea__badges' },
                isSelected ? chip('Chosen', { kind: 'ok', icon: 'check' }) : null,
                item.hookScore ? chip(`Pull ${item.hookScore}`, { kind: hookBandTone(item.hookBand),
                  title: 'How strongly people should want to watch this, judged against Shorts that beat their channel’s usual views' }) : null)),
            item.stake && item.hook ? h('span', { class: 'exp-idea__hook', text: `“${item.hook}”` }) : null,
            h('span', { class: 'exp-idea__angle', text: item.angle || item.hook || '' }),
            item.sourceSignal || factCount ? h('span', { class: 'exp-idea__why',
              text: [factCount ? `${factCount} ${factCount === 1 ? 'fact' : 'facts'}` : '', item.sourceSignal].filter(Boolean).join(' · ') }) : null);
          })));
    }

    // Show locked Research Dossier facts when attached!
    const facts = form.researchContext?.facts || [];
    const sources = (form.researchContext?.sources || []).map(item => typeof item === 'string' ? item : item.url || item.title).filter(Boolean);
    if (facts.length || sources.length) {
      dossierWrap.hidden = false;
      dossierWrap.replaceChildren(
        h('summary', { class: 'exp-dossier__head' },
          icon('lock-simple'),
          h('strong', { text: `Research notes (${facts.length})` }),
          h('span', { class: 'exp-dossier__sub', text: 'The script starts from these.' })),
        h('ul', { class: 'exp-dossier__list' },
          ...facts.map(fact => h('li', { text: fact })),
          ...sources.map(source => h('li', { class: 'selectable', text: source }))));
    } else {
      dossierWrap.hidden = true;
      dossierWrap.replaceChildren();
    }
  }

  function paintSelects() {
    const voices = allVoices();
    form.voiceId = normalizeVoiceId(form.voiceId);
    if (presetsLoaded && !form.voiceId.startsWith("voicestudio:") && !voices.some(v => v.id === form.voiceId)) form.voiceId = voices[0]?.id || 'kokoro:af_heart';
    voiceSelect.replaceChildren(...voices.map(v => h('option', { value: v.id, text: v.label, selected: v.id === form.voiceId })));
    voiceSelect.value = form.voiceId;
    langSelect.value = form.language;

    const sounds = presets.soundDesigns || FALLBACK_PRESETS.soundDesigns;
    soundSelect.replaceChildren(...sounds.map(s => h('option', { value: s.id, text: s.label, selected: s.id === form.soundDesign })));
    soundSelect.value = form.soundDesign;

    const presenters = presets.presenters || FALLBACK_PRESETS.presenters;
    presenterSelect.replaceChildren(...presenters.map(p => h('option', { value: p.id, text: p.label, selected: p.id === form.presenter })));
    presenterSelect.value = form.presenter;

    const captions = presets.captions || FALLBACK_PRESETS.captions;
    captionSelect.replaceChildren(...captions.map(c => h('option', { value: c.id, text: c.label, selected: c.id === form.captions })));
    captionSelect.value = form.captions;

    const qualities = presets.qualities || FALLBACK_PRESETS.qualities;
    qualitySelect.replaceChildren(...qualities.map(q =>
      h('option', { value: q.id, text: isDirected() ? FILM_QUALITY[q.id] || q.label : q.label, selected: q.id === form.quality })));
    qualitySelect.value = form.quality;
    paintVoiceSetup();
  }

  /** The studio narrators are a large download, so they wait for one click. */
  function paintVoiceSetup() {
    const voice = doctorState.data?.studioVoice;
    voiceSetup.hidden = !(form.voiceId.startsWith('caramel:') && voice && !voice.ready);
    if (voiceSetup.hidden || installingVoice) return;
    voiceSetup.replaceChildren(icon('microphone-stage'),
      h('div', null, h('strong', { text: voice.supported ? 'The studio narrator is one download away (2.6 GB)' : 'A basic voice reads this' }),
        h('span', { text: voice.supported ? 'Until then a basic voice reads your script.' : voice.reason })),
      voice.supported && button({ label: 'Download', size: 'sm', onClick: () => void installVoice() }));
  }

  async function installVoice() {
    if (installingVoice) return;
    installingVoice = true;
    const text = h('span', { text: 'Starting the download…' });
    voiceSetup.replaceChildren(spinner(), h('div', null, h('strong', { text: 'Downloading the studio narrator' }), text),
      button({ label: 'Stop', icon: 'stop', size: 'sm', onClick: () => void api.explainerStop('voice').catch(() => {}) }));
    const unlisten = api.onExplainerStatus((task, line) => { if (task === 'voice') setText(text, line); });
    try {
      await api.explainerInstallVoice();
      toast('The studio narrator is ready.', { kind: 'ok' });
    } catch (err) {
      const message = errorMessage(err);
      if (!message.includes('CANCELLED')) toast(message, { kind: 'error' });
    } finally {
      unlisten();
      installingVoice = false;
      paintVoiceSetup();
      void runDoctor();
    }
  }

  function clearVoice() {
    voiceVersion++;
    voiceAudioSlot.querySelector('audio')?.pause();
    voiceAudioSlot.hidden = true;
    voiceAudioSlot.replaceChildren();
    if (audioUrl) URL.revokeObjectURL(audioUrl);
    audioUrl = '';
  }

  function scheduleScore() {
    clearTimeout(scoreTimer);
    if (boardKind(storyboard) !== 'scenes') return; // that score counts words, and it rates openings with 30 million views as weak
    const board = storyboard;
    const text = board.scenes[0]?.narration.trim();
    if (!text) return;
    scoreTimer = setTimeout(async () => {
      try {
        const result = await api.explainerScoreHook(text);
        if (board !== storyboard || board.scenes[0].narration.trim() !== text) return;
        board.hookScore = result;
        remember();
        paintScores();
        if (activeStep === 4) paintStep4();
      } catch (error) { toast(errorMessage(error), { kind: 'error' }); }
    }, 350);
  }

  function paintScores() {
    const hs = storyboard.hookScore;
    const align = storyboard.topicAlignment;
    const stats = scriptStage.querySelector('.exp-hook-card');
    if (!stats) return;
    stats.querySelector('.exp-hook-card__badges').replaceChildren(
      hs ? chip(`Hook ${hs.verdict}/100 · ${hs.band}`, { kind: hookBandTone(hs.band) }) : chip('Hook unscored'),
      ...(align ? [chip(`Topic keywords · ${Math.round(align.score * 100)}% match`, { kind: align.ok ? 'ok' : 'warn' })] : []),
      ...(hs?.formula ? [chip(hs.formula)] : []));
    setText(stats.querySelector('.exp-hook-card__meta'),
      `${storyboard.scenes.length} scenes · ~${storyboard.estimatedDurationSec}s · ${storyboard.wordCount} words`);
    stats.querySelector('.exp-hook-bars').replaceChildren(...hookBars(hs).map(([label, val]) =>
      h('div', { class: 'exp-hook-bar' }, h('span', { text: label }),
        h('div', { class: 'exp-hook-bar__track' },
          h('div', { class: 'exp-hook-bar__fill', style: { width: Math.max(0, Math.min(100, val)) + '%' } })),
        h('span', { class: 'exp-hook-bar__num', text: String(val) }))));
    setText(stats.querySelector('.exp-hook-tip'), hs?.fix ? 'Try this · ' + hs.fix : '');
    stats.querySelectorAll('.exp-hook-alt').forEach((btn, i) =>
      btn.setAttribute('aria-pressed', String(storyboard.scenes[0].narration === storyboard.hookCandidates[i].hook)));
  }

  function editScript(rescore = false) {
    storyboard.userEdited = true;
    delete storyboard.topicAlignment;
    updateTiming(storyboard, form.format);
    if (rescore) {
      clearVoice();
      storyboard.hookScore = null;
      scheduleScore();
    }
    paintScores();
    changed();
  }

  function paintStep2() {
    const fmt = currentFormat();
    const factsCount = form.researchContext?.facts?.length || 0;
    lockedBanner.replaceChildren(
      h('div', { class: 'exp-locked-banner__left' },
        h('div', null,
          h('strong', { text: form.topic.trim() || form.sourceUrl.trim() || 'No topic yet' }),
          h('span', { text: `${isStudy() ? `Visual Study · about ${studyLabel()}` : fmt.label} · ${currentCategory().label}${storyboard?.study ? ' · Project reference attached' : factsCount ? ` · ${factsCount} research notes attached` : ''}` }))),
      h('button', { type: 'button', class: 'btn btn--ghost btn--sm', text: 'Change topic', onClick: () => goToStep(1) }));

    langSelect.disabled = !!storyboard?.study;
    draftBtn.hidden = !!storyboard?.study;
    draftBtn.querySelector('.btn__label')?.replaceChildren(storyboard ? 'Write it again' : 'Write the script');
    draftBtn.classList.toggle('btn--primary', !storyboard);

    if (!storyboard) {
      scriptStage.replaceChildren(
        h('div', { class: 'exp-empty-script' },
          icon('sparkle'),
          h('h3', { text: 'No script yet' }),
          h('p', { text: isFilm()
            ? 'The writer researches the topic, checks the facts online and writes every line with the picture that goes with it. This takes about ten minutes.'
            : isStudy()
              ? 'The writer checks the facts and builds a story with something at stake. Then a first-time listener rates the opening and the tension after every line, and weak or unclear lines are rewritten. This takes about four minutes.'
              : 'Let the AI write it, or start with your own words.' }),
          button({ label: 'Write my own', onClick: () => {
            if (!form.topic.trim()) return goToStep(1);
            storyboard = isFilm()
              ? { topic: form.topic.trim(), renderMode: 'film', scenes: [newLine(), newLine(), newLine()], facts: [], directorNotes: '', userEdited: true }
              : isStudy()
                ? { topic: form.topic.trim(), renderMode: 'study', style: 'visual-study', studyLook: 'night', scenes: Array.from({ length: STUDY_LENGTHS[form.format].beats }, newBeat), facts: [], userEdited: true }
                : { topic: form.topic.trim(), scenes: [newScene(), newScene()], userEdited: true };
            scriptKey = draftInputs();
            clearVoice();
            updateTiming(storyboard, form.format);
            paintAll();
          } })));
      return;
    }
    if (isFilmBoard(storyboard)) return paintFilmScript();
    if (isStudyBoard(storyboard)) return paintStudyScript();
    const candidates = storyboard.hookCandidates || [];
    const hookCard = h('div', { class: 'exp-hook-card' },
      h('div', { class: 'exp-hook-card__head' },
        h('div', { class: 'exp-hook-card__badges' }), h('span', { class: 'exp-hook-card__meta' })),
      h('div', { class: 'exp-hook-bars' }),
      h('div', { class: 'exp-hook-tip' }),
      candidates.length > 1
        ? h('div', { class: 'exp-hook-alts' },
          h('span', { class: 'field__label', text: `Swap opening hook (${candidates.length} candidates)` }),
          ...candidates.map(cand => {
            const active = storyboard.scenes[0]?.narration === cand.hook;
            return h('button', {
              type: 'button',
              class: 'exp-hook-alt',
              'aria-pressed': String(active),
              onClick: () => {
                storyboard.scenes[0].narration = cand.hook;
                storyboard.hookScore = cand;
                clearVoice();
                editScript();
                paintStep2();
              }
            },
            h('span', { class: 'exp-hook-alt__score', text: String(cand.verdict) }),
            h('span', { class: 'exp-hook-alt__text', text: cand.hook }));
          }))
        : null);

    const visualChoices = presets.visualTypes || FALLBACK_PRESETS.visualTypes;
    const scenesList = h('div', { class: 'exp-scenes' },
      ...storyboard.scenes.map((scene, idx) => {
        const typeSelect = h('select', { class: 'input exp-scene__select', 'aria-label': `Scene ${idx + 1} visual type` },
          ...visualChoices.map(vt => h('option', { value: vt, text: VISUAL_TYPE_LABELS[vt] || vt, selected: vt === scene.visualType })));
        const validation = h('div', { class: 'exp-validation', role: 'status' });
        const update = (opening = false) => {
          setText(validation, sceneError(scene));
          editScript(opening);
        };
        const data = h('div');
        const drawFields = () => {
          if (!storyboard.study) data.replaceChildren(sceneDataFields(scene, () => update()));
          setText(validation, sceneError(scene));
        };
        drawFields();
        typeSelect.onchange = () => { switchVisual(scene, typeSelect.value); drawFields(); update(); };
        const field = (key, label, maxLength, multi = false) => {
          const control = h(multi ? 'textarea' : 'input', {
            class: multi ? 'input exp-scene__narr' : 'input', rows: 3, value: scene[key] || '', maxLength,
            'aria-label': 'Scene ' + (idx + 1) + ' ' + label
          });
          control.oninput = () => { scene[key] = control.value; update(key === 'narration' && !idx); };
          return h('label', { class: 'field' }, h('span', { class: 'field__label', text: label }), control);
        };
        return h('div', { class: 'exp-scene' },
          h('div', { class: 'exp-scene__head' },
            h('span', { class: 'exp-scene__idx', text: `Scene ${String(idx + 1).padStart(2, '0')}` }),
            storyboard.study ? chip('Directed shot') : typeSelect,
            !storyboard.study && storyboard.scenes.length > 2 && button({ label: 'Remove scene', size: 'sm', variant: 'ghost',
              onClick: () => {
                if (!window.confirm('Remove this scene from your script?')) return;
                storyboard.scenes.splice(idx, 1);
                editScript(idx === 0);
                paintStep2();
              } })),
          field('narration', 'Narration', 500, true),
          field('headline', 'On-screen headline', 66),
          !storyboard.study && field('visualCue', 'Visual direction', 110),
          data, validation);
      }));
    scriptStage.replaceChildren(hookCard, scenesList);
    if (!storyboard.study && storyboard.scenes.length < 20) scriptStage.append(button({
      label: 'Add scene', icon: 'plus', onClick: () => {
        storyboard.scenes.push(newScene());
        editScript();
        paintStep2();
        scriptStage.querySelector('.exp-scene:last-child textarea')?.focus();
      }
    }));
    paintScores();
  }

  const STUDY_LOOKS = [['night', 'Night · blue, cyan'], ['ember', 'Ember · red, amber'], ['lagoon', 'Lagoon · teal, mint'], ['graphite', 'Graphite · grey, yellow'],
    ['paper', 'Paper · cream, blue'], ['sky', 'Sky · light blue'], ['mint', 'Mint · light green'], ['peach', 'Peach · warm light']];

  /** What somebody understood who heard the story once. */
  function listenerNote(heard) {
    if (!heard?.score) return null;
    const lost = (heard.lost || []).map(item => `Beat ${item.beat}: ${item.why}`);
    const tone = n => n >= 8 ? 'ok' : n >= 6 ? 'warn' : 'bad';
    const pull = heard.pull || [];
    const weakest = pull.indexOf(Math.min(...pull));
    return h('details', { class: 'exp-listener' },
      h('summary', null, chip(`First-time listener ${heard.score}/10`, { kind: tone(heard.score) }),
        heard.stop ? chip(`First line ${heard.stop}/10`, { kind: tone(heard.stop), title: 'How hard the first line stops somebody who is scrolling' }) : null,
        pull.length ? h('span', { class: 'exp-pull', role: 'img', title: 'How much they wanted the next line, beat by beat',
          'aria-label': `Tension by beat: ${pull.join(', ')} out of 10` },
        ...pull.map(n => h('i', { class: `is-${tone(n)}`, style: { height: n * 10 + '%' } }))) : null,
        h('span', { text: [lost.length ? `Unsure at ${lost.length === 1 ? 'one point' : lost.length + ' points'}` : 'Followed everything',
          pull.length && pull[weakest] < 7 ? `weakest at beat ${weakest + 1}` : ''].filter(Boolean).join(' · ') })),
      h('p', { class: 'selectable', text: `“${heard.retold}”` }),
      lost.length > 0 && h('ul', null, ...lost.map(text => h('li', { class: 'selectable', text }))));
  }

  /** A study's script: its beats, each with its headline, the spoken line and the one change in the picture. */
  function paintStudyScript() {
    const summary = h('div', { class: 'exp-film-head' });
    const paintSummary = () => summary.replaceChildren(
      h('strong', { text: storyboard.workingTitle || storyboard.topic }),
      h('span', { class: 'num', text: `${storyboard.scenes.length} beats · about ${Math.round(storyboard.estimatedDurationSec)} s · ${storyboard.wordCount} words` }));
    const row = (beat, idx) => {
      const problem = h('p', { class: 'exp-validation', role: 'status', text: sceneError(beat) });
      const area = (key, label, placeholder, maxLength) => {
        const control = h('textarea', { class: `input exp-line__${key === 'visualCue' ? 'show' : key}`, rows: 1, maxLength, placeholder,
          'aria-label': `Beat ${idx + 1}, ${label}`, value: beat[key] || '' });
        control.oninput = () => {
          beat[key] = control.value;
          if (key === 'narration') { delete storyboard.listener; listener.replaceChildren(); if (!idx) clearVoice(); }
          setText(problem, sceneError(beat));
          editScript();
          paintSummary();
        };
        return control;
      };
      return h('li', { class: 'exp-line exp-line--beat' },
        h('span', { class: 'exp-line__no num', text: String(idx + 1) }),
        h('div', { class: 'exp-line__heads' }, area('headline', 'headline', 'Headline', 42), area('subtext', 'second line', 'Second line (optional)', 36)),
        area('narration', 'narration', 'What the voice says', 400),
        area('visualCue', 'picture', 'What happens to the object', 900),
        problem);
    };
    const look = h('select', { class: 'input', id: 'exp-study-look' }, ...STUDY_LOOKS.map(([value, text]) => h('option', { value, text })));
    look.value = { dark: 'night', light: 'paper' }[storyboard.studyLook] || storyboard.studyLook || 'night';
    look.onchange = () => { storyboard.studyLook = look.value; changed(); };
    const listener = h('div', null, listenerNote(storyboard.listener));
    const facts = storyboard.facts || [];
    paintSummary();
    scriptStage.replaceChildren(summary, listener,
      h('div', { class: 'exp-line exp-line--beat exp-line--head', 'aria-hidden': 'true' }, h('span'), h('span', { text: 'On screen' }), h('span', { text: 'Narration' }), h('span', { text: 'Picture' })),
      h('ol', { class: 'exp-lines' }, ...storyboard.scenes.map(row)),
      h('div', { class: 'exp-film-more' },
        h('label', { class: 'exp-study-look' }, h('span', { text: 'Colours' }), look),
        facts.length > 0 && factList(facts)));
  }

  function factList(facts) {
    const sources = factSources(facts);
    return h('details', null, h('summary', { text: `${facts.length} facts from ${sources.length} sources` }),
      h('ul', null, ...facts.map(fact => h('li', null, h('span', { class: 'selectable', text: fact.claim }),
        ...factSources([fact]).map(url => h('button', { type: 'button', class: 'exp-source', title: url,
          text: new URL(url).hostname.replace(/^www\./, ''),
          onClick: () => void api.openExternal(url).catch(err => toast(errorMessage(err), { kind: 'error' })) }))))));
  }

  /** A film's script: one compact row per spoken line, with what the viewer sees next to it. */
  function paintFilmScript() {
    const summary = h('div', { class: 'exp-film-head' });
    const paintSummary = () => summary.replaceChildren(
      h('strong', { text: storyboard.workingTitle || storyboard.topic }),
      h('span', { class: 'num', text: `${storyboard.scenes.length} lines · about ${Math.round(storyboard.estimatedDurationSec)} s · ${storyboard.wordCount} words` }));
    const edited = () => { editScript(); paintSummary(); };

    const row = (line, idx) => {
      const problem = h('p', { class: 'exp-validation', role: 'status', text: sceneError(line) });
      const area = (key, label, placeholder, maxLength) => {
        const control = h('textarea', { class: `input exp-line__${key}`, rows: 1, maxLength, placeholder,
          'aria-label': `Line ${idx + 1}, ${label}`, value: line[key] || '' });
        control.oninput = () => {
          line[key] = control.value;
          setText(problem, sceneError(line));
          edited();
        };
        return control;
      };
      const change = (label, iconName, run, disabled) => {
        const control = iconButton({ icon: iconName, label: `${label} line ${idx + 1}`, size: 'sm', ghost: true, onClick: () => {
          const next = run() ?? idx;
          if (!idx || !next) clearVoice();
          edited();
          paintFilmScript();
          list.querySelectorAll('.exp-line')[Math.min(next, storyboard.scenes.length - 1)]?.querySelector('textarea').focus();
        } });
        control.disabled = !!disabled;
        return control;
      };
      const { scenes } = storyboard;
      const move = to => () => { scenes.splice(to, 0, scenes.splice(idx, 1)[0]); return to; };
      return h('li', { class: 'exp-line' },
        h('span', { class: 'exp-line__no num', text: String(idx + 1) }),
        area('narration', 'narration', 'What the narrator says', 400),
        area('show', 'picture', 'What the viewer sees', 600),
        h('div', { class: 'exp-line__tools' },
          change('Move up', 'arrow-up', move(idx - 1), idx === 0),
          change('Move down', 'arrow-down', move(idx + 1), idx === scenes.length - 1),
          change('Add a line after', 'plus', () => { scenes.splice(idx + 1, 0, newLine()); return idx + 1; }, scenes.length >= 45),
          change('Remove', 'trash', () => { scenes.splice(idx, 1); return Math.max(0, idx - 1); }, scenes.length <= 3)),
        problem);
    };
    const list = h('ol', { class: 'exp-lines' }, ...storyboard.scenes.map(row));

    const facts = storyboard.facts || [];
    const notes = h('textarea', { class: 'input', rows: 4, maxLength: 4000, value: storyboard.directorNotes || '',
      'aria-label': 'Notes for the director' });
    notes.oninput = () => { storyboard.directorNotes = notes.value; changed(); };
    paintSummary();
    scriptStage.replaceChildren(summary,
      h('div', { class: 'exp-line exp-line--head', 'aria-hidden': 'true' }, h('span'), h('span', { text: 'Narration' }), h('span', { text: 'Picture' })),
      list,
      h('div', { class: 'exp-film-more' },
        facts.length > 0 && factList(facts),
        h('details', null, h('summary', { text: 'Notes for the director' }), notes)));
  }

  function usesPortraitKit() {
    return form.renderMode === 'fast' && form.format !== 'long' &&
      ['3d-breakdown','zach-3d','editorial-reel','dan-koe','kurzgesagt','vox-collage'].includes(form.style) &&
      doctorState.data?.cinemaLibraries?.claudeAnimationSkills;
  }

  function paintStep3() {
    const fixed = !!storyboard?.study;
    const study = isStudy();
    styleGallery.hidden = fixed;
    renderModeGroup.parentElement.hidden = fixed || isFilm() || study;
    const native = isFilm() || study || usesPortraitKit() || (form.renderMode === 'fast' && form.style === 'cinematic-board');
    presenterSelect.parentElement.hidden = fixed || native || form.style !== 'stick-figure';
    step3Pane.querySelector('.exp-direction-note').textContent = fixed
      ? 'This project uses seven linked animations. Edit the narration and headlines in Script & Voice.'
      : study
        ? 'A gripping story on one main object. Your AI tool builds the animation, looks at its own pictures and fixes them.'
        : native && !isFilm() ? 'This renderer uses pure visuals. For a custom mechanism choose AI Motion Director.' : '';
    const look = (st, film = false) => h('button', {
      type: 'button',
      class: `exp-style-card ${film ? 'exp-style-card--film' : ''} ${form.style === st.id ? 'is-selected' : ''}`,
      'aria-pressed': String(form.style === st.id),
      onClick: () => chooseStyle(st.id)
    },
    styleVisualPreview(st),
    h('div', { class: 'exp-style-card__info' },
      h('div', { class: 'exp-style-card__top' },
        h('strong', { text: st.label }),
        form.style === st.id ? chip('Selected', { kind: 'ok' }) : null),
      h('span', { class: 'exp-style-card__ref', text: st.reference || '' }),
      h('p', { class: 'exp-style-card__hint', text: st.hint || '' })));
    const allStyles = getStyles();
    const studyCard = allStyles.find(st => st.id === 'visual-study');
    const restStyles = allStyles.filter(st => st.id !== 'visual-study');
    const open = otherLooks.open || (!isFilm() && !study);
    otherLooks.replaceChildren(h('summary', { text: 'Other looks' }), h('div', { class: 'exp-style-grid' }, restStyles.map(st => look(st))));
    otherLooks.open = open;
    styleGallery.replaceChildren(...[studyCard && look(studyCard, true), look(filmPreset(), true), otherLooks].filter(Boolean));

    const modes = (presets.renderModes || FALLBACK_PRESETS.renderModes).filter(m => m.id !== 'study');
    renderModeGroup.replaceChildren(...modes.map(m => h('button', {
      type: 'button',
      class: `exp-mode-card ${form.renderMode === m.id ? 'is-selected' : ''}`,
      'aria-pressed': String(form.renderMode === m.id),
      onClick: () => {
        if (m.id === 'study') return chooseStyle('visual-study');
        form.renderMode = m.id;
        if (storyboard) storyboard.renderMode = m.id;
        paintStep3();
        changed();
      }
    },
    h('div', { class: 'exp-mode-card__top' },
      icon(m.id === 'director' ? 'magic-wand' : 'film-slate'),
      h('strong', { text: m.label }),
      form.renderMode === m.id ? chip('Selected', { kind: 'ok' }) : null),
    h('p', { text: m.hint }))));
  }

  function paintStep4() {
    const st = currentStyle();
    const fmt = currentFormat();
    const voiceObj = allVoices().find(v => v.id === form.voiceId) || { label: form.voiceId };
    const factsCount = form.researchContext?.facts?.length || 0;
    const fixed = !!storyboard?.study;
    if (isDirected()) return paintFilmReview(fmt, voiceObj);
    const rows = [
      ['Locked Topic', form.topic.trim() || form.sourceUrl.trim() || 'Not set'],
      ['Format', `${fmt.label} (${fmt.width}×${fmt.height})`],
      ['Visual Style', fixed ? storyboard.packageOverride?.title || storyboard.topic : st.label],
      ['Render Engine', fixed ? 'Directed project' : form.renderMode === 'director' ? 'AI Motion Director (Bespoke + Auto-Verify)' : 'Style Engine (Fast & Reliable)'],
      ['Voice & Audio', `${voiceObj.label} · ${form.soundDesign}`],
      ['Language', form.language === 'hi' ? 'Hindi & Hinglish' : 'English'],
      ['Presenter', presenterSelect.parentElement.hidden ? 'Pure visuals' : presenterSelect.selectedOptions[0]?.textContent],
      ['Captions', captionSelect.selectedOptions[0]?.textContent],
      ['Quality', qualitySelect.selectedOptions[0]?.textContent],
      ['Research Grounding', fixed ? 'Project reference attached' : factsCount ? `${factsCount} research notes attached` : 'Auto-dossier on script generation'],
      ['Script Status', storyboard ? `${storyboard.scenes.length} scenes · ~${storyboard.estimatedDurationSec}s · Hook ${storyboard.hookScore?.verdict ?? '—'}/100` : 'Will auto-draft & score 5 hooks during render']
    ];
    specSummaryEl.replaceChildren(...rows.map(([k, v]) => h('div', { class: 'exp-spec-row' },
      h('span', { class: 'exp-spec-row__k', text: k }),
      h('strong', { class: 'exp-spec-row__v', text: v }))));

    const issue = validationIssue();
    specIssues.textContent = issue;
    specIssues.hidden = !issue;
    step4Pane.querySelector('.exp-cli-box').hidden = fixed && !stale();
    if (preview) {
      if (stageMockupEl.querySelector('video')?.src === preview.url) return;
      const video = h('video', { controls: true, playsInline: true, src: preview.url, 'aria-label': 'Video preview' });
      video.onerror = () => { renderStatus.textContent = 'This preview could not play. Try rebuilding it.'; };
      const list = h('div', { class: 'exp-seek' });
      const items = preview.scenes.map((scene, i) =>
        button({ label: Math.floor(scene.startSec / 60) + ':' + String(Math.floor(scene.startSec % 60)).padStart(2,'0') + '  ' + scene.headline,
          size: 'sm', variant: 'ghost', onClick: () => { video.currentTime = scene.startSec + 0.04; } }));
      list.append(...items);
      const shots = preview.scenes;
      video.ontimeupdate = () => {
        const active = shots.findLastIndex(scene => scene.startSec <= video.currentTime);
        items.forEach((item,i) => item.setAttribute('aria-pressed', String(i === active)));
      };
      stageMockupEl.replaceChildren(video, list);
    } else if (frames?.key === renderKey() && !rendering) {
      stageMockupEl.replaceChildren(
        h('p', { class: 'exp-direction-note', text: 'Select a frame to edit its scene. The full preview adds timed captions and audio.' }),
        h('div', { class: 'exp-frames' }, ...frames.images.map((src, i) => {
          const title = storyboard.scenes[i].headline;
          return h('button', { type: 'button', class: 'exp-frame', 'aria-label': 'Edit scene ' + (i+1) + ' · ' + title,
            onClick: () => {
              goToStep(2);
              const target = scriptStage.querySelectorAll('.exp-scene')[i];
              target.querySelector('textarea').focus({ preventScroll: true });
              target.scrollIntoView({ block: 'center' });
            } }, h('img', { src, alt: '' }), h('span', { text: (i+1) + '. ' + title }));
        })));
    } else {
      const repeated = !fixed && form.renderMode === 'fast' && storyboard?.scenes.filter(
        scene => ['hook_hero', 'takeaway_close'].includes(scene.visualType) && !scene.data?.parts?.length && !scene.data?.metric).length > 2;
      stageMockupEl.replaceChildren(
        h('div', { class: 'exp-empty-script' }, icon('film-slate'),
          h('h3', { text: rendering ? 'Rendering the video…' : checkingFrames ? 'Rendering scene frames…' : 'Review before saving' }),
          h('p', { text: 'Build a full preview with voice, animation and captions. Jump between scenes, then save the same MP4 without rendering twice.' }),
          !rendering && storyboard && (fixed || usesPortraitKit()) &&
            h('button', { type: 'button', class: 'btn btn--sm', text: checkingFrames ? 'Checking frames…' : 'Check scene frames',
              disabled: !!issue || checkingFrames, onClick: checkFrames }),
          repeated && h('p', { class: 'exp-validation', text: 'Several shots use headlines. Try a process, comparison or custom animation to show what happens.' })),
        ...(storyboard?.scenes || []).map((scene,i) => h('div', { class: 'exp-spec-row' },
          h('span', { text: (i+1) + '. ' + scene.headline }),
          h('small', { text: fixed ? 'Directed' : VISUAL_TYPE_LABELS[scene.visualType] }))));
    }
  }

  function paintFilmReview(fmt, voiceObj) {
    const engine = doctorState.data;
    const rows = [
      ['Topic', form.topic.trim() || form.sourceUrl.trim() || 'Not set'],
      ['Script', storyboard ? `${storyboard.scenes.length} ${isStudy() ? 'beats' : 'lines'} · about ${Math.round(storyboard.estimatedDurationSec)} s` : `Written first, then ${isStudy() ? 'animated' : 'filmed'}`],
      ['Look', `${isStudy() ? 'Visual Study' : '3D Film'} · ${fmt.width}×${fmt.height}`],
      ['Voice', `${voiceObj.label.split(' · ')[0]}${form.voiceId.startsWith('caramel:') && engine?.studioVoice && !engine.studioVoice.ready ? ' (basic voice until downloaded)' : ''}`],
      ['Sound', soundSelect.selectedOptions[0]?.textContent],
      ['Captions', captionSelect.selectedOptions[0]?.textContent],
      ['Quality', qualitySelect.selectedOptions[0]?.textContent]
    ];
    specSummaryEl.replaceChildren(...rows.map(([k, v]) => h('div', { class: 'exp-spec-row' },
      h('span', { class: 'exp-spec-row__k', text: k }), h('strong', { class: 'exp-spec-row__v', text: v || '' }))));
    const issue = validationIssue();
    specIssues.textContent = issue;
    specIssues.hidden = !issue;
    step4Pane.querySelector('.exp-cli-box').hidden = false;
    const steps = isStudy() ? [
      !storyboard && ['Story', 'Research and writing, then a first-time listener rates the opening and every line'],
      ['Voice', 'Recorded with the exact time of every word'],
      ['Animation', 'The director builds the object, checks its size, labels and movement, and looks at every beat'],
      form.quality !== 'draft' && ['Review', form.quality === 'delivery' ? 'Up to two rounds with a first-time viewer' : 'One round with a first-time viewer'],
      ['Render and sound', 'The sound of the place, effects on what happens in the picture, music that grows']
    ].filter(Boolean) : [
      !storyboard && ['Script', 'Research, writing and a fact check'],
      ['Voice', 'Every line is recorded, checked and retaken when a word is wrong'],
      ['Direction', 'The director builds each shot, looks at the pictures and fixes what is weak'],
      form.quality !== 'draft' && ['Review', form.quality === 'delivery' ? 'Two rounds with a first-time viewer' : 'One round with a first-time viewer'],
      ['Render and sound', 'Final picture, sound effects and mix']
    ].filter(Boolean);
    stageMockupEl.replaceChildren(h('div', { class: 'exp-film-steps' },
      h('strong', { text: 'What happens next' }),
      h('ol', null, ...steps.map(([name, text]) => h('li', null, h('span', { text: name }), h('small', { text })))),
      h('p', { text: `${isStudy() ? studyLength(storyboard)?.id === 'short' || (!storyboard && form.format === 'short') ? 'Expect 45 to 90 minutes.' : 'Expect 20 to 40 minutes.' : filmPreset().time || 'This takes a while.'} It runs in Jobs, so you can keep working.` })));
  }

  function validationIssue() {
    if (stale()) return 'Review your changes before rendering.';
    if (!form.topic.trim() && !form.sourceUrl.trim()) return 'Enter a topic or URL in step 1.';
    if (form.sourceUrl.trim() && !/^https?:\/\/\S+$/i.test(form.sourceUrl.trim())) return 'Enter a valid reference URL in step 1.';
    if (isFilm() && doctorState.data?.film && !doctorState.data.film.ready) return doctorState.data.film.reason;
    if (isStudyBoard(storyboard)) {
      const idx = storyboard.scenes.findIndex(beat => sceneError(beat));
      return idx >= 0 ? `Beat ${idx + 1}: ${sceneError(storyboard.scenes[idx])}` : studyError(storyboard);
    }
    if (isFilmBoard(storyboard)) {
      const idx = storyboard.scenes.findIndex(line => sceneError(line));
      return idx >= 0 ? `Line ${idx + 1}: ${sceneError(storyboard.scenes[idx])}` : filmError(storyboard, form.format);
    }
    if (storyboard) {
      const idx = storyboard.scenes.findIndex(scene => sceneError(scene));
      if (idx >= 0) return 'Scene ' + (idx + 1) + ' · ' + sceneError(storyboard.scenes[idx]);
      if (storyboard.scenes.length < 2) return 'Write at least two scenes.';
    }
    return '';
  }

  function renderKey() { return JSON.stringify([form, renderBoard(storyboard), providerPrefs]); }

  async function checkFrames() {
    if (validationIssue() || checkingFrames || rendering) return;
    const key = renderKey();
    checkingFrames = true;
    paintActionStates();
    paintStep4();
    try {
      const images = await api.explainerFrames({ ...form, provider: 'local', storyboard: renderBoard(storyboard) });
      if (renderKey() === key) frames = { images, key };
    } catch (err) {
      toast(errorMessage(err), { kind: 'error' });
    } finally {
      checkingFrames = false;
      paintStep4();
      paintActionStates();
    }
  }

  function renderOptions() {
    const local = storyboard?.study || (storyboard && form.renderMode === 'fast' && !cliFields.selection());
    const cli = local ? { provider: 'local', providerLabel: 'Local' } : cliFields.selection();
    if (!cli) return null;
    return { ...form, ...cli, topic: form.topic.trim(), sourceUrl: form.sourceUrl.trim(), notes: form.notes.trim(),
      presenter: presenterSelect.parentElement.hidden ? 'none' : form.presenter,
      seoProvider: cli.seoProvider || cli.provider, storyboard: renderBoard(storyboard) };
  }

  function discardPreview() {
    if (!preview || saving) return;
    stageMockupEl.querySelector('video')?.pause();
    void api.explainerDiscardPreview(preview.token).catch(() => {});
    preview = null;
    renderStatus.textContent = '';
    stageMockupEl.replaceChildren();
  }

  async function buildPreview() {
    const options = renderOptions();
    if (!options || validationIssue() || rendering) return;
    const key = renderKey();
    rendering = true;
    renderStatus.textContent = 'Waiting for the engine…';
    paintActionStates();
    paintStep4();
    try {
      const result = await api.explainerPreviewRender(options);
      if (key !== renderKey()) {
        await api.explainerDiscardPreview(result.token);
        renderStatus.textContent = 'Settings changed. Rebuild to preview your edits.';
        return;
      }
      preview = { ...result, key };
      renderStatus.textContent = 'Preview ready';
    } catch (err) {
      const detail = errorMessage(err);
      renderStatus.textContent = detail.includes('CANCELLED') ? 'Preview stopped.' : detail.split('\n').at(-1);
    } finally {
      rendering = false;
      previewJob = '';
      paintStep4();
      paintActionStates();
    }
  }

  async function savePreview() {
    if (saving || !preview || preview.key !== renderKey()) return;
    const result = preview;
    saving = true;
    paintActionStates();
    try {
      await api.explainerSavePreview(result.token);
      preview = null;
      renderStatus.textContent = 'Saved to Library';
      await refreshLibrary();
      navigate(hrefFor.source(result.sourceKey));
    } catch (err) {
      toast(errorMessage(err), { kind: 'error' });
    } finally {
      saving = false;
      paintActionStates();
      paintStep4();
    }
  }

  function paintActionStates() {
    const writer = cliFields.selection({ writingOnly: true });
    const hasInput = Boolean(form.topic.trim() || form.sourceUrl.trim());
    writerNote.textContent = writer ? 'Writes with ' + writer.providerLabel : 'Choose an AI tool in step 4 or write your own script.';
    draftRun.hidden = !drafting;
    researchBtn.disabled = researching || !writer;
    step1DraftNowBtn.disabled = drafting || !writer || !hasInput;
    draftBtn.disabled = drafting || !writer || !hasInput;
    previewVoiceBtn.disabled = previewingVoice;
    generateBtn.disabled = renderBtn.disabled = filmBtn.disabled =
      !!(submitting || checkingFrames || rendering || saving || drafting || validationIssue() || !renderOptions());
    cancelBtn.hidden = !rendering;
    cancelBtn.disabled = !previewJob;
    saveBtn.disabled = saving;
    saveBtn.hidden = !preview;
    filmBtn.hidden = !isDirected();
    filmBtn.querySelector('.btn__label')?.replaceChildren(isStudy() ? 'Create video' : 'Create film');
    generateBtn.hidden = renderBtn.hidden = isDirected() || !!preview || rendering;
  }

  function paintAll() {
    paintStepper();
    paintStep1();
    paintSelects();
    paintStep2();
    paintStep3();
    paintHealth();
    changed();
    paintStep4();
  }

  /* ───────── Async Actions ───────── */

  async function loadPresets() {
    if (presetsLoaded) return;
    try {
      const data = await api.explainerPresets();
      if (data && Array.isArray(data.categories) && data.formats) {
        presets = data;
        presetsLoaded = true;
        paintAll();
      }
    } catch { /* fallback presets active */ }
  }

  async function runDoctor() {
    doctorState = { status: 'loading', data: doctorState.data };
    paintHealth();
    setBusy(refreshHealthBtn, true, 'Checking…');
    try {
      const data = await api.explainerDoctor();
      doctorState = { status: 'ready', data };
      paintSelects();
      paintStep3();
      paintStep4();
    } catch {
      doctorState = { status: 'error', data: null };
    } finally {
      setBusy(refreshHealthBtn, false);
      paintHealth();
    }
  }

  async function doResearch() {
    const cli = cliFields.selection({ writingOnly: true });
    if (!cli?.provider) { toast('Connect an AI CLI in Step 4 or Settings first.', { kind: 'error' }); return; }
    researching = true;
    setBusy(researchBtn, true, 'Finding topics… about 2 min');
    paintActionStates();
    try {
      const { category, format, language } = form;
      const res = await api.explainerResearchTopics({
        provider: cli.provider,
        seoProvider: cli.seoProvider || cli.provider,
        category: form.category,
        format: form.format,
        style: form.style,
        theme: form.style,
        renderMode: form.renderMode,
        language: form.language,
        voiceId: form.voiceId,
        recentTitles: recentTitles(state.clips)
      });
      if (category !== form.category || format !== form.format || language !== form.language) return;
      researchItems = res.topics || [];
      researchSources = res.sourcesUsed || [];
      selectedIdeaIndex = -1;
      if (!researchItems.length) toast('No ideas came back. Enter your own topic.', { kind: 'info' });
      paintStep1();
      remember();
    } catch (err) {
      toast(errorMessage(err), { kind: 'error' });
    } finally {
      researching = false;
      setBusy(researchBtn, false);
      paintActionStates();
    }
  }

  async function doPreviewVoice() {
    clearVoice();
    const version = voiceVersion;
    previewingVoice = true;
    setBusy(previewVoiceBtn, true, 'Synthesizing…');
    paintActionStates();
    try {
      const sampleText = storyboard?.scenes?.[0]?.narration || '';
      const result = await api.explainerPreviewVoice({
        voiceId: form.voiceId,
        language: form.language,
        format: form.format,
        topic: form.topic.trim(),
        text: sampleText
      });
      if (version !== voiceVersion) return;
      audioUrl = previewAudio(result.audioDataUrl);
      const audio = h('audio', { controls: true, src: audioUrl, class: 'exp-audio-el', 'aria-label': 'Voice sample' });
      audio.onerror = () => {
        if (version === voiceVersion) toast('Could not play this voice sample. Try another voice.', { kind: 'error' });
      };
      voiceAudioSlot.hidden = false;
      voiceAudioSlot.replaceChildren(chip(`${result.engine} · ${result.durationSec}s`, { kind: 'ok' }), audio);
      if (activeStep === 2 && !el.hidden) void audio.play().catch(() => {});
    } catch (err) {
      toast(errorMessage(err), { kind: 'error' });
    } finally {
      previewingVoice = false;
      setBusy(previewVoiceBtn, false);
      paintActionStates();
    }
  }

  async function doDraftScript() {
    const cli = cliFields.selection({ writingOnly: true });
    if (!cli?.provider) { toast('Connect an AI CLI in Step 4 or Settings first.', { kind: 'error' }); return; }
    if (!form.topic.trim() && !form.sourceUrl.trim()) {
      toast('Enter a topic first.', { kind: 'info' });
      goToStep(1);
      return;
    }
    if (drafting || (storyboard && !window.confirm('Replace this script when the new one is ready?'))) return;
    const before = JSON.stringify(renderBoard(storyboard));
    const startedAt = Date.now();
    drafting = true;
    setText(draftStep, 'Starting the writer');
    const tick = () => setText(draftTime, minutesText(Date.now() - startedAt));
    tick();
    draftClock = setInterval(tick, 1000);
    setBusy(draftBtn, true, 'Writing…');
    setBusy(step1DraftNowBtn, true, 'Writing…');
    paintActionStates();
    try {
      const requested = draftInputs();
      const draft = await api.explainerDraftScript({
        topic: form.topic.trim(),
        sourceUrl: form.sourceUrl.trim(),
        notes: form.notes.trim(),
        ...(form.researchContext && { researchContext: form.researchContext }),
        category: form.category,
        format: form.format,
        style: form.style,
        theme: form.style,
        renderMode: form.renderMode,
        presenter: form.presenter,
        soundDesign: form.soundDesign,
        language: form.language,
        voiceId: form.voiceId,
        captions: form.captions,
        quality: form.quality,
        recentTitles: recentTitles(state.clips),
        provider: cli.provider,
        seoProvider: cli.seoProvider || cli.provider
      });
      if (draftInputs() !== requested || before !== JSON.stringify(renderBoard(storyboard))) {
        toast('Your inputs changed while the script was written. Write it again to use them.', { kind: 'info' });
        return;
      }
      clearVoice();
      storyboard = draft;
      if (storyboard.researchDossier && !form.researchContext && !isDirected()) {
        form.researchContext = storyboard.researchDossier;
      }
      scriptKey = draftInputs();
      toast('The script is ready.', { kind: 'ok' });
    } catch (err) {
      const message = errorMessage(err);
      if (!message.includes('CANCELLED')) toast(message, { kind: 'error' });
    } finally {
      drafting = false;
      clearInterval(draftClock);
      setBusy(draftBtn, false);
      setBusy(step1DraftNowBtn, false);
      paintAll(); // the buttons got their old labels back
    }
  }

  async function doGenerate(control) {
    const options = renderOptions();
    if (!options || validationIssue()) return;
    submitting = true;
    setBusy(control, true, 'Starting…');
    paintActionStates();
    try {
      const id = startExplainerJob(options);
      if (id) {
        navigate(hrefFor.jobs(id));
      }
    } finally {
      submitting = false;
      setBusy(control, false);
      paintActionStates();
    }
  }

  paintAll();
  restoring = false;
  paintHealth();
  api.onExplainerStatus((task, line) => { if (task === 'script' && drafting) setText(draftStep, line); });
  api.onExplainerPreviewStarted(id => {
    if (rendering) { previewJob = id; paintActionStates(); }
  });

  return {
    el,
    leave() {
      voiceAudioSlot.querySelector('audio')?.pause();
      stageMockupEl.querySelector('video')?.pause();
    },
    enter() {
      if (state.explainerPrefill) {
        const prefill = state.explainerPrefill;
        set({ explainerPrefill: null });
        loadProject(prefill, prefill.storyboard ? 2 : 1);
      }
      void scanTools();
      paintAll();
      void loadPresets();
      if (doctorState.status === 'idle') void runDoctor();
      if (!introduced) {
        if (storyboard && !storyboard.hookScore) scheduleScore();
        introduced = true;
        stagger([stepperEl, step1Pane]);
      }
    },
    refresh() {
      void scanTools();
      void runDoctor();
    }
  };
}
