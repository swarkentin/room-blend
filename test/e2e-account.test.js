'use strict';
const { port } = require('./helpers/ports');
// Host accounts in the browser, against a stand-in auth provider (lib/auth-fake.js, enabled only by ALLOW_FAKE_AUTH=1):
// sign up, keep a room, find it under "My rooms" on another device, take it over, sign in with Google, and guests never see the host account controls (their only account option is keeping outfit unlocks; see e2e-wardrobe-account).
const http = require('http'), os = require('os'), path = require('path'), fs = require('fs');
const assert = require('assert');
const { spawn } = require('child_process');
const { chromium } = require('playwright');
const PORT = port(4907), APP = 'http://127.0.0.1:' + PORT;
let passed = 0; const ok = (s) => { passed++; console.log('  ok  ' + s); };
const until = async (fn, ms = 10000, what = 'x') => { const t0 = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error('timeout: ' + what); await new Promise((r) => setTimeout(r, 100)); } };

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-account-'));
  const start = async (port, extra) => {
    const env = Object.assign({}, process.env, { PORT: port, SETTLE_DEFAULT_S: '0', DATA_DIR: tmp, AUTH_PROVIDER: 'fake', ALLOW_FAKE_AUTH: '1' }, extra); delete env.DATABASE_URL; if (!extra.AUTH_METHODS) delete env.AUTH_METHODS;
    const p = spawn('node', ['server.js'], { cwd: __dirname + '/..', env, stdio: ['ignore', 'ignore', 'inherit'] });
    await until(() => new Promise((r) => http.get('http://127.0.0.1:' + port, () => r(true)).on('error', () => r(false))), 8000, 'server up');
    return p;
  };
  const srv = await start(PORT, { AUTH_METHODS: 'google,email' });
  const srv2 = await start(PORT + 1, {});
  const browser = await chromium.launch(); const errors = [];
  const device = async (w = 1100) => { const ctx = await browser.newContext({ viewport: { width: w, height: 900 } }); const page = await ctx.newPage(); page.on('pageerror', (e) => errors.push(e.message)); return { ctx, page }; };
  const text = async (page, sel) => (await page.textContent(sel)) || '';
  const dlg = '[role=dialog][aria-modal=true]';
  const signInEmail = async (page, email, pw, create) => {
    await page.fill(dlg + ' input[type=email]', email); await page.fill(dlg + ' input[type=password]', pw);
    if (create) await page.click(dlg + ' .acct-tab >> text=Create account');
    await page.click(dlg + ' button[type=submit]');
  };
  try {
    // ---- device A: sign up from the header, start a room, keep it ----
    const A = (await device()).page;
    await A.goto(APP); await A.waitForSelector('#account-mount button');
    assert.strictEqual((await A.$$('#account')).length, 0, 'no permanent account card');
    assert.ok(await A.isVisible('#account-mount >> text=Sign in'));
    await A.click('#account-mount button');
    await A.waitForSelector(dlg);
    assert.ok(/Sign in to keep the rooms you create until you let them go, and open them on any device\. Guests never need an account\./.test(await text(A, dlg)));
    assert.ok(await A.$(dlg + '[aria-labelledby]'));
    assert.ok(/Continue with Google/.test(await text(A, dlg)) && (await A.$(dlg + ' input[type=email]')));
    ok('the header Sign in button opens a labelled dialog with the enabled methods');
    await A.keyboard.press('Escape'); await until(async () => !(await A.$(dlg)), 3000, 'esc closes');
    assert.strictEqual(await A.evaluate(() => document.activeElement && document.activeElement.textContent), 'Sign in');
    ok('Esc closes the dialog and returns focus to the button');
    await A.click('#account-mount button'); await A.waitForSelector(dlg);
    for (let i = 0; i < 12; i++) await A.keyboard.press('Tab');
    assert.ok(await A.evaluate(() => !!document.activeElement.closest('[role=dialog]')), 'focus stays inside the dialog');
    await signInEmail(A, 'ann@example.test', 'secret1', true);
    await until(async () => /ann/i.test(await text(A, '#account-mount .chip')), 8000, 'signed in after sign up');
    ok('a host can create an account from the landing page');
    await A.click('#start-room'); await A.waitForURL(/\/host\/[A-Z0-9]{5}$/);
    const code = A.url().split('/').pop();
    await A.waitForSelector('#keep-mount .keep-chip');
    assert.strictEqual(await A.getAttribute('#keep-mount .keep-chip', 'aria-pressed'), 'true', 'a room created while signed in is kept automatically');
    assert.strictEqual(await A.locator('.side #account-mount, .side #account').count(), 0, 'nothing in the right-hand column');
    ok('on the host page, the Keep this room toggle keeps it');
    await A.click('#account-mount .chip'); await A.waitForSelector(dlg);
    assert.ok(new RegExp(code).test(await text(A, dlg)) && /This room/.test(await text(A, dlg)), 'the menu marks the current room');
    await A.keyboard.press('Escape');
    await A.click('#keep-mount .keep-chip');
    await until(async () => (await A.getAttribute('#keep-mount .keep-chip', 'aria-pressed')) === 'false', 8000, 'unkept');
    await A.click('#keep-mount .keep-chip');
    await until(async () => (await A.getAttribute('#keep-mount .keep-chip', 'aria-pressed')) === 'true', 8000, 'kept again');
    ok('the toggle turns off and on again');
    assert.ok(/Kept on your account until you let it go/.test(await text(A, '#keep-mount')), await text(A, '#keep-mount'));
    ok('a kept room says it stays until the host lets it go');

    // ---- Music tab, signed in: a library of playlists, and which one plays here ----
    await A.click('#tabbtn-music');
    await A.waitForSelector('#pl-new');
    assert.ok(/Kept in your account/.test(await text(A, '#playlists .pl-where')));
    await A.click('#pl-new');
    await until(async () => /New playlist/.test(await text(A, '#pl-library')), 6000, 'a new playlist is listed');
    await A.fill('#pl-name', 'Road trip');
    await until(async () => /Road trip/.test(await text(A, '#pl-library')) && /Saved/.test(await text(A, '#pl-status')), 8000, 'renamed and saved');
    const lib = await A.evaluate(async () => (await (await fetch('/api/me/playlists')).json()).playlists);
    const road = lib.find((p) => p.name === 'Road trip'); assert.ok(road, JSON.stringify(lib));
    ok('a signed-in host makes a playlist in the Music tab; its name saves to the account as it is typed');
    // a second one, with songs (put straight into the account), then play it here
    const made = await A.evaluate(async () => (await (await fetch('/api/me/playlists', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Sunday brunch', songs: [{ title: 'So What', artist: 'Miles Davis' }, { title: 'Take Five', artist: 'Dave Brubeck' }] }) })).json()).playlist);
    await A.reload(); await A.waitForSelector('#pl-library .pl-item');
    await until(async () => /Sunday brunch/.test(await text(A, '#pl-library')), 6000, 'listed after reload');
    await A.locator('#pl-library .pl-item', { hasText: 'Sunday brunch' }).click();
    await until(async () => (await A.locator('#pl-songs li').count()) === 2, 6000, 'opened');
    assert.ok(await A.isVisible('#pl-play'), 'a playlist not playing here can be played here');
    await A.click('#pl-play');
    await until(async () => await A.isVisible('#pl-playing'), 6000, 'marked as playing here');
    assert.ok(await A.isChecked('#house-use-playlist'));
    await until(async () => /plays only “Sunday brunch” \(2 songs\)/.test(await text(A, '#house-now')), 6000, 'the sentence');
    const hv = await A.evaluate(async (c) => (await (await fetch('/api/rooms/' + c + '/host/house', { headers: window.RoomBlendHost.headers })).json()).house, code);
    assert.ok(hv.enabled && hv.use === 'playlist' && hv.playlist.id === made.id, JSON.stringify({ enabled: hv.enabled, use: hv.use, id: hv.playlist && hv.playlist.id }));
    assert.ok(/Sunday brunch[\s\S]*2 songs[\s\S]*Playing here/.test(await text(A, '#pl-library')));
    ok('"Play in this room" switches the room to that playlist, and the list shows which one plays here');
    // editing the playing one updates the account and the room
    await A.getByRole('button', { name: 'Remove Take Five' }).click();
    await until(async () => /Saved/.test(await text(A, '#pl-status')), 8000, 'saved');
    await until(async () => (await A.evaluate(async (c) => (await (await fetch('/api/rooms/' + c + '/host/house', { headers: window.RoomBlendHost.headers })).json()).house.playlist.songs.length, code)) === 1, 6000, 'room updated');
    const acct = await A.evaluate(async (id) => (await (await fetch('/api/me/playlists/' + id)).json()).playlist, made.id);
    assert.strictEqual(acct.songs.length, 1);
    ok('editing the playlist that is playing saves it to the account and to the room');
    await A.click('#tabbtn-queue');

    // ---- device B: signed out, sign in, find the room under My rooms, open it ----
    const B = await device();
    await B.page.goto(APP + '/host/' + code); await B.page.waitForSelector('.acct-locked');
    await B.page.goto(APP); await B.page.waitForSelector('#account-mount button');
    await B.page.click('#account-mount button'); await B.page.waitForSelector(dlg);
    await signInEmail(B.page, 'ann@example.test', 'wrong');
    await until(async () => /Invalid email or password/.test(await text(B.page, dlg + ' .acct-err')), 8000, 'wrong password message');
    ok('a wrong password shows the provider message inline');
    await B.page.fill(dlg + ' input[type=password]', 'secret1'); await B.page.click(dlg + ' button[type=submit]');
    await until(async () => !(await B.page.$(dlg)) && (await B.page.$('#account-mount .chip')), 8000, 'signed in');
    await B.page.click('#account-mount .chip'); await B.page.waitForSelector(dlg + ' .account-rooms li');
    assert.strictEqual((await B.page.$$(dlg + ' .account-rooms li')).length, 1);
    assert.ok(new RegExp(code).test(await text(B.page, dlg + ' .account-rooms')));
    ok('on another device, the account menu lists the kept room under My rooms');
    await B.page.click(dlg + ' .account-rooms button'); await B.page.waitForURL(new RegExp('/host/' + code + '$'));
    await B.page.waitForSelector('#btn-next');
    ok('"Open" gives that device the host key and opens the room as its host');

    // ---- device C: lands straight on the host URL without the key ----
    const Cc = await device(390), C = Cc.page;
    await C.goto(APP + '/host/' + code); await C.waitForSelector('.acct-locked');
    assert.ok(/did not start room/.test(await C.textContent('body'))); assert.ok(/Is this your room\?/.test(await text(C, '.acct-locked')));
    await C.click('.acct-locked >> text=Sign in to take over'); await C.waitForSelector(dlg);
    await signInEmail(C, 'ann@example.test', 'secret1');
    await until(async () => /Take over room/.test(await text(C, '.acct-locked')), 8000, 'take over offered');
    await C.click('.acct-locked button.primary'); await C.waitForSelector('#btn-next', { timeout: 10000 });
    ok('a signed-in owner can take over a room that this browser did not start (phone width)');

    // ---- someone else cannot ----
    const D = (await device()).page;
    await D.goto(APP + '/host/' + code); await D.waitForSelector('.acct-locked');
    await D.click('.acct-locked >> text=Sign in to take over'); await D.waitForSelector(dlg);
    await signInEmail(D, 'bob@example.test', 'pw', true);
    await until(async () => /not kept under your account/.test(await text(D, '.acct-locked')), 8000, 'not yours');
    assert.ok(!/Take over room/.test(await text(D, '.acct-locked')));
    ok('another account is told the room is not theirs');

    // ---- sign-up that needs email confirmation ----
    const U = (await device()).page;
    await U.goto(APP); await U.click('#account-mount button'); await U.waitForSelector(dlg);
    await signInEmail(U, 'unverified1@example.test', 'pw', true);
    await until(async () => /Check your email/.test(await text(U, dlg)), 8000, 'check your email');
    assert.ok(!(await U.$('#account-mount .chip')));
    ok('a sign-up without a session shows the "check your email" state');

    // ---- Google ----
    const G = (await device()).page;
    await G.goto(APP + '/?x=1'); await G.click('#account-mount button'); await G.waitForSelector(dlg);
    await G.click(dlg + ' >> text=Continue with Google');
    await until(async () => /Gina/.test(await text(G, '#account-mount .chip')), 10000, 'google sign-in');
    assert.ok(!/neon_auth_session_verifier/.test(G.url()), 'the one-time verifier is removed from the address bar');
    assert.ok(/x=1/.test(G.url()), 'other query parameters are kept');
    ok('"Continue with Google" returns signed in, and the one-time verifier leaves the address bar');
    await G.click('#account-mount .chip'); await G.waitForSelector(dlg);
    assert.ok(/No rooms yet/.test(await text(G, dlg)));
    await G.click(dlg + ' >> text=Sign out');
    await until(async () => (await text(G, '#account-mount')).trim() === 'Sign in', 8000, 'signed out');
    ok('signing out returns to the Sign in button (and My rooms shows an empty state)');

    // ---- signed out on the host page: Keep opens sign-in with context ----
    const K = (await device()).page;
    await K.goto(APP); await K.click('#start-room'); await K.waitForURL(/\/host\//); await K.waitForSelector('#keep-mount .keep-chip');
    await K.click('#tabbtn-music');
    await until(async () => /Without an account, a room keeps one playlist/.test(await text(K, '#playlists .pl-where')), 6000, 'signed-out playlists note');
    assert.strictEqual(await K.isVisible('#pl-new'), false);
    await K.click('#keep-mount .keep-chip'); await K.waitForSelector(dlg);
    assert.ok(/Sign in to keep this room/.test(await text(K, dlg)));
    ok('signed out, Keep this room opens sign-in with that context');
    await signInEmail(K, 'keep-on-open@example.test', 'pw', true);
    await until(async () => (await K.getAttribute('#keep-mount .keep-chip', 'aria-pressed')) === 'true', 8000, 'automatically kept on open/sign in');
    ok('an authenticated host automatically keeps the existing room already open in this browser');
    await until(async () => /Kept in your account/.test(await text(K, '#playlists .pl-where')), 8000, 'the Music tab notices the sign-in');
    assert.ok(await K.isVisible('#pl-new'), 'New playlist appears once signed in');
    ok('signing in on the host page updates the Music tab at once: no "without an account" note, and New playlist is offered');
    // A failure to load the library is not mistaken for being signed out.
    await K.route('**/api/me/playlists', (r) => r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"boom"}' }));
    await K.evaluate(() => window.dispatchEvent(new CustomEvent('rb-account', { detail: { user: window.RoomBlendAccount.user } })));
    await until(async () => /could not be loaded/.test(await text(K, '#playlists .pl-where')), 6000, 'load error shown');
    assert.ok(!/Without an account/.test(await text(K, '#playlists .pl-where')));
    await K.unroute('**/api/me/playlists');
    await K.click('#pl-retry');
    await until(async () => /Kept in your account/.test(await text(K, '#playlists .pl-where')), 6000, 'retry works');
    ok('if the playlists cannot be loaded, the Music tab says so and offers Retry, instead of claiming you are signed out');

    // ---- default methods: Google only, no email/password inputs anywhere ----
    const P = (await device()).page;
    await P.goto('http://127.0.0.1:' + (PORT + 1)); await P.click('#account-mount button'); await P.waitForSelector('[role=dialog]');
    assert.ok(/Continue with Google/.test(await text(P, '[role=dialog]')));
    assert.strictEqual((await P.$$('input[type=email], input[type=password]')).length, 0);
    ok('by default (AUTH_METHODS unset) only Google is offered: no email or password inputs');

    // ---- guests never see it ----
    const Gu = (await device()).page;
    await Gu.goto(APP + '/r/' + code); await Gu.waitForSelector('body');
    await new Promise((r) => setTimeout(r, 800));
    assert.strictEqual((await Gu.$$('#account, #account-mount, #keep-mount')).length, 0); ok('the guest page has no account UI at all');
  } catch (e) { console.error('FAILED:', e.stack || e.message); console.error('PAGE ERRORS:', errors); await browser.close(); srv.kill(); srv2.kill(); process.exit(1); }
  await browser.close(); srv.kill(); srv2.kill();
  if (errors.length) { console.error('page errors', errors); process.exit(1); }
  console.log('\n' + passed + ' checks passed');
})();
