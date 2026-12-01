const { spawn } = require('node:child_process');

const MAX_TURNS = 13;
const MAX_TEXT = 6000;
const MAX_OUTPUT = 64 * 1024;
const TIMEOUT = 100_000;

function createChat({ runtime, validProvider, youtubeVideoId }) {
  let active = null;

  async function send(provider, messages) {
    if (!validProvider(provider)) throw new Error('Choose an installed AI CLI.');
    if (!Array.isArray(messages) || !messages.length || messages.length > MAX_TURNS || messages.length % 2 === 0) {
      throw new Error('The conversation is incomplete.');
    }
    const conversation = messages.map((message, index) => {
      const role = index % 2 === 0 ? 'user' : 'assistant';
      if (message?.role !== role || typeof message.text !== 'string' ||
          !message.text.trim() || message.text.length > MAX_TEXT) throw new Error('The conversation contains an invalid message.');
      return { role, text: message.text.trim() };
    });
    if (active) throw new Error('An AI response is already in progress.');

    const { python, script, env } = runtime();
    const response = new Promise((resolve, reject) => {
      const child = spawn(python, ['-u', script, '--chat', provider], {
        env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe']
      });
      active = child;
      let stdout = '';
      let stderr = '';
      let failure = '';
      function stop(message) {
        failure ||= message;
        child.kill();
      }
      const timer = setTimeout(() => stop('The AI CLI took too long to reply. Try again.'), TIMEOUT);
      child.stdout.setEncoding('utf8').on('data', chunk => {
        if (stdout.length + chunk.length > MAX_OUTPUT) stop('The AI reply was too large. Ask for a shorter reply.');
        else stdout += chunk;
      });
      child.stderr.setEncoding('utf8').on('data', chunk => { stderr = (stderr + chunk).slice(-2048); });
      child.stdin.on('error', () => {}); // The CLI can exit before it reads the request.
      child.on('error', () => { failure ||= 'The chat engine could not start. Check the Python installation.'; });
      child.on('close', code => {
        clearTimeout(timer);
        active = null;
        if (failure) return reject(new Error(failure));
        if (code !== 0) {
          const message = stderr.trim();
          return reject(new Error(message && !message.includes('\n') ? message : 'Could not get a reply from the selected AI CLI.'));
        }
        try { resolve(JSON.parse(stdout)); }
        catch { reject(new Error('The AI CLI returned an unreadable reply. Try again.')); }
      });
      child.stdin.end(JSON.stringify(conversation));
    });

    const reply = await response;
    if (typeof reply?.text !== 'string' || !reply.text.trim() || reply.text.length > MAX_TEXT) {
      throw new Error('The AI CLI returned an invalid reply. Try again.');
    }
    let action = null;
    if (reply.action?.type === 'youtube-studio') action = { type: 'youtube-studio' };
    if (reply.action?.type === 'generate' && typeof reply.action.source === 'string') {
      const sourceId = youtubeVideoId(reply.action.source);
      const supplied = sourceId && conversation.some(({ role, text }) => role === 'user' &&
        text.split(/[\s<>{}\[\]()"'`]+/).some(token => {
          const address = token.replace(/[.,!?;:]+$/, '');
          return youtubeVideoId(/^https?:\/\//i.test(address) ? address : 'https://' + address) === sourceId;
        }));
      if (supplied) action = { type: 'generate', source: 'https://www.youtube.com/watch?v=' + sourceId };
    }
    return { text: reply.text.trim(), action };
  }

  return send;
}

module.exports = { createChat };
