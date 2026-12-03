'use strict';
const { port } = require('./helpers/ports');
// The request form end to end, against the real server and a fake Deezer: one search box, a top artist, "See songs" for an artist
// and for an album (whose ids the browser sends encoded, "dz%3A7"), and choosing a song sends the request.
const http = require('http'), os = require('os'), path = require('path'), fs = require('fs');
const assert = require('assert');
const { spawn } = require('child_process');
const { chromium } = require('playwright');
const APP_PORT = port(4941), DZ_PORT = port(4942), APP = 'http://127.0.0.1:' + APP_PORT;
let passed = 0; const ok = (s) => { passed++; console.log('  ok  ' + s); };
const until = async (fn, ms = 10000, what = 'x') => { const t0 = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error('timeout: ' + what); await new Promise((r) => setTimeout(r, 100)); } };

const COVER = 'https://e-cdns-images.dzcdn.net/images/cover/aaa/250x250-000000-80-0-0.jpg';
const track = (id, title, albumId, album) => ({ id, title, duration: 280, artist: { id: 7, name: 'Days Of The New' }, album: { id: albumId, title: album, cover_medium: COVER } });
const asked = [];
const dz = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x'); asked.push(u.pathname);
  const send = (body) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
  if (u.pathname === '/search/artist') return send({ data: [{ id: 7, name: 'Days Of The New', nb_fan: 50000 }] });
  if (u.pathname === '/search') return send({ data: [track(1, 'Touch, Peel And Stand', 100, 'Days Of The New'), track(2, 'Shelf In The Room', 100, 'Days Of The New'), track(3, 'Enemy', 200, 'Days Of The New II')] });
  if (u.pathname === '/artist/7/top') return send({ data: [track(3, 'Enemy', 200, 'Days Of The New II'), track(4, 'The Down Town', 100, 'Days Of The New'), track(5, 'Weapon And The Wound', 200, 'Days Of The New II')] });
  if (u.pathname === '/album/200') return send({ id: 200, title: 'Days Of The New II', cover_medium: COVER, tracks: { data: [track(3, 'Enemy', 200, 'x'), track(5, 'Weapon And The Wound', 200, 'x'), track(6, 'Flight Response', 200, 'x')].map((t) => ({ ...t, album: undefined })) } });
  res.writeHead(404); res.end();
});

(async () => {
  await new Promise((r) => dz.listen(DZ_PORT, '127.0.0.1', r));
  const env = Object.assign({}, process.env, { PORT: APP_PORT, SETTLE_DEFAULT_S: '0', DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'rb-browse-')), DEEZER_API_BASE: 'http://127.0.0.1:' + DZ_PORT });
  delete env.DATABASE_URL; delete env.MUSICBRAINZ_SEARCH_DISABLED;
  const srv = spawn('node', ['server.js'], { cwd: __dirname + '/..', env, stdio: ['ignore', 'ignore', 'inherit'] });
  await until(() => new Promise((r) => http.get(APP, () => r(true)).on('error', () => r(false))), 8000, 'server up');
  const browser = await chromium.launch(); const errors = [];
  try {
    const ctx = await browser.newContext({ viewport: { width: 1200, height: 1000 } });
    const host = await ctx.newPage(); host.on('pageerror', (e) => errors.push(e.message));
    await host.route(/^https:\/\//, (r) => r.abort());
    await host.goto(APP); await host.click('#start-room'); await host.waitForURL(/\/host\/[A-Z0-9]{5}$/);
    const F = '#host-request-form';

    // ---- one box ----
    assert.ok(await host.isVisible('#host-request-title'));
    assert.strictEqual(await host.isVisible('#host-request-artist'), false, 'no artist field until it is asked for');
    assert.ok(/Search/.test(await host.textContent(F + ' label[for="host-request-title"]')));
    await host.fill('#host-request-title', 'days of the new');
    await host.waitForSelector(F + ' .sr-row.sr-top');
    assert.ok(/Days Of The New/.test(await host.textContent(F + ' .sr-row.sr-top')), 'an artist named exactly what was typed is the top result');
    ok('the request form is one search box, and an artist named exactly what was typed comes first');

    // ---- See songs: an artist ----
    await host.locator(F + ' .sr-row.sr-top').getByRole('button', { name: 'See songs' }).click();
    await host.waitForSelector(F + ' .sr-browse-head');
    await until(async () => (await host.locator(F + ' .song-suggestion').count()) === 3, 6000, "the artist's songs");
    assert.deepStrictEqual(await host.$$eval(F + ' .song-suggestion .sr-title', (e) => e.map((x) => x.textContent)), ['Enemy', 'The Down Town', 'Weapon And The Wound']);
    assert.ok(!/Could not load/.test(await host.textContent(F)));
    assert.ok(asked.includes('/artist/7/top'), 'the server asked Deezer for the artist (the id arrived decoded)');
    ok("See songs on an artist opens their top songs (the id survives the browser's encoding)");

    // ---- Back, then See songs: an album ----
    await host.click(F + ' .sr-browse-head button:has-text("Back")');
    await host.waitForSelector(F + ' .sr-row.sr-top');
    const album = host.locator(F + ' .sr-row', { hasText: 'Days Of The New II' }).filter({ has: host.getByRole('button', { name: 'See songs' }) });
    await album.first().getByRole('button', { name: 'See songs' }).click();
    await until(async () => (await host.locator(F + ' .song-suggestion').count()) === 3, 6000, "the album's tracks");
    assert.ok((await host.$$eval(F + ' .song-suggestion .sr-title', (e) => e.map((x) => x.textContent))).includes('Flight Response'));
    ok('See songs on an album opens its tracks, and Back returns to the results');

    // ---- choosing a song sends the request ----
    await host.locator(F + ' .song-suggestion', { hasText: 'Flight Response' }).click();
    await host.waitForFunction(() => document.querySelector('#host-request-hint').textContent === 'Added to the jukebox.');
    assert.strictEqual(await host.inputValue('#host-request-title'), '');
    assert.strictEqual(await host.isVisible('#host-request-artist'), false, 'back to one box after sending');
    ok('choosing a song from the open list sends the request, and the form goes back to one box');

    assert.deepStrictEqual(errors, [], 'no browser errors: ' + errors.join(' | ')); ok('no browser errors');
    console.log('\n' + passed + ' checks passed');
  } catch (e) {
    console.error('\nFAILED:', e.stack || e.message); process.exitCode = 1;
  } finally { await browser.close(); srv.kill(); dz.close(); }
})();
