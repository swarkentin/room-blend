'use strict';
const { port } = require('./helpers/ports');
// House picks in the browser: a host starts music with no guest, guests take over, and the house is never shown as a person.
const http = require('http'), os = require('os'), path = require('path'), fs = require('fs');
const assert = require('assert');
const { spawn } = require('child_process');
const { chromium } = require('playwright');
const PORT = port(4913), APP = 'http://127.0.0.1:' + PORT;
let passed = 0; const ok = (s) => { passed++; console.log('  ok  ' + s); };
const until = async (fn, ms = 10000, what = 'x') => { const t0 = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error('timeout: ' + what); await new Promise((r) => setTimeout(r, 100)); } };

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-house-'));
  const env = Object.assign({}, process.env, { PORT, SETTLE_DEFAULT_S: '0', DATA_DIR: tmp }); delete env.DATABASE_URL;
  const srv = spawn('node', ['server.js'], { cwd: __dirname + '/..', env, stdio: ['ignore', 'ignore', 'inherit'] });
  await until(() => new Promise((r) => http.get(APP, () => r(true)).on('error', () => r(false))), 8000, 'server up');
  const browser = await chromium.launch(); const errors = [];
  try {
    const ctx = await browser.newContext({ viewport: { width: 1300, height: 1000 } });
    const host = await ctx.newPage(); host.on('pageerror', (e) => errors.push(e.message));
    await host.route(/^https:\/\//, (r) => r.abort());
    await host.goto(APP); await host.click('#start-room'); await host.waitForURL(/\/host\/[A-Z0-9]{5}$/);
    const code = host.url().split('/').pop();
    const saved = () => until(async () => /Saved/.test(await host.textContent('#house-status')), 8000, 'saved');
    await host.waitForSelector('#tabbtn-music');
    await host.click('#tabbtn-music');
    await until(async () => /Nothing plays yet/.test(await host.textContent('#house-now')), 8000, 'the sentence');
    assert.strictEqual((await host.textContent('#now-title')).trim(), 'Nothing yet');
    assert.ok(await host.isChecked('#house-use-off'));
    assert.strictEqual(await host.isVisible('#house-style'), false); assert.strictEqual(await host.isVisible('#house-playlist-opts'), false);
    assert.strictEqual(await host.locator('#house-save').count(), 0, 'no Save button: changes save themselves');
    ok('a new room plays nothing; the Music tab says so, with "Guests’ picks only" chosen and no Save button');

    await host.check('#house-use-style');
    assert.ok(await host.isVisible('#house-style') && !(await host.isVisible('#house-playlist-opts')), 'a style shows genres and artists, not the playlist');
    await host.click('#house-picker button[data-g="jazz"]');
    await host.fill('#house-style input[type=text]', 'Miles Davis'); await host.keyboard.press('Enter');
    assert.strictEqual(await host.locator('#house .house-artists button').count(), 1);
    assert.ok(/plays the house style: jazz and Miles Davis/.test(await host.textContent('#house-now')), await host.textContent('#house-now'));
    ok('the sentence follows the choices on screen');
    await saved();
    await until(async () => (await host.textContent('#now-title')).trim() !== 'Nothing yet', 10000, 'music starts');
    ok('picking a genre and an artist saves by itself and starts music with no guest in the room');
    await until(async () => /House music: your style\./.test(await host.textContent('#now-house')), 8000, 'the line under Now playing');
    assert.ok(/House music in your style/.test(await host.textContent('#now-why')), await host.textContent('#now-why'));
    ok('Now playing says the house style is playing, and why this song');
    assert.strictEqual(await host.locator('.av').count(), 0); ok('no avatar, so no pretend guest');
    const rows = await host.evaluate(async (c) => (await (await fetch('/api/rooms/' + c + '/host/recap', { headers: window.RoomBlendHost.headers })).json()).recap, code);
    assert.ok(rows.peakListeners === 0 || rows.peakListeners === undefined); ok('the recap does not count the house as a listener');

    // a reload keeps the house picks (restored from the room's saved state), and the Music tab stays open
    await host.reload(); await host.waitForSelector('#house-use-style');
    assert.strictEqual(await host.getAttribute('#tabbtn-music', 'aria-selected'), 'true', 'the tab the host was on is remembered');
    await until(async () => await host.isChecked('#house-use-style'), 8000, 'house style after reload');
    assert.strictEqual(await host.getAttribute('#house-picker button[data-g="jazz"]', 'aria-pressed'), 'true');
    assert.strictEqual(await host.locator('#house .house-artists button').count(), 1); ok('house picks and the open tab are still there after a reload');

    // a real guest takes over
    const guest = await (await browser.newContext()).newPage();
    await guest.route(/^https:\/\//, (r) => r.abort());
    const gr = await host.evaluate(async (c) => (await (await fetch('/api/rooms/' + c + '/guests', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Ana', genres: ['rock'] }) })).json()), code);
    assert.ok(gr && (gr.id || gr.guest || gr.guestId || gr.token));
    await until(async () => /resting while guests are here/.test(await host.textContent('#now-house')), 10000, 'house steps aside');
    await until(async () => /resting while guests are here: the room plays what Ana picks/.test(await host.textContent('#house-now')), 8000, 'the sentence names the guest');
    await until(async () => (await host.locator('.av').count()) >= 1, 10000, 'avatar for the real guest');
    assert.strictEqual(await host.locator('.av').count(), 1);
    assert.strictEqual((await host.textContent('#tabcount-guests')).trim(), '1', 'the Guests tab shows how many');
    ok('when a guest joins the house steps aside, the sentence says Ana’s picks are playing, and only the real guest is shown');

    // keyboard: arrow keys move between tabs
    await host.focus('#tabbtn-music'); await host.keyboard.press('ArrowRight');
    assert.strictEqual(await host.getAttribute('#tabbtn-guests', 'aria-selected'), 'true');
    assert.ok(await host.isVisible('#tab-guests') && !(await host.isVisible('#tab-music')));
    await host.keyboard.press('ArrowLeft'); assert.ok(await host.isVisible('#tab-music'));
    ok('the tabs work from the keyboard, and only the open one shows');

    // turning it off
    await host.check('#house-use-off'); await saved();
    await until(async () => /House music: off/.test(await host.textContent('#now-house')), 8000, 'house off');
    assert.ok(/The room plays what Ana picks\. No house music/.test(await host.textContent('#house-now')), await host.textContent('#house-now'));
    // and back: the style was kept
    await host.check('#house-use-style');
    assert.strictEqual(await host.getAttribute('#house-picker button[data-g="jazz"]', 'aria-pressed'), 'true');
    ok('the host can switch to guests only, and the style is kept for next time');

    // guests never see it
    const gp = await ctx.newPage(); await gp.route(/^https:\/\//, (r) => r.abort()); await gp.goto(APP + '/' + code); await gp.waitForTimeout(1000);
    assert.strictEqual(await gp.locator('#house, #house-mount, .host-tabs').count(), 0); ok('the guest page has no house music or host tabs');
  } catch (e) { console.error('FAILED:', e.message); await browser.close(); srv.kill(); process.exit(1); }
  await browser.close(); srv.kill();
  if (errors.length) { console.error('page errors', errors); process.exit(1); }
  console.log('\n' + passed + ' checks passed');
})();
