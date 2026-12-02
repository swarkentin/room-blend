'use strict';
const assert = require('assert');
const { createClient } = require('../lib/musicbrainz');
const { Room } = require('../lib/room');

(async () => {
  let requests = 0, requestedUrl = '';
  const artistIds = {
    tool: '11111111-1111-1111-1111-111111111111',
    nada: '22222222-2222-2222-2222-222222222222',
    bach: '33333333-3333-3333-3333-333333333333',
  };
  const client = createClient({
    intervalMs: 0,
    fetchImpl: async (url, options) => {
      requests++;
      requestedUrl = String(url);
      const parsed = new URL(requestedUrl), path = parsed.pathname, query = parsed.searchParams.get('query') || '';
      assert.ok(options.headers['User-Agent'].startsWith('RoomBlend/'));
      if (path.endsWith('/artist/')) {
        if (query.includes('Bach')) return {
          ok: true,
          json: async () => ({ artists: [{
            id: artistIds.bach, name: 'Johann Sebastian Bach', score: 100, aliases: [{ name: 'Bach' }],
            tags: [{ name: 'jazz', count: 900 }],
          }] }),
        };
        if (query.includes('Nada Surf')) return {
          ok: true,
          json: async () => ({ artists: [{
            id: artistIds.nada, name: 'Nada Surf', score: 100,
            tags: [{ name: 'jazz', count: 900 }],
          }] }),
        };
        return {
          ok: true,
          json: async () => ({ artists: [
            { id: artistIds.tool, name: 'Tool', score: 100, tags: [{ name: 'jazz', count: 900 }] },
            { id: '44444444-4444-4444-4444-444444444444', name: 'Tool', score: 70, tags: [{ name: 'classical', count: 50 }] },
          ] }),
        };
      }
      if (path.endsWith('/artist/' + artistIds.tool)) return {
        ok: true,
        json: async () => ({ genres: [
          { name: 'progressive metal', count: 41 },
          { name: 'metal', count: 5 },
          { name: 'progressive rock', count: 20 },
          { name: 'post-metal', count: 1 },
          { name: 'classical', count: 0 },
          { name: 'christmas', count: 100 },
        ] }),
      };
      if (path.endsWith('/artist/' + artistIds.nada)) return {
        ok: true,
        json: async () => ({ genres: [
          { name: 'alternative rock', count: 40 },
          { name: 'indie rock', count: 30 },
          { name: 'rock', count: 20 },
        ] }),
      };
      if (path.endsWith('/artist/' + artistIds.bach)) return {
        ok: true,
        json: async () => ({ genres: [
          { name: 'classical', count: 40 },
          { name: 'baroque', count: 30 },
        ] }),
      };
      if (path.endsWith('/recording/')) return {
        ok: true,
        json: async () => ({ recordings: [
          { title: 'Schism', score: 100, 'artist-credit': [{ name: 'Tool' }] },
          { title: 'Wrong', score: 40, 'artist-credit': [{ name: 'Other' }] },
        ] }),
      };
      if (path.endsWith('/release-group/')) return {
        ok: true,
        json: async () => ({ 'release-groups': [
          { id: '12345678-1234-1234-1234-123456789abc', title: 'Lateralus', score: 100, 'artist-credit': [{ name: 'Tool' }] },
        ] }),
      };
      if (path.endsWith('/release-group/12345678-1234-1234-1234-123456789abc')) {
        return { ok: true, json: async () => ({ releases: [{ id: '00000000-0000-0000-0000-000000000001' }] }) };
      }
      if (path.endsWith('/release/00000000-0000-0000-0000-000000000001')) return {
        ok: true,
        json: async () => ({
          'artist-credit': [{ name: 'Tool' }],
          media: [{ tracks: [
            { title: 'Track One', recording: { 'artist-credit': [{ name: 'Tool' }] } },
            { title: 'Track Two' },
            { title: 'Track One', recording: { 'artist-credit': [{ name: 'Tool' }] } },
            { title: 'Track Three' },
            { title: 'Track Four' },
            { title: 'Track Five' },
            { title: 'Track Six' },
          ] }],
        }),
      };
      throw new Error('unexpected MusicBrainz path: ' + path);
    },
  });
  const red = createClient({
    intervalMs: 0,
    fetchImpl: async (url) => {
      const parsed = new URL(url);
      if (parsed.pathname.endsWith('/artist/')) {
        assert.strictEqual(parsed.searchParams.get('limit'), '25', 'artist lookup searches beyond the default top five');
        return { ok: true, json: async () => ({ artists: [
          { id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', name: 'Red Hot Chili Peppers', score: 100 },
          { id: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', name: 'Simply Red', score: 97 },
          { id: '0ff93a82-dc2f-4a6f-93c3-e260868b6566', name: 'Red', score: 84, type: 'Group', disambiguation: 'US Christian rock band' },
        ] }) };
      }
      if (parsed.pathname.endsWith('/artist/0ff93a82-dc2f-4a6f-93c3-e260868b6566')) {
        assert.strictEqual(parsed.searchParams.get('inc'), 'genres');
        return { ok: true, json: async () => ({ genres: [
          { name: 'alternative metal', count: 1 },
          { name: 'christian rock', count: 3 },
          { name: 'metal', count: 1 },
          { name: 'nu metal', count: 1 },
          { name: 'post-grunge', count: 2 },
          { name: 'symphonic rock', count: 2 },
        ] }) };
      }
      throw new Error('unexpected RED MusicBrainz path: ' + parsed.pathname);
    },
  });
  const redGenres = await red.lookupArtist('RED');
  assert.ok(redGenres.some((x) => x.genre === 'metal'), redGenres.map((x) => x.genre).join(', '));
  assert.ok(redGenres.some((x) => x.genre === 'christian'), 'Christian rock is mapped to the canonical christian genre');
  assert.ok(redGenres.some((x) => x.genre === 'rock'), 'post-grunge/symphonic rock contribute canonical rock styles');
  console.log('  ok  exact artist matches below 90 and beyond the top five resolve curated genres');

  const tags = await client.lookupArtist('Tool');
  assert.ok(new URL(requestedUrl).searchParams.get('inc') === 'genres', 'the second request fetches curated genres by MBID');
  assert.ok(tags.some((x) => x.genre === 'metal'));
  assert.ok(tags.some((x) => x.genre === 'prog rock'), 'progressive rock maps to prog rock');
  assert.ok(!tags.some((x) => x.genre === 'jazz'), 'arbitrary tags returned by search are ignored');
  assert.ok(!tags.some((x) => x.genre === 'classical'));
  assert.ok(!tags.some((x) => x.genre === 'christmas'), 'holiday styles cannot be inferred');
  assert.deepStrictEqual(await client.lookupArtist('tool'), tags);
  assert.strictEqual(requests, 2, 'cached lookups avoid repeating either MusicBrainz request');
  const nada = await client.lookupArtist('Nada Surf');
  assert.ok(nada.some((x) => x.genre === 'alternative'));
  assert.ok(nada.some((x) => x.genre === 'indie'));
  assert.ok(nada.some((x) => x.genre === 'rock'));
  assert.ok(!nada.some((x) => x.genre === 'jazz'), 'Nada Surf is classified from its actual MusicBrainz genres');
  const bach = await client.lookupArtist('Bach');
  assert.ok(bach.some((x) => x.genre === 'classical'), 'exact aliases resolve canonical artist names');
  console.log('  ok  MusicBrainz resolves exact artist MBIDs, fetches curated genres, and caches results');
  
  const found = await client.search('Schism');
  assert.deepStrictEqual(found.songs[0], { title: 'Schism', artist: 'Tool', source: 'musicbrainz' });
  assert.strictEqual(found.albums[0].title, 'Lateralus');
  assert.ok(found.artists.some((x) => x.name === 'Tool'));
  console.log('  ok  MusicBrainz search returns artist, recording and release-group matches');
  const foundByBoth = await client.search('Schism', 'Tool');
  assert.deepStrictEqual(foundByBoth.songs[0], { title: 'Schism', artist: 'Tool', source: 'musicbrainz' });
  const combinedQuery = new URL(requestedUrl).searchParams.get('query');
  assert.ok(combinedQuery.includes('recording:"Schism" AND artist:"Tool"'), combinedQuery);
  assert.deepStrictEqual(foundByBoth.artists, [], 'combined song searches do not return artist-only matches');
  console.log('  ok  combined jukebox search requires both recording title and artist');

  const withTracks = createClient({
    intervalMs: 0,
    fetchImpl: async (url) => {
      const path = new URL(url).pathname;
      if (path.endsWith('/release-group/12345678-1234-1234-1234-123456789abc')) {
        return { ok: true, json: async () => ({ releases: [{ id: '00000000-0000-0000-0000-000000000001' }] }) };
      }
      if (path.endsWith('/release/00000000-0000-0000-0000-000000000001')) {
        return {
          ok: true,
          json: async () => ({
            'artist-credit': [{ name: 'Tool' }],
            media: [{ tracks: [
              { title: 'Track One', recording: { 'artist-credit': [{ name: 'Tool' }] } },
              { title: 'Track Two' },
              { title: 'Track One', recording: { 'artist-credit': [{ name: 'Tool' }] } },
              { title: 'Track Three' },
              { title: 'Track Four' },
              { title: 'Track Five' },
              { title: 'Track Six' },
            ] }],
          }),
        };
      }
      throw new Error('unexpected MusicBrainz path: ' + path);
    },
  });
  const tracks = await withTracks.albumTracks('12345678-1234-1234-1234-123456789abc');
  assert.strictEqual(tracks.length, 5);
  assert.strictEqual(tracks[1].artist, 'Tool', 'album artist is used when track artist credit is missing');
  assert.deepStrictEqual(await withTracks.albumTracks('bad-id'), []);
  console.log('  ok  album tracklists deduplicate, resolve credits, and honor the five-song pick limit');

  const room = new Room('ABCDE', 'key');
  const guest = room.addGuest('Guest', [], { artists: ['Tool', 'Bach'] });
  guest.artistGenres = {
    tool: [{ genre: 'metal', count: 46 }, { genre: 'rock', count: 20 }],
    bach: [{ genre: 'classical', count: 30 }],
  };
  const inferred = room.inferredGenres(guest);
  assert.ok(inferred.includes('metal'), inferred.join(', '));
  assert.ok(inferred.includes('classical'), inferred.join(', '));
  console.log('  ok  genres from multiple named artists are both retained in the inference');

  // A single existing track must not suppress discovery of a named artist's wider catalogue.
  const toolGuest = room.addGuest('Tool Guest', [], { artists: ['Tool'], immediate: true });
  toolGuest.artistGenres = { tool: [{ genre: 'metal', count: 41 }] };
  room.extra.push({ id: 'existing-tool', title: 'One Tool Song', artist: 'Tool', genres: ['metal'] });
  room.rebuildCatalog();
  assert.ok(room.wantArtists().some((x) => x.name === 'Tool'), 'one existing Tool track should still trigger artist discovery');
  for (let i = 0; i < 7; i++) room.extra.push({ id: 'more-tool-' + i, title: 'Tool Song ' + i, artist: 'Tool', genres: ['metal'] });
  room.rebuildCatalog();
  assert.ok(!room.wantArtists().some((x) => x.name === 'Tool'), 'eight existing tracks are enough to satisfy the initial artist seed');

  const nadaGuest = room.addGuest('Nada Guest', [], { artists: ['Nada Surf'] });
  nadaGuest.artistGenres = { 'nada surf': nada };
  const nadaInference = room.inferredGenres(nadaGuest);
  assert.ok(nadaInference.includes('alternative') && nadaInference.includes('indie'), nadaInference.join(', '));

  const rockGuest = room.addGuest('Rock Guest', [], { artists: ['Nada Surf', 'Tool'] });
  rockGuest.artistGenres = { 'tool': tags, 'nada surf': nada };
  const rockInference = room.inferredGenres(rockGuest);
  assert.ok(rockInference.includes('metal'), rockInference.join(', '));
  assert.ok(['alternative', 'indie', 'rock'].some((g) => rockInference.includes(g)), rockInference.join(', '));
  assert.ok(!rockInference.includes('jazz'), 'Nada Surf and Tool genres must not inherit unrelated search tags');
  console.log('  ok  Nada Surf infers alternative/indie and combined Nada Surf + Tool infer metal without jazz');

  const misses = createClient({
    intervalMs: 0,
    fetchImpl: async () => ({ ok: true, json: async () => ({ artists: [{ name: 'Tool DJ', score: 100, tags: [{ name: 'classical', count: 10 }] }] }) }),
  });
  assert.deepStrictEqual(await misses.lookupArtist('Tool'), [], 'non-exact names are not attributed to the requested artist');
  console.log('  ok  ambiguous search results are ignored unless the artist name matches exactly');

  {
    // Several artists are called exactly "Tool" and all score 100; MusicBrainz may list an obscure one first.
    const band = '66fc5bf8-daa4-4241-b378-9bc9077939d2', other = '55555555-5555-5555-5555-555555555555';
    const asked = [];
    const sameName = createClient({
      intervalMs: 0,
      fetchImpl: async (url) => {
        asked.push(String(url));
        const path = new URL(String(url)).pathname;
        if (path.endsWith('/artist/')) return { ok: true, json: async () => ({ artists: [
          { id: other, name: 'Tool', score: 100, tags: [{ name: 'classical', count: 1 }] },
          { id: band, name: 'Tool', score: 100, disambiguation: 'American rock band', tags: [{ name: 'progressive metal', count: 30 }, { name: 'alternative metal', count: 20 }] },
        ] }) };
        if (path.endsWith('/artist/' + band)) return { ok: true, json: async () => ({ genres: [{ name: 'progressive metal', count: 30 }, { name: 'alternative rock', count: 9 }] }) };
        return { ok: true, json: async () => ({ genres: [{ name: 'classical', count: 2 }] }) };
      },
    });
    const genres = (await sameName.lookupArtist('Tool')).map((g) => g.genre);
    assert.ok(asked.some((u) => u.includes(band)), 'the most-tagged artist of that name is looked up');
    assert.ok(genres.includes('metal') && !genres.includes('classical'), genres.join(', '));
    console.log('  ok  among artists with the same name, the one listeners tagged most wins (Tool is metal, not classical)');
  }

  let attempts = 0;
  const retries = createClient({
    intervalMs: 0,
    fetchImpl: async () => {
      attempts++;
      return attempts === 1
        ? { ok: false, status: 503, body: { cancel: async () => {} } }
        : { ok: true, json: async () => ({ artists: [] }) };
    },
  });
  assert.deepStrictEqual(await retries.lookupArtist('Unavailable'), []);
  assert.strictEqual(attempts, 2, 'a transient service overload is retried once');
  console.log('  ok  transient MusicBrainz overloads retry once, then return a normal no-match');

  const tick = () => new Promise((resolve) => setImmediate(resolve));
  // A fake MusicBrainz that holds each request until the test lets it go, and records what was asked in order.
  function heldClient(opts = {}) {
    const asked = [], held = [];
    const client = createClient({
      intervalMs: 0, ...opts,
      fetchImpl: (url, init) => new Promise((resolve, reject) => {
        asked.push(String(url));
        if (init.signal) init.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
        held.push(() => resolve({ ok: true, json: async () => ({ artists: [], recordings: [], 'release-groups': [] }) }));
      }),
    });
    const releaseOne = async () => { while (!held.length) await tick(); /** @type {() => void} */ (held.shift())(); await tick(); };
    return { client, asked, releaseOne };
  }

  {
    const { client, releaseOne } = heldClient({ maxQueuedRequests: 1 });
    const first = client.lookupArtist('First');   // running
    await tick();
    const second = client.lookupArtist('Second'); // waiting: fills the background lane
    await tick();
    await assert.rejects(client.lookupArtist('Third'), /request queue is full/);
    await releaseOne(); await first;
    await releaseOne(); await second;
    console.log('  ok  MusicBrainz rejects excess queued work instead of allowing an unbounded backlog');
  }

  {
    const { client, asked, releaseOne } = heldClient();
    const background = ['A', 'B', 'C'].map((name) => client.lookupArtist(name));
    await tick();
    const found = client.search('Radiohead', 'Thom'); // one recording request, queued behind A's running request
    await tick();
    await releaseOne(); // A's search finishes; the guest's search must go next, ahead of B and C
    assert.ok(asked[1].includes('/recording/'), 'a guest search jumps ahead of waiting background lookups: ' + asked[1]);
    for (let i = 0; i < 3; i++) await releaseOne(); // the search, then B and C
    await found; await Promise.all(background);
    console.log('  ok  guest searches are served before background genre lookups');
  }

  {
    const { client, asked, releaseOne } = heldClient();
    const blocker = client.lookupArtist('Blocker');
    await tick();
    const gone = new AbortController();
    const stale = client.search('Radioh', '', { signal: gone.signal });
    await tick();
    gone.abort(); // the guest kept typing
    await assert.rejects(stale, /cancelled/);
    const live = client.search('Radiohead', '');
    await tick();
    await releaseOne(); // blocker
    for (let i = 0; i < 3; i++) await releaseOne();
    await live;
    await blocker;
    assert.ok(!asked.some((u) => u.includes('Radioh%22') || u.includes('Radioh"')), 'the abandoned search never reached MusicBrainz');
    console.log('  ok  a search abandoned by the guest is dropped before it spends a MusicBrainz request');
  }

  {
    const { client, releaseOne } = heldClient();
    const a = new AbortController();
    const blocker = client.lookupArtist('Blocker');
    await tick();
    const one = client.search('Same song', '', { signal: a.signal });
    const two = client.search('Same song', ''); // a second guest typing the same thing shares the work
    await tick();
    a.abort();
    await assert.rejects(one, /cancelled/);
    await releaseOne();
    for (let i = 0; i < 3; i++) await releaseOne();
    assert.deepStrictEqual(await two, { artists: [], songs: [], albums: [] }, 'one guest leaving does not cancel a search another guest still waits for');
    await blocker;
    console.log('  ok  a shared search survives while anyone is still waiting for it');
  }

  {
    let clock = 0;
    const { client, releaseOne } = heldClient({ now: () => clock, maxWaitMs: 8000 });
    const blocker = client.lookupArtist('Blocker');
    await tick();
    const late = client.search('Too slow', 'Nobody');
    await tick();
    const failsFast = assert.rejects(late, /waited too long/);
    clock = 9000; // MusicBrainz was slow; the guest has waited too long
    await releaseOne();
    await failsFast;
    await blocker;
    console.log('  ok  a search that waited too long fails fast instead of answering after the guest gave up');
  }
})().catch((e) => { console.error(e); process.exitCode = 1; });
