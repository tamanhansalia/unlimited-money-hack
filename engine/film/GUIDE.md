# Directing guide

You are directing a vertical 3D short in the style of the big "what happens if" and "how does it work" channels: a photoreal little film where every sentence is *shown happening*. You write one file, `film.js`. The narration is already recorded; `data.json` holds every word with its exact time.

A viewer decides in one second. Three things keep them:

1. **The picture is the explanation.** With the sound off, someone should still follow the story. If the voice says "he falls", we see him fall. If it says "the acid eats the metal", the metal gets eaten. Never cover a sentence with a generic object, a talking person or a slide with words.
2. **The picture keeps changing.** A new shot every 1.2 to 2.2 seconds, and inside every shot both the subject and the camera move. Each cut changes at least two of: place, distance, angle, subject.
3. **It looks real and it looks good.** Real people in real places, true scale, bright saturated colour, one clear subject per shot filling the frame.

## Work order

1. Read `script.md` and `data.json`, then `CATALOG.txt` once (people, places, props, surfaces).
2. Write `shots.md`: one line per shot with start words, place, subject, action, framing, camera move. 30 to 45 shots a minute. Read it back as a silent film and fix weak lines before coding.
3. Look at the locations and props you picked: `look` (below) shows every location from four sides, so you can choose `turn`.
4. Write `film.js`. Run `check` until it reports no problems.
5. Run `sheet`, open the pictures and judge them as a stranger scrolling past. Fix every shot that is unclear, empty, badly framed, cropped at the head, dark, repetitive or physically wrong. Use `still` to inspect a doubtful moment at full size. Repeat until each shot earns its place: usually two or three rounds.

```
film look places/bank_vault props/treasure_chest people/Male_Adult_05 --out look.jpg   # 1 to 12 items
film check .                       # JSON list of problems (also hands that stop short of what they should touch), about 10 s
film sheet . [--shots 4-9]         # sheet-1.jpg ...: beginning, middle and end of each shot
film still . --at 3.2,8.05         # full-size frames in stills/
```

## Where first cuts lose the viewer

First-time viewers mark the same things down again and again. Plan against them in `shots.md`:

- **The answer is the plainest picture.** Everything leads to the last fifth, so design it first: the biggest place, the strongest movement, the sharpest contrast of the film. If the answer is a number, show the pile, the drop or the crowd it stands for.
- **The verb is missing.** "He swaps the money", "five steps", "the scale levels out": that very act happens on screen, begun and finished inside its shot, with the hands, feet or parts that do it in view. A before and an after are not the act.
- **Nothing weighs anything.** A load bends people: `strain`, `carry`, `grasp`, short slow steps, a stagger, a stop for breath. The thing itself sags, swings, dents, scrapes.
- **Flat diagrams.** A cutaway is a real place sliced open, with thickness, texture and light, and somebody in it for scale; never coloured areas side by side. Things that are compared stand in one picture at their true relative size, and the difference sits above the captions.
- **The same picture again.** A composition may return once, changed. The third time it needs another place, scale or side.
- **Continuity.** The lead keeps face, clothes and gear through the whole film, and a place keeps its colours and light. The last shot ends where the first one starts, same place, same clothes, same pose, so the loop is seamless.
- **Frame one.** The first frame stands still in the feed. At `s.t` = 0 the person, the danger and the place are already large, sharp and readable: start in the middle of the event.

## The file

```js
import { film } from 'film-kit';

export default film(async (k) => {
  const { T, THREE, v } = k;
  // 1. Build worlds, cast and props once.
  const street = await k.place('urban_street_01', { turn: 90 });
  const guy = await k.person('Male_Adult_08');
  // 2. List shots on the narration's clock.
  k.shot({
    name: 'phone buzzes', at: 0, world: street, enter: 'cut',
    camera: { from: [0.7, 1.5, 2.4], to: [0.35, 1.58, 1.5], look: [0, 1.4, 0], fov: 34 },
    draw(s) { guy.at(0, 0, 0).face(12).play('phone_text', s.t + 1).alive(s.t); },
    sfx: [['pop', 0.2]],
  });
  k.shot({ name: '...', at: T.cue('words exactly as spoken'), /* ... */ });
});
```

- `draw(s)` poses everything for one instant and runs many times per frame in any order. It must depend only on `s`. No `Math.random()`, no counters, no `+=` on saved state. Use `k.random(seed)` when building and `k.noise(t, seed)` for wobble.
- Everything moved or recoloured in `draw` (position, rotation, scale, visible, material colour, opacity, glow) resets before each frame. **People are hidden unless `draw` places them.** Objects appear only in the shots that list them in `show`; objects given to `world.add(...)` are always in that world.
- `s.t` seconds since the shot began, `s.p` 0..1 through it, `s.dur` its length, `s.abs` film time, `s.between(a, b, ease)` 0..1 between two moments of the shot, `s.hud`, `s.lens`, `s.camera`.
- `T.cue('phrase', shift, after)` start time of spoken words, `T.end('phrase')` when they finish, `T.duration`. A shot lasts until the next one. Cut on the word, or 0.05 to 0.15 s before it: `T.cue('the vault', -0.1)`. For an event inside a shot use `const hit = T.cue('snaps') - T.cue('the rope')`.
- Eases: `k.ease.linear in out inOut settle back bounce`. `k.map(value, a, b, c, d, ease)` remaps and clamps. `k.lerp k.clamp k.v(x,y,z) k.THREE`.

Units are metres, y is up, the floor is y = 0. The camera usually looks from +z towards -z. A person with `face(0)` looks at +z, towards the camera; `face(90)` looks to +x (screen right).

## Worlds

- `await k.place(name, { turn, eye: 1.65, radius: 14, dim: 1, power: 1 })` a real location photographed all round, with matching light and ground shadows. Everything stands near the origin; keep the camera within 5 m of it. `turn` spins the location; pick it from the `look` picture. Create a second world with another `turn` for a reverse angle.
- `await k.studio({ color, floor, light: 'studio_small_08', shine: 0.15 })` seamless coloured backdrop for macro and product shots at any scale. Choose a strong colour that makes the subject pop, and change it between shots.
- `await k.outdoors({ sky, ground: 'aerial_grass_rock', grass: true, around: [0,0,0] })` open land to the horizon: drops, vehicles, big things, wide shots, cameras far away. `ground: null` leaves only sky with clouds above and below, for falling or flying.
- `await k.street({ night: false, seed: 4, buildings: ['shops', 'apartments', 'office'], length: 120, crossing: -14 })` a whole street along z with shops, houses, lamps, trees and parked cars, sunny or at night. Another `seed` is another street. Cars going towards +z keep to x = -1.7, cars going towards -z to x = 1.7; people walk at x = 8 or -8, y = 0.15; `crossing` is the z of a zebra crossing. For arrivals, chases, crashes, shop windows, somebody walking home.
- `await k.city({ night: false, tall: 1 })` a skyline to the horizon for flights, falls, rooftops and "a whole city" shots. Roads run along x and z at 32, 96, 160 (and minus). `city.top` is `[x, height, z]` of the highest roof. Call `city.update(s.t)` in draw to let the traffic move.
- `await k.cutaway({ layers: [{ surface, depth, tint }], hole: { x: 0, width: 1.6, depth: 9 } })` the ground sliced open at z = 0 so we see underground: mines, pipes, graves, tunnels. People in the shaft stand at z about -0.8.
- `await k.room({ width: 5, depth: 4.5, wall: '#c9d3df', floor: 'laminate_floor_02', night: false })` plain room you furnish yourself.
- `k.tube({ kind: 'vein' | 'pipe' | 'fibre', radius: 1, length: 60 })` inside something, flying along -z. Move the camera in -z and call `world.follow(s)` in draw.
- `k.space({ azimuth, elevation })` black sky, stars, hard sun. Pass the world to planets: `await k.planet('earth', { r: 1, world })`.
- `k.world(name)` empty world: light it with `.sun({ azimuth, elevation, power, color })`, `.sky({ color, power })`, `.lamp({ at, to, size, color, power })`. Lamps also work in every other world: fire glow, headlights, alarm red.

Reuse a world for several shots from different angles rather than building many: 6 to 12 worlds is right for a minute.

## People

`await k.person(name, { scale })`. Pick faces, ages and clothes that fit the story from the catalogue and keep the same lead throughout.

- Place: `guy.at(x, y, z).face(degrees or target)`. Always call `at` first, then a motion, then adjustments, then face.
- Motion: `play(name, seconds, { speed, weight, part: 'upper'|'lower', start })`. Pass `s.t`, or `s.t + 1.5` to start inside the clip. Clips: idle, idle_breathe, idle_look_around, idle_nervous, idle_angry, idle_cough, idle_drunk, idle_scratch_head, idle_stretch_arms, idle_touch_face, idle_waiting, idle_yawn, walk, walk_fast, walk_slow, walk_stroll, walk_cool, walk_drunk, walk_bruised, run, run_fast, run_slow, run_injured, turn_left_90, turn_right_90, turn_left_180, cheer, cheer_02, cheer_03, clap, laugh_loud, laugh_low, shrug, thoughtful, talk_neutral, talk_excited, talk_angry, talk_nervous, talk_sad, listen_neutral, listen_nervous, listen_accept, listen_deny, presentation_left, presentation_right, crouch_in, crouch_idle, crouch_out, dance, phone_text, phone_talk, drink, documents_check, documents_note, take_picture, trolley, hold_bag, umbrella, newspaper, knock_door, sit_down, sit_chair, sit_chair_thoughtful, sit_chair_idle_nervous, stand_up, sit_table, work_table, wave.
- Travel without sliding feet: `guy.go([x,y,z], [x,y,z], s.t, { clip: 'walk' | 'run' })` walks there and stops.
- `play('sit_chair', t)` sits with the hips about 0.12 m behind the person's position at seat height 0.45: put the chair there.
- Whole-body acts: `fall(t, { style, panic: 1 })` with style `'flail'` (feet first, legs running in the air), `'back'` (on the back, limbs trailing up: film it from above), `'belly'` (skydiver: film it from below or the side), `'tumble'` (head over heels); `float(t)` (weightless); `lie({ front })` on the floor. They pose only: move `at` yourself for the drop or drift.
- Order: `at`, a motion, `face`, `strain`, `look`, then hands, then the face.
- Effort: `strain(0..1, s.t)` after a motion: hips sink, back bends, knees give, the body trembles, the face tightens, the feet stay planted. 0.3 is a heavy bag, 0.6 a sack of cement, 1 the limit. With `go(from, to, s.t, { clip: 'walk_slow' })` it is a stagger; with both hands on a wall it is a push.
- Hands on things: a gap of three centimetres is the first thing viewers see, so use the moves that close it.
  `touch('L'|'R', point, { palm: dir, fingers: dir })` lays the palm on a surface; `palm` is the way the palm faces, into the surface.
  `grasp(side, point, axis)` closes the fist round a bar, handle, strap, rope, edge or steering wheel that runs along `axis` through the point.
  `carry(object, { drop: 0.2, turn })` takes a box, bag, stack or animal between both palms in front of the chest; more `drop`, lower and heavier.
  `holdUp(phone, side, at, { to })` holds a phone, card, letter or photo with its face turned to `to` (their own eyes unless you say otherwise; `s.camera` shows it to us).
  `hold(prop, 'R', { offset, turn, grip })` keeps a tool in the fist: its +y points to the thumb side, +z out of the palm. `reach` and `hand` first, then `hold`.
- Free poses: `look(target)`, `reach('L'|'R', point)` puts the wrist (not the palm) there, `hand(side, { fingers: dir, palm: dir })`, `grip(side, 0..1, { point: true })`, `step(side, point)` places a foot, `bend(bone, x, y, z)` in degrees (Head, Neck, Spine, Spine2, Pelvis, L_UpperArm, L_Forearm, L_Hand, L_Thigh, L_Calf, L_Foot and R_), `lean(x, y, z)` tips the whole body from the feet, `tip(x, y, z)` about the hips (after a motion; 90 is face down, -90 on the back). Hands you placed stay where they are when `look` or `strain` follows.
- Face: `mood('smile'|'grin'|'shock'|'fear'|'angry'|'sad'|'pain'|'think'|'sleep'|'effort', 0..1)`, `alive(s.t)` for blinking (every shot with a visible face), `talk(s.t)`.
- Where things are: `guy.eyes` (camera target for faces), `guy.spot('R_Hand')`. A camera that follows someone must be a function: `camera: (s) => ({ from: guy.eyes.clone().add(v(0.3, 0.05, 1)), look: guy.eyes, fov: 30 })`. It runs after `draw`.
- `const edge = k.outline(guy)`, then `edge.visible = true` in draw: glowing contour. `const x = k.ghost(guy)`, then `x.on = true`: a body of glass.
- Inside the body: `const x = k.ghost(guy), bones = k.skeleton(guy)`, then in draw `x.on = true; bones.on = true`: an X-ray person with a complete skeleton that follows every pose. `bones.organ('heart'|'lungs'|'brain'|'stomach'|'liver'|'kidneys'|'intestine')` in draw puts the organ in its real place and returns it: scale it to beat, recolour it, frame it. `bones.light('L shin', '#ff3b30')` makes a bone glow, `bones.hide('skull')` takes it away (skull, jaw, teeth, neck, spine, lower back, discs, ribs, cartilage, breastbone, collarbone, shoulder blade, upper arm, forearm, hand, pelvis, thigh, kneecap, shin, foot; with `L ` or `R ` for one side). `bones.alone = true` leaves only the skeleton. Use it for every story about what something does to a body: first the person, then the same pose and camera as an X-ray.

Reactions sell danger and scale: after an event cut to a face for a second (`mood` ramping up, a lean, a step back). Do not hold a shot of a person just standing.

## Things

- `await k.prop(name, { scale, at, turn, only })` real scanned object at real size, standing on y = 0. `k.prop` returns a group: move, turn and scale it in draw.
- `k.mesh(geometry, material, at)` with `k.paint(color, { rough, metal, glow, clear, opacity })` or `await k.surface(name, { size, tint })`. `k.slab(w, h, d, radius, material)` rounded box. Build what the catalogue lacks from several simple parts with correct proportions and bevels, never one bare box or sphere.
- `k.sculpt((p) => distance, { size, detail, color, paint })` organic shapes from distance functions in `k.sd`: `ball(p, c, r)`, `egg(p, c, [rx,ry,rz])`, `rod(p, a, b, r1, r2)`, `tube(p, points, r1, r2)`, `box(p, c, half, round)`, `join(d1, d2, k)`, `cut(d1, d2, k)`, `maze(p, width)`. Animals, food, tools, body parts.
- Phone: `k.phone({ size, color, screen(ctx, w, h, t) {} })`, centred on its middle (put it at y 0.075 to stand on the floor), screen towards +z, in a hand with `guy.holdUp`; `phone.update(s.t)` animates the screen, `phone.explode(0..1)` pulls the layers apart.
- Buildings: `await k.building({ kind: 'shops'|'apartments'|'office'|'tower'|'house'|'bank'|'warehouse', width, depth, floors, sign: 'FIRST BANK', color: '#d8c9a8', night, seed })`, real size with deep windows, doors, roof and lit rooms. The front is at z = 0 and faces +z, the body lies behind it, `b.size` tells width, depth and height. Never stack boxes to make a house. Scale the group down for a map or a model. Solid inside: for interiors use a place or a room.
- Vehicles: `k.car({ kind: 'sedan'|'hatch'|'suv'|'van'|'taxi'|'police', color })`, real size, nose towards +z, wheels on y = 0. Never build a car yourself. Turn it with `car.rotation.y`, drive with `car.go([x,0,z], [x,0,z], s.t, { speed: 12, brake: 8 })`: it moves nose first, rolls the wheels and stops over the last 8 m. By hand: set `car.position` and roll the wheels by the same distance with `car.drive(metres, { steer: 20 })`. `car.sit(guy, 'driver'|'passenger'|'back left'|'back right', s.t)` seats a person with the hands on the wheel (then `look` and `mood`). `car.lights(s.t, { head: 1, brake: 1, blink: 'left'|'right'|'both', siren: true })`, `car.crash(0..1)` crumples the front, `car.spot('filler'|'window'|'bonnet'|'boot'|'roof'|'nose'|'tail')` gives points to touch and to frame. For a view from inside put the camera at `car.seat('passenger')` plus 0.65 up.
- `k.board((ctx, w, h, t) => {}, { width, height, glow })` live canvas on a surface: monitors, signs, charts, papers. Call `.update(s.t)`.
- Money: `k.coin('gold'|'silver'|'penny', { r })`, `k.coins([12, 30, 60], { kind, r })` with `.fill(0..1)`, `k.bill()`, `k.cash([across, deep, high])` with `.fill(0..1)`.
- Body: `k.organ('brain'|'heart'|'lungs'|'stomach'|'liver'|'kidney'|'tooth'|'bone', { size })` life size, `k.intestine()`, `k.eyeball({ iris })`, `k.redCell({ r })`, `k.whiteCell`, `k.virus`, `k.bacteria`, `k.dna`, `k.neuron()` with `.fire(0..1)`, `k.molecule('H2O'|'CO2'|'O2'|'CH4'|'NaCl'|'soap')`.
- Space: `k.planet('earth'|'moon'|'mars'|'jupiter'|'saturn'|'venus'|'neptune'|'pluto'|'sun', { r, world })` with `.spin(degrees)`; `k.earthCut({ r, open: 95, world })` Earth with a wedge removed, `.layer('Crust'|'Upper mantle'|'Lower mantle'|'Outer core'|'Inner core', side, up)` gives label points; NASA models are props.
- Many copies: `k.swarm(geometry, material, count, (i, t, o) => { o.position.set(...); return true; })` then `.update(s.t)`. Crowds of objects, traffic, bubbles, bricks.
- Energy: `k.beam({ color, width })` with `.set(a, b, power)`; `k.path(points, { r, color, glow })` with `.grow(0..1)` and `.at(0..1)`; `k.dots(count, (i, t) => [x, y, z, size, brightness], { color, size })` with `.update(t)`; `k.waves({ color, reach })` with `.update(t)`.
- Effects, each `.update(seconds since it began)`: `k.plume('smoke'|'fire'|'dust'|'steam', { size, spread, rise, loop })`, `k.burst({ count, speed, size, color, spark })`, `k.water({ width, depth })`. Impacts get all three: dust or burst, a camera `hits`, a sound.

Real physics reads instantly: gravity is `y = h - 4.9 * t * t`, liquids flow down, heavy things land without bouncing, contact points touch. Nothing may hover, sink into the floor or pass through a body.

## Camera

`camera: { from, to, look, lookTo, fov, fovTo, orbit, roll, rollTo, ease, blur, focus, shake }`. Positions are points, objects or people. `to`, `lookTo`, `fovTo` are where the move ends. `orbit: 25` swings round the target. `blur` 0 is all sharp (space, big scenes), 0.5 default, 1 dreamy background. `shake` 0.35 is a calm hand, 1.5 is nervous.

`fov` is vertical and the frame is narrow (9:16). The camera sees `2 * distance * tan(fov / 2)` in height and 0.56 of that in width:

| Framing | Distance and fov |
|---|---|
| Whole person | 3.8 m, 34 |
| Waist up | 1.9 m, 32 |
| Face | 0.8 m, 30, looking at `guy.eyes` |
| Hand with object | 0.35 m, 30 |
| Phone (15 cm) | 0.4 m, 32 |
| Coin | 0.09 m, 30 |

Fill the frame: the subject should take up half to four fifths of the height and sit between y 250 and 1250 of 1920. Words are at 1345 and app buttons cover the bottom. Mix wide, medium, close and macro; low angles for power and size, high angles for helplessness and layout, straight down for plans, over the shoulder, point of view, inside things. Every shot has a real move (30% closer, an orbit of 15 to 40 degrees, a crane up, a chase), not a slow zoom on a still picture.

`enter`: mostly `'cut'`. Use `whip-left/right/up/down` when the story jumps to another place, `zoom` to dive into something, `flash` for a bang, `dip` for passing time. At most one in four.
`hits: [[seconds, power]]` jolts the camera on an impact. `samples`, `grade: { exposure, contrast, saturation, tint: [r,g,b] }`, `exposure` adjust a single shot.

## Graphics

The narration is captioned automatically. Graphics carry numbers and names only: at most one idea on screen, two to four words, no sentences, no repeat of the caption. About one shot in four has any.

- `s.hud.callout(point, 'Outer core', { sub: '2,200 km thick', dx: 210, dy: -230, color })` label with a line to a thing. dx, dy place it in pixels from the point; keep labels apart.
- `s.hud.count({ start, end, prefix: '$', suffix: ' km/h', decimals, label, y: 420, run: 1.2 })` running number. `s.hud.big('38 min', { sub, y, size, color })`.
- `s.hud.panel([['Depth', '4,200', 'km'], ['Speed', '7,900', 'm/s']], { x: 60, y: 260 })` instrument read-out; compute values from `s.p`.
- `s.hud.arrow(from, to)`, `s.hud.ring(point, { r })`, `s.hud.mark('tick'|'cross'|'?'|'!', { at: { x, y } })`, `s.hud.chart(values, { title, labels })`.
- `s.lens({ world, camera, draw, x: 780, y: 520, r: 230, point, label })` round picture-in-picture showing something else at the same moment, for example the cell while the man waits. Its `draw` works like a shot's.
- All take `from` and `to` in shot seconds. Points may be `{ x, y }` pixels, world points or objects. Colours: white yellow red green blue cyan orange.

## Sound

`k.ambience(from, to, 'storm', volume)` (or `k.place(from, to, 'storm', volume)`), set outside the shots, is the sound of where we are, in film seconds. Cover the whole film and change it at the cut when the story goes somewhere else. Effects get the echo of their place by themselves.

`sfx: [[name, seconds into the shot, volume, side]]`, side from -1 (left) to 1 (right). Sound every visible event at the exact frame it happens: footsteps, impacts, switches, liquids, machines, money, graphics that pop in. Most shots have one or two. A sound's loudest moment lands on your time (a riser ends there). Whips and zooms already whoosh.

Music, set once outside the shots: `k.music('mystery')` from the start, and one or two turns such as `k.music('epic', T.cue('exact words'))`. `k.quiet(from, to)` drops the music out for 0.4 to 1 second right before the biggest reveal.

`k.cover(seconds)` picks the frame used as the video's cover: the clearest, most striking moment.

@SOUNDS@

## Rules that decide whether it works

- Shot 1 is the strangest or most dangerous picture of the whole film, already in motion on frame one, about the exact subject of the title. No logo, title card, empty establishing shot or person thinking.
- Follow the nouns: when the voice names a thing, it is on screen within 0.2 s.
- One idea per shot. If a shot needs explaining, split it or go closer.
- Show scale with something known: a person, a car, a football pitch, the Burj Khalifa.
- Go inside: X-ray, cutaway, tube, lens, exploded view. This is what 3D is for. At least a third of a "how it works" film happens where a real camera cannot go.
- Pay off the question with the biggest picture near the end, and make the last shot cut cleanly back into the first so the video loops.
- Vary colour from shot to shot; avoid grey on grey, dark on dark and three similar shots in a row.
- No real people, brand logos, flags of living conflicts, gore, nudity or weapons aimed at someone. Injury is implied: cut away, X-ray, or a dummy.
- Be literal and correct. Wrong scale, a wrong count or a wrong direction gets called out in the comments.
