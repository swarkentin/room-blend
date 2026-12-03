'use strict';
// A decade picked next to styles narrows those styles: 80s + 90s + video game music plays 80s/90s game music, not Wham!.
// A decade picked on its own still stands for the styles of its day.
const assert = require('assert');
const E = require('../lib/engine');
const { Room } = require('../lib/room');
let n = 0; const ok = (s) => { n++; console.log('  ok  ' + s); };

// ---------- taste ----------
const mixed = E.tasteFromPicks(['80s', '90s', 'video game music']);
assert.deepStrictEqual(Object.keys(mixed), ['video game music'], JSON.stringify(mixed));
ok('80s + 90s + video game music: the taste is video game music only (the decades work through the era fit)');
assert.ok(E.tasteFromPicks(['80s'])['synth pop'] > 0 && E.tasteFromPicks(['80s', '90s'])['grunge'] > 0);
ok('decades picked on their own still stand for the styles of their day');
const order = E.tasteFromPicks(['80s', 'metal', 'jazz']);
assert.ok(order.metal > order.jazz); ok('the first real style still counts most when a decade comes first');

// ---------- the blend ----------
let id = 0;
const trk = (title, artist, genres, eras) => ({ id: 't' + id++, title, artist, genres, ...(eras ? { eras } : {}) });
const songs = [];
for (let i = 0; i < 8; i++) songs.push(trk('Retro Game Theme ' + i, 'Retro Composer ' + i, ['video game music'], [i % 2 ? '80s' : '90s']));
for (let i = 0; i < 8; i++) songs.push(trk('Modern Game Theme ' + i, 'Modern Composer ' + i, ['video game music', 'ambient'], ['2010s']));
for (let i = 0; i < 8; i++) songs.push(trk('Synth Hit ' + i, 'Pop Act ' + i, ['dance pop', 'synth pop'], ['80s']));
for (let i = 0; i < 8; i++) songs.push(trk('Grunge Hit ' + i, 'Band ' + i, ['grunge', 'alternative'], ['90s']));
const catalog = E.makeCatalog(songs);
const picks = ['80s', '90s', 'video game music'];
const host = { id: 'h', taste: E.tasteFromPicks(picks), eras: picks.filter((x) => E.ERAS.includes(x)) };
const q = E.buildQueue([host], { catalog, n: 8, seed: 3 }).queue;
assert.ok(q.every((x) => x.track.genres.includes('video game music')), 'only game music: ' + q.map((x) => x.track.title));
ok('the queue is all video game music, with no dance pop or grunge between');
assert.ok(q.every((x) => x.track.title.startsWith('Retro')), 'the 80s/90s themes come first: ' + q.map((x) => x.track.title));
ok('and the 80s/90s themes play before the 2010s ones');
const fits = E.relFits(host.taste, catalog, host.eras);
const fit = (title) => fits[songs.findIndex((s) => s.title === title)];
assert.ok(fit('Modern Game Theme 0') > 0.12 && fit('Modern Game Theme 0') < fit('Retro Game Theme 0'));
ok('newer game music still qualifies, ranked lower, for when the decade runs dry');

// ---------- what the room searches for ----------
const r = new Room('ERAS', 'e'.repeat(32));
r.setHouse({ enabled: true, genres: picks });
const eras = r.wantEras();
assert.deepStrictEqual(eras.map((e) => e.era).sort(), ['80s', '90s']);
assert.ok(eras.every((e) => e.genres.join() === 'video game music'), JSON.stringify(eras));
ok('era searches look for 80s and 90s video game music');
assert.ok(!r.wantGenres().some((g) => ['dance pop', 'synth pop', 'grunge', 'new wave'].includes(g)), r.wantGenres().join());
ok('and nothing searches the 80s/90s pop and rock styles');
const solo = new Room('ERA2', 'f'.repeat(32));
solo.setHouse({ enabled: true, genres: ['80s'] });
assert.ok(solo.wantEras()[0].genres.includes('new wave') && solo.wantGenres().includes('synth pop'));
ok('an 80s pick on its own still searches the styles of the 80s');

// ---------- decades from a search are a guess ----------
r.addExtras('video game music', [
  { title: 'Pixel Coast', artist: 'Test Composer A', genres: ['video game music'], eras: ['90s'] },
  { title: 'Block Lullaby', artist: 'Test Composer B', genres: ['video game music'], eras: ['2010s'] },
]);
r.addExtras('video game music', [
  { title: 'Block Lullaby', artist: 'Test Composer B', genres: ['video game music'], eras: ['80s'], eraGuess: true },
  { title: 'Castle Overworld', artist: 'Test Composer C', genres: ['video game music'], eras: ['80s'], eraGuess: true },
]);
const by = (t) => r.extra.find((x) => x.title === t);
assert.deepStrictEqual(by('Block Lullaby').eras, ['2010s']); ok('a decade guessed from a search never overrides a known one');
assert.deepStrictEqual(by('Castle Overworld').eras, ['80s']); ok('but dates songs nothing had dated yet');

console.log(n + ' checks passed');
