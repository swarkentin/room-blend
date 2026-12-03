'use strict';
const { port } = require('./helpers/ports');
// Holiday songs dress the TV: a Christmas song gets a Christmas scene, Christmas colours and a festive glow round the artwork, and
// the screen goes back to the everyday scenes when an ordinary song plays. Screenshots land in a temp folder for a look by eye.
const http = require('http'), os = require('os'), path = require('path'), fs = require('fs');
const assert = require('assert');
const { spawn } = require('child_process');
const { chromium } = require('playwright');
const PORT = port(4931), APP = 'http://127.0.0.1:' + PORT;
let passed = 0; const ok = (s) => { passed++; console.log('  ok  ' + s); };
const until = async (fn, ms = 10000, what = 'x') => { const t0 = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error('timeout: ' + what); await new Promise((r) => setTimeout(r, 100)); } };

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-holiday-'));
  const env = Object.assign({}, process.env, { PORT, SETTLE_DEFAULT_S: '0', DATA_DIR: tmp }); delete env.DATABASE_URL;
  const srv = spawn('node', ['server.js'], { cwd: __dirname + '/..', env, stdio: ['ignore', 'ignore', 'inherit'] });
  await until(() => new Promise((r) => http.get(APP, () => r(true)).on('error', () => r(false))), 8000, 'server up');
  const browser = await chromium.launch(); const errors = [];
  try {
    const host = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
    host.on('pageerror', (e) => errors.push(e.message));
    await host.goto(APP); await host.click('#start-room'); await host.waitForURL(/\/host\/[A-Z0-9]{5}$/);
    await host.click('#tabbtn-guests');
    await host.locator('details:has(#add-form) > summary').click();
    await host.fill('#g-name', 'Holly'); await host.click('#picker [data-g="christmas"]'); await host.click('#add-form button[type=submit]');
    await until(async () => (await host.textContent('#now-title')).trim().length > 0, 12000, 'first song');
    await host.click('#tv-mode');
    const view = await until(async () => {
      const v = await host.evaluate(() => ({ scene: document.querySelector('#tv-cast-canvas').dataset.scene, holiday: document.querySelector('#tv-cast-canvas').dataset.holiday,
        christmas: document.querySelector('.tv-cast').classList.contains('is-christmas'), bg: getComputedStyle(document.querySelector('.tv-cast')).getPropertyValue('--cast-bg').trim() }));
      return v.scene && v.holiday ? v : null;
    }, 8000, 'holiday scene');
    assert.ok((await host.evaluate(() => window.CastScenes.HOLIDAY_NAMES.christmas)).includes(view.scene), JSON.stringify(view));
    assert.strictEqual(view.holiday, 'christmas'); assert.ok(view.christmas);
    ok('a Christmas song gets a Christmas scene (' + view.scene + ') and the Christmas trim');
    const scenes = new Set([view.scene]);
    const nextSong = async () => {
      await host.keyboard.press('Escape');
      const before = (await host.textContent('#now-title')).trim();
      await host.click('#btn-next'); await until(async () => (await host.textContent('#now-title')).trim() !== before, 8000, 'next song');
      await host.click('#tv-mode');
      return until(async () => host.evaluate(() => { const c = document.querySelector('#tv-cast-canvas'); return { scene: c.dataset.scene, holiday: c.dataset.holiday || '', christmas: document.querySelector('.tv-cast').classList.contains('is-christmas') }; }), 4000, 'scene');
    };
    for (let i = 0; i < 3; i++) {
      await host.waitForTimeout(1500); await host.screenshot({ path: path.join(tmp, 'christmas-' + i + '.png') });
      scenes.add((await nextSong()).scene);
    }
    assert.ok([...scenes].every((s) => ['snowfall', 'lights', 'tree'].includes(s)) && scenes.size >= 2, [...scenes].join(', '));
    ok('Christmas songs move between the Christmas scenes (' + [...scenes].join(', ') + ') and never show an everyday one');

    // The Christmas fan leaves and a rock fan arrives: the screen goes back to the everyday look.
    await host.keyboard.press('Escape');
    await host.click('#tabbtn-guests');
    const addDetails = host.locator('details:has(#add-form)');
    if (!(await addDetails.evaluate((el) => el.open))) await addDetails.locator('summary').click();
    await host.fill('#g-name', 'Rocky'); await host.click('#picker [data-g="rock"]'); await host.click('#add-form button[type=submit]');
    await until(async () => (await host.textContent('body')).includes('Rocky'), 8000, 'rock fan joined');
    await host.locator('li.guest', { hasText: 'Holly' }).getByRole('button', { name: 'Remove' }).click();
    await until(async () => !(await host.locator('li.guest', { hasText: 'Holly' }).count()), 8000, 'christmas fan removed');
    let v = null;
    for (let i = 0; i < 3 && !(v && !v.holiday); i++) v = await nextSong();
    assert.ok(v && !v.holiday && !v.christmas && (await host.evaluate((s) => window.CastScenes.NAMES.includes(s), v.scene)), JSON.stringify(v));
    ok('when the Christmas fan leaves, ordinary songs bring back the everyday scenes (' + v.scene + ') and colours');
    console.log('  --  screenshots in ' + tmp);
  } catch (e) {
    console.error('FAILED:', e.message); await browser.close(); srv.kill(); process.exit(1);
  }
  await browser.close(); srv.kill();
  if (errors.length) { console.error('page errors', errors); process.exit(1); }
  console.log(passed + ' checks passed');
})();
