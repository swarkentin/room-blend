'use strict';
// House playlists: the host's own songs, which the guests' tastes put in order.
const assert = require('assert');
const { Room } = require('../lib/room');
const Engine = require('../lib/engine');
let n = 0; const ok = (s) => { n++; console.log('  ok  ' + s); };
const mk = () => { const r = new Room('PLAYL', 'p'.repeat(32)); r.opts.settle = 0; return r; };
const key = (t) => Engine.songKey(t.title, t.artist);

// Twelve songs, half jazz and half metal, made up so they cannot collide with the built-in list.
const jazz = Array.from({ length: 6 }, (_, i) => ({ title: 'Blue Lantern ' + i, artist: 'Ora Quintet ' + i, genres: ['jazz'] }));
const metal = Array.from({ length: 6 }, (_, i) => ({ title: 'Iron Tide ' + i, artist: 'Grimhold ' + i, genres: ['metal'] }));
const playlist = { name: 'Friday patio', songs: [...metal, ...jazz] };
const inList = new Set(playlist.songs.map(key));

// ---- cleaning
{
  const r = mk();
  r.setHouse({ enabled: true, playlist: { id: 'pl_1', name: '  Friday <b>patio</b> ', songs: [
    { title: 'A', artist: 'B', id: 'dz:12', artwork: 'https://e-cdns-images.dzcdn.net/images/cover/x/250x250.jpg', duration: 201.4, genres: ['jazz', 'not-a-genre'] },
    { title: 'a', artist: 'b' }, // the same song
    { title: '', artist: 'Nobody' }, { title: 'C', artist: 'D', id: '../../x', artwork: 'javascript:alert(1)', duration: -5 }, 'junk',
  ] } });
  const pl = r.house.playlist;
  assert.strictEqual(pl.id, 'pl_1'); assert.strictEqual(pl.name, 'Friday bpatio/b');
  assert.deepStrictEqual(pl.songs, [
    { title: 'A', artist: 'B', id: 'dz:12', artwork: 'https://e-cdns-images.dzcdn.net/images/cover/x/250x250.jpg', duration: 201, genres: ['jazz'] },
    { title: 'C', artist: 'D' },
  ]);
  const big = mk(); big.setHouse({ enabled: true, playlist: { songs: Array.from({ length: 700 }, (_, i) => ({ title: 'S' + i, artist: 'A' })) } });
  assert.strictEqual(big.house.playlist.songs.length, 500);
  const none = mk(); none.setHouse({ enabled: true, playlist: { songs: [] }, only: true });
  assert.strictEqual(none.house.playlist, null); assert.strictEqual(none.house.only, false, '"only" needs a playlist');
  const y = mk(); y.setHouse({ enabled: true, only: true, playlist: { songs: [{ title: 'Creep', artist: 'Radiohead', yt: 'XFkzRNyygfk' }, { title: 'Bad', artist: 'Id', yt: 'not-an-id' }] } });
  assert.deepStrictEqual(y.house.playlist.songs, [{ title: 'Creep', artist: 'Radiohead', yt: 'XFkzRNyygfk' }, { title: 'Bad', artist: 'Id' }]);
  assert.strictEqual(y.catalog.tracks.find((t) => t.title === 'Creep').yt, 'XFkzRNyygfk', 'the room keeps the video id, so YouTube can play it without a search');
  ok('a playlist keeps clean titles, Deezer and YouTube ids, covers, lengths and room genres; duplicates and junk are dropped; 500 songs at most');
}

// ---- nobody here: the playlist plays
{
  const r = mk();
  r.setHouse({ enabled: true, playlist, only: true });
  assert.ok(r.nowItem, 'music starts'); assert.ok(inList.has(key(r.nowItem.track)));
  assert.ok(r.queue.every((q) => inList.has(key(q.track))), 'only playlist songs are lined up');
  assert.strictEqual(r.catalog.tracks.length, 12);
  const v = r.hostView();
  assert.deepStrictEqual(v.house.playlist, { id: null, name: 'Friday patio', count: 12 }); assert.strictEqual(v.house.only, true);
  assert.ok(!JSON.stringify(v).includes('Iron Tide 3') || v.queue.some((q) => /Iron Tide 3/.test(q.track.title)) || /Iron Tide 3/.test(v.now && v.now.track.title), 'the host view carries a summary, not the whole list');
  ok('with nobody here, the room plays from the playlist only, and the host view carries just its name and size');
}

// ---- guests put the playlist in order
{
  const r = mk();
  r.setHouse({ enabled: true, playlist, only: true, mode: 'always' });
  r.addGuest('Ana', ['jazz'], { immediate: true });
  const upcoming = r.queue.map((q) => q.track);
  assert.ok(upcoming.length >= 3 && upcoming.every((t) => inList.has(key(t))), 'still only playlist songs');
  const jazzy = upcoming.filter((t) => t.genres.includes('jazz')).length;
  assert.ok(jazzy > upcoming.length / 2, `a jazz fan pulls the playlist's jazz forward: ${jazzy} of ${upcoming.length}`);
  ok("a guest's genres decide which playlist songs come first, and nothing outside the playlist plays");

  const g = r.addGuest('Ben', [], { immediate: true, songs: [{ title: 'Take Five', artist: 'Dave Brubeck' }] });
  assert.ok(g);
  assert.ok(r.catalog.tracks.some((t) => t.title === 'Take Five'), "a song a guest named still gets in, even in 'only the playlist' mode");
  assert.strictEqual(r.catalog.tracks.length, 13);
  ok("songs guests name are added to an 'only the playlist' room, and nothing else is");
}

// ---- mixed: the playlist joins the room's other music
{
  const r = mk();
  r.setHouse({ enabled: true, playlist, mode: 'always', similar: true });
  assert.ok(r.catalog.tracks.length > 1000, 'the built-in songs are still there');
  assert.ok(playlist.songs.every((s) => r.catalog.tracks.some((t) => key(t) === key(s))));
  r.addGuest('Cy', ['rock'], { immediate: true });
  for (let i = 0; i < 12; i++) r.advance();
  assert.ok(r.history.some((h) => inList.has(key(h.track))), 'the house still gets its turns, from its playlist');
  assert.ok(r.history.some((h) => !inList.has(key(h.track))), 'and the guest hears other music too');
  ok('in mixed mode the playlist is added to the room\'s music, and the house plays its songs on its turns');
}

// ---- mixed: playlist songs come round again instead of being used up for good
{
  const r = mk();
  const small = { name: 'Short list', songs: jazz.slice(0, 4) };
  r.setHouse({ enabled: true, playlist: small, mode: 'always', genres: ['jazz'], similar: true });
  r.addGuest('Di', ['jazz'], { immediate: true });
  for (let i = 0; i < 80; i++) r.advance();
  const listKeys = new Set(small.songs.map(key));
  const plays = r.history.map((h) => key(h.track)).filter((k) => listKeys.has(k));
  const counts = {}; plays.forEach((k) => { counts[k] = (counts[k] || 0) + 1; });
  assert.ok(Object.values(counts).some((n) => n >= 2), 'a playlist song plays again later: ' + JSON.stringify(counts));
  // never back-to-back: between two plays of the same song, at least the cooldown's worth of other playlist songs
  const rep = r.playlistRepeats();
  assert.strictEqual(rep.repeatAfter, 2);
  for (let i = 0; i < plays.length; i++) for (let j = i + 1; j < Math.min(plays.length, i + 3); j++) assert.notStrictEqual(plays[i], plays[j], 'a playlist song waits for others before it comes back');
  ok('mixed with other music, playlist songs come back after others from the playlist have had their turn');
}

// ---- genres learned for songs that arrived without any
{
  const r = mk();
  r.setHouse({ enabled: true, only: true, playlist: { songs: [{ title: 'Unknown One', artist: 'Mystery Band' }, { title: 'Unknown Two', artist: 'Mystery Band' }, { title: 'Tagged', artist: 'Known', genres: ['blues'] }] } });
  assert.deepStrictEqual(r.untaggedPlaylistArtists(), ['Mystery Band', 'Known'], 'every artist is looked up, tagged songs too');
  assert.ok(r.catalog.tracks.find((t) => t.title === 'Unknown One').genres.length === 0);
  assert.strictEqual(r.setArtistTags('Mystery Band', ['metal', 'nonsense', 'rock']), true);
  assert.strictEqual(r.setArtistTags('Mystery Band', ['metal', 'rock']), false, 'no change, no rebuild');
  r.rebuildCatalog();
  assert.deepStrictEqual(r.catalog.tracks.find((t) => t.title === 'Unknown One').genres, ['metal', 'rock']);
  assert.deepStrictEqual(r.untaggedPlaylistArtists(), ['Known'], 'only the artist not looked up yet is left');
  ok('playlist songs without genres take their artist\'s genres once the server has looked them up');

  const t = mk(); assert.strictEqual(t.restoreSnapshot(JSON.parse(JSON.stringify(r.snapshot()))), true);
  assert.deepStrictEqual(t.house, r.house); assert.deepStrictEqual([...t.artistTags], [...r.artistTags]);
  assert.deepStrictEqual(t.catalog.tracks.find((x) => x.title === 'Unknown One').genres, ['metal', 'rock']);
  ok('the playlist and the learned genres are saved with the room and restored');
}

// ---- a host playing their own files: the playlist picks out what they have
{
  const r = mk();
  r.setLibrary('local', 'My files', [
    { id: 'f1', title: 'Iron Tide 0', artist: 'Grimhold 0', genres: ['metal'] }, { id: 'f2', title: 'Blue Lantern 1', artist: 'Ora Quintet 1', genres: ['jazz'] },
    { id: 'f3', title: 'Not In The List', artist: 'Someone', genres: ['pop'] },
  ]);
  r.setHouse({ enabled: true, playlist, only: true });
  assert.deepStrictEqual(r.catalog.tracks.map((t) => t.title).sort(), ['Blue Lantern 1', 'Iron Tide 0']);
  r.setHouse({ only: false });
  assert.strictEqual(r.catalog.tracks.length, 3, 'mixed mode keeps the whole library');
  ok("with the host's own files, 'only the playlist' plays the playlist songs they have");
}

// ---- turning the house off takes the playlist songs out
{
  const r = mk();
  r.setHouse({ enabled: true, playlist, only: true });
  r.setHouse({ enabled: false });
  assert.ok(r.catalog.tracks.length > 1000 && !r.catalog.tracks.some((t) => t.title === 'Iron Tide 0'));
  assert.ok(r.house.playlist, 'the playlist is kept for next time');
  ok('turning house picks off returns the room to its usual music, and keeps the playlist for next time');

  const k = mk();
  k.setHouse({ enabled: true, genres: ['jazz'], playlist, only: true });
  k.setHouse({ playlistOn: false });
  assert.ok(k.house.playlist && !k.house.playlistOn && !k.house.only, 'kept, not played, and "only" goes with it');
  assert.ok(k.catalog.tracks.length > 1000 && !k.catalog.tracks.some((t) => t.title === 'Iron Tide 0'));
  assert.deepStrictEqual(k.houseGuest().songs, [], 'the house keeps its genre picks without the playlist');
  k.setHouse({ playlistOn: true });
  assert.ok(k.catalog.tracks.some((t) => t.title === 'Iron Tide 0'));
  ok('a playlist can be kept with the room without playing it, and switched back on');
}

// ---- a playlist room never goes quiet: it cycles, even with few artists ----
{
  const few = [['Blue Lantern', 'Ora Quintet', 'jazz'], ['Night Ferry', 'Ora Quintet', 'jazz'], ['Iron Tide', 'Grimhold', 'metal'],
    ['Harbour Lights', 'Ora Quintet', 'jazz'], ['Low Tide Waltz', 'Ora Quintet', 'jazz'], ['Black Anvil', 'Grimhold', 'metal']].map(([title, artist, g]) => ({ title, artist, genres: [g] }));
  const r = mk();
  r.setHouse({ enabled: true, only: true, playlist: { songs: few } });
  assert.ok(r.queue.length >= 4, 'two artists still fill the queue: ' + r.queue.map((q) => q.track.title));
  const heard = [];
  for (let i = 0; i < 24; i++) { assert.ok(r.nowItem, 'still playing after ' + i + ' songs'); heard.push(r.nowItem.track.title); r.advance(); }
  assert.strictEqual(new Set(heard).size, 6, 'with nobody here, every song comes round');
  for (let i = 1; i < heard.length; i++) assert.notStrictEqual(heard[i], heard[i - 1], 'never the same song twice in a row');
  ok('a playlist room cycles instead of going quiet, even with only two artists');

}

// ---- YouTube without a key: only songs whose video is known ----
{
  const r = mk();
  r.setHouse({ enabled: true, genres: ['jazz'] });
  assert.ok(r.catalog.tracks.length > 1000);
  r.addExtras('jazz', [{ title: 'Known Tune', artist: 'Someone', id: 'abcDEF12345', genres: ['jazz'] }], { pool: true, source: 'youtube' });
  r.setKnownOnly(true);
  assert.deepStrictEqual(r.catalog.tracks.map((t) => t.title), ['Known Tune'], 'only the song with a video');
  assert.ok(r.hostView().knownOnly && r.hostView().songCount === 1);
  r.setHouse({ similar: true, playlist: { songs: [{ title: 'Creep', artist: 'Radiohead', yt: 'XFkzRNyygfk' }, { title: 'No Video', artist: 'Anyone' }] } });
  assert.deepStrictEqual(r.catalog.tracks.map((t) => t.title).sort(), ['Creep', 'Known Tune'], 'a pasted playlist song with its video plays; one without does not');
  assert.strictEqual(r.trackView(r.catalog.tracks.find((t) => t.title === 'Creep')).yt, 'XFkzRNyygfk', "the host's player is told the video");
  r.advance(); // the song already playing when the switch flipped is left to finish (or be skipped by the player)
  const heard = []; for (let i = 0; i < 8; i++) { assert.ok(r.nowItem, 'keeps playing: ' + i); heard.push(r.nowItem.track.title); r.advance(); }
  assert.deepStrictEqual([...new Set(heard)].sort(), ['Creep', 'Known Tune'], 'two known songs cycle rather than going quiet');
  const t = mk(); assert.strictEqual(t.restoreSnapshot(JSON.parse(JSON.stringify(r.snapshot()))), true); assert.strictEqual(t.knownOnly, true);
  r.clearExtras();
  assert.strictEqual(r.knownOnly, false, 'switching music source turns it off');
  ok('YouTube without a key: the room chooses only songs with a known video, cycles them, and keeps the setting');
}

// ---- YouTube searches used up for the day: same as no key, so a stale queue cannot race through instant skips ----
{
  const r = mk();
  r.setHouse({ enabled: true, genres: ['jazz'] });
  r.addExtras('jazz', [{ title: 'Known Tune', artist: 'Someone', id: 'abcDEF12345', genres: ['jazz'] }], { pool: true, source: 'youtube' });
  r.advance();
  const all = r.catalog.tracks.length;
  assert.ok(r.queue.some((q) => !q.track.nid && !q.track.yt), 'before: the queue holds songs that need a search');
  assert.strictEqual(r.setKnownOnly(true, 'quota'), true);
  assert.ok(r.queue.every((q) => q.track.nid || q.track.yt), 'after: every queued song has a known video');
  assert.strictEqual(r.catalog.tracks.length, 1);
  r.setKnownOnly(false);
  assert.strictEqual(r.catalog.tracks.length, all, 'searches back (midnight Pacific or a new key): everything again');
  // The player says why a song failed; unknown reasons are logged as plain "unplayable" and still skip.
  const before = r.nowItem.track.id; assert.strictEqual(r.skipUnplayable('quota'), true); assert.notStrictEqual(r.nowItem.track.id, before);
  const mid = r.nowItem.track.id; assert.strictEqual(r.skipUnplayable('<script>'), true); assert.notStrictEqual(r.nowItem.track.id, mid);
  ok('YouTube out of searches: the room switches to known videos with its own message, and skips carry a reason');
}

// ---- "Play a playlist" + "Also play similar songs": the playlist's own genres reach further; the host can drop one ----
{
  const r = mk();
  r.setHouse({ enabled: true, playlist, playlistOn: true, only: false, similar: true, genres: ['pop'] });
  assert.strictEqual(r.houseKind(), 'similar');
  assert.deepStrictEqual(r.playlistGenres().sort(), ['jazz', 'metal'], 'genres found in the playlist: ' + r.playlistGenres());
  assert.deepStrictEqual(r.houseGuest().genres.sort(), ['jazz', 'metal'], 'the hand-picked style (pop) is not used here');
  r.setHouse({ skip: ['jazz'] });
  assert.deepStrictEqual(r.houseGuest().genres, ['metal'], 'a dropped genre no longer steers');
  r.addGuest('Eve', ['rock'], { immediate: true });
  assert.ok(r.houseGuest(), 'a playlist keeps playing alongside guests, shaped by them');
  assert.deepStrictEqual(r.hostView().house.found.sort(), ['jazz', 'metal']);
  assert.strictEqual(r.hostView().house.kind, 'similar');
  ok('"Play a playlist" with similar songs: the playlist\'s genres steer the rest, minus any the host drops, and it stays with guests');
}

// ---- a stale genre saved on a playlist song ("Tool" as classical) gives way to the artist's looked-up genres ----
{
  const r = mk();
  const tool = { name: 'Heavy', songs: [{ title: 'Sober', artist: 'TOOL', genres: ['classical'] }, { title: 'Forty Six & 2', artist: 'TOOL', genres: ['classical'] }] };
  r.setHouse({ enabled: true, use: 'playlist', playlist: tool, similar: true });
  assert.deepStrictEqual(r.untaggedPlaylistArtists(), ['TOOL'], 'the artist is looked up even though its songs came with a genre');
  assert.deepStrictEqual(r.playlistGenres(), ['classical']);
  r.setArtistTags('TOOL', ['metal', 'rock']); r.rebuildCatalog();
  assert.deepStrictEqual(r.playlistGenres().sort(), ['metal', 'rock'], 'the looked-up genres replace the saved guess: ' + r.playlistGenres());
  assert.ok(r.catalog.tracks.filter((t) => t.artist === 'TOOL').every((t) => !t.genres.includes('classical')));
  // a room saved before the lookup fix forgets what it learned, and looks its artists up again
  const old = r.snapshot(); old.artistTagsV = 1;
  const back = mk(); back.restoreSnapshot(old);
  assert.strictEqual(back.artistTags.size, 0, 'old learned genres are dropped');
  const fresh = mk(); fresh.restoreSnapshot(r.snapshot());
  assert.deepStrictEqual(fresh.artistTags.get('tool'), ['metal', 'rock'], 'current ones are kept');
  ok('a stale genre saved on playlist songs (Tool as classical) gives way to the artist\'s looked-up genres, and old learned genres are relearned');
}

// ---- "Our playlist": the house's genres and artists do not apply ----
{
  const r = mk();
  r.setHouse({ enabled: true, genres: ['metal'], artists: ['Grimhold 0'], playlist, only: true, mode: 'always' });
  const hg = r.houseGuest();
  assert.deepStrictEqual([hg.genres, hg.artists], [[], []], 'only the playlist shapes the house');
  assert.strictEqual(hg.songs.length, 12);
  r.setHouse({ only: false, playlistOn: false });
  assert.deepStrictEqual([r.houseGuest().genres, r.houseGuest().artists], [['metal'], ['Grimhold 0']], '"Our style" uses them again, kept meanwhile');
  r.addGuest('Ana', ['jazz'], { immediate: true });
  assert.deepStrictEqual(r.hostView().house.listeners, ['Ana'], 'the host view names who is shaping the music');
  ok('"Our playlist" ignores the house genres and artists (kept for "Our style"), and the host view names the listeners');
}

console.log(n + ' playlist checks passed');
