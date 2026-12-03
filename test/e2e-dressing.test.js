'use strict';
const { port } = require('./helpers/ports');
// The dressing room, in real browsers: a guest dresses their pixel character on their phone, earns parts by staying,
// and the TV shows the new look (and a badge when something unlocks). Time runs 120x faster here (PRESENCE_SPEED).
const http = require('http'), os = require('os'), path = require('path'), fs = require('fs');
const assert = require('assert');
const { spawn } = require('child_process');
const { chromium } = require('playwright');
const PORT = port(4911), APP = 'http://127.0.0.1:' + PORT;
let passed = 0; const ok = (s) => { passed++; console.log('  ok  ' + s); };
const until = async (fn, ms = 10000, what = 'x') => { const t0 = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error('timeout: ' + what); await new Promise((r) => setTimeout(r, 100)); } };

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-dress-'));
  const srv = spawn('node', ['server.js'], { cwd: __dirname + '/..', env: Object.assign({}, process.env, { PORT, SETTLE_DEFAULT_S: '0', DATA_DIR: tmp, PRESENCE_SPEED: '120' }), stdio: ['ignore', 'ignore', 'inherit'] });
  await until(() => new Promise((r) => http.get(APP, () => r(true)).on('error', () => r(false))), 8000, 'server up');
  const browser = await chromium.launch(); const errors = [];
  const watch = (p, who) => { p.on('pageerror', (e) => errors.push(who + ': ' + e.message)); p.on('console', (m) => { if (m.type() === 'error' && !/fonts|ERR_|Failed to load resource/.test(m.text())) errors.push(who + ': ' + m.text()); }); };
  try {
    const hctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
    // Badges last a few seconds; count every one that appears.
    await hctx.addInitScript(() => { window.__unlocks = []; new MutationObserver((ms) => ms.forEach((m) => m.addedNodes.forEach((n) => { if (n.classList && n.classList.contains('av-unlock')) window.__unlocks.push(n.textContent); }))).observe(document, { childList: true, subtree: true }); });
    const host = await hctx.newPage(); watch(host, 'host');
    await host.route(/^https:\/\//, (r) => r.abort());
    await host.goto(APP); await host.click('#start-room'); await host.waitForURL(/\/host\/[A-Z0-9]{5}$/);
    const code = host.url().split('/').pop();
    await host.evaluate((c) => fetch('/api/rooms/' + c + '/host/opts', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-host-key': localStorage.getItem('rb-host-' + c) }, body: JSON.stringify({ settle: 0 }) }), code);
    await host.click('#tv-mode');
    const ana = await host.evaluate((c) => fetch('/api/rooms/' + c + '/guests', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Ana', genres: ['rock'] }) }).then((r) => r.json()), code);

    const gctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    await gctx.addInitScript(([c, g]) => { localStorage.setItem('rb-guest-' + c, JSON.stringify({ id: g.guestId, key: g.guestKey, name: 'Ana', genres: ['rock'], artists: [], songs: [], lookupGenres: true, since: Date.now() })); }, [code, ana]);
    const ph = await gctx.newPage(); watch(ph, 'phone');
    await ph.route(/^https:\/\//, (r) => r.abort());
    await ph.goto(APP + '/r/' + code);
    await ph.click('#gv-dress summary');
    await ph.waitForSelector('.dr-item');
    assert.doesNotMatch(await ph.textContent('.dr'), /\bnull\b|undefined/); ok('the dressing room has no stray placeholder text');
    const av = host.locator('.av').first();
    await until(async () => /^url\("data:image\/png/.test(await av.locator('.av-sprite').evaluate((e) => e.style.backgroundImage)), 8000, 'sprite sheet');
    ok('the TV draws the guest as a pixel sprite sheet');

    // The Dance tab: each move is shown danced by the guest's own character; earned ones are locked until they are earned.
    await ph.click('.dr-tab:has-text("Dance")');
    assert.ok(await ph.locator('.dr-item:has-text("Robot") .dr-move[data-dance="robot"] .av-sprite').count() === 1);
    assert.strictEqual(await ph.locator('.dr-item:has-text("Headbang")').getAttribute('aria-disabled'), 'true');
    assert.match(await ph.locator('.dr-item:has-text("Headbang")').innerText(), /Win a duel/);
    await ph.click('.dr-item:has-text("Twist")');
    await until(async () => (await ph.locator('.dr-item:has-text("Twist")').getAttribute('aria-pressed')) === 'true' && await ph.locator('.dr-preview').getAttribute('data-dance') === 'twist', 5000, 'twist chosen');
    await until(async () => await av.getAttribute('data-dance') === 'twist', 8000, 'twist on TV');
    ok('the Dance tab previews each move; a chosen move is what the character dances on the TV, and a headbang waits for a duel win');

    // At the start: everyday parts open, earned ones locked and saying how to earn them.
    await ph.click('.dr-tab:has-text("Hat")');
    const crown = ph.locator('.dr-item:has-text("Crown")');
    assert.strictEqual(await crown.getAttribute('aria-disabled'), 'true');
    assert.match(await crown.innerText(), /2 hours in the room/); ok('a crown is locked at first, and says it takes 2 hours in the room');
    await crown.click({ force: true }); await ph.waitForTimeout(600);
    assert.doesNotMatch(await av.getAttribute('data-look'), /crown/); ok('tapping a locked part does not put it on');
    const sent = await ph.evaluate(([c, g]) => fetch('/api/rooms/' + c + '/guests/' + g.guestId, { method: 'PATCH', headers: { 'Content-Type': 'application/json', 'x-guest-id': g.guestId, 'x-guest-key': g.guestKey }, body: JSON.stringify({ look: { hat: 'crown', hair: 'bun' } }) }).then((r) => r.ok), [code, ana]);
    assert.ok(sent);
    await until(async () => /bun hair/.test(await av.getAttribute('data-look')), 8000, 'bun on TV');
    assert.doesNotMatch(await av.getAttribute('data-look'), /crown/); ok('the server refuses a crown sent straight to the API');

    // An everyday part goes straight onto the TV.
    await ph.click('.dr-tab:has-text("Hair")'); await ph.click('.dr-item:has-text("Afro")');
    await until(async () => /afro hair/.test(await av.getAttribute('data-look')), 8000, 'afro on TV');
    ok('picking a hairstyle on the phone changes the character on the TV');

    // About 12 minutes later (6 s at 120x): the 10-minute parts unlock.
    const badges = await until(async () => { const u = await host.evaluate(() => window.__unlocks); return u.length ? u : null; }, 15000, 'unlock badge on TV');
    assert.match(badges[0], /Unlocked/i); ok('the TV shows an "Unlocked" badge over the guest: ' + badges[0]);
    await until(async () => !(await ph.locator('#gv-dress-new').isHidden()), 8000, 'new badge on phone');
    ok('the phone marks the new parts: ' + await ph.locator('#gv-dress-new').innerText());
    await ph.click('.dr-tab:has-text("Hair")'); await ph.click('.dr-item:has-text("Headwrap")');
    await ph.click('.dr-tab:has-text("Hat")'); await ph.locator('.dr-item:has-text("Beanie")').click();
    await until(async () => /do not go over a headwrap/.test(await ph.textContent('.dr-status')), 5000, 'hat over headwrap explained');
    ok('a hat over a headwrap is explained, not silently dropped');
    await ph.click('.dr-tab:has-text("Hair")'); await ph.click('.dr-item:has-text("Afro")');
    await ph.click('.dr-tab:has-text("Hat")');
    const beanie = ph.locator('.dr-item:has-text("Beanie")');
    assert.strictEqual(await beanie.getAttribute('aria-disabled'), null); await beanie.click();
    await until(async () => /beanie/.test(await av.getAttribute('data-look')), 8000, 'beanie on TV');
    ok('an unlocked beanie can be worn, and the TV shows it');
    assert.deepStrictEqual(errors, []); ok('no page errors');
  } catch (e) { console.error('FAILED: ' + (e && e.stack || e)); process.exitCode = 1; }
  finally { await browser.close(); srv.kill(); }
  console.log(passed + ' dressing room checks passed');
})();
