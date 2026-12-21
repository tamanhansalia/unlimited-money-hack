// Publishing page: the Zernio connection and linked destinations.
import { h, icon, reconcile, setText, stagger } from '../core/dom.js';
import { state, subscribe } from '../core/store.js';
import { ago, plural } from '../core/format.js';
import { errorMessage } from '../core/api.js';
import { toast } from '../core/toast.js';
import { button, chip, setBusy, spinner } from '../core/components.js';
import { SUPPORTED, platformInfo, refreshAccount, reverifyAccount } from '../core/account.js';
import { DASHBOARD_URL, openProfileDialog, openDashboard } from './connect.js';
import { createProfileSelect } from './profiles.js';

/* ───────── Pure helpers ───────── */

/** Everything the page shows, derived from the store. */
function describe() {
  const { account, accountStatus, accountError } = state;
  const failed = accountStatus === 'error';
  const linked = new Set(account?.platforms);
  return {
    account,
    failed,
    first: !account && (accountStatus === 'idle' || accountStatus === 'loading'),
    checking: accountStatus === 'loading',
    connected: Boolean(account),
    legacy: Boolean(account?.needsKey),
    error: accountError,
    linked,
    rows: [...new Set([...SUPPORTED, ...linked])]
  };
}

function statusOf(vm, verifying) {
  if (verifying) return { key: 'verifying', text: 'Verifying…', busy: true };
  if (state.accountPending) return { key: 'changing', text: 'Updating profiles…', busy: true };
  if (vm.first || vm.checking) return { key: 'checking', text: 'Checking…', busy: true };
  if (vm.failed) return { key: 'bad', text: 'Unavailable', kind: 'bad' };
  if (vm.legacy) return { key: 'legacy', text: 'Needs Zernio key', kind: 'warn' };
  if (vm.connected) return { key: 'ok', text: 'Connected', kind: 'ok' };
  return { key: 'idle', text: 'Not connected', kind: 'warn' };
}

function noteFor(vm) {
  if (vm.first || vm.failed || vm.legacy || vm.linked.size) return '';
  if (!vm.connected) return 'Add a publishing profile to get started.';
  if (vm.account?.service === 'direct-browser') return 'Enable YouTube or Facebook in Edit connection, then verify again.';
  if (vm.account?.service === 'direct-api') return 'Connect YouTube or Facebook API credentials in Edit connection, then verify again.';
  return 'Link accounts in Zernio, then verify again.';
}

/** Swap the content of `slot` only when `key` changed, so chips are not rebuilt on every store tick. */
function setSlot(slot, key, make) {
  if (slot.dataset.s === key) return;
  slot.dataset.s = key;
  const node = make();
  if (node) slot.replaceChildren(node); else slot.replaceChildren();
}

function busyChip(text) {
  const node = chip(text, { kind: 'ready' });
  node.prepend(spinner('sm'));
  return node;
}

/* ───────── Destination rows ───────── */

function updateRow(node, id, vm) {
  const { name, hint, state: slot } = node._refs;
  const linked = vm.linked.has(id);
  const accountLabel = vm.account?.destinations[id];
  setText(name, platformInfo(id).name);
  hint.hidden = !linked || !accountLabel;
  setText(hint, linked ? accountLabel : '');
  const key = !vm.connected ? 'none' : linked ? 'linked' : 'unlinked';
  setSlot(slot, key, () => {
    if (key === 'linked') return chip('Linked', { kind: 'ok', dot: true });
    return key === 'unlinked' ? chip('Not linked', { dot: true }) : null;
  });
}

function createRow(id, vm) {
  const refs = {
    name: h('strong', { class: 'pub-dest__name truncate' }),
    hint: h('span', { class: 'pub-dest__hint' }),
    state: h('span', { class: 'pub-dest__state' })
  };
  const node = h('li', { class: 'pub-dest__row' },
    h('span', { class: 'pub-dest__tile' }, icon(platformInfo(id).icon)),
    h('div', { class: 'pub-dest__text' }, refs.name, refs.hint),
    refs.state);
  node._refs = refs;
  updateRow(node, id, vm);
  return node;
}

function skeletonRow() {
  return h('li', { class: 'pub-dest__row' },
    h('span', { class: 'skeleton pub-skel-tile' }),
    h('div', { class: 'pub-dest__text' },
      h('span', { class: 'skeleton skeleton--line pub-skel-name' }),
      h('span', { class: 'skeleton skeleton--line pub-skel-hint' })),
    h('span', { class: 'skeleton skeleton--pill pub-skel-chip' }));
}

/* ───────── Card builders ───────── */

function buildConnection({ onVerify, onRetry }) {
  const status = h('div', { class: 'pub-conn__status', role: 'status' });
  const errorText = h('span', { class: 'selectable' });
  const retry = button({ label: 'Try again', icon: 'arrow-clockwise', size: 'sm', cls: 'pub-error__retry', onClick: onRetry });
  const error = h('div', { class: 'callout callout--bad pub-error', role: 'alert', hidden: true },
    icon('warning-circle'),
    h('div', { class: 'callout__body' }, h('strong', { text: 'Connection problem' }), errorText),
    retry);

  const skeleton = h('span', { class: 'skeleton skeleton--pill pub-actions__skeleton' });
  const name = h('h2', { class: 'pub-conn__name', id: 'pub-conn-title' });
  const description = h('p', { class: 'pub-conn__desc' });
  const verified = h('time', { class: 'pub-conn__desc' });
  const rename = button({ label: 'Rename', icon: 'pencil-simple', onClick: () => openProfileDialog('rename') });
  const replace = button({ label: 'Update API key', icon: 'key', onClick: () => openProfileDialog('keys') });
  const remove = button({ label: 'Remove', icon: 'trash', onClick: () => openProfileDialog('remove') });
  const verify = button({ label: 'Verify again', icon: 'arrows-clockwise', onClick: onVerify });
  const dashboardLabel = h('span', { text: 'Open Zernio dashboard' });
  const dashboard = h('a', { class: 'pub-link', href: DASHBOARD_URL, onclick: event => { event.preventDefault(); openDashboard(dashboard.href); } },
    dashboardLabel,
    icon('arrow-square-out'));
  const metaDashboard = h('a', {
    class: 'pub-link', href: 'https://business.facebook.com/', hidden: true,
    onclick: event => { event.preventDefault(); openDashboard(metaDashboard.href); }
  }, h('span', { text: 'Open Meta Business Suite' }), icon('arrow-square-out'));

  const root = h('section', { class: 'pub-card pub-conn glass', 'aria-labelledby': 'pub-conn-title' },
    h('header', { class: 'pub-conn__head' },
      h('div', { class: 'pub-mark' }, icon('broadcast')),
      h('div', { class: 'pub-conn__id' }, name, description, verified),
      status),
    error,
    h('div', { class: 'pub-actions' }, skeleton, verify, rename, replace, remove, dashboard, metaDashboard));

  return { root, status, error, errorText, retry, skeleton, name, description, verified, rename, replace, remove, verify, dashboard, dashboardLabel, metaDashboard };
}

function buildDestinations() {
  const noteText = h('div', { class: 'callout__body' });
  const note = h('div', { class: 'callout callout--info pub-note', hidden: true }, icon('info'), noteText);
  const list = h('ul', { class: 'pub-dest', 'aria-label': 'Destinations' });
  const skeleton = h('ul', { class: 'pub-dest', 'aria-hidden': 'true' }, Array.from(SUPPORTED, () => skeletonRow()));

  const root = h('section', { class: 'pub-card pub-dest-card glass', 'aria-labelledby': 'pub-dest-title' },
    h('h2', { class: 'pub-card__head pub-card__title', id: 'pub-dest-title', text: 'Destinations' }),
    note, skeleton, list);

  return { root, note, noteText, list, skeleton };
}

/* ───────── View ───────── */

export function createPublishingView() {
  let visible = false;
  let introduced = false;
  let awaitingReveal = false;
  let verifying = false;
  let retrying = false;

  const conn = buildConnection({ onVerify: verify, onRetry: retry });
  const dest = buildDestinations();
  const profileSelect = createProfileSelect();
  const add = button({ label: 'Add profile', icon: 'plus', variant: 'primary', onClick: () => openProfileDialog() });
  add.id = 'add-profile';

  const el = h('section', { class: 'pub', 'aria-labelledby': 'pub-title' },
    h('header', { class: 'page-head' },
      h('h1', { class: 'page-title', id: 'pub-title', text: 'Publishing' }),
      h('div', { class: 'pub-profile-controls' }, profileSelect.el, add)),
    h('div', { class: 'pub-grid' }, conn.root, dest.root));

  // A hidden view never re-renders; enter() paints the latest state.
  const paint = () => { if (visible) render(); };
  subscribe(['account', 'profiles', 'accountStatus', 'accountError', 'accountPending'], paint);

  async function refresh(force) {
    try {
      await refreshAccount({ force });
    } catch (error) {
      toast(`Could not check the connection. ${errorMessage(error)}`, { kind: 'error' });
    }
  }

  async function retry() {
    if (retrying) return;
    retrying = true;
    setBusy(conn.retry, true, 'Checking…');
    paint();
    try { await refresh(true); }
    finally {
      retrying = false;
      setBusy(conn.retry, false);
      paint();
    }
  }

  async function verify() {
    if (verifying) return;
    verifying = true;
    setBusy(conn.verify, true, 'Verifying…');
    paint();
    let failure = '';
    try {
      await reverifyAccount();
      if (state.accountStatus === 'error') failure = state.accountError || 'Zernio did not respond.';
    } catch (error) {
      failure = errorMessage(error);
    } finally {
      verifying = false;
      setBusy(conn.verify, false);
      paint();
    }
    if (failure) toast(`Could not verify the connection. ${failure}`, { kind: 'error' });
    else announceVerified();
  }

  function announceVerified() {
    const count = new Set(state.account?.platforms).size;
    if (count) {
      toast(`Connection verified. ${plural(count, 'destination')} linked.`);
      return;
    }
    const isDirect = state.account?.service === 'direct-api' || state.account?.service === 'direct-browser';
    if (isDirect) {
      toast('No linked destinations. Update your connection settings, then verify again.', { kind: 'info' });
      return;
    }
    toast('No linked destinations. Link an account in Zernio, then verify again.',
      { kind: 'info', action: { label: 'Open dashboard', run: () => openDashboard() } });
  }

  function renderConnection(vm) {
    const status = statusOf(vm, verifying);
    setSlot(conn.status, status.key, () => (status.busy ? busyChip(status.text) : chip(status.text, { kind: status.kind, dot: true })));
    conn.root.setAttribute('aria-busy', String(status.busy === true));
    setText(conn.name, vm.account?.name ?? 'Publishing');
    const svc = vm.account?.service || '';
    const profileName = vm.account?.zernioProfile?.name;
    let scope = '';
    if (vm.account && !vm.legacy) {
      if (svc === 'direct-browser') {
        scope = 'Direct Browser · ' + (vm.account.directBrowser?.browser || 'Chrome');
      } else if (svc === 'direct-api') {
        scope = 'Direct API · Official YouTube / Facebook';
      } else {
        scope = !profileName ? 'Zernio · All connected accounts'
          : profileName === vm.account.name ? 'Zernio' : 'Zernio profile · ' + profileName;
      }
    }
    conn.description.hidden = !scope;
    setText(conn.description, scope);
    const isDirect = svc === 'direct-api' || svc === 'direct-browser';
    setText(conn.replace.querySelector('.btn__label'),
      vm.legacy ? 'Add Zernio key' : isDirect ? 'Edit connection' : 'Update API key');
    if (isDirect) {
      const hasYt = vm.linked.has('youtube');
      const hasFb = vm.linked.has('facebook');
      conn.dashboard.hidden = !hasYt && hasFb;
      conn.dashboard.href = 'https://studio.youtube.com/';
      setText(conn.dashboardLabel, 'Open YouTube Studio');
      conn.metaDashboard.hidden = !hasFb;
    } else {
      conn.dashboard.hidden = false;
      conn.dashboard.href = DASHBOARD_URL;
      setText(conn.dashboardLabel, 'Open Zernio dashboard');
      conn.metaDashboard.hidden = true;
    }

    const lastVerified = vm.account?.lastVerified;
    const verifiedAt = new Date(lastVerified || NaN);
    conn.verified.hidden = vm.legacy || !Number.isFinite(verifiedAt.getTime());
    if (!conn.verified.hidden) {
      conn.verified.dateTime = verifiedAt.toISOString();
      conn.verified.title = verifiedAt.toLocaleString(undefined, { dateStyle: 'full', timeStyle: 'short' });
      setText(conn.verified, 'Verified ' + ago(verifiedAt.getTime()).replace(/^Just /, 'just '));
    }

    conn.error.hidden = !vm.error;
    setText(conn.errorText, vm.error);

    conn.skeleton.hidden = !vm.first;
    for (const action of [conn.rename, conn.replace, conn.remove, conn.verify]) {
      action.hidden = !vm.connected || (vm.legacy && action === conn.verify);
      action.disabled = state.accountPending || state.accountStatus !== 'ready';
    }
  }

  function renderDestinations(vm) {
    dest.root.hidden = vm.legacy || (vm.failed && !vm.connected);
    dest.root.setAttribute('aria-busy', String(vm.first));
    dest.skeleton.hidden = !vm.first;
    dest.list.hidden = vm.first || !vm.connected || vm.legacy;
    const note = noteFor(vm);
    dest.note.hidden = !note;
    setText(dest.noteText, note);
    if (vm.first) {
      awaitingReveal = true;
      return;
    }

    const rows = reconcile(dest.list, vm.rows, id => id, id => createRow(id, vm), (node, id) => updateRow(node, id, vm));
    // Only animate rows in when they replace the skeleton; otherwise the cards' own entrance is enough.
    if (awaitingReveal) {
      awaitingReveal = false;
      stagger(rows);
    }
  }

  function render() {
    const vm = describe();
    profileSelect.el.hidden = !vm.account;
    profileSelect.paint();
    add.disabled = state.accountPending || state.accountStatus !== 'ready';
    renderConnection(vm);
    renderDestinations(vm);
  }

  function enter() {
    visible = true;
    if (state.accountStatus === 'idle' || state.accountStatus === 'error') refresh(false);
    render();
    if (!introduced) {
      introduced = true;
      stagger([conn.root, dest.root]);
    }
  }

  function leave() {
    visible = false;
  }

  return { el, enter, leave, refresh: retry };
}
