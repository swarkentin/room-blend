'use strict';
// The TV / cast view's backgrounds: variety over a long night, colours per song, sleeves for songs without artwork.
const assert = require('assert');
const CS = require('../public/castscenes.js');
let n = 0; const ok = (s) => { n++; console.log('  ok  ' + s); };
const hex = /^#[0-9a-f]{6}$/;

assert.ok(CS.NAMES.length >= 12); ok('a dozen different scenes (' + CS.NAMES.join(', ') + ')');

const song = { id: 't1', title: 'Hotel Yorba', artist: 'The White Stripes', genres: ['rock', 'blues'] };
const P = CS.palette(song);
assert.ok(['a', 'b', 'c', 'bg'].every((k) => hex.test(P[k])), JSON.stringify(P)); ok('a song gets three accent colours and a background');
assert.deepStrictEqual(CS.palette(song), P); ok('the same song always gets the same colours');
assert.ok(CS.hexToHsl(P.bg)[2] < 10); ok('the background stays deep, so the words on top stay readable');
const rockSongs = Array.from({ length: 30 }, (_, i) => CS.palette({ id: 'r' + i, title: 'Song ' + i, artist: 'Band', genres: ['rock'] }).a);
assert.ok(new Set(rockSongs).size >= 20); ok('two rock songs in a row still look different (' + new Set(rockSongs).size + ' looks over 30 songs)');
const famA = CS.hexToHsl(CS.palette({ id: 'x', genres: ['electronic'] }).a)[0], famB = CS.hexToHsl(CS.palette({ id: 'x', genres: ['country'] }).a)[0];
assert.ok(Math.min(Math.abs(famA - famB), 360 - Math.abs(famA - famB)) > 20); ok('genres set the mood of the colours');
assert.ok(hex.test(CS.palette(null).a) && hex.test(CS.palette({}).bg)); ok('a song with nothing known still gets colours');

// A long night: hundreds of songs, and the scene never repeats within the last five.
const recent = [];
const counts = {};
for (let i = 0; i < 600; i++) {
  const s = CS.pick('song-' + i, recent);
  assert.ok(recent.slice(-5).indexOf(s) < 0, 'repeated ' + s + ' at ' + i);
  recent.push(s); counts[s] = (counts[s] || 0) + 1;
}
assert.strictEqual(Object.keys(counts).length, CS.NAMES.length); ok('over 600 songs every scene is used, and none repeats within five songs');
assert.ok(Object.values(counts).every((c) => c > 600 / CS.NAMES.length * 0.5), JSON.stringify(counts)); ok('scenes share the night fairly');
assert.strictEqual(CS.pick('same', ['aurora']), CS.pick('same', ['aurora'])); ok('the pick is repeatable for the same moment');

const motifs = new Set(Array.from({ length: 200 }, (_, i) => CS.motifFor({ title: 'Title ' + i, artist: 'A' })));
assert.strictEqual(motifs.size, CS.MOTIFS.length); ok('songs without artwork get one of ' + CS.MOTIFS.length + ' sleeve designs');
assert.strictEqual(CS.motifFor(song), CS.motifFor(Object.assign({}, song))); ok('and the same song always gets the same sleeve');
// ---- holidays ----
assert.strictEqual(CS.holidayOf({ genres: ['christmas', 'pop'] }), 'christmas'); assert.strictEqual(CS.holidayOf({ genres: ['pop', 'halloween'] }), 'halloween'); assert.strictEqual(CS.holidayOf({ genres: ['rock'] }), '');
ok('a song is a holiday song when it is tagged with the holiday, whatever else it is');
const hue = (hex) => CS.hexToHsl(hex)[0], near = (h, target, tol) => Math.min(Math.abs(h - target), 360 - Math.abs(h - target)) <= tol;
for (let i = 0; i < 40; i++) {
  const xm = CS.palette({ id: 'x' + i, title: 'Carol ' + i, genres: ['christmas', 'pop'] });
  const hues = [xm.a, xm.b, xm.c].map(hue);
  assert.ok(hues.some((h) => near(h, 355, 25)) && hues.some((h) => near(h, 150, 30)), 'Christmas red and green: ' + JSON.stringify(xm));
  assert.ok(CS.hexToHsl(xm.bg)[2] < 12, 'a deep background ' + xm.bg);
  const hw = CS.palette({ id: 'h' + i, title: 'Boo ' + i, genres: ['halloween', 'metal'] });
  assert.ok([hw.a, hw.b, hw.c].map(hue).some((h) => near(h, 25, 20)), 'Halloween orange: ' + JSON.stringify(hw));
}
ok('holiday songs get holiday colours (Christmas red and green, Halloween orange) even when they are also pop or metal');
const xmasNames = CS.HOLIDAY_NAMES.christmas, halNames = CS.HOLIDAY_NAMES.halloween;
assert.ok(xmasNames.length >= 3 && halNames.length >= 3 && [...xmasNames, ...halNames].every((x) => !CS.NAMES.includes(x)));
const hr = [];
for (let i = 0; i < 60; i++) { const x = CS.pick('carol-' + i, hr, null, 'christmas'); assert.ok(xmasNames.includes(x) && x !== hr[hr.length - 1], x); hr.push(x); }
assert.strictEqual(new Set(hr).size, xmasNames.length);
for (let i = 0; i < 200; i++) assert.ok(CS.NAMES.includes(CS.pick('song-' + i, [])));
ok('Christmas songs cycle through the Christmas scenes without repeating one twice in a row; everyday songs never get a holiday scene');
// Every scene draws at any moment and size without errors (a recording stand-in for the canvas).
const fakeCtx = () => new Proxy({}, { get: (o, k) => (k in o ? o[k] : (typeof k === 'string' && k.startsWith('create')) ? () => ({ addColorStop() {} }) : () => {}), set: (o, k, v) => { o[k] = v; return true; } });
for (const name of [...CS.NAMES, ...xmasNames, ...halNames]) for (const [w, h] of [[1920, 1080], [390, 844]]) for (const t of [0, 40, 3600]) CS.still({ width: w, height: h, getContext: fakeCtx }, name, CS.palette({ genres: ['christmas'] }), t, 0.6);
ok('all ' + (CS.NAMES.length + xmasNames.length + halNames.length) + ' scenes draw at the start, after a minute and after an hour, on a TV and a phone');

console.log(n + ' cast scene checks passed');
