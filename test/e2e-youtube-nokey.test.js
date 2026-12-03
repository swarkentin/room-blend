'use strict';
const { port } = require('./helpers/ports');
// YouTube with no Google key: the host starts at once, the room chooses only songs whose video is known, songs other rooms
// confirmed are offered, and a pasted YouTube playlist (listed by the player, named through oEmbed) plays by its own videos.
// A fake YouTube (player script and oEmbed) and an in-memory database stand in for the real ones.
const http = require('http'), os = require('os'), path = require('path'), fs = require('fs');
const assert = require('assert');
const { spawn } = require('child_process');
const { chromium } = require('playwright');
const APP_PORT = port(4921), YT_PORT = port(4922), APP = 'http://127.0.0.1:' + APP_PORT, YT = 'http://127.0.0.1:' + YT_PORT;
let passed = 0; const ok = (s) => { passed++; console.log('  ok  ' + s); };
const until = async (fn, ms = 10000, what = 'x') => { const t0 = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error('timeout: ' + what); await new Promise((r) => setTimeout(r, 100)); } };

// The pasted playlist: three songs, one private video, and one that is not a song.
const PLAYLIST = 'PLfakeNoKey0123456789';
const VIDEOS = {
  plA0aaaaaaa: { title: 'Ora Quintet - Blue Lantern (Official Audio)', author_name: 'Ora Quintet' },
  plB0bbbbbbb: { title: 'Night Ferry', author_name: 'Ora Quintet - Topic' },
  plC0ccccccc: { title: 'Grimhold - Iron Tide', author_name: 'GrimholdVEVO' },
  plE0eeeeeee: { title: 'Ten hours of rain sounds', author_name: 'Sleepy Channel' },
};
const IDS = ['plA0aaaaaaa', 'plB0bbbbbbb', 'plP0ppppppp', 'plC0ccccccc', 'plE0eeeeeee'];
const IFRAME_API = `
window.__ytLog = [];
window.YT = { Player: function (el, opts) {
  var self = this, list = opts.playerVars && opts.playerVars.list;
  if (!list) window.__ytPlayer = self;
  setTimeout(function () { opts.events.onReady({}); }, 20);
  self.getPlaylist = function () { return list === ${JSON.stringify(PLAYLIST)} ? ${JSON.stringify(IDS)} : null; };
  self.loadVideoById = function (v) { window.__ytLog.push(v); setTimeout(function () { opts.events.onStateChange({ data: 1 }); }, 30); };
  self.pauseVideo = function () {}; self.playVideo = function () {}; self.stopVideo = function () {};
  self.getCurrentTime = function () { return 10; }; self.getDuration = function () { return 180; };
} };
setTimeout(function () { if (window.onYouTubeIframeAPIReady) window.onYouTubeIframeAPIReady(); }, 10);`;
const log = { oembed: 0, dataApi: 0 };
const yt = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/iframe_api') { res.writeHead(200, { 'Content-Type': 'application/javascript' }); return res.end(IFRAME_API); }
  if (u.pathname === '/oembed') {
    log.oembed++;
    const v = VIDEOS[(u.searchParams.get('url') || '').split('v=')[1]];
    if (!v) { res.writeHead(401); return res.end('Unauthorized'); }
    res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify(v));
  }
  if (u.pathname.startsWith('/youtube/v3/')) log.dataApi++;
  res.writeHead(404); res.end();
});

(async () => {
  await new Promise((r) => yt.listen(YT_PORT, '127.0.0.1', r));
  const env = Object.assign({}, process.env, {
    PORT: APP_PORT, SETTLE_DEFAULT_S: '0', SPOTIFY_CLIENT_ID: '', DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'rb-nokey-')), DATABASE_URL: 'memory://e2e-nokey',
    SESSION_SECRET: 'test-secret-for-nokey-0123456789abcdef', YOUTUBE_API_BASE: YT + '/youtube/v3', YOUTUBE_IFRAME_URL: YT + '/iframe_api',
    YOUTUBE_OEMBED_URL: YT + '/oembed', MUSICBRAINZ_SEARCH_DISABLED: '1',
  });
  const srv = spawn('node', ['server.js'], { cwd: __dirname + '/..', env, stdio: ['ignore', 'ignore', 'inherit'] });
  await until(() => new Promise((r) => http.get(APP, () => r(true)).on('error', () => r(false))), 8000, 'server up');
  const browser = await chromium.launch(); const errors = [];
  try {
    // Two other rooms have played one song's video, so the shared catalogue knows it.
    const api = (method, p, body, headers) => new Promise((resolve, reject) => {
      const data = body ? JSON.stringify(body) : null;
      const q = http.request(APP + p, { method, headers: Object.assign(data ? { 'Content-Type': 'application/json' } : {}, headers || {}) }, (r) => { let b = ''; r.on('data', (d) => b += d); r.on('end', () => resolve({ status: r.statusCode, json: b ? JSON.parse(b) : null })); });
      q.on('error', reject); if (data) q.write(data); q.end();
    });
    for (let i = 0; i < 2; i++) {
      const room = (await api('POST', '/api/rooms')).json;
      assert.strictEqual((await api('POST', '/api/catalog/feedback', { id: 'kn0wnVideo1', ok: true, key: 'harbour lights|ora quintet' }, { 'x-room-code': room.code, 'x-host-key': room.hostKey })).status, 200);
    }

    const ctx = await browser.newContext({ viewport: { width: 1200, height: 1100 } });
    const host = await ctx.newPage();
    host.on('pageerror', (e) => errors.push(e.message));
    await host.route(/^https:\/\//, (r) => r.abort());
    await host.goto(APP); await host.click('#start-room'); await host.waitForURL(/\/host\/[A-Z0-9]{5}$/);
    const code = host.url().split('/').pop();

    // ---- start with no key ----
    // A new room is already on YouTube: the Now playing card offers the one step it needs.
    await host.waitForSelector('#next-start');
    assert.ok(/YouTube is ready, no setup needed/.test(await host.textContent('#now-next')));
    assert.ok(/no setup needed/.test(await host.textContent('#sp')));
    await host.click('#next-start');
    await host.waitForFunction(() => /Playing through YouTube, without a key/.test(document.querySelector('#sp').textContent), null, { timeout: 10000 });
    await until(async () => /Invite friends/.test(await host.textContent('#now-next')), 6000, 'the next step is inviting friends');
    ok('a new room starts on YouTube; "Start the music" in the Now playing card starts it, and the next step becomes inviting friends');
    // The host's live view: the first message of the room's event stream.
    const snap = async () => host.evaluate(async (c) => {
      const r = await fetch('/api/rooms/' + c + '/events?key=' + window.RoomBlendHost.headers['x-host-key']); const rd = r.body.getReader();
      let text = ''; while (!/data: .*\n/.test(text)) { const { value } = await rd.read(); text += new TextDecoder().decode(value); }
      rd.cancel(); return JSON.parse(text.match(/data: (.*)\n/)[1]);
    }, code);
    const houseOf = async () => host.evaluate(async (c) => (await (await fetch('/api/rooms/' + c + '/host/house', { headers: window.RoomBlendHost.headers })).json()).house, code);
    await until(async () => (await snap()).knownOnly === true, 6000, 'room told: known videos only');
    ok('with no key, YouTube starts at once and the room chooses only songs with a known video');

    // ---- songs other rooms confirmed are offered ----
    const byArtist = await host.evaluate(() => window.Providers.get('youtube').artistTracks('Ora Quintet', 'jazz'));
    assert.deepStrictEqual(byArtist.map((t) => [t.title, t.artist, t.id]), [['Harbour Lights', 'Ora Quintet', 'kn0wnVideo1']]);
    ok("a song other rooms have confirmed is offered with its video, with no YouTube search");

    // ---- paste a YouTube playlist ----
    await host.click('#tabbtn-music'); await host.check('#house-use-playlist');
    await host.click('#playlists details.pl-yt > summary');
    await host.fill('#pl-yt-link', 'not a link'); await host.click('#pl-yt-import');
    await until(async () => /does not look like a YouTube playlist/.test(await host.textContent('#pl-yt-msg')), 4000, 'bad link refused');
    await host.fill('#pl-yt-link', 'https://www.youtube.com/playlist?list=' + PLAYLIST);
    await host.click('#pl-yt-import');
    await until(async () => /Added 3 songs/.test(await host.textContent('#pl-yt-msg')), 15000, 'imported');
    assert.ok(/Left out 2/.test(await host.textContent('#pl-yt-msg')), await host.textContent('#pl-yt-msg'));
    const titles = await host.$$eval('#pl-songs li .sr-title', (els) => els.map((e) => e.textContent));
    assert.deepStrictEqual(titles, ['Blue Lantern', 'Night Ferry', 'Iron Tide']);
    const metas = await host.$$eval('#pl-songs li .sr-meta', (els) => els.map((e) => e.textContent));
    assert.deepStrictEqual(metas, ['Ora Quintet', 'Ora Quintet', 'Grimhold'], 'artists from "Artist - Title", a "- Topic" channel and a VEVO channel');
    ok('a pasted YouTube playlist is read with no key: songs named from their titles, the unavailable and non-songs left out');

    // ---- play it ----
    // nothing to press: the imported songs save themselves, and "Play a playlist" is already chosen
    await until(async () => /Saved/.test(await host.textContent('#pl-status')), 8000, 'saved');
    await until(async () => (await host.evaluate(() => window.__ytLog)).some((v) => ['plA0aaaaaaa', 'plB0bbbbbbb', 'plC0ccccccc'].includes(v)), 15000, 'a playlist video plays');
    const played = await host.evaluate(() => window.__ytLog);
    assert.ok(played.every((v) => /^(pl[ABC]0|kn0wn)/.test(v)), 'only known videos are loaded: ' + played.join(', '));
    const house = await houseOf();
    assert.ok(house.playlist.songs.every((x) => /^pl[ABC]0/.test(x.yt)), 'each song keeps its video id');
    assert.strictEqual(log.dataApi, 0, 'the YouTube Data API was never called');
    ok('the playlist plays by its own videos, and the YouTube Data API is never called');

    assert.deepStrictEqual(errors, [], 'no browser errors: ' + errors.join(' | ')); ok('no browser errors');
    console.log('\n' + passed + ' checks passed');
  } catch (e) {
    console.error('\nFAILED:', e.stack || e.message); process.exitCode = 1;
  } finally { await browser.close(); srv.kill(); yt.close(); }
})();
