'use strict';
const assert = require('assert');
const { createClient } = require('../lib/deezer');

const ok = (msg) => console.log('  ok  ' + msg);
const reply = (data) => ({ ok: true, status: 200, json: async () => data });
const track = (id, title, artist, albumId, album) => ({ id, title, title_short: title, artist: { id: 1, name: artist }, album: { id: albumId, title: album } });

(async () => {
  {
    const asked = [];
    const dz = createClient({
      fetchImpl: async (url) => {
        const u = new URL(String(url)); asked.push(u.pathname + '?' + u.searchParams.get('q'));
        if (u.pathname === '/search/artist') return reply({ data: [{ id: 1, name: 'TOOL' }, { id: 2, name: 'Toolbox' }, { id: 3, name: 'TOOL' }] });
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
    assert.deepStrictEqual(r.artists, [{ name: 'TOOL', songs: 0, source: 'deezer' }, { name: 'Toolbox', songs: 0, source: 'deezer' }]);
    assert.deepStrictEqual(r.songs.map((s) => s.title), ['Schism', 'Lateralus', 'Sober']);
    assert.ok(r.songs.every((s) => s.source === 'deezer' && s.artist === 'TOOL'));
    assert.deepStrictEqual(r.albums, [{ id: 'dz:100', title: 'Lateralus', artist: 'TOOL' }, { id: 'dz:101', title: 'Undertow', artist: 'TOOL' }]);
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
    assert.deepStrictEqual(r.songs, [{ title: 'Hurt', artist: 'Johnny Cash', source: 'deezer' }]);
    ok('a title with an artist is one precise request, with quotes in names made safe');
  }

  {
    let calls = 0;
    const dz = createClient({ fetchImpl: async () => { calls++; return reply({ error: { type: 'Exception', message: 'Quota limit exceeded', code: 4 } }); } });
    await assert.rejects(dz.search('anything', 'someone'), /Deezer error 4: Quota limit exceeded/);
    await assert.rejects(dz.search('other', 'someone', {}), /waited too long|Deezer error/);
    ok('Deezer errors sent with HTTP 200 are failures, and a quota error holds requests back');
    assert.ok(calls <= 2);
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
    const dz = createClient({ fetchImpl: async (url) => { path = new URL(String(url)).pathname; return reply({ data: [
      track(1, 'The Grudge', 'TOOL', 100, 'Lateralus'), track(2, 'Eon Blue Apocalypse', 'TOOL', 100, 'Lateralus'), track(3, 'The Patient', 'TOOL', 100, 'Lateralus'),
      track(4, 'Mantra', 'TOOL', 100, 'Lateralus'), track(5, 'Schism', 'TOOL', 100, 'Lateralus'), track(6, 'Parabol', 'TOOL', 100, 'Lateralus'),
    ] }); } });
    const songs = await dz.albumTracks('dz:100');
    assert.strictEqual(path, '/album/100/tracks');
    assert.strictEqual(songs.length, 5); assert.deepStrictEqual(songs[0], { title: 'The Grudge', artist: 'TOOL' });
    assert.deepStrictEqual(await dz.albumTracks('../../user/1'), []);
    ok('album tracks come from dz: ids only, five at most');
  }
})().catch((e) => { console.error(e); process.exitCode = 1; });
