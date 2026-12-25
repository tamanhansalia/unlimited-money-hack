const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createExplainerPreviews } = require('../src/main/explainer-preview');
const { createLibrary, mediaResponse } = require('../src/main/library');
const helpers = import('../src/renderer/core/explainer-draft.mjs');

test('hook values use the five real properties and never fill a missing score with zeroes', async () => {
  const { hookBars } = await helpers;
  const properties = { SPECIFICITY: 34, ADDRESS: 46, STAKES: 22, CURIOSITY: 59, BREVITY: 100 };
  assert.deepEqual(hookBars({ properties }).map(row => row[1]), [34,46,22,59,100]);
  assert.deepEqual(hookBars(null), []);
  assert.deepEqual(hookBars({properties: {ADDRESS: 0}}), [['Address',0]]);
});

test('the bar of a film keeps moving through an hour of directing and never reaches the next stage', async () => {
  const { FILM_CREEP, FILM_FLOOR, createCreep } = await import('../src/renderer/core/job-progress.mjs');
  const creep = createCreep();
  let progress = FILM_FLOOR.select;
  const at = [];
  for (let second = 1; second <= 3600; second++) {
    progress = creep(progress, FILM_FLOOR.render, FILM_CREEP.select);
    if (second % 300 === 0) at.push(progress);
  }
  assert.ok(at.every((value, index) => value > (at[index - 1] ?? FILM_FLOOR.select) + 0.005), at.join(' '));
  assert.ok(progress > 0.6 && progress < FILM_FLOOR.render, String(progress));
  assert.equal(creep(0.9, FILM_FLOOR.render, 0.5), 0.9);
});

test('voice playback uses a local MP3 blob and rejects a missing sample', async () => {
  const { previewAudio } = await helpers;
  const url = previewAudio('data:audio/mpeg;base64,SUQz');
  try {
    const response = await fetch(url);
    assert.equal(response.headers.get('content-type'), 'audio/mpeg');
    assert.equal(await response.text(), 'ID3');
    assert.throws(() => previewAudio('data:audio/mpeg;base64,'), /empty/);
    assert.throws(() => previewAudio('https://example.org/'), /MP3/);
  } finally { URL.revokeObjectURL(url); }
});

test('visual changes keep draft data, send only the selected variant and refresh script timing', async () => {
  const { readDraft, newScene, switchVisual, renderBoard, updateTiming, sceneError } = await helpers;
  const scene = {...newScene(), headline:'Repeat', narration:'First count the repeated pixels.'};
  switchVisual(scene, 'bar_chart');
  assert.match(sceneError(scene), /two labeled numbers/);
  scene.data.bars = [{label:'Empty',value:'0'}, {label:'Full',value:'12'}];
  assert.equal(sceneError(scene), '');
  switchVisual(scene, 'process_flow');
  assert.match(sceneError(scene), /two steps/);
  scene.data.steps = [{title:'Read'}, {title:'Write'}];
  const draft = { form:{topic:'Pixels',sourceUrl:'',notes:''}, storyboard:{scenes:[scene], packageOverride:{title:'stale'}} };
  const copy = readDraft({getItem: () => JSON.stringify(draft)}).storyboard;
  updateTiming(copy, 'short');
  assert.equal(copy.wordCount, 5);
  assert.equal(copy.estimatedDurationSec, 1.8);
  switchVisual(copy.scenes[0], 'bar_chart');
  const result = renderBoard(copy);
  assert.equal(result.scenes[0].data.bars[0].value, '0');
  assert.equal(result.scenes[0].variants, undefined);
  assert.equal(result.packageOverride, undefined);
  assert.equal(readDraft({getItem: () => 'broken'}), null);
});

test('previews support seeking, stay private until saved and reuse the reviewed bytes', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-preview-'));
  t.after(() => fs.rmSync(dir, {recursive:true, force:true, maxRetries:3}));
  const library = createLibrary(dir);
  const output = path.join(dir,'output');
  let renders = 0;
  const previews = createExplainerPreviews(output, library.folder('ready'), async (token, folder) => {
    renders++;
    const id = 'exp_' + token.slice(0,16) + '_01';
    const assets = path.join(output,'explainers',id,'assets');
    fs.mkdirSync(assets,{recursive:true});
    fs.mkdirSync(folder,{recursive:true});
    fs.writeFileSync(path.join(assets,'voiceover_timing.json'),JSON.stringify({
      scenes:[{headline:'Pivot',startSec:4.55,words:[]}]
    }));
    fs.writeFileSync(path.join(folder,id+'.mp4'),'reviewed movie');
    fs.writeFileSync(path.join(folder,id+'_thumb.png'),'image');
    fs.writeFileSync(path.join(folder,id+'_meta.json'),JSON.stringify({id,sourceKey:'explainer:gears'}));
  });
  const preview = await previews.build({});
  assert.deepEqual(preview.scenes,[{headline:'Pivot',startSec:4.55}]);
  assert.deepEqual(await library.listClips(), []);
  const response = mediaResponse(new Request(preview.url,{headers:{Range:'bytes=2-5'}}), previews.resolve);
  assert.equal(response.status,206);
  assert.equal(await response.text(),'view');
  assert.throws(() => previews.resolve('../untrusted'));
  const id = await previews.save(preview.token);
  assert.equal(fs.readFileSync(library.resolveVideo(id,'ready'),'utf8'),'reviewed movie');
  assert.ok(fs.existsSync(path.join(output,'explainers',id,'assets','voiceover_timing.json')));
  assert.equal((await library.listClips()).length,1);
  await assert.rejects(previews.save(preview.token));
  assert.equal(renders,1);
  const discarded = await previews.build({});
  previews.discard(discarded.token);
  assert.throws(() => previews.resolve(discarded.token));
  assert.equal((await library.listClips()).length,1);
});

test('a film script keeps its lines, facts and notes, and says what stops it from being filmed', async () => {
  const { factSources, filmError, isFilmBoard, newLine, renderBoard, sceneError, updateTiming } = await helpers;
  const board = { topic: 'Falling elevators', renderMode: 'film', workingTitle: 'What If Every Cable Snapped?', hookScore: { verdict: 40 },
    facts: [{ claim: 'Brakes grip the rails.', source: 'https://example.org/a ; https://example.org/b' }, { claim: 'Twice.', source: 'https://example.org/a' }],
    directorNotes: 'Keep the car empty.', packageOverride: { title: 'stale' },
    scenes: ['The cable just snapped.', 'You are falling.', 'Then the brakes bite.'].map(narration => ({ ...newLine(), narration, show: 'A shaft' })) };
  assert.equal(isFilmBoard(board), true);
  assert.equal(isFilmBoard({ scenes: [] }), false);
  assert.equal(filmError(board, 'short'), '');
  assert.equal(sceneError(board.scenes[0]), '');           // a film line needs no headline
  assert.match(sceneError(newLine()), /narration/);
  assert.match(sceneError({ ...newLine(), narration: 'word '.repeat(90) }), /Split this line/);
  updateTiming(board, 'short');
  assert.equal(board.wordCount, 11);
  assert.equal(board.estimatedDurationSec, 3.4);
  assert.deepEqual(factSources(board.facts), ['https://example.org/a', 'https://example.org/b']);

  const sent = renderBoard(board);
  assert.equal(sent.renderMode, 'film');
  assert.equal(sent.directorNotes, 'Keep the car empty.');
  assert.equal(sent.facts.length, 2);
  assert.equal(sent.scenes[1].show, 'A shaft');
  assert.equal(sent.packageOverride, undefined);

  assert.match(filmError({ scenes: board.scenes.slice(0, 2) }, 'short'), /3 to 45 lines/);
  const long = { scenes: Array.from({ length: 6 }, () => ({ ...newLine(), narration: 'word '.repeat(40) })) };
  assert.equal(filmError(long, 'short'), '');
  assert.match(filmError(long, 'quick'), /240 words.*170/);
});

test('new titles and comments learn from the newest shorts only', async () => {
  const { recentComments, recentTitles } = await helpers;
  const clips = [{ title: 'Old', explainer: {}, createdAt: 1 }, { title: 'A clip', createdAt: 9 }, { title: 'New', explainer: {}, createdAt: 5 }];
  assert.deepEqual(recentTitles(clips), ['New', 'Old']);
  assert.deepEqual(recentTitles(clips, 1), ['New']);
  assert.equal(clips[0].title, 'Old');
  assert.deepEqual(recentComments([{ explainer: {}, createdAt: 1, firstComment: 'Would you jump?' }, ...clips]), ['Would you jump?']);
});

test('a study script has seven or twelve beats, needs no steps or charts, and keeps its story when it is sent', async () => {
  const { DRAFT_KEY, STUDY_LENGTHS, boardKind, isStudyBoard, newBeat, readDraft, renderBoard, sceneError, studyError, studyLength, updateTiming } = await helpers;
  const board = { topic: 'Microwave plate', renderMode: 'study', studyLook: 'ember', studyKicker: 'MICROWAVE', studyObject: 'A plate of nachos', studyQuestion: 'Why does it turn?',
    studyAnswer: 'It carries food through hot spots.', listener: { score: 9 }, studyStake: 'His dinner', studySecret: 'The plate moves', studyMusic: 'tense', studyMusicEnd: 'hope', hookScore: { verdict: 40 }, facts: [], packageOverride: { title: 'stale' },
    scenes: Array.from({ length: STUDY_LENGTHS.quick.beats }, () => ({ ...newBeat(), headline: 'Hot spots', narration: 'Some cheese melts, but some stays cold.' })) };
  assert.equal(isStudyBoard(board), true);
  assert.equal(isStudyBoard({ ...board, study: 'gears' }), false); // a bundled project is finished already
  assert.deepEqual([boardKind(board), boardKind({ renderMode: 'film' }), boardKind({ scenes: [] }), boardKind(null)], ['study', 'film', 'scenes', 'scenes']);
  assert.equal(studyError(board), '');
  assert.equal(sceneError(board.scenes[0]), '');
  assert.match(sceneError({ ...newBeat(), narration: 'Words.' }), /headline/);
  assert.match(studyError({ ...board, scenes: board.scenes.slice(1) }), /7 or 12 beats\. This script has 6/);
  const minute = { ...board, scenes: Array.from({ length: 12 }, () => ({ ...newBeat(), headline: 'Hot', narration: 'word '.repeat(16) })) };
  assert.deepEqual([studyError(minute), studyLength(minute).id, studyLength(board).id], ['', 'short', 'quick']);
  assert.match(studyError({ ...minute, scenes: minute.scenes.map(beat => ({ ...beat, narration: 'word '.repeat(20) })) }), /240 words\. Keep it under 215/);
  assert.match(studyError({ ...board, scenes: board.scenes.map(beat => ({ ...beat, narration: 'word '.repeat(20) })) }), /140 words/);
  updateTiming(board, 'quick');
  assert.equal(board.estimatedDurationSec, 14.8);
  const sent = renderBoard(board);
  assert.deepEqual([sent.studyStake, sent.studySecret, sent.studyMusic, sent.studyMusicEnd], ['His dinner', 'The plate moves', 'tense', 'hope']);
  assert.deepEqual([sent.studyObject, sent.studyQuestion, sent.studyAnswer, sent.listener.score, sent.packageOverride], ['A plate of nachos', 'Why does it turn?', 'It carries food through hot spots.', 9, undefined]);
  // Studies saved before were marked as process charts without steps, which blocked them.
  board.scenes[2].visualType = 'process_flow';
  const saved = JSON.stringify({ form: { topic: 'x', sourceUrl: '', notes: '' }, storyboard: board });
  assert.equal(sceneError(readDraft({ getItem: key => key === DRAFT_KEY ? saved : null }).storyboard.scenes[2]), '');
});

test('the bar of a study fills its animation stage without reaching the render', async () => {
  const { STUDY_CREEP, STUDY_FLOOR, createCreep } = await import('../src/renderer/core/job-progress.mjs');
  const creep = createCreep();
  let progress = STUDY_FLOOR.select;
  for (let second = 1; second <= 1200; second++) progress = creep(progress, STUDY_FLOOR.render, STUDY_CREEP.select);
  assert.ok(progress > 0.75 && progress < STUDY_FLOOR.render, String(progress));
});

test('recording and rendering move the bar inside the stages of their own kind of video', async () => {
  const { FILM_FLOOR, FLOOR, STUDY_FLOOR, within } = await import('../src/renderer/core/job-progress.mjs');
  // The last recorded line of a study used to put the bar at 50%, before the animation had begun.
  assert.equal(within(STUDY_FLOOR, 'transcribe', 1), STUDY_FLOOR.select);
  assert.ok(within(STUDY_FLOOR, 'transcribe', 0.5) < 0.25);
  assert.equal(within(FILM_FLOOR, 'render', 0), FILM_FLOOR.render);
  assert.equal(within(FLOOR, 'render', 2), FLOOR.finishing);
});
