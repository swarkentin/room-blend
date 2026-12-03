'use strict';
// Room Blend server. Node 22+. The only runtime dependency is `pg`, and only when DATABASE_URL is set.
//   PORT                 default 3000
//   SPOTIFY_CLIENT_ID    from your Spotify developer app (public value, PKCE needs no secret)
//   PUBLIC_URL           optional. Address friends should open, e.g. https://roomblend.example.com.
//                        Default: whatever address the host's browser used.
//   TRUST_PROXY          set to 1 when running behind a proxy/platform (Render, Fly, Cloudflare...) so
//                        per-visitor limits use the real client IP
//   MAX_ROOMS            total rooms kept at once (default 2000)
//   ROOMS_PER_IP_HOUR    new rooms one visitor may start per hour (default 8)
//   DATABASE_URL         Postgres connection string (a Neon pooled URL works). When set, rooms (with encrypted checkpoints), the shared YouTube
//                        catalogue and the artist-genre cache live in Postgres instead of rooms.json. See docs/DATABASE.md
//   DATABASE_POOL_MAX    most simultaneous database connections (default 5; Neon's free tier is happy with that)
//   CATALOG_MEMORY=1     serve the shared YouTube catalogue from memory without a database (development and tests)
//   CATALOG_QUORUM       how many different rooms must have played a video for a song before it is shared as that song's answer (default 2)
//   DATA_DIR             where room identities are kept across restarts when there is no database (default ./data)
//   SESSION_SECRET       signs the receipts a host's browser uses to restore its room after a restart (set it on Render)
//   RESTORE_DAYS         how long after the host last opened a room it can still be restored (default 30)
//   MUSICBRAINZ_SEARCH_DISABLED=1 to keep artist/song searches local, with no Deezer or MusicBrainz (offline or test use)
//   SEARCH_PROVIDER=musicbrainz to search MusicBrainz instead of Deezer (default deezer; MusicBrainz is the fallback either way)
//   LOG_LEVEL            debug, info (default), warn, error or silent. JSON lines; info to stdout, warn and error to stderr
//   STATUS_KEY           secret for GET /status?key=... (counts, timings, memory). Without it /status answers only on this machine
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const Engine = require('./lib/engine');
const { Room, rid, cleanPlaylist, cleanPlaylistName, MAX_PLAYLIST } = require('./lib/room');
const L = require('./lib/log');
const { createClient } = require('./lib/musicbrainz');
const Deezer = require('./lib/deezer');
const Restore = require('./lib/restore');
const { createStore } = require('./lib/store');
const Recap = require('./lib/recap');
const { createCatalog, voterFor, voterForUser } = require('./lib/ytcatalog');
const { createAuth } = require('./lib/auth');
const { createSharedPool } = require('./lib/sharedpool');

const PORT = Number(process.env.PORT || 3000);
// Changes on every server process start, including deployments that do not provide a commit SHA.
const BUILD_ID = process.env.RENDER_GIT_COMMIT || process.env.SOURCE_VERSION || (Date.now().toString(36) + '-' + process.pid.toString(36));
const PUBLIC_URL = (process.env.PUBLIC_URL || '').replace(/\/$/, '');
const TRUST_PROXY = /^(1|true|yes)$/i.test(process.env.TRUST_PROXY || '');
const ROOMS_PER_IP_HOUR = Number(process.env.ROOMS_PER_IP_HOUR || 8);
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const PUBLIC_DIR = path.join(__dirname, 'public');
const ROOM_TTL_MS = 24 * 3600 * 1000;
// A room kept by a signed-in host stays until the host lets it go. OWNED_ROOM_DAYS (optional) instead ends it that many days after its last use.
const OWNED_ROOM_DAYS = Math.max(0, Math.floor(Number(process.env.OWNED_ROOM_DAYS) || 0));
const OWNED_ROOM_TTL_MS = OWNED_ROOM_DAYS ? OWNED_ROOM_DAYS * 24 * 3600 * 1000 : Infinity;
const ttlFor = (ownerUserId) => (ownerUserId ? OWNED_ROOM_TTL_MS : ROOM_TTL_MS);
// Kept rooms never expire on their own, so one account may keep only so many.
const MAX_KEPT_ROOMS = Math.max(1, Number(process.env.MAX_KEPT_ROOMS) || 50);
const keptBy = (userId) => { let n = 0; for (const r of rooms.values()) if (r.ownerUserId === userId) n++; return n; };
const MAX_ROOMS = Number(process.env.MAX_ROOMS || 2000);

// Storage (lib/store.js): Postgres when DATABASE_URL is set, otherwise memory plus the rooms.json file below.
const store = createStore();
const USE_DB = store.persistent;
const catalog = createCatalog({ store, quorum: Number(process.env.CATALOG_QUORUM) || 2 });
const CATALOG_ON = USE_DB || process.env.CATALOG_MEMORY === '1';
// Deeper pages of each service's genre searches, found by one room and used by all (lib/sharedpool.js).
const sharedPool = createSharedPool({ store, log: L });
let dbReady = !USE_DB; // true once migrations ran and rooms were loaded
const BOOT_AT = Date.now();
// While the database is still loading rooms after a start (Neon can take seconds to wake), room requests wait for it and then get
// a 503 rather than "room not found": a 404 makes a host's page restore the room from its own browser checkpoint, which may be
// older than the database's, and the database copy is then skipped. After this long without a database, hosts' browsers may
// restore rooms as they did before.
const DB_WAIT_MS = Number(process.env.DB_WAIT_MS) || 90 * 1000;
// Accounts (lib/auth.js). Optional, for hosts only. Off unless AUTH_PROVIDER is set. Swappable in tests.
let auth = createAuth(process.env, L);

const CLIENT_CONFIG = {
  clientId: process.env.SPOTIFY_CLIENT_ID || '',
  publicUrl: PUBLIC_URL, // empty = use the address in the browser
  apiBase: process.env.SPOTIFY_API_BASE || 'https://api.spotify.com/v1',
  accountsBase: process.env.SPOTIFY_ACCOUNTS_BASE || 'https://accounts.spotify.com',
  sdkUrl: process.env.SPOTIFY_SDK_URL || 'https://sdk.scdn.co/spotify-player.js',
  ytApiBase: process.env.YOUTUBE_API_BASE || 'https://www.googleapis.com/youtube/v3',
  ytIframeUrl: process.env.YOUTUBE_IFRAME_URL || 'https://www.youtube.com/iframe_api',
  // Override the browser-side YouTube request spacing in tests; production defaults to 2 seconds.
  ytApiIntervalMs: Number.isFinite(Number(process.env.YOUTUBE_API_INTERVAL_MS)) && process.env.YOUTUBE_API_INTERVAL_MS !== '' && Number(process.env.YOUTUBE_API_INTERVAL_MS) >= 0 ? Number(process.env.YOUTUBE_API_INTERVAL_MS) : 2000,
  genres: Engine.GENRES,
  genreGroups: Engine.GENRE_GROUPS,
  genreAliases: Engine.GENRE_ALIASES,
  eras: Engine.ERAS,
  genreAliasGroups: Engine.GENRE_ALIAS_GROUPS,
  genreSynonyms: Engine.GENRE_SYNONYMS,
  genreLegacy: Engine.LEGACY_GROUPS,
  beatMs: Number(process.env.BEAT_MS) || 60000,
  restoreDays: Math.max(1, Math.floor(Number(process.env.RESTORE_DAYS) || 30)),
  // Hosts share one YouTube catalogue through the server only when it is backed by a database (or switched on for tests).
  catalog: CATALOG_ON,
  // Whether hosts can sign in to keep and reclaim rooms. Guests never sign in.
  auth: auth.enabled,
  // Days a kept room lasts after its last use; 0 means it stays until the host lets it go.
  ownedRoomDays: OWNED_ROOM_DAYS,
  // Which sign-in methods the page offers when auth is on: AUTH_METHODS, a comma list of google and email (default google).
  authMethods: parseAuthMethods(process.env.AUTH_METHODS),
};

function parseAuthMethods(v) {
  if (v == null || String(v).trim() === '') return ['google'];
  return [...new Set(String(v).split(',').map((x) => x.trim().toLowerCase()).filter((x) => x === 'google' || x === 'email'))];
}

// Restore receipts (see lib/restore.js): lets a host's browser bring its room back after a restart or redeploy wipes the server.
let restorer = null;
function getRestorer() {
  if (!restorer) {
    const { secret, source } = Restore.resolveSecret({ envSecret: process.env.SESSION_SECRET, dataDir: DATA_DIR });
    restorer = Restore.create(secret, Number(process.env.RESTORE_DAYS || 30));
    if (source === 'memory') L.warn('restore.secret_ephemeral', { hint: 'Set SESSION_SECRET (or use a persistent DATA_DIR) so hosts can restore rooms after a restart' });
    else L.info('restore.ready', { secret: source, days: restorer.days });
    if (USE_DB && source !== 'env') L.warn('restore.secret_not_durable', { hint: 'Set SESSION_SECRET: room checkpoints in the database are encrypted with it and cannot be read after a restart without it' });
  }
  return restorer;
}
const hostViewOf = (room) => Object.assign(room.hostView(), { restoreToken: getRestorer().issue(room.code, room.hostKey), owned: !!room.ownerUserId });
const remoteViewOf = (room) => Object.assign(room.hostView(), { owned: true });

const rooms = new Map();
const subs = new Map(); // code -> Set of {res, role, guestId}
const musicBrainz = createClient();
const deezer = Deezer.createClient(process.env.DEEZER_API_BASE ? { base: process.env.DEEZER_API_BASE } : {}); // a fake Deezer in browser tests
// Who answers room searches, in order: the first that answers wins. Deezer ranks by popularity and allows ~10 requests a second;
// MusicBrainz allows 1, so it is kept for genres and years and only searched when Deezer cannot answer.
const SEARCHERS = (process.env.SEARCH_PROVIDER === 'musicbrainz' ? [['musicbrainz', musicBrainz]] : [['deezer', deezer], ['musicbrainz', musicBrainz]]);
/** @param {string} query @param {string} artist @param {AbortSignal} signal */
async function searchExternal(query, artist, signal) {
  let last;
  for (const [name, client] of SEARCHERS) {
    try { return await client.search(query, artist, { signal }); }
    catch (e) {
      if (signal.aborted) throw e;
      last = e;
      L.warn(name + '.search_failed', { message: String(e && e.message || e).slice(0, 100) });
    }
  }
  throw last;
}
const artistLookups = new Set();

// ---------- persistence ----------
// Without DATABASE_URL: only room identities, in DATA_DIR/rooms.json, so a restart keeps codes and host keys. The host's browser then
// brings back the rest from its encrypted checkpoint (lib/restore.js).
// With DATABASE_URL: Postgres holds identities AND an encrypted checkpoint of each live room, so a restart or redeploy restores a room
// completely without needing the host's browser. The browser checkpoint still works as a fallback.
function roomFromRecord(r) {
  const room = new Room(r.code, r.hostKey, r.createdAt);
  room.touchedAt = r.touchedAt;
  room.name = r.name || ''; room.discoverable = r.discoverable !== false; room.netKey = r.netKey || '';
  if (r.opts) Object.assign(room.opts, r.opts);
  // Until a checkpoint is applied, only the identity is known. The host browser restores the encrypted live-state checkpoint.
  room.recoveryNeeded = true;
  room.ownerUserId = r.ownerUserId || null;
  return room;
}
function loadRooms() {
  try {
    const d = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'rooms.json'), 'utf8'));
    for (const r of d.rooms || []) {
      if (Date.now() - r.touchedAt > ttlFor(r.ownerUserId)) continue;
      rooms.set(r.code, roomFromRecord(r));
    }
  } catch { /* first run */ }
}
function writeRooms() {
  if (USE_DB) return true; // the database flush owns persistence in that mode
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const out = { rooms: [...rooms.values()].map((r) => ({ code: r.code, hostKey: r.hostKey, createdAt: r.createdAt, touchedAt: r.touchedAt, opts: r.opts, name: r.name, discoverable: r.discoverable, netKey: r.netKey, ownerUserId: r.ownerUserId || null })) };
    fs.writeFileSync(path.join(DATA_DIR, 'rooms.json.tmp'), JSON.stringify(out));
    fs.renameSync(path.join(DATA_DIR, 'rooms.json.tmp'), path.join(DATA_DIR, 'rooms.json'));
    return true;
  } catch (e) { L.count('errors.save'); L.error('save.failed', { message: e.message }); return false; }
}

const identityOf = (r) => ({ code: r.code, hostKey: r.hostKey, createdAt: r.createdAt, touchedAt: r.touchedAt, name: r.name, discoverable: r.discoverable, netKey: r.netKey, opts: r.opts, ownerUserId: r.ownerUserId || null });
const written = new Map();      // code -> { fp, at } what the database has for the room's identity
const checkpointed = new Map(); // code -> room.version last saved as an encrypted checkpoint
const TOUCH_WRITE_MS = 10 * 60 * 1000; // an otherwise unchanged room refreshes its "last used" time this often
const CHECKPOINT_MS = 15 * 1000;
let flushing = null;

// Saves what changed since the last flush. Safe to call at any time; overlapping calls share one run. Never throws.
function flushRooms() {
  if (!USE_DB || !dbReady) return Promise.resolve(false);
  if (flushing) return flushing;
  flushing = (async () => {
    let ok = true;
    try {
      const now = Date.now();
      for (const r of rooms.values()) {
        const rec = identityOf(r), fp = JSON.stringify({ ...rec, touchedAt: 0 }), had = written.get(r.code);
        if (had && had.fp === fp && now - had.at < TOUCH_WRITE_MS) continue;
        await store.upsertRoom(rec);
        written.set(r.code, { fp, at: now });
      }
      for (const r of rooms.values()) {
        if (r.recoveryNeeded || checkpointed.get(r.code) === r.version || !written.has(r.code)) continue;
        const version = r.version;
        if (r.history.length) await store.upsertPlays(Recap.roomHash(r.code, r.createdAt), Recap.playRows(r)); // the play log, before the checkpoint that marks this version done
        if (await store.saveSnapshot(r.code, getRestorer().encryptSnapshot(r.code, r.hostKey, r.snapshot()), version) !== false) checkpointed.set(r.code, version);
      }
      const gone = [...written.keys()].filter((c) => !rooms.has(c));
      if (gone.length) { await store.deleteRooms(gone); for (const c of gone) { written.delete(c); checkpointed.delete(c); } }
    } catch (e) { ok = false; L.count('errors.save'); L.error('db.flush_failed', { message: String(e && e.message).slice(0, 160) }); }
    finally { flushing = null; }
    return ok;
  })();
  return flushing;
}
// Ownership and credential changes need a direct durable write. flushRooms coalesces
// concurrent calls, so a call made during an older flush could otherwise return before
// that older pass has observed the latest room identity.
async function persistRoomNow(room) {
  try {
    const now = Date.now(), rec = identityOf(room);
    await store.upsertRoom(rec);
    written.set(room.code, { fp: JSON.stringify({ ...rec, touchedAt: 0 }), at: now });
    if (room.recoveryNeeded) return true;
    if (room.history.length) await store.upsertPlays(Recap.roomHash(room.code, room.createdAt), Recap.playRows(room));
    const version = room.version;
    if (await store.saveSnapshot(room.code, getRestorer().encryptSnapshot(room.code, room.hostKey, room.snapshot()), version) === false) return false;
    checkpointed.set(room.code, version);
    return true;
  } catch (e) {
    L.count('errors.save'); L.error('db.flush_failed', { message: String(e && e.message).slice(0, 160) });
    return false;
  }
}
let saveTimer = null;
function saveRooms() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(USE_DB ? flushRooms : writeRooms, USE_DB ? 1500 : 500);
  if (USE_DB) saveTimer.unref();
}
// Live room state changes without any call to saveRooms (guests joining, songs advancing), so checkpoints also run on a timer.
if (USE_DB) setInterval(() => { flushRooms(); }, CHECKPOINT_MS).unref();

// Brings the database up: migrations, then every room that was alive when the server last stopped. Retried until it works, so a
// sleeping Neon database delays recovery instead of preventing the server from starting.
let dbStarting = null;
function startDb() {
  if (!USE_DB || dbReady) return Promise.resolve(dbReady);
  if (dbStarting) return dbStarting;
  dbStarting = (async () => {
    try {
      const { applied } = (await store.init()) || {};
      if (applied && applied.length) L.info('db.migrated', { versions: applied });
      let restored = 0, identityOnly = 0;
      const startedAt = Date.now();
      const ownedSince = Number.isFinite(OWNED_ROOM_TTL_MS) ? startedAt - OWNED_ROOM_TTL_MS : null; // null: kept rooms never expire
      await store.deleteExpiredRooms(startedAt - ROOM_TTL_MS, ownedSince);
      for (const r of await store.loadRooms(startedAt - ROOM_TTL_MS, ownedSince)) {
        if (startedAt - r.touchedAt > ttlFor(r.ownerUserId)) continue;
        if (rooms.has(r.code)) continue; // a host already restored it from its browser while the database was away
        const room = roomFromRecord(r);
        if (r.snapshot) {
          const snap = getRestorer().decryptSnapshot(r.code, r.hostKey, r.snapshot);
          if (snap && room.restoreSnapshot(snap)) {
            room.touchedAt = r.touchedAt; // reviving a room must not extend its life
            checkpointed.set(r.code, room.version);
            restored++;
          } else identityOnly++; // checkpoint unreadable (SESSION_SECRET changed?): the host's browser can still restore it
        } else identityOnly++;
        rooms.set(r.code, room);
        written.set(r.code, { fp: JSON.stringify({ ...identityOf(room), touchedAt: 0 }), at: Date.now() });
        for (const guest of room.guests.values()) if (!guest.genres.length && ['idle', 'pending'].includes(guest.genreLookupStatus)) enrichGuestGenres(r.code, room, guest);
      }
      dbReady = true;
      L.count('db.ready');
      L.info('db.ready', { rooms: rooms.size, restoredFromDb: restored, needHostBrowser: identityOnly });
    } catch (e) {
      L.error('db.start_failed', { message: String(e && e.message).slice(0, 160), hint: 'The server keeps running and retries. Check DATABASE_URL.' });
      setTimeout(startDb, 15000).unref();
    } finally { dbStarting = null; }
    return dbReady;
  })();
  return dbStarting;
}

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function newCode() {
  for (let i = 0; i < 50; i++) {
    let c = '';
    for (let k = 0; k < 5; k++) c += CODE_CHARS[crypto.randomInt(CODE_CHARS.length)];
    if (!rooms.has(c)) return c;
  }
  throw new Error('no free code');
}

// ---------- helpers ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json' };
const origin = (u) => { try { return new URL(u).origin; } catch { return ''; } };
const API_O = origin(CLIENT_CONFIG.apiBase), ACC_O = origin(CLIENT_CONFIG.accountsBase), SDK_O = origin(CLIENT_CONFIG.sdkUrl), YT_O = origin(CLIENT_CONFIG.ytIframeUrl);
const SECURITY = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': [
    "default-src 'self'",
    `script-src 'self' ${SDK_O} ${YT_O}`,
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src https://fonts.gstatic.com",
    "img-src 'self' data: https://i.scdn.co https://i.ytimg.com https://*.dzcdn.net", // Deezer covers and artist pictures in search
    `connect-src 'self' ${API_O} ${ACC_O} https: http:`, // https/http: hosts may connect their own music server
    `frame-src ${SDK_O} ${YT_O} https://www.youtube-nocookie.com`,
    "media-src 'self' blob: data: https: http:",
  ].join('; '),
};

function sendJson(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...SECURITY });
  res.end(body);
}
function readBody(req, limit = 32 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > limit) { reject(Object.assign(new Error('too large'), { status: 413 })); req.destroy(); } else chunks.push(c); });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { reject(Object.assign(new Error('bad json'), { status: 400 })); }
    });
    req.on('error', reject);
  });
}
const safeEq = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };

function clientIp(req) {
  if (TRUST_PROXY) {
    const xf = String(req.headers['x-forwarded-for'] || '').split(',').map((x) => x.trim()).filter(Boolean);
    if (xf.length) return xf[xf.length - 1]; // the entry added by our own proxy
  }
  return req.socket.remoteAddress || '?';
}

// Rooms started from the same network (same Wi-Fi, same public address) can find each other.
function netKeyOf(ip) {
  ip = String(ip || '').replace(/^::ffff:/, '');
  // Everything on one private network (home or office LAN, or this machine) is "the same Wi-Fi".
  // Phones on a LAN each have their own 192.168.x.x address and share no public one, so match them as a group.
  if (/^(10\.|127\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip) || ip === '::1' || /^(fe80|fc|fd)/i.test(ip)) return 'lan';
  if (ip.includes(':')) { const parts = ip.split(':'); return 'v6:' + parts.slice(0, 4).join(':'); } // /64
  return 'v4:' + ip;
}
const escHtml = (t) => String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// New-room limit per IP
const made = new Map();
function roomLimited(ip) {
  const now = Date.now(), list = (made.get(ip) || []).filter((t) => now - t < 3600000);
  if (list.length >= ROOMS_PER_IP_HOUR) { made.set(ip, list); return true; }
  list.push(now); made.set(ip, list); return false;
}
setInterval(() => { const cut = Date.now() - 3600000; for (const [k, l] of made) if (!l.some((t) => t > cut)) made.delete(k); }, 600000).unref();

// Token bucket per IP: 60 requests burst, 20 per second refill.
const buckets = new Map();
function limited(ip) {
  const now = Date.now();
  let b = buckets.get(ip);
  if (!b) { b = { tokens: 60, at: now }; buckets.set(ip, b); }
  b.tokens = Math.min(60, b.tokens + ((now - b.at) / 1000) * 20); b.at = now;
  if (b.tokens < 1) return true;
  b.tokens -= 1; return false;
}
setInterval(() => { const cut = Date.now() - 600000; for (const [k, b] of buckets) if (b.at < cut) buckets.delete(k); }, 60000).unref();

// ---------- live updates (Server-Sent Events) ----------
const pending = new Set();
let notifyTimer = null;
// ----- guest wardrobes: signed-in guests keep their unlocks across rooms and devices -----
async function linkWardrobe(room, guestId, userId) {
  try {
    const rec = await store.getWardrobe(userId);
    room.linkAccount(guestId, userId, rec);
    return true;
  } catch (e) { L.warn('wardrobe.load_failed', { message: String(e && e.message || e).slice(0, 100) }); return false; }
}
async function saveWardrobe(room, save) {
  try { await store.addWardrobe(save.userId, save.delta, save.look); if (room) room.savedWardrobe(save); return true; }
  catch (e) { L.warn('wardrobe.save_failed', { message: String(e && e.message || e).slice(0, 100) }); return false; }
}
let wardrobeBusy = false;
async function flushWardrobes() {
  if (wardrobeBusy) return;
  wardrobeBusy = true;
  try {
    for (const room of rooms.values()) {
      for (const save of room.wardrobeSaves()) {
        // A guest who already left cannot be marked as saved, so a failed save for them goes back on the room's list.
        if (!await saveWardrobe(room, save) && !room.guests.has(save.guestId)) room.wardrobeOut.push(save);
      }
    }
  } finally { wardrobeBusy = false; }
}
const wardrobeClock = setInterval(flushWardrobes, Number(process.env.WARDROBE_SAVE_MS) || 60000);
wardrobeClock.unref();

function notify(code) {
  pending.add(code);
  if (notifyTimer) return;
  notifyTimer = setTimeout(() => { notifyTimer = null; const codes = [...pending]; pending.clear(); codes.forEach(push); }, 60);
}

function enrichGuestGenres(code, room, guest) {
  const key = `${code}:${guest.id}`;
  if (artistLookups.has(key) || guest.genres.length) return;
  artistLookups.add(key);
  const task = (async () => {
    while (rooms.get(code) === room && room.guests.get(guest.id) === guest && !guest.genres.length) {
      const artists = [...new Set([...guest.artists, ...guest.songs.map((song) => song.artist)].map((name) => String(name).trim()).filter(Boolean))].slice(0, 5);
      if (!artists.length) return;
      const signature = artists.map(Engine.normKey).join('|');
      guest.genreLookupStatus = 'pending';
      notify(code);
      const found = {};
      let failed = false;
      for (const artist of artists) {
        if (guest.genres.length) break;
        try {
          found[Engine.normKey(artist)] = await musicBrainz.lookupArtist(artist);
        } catch (e) {
          failed = true;
          L.warn('musicbrainz.lookup_failed', { message: String(e && e.message || e).slice(0, 100) });
        }
      }
      const current = [...new Set([...guest.artists, ...guest.songs.map((song) => song.artist)].map((name) => String(name).trim()).filter(Boolean))].slice(0, 5);
      const currentSignature = current.map(Engine.normKey).join('|');
      if (currentSignature !== signature) continue;
      if (rooms.get(code) !== room || room.guests.get(guest.id) !== guest || guest.genres.length) return;
      guest.artistGenres = found;
      const hasTags = Object.values(found).some((tags) => tags.length);
      guest.genreLookupStatus = failed ? (hasTags ? 'partial' : 'unavailable') : hasTags ? 'ready' : 'no-match';
      room.rebuild(null, false);
      notify(code);
      return;
    }
  })().catch((e) => {
    guest.genreLookupStatus = 'unavailable';
    L.warn('musicbrainz.lookup_failed', { message: String(e && e.message || e).slice(0, 100) });
    if (rooms.get(code) === room && room.guests.get(guest.id) === guest) notify(code);
  }).finally(() => artistLookups.delete(key));
  return task;
}
// A room running low on a genre's songs gets the next page of that genre's search from another room's earlier search when there
// is one, and otherwise asks its host's browser for it (room.pageAsk, sent as wantMore). One feed at a time per room; each page
// added notifies the room again, so it keeps taking shared pages until it has enough or reaches one nobody has found yet.
const feeding = new Set();
async function feedPages(code) {
  const room = rooms.get(code);
  if (!room || feeding.has(code)) return;
  const want = room.wantMore().filter((w) => !room.pageAsk.has(w.genre + ':' + w.page));
  if (!want.length) return;
  feeding.add(code);
  let changed = false;
  try {
    for (const w of want) {
      const tracks = sharedPool.shareable(room.poolSource) ? await sharedPool.get(room.poolSource, w.genre, w.page) : undefined;
      if (rooms.get(code) !== room) return;
      if (tracks !== undefined) { if (room.addPage(w.genre, w.page, tracks, { source: room.poolSource }) >= 0) { L.count('pool.shared_used'); changed = true; } }
      else { room.pageAsk.add(w.genre + ':' + w.page); room.bump(); changed = true; }
    }
  } catch (e) { L.warn('pool.feed_failed', { message: String(e && e.message || e).slice(0, 100) }); } finally { feeding.delete(code); }
  if (changed) notify(code);
}

function push(code) {
  feedPages(code);
  const room = rooms.get(code), set = subs.get(code);
  if (!room || !set) return;
  for (const s of set) {
    const view = s.role === 'host' ? hostViewOf(room) : s.role === 'remote' ? remoteViewOf(room) : s.role === 'screen' ? room.screenView() : room.guestView(s.guestId);
    s.res.write(`data: ${JSON.stringify(view)}\n\n`);
  }
}

// Cookie-authenticated writes must come from this site. Browsers always send Origin on POST/DELETE; tools without one carry no cookie to abuse.
function sameOrigin(req) {
  const o = req.headers.origin;
  if (!o) return true;
  try {
    const host = new URL(o).host;
    const pub = process.env.PUBLIC_URL ? new URL(process.env.PUBLIC_URL).host : '';
    return host === req.headers.host || (!!pub && host === pub);
  } catch { return false; }
}

// An artist's room genres with vote counts ([{genre, count}], most voted first), from the database cache when there is one,
// otherwise from MusicBrainz (whose client also remembers answers). Background priority: nobody is waiting on a search box.
/** @param {string} artist @returns {Promise<Array<{genre: string, count: number}>>} */
// Shared artist-genre answers are stored under a versioned key, so answers from before the last lookup fix are not served again;
// each artist is simply looked up afresh. v2: "Tool" could come back as a classical composer. v3: the genre list grew from 62 to
// 120 (December 2026), so stored answers would miss the finer genres (thrash metal, country pop ...).
const ARTIST_CACHE_V = 'v3:';
const artistCacheKey = (artist) => { const k = Engine.normKey(artist); return k ? ARTIST_CACHE_V + k : ''; };
async function artistGenres(artist) {
  const nameKey = artistCacheKey(artist);
  const dbCache = USE_DB && dbReady && nameKey;
  if (dbCache) {
    try {
      const hit = await store.getArtistGenres(nameKey);
      if (hit !== undefined) return hit.map((x) => { const i = x.lastIndexOf('|'); return { genre: x.slice(0, i), count: Number(x.slice(i + 1)) || 0 }; });
    } catch (e) { L.warn('db.read_failed', { what: 'artist_genres', message: String(e && e.message).slice(0, 100) }); }
  }
  const genres = await musicBrainz.lookupArtist(artist);
  if (dbCache) store.putArtistGenres(nameKey, genres.map((g) => g.genre + '|' + g.count), genres.length ? 90 * 86400000 : 7 * 86400000).catch((e) => L.warn('db.write_failed', { what: 'artist_genres', message: String(e && e.message).slice(0, 100) }));
  return genres;
}

// Songs the shared catalogue can play with no YouTube search ({title, artist, id, genres}), for hosts without a YouTube key.
// The list changes slowly, so it is worked out at most every ten minutes and shared by every host.
let knownCache = { at: 0, songs: /** @type {any[]} */ ([]) };
async function knownSongs(now = Date.now()) {
  if (now - knownCache.at < 10 * 60000) return knownCache.songs;
  const title = (s) => s.replace(/\b([a-z])/g, (c) => c.toUpperCase()); // a lookup key is lower case; used only when no room logged the play
  const rows = await store.knownSongs(catalog.quorum, 600, now);
  const songs = [];
  for (const r of rows) {
    const [t, a] = String(r.key).split('|');
    const song = { title: r.title || title(t || ''), artist: r.artist || title(a || ''), id: r.videoId, genres: (r.genres || []).filter((g) => Engine.GENRES.includes(g)).slice(0, 3) };
    if (song.title && song.artist && /^[A-Za-z0-9_-]{11}$/.test(song.id)) songs.push(song);
  }
  // A song takes its artist's genres from the shared artist cache when it has an answer (stored answers only: no MusicBrainz
  // request). That answer wins over the genres rooms logged with their plays, which may be an old wrong guess.
  const byArtist = new Map();
  for (const x of songs) { const k = artistCacheKey(x.artist); if (k) (byArtist.get(k) || byArtist.set(k, []).get(k)).push(x); }
  const keys = [...byArtist.keys()].slice(0, 400);
  for (let i = 0; i < keys.length; i += 20) {
    await Promise.all(keys.slice(i, i + 20).map(async (k) => {
      try {
        const hit = await store.getArtistGenres(k);
        const genres = hit ? hit.map((g) => g.slice(0, g.lastIndexOf('|'))).filter((g) => Engine.GENRES.includes(g)).slice(0, 3) : [];
        if (genres.length) for (const x of byArtist.get(k)) x.genres = genres;
      } catch (e) { /* no genres for this one */ }
    }));
  }
  knownCache = { at: now, songs };
  return songs;
}

// Titles of YouTube videos by id, from YouTube's public oEmbed endpoint (no key). Used when a host pastes a YouTube playlist: the
// player lists its video ids, and this names them. An unavailable, private or non-embeddable video comes back null.
const OEMBED = process.env.YOUTUBE_OEMBED_URL || 'https://www.youtube.com/oembed';
const oembedCache = new Map();
/** @param {string[]} ids @returns {Promise<Record<string, {title: string, channel: string} | null>>} */
async function videoTitles(ids) {
  /** @type {Record<string, {title: string, channel: string} | null>} */
  const out = {};
  const todo = ids.filter((id) => { if (oembedCache.has(id)) { out[id] = oembedCache.get(id); return false; } return true; });
  let next = 0;
  async function worker() {
    while (next < todo.length) {
      const id = todo[next++];
      let v = null;
      try {
        const u = new URL(OEMBED);
        u.searchParams.set('url', 'https://www.youtube.com/watch?v=' + id); u.searchParams.set('format', 'json');
        const r = await fetch(u, { signal: AbortSignal.timeout(5000) });
        if (r.ok) { const j = /** @type {{title?: unknown, author_name?: unknown}} */ (await r.json()); if (j && typeof j.title === 'string') v = { title: j.title.slice(0, 200), channel: String(j.author_name || '').slice(0, 120) }; }
        else if (r.status >= 500 || r.status === 429) { out[id] = null; continue; } // YouTube is struggling: do not remember the miss
      } catch (e) { out[id] = null; continue; }
      out[id] = v;
      oembedCache.set(id, v);
      if (oembedCache.size > 20000) oembedCache.delete(oembedCache.keys().next().value);
    }
  }
  await Promise.all([worker(), worker(), worker(), worker()]);
  return out;
}

// A house playlist can be 500 songs with covers: allow its request body to be that big (about 150 KB), with room to spare.
const PLAYLIST_BODY = 512 * 1024;
const MAX_PLAYLISTS = 50; // per account

// Learn room genres for house-playlist songs that arrived without any, from their artists (background MusicBrainz lookups,
// cached for every room). One pass per room at a time; the room re-plans when new genres arrive, at most every few artists.
const tagging = new Set();
/** @param {any} room */
async function tagHousePlaylist(room) {
  if (tagging.has(room.code) || process.env.MUSICBRAINZ_SEARCH_DISABLED === '1') return;
  tagging.add(room.code);
  try {
    let changed = 0;
    for (const artist of room.untaggedPlaylistArtists().slice(0, 120)) {
      if (rooms.get(room.code) !== room) break; // the room was reset or expired
      let genres = [];
      try { genres = (await artistGenres(artist)).map((g) => g.genre); } catch (e) { L.debug('playlist.tag_failed', { message: String(e && e.message || e).slice(0, 80) }); }
      // An artist MusicBrainz knows nothing about is remembered as "nothing" too, so it is not asked again on every pass.
      if (!genres.length) { room.artistTags.set(Engine.normKey(artist), []); continue; }
      if (room.setArtistTags(artist, genres) && ++changed % 5 === 0) { room.rebuildCatalog(); room.rebuild(null, true); notify(room.code); }
    }
    if (changed % 5) { room.rebuildCatalog(); room.rebuild(null, true); notify(room.code); saveRooms(); }
  } finally { tagging.delete(room.code); }
}

// One segment of the request path, decoded ("dz%3A302127" -> "dz:302127"). Malformed escapes come back empty, so they fail validation.
/** @param {string} part */
function pathPart(part) { try { return decodeURIComponent(part); } catch (e) { return ''; } }

// Mark songs the room already has ("inRoom") and what it is doing with them ("state": playing, queued or requested).
/** @param {any} room @param {any[]} songs */
function markSongs(room, songs, have = room.songKeys(), states = room.songStates()) {
  return songs.map((song) => {
    const k = Engine.songKey(song.title, song.artist), out = { ...song };
    if (have.has(k)) out.inRoom = true;
    const state = states.get(k); if (state) out.state = state;
    return out;
  });
}

// One answer for a search box: the room's own matches and the outside service's, merged and ranked, plus a top result.
// Outside results come ranked by popularity, so they lead, except that a song the room holds whose title is exactly what was
// typed goes first. An artist whose name is exactly what was typed is the top result; otherwise the first song is.
/** @param {any} room @param {string} query @param {{artists: any[], songs: any[]}} local @param {{artists: any[], songs: any[], albums: any[]} | null} external */
function rankSearch(room, query, local, external) {
  const q = Engine.normKey(query);
  const ext = external || { artists: [], songs: [], albums: [] };
  const exactLocal = local.songs.filter((x) => Engine.normKey(x.title) === q || Engine.normKey(x.title + ' ' + x.artist) === q);
  const songs = new Map();
  for (const song of [...exactLocal, ...ext.songs, ...local.songs]) {
    const k = Engine.songKey(song.title, song.artist), prior = songs.get(k);
    if (!prior) songs.set(k, song);
    else for (const [f, v] of Object.entries(song)) if (prior[f] === undefined) prior[f] = v; // keep the first, fill in what it lacks
  }
  const artists = new Map();
  for (const a of [...local.artists, ...ext.artists]) {
    const k = Engine.normKey(a.name), prior = artists.get(k);
    if (!prior) artists.set(k, { ...a }); else { for (const [f, v] of Object.entries(a)) if (prior[f] === undefined || (f === 'songs' && !prior.songs)) prior[f] = v; }
  }
  const exactFirst = (a, b) => (Engine.normKey(b.name) === q ? 1 : 0) - (Engine.normKey(a.name) === q ? 1 : 0);
  const artistList = [...artists.values()].sort(exactFirst).slice(0, 8);
  const songList = markSongs(room, [...songs.values()].slice(0, 8));
  const albums = new Map();
  for (const album of ext.albums) { const k = Engine.normKey(album.title + ' ' + album.artist); if (!albums.has(k)) albums.set(k, album); }
  const top = artistList[0] && Engine.normKey(artistList[0].name) === q ? { kind: 'artist', ...artistList[0] }
    : songList[0] ? { kind: 'song', ...songList[0] }
    : artistList[0] ? { kind: 'artist', ...artistList[0] } : null;
  return { top, artists: artistList, songs: songList, albums: [...albums.values()].slice(0, 8) };
}

// An AbortSignal that fires when the client disconnects before we answer (res 'close' without a finished response).
function whenGone(res) {
  const c = new AbortController();
  res.on('close', () => { if (!res.writableFinished) c.abort(); });
  return c.signal;
}

// ---------- API ----------
async function api(req, res, url) {
  const ip = clientIp(req);
  if (limited(ip)) { L.count('limits.requests'); L.warn('rate.limited', { kind: 'requests', visitor: L.visitorTag(ip) }); return sendJson(res, 429, { error: 'slow down' }); }
  const parts = url.pathname.split('/').filter(Boolean).slice(1); // after "api"
  const m = req.method;

  if (parts[0] === 'rooms' && parts.length === 1 && m === 'POST') {
    if (rooms.size >= MAX_ROOMS) { L.count('limits.full'); L.warn('limit.rooms_full', { rooms: rooms.size, max: MAX_ROOMS }); return sendJson(res, 503, { error: 'The service is full right now. Try again later.' }); }
    if (roomLimited(ip)) { L.count('limits.new_rooms'); L.warn('rate.limited', { kind: 'new_rooms', visitor: L.visitorTag(ip) }); return sendJson(res, 429, { error: 'You have started a lot of rooms. Try again in a while.' }); }
    const code = newCode(), hostKey = rid(16);
    const nr = new Room(code, hostKey);
    // A room created in an authenticated same-origin browser belongs to that host by default.
    // Keep anonymous creation unchanged, and never let a cross-site request attach a victim's session.
    const user = auth.enabled && sameOrigin(req) ? await auth.userFromRequest(req) : null;
    nr.ownerUserId = user && user.id && keptBy(user.id) < MAX_KEPT_ROOMS ? user.id : null;
    nr.netKey = netKeyOf(ip);
    rooms.set(code, nr);
    saveRooms();
    L.count('rooms.created');
    L.info('room.created', { room: L.roomTag(code), rooms: rooms.size });
    return sendJson(res, 200, { code, hostKey });
  }

  if (parts[0] === 'nearby' && m === 'GET') {
    const key = netKeyOf(ip), out = [];
    for (const r of rooms.values()) {
      if (r.netKey !== key || !r.discoverable) continue;
      if (![...(subs.get(r.code) || [])].some((x) => x.role === 'host')) continue; // only rooms whose host is here now
      out.push({ code: r.code, name: r.name, people: r.active().length });
    }
    return sendJson(res, 200, { rooms: out.slice(0, 5) });
  }
  // Curated artist genre lookup used by the hosts' playback catalogue.
  // MusicBrainz is rate-limited, so answers are kept (in the database when there is one, otherwise in the shared in-memory client)
  // and every later request for the same artist, from any host, is served without touching MusicBrainz. No YouTube quota is used.
  if (parts[0] === 'musicbrainz' && parts[1] === 'artist-genres' && parts.length === 2 && m === 'GET') {
    if (process.env.MUSICBRAINZ_SEARCH_DISABLED === '1') return sendJson(res, 503, { error: 'MusicBrainz lookups are disabled' });
    const artist = String(url.searchParams.get('artist') || '').trim().slice(0, 100);
    if (!artist) return sendJson(res, 400, { error: 'artist is required' });
    try {
      return sendJson(res, 200, { genres: await artistGenres(artist) });
    } catch (e) {
      L.warn('musicbrainz.artist_genres_failed', { message: String(e && e.message || e).slice(0, 100) });
      return sendJson(res, 503, { error: 'MusicBrainz artist genres are unavailable right now' });
    }
  }

  // The landing page demo: the real blend engine on a throwaway room, no storage, nothing kept. People in, songs and reasons out.
  if (parts[0] === 'demo' && parts[1] === 'blend' && parts.length === 2 && m === 'POST') {
    let body = null; try { body = await readBody(req); } catch (e) { /* bad body: nobody in the room */ }
    const people = (body && Array.isArray(body.people) ? body.people : []).slice(0, 5).map((p, i) => ({
      name: String(p && p.name || 'Guest ' + (i + 1)).replace(/[<>]/g, '').slice(0, 20) || 'Guest ' + (i + 1),
      genres: [...new Set((p && Array.isArray(p.genres) ? p.genres : []).filter((g) => typeof g === 'string' && Engine.isPick(g)))].slice(0, 4),
    })).filter((p) => p.genres.length);
    if (!people.length) return sendJson(res, 200, { mode: 'empty', queue: [], shared: [] });
    const now = Date.now(), demo = new Room('DEMO0', 'demo', now); demo.opts.settle = 0;
    const names = new Map();
    for (const p of people) { const g = demo.addGuest(p.name, p.genres, { immediate: true }, now); g.connected = true; names.set(g.id, p.name); }
    const v = demo.hostView(), count = new Map();
    for (const p of people) for (const g of p.genres) count.set(g, (count.get(g) || 0) + 1);
    const shared = people.length > 1 ? [...count].filter(([, n]) => n === people.length).map(([g]) => g) : []; // liked by everyone in the room
    const row = (q) => ({ title: q.track.title, artist: q.track.artist, genres: q.track.genres.slice(0, 3), mode: q.mode, owner: q.owner ? names.get(q.owner) || null : null, fits: (q.fits || []).map((f) => ({ name: names.get(f.id) || '', fit: Math.round(f.fit * 100) / 100 })) });
    // The "now playing" song was fixed when the first person joined, so the demo shows the plan built for everyone: the queue.
    return sendJson(res, 200, { mode: v.mode, shared, queue: v.queue.filter((q) => q && q.track).slice(0, 7).map(row) });
  }

  // What is known about songs: release year (for era picks) and, when asked, the song's own genres (a song can differ from its artist).
  // Answers are kept in the songs table: a hit for a year, a miss for two weeks. MusicBrainz is asked only for what is not known,
  // about one request a second, so a batch is small. Without the database the lookups still work, just not remembered.
  if (parts[0] === 'songs' && parts[1] === 'meta' && parts.length === 2 && m === 'POST') {
    if (process.env.MUSICBRAINZ_SEARCH_DISABLED === '1') return sendJson(res, 503, { error: 'MusicBrainz lookups are disabled' });
    let body = null; try { body = await readBody(req); } catch (e) { /* bad body: no songs */ }
    const songs = (body && Array.isArray(body.songs) ? body.songs : []).slice(0, 12).filter((x) => x && typeof x.title === 'string' && typeof x.artist === 'string');
    const dbCache = USE_DB && dbReady, out = [];
    for (const x of songs) {
      const title = x.title.slice(0, 100), artist = x.artist.slice(0, 100), k = Engine.songKey(title, artist), detail = !!x.detail;
      if (!k) continue;
      let meta;
      if (dbCache) {
        try { meta = await store.getSongMeta(k); } catch (e) { L.warn('db.read_failed', { what: 'song_meta', message: String(e && e.message).slice(0, 100) }); }
        if (meta && detail && !meta.detail && meta.year !== null) meta = undefined; // dated before, but its own genres were never read
      }
      if (!meta) {
        try {
          const r = await musicBrainz.lookupSong(title, artist, { detail });
          meta = { year: r.year, tags: r.genres.map((g) => ({ facet: 'genre', value: g.genre, source: 'musicbrainz', weight: g.count })), detail: r.detail };
          if (dbCache) store.putSongMeta(k, { title, artist, ...meta }, meta.year || meta.tags.length ? 365 * 86400000 : 14 * 86400000).catch((e) => L.warn('db.write_failed', { what: 'song_meta', message: String(e && e.message).slice(0, 100) }));
        } catch (e) { L.warn('musicbrainz.song_failed', { message: String(e && e.message || e).slice(0, 100) }); continue; }
      }
      out.push({ title, artist, year: meta.year, genres: meta.tags.filter((t) => t.facet === 'genre').map((t) => t.value) });
    }
    return sendJson(res, 200, { songs: out });
  }

  // ---- Shared YouTube catalogue (lib/ytcatalog.js): song lookups and video quality, built from votes. Only a host's browser may use it. ----
  //   POST /api/catalog/get        { searches: [lookupKey], quality: [videoId] }  -> confirmed lookups and play/fail tallies (absent = not known yet)
  //   POST /api/catalog/feedback   { id, ok, key? }   this room's report that a video played or failed; with key, a good play votes for that lookup
  //   GET  /api/catalog/stats
  if (parts[0] === 'catalog') {
    if (!CATALOG_ON) return sendJson(res, 404, { error: 'The shared catalogue is not enabled on this server.' });
    const roomCode = String(req.headers['x-room-code'] || '').toUpperCase(), hostRoom = rooms.get(roomCode);
    if (!hostRoom || !safeEq(req.headers['x-host-key'] || '', hostRoom.hostKey)) return sendJson(res, 403, { error: 'Only a host can use the shared catalogue.' });
    if (USE_DB && !dbReady) return sendJson(res, 503, { error: 'The catalogue database is starting. Try again shortly.' });
    const action = parts[1] || '';
    try {
      if (parts.length === 2 && action === 'get' && m === 'POST') { const r = await catalog.get(await readBody(req)); L.count('catalog.get'); return sendJson(res, 200, r); }
      if (parts.length === 2 && action === 'feedback' && m === 'POST') {
        const ok = await catalog.feedback(await readBody(req), hostRoom.ownerUserId ? voterForUser(hostRoom.ownerUserId) : voterFor(hostRoom.code, hostRoom.hostKey));
        return ok ? sendJson(res, 200, { ok: true }) : sendJson(res, 400, { error: 'bad feedback' });
      }
      if (parts.length === 2 && action === 'stats' && m === 'GET') return sendJson(res, 200, await catalog.stats());
      // GET /api/catalog/known: songs any host can play without a YouTube key, because rooms have already confirmed their video.
      if (parts.length === 2 && action === 'known' && m === 'GET') { L.count('catalog.known'); return sendJson(res, 200, { songs: await knownSongs() }); }
      return sendJson(res, 404, { error: 'not found' });
    } catch (e) {
      if (e && e.status) throw e; // body too large, bad json: handled by the caller
      L.count('errors.catalog'); L.warn('catalog.failed', { action, message: String(e && e.message).slice(0, 140) });
      return sendJson(res, 503, { error: 'The shared catalogue is unavailable right now.' });
    }
  }

  // ----- Host accounts (optional; guests never sign in) -----
  //   /api/auth/*                          sign-in, sign-up, sign-out: proxied to the auth provider (lib/auth.js)
  //   GET  /api/me                         who is signed in (or { user: null })
  //   GET  /api/me/rooms                   the rooms this account keeps
  //   POST /api/me/rooms/:code/reclaim     get a kept room back on a new device: returns its host key. { rotate: true } also replaces the key.
  //   POST|DELETE /api/rooms/:code/host/claim   keep this room under the signed-in account, or let it go
  if (parts[0] === 'auth') { if (!auth.enabled) return sendJson(res, 404, { error: 'Accounts are not enabled on this server.' }); if (await auth.handle(req, res, url)) return; return sendJson(res, 404, { error: 'not found' }); }
  if (parts[0] === 'me') {
    if (!auth.enabled) return sendJson(res, 404, { error: 'Accounts are not enabled on this server.' });
    const user = await auth.userFromRequest(req);
    if (parts.length === 1 && m === 'GET') return sendJson(res, 200, { user: user ? { id: user.id, name: user.name || '', email: user.email || '' } : null });
    if (!user) return sendJson(res, 401, { error: 'Sign in first.' });
    if (parts[1] === 'rooms' && parts.length === 2 && m === 'GET') {
      const mine = [...rooms.values()].filter((r) => r.ownerUserId === user.id).sort((a, b) => b.touchedAt - a.touchedAt)
        .map((r) => ({ code: r.code, name: r.name, createdAt: r.createdAt, touchedAt: r.touchedAt, people: r.active().length, expiresAt: Number.isFinite(OWNED_ROOM_TTL_MS) ? r.touchedAt + OWNED_ROOM_TTL_MS : null }));
      return sendJson(res, 200, { rooms: mine });
    }
    // House playlists kept by this account: a library the host builds ahead of time and picks from for each night.
    //   GET /api/me/playlists          names and sizes, newest first
    //   POST /api/me/playlists         { name, songs } -> a new playlist
    //   GET|PUT|DELETE /api/me/playlists/:id   one playlist with its songs; PUT replaces its name and songs
    if (parts[1] === 'playlists') {
      if (m !== 'GET' && !sameOrigin(req)) return sendJson(res, 403, { error: 'Cross-site request refused.' });
      if (parts.length === 2 && m === 'GET') return sendJson(res, 200, { playlists: await store.listPlaylists(user.id) });
      const id = parts[2];
      if (parts.length === 3 && !/^pl_[A-Za-z0-9_-]{1,40}$/.test(id)) return sendJson(res, 404, { error: 'playlist not found' });
      if (parts.length === 3 && m === 'GET') {
        const pl = await store.getPlaylist(user.id, id);
        return pl ? sendJson(res, 200, { playlist: pl }) : sendJson(res, 404, { error: 'playlist not found' });
      }
      if (parts.length === 3 && m === 'DELETE') return (await store.deletePlaylist(user.id, id)) ? sendJson(res, 200, { ok: true }) : sendJson(res, 404, { error: 'playlist not found' });
      // POST /api/me/playlists/:id/songs { songs }: add songs to the end of a playlist (a song it already has is left out).
      // Saving a song from Now playing or the Played list uses this, so it never overwrites edits made elsewhere.
      if (parts.length === 4 && parts[3] === 'songs' && m === 'POST' && /^pl_[A-Za-z0-9_-]{1,40}$/.test(id)) {
        const body = await readBody(req, PLAYLIST_BODY);
        const pl = await store.getPlaylist(user.id, id);
        if (!pl) return sendJson(res, 404, { error: 'playlist not found' });
        const before = pl.songs.length;
        const merged = cleanPlaylist({ songs: pl.songs.concat(Array.isArray(body.songs) ? body.songs : []) }) || { songs: [] };
        const added = merged.songs.length - before;
        const saved = added > 0 ? await store.savePlaylist(user.id, { id, name: pl.name, songs: merged.songs }) : pl;
        if (!saved) return sendJson(res, 404, { error: 'playlist not found' });
        return sendJson(res, 200, { added, full: merged.songs.length >= MAX_PLAYLIST, playlist: { id, name: pl.name, count: merged.songs.length, songs: merged.songs } });
      }
      if ((parts.length === 2 && m === 'POST') || (parts.length === 3 && m === 'PUT')) {
        const body = await readBody(req, PLAYLIST_BODY);
        // An empty playlist is allowed here (a new one, before songs are added); the room needs at least one song to play it.
        const songs = (cleanPlaylist({ songs: Array.isArray(body.songs) ? body.songs : [] }) || { songs: [] }).songs, name = cleanPlaylistName(body.name);
        if (m === 'POST' && (await store.listPlaylists(user.id)).length >= MAX_PLAYLISTS) return sendJson(res, 400, { error: `You can keep up to ${MAX_PLAYLISTS} playlists. Delete one to make room.` });
        const saved = await store.savePlaylist(user.id, { id: m === 'PUT' ? id : undefined, name, songs });
        return saved ? sendJson(res, m === 'POST' ? 201 : 200, { playlist: saved }) : sendJson(res, 404, { error: 'playlist not found' });
      }
      return sendJson(res, 404, { error: 'not found' });
    }
    if (parts[1] === 'rooms' && parts[3] === 'reclaim' && parts.length === 4 && m === 'POST') {
      if (!sameOrigin(req)) return sendJson(res, 403, { error: 'Cross-site request refused.' });
      const mine = rooms.get(String(parts[2]).toUpperCase());
      if (!mine || mine.ownerUserId !== user.id) return sendJson(res, 404, { error: 'room not found' });
      const body = await readBody(req);
      if (body && body.rotate === true) {
        mine.hostKey = rid(16); // the old key, on a lost or shared device, stops working
        checkpointed.delete(mine.code); // the checkpoint is bound to the key, so it is written again
        mine.version++;
        notify(mine.code); saveRooms();
        clearTimeout(saveTimer);
        if (!(await persistRoomNow(mine))) return sendJson(res, 503, { error: 'Could not save this room right now. Please try again.' });
      }
      mine.touchedAt = Date.now();
      return sendJson(res, 200, { code: mine.code, hostKey: mine.hostKey });
    }
    if (parts[1] === 'rooms' && parts[3] === 'remote' && parts.length === 4) {
      const target = rooms.get(String(parts[2]).toUpperCase());
      if (!target || target.ownerUserId !== user.id) return sendJson(res, 404, { error: 'room not found' });
      if (m === 'GET') {
        const connected = [...(subs.get(target.code) || [])].some((sub) => sub.role === 'host');
        return sendJson(res, 200, { state: remoteViewOf(target), connected, paused: !!target.remotePaused });
      }
      if (m === 'POST') {
        if (!sameOrigin(req)) return sendJson(res, 403, { error: 'Cross-site request refused.' });
        const remoteBody = await readBody(req);
        const command = String(remoteBody.action || '');
        if (command === 'skip') {
          target.advance();
          target.remoteCommand = null;
        } else if (command === 'request') {
          const result = target.addRequest('', remoteBody.title, remoteBody.artist, true);
          if (!result.ok) return sendJson(res, 400, { error: result.error });
        } else if (command === 'pause' || command === 'resume') {
          target.remoteCommand = { id: crypto.randomUUID(), action: command, at: Date.now() };
        } else return sendJson(res, 400, { error: 'Unknown remote action.' });
        target.touchedAt = Date.now();
        notify(target.code); saveRooms();
        return sendJson(res, 200, { ok: true, state: remoteViewOf(target) });
      }
      return sendJson(res, 405, { error: 'Method not allowed.' });
    }
    return sendJson(res, 404, { error: 'not found' });
  }

  const code = (parts[1] || '').toUpperCase();

  if (parts[0] === 'rooms' && code && USE_DB && !dbReady && Date.now() - BOOT_AT < DB_WAIT_MS) {
    await Promise.race([startDb(), new Promise((r) => setTimeout(r, 5000))]);
    if (!dbReady) return sendJson(res, 503, { error: 'The server is starting. Try again in a moment.' });
  }

  // POST /api/rooms/:code/restore  -> a host's browser brings back a room the server forgot (restart, redeploy, sleep).
  // The signed receipt proves this server issued that host key for that code, so nobody can claim a code they were never given.
  if (parts[0] === 'rooms' && parts[2] === 'restore' && parts.length === 3 && m === 'POST') {
    const body = await readBody(req, 9 * 1024 * 1024);
    const hostKey = typeof body.hostKey === 'string' ? body.hostKey : '';
    if (!/^[A-HJ-NP-Z2-9]{5}$/.test(code) || !/^[A-Za-z0-9_-]{16,64}$/.test(hostKey) || !getRestorer().verify(code, hostKey, body.token)) {
      L.count('rooms.restore_refused');
      return sendJson(res, 403, { error: 'This room cannot be restored.' });
    }
    const existing = rooms.get(code);
    if (existing && !safeEq(existing.hostKey, hostKey)) return sendJson(res, 409, { error: 'That room code is in use.' });
    if (existing && !existing.recoveryNeeded) return sendJson(res, 200, { ok: true, restored: false });
    if (!existing && rooms.size >= MAX_ROOMS) { L.count('limits.full'); return sendJson(res, 503, { error: 'The service is full right now.' }); }
    const nr = existing || new Room(code, hostKey);
    nr.netKey = netKeyOf(ip);
    if (body.snapshot !== undefined) {
      const snapshot = getRestorer().decryptSnapshot(code, hostKey, body.snapshot);
      if (!snapshot || !nr.restoreSnapshot(snapshot)) {
        L.count('rooms.restore_snapshot_refused');
        return sendJson(res, 400, { error: 'The saved room state is invalid or could not be decrypted.' });
      }
      // The small receipt metadata is updated on every host render. Only apply it when it is newer than this checkpoint.
      if (Number.isInteger(body.version) && body.version > nr.version) {
        nr.setInfo({ name: body.name, discoverable: body.discoverable });
        if (body.opts && typeof body.opts === 'object' && !Array.isArray(body.opts)) nr.setOptsWithoutRebuild(body.opts);
      }
    } else {
      nr.setInfo({ name: body.name, discoverable: body.discoverable });
      if (body.opts && typeof body.opts === 'object') nr.setOpts(body.opts);
    }
    nr.recoveryNeeded = false;
    rooms.set(code, nr);
    notify(code);
    for (const guest of nr.guests.values()) {
      if (!guest.genres.length && ['idle', 'pending'].includes(guest.genreLookupStatus)) enrichGuestGenres(code, nr, guest);
    }
    saveRooms();
    L.count('rooms.restored');
    L.info('room.restored', { room: L.roomTag(code), rooms: rooms.size });
    return sendJson(res, 200, { ok: true, restored: true });
  }

  const room = rooms.get(code);
  if (parts[0] !== 'rooms' || !room) return sendJson(res, 404, { error: 'room not found' });
  room.touchedAt = Date.now();
  const isHost = () => safeEq(req.headers['x-host-key'] || url.searchParams.get('key') || '', room.hostKey);
  const guestFor = () => {
    const id = req.headers['x-guest-id'] || url.searchParams.get('gid') || '';
    const key = req.headers['x-guest-key'] || url.searchParams.get('gkey') || '';
    const g = room.guests.get(id);
    return g && safeEq(key, g.key) ? g : null;
  };

  // GET /api/rooms/:code  -> does it exist (for the join page)
  if (parts.length === 2 && m === 'GET') return sendJson(res, 200, { code: room.code, name: room.name, people: room.active().length, recoveryNeeded: room.recoveryNeeded });

  // GET /api/rooms/:code/events  -> SSE
  if (parts[2] === 'events' && m === 'GET') {
    let role = null, guest = null;
    if (isHost()) role = 'host';
    else if ((guest = guestFor())) role = 'guest';
    else if (url.searchParams.get('screen') === '1') role = 'screen';
    // Only the remote page asks for the remote view. A guest page whose guest the room forgot must get a 401 (so it rejoins),
    // even when the person is signed in as the room's owner; before, it got the owner's view and waited for itself forever.
    else if (auth.enabled && url.searchParams.get('remote') === '1') { const user = await auth.userFromRequest(req); if (user && room.ownerUserId === user.id) role = 'remote'; }
    if (!role) return sendJson(res, 401, { error: 'unknown key' });
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no', ...SECURITY });
    const sub = { res, role, guestId: guest && guest.id };
    if (!subs.has(code)) subs.set(code, new Set());
    subs.get(code).add(sub);
    if (guest) room.setConnected(guest.id, true);
    res.write(`retry: 2000\ndata: ${JSON.stringify(role === 'host' ? hostViewOf(room) : role === 'remote' ? remoteViewOf(room) : role === 'screen' ? room.screenView() : room.guestView(guest.id))}\n\n`);
    const ka = setInterval(() => res.write(': keepalive\n\n'), 15000);
    req.on('close', () => {
      clearInterval(ka); subs.get(code)?.delete(sub);
      if (guest) { room.setConnected(guest.id, false); notify(code); }
    });
    if (guest || role === 'host' || role === 'remote') notify(code);
    return;
  }

  const body = m === 'GET' ? {} : await readBody(req, parts[2] === 'host' && parts[3] === 'library' ? 6 * 1024 * 1024 : parts[2] === 'host' && (parts[3] === 'extras' || parts[3] === 'house') ? PLAYLIST_BODY : undefined);

  // Keep (or let go of) this room under the signed-in account. Needs the host key and a session.
  if (parts[2] === 'host' && parts[3] === 'claim' && parts.length === 4 && (m === 'POST' || m === 'DELETE')) {
    if (!auth.enabled) return sendJson(res, 404, { error: 'Accounts are not enabled on this server.' });
    if (!isHost()) return sendJson(res, 401, { error: 'unknown key' });
    if (!sameOrigin(req)) return sendJson(res, 403, { error: 'Cross-site request refused.' });
    const user = await auth.userFromRequest(req);
    if (!user) return sendJson(res, 401, { error: 'Sign in first.' });
    if (room.ownerUserId && room.ownerUserId !== user.id) return sendJson(res, 409, { error: 'This room already belongs to another account.' });
    const want = m === 'POST' ? user.id : null;
    if (want && room.ownerUserId !== want && keptBy(user.id) >= MAX_KEPT_ROOMS) return sendJson(res, 409, { error: `You keep ${MAX_KEPT_ROOMS} rooms already. Let one go first.` });
    if ((room.ownerUserId || null) !== want) {
      room.ownerUserId = want; room.version++; notify(code); saveRooms();
    }
    // A successful keep/release must mean the ownership change reached durable storage.
    // The normal room flush is debounced for routine updates, which is too late if the
    // host closes the page as soon as this request succeeds. Also retry persistence for
    // idempotent claims so a previous transient database failure can recover.
    clearTimeout(saveTimer);
    const saved = USE_DB ? await persistRoomNow(room) : writeRooms();
    if (!saved) return sendJson(res, 503, { error: 'Could not save this room right now. Please try again.' });
    return sendJson(res, 200, { ok: true, owned: !!room.ownerUserId });
  }

  // Guests
  if (parts[2] === 'guests' && parts.length === 3 && m === 'POST') {
    const g = room.addGuest(body.name, body.genres, { onNet: !!room.netKey && netKeyOf(clientIp(req)) === room.netKey, since: body.since, artists: body.artists, songs: body.songs, lookupGenres: body.lookupGenres });
    if (!g) return sendJson(res, 400, { error: 'pick a genre, an artist or a song' });
    g.connected = false; g.lostAt = Date.now(); // becomes connected when its event stream opens
    // A guest who is already signed in brings their unlocks with them.
    const member = auth.enabled && sameOrigin(req) ? await auth.userFromRequest(req) : null;
    if (member) await linkWardrobe(room, g.id, member.id);
    enrichGuestGenres(code, room, g);
    notify(code);
    return sendJson(res, 200, { guestId: g.id, guestKey: g.key, since: g.sinceAt });
  }
  if (parts[2] === 'guests' && parts.length === 4) {
    const gid = parts[3];
    const g = guestFor();
    if (!g || g.id !== gid) return sendJson(res, 401, { error: 'unknown guest' });
    if (m === 'PATCH') { room.updateGuest(gid, { name: body.name, genres: body.genres, sit: body.sit, artists: body.artists, songs: body.songs, lookupGenres: body.lookupGenres, look: body.look }); enrichGuestGenres(code, room, g); notify(code); return sendJson(res, 200, { ok: true }); }
    if (m === 'DELETE') { room.removeGuest(gid, 'left'); notify(code); return sendJson(res, 200, { ok: true }); }
  }
  // POST /api/rooms/:code/guests/:id/account  -> link this guest to the signed-in account, so their unlocks follow them
  // DELETE                                    -> unlink (after signing out); what they earned here so far is saved first
  if (parts[2] === 'guests' && parts.length === 5 && parts[4] === 'account' && (m === 'POST' || m === 'DELETE')) {
    const g = guestFor();
    if (!g || g.id !== parts[3]) return sendJson(res, 401, { error: 'unknown guest' });
    if (!auth.enabled) return sendJson(res, 404, { error: 'Accounts are not enabled on this server.' });
    if (!sameOrigin(req)) return sendJson(res, 403, { error: 'Cross-site request refused.' });
    if (m === 'DELETE') {
      const last = room.unlinkAccount(g.id);
      if (last) await saveWardrobe(null, last);
      notify(code); return sendJson(res, 200, { ok: true, account: false });
    }
    const user = await auth.userFromRequest(req);
    if (!user) return sendJson(res, 401, { error: 'Sign in first.' });
    if (!await linkWardrobe(room, g.id, user.id)) return sendJson(res, 503, { error: 'Could not reach your saved unlocks right now. Try again soon.' });
    notify(code); return sendJson(res, 200, { ok: true, account: true });
  }
  // POST /api/rooms/:code/guests/:id/here  -> "I am still here" (about once a minute from the guest page)
  if (parts[2] === 'guests' && parts.length === 5 && parts[4] === 'here' && m === 'POST') {
    const g = guestFor();
    if (!g || g.id !== parts[3]) return sendJson(res, 401, { error: 'unknown guest' });
    const onNet = g.joinedOnNet && room.netKey ? netKeyOf(clientIp(req)) === room.netKey : null;
    const idle = Number(body.idleSec); room.beat(g.id, { onNet, idleSec: Number.isFinite(idle) && idle > 0 ? Math.min(idle, 86400) : 0, hidden: body.hidden === true ? true : body.hidden === false ? false : undefined });
    notify(code);
    return sendJson(res, 200, { ok: true, away: g.away, ask: !!g.askAt });
  }
  // GET /api/rooms/:code/search?q=  -> artists and songs in this room's music that someone can name. Open to anyone who has the
  // room code, because the join page uses it before the guest exists; the per-visitor request limit above still applies.
  if (parts[2] === 'search' && parts[3] === 'album' && parts.length === 5 && m === 'GET') {
    const id = pathPart(parts[4]); // browsers send "dz:302127" as "dz%3A302127"
    // A MusicBrainz release-group id, or "dz:<number>" for a Deezer album.
    const fromDeezer = /^dz:\d{1,15}$/.test(id);
    if (!fromDeezer && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return sendJson(res, 400, { error: 'invalid album id' });
    // ?all=1 is the whole tracklist, for browsing an album; without it, the first five, to fill a guest's picks.
    const all = url.searchParams.get('all') === '1';
    try {
      const songs = await (fromDeezer ? deezer.albumTracks(id, { signal: whenGone(res), limit: all ? 50 : 5 }) : musicBrainz.albumTracks(id, { signal: whenGone(res) }));
      return sendJson(res, 200, { songs: markSongs(room, songs.slice(0, all ? 50 : 5)) });
    } catch (e) {
      if (res.destroyed || res.writableEnded) return;
      L.warn((fromDeezer ? 'deezer' : 'musicbrainz') + '.album_failed', { message: String(e && e.message || e).slice(0, 100) });
      return sendJson(res, 503, { error: 'Album tracks are unavailable right now' });
    }
  }
  // GET /api/rooms/:code/search/artist/dz:<id>  -> an artist's most played songs, for browsing from a search result.
  if (parts[2] === 'search' && parts[3] === 'artist' && parts.length === 5 && m === 'GET') {
    const id = pathPart(parts[4]);
    if (!/^dz:\d{1,15}$/.test(id)) return sendJson(res, 400, { error: 'invalid artist id' });
    if (process.env.MUSICBRAINZ_SEARCH_DISABLED === '1') return sendJson(res, 503, { error: 'Online search is turned off' });
    try {
      return sendJson(res, 200, { songs: markSongs(room, await deezer.artistTop(id, { signal: whenGone(res) })) });
    } catch (e) {
      if (res.destroyed || res.writableEnded) return;
      L.warn('deezer.artist_failed', { message: String(e && e.message || e).slice(0, 100) });
      return sendJson(res, 503, { error: "The artist's songs are unavailable right now" });
    }
  }
  if (parts[2] === 'search' && parts.length === 3 && m === 'GET') {
    L.count('picks.searches');
    const title = String(url.searchParams.get('title') || '').trim();
    const artist = String(url.searchParams.get('artist') || '').trim();
    const legacy = String(url.searchParams.get('q') || '').trim();
    const combined = title && artist;
    const query = title || artist || legacy;
    const result = room.search(combined ? title + ' ' + artist : query);
    const matchesBoth = (song) => (!title || Engine.normKey(song.title).includes(Engine.normKey(title))) &&
      (!artist || Engine.normKey(song.artist).includes(Engine.normKey(artist)));
    // Two-character searches can still find local catalogue entries, but are too broad to spend outside requests on.
    if (Engine.normKey(query).length < 3) return sendJson(res, 200, rankSearch(room, query, result, null));
    if (combined) result.songs = result.songs.filter(matchesBoth);
    if (process.env.MUSICBRAINZ_SEARCH_DISABLED === '1') {
      return sendJson(res, 200, { ...rankSearch(room, query, result, null), lookupUnavailable: true });
    }
    try {
      // whenGone: a guest who kept typing has dropped this request, so its outside requests are cancelled before they are sent.
      const external = await searchExternal(query, combined ? artist : '', whenGone(res));
      return sendJson(res, 200, rankSearch(room, combined ? title + ' ' + artist : query, result, {
        ...external, songs: combined ? external.songs.filter(matchesBoth) : external.songs,
      }));
    } catch (e) {
      if (res.destroyed || res.writableEnded) return; // the browser has gone; nobody to answer
      return sendJson(res, 200, { ...rankSearch(room, combined ? title + ' ' + artist : query, result, null), lookupUnavailable: true });
    }
  }
  if (parts[2] === 'request' && m === 'POST') {
    const g = guestFor();
    if (!g) return sendJson(res, 401, { error: 'unknown guest' });
    const result = room.addRequest(g.id, body.title, body.artist);
    if (!result.ok) return sendJson(res, 400, { error: result.error });
    notify(code); saveRooms();
    return sendJson(res, 200, { ok: true, request: result.request });
  }
  // POST /api/rooms/:code/fight/{challenge|respond|pick|finish}  -> a guest duels another guest for a song's place in line.
  // The room enforces every limit (see Room.canChallenge); a refusal says why, and retryAt when waiting will fix it.
  if (parts[2] === 'fight' && parts.length === 4 && m === 'POST') {
    const g = guestFor();
    if (!g) return sendJson(res, 401, { error: 'unknown guest' });
    const now = Date.now();
    const act = parts[3];
    let r;
    if (act === 'challenge') r = typeof body.targetId === 'string' ? room.challenge(g.id, body.targetId, now) : { ok: false, error: 'Choose someone to challenge.' };
    else if (act === 'respond') r = room.respondToFight(g.id, body.accept === true, now);
    else if (act === 'pick') r = room.pickMove(g.id, body.move, now);
    else if (act === 'finish') r = room.finishFight(g.id, body.moves, now);
    else return sendJson(res, 404, { error: 'not found' });
    notify(code);
    if (!r.ok) return sendJson(res, 400, { error: r.error, ...(r.retryAt ? { retryAt: r.retryAt } : {}) });
    return sendJson(res, 200, { ok: true });
  }
  if (parts[2] === 'vote' && m === 'POST') {
    const g = guestFor();
    if (!g) return sendJson(res, 401, { error: 'unknown guest' });
    const previous = room.nowItem && room.nowItem.track.id;
    if (!room.vote(g.id, body.v)) return sendJson(res, 400, { error: 'join the active room to vote to skip' });
    if (body.v === 'skip' && (!room.nowItem || room.nowItem.track.id !== previous)) saveRooms();
    notify(code);
    return sendJson(res, 200, { ok: true });
  }

  // Host-only
  if (parts[2] === 'host') {
    if (!isHost()) return sendJson(res, 401, { error: 'not the host' });
    const act = parts[3];
    // What the room has played: totals, genre mix, best and least liked songs. `hours` limits it to a recent session (default 12, 0 = everything).
    // From the play log when there is a database (so it reaches back beyond the room's last 400 songs), otherwise from the live room.
    if (act === 'recap' && m === 'GET' && parts.length === 4) {
      const hours = Math.min(8760, Math.max(0, Number(url.searchParams.get('hours') ?? 12) || 0));
      const live = Recap.playRows(room, 400);
      let rows = live, source = 'live';
      if (USE_DB && dbReady) {
        try { rows = Recap.mergeRows(await store.getPlays(Recap.roomHash(room.code, room.createdAt)), live); source = 'database'; }
        catch (e) { L.warn('db.read_failed', { what: 'room_plays', message: String(e && e.message).slice(0, 100) }); }
      }
      return sendJson(res, 200, { source, hours, recap: Recap.recap(rows, { since: hours ? Date.now() - hours * 3600000 : 0 }) });
    }
    // GET host/youtube-titles?ids=a,b,c (up to 50): names for the videos of a YouTube playlist the host pasted. Host only, so the
    // server is not an open proxy to YouTube.
    if (act === 'youtube-titles' && m === 'GET' && parts.length === 4) {
      const ids = [...new Set(String(url.searchParams.get('ids') || '').split(',').filter((id) => /^[A-Za-z0-9_-]{11}$/.test(id)))].slice(0, 50);
      if (!ids.length) return sendJson(res, 400, { error: 'ids are required' });
      L.count('youtube.titles', ids.length);
      return sendJson(res, 200, { videos: await videoTitles(ids) });
    }
    // GET host/played?hours=24: every song the room played in the last day (at most), newest first, with the video each one
    // played as when the host's player reported it, so the host can save it to a playlist or play it again.
    if (act === 'played' && m === 'GET' && parts.length === 4) {
      const hours = Number(url.searchParams.get('hours') ?? 24) || 24;
      return sendJson(res, 200, { hours: Math.min(24, Math.max(1, hours)), played: room.playedView(hours) });
    }
    // POST host/playlist-songs { songs }: add songs to the end of the room's own playlist (the one kept without an account).
    if (act === 'playlist-songs' && m === 'POST' && parts.length === 4) {
      if (!Array.isArray(body.songs) || !body.songs.length) return sendJson(res, 400, { error: 'songs are required' });
      const r = room.addPlaylistSongs(body.songs.slice(0, 500));
      if (r.added) { saveRooms(); notify(code); tagHousePlaylist(room); }
      return sendJson(res, 200, { ok: true, ...r });
    }
    if (act === 'advance' && m === 'POST') { room.advance(); }
    else if (act === 'opts' && m === 'POST') { room.setOpts(body); saveRooms(); }
    // GET host/house: the house picks with the whole playlist (the host view carries only its name and size).
    else if (act === 'house' && m === 'GET') return sendJson(res, 200, { house: room.house });
    else if (act === 'house' && m === 'POST') { room.setHouse(body); saveRooms(); tagHousePlaylist(room); }
    else if (act === 'known-only' && m === 'POST') { room.setKnownOnly(body.on === true, body.why === 'quota' ? 'quota' : ''); saveRooms(); }
    else if (act === 'requests' && m === 'POST') {
      if (body.remove && typeof body.id === 'string') {
        if (!room.removeRequest(body.id)) return sendJson(res, 404, { error: 'request not found' });
      } else {
        const result = room.addRequest('', body.title, body.artist, true, { yt: body.yt, artwork: body.artwork });
        if (!result.ok) return sendJson(res, 400, { error: result.error });
      }
      saveRooms();
    }
    // Duel settings (on or off, challenges per guest per window, the window) and calling a duel off.
    else if (act === 'fights' && m === 'POST') {
      if (body.cancel === true) room.cancelFight();
      else {
        /** @type {any} */ const patch = {};
        if (typeof body.enabled === 'boolean') patch.enabled = body.enabled;
        if (Number.isFinite(body.perWindow)) patch.perWindow = body.perWindow;
        if (Number.isFinite(body.windowMin)) patch.windowMin = body.windowMin;
        room.setFightOpts(patch);
      }
    }
    else if (act === 'blocks' && m === 'POST') {
      const type = body.type;
      const value = type === 'artist' ? body.artist : { title: body.title, artist: body.artist };
      const result = room.setBlock(type, value, body.remove === true);
      if (!result.ok) return sendJson(res, 400, { error: result.error });
      saveRooms();
    }
    else if (act === 'room' && m === 'POST') { room.setInfo(body); saveRooms(); }
    else if (act === 'snapshot' && m === 'GET') {
      const snapshot = getRestorer().encryptSnapshot(code, room.hostKey, room.snapshot());
      return sendJson(res, 200, { version: room.version, snapshot });
    }
    else if (act === 'guests' && parts.length === 4 && m === 'POST') {
      const g = room.addGuest(body.name, body.genres, { manual: true });
      if (!g) return sendJson(res, 400, { error: 'pick at least one genre' });
    }
    else if (act === 'guests' && parts.length === 5 && m === 'POST') {
      const id = parts[4];
      if (body.remove) room.removeGuest(id, 'was removed by the host');
      else room.updateGuest(id, { hostSit: !!body.sit, ...(body.genres ? { genres: body.genres } : {}), ...(body.name ? { name: body.name } : {}) });
    }
    else if (act === 'player' && m === 'POST') {
      if (body.trackId && room.nowItem && body.trackId !== room.nowItem.track.id) { /* stale report: ignore */ }
      else if (body.event === 'ended') {
        const current = room.nowItem;
        if (current && current.request) {
          const genres = Array.isArray(body.genres) ? body.genres.filter((g) => Engine.GENRES.includes(g)).slice(0, 3) : [];
          if (genres.length) room.addExtras(genres[0], [{ title: current.track.title, artist: current.track.artist, genres }], { pool: false, source: 'jukebox' });
        }
        room.advance();
      }
      else if (body.event === 'remote-ack' && room.remoteCommand && body.commandId === room.remoteCommand.id) { room.remotePaused = body.paused === true; room.remoteCommand = null; }
      else if (body.event === 'pause-state') room.remotePaused = body.paused === true;
      // Which video is playing for the current song, and its length: kept on the song's play for the host's Played list.
      else if (body.event === 'video') { if (room.notePlayed(String(body.trackId || ''), { yt: body.yt, duration: body.duration })) saveRooms(); return sendJson(res, 200, { ok: true }); }
      else if (body.event === 'unplayable') room.skipUnplayable(typeof body.reason === 'string' ? body.reason : '');
    }
    else if (act === 'library' && m === 'POST') {
      const r = room.setLibrary(body.provider, body.label, body.tracks, body.refresh === true);
      if (!r.accepted) return sendJson(res, 400, { error: 'no usable songs: each needs a title and a recognised genre', ...r });
      notify(code); return sendJson(res, 200, { ok: true, ...r });
    }
    else if (act === 'library' && m === 'DELETE') { room.clearLibrary(); }
    else if (act === 'songmeta' && m === 'POST') room.tagSongs(body.songs);
    else if (act === 'extras' && m === 'POST' && Number.isInteger(body.page) && body.page >= 1) {
      // A deeper page the room asked the host's browser for. Pages the room did not ask for are ignored, so a host cannot fill
      // the shared pages with searches nobody needed. A page on a shared service is cleaned and kept for every room.
      const genre = typeof body.genre === 'string' ? body.genre : '', source = typeof body.source === 'string' ? body.source : '';
      if (room.pageAsk.has(genre + ':' + body.page) && (!room.poolSource || source === room.poolSource)) {
        const tracks = Array.isArray(body.tracks) ? body.tracks : [];
        const shared = sharedPool.shareable(source) ? await sharedPool.put(source, genre, body.page, tracks, room.ownerUserId ? voterForUser(room.ownerUserId) : voterFor(room.code, room.hostKey)) : null;
        room.addPage(genre, body.page, shared || tracks, { source });
      }
    }
    else if (act === 'extras' && m === 'POST') { if (body.reset === true) room.clearExtras(); else room.addExtras(body.genre, body.tracks, { pool: body.pool === true, source: body.source, artist: typeof body.artist === 'string' ? body.artist : undefined }); }
    else if (act === 'reset' && m === 'POST') { L.info('room.reset', { room: L.roomTag(code) }); const fresh = new Room(code, room.hostKey); fresh.opts = { ...room.opts }; fresh.ownerUserId = room.ownerUserId; fresh.version = room.version + 1; rooms.set(code, fresh); subs.get(code)?.forEach((s) => s.res.end()); }
    else return sendJson(res, 404, { error: 'unknown action' });
    notify(code);
    return sendJson(res, 200, { ok: true });
  }
  return sendJson(res, 404, { error: 'not found' });
}

// ---------- static files ----------
function serveStatic(req, res, url) {
  let p = decodeURIComponent(url.pathname);
  if (p === '/config.js') {
    res.writeHead(200, { 'Content-Type': MIME['.js'], 'Cache-Control': 'no-store', ...SECURITY });
    return res.end(`window.CONFIG = ${JSON.stringify(CLIENT_CONFIG)};`);
  }
  // single-page routes (a bare 5-character code is a short join link)
  const short = /^\/([A-Za-z0-9]{5})$/.exec(p), joinCode = short ? short[1].toUpperCase() : (/^\/r\/([A-Za-z0-9]{5})$/.exec(p) || [])[1];
  if (p === '/' || p === '/demo' || p.startsWith('/host/') || p.startsWith('/remote/') || p.startsWith('/r/') || p.startsWith('/screen/') || p === '/callback' || short) {
    const room = joinCode && rooms.get(joinCode.toUpperCase());
    return fs.readFile(path.join(PUBLIC_DIR, 'index.html'), 'utf8', (err, html) => {
      if (err) { res.writeHead(404); return res.end('Not found'); }
      if (room) {
        const label = room.name ? `Join ${room.name} on Room Blend` : 'Join the music on Room Blend';
        const desc = 'Pick the genres you like. The music adapts to everyone in the room. No sign-up.';
        html = html.replace('<title>Room Blend</title>', `<title>${escHtml(label)}</title>\n<meta name="description" content="${escHtml(desc)}">\n<meta property="og:type" content="website">\n<meta property="og:site_name" content="Room Blend">\n<meta property="og:title" content="${escHtml(label)}">\n<meta property="og:description" content="${escHtml(desc)}">\n<meta name="twitter:card" content="summary">`);
      }
      res.writeHead(200, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-cache', ...SECURITY });
      res.end(html);
    });
  }
  const file = path.normalize(path.join(PUBLIC_DIR, p));
  if (!file.startsWith(PUBLIC_DIR + path.sep)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache', ...SECURITY });
    res.end(data);
  });
}

// A request path without anything that identifies a room or guest, so it can be counted and logged.
function routeOf(p) {
  return p.replace(/^\/api\/rooms\/[A-Za-z0-9]{5}(?=\/|$)/, '/api/rooms/:code').replace(/\/guests\/g[0-9a-f]+/, '/guests/:id')
    .replace(/^\/(r|host|screen)\/[A-Za-z0-9]{5}$/, '/$1/:code').replace(/^\/[A-Za-z0-9]{5}$/, '/:code');
}

// /status: counts, timings and memory for whoever runs the server. It is not public: with STATUS_KEY set it needs the key
// (?key= or the x-status-key header); without one it answers only to a request made on this machine and not through a proxy or tunnel.
function statusAllowed(req, url) {
  const key = process.env.STATUS_KEY || '';
  if (key) return safeEq(req.headers['x-status-key'] || url.searchParams.get('key') || '', key);
  const a = req.socket.remoteAddress || '';
  const local = a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1';
  return local && !req.headers['x-forwarded-for'] && !req.headers['forwarded'] && !req.headers['cf-connecting-ip'];
}
let lagMs = 0, lagLast = Date.now();
setInterval(() => { const now = Date.now(); lagMs = Math.max(0, now - lagLast - 1000); lagLast = now; }, 1000).unref();
function statusView() {
  let guests = 0, withHost = 0, pooled = 0, library = 0;
  for (const [code, r] of rooms) {
    guests += r.guests.size;
    if ([...(subs.get(code) || [])].some((x) => x.role === 'host')) withHost++;
    if (r.poolMode) pooled++; else if (r.library) library++;
  }
  const sse = { host: 0, guest: 0, screen: 0 };
  for (const set of subs.values()) for (const s of set) sse[s.role] = (sse[s.role] || 0) + 1;
  const mem = process.memoryUsage(), snap = L.snapshot();
  return {
    ok: true, node: process.version, uptimeSec: snap.uptimeSec,
    rooms: { total: rooms.size, max: MAX_ROOMS, withHostConnected: withHost, usingServiceSongs: pooled, usingOwnLibrary: library },
    guestsInRooms: guests, liveConnections: sse,
    memoryMB: { rss: Math.round(mem.rss / 1048576), heapUsed: Math.round(mem.heapUsed / 1048576) },
    eventLoopLagMs: lagMs,
    storage: { backend: store.kind, ready: dbReady, catalog: CATALOG_ON },
    counters: snap.counters, timers: snap.timers, topGenres: snap.topGenres, topSources: snap.topSources,
  };
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const t0 = process.hrtime.bigint();
  if (url.pathname !== '/healthz') {
    res.on('finish', () => {
      const ms = Number(process.hrtime.bigint() - t0) / 1e6, s = res.statusCode, route = routeOf(url.pathname);
      L.count('http.requests'); L.count('http.' + Math.floor(s / 100) + 'xx');
      if (route.startsWith('/api/')) L.observe('api_ms', ms);
      const f = { method: req.method, route, status: s, ms };
      if (s >= 500) L.error('http.error', f); else if (s === 401 || s === 403 || s === 413) L.info('http.denied', f); else L.debug('http.request', f);
    });
  }
  try {
    if (url.pathname === '/version.json') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...SECURITY });
      return res.end(JSON.stringify({ build: BUILD_ID }));
    }
    if (url.pathname === '/healthz') { res.writeHead(200, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' }); return res.end('ok'); }
    if (url.pathname === '/status') {
      if (!statusAllowed(req, url)) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found'); }
      return sendJson(res, 200, statusView());
    }
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    return serveStatic(req, res, url);
  } catch (e) {
    if (!res.headersSent) sendJson(res, e.status || 500, { error: e.status ? e.message : 'server error' });
    if (!e.status) { L.count('errors.unhandled'); L.error('request.failed', { route: routeOf(url.pathname), message: String(e && e.message), stack: String(e && e.stack || '').split('\n').slice(1, 4).join(' | ') }); }
  }
});

// Clock: promote arriving guests, drop guests who stayed disconnected, expire idle rooms.
const clock = setInterval(() => {
  const now = Date.now();
  for (const [code, room] of rooms) {
    if (now - room.touchedAt > ttlFor(room.ownerUserId) && !(subs.get(code) && subs.get(code).size)) { L.count('rooms.expired'); L.info('room.expired', { room: L.roomTag(code), ageHours: (now - room.createdAt) / 3600000, rooms: rooms.size - 1 }); rooms.delete(code); subs.delete(code); saveRooms(); continue; }
    if (room.tick(now)) notify(code);
    else if ([...room.guests.values()].some((g) => g.status === 'arriving' || (!g.connected && !g.manual))) notify(code);
  }
}, 1000);
clock.unref();
// A duel's rounds last a few seconds, so while one is on, its clock runs four times a second. Rooms without a duel cost nothing.
const fightClock = setInterval(() => {
  const now = Date.now();
  for (const [code, room] of rooms) if (room.fight && room.tickFight(now)) notify(code);
}, 250);
fightClock.unref();

if (require.main === module) {
  const level = L.configure();
  if (!USE_DB) loadRooms();
  getRestorer(); // logs now whether hosts will be able to restore rooms after a restart
  // Listening comes first: Render needs the port open quickly, and a sleeping Neon database can take a few seconds to wake.
  startDb().then(() => { if (USE_DB && dbReady) { setInterval(() => { store.sweep().catch((e) => L.warn('db.sweep_failed', { message: String(e && e.message).slice(0, 100) })); }, 6 * 3600 * 1000).unref(); store.sweep().catch(() => {}); } });
  server.listen(PORT, '0.0.0.0', () => {
    L.info('server.start', { port: PORT, node: process.version, rooms: rooms.size, logLevel: level, trustProxy: TRUST_PROXY, publicUrl: !!PUBLIC_URL, ownSpotifyApp: !CLIENT_CONFIG.clientId });
    // A person running this in a terminal gets a plain sentence as well as the JSON line.
    if (process.stdout.isTTY) console.log(`Room Blend listening on port ${PORT}${PUBLIC_URL ? ' (' + PUBLIC_URL + ')' : ''}${TRUST_PROXY ? ', trusting proxy' : ''}. Hosts ${CLIENT_CONFIG.clientId ? 'can use the built-in Spotify app or their own' : 'bring their own Spotify app'}.`);
  });
  // Crashes are logged before the process exits (a platform or Docker restarts it). Stopping saves the rooms first.
  process.on('uncaughtException', (e) => { L.error('process.crash', { message: String(e && e.message), stack: String(e && e.stack || '').split('\n').slice(1, 4).join(' | ') }); writeRooms(); Promise.race([flushRooms(), new Promise((r) => setTimeout(r, 2000))]).finally(() => process.exit(1)); });
  process.on('unhandledRejection', (e) => { L.error('process.unhandled_rejection', { message: e instanceof Error ? e.message : String(e) }); });
  // Stopping saves the rooms first. With a database that is a network round trip, so allow a few seconds (Render waits 30 before it kills us).
  const stop = (sig) => {
    L.info('server.stop', { signal: sig, rooms: rooms.size });
    clearTimeout(saveTimer); writeRooms(); server.close();
    Promise.race([flushRooms(), new Promise((r) => setTimeout(r, 5000))]).then(() => store.close()).catch(() => {}).finally(() => process.exit(0));
  };
  process.on('SIGTERM', () => stop('SIGTERM'));
  process.on('SIGINT', () => stop('SIGINT'));
}
// Test hooks: forget everything in memory and load again from the store, as a restart would.
async function restartForTest() { rooms.clear(); written.clear(); checkpointed.clear(); dbReady = false; return startDb(); }
function setAuthForTest(a) { auth = a; CLIENT_CONFIG.auth = !!a.enabled; }
module.exports = { server, rooms, CLIENT_CONFIG, musicBrainz, deezer, store, flushRooms, startDb, restartForTest, setAuthForTest };
