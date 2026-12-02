'use strict';
// Room scenarios: whole nights simulated the way lib/room.js drives the engine (a five-song queue rebuilt as it plays, recent
// history, each guest's airtime and genre exposure), checked against what a good DJ would do for that room.
//
// Three kinds of room:
//   blend  - tastes that overlap. Most songs should suit everyone, through the genres between them (blues rock for rock + blues).
//   turns  - tastes with no real overlap. Guests should take even turns, each hearing their own music, not a muddle that suits nobody.
//   mixed  - rooms in between, and rooms of three or more.
// When a change to the genre map or the scoring breaks one of these, decide whether the room got worse (fix the change) or the
// expectation was wrong (fix it here, and say why in the commit).
const assert = require('assert');
const E = require('../lib/engine.js');
const tracks = require('../lib/catalog.js');
const catalog = E.makeCatalog(tracks);
let n = 0; const ok = (s) => { n++; console.log('  ok  ' + s); };

const SONGS = 30;
/**
 * Play a night. `phases` is a list of [picksPerGuest, songs]; a guest is identified by position, so adding a list entry in a later
 * phase is someone arriving. Returns the played items (engine queue items) with the guests present for each.
 */
function night(phases) {
  const hist = [], served = {}, genreHistory = {};
  let seed = 1;
  for (const [picks, count] of phases) {
    const people = picks.map((p, i) => ({ id: 'g' + i, taste: E.tasteFromPicks(p) }));
    const mean = Object.values(served).length ? Object.values(served).reduce((a, b) => a + b, 0) / Object.values(served).length : 0;
    for (const p of people) { if (served[p.id] === undefined) served[p.id] = mean; genreHistory[p.id] = genreHistory[p.id] || {}; }
    const stop = hist.length + count;
    while (hist.length < stop) {
      const q = E.buildQueue(people, {
        catalog, n: 5, seed: seed++, served, genreHistory,
        recentIds: hist.map((x) => x.track.id), recentArtists: hist.slice(-10).map((x) => x.track.artist),
        recentPrimaries: hist.slice(-6).map((x) => x.track.genres[0]),
      });
      assert.ok(q.queue.length, 'the queue ran dry');
      for (const it of q.queue) {
        if (hist.length >= stop) break;
        hist.push({ ...it, present: people.length });
        for (const id in it.credit) served[id] += it.credit[id];
        for (const p of people) for (const g of Object.keys(p.taste)) if (it.track.genres.includes(g)) genreHistory[p.id][g] = (genreHistory[p.id][g] || 0) + 1;
      }
    }
  }
  return hist;
}
const fitOf = (hist, k) => hist.filter((x) => x.fits[k]).reduce((s, x) => s + x.fits[k].fit, 0) / hist.filter((x) => x.fits[k]).length;
const share = (hist, genres) => hist.filter((x) => x.track.genres.some((g) => genres.includes(g))).length / hist.length;
const primShare = (hist, genres) => hist.filter((x) => genres.includes(x.track.genres[0])).length / hist.length;
const label = (picks) => picks.map((p) => p.join('+')).join(' | ');

// ---------- rooms that should blend ----------
// [picks per guest, least share of songs in blend mode, least average fit for every guest, largest gap between guests,
//  bridge genres and the least share of songs that carry one of them (or null)]
const BLEND = [
  [[['rock'], ['blues']], 0.8, 0.7, 0.1, [['blues rock', 'classic rock', 'southern rock'], 0.5]],
  [[['indie'], ['folk']], 0.5, 0.7, 0.1, [['indie folk', 'singer-songwriter'], 0.35]],
  [[['country'], ['americana']], 0.8, 0.8, 0.1, null],
  [[['jazz'], ['soul']], 0.2, 0.7, 0.1, null],
  [[['house'], ['disco']], 0.1, 0.7, 0.1, null],
  [[['salsa'], ['bachata']], 0.8, 0.7, 0.1, null],
  [[['latin pop'], ['pop']], 0.8, 0.75, 0.1, null],
  [[['trance'], ['house']], 0.8, 0.75, 0.1, [['edm', 'electronic'], 0.3]],
  [[['soca'], ['reggae']], 0.8, 0.75, 0.1, [['dancehall'], 0.25]],
  [[['afrobeats'], ['dancehall']], 0.3, 0.7, 0.1, null],
  [[['classic country'], ['bluegrass']], 0.8, 0.75, 0.1, [['americana'], 0.2]],
  [[['indie folk'], ['singer-songwriter']], 0.8, 0.8, 0.1, null],
  [[['soft rock'], ['adult contemporary']], 0.8, 0.8, 0.1, null],
  [[['uk rap'], ['uk garage']], 0.8, 0.7, 0.1, null],
  [[['vocal jazz'], ['soul']], 0.1, 0.7, 0.1, null],
  [[['tango'], ['flamenco']], 0.4, 0.65, 0.1, null],
  [[['christian'], ['country pop']], 0.2, 0.65, 0.1, null],
  [[["children's music"], ['pop']], 0.8, 0.65, 0.12, [['musicals'], 0.15]],
  [[['road trip'], ['country']], 0.8, 0.75, 0.1, [['americana', 'southern rock', 'country pop', 'country'], 0.4]],
  [[['any:rock'], ['any:metal']], 0.8, 0.65, 0.1, [['hard rock'], 0.15]],
  [[['k-pop'], ['j-pop'], ['c-pop']], 0.8, 0.65, 0.1, null],
];
for (const [picks, blendMin, fitMin, gapMax, bridge] of BLEND) {
  const hist = night([[picks, SONGS]]);
  const fits = picks.map((_, k) => fitOf(hist, k));
  const blend = hist.filter((x) => x.mode === 'blend').length / hist.length;
  assert.ok(blend >= blendMin, label(picks) + ': blends ' + blend.toFixed(2) + ' of the night, expected at least ' + blendMin);
  assert.ok(fits.every((f) => f >= fitMin), label(picks) + ': average fits ' + fits.map((f) => f.toFixed(2)) + ', expected at least ' + fitMin);
  assert.ok(Math.max(...fits) - Math.min(...fits) <= gapMax, label(picks) + ': fits ' + fits.map((f) => f.toFixed(2)) + ' are uneven');
  if (bridge) assert.ok(share(hist, bridge[0]) >= bridge[1], label(picks) + ': ' + bridge[0].join('/') + ' in ' + share(hist, bridge[0]).toFixed(2) + ' of songs, expected ' + bridge[1]);
}
ok(BLEND.length + ' overlapping rooms blend, everyone stays above their fit floor, and the bridge genres between them get played');

// rock + blues is the original example: the room finds the rock that is also blues, and never wanders off to country or hip hop
{
  const hist = night([[[['rock'], ['blues']], SONGS]]);
  assert.strictEqual(primShare(hist, ['country', 'hip hop', 'trap', 'pop', 'k-pop', 'edm']), 0);
  ok('rock + blues plays rock that is also blues, never country, hip hop or pop');
}

// ---------- rooms that should take turns ----------
// Each guest hears mostly their own music, in fair turns, and the fits come out even.
const TURNS = [[['metal'], ['jazz']], [['k-pop'], ['classic rock']], [['reggaeton'], ['indie']], [['techno'], ['folk']], [['ambient'], ['punk']], [['jazz'], ['metal'], ['k-pop']], [['metalcore'], ['emo']]];
for (const picks of TURNS) {
  const hist = night([[picks, SONGS]]);
  const turns = hist.filter((x) => x.mode === 'rotate').length / hist.length;
  assert.ok(turns >= 0.9, label(picks) + ': takes turns only ' + turns.toFixed(2) + ' of the night');
  const own = picks.map((_, k) => hist.filter((x) => x.fits[k].fit >= 0.8).length);
  const fair = Math.floor(SONGS / picks.length) - 3;
  assert.ok(own.every((c) => c >= fair), label(picks) + ': songs each guest loves ' + own + ', expected at least ' + fair + ' each');
  const fits = picks.map((_, k) => fitOf(hist, k));
  assert.ok(Math.max(...fits) - Math.min(...fits) <= 0.1, label(picks) + ': fits ' + fits.map((f) => f.toFixed(2)) + ' are uneven');
  assert.ok(!hist.some((x) => x.fits.every((f) => f.fit < 0.3)), label(picks) + ': a song suited nobody');
}
ok(TURNS.length + ' rooms with no overlap take even turns, every song suits someone, and nobody falls behind');

// ---------- in between, and bigger rooms ----------
{
  // metal + classical: mostly turns, but the metal turns lean towards symphonic metal, which the classical fan can live with
  const hist = night([[[['metal'], ['classical']], SONGS]]);
  assert.ok(share(hist, ['symphonic metal']) >= 0.15, 'symphonic metal in ' + share(hist, ['symphonic metal']).toFixed(2));
  const fits = [0, 1].map((k) => fitOf(hist, k));
  assert.ok(fits.every((f) => f >= 0.5) && Math.abs(fits[0] - fits[1]) <= 0.15, 'metal + classical fits ' + fits.map((f) => f.toFixed(2)));
  ok('metal + classical takes turns, leaning on symphonic metal (' + Math.round(100 * share(hist, ['symphonic metal'])) + '% of songs)');
}
{
  // hip hop + country: country rap is the meeting point; with only a few such songs in the built-in list, the rest is turns
  const hist = night([[[['hip hop'], ['country']], SONGS]]);
  assert.ok(share(hist, ['country rap']) >= 0.1, 'country rap in ' + share(hist, ['country rap']).toFixed(2));
  const fits = [0, 1].map((k) => fitOf(hist, k));
  assert.ok(fits.every((f) => f >= 0.5) && Math.abs(fits[0] - fits[1]) <= 0.15, 'hip hop + country fits ' + fits.map((f) => f.toFixed(2)));
  ok('hip hop + country meets on country rap and otherwise takes fair turns');
}
for (const [picks, floor, bridge] of [
  [[['house'], ['disco'], ['funk']], 0.6, null],
  [[['rock'], ['blues'], ['country']], 0.6, [['southern rock', 'americana', 'blues rock', 'classic rock'], 0.15]],
  [[['punk'], ['metal']], 0.6, [['thrash metal', 'metalcore'], 0.2]],
  [[['edm'], ['hip hop'], ['pop']], 0.45, null],
  [[['party'], ['dinner']], 0.45, null],
  [[['symphonic metal'], ['musicals']], 0.45, null],
  [[['nu metal'], ['hip hop']], 0.65, null],
  [[['focus'], ['lo-fi']], 0.6, [['lo-fi'], 0.15]],
]) {
  const hist = night([[picks, SONGS]]);
  const fits = picks.map((_, k) => fitOf(hist, k));
  assert.ok(fits.every((f) => f >= floor), label(picks) + ': fits ' + fits.map((f) => f.toFixed(2)) + ', expected at least ' + floor);
  if (bridge) assert.ok(share(hist, bridge[0]) >= bridge[1], label(picks) + ': ' + bridge[0].join('/') + ' in ' + share(hist, bridge[0]).toFixed(2));
}
ok('rooms of three, mood picks and part-overlapping pairs keep every guest above a fair floor');

// ---------- one guest's many picks ----------
{
  const hist = night([[[['rock', 'jazz']], SONGS]]);
  const side = (g, o) => hist.filter((x) => Math.max(...x.track.genres.map((t) => E.sim(g, t))) >= 0.5 && Math.max(...x.track.genres.map((t) => E.sim(g, t))) >= Math.max(...x.track.genres.map((t) => E.sim(o, t)))).length;
  const rock = side('rock', 'jazz'), jazz = side('jazz', 'rock');
  assert.ok(Math.abs(rock - jazz) <= 4 && rock >= 10 && jazz >= 10, 'rock ' + rock + ', jazz ' + jazz);
  ok('a guest who picks rock and jazz hears both sides about equally (' + rock + '/' + jazz + ')');
}

// ---------- people arriving ----------
{
  // rock + blues for 15 songs, then a country fan arrives: the room moves towards music that has some country in it
  const hist = night([[[['rock'], ['blues']], 15], [[['rock'], ['blues'], ['country']], 15]]);
  const before = hist.slice(0, 15), after = hist.slice(15);
  const countryish = (h) => h.filter((x) => x.track.genres.some((g) => E.sim('country', g) >= 0.5)).length;
  assert.ok(countryish(after) >= countryish(before) + 4, 'country-leaning songs before ' + countryish(before) + ', after ' + countryish(after));
  assert.ok(fitOf(after, 2) >= 0.5, 'the new country fan averages ' + fitOf(after, 2).toFixed(2));
  ok('when a country fan joins a rock + blues room, country-leaning songs go from ' + countryish(before) + ' to ' + countryish(after) + ' of 15');
}

console.log(n + ' checks passed');
