'use strict';
const { port } = require('./helpers/ports');
// How a guest gets in: QR code, short link, "playing near you", pasted link, rejoin, TV screen. Real browsers.
const http = require('http'), os = require('os'), path = require('path'), fs = require('fs');
const assert = require('assert');
const { spawn, execFileSync } = require('child_process');
const { chromium } = require('playwright');
const PORT = port(4895), APP = 'http://127.0.0.1:' + PORT;
let passed = 0; const ok = (s) => { passed++; console.log('  ok  ' + s); };
const until = async (fn, ms = 8000, what = 'x') => { const t0 = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error('timeout: ' + what); await new Promise((r) => setTimeout(r, 100)); } };
const decodeQr = (file) => execFileSync('python3', ['-c', [
  'import cv2,sys',
  'im=cv2.imread(sys.argv[1])',
  "if im is None: raise SystemExit('could not read QR screenshot')",
  'det=cv2.QRCodeDetector()',
  'for scale in (1,2,3,4,6,8,10,12):',
  ' for interpolation in (cv2.INTER_NEAREST,cv2.INTER_CUBIC,cv2.INTER_LINEAR):',
  '  sized=cv2.resize(im,None,fx=scale,fy=scale,interpolation=interpolation)',
  '  pad=24*scale',
  '  image=cv2.copyMakeBorder(sized,pad,pad,pad,pad,cv2.BORDER_CONSTANT,value=(255,255,255))',
  '  gray=cv2.cvtColor(image,cv2.COLOR_BGR2GRAY)',
  '  candidates=(image,gray,cv2.threshold(gray,0,255,cv2.THRESH_BINARY+cv2.THRESH_OTSU)[1],cv2.adaptiveThreshold(gray,255,cv2.ADAPTIVE_THRESH_GAUSSIAN_C,cv2.THRESH_BINARY,31,5))',
  '  for candidate in candidates:',
  '   text=det.detectAndDecode(candidate)[0]',
  '   if text: print(text); raise SystemExit(0)',
  '  ok,texts,points,straight=det.detectAndDecodeMulti(image)',
  '  if ok and texts and texts[0]: print(texts[0]); raise SystemExit(0)',
  "print('')",
].join('\n'), file]).toString().trim();

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-join-'));
  const srv = spawn('node', ['server.js'], { cwd: __dirname + '/..', env: Object.assign({}, process.env, { PORT, SETTLE_DEFAULT_S: '0', DATA_DIR: tmp }), stdio: ['ignore', 'ignore', 'inherit'] });
  await until(() => new Promise((r) => http.get(APP, () => r(true)).on('error', () => r(false))), 8000, 'server up');
  const browser = await chromium.launch(); const errors = [];
  // Decodes the QR code a page is showing. The element's own SVG is redrawn on a blank page at a whole number of pixels per module,
  // so the result depends only on the code itself. Screenshots of the code in place (76px for 37 modules, at a fractional position,
  // taken while the page may still be changing) failed to decode now and then, so the test checks visibility and content separately.
  const qrOf = async (pg, sel) => {
    const svg = await pg.locator(sel + ' svg').evaluate((e) => e.outerHTML);
    const n = Number((/viewBox="0 0 (\d+)/.exec(svg) || [])[1]); assert.ok(n >= 21, sel + ' holds a QR code SVG');
    const px = n * 8, shot = await browser.newPage({ viewport: { width: px + 80, height: px + 80 } });
    await shot.setContent(`<body style="margin:0;padding:40px;background:#fff"><div style="width:${px}px;height:${px}px">${svg}</div><style>svg{width:100%;height:100%;display:block}</style></body>`);
    const file = path.join(tmp, sel.replace(/\W/g, '') + '.png'); await shot.screenshot({ path: file }); await shot.close();
    return decodeQr(file);
  };
  const page = async (vp) => { const c = await browser.newContext({ viewport: vp || { width: 420, height: 850 } }); const p = await c.newPage(); p.on('pageerror', (e) => errors.push(e.message)); p.on('console', (m) => { if (m.type() === 'error' && !/fonts|ERR_|Failed to load resource/.test(m.text())) errors.push(m.text()); }); await p.route(/^https:\/\//, (r) => r.abort()); return p; };
  try {
    // ---- host ----
    const host = await page({ width: 1200, height: 900 });
    await host.goto(APP); await host.click('#start-room'); await host.waitForURL(/\/host\/[A-Z0-9]{5}$/);
    const code = host.url().split('/').pop();
    const renamed = host.waitForResponse((r) => r.url().endsWith('/api/rooms/' + code + '/host/room') && r.request().method() === 'POST');
    await host.fill('#room-name', 'Friday Night'); await renamed;
    ok('host names the room');

    await host.click('#tv-mode');
    assert.ok(await host.locator('body').evaluate((e) => e.classList.contains('tv-cast-mode')));
    assert.strictEqual(await host.textContent('#tv-cast-code'), code);
    await host.waitForFunction(() => document.querySelector('#tv-cast-room').textContent === 'Friday Night');
    assert.strictEqual((await host.textContent('#tv-cast-room')).trim(), 'Friday Night');
    assert.ok(await host.locator('#tv-cast-view').isVisible());
    ok('TV / cast view presents the room in the host tab');
    // Before the first song the cast view swaps its small join box for one large QR code.
    assert.ok(await host.locator('#tv-cast-idle-qr svg').isVisible());
    assert.strictEqual(await qrOf(host, '#tv-cast-idle-qr'), `${APP}/${code}`); ok('TV / cast view shows a QR code for the short join link');
    await host.click('#tv-cast-exit');
    assert.ok(!(await host.locator('body').evaluate((e) => e.classList.contains('tv-cast-mode'))));
    assert.match(host.url(), /\/host\/[A-Z0-9]{5}$/); ok('exiting TV view returns to the host controls without navigating away');

    // ---- the QR code on screen really decodes to the short join link ----
    assert.ok(await host.locator('#qr svg').isVisible());
    const decoded = await qrOf(host, '#qr');
    assert.strictEqual(decoded, `${APP}/${code}`); ok('the QR code on the host screen decodes to the short link: ' + decoded);
    assert.ok((await host.textContent('#jl')).endsWith('/' + code)); ok('the link shown is the short one');

    // ---- guest 1: opens the site, sees the room near them, taps it ----
    const g1 = await page(); await g1.goto(APP);
    await g1.waitForFunction(() => { const nearby = document.querySelector('#nearby'); return nearby && !nearby.hidden && nearby.textContent.includes('Friday Night'); });
    assert.ok((await g1.textContent('#nearby')).includes('Friday Night')); ok('a guest opening the site sees "Friday Night" playing near them');
    await g1.click('#nearby a'); await g1.waitForURL(new RegExp('/r/' + code));
    await g1.waitForFunction(() => document.querySelector('#gv-title-h').textContent === 'Friday Night');
    assert.strictEqual(await g1.textContent('#gv-title-h'), 'Friday Night'); ok('the join page shows the room name');
    await g1.click('#gv-picker [data-g="rock"]'); await g1.click('#gv-submit'); await g1.waitForSelector('#gv-title');
    await host.waitForFunction(() => /Guest/.test(document.querySelector('#guests').textContent)); ok('a guest joins with one tap on a genre and no name or sign-up');

    // ---- guest 2: short link ----
    const g2 = await page(); await g2.goto(`${APP}/${code.toLowerCase()}`);
    await g2.waitForURL(new RegExp('/r/' + code)); await g2.waitForSelector('#gv-form'); ok('the short link /code opens the join page (' + g2.url().replace(APP, '') + ')');

    // ---- guest 3: pastes the whole link into the home page box ----
    const g3 = await page(); await g3.goto(APP); await g3.fill('#join-code', `${APP}/r/${code}`);
    await g3.waitForURL(new RegExp('/r/' + code)); ok('pasting a full link into the box joins without pressing anything');
    const g4 = await page(); await g4.goto(APP); await g4.fill('#join-code', code.toLowerCase());
    await g4.waitForURL(new RegExp('/r/' + code)); ok('typing the 5-letter code joins as soon as it is complete (any case)');
    const g5 = await page(); await g5.goto(APP); await g5.fill('#join-code', 'QQQQQ'); await g5.waitForFunction(() => /No room with code QQQQQ/.test(document.body.textContent)); ok('a wrong code says so plainly');

    // ---- returning guest ----
    await g1.goto(APP); await g1.waitForSelector('#mine:not([hidden])');
    assert.ok((await g1.textContent('#mine')).includes('Rejoin')); await g1.click('#mine a'); await g1.waitForSelector('#gv-title'); ok('a returning guest gets a one-tap Rejoin and lands straight in the room');

    // ---- big screen ----
    const tv = await page({ width: 1280, height: 720 }); await tv.goto(`${APP}/screen/${code}`);
    await tv.waitForFunction(() => document.querySelector('#tv-title').textContent !== 'Waiting for the first guest', null, { timeout: 12000 });
    const tvText = await tv.textContent('.tv'); assert.ok(tvText.includes(code) && /person|people/.test(tvText)); ok('the TV screen shows the code, headcount and now playing: ' + (await tv.textContent('#tv-title')));
    await tv.waitForFunction(() => { const qr = document.querySelector('#tv-qr svg'); return qr && qr.getBoundingClientRect().width >= 200 && qr.querySelector('path') && qr.querySelector('path').getAttribute('d').length > 0; });
    assert.strictEqual(await tv.textContent('.tv-url'), `${APP.split('://')[1]}/${code}`);
    assert.strictEqual(await qrOf(tv, '#tv-qr'), `${APP}/${code}`);
    ok('the TV screen displays the matching join URL and a QR code for it');
    assert.ok(!tvText.includes('rock')); ok('the TV shows nothing about individual guests');

    // ---- turning discovery off ----
    const discoveryUpdated = host.waitForResponse((r) => r.url().endsWith('/api/rooms/' + code + '/host/room') && r.request().method() === 'POST');
    await host.uncheck('#disc'); await discoveryUpdated;
    const g6 = await page(), nearbyLoaded = g6.waitForResponse((r) => r.url().endsWith('/api/nearby'));
    await g6.goto(APP); await nearbyLoaded;
    await g6.waitForSelector('#join-form');
    assert.ok(await g6.$eval('#nearby', (e) => e.hidden)); ok('with "show to people on this Wi-Fi" off, the room is not listed');

    // ---- phone layout ----
    const hp = await page({ width: 390, height: 800 }); await hp.goto(APP); await hp.click('#start-room'); await hp.waitForURL(/host\//);
    assert.ok(await hp.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)); ok('the host header has no horizontal scroll on a phone');
    assert.deepStrictEqual(errors, [], errors.join(' | ')); ok('no page errors');
  } finally {
    await browser.close();
    await new Promise((resolve) => {
      if (srv.exitCode !== null || srv.signalCode !== null) return resolve();
      srv.once('exit', resolve);
      srv.kill('SIGTERM');
    });
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  console.log('\n' + passed + ' checks passed'); process.exit(0);
})().catch((e) => { console.error('\nFAILED:', e.stack || e.message); process.exit(1); });
