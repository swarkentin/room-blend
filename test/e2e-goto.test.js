'use strict';
const { port } = require('./helpers/ports');
// "Go to…" on the host page: / or Ctrl+K opens it, a few letters find a section on any tab, Enter switches tab, opens the
// panel and focuses it. Typing / in a text box does not open it, Escape closes it, and guests never see it.
const http = require('http'), os = require('os'), path = require('path'), fs = require('fs');
const assert = require('assert');
const { spawn } = require('child_process');
const { chromium } = require('playwright');
const PORT = port(4917), APP = 'http://127.0.0.1:' + PORT;
let passed = 0; const ok = (s) => { passed++; console.log('  ok  ' + s); };
const until = async (fn, ms = 10000, what = 'x') => { const t0 = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error('timeout: ' + what); await new Promise((r) => setTimeout(r, 100)); } };

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-goto-'));
  const env = Object.assign({}, process.env, { PORT, SETTLE_DEFAULT_S: '0', DATA_DIR: tmp }); delete env.DATABASE_URL;
  const srv = spawn('node', ['server.js'], { cwd: __dirname + '/..', env, stdio: ['ignore', 'ignore', 'inherit'] });
  await until(() => new Promise((r) => http.get(APP, () => r(true)).on('error', () => r(false))), 8000, 'server up');
  const browser = await chromium.launch(); const errors = [];
  try {
    const ctx = await browser.newContext({ viewport: { width: 1200, height: 900 } });
    await ctx.route(/^https:\/\//, (r) => r.abort());
    const host = await ctx.newPage(); host.on('pageerror', (e) => errors.push(e.message));
    await host.goto(APP); await host.click('#start-room'); await host.waitForURL(/\/host\/[A-Z0-9]{5}$/);
    const code = host.url().split('/').pop();
    await host.waitForSelector('#goto-btn');
    assert.strictEqual(await host.isHidden('#goto-pop'), true); ok('the Go to button sits by the tabs, closed');

    await host.keyboard.press('/');
    await until(() => host.isVisible('#goto-pop'), 2000, 'opens');
    assert.strictEqual(await host.evaluate(() => document.activeElement.id), 'goto-input'); ok('/ opens it with the cursor in the box');
    const listed = await host.$$eval('#goto-list .goto-name', (els) => els.map((e) => e.textContent));
    for (const s of ['Up next', 'Music', 'Guests', 'Settings', 'Blocked songs & artists', 'Duels']) assert.ok(listed.includes(s), s);
    ok('with nothing typed it lists the tabs and their sections');

    await host.fill('#goto-input', 'block');
    assert.strictEqual(await host.textContent('#goto-list .goto-opt[aria-selected="true"] .goto-name'), 'Blocked songs & artists');
    await host.keyboard.press('Enter');
    await until(() => host.isHidden('#goto-pop'), 2000, 'closes');
    assert.strictEqual(await host.getAttribute('#tabbtn-guests', 'aria-selected'), 'true');
    assert.strictEqual(await host.$eval('#blocked-panel', (d) => d.open), true);
    assert.strictEqual(await host.evaluate(() => document.activeElement.parentElement.id), 'blocked-panel');
    ok('"block" + Enter switches to Guests, opens the blocklist and focuses it');

    await host.keyboard.press('Control+k'); await host.fill('#goto-input', 'outstanding'); await host.keyboard.press('Enter');
    await until(async () => (await host.evaluate(() => document.activeElement.id)) === 's-request-limit', 2000, 'focus setting');
    assert.strictEqual(await host.getAttribute('#tabbtn-settings', 'aria-selected'), 'true');
    ok('Ctrl+K finds a single setting on another tab and focuses it');

    await host.click('#goto-btn'); await host.fill('#goto-input', 'duel');
    await host.click('#goto-list .goto-opt >> nth=0');
    assert.strictEqual(await host.$eval('#duel-panel', (d) => d.open), true); ok('a result can be clicked');

    await host.click('#goto-btn'); await host.keyboard.press('Escape');
    assert.strictEqual(await host.isHidden('#goto-pop'), true);
    assert.strictEqual(await host.evaluate(() => document.activeElement.id), 'goto-btn'); ok('Escape closes it and gives focus back');

    await host.click('#room-name'); await host.keyboard.type('a/b');
    assert.strictEqual(await host.inputValue('#room-name'), 'a/b'); assert.strictEqual(await host.isHidden('#goto-pop'), true);
    ok('typing / in a text box types a slash');

    await host.click('#goto-btn'); await host.fill('#goto-input', 'zzzz');
    assert.strictEqual(await host.isVisible('#goto-empty'), true); ok('no match says so');

    const guest = await ctx.newPage(); guest.on('pageerror', (e) => errors.push(e.message));
    await guest.goto(APP + '/' + code); await guest.waitForSelector('body'); await new Promise((r) => setTimeout(r, 800));
    assert.strictEqual((await guest.$$('#goto-mount, #goto-btn')).length, 0); ok('guests do not get it');
  } catch (e) { console.error('FAILED:', e.message); await browser.close(); srv.kill(); process.exit(1); }
  await browser.close(); srv.kill();
  if (errors.length) { console.error('page errors', errors); process.exit(1); }
  console.log(passed + ' checks passed');
})();
