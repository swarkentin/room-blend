'use strict';
// Optional host accounts: keeping a room, "My rooms", reclaiming on another device, and one account counting as one catalogue voter.
// A fake auth provider stands in for Neon Auth: the cookie "neon-auth=<id>" signs that user in.
process.env.DATABASE_URL = 'memory://accounts-test';
process.env.SESSION_SECRET = 'test-secret-for-accounts-0123456789abcdef';
// This suite creates more rooms than the production per-IP hourly allowance.
process.env.ROOMS_PER_IP_HOUR = '40';
process.env.MAX_KEPT_ROOMS = '3';
const http = require('http');
const assert = require('assert');
const App = require('../server.js');
const { rooms, store } = App;

let base, passed = 0;
const ok = (n) => { passed++; console.log('  ok  ' + n); };
function req(method, p, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const data = body === undefined || body === null ? null : JSON.stringify(body);
    const r = http.request(base + p, { method, headers: Object.assign(data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {}, headers) }, (res) => {
      const c = []; res.on('data', (d) => c.push(d));
      res.on('end', () => { const t = Buffer.concat(c).toString(); let j = null; try { j = JSON.parse(t); } catch (e) { /* not json */ } resolve({ status: res.statusCode, json: j, text: t }); });
    });
    r.on('error', reject); if (data) r.write(data); r.end();
  });
}
const as = (id) => ({ cookie: 'neon-auth=' + id });
const fakeAuth = { enabled: true, provider: 'fake', async userFromRequest(r) { const m = /neon-auth=([\w-]+)/.exec(r.headers.cookie || ''); return m ? { id: m[1], email: m[1] + '@x.test', name: m[1] } : null; }, async handle() { return false; } };
const newRoom = async (who) => { const r = (await req('POST', '/api/rooms', undefined, who ? as(who) : {})).json; return { code: r.code, H: { 'x-host-key': r.hostKey }, hostKey: r.hostKey }; };

(async () => {
  await new Promise((r) => App.server.listen(0, '127.0.0.1', r));
  base = 'http://127.0.0.1:' + App.server.address().port;
  console.log('Host account tests against ' + base);
  assert.strictEqual(await App.startDb(), true);

  // ---- off by default ----
  assert.strictEqual(App.CLIENT_CONFIG.auth, false);
  assert.strictEqual((await req('GET', '/api/me')).status, 404);
  const r0 = await newRoom();
  assert.strictEqual((await req('POST', `/api/rooms/${r0.code}/host/claim`, {}, { ...r0.H, ...as('ann') })).status, 404);
  ok('without a provider, accounts are simply absent');

  App.setAuthForTest(fakeAuth);
  assert.strictEqual(App.CLIENT_CONFIG.auth, true);
  assert.strictEqual((await req('GET', '/api/me')).json.user, null);
  assert.strictEqual((await req('GET', '/api/me', null, as('ann'))).json.user.id, 'ann');
  assert.strictEqual((await req('GET', '/api/me/rooms')).status, 401);

  // ---- automatic ownership on creation ----
  const automatic = await newRoom('ann');
  assert.strictEqual(rooms.get(automatic.code).ownerUserId, 'ann');
  assert.ok((await req('GET', '/api/me/rooms', null, as('ann'))).json.rooms.some((r) => r.code === automatic.code));
  const crossSite = await req('POST', '/api/rooms', undefined, { ...as('ann'), origin: 'https://evil.example' });
  assert.strictEqual(rooms.get(crossSite.json.code).ownerUserId, null, 'a cross-site room creation cannot attach the signed-in account');
  ok('rooms created while signed in are automatically kept; cross-site creation stays anonymous');

  // ---- claim ----
  const a = await newRoom();
  const c = (code, H, who, method = 'POST', extra = {}) => req(method, `/api/rooms/${code}/host/claim`, method === 'POST' ? {} : undefined, { ...H, ...(who ? as(who) : {}), ...extra });
  assert.strictEqual((await c(a.code, a.H, null)).status, 401, 'signed-out host cannot claim');
  assert.strictEqual((await c(a.code, { 'x-host-key': 'wrong' }, 'ann')).status, 401, 'a guess at the host key is refused');
  assert.strictEqual((await c(a.code, a.H, 'ann', 'POST', { origin: 'https://evil.example' })).status, 403, 'cross-site claims are refused');
  assert.strictEqual(rooms.get(a.code).ownerUserId, null);
  const claimed = await c(a.code, a.H, 'ann');
  assert.strictEqual(claimed.status, 200); assert.strictEqual(claimed.json.owned, true);
  assert.strictEqual(rooms.get(a.code).ownerUserId, 'ann');
  assert.strictEqual((await store.loadRooms(0)).find((r) => r.code === a.code).ownerUserId, 'ann', 'claim is durable before success is returned');
  assert.strictEqual((await c(a.code, a.H, 'ann', 'POST', { origin: base })).status, 200, 'same-origin and idempotent');
  assert.strictEqual((await c(a.code, a.H, 'bob')).status, 409, 'a room belongs to one account');
  assert.strictEqual((await c(a.code, a.H, 'bob', 'DELETE')).status, 409, 'and only its owner can release it');
  ok('claiming needs the host key and a session, and is exclusive');

  // ---- my rooms ----
  const a2 = await newRoom(); await c(a2.code, a2.H, 'ann');
  const bobs = await newRoom(); await c(bobs.code, bobs.H, 'bob');
  const mine = (await req('GET', '/api/me/rooms', null, as('ann'))).json.rooms;
  assert.deepStrictEqual(mine.map((r) => r.code).sort(), [a.code, a2.code, automatic.code].sort());
  assert.ok(mine.every((r) => r.expiresAt === null), 'kept rooms show no end date: they stay until let go');
  ok('"My rooms" lists only the signed-in account\'s rooms');

  // ---- remote host console ----
  const ownedRoom = rooms.get(a.code);
  ownedRoom.addGuest('Ann', ['rock'], { immediate: true });
  const remotePath = '/api/me/rooms/' + a.code + '/remote';
  assert.strictEqual((await req('GET', remotePath)).status, 401, 'remote state requires a signed-in owner');
  assert.strictEqual((await req('GET', remotePath, null, as('bob'))).status, 404, 'other accounts cannot see the room remote');
  const remoteState = await req('GET', remotePath, null, as('ann'));
  assert.strictEqual(remoteState.status, 200);
  assert.strictEqual(remoteState.json.connected, false, 'the remote reports when the playback station is offline');
  assert.strictEqual(Object.prototype.hasOwnProperty.call(remoteState.json.state, 'restoreToken'), false, 'the remote never receives the playback host restore receipt');
  assert.strictEqual((await req('POST', remotePath, { action: 'skip' }, { ...as('ann'), origin: 'https://evil.example' })).status, 403);
  const requested = await req('POST', remotePath, { action: 'request', title: 'Remote song', artist: 'Remote artist' }, { ...as('ann'), origin: base });
  assert.strictEqual(requested.status, 200);
  assert.ok(ownedRoom.requestQueue.some((q) => q.title === 'Remote song' && q.artist === 'Remote artist'));
  const beforeRemoteSkip = ownedRoom.version;
  assert.strictEqual((await req('POST', remotePath, { action: 'skip' }, { ...as('ann'), origin: base })).status, 200);
  assert.ok(ownedRoom.version > beforeRemoteSkip, 'skip advances the shared room state');
  const paused = await req('POST', remotePath, { action: 'pause' }, { ...as('ann'), origin: base });
  assert.strictEqual(paused.status, 200);
  const command = ownedRoom.remoteCommand;
  assert.strictEqual(command.action, 'pause');
  await req('POST', '/api/rooms/' + a.code + '/host/player', { event: 'remote-ack', commandId: command.id, paused: true }, a.H);
  assert.strictEqual(ownedRoom.remotePaused, true);
  assert.strictEqual(ownedRoom.remoteCommand, null);
  ok('the room owner can remotely add songs and pause the playback station, without reclaiming its host key');

  // ---- reclaim ----
  const rc = (code, who, body = {}, extra = {}) => req('POST', `/api/me/rooms/${code}/reclaim`, body, { ...(who ? as(who) : {}), ...extra });
  assert.strictEqual((await rc(a.code, null)).status, 401);
  assert.strictEqual((await rc(a.code, 'bob')).status, 404, 'someone else\'s room looks absent');
  assert.strictEqual((await rc(a.code, 'ann', {}, { origin: 'https://evil.example' })).status, 403);
  const same = (await rc(a.code, 'ann')).json;
  assert.strictEqual(same.hostKey, a.hostKey, 'a plain reclaim returns the existing key');
  assert.strictEqual((await req('GET', `/api/rooms/${a.code}/host/snapshot`, undefined, { 'x-host-key': same.hostKey })).status, 200);
  const rot = (await rc(a.code, 'ann', { rotate: true })).json;
  assert.ok(rot.hostKey && rot.hostKey !== a.hostKey);
  assert.strictEqual((await req('GET', `/api/rooms/${a.code}/host/snapshot`, undefined, a.H)).status, 401, 'the old key stops working');
  assert.strictEqual((await req('GET', `/api/rooms/${a.code}/host/snapshot`, undefined, { 'x-host-key': rot.hostKey })).status, 200);
  assert.strictEqual(await App.flushRooms(), true);
  assert.strictEqual((await store.loadRooms(0)).find((r) => r.code === a.code).hostKey, rot.hostKey, 'rotated key is durable');
  await App.restartForTest();
  assert.strictEqual(rooms.get(a.code).hostKey, rot.hostKey, 'the new key survives a restart');
  assert.strictEqual(rooms.get(a.code).ownerUserId, 'ann', 'so does ownership');
  assert.strictEqual(rooms.get(a.code).recoveryNeeded, false, 'and the checkpoint was re-encrypted under the new key');
  ok('reclaim returns the key; rotating replaces it durably');

  // ---- longer life for kept rooms ----
  const anon = await newRoom();
  assert.strictEqual(await App.flushRooms(), true);
  const old = Date.now() - 2 * 86400000;
  for (const r of await store.loadRooms(0)) if ([a.code, anon.code].includes(r.code)) await store.upsertRoom({ ...r, touchedAt: old });
  await App.restartForTest();
  assert.ok(rooms.has(a.code), 'a kept room outlives the 24-hour limit');
  assert.ok(!rooms.has(anon.code), 'an anonymous room does not');
  for (const r of await store.loadRooms(0)) if (r.code === a.code) await store.upsertRoom({ ...r, touchedAt: Date.now() - 400 * 86400000 });
  await App.restartForTest();
  assert.ok(rooms.has(a.code), 'a kept room is still there a year later: it stays until the host lets it go');
  assert.strictEqual((await req('GET', '/api/me/rooms', null, as('ann'))).json.rooms.find((r) => r.code === a.code).expiresAt, null);
  ok('kept rooms stay until let go; anonymous rooms last 24 hours');

  // ---- release ----
  assert.strictEqual((await c(a.code, { 'x-host-key': rot.hostKey }, 'ann', 'DELETE')).json.owned, false);
  assert.strictEqual(rooms.get(a.code).ownerUserId, null);
  assert.strictEqual((await req('GET', '/api/me/rooms', null, as('ann'))).json.rooms.some((r) => r.code === a.code), false);
  ok('releasing a room removes it from the account');

  // ---- catalogue: one account is one voter ----
  const v = 'abcDEF12345', key = 'some song|some artist';
  const fb = (room, who) => req('POST', '/api/catalog/feedback', { id: v, ok: true, key }, { 'x-room-code': room.code, 'x-host-key': room.hostKey, ...(who ? as(who) : {}) });
  const lookup = async (room) => (await req('POST', '/api/catalog/get', { searches: [key] }, { 'x-room-code': room.code, 'x-host-key': room.hostKey })).json.searches[key];
  const k1 = await newRoom(), k2 = await newRoom(), k3 = await newRoom();
  for (const r of [k1, k2]) await c(r.code, r.H, 'carol');
  await c(k3.code, k3.H, 'dave');
  await fb(k1); await fb(k2);
  assert.strictEqual(await lookup(k1), undefined, 'two rooms of one account are one voter: no quorum');
  await fb(k3);
  assert.deepStrictEqual(await lookup(k1), [v], 'a second account confirms it');
  ok('catalogue votes count per account, not per room');

  // ---- house playlists: a library kept by the account ----
  await new Promise((r) => setTimeout(r, 3000)); // let this visitor's request allowance refill (60 at once, 20 a second)
  const P = '/api/me/playlists';
  assert.strictEqual((await req('GET', P)).status, 401, 'signed out: sign in first');
  assert.deepStrictEqual((await req('GET', P, null, as('pam'))).json, { playlists: [] });
  const tracks = [{ title: 'Schism', artist: 'TOOL', id: 'dz:1', artwork: 'https://e-cdns-images.dzcdn.net/images/cover/a/250x250.jpg', duration: 403 }, { title: 'So What', artist: 'Miles Davis', genres: ['jazz'] }, { title: '', artist: 'junk' }];
  assert.strictEqual((await req('POST', P, { name: 'Patio', songs: tracks }, { ...as('pam'), origin: 'https://evil.example' })).status, 403, 'cross-site writes are refused');
  const made = await req('POST', P, { name: 'Friday patio', songs: tracks }, as('pam'));
  assert.strictEqual(made.status, 201); assert.strictEqual(made.json.playlist.count, 2, 'junk songs are dropped');
  const plId = made.json.playlist.id;
  const empty = await req('POST', P, { name: '' }, as('pam'));
  assert.strictEqual(empty.status, 201); assert.deepStrictEqual([empty.json.playlist.name, empty.json.playlist.count], ['House playlist', 0], 'a new, empty playlist gets a default name');
  const got = (await req('GET', P + '/' + plId, null, as('pam'))).json.playlist;
  assert.deepStrictEqual(got.songs.map((x) => x.title), ['Schism', 'So What']); assert.strictEqual(got.songs[0].id, 'dz:1');
  assert.strictEqual((await req('GET', P + '/' + plId, null, as('quin'))).status, 404, "another account cannot see it");
  assert.strictEqual((await req('PUT', P + '/' + plId, { name: 'Stolen', songs: [] }, as('quin'))).status, 404, 'or change it');
  const renamed = await req('PUT', P + '/' + plId, { name: 'Friday patio, late', songs: [...tracks, { title: 'Hurt', artist: 'Johnny Cash' }] }, as('pam'));
  assert.strictEqual(renamed.status, 200); assert.strictEqual(renamed.json.playlist.count, 3);
  assert.deepStrictEqual((await req('GET', P, null, as('pam'))).json.playlists.map((x) => x.name), ['Friday patio, late', 'House playlist']);
  assert.strictEqual((await req('GET', P + '/nope', null, as('pam'))).status, 404);
  assert.strictEqual((await req('DELETE', P + '/' + empty.json.playlist.id, null, as('quin'))).status, 404);
  assert.strictEqual((await req('DELETE', P + '/' + empty.json.playlist.id, null, as('pam'))).status, 200);
  assert.strictEqual((await req('GET', P, null, as('pam'))).json.playlists.length, 1);
  ok('house playlists: an account keeps a library of them, private to it, created, renamed, refilled and deleted');

  // Saving a song from Now playing or the Played list adds to the end of a playlist, leaving out songs it already has.
  const add = await req('POST', P + '/' + plId + '/songs', { songs: [{ title: 'hurt', artist: 'JOHNNY CASH' }, { title: 'Creep', artist: 'Radiohead', yt: 'XFkzRNyygfk' }] }, as('pam'));
  assert.strictEqual(add.status, 200); assert.strictEqual(add.json.added, 1);
  assert.deepStrictEqual(add.json.playlist.songs.map((x) => x.title), ['Schism', 'So What', 'Hurt', 'Creep']);
  assert.strictEqual((await req('GET', P + '/' + plId, null, as('pam'))).json.playlist.songs[3].yt, 'XFkzRNyygfk');
  assert.strictEqual((await req('POST', P + '/' + plId + '/songs', { songs: [{ title: 'X', artist: 'Y' }] }, as('quin'))).status, 404, 'not into another account’s playlist');
  assert.strictEqual((await req('POST', P + '/' + plId + '/songs', { songs: [{ title: 'X', artist: 'Y' }] }, { ...as('pam'), origin: 'https://evil.example' })).status, 403);
  await req('PUT', P + '/' + plId, { name: 'Friday patio, late', songs: [...tracks, { title: 'Hurt', artist: 'Johnny Cash' }] }, as('pam'));
  ok('a song saved while listening goes on the end of a playlist, once, and only into the account’s own');

  // A playlist from the library goes into a room: the room keeps its own copy, and the host view carries only its summary.
  const pr = await newRoom('pam');
  const full = (await req('GET', P + '/' + plId, null, as('pam'))).json.playlist;
  assert.strictEqual((await req('POST', `/api/rooms/${pr.code}/host/house`, { enabled: true, only: true, playlist: { id: full.id, name: full.name, songs: full.songs } }, pr.H)).status, 200);
  const house = (await req('GET', `/api/rooms/${pr.code}/host/house`, null, pr.H)).json.house;
  assert.strictEqual(house.playlist.id, plId); assert.strictEqual(house.playlist.songs.length, 3); assert.strictEqual(house.only, true);
  assert.strictEqual((await req('GET', `/api/rooms/${pr.code}/host/house`)).status, 401, 'only the host reads it');
  const hv = rooms.get(pr.code).hostView();
  assert.deepStrictEqual(hv.house.playlist, { id: plId, name: 'Friday patio, late', count: 3 });
  assert.ok(['Schism', 'So What', 'Hurt'].includes(hv.now.track.title), 'the room plays from the playlist: ' + hv.now.track.title);
  ok('a library playlist set on a room plays from it; the host reads the whole list, the live view carries only its name and size');

  // ---- an account keeps only so many rooms (MAX_KEPT_ROOMS, 3 here) ----
  const capRooms = [];
  for (let i = 0; i < 4; i++) capRooms.push(await newRoom('cap'));
  const capKept = (await req('GET', '/api/me/rooms', null, as('cap'))).json.rooms.map((r) => r.code);
  assert.strictEqual(capKept.length, 3, 'a fourth room made while signed in is not kept');
  const extra = capRooms.find((r) => !capKept.includes(r.code));
  const refused = await req('POST', `/api/rooms/${extra.code}/host/claim`, {}, { ...extra.H, ...as('cap') });
  assert.strictEqual(refused.status, 409); assert.ok(/You keep 3 rooms already/.test(refused.json.error));
  await req('DELETE', `/api/rooms/${capRooms[0].code}/host/claim`, undefined, { ...capRooms[0].H, ...as('cap') });
  assert.strictEqual((await req('POST', `/api/rooms/${extra.code}/host/claim`, {}, { ...extra.H, ...as('cap') })).json.owned, true);
  ok('an account keeps at most MAX_KEPT_ROOMS rooms; letting one go makes room for another');

  console.log(`\n${passed} account tests passed`);
  App.server.close(); setTimeout(() => process.exit(0), 50).unref();
})().catch((e) => { console.error(e); process.exit(1); });
