'use strict';
// One set of expectations for every storage backend (lib/store.js). Exported as a function so test/store.test.js can run it against
// the memory store always, and against Postgres/Neon when TEST_DATABASE_URL is set.
const assert = require('assert');

module.exports = async function contract(store, ok) {
  const now = 1_800_000_000_000, DAY = 86400000;
  await store.init();
  assert.strictEqual(await store.ping(), true);

  // ----- rooms -----
  const room = { code: 'ABCDE', hostKey: 'h'.repeat(32), createdAt: now - 5000, touchedAt: now - 1000, name: 'Patio', discoverable: false, netKey: 'v4:1.2.3.4', opts: { tau: 0.7 } };
  await store.upsertRoom(room);
  await store.upsertRoom({ ...room, code: 'OLDRM', touchedAt: now - 3 * DAY });
  let loaded = await store.loadRooms(now - DAY);
  assert.deepStrictEqual(loaded.map((r) => r.code), ['ABCDE'], 'only recently used rooms load');
  assert.deepStrictEqual({ ...loaded[0], snapshot: null, snapshotVersion: 0, snapshotAt: 0 }, { ...room, snapshot: null, snapshotVersion: 0, snapshotAt: 0 });
  assert.strictEqual(await store.saveSnapshot('ABCDE', 'v1.aaa.bbb.ccc', 5, now), true);
  assert.strictEqual(await store.saveSnapshot('ABCDE', 'v1.old.old.old', 4, now), false, 'an older checkpoint never replaces a newer one');
  assert.strictEqual(await store.saveSnapshot('NOROOM', 'x', 1, now), false, 'no checkpoint for an unknown room');
  await store.upsertRoom({ ...room, name: 'Renamed', touchedAt: now });
  loaded = await store.loadRooms(now - DAY);
  assert.strictEqual(loaded[0].name, 'Renamed');
  assert.strictEqual(loaded[0].snapshot, 'v1.aaa.bbb.ccc', 'updating identity keeps the checkpoint');
  assert.strictEqual(loaded[0].snapshotVersion, 5);
  await store.deleteRooms(['ABCDE', 'OLDRM']);
  assert.deepStrictEqual(await store.loadRooms(0), []);
  // owned rooms get their own, longer expiry
  const base0 = { ...room, createdAt: now - 40 * DAY, touchedAt: now - 10 * DAY };
  await store.upsertRoom({ ...base0, code: 'ANON1', ownerUserId: undefined });
  await store.upsertRoom({ ...base0, code: 'OWNED', ownerUserId: 'user-1' });
  await store.upsertRoom({ ...base0, code: 'LONGG', ownerUserId: 'user-1', touchedAt: now - 40 * DAY });
  await store.deleteExpiredRooms(now - DAY, now - 30 * DAY);
  const left = (await store.loadRooms(0)).map((r) => r.code).sort();
  assert.deepStrictEqual(left, ['OWNED'], 'anonymous rooms expire first, owned rooms later');
  assert.strictEqual((await store.loadRooms(0))[0].ownerUserId, 'user-1', 'the owner is stored');
  // with no owned limit (null), a kept room is never removed and always loaded, however old
  await store.upsertRoom({ ...base0, code: 'AGEDD', ownerUserId: 'user-2', touchedAt: now - 900 * DAY });
  await store.upsertRoom({ ...base0, code: 'ANON2', ownerUserId: undefined, touchedAt: now - 900 * DAY });
  await store.deleteExpiredRooms(now - DAY, null);
  assert.deepStrictEqual((await store.loadRooms(now - DAY, null)).map((r) => r.code).sort(), ['AGEDD', 'OWNED']);
  assert.deepStrictEqual((await store.loadRooms(now - DAY)).map((r) => r.code), [], 'the old one-argument form still filters kept rooms by date');
  await store.deleteRooms(['OWNED', 'AGEDD']);
  ok('rooms: identity, newest-wins checkpoints, expiry window, owned-room expiry, delete');

  // ----- guest wardrobes -----
  assert.strictEqual(await store.getWardrobe('user-w'), null);
  await store.addWardrobe('user-w', { presentMs: 600000, wins: 1, played: 0 }, { hat: 'beanie' }, now);
  await store.addWardrobe('user-w', { presentMs: 120000, wins: 0, played: 2 }, null, now);   // a second room saving at the same time
  assert.deepStrictEqual(await store.getWardrobe('user-w'), { presentMs: 720000, wins: 1, played: 2, look: { hat: 'beanie' } });
  await store.addWardrobe('user-w', { presentMs: 0, wins: 0, played: 0 }, { hat: 'cap' }, now);
  assert.deepStrictEqual((await store.getWardrobe('user-w')).look, { hat: 'cap' });
  ok('guest wardrobes: saves add up across rooms, and the last look sent is kept');

  // ----- play votes: one standing opinion per room per video -----
  await store.recordPlay('room-a', 'vid-good', true, undefined, now);
  await store.recordPlay('room-a', 'vid-good', true, undefined, now + 1);
  await store.recordPlay('room-b', 'vid-good', true, undefined, now);
  await store.recordPlay('room-c', 'vid-good', false, undefined, now);
  await Promise.all([store.recordPlay('room-a', 'vid-bad', false, undefined, now), store.recordPlay('room-b', 'vid-bad', false, undefined, now)]);
  assert.deepStrictEqual(await store.getPlayback(['vid-good', 'vid-bad', 'vid-none']), { 'vid-good': { successes: 2, failures: 1 }, 'vid-bad': { successes: 0, failures: 2 } }, 'a room counts once per video, however often it reports');
  assert.deepStrictEqual(await store.getPlayback([]), {});
  await store.recordPlay('room-c', 'vid-good', true, undefined, now + 5);
  assert.deepStrictEqual((await store.getPlayback(['vid-good']))['vid-good'], { successes: 3, failures: 0 }, 'a room that changes its mind replaces its earlier report');
  ok('quality: one vote per room per video, latest report wins');

  // ----- song lookups: served only once enough different rooms agree -----
  const key = 'take five|dave brubeck';
  await store.recordPlay('room-a', 'vid-take5', true, key, now);
  await store.recordPlay('room-a', 'vid-take5', true, key, now + 1);
  assert.deepStrictEqual(await store.getSearches([key], 2, now + 2), {}, 'one room, however often it reports, is not a quorum');
  assert.deepStrictEqual(await store.getSearches([key], 1, now + 2), { [key]: ['vid-take5'] }, 'a quorum of one serves it');
  await store.recordPlay('room-b', 'vid-take5', true, key, now + 3);
  await store.recordPlay('room-b', 'vid-live', true, key, now + 3);
  await store.recordPlay('room-c', 'vid-take5', true, key, now + 4);
  let got = await store.getSearches([key, 'nope|nobody'], 2, now + 5);
  assert.deepStrictEqual(got, { [key]: ['vid-take5'] }, 'only videos with a quorum are served, unknown lookups are absent');
  await store.recordPlay('room-c', 'vid-live', true, key, now + 6);
  got = await store.getSearches([key], 2, now + 7);
  assert.deepStrictEqual(got[key], ['vid-take5', 'vid-live'].sort((x, y) => (x === 'vid-take5' ? -1 : 1)), 'the most confirmed video comes first');
  assert.deepStrictEqual(await store.getSearches([], 2, now), {});
  ok('lookups: a quorum of different rooms, most confirmed first');

  // a failure withdraws that room's vote, and a video that fails more than it plays is not served
  await store.recordPlay('room-c', 'vid-live', false, key, now + 8);
  got = await store.getSearches([key], 2, now + 9);
  assert.deepStrictEqual(got[key], ['vid-take5'], 'a room that saw it fail withdraws its vote, so the quorum is lost');
  for (const room of ['r1', 'r2', 'r3']) await store.recordPlay(room, 'vid-doomed', true, 'doomed|song', now);
  assert.deepStrictEqual((await store.getSearches(['doomed|song'], 2, now))['doomed|song'], ['vid-doomed']);
  for (const room of ['f1', 'f2', 'f3', 'f4']) await store.recordPlay(room, 'vid-doomed', false, undefined, now); // failed elsewhere, without a lookup vote
  assert.deepStrictEqual(await store.getSearches(['doomed|song'], 2, now), {}, 'a video that has failed in more rooms than it played in is no longer served');
  ok('lookups: failures withdraw votes and retire bad videos');

  // songs a host without a YouTube key can play: confirmed lookups, best video each, named from the play log
  await store.upsertPlays('hash-known', [{ at: now - 50, trackId: 'x1', title: 'Take Five', artist: 'Dave Brubeck', genres: ['jazz'], mode: 'blend', present: 2, up: 0, down: 0, skips: 0 }]);
  const known = await store.knownSongs(2, 50, now + 9);
  const k5 = known.find((x) => x.key === key);
  assert.deepStrictEqual(k5, { key, videoId: 'vid-take5', votes: 3, title: 'Take Five', artist: 'Dave Brubeck', genres: ['jazz'] });
  assert.ok(!known.some((x) => x.key === 'doomed|song'), 'a retired video is not offered');
  assert.ok(known.every((x) => x.votes >= 2), 'only lookups with a quorum');
  assert.strictEqual((await store.knownSongs(2, 1, now + 9)).length, 1, 'limited');
  const unnamed = (await store.knownSongs(1, 50, now + 9)).find((x) => x.key === 'nope|nobody' || x.title === null);
  assert.ok(!unnamed || (unnamed.title === null && unnamed.artist === null), 'a lookup no room logged a play for has no display name');
  ok('known songs: confirmed lookups with their best video, most agreed first, named and tagged from the play log');

  // old votes stop counting
  await store.recordPlay('old-1', 'vid-old', true, 'old|song', now);
  await store.recordPlay('old-2', 'vid-old', true, 'old|song', now);
  assert.ok((await store.getSearches(['old|song'], 2, now + 89 * DAY))['old|song']);
  assert.deepStrictEqual(await store.getSearches(['old|song'], 2, now + 91 * DAY), {}, 'lookup votes expire unless renewed');
  await store.recordPlay('old-1', 'vid-old', true, 'old|song', now + 90 * DAY);
  await store.recordPlay('old-2', 'vid-old', true, 'old|song', now + 90 * DAY);
  assert.ok((await store.getSearches(['old|song'], 2, now + 91 * DAY))['old|song'], 'and are renewed by a new play');
  ok('lookups: votes age out and are renewed by new plays');

  // ----- play log -----
  const row = (at, extra = {}) => ({ at, trackId: 't' + at, title: 'Song ' + at, artist: 'Artist', genres: ['rock', 'blues'], mode: 'blend', present: 3, up: 0, down: 0, skips: 0, ...extra });
  await store.upsertPlays('hash-a', [row(now + 3000), row(now + 1000), row(now + 2000)]);
  await store.upsertPlays('hash-b', [row(now + 500)]);
  assert.deepStrictEqual((await store.getPlays('hash-a')).map((r) => r.at), [now + 1000, now + 2000, now + 3000], 'plays come back oldest first');
  await store.upsertPlays('hash-a', [row(now + 3000, { up: 4, down: 1, skips: 2, present: 5 })]);
  const rewritten = await store.getPlays('hash-a');
  assert.strictEqual(rewritten.length, 3, 'writing a play again does not duplicate it');
  assert.deepStrictEqual({ up: rewritten[2].up, down: rewritten[2].down, skips: rewritten[2].skips, present: rewritten[2].present }, { up: 4, down: 1, skips: 2, present: 5 }, 'later votes update the row');
  assert.deepStrictEqual(rewritten[0].genres, ['rock', 'blues']);
  assert.strictEqual((await store.getPlays('hash-a', 2)).length, 2); assert.strictEqual((await store.getPlays('hash-a', 2))[1].at, now + 3000, 'a limit keeps the newest');
  assert.deepStrictEqual(await store.getPlays('hash-none'), []);
  ok('play log: ordered, idempotent, votes update, per-room, limited');

  // ----- artist genres -----
  assert.strictEqual(await store.getArtistGenres('tool', now), undefined);
  await store.putArtistGenres('tool', ['metal|9', 'rock|4'], 90 * DAY, now);
  assert.deepStrictEqual(await store.getArtistGenres('tool', now + DAY), ['metal|9', 'rock|4']);
  assert.strictEqual(await store.getArtistGenres('tool', now + 91 * DAY), undefined);
  await store.putArtistGenres('nobody', [], 7 * DAY, now);
  assert.deepStrictEqual(await store.getArtistGenres('nobody', now), [], 'an empty answer is remembered too');
  ok('artist genres: stored, expire, empty answers kept');

  // ----- song metadata -----
  assert.strictEqual(await store.getSongMeta('tool|sober', now), undefined);
  await store.putSongMeta('tool|sober', { title: 'Sober', artist: 'Tool', year: 1993, tags: [{ facet: 'genre', value: 'metal', source: 'musicbrainz', weight: 5 }], detail: true }, 365 * DAY, now);
  assert.deepStrictEqual(await store.getSongMeta('tool|sober', now + DAY), { year: 1993, tags: [{ facet: 'genre', value: 'metal', source: 'musicbrainz', weight: 5 }], detail: true });
  await store.putSongMeta('x|unknown', { title: 'Unknown', artist: 'X', year: null, tags: [], detail: false }, 14 * DAY, now);
  assert.deepStrictEqual(await store.getSongMeta('x|unknown', now), { year: null, tags: [], detail: false }, 'a miss is remembered too');
  assert.strictEqual(await store.getSongMeta('x|unknown', now + 15 * DAY), undefined);
  ok('song metadata: year and tagged facets stored, expire, misses kept');

  // ----- house playlists, kept by host accounts -----
  const songs = [{ title: 'Schism', artist: 'TOOL', id: 'dz:1', genres: ['metal'] }, { title: 'So What', artist: 'Miles Davis' }];
  assert.deepStrictEqual(await store.listPlaylists('user-a'), []);
  const made = await store.savePlaylist('user-a', { name: 'Friday patio', songs }, now);
  assert.ok(/^pl_[A-Za-z0-9_-]{8,}$/.test(made.id)); assert.deepStrictEqual({ ...made, id: '' }, { id: '', name: 'Friday patio', count: 2, updatedAt: now });
  assert.deepStrictEqual((await store.getPlaylist('user-a', made.id)).songs, songs);
  assert.strictEqual(await store.getPlaylist('user-b', made.id), undefined, "another account cannot read it");
  assert.strictEqual(await store.savePlaylist('user-b', { id: made.id, name: 'Mine now', songs: [] }, now + 1), undefined, 'nor overwrite it');
  assert.strictEqual(await store.savePlaylist('user-a', { id: 'pl_doesnotexist', name: 'x', songs }, now + 1), undefined, 'an unknown id is not created');
  const second = await store.savePlaylist('user-a', { name: 'Dinner', songs: songs.slice(1) }, now + 2);
  await store.savePlaylist('user-a', { id: made.id, name: 'Friday patio (long)', songs: [...songs, { title: 'Hurt', artist: 'Johnny Cash' }] }, now + 3);
  assert.deepStrictEqual(await store.listPlaylists('user-a'), [
    { id: made.id, name: 'Friday patio (long)', count: 3, updatedAt: now + 3 }, { id: second.id, name: 'Dinner', count: 1, updatedAt: now + 2 },
  ], 'most recently changed first');
  assert.strictEqual((await store.getPlaylist('user-a', made.id)).createdAt, now, 'saving keeps when it was made');
  assert.strictEqual(await store.deletePlaylist('user-b', made.id), false);
  assert.strictEqual(await store.deletePlaylist('user-a', made.id), true);
  assert.deepStrictEqual((await store.listPlaylists('user-a')).map((p) => p.id), [second.id]);
  ok('house playlists: saved per account, listed newest first, private to their owner, deleted');

  // ----- shared genre pages -----
  const page1 = [{ title: 'Time', artist: 'Hans Zimmer', id: 'spotify:track:' + 'a'.repeat(22), genres: ['soundtrack'] }];
  assert.strictEqual(await store.getGenrePage('spotify', 'soundtrack', 1, now), undefined);
  assert.strictEqual(await store.putGenrePage('spotify', 'soundtrack', 1, page1, 'room-a', 10 * DAY, now), true);
  assert.deepStrictEqual(await store.getGenrePage('spotify', 'soundtrack', 1, now + 1), page1);
  assert.strictEqual(await store.putGenrePage('spotify', 'soundtrack', 1, [{ ...page1[0], title: 'Spam' }], 'room-b', 10 * DAY, now + 2), false, 'a live page is never replaced');
  assert.strictEqual((await store.getGenrePage('spotify', 'soundtrack', 1, now + 3))[0].title, 'Time');
  assert.strictEqual(await store.getGenrePage('youtube', 'soundtrack', 1, now), undefined, 'pages are per music service');
  assert.strictEqual(await store.putGenrePage('spotify', 'soundtrack', 2, [], 'room-a', 10 * DAY, now), true);
  assert.deepStrictEqual(await store.getGenrePage('spotify', 'soundtrack', 2, now), [], 'an empty page (the genre ran out) is kept too');
  assert.strictEqual(await store.getGenrePage('spotify', 'soundtrack', 1, now + 11 * DAY), undefined, 'pages expire');
  assert.strictEqual(await store.putGenrePage('spotify', 'soundtrack', 1, [{ ...page1[0], title: 'Fresh' }], 'room-c', 10 * DAY, now + 11 * DAY), true, 'an expired page is found again');
  assert.strictEqual((await store.getGenrePage('spotify', 'soundtrack', 1, now + 11 * DAY))[0].title, 'Fresh');
  ok('genre pages: shared per service, first answer stands until it expires, empty pages kept');

  // ----- housekeeping -----
  const before = await store.stats(2, now + 5);
  assert.ok(before.ratedVideos >= 5 && before.playVotes >= 8 && before.confirmedLookups >= 1 && before.lookupsWithVotes >= 3, JSON.stringify(before));
  await store.sweep(now + 40 * DAY);
  assert.deepStrictEqual(await store.stats(2, now + 5), { ...before, artists: 1, genrePages: 0 }, 'recent votes stay (expired artist answers and genre pages go)');
  assert.ok((await store.getPlays('hash-a')).length === 3, 'play logs outlive vote retention');
  await store.sweep(now + 300 * DAY);
  const late = await store.stats(2, now + 300 * DAY);
  assert.ok(late.playVotes < before.playVotes && late.lookupsWithVotes === 0, 'votes older than six months are forgotten: ' + JSON.stringify(late));
  await store.sweep(now + 400 * DAY);
  assert.deepStrictEqual(await store.getPlays('hash-a'), [], 'play logs are deleted after a year');
  ok('sweep: expired artist answers, stale votes and year-old play logs only');
};
