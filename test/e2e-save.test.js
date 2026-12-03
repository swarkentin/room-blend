'use strict';
const { port } = require('./helpers/ports');
// Saving songs while listening, in the browser: "Save to playlist" in Now playing and (quietly) on the TV view, and the Played tab,
// where the last 24 hours of songs can be saved or played again. Without an account the room's own playlist takes them; signed
// in, any playlist in the account, or a new one. Accounts use the stand-in auth provider (lib/auth-fake.js).
const http = require('http'), os = require('os'), path = require('path'), fs = require('fs');
const assert = require('assert');
const { spawn } = require('child_process');
const { chromium } = require('playwright');
const PORT = port(4931), APP = 'http://127.0.0.1:' + PORT;
let passed = 0; const ok = (s) => { passed++; console.log('  ok  ' + s); };
const until = async (fn, ms = 10000, what = 'x') => { const t0 = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error('timeout: ' + what); await new Promise((r) => setTimeout(r, 100)); } };

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-save-'));
  const env = Object.assign({}, process.env, { PORT, SETTLE_DEFAULT_S: '0', DATA_DIR: tmp, AUTH_PROVIDER: 'fake', ALLOW_FAKE_AUTH: '1', AUTH_METHODS: 'email', MUSICBRAINZ_SEARCH_DISABLED: '1' });
  delete env.DATABASE_URL;
  const srv = spawn('node', ['server.js'], { cwd: __dirname + '/..', env, stdio: ['ignore', 'ignore', 'inherit'] });
  await until(() => new Promise((r) => http.get(APP, () => r(true)).on('error', () => r(false))), 8000, 'server up');
  const browser = await chromium.launch(); const errors = [];
  const text = async (page, sel) => ((await page.textContent(sel)) || '').trim();
  try {
    const ctx = await browser.newContext({ viewport: { width: 1300, height: 1000 } });
    const host = await ctx.newPage(); host.on('pageerror', (e) => errors.push(e.message));
    await host.route(/^https:\/\//, (r) => r.abort());
    await host.goto(APP); await host.click('#start-room'); await host.waitForURL(/\/host\/[A-Z0-9]{5}$/);
    const code = host.url().split('/').pop();
    const house = () => host.evaluate(async (c) => (await (await fetch('/api/rooms/' + c + '/host/house', { headers: window.RoomBlendHost.headers })).json()).house, code);

    // Nothing plays yet: nothing to save.
    await host.waitForSelector('#now-save');
    assert.ok(await host.isDisabled('#now-save'));
    ok('with nothing playing, Save to playlist is there but off');

    // House music in a style, so songs play with no guest.
    await host.click('#tabbtn-music'); await host.check('#house-use-style');
    await host.click('#house-picker button[data-g="jazz"]');
    await until(async () => (await text(host, '#now-title')) !== 'Nothing yet', 10000, 'music starts');
    await host.click('#tabbtn-queue');
    const first = await text(host, '#now-title');
    assert.ok(!(await host.isDisabled('#now-save')));

    // ---- Now playing: two taps ----
    await host.click('#now-save');
    await host.waitForSelector('#now-save-menu [role="menuitem"]');
    assert.strictEqual(await host.getAttribute('#now-save', 'aria-expanded'), 'true');
    assert.ok(/Save “.+” to/.test(await text(host, '#now-save-menu .save-head')));
    const items = await host.locator('#now-save-menu [role="menuitem"]').allTextContents();
    assert.deepStrictEqual(items.length, 1); assert.ok(/House playlist.*kept by this room/.test(items[0]), items[0]);
    assert.strictEqual(await host.evaluate(() => document.activeElement && document.activeElement.getAttribute('role')), 'menuitem', 'the menu takes focus');
    await host.keyboard.press('Enter');
    await until(async () => /Saved “.+” to “House playlist”/.test(await text(host, '#now .save-note')), 6000, 'saved note');
    assert.strictEqual(await host.isVisible('#now-save-menu'), false);
    let hs = await house();
    assert.deepStrictEqual(hs.playlist.songs.map((s) => s.title), [first]);
    assert.strictEqual(hs.use, 'style', 'what the room plays did not change');
    ok('Now playing saves the song to the room’s playlist in two taps, and the room keeps playing its style');

    await host.click('#now-save'); await host.click('#now-save-menu [role="menuitem"]');
    await until(async () => /Already in “House playlist”/.test(await text(host, '#now .save-note')), 6000, 'already');
    ok('saving it again says it is already there');
    await host.click('#now-save'); await host.waitForSelector('#now-save-menu:not([hidden])');
    await host.keyboard.press('Escape');
    assert.strictEqual(await host.isVisible('#now-save-menu'), false);
    assert.strictEqual(await host.evaluate(() => document.activeElement && document.activeElement.id), 'now-save');
    await host.click('#now-save'); await host.waitForSelector('#now-save-menu:not([hidden])');
    await host.click('#now-title');
    assert.strictEqual(await host.isVisible('#now-save-menu'), false);
    ok('Escape or a click elsewhere closes the menu, and Escape puts focus back on the button');

    // ---- TV view: a quiet button in the bar that fades ----
    await host.click('#tv-mode');
    await host.waitForSelector('#tv-cast-save', { state: 'attached' });
    const opacity = () => host.evaluate(() => getComputedStyle(document.querySelector('.tv-cast-controls')).opacity);
    await until(async () => (await opacity()) === '0', 8000, 'the bar fades');
    await host.mouse.move(600, 500); await host.mouse.move(640, 520);
    await until(async () => (await opacity()) === '1', 3000, 'the bar comes back');
    await host.click('#tv-cast-save');
    await host.waitForSelector('#tv-cast-save-menu:not([hidden])');
    const box = await host.locator('#tv-cast-save-menu').boundingBox(), btn = await host.locator('#tv-cast-save').boundingBox();
    assert.ok(box.y + box.height <= btn.y + 1, 'the menu opens above the button');
    await new Promise((r) => setTimeout(r, 4500));
    assert.strictEqual(await opacity(), '1', 'the bar stays while the menu is open');
    await host.keyboard.press('Escape');
    assert.ok(await host.evaluate(() => document.body.classList.contains('tv-cast-mode')), 'Escape closes the menu, not the TV view');
    await host.click('#tv-cast-next-btn');
    await until(async () => (await text(host, '#tv-cast-title')) !== first, 8000, 'next song');
    const second = await text(host, '#tv-cast-title');
    await host.click('#tv-cast-save'); await host.click('#tv-cast-save-menu [role="menuitem"]');
    await until(async () => /Saved/.test(await text(host, '.tv-cast-controls .save-note')), 6000, 'saved on TV');
    hs = await house();
    assert.deepStrictEqual(hs.playlist.songs.map((s) => s.title), [first, second]);
    await host.keyboard.press('Escape');
    assert.ok(!(await host.evaluate(() => document.body.classList.contains('tv-cast-mode'))));
    ok('on the TV the Save button hides with the bar, opens upward, keeps the bar up while open, and saves the song');

    // ---- the Played tab ----
    await host.click('#btn-next');
    await until(async () => (await text(host, '#now-title')) !== second, 8000, 'third song');
    const third = await text(host, '#now-title');
    await host.click('#tabbtn-played');
    await until(async () => (await host.locator('#played-list .sr-row').count()) >= 3, 8000, 'played rows');
    const titles = await host.locator('#played-list .sr-title').allTextContents();
    assert.deepStrictEqual(titles.slice(0, 3), [third, second, first], 'newest first');
    assert.ok(/Playing now/.test(await text(host, '#played-list li:first-child')));
    assert.ok(/\d+ songs?/.test(await text(host, '#played-count')));
    assert.ok(/\d{1,2}:\d{2}/.test(await text(host, '#played-list li:first-child .sr-meta')), 'each says when it played');
    ok('the Played tab lists the songs played, newest first, with the one playing now marked');

    await host.click('#btn-next');
    await until(async () => (await host.locator('#played-list .sr-row').count()) >= 4, 8000, 'the list follows the room');
    ok('the Played tab refreshes when another song starts');

    const row = host.locator('#played-list .sr-row', { hasText: first }).first();
    await row.getByRole('button', { name: 'Play ' + first + ' again' }).click();
    await until(async () => /joins the jukebox requests/.test(await text(host, '#played-status')), 6000, 'requested');
    const st = await host.evaluate(async (c) => (await (await fetch('/api/rooms/' + c + '/host/played', { headers: window.RoomBlendHost.headers })).json()), code);
    assert.ok(st.played.length >= 4);
    await host.click('#tabbtn-queue');
    await until(async () => (await text(host, '#host-requests')).includes(first) || (await text(host, '#now-title')) === first, 6000, 'in the requests');
    await host.click('#tabbtn-played');
    ok('Play again puts a played song back in the jukebox requests');

    // Save one from the list, then all of them (songs already in the playlist are left out).
    const thirdRow = host.locator('#played-list .sr-row', { hasText: third }).first();
    await thirdRow.getByRole('button', { name: 'Save ' + third + ' to a playlist' }).click();
    await host.locator('#played-list .save-menu:not([hidden]) [role="menuitem"]').click();
    await until(async () => /Saved “.+” to “House playlist”/.test(await text(host, '#played-status')), 6000, 'saved from the list');
    await host.click('#played-save-all'); await host.click('#played-save-all-menu [role="menuitem"]');
    await until(async () => /Saved \d+ songs? \(the rest were already there\)|All already in/.test(await text(host, '#played-status')), 6000, 'save all');
    hs = await house();
    const listed = new Set((await host.locator('#played-list .sr-title').allTextContents()));
    assert.ok([...listed].every((t) => hs.playlist.songs.some((s) => s.title === t)), 'every listed song is in the playlist');
    ok('a played song saves from its row, and "Save all" adds the rest once each');

    const norm = (x) => x.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
    await host.fill('#played-find', third);
    await until(async () => { const rows = await host.locator('#played-list .sr-text').allTextContents(); return rows.length >= 1 && rows.every((t) => norm(t).includes(norm(third))); }, 3000, 'filtered');
    await host.fill('#played-find', 'zzzz no such song');
    await until(async () => /No played song matches/.test(await text(host, '#played-list')), 3000, 'no match');
    await host.fill('#played-find', '');
    ok('the list can be narrowed by a song or artist');

    // The Music tab's editor shows what was saved.
    await host.click('#tabbtn-music');
    await until(async () => (await host.locator('#pl-songs li').count()) === hs.playlist.songs.length, 6000, 'editor shows saved songs');
    ok('the Music tab’s playlist shows the saved songs');

    // ---- signed in: any playlist in the account, or a new one ----
    const dlg = '[role=dialog][aria-modal=true]';
    await host.click('#account-mount button'); await host.waitForSelector(dlg);
    await host.fill(dlg + ' input[type=email]', 'sam@x.test'); await host.fill(dlg + ' input[type=password]', 'correct horse battery');
    await host.click(dlg + ' .acct-tab >> text=Create account'); await host.click(dlg + ' button[type=submit]');
    await until(async () => !(await host.$(dlg)), 8000, 'signed in');
    await host.evaluate(async () => fetch('/api/me/playlists', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Road trip', songs: [{ title: 'Hurt', artist: 'Johnny Cash' }] }) }));
    await host.evaluate(() => window.dispatchEvent(new Event('rb-account')));
    await until(async () => /Road trip/.test(await text(host, '#pl-library')), 8000, 'library loaded');
    await host.click('#tabbtn-queue');
    const now = await text(host, '#now-title');
    await host.click('#now-save');
    await until(async () => (await host.locator('#now-save-menu [role="menuitem"]').count()) >= 3, 6000, 'account playlists');
    const names = await host.locator('#now-save-menu .save-name').allTextContents();
    assert.ok(names.includes('Road trip') && names.includes('House playlist'), names.join(', '));
    assert.ok(/this room only/.test(await text(host, '#now-save-menu')));
    await host.locator('#now-save-menu [role="menuitem"]', { hasText: 'Road trip' }).click();
    await until(async () => /to “Road trip”/.test(await text(host, '#now .save-note')), 6000, 'saved to the library');
    const road = await host.evaluate(async () => { const l = (await (await fetch('/api/me/playlists')).json()).playlists; const p = l.find((x) => x.name === 'Road trip'); return (await (await fetch('/api/me/playlists/' + p.id)).json()).playlist; });
    assert.deepStrictEqual(road.songs.map((s) => s.title), ['Hurt', now]);
    ok('signed in, a song saves to any playlist in the account');

    await host.click('#now-save');
    await host.waitForSelector('#now-save-menu [role="menuitem"]');
    assert.ok(/Road trip/.test(await text(host, '#now-save-menu [role="menuitem"]:first-of-type')), 'the playlist used last comes first');
    await host.click('#now-save-menu .save-create');
    await host.fill('#now-save-menu .save-new input', 'Tonight');
    await host.click('#now-save-menu .save-new button');
    await until(async () => /to “Tonight”/.test(await text(host, '#now .save-note')), 6000, 'new playlist');
    const lib = await host.evaluate(async () => (await (await fetch('/api/me/playlists')).json()).playlists);
    assert.ok(lib.some((p) => p.name === 'Tonight' && p.count === 1));
    await until(async () => /Tonight/.test(await text(host, '#pl-library')), 6000, 'listed in the Music tab');
    ok('the playlist used last comes first, and a new playlist can be made with the song in it');

    assert.deepStrictEqual(errors, []);
    ok('no page errors');
    console.log(passed + ' save checks passed');
  } catch (e) {
    console.error(e); process.exitCode = 1;
  } finally {
    await browser.close(); srv.kill();
  }
})();
