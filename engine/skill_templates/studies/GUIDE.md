# How to build a study

You write one file, `film.js`. It draws a 1080 x 1920 picture for any moment of a @SECONDS@ second story. The voice is already recorded; `BEATS.md` holds its words with their times.

`reference/night.jpg` and `reference/paper.jpg` show the two studies the channel owner loves, eight moments each. Their code is `reference/night-sight.js` and `reference/pixel-runs.js`. Your film has to be as clear, as large and as beautiful as those. Do not copy their subject.

## What makes a study good

1. **One thing.** The object of the story is on screen nearly all the time, large (at least 600 px wide or high for most of the film) and in the middle. It looks like the real thing: right proportions, material, light, shadow, small true details. No icons, no clip art, no boxes standing in for things.
2. **One change per beat.** The line names a change; the picture performs exactly that change, starting within 0.3 s and landing on the word that names it (`cue`). Nothing else competes with it. Then the object stays gently alive.
3. @TAKE@
4. **Clear without sound.** Someone who sees only the pictures can retell the story. If a beat needs a label to be understood, find a better picture first.
5. **Hardly any words.** The headline is drawn by `header()`, the spoken words by the stage. Besides those at most 4 words or numbers at a time, at least 40 px tall, in plain language. Never: tiny labels, units, percentages nobody says, status readouts, badges, legends, tables, code, UI decoration. No real company's name, logo or sign on anything, not even a hint of it (a bank card is just "BANK", a phone has no mark).
6. **It gets tenser.** Beat 1 is already in the middle of something dangerous or forbidden, and we see what can be lost. Each beat raises it: closer, faster, darker, less room, less time. The very first frame already shows the trouble, not the calm before it, and it agrees with its headline. The same angle and pose never comes back in the next beat; when the voice says it gets worse, the object itself moves by a clear step, not only the camera. A dive, a fall or a crash tilts the horizon and is still visible while it is being named: no white screen over it. Before a hit everything holds still for a quarter of a second; then it lands within three or four frames, with weight, sparks, dust or a camera shake that dies out quickly. The voice's secret stays out of the picture until the voice tells it.
7. **People without faces.** A hand, a glove, a boot, a shadow on a wall, or a small simple figure from behind or far away. Give a hand volume, joints, a thumb and a sleeve, and let it really touch what it holds. Every arm visibly grows out of the shoulder it belongs to, so that we know at once whose hand it is. Someone who pulls or pushes stands on a floor and leans their weight against it. Never a face, never a stick man, no blood, no wounds.
8. **The end pays off.** Beat @LAST@ shows what beat 1 made us wait for, on the same object, now seen with other eyes. That is the strongest frame: one thing, large, whole inside the picture, understood in half a second without the voice. If it compares two sizes, the difference is big enough to see on a phone, and the thing it is compared with is shown whole first.

## The frame

- Objects and labels stay inside x 75 to 980 and y 530 to 1245. The background, or a zoomed-in object, may fill the whole picture.
- The headline sits at y 230 to 510, the captions at y 1290 to 1430. Below that the app draws its own buttons. Every letter already has an outline, so on a bright picture the words need nothing behind them. In a dark film you may darken the picture there with a gradient like night-sight.js does. Never lay a white or milky haze over the picture: it takes the colour out of everything.
- Three layers: `bg` (2D canvas behind), the Three.js `scene`, `ctx` (2D canvas in front). They are cleared for you before every frame.

## film.js

```js
import { T, ctx, bg, look, backdrop, header, chip, arrow, cue, ease, lerp, group, box, light, metal, view } from './stage.js';
// Build textures, meshes and loaded props once, up here. `await` is allowed.
export const ambience = [[0, 6.1, 'machines'], [6.1, 28.4, 'vent', 0.8]];   // where we are, over the whole film: from, to, place, volume
export const sounds = [[0.1, 'latch'], [0.4, 'metal', 1, -0.3], [6.1, 'whoosh']];   // absolute second, name, volume, side (-1 left to 1 right)
export const cover = 24.2;                                  // the second that makes the best still
export function frame(t, i, p, u, s) {
  // t: seconds since the start. i: beat 0 to @LASTI@. p: 0 to 1 within the beat. u: seconds within the beat.
  // s: the beat: headline, subtext, narration, words [{word, start, end}], startSec, durationSec
  backdrop();
  header(s, p);
  const open = ease(cue(s, 'opens') - 0.3, cue(s, 'opens') + 0.5, u);
}
```

Frames are drawn out of order by several browsers at once, so `frame` depends on its arguments alone: no `Math.random()`, no clock, no counters, nothing left over from the last frame. Set position, visibility, opacity and texture of everything you use in every call. Random looks come from `rng(seed)` at the top of the file. Repainting one canvas texture per frame is fine; building geometry per frame is not.

## What stage.js gives you

| | |
|---|---|
| `look` | colours of this film: `ink`, `soft`, `accent`, `second`, `good`, `warn`, `panel`, `ground` and `light` (true for paper-like looks). Use these, plus the natural colours of the object. |
| `backdrop()` | background of the look. Call it first, or paint your own on `bg`. |
| `header(s, p, second?)` | headline and second line. Pass `second` to change that line inside a beat. |
| `chip(text, x, y, {size, fill, color, k})` | solid pill for a word or number; `k` 0 to 1 pops it in |
| `label(text, x, y, size, fill, font, maxWidth, align, spacing)` | text on `ctx`; fonts `Tight` (bold), `Book` (serif), `Mono`, `Wide` |
| `fit(text, size, width, font)` | the largest size that fits the width |
| `arrow([x,y], [x,y], {color, width, k, bend})` | arrow that draws itself |
| `line(points, color, width, c)`, `disk(c, x, y, r, color)`, `glow(c, x, y, r, '#rrggbbaa')`, `gradient(c, y1, y2, colors)`, `fade('#rrggbb', alpha)` | drawing on `ctx` or `bg` |
| `ease(a, b, v)` | 0 to 1 while v goes from a to b, soft at both ends; `lerp(a, b, k)`, `clamp(v)` |
| `cue(s, 'word', n)` | seconds within the beat at which the voice says that word |
| `rng(seed)`, `canvas(w, h, paint)`, `texture(canvas)` | seeded random, off-screen canvas, canvas as 3D texture |
| `scene`, `camera`, `view(x,y,z, tx,ty,tz)` | 3D; 32 degree lens. At distance 10 the picture is 3.2 wide and 5.7 high. |
| `group(parent)`, `mesh(parent, geometry, material, x, y, z)`, `box(parent, w, h, d, radius, material, x, y, z)`, `plate(parent, shape, thickness, bevel, material, x, y, z)`, `metal(color, metalness, roughness)`, `T` | building in 3D; `T` is three.js. Soft room light is already there. |
| `light(color, intensity, x, y, z, shadows)`, `shadowFloor(y, strength)` | lamps and a floor that shows only shadows |
| `await prop('name', {size, parent})` | a real textured object, centred, longest side `size`. Run `study props <words>` to find one and `study add <name>` to fetch it. |
| `screen(object, x, y, z)` | where a 3D point lands in the picture, for labels and arrows on `ctx` |

## Your tools

- `study check` runs the film, measures it and writes `check/sheet_1.jpg`, `sheet_2.jpg` and so on with three moments of every beat. It reports text that is too small, squeezed, covered or outside, too many words, moments where nothing moves, and holes in the sound. Aim for no reports.
- `study look 3.2,4.5` writes `check/look.jpg` with up to eight moments, larger.
- `study props cup kettle` lists real 3D objects that match; `study props` lists all. `study add jug_01` fetches one.

## Sound

Half of the tension is heard. Someone who only listens has to know where we are, feel every hit, and notice when it goes quiet. The voice, the music (it grows until beat @TURN@ and falls silent right before it) and the loudness are done for you. You make the world:

- **The place.** `ambience` covers the film from the first to the last second. Change it exactly at the cut when we go somewhere else; the change itself tells the viewer that we moved. Two may overlap, such as a place and somebody's breath or heart. Every sound from the world gets the echo of its place by itself: dull under water, ringing in a hull, long in a cave.
- **The events.** @SOME@ sounds in the film. Give each important event three parts: what leads up to it (a creak, a swell, a breath held), the hit on the exact frame, and what falls after it (dust, drips, a groan, ringing). Everything that moves in the picture is heard: hands, cloth, water, metal, steps, the thing that is running out.
- **The real thing first.** Take the sound of what we see. A film sound (`boom`, `braam`, `slam`, `sub-drop`, `swell`, `riser`) goes under it only at the two or three biggest moments. `swell`, `riser` and `reverse` end on their second, so set them to the hit. No beeps and pops unless something on screen beeps or pops.
- **The quiet.** Before the biggest moments let the effects stop for half a second: no drip, no step. Then the hit is twice as loud.
- **Near and far, left and right.** Volume 0.4 is far away or behind a wall, 1 is here, 1.3 is in your face. Something at the left edge of the picture has side -0.6. A thing that crosses the picture sounds on both sides, one after the other.
- **Never the same again.** A repeated event (knocks, drips, steps) gets a rhythm that changes: faster, closer, or missing when we expect it.
- A sound's loudest moment lands on your second; long ones (`groan`, `steam`, `drain`) begin there.

Places: @PLACES@

Sounds: @SOUNDS@
