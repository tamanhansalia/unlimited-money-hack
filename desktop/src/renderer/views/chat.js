import { api, errorMessage } from '../core/api.js';
import { button, iconButton, setBusy } from '../core/components.js';
import { h, icon } from '../core/dom.js';
import { readGenerationSettings } from '../core/generation-settings.js';
import { openGeneration } from '../core/router.js';
import { toast } from '../core/toast.js';

const STARTERS = [
  ['lightbulb', 'Plan a comedy Shorts channel', 'Help me plan a stand-up comedy Shorts channel. What should I put on the channel page and what could my first three Shorts cover?'],
  ['pencil-simple', 'Write a title and description', 'Help me write a title and description for a stand-up comedy Short. Ask me for the setup and punchline.'],
  ['youtube-logo', 'Open YouTube Studio', 'Open YouTube Studio so I can work on my channel.']
];

export function createChatView() {
  const history = [];
  let waiting = false;
  let scanning = false;
  let failed = null;
  let scanned = false;
  let scanProblem = '';

  const provider = h('select', { class: 'input', 'aria-label': 'AI provider', disabled: true },
    h('option', { value: '', text: 'Choose an AI CLI' }));
  const rescan = iconButton({ icon: 'arrows-clockwise', label: 'Rescan AI CLIs', ghost: true, onClick: scan });
  const reset = button({ label: 'New chat', icon: 'plus', variant: 'ghost', size: 'sm', onClick: clearChat });
  const prompt = h('textarea', { id: 'chat-prompt', rows: 2, maxLength: 6000,
    placeholder: 'Ask about clips, titles, or your YouTube channel…', 'aria-label': 'Message' });
  const submit = button({ label: 'Send', icon: 'arrow-up', variant: 'primary', type: 'submit' });
  const status = h('p', { class: 'chat__status', role: 'status' });
  const retry = button({ label: 'Retry', icon: 'arrows-clockwise', size: 'sm', onClick: () => send(failed?.text) });
  const log = h('div', { class: 'chat__log', role: 'log', 'aria-label': 'Conversation' });
  const welcome = h('div', { class: 'chat__welcome' },
    h('div', { class: 'chat__mark' }, icon('chat-circle-text')),
    h('h2', { text: 'What are you working on?' }),
    h('div', { class: 'chat__starters' }, STARTERS.map(([symbol, label, text]) =>
      button({ label, icon: symbol, size: 'sm', onClick: () => {
        prompt.value = text;
        sync();
        prompt.focus();
      } }))));
  const scroll = h('div', { class: 'chat__scroll' }, welcome, log);
  const composer = h('form', { class: 'chat__composer', onsubmit: event => {
    event.preventDefault();
    void send(prompt.value, { fromComposer: true });
  } }, h('div', { class: 'chat__input glass' }, prompt, submit),
  h('div', { class: 'chat__feedback' }, status, retry));
  const el = h('section', { class: 'chat', 'aria-labelledby': 'chat-title' },
    h('header', { class: 'page-head chat__header' },
      h('h1', { class: 'page-title', id: 'chat-title', text: 'AI Chat' }),
      h('div', { class: 'chat__tools' }, reset, provider, rescan)),
    scroll, composer);

  function sync() {
    provider.disabled = scanning || waiting || !provider.value;
    rescan.disabled = scanning || waiting;
    reset.disabled = waiting || (!history.length && !failed && !prompt.value);
    submit.disabled = waiting || scanning || !provider.value || !prompt.value.trim();
    retry.hidden = !failed;
    retry.disabled = waiting || scanning || !provider.value;
    welcome.hidden = Boolean(history.length || failed || waiting);
    status.dataset.error = String(Boolean(failed || scanProblem));
    status.textContent = waiting ? `Waiting for ${provider.selectedOptions[0].textContent}…` : failed?.error ||
      (scanning ? 'Checking for installed AI CLIs…' : scanProblem ||
        (provider.value ? 'Enter to send · Shift + Enter for a new line' : 'Install and sign in to an AI CLI, then rescan.'));
  }

  async function scan() {
    if (scanning || waiting) return;
    scanning = true;
    scanProblem = '';
    sync();
    try {
      const installed = (await api.listClis()).filter(option => option.installed);
      const previous = provider.value || readGenerationSettings().provider;
      provider.replaceChildren(...installed.map(option => h('option', { value: option.id, text: option.label })));
      if (!installed.length) provider.append(h('option', { value: '', text: 'No AI CLI found' }));
      provider.value = installed.some(option => option.id === previous) ? previous : installed[0]?.id || '';
    } catch (error) {
      scanProblem = `Could not check AI CLIs. ${errorMessage(error)}`;
    } finally {
      scanned = true;
      scanning = false;
      sync();
    }
  }

  function addMessage(role, text, action) {
    const caption = role === 'user' ? 'You' : 'AI Chat';
    const message = h('article', { class: 'chat__message', dataset: { role }, 'aria-label': caption },
      h('span', { class: 'chat__speaker', text: caption }), h('p', { class: 'chat__text', text }));
    if (action?.type === 'generate') {
      message.append(button({ label: 'Open Generate draft', icon: 'sparkle', size: 'sm',
        onClick: () => openGeneration({ source: action.source }) }));
    }
    if (action?.type === 'youtube-studio') {
      message.append(button({ label: 'Open YouTube Studio', icon: 'arrow-square-out', size: 'sm',
        onClick: () => api.openYouTubeStudio().catch(error => toast(errorMessage(error), { kind: 'error' })) }));
    }
    log.append(message);
    scroll.scrollTop = scroll.scrollHeight;
    return message;
  }

  async function send(value, { fromComposer = false } = {}) {
    const text = value?.trim();
    if (!text || waiting || scanning || !provider.value) return;
    if (fromComposer) prompt.value = '';
    prompt.focus();
    failed?.node.remove();
    failed = null;
    const user = { role: 'user', text };
    waiting = true;
    setBusy(submit, true, 'Sending');
    sync();
    const message = addMessage('user', text);
    try {
      const reply = await api.chat(provider.value, [...history.slice(-12), user]);
      history.push(user, { role: 'assistant', text: reply.text });
      addMessage('assistant', reply.text, reply.action);
    } catch (error) {
      failed = { text, node: message, error: errorMessage(error) };
    } finally {
      waiting = false;
      setBusy(submit, false);
      sync();
    }
  }

  function clearChat() {
    history.length = 0;
    failed = null;
    prompt.value = '';
    log.replaceChildren();
    sync();
    prompt.focus();
  }

  prompt.addEventListener('input', sync);
  prompt.addEventListener('keydown', event => {
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
    event.preventDefault();
    if (!submit.disabled) composer.requestSubmit();
  });
  sync();
  return { el, enter() { if (!scanned) void scan(); }, refresh: scan };
}
