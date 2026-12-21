// Explainer Studio: create original Tech, AI, Finance, and Educational motion-graphics videos
// using local AI CLIs + YouTube Agent Skills (yt-viral, yt-script, yt-package, yt-seo, yt-chapters)
// + neural Edge-TTS voiceovers + HyperFrames HTML/GSAP rendering.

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
    { id: 'tech', label: 'Tech & Software', hint: 'Systems, code, developer tools', defaultTheme: 'terminal-tech', niche: 'Tech and software engineering explainers' },
    { id: 'ai', label: 'AI & Agents', hint: 'LLMs, agents, benchmarks', defaultTheme: 'editorial-dark', niche: 'AI and machine learning explainers' },
    { id: 'finance', label: 'Finance & Markets', hint: 'Markets, investing, compounding', defaultTheme: 'finance-ledger', niche: 'Finance, investing and economics explainers' },
    { id: 'explainer', label: 'General Explainer', hint: 'Science, business, how things work', defaultTheme: 'paper-editorial', niche: 'Visual educational explainers' }
  ],
  formats: {
    short: { id: 'short', label: 'Short · 9:16', hint: '1080×1920 · 45–60s', width: 1080, height: 1920, targetSeconds: 52 },
    quick: { id: 'quick', label: 'Quick · 9:16', hint: '1080×1920 · 22–35s', width: 1080, height: 1920, targetSeconds: 28 },
    long: { id: 'long', label: 'YouTube · 16:9', hint: '1920×1080 · 2–3 min + Chapters', width: 1920, height: 1080, targetSeconds: 140 }
  },
  themes: {
    'editorial-dark': { id: 'editorial-dark', label: 'Editorial Dark', hint: 'Obsidian + cyan + amber', bg: '#080B12', surface: '#111827', accent: '#38BDF8', secondary: '#F59E0B', text: '#F8FAFC' },
    'terminal-tech': { id: 'terminal-tech', label: 'Terminal Tech', hint: 'Slate + emerald + cyan', bg: '#05090E', surface: '#0D1722', accent: '#10B981', secondary: '#22D3EE', text: '#ECFDF5' },
    'finance-ledger': { id: 'finance-ledger', label: 'Finance Ledger', hint: 'Charcoal + gold + bull green', bg: '#090B0F', surface: '#141923', accent: '#EAB308', secondary: '#22C55E', text: '#F9FAFB' },
    'paper-editorial': { id: 'paper-editorial', label: 'Paper Editorial', hint: 'Ivory paper + ink + vermilion', bg: '#F6F3EB', surface: '#FFFFFF', accent: '#DC2626', secondary: '#1D4ED8', text: '#111827' }
  },
  voices: [
    { id: 'en-us-andrew', label: 'Andrew (US English · Narrator)', language: 'en' },
    { id: 'en-us-brian', label: 'Brian (US English · Documentary)', language: 'en' },
    { id: 'en-us-ava', label: 'Ava (US English · Editorial)', language: 'en' },
    { id: 'en-in-prabhat', label: 'Prabhat (Indian English · Male)', language: 'en' },
    { id: 'en-in-neerja', label: 'Neerja (Indian English · Female)', language: 'en' },
    { id: 'hi-in-madhur', label: 'Madhur (Hindi / Hinglish · Male)', language: 'hi' },
    { id: 'hi-in-swara', label: 'Swara (Hindi / Hinglish · Female)', language: 'hi' }
  ],
  captions: [
    { id: 'kinetic', label: 'Kinetic Highlight' },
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
  let storyboard = null;
  let drafting = false;
  let researching = false;
  let submitting = false;
  let introduced = false;

  const form = {
    category: 'ai',
    format: 'short',
    theme: 'editorial-dark',
    language: 'en',
    voiceId: 'en-us-andrew',
    captions: 'kinetic',
    quality: 'looks',
    topic: '',
    notes: ''
  };

  /* ───────── Header & Engine Health ───────── */

  const healthSlot = h('div', { class: 'exp-health' });
  const refreshHealthBtn = button({ label: 'Check engine', icon: 'arrow-clockwise', variant: 'ghost', size: 'sm', onClick: () => void runDoctor() });
  const header = h('header', { class: 'page-head exp-head' },
    h('div', null,
      h('h1', { class: 'page-title', id: 'exp-title', text: 'Explainer Studio' }),
      h('p', { class: 'page-sub', text: 'Create 100% original Tech, AI & Finance motion-graphics videos with HyperFrames + YouTube Agent Skills.' })),
    h('div', { class: 'exp-head__right' }, healthSlot, refreshHealthBtn));

  /* ───────── Left Column: Director Controls ───────── */

  const catGroup = h('div', { class: 'exp-cats', role: 'group', 'aria-label': 'Video category' });
  const topicInput = h('textarea', {
    class: 'input exp-topic', id: 'exp-topic', rows: 2,
    placeholder: 'e.g. Why AI agents are replacing SaaS dashboards — or click Suggest trending topics'
  });
  const notesInput = h('textarea', {
    class: 'input exp-notes', id: 'exp-notes', rows: 2,
    placeholder: 'Optional facts, numbers, or specific examples to anchor the script'
  });

  const researchBtn = button({
    label: 'Suggest trending topics', icon: 'trend-up', variant: 'ghost', size: 'sm',
    onClick: () => void runResearch()
  });
  const researchTray = h('div', { class: 'exp-ideas', hidden: true });

  const formatGroup = h('div', { class: 'seg exp-formats', role: 'group', 'aria-label': 'Video format' });
  const themeGrid = h('div', { class: 'exp-themes', role: 'group', 'aria-label': 'Visual theme' });

  const langSelect = h('select', { class: 'input', id: 'exp-lang' },
    h('option', { value: 'en', text: 'English (Global / Indian)' }),
    h('option', { value: 'hi', text: 'Hindi / Hinglish' }));
  const voiceSelect = h('select', { class: 'input', id: 'exp-voice' });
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
      h('h2', { class: 'gen-card__title', text: 'Topic & Direction' }),
      researchBtn),
    catGroup,
    h('div', { class: 'field' },
      h('label', { class: 'field__label', htmlFor: 'exp-topic', text: 'Video topic' }),
      topicInput),
    researchTray,
    h('div', { class: 'field' },
      h('label', { class: 'field__label', htmlFor: 'exp-notes', text: 'Key facts or angle (optional)' }),
      notesInput),
    h('div', { class: 'gen-section' },
      h('div', { class: 'field' },
        h('span', { class: 'field__label', text: 'Format & Aspect Ratio' }),
        formatGroup),
      h('div', { class: 'field' },
        h('span', { class: 'field__label', text: 'Visual Design System' }),
        themeGrid)),
    h('div', { class: 'gen-section exp-audio-grid' },
      h('div', { class: 'field' }, h('label', { class: 'field__label', htmlFor: 'exp-lang', text: 'Language' }), langSelect),
      h('div', { class: 'field' }, h('label', { class: 'field__label', htmlFor: 'exp-voice', text: 'Neural Voice' }), voiceSelect),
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

  function paintHealth() {
    if (doctorState.status === 'loading') {
      healthSlot.replaceChildren(h('span', { class: 'exp-health__note' }, spinner(), 'Checking HyperFrames…'));
      return;
    }
    const d = doctorState.data;
    if (!d) {
      healthSlot.replaceChildren(chip('HyperFrames unchecked', { dot: true }));
      return;
    }
    if (d.renderReady && d.edgeTts) {
      healthSlot.replaceChildren(
        chip(`HyperFrames ${d.version || ''} Ready`.trim(), { kind: 'ok', dot: true }),
        chip('Edge Neural TTS', { kind: 'ok' }));
    } else if (d.renderReady) {
      healthSlot.replaceChildren(
        chip('HyperFrames Ready', { kind: 'ok', dot: true }),
        chip('Offline Voice Fallback', { kind: 'warn' }));
    } else {
      healthSlot.replaceChildren(chip('HyperFrames setup needed', { kind: 'bad', dot: true }));
    }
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
          paintFormats();
          paintRightPanel();
        }
      });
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
    const voices = presets.voices;
    voiceSelect.replaceChildren(...voices.map(v => h('option', { value: v.id, text: v.label })));
    if (!voices.some(v => v.id === form.voiceId)) {
      form.voiceId = voices.find(v => v.language === form.language)?.id || voices[0]?.id || 'en-us-andrew';
    }
    voiceSelect.value = form.voiceId;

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
    researchTray.replaceChildren(
      h('div', { class: 'exp-ideas__head' },
        h('span', { text: 'Trending topic ideas (yt-viral · click to load)' }),
        button({ label: 'Clear', variant: 'ghost', size: 'sm', onClick: () => { researchItems = []; paintResearch(); } })),
      h('div', { class: 'exp-ideas__list' }, ...researchItems.map(item => h('button', {
        class: 'exp-idea', type: 'button',
        onclick: () => {
          form.topic = item.topic;
          topicInput.value = item.topic;
          form.notes = [item.angle, item.visualHook ? `Visual device: ${item.visualHook}` : ''].filter(Boolean).join('\n');
          notesInput.value = form.notes;
          if (item.recommendedFormat && presets.formats[item.recommendedFormat]) {
            form.format = item.recommendedFormat;
            paintFormats();
          }
          storyboard = null;
          paintRightPanel();
          toast('Topic loaded into Explainer Studio.', { kind: 'info', ttl: 2000 });
        }
      },
      h('div', { class: 'exp-idea__top' },
        h('strong', { class: 'exp-idea__title', text: item.topic }),
        item.hookScore ? chip(`Hook ${item.hookScore}`, { kind: hookBandTone(item.hookBand) }) : null),
      h('p', { class: 'exp-idea__angle', text: item.angle }),
      h('div', { class: 'exp-idea__meta' },
        item.formula ? chip(item.formula) : null,
        item.recommendedFormat ? chip(presets.formats[item.recommendedFormat]?.label || item.recommendedFormat) : null,
        item.visualHook ? h('span', { class: 'exp-idea__visual truncate', text: item.visualHook }) : null)))));
  }

  function paintBlueprintPreview() {
    const theme = presets.themes[form.theme] || Object.values(presets.themes)[0];
    const fmt = presets.formats[form.format] || Object.values(presets.formats)[0];
    const cat = presets.categories.find(c => c.id === form.category) || presets.categories[0];
    const portrait = fmt.height > fmt.width;
    const sampleTitle = form.topic.trim() || `How ${cat.label} Explainers Work`;

    return h('div', { class: 'exp-blueprint' },
      h('div', { class: 'exp-section-head' },
        h('div', null,
          h('h2', { class: 'gen-card__title', text: 'Visual Canvas Preview' }),
          h('p', { class: 'gen-card__sub', text: `${fmt.width}×${fmt.height} · ${theme.label} · Click "Draft Script & Hooks" to edit scenes before rendering` }))),
      h('div', {
        class: 'exp-mockup ' + (portrait ? 'exp-mockup--portrait' : 'exp-mockup--landscape'),
        style: { background: theme.bg, color: theme.text, borderColor: theme.accent }
      },
      h('div', { class: 'exp-mockup__bar' },
        h('span', { class: 'exp-mockup__pill', style: { background: theme.surface, borderColor: theme.accent } },
          h('span', { class: 'exp-mockup__dot', style: { background: theme.accent } }),
          `01/07 · ${cat.label}`)),
      h('div', { class: 'exp-mockup__body' },
        h('span', { class: 'exp-mockup__badge', style: { background: theme.accent, color: theme.bg } }, cat.id.toUpperCase()),
        h('h3', { class: 'exp-mockup__title', text: sampleTitle }),
        h('div', { class: 'exp-mockup__bars' },
          h('span', { style: { width: '42%', background: theme.secondary } }),
          h('span', { style: { width: '88%', background: theme.accent } }),
          h('span', { style: { width: '64%', background: theme.text, opacity: '0.4' } }))),
      form.captions !== 'off' && h('div', { class: 'exp-mockup__cap' },
        h('span', { text: 'Word-synced ' }),
        h('span', { style: { background: theme.accent, color: theme.bg, padding: '1px 6px', borderRadius: '4px' }, text: 'captions' }),
        h('span', { text: ' inside safe area' }))),
      h('ul', { class: 'exp-pipeline-list' },
        h('li', null, icon('magic-wand'), h('span', null, h('strong', { text: 'yt-script + hookscore.py' }), ' — writes 5 formula hooks and locks the highest-scoring opener')),
        h('li', null, icon('microphone-stage'), h('span', null, h('strong', { text: 'Per-Scene Neural Voice' }), ' — Edge-TTS word timings mastered to -14 LUFS')),
        h('li', null, icon('chart-line-up'), h('span', null, h('strong', { text: 'HyperFrames Motion Engine' }), ' — 10 crisp HTML/SVG/GSAP visual templates + 1280×720 thumbnail')),
        h('li', null, icon('paper-plane-tilt'), h('span', null, h('strong', { text: 'Ready to Publish' }), ' — lands in Library with SEO title, tags, chapters & Direct Browser / Zernio scheduling'))));
  }

  function paintStoryboardEditor() {
    const hs = storyboard.hookScore;
    const totalWords = storyboard.scenes.reduce((acc, s) => acc + String(s.narration || '').trim().split(/\s+/).filter(Boolean).length, 0);
    const estSec = Math.round(totalWords / 2.55);

    const renderDraftBtn = button({
      label: 'Render This Storyboard', icon: 'play', fill: true, variant: 'primary', size: 'sm',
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
          h('span', { class: 'exp-hook-card__eyebrow', text: 'yt-script · Hook Score' }),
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
        placeholder: 'On-screen headline (<= 7 words)', 'aria-label': `Headline for scene ${idx + 1}`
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
          h('span', { class: 'exp-scene__chapter truncate', text: scene.chapter || scene.kicker || 'Scene' }),
          typeSelect),
        headlineInput,
        narrArea);
    });

    return h('div', { class: 'exp-storyboard' },
      h('div', { class: 'exp-section-head' },
        h('div', null,
          h('h2', { class: 'gen-card__title', text: 'Editable Storyboard' }),
          h('p', { class: 'gen-card__sub num', text: `${storyboard.scenes.length} scenes · ${totalWords} words · ~${estSec}s runtime` })),
        h('div', { class: 'exp-storyboard__actions' }, clearDraftBtn, renderDraftBtn)),
      hookPanel,
      h('div', { class: 'exp-scenes' }, ...sceneCards));
  }

  function paintRightPanel() {
    if (drafting) {
      rightPanel.replaceChildren(h('div', { class: 'exp-loading' },
        spinner('lg'),
        h('h3', { text: 'Drafting retention script & scoring 5 hooks…' }),
        h('p', { class: 'muted', text: 'Applying yt-script formulas, hookscore.py, and motion-graphics scene direction.' })));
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
    setBusy(researchBtn, true, 'Researching…');
    try {
      const result = await api.explainerResearchTopics({
        provider: selected.provider,
        seoProvider: selected.seoProvider || selected.provider,
        category: form.category,
        language: form.language,
        format: form.format,
        theme: form.theme,
        voiceId: form.voiceId
      });
      researchItems = Array.isArray(result?.topics) ? result.topics : [];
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
    if (!topic) { setAlert('Enter a video topic first (or click Suggest trending topics).'); topicInput.focus(); return; }
    if (!selected || drafting) return;
    form.topic = topic;
    form.notes = notesInput.value.trim();
    drafting = true;
    setAlert('');
    setBusy(draftBtn, true, 'Drafting…');
    paintRightPanel();
    try {
      storyboard = await api.explainerDraftScript({
        topic, notes: form.notes,
        provider: selected.provider,
        seoProvider: selected.seoProvider || selected.provider,
        category: form.category,
        format: form.format,
        theme: form.theme,
        language: form.language,
        voiceId: form.voiceId,
        captions: form.captions,
        quality: form.quality
      });
      toast(`Storyboard drafted · Hook score ${storyboard.hookScore?.verdict ?? '—'}/100`, { kind: 'success' });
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
    if (!topic) { setAlert('Enter a video topic first.'); topicInput.focus(); return; }
    setAlert('');
    submitting = true;
    try {
      const id = startExplainerJob({
        topic,
        notes: notesInput.value.trim(),
        category: form.category,
        format: form.format,
        theme: form.theme,
        language: form.language,
        voiceId: form.voiceId,
        captions: form.captions,
        quality: form.quality,
        provider: selected.provider,
        providerLabel: selected.providerLabel,
        seoProvider: selected.seoProvider || selected.provider,
        seoProviderLabel: selected.seoProviderLabel,
        ...(useStoryboard && storyboard && { storyboard })
      });
      if (id) {
        toast('Explainer job queued — rendering motion graphics & voiceover.', { kind: 'info' });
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
  notesInput.addEventListener('input', () => { form.notes = notesInput.value; });
  langSelect.addEventListener('change', () => {
    form.language = langSelect.value;
    const match = presets.voices.find(v => v.language === form.language);
    if (match) form.voiceId = match.id;
    paintSelects();
  });
  voiceSelect.addEventListener('change', () => { form.voiceId = voiceSelect.value; });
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
    paintThemes();
    paintSelects();
    paintRightPanel();
  }

  function applyPrefill(prefill) {
    if (!prefill || typeof prefill !== 'object') return;
    if (prefill.topic) { form.topic = prefill.topic; topicInput.value = prefill.topic; }
    if (prefill.notes) { form.notes = prefill.notes; notesInput.value = prefill.notes; }
    if (prefill.category && presets.categories.some(c => c.id === prefill.category)) form.category = prefill.category;
    if (prefill.format && presets.formats[prefill.format]) form.format = prefill.format;
    if (prefill.theme && presets.themes[prefill.theme]) form.theme = prefill.theme;
    if (prefill.language && ['en', 'hi'].includes(prefill.language)) form.language = prefill.language;
    if (prefill.voiceId) form.voiceId = prefill.voiceId;
    if (prefill.captions) form.captions = prefill.captions;
    if (prefill.quality) form.quality = prefill.quality;
    paintCategories();
    paintFormats();
    paintThemes();
    paintSelects();
    paintRightPanel();
  }

  cli.setValues({ provider: saved.provider, seoProvider: saved.seoProvider });
  paintCategories();
  paintFormats();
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
