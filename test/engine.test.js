'use strict';
const assert = require('assert');
const E = require('../lib/engine.js');
const tracks = require('../lib/catalog.js');
const catalog = E.makeCatalog(tracks);
let n = 0; const ok = (s) => { n++; console.log('  ok  ' + s); };
const person = (id, genres) => ({ id, taste: Object.fromEntries(genres.map((g, i) => [g, [4, 3, 2, 1][i]])) });
const prim = (q) => q.map((x) => x.track.genres[0]);

// A named artist gets a preference boost without bypassing artist diversity.
const artistTracks = [
  ...Array.from({ length: 30 }, (_, i) => ({ id: 'tool-' + i, title: 'Tool Song ' + i, artist: 'Tool', genres: ['metal', 'rock'] })),
  ...Array.from({ length: 40 }, (_, i) => ({ id: 'other-' + i, title: 'Other Song ' + i, artist: 'Other Artist ' + i, genres: [i % 2 ? 'rock' : 'alternative'] })),
];
const namedPeople = [{ id: 'listener', taste: { metal: 4, rock: 3, alternative: 2 }, artists: ['Tool'] }];
const namedCatalog = E.makeCatalog(artistTracks);
const namedSolo = E.buildQueue(namedPeople, {
  catalog: namedCatalog, n: 5, seed: 7, recentArtists: ['Tool'],
});
const namedCount = namedSolo.queue.filter((x) => x.track.artist === 'Tool').length;
assert.ok(namedCount >= 1 && namedCount <= 2,
  'a preferred artist remains in the lineup but cannot dominate a five-song queue: ' + namedCount);
ok('a preferred artist is represented without bypassing the recent-artist cooldown');

// A solo guest's named artist must remain influential even when its genres do
// not overlap the guest's genre picks (this forces the rotate scoring path).
const unrelatedArtistCatalog = E.makeCatalog([
  ...Array.from({ length: 12 }, (_, i) => ({ id: 'tool-unrelated-' + i, title: 'Tool Unrelated ' + i, artist: 'Tool', genres: ['metal'] })),
  ...Array.from({ length: 24 }, (_, i) => ({ id: 'jazz-other-' + i, title: 'Jazz Other ' + i, artist: 'Jazz Artist ' + i, genres: ['jazz'] })),
]);
const unrelatedArtistQueue = E.buildQueue([
  { id: 'listener', taste: { jazz: 4 }, artists: ['Tool'] },
], { catalog: unrelatedArtistCatalog, n: 5, seed: 11 });
assert.ok(unrelatedArtistQueue.queue.some((x) => x.track.artist === 'Tool'),
  'a solo guest should hear a selected artist even when its genres do not match their picks');
ok('a solo preferred artist influences rotate-mode queues outside the selected genres');

const rollingArtists = [], rollingIds = [], longRun = [];
for (let batch = 0; batch < 6; batch++) {
  const next = E.buildQueue(namedPeople, {
    catalog: namedCatalog, n: 5, seed: 7 + batch,
    recentIds: rollingIds, recentArtists: rollingArtists.slice(-10),
  });
  assert.strictEqual(next.queue.length, 5);
  for (const item of next.queue) {
    longRun.push(item.track.artist);
    rollingIds.push(item.track.id);
    rollingArtists.push(item.track.artist);
  }
}
for (let i = 0; i <= longRun.length - 10; i++) {
  assert.ok(longRun.slice(i, i + 10).filter((artist) => artist === 'Tool').length <= 3,
    'preferred artist exceeds three appearances in rolling ten-song window at ' + i);
}
for (let i = 0; i < longRun.length - 2; i++) {
  if (longRun[i] === 'Tool') assert.ok(longRun[i + 1] !== 'Tool' && longRun[i + 2] !== 'Tool',
    'two other tracks should separate preferred-artist appearances');
}
ok('a long-running solo room caps a preferred artist at three per rolling ten songs with two-song spacing');

assert.ok(tracks.length >= 4500); assert.strictEqual(E.GENRES.length, 120); ok('catalogue has ' + tracks.length + ' tracks, ' + E.GENRES.length + ' genres');
assert.strictEqual(new Set(E.GENRES).size, E.GENRES.length);
for (const [pick, expected] of [['80s', 'synth pop'], ['90s', 'old school hip hop'], ['rap', 'hip hop'], ['phonk', 'trap'], ['korean pop', 'k-pop']]) {
  assert.ok(E.isPick(pick)); assert.ok(E.expandPick(pick).includes(expected));
}
assert.ok(!E.GENRES.includes('80s') && !E.GENRES.includes('rap')); ok('era and style aliases expand to canonical genres');
assert.ok(tracks.every((t) => t.genres.length && t.genres.every((g) => E.GENRES.includes(g))), 'every track uses known genres');
assert.strictEqual(new Set(tracks.map((t) => t.id)).size, tracks.length);
ok('every track tag is a known genre; ids are unique');
// Every genre needs songs of its own in the built-in list. The 62 original genres have at least 25 each; the genres added in
// December 2026 at least 8, since a connected music service supplies most of a room's songs anyway.
const per = {}; tracks.forEach((t) => t.genres.forEach((g) => { per[g] = (per[g] || 0) + 1; }));
const ORIGINAL_62 = ['pop', 'dance pop', 'synth pop', 'hyperpop', 'k-pop', 'j-pop', 'rock', 'classic rock', 'hard rock', 'metal', 'punk', 'pop punk', 'grunge', 'emo',
  'alternative', 'indie', 'new wave', 'shoegaze', 'post-rock', 'hip hop', 'trap', 'r&b', 'neo soul', 'soul', 'funk', 'disco', 'gospel', 'jazz', 'swing', 'blues',
  'country', 'americana', 'folk', 'singer-songwriter', 'electronic', 'house', 'techno', 'edm', 'dubstep', 'drum and bass', 'idm', 'synthwave', 'ambient', 'downtempo',
  'chillout', 'lo-fi', 'trip hop', 'chillwave', 'latin', 'reggaeton', 'brazilian', 'bossa nova', 'reggae', 'ska', 'dancehall', 'afrobeats', 'amapiano', 'bollywood',
  'classical', 'soundtrack', 'christmas', 'halloween'];
assert.strictEqual(ORIGINAL_62.length, 62); assert.ok(ORIGINAL_62.every((g) => E.GENRES.includes(g)), 'every genre id ever shipped still exists');
const thin = E.GENRES.filter((g) => (per[g] || 0) < (ORIGINAL_62.includes(g) ? 25 : 8));
assert.deepStrictEqual(thin, [], 'genres with too few songs: ' + thin);
assert.ok(new Set(tracks.map((t) => (t.title + '|' + t.artist).toLowerCase())).size === tracks.length, 'no duplicate title and artist pairs'); ok('every original genre has at least 25 songs and every new one at least 8; no genre id was removed');
assert.strictEqual(tracks[0].id, 'c0'); assert.strictEqual(tracks[119].title, 'Nocturne Op. 9 No. 2'); ok('original song ids are unchanged');

const solo = (g) => ({ id: g, taste: { [g]: 4 } });
// A queue's mode is decided by its first slot, so one song is enough to read it (this runs for every genre pair).
const modeOf = (a, b) => E.buildQueue([solo(a), solo(b)], { catalog, n: 1, seed: 1 }).mode;
for (const [a, b] of [['rock', 'blues'], ['jazz', 'soul'], ['indie', 'folk'], ['house', 'pop'], ['latin', 'reggae'], ['country', 'americana'], ['hip hop', 'r&b'], ['punk', 'pop punk'], ['reggaeton', 'latin'], ['k-pop', 'dance pop'], ['grunge', 'alternative'], ['techno', 'edm'], ['idm', 'ambient'], ['chillout', 'lo-fi'], ['shoegaze', 'indie'], ['neo soul', 'r&b'], ['dubstep', 'edm'], ['synthwave', 'synth pop'], ['downtempo', 'trip hop'], ['amapiano', 'afrobeats'], ['hyperpop', 'dance pop']]) assert.strictEqual(modeOf(a, b), 'blend', a + ' + ' + b + ' should blend');
ok('21 neighbouring genre pairs blend');
for (const [a, b] of [['k-pop', 'classic rock'], ['metal', 'jazz'], ['ambient', 'punk'], ['gospel', 'techno'], ['k-pop', 'americana'], ['bossa nova', 'metal'], ['idm', 'country'], ['hyperpop', 'classical'], ['post-rock', 'reggaeton']]) assert.strictEqual(modeOf(a, b), 'rotate', a + ' + ' + b + ' should rotate');
ok('9 distant genre pairs rotate');
// Pairs that had no shared song before the new genres now meet on a real bridge genre.
for (const [a, b, via] of [['country', 'hip hop', 'country rap'], ['rock', 'blues', 'blues rock'], ['indie', 'folk', 'indie folk']]) {
  const q = E.buildQueue([solo(a), solo(b)], { catalog, n: 5, seed: 1 });
  assert.strictEqual(q.mode, 'blend', a + ' + ' + b); assert.ok(q.queue[0].fits.every((f) => f.fit >= 0.6), a + ' + ' + b + ' should open on a song that suits both');
  assert.ok(q.queue.some((x) => x.track.genres.includes(via)), a + ' + ' + b + ' should reach ' + via + ' within five songs');
}
ok('country + hip hop meet on country rap, rock + blues on blues rock, indie + folk on indie folk: songs that suit both')
// the genres added with the regrouped picker blend with their neighbours and rotate with strangers
for (const [a, b] of [['soundtrack', 'classical'], ['j-pop', 'k-pop'], ['bollywood', 'pop'], ['brazilian', 'bossa nova'], ['brazilian', 'latin'], ['soundtrack', 'ambient'], ['j-pop', 'indie']]) assert.strictEqual(modeOf(a, b), 'blend', a + ' + ' + b + ' should blend');
for (const [a, b] of [['bollywood', 'metal'], ['soundtrack', 'reggae'], ['j-pop', 'country'], ['brazilian', 'techno'], ['bollywood', 'grunge']]) assert.strictEqual(modeOf(a, b), 'rotate', a + ' + ' + b + ' should rotate');
ok('the four new genres blend with 7 neighbours and rotate with 5 strangers');

// ---- the grouped picker: every genre in exactly one group, tidy ids, sound shortcuts
const grouped = E.GENRE_GROUPS.flatMap((g) => g[1]);
assert.strictEqual(grouped.length, E.GENRES.length); assert.strictEqual(new Set(grouped).size, E.GENRES.length);
assert.deepStrictEqual([...grouped].sort(), [...E.GENRES].sort()); ok('every genre sits in exactly one picker group');
const broadIds = E.GENRE_GROUPS.filter((g) => g[1].length > 1 && g[0] !== 'Holiday').map((g) => E.groupKey(g));
assert.strictEqual(new Set(broadIds).size, broadIds.length); assert.ok(broadIds.every((id) => /^any:[a-z0-9-]+$/.test(id) && E.isPick(id) && E.GROUPS[id].length > 1));
assert.ok(broadIds.includes('any:rap') && broadIds.includes('any:classical') && !broadIds.includes('any:holiday'));
assert.deepStrictEqual(E.GROUPS['any:hip-hop-rnb'], ['hip hop', 'trap', 'r&b', 'neo soul']); assert.ok(E.isPick('any:soul-funk') && E.isPick('any:country-folk')); ok('every "All ..." pick has a tidy id (no spaces or symbols) and expands to its group');
assert.deepStrictEqual(E.GROUPS['any:roots'], ['blues', 'country', 'folk', 'americana', 'singer-songwriter']);
assert.ok(E.GROUPS['any:jazz-and-soul'].includes('neo soul') && E.expandPick('any:hip-hop').join() === 'hip hop,trap'); ok('broad picks from older versions of the picker still mean what they did');
const aliasNames = Object.keys(E.GENRE_ALIASES), groupNames = E.GENRE_ALIAS_GROUPS.flatMap((g) => g[1]);
assert.ok(aliasNames.every((a) => !E.GENRES.includes(a) && !/^any:/.test(a)), 'an alias must not shadow a genre or a broad pick');
assert.ok(aliasNames.every((a) => E.GENRE_ALIASES[a].length && E.GENRE_ALIASES[a].every((g) => E.GENRES.includes(g))));
assert.ok(groupNames.every((a) => E.isPick(a) && aliasNames.includes(a)) && new Set(groupNames).size === groupNames.length); ok('every era, mood and style button is a valid shortcut for known genres');
assert.ok(aliasNames.every((a) => E.GENRE_ALIASES[a].every((g) => !E.HOLIDAYS.includes(g)))); ok('no shortcut ever stands for a holiday');
assert.ok(['focus', 'party', 'workout', 'dinner', 'sleep', 'road trip', 'feel good', 'romance'].every((m) => E.GENRE_ALIAS_GROUPS.find((g) => g[0] === 'Moods')[1].includes(m)));
assert.ok(['50s', '60s'].every((e) => E.GENRE_ALIAS_GROUPS.find((g) => g[0] === 'Eras')[1].includes(e)) && E.expandPick('djent').includes('metalcore')); ok('moods, the 50s and 60s, and djent are offered');
assert.ok(Object.keys(E.GENRE_SYNONYMS).every((g) => E.GENRES.includes(g)) && /rap/.test(E.GENRE_SYNONYMS['hip hop']) && /anime/.test(E.GENRE_SYNONYMS['j-pop'])); ok('search synonyms are attached to real genres');
const mood = { id: 'm', taste: E.tasteFromPicks(['sleep']) };
assert.ok(Math.abs(Object.values(mood.taste).reduce((a, b) => a + b, 0) - 4) < 1e-9 && !Object.keys(mood.taste).some((g) => E.HOLIDAYS.includes(g))); ok('a mood spreads a guest\'s weight over its genres');
let blends = 0, pairs = 0;
for (let i = 0; i < E.GENRES.length; i++) for (let j = i + 1; j < E.GENRES.length; j++) { pairs++; if (modeOf(E.GENRES[i], E.GENRES[j]) === 'blend') blends++; }
assert.ok(blends / pairs > 0.3 && blends / pairs < 0.6, 'blend rate ' + blends / pairs);
ok('about half of all ' + pairs + ' genre pairs blend (' + Math.round(100 * blends / pairs) + '%), the rest take turns');

// Broad picks: "all rock" stands for the whole family and overlaps with its sub-genres.
assert.ok(E.isPick('any:rock') && E.isPick('rock') && !E.isPick('any:nope') && !E.isPick('classical-ish'));
assert.ok(E.GROUPS['any:jazz-and-soul'].includes('gospel'));
const broad = { id: 'b', taste: E.tasteFromPicks(['any:rock']) };
assert.ok(Math.abs(Object.values(broad.taste).reduce((a, b) => a + b, 0) - 4) < 1e-9);
const mixed = E.buildQueue([broad, solo('grunge'), solo('metal')], { catalog, n: 6, seed: 2 });
assert.strictEqual(mixed.mode, 'blend'); ok('an "all rock" guest blends with grunge and metal guests');
const alone = E.buildQueue([broad], { catalog, n: 8, seed: 3 });
assert.ok(new Set(alone.queue.map((x) => x.track.genres[0])).size >= 4); ok('an "all rock" guest hears several rock sub-genres');

let r = E.buildQueue([person('a', ['rock']), person('b', ['blues'])], { catalog, n: 10, seed: 1 });
assert.strictEqual(r.mode, 'blend');
assert.ok(!prim(r.queue).some((g) => ['country', 'hip hop'].includes(g)));
ok('rock + blues blends and avoids country / hip hop');

r = E.buildQueue([person('a', ['metal']), person('b', ['classical'])], { catalog, n: 12, seed: 2 });
assert.ok(r.queue.filter((x) => x.mode === 'rotate').length >= 10, 'metal + classical mostly takes turns');
const owners = r.queue.filter((x) => x.mode === 'rotate').map((x) => x.owner);
const ca = owners.filter((o) => o === 'a').length, cb = owners.filter((o) => o === 'b').length;
assert.ok(Math.abs(ca - cb) <= 2, `rotation uneven ${ca}/${cb}`);
ok('metal + classical takes turns evenly (' + ca + '/' + cb + ')');

r = E.buildQueue([person('a', ['jazz'])], { catalog, n: 8, seed: 3 });
assert.ok(r.queue.length === 8 && new Set(r.queue.map((x) => x.track.id)).size === 8); ok('solo guest gets 8 distinct songs');

r = E.buildQueue([person('a', ['rock', 'jazz'])], { catalog, n: 8, seed: 3 });
// Which of the two picks each song is closer to (by its tags): a bebop or swing song counts for jazz, blues rock for rock.
const side = (q, picks) => Object.fromEntries(picks.map((g) => [g, q.filter((x) => { const c = picks.map((p) => Math.max(...x.track.genres.map((t) => E.sim(p, t)))); return c[picks.indexOf(g)] === Math.max(...c) && c[picks.indexOf(g)] >= 0.5; }).length]));
const soloCounts = side(r.queue, ['rock', 'jazz']);
assert.ok(Math.max(...Object.values(soloCounts)) - Math.min(...Object.values(soloCounts)) <= 1, 'solo genres are balanced: ' + JSON.stringify(soloCounts)); ok('solo guest queue distributes songs across selected genres');

r = E.buildQueue([person('a', ['rock', 'jazz']), person('b', ['rock', 'jazz'])], { catalog, n: 8, seed: 3 });
const sharedCounts = side(r.queue, ['rock', 'jazz']);
assert.ok(Math.max(...Object.values(sharedCounts)) - Math.min(...Object.values(sharedCounts)) <= 1, 'multi-user genres are balanced: ' + JSON.stringify(sharedCounts)); ok('multi-user queue distributes songs across each user\'s selected genres');

// Recent room history seeds the next queue's genre balancing instead of resetting at every rebuild.
const historyBalanced = E.buildQueue([person('a', ['rock', 'jazz'])], {
  catalog, n: 1, seed: 3, genreHistory: { a: { rock: 20, jazz: 0 } },
});
const next = historyBalanced.queue[0].track.genres;
assert.ok(E.sim('jazz', next[0]) >= 0.6 && E.sim('rock', next[0]) < E.sim('jazz', next[0]),
  'a genre neglected over recent plays should be selected ahead of an over-served genre: ' + next);
ok('rolling historical genre exposure influences the next queue');


const keep = E.buildQueue([person('a', ['rock']), person('b', ['blues'])], { catalog, n: 6, seed: 4 });
const kept = E.buildQueue([person('a', ['rock']), person('b', ['blues'])], { catalog, n: 6, seed: 5, keep: keep.queue.slice(0, 3) });
assert.deepStrictEqual(kept.queue.slice(0, 3).map((x) => x.track.id), keep.queue.slice(0, 3).map((x) => x.track.id)); ok('kept songs stay in place');

const rec = new Set(r.queue.slice(0, 5).map((x) => x.track.id));
const r2 = E.buildQueue([person('a', ['jazz'])], { catalog, n: 5, seed: 3, recentIds: [...rec] });
assert.ok(!r2.queue.some((x) => rec.has(x.track.id))); ok('recently played songs are not repeated');

const a = E.buildQueue([person('a', ['pop']), person('b', ['metal'])], { catalog, n: 6, seed: 9 });
const b = E.buildQueue([person('a', ['pop']), person('b', ['metal'])], { catalog, n: 6, seed: 9 });
assert.deepStrictEqual(a.queue.map((x) => x.track.id), b.queue.map((x) => x.track.id)); ok('same seed gives the same queue');

// ---- holiday genres
const isHol = (x) => x.track.genres.some((g) => E.HOLIDAYS.includes(g));
let leaks = 0;
for (const g of E.GENRES.filter((x) => !E.HOLIDAYS.includes(x))) leaks += E.buildQueue([person('a', [g]), person('b', ['pop'])], { catalog, n: 30, seed: 1 }).queue.filter(isHol).length;
assert.strictEqual(leaks, 0); ok('holiday songs never play unless someone picked a holiday');
assert.ok(!E.GROUPS['any:holiday'] && !E.isPick('any:holiday')); ok('there is no "All holiday" pick: a holiday must be asked for by name');
r = E.buildQueue([person('a', ['christmas']), person('b', ['pop'])], { catalog, n: 12, seed: 2 });
assert.strictEqual(r.mode, 'blend');
assert.ok(r.queue.every((x) => x.track.genres.includes('christmas')) && r.queue.every((x) => x.fits.every((f) => f.fit >= 0.8)));
ok('a Christmas fan and a pop fan share Christmas pop that suits both');
r = E.buildQueue([person('a', ['christmas']), person('b', ['metal'])], { catalog, n: 6, seed: 2 });
assert.ok(isHol(r.queue[0]) && r.queue[0].track.genres.some((g) => ['hard rock', 'rock', 'metal'].includes(g)));
ok('a Christmas fan and a metal fan start with Christmas songs that rock');
r = E.buildQueue([person('a', ['christmas'])], { catalog, n: 20, seed: 1 });
assert.ok(r.queue.filter(isHol).length >= 18); ok('a Christmas fan on their own hears almost only Christmas songs');
r = E.buildQueue([person('a', ['halloween']), person('b', ['punk'])], { catalog, n: 6, seed: 2 });
assert.ok(r.queue.slice(0, 3).every((x) => x.track.genres.includes('halloween')) && !r.queue.some((x) => x.track.genres.includes('christmas'))); ok('Halloween picks bring Halloween songs and not Christmas ones');
const left = E.buildQueue([person('a', ['pop'])], { catalog, n: 5, seed: 1, keep: E.buildQueue([person('a', ['christmas'])], { catalog, n: 5, seed: 1 }).queue });
assert.ok(!left.queue.some(isHol)); ok('when the holiday fan leaves, queued holiday songs are dropped');

// A room that has used up its own songs does not fall through to a departed guest's metal (a "focus" room heard Tool).
{
  const focus = Array.from({ length: 50 }, (_, i) => ({ id: 'f' + i, title: 'Focus ' + i, artist: 'Composer ' + (i % 3), genres: [['soundtrack', 'ambient', 'post-rock'][i % 3]] }));
  const left = [
    ...Array.from({ length: 20 }, (_, i) => ({ id: 'm' + i, title: 'Metal ' + i, artist: 'Band ' + i, genres: ['metal'] })),
    { id: 'tool', title: 'Schism', artist: 'Tool', genres: ['prog rock', 'metal'] },
  ];
  const cat = E.makeCatalog([...focus, ...left]);
  const host = [person('house', ['focus', 'soundtrack'])];
  const heard = focus.map((t) => t.id);
  const offTaste = (q) => q.queue.filter((x) => x.track.id === 'tool' || x.track.id.startsWith('m'));
  // Every suitable song played (the oldest long enough ago to come round again), three composers all heard lately.
  const used = E.buildQueue(host, { catalog: cat, n: 5, seed: 3, recentIds: heard, recentArtists: ['Composer 0', 'Composer 1', 'Composer 2'] });
  assert.strictEqual(used.queue.length, 5);
  assert.deepStrictEqual(offTaste(used), [], 'no metal: ' + used.queue.map((x) => x.track.title));
  assert.ok(used.queue.every((x) => !heard.slice(-40).includes(x.track.id)), 'repeats only songs not heard in the last 40');
  ok('a room out of fresh suitable songs repeats one heard long ago rather than play far-off genres');
  // Suitable songs all held back by artist spacing: one of them still beats a far-off genre.
  const spaced = E.buildQueue(host, { catalog: cat, n: 1, seed: 3, recentArtists: ['Composer 0', 'Composer 1', 'Composer 2'] });
  assert.deepStrictEqual(offTaste(spaced), []);
  ok('artist spacing does not hand a slot to a far-off genre');
  // Nothing suitable at all: the room still plays the closest of what it has rather than go quiet.
  const none = E.buildQueue(host, { catalog: E.makeCatalog(left), n: 3, seed: 3 });
  assert.strictEqual(none.queue.length, 3);
  ok('with nothing suitable at all, the room still plays rather than go quiet');
  // Every artist in the pool heard in the last ten songs: the room once went silent here with dozens of songs unplayed.
  const few = E.makeCatalog(focus.slice(0, 30));
  const quiet = E.buildQueue(host, { catalog: few, n: 5, seed: 3, recentIds: heard.slice(0, 9), recentArtists: ['Composer 0', 'Composer 1', 'Composer 2'] });
  assert.strictEqual(quiet.queue.length, 5);
  assert.ok(quiet.queue.every((x) => !heard.slice(0, 9).includes(x.track.id)));
  ok('a pool of a few artists, all heard lately, keeps playing unplayed songs instead of going quiet');
}
console.log(n + ' checks passed');
