// Manage local publishing profiles: Direct Browser (Chrome/BrowserSkill), Direct API (YouTube/Facebook), or Zernio.
import { debounce, h, icon, setText } from '../core/dom.js';
import { state } from '../core/store.js';
import { api, errorMessage } from '../core/api.js';
import { toast } from '../core/toast.js';
import { button, iconButton, openDialog, setBusy } from '../core/components.js';
import { plural } from '../core/format.js';
import {
  addProfile, addDirectApiProfile, updateDirectApiProfile,
  addDirectBrowserProfile, updateDirectBrowserProfile,
  listBrowsers, startYoutubeOAuth, listZernioProfiles,
  renameProfile, removeProfile, updateProfileKeys
} from '../core/account.js';

export const DASHBOARD_URL = 'https://zernio.com/dashboard';
const API_KEYS_URL = 'https://zernio.com/dashboard/api-keys';
const GOOGLE_CONSOLE_URL = 'https://console.cloud.google.com/apis/credentials';
const META_DEV_URL = 'https://developers.facebook.com/tools/explorer/';
const KEY_PATTERN = /^[!-~]{20,512}$/;
const ALL_ACCOUNTS = '';
const COPY = {
  add: { title: 'Add publishing profile', submit: 'Verify and add', busy: 'Verifying…' },
  keys: { title: 'Edit connection', submit: 'Verify and save', busy: 'Verifying…' },
  rename: { title: 'Rename profile', submit: 'Save name', busy: 'Saving…' },
  remove: { title: 'Remove profile', submit: 'Remove profile', busy: 'Removing…' }
};

export function openDashboard(url = DASHBOARD_URL) {
  return api.openExternal(url)
    .catch(error => toast('Could not open the link. ' + errorMessage(error), { kind: 'error' }));
}

function secretField({ id, label, placeholder = '', hint = '', linkText = '', linkUrl = '', maxLength = 512, iconName = 'key' }) {
  const input = h('input', {
    class: 'input mono', id, type: 'password', autocomplete: 'off', autocapitalize: 'off',
    spellcheck: false, maxLength, placeholder, 'aria-describedby': hint ? id + '-hint' : undefined
  });
  const reveal = iconButton({ icon: 'eye', label: 'Show ' + label, size: 'sm', ghost: true, cls: 'conn-reveal' });
  function show(visible) {
    input.type = visible ? 'text' : 'password';
    reveal.setAttribute('aria-pressed', String(visible));
    reveal.setAttribute('aria-label', 'Show ' + label);
    reveal.title = visible ? 'Hide ' + label : 'Show ' + label;
    reveal.replaceChildren(icon(visible ? 'eye-slash' : 'eye'));
  }
  reveal.addEventListener('click', () => {
    show(input.type === 'password');
    input.focus();
  });
  show(false);

  const link = linkText && linkUrl ? h('a', {
    class: 'conn-link', href: linkUrl, text: linkText,
    onclick: event => { event.preventDefault(); openDashboard(linkUrl); }
  }) : null;
  const caption = h('div', { class: 'field__label' }, h('label', { htmlFor: id, text: label }), link);
  const field = h('div', { class: 'field' }, caption,
    h('div', { class: 'input-wrap' }, icon(iconName, { cls: 'input-wrap__lead' }), input,
      h('div', { class: 'input-wrap__trail' }, reveal)),
    hint && h('div', { class: 'field__msg', id: id + '-hint', text: hint }));
  return { field, input, reveal, show };
}

/** The Zernio profiles the typed key can see. Loads once the key looks complete. */
function zernioProfileField(selected) {
  const select = h('select', { class: 'input', id: 'zernio-profile', 'aria-describedby': 'zernio-profile-hint' },
    h('option', { value: ALL_ACCOUNTS, text: 'All connected accounts' }));
  const hint = h('div', { class: 'field__msg', id: 'zernio-profile-hint',
    role: 'status',
    text: 'Paste your API key to list its Zernio profiles. Use one profile per YouTube channel or brand.' });
  const retry = button({ label: 'Retry profile lookup', icon: 'arrow-clockwise', size: 'sm', onClick: () => load() });
  retry.hidden = true;
  const field = h('div', { class: 'field' },
    h('label', { class: 'field__label', htmlFor: select.id, text: 'Zernio profile' }), select, hint, retry);
  let currentKey = '';
  let status = 'idle';
  let request = 0;
  let locked = false;

  function paint() {
    select.disabled = locked || status !== 'ready';
    retry.hidden = status !== 'error';
    retry.disabled = locked;
    field.setAttribute('aria-busy', String(status === 'loading'));
    hint.dataset.tone = status === 'error' ? 'error' : '';
  }

  function setKey(key) {
    if (key === currentKey) return;
    currentKey = key;
    request++;
    status = 'idle';
    select.replaceChildren(h('option', { value: '', text: 'Choose a Zernio profile' }));
    setText(hint, KEY_PATTERN.test(key) ? 'Checking the new key…' : 'Enter your API key to load its Zernio profiles.');
    paint();
  }

  async function load() {
    if (!KEY_PATTERN.test(currentKey) || ['ready', 'loading'].includes(status) || locked) return;
    const ticket = ++request;
    status = 'loading';
    paint();
    setText(hint, 'Loading Zernio profiles…');
    try {
      const profiles = await listZernioProfiles(currentKey);
      if (ticket !== request) return;
      if (!Array.isArray(profiles) || profiles.some(item => !item?.id || typeof item.name !== 'string')) {
        throw new Error('Zernio returned an unexpected profile list.');
      }
      const missing = selected && !profiles.some(item => item.id === selected);
      select.replaceChildren(...[
        missing && h('option', { value: selected, disabled: true, text: 'Saved Zernio profile unavailable' }),
        h('option', { value: ALL_ACCOUNTS, text: 'All connected accounts' }),
        ...profiles.map(item => h('option', { value: item.id, text: item.name + (item.isDefault ? ' (default)' : '') }))
      ].filter(Boolean));
      select.value = selected || ALL_ACCOUNTS;
      status = 'ready';
      setText(hint, missing ? 'Choose which accounts to use with this key.' : profiles.length > 1
        ? `${plural(profiles.length, 'Zernio profile')} found. Each one can hold one account per network.`
        : 'Posts go to the accounts connected in your Zernio dashboard.');
    } catch (error) {
      if (ticket !== request) return;
      status = 'error';
      setText(hint, errorMessage(error));
    } finally {
      if (ticket === request) paint();
    }
  }

  paint();
  return {
    field, select, setKey, load,
    lock(value) { locked = value; paint(); },
    get valid() { return status === 'ready' && select.selectedOptions[0] && !select.selectedOptions[0].disabled; }
  };
}

/** Direct Browser (Chrome + BrowserSkill) configuration panel. */
function directBrowserPanel(saved) {
  const initialBrowser = saved?.browser || '';
  const select = h('select', { class: 'input', id: 'direct-browser-select' });
  const refreshBtn = button({ label: 'Refresh', icon: 'arrow-clockwise', size: 'sm', onClick: () => load() });
  const hint = h('div', { class: 'field__msg', role: 'status',
    text: 'Uploads natively through your already-signed-in Chrome browser (YouTube Studio & Meta Business Suite). Free, no API audit.' });

  const folder = h('input', {
    class: 'input mono', id: 'db-chrome-folder', maxLength: 64, value: saved?.chromeProfileDir || '',
    placeholder: 'Profile 1', spellcheck: false, autocomplete: 'off'
  });

  const ytToggle = h('input', { type: 'checkbox', id: 'db-yt-enable', checked: saved ? saved.enableYoutube !== false : true });
  const ytChannel = h('input', {
    class: 'input mono', id: 'db-yt-channel', maxLength: 64, value: saved?.youtubeChannelId || '',
    placeholder: 'Auto-detect from YouTube Studio (optional UC…)'
  });
  const ytSub = h('div', { class: 'conn-subfields', hidden: !ytToggle.checked },
    h('div', { class: 'field' },
      h('label', { class: 'field__label', htmlFor: 'db-yt-channel', text: 'YouTube Channel ID (optional)' }),
      ytChannel));
  ytToggle.addEventListener('change', () => { ytSub.hidden = !ytToggle.checked; });

  const fbToggle = h('input', { type: 'checkbox', id: 'db-fb-enable', checked: Boolean(saved?.enableFacebook) });
  const fbPage = h('input', {
    class: 'input mono', id: 'db-fb-page', maxLength: 64, value: saved?.facebookPageId || '',
    placeholder: 'Optional Meta Business Suite asset/page ID'
  });
  const fbSub = h('div', { class: 'conn-subfields', hidden: !fbToggle.checked },
    h('div', { class: 'field' },
      h('label', { class: 'field__label', htmlFor: 'db-fb-page', text: 'Facebook Page / Asset ID (optional)' }),
      fbPage,
      h('div', { class: 'field__msg', text: 'Leave blank to use your default Page in Meta Business Suite, or paste the numeric Page ID.' })));
  fbToggle.addEventListener('change', () => { fbSub.hidden = !fbToggle.checked; });

  const el = h('div', { class: 'conn-panel' },
    h('div', { class: 'field' },
      h('label', { class: 'field__label', htmlFor: select.id, text: 'Connected Chrome profile (BrowserSkill)' }),
      h('div', { class: 'conn-row' }, select, refreshBtn),
      hint),
    h('div', { class: 'field' },
      h('label', { class: 'field__label', htmlFor: folder.id, text: 'Chrome profile folder' }),
      folder,
      h('div', { class: 'field__msg', text: 'Lets Autopilot open this Chrome window when it is closed. In that window, visit chrome://version and copy the last part of Profile Path.' })),
    h('div', { class: 'conn-section' },
      h('label', { class: 'conn-check' }, ytToggle, h('span', { text: 'YouTube Shorts (via YouTube Studio)' })),
      ytSub),
    h('div', { class: 'conn-section' },
      h('label', { class: 'conn-check' }, fbToggle, h('span', { text: 'Facebook Reels (via Meta Business Suite)' })),
      fbSub));

  let locked = false;
  let loaded = false;
  let ticket = 0;

  function renderOptions(browsers) {
    const opts = [];
    const seen = new Set();
    for (const item of browsers) {
      const value = item.selector || item.label || item.instance;
      if (!value || seen.has(value)) continue;
      seen.add(value);
      const label = item.label ? `${item.label} (${item.instance})` : item.instance;
      opts.push(h('option', { value, text: label }));
    }
    if (initialBrowser && !seen.has(initialBrowser)) {
      opts.unshift(h('option', { value: initialBrowser, text: `${initialBrowser} (currently disconnected)` }));
    }
    if (!opts.length) {
      opts.push(h('option', { value: '', disabled: true, text: 'No Chrome browsers connected' }));
    }
    select.replaceChildren(...opts);
    if (initialBrowser && seen.has(initialBrowser)) select.value = initialBrowser;
    else if (opts[0] && !opts[0].disabled) select.value = opts[0].value;
  }

  async function load() {
    const id = ++ticket;
    select.disabled = true;
    setBusy(refreshBtn, true, 'Checking…');
    hint.dataset.tone = '';
    setText(hint, 'Detecting connected Chrome browsers via BrowserSkill…');
    try {
      const browsers = await listBrowsers();
      if (id !== ticket) return;
      loaded = true;
      renderOptions(browsers);
      if (browsers.length) {
        setText(hint, `${plural(browsers.length, 'Chrome browser')} ready. Make sure YouTube Studio / Meta Business Suite are signed in.`);
      } else {
        hint.dataset.tone = 'error';
        setText(hint, 'No browser connected to BrowserSkill. Open Chrome with the BrowserSkill extension, then click Refresh.');
      }
    } catch (error) {
      if (id !== ticket) return;
      renderOptions([]);
      hint.dataset.tone = 'error';
      setText(hint, errorMessage(error));
    } finally {
      if (id === ticket) {
        setBusy(refreshBtn, false);
        select.disabled = locked;
        refreshBtn.disabled = locked;
      }
    }
  }

  renderOptions([]);
  return {
    el,
    ensureLoaded() { if (!loaded) void load(); },
    lock(value) {
      locked = value;
      for (const node of [select, refreshBtn, folder, ytToggle, ytChannel, fbToggle, fbPage]) node.disabled = value;
    },
    validate() {
      if (!select.value) return 'Select a connected Chrome browser profile (open Chrome with BrowserSkill and click Refresh).';
      if (!ytToggle.checked && !fbToggle.checked) return 'Enable at least one destination (YouTube Shorts or Facebook Reels).';
      return '';
    },
    payload() {
      return {
        browser: select.value,
        chromeProfileDir: folder.value.trim(),
        enableYoutube: ytToggle.checked,
        enableFacebook: fbToggle.checked,
        youtubeChannelId: ytChannel.value.trim(),
        facebookPageId: fbPage.value.trim()
      };
    }
  };
}

/** Direct Official API (YouTube Data API v3 + Facebook Page Reels Graph API v25.0) panel. */
function directApiPanel(saved, editingExisting) {
  const hasSavedYt = Boolean(editingExisting && saved?.hasYoutube);
  const hasSavedFb = Boolean(editingExisting && saved?.hasFacebook);

  const ytToggle = h('input', { type: 'checkbox', id: 'da-yt-enable', checked: editingExisting ? hasSavedYt : true });
  const ytClientId = h('input', {
    class: 'input mono', id: 'da-yt-client-id', autocomplete: 'off', spellcheck: false, maxLength: 256,
    value: saved?.youtubeClientId || '', placeholder: '123456789-….apps.googleusercontent.com'
  });
  const ytClientSecret = secretField({
    id: 'da-yt-client-secret', label: 'Google OAuth Client Secret',
    placeholder: hasSavedYt ? '(saved — leave blank to keep)' : 'GOCSPX-…',
    linkText: 'Google Cloud Console', linkUrl: GOOGLE_CONSOLE_URL
  });
  const ytRefresh = secretField({
    id: 'da-yt-refresh', label: 'YouTube Refresh Token',
    placeholder: hasSavedYt ? '(saved — leave blank to keep)' : 'Click “Sign in with Google” below',
    hint: 'Encrypted with OS keychain. Note: new Google projects keep API uploads Private until you pass YouTube’s free Compliance Audit.'
  });
  const oauthStatus = h('div', { class: 'conn-oauth-status', role: 'status', text: '' });
  const oauthBtn = button({
    label: 'Sign in with Google', icon: 'google-logo', size: 'sm',
    onClick: async () => {
      const cid = ytClientId.value.trim();
      const sec = ytClientSecret.input.value.trim();
      if (!cid || !sec) {
        oauthStatus.dataset.tone = 'error';
        setText(oauthStatus, 'Enter your Google OAuth Client ID and Client Secret first.');
        return;
      }
      setBusy(oauthBtn, true, 'Waiting for Google…');
      oauthStatus.dataset.tone = '';
      setText(oauthStatus, 'Finish signing in inside your browser tab…');
      try {
        const res = await startYoutubeOAuth(cid, sec);
        ytRefresh.input.value = res.refreshToken || '';
        oauthStatus.dataset.tone = 'ok';
        setText(oauthStatus, `Signed in as ${res.channelTitle || res.channelId}.`);
      } catch (err) {
        oauthStatus.dataset.tone = 'error';
        setText(oauthStatus, errorMessage(err));
      } finally {
        setBusy(oauthBtn, false);
      }
    }
  });
  const ytSub = h('div', { class: 'conn-subfields', hidden: !ytToggle.checked },
    h('div', { class: 'field' },
      h('label', { class: 'field__label', htmlFor: ytClientId.id, text: 'Google OAuth Client ID (Desktop app)' }),
      ytClientId),
    ytClientSecret.field,
    h('div', { class: 'conn-row' }, oauthBtn, oauthStatus),
    ytRefresh.field);
  ytToggle.addEventListener('change', () => { ytSub.hidden = !ytToggle.checked; });

  const fbToggle = h('input', { type: 'checkbox', id: 'da-fb-enable', checked: editingExisting ? hasSavedFb : false });
  const fbPageId = h('input', {
    class: 'input mono', id: 'da-fb-page-id', autocomplete: 'off', spellcheck: false, maxLength: 64,
    value: saved?.facebookPageId || '', placeholder: '123456789012345'
  });
  const fbToken = secretField({
    id: 'da-fb-token', label: 'Facebook Page Access Token',
    placeholder: hasSavedFb ? '(saved — leave blank to keep)' : 'EAAG…',
    hint: 'Requires pages_manage_posts & pages_read_engagement. Meta Live Mode is required for public Reels.',
    linkText: 'Meta Graph Explorer', linkUrl: META_DEV_URL
  });
  const fbSub = h('div', { class: 'conn-subfields', hidden: !fbToggle.checked },
    h('div', { class: 'field' },
      h('label', { class: 'field__label', htmlFor: fbPageId.id, text: 'Facebook Page ID' }),
      fbPageId),
    fbToken.field);
  fbToggle.addEventListener('change', () => { fbSub.hidden = !fbToggle.checked; });

  const el = h('div', { class: 'conn-panel' },
    h('div', { class: 'conn-section' },
      h('label', { class: 'conn-check' }, ytToggle, h('span', { text: 'YouTube Data API v3 (Free)' })),
      ytSub),
    h('div', { class: 'conn-section' },
      h('label', { class: 'conn-check' }, fbToggle, h('span', { text: 'Facebook Page Reels API (Free)' })),
      fbSub));

  const controls = [
    ytToggle, ytClientId, ytClientSecret.input, ytClientSecret.reveal, oauthBtn, ytRefresh.input, ytRefresh.reveal,
    fbToggle, fbPageId, fbToken.input, fbToken.reveal
  ];

  return {
    el,
    lock(value) { for (const node of controls) node.disabled = value; },
    validate() {
      if (!ytToggle.checked && !fbToggle.checked) return 'Enable at least one platform (YouTube or Facebook).';
      if (ytToggle.checked) {
        if (!ytClientId.value.trim()) return 'Enter your Google OAuth Client ID.';
        if (!hasSavedYt && !ytClientSecret.input.value.trim()) return 'Enter your Google OAuth Client Secret.';
        if (!hasSavedYt && !ytRefresh.input.value.trim()) return 'Click “Sign in with Google” (or paste a refresh token) to connect YouTube.';
      }
      if (fbToggle.checked) {
        if (!/^\d{4,32}$/.test(fbPageId.value.trim())) return 'Enter a numeric Facebook Page ID.';
        if (!hasSavedFb && !fbToken.input.value.trim()) return 'Enter your Facebook Page Access Token.';
      }
      return '';
    },
    payload() {
      return {
        youtube: {
          enabled: ytToggle.checked,
          clientId: ytClientId.value.trim(),
          clientSecret: ytClientSecret.input.value.trim(),
          refreshToken: ytRefresh.input.value.trim()
        },
        facebook: {
          enabled: fbToggle.checked,
          pageId: fbPageId.value.trim(),
          accessToken: fbToken.input.value.trim()
        }
      };
    },
    clearSecrets() {
      ytClientSecret.input.value = '';
      ytRefresh.input.value = '';
      fbToken.input.value = '';
    }
  };
}

function announceConnected(profile) {
  const count = profile?.platforms.length ?? 0;
  if (count) {
    toast(profile.name + ' verified. ' + plural(count, 'destination') + ' linked.');
    return;
  }
  if (profile?.service === 'zernio') {
    toast(profile?.name + ' verified. Connect YouTube or Instagram in your Zernio dashboard, then verify again.', {
      kind: 'info', action: { label: 'Open dashboard', run: () => openDashboard() }
    });
    return;
  }
  toast((profile?.name || 'Profile') + ' saved.');
}

export function openProfileDialog(mode = 'add', profile = state.account) {
  if (state.accountPending || document.querySelector('dialog.conn[open]') || (mode !== 'add' && !profile)) return;
  const copy = { ...COPY[mode] };
  if (mode === 'keys' && profile?.needsKey) Object.assign(copy, { title: 'Update connection', submit: 'Verify and switch' });
  const editingConnection = mode === 'add' || mode === 'keys';
  const editingName = mode === 'add' || mode === 'rename';
  const removing = mode === 'remove';

  let provider = mode === 'keys'
    ? (['direct-browser', 'direct-api', 'zernio'].includes(profile?.service) ? profile.service : 'zernio')
    : 'direct-browser';

  const name = editingName ? h('input', {
    class: 'input', id: 'profile-name', required: true, maxLength: 60, value: mode === 'rename' ? profile.name : '',
    placeholder: 'For example, ATX Comedy Direct'
  }) : null;

  // Zernio panel fields
  const key = editingConnection ? secretField({
    id: 'profile-api-key', label: 'Zernio API key', placeholder: 'sk_…',
    hint: 'Stored with your operating system’s credential encryption. Zernio never shows a key twice, so keep a copy.',
    linkText: 'Create a key', linkUrl: API_KEYS_URL
  }) : null;
  const zernioProfile = editingConnection ? zernioProfileField(profile?.zernioProfile?.id) : null;
  const zernioPanel = editingConnection ? h('div', { class: 'conn-panel' }, key.field, zernioProfile.field) : null;

  // Direct Browser & Direct API panels
  const browserPanel = editingConnection ? directBrowserPanel(mode === 'keys' ? profile?.directBrowser : null) : null;
  const apiPanel = editingConnection ? directApiPanel(mode === 'keys' ? profile?.directApi : null, mode === 'keys' && profile?.service === 'direct-api') : null;

  // 3-way provider selector
  const providerButtons = {};
  const tabs = editingConnection ? h('div', { class: 'conn-tabs', role: 'group', 'aria-label': 'Publishing method' },
    ...[
      ['direct-browser', 'Direct Browser', 'Free · Chrome'],
      ['direct-api', 'Direct API', 'Free · OAuth'],
      ['zernio', 'Zernio', 'Managed API']
    ].map(([id, titleText, subText]) => {
      const btn = h('button', {
        type: 'button', class: 'conn-tab', 'aria-pressed': String(provider === id),
        onclick: () => setProvider(id)
      }, h('span', { text: titleText }), h('span', { class: 'conn-tab__sub', text: subText }));
      providerButtons[id] = btn;
      return btn;
    })) : null;

  const descEl = h('p');
  function updateDescription() {
    if (mode === 'rename') { setText(descEl, 'Choose a name you’ll recognize when publishing a clip.'); return; }
    if (removing) { setText(descEl, `Remove “${profile?.name}” from 2PixelHack. Your published videos are not affected.`); return; }
    if (provider === 'direct-browser') {
      setText(descEl, 'Publish directly to YouTube Shorts and Facebook Reels using your signed-in Chrome browser (zero fees, no API audit).');
    } else if (provider === 'direct-api') {
      setText(descEl, 'Connect your own free YouTube Data API v3 OAuth app and/or Facebook Page Reels API directly.');
    } else {
      setText(descEl, mode === 'keys' && profile?.needsKey
        ? `“${profile?.name}” was set up for Ayrshare. Connect Direct Browser, Direct API, or Zernio to keep its Autopilot settings.`
        : 'Connect your accounts in Zernio, then paste an API key here.');
    }
  }

  function setProvider(next) {
    provider = next;
    for (const [id, btn] of Object.entries(providerButtons)) btn.setAttribute('aria-pressed', String(id === next));
    if (browserPanel) browserPanel.el.hidden = next !== 'direct-browser';
    if (apiPanel) apiPanel.el.hidden = next !== 'direct-api';
    if (zernioPanel) zernioPanel.hidden = next !== 'zernio';
    if (key) key.input.required = next === 'zernio';
    if (next === 'direct-browser') browserPanel?.ensureLoaded();
    error.hidden = true;
    updateDescription();
  }

  const errorText = h('div', { class: 'callout__body' });
  const error = h('div', { class: 'callout callout--bad', role: 'alert', hidden: true }, icon('warning-circle'), errorText);
  const autopilots = removing ? state.autopilot.profiles.filter(item => item.publish?.profileId === profile.id) : [];
  const autopilotWarning = autopilots.length ? h('div', { class: 'callout callout--warn' }, icon('warning'),
    h('div', { class: 'callout__body', text: `Used by Autopilot ${autopilots.map(item => '“' + item.name + '”').join(', ')}. ` +
      `${autopilots.length === 1 ? 'It' : 'They'} can’t schedule posts until you choose another publishing profile in Autopilot.` })) : null;

  const cancel = button({ label: 'Cancel', variant: 'ghost', onClick: () => dialog.close() });
  const submit = button({ label: copy.submit, variant: removing ? 'danger' : 'primary', type: 'submit' });

  const form = h('form', { class: 'dialog__panel', novalidate: true },
    h('header', { class: 'dialog__head' },
      h('div', { class: 'dialog__icon' }, icon(removing ? 'trash' : 'user-circle')),
      h('div', { class: 'dialog__title' },
        h('h2', { id: 'profile-dialog-title', text: copy.title }),
        descEl)),
    h('div', { class: 'dialog__body' },
      name && h('div', { class: 'field' }, h('label', { class: 'field__label', htmlFor: name.id, text: 'Profile name' }), name),
      tabs,
      browserPanel?.el,
      apiPanel?.el,
      zernioPanel,
      autopilotWarning,
      error),
    h('footer', { class: 'dialog__foot' }, cancel, submit));

  const dialog = h('dialog', { class: 'dialog conn', 'aria-labelledby': 'profile-dialog-title' }, form);
  let busy = false;
  let backdropDown = false;

  const loadProfiles = debounce(() => zernioProfile.load(), 450);
  if (key) {
    key.input.addEventListener('input', () => { zernioProfile.setKey(key.input.value.trim()); loadProfiles(); });
    key.input.addEventListener('blur', () => { loadProfiles.cancel(); void zernioProfile.load(); });
  }

  if (editingConnection) setProvider(provider);
  else updateDescription();

  function pending(value) {
    busy = value;
    setBusy(submit, value, copy.busy);
    setText(cancel.querySelector('.btn__label'), value ? 'Close' : 'Cancel');
    if (name) name.disabled = value;
    for (const btn of Object.values(providerButtons)) btn.disabled = value;
    if (key) { key.input.disabled = value; key.reveal.disabled = value; }
    zernioProfile?.lock(value);
    browserPanel?.lock(value);
    apiPanel?.lock(value);
    form.setAttribute('aria-busy', String(value));
  }

  function showError(msg) {
    setText(errorText, msg);
    error.hidden = false;
  }

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (busy) return;
    error.hidden = true;
    if (name && !name.value.trim()) {
      showError('Enter a profile name.');
      name.focus();
      return;
    }
    if (editingConnection) {
      if (provider === 'direct-browser') {
        const msg = browserPanel.validate();
        if (msg) { showError(msg); return; }
      } else if (provider === 'direct-api') {
        const msg = apiPanel.validate();
        if (msg) { showError(msg); return; }
      } else {
        if (!KEY_PATTERN.test(key.input.value.trim())) {
          showError('Enter a valid Zernio API key. It starts with sk_.');
          key.input.focus();
          return;
        }
        if (!zernioProfile.valid) {
          void zernioProfile.load();
          showError('Load the Zernio profiles and choose which accounts to use before saving.');
          if (!zernioProfile.select.disabled) zernioProfile.select.focus();
          return;
        }
      }
    }

    try {
      pending(true);
      if (mode === 'add') {
        if (provider === 'direct-browser') {
          announceConnected(await addDirectBrowserProfile(name.value, browserPanel.payload()));
        } else if (provider === 'direct-api') {
          announceConnected(await addDirectApiProfile(name.value, apiPanel.payload()));
        } else {
          announceConnected(await addProfile(name.value, key.input.value, zernioProfile.select.value ?? ALL_ACCOUNTS));
        }
      } else if (mode === 'keys') {
        if (provider === 'direct-browser') {
          announceConnected(await updateDirectBrowserProfile(profile.id, browserPanel.payload()));
        } else if (provider === 'direct-api') {
          announceConnected(await updateDirectApiProfile(profile.id, apiPanel.payload()));
        } else {
          announceConnected(await updateProfileKeys(profile.id, key.input.value, zernioProfile.select.value ?? ALL_ACCOUNTS));
        }
      } else if (mode === 'rename') {
        await renameProfile(profile.id, name.value);
        toast('Profile renamed.');
      } else if (removing) {
        await removeProfile(profile.id);
        toast('Removed ' + profile.name + '.');
      }
      dialog.close();
    } catch (failure) {
      if (dialog.open) showError(errorMessage(failure));
      else toast(errorMessage(failure), { kind: 'error' });
    } finally {
      pending(false);
      if (dialog.open) submit.focus();
    }
  });
  form.addEventListener('input', () => { error.hidden = true; });
  dialog.addEventListener('pointerdown', event => { backdropDown = event.target === dialog; });
  dialog.addEventListener('click', event => {
    if (backdropDown && event.target === dialog) dialog.close();
    backdropDown = false;
  });

  const opener = document.activeElement;
  document.body.append(dialog);
  openDialog(dialog, name || cancel);
  dialog.addEventListener('close', () => {
    loadProfiles.cancel();
    zernioProfile?.setKey('');
    apiPanel?.clearSecrets();
    dialog.remove();
    if (opener instanceof HTMLElement && opener.closest('[hidden]')) {
      const fallback = document.querySelector('dialog[open] .sheet-close, [data-view="publishing"]:not([hidden]) #add-profile');
      fallback?.focus({ preventScroll: true });
    }
  });
}
