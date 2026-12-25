// Runs one film.js in the browser and answers the render server's questions.
import * as THREE from 'three';
import { Film } from './film.js';

const q = new URLSearchParams(location.search);
let instance = null;

export const film = (make) => ({ make });
export { THREE };

function explain(error) {
  const text = String(error?.stack || error);
  const spot = text.match(/film\.js[^:)]*:(\d+):(\d+)/);
  return `${error?.name || 'Error'}: ${error?.message || error}${spot ? ` (film.js line ${spot[1]})` : ''}`;
}

async function load() {
  await Promise.all([600, 700, 800, 900].map((w) => document.fonts.load(`${w} 40px "Montserrat"`)));
  const data = await (await fetch('/film/data.json')).json();
  if (q.get('captions')) data.captions = q.get('captions');
  instance = new Film(data, { samples: Number(q.get('samples') || 12), fps: Number(q.get('fps') || 30), scale: Number(q.get('scale') || 1) });
  window.film = instance;
  const module = await import(`/film/film.js?v=${Date.now()}`);
  if (typeof module.default?.make !== 'function') throw new Error('film.js must end with: export default film(async (k) => { ... })');
  await module.default.make(instance);
  instance.build();
  document.body.append(instance.out);
}

const jpeg = (quality) => new Promise((ok) => instance.out.toBlob(ok, 'image/jpeg', quality));

window.api = {
  ready: load().then(() => ({ ok: true }), (error) => ({ ok: false, error: explain(error) })),
  info: () => ({
    duration: instance.T.duration,
    shots: instance.shots.map((s) => ({ at: s.at, end: s.end, dur: s.dur, name: s.name || '', enter: s.enter, world: s.world.name })),
    sfx: instance.shots.flatMap((s) => s.sfx.map(([name, at = 0, gain = 1, pan = 0]) => ({ name, at: s.at + at, gain, pan })).concat(s.enter.startsWith('whip') || s.enter === 'zoom' ? [{ name: 'whoosh', at: s.at - 0.1, gain: 0.8 }] : [])),
    music: instance.score, quiet: instance.silence, places: instance.places, cover: instance.coverAt ?? null,
    gpu: (() => { const gl = instance.renderer.gl.getContext(); const e = gl.getExtension('WEBGL_debug_renderer_info'); return e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : ''; })(),
  }),
  async still(time, quality = 0.92) {
    try { await instance.render(time); } catch (error) { return { ok: false, error: explain(error) }; }
    const r = await fetch(`/frame?still=${time}`, { method: 'POST', body: await jpeg(quality) });
    return { ok: r.ok, boxes: instance.hud.boxes };
  },
  // Renders [from, to) and streams the frames in order.
  async run(id, from, to, quality = 0.95) {
    let sending = Promise.resolve();
    for (let f = from; f < to; f++) {
      try { await instance.render(f / instance.fps, f); } catch (error) { return { ok: false, error: `${explain(error)} at ${(f / instance.fps).toFixed(2)}s` }; }
      const blob = await jpeg(quality);
      await sending;
      sending = fetch(`/frame?worker=${id}`, { method: 'POST', body: blob }).then((r) => { if (!r.ok) throw new Error('The encoder stopped'); });
    }
    await sending;
    return { ok: true };
  },
  // Small greyscale thumbnails, for measuring motion and exposure.
  async peek(time, w = 54, h = 96) {
    try { await instance.render(time); } catch (error) { return { ok: false, error: explain(error) }; }
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const x = c.getContext('2d', { willReadFrequently: true });
    x.drawImage(instance.out, 0, 0, w, h);
    const d = x.getImageData(0, 0, w, h).data, out = [];
    for (let i = 0; i < d.length; i += 4) out.push(Math.round(0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]));
    const short = instance.people.flatMap((p) => Object.entries(p.short).filter(([, gap]) => gap > 0.07 * p.size).map(([side, gap]) => ({ who: p.name, side: side === 'L' ? 'left' : 'right', gap })));
    return { ok: true, luma: out, boxes: instance.hud.boxes, short };
  },
};
