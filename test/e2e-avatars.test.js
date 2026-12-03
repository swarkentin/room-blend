'use strict';
const { port } = require('./helpers/ports');
// TV / cast view avatars in a real browser: one per guest, a stats card on hover, calm movement, and clear of the QR code.
const http = require('http'), os = require('os'), path = require('path'), fs = require('fs');
const assert = require('assert');
const { spawn } = require('child_process');
const { chromium } = require('playwright');
const PORT = port(4903), APP = 'http://127.0.0.1:' + PORT;
let passed = 0; const ok = (s) => { passed++; console.log('  ok  ' + s); };
const until = async (fn, ms = 10000, what = 'x') => { const t0 = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error('timeout: ' + what); await new Promise((r) => setTimeout(r, 100)); } };
const intersects = (a, b) => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-av-'));
  const srv = spawn('node', ['server.js'], { cwd: __dirname + '/..', env: Object.assign({}, process.env, { PORT, SETTLE_DEFAULT_S: '0', DATA_DIR: tmp }), stdio: ['ignore', 'ignore', 'inherit'] });
  await until(() => new Promise((r) => http.get(APP, () => r(true)).on('error', () => r(false))), 8000, 'server up');
  const browser = await chromium.launch(); const errors = [];
  try {
    const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'no-preference' });
    // Shorten the on-TV card timings so the test does not wait for the real 5s-every-20s rhythm.
    await ctx.addInitScript(() => { window.__rbAvatarOptions = { spotlightFirstMs: 800, spotlightMs: 1200, spotlightGapMs: 800 }; });
    const host = await ctx.newPage();
    host.on('pageerror', (e) => errors.push(e.message)); host.on('console', (m) => { if (m.type() === 'error' && !/fonts|ERR_|Failed to load resource/.test(m.text())) errors.push(m.text()); });
    await host.route(/^https:\/\//, (r) => r.abort());
    await host.goto(APP); await host.click('#start-room'); await host.waitForURL(/\/host\/[A-Z0-9]{5}$/);
    const code = host.url().split('/').pop();
    // The host key is required: without it the request was refused and every guest waited out the 4 s arrival delay.
    const optsStatus = await host.evaluate((c) => fetch('/api/rooms/' + c + '/host/opts', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-host-key': localStorage.getItem('rb-host-' + c) }, body: JSON.stringify({ settle: 0 }) }).then((r) => r.status), code);
    assert.strictEqual(optsStatus, 200, 'host options should apply');
    await host.click('#tv-mode');
    assert.ok(await host.locator('#tv-cast-avatars').isHidden()); ok('no avatar stage while the room is empty');

    const join = (name, genres) => host.evaluate(([c, n, g]) => fetch('/api/rooms/' + c + '/guests', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: n, genres: g }) }).then((r) => r.json()), [code, name, genres]);
    const ana = await join('Ana', ['rock']); await join('Ben', ['blues']); await join('Cy <b>', ['country']);
    await until(async () => (await host.locator('.av').count()) === 3, 10000, 'three avatars');
    ok('each guest gets an avatar');
    const looks = await host.locator('.av').evaluateAll((l) => l.map((a) => a.dataset.look));
    assert.ok(looks.every((x) => x && x.length > 0)); ok('each guest wears something of their own (' + looks.join(' / ') + ')');
    await host.waitForTimeout(1500);
    assert.deepStrictEqual(await host.locator('.av').evaluateAll((l) => l.map((a) => a.dataset.look)), looks); ok('and keeps it: the look does not change as the room updates');
    assert.strictEqual(await host.locator('.av .av-name *').count(), 0); ok('guest names are text, never markup');
    await until(() => host.evaluate(() => [...document.querySelectorAll('.av')].every((a) => a.dataset.mood)), 5000, 'moods set');

    // the stage never covers the QR code, the code text, or the video dock
    await host.waitForTimeout(2500);
    const qr = await host.locator('.tv-cast-join').boundingBox();
    for (const box of await Promise.all((await host.locator('.av').all()).map((a) => a.boundingBox()))) assert.ok(!intersects(box, qr), 'avatar overlaps the QR block');
    ok('avatars stay clear of the QR code');

    // hover shows stats
    const first = host.locator('.av').first();
    await until(async () => (await first.locator('.av-tip').evaluate((e) => getComputedStyle(e).visibility)) === 'hidden', 15000, 'no card showing on its own');
    await first.hover();
    await until(async () => (await first.locator('.av-tip').evaluate((e) => getComputedStyle(e).visibility)) === 'visible', 3000, 'tip visible');
    const tip = await first.locator('.av-tip').innerText();
    assert.match(tip, /Ana|Ben|Cy/); assert.match(tip, /Own turns/); assert.match(tip, /Overall/);
    const tb = await first.locator('.av-tip').boundingBox();
    assert.ok(tb.x >= 0 && tb.x + tb.width <= 1920 && tb.y >= 0, JSON.stringify({ tb, qr })); ok('hovering an avatar shows their stats, on screen');  // a mouse card may sit over the QR when no side is free; the unattended spotlight card never does (below)

    // on a TV nobody can hover: now and then one guest's small card shows on its own, one at a time, clear of the music text and the QR code
    await host.mouse.move(5, 5);
    await until(async () => (await host.locator('.av-tip').evaluateAll((l) => l.every((e) => getComputedStyle(e).visibility === 'hidden'))), 15000, 'hover card gone');
    assert.strictEqual(await host.locator('.av .av-trend, .av .av-trend-svg').count(), 0); ok('no mood graph under the names');
    const seen = new Set(); let simultaneous = 0; const avoidSel = ['.tv-cast-join', '#tv-cast-title', '#tv-cast-artist', '#tv-cast-next'];
    await until(async () => {
      // One snapshot of every spotlit card (shown or not, its text, where it is) and of the text it must avoid. Separate reads
      // raced the card's own timers: it could be tucked away (its text then reads as empty) or re-placed between them.
      const snap = await host.evaluate((sels) => {
        const box = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return r.width && r.height ? { x: r.x, y: r.y, width: r.width, height: r.height } : null; };
        const spots = [...document.querySelectorAll('.av.is-spot')];
        return {
          count: spots.length,
          cards: spots.map((av) => av.querySelector('.av-tip')).filter((tip) => tip && getComputedStyle(tip).visibility === 'visible')   // not still fading in
            .map((tip) => ({ text: tip.innerText, box: box(tip) })),
          avoid: sels.map((s) => [s, box(document.querySelector(s))]),
        };
      }, avoidSel);
      simultaneous = Math.max(simultaneous, snap.count);
      for (const card of snap.cards) {
        const text = card.text; assert.match(text, /Overall/); assert.doesNotMatch(text, /Own turns|This song/, 'the TV card is one short stat line');
        assert.ok(text.split('\n').length <= 4, 'compact card: ' + text);
        const tbox = card.box;
        for (const [sel, box] of snap.avoid) if (box) assert.ok(!intersects(tbox, box), 'card covers ' + sel + ': ' + JSON.stringify({ tbox, box }));
        assert.ok(tbox.x >= 0 && tbox.x + tbox.width <= 1920 && tbox.y >= 0);
        seen.add(text.split('\n')[0]);
      }
      return seen.size >= 2;
    }, 30000, 'cards of two different guests shown without hovering');
    assert.strictEqual(simultaneous, 1, 'one card at a time');
    ok('with no mouse, a small card appears on its own, one guest at a time, in turn, off the text and QR');

    // movement is occasional: at most one walker at a time, and standing still most of the time
    // (guests walking in when they first arrive is separate, so let those entrances finish before counting strolls)
    await until(async () => (await host.locator('.av.is-walking').count()) === 0, 45000, 'entrances finished');
    let walkers = 0, maxAtOnce = 0;
    for (let i = 0; i < 20; i++) { const w = await host.locator('.av.is-walking').count(); maxAtOnce = Math.max(maxAtOnce, w); walkers += w ? 1 : 0; await host.waitForTimeout(250); }
    assert.ok(maxAtOnce <= 1); ok('only one avatar walks at a time');

    // the toggle hides every avatar, stops the strolling, and is remembered
    const btn = host.locator('#tv-cast-guests-btn');
    assert.strictEqual(await btn.getAttribute('aria-pressed'), 'true');
    await btn.click();
    assert.ok(await host.locator('#tv-cast-avatars').isHidden()); assert.strictEqual(await btn.getAttribute('aria-pressed'), 'false'); ok('the Guests button hides the avatars');
    assert.strictEqual(await host.locator('.av.is-walking').count(), 0);
    await host.reload(); await host.click('#tv-mode');
    assert.ok(await host.locator('#tv-cast-avatars').isHidden()); ok('the choice is remembered after a reload');
    await host.locator('#tv-cast-guests-btn').click();
    await until(async () => (await host.locator('.av').count()) === 3 && await host.locator('#tv-cast-avatars').isVisible(), 5000, 'avatars back');
    ok('turning it back on brings everyone back');

    // A guest's request makes only that guest dance; a Ween track also starts the guava shower.
    const request = await host.evaluate(([c, g]) => fetch('/api/rooms/' + c + '/request', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-guest-id': g.guestId, 'x-guest-key': g.guestKey },
      body: JSON.stringify({ title: 'Ocean Man', artist: 'Ween' }),
    }).then((r) => r.json()), [code, ana]);
    assert.strictEqual(request.ok, true);
    await host.click('#tv-cast-next-btn');
    await until(async () => (await host.locator('.av.is-dancing').count()) === 1, 5000, 'requester dancing');
    assert.match(await host.locator('.av.is-dancing').getAttribute('aria-label'), /^Ana:/);
    assert.strictEqual(await host.locator('#tv-cast-guavas .tv-cast-guava').count(), 0);
    ok('the requester dances, but an unplayed Ween request does not trigger guavas');
    const dancer = host.locator('.av.is-dancing');
    assert.ok(await dancer.evaluate((n) => n.classList.contains('is-grooving')));
    assert.ok(['bounce', 'sway', 'twist'].includes(await dancer.getAttribute('data-dance')));
    assert.ok(await dancer.locator('.av-sprite').evaluate((n) => /dn-[a-z]+-pose/.test(getComputedStyle(n).animationName)));
    ok('the requester does one of their unlocked dance moves (' + await dancer.getAttribute('data-dance') + ')');

    // leaving removes the avatar
    await host.evaluate(([c, g]) => fetch('/api/rooms/' + c + '/guests/' + g.guestId, { method: 'DELETE', headers: { 'x-guest-id': g.guestId, 'x-guest-key': g.guestKey } }), [code, ana]);
    await until(async () => (await host.locator('.av').count()) === 2, 5000, 'avatar removed');
    ok('a guest who leaves loses their avatar');

    // narrow screens do not show the stage
    await host.setViewportSize({ width: 600, height: 900 });
    assert.ok(await host.locator('#tv-cast-avatars').isHidden()); ok('the stage is hidden on narrow screens');
    assert.deepStrictEqual(errors, []); ok('no page errors');
  } finally { await browser.close(); srv.kill(); }
  console.log(passed + ' browser checks passed');
})().catch((e) => { console.error(e); process.exit(1); });
