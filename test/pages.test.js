'use strict';
// Deeper pages of a genre's search: a room running low on a genre asks for more, and pages one room found are shared with every
// other room on the same music service (lib/sharedpool.js, Room.wantMore/addPage, server.js feedPages).
const http = require('http');
const assert = require('assert');
const { createSharedPool, cleanPage, pageTags } = require('../lib/sharedpool');
const { createStore } = require('../lib/store');
const { Room } = require('../lib/room');

let passed = 0;
const ok = (n) => { passed++; console.log('  ok  ' + n); };
const spId = (n) => 'spotify:track:' + String(n).padStart(22, '0');
const songs = (from, n, artist = 'Composer') => Array.from({ length: n }, (_, i) => ({ title: 'Theme ' + (from + i), artist: artist + ' ' + ((from + i) % 9), id: spId(from + i), genres: ['soundtrack'] }));

(async () => {
  // ----- what may be shared -----
  const tags = pageTags('soundtrack');
  assert.deepStrictEqual(tags, ['soundtrack']);
  const cleaned = cleanPage('spotify', 'soundtrack', [
    { title: 'Time', artist: 'Hans Zimmer', id: spId(1), genres: ['metal'], artwork: 'https://i.scdn.co/image/abc123' },
    { title: 'Spam', artist: 'X', id: 'https://evil.example/track' },
    { title: 'Tracker', artist: 'Y', id: spId(2), artwork: 'https://evil.example/pixel.gif' },
    { title: 'Time', artist: 'Hans Zimmer', id: spId(1) },
    { title: '', artist: 'Nobody', id: spId(3) },
  ]);
  assert.deepStrictEqual(cleaned, [
    { title: 'Time', artist: 'Hans Zimmer', id: spId(1), genres: ['soundtrack'], artwork: 'https://i.scdn.co/image/abc123' },
    { title: 'Tracker', artist: 'Y', id: spId(2), genres: ['soundtrack'] },
  ]);
  ok('shared songs keep only the service\'s own ids and covers, and their genres come from the search, not the client');
  assert.strictEqual(cleanPage('spotify', 'soundtrack', [{ title: 'a', artist: 'b', id: 'nope' }]), null, 'a page of only bad songs is not taken as "ran out"');
  assert.deepStrictEqual(cleanPage('spotify', 'soundtrack', []), [], 'an empty page is: the search had nothing more');
  assert.strictEqual(cleanPage('deezer', 'soundtrack', songs(0, 3)), null);
  assert.strictEqual(cleanPage('spotify', 'polka', songs(0, 3)), null);
  assert.ok(cleanPage('youtube', 'jazz', [{ title: 'So What', artist: 'Miles Davis', id: 'zqNTltOGh5c', artwork: 'https://i.ytimg.com/vi/zqNTltOGh5c/hqdefault.jpg' }])[0].artwork);
  ok('pages from unknown services or genres are not shared; YouTube video ids are');

  // ----- the shared pool -----
  const store = createStore();
  let reads = 0; const getPage = store.getGenrePage; store.getGenrePage = (...a) => { reads++; return getPage.apply(store, a); };
  const pool = createSharedPool({ store, pagesPerHour: 3 });
  assert.strictEqual(await pool.get('spotify', 'soundtrack', 1), undefined);
  assert.strictEqual(await pool.get('spotify', 'soundtrack', 1), undefined);
  assert.strictEqual(reads, 1, 'a page nobody has is remembered briefly instead of asked of the database again');
  assert.strictEqual((await pool.put('spotify', 'soundtrack', 1, songs(100, 30), 'room-a')).length, 30);
  assert.strictEqual((await pool.get('spotify', 'soundtrack', 1)).length, 30, 'a new page is seen at once, despite the earlier miss');
  await pool.put('spotify', 'soundtrack', 1, songs(900, 30, 'Spammer'), 'room-b');
  assert.ok((await pool.get('spotify', 'soundtrack', 1)).every((t) => !/Spammer/.test(t.artist)), 'a later room cannot replace a shared page');
  const [a, b] = await Promise.all([pool.get('spotify', 'soundtrack', 2), pool.get('spotify', 'soundtrack', 2)]);
  assert.strictEqual(a, b);
  assert.notStrictEqual(await pool.put('spotify', 'soundtrack', 3, songs(200, 5), 'room-a'), null);
  assert.notStrictEqual(await pool.put('spotify', 'soundtrack', 4, songs(300, 5), 'room-a'), null);
  assert.strictEqual(await pool.put('spotify', 'soundtrack', 5, songs(400, 5), 'room-a'), null, 'one room may only add so many pages an hour');
  assert.strictEqual(await pool.get('spotify', 'soundtrack', 5), undefined);
  assert.strictEqual(await pool.get('subsonic', 'soundtrack', 1), undefined);
  const broken = createSharedPool({ store: { getGenrePage: async () => { throw new Error('asleep'); }, putGenrePage: async () => { throw new Error('asleep'); } } });
  assert.strictEqual(await broken.get('spotify', 'jazz', 1), undefined);
  assert.strictEqual((await broken.put('spotify', 'jazz', 1, songs(0, 2), 'r')).length, 2, 'a database that is down never stops the room using its own page');
  ok('shared pool: first answer stands, one read per page, throttled per room, survives a database outage');

  // ----- a room asks for more of a genre that runs low -----
  const room = new Room('PAGES', 'h'.repeat(32));
  room.setHouse({ enabled: true, genres: ['soundtrack'] });
  assert.deepStrictEqual(room.wantMore(), [], 'nothing deeper before the room\'s own first search');
  room.addExtras('soundtrack', songs(0, 40), { pool: true, source: 'spotify' });
  assert.strictEqual(room.poolSource, 'spotify');
  assert.deepStrictEqual(room.wantMore(), [], 'plenty of unplayed songs: no more needed');
  for (let i = 0; i < 20; i++) room.advance();
  assert.deepStrictEqual(room.wantMore(), [{ genre: 'soundtrack', page: 1 }], 'once fewer than 25 are unplayed, page 1 is wanted');
  assert.deepStrictEqual(room.hostView().wantMore, [], 'the host\'s browser is not asked until the server finds no shared copy');
  room.pageAsk.add('soundtrack:1');
  assert.deepStrictEqual(room.hostView().wantMore, [{ genre: 'soundtrack', page: 1 }]);
  assert.strictEqual(room.addPage('soundtrack', 2, songs(500, 30), { source: 'spotify' }), -1, 'a page not asked for changes nothing');
  assert.strictEqual(room.addPage('soundtrack', 1, songs(500, 30), { source: 'youtube' }), -1, 'nor a page from another service');
  assert.strictEqual(room.addPage('soundtrack', 1, songs(500, 30), { source: 'spotify' }), 30);
  assert.strictEqual(room.addPage('soundtrack', 1, songs(600, 30), { source: 'spotify' }), -1, 'nor the same page twice');
  assert.strictEqual(room.pages.soundtrack, 2);
  assert.deepStrictEqual(room.wantMore(), []);
  ok('a room running low asks for the next page of that genre, and takes each page once');
  for (let i = 0; i < 40; i++) room.advance();
  assert.deepStrictEqual(room.wantMore(), [{ genre: 'soundtrack', page: 2 }]);
  assert.strictEqual(room.addPage('soundtrack', 2, [], { source: 'spotify' }), 0);
  assert.deepStrictEqual(room.wantMore(), [], 'a page with nothing on it ends that genre\'s search');
  const copy = new Room('PAGES', 'h'.repeat(32)); copy.restoreSnapshot(JSON.parse(JSON.stringify(room.snapshot())));
  assert.deepStrictEqual([copy.pages, [...copy.pagesDone], copy.poolSource], [{ soundtrack: 3 }, ['soundtrack'], 'spotify']);
  ok('a genre whose search has run out is not asked again, and pages survive a restart');
  room.clearExtras();
  assert.deepStrictEqual([room.pages, room.pagesDone.size, room.poolSource], [{}, 0, '']);
  ok('switching back to the built-in songs forgets the pages');

  // ----- the house-only focus room from the bug report: fewer repeats once pages flow -----
  const focusRoom = (withPages) => {
    const r = new Room('FOCUS', 'h'.repeat(32));
    r.setHouse({ enabled: true, genres: ['soundtrack'] });
    r.addExtras('soundtrack', songs(0, 30), { pool: true, source: 'spotify' });
    let next = 1000, repeats = 0; const heard = new Set();
    for (let i = 0; i < 300; i++) {
      if (withPages) for (const w of r.wantMore()) r.addPage(w.genre, w.page, songs(next + w.page * 30, 30), { source: 'spotify' });
      r.advance();
      const id = r.nowItem && r.nowItem.track.id;
      if (heard.has(id)) repeats++; heard.add(id);
    }
    return repeats;
  };
  const before = focusRoom(false), after = focusRoom(true);
  assert.ok(before > 100 && after === 0, 'repeats in 300 songs without pages ' + before + ', with pages ' + after);
  ok('a long-running room keeps finding new songs instead of repeating (' + before + ' repeats in 300 songs before, ' + after + ' now)');

  // ----- through the server: the second room gets the first room's page without searching -----
  const { server, rooms } = require('../server.js');
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + server.address().port;
  const req = (method, path, body, headers = {}) => new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const r = http.request(base + path, { method, headers: Object.assign(data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {}, headers) }, (res) => {
      const c = []; res.on('data', (d) => c.push(d)); res.on('end', () => { let j = null; try { j = JSON.parse(Buffer.concat(c).toString()); } catch (e) { /* */ } resolve({ status: res.statusCode, json: j }); });
    });
    r.on('error', reject); if (data) r.write(data); r.end();
  });
  const until = async (fn, what) => { const t0 = Date.now(); while (!fn()) { if (Date.now() - t0 > 4000) throw new Error('timeout: ' + what); await new Promise((r) => setTimeout(r, 30)); } };
  const open = async () => {
    const { code, hostKey } = (await req('POST', '/api/rooms')).json, H = { 'x-host-key': hostKey };
    await req('POST', `/api/rooms/${code}/host/house`, { enabled: true, genres: ['soundtrack'] }, H);
    return { code, H, room: rooms.get(code) };
  };
  const A = await open();
  await req('POST', `/api/rooms/${A.code}/host/extras`, { genre: 'soundtrack', pool: true, source: 'spotify', tracks: songs(0, 10) }, A.H);
  await until(() => A.room.hostView().wantMore.length, 'room A asks its host for page 1');
  assert.deepStrictEqual(A.room.hostView().wantMore, [{ genre: 'soundtrack', page: 1 }]);
  ok('with no shared copy, the host\'s browser is asked for the page (wantMore)');
  await req('POST', `/api/rooms/${A.code}/host/extras`, { genre: 'soundtrack', page: 7, pool: true, source: 'spotify', tracks: songs(700, 30) }, A.H);
  assert.ok(!A.room.extra.some((t) => t.title === 'Theme 700'), 'a page the room did not ask for is ignored');
  await req('POST', `/api/rooms/${A.code}/host/extras`, { genre: 'soundtrack', page: 1, pool: true, source: 'spotify', tracks: [...songs(100, 30), { title: 'Bad', artist: 'Bad', id: 'bad' }] }, A.H);
  assert.strictEqual(A.room.pages.soundtrack, 2);
  assert.ok(A.room.extra.some((t) => t.title === 'Theme 100') && !A.room.extra.some((t) => t.title === 'Bad'));
  ok('the host\'s page is added to its room, cleaned as it is shared');
  const B = await open();
  await req('POST', `/api/rooms/${B.code}/host/extras`, { genre: 'soundtrack', pool: true, source: 'spotify', tracks: songs(50, 10) }, B.H);
  await until(() => B.room.pages.soundtrack === 2, 'room B is fed page 1');
  assert.ok(B.room.extra.some((t) => t.title === 'Theme 100'), 'room B has room A\'s page');
  assert.ok(!B.room.pageAsk.has('soundtrack:1') && !B.room.hostView().wantMore.some((w) => w.page === 1), 'room B\'s host never searched page 1');
  ok('another room on the same service gets the page from the server, with no search of its own');
  const C = await open();
  await req('POST', `/api/rooms/${C.code}/host/extras`, { genre: 'soundtrack', pool: true, source: 'youtube', tracks: songs(50, 10).map((t, i) => ({ ...t, id: 'abcdefghij' + String.fromCharCode(97 + i) })) }, C.H);
  await until(() => C.room.hostView().wantMore.length, 'room C asks its own host');
  assert.ok(!C.room.extra.some((t) => t.title === 'Theme 100'), 'a room on YouTube does not get Spotify\'s page');
  ok('pages are shared only between rooms on the same service');

  console.log('\n' + passed + ' checks passed');
  process.exit(0);
})().catch((e) => { console.error('\nFAILED:', e.stack || e.message); process.exit(1); });
