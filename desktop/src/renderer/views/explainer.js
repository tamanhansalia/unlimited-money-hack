// Explainer Studio v3: Clean 4-Step Guided Workspace
// Step 1: Topic & Research (Last30Days + Locked Research Dossier — eliminates topic/script drift!)
// Step 2: Script & Voice (yt-script 5-hook scorer + Humanizer + VoiceStudio/Kokoro live voice preview)
// Step 3: Visual Style & Director (7 full-bleed YouTube styles + Fast Style Engine vs AI Motion Director)
// Step 4: Review & Render (Spec check, AI CLI selector, 1-click Shorts / 16:9 generation)

import { h, icon, setText, stagger } from '../core/dom.js';
import { state } from '../core/store.js';
import { api, errorMessage } from '../core/api.js';
import { toast } from '../core/toast.js';
import { button, chip, setBusy, spinner } from '../core/components.js';
import { startExplainerJob } from '../core/jobs.js';
import { hrefFor, navigate } from '../core/router.js';
import { createCliFields } from './cli-fields.js';
import { readGenerationSettings } from '../core/generation-settings.js';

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
  categories: [
    { id: 'ai', label: 'AI & Agents', hint: 'LLMs, agents, workflows', defaultStyle: 'stick-figure', niche: 'AI and machine learning explainers' },
    { id: 'tech', label: 'Tech & Software', hint: 'Systems, code, developer tools', defaultStyle: 'fireship-tech', niche: 'Tech and software engineering explainers' },
    { id: 'finance', label: 'Finance & Markets', hint: 'Markets, investing, compounding', defaultStyle: 'cinematic-board', niche: 'Finance, investing and economics explainers' },
    { id: 'explainer', label: 'General Explainer', hint: 'Science, business, how things work', defaultStyle: 'stick-figure', niche: 'Visual educational explainers' }
  ],
  formats: {
    short: { id: 'short', label: 'Short · 9:16 (1–2 min)', hint: '1080×1920 · 60–115s · 8–12 cinematic story beats', width: 1080, height: 1920, targetSeconds: 78 },
    quick: { id: 'quick', label: 'Quick · 9:16', hint: '1080×1920 · 18–32s · 4–5 snappy scenes', width: 1080, height: 1920, targetSeconds: 24 },
    long: { id: 'long', label: 'YouTube · 16:9', hint: '1920×1080 · 2–3 min + Chapters', width: 1920, height: 1080, targetSeconds: 130 }
  },
  styles: [
    { id: 'editorial-reel', label: 'Editorial Story Reel', reference: 'Viral Finance / Tech Reels', hint: 'Warm beige giant animated pie charts, zoomed news clippings with orange highlighter & dark-studio 3D objects', bg: '#E4DFD3', surface: '#FFFFFF', accent: '#F06A00', secondary: '#1D2430', tertiary: '#2563EB', text: '#17191E', mode: 'light' },
    { id: 'zach-3d', label: '3D What-If (Zack D. / Afterhour)', reference: 'Zack D. Films · Three.js 3D', hint: 'Real Three.js 3D WebGL worlds with cartoon characters, slow-mo impacts, sparks, red force ripples & bold captions', bg: '#2B78D6', surface: '#141C2E', accent: '#EF4444', secondary: '#38BDF8', tertiary: '#FBBF24', text: '#FFFFFF', mode: 'dark' },
    { id: 'stick-figure', label: 'Stick-Figure Explainer', reference: 'Casually Explained · Viral Stickman', hint: 'Full-body animated cartoon stickman, articulated IK arms, hand-drawn props & bold captions', bg: '#F7F3E9', surface: '#FFFFFF', accent: '#E0392F', secondary: '#2F63C9', tertiary: '#F2B52A', text: '#18181B', mode: 'light' },
    { id: 'cinematic-board', label: 'Cinematic Evidence Wall', reference: 'MagnatesMedia · Fern · cinematic-skill', hint: 'Dark cork documentary wall, radial spotlight, yellow cold-open tape, red string & pen circles', bg: '#1B1612', surface: '#EAE3D2', accent: '#E5C21B', secondary: '#C8232C', tertiary: '#47A8BD', text: '#F5EFE4', mode: 'dark' },
    { id: 'vox-collage', label: 'Vox / Johnny Harris', reference: 'Vox · Johnny Harris Documentary', hint: 'Warm cream archival paper desk, torn cut-outs, yellow marker highlighter & red yarn', bg: '#F1E6D0', surface: '#FBF7EE', accent: '#B8312A', secondary: '#F2C230', tertiary: '#1D4ED8', text: '#14213D', mode: 'light' },
    { id: 'kurzgesagt', label: 'Kurzgesagt Vector', reference: 'Kurzgesagt – In a Nutshell', hint: 'Deep twilight cosmic worlds, glowing flat-vector planets, elastic scaling & clean pill tags', bg: '#0B1026', surface: '#161F42', accent: '#38BDF8', secondary: '#F472B6', tertiary: '#FBBF24', text: '#F8FAFC', mode: 'dark' },
    { id: 'dan-koe', label: 'Dan Koe Line-Art', reference: 'Dan Koe · Editorial Minimalist Reels', hint: 'Stark obsidian & ivory canvas where a dot grows into branching hairline geometric trees', bg: '#09090B', surface: '#141418', accent: '#F5F3EE', secondary: '#E11D48', tertiary: '#38BDF8', text: '#F5F3EE', mode: 'dark' },
    { id: 'fireship-tech', label: 'Fireship Kinetic Tech', reference: 'Fireship · Linear · Apple Launch', hint: 'Dark carbon kinetic typography slams, syntax code diffs, glowing neon curves & motion blur', bg: '#05080F', surface: '#0E1729', accent: '#38BDF8', secondary: '#10B981', tertiary: '#A78BFA', text: '#F8FAFC', mode: 'dark' },
    { id: '3d-breakdown', label: '3D Isometric Breakdown', reference: 'Zack D. Films · Hardware Teardown', hint: 'True CSS 3D isometric stacked layers separating in Z-depth with animated numbered leader pins', bg: '#080B14', surface: '#141D33', accent: '#A78BFA', secondary: '#38BDF8', tertiary: '#F59E0B', text: '#F8FAFC', mode: 'dark' }
  ],
  renderModes: [
    { id: 'fast', label: 'Style Engine (Fast)', hint: 'Full-bleed motion engine + Whisper word sync (~40s render, zero broken frames)' },
    { id: 'director', label: 'AI Motion Director', hint: 'Your AI CLI codes custom topic-specific HyperFrames scenes + auto-verifies via check' }
  ],
  presenters: [
    { id: 'explainer-guy', label: 'Full-Stage Character' },
    { id: 'orb-bot', label: 'Studio Bot Mascot' },
    { id: 'none', label: 'Pure Visuals' }
  ],
  soundDesigns: [
    { id: 'studio', label: 'Studio Mix (SFX + Ambient Bed)' },
    { id: 'sfx-only', label: 'Transition SFX Only' },
    { id: 'voice-only', label: 'Voiceover Only' }
  ],
  voices: [
    { id: 'kokoro:blend:liora', label: 'Liora · Velvety Conversational Female (Grok-Style Neural)', language: 'en' },
    { id: 'kokoro:blend:eve', label: 'Eve · Silky Warm British Female (Grok-Style Neural)', language: 'en' },
    { id: 'kokoro:blend:nova', label: 'Nova · Crisp Magnetic Female Storyteller (Neural)', language: 'en' },
    { id: 'voicestudio:default', label: 'VoiceStudio · Active / Cloned Voice (Auto)', language: 'en' },
    { id: 'kokoro:am_michael', label: 'Michael · Studio Narrator (Local Neural)', language: 'en' },
    { id: 'kokoro:am_fenrir', label: 'Fenrir · Deep Documentary (Local Neural)', language: 'en' },
    { id: 'kokoro:am_adam', label: 'Adam · Viral Shorts Host (Local Neural)', language: 'en' },
    { id: 'kokoro:af_heart', label: 'Heart · Warm Editorial (Local Neural)', language: 'en' },
    { id: 'kokoro:af_bella', label: 'Bella · Energetic Explainer (Local Neural)', language: 'en' },
    { id: 'kokoro:bm_george', label: 'George · British Editorial (Local Neural)', language: 'en' },
    { id: 'kokoro:hm_omega', label: 'Omega · Hindi / Hinglish Male (Local Neural)', language: 'hi' },
    { id: 'kokoro:hf_alpha', label: 'Alpha · Hindi / Hinglish Female (Local Neural)', language: 'hi' }
  ],
  captions: [
    { id: 'kinetic', label: 'Kinetic Pop (1–3 Words)' },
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
  { id: 1, title: 'Topic & Research', sub: 'Lock topic + Last30Days facts' },
  { id: 2, title: 'Script & Voice', sub: '5 hooks, scenes & live voice test' },
  { id: 3, title: 'Visual Style', sub: '7 YouTube styles & Director mode' },
  { id: 4, title: 'Render Video', sub: 'Spec check & export MP4' }
];

function hookBandTone(band) {
  if (band === 'STRONG') return 'ok';
  if (band === 'WORKABLE') return 'warn';
  return 'bad';
}

function styleVisualPreview(st) {
  // Pure CSSOM miniature thumbnail representing each real YouTube visual style (zero CSP string styles!)
  const frameStyle = { background: st.bg, color: st.text, borderColor: st.accent };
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
  let storyboard = null;
  let drafting = false;
  let researching = false;
  let previewingVoice = false;
  let voicePreview = null;
  let submitting = false;
  let introduced = false;

  const form = {
    category: 'ai',
    format: 'short',
    style: 'editorial-reel',
    renderMode: 'fast',
    presenter: 'explainer-guy',
    soundDesign: 'studio',
    language: 'en',
    voiceId: 'kokoro:blend:liora',
    captions: 'kinetic',
    quality: 'looks',
    topic: '',
    sourceUrl: '',
    notes: '',
    researchContext: null
  };

  function getStyles() {
    return Array.isArray(presets.styles) && presets.styles.length ? presets.styles : FALLBACK_PRESETS.styles;
  }

  function currentStyle() {
    return getStyles().find(s => s.id === form.style) || getStyles()[0];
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
      h('p', { class: 'page-sub', text: '4-step studio for topic-locked YouTube Shorts & explainers with 7 visual styles, Last30Days research & studio voices.' })),
    h('div', { class: 'exp-head__right' }, healthSlot, voiceStudioBtn, refreshHealthBtn));

  /* ───────── 4-Step Studio Stepper Bar ───────── */

  const stepperEl = h('nav', { class: 'exp-stepper', 'aria-label': 'Explainer workflow steps' });

  function goToStep(stepNum) {
    activeStep = Math.max(1, Math.min(4, stepNum));
    paintAll();
  }

  /* ───────── STEP 1: Topic & Last30Days Research ───────── */

  const catGroup = h('div', { class: 'exp-cats', role: 'group', 'aria-label': 'Category' });
  const formatGroup = h('div', { class: 'seg exp-formats', role: 'group', 'aria-label': 'Video format' });
  const topicInput = h('textarea', {
    class: 'input exp-topic', id: 'exp-topic', rows: 2,
    placeholder: 'Enter an exact topic (e.g. Why Nubank built an MCP server for AI agents) or pick a Last30Days trend below'
  });
  const sourceUrlInput = h('input', {
    class: 'input', id: 'exp-source-url', type: 'url',
    placeholder: 'Optional: paste an X post, GitHub repo, or article URL to analyze & explain'
  });
  const notesInput = h('textarea', {
    class: 'input exp-notes', id: 'exp-notes', rows: 2,
    placeholder: 'Optional creator angle or facts you want included in the script…'
  });

  const researchBtn = button({
    label: 'Scout Last30Days Trends', icon: 'magnifying-glass', variant: 'primary', size: 'sm',
    onClick: () => void doResearch()
  });
  const ideasWrap = h('div', { class: 'exp-ideas', hidden: true });
  const dossierWrap = h('div', { class: 'exp-dossier', hidden: true });

  const step1NextBtn = button({
    label: 'Next: Script & Voice', icon: 'arrow-right', variant: 'primary',
    onClick: () => {
      if (!form.topic.trim() && !form.sourceUrl.trim()) {
        toast('Enter a topic, pick a Last30Days idea, or paste a source URL first.', { kind: 'info' });
        topicInput.focus();
        return;
      }
      goToStep(2);
    }
  });
  const step1DraftNowBtn = button({
    label: 'Draft Script Now', icon: 'sparkle', variant: 'ghost',
    onClick: () => {
      if (!form.topic.trim() && !form.sourceUrl.trim()) {
        toast('Enter a topic or pick a Last30Days idea first.', { kind: 'info' });
        topicInput.focus();
        return;
      }
      goToStep(2);
      void doDraftScript();
    }
  });

  const step1Pane = h('section', { class: 'exp-pane surface' },
    h('div', { class: 'exp-pane__head' },
      h('div', null,
        h('span', { class: 'exp-kicker', text: 'STEP 1 OF 4 · LOCK TOPIC & FACTS' }),
        h('h2', { class: 'exp-pane__title', text: 'Pick a verified Last30Days topic or enter your own' })),
      researchBtn),
    h('div', { class: 'exp-row-split' },
      h('div', { class: 'field' }, h('span', { class: 'field__label', text: 'Category' }), catGroup),
      h('div', { class: 'field' }, h('span', { class: 'field__label', text: 'Output Format (locked)' }), formatGroup)),
    ideasWrap,
    h('div', { class: 'field' },
      h('label', { class: 'field__label', for: 'exp-topic', text: 'Locked Video Topic' }),
      topicInput),
    dossierWrap,
    h('div', { class: 'exp-row-split' },
      h('div', { class: 'field' },
        h('label', { class: 'field__label', for: 'exp-source-url', text: 'Reference URL (optional)' }),
        sourceUrlInput),
      h('div', { class: 'field' },
        h('label', { class: 'field__label', for: 'exp-notes', text: 'Key angle or facts (optional)' }),
        notesInput)),
    h('div', { class: 'exp-pane__foot' }, step1DraftNowBtn, step1NextBtn));

  /* ───────── STEP 2: Script, Hooks & Voice Preview ───────── */

  const lockedBanner = h('div', { class: 'exp-locked-banner' });
  const langSelect = h('select', { class: 'select', id: 'exp-lang' },
    h('option', { value: 'en', text: 'English' }),
    h('option', { value: 'hi', text: 'Hindi & Hinglish' }));
  const voiceSelect = h('select', { class: 'select', id: 'exp-voice' });
  const soundSelect = h('select', { class: 'select', id: 'exp-sound' });

  const previewVoiceBtn = button({
    label: 'Preview Voice', icon: 'speaker-high', variant: 'ghost', size: 'sm',
    onClick: () => void doPreviewVoice()
  });
  const voiceAudioSlot = h('div', { class: 'exp-voice-player', hidden: true });

  const draftBtn = button({
    label: 'Draft Topic-Locked Script & 5 Hooks', icon: 'sparkle', variant: 'primary',
    onClick: () => void doDraftScript()
  });
  const scriptStage = h('div', { class: 'exp-script-stage' });

  const step2BackBtn = button({ label: 'Back', icon: 'arrow-left', variant: 'ghost', onClick: () => goToStep(1) });
  const step2NextBtn = button({ label: 'Next: Choose Visual Style', icon: 'arrow-right', variant: 'primary', onClick: () => goToStep(3) });

  const step2Pane = h('section', { class: 'exp-pane surface' },
    h('div', { class: 'exp-pane__head' },
      h('div', null,
        h('span', { class: 'exp-kicker', text: 'STEP 2 OF 4 · SCRIPT, HOOKS & STUDIO VOICE' }),
        h('h2', { class: 'exp-pane__title', text: 'Generate script & test your narrator voice' })),
      draftBtn),
    lockedBanner,
    h('div', { class: 'exp-voice-box' },
      h('div', { class: 'exp-voice-box__head' },
        h('strong', { text: 'Studio Narration & Sound Design' }),
        previewVoiceBtn),
      h('div', { class: 'exp-grid-3' },
        h('div', { class: 'field' }, h('label', { class: 'field__label', for: 'exp-voice', text: 'Voice (VoiceStudio → Local Kokoro)' }), voiceSelect),
        h('div', { class: 'field' }, h('label', { class: 'field__label', for: 'exp-lang', text: 'Language' }), langSelect),
        h('div', { class: 'field' }, h('label', { class: 'field__label', for: 'exp-sound', text: 'Sound design' }), soundSelect)),
      voiceAudioSlot),
    scriptStage,
    h('div', { class: 'exp-pane__foot' }, step2BackBtn, step2NextBtn));

  /* ───────── STEP 3: Visual Style Gallery & Director Mode ───────── */

  const styleGallery = h('div', { class: 'exp-style-grid', role: 'group', 'aria-label': 'YouTube production style' });
  const renderModeGroup = h('div', { class: 'exp-mode-grid', role: 'group', 'aria-label': 'Rendering engine mode' });
  const presenterSelect = h('select', { class: 'select', id: 'exp-presenter' });
  const captionSelect = h('select', { class: 'select', id: 'exp-captions' });
  const qualitySelect = h('select', { class: 'select', id: 'exp-quality' });

  const step3BackBtn = button({ label: 'Back', icon: 'arrow-left', variant: 'ghost', onClick: () => goToStep(2) });
  const step3NextBtn = button({ label: 'Next: Review & Render', icon: 'arrow-right', variant: 'primary', onClick: () => goToStep(4) });

  const step3Pane = h('section', { class: 'exp-pane surface' },
    h('div', { class: 'exp-pane__head' },
      h('div', null,
        h('span', { class: 'exp-kicker', text: 'STEP 3 OF 4 · VISUAL DIRECTION' }),
        h('h2', { class: 'exp-pane__title', text: 'Choose a YouTube motion style (zero generic boxes)' }))),
    styleGallery,
    h('div', { class: 'field' },
      h('span', { class: 'field__label', text: 'Animation Engine Mode' }),
      renderModeGroup),
    h('div', { class: 'exp-grid-3' },
      h('div', { class: 'field' }, h('label', { class: 'field__label', for: 'exp-presenter', text: 'On-stage host' }), presenterSelect),
      h('div', { class: 'field' }, h('label', { class: 'field__label', for: 'exp-captions', text: 'Word-synced captions' }), captionSelect),
      h('div', { class: 'field' }, h('label', { class: 'field__label', for: 'exp-quality', text: 'Render quality' }), qualitySelect)),
    h('div', { class: 'exp-pane__foot' }, step3BackBtn, step3NextBtn));

  /* ───────── STEP 4: Review Spec & Render ───────── */

  const cliFields = createCliFields({
    generationId: 'exp-cli',
    seoId: 'exp-seo',
    onUpdate: () => paintActionStates()
  });
  cliFields.setValues({
    provider: saved.provider || 'antigravity',
    seoProvider: saved.seoProvider || ''
  });
  const specSummaryEl = h('div', { class: 'exp-spec-grid' });
  const stageMockupEl = h('div', { class: 'exp-stage-preview' });
  const step4BackBtn = button({ label: 'Back', icon: 'arrow-left', variant: 'ghost', onClick: () => goToStep(3) });
  const generateBtn = button({
    label: 'Generate Explainer Video', icon: 'play', variant: 'primary',
    onClick: () => void doGenerate()
  });

  const step4Pane = h('section', { class: 'exp-pane surface' },
    h('div', { class: 'exp-pane__head' },
      h('div', null,
        h('span', { class: 'exp-kicker', text: 'STEP 4 OF 4 · FINAL SPEC & EXPORT' }),
        h('h2', { class: 'exp-pane__title', text: 'Confirm your production spec & render MP4' }))),
    h('div', { class: 'exp-review-layout' },
      h('div', { class: 'exp-review-left' },
        specSummaryEl,
        h('div', { class: 'exp-cli-box' },
          h('div', { class: 'exp-voice-box__head' },
            h('strong', { class: 'exp-cli-box__title', text: 'Local AI CLIs (Default: Antigravity · Gemini Neon XHigh)' }),
            cliFields.rescan),
          h('div', { class: 'exp-row-split' }, cliFields.generation, cliFields.seo),
          cliFields.notice)),
      stageMockupEl),
    h('div', { class: 'exp-pane__foot' }, step4BackBtn, generateBtn));

  const body = h('div', { class: 'exp-body' }, stepperEl, step1Pane, step2Pane, step3Pane, step4Pane);
  const el = h('section', { class: 'page exp', 'aria-labelledby': 'exp-title' }, header, body);

  /* ───────── Input Events ───────── */

  topicInput.addEventListener('input', () => {
    const nextTopic = topicInput.value;
    if (nextTopic.trim() !== form.topic.trim()) {
      form.topic = nextTopic;
      // If user edits the topic manually away from a clicked Last30Days suggestion, clear stale dossier & script!
      if (selectedIdeaIndex >= 0 && researchItems[selectedIdeaIndex]?.topic !== nextTopic.trim()) {
        selectedIdeaIndex = -1;
        form.researchContext = null;
      }
      if (storyboard && storyboard.topic !== nextTopic.trim()) {
        storyboard = null;
      }
      paintAll();
    }
  });
  sourceUrlInput.addEventListener('input', () => { form.sourceUrl = sourceUrlInput.value; paintActionStates(); });
  notesInput.addEventListener('input', () => { form.notes = notesInput.value; });
  langSelect.addEventListener('change', () => {
    form.language = langSelect.value;
    const match = allVoices().find(v => v.language === form.language && !v.id.startsWith('voicestudio:')) || allVoices()[0];
    if (match && !form.voiceId.startsWith('voicestudio:')) form.voiceId = match.id;
    paintSelects();
  });
  voiceSelect.addEventListener('change', () => { form.voiceId = voiceSelect.value; voicePreview = null; paintVoicePlayer(); });
  soundSelect.addEventListener('change', () => { form.soundDesign = soundSelect.value; });
  presenterSelect.addEventListener('change', () => { form.presenter = presenterSelect.value; paintStep4(); });
  captionSelect.addEventListener('change', () => { form.captions = captionSelect.value; paintStep4(); });
  qualitySelect.addEventListener('change', () => { form.quality = qualitySelect.value; paintStep4(); });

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

  function paintHealth() {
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
    const categories = presets.categories || FALLBACK_PRESETS.categories;
    catGroup.replaceChildren(...categories.map(cat => h('button', {
      type: 'button',
      class: 'exp-cat',
      'aria-pressed': String(form.category === cat.id),
      onClick: () => {
        if (form.category === cat.id) return;
        form.category = cat.id;
        if (cat.defaultStyle) form.style = cat.defaultStyle;
        // Clear old category research cards so stale topics never linger across categories
        researchItems = [];
        researchSources = [];
        selectedIdeaIndex = -1;
        paintAll();
      }
    }, icon(CATEGORY_ICONS[cat.id] || 'sparkle'), h('span', { text: cat.label }))));

    const formats = Object.values(presets.formats || FALLBACK_PRESETS.formats);
    formatGroup.replaceChildren(...formats.map(f => h('button', {
      type: 'button',
      class: 'seg__item',
      'aria-pressed': String(form.format === f.id),
      title: f.hint,
      onClick: () => {
        if (form.format === f.id) return;
        form.format = f.id;
        storyboard = null;
        paintAll();
      }
    }, f.label)));

    if (topicInput.value !== form.topic) topicInput.value = form.topic;
    if (sourceUrlInput.value !== form.sourceUrl) sourceUrlInput.value = form.sourceUrl;
    if (notesInput.value !== form.notes) notesInput.value = form.notes;

    // Render trending ideas from Last30Days
    if (!researchItems.length) {
      ideasWrap.hidden = true;
      ideasWrap.replaceChildren();
    } else {
      ideasWrap.hidden = false;
      const srcNote = researchSources.length ? ` · ${researchSources.join(' + ')}` : '';
      ideasWrap.replaceChildren(
        h('div', { class: 'exp-ideas__head' },
          h('span', { text: `Last30Days Trends (${researchItems.length})${srcNote}` }),
          h('button', {
            type: 'button', class: 'btn btn--ghost btn--sm', text: 'Clear',
            onClick: () => { researchItems = []; selectedIdeaIndex = -1; paintStep1(); }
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
                form.researchContext = item.dossier || { topic: item.topic, angle: item.angle, facts: [item.angle].filter(Boolean), sources: [] };
                // NEVER overwrite form.format on topic click; clear any stale storyboard from an earlier topic!
                storyboard = null;
                toast(`Topic locked: "${item.topic}" (${factCount} verified facts attached)`, { kind: 'ok' });
                paintAll();
              }
            },
            h('div', { class: 'exp-idea__top' },
              h('span', { class: 'exp-idea__title', text: item.topic }),
              h('div', { class: 'exp-idea__badges' },
                isSelected ? chip('Locked', { kind: 'ok', icon: 'lock-simple' }) : null,
                item.hookScore ? chip(`Hook ${item.hookScore}`, { kind: hookBandTone(item.hookBand) }) : null)),
            h('span', { class: 'exp-idea__angle', text: item.angle || item.hook || '' }),
            h('div', { class: 'exp-idea__meta' },
              item.sourceSignal ? chip(item.sourceSignal) : null,
              factCount ? chip(`${factCount} facts`) : null,
              item.formula ? chip(item.formula) : null));
          })));
    }

    // Show locked Research Dossier facts when attached!
    const facts = form.researchContext?.facts || [];
    if (facts.length) {
      dossierWrap.hidden = false;
      dossierWrap.replaceChildren(
        h('div', { class: 'exp-dossier__head' },
          icon('lock-simple'),
          h('strong', { text: `Grounded Research Dossier (${facts.length} facts locked to this topic)` }),
          h('span', { class: 'exp-dossier__sub', text: 'Passed directly to the scriptwriter so the video never drifts off-topic.' })),
        h('ul', { class: 'exp-dossier__list' },
          ...facts.slice(0, 5).map(fact => h('li', { text: fact }))));
    } else {
      dossierWrap.hidden = true;
      dossierWrap.replaceChildren();
    }
  }

  function paintSelects() {
    const voices = allVoices();
    if (!voices.some(v => v.id === form.voiceId)) form.voiceId = voices[0]?.id || 'voicestudio:default';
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
    qualitySelect.replaceChildren(...qualities.map(q => h('option', { value: q.id, text: q.label, selected: q.id === form.quality })));
    qualitySelect.value = form.quality;
  }

  function paintVoicePlayer() {
    if (!voicePreview?.audioDataUrl) {
      voiceAudioSlot.hidden = true;
      voiceAudioSlot.replaceChildren();
      return;
    }
    voiceAudioSlot.hidden = false;
    const audioEl = h('audio', { controls: true, autoplay: true, src: voicePreview.audioDataUrl, class: 'exp-audio-el' });
    voiceAudioSlot.replaceChildren(
      chip(`${voicePreview.engine} · ${voicePreview.durationSec}s`, { kind: 'ok', icon: 'speaker-high' }),
      audioEl);
  }

  function paintStep2() {
    const fmt = currentFormat();
    const factsCount = form.researchContext?.facts?.length || 0;
    lockedBanner.replaceChildren(
      h('div', { class: 'exp-locked-banner__left' },
        icon('lock-simple'),
        h('div', null,
          h('strong', { text: form.topic.trim() || form.sourceUrl.trim() || 'No topic locked yet — go back to Step 1' }),
          h('span', { text: `${fmt.label} · ${currentCategory().label}${factsCount ? ` · ${factsCount} verified research facts attached` : ' · Auto-research dossier on draft'}` }))),
      h('button', { type: 'button', class: 'btn btn--ghost btn--sm', text: 'Change topic', onClick: () => goToStep(1) }));

    paintVoicePlayer();

    if (!storyboard) {
      scriptStage.replaceChildren(
        h('div', { class: 'exp-empty-script' },
          icon('sparkle'),
          h('h3', { text: 'No script drafted yet for this topic' }),
          h('p', { text: 'Click “Draft Topic-Locked Script & 5 Hooks” above to generate & score 5 viral hooks, inspect topic alignment, and fine-tune every scene — or skip directly to Step 3 and auto-draft during render.' })));
      return;
    }

    const hs = storyboard.hookScore || {};
    const align = storyboard.topicAlignment || { ok: true, score: 1 };
    const candidates = storyboard.hookCandidates || [];
    const props = [
      ['Curiosity', hs.curiosity ?? 0],
      ['Clarity', hs.clarity ?? 0],
      ['Relevance', hs.relevance ?? 0],
      ['Brevity', hs.brevity ?? 0],
      ['Tension', hs.tension ?? 0]
    ];

    const hookCard = h('div', { class: 'exp-hook-card' },
      h('div', { class: 'exp-hook-card__head' },
        h('div', { class: 'exp-hook-card__badges' },
          chip(`Hook Score ${hs.verdict ?? 0}/100 · ${hs.band || 'WORKABLE'}`, { kind: hookBandTone(hs.band) }),
          chip(align.ok ? `Topic Locked · ${Math.round((align.score ?? 1) * 100)}% match` : 'Check Topic Match', { kind: align.ok ? 'ok' : 'warn', icon: 'lock-simple' }),
          hs.formula ? chip(hs.formula) : null),
        h('span', { class: 'exp-hook-card__meta', text: `${storyboard.scenes.length} scenes · ~${storyboard.estimatedDurationSec}s · ${storyboard.wordCount} words` })),
      h('div', { class: 'exp-hook-bars' },
        ...props.map(([label, val]) => h('div', { class: 'exp-hook-bar' },
          h('span', { class: 'exp-hook-bar__label', text: label }),
          h('div', { class: 'exp-hook-bar__track' },
            h('div', { class: 'exp-hook-bar__fill', style: { width: `${Math.max(4, Math.min(100, val))}%` } })),
          h('span', { class: 'exp-hook-bar__num', text: String(val) })))),
      candidates.length > 1
        ? h('div', { class: 'exp-hook-alts' },
          h('span', { class: 'field__label', text: 'Swap opening hook (5 scored candidates)' }),
          ...candidates.map(cand => {
            const active = storyboard.scenes[0]?.narration === cand.hook;
            return h('button', {
              type: 'button',
              class: 'exp-hook-alt',
              'aria-pressed': String(active),
              onClick: () => {
                storyboard.scenes[0].narration = cand.hook;
                storyboard.hookScore = cand;
                storyboard.userEdited = true;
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
        const typeSelect = h('select', { class: 'select exp-scene__select', 'aria-label': `Scene ${idx + 1} visual type` },
          ...visualChoices.map(vt => h('option', { value: vt, text: VISUAL_TYPE_LABELS[vt] || vt, selected: vt === scene.visualType })));
        typeSelect.addEventListener('change', () => { scene.visualType = typeSelect.value; storyboard.userEdited = true; });

        const headInput = h('input', { class: 'input exp-scene__headline', value: scene.headline || '', placeholder: 'On-screen headline (<= 6 words)' });
        headInput.addEventListener('input', () => { scene.headline = headInput.value; storyboard.userEdited = true; });

        const cueInput = h('input', { class: 'input exp-scene__cue', value: scene.visualCue || '', placeholder: 'Visual cue / animated metaphor' });
        cueInput.addEventListener('input', () => { scene.visualCue = cueInput.value; storyboard.userEdited = true; });

        const narrInput = h('textarea', { class: 'input exp-scene__narr', rows: 2, value: scene.narration || '' });
        narrInput.addEventListener('input', () => {
          scene.narration = narrInput.value;
          storyboard.userEdited = true;
          storyboard.wordCount = storyboard.scenes.reduce((sum, s) => sum + (s.narration || '').trim().split(/\s+/).filter(Boolean).length, 0);
          storyboard.estimatedDurationSec = Math.round((storyboard.wordCount / 2.7) * 10) / 10;
        });

        return h('div', { class: 'exp-scene' },
          h('div', { class: 'exp-scene__head' },
            h('span', { class: 'exp-scene__idx', text: `Scene ${String(idx + 1).padStart(2, '0')}` }),
            typeSelect,
            scene.mood ? chip(scene.mood) : null),
          headInput,
          cueInput,
          narrInput);
      }));

    scriptStage.replaceChildren(hookCard, scenesList);
  }

  function paintStep3() {
    const styles = getStyles();
    styleGallery.replaceChildren(...styles.map(st => h('button', {
      type: 'button',
      class: `exp-style-card ${form.style === st.id ? 'is-selected' : ''}`,
      'aria-pressed': String(form.style === st.id),
      onClick: () => {
        form.style = st.id;
        if (storyboard) { storyboard.style = st.id; storyboard.theme = st.id; }
        paintStep3();
        paintStep4();
      }
    },
    styleVisualPreview(st),
    h('div', { class: 'exp-style-card__info' },
      h('div', { class: 'exp-style-card__top' },
        h('strong', { text: st.label }),
        form.style === st.id ? chip('Active', { kind: 'ok' }) : null),
      h('span', { class: 'exp-style-card__ref', text: st.reference || '' }),
      h('p', { class: 'exp-style-card__hint', text: st.hint || '' })))));

    const modes = presets.renderModes || FALLBACK_PRESETS.renderModes;
    renderModeGroup.replaceChildren(...modes.map(m => h('button', {
      type: 'button',
      class: `exp-mode-card ${form.renderMode === m.id ? 'is-selected' : ''}`,
      'aria-pressed': String(form.renderMode === m.id),
      onClick: () => {
        form.renderMode = m.id;
        if (storyboard) storyboard.renderMode = m.id;
        paintStep3();
        paintStep4();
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
    const isPortrait = fmt.height > fmt.width;
    const rows = [
      ['Locked Topic', form.topic.trim() || form.sourceUrl.trim() || 'Not set'],
      ['Format', `${fmt.label} (${fmt.width}×${fmt.height})`],
      ['Visual Style', `${st.label} (${st.reference || ''})`],
      ['Render Engine', form.renderMode === 'director' ? 'AI Motion Director (Bespoke + Auto-Verify)' : 'Style Engine (Fast & Reliable)'],
      ['Voice & Audio', `${voiceObj.label} · ${form.soundDesign}`],
      ['Research Grounding', factsCount ? `${factsCount} Last30Days facts locked` : 'Auto-dossier on script generation'],
      ['Script Status', storyboard ? `${storyboard.scenes.length} scenes · ~${storyboard.estimatedDurationSec}s · Hook ${storyboard.hookScore?.verdict ?? 0}/100` : 'Will auto-draft & score 5 hooks during render']
    ];
    specSummaryEl.replaceChildren(...rows.map(([k, v]) => h('div', { class: 'exp-spec-row' },
      h('span', { class: 'exp-spec-row__k', text: k }),
      h('strong', { class: 'exp-spec-row__v', text: v }))));

    stageMockupEl.replaceChildren(
      h('div', {
        class: `exp-mockup ${isPortrait ? 'exp-mockup--portrait' : 'exp-mockup--landscape'}`,
        style: { background: st.bg, color: st.text, borderColor: st.accent }
      },
      h('div', { class: 'exp-mockup__top' },
        h('span', { class: 'exp-mockup__pill', style: { background: st.accent, color: st.accentText || '#FFFFFF' }, text: st.label.toUpperCase() }),
        h('span', { class: 'exp-mockup__dims', text: `${fmt.width}×${fmt.height}` })),
      h('div', { class: 'exp-mockup__center' },
        styleVisualPreview(st),
        h('div', { class: 'exp-mockup__title', text: form.topic.trim() || 'Your topic headline appears here' }),
        h('div', { class: 'exp-mockup__sub', text: storyboard?.scenes?.[0]?.narration || st.hint })),
      h('div', { class: 'exp-mockup__cap', style: { borderColor: st.accent } },
        h('span', { text: form.captions === 'off' ? 'Captions Off' : 'WORD-SYNCED' }),
        h('span', { style: { background: st.accent, color: st.accentText || '#FFFFFF', padding: '2px 8px', borderRadius: '6px' }, text: 'CAPTIONS' }))));
  }

  function paintActionStates() {
    const cli = cliFields.selection();
    const hasInput = Boolean(form.topic.trim() || form.sourceUrl.trim() || storyboard);
    const cliOk = Boolean(cli?.provider);
    researchBtn.disabled = researching || !cliOk;
    draftBtn.disabled = drafting || !cliOk || !hasInput;
    previewVoiceBtn.disabled = previewingVoice;
    generateBtn.disabled = submitting || !cliOk || !hasInput;
  }

  function paintAll() {
    paintStepper();
    paintStep1();
    paintSelects();
    paintStep2();
    paintStep3();
    paintStep4();
    paintActionStates();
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
    } catch {
      doctorState = { status: 'error', data: null };
    } finally {
      setBusy(refreshHealthBtn, false);
      paintHealth();
    }
  }

  async function doResearch() {
    const cli = cliFields.selection();
    if (!cli?.provider) { toast('Connect an AI CLI in Step 4 or Settings first.', { kind: 'error' }); return; }
    researching = true;
    setBusy(researchBtn, true, 'Scouting Last30Days…');
    paintActionStates();
    try {
      const res = await api.explainerResearchTopics({
        provider: cli.provider,
        seoProvider: cli.seoProvider || cli.provider,
        category: form.category,
        format: form.format,
        style: form.style,
        theme: form.style,
        language: form.language,
        voiceId: form.voiceId
      });
      researchItems = res.topics || [];
      researchSources = res.sourcesUsed || [];
      selectedIdeaIndex = -1;
      if (!researchItems.length) {
        toast('No trending ideas returned — enter your own topic below.', { kind: 'info' });
      } else {
        const srcText = researchSources.length ? ` via ${researchSources.join(' + ')}` : '';
        toast(`Found ${researchItems.length} Last30Days ideas${srcText}. Click one to lock it!`, { kind: 'ok' });
      }
      paintStep1();
    } catch (err) {
      toast(errorMessage(err), { kind: 'error' });
    } finally {
      researching = false;
      setBusy(researchBtn, false);
      paintActionStates();
    }
  }

  async function doPreviewVoice() {
    previewingVoice = true;
    setBusy(previewVoiceBtn, true, 'Synthesizing…');
    paintActionStates();
    try {
      const sampleText = storyboard?.scenes?.[0]?.narration || '';
      voicePreview = await api.explainerPreviewVoice({
        voiceId: form.voiceId,
        language: form.language,
        format: form.format,
        topic: form.topic.trim(),
        text: sampleText
      });
      paintVoicePlayer();
    } catch (err) {
      toast(errorMessage(err), { kind: 'error' });
    } finally {
      previewingVoice = false;
      setBusy(previewVoiceBtn, false);
      paintActionStates();
    }
  }

  async function doDraftScript() {
    const cli = cliFields.selection();
    if (!cli?.provider) { toast('Connect an AI CLI in Step 4 or Settings first.', { kind: 'error' }); return; }
    if (!form.topic.trim() && !form.sourceUrl.trim()) {
      toast('Lock a topic in Step 1 first.', { kind: 'info' });
      goToStep(1);
      return;
    }
    drafting = true;
    setBusy(draftBtn, true, 'Drafting topic-locked script…');
    paintActionStates();
    try {
      storyboard = await api.explainerDraftScript({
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
        provider: cli.provider,
        seoProvider: cli.seoProvider || cli.provider
      });
      if (storyboard.researchDossier && !form.researchContext) {
        form.researchContext = storyboard.researchDossier;
      }
      toast(`Script ready — ${storyboard.scenes.length} scenes · Hook ${storyboard.hookScore?.verdict ?? 0}/100.`, { kind: 'ok' });
      paintAll();
    } catch (err) {
      toast(errorMessage(err), { kind: 'error' });
    } finally {
      drafting = false;
      setBusy(draftBtn, false);
      paintActionStates();
    }
  }

  async function doGenerate() {
    const cli = cliFields.selection();
    if (!cli?.provider) { toast('Connect an AI CLI in Step 4 or Settings first.', { kind: 'error' }); return; }
    submitting = true;
    setBusy(generateBtn, true, 'Queueing render…');
    paintActionStates();
    try {
      const id = startExplainerJob({
        topic: form.topic.trim() || storyboard?.topic || '',
        sourceUrl: form.sourceUrl.trim(),
        notes: form.notes.trim(),
        researchContext: form.researchContext,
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
        provider: cli.provider,
        providerLabel: cli.providerLabel,
        seoProvider: cli.seoProvider || cli.provider,
        seoProviderLabel: cli.seoProviderLabel || cli.providerLabel,
        storyboard: storyboard || undefined
      });
      if (id) {
        toast('Explainer job queued — watch live progress in Jobs.', { kind: 'ok' });
        navigate(hrefFor.jobs(id));
      }
    } finally {
      submitting = false;
      setBusy(generateBtn, false);
      paintActionStates();
    }
  }

  paintAll();
  paintHealth();

  return {
    el,
    show() {
      void cliFields.scan();
      paintAll();
      void loadPresets();
      if (doctorState.status === 'idle') void runDoctor();
      if (!introduced) {
        introduced = true;
        stagger([stepperEl, step1Pane]);
      }
    },
    render() {
      paintActionStates();
    }
  };
}
