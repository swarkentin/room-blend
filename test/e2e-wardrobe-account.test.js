'use strict';
const { port } = require('./helpers/ports');
// Signed-in guests keep their character unlocks across rooms and devices (stand-in auth provider, ALLOW_FAKE_AUTH=1).
// Time in the room runs 120x faster here (PRESENCE_SPEED), and unlocks are saved to the account every second (WARDROBE_SAVE_MS).
const http = require('http'), os = require('os'), path = require('path'), fs = require('fs');
const assert = require('assert');
const { spawn } = require('child_process');
const { chromium } = require('playwright');
const PORT = port(4913), APP = 'http://127.0.0.1:' + PORT;
let passed = 0; const ok = (s) => { passed++; console.log('  ok  ' + s); };
const until = async (fn, ms = 10000, what = 'x') => { const t0 = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error('timeout: ' + what); await new Promise((r) => setTimeout(r, 100)); } };
const dlg = '[role=dialog][aria-modal=true]';

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-wacct-'));
  const env = Object.assign({}, process.env, { PORT, SETTLE_DEFAULT_S: '0', DATA_DIR: tmp, AUTH_PROVIDER: 'fake', ALLOW_FAKE_AUTH: '1', AUTH_METHODS: 'email', PRESENCE_SPEED: '120', WARDROBE_SAVE_MS: '1000' }); delete env.DATABASE_URL;
  const srv = spawn('node', ['server.js'], { cwd: __dirname + '/..', env, stdio: ['ignore', 'ignore', 'inherit'] });
  await until(() => new Promise((r) => http.get(APP, () => r(true)).on('error', () => r(false))), 8000, 'server up');
  const browser = await chromium.launch(); const errors = [];
  const page = async (w, h) => { const ctx = await browser.newContext({ viewport: { width: w, height: h } }); const p = await ctx.newPage(); p.on('pageerror', (e) => errors.push(e.message)); await p.route(/^https:\/\//, (r) => r.abort()); return { ctx, p }; };
  let lastHost = null;
  const room = async () => {
    const { p } = await page(1280, 800); lastHost = p;
    await p.goto(APP); await p.click('#start-room'); await p.waitForURL(/\/host\/[A-Z0-9]{5}$/);
    const code = p.url().split('/').pop();
    await p.evaluate((c) => fetch('/api/rooms/' + c + '/host/opts', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-host-key': localStorage.getItem('rb-host-' + c) }, body: JSON.stringify({ settle: 0 }) }), code);
    return code;
  };
  const openAs = async (ctx, code, g) => {
    await ctx.addInitScript(([c, gg]) => { localStorage.setItem('rb-guest-' + c, JSON.stringify({ id: gg.guestId, key: gg.guestKey, name: 'Ana', genres: ['rock'], artists: [], songs: [], lookupGenres: true, since: Date.now() })); }, [code, g]);
  };
  try {
    // ---- room one, phone one: join without an account, then sign in from the dressing room ----
    const r1 = await room();
    const A = await page(390, 844);
    await A.p.goto(APP + '/r/' + r1);   // any page of the site, to make the join request from it
    const g1 = await A.p.evaluate((c) => fetch('/api/rooms/' + c + '/guests', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Ana', genres: ['rock'] }) }).then((r) => r.json()), r1);
    await openAs(A.ctx, r1, g1);
    await A.p.goto(APP + '/r/' + r1);
    await A.p.click('#gv-dress summary');
    await A.p.waitForSelector('#wardrobe-mount button');
    assert.match(await A.p.textContent('#wardrobe-mount'), /Sign in to keep them in every room/); ok('a guest who is not signed in is told unlocks stay in this room, and offered sign-in');
    await A.p.click('#wardrobe-mount button');
    await A.p.waitForSelector(dlg);
    assert.match(await A.p.textContent(dlg), /follow you to every Room Blend room/); ok('the sign-in dialog explains what a guest account is for');
    await A.p.fill(dlg + ' input[type=email]', 'ana@example.test'); await A.p.fill(dlg + ' input[type=password]', 'pw-123456');
    if (await A.p.$(dlg + ' .acct-tab >> text=Create account')) await A.p.click(dlg + ' .acct-tab >> text=Create account');
    await A.p.click(dlg + ' button[type=submit]');
    await until(async () => /saved to your account/.test(await A.p.textContent('#wardrobe-mount')), 10000, 'linked');
    ok('after signing in, this room links the guest to their account');

    // earn the 10-minute parts and put on a beanie (over short hair: hats do not go over a hijab or headwrap)
    await A.p.click('.dr-tab:has-text("Hair")'); await A.p.click('.dr-item:has-text("Short")');
    await until(async () => (await A.p.locator('.dr-item:has-text("Short")').getAttribute('aria-pressed')) === 'true', 5000, 'short hair');
    await A.p.click('.dr-tab:has-text("Hat")');
    await until(async () => (await A.p.locator('.dr-item:has-text("Beanie")').getAttribute('aria-disabled')) === null, 15000, 'beanie unlocked');
    await A.p.click('.dr-item:has-text("Beanie")');
    await until(async () => (await A.p.locator('.dr-item:has-text("Beanie")').getAttribute('aria-pressed')) === 'true' && /Saved/.test(await A.p.textContent('.dr-status')), 5000, 'saved');
    ok('the guest earns a beanie in room one and wears it');
    // Signing out saves straight away (the regular save runs every second here, but this makes the order certain).
    await A.p.click('#wardrobe-mount button:has-text("Sign out")');
    await until(async () => /Sign in to keep them/.test(await A.p.textContent('#wardrobe-mount')), 8000, 'phone one signed out');

    // ---- room two, another device: sign in first, then join ----
    const r2 = await room();
    const B = await page(390, 844);
    await B.p.goto(APP + '/r/' + r2);
    const signed = await B.p.evaluate(() => fetch('/api/auth/sign-in/email', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'ana@example.test', password: 'pw-123456' }) }).then((r) => r.ok));
    assert.ok(signed);
    const g2 = await B.p.evaluate((c) => fetch('/api/rooms/' + c + '/guests', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Ana', genres: ['rock'] }) }).then((r) => r.json()), r2);
    await openAs(B.ctx, r2, g2);
    await B.p.goto(APP + '/r/' + r2);
    await B.p.click('#gv-dress summary');
    await until(async () => /saved to your account/.test(await B.p.textContent('#wardrobe-mount')), 10000, 'linked on device two');
    await B.p.click('.dr-tab:has-text("Hat")');
    const beanie = B.p.locator('.dr-item:has-text("Beanie")');
    assert.strictEqual(await beanie.getAttribute('aria-disabled'), null);
    assert.strictEqual(await beanie.getAttribute('aria-pressed'), 'true');
    ok('in a different room on another device, the beanie is already unlocked and on');
    assert.match(await B.p.textContent('.dr-stats'), /In the room \d+/); ok('time earned before counts towards the next unlock');

    // ---- signing out: the room keeps playing with only its own progress ----
    const mins = async () => { const t = await B.p.textContent('.dr-stats'); const m = /In the room (?:(\d+) h )?(\d+) min/.exec(t); return m ? (+(m[1] || 0)) * 60 + +m[2] : -1; };
    const withAccount = await mins();
    await B.p.click('#wardrobe-mount button:has-text("Sign out")');
    await until(async () => /Sign in to keep them/.test(await B.p.textContent('#wardrobe-mount')), 8000, 'signed out');
    await until(async () => { const m = await mins(); return m >= 0 && m < withAccount; }, 8000, 'progress back to this room only');
    ok('after signing out, the room counts only its own time again (' + withAccount + ' min with the account, ' + await mins() + ' without)');

    // ---- a browser that saved a guest the room has since forgotten (left long ago, or a kept room opened days later) ----
    // The page rejoins under a new id; the dressing room's account part must use that id, not the forgotten one.
    const r3 = await room();
    const C = await page(390, 844);
    await C.p.goto(APP + '/r/' + r3);
    assert.ok(await C.p.evaluate(() => fetch('/api/auth/sign-in/email', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'ana@example.test', password: 'pw-123456' }) }).then((r) => r.ok)));
    const old = await C.p.evaluate((c) => fetch('/api/rooms/' + c + '/guests', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Ana', genres: ['rock'] }) }).then((r) => r.json()), r3);
    await C.p.evaluate(([c, g]) => fetch('/api/rooms/' + c + '/guests/' + g.guestId, { method: 'DELETE', headers: { 'x-guest-id': g.guestId, 'x-guest-key': g.guestKey } }), [r3, old]);
    // ...and this person owns the room (a host joining their own kept room from another browser): the forgotten guest must
    // still be refused, not handed the owner's remote view, or the page waits for itself forever.
    const hostKey = await lastHost.evaluate((c) => localStorage.getItem('rb-host-' + c), r3);
    assert.ok(await C.p.evaluate(([c, k]) => fetch('/api/rooms/' + c + '/host/claim', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-host-key': k }, body: '{}' }).then((r) => r.ok), [r3, hostKey]));
    await openAs(C.ctx, r3, old);
    const refused = [];
    C.p.on('response', (r) => { if (/\/account$/.test(r.url()) && r.status() >= 400) refused.push(r.status() + ' ' + r.url()); });
    await C.p.goto(APP + '/r/' + r3);
    await C.p.click('#gv-dress summary');
    await until(async () => /saved to your account/.test((await C.p.textContent('#wardrobe-mount').catch(() => '')) || ''), 10000, 'linked after rejoining');
    const now = await C.p.evaluate((c) => JSON.parse(localStorage.getItem('rb-guest-' + c)).id, r3);
    assert.notStrictEqual(now, old.guestId);
    assert.strictEqual(await C.p.getAttribute('#wardrobe-mount', 'data-gid'), now);
    assert.deepStrictEqual(refused, []);
    assert.strictEqual(await C.p.locator('.dr-item').count() > 0, true);
    assert.match(await C.p.textContent('#gv-count'), /^1 person/);
    ok('a guest the room had forgotten rejoins, even in a room their account owns, and their unlocks link to the new guest without "unknown guest" errors');
    assert.deepStrictEqual(errors, []); ok('no page errors');
  } catch (e) { console.error('FAILED: ' + (e && e.stack || e)); process.exitCode = 1; }
  finally { await browser.close(); srv.kill(); }
  console.log(passed + ' account wardrobe checks passed');
})();
