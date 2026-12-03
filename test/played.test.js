'use strict';
// The host's Played list and saving songs: what the room played in the last day (with the video each played as), replaying one
// as a request that needs no search, and adding songs to the room's own playlist without changing what plays.
const assert = require('assert');
const { Room } = require('../lib/room');
let n = 0; const ok = (s) => { n++; console.log('  ok  ' + s); };
const mk = () => { const r = new Room('PLAYD', 'p'.repeat(32)); r.opts.settle = 0; return r; };
const HOUR = 3600000;

// ---- the Played list: the last 24 hours, newest first, with the video and length the host's player reported
{
  const r = mk();
  r.addGuest('Ana', ['rock'], { immediate: true, manual: true });
  const t0 = Date.now(); r.history = [];
  for (let i = 0; i < 5; i++) r.advance(false, t0 - (30 - i * 5) * HOUR); // 30, 25, 20, 15 and 10 hours ago
  r.advance(false, t0 - 60000);
  const last = r.history[r.history.length - 1];
  assert.strictEqual(r.notePlayed(last.track.id, { yt: 'XFkzRNyygfk', duration: 238.6 }), true);
  assert.strictEqual(r.notePlayed(last.track.id, { yt: '<script>', duration: -1 }), false, 'junk is refused');
  assert.strictEqual(r.notePlayed('no-such-song', { yt: 'XFkzRNyygfk' }), false);
  const v = r.playedView(24, t0);
  assert.strictEqual(v.length, 4, 'only songs from the last 24 hours');
  assert.ok(v[0].at > v[1].at && v[1].at > v[2].at, 'newest first');
  assert.strictEqual(v[0].title, last.track.title); assert.strictEqual(v[0].yt, 'XFkzRNyygfk'); assert.strictEqual(v[0].duration, 239);
  assert.strictEqual(v[0].playing, !!r.nowItem && r.nowItem.track.id === last.track.id);
  assert.ok(v.every((x) => typeof x.title === 'string' && typeof x.artist === 'string' && Array.isArray(x.genres) && !('fits' in x)), 'no guest scores in the list');
  assert.strictEqual(r.playedView(100, t0).length, 4, 'never more than a day');
  assert.strictEqual(r.playedView(1, t0).length, 1);
  ok('the Played list holds the last 24 hours, newest first, with the video and length each song played as');

  // It survives a restart: the room's saved state keeps the video, and cleans it on the way back in.
  const data = JSON.parse(JSON.stringify(r.snapshot()));
  data.history[0].video = 'javascript:alert(1)'; data.history[0].duration = 'long';
  const back = mk(); assert.ok(back.restoreSnapshot(data));
  const lastBack = back.history[back.history.length - 1];
  assert.strictEqual(lastBack.video, 'XFkzRNyygfk'); assert.strictEqual(lastBack.duration, 239);
  assert.ok(!('video' in back.history[0]) && !('duration' in back.history[0]));
  ok('a restored room keeps what played and how, and drops anything that is not a video id or a length');
}

// ---- Play again: a host request can carry the song's own video and cover, so it needs no search
{
  const r = mk();
  const a = r.addRequest('', 'Creep', 'Radiohead', true, { yt: 'XFkzRNyygfk', artwork: 'https://i.ytimg.com/vi/XFkzRNyygfk/hqdefault.jpg' });
  assert.ok(a.ok);
  assert.strictEqual(a.request.yt, 'XFkzRNyygfk');
  // an empty room plays it straight away
  assert.strictEqual(r.nowItem.mode, 'request'); assert.strictEqual(r.nowItem.track.title, 'Creep');
  assert.strictEqual(r.nowItem.track.yt, 'XFkzRNyygfk'); assert.strictEqual(r.hostView().now.track.yt, 'XFkzRNyygfk', 'the player gets the video, so YouTube plays it with no search');
  assert.ok(r.hostView().now.track.artwork.startsWith('https://i.ytimg.com/'));
  const bad = r.addRequest('', 'Song', 'Band', true, { yt: '../../etc', artwork: 'javascript:alert(1)' });
  assert.ok(bad.ok && !('yt' in bad.request) && !('artwork' in bad.request));
  const g = r.addGuest('Bo', ['rock'], { immediate: true, manual: true });
  const guest = r.addRequest(g.id, 'Other', 'Band', false, { yt: 'XFkzRNyygfk' });
  assert.ok(guest.ok && !('yt' in guest.request), 'only the host can hand the room a video for a request');
  r.addRequest('', 'Lucky', 'Radiohead', true, { yt: 'abcdefghijk' });
  const back = mk(); assert.ok(back.restoreSnapshot(JSON.parse(JSON.stringify(r.snapshot()))));
  assert.strictEqual(back.requestQueue.find((x) => x.title === 'Lucky').yt, 'abcdefghijk', 'a waiting replay keeps its video through a restart');
  assert.ok(back.requestQueue.length >= 1 && back.requestQueue.every((x) => x.title !== 'Song' || !x.yt));
  ok('Play again sends the song\'s own video and cover with the request; junk and guest-supplied videos are dropped');
}

// ---- saving to the room's own playlist adds to the end and never changes what plays
{
  const r = mk();
  assert.strictEqual(r.house.playlist, null);
  const a = r.addPlaylistSongs([{ title: 'Creep', artist: 'Radiohead', yt: 'XFkzRNyygfk', duration: 238 }]);
  assert.deepStrictEqual([a.added, a.count, a.name], [1, 1, 'House playlist']);
  assert.strictEqual(r.house.enabled, false, 'saving a song does not turn house music on');
  assert.deepStrictEqual(r.house.playlist.songs, [{ title: 'Creep', artist: 'Radiohead', yt: 'XFkzRNyygfk', duration: 238 }]);
  const again = r.addPlaylistSongs([{ title: 'creep', artist: 'RADIOHEAD' }, { title: 'Lucky', artist: 'Radiohead' }]);
  assert.deepStrictEqual([again.added, again.count], [1, 2], 'a song it already has is left out');

  const s = mk();
  s.setHouse({ enabled: true, use: 'style', playlistOn: true, genres: ['jazz'] });
  s.addPlaylistSongs([{ title: 'Blue Lantern', artist: 'Ora Quintet' }]);
  assert.strictEqual(s.house.use, 'style', 'a host playing a style keeps playing it');
  const p = mk();
  p.setHouse({ enabled: true, use: 'playlist', playlist: { name: 'Patio', songs: [{ title: 'A', artist: 'B' }] } });
  p.addPlaylistSongs([{ title: 'C', artist: 'D' }]);
  assert.strictEqual(p.house.use, 'playlist'); assert.strictEqual(p.house.playlist.name, 'Patio'); assert.strictEqual(p.house.playlist.songs.length, 2);
  assert.ok(p.catalog.tracks.some((t) => t.title === 'C'), 'a playlist that is playing plays the new song too');
  const full = mk(); full.setHouse({ playlist: { songs: Array.from({ length: 500 }, (_, i) => ({ title: 'S' + i, artist: 'A' })) } });
  const f = full.addPlaylistSongs([{ title: 'One more', artist: 'A' }]);
  assert.deepStrictEqual([f.added, f.full], [0, true]);
  ok('saving to the room\'s playlist adds new songs to the end (500 at most) and leaves what the room plays alone');
}

console.log(n + ' played checks passed');
