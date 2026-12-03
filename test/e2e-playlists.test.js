'use strict';
const { port } = require('./helpers/ports');
// House playlists in the browser: a host builds a playlist with search and previews, the room plays only it, a guest's genres
// decide the order, and it survives a reload. Search answers are simulated, so nothing reaches Deezer.
const http = require('http'), os = require('os'), path = require('path'), fs = require('fs');
const assert = require('assert');
const { spawn } = require('child_process');
const { chromium } = require('playwright');
const PORT = port(4917), APP = 'http://127.0.0.1:' + PORT;
let passed = 0; const ok = (s) => { passed++; console.log('  ok  ' + s); };
const until = async (fn, ms = 10000, what = 'x') => { const t0 = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error('timeout: ' + what); await new Promise((r) => setTimeout(r, 100)); } };

const song = (title, artist, extra) => Object.assign({ title, artist, source: 'deezer', duration: 200, preview: 'https://cdnt-preview.dzcdn.net/api/1/1/x/' + encodeURIComponent(title) + '.mp3' }, extra || {});
const JAZZ = ['Blue Lantern', 'Night Ferry', 'Slow Orbit'].map((t, i) => song(t, 'Ora Quintet', { genres: ['jazz'], id: 'dz:' + (10 + i) }));
const METAL = ['Iron Tide', 'Black Anvil', 'Ash Crown'].map((t, i) => song(t, 'Grimhold', { genres: ['metal'], id: 'dz:' + (20 + i) }));
const ALBUM = [song('Harbour Lights', 'Ora Quintet', { genres: ['jazz'] }), song('Low Tide Waltz', 'Ora Quintet', { genres: ['jazz'] })];

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-playlists-'));
  const env = Object.assign({}, process.env, { PORT, SETTLE_DEFAULT_S: '0', DATA_DIR: tmp, MUSICBRAINZ_SEARCH_DISABLED: '1' }); delete env.DATABASE_URL;
  const srv = spawn('node', ['server.js'], { cwd: __dirname + '/..', env, stdio: ['ignore', 'ignore', 'inherit'] });
  await until(() => new Promise((r) => http.get(APP, () => r(true)).on('error', () => r(false))), 8000, 'server up');
  const browser = await chromium.launch(); const errors = [];
  try {
    const ctx = await browser.newContext({ viewport: { width: 1300, height: 1100 } });
    const host = await ctx.newPage(); host.on('pageerror', (e) => errors.push(e.message));
    await host.route(/^https:\/\//, (r) => r.abort());
    // Simulated search: "ora" finds the jazz songs and an album, "grim" the metal songs.
    await host.route((u) => /\/api\/rooms\/[A-Z0-9]+\/search$/.test(u.pathname), (r) => {
      const q = new URL(r.request().url()).searchParams.get('q') || '';
      const body = /ora/i.test(q) ? { top: { kind: 'song', ...JAZZ[0] }, songs: JAZZ, artists: [], albums: [{ id: 'dz:900', title: 'Harbour', artist: 'Ora Quintet', source: 'deezer' }] }
        : /grim/i.test(q) ? { top: { kind: 'song', ...METAL[0] }, songs: METAL, artists: [], albums: [] } : { top: null, songs: [], artists: [], albums: [] };
      r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    });
    await host.route((u) => /\/search\/album\/dz(:|%3A)900$/.test(u.pathname), (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ songs: ALBUM }) }));
    await host.goto(APP); await host.click('#start-room'); await host.waitForURL(/\/host\/[A-Z0-9]{5}$/);
    const code = host.url().split('/').pop();
    await host.waitForSelector('#tabbtn-music');
    await host.click('#tabbtn-music');
    await host.check('#house-use-playlist');
    await until(async () => /Add songs to a playlist below/.test(await host.textContent('#house-now')), 6000, 'the sentence asks for songs');
    assert.ok(/No songs yet/.test(await host.textContent('#playlists .pl-summary')));
    assert.ok(/This room keeps one playlist/.test(await host.textContent('#playlists .pl-where')), 'without accounts, the room keeps one playlist');
    assert.strictEqual(await host.isVisible('#pl-new'), false, 'no "New playlist" without an account');
    ok('the Playlists card starts empty and says where the playlist is kept');

    // ---- search and add ----
    await host.fill('#pl-q', 'ora');
    await host.waitForSelector('#pl-results .sr-row');
    assert.strictEqual(await host.locator('#pl-results button:has-text("Preview")').count(), 3, 'each song with a clip can be previewed');
    await host.locator('#pl-results .sr-row', { hasText: 'Blue Lantern' }).getByRole('button', { name: 'Add' }).click();
    await host.locator('#pl-results .sr-row', { hasText: 'Night Ferry' }).getByRole('button', { name: 'Add' }).click();
    assert.ok(await host.locator('#pl-results .sr-row', { hasText: 'Blue Lantern' }).getByRole('button', { name: 'Added' }).isDisabled());
    await host.locator('#pl-results .sr-row', { hasText: 'Harbour' }).getByRole('button', { name: 'See songs' }).click();
    await host.click('#pl-results .pl-add-all');
    await until(async () => (await host.locator('#pl-songs li').count()) === 4, 5000, 'album added');
    await host.fill('#pl-q', 'grim');
    await host.waitForSelector('#pl-results .sr-row:has-text("Iron Tide")');
    for (const t of ['Iron Tide', 'Black Anvil', 'Ash Crown']) await host.locator('#pl-results .sr-row', { hasText: t }).getByRole('button', { name: 'Add' }).click();
    assert.strictEqual(await host.locator('#pl-songs li').count(), 7);
    assert.ok(/7 songs · 23 min/.test(await host.textContent('#playlists .pl-summary')), await host.textContent('#playlists .pl-summary'));
    ok('songs are added from search, one at a time or a whole album, and the list shows its size and length');

    // ---- reorder and remove ----
    await host.getByRole('button', { name: 'Move Iron Tide up' }).click();
    const order = await host.$$eval('#pl-songs li .sr-title', (els) => els.map((e) => e.textContent));
    assert.strictEqual(order.indexOf('Iron Tide'), 3);
    await host.getByRole('button', { name: 'Remove Ash Crown' }).click();
    assert.strictEqual(await host.locator('#pl-songs li').count(), 6);
    ok('songs can be moved and removed');
    assert.ok(/Removed Ash Crown/.test(await host.textContent('.pl-undo')));
    await host.click('#pl-undo');
    assert.strictEqual(await host.locator('#pl-songs li').count(), 7);
    assert.strictEqual((await host.$$eval('#pl-songs li .sr-title', (els) => els.map((e) => e.textContent)))[6], 'Ash Crown', 'back where it was');
    assert.ok(await host.isHidden('.pl-undo'));
    await host.getByRole('button', { name: 'Remove Ash Crown' }).click();
    ok('a removed song can be brought back with Undo');
    const titlesNow = async () => host.$$eval('#pl-songs li .sr-title', (els) => els.map((e) => e.textContent));
    const before = await titlesNow();
    await host.dragAndDrop('#pl-songs li:nth-child(1) .pl-num', '#pl-songs li:nth-child(3) .sr-text', { targetPosition: { x: 5, y: 30 } });
    await until(async () => (await titlesNow())[0] !== before[0], 3000, 'dragged');
    const after = await titlesNow();
    assert.deepStrictEqual(after, [before[1], before[2], before[0]].concat(before.slice(3)), after.join(' | '));
    await host.dragAndDrop('#pl-songs li:nth-child(3) .pl-num', '#pl-songs li:nth-child(1) .sr-text', { targetPosition: { x: 5, y: 2 } });
    await until(async () => JSON.stringify(await titlesNow()) === JSON.stringify(before), 3000, 'dragged back');
    ok('songs can be dragged into a new place');
    assert.ok(await host.isHidden('#pl-filter'), 'a short playlist has no find box');

    // ---- previews: one at a time, on this device ----
    await host.evaluate(() => { window.__previews = []; HTMLMediaElement.prototype.play = function () { window.__previews.push(this.src); return Promise.resolve(); }; HTMLMediaElement.prototype.pause = function () {}; });
    const firstPreview = host.locator('#pl-songs li', { hasText: 'Blue Lantern' }).locator('button[aria-pressed]');
    await firstPreview.click();
    await until(async () => (await firstPreview.getAttribute('aria-pressed')) === 'true', 3000, 'preview on');
    await host.locator('#pl-songs li', { hasText: 'Night Ferry' }).getByRole('button', { name: 'Preview' }).click();
    assert.strictEqual(await host.locator('#playlists button[aria-pressed="true"]').count(), 1, 'starting a preview stops the last');
    assert.strictEqual(await firstPreview.getAttribute('aria-pressed'), 'false');
    assert.deepStrictEqual((await host.evaluate(() => window.__previews)).map((u) => decodeURIComponent(u.split('/').pop())), ['Blue Lantern.mp3', 'Night Ferry.mp3']);
    ok('a 30-second preview plays on the host\'s device, one at a time');

    // ---- play it: only this playlist ----
    await host.fill('#pl-name', 'Friday patio');
    await until(async () => /Saved/.test(await host.textContent('#pl-status')), 8000, 'the playlist saves itself');
    await until(async () => /plays only “Friday patio” \(6 songs\)\. Nobody is here yet/.test(await host.textContent('#house-now')), 8000, 'the sentence').catch(async (e) => { console.log('NOW:', await host.textContent('#house-now'), '| WHY:', await host.textContent('#now-why')); throw e; });
    assert.strictEqual(await host.locator('#house-save, #pl-save').count(), 0, 'nothing to press: changes save themselves');
    await until(async () => (await host.textContent('#now-title')).trim() !== 'Nothing yet', 10000, 'music starts');
    const titles = ['Blue Lantern', 'Night Ferry', 'Harbour Lights', 'Low Tide Waltz', 'Iron Tide', 'Black Anvil'];
    assert.ok(titles.includes((await host.textContent('#now-title')).trim()), 'it plays a playlist song: ' + await host.textContent('#now-title'));
    await until(async () => /House music: “Friday patio”\./.test(await host.textContent('#now-house')), 6000, 'the line under Now playing');
    assert.ok(/From the house playlist/.test(await host.textContent('#now-why')), await host.textContent('#now-why'));
    assert.ok(/Friday patio[\s\S]*6 songs[\s\S]*Playing here/.test(await host.textContent('#pl-library')), await host.textContent('#pl-library'));
    ok('the playlist saves as it is edited, and with "Play a playlist" the room starts on it with nobody here');

    // ---- a jazz fan arrives and pulls the jazz forward ----
    await host.evaluate(async (c) => { await fetch('/api/rooms/' + c + '/host/house', { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, window.RoomBlendHost.headers), body: JSON.stringify({ mode: 'always' }) }); }, code);
    const joined = await host.evaluate(async (c) => (await fetch('/api/rooms/' + c + '/guests', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Ana', genres: ['jazz'] }) })).json(), code);
    assert.ok(joined.guestId);
    const upcoming = await until(async () => {
      const t = await host.$$eval('#queue .qrow', (els) => els.map((e) => e.textContent));
      return t.length >= 3 ? t : null;
    }, 8000, 'queue');
    assert.ok(upcoming.every((t) => titles.some((x) => t.includes(x))), 'only playlist songs: ' + upcoming.join(' | '));
    const jazzFirst = upcoming.slice(0, 3).filter((t) => /Blue Lantern|Night Ferry|Harbour Lights|Low Tide Waltz/.test(t)).length;
    assert.ok(jazzFirst >= 2, 'a jazz fan pulls the jazz forward: ' + upcoming.slice(0, 3).join(' | '));
    ok("a guest's genres decide which playlist songs come next, and nothing outside the playlist plays");

    // ---- a reload brings it back ----
    await host.reload(); await host.waitForSelector('#house-use-playlist');
    await until(async () => (await host.locator('#pl-songs li').count()) === 6, 8000, 'songs after reload');
    assert.strictEqual(await host.inputValue('#pl-name'), 'Friday patio');
    assert.ok(await host.isChecked('#house-use-playlist'));
    await until(async () => /Ana’s taste decides/.test(await host.textContent('#house-now')), 6000, 'the sentence names the guest');
    ok('after a reload the playlist, its name and its settings are back');

    // ---- also play similar songs: the playlist's genres, and the host can drop one ----
    await host.check('#house-similar');
    await until(async () => (await host.locator('#house-found button').count()) === 2, 8000, 'genres found in the playlist');
    assert.deepStrictEqual((await host.$$eval('#house-found button', (b) => b.map((x) => x.textContent))).sort(), ['jazz', 'metal']);
    await host.click('#house-found button[data-g="metal"]');
    assert.strictEqual(await host.getAttribute('#house-found button[data-g="metal"]', 'aria-pressed'), 'false');
    await until(async () => /Saved/.test(await host.textContent('#house-status')), 8000, 'saved');
    assert.ok(/and similar songs \(jazz\)/.test(await host.textContent('#house-now')), await host.textContent('#house-now'));
    const sim = await host.evaluate(async (c) => (await (await fetch('/api/rooms/' + c + '/host/house', { headers: window.RoomBlendHost.headers })).json()).house, code);
    assert.ok(sim.similar === true && sim.only === false && sim.skip.includes('metal'), JSON.stringify({ similar: sim.similar, only: sim.only, skip: sim.skip }));
    ok('"Also play similar songs" shows the genres found in the playlist, and dropping one is saved');

    // ---- keep it, but stop playing it ----
    await host.check('#house-use-off');
    await until(async () => /House music: off/.test(await host.textContent('#now-house')), 6000, 'off');
    await until(async () => /Saved/.test(await host.textContent('#house-status')), 8000, 'saved off');
    const house = await host.evaluate(async (c) => (await (await fetch('/api/rooms/' + c + '/host/house', { headers: window.RoomBlendHost.headers })).json()).house, code);
    assert.ok(house.playlist && house.playlist.songs.length === 6 && house.enabled === false);
    await host.check('#house-use-playlist');
    assert.strictEqual(await host.locator('#pl-songs li').count(), 6, 'switching back finds the playlist as it was');
    ok('choosing "Guests’ picks only" keeps the playlist with the room without playing it');

    // ---- a longer playlist can be searched; reordering waits until the search is cleared ----
    await host.evaluate(() => window.RoomBlendHouse.addSongs(null, ['Tide Pool', 'Iron Lung', 'Copper Sky', 'Quiet Hours'].map((t) => ({ title: t, artist: 'Various', duration: 180 }))));
    await until(async () => (await host.locator('#pl-songs li').count()) === 10, 6000, 'ten songs');
    assert.ok(await host.isVisible('#pl-filter'));
    await host.fill('#pl-filter', 'iron');
    assert.deepStrictEqual(await host.$$eval('#pl-songs li .sr-title', (els) => els.map((e) => e.textContent)), ['Iron Tide', 'Iron Lung']);
    assert.ok(/2 of 10/.test(await host.textContent('.pl-filter-note')));
    assert.strictEqual(await host.locator('#pl-songs [data-act="up"]:visible').count(), 0, 'no arrows while searching');
    await host.press('#pl-filter', 'Escape');
    assert.strictEqual(await host.locator('#pl-songs li').count(), 10);
    ok('a longer playlist can be searched, and Escape brings the whole list back');

    assert.deepStrictEqual(errors, [], 'no browser errors: ' + errors.join(' | ')); ok('no browser errors');
    console.log('\n' + passed + ' checks passed');
  } catch (e) {
    console.error('\nFAILED:', e.stack || e.message); process.exitCode = 1;
  } finally { await browser.close(); srv.kill(); }
})();
