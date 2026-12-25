// Keep renders out of the watched Library until the creator accepts them.
// Only this process can map a preview token to a file.
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

function createExplainerPreviews(output, ready, render) {
  const entries = new Map();
  function discard(token) {
    const entry = entries.get(token);
    if (!entry || entry.busy) return;
    entries.delete(token);
    for (const dir of [entry.dir, entry.project]) {
      if (dir) fs.rm(dir, { recursive: true, force: true, maxRetries: 3 }, () => {});
    }
  }

  async function build(options) {
    const token = randomUUID().replaceAll('-', '');
    const id = 'exp_' + token.slice(0, 16) + '_01';
    const dir = path.join(output, 'previews', token);
    const project = path.join(output, 'explainers', id);
    const entry = { id, dir, project, busy: true, video: path.join(dir, id + '.mp4') };
    entries.set(token, entry);
    try {
      await render(token, dir, options);
      const timing = JSON.parse(await fs.promises.readFile(path.join(project, 'assets', 'voiceover_timing.json'), 'utf8'));
      const meta = JSON.parse(await fs.promises.readFile(path.join(dir, id + '_meta.json'), 'utf8'));
      await fs.promises.access(entry.video);
      entry.busy = false;
      return { token, url: 'clip-media://library/preview/' + token, sourceKey: meta.sourceKey,
        scenes: timing.scenes.map(({ headline, startSec }) => ({ headline, startSec })) };
    } catch (error) {
      entry.busy = false;
      discard(token);
      throw error;
    }
  }

  function get(token) {
    const entry = entries.get(token);
    if (!entry || entry.busy) throw new Error('Build a new preview first.');
    return entry;
  }

  async function save(token) {
    const entry = get(token);
    entry.busy = true;
    const copied = [];
    try {
      // Publish the MP4 last so a watcher never sees a clip without its metadata.
      for (const ext of ['_meta.json', '_thumb.png', '.mp4']) {
        const name = entry.id + ext;
        const src = path.join(entry.dir, name);
        if (ext === '_thumb.png' && !fs.existsSync(src)) continue;
        const dest = path.join(ready, name);
        await fs.promises.link(src, dest);
        copied.push(dest);
      }
      entry.project = null; // Now owned by the Library.
    } catch (error) {
      await Promise.allSettled(copied.map(file => fs.promises.unlink(file)));
      throw error;
    } finally {
      entry.busy = false;
    }
    discard(token);
    return entry.id;
  }

  return { build, save, discard, resolve: token => get(token).video,
    clear() { for (const key of entries.keys()) discard(key); } };
}

module.exports = { createExplainerPreviews };
