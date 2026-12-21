const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createLibrary, mediaResponse } = require('../src/main/library');
const { createAutomation } = require('../src/main/automation');

const presets = require('../../engine/generation-presets.json');

test('library recognises explainer clips, serves PNG thumbnails, and moves/trashes thumb sidecars', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), '2pixelhack-exp-lib-'));
  try {
    const library = createLibrary(dir);
    const readyDir = library.folder('ready');
    const id = 'exp_1234567890abcdef_01';
    fs.writeFileSync(path.join(readyDir, id + '.mp4'), Buffer.from('fake-mp4-bytes'));
    fs.writeFileSync(path.join(readyDir, id + '_thumb.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    fs.writeFileSync(path.join(readyDir, id + '_meta.json'), JSON.stringify({
      id,
      title: 'Why AI Agents Beat Chatbots',
      description: 'Original AI systems breakdown.',
      sourceKey: 'explainer:why-ai-agents-beat-chatbots',
      sourceKind: 'explainer',
      sourceTitle: 'Why AI Agents Beat Chatbots',
      creator: '2PixelHack Explainer Studio',
      durationSec: 42.5,
      explainer: {
        topic: 'Why AI Agents Beat Chatbots',
        category: 'ai',
        format: 'short',
        theme: 'editorial-dark',
        sceneCount: 7,
        wordCount: 112,
        projectDir: path.join(dir, 'output', 'explainers', id),
        hookScore: { verdict: 84, band: 'STRONG', formula: 'Contrast' },
        chapters: { valid: false, block: '' }
      }
    }));

    const clips = await library.listClips();
    assert.equal(clips.length, 1);
    assert.equal(clips[0].source.kind, 'explainer');
    assert.equal(clips[0].source.key, 'explainer:why-ai-agents-beat-chatbots');
    assert.equal(clips[0].source.url, '');
    assert.equal(clips[0].explainer.hookScore.verdict, 84);
    assert.equal(clips[0].thumbnailUrl, `clip-media://library/thumb/ready/${id}`);

    const thumbResp = mediaResponse(
      new Request(`clip-media://library/thumb/ready/${id}`),
      library.resolveVideo,
      library.resolveThumbnail
    );
    assert.equal(thumbResp.status, 200);
    assert.equal(thumbResp.headers.get('content-type'), 'image/png');

    library.moveClip(id, 'ready', 'completed');
    assert.equal(fs.existsSync(path.join(library.folder('completed'), id + '_thumb.png')), true);
    assert.equal(fs.existsSync(path.join(readyDir, id + '_thumb.png')), false);

    const movedClips = await library.listClips();
    const trashed = [];
    await library.trashClips(movedClips, movedClips[0].source.key, async bundle => {
      trashed.push(...fs.readdirSync(path.join(bundle, 'completed')).sort());
    });
    assert.deepEqual(trashed, [`${id}.mp4`, `${id}_meta.json`, `${id}_thumb.png`]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Autopilot runs AI Explainer campaigns end-to-end and schedules generated explainers', async () => {
  const storage = fs.mkdtempSync(path.join(os.tmpdir(), '2pixelhack-exp-auto-'));
  try {
    const producedClips = [];
    const scheduledPosts = [];
    let researchCalls = 0;

    const automation = createAutomation({
      storage,
      presets,
      findVideos: async () => { throw new Error('Clipper finder must not run for explainer profiles'); },
      generate: async () => { throw new Error('Clipper generator must not run for explainer profiles'); },
      async researchExplainerTopics(opts) {
        researchCalls += 1;
        assert.equal(opts.category, 'finance');
        return {
          topics: [
            {
              topic: 'Why 1% Fees Cost You 24%',
              angle: 'Compounding fee drag',
              visualHook: 'Line chart',
              dossier: { topic: 'Why 1% Fees Cost You 24%', facts: ['1% annual fee compounds to 24% lost wealth over 30 years.'] }
            }
          ]
        };
      },
      async generateExplainer(jobId, opts) {
        assert.equal(opts.category, 'finance');
        assert.equal(opts.style, 'cinematic-board');
        assert.equal(opts.researchContext.facts.length, 1);
        producedClips.push({
          id: 'exp_' + jobId.slice(0, 12),
          jobId,
          status: 'ready',
          title: 'Why 1% Fees Destroy 24% of Your Wealth',
          description: 'How 1% annual fund fees compound against you.',
          tags: 'finance, compounding, fees',
          firstComment: 'Have you checked your fund expense ratio lately?',
          durationSec: 46,
          createdAt: Date.now(),
          updatedAt: Date.now(),
          source: { key: 'explainer:why-1-fees-cost-you-24', kind: 'explainer', id: 'why-1-fees-cost-you-24', title: opts.topic },
          packaging: { titleScore: 91, titleIssues: [], reviewIssues: [], formula: 'Question', alternatives: [] },
          explainer: { category: 'finance', format: 'short', theme: 'finance-ledger', hookScore: { verdict: 86, band: 'STRONG' } }
        });
      },
      cancel: async () => false,
      listClips: async () => producedClips,
      accounts: async () => ({
        profiles: [{
          id: 'prof-yt', name: 'Finance YT', service: 'zernio', needsKey: false,
          platforms: ['youtube'], destinations: { youtube: '@FinanceExplained' },
          accountIds: { youtube: 'yt-fin-1' }, connectionId: 'conn-1'
        }]
      }),
      publish: async (id, platforms, details, profileId, scheduleDate) => {
        scheduledPosts.push({ id, platforms, title: details.title, profileId, scheduleDate });
        return { accepted: platforms, scheduledFor: scheduleDate };
      },
      notify: () => {},
      now: () => Date.parse('2026-12-21T04:00:00.000Z')
    });

    const saved = await automation.save({
      name: 'Finance AI Explainers',
      niche: 'Personal finance and compounding math',
      contentMode: 'explainer',
      explainer: { category: 'finance', format: 'short', style: 'cinematic-board', theme: 'cinematic-board', voiceId: 'kokoro:am_fenrir', captions: 'kinetic', quality: 'looks' },
      videosPerRun: 1,
      language: 'en',
      provider: 'codex',
      repeatHours: 0,
      publish: { mode: 'schedule', profileId: 'prof-yt', platforms: ['youtube'], times: ['19:00'], timingMode: 'custom', fillDaily: false }
    });
    const profileId = saved.profiles[0].id;
    assert.equal(saved.profiles[0].contentMode, 'explainer');

    await automation.start(profileId);
    // Wait for async run completion.
    for (let i = 0; i < 60; i++) {
      const snap = await automation.list();
      if (!snap.profiles[0].state.running) break;
      await new Promise(r => setTimeout(r, 25));
    }

    assert.equal(researchCalls, 1);
    assert.equal(producedClips.length, 1);
    assert.equal(scheduledPosts.length, 1);
    assert.equal(scheduledPosts[0].title, 'Why 1% Fees Destroy 24% of Your Wealth');
  } finally {
    fs.rmSync(storage, { recursive: true, force: true });
  }
});
