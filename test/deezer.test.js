'use strict';
const assert = require('assert');
const { createClient } = require('../lib/deezer');

const ok = (msg) => console.log('  ok  ' + msg);
const reply = (data) => ({ ok: true, status: 200, json: async () => data });
const COVER = 'https://e-cdns-images.dzcdn.net/images/cover/abc123/250x250-000000-80-0-0.jpg';
const track = (id, title, artist, albumId, album) => ({ id, title, title_short: title, duration: 300, artist: { id: 1, name: artist }, album: { id: albumId, title: album, cover_medium: COVER } });

(async () => {
  {
    const asked = [];
    const dz = createClient({
      fetchImpl: async (url) => {
        const u = new URL(String(url)); asked.push(u.pathname + '?' + u.searchParams.get('q'));
        if (u.pathname === '/search/artist') return reply({ data: [{ id: 1, name: 'TOOL', nb_fan: 900, picture_medium: 'https://cdn-images.dzcdn.net/images/artist/t/250x250.jpg' }, { id: 2, name: 'Toolbox', picture_medium: 'https://evil.example/x.jpg' }, { id: 3, name: 'TOOL' }] });
        return reply({ data: [
          track(10, 'Schism', 'TOOL', 100, 'Lateralus'),
          track(11, 'Lateralus', 'TOOL', 100, 'Lateralus'),
          track(12, 'Sober', 'TOOL', 101, 'Undertow'),
          track(13, 'Schism', 'TOOL', 100, 'Lateralus'), // duplicate
          { id: 14, title: '', artist: { name: 'Nobody' } }, // unusable
        ] });
      },
    });
    const r = await dz.search('tool');
    assert.deepStrictEqual(asked.sort(), ['/search/artist?tool', '/search?tool']);
    assert.deepStrictEqual(r.artists, [
      { name: 'TOOL', songs: 0, source: 'deezer', id: 'dz:1', artwork: 'https://cdn-images.dzcdn.net/images/artist/t/250x250.jpg', fans: 900 },
      { name: 'Toolbox', songs: 0, source: 'deezer', id: 'dz:2' }, // a picture from anywhere but Deezer's servers is dropped
    ]);
    assert.deepStrictEqual(r.songs.map((s) => s.title), ['Schism', 'Lateralus', 'Sober']);
    assert.ok(r.songs.every((s) => s.source === 'deezer' && s.artist === 'TOOL'));
    assert.deepStrictEqual(r.albums, [{ id: 'dz:100', title: 'Lateralus', artist: 'TOOL', source: 'deezer', artwork: COVER }, { id: 'dz:101', title: 'Undertow', artist: 'TOOL', source: 'deezer', artwork: COVER }]);
    assert.deepStrictEqual(r.songs[0], { title: 'Schism', artist: 'TOOL', source: 'deezer', id: 'dz:10', album: 'Lateralus', albumId: 'dz:100', artwork: COVER, duration: 300 });
    ok('a search maps Deezer tracks, artists and albums to the room search shape, without duplicates');

    await dz.search('Tool  ');
    assert.strictEqual(asked.length, 2, 'a repeat search is answered from memory');
    ok('repeat searches cost no requests');
  }

  {
    let q = '';
    const dz = createClient({ fetchImpl: async (url) => { q = new URL(String(url)).searchParams.get('q') || ''; return reply({ data: [track(1, 'Hurt', 'Johnny Cash', 5, 'American IV')] }); } });
    const r = await dz.search('Hurt', 'Johnny "Cash"');
    assert.strictEqual(q, 'track:"Hurt" artist:"Johnny  Cash"');
    assert.deepStrictEqual(r.artists, []); assert.deepStrictEqual(r.albums, []);
    assert.deepStrictEqual(r.songs.map((x) => [x.title, x.artist, x.id]), [['Hurt', 'Johnny Cash', 'dz:1']]);
    ok('a title with an artist is one precise request, with quotes in names made safe');
  }

  {
    // A fake clock: the hold-back is checked without sleeping through a real five-second window.
    let calls = 0, clock = 0;
    const dz = createClient({ now: () => clock, maxWaitMs: 1000, fetchImpl: async () => { calls++; return reply({ error: { type: 'Exception', message: 'Quota limit exceeded', code: 4 } }); } });
    await assert.rejects(dz.search('anything', 'someone'), /Deezer error 4: Quota limit exceeded/);
    await assert.rejects(dz.search('other', 'someone', {}), /waited too long/);
    assert.strictEqual(calls, 1, 'nothing is sent while the quota hold lasts');
    clock = 5001;
    await assert.rejects(dz.search('later', 'someone', {}), /Deezer error 4/);
    assert.strictEqual(calls, 2, 'requests resume once the window has passed');
    ok('Deezer errors sent with HTTP 200 are failures, and a quota error holds requests back for a window');
  }

  {
    let clock = 0;
    const dz = createClient({ now: () => clock, maxPerWindow: 2, windowMs: 5000, maxWaitMs: 1000, fetchImpl: async () => reply({ data: [] }) });
    await dz.search('one', 'a'); await dz.search('two', 'a');
    await assert.rejects(dz.search('three', 'a'), /waited too long/);
    clock = 5001;
    await dz.search('four', 'a');
    ok('requests stay inside the rate window, and a search that would wait too long fails fast');
  }

  {
    let calls = 0;
    const dz = createClient({ fetchImpl: async () => { calls++; return reply({ data: [] }); } });
    const gone = new AbortController(); gone.abort();
    await assert.rejects(dz.search('left already', '', { signal: gone.signal }), /cancelled/);
    assert.strictEqual(calls, 0);
    ok('a search whose guest has gone sends nothing');
  }

  {
    let path = '';
    let calls = 0;
    const albumTracks = ['The Grudge', 'Eon Blue Apocalypse', 'The Patient', 'Mantra', 'Schism', 'Parabol'].map((t, i) => ({ id: i + 1, title: t, duration: 200, explicit_lyrics: i === 0, preview: 'https://cdnt-preview.dzcdn.net/api/1/1/a/b/c/0/x.mp3?hdnea=exp=1~acl=/api/1/1/a/b/c/0/x.mp3*~hmac=ab12', artist: { name: 'TOOL' } }));
    const dz = createClient({ fetchImpl: async (url) => {
      calls++; path = new URL(String(url)).pathname;
      if (path === '/artist/7/top') return reply({ data: [track(1, 'Sober', 'TOOL', 101, 'Undertow'), track(2, 'Schism', 'TOOL', 100, 'Lateralus')] });
      return reply({ id: 100, title: 'Lateralus', cover_medium: COVER, tracks: { data: albumTracks } });
    } });
    const songs = await dz.albumTracks('dz:100');
    assert.strictEqual(path, '/album/100');
    assert.strictEqual(songs.length, 5);
    assert.deepStrictEqual(songs[0], { title: 'The Grudge', artist: 'TOOL', source: 'deezer', id: 'dz:1', album: 'Lateralus', albumId: 'dz:100', artwork: COVER, duration: 200, explicit: true, preview: albumTracks[0].preview });
    assert.strictEqual((await dz.albumTracks('dz:100', { limit: 50 })).length, 6);
    assert.strictEqual(calls, 1, 'the album is fetched once and remembered');
    assert.deepStrictEqual(await dz.albumTracks('../../user/1'), []);
    ok('albums come from dz: ids only: five songs to fill picks, or all with ?limit, each with cover, length and preview');
    assert.deepStrictEqual((await dz.artistTop('dz:7')).map((x) => x.title), ['Sober', 'Schism']);
    assert.deepStrictEqual(await dz.artistTop('7'), []);
    ok("an artist's top songs come from dz: ids only");
  }
})().catch((e) => { console.error(e); process.exitCode = 1; });
