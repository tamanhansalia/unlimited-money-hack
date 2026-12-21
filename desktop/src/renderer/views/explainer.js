// Explainer Studio v2: create original Tech, AI, Finance, and Educational animated Shorts & YouTube explainers
// featuring an animated Explainer Guy host, HyperFrames Living Motion Engine v2, VoiceStudio / Local Kokoro TTS,
// Last30Days trend research (HN + Reddit + YouTube comments), Humanizer anti-AI writing, and YouTube Agent Skills.

import { h, icon, setText, stagger } from '../core/dom.js';
import { state, set } from '../core/store.js';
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

const PRESENTER_ICONS = {
  'explainer-guy': 'user-circle',
  'orb-bot': 'robot',
  none: 'sparkle'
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
    { id: 'tech', label: 'Tech & Software', hint: 'Systems, code, developer tools', defaultTheme: 'studio-cream', niche: 'Tech and software engineering explainers' },
    { id: 'ai', label: 'AI & Agents', hint: 'LLMs, agents, benchmarks', defaultTheme: 'studio-cream', niche: 'AI and machine learning explainers' },
    { id: 'finance', label: 'Finance & Markets', hint: 'Markets, investing, compounding', defaultTheme: 'finance-ledger', niche: 'Finance, investing and economics explainers' },
    { id: 'explainer', label: 'General Explainer', hint: 'Science, business, how things work', defaultTheme: 'studio-cream', niche: 'Visual educational explainers' }
  ],
  formats: {
    short: { id: 'short', label: 'Short · 9:16', hint: '1080×1920 · 35–55s · 5–7 fast scenes', width: 1080, height: 1920, targetSeconds: 42 },
    quick: { id: 'quick', label: 'Quick · 9:16', hint: '1080×1920 · 18–32s · 4–5 snappy scenes', width: 1080, height: 1920, targetSeconds: 24 },
    long: { id: 'long', label: 'YouTube · 16:9', hint: '1920×1080 · 2–3 min + Chapters', width: 1920, height: 1080, targetSeconds: 130 }
  },
  presenters: [
    { id: 'explainer-guy', label: 'Explainer Guy', hint: 'Animated studio host with word-synced lip-sync, blinks & pointing gestures' },
    { id: 'orb-bot', label: 'Studio Bot', hint: 'CoolerWave-style expressive floating orb mascot with sparks' },
    { id: 'none', label: 'Pure Motion', hint: 'Typography & animated data graphics only' }
  ],
  soundDesigns: [
    { id: 'studio', label: 'Studio Mix (SFX + Ambient Bed)' },
    { id: 'sfx-only', label: 'Transition SFX Only' },
    { id: 'voice-only', label: 'Voiceover Only' }
  ],
  themes: {
    'studio-cream': { id: 'studio-cream', label: 'Studio Cream', hint: 'CoolerWave warm ivory + cobalt + emerald', bg: '#F6F3EA', surface: '#FFFFFF', accent: '#2563EB', secondary: '#10B981', text: '#111318' },
    'editorial-dark': { id: 'editorial-dark', label: 'Neo Cobalt Dark', hint: 'Obsidian glass + cyan + violet', bg: '#070B14', surface: '#111A2E', accent: '#38BDF8', secondary: '#A78BFA', text: '#F8FAFC' },
    'terminal-tech': { id: 'terminal-tech', label: 'Terminal Tech', hint: 'Carbon console + emerald + cyan', bg: '#050A0E', surface: '#0E1B26', accent: '#10B981', secondary: '#22D3EE', text: '#ECFDF5' },
    'finance-ledger': { id: 'finance-ledger', label: 'Finance Ledger', hint: 'Charcoal + gold + bull green', bg: '#090B0F', surface: '#151A25', accent: '#F59E0B', secondary: '#22C55E', text: '#F9FAFB' },
    'paper-editorial': { id: 'paper-editorial', label: 'Paper Editorial', hint: 'Ivory paper + ink + vermilion', bg: '#FAF7F0', surface: '#FFFFFF', accent: '#DC2626', secondary: '#2563EB', text: '#111827' }
  },
  voices: [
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
    { id: 'kinetic', label: 'Kinetic Pop Highlight' },
    { id: 'clean', label: 'Editorial Clean' },
    { id: 'off', label: 'Off' }
  ],
  qualities: [
    { id: 'draft', label: 'Draft (Fast)' },
    { id: 'looks', label: 'Standard' },
    { id: 'delivery', label: 'Delivery (HQ)' }
  ],
  visualTypes: Object.keys(VISUAL_TYPE_LABELS)
};

function hookBandTone(band) {
  if (band === 'STRONG') return 'ok';
  if (band === 'WORKABLE') return 'warn';
  return 'bad';
}

export function createExplainerView() {
  const saved = readGenerationSettings();
  let presets = FALLBACK_PRESETS;
  let presetsLoaded = false;
  let doctorState = { status: 'idle', data: null };
  let researchItems = [];
  let researchSources = [];
  let storyboard = null;
  let drafting = false;
  let researching = false;
  let submitting = false;
  let introduced = false;

  const form = {
    category: 'ai',
    format: 'short',
    theme: 'studio-cream',
    presenter: 'explainer-guy',
    soundDesign: 'studio',
    language: 'en',
    voiceId: 'voicestudio:default',
    captions: 'kinetic',
    quality: 'looks',
    topic: '',
    sourceUrl: '',
    notes: ''
  };

  /* ───────── Header & Engine Health ───────── */

  const healthSlot = h('div', { class: 'exp-health' });
  const voiceStudioBtn = button({
    label: 'Open VoiceStudio', icon: 'microphone-stage', variant: 'ghost', size: 'sm',
    onClick: async () => {
      try {
        const res = await api.explainerLaunchVoiceStudio();
        toast(res?.opened
          ? 'Opening VoiceStudio — click Check engine once its local server is ready.'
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
      h('p', { class: 'page-sub', text: 'Animated Explainer Guy Shorts & YouTube videos powered by HyperFrames Motion v2, VoiceStudio / Local Kokoro TTS, Last30Days & Humanizer.' })),
    h('div', { class: 'exp-head__right' }, healthSlot, voiceStudioBtn, refreshHealthBtn));

  /* ───────── Left Column: Director Controls ───────── */

  const catGroup = h('div', { class: 'exp-cats', role: 'group', 'aria-label': 'Video category' });
  const topicInput = h('textarea', {
    class: 'input exp-topic', id: 'exp-topic', rows: 2,
    placeholder: 'e.g. Why 6 tiny AI bots beat a full content team — or click Research Last30Days Trends'
  });
  const sourceUrlInput = h('input', {
    class: 'input', id: 'exp-source-url', type: 'url',
    placeholder: 'Optional: paste an X post, GitHub repo, or article URL to turn into an original Short'
  });
  const notesInput = h('textarea', {
    class: 'input exp-notes', id: 'exp-notes', rows: 2,
    placeholder: 'Optional facts, real numbers, or angle to anchor the explainer'
  });

  const researchBtn = button({
    label: 'Research Last30Days Trends', icon: 'trend-up', variant: 'ghost', size: 'sm',
    onClick: () => void runResearch()
  });
  const researchTray = h('div', { class: 'exp-ideas', hidden: true });

  const formatGroup = h('div', { class: 'seg exp-formats', role: 'group', 'aria-label': 'Video format' });
  const presenterGroup = h('div', { class: 'exp-presenters', role: 'group', 'aria-label': 'Animated host character' });
  const themeGrid = h('div', { class: 'exp-themes', role: 'group', 'aria-label': 'Visual design system' });

  const langSelect = h('select', { class: 'input', id: 'exp-lang' },
    h('option', { value: 'en', text: 'English (Global / Indian)' }),
    h('option', { value: 'hi', text: 'Hindi / Hinglish' }));
  const voiceSelect = h('select', { class: 'input', id: 'exp-voice' });
  const soundSelect = h('select', { class: 'input', id: 'exp-sound' });
  const captionSelect = h('select', { class: 'input', id: 'exp-captions' });
  const qualitySelect = h('select', { class: 'input', id: 'exp-quality' });

  const formAlert = h('p', { class: 'field__msg gen-error', role: 'alert', hidden: true });
  const draftBtn = button({
    label: 'Draft Script & Hooks', icon: 'magic-wand', variant: 'ghost', size: 'lg',
    onClick: () => void runDraft()
  });
  const renderBtn = button({
    label: 'Generate Video', icon: 'film-slate', fill: true, variant: 'primary', size: 'lg',
    onClick: () => submitRender(false)
  });

  const cli = createCliFields({
    generationId: 'exp-cli', seoId: 'exp-seo',
    onUpdate() {
      const ready = Boolean(cli.selection());
      draftBtn.disabled = drafting || submitting || !ready;
      renderBtn.disabled = submitting || !ready;
      researchBtn.disabled = researching || !ready;
      cliStatus.hidden = ready;
      retryCli.disabled = cli.rescan.disabled;
      paintRightPanel();
    }
  });
  const retryCli = button({ label: 'Rescan CLIs', icon: 'arrow-clockwise', size: 'sm', onClick: () => cli.scan() });
  const cliStatus = h('div', { class: 'cli-scan-row', hidden: true }, retryCli, cli.notice);
  const aiDetails = h('details', { class: 'gen-section gen-advanced' },
    h('summary', { text: 'AI CLI & Advanced' }),
    cli.rescan, cli.generation, cli.seo);

  const leftCard = h('section', { class: 'gen-card glass exp-controls', 'aria-label': 'Explainer settings' },
    h('div', { class: 'exp-section-head' },
      h('h2', { class: 'gen-card__title', text: 'Topic & Trend Scout' }),
      researchBtn),
    catGroup,
    h('div', { class: 'field' },
      h('label', { class: 'field__label', htmlFor: 'exp-topic', text: 'Video topic' }),
      topicInput),
    researchTray,
    h('div', { class: 'field' },
      h('label', { class: 'field__label', htmlFor: 'exp-source-url', text: 'Reference URL (optional · X post / article / repo)' }),
      sourceUrlInput),
    h('div', { class: 'field' },
      h('label', { class: 'field__label', htmlFor: 'exp-notes', text: 'Key facts or angle (optional)' }),
      notesInput),
    h('div', { class: 'gen-section' },
      h('div', { class: 'field' },
        h('span', { class: 'field__label', text: 'Format & Aspect Ratio' }),
        formatGroup),
      h('div', { class: 'field' },
        h('span', { class: 'field__label', text: 'Animated Host Character' }),
        presenterGroup),
      h('div', { class: 'field' },
        h('span', { class: 'field__label', text: 'Visual Design System' }),
        themeGrid)),
    h('div', { class: 'gen-section exp-audio-grid' },
      h('div', { class: 'field' }, h('label', { class: 'field__label', htmlFor: 'exp-lang', text: 'Language' }), langSelect),
      h('div', { class: 'field' }, h('label', { class: 'field__label', htmlFor: 'exp-voice', text: 'Studio Voice (VoiceStudio / Kokoro)' }), voiceSelect),
      h('div', { class: 'field' }, h('label', { class: 'field__label', htmlFor: 'exp-sound', text: 'Sound Design & SFX' }), soundSelect),
      h('div', { class: 'field' }, h('label', { class: 'field__label', htmlFor: 'exp-captions', text: 'Synced Captions' }), captionSelect),
      h('div', { class: 'field' }, h('label', { class: 'field__label', htmlFor: 'exp-quality', text: 'Render Quality' }), qualitySelect)),
    aiDetails,
    cliStatus,
    formAlert,
    h('div', { class: 'exp-actions' }, draftBtn, renderBtn));

  /* ───────── Right Column: Visual Preview + Hook Score + Storyboard Editor ───────── */

  const rightPanel = h('section', { class: 'gen-card glass exp-stage', 'aria-label': 'Storyboard and preview' });

  const el = h('section', { class: 'exp', 'aria-labelledby': 'exp-title' },
    header,
    h('div', { class: 'exp-grid' }, leftCard, rightPanel));

  /* ───────── Helpers & Painting ───────── */

  function setAlert(msg = '') {
    formAlert.hidden = !msg;
    setText(formAlert, msg);
  }

  function combinedVoices() {
    const base = [...(presets.voices || FALLBACK_PRESETS.voices)];
    const liveVs = doctorState.data?.voicestudio?.voices || [];
    const seen = new Set(base.map(v => v.id));
    const discovered = liveVs.filter(v => v?.id && !seen.has(v.id));
    return [...discovered, ...base];
  }

  function paintHealth() {
    if (doctorState.status === 'loading') {
      healthSlot.replaceChildren(h('span', { class: 'exp-health__note' }, spinner(), 'Checking studio engines…'));
      return;
    }
    const d = doctorState.data;
    if (!d) {
      healthSlot.replaceChildren(chip('Studio unchecked', { dot: true }));
      return;
    }
    const chips = [];
    if (d.renderReady) chips.push(chip(`HyperFrames ${d.version || ''}`.trim(), { kind: 'ok', dot: true }));
    else chips.push(chip('HyperFrames setup needed', { kind: 'bad', dot: true }));

    if (d.voicestudio?.running) {
      const count = d.voicestudio.voices?.length || 0;
      chips.push(chip(count ? `VoiceStudio Live (${count} voices)` : 'VoiceStudio Live', { kind: 'ok', dot: true }));
    } else if (d.kokoro?.ready) {
      chips.push(chip('Kokoro Local Neural', { kind: 'ok' }));
      if (d.voicestudio?.installed) chips.push(chip('VoiceStudio Ready (Stopped)', { kind: 'warn' }));
    } else if (d.edgeTts) {
      chips.push(chip('Edge TTS Fallback', { kind: 'warn' }));
    }

    if (d.skills?.last30days) chips.push(chip('Last30Days'));
    if (d.skills?.humanizer) chips.push(chip('Humanizer'));
    healthSlot.replaceChildren(...chips);
  }

  function paintCategories() {
    catGroup.replaceChildren(...presets.categories.map(cat => {
      const active = form.category === cat.id;
      return h('button', {
        class: 'exp-cat', type: 'button', 'aria-pressed': String(active), title: cat.hint,
        onclick: () => {
          form.category = cat.id;
          if (cat.defaultTheme && presets.themes[cat.defaultTheme]) form.theme = cat.defaultTheme;
          paintCategories();
          paintThemes();
          paintRightPanel();
        }
      }, icon(CATEGORY_ICONS[cat.id] || 'sparkle', { fill: active }), h('span', { text: cat.label }));
    }));
  }

  function paintFormats() {
    formatGroup.replaceChildren(...Object.values(presets.formats).map(fmt => {
      const active = form.format === fmt.id;
      return h('button', {
        class: 'seg__item', type: 'button', 'aria-pressed': String(active), title: fmt.hint, text: fmt.label,
        onclick: () => {
          form.format = fmt.id;
          if (storyboard) storyboard.format = fmt.id;
          paintFormats();
          paintRightPanel();
        }
      });
    }));
  }

  function paintPresenters() {
    const list = presets.presenters || FALLBACK_PRESETS.presenters;
    presenterGroup.replaceChildren(...list.map(item => {
      const active = form.presenter === item.id;
      return h('button', {
        class: 'exp-cat exp-presenter', type: 'button', 'aria-pressed': String(active), title: item.hint,
        onclick: () => {
          form.presenter = item.id;
          if (storyboard) storyboard.presenter = item.id;
          paintPresenters();
          paintRightPanel();
        }
      }, icon(PRESENTER_ICONS[item.id] || 'user-circle', { fill: active }), h('span', { text: item.label }));
    }));
  }

  function paintThemes() {
    themeGrid.replaceChildren(...Object.values(presets.themes).map(theme => {
      const active = form.theme === theme.id;
      return h('button', {
        class: 'exp-theme', type: 'button', 'aria-pressed': String(active), title: theme.hint,
        onclick: () => {
          form.theme = theme.id;
          if (storyboard) storyboard.theme = theme.id;
          paintThemes();
          paintRightPanel();
        }
      },
      h('span', { class: 'exp-theme__swatch', style: { background: theme.bg, borderColor: theme.accent } },
        h('span', { class: 'exp-theme__dot', style: { background: theme.accent } }),
        h('span', { class: 'exp-theme__dot', style: { background: theme.secondary } }),
        h('span', { class: 'exp-theme__dot', style: { background: theme.text } })),
      h('span', { class: 'exp-theme__name', text: theme.label }));
    }));
  }

  function paintSelects() {
    langSelect.value = form.language;
    const voices = combinedVoices();
    voiceSelect.replaceChildren(...voices.map(v => h('option', { value: v.id, text: v.label })));
    if (!voices.some(v => v.id === form.voiceId)) {
      form.voiceId = voices.find(v => v.language === form.language)?.id || voices[0]?.id || 'voicestudio:default';
    }
    voiceSelect.value = form.voiceId;

    const sounds = presets.soundDesigns || FALLBACK_PRESETS.soundDesigns;
    soundSelect.replaceChildren(...sounds.map(s => h('option', { value: s.id, text: s.label })));
    soundSelect.value = form.soundDesign;

    captionSelect.replaceChildren(...presets.captions.map(c => h('option', { value: c.id, text: c.label })));
    captionSelect.value = form.captions;

    qualitySelect.replaceChildren(...presets.qualities.map(q => h('option', { value: q.id, text: q.label })));
    qualitySelect.value = form.quality;
  }

  function paintResearch() {
    if (!researchItems.length) {
      researchTray.hidden = true;
      researchTray.replaceChildren();
      return;
    }
    researchTray.hidden = false;
    const srcNote = researchSources.length ? ` · ${researchSources.join(' + ')}` : '';
    researchTray.replaceChildren(
      h('div', { class: 'exp-ideas__head' },
        h('span', { text: `Last30Days + Audience Ideas${srcNote}` }),
        button({ label: 'Clear', variant: 'ghost', size: 'sm', onClick: () => { researchItems = []; researchSources = []; paintResearch(); } })),
      h('div', { class: 'exp-ideas__list' }, ...researchItems.map(item => h('button', {
        class: 'exp-idea', type: 'button',
        onclick: () => {
          form.topic = item.topic;
          topicInput.value = item.topic;
          form.notes = [item.angle, item.visualHook ? `Visual device: ${item.visualHook}` : ''].filter(Boolean).join('\n');
          notesInput.value = form.notes;
          // NEVER silently override the user's chosen format (keeps Shorts locked to Short 9:16!)
          storyboard = null;
          paintRightPanel();
          toast(`Topic loaded for ${presets.formats[form.format]?.label || form.format}.`, { kind: 'info', ttl: 2200 });
        }
      },
      h('div', { class: 'exp-idea__top' },
        h('strong', { class: 'exp-idea__title', text: item.topic }),
        item.hookScore ? chip(`Hook ${item.hookScore}`, { kind: hookBandTone(item.hookBand) }) : null),
      h('p', { class: 'exp-idea__angle', text: item.angle }),
      h('div', { class: 'exp-idea__meta' },
        item.sourceSignal ? chip(item.sourceSignal, { kind: 'ok' }) : null,
        item.formula ? chip(item.formula) : null,
        item.visualHook ? h('span', { class: 'exp-idea__visual truncate', text: item.visualHook }) : null)))));
  }

  function paintBlueprintPreview() {
    const theme = presets.themes[form.theme] || Object.values(presets.themes)[0];
    const fmt = presets.formats[form.format] || Object.values(presets.formats)[0];
    const cat = presets.categories.find(c => c.id === form.category) || presets.categories[0];
    const portrait = fmt.height > fmt.width;
    const sampleTitle = form.topic.trim() || `How ${cat.label} Explainers Work`;
    const isLight = theme.mode === 'light' || theme.bg.startsWith('#F');

    const hostPreview = form.presenter === 'none'
      ? null
      : h('div', { class: 'exp-mockup__host-row' },
        h('div', {
          class: 'exp-mockup__avatar',
          style: {
            background: form.presenter === 'orb-bot' ? '#111318' : theme.surface,
            borderColor: theme.accent
          }
        },
        form.presenter === 'orb-bot'
          ? h('span', { class: 'exp-mockup__bot-eyes' }, h('i'), h('i'))
          : icon('user-circle', { fill: true })),
        form.captions !== 'off' && h('div', {
          class: 'exp-mockup__bubble',
          style: {
            background: isLight ? '#FFFFFF' : '#0B1120',
            color: isLight ? '#111318' : '#F8FAFC',
            borderColor: theme.accent
          }
        },
        h('span', { text: 'Lip-synced ' }),
        h('span', { style: { background: theme.accent, color: theme.accentText || '#FFFFFF', padding: '1px 6px', borderRadius: '5px' }, text: 'captions' })));

    return h('div', { class: 'exp-blueprint' },
      h('div', { class: 'exp-section-head' },
        h('div', null,
          h('h2', { class: 'gen-card__title', text: 'Live Studio Canvas Preview' }),
          h('p', { class: 'gen-card__sub', text: `${fmt.width}×${fmt.height} (${fmt.label}) · ${theme.label} · ${form.presenter === 'explainer-guy' ? 'Animated Explainer Guy' : form.presenter === 'orb-bot' ? 'Studio Bot Mascot' : 'Pure Motion'}` }))),
      h('div', {
        class: 'exp-mockup ' + (portrait ? 'exp-mockup--portrait' : 'exp-mockup--landscape'),
        style: { background: theme.bg, color: theme.text, borderColor: theme.accent }
      },
      h('div', { class: 'exp-mockup__chrome', style: { background: theme.surface, borderColor: theme.accent } },
        h('span', { class: 'exp-mockup__macdots' },
          h('i', { style: { background: '#FF5F56' } }),
          h('i', { style: { background: '#FFBD2E' } }),
          h('i', { style: { background: '#27C93F' } })),
        h('span', { class: 'exp-mockup__step', text: `01/06 · ${fmt.id.toUpperCase()}` })),
      h('div', { class: 'exp-mockup__card', style: { background: theme.surface, borderColor: theme.accent } },
        h('span', { class: 'exp-mockup__badge', style: { background: theme.accent, color: theme.accentText || '#FFFFFF' } }, `⚡ ${cat.id.toUpperCase()}`),
        h('h3', { class: 'exp-mockup__title', text: sampleTitle }),
        h('div', { class: 'exp-mockup__bars' },
          h('span', { style: { width: '48%', background: theme.secondary } }),
          h('span', { style: { width: '90%', background: theme.accent } }),
          h('span', { style: { width: '68%', background: theme.text, opacity: '0.28' } }))),
      hostPreview,
      h('div', { class: 'exp-mockup__dock' },
        ...[1, 2, 3, 4, 5, 6].map(n => h('span', {
          class: 'exp-mockup__dock-pill',
          style: {
            background: n === 1 ? theme.accent : theme.surface,
            color: n === 1 ? (theme.accentText || '#FFFFFF') : theme.text
          },
          text: `0${n}`
        })))),
      h('ul', { class: 'exp-pipeline-list' },
        h('li', null, icon('trend-up'), h('span', null, h('strong', { text: 'Last30Days + Audience Comments' }), ' — pulls real Reddit, Hacker News & YouTube viewer questions')),
        h('li', null, icon('magic-wand'), h('span', null, h('strong', { text: 'yt-script + Humanizer' }), ' — scores 5 hooks & strips robotic AI clichés')),
        h('li', null, icon('microphone-stage'), h('span', null, h('strong', { text: 'VoiceStudio + Local Kokoro Neural' }), ' — studio voices, transition SFX & -14 LUFS mastering')),
        h('li', null, icon('user-circle'), h('span', null, h('strong', { text: 'Animated Explainer Guy + Motion v2' }), ' — word-synced lip-sync, eye blinks, pointing gestures & smooth GSAP physics'))));
  }

  function paintStoryboardEditor() {
    const hs = storyboard.hookScore;
    const totalWords = storyboard.scenes.reduce((acc, s) => acc + String(s.narration || '').trim().split(/\s+/).filter(Boolean).length, 0);
    const estSec = Math.round(totalWords / (form.format === 'long' ? 2.55 : 2.85));

    const renderDraftBtn = button({
      label: `Render ${presets.formats[form.format]?.label || 'Video'}`, icon: 'play', fill: true, variant: 'primary', size: 'sm',
      onClick: () => submitRender(true)
    });
    renderDraftBtn.disabled = submitting || !cli.selection();

    const clearDraftBtn = button({
      label: 'Reset', variant: 'ghost', size: 'sm',
      onClick: () => { storyboard = null; paintRightPanel(); }
    });

    const hookPanel = hs ? h('div', { class: 'exp-hook-card' },
      h('div', { class: 'exp-hook-card__head' },
        h('div', null,
          h('span', { class: 'exp-hook-card__eyebrow', text: 'yt-script + Humanizer · Hook Score' }),
          h('strong', { class: 'exp-hook-card__verdict num', text: `${hs.verdict}/100` })),
        h('div', { class: 'exp-hook-card__chips' },
          chip(hs.band, { kind: hookBandTone(hs.band) }),
          hs.formula && hs.formula !== 'Unclassified' ? chip(hs.formula) : null)),
      h('div', { class: 'exp-hook-bars' }, ...Object.entries(hs.properties || {}).map(([name, val]) => h('div', { class: 'exp-hook-bar' },
        h('span', { class: 'exp-hook-bar__label', text: name }),
        h('div', { class: 'exp-hook-bar__track' }, h('div', { class: 'exp-hook-bar__fill', style: { width: `${Math.max(4, Math.min(100, val))}%` } })),
        h('span', { class: 'exp-hook-bar__val num', text: String(val) })))),
      (storyboard.hookCandidates?.length > 1) && h('details', { class: 'exp-hook-alts' },
        h('summary', { text: `Switch between ${storyboard.hookCandidates.length} scored hook options` }),
        h('div', { class: 'exp-hook-alts__list' }, ...storyboard.hookCandidates.map(cand => h('button', {
          class: 'exp-hook-alt', type: 'button',
          'aria-pressed': String(storyboard.scenes[0]?.narration === cand.hook),
          onclick: () => {
            if (!storyboard.scenes[0]) return;
            storyboard.scenes[0].narration = cand.hook;
            storyboard.hookScore = cand;
            paintRightPanel();
          }
        },
        h('span', { class: 'exp-hook-alt__score num', text: String(cand.verdict) }),
        h('span', { class: 'exp-hook-alt__text', text: cand.hook })))))) : null;

    const sceneCards = storyboard.scenes.map((scene, idx) => {
      const typeSelect = h('select', { class: 'input exp-scene__type', 'aria-label': `Visual type for scene ${idx + 1}` },
        ...presets.visualTypes.map(t => h('option', { value: t, text: VISUAL_TYPE_LABELS[t] || t })));
      typeSelect.value = scene.visualType;
      typeSelect.onchange = () => { scene.visualType = typeSelect.value; };

      const headlineInput = h('input', {
        class: 'input exp-scene__headline', type: 'text', value: scene.headline || '',
        placeholder: 'On-screen headline (<= 6 words)', 'aria-label': `Headline for scene ${idx + 1}`
      });
      headlineInput.oninput = () => { scene.headline = headlineInput.value; };

      const narrArea = h('textarea', {
        class: 'input exp-scene__narr', rows: 2, 'aria-label': `Voiceover script for scene ${idx + 1}`
      });
      narrArea.value = scene.narration || '';
      narrArea.oninput = () => { scene.narration = narrArea.value; };

      return h('article', { class: 'exp-scene' },
        h('header', { class: 'exp-scene__head' },
          h('span', { class: 'exp-scene__num num', text: `${String(idx + 1).padStart(2, '0')}` }),
          h('span', { class: 'exp-scene__chapter truncate', text: `${scene.chapter || scene.kicker || 'Scene'}${scene.mood ? ` · ${scene.mood}` : ''}` }),
          typeSelect),
        headlineInput,
        narrArea);
    });

    return h('div', { class: 'exp-storyboard' },
      h('div', { class: 'exp-section-head' },
        h('div', null,
          h('h2', { class: 'gen-card__title', text: 'Editable Storyboard' }),
          h('p', { class: 'gen-card__sub num', text: `${storyboard.scenes.length} scenes · ${totalWords} words · ~${estSec}s (${presets.formats[form.format]?.label || form.format})` })),
        h('div', { class: 'exp-storyboard__actions' }, clearDraftBtn, renderDraftBtn)),
      hookPanel,
      h('div', { class: 'exp-scenes' }, ...sceneCards));
  }

  function paintRightPanel() {
    if (drafting) {
      rightPanel.replaceChildren(h('div', { class: 'exp-loading' },
        spinner('lg'),
        h('h3', { text: 'Drafting humanized script & scoring 5 hooks…' }),
        h('p', { class: 'muted', text: 'Applying yt-script formulas, Humanizer anti-AI rules & Explainer Guy scene choreography.' })));
      return;
    }
    rightPanel.replaceChildren(storyboard ? paintStoryboardEditor() : paintBlueprintPreview());
  }

  /* ───────── Actions ───────── */

  async function runDoctor() {
    doctorState = { status: 'loading', data: doctorState.data };
    paintHealth();
    setBusy(refreshHealthBtn, true, 'Checking…');
    try {
      const data = await api.explainerDoctor();
      doctorState = { status: 'ready', data };
      paintSelects();
    } catch (error) {
      doctorState = { status: 'error', data: { ok: false, renderReady: false, error: errorMessage(error) } };
    } finally {
      setBusy(refreshHealthBtn, false);
      paintHealth();
    }
  }

  async function runResearch() {
    const selected = cli.selection();
    if (!selected || researching) return;
    researching = true;
    setAlert('');
    setBusy(researchBtn, true, 'Scouting 30d trends…');
    try {
      const result = await api.explainerResearchTopics({
        provider: selected.provider,
        seoProvider: selected.seoProvider || selected.provider,
        category: form.category,
        language: form.language,
        format: form.format,
        theme: form.theme,
        presenter: form.presenter,
        soundDesign: form.soundDesign,
        voiceId: form.voiceId
      });
      researchItems = Array.isArray(result?.topics) ? result.topics : [];
      researchSources = Array.isArray(result?.sourcesUsed) ? result.sourcesUsed : [];
      paintResearch();
      if (!researchItems.length) toast('No topic suggestions returned. Try again.', { kind: 'info' });
    } catch (error) {
      setAlert(errorMessage(error));
    } finally {
      researching = false;
      setBusy(researchBtn, false);
    }
  }

  async function runDraft() {
    const selected = cli.selection();
    const topic = topicInput.value.trim();
    const sourceUrl = sourceUrlInput.value.trim();
    if (!topic && !sourceUrl) { setAlert('Enter a video topic or paste a reference URL first.'); topicInput.focus(); return; }
    if (!selected || drafting) return;
    form.topic = topic;
    form.sourceUrl = sourceUrl;
    form.notes = notesInput.value.trim();
    drafting = true;
    setAlert('');
    setBusy(draftBtn, true, 'Drafting…');
    paintRightPanel();
    try {
      storyboard = await api.explainerDraftScript({
        topic: topic || 'Article Breakdown',
        sourceUrl,
        notes: form.notes,
        provider: selected.provider,
        seoProvider: selected.seoProvider || selected.provider,
        category: form.category,
        format: form.format,
        theme: form.theme,
        presenter: form.presenter,
        soundDesign: form.soundDesign,
        language: form.language,
        voiceId: form.voiceId,
        captions: form.captions,
        quality: form.quality
      });
      if (!topic && storyboard?.topic) {
        form.topic = storyboard.topic;
        topicInput.value = storyboard.topic;
      }
      toast(`Storyboard drafted for ${presets.formats[form.format]?.label || form.format} · Hook ${storyboard.hookScore?.verdict ?? '—'}/100`, { kind: 'success' });
    } catch (error) {
      setAlert(errorMessage(error));
    } finally {
      drafting = false;
      setBusy(draftBtn, false);
      paintRightPanel();
    }
  }

  function submitRender(useStoryboard) {
    const selected = cli.selection();
    if (!selected || submitting) return;
    const topic = topicInput.value.trim() || storyboard?.topic || '';
    const sourceUrl = sourceUrlInput.value.trim();
    if (!topic && !sourceUrl) { setAlert('Enter a video topic or paste a reference URL first.'); topicInput.focus(); return; }
    setAlert('');
    submitting = true;
    try {
      const id = startExplainerJob({
        topic: topic || 'Article Breakdown',
        sourceUrl,
        notes: notesInput.value.trim(),
        category: form.category,
        format: form.format,
        theme: form.theme,
        presenter: form.presenter,
        soundDesign: form.soundDesign,
        language: form.language,
        voiceId: form.voiceId,
        captions: form.captions,
        quality: form.quality,
        provider: selected.provider,
        providerLabel: selected.providerLabel,
        seoProvider: selected.seoProvider || selected.provider,
        seoProviderLabel: selected.seoProviderLabel,
        ...(useStoryboard && storyboard && { storyboard: { ...storyboard, format: form.format, theme: form.theme, presenter: form.presenter, soundDesign: form.soundDesign } })
      });
      if (id) {
        toast(`Explainer ${presets.formats[form.format]?.label || 'video'} queued — rendering Explainer Guy & audio.`, { kind: 'info' });
        navigate(hrefFor.jobs(id));
      }
    } finally {
      submitting = false;
    }
  }

  /* ───────── Input Events ───────── */

  topicInput.addEventListener('input', () => {
    form.topic = topicInput.value;
    setAlert('');
    if (!storyboard) paintRightPanel();
  });
  sourceUrlInput.addEventListener('input', () => { form.sourceUrl = sourceUrlInput.value; setAlert(''); });
  notesInput.addEventListener('input', () => { form.notes = notesInput.value; });
  langSelect.addEventListener('change', () => {
    form.language = langSelect.value;
    const voices = combinedVoices();
    const match = voices.find(v => v.language === form.language);
    if (match) form.voiceId = match.id;
    paintSelects();
  });
  voiceSelect.addEventListener('change', () => { form.voiceId = voiceSelect.value; });
  soundSelect.addEventListener('change', () => { form.soundDesign = soundSelect.value; });
  captionSelect.addEventListener('change', () => { form.captions = captionSelect.value; if (!storyboard) paintRightPanel(); });
  qualitySelect.addEventListener('change', () => { form.quality = qualitySelect.value; });

  async function loadPresets() {
    if (presetsLoaded) return;
    presetsLoaded = true;
    try {
      const loaded = await api.explainerPresets();
      if (loaded?.categories && loaded?.formats && loaded?.themes) presets = loaded;
    } catch { /* Fall back to bundled defaults. */ }
    paintCategories();
    paintFormats();
    paintPresenters();
    paintThemes();
    paintSelects();
    paintRightPanel();
  }

  function applyPrefill(prefill) {
    if (!prefill || typeof prefill !== 'object') return;
    if (prefill.topic) { form.topic = prefill.topic; topicInput.value = prefill.topic; }
    if (prefill.sourceUrl) { form.sourceUrl = prefill.sourceUrl; sourceUrlInput.value = prefill.sourceUrl; }
    if (prefill.notes) { form.notes = prefill.notes; notesInput.value = prefill.notes; }
    if (prefill.category && presets.categories.some(c => c.id === prefill.category)) form.category = prefill.category;
    if (prefill.format && presets.formats[prefill.format]) form.format = prefill.format;
    if (prefill.theme && presets.themes[prefill.theme]) form.theme = prefill.theme;
    if (prefill.presenter) form.presenter = prefill.presenter;
    if (prefill.soundDesign) form.soundDesign = prefill.soundDesign;
    if (prefill.language && ['en', 'hi'].includes(prefill.language)) form.language = prefill.language;
    if (prefill.voiceId) form.voiceId = prefill.voiceId;
    if (prefill.captions) form.captions = prefill.captions;
    if (prefill.quality) form.quality = prefill.quality;
    paintCategories();
    paintFormats();
    paintPresenters();
    paintThemes();
    paintSelects();
    paintRightPanel();
  }

  cli.setValues({ provider: saved.provider, seoProvider: saved.seoProvider });
  paintCategories();
  paintFormats();
  paintPresenters();
  paintThemes();
  paintSelects();
  paintHealth();
  paintRightPanel();

  return {
    el,
    enter() {
      void loadPresets();
      void cli.scan();
      if (doctorState.status === 'idle') void runDoctor();
      if (state.explainerPrefill) {
        const prefill = state.explainerPrefill;
        set({ explainerPrefill: null });
        applyPrefill(prefill);
      }
      if (!introduced) {
        introduced = true;
        stagger([leftCard, rightPanel]);
      }
    },
    refresh() {
      return Promise.all([cli.scan(), runDoctor()]);
    }
  };
}
