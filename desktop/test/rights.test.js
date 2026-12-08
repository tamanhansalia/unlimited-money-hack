const assert = require('node:assert/strict');
const { test } = require('node:test');
const { isProtectedSource, protectedSourceReason } = require('../src/main/rights');

test('detects Indian and global OTT platforms, broadcast shows, and studio labels', () => {
  const protectedSamples = [
    { sourceTitle: 'Fresh Mind Se Padhai | Zakir Khan | Stand Up Comedy | Papa Yaar | Only on Netflix', creator: 'Zakir Khan' },
    { sourceTitle: 'Stand-up Special Clip', creator: 'Netflix India' },
    { sourceTitle: 'New Comedy Special | Amazon Prime Video', creator: 'Comic' },
    { sourceTitle: 'Stand-up Set | Streaming Now on JioHotstar', creator: 'Comic' },
    { sourceTitle: 'Episode 4 Highlight | SonyLIV', creator: 'Comedy Show' },
    { sourceTitle: 'Full Episode | Zee5 Original', creator: 'Creator' },
    { sourceTitle: 'Comicstaan Season 3 Clip', creator: 'Prime Video India' },
    { sourceTitle: 'The Great Indian Kapil Show Funny Moment', creator: 'Official Channel' },
    { sourceTitle: 'Comedy Circus Best Act', creator: 'Comedy Channel' },
    { sourceTitle: 'Funny Scene | Sony SAB', creator: 'Sony SAB' },
    { sourceTitle: 'Laughter Chefs Episode Highlight', creator: 'TV Clips' },
    { sourceTitle: 'Movie Official Trailer', creator: 'T-Series' },
    { sourceTitle: 'Crowd Work Clip', creator: 'Independent Comic', description: 'Watch full special on Prime Video: https://primevideo.com/detail/xyz' },
    { sourceTitle: 'Hidden OTT Clip', creator: 'Independent Comic', description: 'Now streaming on Netflix across India.' }
  ];
  for (const sample of protectedSamples) {
    assert.ok(isProtectedSource(sample), `expected protected match for ${JSON.stringify(sample)}`);
    assert.ok(protectedSourceReason(sample).length > 0);
  }
});

test('does not false-positive on independent stand-up comedians or Creative Commons sets', () => {
  const safeSamples = [
    { sourceTitle: 'Boss ka Roast | Stand up comedy by Rajat Chauhan (EP 11)', creator: 'Rajat Chauhan - Crowd Work clips', description: 'Original crowd work recorded live in Delhi.', tags: ['stand up comedy', 'comedy central', 'netflix is a joke'] },
    { sourceTitle: 'Problems of an ONLY CHILD | Stand-Up Comedy by Shamik Chakrabarti', creator: 'Shamik Chakrabarti', tags: ['comicstaan', 'standup'] },
    { sourceTitle: 'JAADOO TONA | STAND UP COMEDY BY NAMAN JAIN', creator: 'Naman Jain', description: 'Live stand-up comedy recorded at Habitat Mumbai.' },
    { sourceTitle: 'LADKI KA CHAKKAR | STAND UP COMEDY BY NAMAN JAIN', creator: 'Naman Jain' },
    { sourceTitle: '3AM Thoughts | Manjeet Thakur | Standup Comedy', creator: 'Manjeet Thakur' },
    { sourceTitle: 'Men on Hinge | Standup Comedy by Daahab Chishti', creator: 'Daahab Chishti', description: 'Follow on Instagram for live show tickets.' }
  ];
  for (const sample of safeSamples) {
    assert.equal(isProtectedSource(sample), false, `unexpected protected match for ${JSON.stringify(sample)}: ${protectedSourceReason(sample)}`);
  }
});
