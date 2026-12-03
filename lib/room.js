'use strict';
const crypto = require('node:crypto');
const Engine = require('./engine');
const L = require('./log');
const CURATED = require('./catalog');
const Fight = require('./fight');
const Wardrobe = require('../public/wardrobe');
const { TRAITS } = require('./genres');

/**
 * How a song moves, for the dancers on the TV: the average energy, danceability and how electronic its genres are (0..9 each),
 * or null when none of its genres has a sound profile. TRAITS rows are [energy, electronic, decade, danceability].
 * @param {string[] | undefined} genres
 */
function grooveOf(genres) {
  const rows = (genres || []).map((g) => TRAITS[g]).filter(Boolean);
  if (!rows.length) return null;
  const avg = (/** @type {number} */ i) => Math.round(rows.reduce((t, r) => t + r[i], 0) / rows.length * 10) / 10;
  return { energy: avg(0), electronic: avg(1), dance: avg(3) };
}

const WEIGHTS = [4, 3, 2, 1];
const COLORS = 6;
const QUEUE_LEN = 5;
// Why the host's player skipped a song (POST player {event:'unplayable', reason}); anything else is logged as plain 'unplayable'.
const SKIP_REASONS = ['too-long', 'not-found', 'blocked', 'quota', 'no-key', 'rate-limited', 'search-error'];
// A locked phone drops its connection, so a guest is only removed after a long grace period.
const DISCONNECT_GRACE_MS = Number(process.env.DISCONNECT_GRACE_MS) || 180000;
// Presence signals from the guest's page (a heartbeat about once a minute).
const DOZE_DEFAULT_MIN = Number(process.env.DOZE_DEFAULT_MIN) || 30;                              // a locked / backgrounded phone stays counted this long
// Blend only when a song's room score reaches this (host-adjustable). Raised from 0.55 when genre links stopped being shrunk.
const TAU_DEFAULT = 0.65, OLD_TAU_DEFAULT = 0.55;
const OFF_NET_BEATS = 2;                                   // heartbeats from outside the room's network before "away"
const AWAY_REMOVE_MS = Number(process.env.AWAY_REMOVE_MS) || 15 * 60 * 1000; // away from the network this long: gone
const IDLE_ASK_S = Number(process.env.IDLE_ASK_S) || 3600; // no touch for this long: ask "still here?"
const IDLE_CLEAR_S = Math.min(120, IDLE_ASK_S);          // a touch this recent counts as an answer
const IDLE_ANSWER_MS = Number(process.env.IDLE_ANSWER_MS) || 5 * 60 * 1000; // unanswered this long: set to sit out
const MAX_LIBRARY = 20000;
// Seconds a new guest is "arriving" before they count. Tests only: SETTLE_DEFAULT_S=0 skips the wait (0 is a real value here).
const SETTLE_DEFAULT_S = /^\d+$/.test(process.env.SETTLE_DEFAULT_S || '') ? Math.min(60, Number(process.env.SETTLE_DEFAULT_S)) : 4;
const PRESENCE_SPEED = Number(process.env.PRESENCE_SPEED) || 1;   // tests only: make time in the room pass faster

/** What a guest has done that earns outfit pieces: minutes in the room, duels won, requests played. */
// A signed-in guest adds what their account earned in earlier rooms (g.base) to what they earn here.
const progressOf = (g) => {
  const b = g.base || {};
  return { minutes: Math.floor(((b.presentMs || 0) + (g.presentMs || 0)) / 60000), wins: (b.wins || 0) + (g.wins || 0), played: (b.played || 0) + (g.played || 0) };
};
const cleanCounts = (raw, maxMs) => {
  const n = (v, max) => (Number.isFinite(v) && v > 0 ? Math.min(Math.floor(v), max) : 0);
  const r = raw && typeof raw === 'object' ? raw : {};
  return { presentMs: n(r.presentMs, maxMs), wins: n(r.wins, 100000), played: n(r.played, 100000) };
};
const cleanProgress = (raw) => {
  const out = cleanCounts(raw, 7 * 86400000);
  // Linked to an account: who, what the account had already earned, and how much of this room's progress is already saved to it.
  if (typeof raw.userId === 'string' && raw.userId && raw.userId.length <= 200) {
    out.userId = raw.userId; out.base = cleanCounts(raw.base, 100 * 365 * 86400000); out.flushed = cleanCounts(raw.flushed, 7 * 86400000);
  }
  return out;
};
const rid = (bytes = 8) => crypto.randomBytes(bytes).toString('hex');
const pct = (v) => Math.round(v * 100);

function cleanName(n) {
  return typeof n === 'string' ? n.replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, 20) : '';
}
function cleanName2(n) { return typeof n === 'string' ? n.replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 30) : ''; }
function cleanGenres(g) {
  const out = [];
  if (Array.isArray(g)) for (const x of g) if (Engine.isPick(x) && !out.includes(x) && out.length < 4) out.push(x);
  return out;
}
const MAX_ARTISTS = 5, MAX_SONGS = 5;
const cleanText = (x, max) => (typeof x === 'string' ? x.replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, max) : '');
// A pasted youtube.com/@handle link is the same artist as the handle itself, so the two match each other.
const youtubeHandle = (n) => { const m = /^https?:\/\/(?:www\.|m\.)?youtube\.com\/(@[\w.\-]{3,30})\/?(?:[?#].*)?$/i.exec(String(n).trim()); return m ? m[1] : n; };
// Artists a guest named (names, up to 5) and songs ({title, artist}, up to 5). Duplicates by plain-text key are dropped.
function cleanArtists(a) {
  const out = [], seen = new Set();
  if (Array.isArray(a)) for (const x of a) { const name = youtubeHandle(cleanText(typeof x === 'string' ? x : x && x.name, 80)).slice(0, 60), k = Engine.normKey(name); if (name && k && !seen.has(k) && out.length < MAX_ARTISTS) { seen.add(k); out.push(name); } }
  return out;
}
/**
 * The host's house picks as stored: at most 4 genres and 6 artists, a playlist, a mode, and whether they are on.
 * mode 'alone': the house plays only while no guest is here; 'always': it is one more listener alongside the guests.
 * playlistOn: the room plays the playlist (it is kept either way, so a host without an account does not lose it).
 * use: the host's choice when the house is on, 'playlist' or 'style' (kept while the playlist has no songs yet).
 * similar: with a playlist, also play songs like it (the genres found in it, less those in `skip`); otherwise only its songs
 *          (plus songs guests named), with the guests' tastes deciding the order.
 * only: the same as "a playlist, without similar songs", kept for older readers of the room.
 */
function cleanHouse(h) {
  const o = h && typeof h === 'object' ? h : {};
  const playlist = cleanPlaylist(o.playlist);
  /** @type {any} */
  const out = {
    enabled: o.enabled === true, genres: cleanGenres(o.genres), artists: cleanArtists(o.artists).slice(0, 6), mode: o.mode === 'always' ? 'always' : 'alone',
    // playlistOn defaults to on and is kept even without a playlist, so adding one later plays it unless the host said not to.
    playlist, playlistOn: o.playlistOn !== false,
    // Off unless the host turns it on. Older rooms said only: false for a playlist mixed with more music; that reads as similar songs.
    similar: o.similar !== undefined ? o.similar === true : o.only === false,
    skip: cleanGenres(o.skip),
    // The host's choice, kept even while it has nothing to play (a playlist chosen before it has songs). Older rooms: from the rest.
    use: o.use === 'playlist' || o.use === 'style' ? o.use : playlist && o.playlistOn !== false ? 'playlist' : 'style',
  };
  out.only = !!playlist && out.playlistOn && !out.similar;
  return out;
}

// Version of the artist genres a room learns (artistTags); a room restored with an older version looks its artists up again.
const ARTIST_TAGS_V = 2;
const MAX_PLAYLIST = 500;
/**
 * A house playlist: the host's own songs, in their order. Each song is {title, artist} plus, when known, its Deezer id, cover,
 * length and room genres. id names the playlist in the host's account library, when it came from there.
 * @returns {{id: string | null, name: string, songs: Array<{title: string, artist: string, id?: string, yt?: string, artwork?: string, duration?: number, genres?: string[]}>} | null}
 */
function cleanPlaylist(p) {
  if (!p || typeof p !== 'object' || !Array.isArray(p.songs)) return null;
  const songs = [], seen = new Set();
  for (const x of p.songs) {
    if (!x || typeof x !== 'object') continue;
    const title = cleanText(x.title, 100), artist = cleanText(x.artist, 100), k = Engine.songKey(title, artist);
    if (!title || !artist || !k || seen.has(k)) continue;
    seen.add(k);
    /** @type {{title: string, artist: string, id?: string, yt?: string, artwork?: string, duration?: number, genres?: string[]}} */
    const song = { title, artist };
    if (typeof x.id === 'string' && /^dz:\d{1,15}$/.test(x.id)) song.id = x.id;
    // A YouTube video id, for songs taken from a YouTube playlist: the YouTube source plays it directly, with no search or key.
    if (typeof x.yt === 'string' && /^[A-Za-z0-9_-]{11}$/.test(x.yt)) song.yt = x.yt;
    const art = cleanArtwork(x.artwork); if (art) song.artwork = art;
    const d = Number(x.duration); if (Number.isFinite(d) && d > 0 && d < 36000) song.duration = Math.round(d);
    const genres = (Array.isArray(x.genres) ? x.genres : []).filter((g) => Engine.GENRES.includes(g)).slice(0, 3);
    if (genres.length) song.genres = [...new Set(genres)];
    songs.push(song);
    if (songs.length >= MAX_PLAYLIST) break;
  }
  if (!songs.length) return null;
  return { id: typeof p.id === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(p.id) ? p.id : null, name: cleanPlaylistName(p.name), songs };
}
function cleanPlaylistName(x) { return cleanText(x, 60) || 'House playlist'; }

function cleanSongs(a) {
  const out = [], seen = new Set();
  if (Array.isArray(a)) for (const x of a) {
    if (!x || typeof x !== 'object') continue;
    const title = cleanText(x.title, 100), artist = cleanText(x.artist, 100), k = Engine.songKey(title, artist);
    if (title && artist && !seen.has(k) && out.length < MAX_SONGS) { seen.add(k); out.push({ title, artist }); }
  }
  return out;
}
const MAX_HISTORY = 400;  // songs a room remembers having played (no-repeat window and history views)
const GENRE_HISTORY_WINDOW = 80; // recent plays used to keep genre balance continuous across queue rebuilds
const HOUSE_ID = 'house'; // the host's own picks, blended like a listener who is not a person (see setHouse)
const MAX_SEARCHED_ARTISTS = 300; // artist look-ups a room remembers, so a long-lived room with many guests coming and going stays small
const VIEW_HISTORY = 60;   // songs shown in the host and guest history lists
const PLAYED_HOURS = 24;   // how far back the host's Played list reaches (the room keeps its last MAX_HISTORY songs)
const MAX_EXTRA = 3000; // songs one room may hold from its service
// Deeper pages of a genre's search. Once a genre the room plays has fewer than MORE_BELOW songs it has not played lately, the room
// asks for its next page (first from the pages other rooms on the same service already found, then from the host's service), up
// to MAX_PAGE pages a genre, and no more than MORE_AT_ONCE genres at a time. Without this a long-running room heard the same few
// hundred songs over and over (every genre was searched once, for good).
const MORE_BELOW = 25;
const MAX_PAGE = 30;
const MORE_AT_ONCE = 2;
const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
// title|artist key used to line up a service's songs with ones the room already has.
const extraKey = (t) => norm(t.title) + '|' + norm(t.artist);
// The built-in catalogue never changes, so its keys are worked out once (not on every batch of songs a service sends).
let curatedKeySet = null;
const curatedKeys = () => curatedKeySet || (curatedKeySet = new Set(CURATED.map(extraKey)));
const cleanArtwork = (value) => { if (typeof value !== 'string' || value.length > 2048) return ''; try { const u = new URL(value); return u.protocol === 'https:' && !!u.hostname && !u.username && !u.password ? u.href : ''; } catch { return ''; } };
const cleanVideo = (x) => (typeof x === 'string' && /^[A-Za-z0-9_-]{11}$/.test(x) ? x : '');
/** What a request can carry beyond its title and artist: the song's own video and cover, so a replayed song needs no search. */
const songExtras = (x) => { const yt = cleanVideo(x && x.yt), art = cleanArtwork(x && x.artwork); return { ...(yt ? { yt } : {}), ...(art ? { artwork: art } : {}) }; };
const cleanSeconds = (x) => { const d = Number(x); return Number.isFinite(d) && d > 0 && d < 36000 ? Math.round(d) : 0; };

// A music service's own name, as the host's browser reports it ("spotify", "youtube").
const cleanSource = (v) => (typeof v === 'string' && /^[a-z][a-z0-9-]{0,19}$/.test(v) ? v : '');
const cleanEras = (v) => [...new Set((Array.isArray(v) ? v : []).filter((e) => Engine.ERAS.includes(e)))].slice(0, 2);

class Room {
  constructor(code, hostKey, now = Date.now()) {
    this.code = code;
    this.hostKey = hostKey;
    this.createdAt = now;
    this.ownerUserId = null; // the signed-in host who owns this room, if any (set by the server; never part of a checkpoint)
    this.remoteCommand = null; // one-shot command from an authenticated remote host console
    this.remotePaused = false; // last pause state acknowledged by the playback station
    this.touchedAt = now;
    this.guests = new Map();
    this.history = [];
    this.nowItem = null;
    this.queue = [];
    this.requestQueue = [];
    this.requestLimit = 2;
    // Duels between guests who both have a request waiting (lib/fight.js). Only the host's settings are saved with the room;
    // a duel in progress and the challenge log are short-lived and start fresh after a restart.
    this.fightOpts = Fight.cleanOpts(null);
    /** House picks: music the host chooses up front, so a room can play with nobody in it. mode 'alone': only while no guest is here; 'always': one more listener. */
    this.house = cleanHouse({});
    /** @type {any} */
    this.fight = null;
    /** @type {Array<{id: string, at: number, by: string, to: string, state: string, endedAt: number}>} */
    this.fightLog = [];
    /** @type {() => number} */
    this.rand = Math.random; // tests replace this to make rounds and Chaos Cards predictable
    this.blockedArtists = [];
    this.blockedSongs = [];
    this.requestStreak = 0;
    this.lastRequestGuest = '';
    this.mode = 'empty';
    this.bestRoom = 0;
    this.log = [];
    this.seed = 0;
    this.nextColor = 0;
    this.served = {};
    this.votes = {}; // trackId -> {guestId: 'up'|'down'}
    this.opts = { lambda: 0.6, tau: TAU_DEFAULT, tauV2: true, settle: SETTLE_DEFAULT_S, doze: DOZE_DEFAULT_MIN };
    this.extra = []; // songs the host's music service found for the genres in the room (each may carry the service's own id, nid)
    this.searched = new Set(); // genres the host has already asked its service about
    this.searchedArtists = new Set(); // named artists the host has already asked its service about (plain-text keys)
    /** @type {Record<string, number>} the next deeper page to ask for, per genre (1 = the first page after the room's own search) */
    this.pages = {};
    this.pagesDone = new Set(); // genres whose search has no more pages
    this.poolSource = ''; // the music service the room's songs come from ("spotify", "youtube"): pages are shared per service
    /** @type {Set<string>} "genre:page" the server found no shared copy of, so the host's browser searches for it (not saved) */
    this.pageAsk = new Set();
    this.moreMemo = { key: '', want: /** @type {Array<{genre: string, page: number}>} */ ([]) };
    /** @type {Map<string, string[]>} room genres of house-playlist artists, learned in the background (artist key -> genres) */
    this.artistTags = new Map();
    this.namedSig = ''; // what guests have named, last time the songs to choose from were assembled (see rebuild)
    // The host's YouTube source has no API key, so it can only play songs whose video is already known (a found video id, or one
    // from a pasted YouTube playlist). The room then chooses only from those, instead of skipping song after song.
    this.knownOnly = false;
    this.poolMode = false; // true once the service supplies the songs; the built-in list is then only a fallback
    this.name = ''; // optional room name shown to guests
    this.discoverable = true; // listed for people on the same network
    this.netKey = '';
    this.library = null; // the host's own catalogue, when their music source has one
    this.libraryNeedsReconnect = false;
    this.recoveryNeeded = false;
    this.source = { kind: 'curated', provider: '', label: '', dropped: 0 };
    this.rebuildCatalog();
    this.version = 0;
    this.wardrobeOut = [];   // account saves waiting for the server to write them (guests who left)
  }

  // A bounded, JSON-safe snapshot of the live room. The host's own library is deliberately
  // excluded: the host browser reconnects its provider and sends a fresh catalogue after restore.
  snapshot() {
    const ownLibrary = !!this.library || this.libraryNeedsReconnect;
    return {
      schema: 1, version: this.version, createdAt: this.createdAt, touchedAt: this.touchedAt,
      name: this.name, discoverable: this.discoverable, opts: this.opts,
      guests: [...this.guests.values()],
      history: this.history.slice(-MAX_HISTORY),
      nowItem: this.nowItem,
      queue: this.queue.slice(0, QUEUE_LEN),
      requestQueue: this.requestQueue.slice(0, 100), requestLimit: this.requestLimit,
      fightOpts: this.fightOpts, house: this.house, artistTags: [...this.artistTags].slice(-500), artistTagsV: ARTIST_TAGS_V, knownOnly: this.knownOnly,
      blockedArtists: this.blockedArtists.slice(0, 100), blockedSongs: this.blockedSongs.slice(0, 200),
      requestStreak: this.requestStreak, lastRequestGuest: this.lastRequestGuest,
      mode: this.mode, bestRoom: this.bestRoom,
      log: this.log.slice(0, 14), seed: this.seed, nextColor: this.nextColor,
      served: this.served, votes: this.votes,
      extra: this.extra.slice(0, MAX_EXTRA),
      searched: [...this.searched],
      searchedArtists: [...this.searchedArtists],
      pages: this.pages, pagesDone: [...this.pagesDone], poolSource: this.poolSource,
      poolMode: this.poolMode,
      source: this.source,
      libraryNeedsReconnect: ownLibrary,
    };
  }

  // Hydrate only known room fields. Presence is always cold after a restart: guests get
  // a reconnect grace period, and no stale network/idle signal can remove them immediately.
  restoreSnapshot(data, now = Date.now()) {
    if (!data || data.schema !== 1 || !Array.isArray(data.guests) || data.guests.length > 40) return false;
    const guests = new Map();
    for (const raw of data.guests) {
      if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string' || !/^g[0-9a-f]{8}$/.test(raw.id) ||
          typeof raw.key !== 'string' || !/^[a-f0-9]{32}$/.test(raw.key) || guests.has(raw.id)) continue;
      const genres = cleanGenres(raw.genres), artists = cleanArtists(raw.artists), songs = cleanSongs(raw.songs);
      if (!genres.length && !artists.length && !songs.length) continue;
      const manual = raw.manual === true, sit = raw.sit === true, hostSit = raw.hostSit === true;
      guests.set(raw.id, {
        id: raw.id, key: raw.key, name: cleanName(raw.name) || 'Guest', genres, artists, songs,
        lookupGenres: true,
        artistGenres: raw.artistGenres && typeof raw.artistGenres === 'object' && !Array.isArray(raw.artistGenres) ? raw.artistGenres : {},
        genreLookupStatus: ['idle', 'pending', 'ready', 'partial', 'unavailable', 'no-match'].includes(raw.genreLookupStatus) ? raw.genreLookupStatus : 'idle',
        color: Number.isInteger(raw.color) ? ((raw.color % COLORS) + COLORS) % COLORS : 0,
        status: sit || hostSit ? 'sitting' : 'active', arriveAt: 0,
        sit, hostSit, manual, connected: manual, lostAt: manual ? null : now,
        sinceAt: Math.min(now, Math.max(now - 86400000, Number(raw.sinceAt) || now)),
        joinedOnNet: false, hiddenAt: null, offBeats: 0, away: '', awaySince: null, askAt: null, lastBeat: now,
        ...cleanProgress(raw),
      });
      const restored = guests.get(raw.id);
      restored.look = raw.look ? Wardrobe.clean(raw.look, progressOf(restored), raw.id) : null;
      if (restored.userId) restored.lookDirty = raw.lookDirty === true;
    }
    this.createdAt = Number.isFinite(data.createdAt) ? data.createdAt : now;
    this.touchedAt = now;
    this.name = cleanName2(data.name);
    this.discoverable = data.discoverable !== false;
    if (data.opts && typeof data.opts === 'object' && !Array.isArray(data.opts)) {
      this.opts = { ...this.opts };
      this.setOptsWithoutRebuild(data.opts);
    }
    this.guests = guests;
    this.history = Array.isArray(data.history) ? data.history.slice(-MAX_HISTORY).filter((h) => h && typeof h === 'object').map((h) => {
      const genreExposure = {};
      if (h.genreExposure && typeof h.genreExposure === 'object' && !Array.isArray(h.genreExposure)) {
        for (const [id, genres] of Object.entries(h.genreExposure)) if (guests.has(id)) genreExposure[id] = cleanGenres(genres);
      }
      const out = { ...h, genreExposure };
      delete out.video; delete out.duration;
      const video = cleanVideo(h.video), duration = cleanSeconds(h.duration);
      if (video) out.video = video;
      if (duration) out.duration = duration;
      return out;
    }) : [];
    this.nowItem = data.nowItem && typeof data.nowItem === 'object' ? data.nowItem : null;
    this.queue = Array.isArray(data.queue) ? data.queue.slice(0, QUEUE_LEN) : [];
    this.requestQueue = Array.isArray(data.requestQueue) ? data.requestQueue.slice(0, 100).filter((r) => r && typeof r.id === 'string' && typeof r.title === 'string' && typeof r.artist === 'string' && r.title.trim() && r.artist.trim()).map((r) => ({ id: r.id.slice(0, 40), title: cleanText(r.title, 100), artist: cleanText(r.artist, 100), guestId: typeof r.guestId === 'string' && guests.has(r.guestId) ? r.guestId : '', requester: cleanName2(r.requester) || 'Guest', at: Number.isFinite(r.at) ? r.at : now, genres: cleanGenres(r.genres), ...songExtras(r) })) : [];
    this.requestLimit = Number.isInteger(data.requestLimit) ? Math.max(0, Math.min(10, data.requestLimit)) : (data.requestLimitEnabled === false ? 0 : 2);
    this.fightOpts = Fight.cleanOpts(data.fightOpts);
    this.house = cleanHouse(data.house);
    this.knownOnly = data.knownOnly === true;
    this.artistTags = new Map();
    // Genres learned before the last fix to artist lookups ("Tool" came back as a classical composer) are dropped and looked up again.
    if (Array.isArray(data.artistTags) && data.artistTagsV === ARTIST_TAGS_V) for (const e of data.artistTags) if (Array.isArray(e) && typeof e[0] === 'string' && Array.isArray(e[1])) this.setArtistTags(e[0], e[1]);
    this.fight = null; this.fightLog = [];
    this.blockedArtists = Array.isArray(data.blockedArtists) ? [...new Set(data.blockedArtists.map((x) => cleanText(x, 80)).filter(Boolean))].slice(0, 100) : [];
    this.blockedSongs = Array.isArray(data.blockedSongs) ? data.blockedSongs.filter((x) => x && typeof x === 'object').map((x) => ({ title: cleanText(x.title, 100), artist: cleanText(x.artist, 100) })).filter((x) => x.title && x.artist).filter((x, i, a) => a.findIndex((y) => Engine.songKey(y.title, y.artist) === Engine.songKey(x.title, x.artist)) === i).slice(0, 200) : [];
    this.requestStreak = Number.isInteger(data.requestStreak) ? Math.max(0, Math.min(2, data.requestStreak)) : 0;
    this.lastRequestGuest = typeof data.lastRequestGuest === 'string' ? data.lastRequestGuest : '';
    this.mode = typeof data.mode === 'string' ? data.mode : 'empty';
    this.bestRoom = Number.isFinite(data.bestRoom) ? data.bestRoom : 0;
    this.log = Array.isArray(data.log) ? data.log.filter((x) => typeof x === 'string').slice(0, 14) : [];
    this.seed = Number.isInteger(data.seed) && data.seed >= 0 ? data.seed : 0;
    this.nextColor = Number.isInteger(data.nextColor) && data.nextColor >= 0 ? data.nextColor : guests.size;
    this.served = {};
    if (data.served && typeof data.served === 'object' && !Array.isArray(data.served)) {
      for (const id of guests.keys()) if (Number.isFinite(data.served[id])) this.served[id] = Math.max(0, data.served[id]);
    }
    this.votes = {};
    if (data.votes && typeof data.votes === 'object' && !Array.isArray(data.votes)) {
      for (const [trackId, voters] of Object.entries(data.votes)) {
        if (!voters || typeof voters !== 'object' || Array.isArray(voters)) continue;
        const valid = {};
        for (const [id, vote] of Object.entries(voters)) if (guests.has(id) && (vote === 'up' || vote === 'down')) valid[id] = vote;
        if (Object.keys(valid).length) this.votes[trackId] = valid;
      }
    }
    this.extra = Array.isArray(data.extra) ? data.extra.slice(0, MAX_EXTRA).filter((t) =>
      t && typeof t.id === 'string' && typeof t.title === 'string' && typeof t.artist === 'string' &&
      Array.isArray(t.genres) && t.genres.some((g) => Engine.GENRES.includes(g))
    ).map((t) => ({ id: t.id.slice(0, 64), title: t.title.slice(0, 100), artist: t.artist.slice(0, 100),
      genres: cleanGenres(t.genres).slice(0, 3), ...(typeof t.nid === 'string' && /^[A-Za-z0-9:_-]{1,64}$/.test(t.nid) ? { nid: t.nid } : {}), ...(typeof t.yt === 'string' && /^[A-Za-z0-9_-]{11}$/.test(t.yt) ? { yt: t.yt } : {}), ...(cleanArtwork(t.artwork) ? { artwork: cleanArtwork(t.artwork) } : {}) })) : [];
    this.searched = new Set(Array.isArray(data.searched) ? data.searched.filter((g) => Engine.GENRES.includes(g)) : []);
    this.searchedArtists = new Set(Array.isArray(data.searchedArtists) ? data.searchedArtists.filter((x) => typeof x === 'string').slice(-MAX_SEARCHED_ARTISTS) : []);
    this.pages = {};
    if (data.pages && typeof data.pages === 'object') for (const [g, n] of Object.entries(data.pages)) if (Engine.GENRES.includes(g) && Number.isInteger(n) && n >= 1 && n <= MAX_PAGE + 1) this.pages[g] = n;
    this.pagesDone = new Set(Array.isArray(data.pagesDone) ? data.pagesDone.filter((g) => Engine.GENRES.includes(g)) : []);
    this.poolSource = cleanSource(data.poolSource);
    this.poolMode = data.poolMode === true;
    this.libraryNeedsReconnect = data.libraryNeedsReconnect === true;
    this.source = data.source && typeof data.source === 'object'
      ? (data.source.kind === 'library' ? { kind: 'curated', provider: String(data.source.provider || '').slice(0, 20), label: String(data.source.label || '').slice(0, 60), dropped: 0 } : data.source)
      : { kind: 'curated', provider: '', label: '', dropped: 0 };
    this.library = null;
    this.rebuildCatalog();
    this.queue = this.queue.filter((x) => x && x.track && !this.isBlockedTrack(x.track));
    this.requestQueue = this.requestQueue.filter((x) => !this.isBlockedTrack(x));
    if (this.nowItem && this.isBlockedTrack(this.nowItem.track)) this.nowItem = null;
    this.version = Number.isInteger(data.version) && data.version >= 0 ? data.version : 0;
    if (!this.nowItem && (this.queue.length || this.requestQueue.length)) this.advance(true, now);
    this.recoveryNeeded = false;
    return true;
  }

  setOptsWithoutRebuild(o) {
    if (typeof o.doze === 'number') this.opts.doze = Math.min(240, Math.max(5, Math.round(o.doze)));
    if (typeof o.lambda === 'number') this.opts.lambda = Math.min(1, Math.max(0, o.lambda));
    // A room saved before the genre overhaul (December 2026) at the old default blend threshold moves to the new default:
    // links between genres now count as written, so 0.55 would blend rooms that should take turns.
    if (typeof o.tau === 'number') this.opts.tau = o.tau === OLD_TAU_DEFAULT && !o.tauV2 ? TAU_DEFAULT : Math.min(0.95, Math.max(0.1, o.tau));
    this.opts.tauV2 = true;
    if (typeof o.settle === 'number') this.opts.settle = Math.min(60, Math.max(0, Math.round(o.settle)));
  }

  isBlockedTrack(track) {
    if (!track) return false;
    const artist = norm(track.artist);
    if (this.blockedArtists.some((name) => norm(name) === artist)) return true;
    const key = Engine.songKey(track.title, track.artist);
    return this.blockedSongs.some((song) => Engine.songKey(song.title, song.artist) === key);
  }

  rebuildCatalog() {
    let tracks = this.library || (this.poolMode ? this.poolCatalog() : [...CURATED, ...this.extra]);
    const pl = this.playlistInPlay() ? this.house.playlist.songs : null;
    if (pl) {
      const keyOf = (t) => Engine.songKey(t.title, t.artist), inPlaylist = new Set(pl.map(keyOf));
      if (this.library) {
        // A host playing their own files can only play what they have: the playlist picks out matching songs.
        if (this.playsPlaylistOnly()) tracks = tracks.filter((t) => inPlaylist.has(keyOf(t)) || this.namedByGuests(t));
      } else {
        const have = new Map(tracks.map((t) => [keyOf(t), t]));
        // A song the room already has keeps its copy, but takes the artist's looked-up genres when the room has them.
        const fromPlaylist = pl.map((x) => {
          const t = have.get(keyOf(x)), looked = this.artistTags.get(Engine.normKey(x.artist)) || [];
          return t ? (looked.length && looked.join('|') !== (t.genres || []).join('|') ? { ...t, genres: looked.slice(0, 3) } : t) : this.playlistTrack(x);
        });
        tracks = this.playsPlaylistOnly()
          ? [...fromPlaylist, ...tracks.filter((t) => !inPlaylist.has(keyOf(t)) && this.namedByGuests(t))]
          : [...tracks.filter((t) => !inPlaylist.has(keyOf(t))), ...fromPlaylist];
        // A playlist song's YouTube video plays without a search, so it goes on whichever copy of the song the room uses
        // (copied, never changing the built-in list).
        const ytOf = new Map(pl.filter((x) => x.yt).map((x) => [keyOf(x), x.yt]));
        if (ytOf.size) tracks = tracks.map((t) => (!t.yt && !t.nid && ytOf.has(keyOf(t)) ? { ...t, yt: ytOf.get(keyOf(t)) } : t));
      }
    }
    if (this.knownOnly && !this.library) tracks = tracks.filter((t) => t.nid || t.yt);
    this.catalog = Engine.makeCatalog(tracks.filter((track) => !this.isBlockedTrack(track)));
  }

  /** The host's YouTube source starts or stops working without search: no API key, or the day's searches are used up (see knownOnly). */
  /** @param {boolean} on @param {string} [why] 'quota' when the key is fine but today's searches are gone */
  setKnownOnly(on, why) {
    if (this.knownOnly === !!on) return false;
    this.knownOnly = !!on;
    this.rebuildCatalog();
    const ids = new Set(this.catalog.tracks.map((t) => t.id));
    this.queue = this.queue.filter((q) => ids.has(q.track.id));
    L.info('room.known_only', { room: L.roomTag(this.code), on: this.knownOnly, why: this.knownOnly ? (why === 'quota' ? 'quota' : 'no-key') : '' });
    this.rebuild(!this.knownOnly ? null : why === 'quota'
      ? 'YouTube searches are used up until midnight Pacific time, so only songs with a known video can play'
      : 'YouTube has no API key, so only songs with a known video can play', true);
    return true;
  }

  // A playlist song as a track the room can choose. Same id scheme as the songs the host's service finds, so the two merge.
  // Genres: the song's own, else what is known of its artist (filled in the background by the server), else none yet.
  playlistTrack(x) {
    const key = norm(x.title) + '|' + norm(x.artist);
    // The artist's looked-up genres come first: a genre saved on the song may be a stale guess copied from a search result.
    const looked = this.artistTags.get(Engine.normKey(x.artist)) || [];
    const genres = looked.length ? looked : x.genres && x.genres.length ? x.genres : [];
    /** @type {Track} */
    const t = { id: 'x' + crypto.createHash('sha1').update(key).digest('hex').slice(0, 10), title: x.title, artist: x.artist, genres: genres.slice(0, 3), house: true };
    if (x.artwork) t.artwork = x.artwork;
    if (x.yt) t.yt = x.yt;
    return t;
  }

  /** True when the room plays only the house playlist: a small, chosen list that should cycle rather than run dry. */
  /** House playlist songs mixed with other music come back once about half the playlist has played since. */
  playlistRepeats() {
    const pl = this.playlistInPlay() ? this.house.playlist.songs : null;
    if (!pl || !pl.length || this.playsPlaylistOnly()) return {};
    const keys = new Set(pl.map((x) => Engine.songKey(x.title, x.artist)));
    const repeatable = new Set(this.catalog.tracks.filter((t) => keys.has(Engine.songKey(t.title, t.artist))).map((t) => t.id));
    return { repeatable, repeatAfter: Math.max(1, Math.min(pl.length - 1, Math.floor(pl.length / 2))) };
  }
  /** The house is set to play its playlist, and has one. */
  playlistInPlay() { const h = this.house; return !!(h && h.enabled && h.use === 'playlist' && h.playlist); }
  playsPlaylistOnly() { return this.playlistInPlay() && !this.house.similar; }

  // In "only the playlist" mode, the songs guests named (or their named artists' songs, once found) still get in.
  namedByGuests(t) {
    const k = Engine.songKey(t.title, t.artist), a = Engine.artistKeys(t.artist);
    return this.active().some((g) => g.songs.some((x) => Engine.songKey(x.title, x.artist) === k) || g.artists.some((n) => a.has(Engine.normKey(n))));
  }

  // Room genres for artists, learned in the background for playlist songs that arrive without any (see server.js tagHousePlaylist).
  /** @param {string} artist @param {string[]} genres */
  setArtistTags(artist, genres) {
    const k = Engine.normKey(artist), clean = (genres || []).filter((g) => Engine.GENRES.includes(g)).slice(0, 3);
    if (!k || !clean.length || (this.artistTags.get(k) || []).join('|') === clean.join('|')) return false;
    this.artistTags.set(k, clean);
    if (this.artistTags.size > 2000) this.artistTags.delete(this.artistTags.keys().next().value);
    return true;
  }

  // Playlist artists the room has not looked up yet: the server asks MusicBrainz and calls setArtistTags. Every artist is looked
  // up, even when its songs arrived with genres, because those may be a stale guess and the lookup is what the room trusts.
  untaggedPlaylistArtists() {
    const pl = this.house && this.house.playlist ? this.house.playlist.songs : [];
    const out = new Map();
    for (const x of pl) {
      const k = Engine.normKey(x.artist);
      if (!this.artistTags.has(k) && !out.has(k)) out.set(k, x.artist);
    }
    return [...out.values()];
  }

  // The service's songs, plus built-in songs only where the service came back thin for a genre the host asked about
  // (so a room never goes quiet), and always for holidays, whose famous songs are the point.
  poolCatalog() {
    const MIN_POOL = 12, keyOf = (t) => norm(t.title) + '|' + norm(t.artist);
    const have = {};
    for (const t of this.extra) for (const g of t.genres) have[g] = (have[g] || 0) + 1;
    const seen = new Set(this.extra.map(keyOf));
    const fallback = CURATED.filter((t) => {
      const p = t.genres[0];
      const wanted = Engine.HOLIDAYS.includes(p) || (this.searched.has(p) && (have[p] || 0) < MIN_POOL);
      return wanted && !seen.has(keyOf(t));
    });
    return [...this.extra, ...fallback];
  }

  // Back to the built-in list (the host switched to a source that does not supply songs by genre).
  clearExtras() {
    if (!this.extra.length && !this.poolMode && !this.searched.size && !this.searchedArtists.size && !this.poolSource) return false;
    L.info('pool.cleared', { room: L.roomTag(this.code), songs: this.extra.length });
    this.extra = []; this.searched = new Set(); this.searchedArtists = new Set(); this.poolMode = false; this.knownOnly = false;
    this.pages = {}; this.pagesDone = new Set(); this.poolSource = ''; this.pageAsk = new Set();
    this.rebuildCatalog();
    const ids = new Set(this.catalog.tracks.map((t) => t.id));
    this.queue = this.queue.filter((q) => ids.has(q.track.id));
    this.rebuild(null, true);
    return true;
  }

  // The host's music source supplies its own songs (local files, a Navidrome server...). Replaces the built-in list.
  // refresh = true: the host's service was re-read while the room runs. Keep the song that is playing and the queue.
  /** @param {string} provider @param {string} label @param {Track[]} tracks @param {boolean} [refresh] */
  setLibrary(provider, label, tracks, refresh = false) {
    const seen = new Set(), out = [];
    let dropped = 0;
    for (const t of Array.isArray(tracks) ? tracks.slice(0, MAX_LIBRARY) : []) {
      const id = t && typeof t.id === 'string' ? t.id.slice(0, 64) : '';
      const title = t && typeof t.title === 'string' ? t.title.replace(/[\u0000-\u001f]/g, '').trim().slice(0, 100) : '';
      const artist = t && typeof t.artist === 'string' ? t.artist.replace(/[\u0000-\u001f]/g, '').trim().slice(0, 100) : '';
      const genres = cleanGenres(t && t.genres).filter((x) => Engine.GENRES.includes(x)).slice(0, 3);
      if (!id || !title || !genres.length || seen.has(id)) { dropped++; continue; }
      seen.add(id);
      out.push({ id: 'L' + id, title, artist: artist || 'Unknown artist', genres });
    }
    if (!out.length) return { accepted: 0, dropped };
    const providerKey = String(provider || '').slice(0, 20);
    const same = (refresh && this.library && this.source.provider === providerKey) || (this.libraryNeedsReconnect && this.source.provider === providerKey);
    const before = same ? (this.library ? this.library.length : 0) : 0;
    this.libraryNeedsReconnect = false;
    this.library = out;
    this.source = { kind: 'library', provider: String(provider || '').slice(0, 20), label: String(label || '').slice(0, 60), dropped };
    this.rebuildCatalog();
    if (same) {
      const ids = new Set(out.map((t) => t.id));
      this.queue = this.queue.filter((q) => ids.has(q.track.id));
      this.addLog(`Synced ${this.source.label || this.source.provider}: ${out.length} songs (${out.length - before >= 0 ? '+' : ''}${out.length - before}).`);
      this.rebuild(null, true);
    } else {
      this.queue = []; this.nowItem = null;
      this.addLog(`Music source set to ${this.source.label || this.source.provider}: ${out.length} songs.`);
      this.rebuild(null, false);
    }
    L.tally('source', this.source.provider || 'library');
    L.info('library.set', { room: L.roomTag(this.code), provider: this.source.provider, songs: out.length, dropped, refresh: !!same });
    return { accepted: out.length, dropped, synced: !!same };
  }

  clearLibrary() {
    if (!this.library && !this.libraryNeedsReconnect) return false;
    this.library = null;
    this.libraryNeedsReconnect = false;
    this.source = { kind: 'curated', provider: '', label: '', dropped: 0 };
    this.rebuildCatalog();
    this.queue = []; this.nowItem = null;
    L.info('library.cleared', { room: L.roomTag(this.code) });
    this.addLog('Back to the built-in song list.');
    this.rebuild(null, false);
    return true;
  }

  addLog(msg) { this.log.unshift(msg); this.log = this.log.slice(0, 14); }
  bump(now = Date.now()) { this.version++; this.touchedAt = now; }

  active() { return [...this.guests.values()].filter((g) => g.status === 'active'); }

  /** The house as a listener-shaped object, or null when it is off, empty, or (in 'alone' mode) when real guests are here. Never a person: no votes, no seat, not counted. */
  /** Which house music is set: 'off', 'playlist' (only its songs), 'similar' (the playlist plus songs like it) or 'style'. */
  houseKind() {
    const h = this.house;
    if (!h || !h.enabled) return 'off';
    if (h.use === 'playlist') return h.playlist && h.similar ? 'similar' : 'playlist';
    return 'style';
  }
  /** The genres a house playlist leans to, most first, from its songs' genres in this room (the host can drop any of them). */
  playlistGenres() {
    const pl = this.house && this.house.playlist ? this.house.playlist.songs : [];
    if (!pl.length) return [];
    const keys = new Set(pl.map((x) => Engine.songKey(x.title, x.artist)));
    /** @type {Record<string, number>} */
    const score = {};
    let n = 0;
    for (const t of this.catalog.tracks) {
      if (!keys.has(Engine.songKey(t.title, t.artist))) continue;
      const gs = (t.genres || []).filter((x) => Engine.GENRES.includes(x) && !Engine.HOLIDAYS.includes(x) && !Engine.ERAS.includes(x));
      if (!gs.length) continue;
      n++;
      gs.forEach((x, i) => { score[x] = (score[x] || 0) + (i === 0 ? 1 : 0.5 / (gs.length - 1 || 1)); });
    }
    return Object.entries(score).filter(([, s]) => n && s / n >= 0.1).sort((a, b) => b[1] - a[1]).slice(0, 5).map((e) => e[0]);
  }
  houseGuest() {
    const h = this.house, kind = this.houseKind();
    if (kind === 'off') return null;
    const songs = kind === 'style' || !h.playlist ? [] : h.playlist.songs;
    // A playlist alone is the house's taste; with similar songs its own genres (less any the host dropped) reach further;
    // the hand-picked genres and artists apply only to "Play a style".
    const genres = kind === 'style' ? h.genres : kind === 'similar' ? this.playlistGenres().filter((g) => !h.skip.includes(g)) : [];
    const artists = kind === 'style' ? h.artists : [];
    if (!genres.length && !artists.length && !songs.length) return null;
    // A playlist keeps playing alongside guests (their tastes shape it); a style can step aside for them.
    if (kind === 'style' && h.mode !== 'always' && this.active().length > 0) return null;
    // The playlist's songs count as the house's own named songs: a perfect fit for the house, ranked for everyone else by genre.
    return { id: HOUSE_ID, name: 'House', genres, artists, songs: songs.map((x) => ({ title: x.title, artist: x.artist })), status: 'active', house: true };
  }
  /** Everyone whose taste shapes the blend: the active guests, plus the house when it is playing. */
  blenders() { const h = this.houseGuest(); return h ? [...this.active(), h] : this.active(); }

  /** Host sets the house picks. Turning it on with nobody here starts the music; changing it re-blends. */
  setHouse(patch, now = Date.now()) {
    const before = JSON.stringify(this.house);
    /** @type {any} */ let p = patch && typeof patch === 'object' ? patch : {};
    // A caller that does not name the choice (older clients and the API) has it worked out from the playlist and playlistOn.
    const merged = { ...this.house, ...p };
    if (p.use === undefined) delete merged.use;
    if (p.similar === undefined && typeof p.only === 'boolean') merged.similar = !p.only; // an older caller's word for it
    this.house = cleanHouse(merged);
    if (JSON.stringify(this.house) === before) return false;
    // The house must not jump the queue the moment it joins: start it level with the listeners who have had the least air time.
    if (this.house.enabled && this.served[HOUSE_ID] === undefined) { const v = Object.values(this.served); this.served[HOUSE_ID] = v.length ? Math.min(...v) : 0; }
    if (!this.house.enabled) delete this.served[HOUSE_ID];
    this.rebuildCatalog(); // the playlist is part of what the room can choose from
    this.rebuild(this.house.enabled ? (this.house.use === 'playlist' ? 'The host set the house playlist' : 'The host set the house style') : 'The host turned house music off', false);
    return true;
  }
  // Infer from matching room songs and, when enabled, cached tags for the named artists.
  // Holidays are never guessed; they have to be asked for by name.
  inferredGenres(g) {
    if (!g.artists.length && !g.songs.length) return [];
    const wa = new Set(g.artists.map(Engine.normKey)), ws = new Set(g.songs.map((x) => Engine.songKey(x.title, x.artist)));
    const keys = Engine.trackKeys(this.catalog);
    /** @type {Record<string, number>} */
    const score = {};
    this.catalog.tracks.forEach((t, i) => {
      const k = keys[i];
      const w = ws.has(k.song) ? 2 : [...k.artists].some((a) => wa.has(a)) ? 1 : 0;
      if (!w) return;
      const gs = (t.genres || []).filter((x) => Engine.GENRES.includes(x) && !Engine.HOLIDAYS.includes(x));
      for (const x of gs) score[x] = (score[x] || 0) + w / gs.length;
    });
    const externalArtists = [...new Set([...g.artists, ...g.songs.map((x) => x.artist)].map(Engine.normKey))];
    for (const artist of externalArtists) {
      const tags = g.artistGenres && g.artistGenres[artist];
      const total = tags ? tags.reduce((sum, tag) => sum + tag.count, 0) : 0;
      if (!total) continue;
      for (const tag of tags) score[tag.genre] = (score[tag.genre] || 0) + 4 * tag.count / total;
    }
    return Object.entries(score).sort((a, b) => b[1] - a[1]).slice(0, 3).map((e) => e[0]);
  }

  /** @returns {Taste} */
  tasteOf(g) {
    if (g.genres.length) return Engine.tasteFromPicks(g.genres, WEIGHTS);
    const guess = this.inferredGenres(g);
    if (guess.length) return Engine.tasteFromPicks(guess, WEIGHTS);
    // Named only songs we do not hold yet: go along with the room until the host's music source finds them.
    /** @type {Taste} */
    const merged = {};
    for (const o of this.active()) if (o !== g && o.genres.length) for (const [k, v] of Object.entries(Engine.tasteFromPicks(o.genres, WEIGHTS))) merged[k] = (merged[k] || 0) + v;
    return merged;
  }

  // ---------- guests ----------
  /** @param {string} name @param {GenrePick[]} genres @param {any} [opts] @param {number} [nowArg] */
  addGuest(name, genres, opts = {}, nowArg) {
    const now = opts.now ?? nowArg ?? Date.now();
    const gs = cleanGenres(genres), artists = cleanArtists(opts.artists), songs = cleanSongs(opts.songs);
    // A guest needs something to go on: a genre, or at least one named artist or song.
    if (!gs.length && !artists.length && !songs.length) return null;
    if (this.guests.size >= 40) return null;
    const act = this.active();
    const mean = act.length ? act.reduce((s, g) => s + (this.served[g.id] || 0), 0) / act.length : 0;
    const settle = opts.immediate ? 0 : this.opts.settle;
    const id = 'g' + rid(4);
    const g = {
      id, key: rid(16), name: cleanName(name) || 'Guest', genres: gs, artists, songs,
      lookupGenres: true, artistGenres: {}, genreLookupStatus: 'idle',
      color: this.nextColor++ % COLORS, status: settle > 0 ? 'arriving' : 'active', arriveAt: now + settle * 1000,
      sit: false, hostSit: false, manual: !!opts.manual, connected: !!opts.manual, lostAt: null,
      sinceAt: Math.min(now, Math.max(now - 86400000, Number(opts.since) || (this.nowItem && this.history.length ? this.history[this.history.length - 1].at || now : now))), joinedOnNet: !!opts.onNet, hiddenAt: null, offBeats: 0, away: '', awaySince: null, askAt: null, lastBeat: now,
      look: null, presentMs: 0, wins: 0, played: 0,
    };
    this.applySit(g);
    this.guests.set(id, g);
    this.served[id] = mean;
    this.addLog(`${g.name} joined${g.status === 'arriving' ? `. Counting in ${settle} s.` : '.'}`);
    L.count('guests.joined'); for (const x of gs) L.tally('genre', x);
    if (g.artists.length) L.count('picks.artists', g.artists.length);
    if (g.songs.length) L.count('picks.songs', g.songs.length);
    L.info('guest.joined', { room: L.roomTag(this.code), guests: this.guests.size, picks: gs.length, manual: !!opts.manual });
    if (g.status === 'active') this.rebuild(null, false); else this.bump(now);
    return g;
  }

  applySit(g) {
    if (g.status === 'arriving') return;
    g.status = g.sit || g.hostSit || g.away ? 'sitting' : 'active';
  }

  updateGuest(id, patch) {
    const g = this.guests.get(id);
    if (!g) return false;
    const msgs = [];
    if (patch.name !== undefined) { const n = cleanName(patch.name); if (n && n !== g.name) { g.name = n; } }
    if (patch.genres !== undefined) {
      const gs = cleanGenres(patch.genres);
      // Genres can be cleared only while the guest still has a named artist or song to go on.
      if ((gs.length || g.artists.length || g.songs.length) && gs.join('|') !== g.genres.join('|')) { g.genres = gs; msgs.push(`${g.name} changed their genres`); }
    }
    if (patch.artists !== undefined) {
      const a = cleanArtists(patch.artists);
      if ((a.length || g.genres.length || g.songs.length) && a.map(Engine.normKey).join('|') !== g.artists.map(Engine.normKey).join('|')) { g.artists = a; msgs.push(`${g.name} changed their artists`); L.count('picks.artist_edits'); }
    }
    if (patch.songs !== undefined) {
      const a = cleanSongs(patch.songs), key = (x) => x.map((q) => Engine.songKey(q.title, q.artist)).join('|');
      if ((a.length || g.genres.length || g.artists.length) && key(a) !== key(g.songs)) { g.songs = a; msgs.push(`${g.name} changed their songs`); L.count('picks.song_edits'); }
    }
    if (msgs.some((x) => x === `${g.name} changed their artists` || x === `${g.name} changed their songs`)) {
      g.artistGenres = {};
      g.genreLookupStatus = 'idle';
    }
    if (patch.sit !== undefined && !!patch.sit !== g.sit) { g.sit = !!patch.sit; msgs.push(`${g.name} ${g.sit ? 'sat out' : 'rejoined'}`); }
    if (patch.look !== undefined) {
      // Only parts this guest has earned are kept; anything else falls back to their starting look.
      const look = patch.look === null ? null : Wardrobe.clean(patch.look, progressOf(g), g.id);
      if (JSON.stringify(look) !== JSON.stringify(g.look)) { g.look = look; if (g.userId) g.lookDirty = true; L.count('looks.changed'); }
    }
    if (patch.hostSit !== undefined && !!patch.hostSit !== g.hostSit) { g.hostSit = !!patch.hostSit; msgs.push(`${g.name} ${g.hostSit ? 'was sat out by the host' : 'was brought back'}`); }
    this.applySit(g);
    if (msgs.length) this.rebuild(msgs.join('. '), false); else this.bump();
    return true;
  }

  removeGuest(id, why = 'left') {
    const g = this.guests.get(id);
    if (!g) return false;
    const last = this.wardrobeDelta(g);   // a signed-in guest's last progress here still goes to their account
    if (last) this.wardrobeOut.push(last);
    this.fightGuestLeft(id); // before their requests go, so a win over someone who just left still moves the winner's song up
    this.guests.delete(id);
    this.requestQueue = this.requestQueue.filter((request) => request.guestId !== id);
    delete this.served[id];
    for (const t of Object.keys(this.votes)) delete this.votes[t][id];
    L.count('guests.removed');
    L.info('guest.removed', { room: L.roomTag(this.code), why: String(why), guests: this.guests.size });
    this.rebuild(`${g.name} ${why}`, false);
    return true;
  }

  setConnected(id, connected, now = Date.now()) {
    const g = this.guests.get(id);
    if (!g || g.manual) return;
    g.connected = connected;
    g.lostAt = connected ? null : now;
    this.bump(now);
  }

  // A guest's page checks in about once a minute. onNet: is it still on the room's network (null = not checked).
  // idleSec: seconds since the guest last touched the page. Returns true when something visible changed.
  // hidden: true when the page has gone to the background (phone locked, app switched), false when it is back.
  /** @param {string} id @param {{onNet?: boolean|null, idleSec?: number, hidden?: boolean}} [info] @param {number} [now] */
  beat(id, { onNet = null, idleSec = 0, hidden } = /** @type {any} */ ({}), now = Date.now()) {
    const g = this.guests.get(id);
    if (!g || g.manual) return false;
    g.lastBeat = now;
    if (hidden === true) g.hiddenAt = g.hiddenAt || now; else if (hidden === false) g.hiddenAt = null;
    const was = g.away;
    if (g.joinedOnNet && onNet !== null) {
      if (!onNet) { g.offBeats++; if (g.offBeats >= OFF_NET_BEATS && !g.away) { g.away = 'network'; g.awaySince = now; } }
      else { g.offBeats = 0; if (g.away === 'network') { g.away = ''; g.awaySince = null; } }
    }
    if (idleSec < IDLE_CLEAR_S) { g.askAt = null; if (g.away === 'idle') { g.away = ''; g.awaySince = null; } }
    else if (idleSec >= IDLE_ASK_S && !g.askAt && !g.away) g.askAt = now;
    if (was !== g.away) {
      const before = g.status;
      this.applySit(g);
      const why = g.away === 'network' ? `${g.name} seems to have left the Wi-Fi, so songs are chosen without them` : g.away === 'idle' ? `${g.name} did not answer, so songs are chosen without them` : `${g.name} is back`;
      if (before !== g.status || !g.away) this.rebuild(why, false); else this.bump(now);
      return true;
    }
    this.bump(now);
    return false;
  }

  // Called on a timer. Promotes arriving guests and drops guests who stayed disconnected.
  tick(now = Date.now()) {
    const fightChanged = this.tickFight(now);
    const unlockedSome = this.tickPresence(now);
    let changed = null;
    for (const g of this.guests.values()) {
      if (g.status === 'arriving' && now >= g.arriveAt) { g.status = 'active'; this.applySit(g); changed = changed || `${g.name} settled in and now counts`; }
    }
    for (const g of [...this.guests.values()]) {
      if (!g.manual && !g.connected && g.lostAt) {
        // A page that said it was going to the background (phone locked) is kept for the doze lease; a vanished one for a short grace.
        const lease = g.hiddenAt ? Math.max(DISCONNECT_GRACE_MS, this.dozeMs()) : DISCONNECT_GRACE_MS;
        if (now - (g.hiddenAt || g.lostAt) > lease) { this.removeGuest(g.id, 'left'); continue; }
      }
      if (g.away === 'network' && g.awaySince && now - g.awaySince > AWAY_REMOVE_MS) { this.removeGuest(g.id, 'left'); continue; }
      if (g.askAt && !g.away && now - g.askAt > IDLE_ANSWER_MS) {
        g.away = 'idle'; g.awaySince = now; g.askAt = null; this.applySit(g);
        changed = changed || `${g.name} did not answer "still here?", so songs are chosen without them`;
      }
    }
    if (changed) { this.rebuild(changed, false); return true; }
    if (unlockedSome) this.bump(now);
    return fightChanged || unlockedSome;
  }

  // Time in the room earns outfit pieces. Counted while a guest's page is connected (or they were added by hand) and they
  // have not been marked away; a locked phone still counts for the host's doze time. Returns true when someone unlocked something.
  tickPresence(now) {
    const dt = this.presenceAt ? Math.max(0, Math.min(120000, now - this.presenceAt)) * PRESENCE_SPEED : 0;
    this.presenceAt = now;
    let any = false;
    for (const g of this.guests.values()) {
      if (g.status === 'arriving' || g.away || !(g.connected || g.manual || g.hiddenAt)) continue;
      const before = progressOf(g);
      g.presentMs = (g.presentMs || 0) + dt;
      const fresh = Wardrobe.newlyUnlocked(before, progressOf(g));
      if (fresh.length) { any = true; this.addLog(`${g.name} unlocked ${fresh.map((x) => x.label).join(', ')}.`); }
    }
    return any;
  }

  // ---------- queue ----------
  rebuild(reason, keepQueue) {
    // "Only the playlist" lets in what guests named, so the songs to choose from change when their picks do.
    if (this.house.enabled && this.house.only) {
      const sig = this.active().map((g) => g.songs.map((x) => Engine.songKey(x.title, x.artist)).concat(g.artists.map(Engine.normKey)).join(',')).sort().join(';');
      if (sig !== this.namedSig) { this.namedSig = sig; this.rebuildCatalog(); }
    }
    const act = this.blenders();
    const prevIds = this.queue.map((q) => q.track.id);
    const hist = this.history;
    const last = hist[hist.length - 1], prev = hist[hist.length - 2];
    const t0 = process.hrtime.bigint();
    /** @type {Record<string, Record<string, number>>} */
    const genreHistory = {};
    for (const play of hist.slice(-GENRE_HISTORY_WINDOW)) {
      for (const [id, genres] of Object.entries(play.genreExposure || {})) {
        const counts = genreHistory[id] || (genreHistory[id] = {});
        for (const genre of genres) counts[genre] = (counts[genre] || 0) + 1;
      }
    }
    const r = Engine.buildQueue(act.map((g) => ({ id: g.id, taste: this.tasteOf(g), eras: g.genres.filter((x) => Engine.ERAS.includes(x)), artists: g.artists.map(Engine.normKey), songs: g.songs.map((x) => Engine.songKey(x.title, x.artist)) })), {
      catalog: this.catalog, lambda: this.opts.lambda, tau: this.opts.tau, n: QUEUE_LEN,
      recentIds: hist.map((x) => x.track.id), recentArtists: hist.slice(-10).map((x) => x.track.artist), genreHistory,
      served: this.served, seed: this.seed,
      lastPrimary: last ? last.track.genres[0] : null, prevPrimary: prev ? prev.track.genres[0] : null,
      recentPrimaries: hist.slice(-6).map((x) => x.track.genres[0]).filter(Boolean),
      keep: keepQueue ? this.queue : [],
      loop: this.playsPlaylistOnly() || this.knownOnly, // a small set of songs: cycle rather than go quiet
      ...this.playlistRepeats(),
    });
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    L.observe('rebuild_ms', ms);
    L.debug('queue.rebuilt', { room: L.roomTag(this.code), ms, people: act.length, catalog: this.catalog.tracks.length, mode: r.mode });
    if (ms > 250) L.warn('queue.slow', { room: L.roomTag(this.code), ms, people: act.length, catalog: this.catalog.tracks.length });
    for (const q of r.queue) { q.isNew = !keepQueue && prevIds.length > 0 && !prevIds.includes(q.track.id); if (q.fits) q.fits = q.fits.filter((f) => f.id !== HOUSE_ID); }   // the house is never shown as a listener
    this.queue = r.queue; this.mode = r.mode; this.bestRoom = r.bestRoom;
    if (reason) {
      const changed = r.queue.filter((q) => q.isNew).length;
      this.addLog(prevIds.length && r.queue.length ? `${reason}: ${changed} of ${r.queue.length} upcoming songs changed.` : `${reason}.`);
    }
    if (!this.nowItem && (this.queue.length || this.requestQueue.length)) this.advance(true); else this.bump();
  }

  // A room that stays open for days must not grow forever: forget the oldest plays, and the votes on songs no longer remembered.
  trimHistory() {
    this.history = this.history.slice(-MAX_HISTORY);
    const keep = new Set(this.history.map((h) => h.track.id));
    if (this.nowItem) keep.add(this.nowItem.track.id);
    for (const q of this.queue) keep.add(q.track.id);
    for (const id of Object.keys(this.votes)) if (!keep.has(id)) delete this.votes[id];
  }

  // Guest requests live outside the blend queue so catalogue rebuilds cannot erase them.
  /** @param {{yt?: string, artwork?: string}} [extras] the song's own video and cover, when known (a host replaying a song). */
  addRequest(guestId, title, artist, host = false, extras = {}) {
    title = cleanText(title, 100); artist = cleanText(artist, 100);
    if (!title || !artist) return { ok: false, error: 'Enter both a song title and artist.' };
    const guest = host ? null : this.guests.get(guestId);
    if (!host && !guest) return { ok: false, error: 'Guest not found.' };
    const key = Engine.songKey(title, artist);
    if (this.isBlockedTrack({ title, artist })) return { ok: false, error: 'The host has blocked that song or artist.' };
    const duplicate = this.requestQueue.some((r) => Engine.songKey(r.title, r.artist) === key) ||
      (this.nowItem && this.nowItem.request && Engine.songKey(this.nowItem.track.title, this.nowItem.track.artist) === key);
    if (duplicate) return { ok: false, error: 'That song is already requested.' };
    const outstanding = this.requestQueue.filter((r) => r.guestId === guestId).length +
      (this.nowItem && this.nowItem.request && this.nowItem.request.guestId === guestId ? 1 : 0);
    if (!host && this.requestLimit > 0 && outstanding >= this.requestLimit) return { ok: false, error: `You already have ${this.requestLimit} outstanding request${this.requestLimit === 1 ? '' : 's'}. One will free up when a request finishes or is removed.` };
    if (this.requestQueue.length >= 100) return { ok: false, error: 'The request queue is full right now.' };
    const request = { id: crypto.randomBytes(6).toString('hex'), title, artist, guestId: host ? '' : guestId, requester: host ? 'Host' : guest.name, at: Date.now(), genres: [], ...(host ? songExtras(extras) : {}) };
    this.requestQueue.push(request);
    if (!this.nowItem) this.advance(true); else this.bump();
    return { ok: true, request };
  }

  setBlock(type, value, remove = false) {
    if (type === 'artist') {
      const artist = cleanText(value, 80);
      if (!artist) return { ok: false, error: 'Enter an artist name.' };
      const key = norm(artist);
      const existing = this.blockedArtists.find((x) => norm(x) === key);
      if (remove) {
        if (!existing) return { ok: false, error: 'Blocked artist not found.' };
        this.blockedArtists = this.blockedArtists.filter((x) => norm(x) !== key);
      } else if (!existing) {
        if (this.blockedArtists.length >= 100) return { ok: false, error: 'The artist blocklist is full.' };
        this.blockedArtists.push(artist);
      }
    } else if (type === 'song') {
      const title = cleanText(value && value.title, 100), artist = cleanText(value && value.artist, 100);
      if (!title || !artist) return { ok: false, error: 'Enter both a song title and artist.' };
      const key = Engine.songKey(title, artist);
      const existing = this.blockedSongs.some((x) => Engine.songKey(x.title, x.artist) === key);
      if (remove) {
        if (!existing) return { ok: false, error: 'Blocked song not found.' };
        this.blockedSongs = this.blockedSongs.filter((x) => Engine.songKey(x.title, x.artist) !== key);
      } else if (!existing) {
        if (this.blockedSongs.length >= 200) return { ok: false, error: 'The song blocklist is full.' };
        this.blockedSongs.push({ title, artist });
      }
    } else return { ok: false, error: 'Choose artist or song.' };

    this.requestQueue = this.requestQueue.filter((x) => !this.isBlockedTrack(x));
    this.queue = this.queue.filter((x) => x && x.track && !this.isBlockedTrack(x.track));
    this.rebuildCatalog();
    if (this.nowItem && this.isBlockedTrack(this.nowItem.track)) this.advance();
    else this.rebuild('Host exclusions updated', false);
    return { ok: true };
  }

  removeRequest(id) {
    const before = this.requestQueue.length;
    this.requestQueue = this.requestQueue.filter((r) => r.id !== id);
    if (this.requestQueue.length === before) return false;
    this.bump();
    return true;
  }

  /**
   * The host's player says which video it is playing for a song and how long that runs. Kept on the song's play, so the host's
   * Played list can save or replay exactly what was heard (no search, and no Google key needed for a YouTube video).
   * @param {string} trackId
   * @param {{yt?: string, duration?: number}} [played]
   */
  notePlayed(trackId, { yt, duration } = {}) {
    const video = cleanVideo(yt), secs = cleanSeconds(duration);
    if (typeof trackId !== 'string' || (!video && !secs)) return false;
    for (let i = this.history.length - 1; i >= Math.max(0, this.history.length - 3); i--) {
      const h = this.history[i];
      if (h.track.id !== trackId) continue;
      if (video) h.video = video;
      if (secs) h.duration = secs;
      return true;
    }
    return false;
  }

  /** What played in the last `hours` (at most a day), newest first: for the host's Played list. */
  playedView(hours = PLAYED_HOURS, now = Date.now()) {
    const since = now - Math.min(PLAYED_HOURS, Math.max(1, Number(hours) || PLAYED_HOURS)) * 3600000;
    const last = this.history[this.history.length - 1];
    return this.history.filter((h) => (h.at || 0) >= since).reverse().map((h) => {
      const t = h.track, art = cleanArtwork(t.artwork), video = h.video || cleanVideo(t.yt), c = this.voteCounts(t.id);
      return {
        at: h.at, title: t.title, artist: t.artist, genres: cleanGenres(t.genres),
        ...(art ? { artwork: art } : {}), ...(video ? { yt: video } : {}), ...(h.duration ? { duration: h.duration } : {}),
        mode: h.mode, requester: (h.request && h.request.requester) || null, up: c.up || 0, down: c.down || 0,
        playing: !!this.nowItem && h === last && t.id === this.nowItem.track.id,
      };
    });
  }

  /**
   * Add songs to the end of the room's own playlist (made if there is none). What the room plays does not change: a saved song
   * joins the playlist, and the playlist plays only if the host already chose it. Returns how many were new.
   */
  addPlaylistSongs(songs) {
    const had = this.house.playlist, before = had ? had.songs.length : 0;
    const merged = cleanPlaylist({ id: had ? had.id : null, name: had ? had.name : 'House playlist', songs: (had ? had.songs : []).concat(Array.isArray(songs) ? songs : []) });
    const added = merged ? merged.songs.length - before : 0;
    if (added > 0) this.setHouse({ playlist: merged, use: this.house.use });
    return { added, name: merged ? merged.name : (had ? had.name : 'House playlist'), count: merged ? merged.songs.length : before, full: !!merged && merged.songs.length >= MAX_PLAYLIST };
  }

  // Estimate the number of songs before each request is selected. The blend queue
  // replenishes as it plays, so after its current entries model one blend song at a time.
  requestPositions() {
    const pending = this.requestQueue.slice();
    const positions = new Map();
    let blendRemaining = this.queue.length;
    const hasActiveGuests = this.active().length > 0;
    let streak = this.requestStreak;
    let lastGuest = this.lastRequestGuest;
    let songsAway = 0;
    while (pending.length && songsAway < 500) {
      if (streak < 2 || (blendRemaining === 0 && !hasActiveGuests)) {
        let index = pending.findIndex((r) => !r.guestId || r.guestId !== lastGuest);
        if (index < 0) index = 0;
        const request = pending.splice(index, 1)[0];
        positions.set(request.id, ++songsAway);
        streak++;
        lastGuest = request.guestId;
      } else {
        songsAway++;
        if (blendRemaining > 0) blendRemaining--;
        streak = 0;
      }
    }
    return positions;
  }

  // At most two consecutive requests; rotate between guests when possible.
  advance(silent = false, now = Date.now()) {
    let item;
    const useRequest = this.requestQueue.length > 0 && (this.requestStreak < 2 || this.queue.length === 0);
    if (useRequest) {
      let index = this.requestQueue.findIndex((r) => (r.guestId || '__host__') !== this.lastRequestGuest);
      if (index < 0) index = 0;
      const request = this.requestQueue.splice(index, 1)[0];
      item = { track: { id: 'request-' + request.id, title: request.title, artist: request.artist, genres: request.genres || [], ...songExtras(request) },
        fits: [], mode: 'request', owner: request.guestId || null, room: 0, credit: {}, request };
      this.requestStreak++;
      this.lastRequestGuest = request.guestId || '__host__';
    } else {
      item = this.queue[0];
      this.requestStreak = 0;
    }
    if (!item) { this.nowItem = null; this.bump(); return false; }
    // Record which of each listener's selected genres this play actually represented.
    // Requests without trustworthy tags do not skew the room's genre balance.
    const genreExposure = {};
    const playedGenres = cleanGenres(item.track.genres);
    if (playedGenres.length && item.mode !== 'request') {
      for (const guest of this.active()) {
        const selected = Object.keys(this.tasteOf(guest)).filter((genre) => playedGenres.includes(genre));
        if (selected.length) genreExposure[guest.id] = selected;
      }
    }
    this.history.push({ track: item.track, fits: item.fits || [], mode: item.mode, owner: item.owner, room: item.room, request: item.request || null, genreExposure, present: this.active().length, at: now });
    const asker = item.request && item.request.guestId && this.guests.get(item.request.guestId);
    if (asker) asker.played = (asker.played || 0) + 1;   // a request that plays earns outfit pieces
    if (this.history.length > MAX_HISTORY) this.trimHistory();
    this.nowItem = item;
    for (const id of Object.keys(item.credit || {})) if (this.served[id] !== undefined) this.served[id] += item.credit[id];
    this.seed++;
    L.count('songs.played'); L.count('songs.' + item.mode);
    L.debug('song.advanced', { room: L.roomTag(this.code), mode: item.mode, guests: this.guests.size });
    if (item.mode !== 'request') this.queue = this.queue.slice(1);
    this.rebuild(null, true);
    return true;
  }

  // The host's player could not find or play the current song, or it is too long for a jukebox: log it and move on.
  /** @param {string} [reason] 'too-long' when the song plays but runs past the jukebox limit; otherwise why the host's player gave up
   *  (one of SKIP_REASONS), so the logs say whether a burst of skips is missing videos, a spent search quota or blocked embeds */
  skipUnplayable(reason) {
    if (!this.nowItem) return false;
    const why = SKIP_REASONS.includes(reason) ? reason : 'unplayable';
    L.count(why === 'too-long' ? 'songs.too_long' : 'songs.unplayable');
    if (why !== 'too-long' && why !== 'unplayable') L.count('songs.unplayable.' + why);
    L.info('song.unplayable', { room: L.roomTag(this.code), pool: !!this.nowItem.track.nid, known: !!(this.nowItem.track.nid || this.nowItem.track.yt), reason: why });
    this.addLog(why === 'too-long' ? `Skipped "${this.nowItem.track.title}": too long for the jukebox.` : `Skipped "${this.nowItem.track.title}": could not be played from the host's music source.`);
    return this.advance();
  }

  dozeMs() { return (this.opts.doze || DOZE_DEFAULT_MIN) * 60000; }

  setOpts(o) {
    if (typeof o.doze === 'number') this.opts.doze = Math.min(240, Math.max(5, Math.round(o.doze)));
    if (typeof o.lambda === 'number') this.opts.lambda = Math.min(1, Math.max(0, o.lambda));
    if (typeof o.tau === 'number') this.opts.tau = Math.min(0.95, Math.max(0.1, o.tau));
    if (typeof o.settle === 'number') this.opts.settle = Math.min(60, Math.max(0, Math.round(o.settle)));
    if (Number.isInteger(o.requestLimit)) this.requestLimit = Math.max(0, Math.min(10, o.requestLimit));
    else if (typeof o.requestLimitEnabled === 'boolean') this.requestLimit = o.requestLimitEnabled ? 2 : 0;
    this.rebuild(null, false);
  }

  vote(guestId, v) {
    if (!this.nowItem) return false;
    if (v === 'skip' && !this.active().some((g) => g.id === guestId)) return false;
    const id = this.nowItem.track.id;
    const m = this.votes[id] || (this.votes[id] = {});
    if (v === 'up' || v === 'down' || v === 'skip') m[guestId] = v; else delete m[guestId];
    this.bump();
    if (v === 'skip') {
      const eligible = this.skipEligible();
      const counts = this.voteCounts(id);
      const needed = Math.floor(eligible.length / 2) + 1;
      if (counts.skip >= needed) {
        L.count('songs.guest_skipped');
        this.addLog('Guests voted to skip the song.');
        this.advance();
      }
    }
    return true;
  }

  // Guests who are still in their arrival countdown count toward the room's skip quorum.
  // They cannot vote until active, but an early vote must not let one person skip for everyone.
  skipEligible() { return [...this.guests.values()].filter((g) => g.status === 'active' || g.status === 'arriving'); }

  voteCounts(trackId) {
    const m = this.votes[trackId] || {};
    let up = 0, down = 0, skip = 0;
    const activeIds = new Set(this.skipEligible().map((g) => g.id));
    for (const [id, v] of Object.entries(m)) {
      if (v === 'up') up++;
      else if (v === 'down') down++;
      else if (v === 'skip' && activeIds.has(id)) skip++;
    }
    return { up, down, skip };
  }

  // Genres in the room that the host has not searched Spotify for yet.
  wantGenres() {
    const want = new Set();
    if (this.library) return [];
    // A pick may be an alias (for example "90s" or "phonk").  Do not
    // truncate its expansion: every genre represented by every guest's pick
    // must reach the provider, otherwise the queue can never balance those
    // genres once the provider replaces the curated catalogue.
    for (const g of this.blenders()) for (const pick of Engine.genrePicks(g.genres)) for (const x of Engine.expandPick(pick)) if (!this.searched.has(x)) want.add(x);
    return [...want];
  }

  // Genres the room plays that are running out of songs it has not played lately, each with the next page of its search to ask
  // for: [{genre, page}], neediest first. Only genres the room has searched already (wantGenres covers the first search), only in a
  // room whose songs come from a service by genre, and not once the room holds nearly all the songs it may.
  /** @returns {Array<{genre: string, page: number}>} */
  wantMore() {
    if (this.library || !this.poolMode || this.knownOnly || this.extra.length > MAX_EXTRA - 150) return [];
    const last = this.history[this.history.length - 1];
    const key = this.version + ':' + this.history.length + ':' + (last ? last.track.id : '') + ':' + this.extra.length;
    if (this.moreMemo.key === key) return this.moreMemo.want;
    const genres = new Set();
    for (const g of this.blenders()) for (const pick of Engine.genrePicks(g.genres)) for (const x of Engine.expandPick(pick)) {
      if (this.searched.has(x) && !this.pagesDone.has(x) && (this.pages[x] || 1) <= MAX_PAGE) genres.add(x);
    }
    /** @type {Array<{genre: string, page: number}>} */ let want = [];
    if (genres.size) {
      const heard = new Set(this.history.map((h) => h.track.id)), fresh = new Map([...genres].map((g) => [g, 0]));
      for (const t of this.extra) { if (heard.has(t.id)) continue; for (const g of t.genres) if (fresh.has(g)) fresh.set(g, fresh.get(g) + 1); }
      want = [...fresh].filter(([, n]) => n < MORE_BELOW).sort((a, b) => a[1] - b[1]).slice(0, MORE_AT_ONCE)
        .map(([genre]) => ({ genre, page: this.pages[genre] || 1 }));
    }
    this.moreMemo = { key, want };
    return want;
  }

  // One deeper page of a genre's search, from another room's earlier search or the host's service. Only the page the room asked
  // for counts (a late or repeated answer changes nothing). A page with no songs means the search has run out for that genre.
  /** @param {string} genre @param {number} page @param {Track[]} tracks @param {{source?: string}} [opts] @returns {number} songs added, or -1 if the page was not the one asked for */
  addPage(genre, page, tracks, opts = {}) {
    if (!Engine.GENRES.includes(genre) || !Number.isInteger(page) || page !== (this.pages[genre] || 1) || this.pagesDone.has(genre)) return -1;
    const src = cleanSource(opts.source);
    if (src && this.poolSource && src !== this.poolSource) return -1;
    this.pageAsk.delete(genre + ':' + page);
    this.pages[genre] = page + 1;
    const list = Array.isArray(tracks) ? tracks : [];
    if (!list.length || page >= MAX_PAGE) this.pagesDone.add(genre);
    L.count('pool.pages');
    const added = list.length ? this.addExtras(genre, list, { pool: true, source: src || this.poolSource }) : 0;
    if (!list.length) this.bump();
    L.info('pool.page', { room: L.roomTag(this.code), genre, page, added, offered: list.length });
    return added;
  }

  // Era picks need era-qualified searches ("1980s video game music"). A decade picked on its own searches the styles of its day;
  // picked next to styles, it searches those styles in that decade (the same reading as Engine.genrePicks).
  wantEras() {
    if (this.library) return [];
    /** @type {Map<string, string[]>} */
    const want = new Map();
    for (const g of this.blenders()) {
      const eras = g.genres.filter((x) => Engine.ERAS.includes(x));
      if (!eras.length) continue;
      const styles = [...new Set(Engine.genrePicks(g.genres).flatMap((p) => Engine.expandPick(p).slice(0, 4)))];
      for (const era of eras) {
        const list = want.get(era) || [];
        for (const s of styles) if (list.length < 8 && !list.includes(s)) list.push(s);
        want.set(era, list);
      }
    }
    return [...want].map(([era, genres]) => ({ era, genres }));
  }

  // Artists guests named that the room's songs do not have yet, for the host's browser to look up in its music source.
  // Each comes with the guest's first genre, which tags the songs found. Not asked when the host plays a complete library.
  /** @returns {Array<{name: string, genre: string}>} */
  wantArtists() {
    if (this.library) return [];
    // One existing song is not enough to satisfy an explicit artist request.
    // Keep discovering until the room has a useful seed of that artist's catalogue.
    const have = new Map();
    for (const k of Engine.trackKeys(this.catalog)) for (const a of k.artists) have.set(a, (have.get(a) || 0) + 1);
    const out = [], seen = new Set();
    for (const g of this.blenders()) for (const name of g.artists) {
      const k = Engine.normKey(name);
      if (!k || (have.get(k) || 0) >= 8 || this.searchedArtists.has(k) || seen.has(k)) continue;
      seen.add(k);
      // Tag the songs found with the guest's first genre, or a guess from their other picks, or the room's first genre.
      const lead = Engine.genrePicks(g.genres)[0] || this.inferredGenres(g)[0] || (this.active().find((o) => o.genres.length) || { genres: [] }).genres[0];
      const genre = lead ? Engine.expandPick(lead)[0] : '';
      if (Engine.GENRES.includes(genre)) out.push({ name, genre });
    }
    return out.slice(0, 3);
  }

  // Songs the host's service found for a genre. Each is {title, artist, genres?, id?}: genres are the tags the search
  // implied ("blues rock" gives blues and rock) and id is the service's own id, so playing needs no second lookup.
  /** @param {string} genre @param {Track[]} tracks @param {{pool?: boolean, source?: string, artist?: string}} [opts] @returns {number} songs kept */
  addExtras(genre, tracks, opts = {}) {
    if (!Engine.GENRES.includes(genre)) return 0;
    if (opts.pool === true) {
      if (!this.poolMode) { L.tally('source', String(opts.source || 'pool').slice(0, 20)); L.info('pool.started', { room: L.roomTag(this.code), source: String(opts.source || '').slice(0, 20) }); }
      this.poolMode = true;
      const src = cleanSource(opts.source);
      // Pages found on one service are no use on another: a room that changes service starts its pages again.
      if (src && src !== this.poolSource) { this.poolSource = src; this.pages = {}; this.pagesDone = new Set(); this.pageAsk = new Set(); }
    }
    const wantKey = opts.artist ? Engine.normKey(cleanText(opts.artist, 60)) : '';
    if (wantKey) { this.searchedArtists.add(wantKey); if (this.searchedArtists.size > MAX_SEARCHED_ARTISTS) this.searchedArtists.delete(this.searchedArtists.values().next().value); } else this.searched.add(genre);
    const seen = new Map(this.extra.map((t) => [extraKey(t), t]));
    const curated = this.poolMode ? null : curatedKeys();
    let added = 0;
    for (const t of (Array.isArray(tracks) ? tracks : []).slice(0, 160)) {
      if (!t || typeof t !== 'object') continue;
      const title = typeof t.title === 'string' ? t.title.slice(0, 100) : '';
      const artist = typeof t.artist === 'string' ? t.artist.slice(0, 100) : '';
      if (!title || !artist) continue;
      if (wantKey && !Engine.artistKeys(artist).has(wantKey)) continue; // an artist lookup only keeps that artist's songs
      const tags = [...new Set((Array.isArray(t.genres) ? t.genres : [genre]).filter((g) => Engine.GENRES.includes(g)))].slice(0, 3);
      // An artist's songs that nothing could tag yet stay untagged (filed later, when MusicBrainz or a play says what they are) rather than wrong.
      if (!tags.length && !wantKey) tags.push(genre);
      const nid = typeof t.id === 'string' && /^[A-Za-z0-9:_-]{1,64}$/.test(t.id) ? t.id : '';
      const key = extraKey({ title, artist });
      const prior = seen.get(key);
      const artwork = cleanArtwork(t.artwork);
      if (prior) { const pe = cleanEras(t.eras); if (pe.length && !(t.eraGuess && prior.eras && prior.eras.length)) prior.eras = pe; for (const g of tags) if (prior.genres.length < 3 && !prior.genres.includes(g)) prior.genres.push(g); if (nid && !prior.nid) prior.nid = nid; if (artwork && !prior.artwork) prior.artwork = artwork; continue; }
      if (curated && curated.has(key)) continue;
      if (this.extra.length >= MAX_EXTRA) break;
      const x = { id: 'x' + crypto.createHash('sha1').update(key).digest('hex').slice(0, 10), title, artist, genres: tags };
      const eras = cleanEras(t.eras); if (eras.length) x.eras = eras;
      if (nid) x.nid = nid;
      if (artwork) x.artwork = artwork;
      this.extra.push(x); seen.set(key, x);
      added++;
    }
    L.count('pool.posts'); L.count('pool.songs', added);
    if (wantKey) { L.count('picks.artist_lookups'); if (!added) L.count('picks.artist_lookups_empty'); }
    L.info('pool.received', { room: L.roomTag(this.code), genre, added, offered: Array.isArray(tracks) ? tracks.length : 0, total: this.extra.length, pool: this.poolMode });
    // When the service's songs arrive the upcoming songs are planned again (the one playing is left alone), so bridge songs
    // found for two guests are used from the next slot instead of after the old queue runs out.
    if (added || (this.poolMode && !wantKey)) { this.rebuildCatalog(); this.rebuild(null, !this.poolMode && !(wantKey && added)); } else this.bump(); // a named artist's songs are planned in at once
    return added;
  }

  // What the host's browser learned from MusicBrainz about songs the room already has: [{title, artist, eras, genres}].
  // eras are verified release decades. genres are the song's own (a jazz artist's rock song is rock): when present they replace
  // the artist-derived tags, which were only the best available guess.
  /** @param {Array<{title: string, artist: string, eras?: string[], genres?: string[]}>} items @returns {number} songs changed */
  tagSongs(items) {
    const keyOf = (t) => norm(t.title) + '|' + norm(t.artist);
    const byKey = new Map(this.extra.map((t) => [keyOf(t), t]));
    let n = 0;
    for (const it of (Array.isArray(items) ? items : []).slice(0, 200)) {
      if (!it || typeof it.title !== 'string' || typeof it.artist !== 'string') continue;
      const t = byKey.get(keyOf(it));
      if (!t) continue;
      const eras = cleanEras(it.eras), genres = [...new Set((Array.isArray(it.genres) ? it.genres : []).filter((g) => Engine.GENRES.includes(g)))].slice(0, 3);
      let changed = false;
      if (eras.length && String(t.eras) !== String(eras)) { t.eras = eras; changed = true; }
      if (genres.length && String(t.genres) !== String(genres)) { t.genres = genres; changed = true; }
      if (changed) n++;
    }
    if (n) { this.rebuildCatalog(); this.rebuild(null, !this.poolMode); }
    return n;
  }

  // Search the room's songs; the server adds external MusicBrainz results.
  /** @param {string} q @returns {{artists: Array<{name: string, songs: number}>, songs: Array<{title: string, artist: string}>}} */
  /**
   * What the room is doing with each song, by song key: 'playing', 'queued' (coming up in the blend) or 'requested'.
   * Search uses it to mark results, so a guest does not ask for what is already on its way.
   * @returns {Map<string, 'playing' | 'queued' | 'requested'>}
   */
  songStates() {
    /** @type {Map<string, 'playing' | 'queued' | 'requested'>} */
    const out = new Map();
    const mark = (t, state) => { if (t && t.title && t.artist) { const k = Engine.songKey(t.title, t.artist); if (!out.has(k)) out.set(k, state); } };
    if (this.nowItem) mark(this.nowItem.track, 'playing');
    for (const r of this.requestQueue) mark(r, 'requested');
    for (const q of this.queue) mark(q.track, 'queued');
    return out;
  }

  /** Song keys of everything the room can play right now. */
  songKeys() { return new Set(this.catalog.tracks.map((t) => Engine.songKey(t.title, t.artist))); }

  search(q) {
    const words = Engine.normKey(cleanText(q, 60)).split(' ').filter(Boolean);
    if (!words.length || Engine.normKey(words.join(' ')).length < 2) return { artists: [], songs: [] };
    const hit = (hay) => words.every((w) => hay.includes(w));
    const artists = new Map(), songs = [], seenSong = new Set();
    for (const t of this.catalog.tracks) {
      const a = Engine.normKey(t.artist), ti = Engine.normKey(t.title);
      if (hit(a)) { const e = artists.get(a) || { name: t.artist, songs: 0 }; e.songs++; artists.set(a, e); }
      if (hit(ti + ' ' + a)) {
        const k = Engine.songKey(t.title, t.artist);
        if (!seenSong.has(k) && songs.length < 8) { seenSong.add(k); songs.push(t.artwork ? { title: t.title, artist: t.artist, artwork: t.artwork } : { title: t.title, artist: t.artist }); }
      }
    }
    const prefix = (e) => (Engine.normKey(e.name).startsWith(words[0]) ? 0 : 1);
    return { artists: [...artists.values()].sort((x, y) => prefix(x) - prefix(y) || y.songs - x.songs).slice(0, 8), songs };
  }

  // ---------- duels (rules in lib/fight.js) ----------
  // Two guests who both have a request waiting fight for it. The winner's song moves up the request list.
  // A guest may declare only so many challenges per window (a host setting), and nobody can be pulled into back-to-back
  // duels, challenged again right after saying no, or farmed by the same opponent. One duel at a time: there is one ring.
  fightWindowMs() { return this.fightOpts.windowMin * 60000; }

  setFightOpts(o, now = Date.now()) {
    this.fightOpts = Fight.cleanOpts({ ...this.fightOpts, ...(o && typeof o === 'object' ? o : {}) });
    if (!this.fightOpts.enabled && this.fight && this.fight.phase !== 'over') this.endFight(now, { winner: null, reason: 'cancelled', text: 'The host turned duels off.' });
    this.bump(now);
  }

  // The request a guest is fighting for: their furthest-back one, which has the most to gain.
  stakeOf(guestId) {
    for (let i = this.requestQueue.length - 1; i >= 0; i--) if (this.requestQueue[i].guestId === guestId) return this.requestQueue[i];
    return null;
  }

  fighterOf(g) {
    const r = this.stakeOf(g.id);
    return { id: g.id, name: g.name, color: g.color, song: r ? { title: r.title, artist: r.artist } : null };
  }

  // Why this guest cannot duel right now, or '' when they can. `me` picks the wording.
  fightReady(id, me) {
    const g = this.guests.get(id);
    if (!g) return me ? 'Join the room first.' : 'They are not in the room.';
    if (g.manual) return `${g.name} was added by the host and has no phone to duel from.`;
    if (me && g.status === 'arriving') return 'You are still settling in. Try again in a few seconds.';
    if (me && !g.connected) return 'You seem to be offline. Reconnecting…';
    if (g.status !== 'active' || !g.connected) return `${g.name} is not here right now.`;
    if (!this.requestQueue.some((r) => r.guestId === id)) return me ? 'Request a song first. Duels are fought for a song\'s place in line.' : `${g.name} has no song waiting.`;
    return '';
  }

  // Challenges this guest has declared inside the window, and when the oldest one stops counting.
  fightQuota(id, now) {
    const win = this.fightWindowMs(), per = this.fightOpts.perWindow;
    const mine = this.fightLog.filter((e) => e.by === id && e.state !== 'cancelled' && now - e.at < win).map((e) => e.at).sort((x, y) => x - y);
    const left = Math.max(0, per - mine.length);
    return { used: mine.length, left, resetAt: mine.length ? mine[Math.max(0, mine.length - per)] + win : 0 };
  }

  /** @returns {{ok: boolean, error?: string, retryAt?: number}} */
  canChallenge(fromId, toId, now = Date.now()) {
    const opts = this.fightOpts, win = this.fightWindowMs();
    const wait = (until) => { const s = Math.max(1, Math.ceil((until - now) / 1000)); return s >= 90 ? `${Math.ceil(s / 60)} minutes` : `${s} seconds`; };
    if (!opts.enabled) return { ok: false, error: 'Duels are turned off in this room.' };
    if (fromId === toId) return { ok: false, error: 'Pick someone else to duel.' };
    if (this.fight) return { ok: false, error: 'The ring is busy. Wait for the current duel to finish.' };
    const mine = this.fightReady(fromId, true);
    if (mine) return { ok: false, error: mine };
    const theirs = this.fightReady(toId, false);
    if (theirs) return { ok: false, error: theirs };
    const them = /** @type {any} */ (this.guests.get(toId));
    const q = this.fightQuota(fromId, now);
    if (!q.left) return { ok: false, error: `You have used your ${opts.perWindow === 1 ? 'challenge' : opts.perWindow + ' challenges'} for now. The next one opens in ${wait(q.resetAt)}.`, retryAt: q.resetAt };
    let until = 0;
    for (const e of this.fightLog) {
      if (e.state === 'ran' && (e.by === fromId || e.to === fromId)) until = Math.max(until, (e.endedAt || now) + Fight.COOLDOWN_MS);
    }
    if (until > now) return { ok: false, error: `Catch your breath. You can challenge again in ${wait(until)}.`, retryAt: until };
    until = 0;
    for (const e of this.fightLog) {
      if (e.to !== toId && !(e.state === 'ran' && e.by === toId)) continue;
      if (e.state === 'ran') until = Math.max(until, (e.endedAt || now) + Fight.SHIELD_MS);
      else if (e.state === 'declined' || e.state === 'expired') until = Math.max(until, (e.endedAt || e.at) + Fight.DECLINE_SHIELD_MS);
    }
    if (until > now) return { ok: false, error: `${them.name} just had a duel. Give them ${wait(until)}.`, retryAt: until };
    if (this.fightLog.some((e) => e.state === 'ran' && now - e.at < win && ((e.by === fromId && e.to === toId) || (e.by === toId && e.to === fromId)))) {
      return { ok: false, error: `You two already fought. Try someone else.` };
    }
    const cap = Math.max(4, opts.perWindow * Fight.ROOM_CAP_FACTOR);
    const recent = this.fightLog.filter((e) => e.state !== 'cancelled' && now - e.at < win).sort((x, y) => x.at - y.at);
    if (recent.length >= cap) return { ok: false, error: `The ring needs a breather. Try again in ${wait(recent[recent.length - cap].at + win)}.` };
    return { ok: true };
  }

  /** A guest challenges another. The challenged guest has a few seconds to answer. */
  challenge(fromId, toId, now = Date.now()) {
    const c = this.canChallenge(fromId, toId, now);
    if (!c.ok) return c;
    const a = /** @type {any} */ (this.guests.get(fromId)), b = /** @type {any} */ (this.guests.get(toId));
    const id = rid(4);
    this.fight = Fight.create(id, this.fighterOf(a), this.fighterOf(b), now);
    this.fightLog.push({ id, at: now, by: fromId, to: toId, state: 'pending', endedAt: 0 });
    this.fightLog = this.fightLog.filter((e) => now - e.at < 2 * 3600000);
    L.count('fights.challenged');
    this.addLog(`${a.name} challenged ${b.name} to a duel.`);
    this.bump(now);
    return { ok: true };
  }

  fightEntry() { return this.fight ? this.fightLog.find((e) => e.id === this.fight.id) : undefined; }

  fightPhase(name, ms, now) { const f = this.fight; f.phase = name; f.phaseMs = ms; f.deadline = now + ms; }

  /** The challenged guest answers. */
  respondToFight(guestId, accept, now = Date.now()) {
    const f = this.fight;
    if (!f || f.phase !== 'challenge' || f.b.id !== guestId) return { ok: false, error: 'There is no challenge waiting for you.' };
    if (!accept) { this.endFight(now, { winner: null, reason: 'declined', text: `${f.b.name} turned down the duel.` }); return { ok: true }; }
    // A request may have started playing, or its owner may have left, while the challenge was waiting.
    if (this.fightReady(f.a.id, false) || this.fightReady(f.b.id, false)) {
      this.endFight(now, { winner: null, reason: 'cancelled', text: 'A song was already on its way, so the duel is off.' });
      return { ok: true };
    }
    const entry = this.fightEntry(); if (entry) entry.state = 'ran';
    f.song = { a: this.fighterOf(/** @type {any} */ (this.guests.get(f.a.id))).song, b: this.fighterOf(/** @type {any} */ (this.guests.get(f.b.id))).song };
    this.fightPhase('intro', Fight.TIMES.introMs, now);
    L.count('fights.accepted');
    this.bump(now);
    return { ok: true };
  }

  /** A fighter locks in a move for this round. When both have, the round is revealed at once. */
  pickMove(guestId, move, now = Date.now()) {
    const f = this.fight;
    if (!f || f.phase !== 'pick') return { ok: false, error: 'Moves are not open right now.' };
    const side = f.a.id === guestId ? 'a' : f.b.id === guestId ? 'b' : null;
    if (!side) return { ok: false, error: 'You are not in this duel.' };
    if (!Fight.MOVES.includes(move)) return { ok: false, error: 'Pick Strike, Feint or Guard.' };
    if (f.picks[side]) return { ok: false, error: 'Your move is already locked in.' };
    f.picks[side] = move; f.missed[side] = 0;
    if (f.picks.a && f.picks.b) this.revealFightRound(now);
    return { ok: true };
  }

  startFightRound(now) {
    const f = this.fight;
    f.round = f.played + 1; f.sudden = f.played >= Fight.MAX_ROUNDS;
    f.picks = { a: null, b: null }; f.reveal = null; f.pending = null;
    f.chaos = f.sudden ? null : Fight.rollChaos(this.rand, { round: f.round, chaosCount: f.chaosCount, hp: f.hp });
    if (f.chaos) f.chaosCount++;
    this.fightPhase('pick', Fight.TIMES.pickMs, now);
  }

  revealFightRound(now) {
    const f = this.fight, auto = { a: false, b: false };
    for (const s of /** @type {Array<'a'|'b'>} */ (['a', 'b'])) {
      if (f.picks[s]) continue;
      f.picks[s] = Fight.MOVES[Math.min(2, Math.floor(this.rand() * 3))]; auto[s] = true; f.missed[s]++;
    }
    // Two missed rounds running means the phone is not in play: that guest walks off.
    const gone = ['a', 'b'].filter((s) => f.missed[s] >= Fight.MISS_LIMIT);
    if (gone.length === 2) { this.endFight(now, { winner: null, reason: 'abandoned', text: 'Neither fighter answered, so the duel is off.' }); return; }
    if (gone.length === 1) {
      const loser = gone[0], winner = loser === 'a' ? 'b' : 'a';
      this.endFight(now, { winner, reason: 'forfeit', text: `${f[loser].name} walked off, so ${f[winner].name} wins.` });
      return;
    }
    const r = Fight.resolveRound(f, f.picks.a, f.picks.b, f.chaos);
    f.hp = r.hp; f.streak = r.streak; f.played++;
    if (r.outcome !== 'draw') f.wins[r.outcome]++;
    const label = (m) => Fight.MOVE_LABELS[m];
    let text;
    if (r.outcome === 'draw') text = f.chaos === 'waterbreak' ? 'A draw. Both catch their breath.' : `Clash! Both take ${-r.delta.a}.`;
    else {
      const w = r.outcome, l = w === 'a' ? 'b' : 'a';
      text = `${f[w].name}'s ${label(f.picks[w])} beats ${f[l].name}'s ${label(f.picks[l])}${r.fire ? ' and they are on fire' : ''}.`;
    }
    f.reveal = { round: f.round, a: f.picks.a, b: f.picks.b, outcome: r.outcome, delta: r.delta, chaos: f.chaos, fire: r.fire, underdog: r.underdog, reversed: r.reversed, auto, text };
    f.pending = Fight.verdict(f);
    this.fightPhase('reveal', Fight.TIMES.revealMs, now);
  }

  /** Runs the duel's clock. Call it often (a few times a second while a duel is on). Returns true when something changed. */
  tickFight(now = Date.now()) {
    const f = this.fight;
    if (!f || now < f.deadline) return false;
    if (f.phase === 'challenge') this.endFight(now, { winner: null, reason: 'expired', text: `${f.b.name} did not answer.` });
    else if (f.phase === 'intro') this.startFightRound(now);
    else if (f.phase === 'pick') this.revealFightRound(now);
    else if (f.phase === 'reveal') {
      const v = f.pending;
      if (v && v.done) this.endFight(now, { winner: v.winner || (this.rand() < 0.5 ? 'a' : 'b'), reason: v.reason, text: '' });
      else this.startFightRound(now);
    }
    else if (f.phase === 'finish') this.closeFinish(now, null);
    else if (f.phase === 'over') this.fight = null;
    return true;
  }

  // Moves the winner's request up and returns where it went, in songs away as guests see them.
  bumpRequest(winnerId, loserId, places) {
    const q = this.requestQueue;
    let from = -1;
    for (let i = q.length - 1; i >= 0; i--) if (q[i].guestId === winnerId) { from = i; break; }
    if (from < 0) return null;
    const to = Fight.bumpTarget(from, q.findIndex((r) => r.guestId === loserId), places);
    const id = q[from].id, before = this.requestPositions().get(id) || from + 1;
    if (to !== from) { const [item] = q.splice(from, 1); q.splice(to, 0, item); }
    const after = this.requestPositions().get(id) || to + 1;
    return { title: q[to].title, artist: q[to].artist, from: before, to: after, places: from - to };
  }

  /** Ends the duel and starts the closing banner. winner is "a", "b" or null (nobody won). */
  endFight(now, { winner, reason, text }) {
    const f = this.fight;
    if (!f || f.phase === 'over' || f.result) return;   // already settled (a finisher may still be on)
    const entry = this.fightEntry();
    const noContest = ['declined', 'expired', 'cancelled'].includes(reason);
    if (entry) { entry.endedAt = now; entry.state = noContest ? reason : 'ran'; }
    const result = { winner: winner || null, winnerId: '', loserId: '', reason, text, bump: null, flawless: false };
    if (winner) {
      const loser = winner === 'a' ? 'b' : 'a';
      result.winnerId = f[winner].id; result.loserId = f[loser].id;
      result.flawless = f.wins[loser] === 0 && f.wins[winner] >= 3;
      const champ = this.guests.get(f[winner].id);
      if (champ) champ.wins = (champ.wins || 0) + 1;   // duel wins earn outfit pieces
      result.bump = this.bumpRequest(f[winner].id, f[loser].id, Fight.bumpPlaces(f.wins[loser], f.wins[winner], reason));
      if (!result.text) result.text = reason === 'ko' ? `Knockout! ${f[winner].name} wins.` : reason === 'coin' ? `A level score, so the judges flipped a coin. ${f[winner].name} wins.` : `${f[winner].name} wins on points.`;
      L.count('fights.completed'); L.count('fights.' + reason);
      this.addLog(`${f[winner].name} beat ${f[loser].name} in a duel${result.bump && result.bump.places ? `, and "${result.bump.title}" moved up ${result.bump.places === 1 ? 'a place' : result.bump.places + ' places'}` : ''}.`);
    } else if (!noContest) { L.count('fights.' + reason); this.addLog(result.text); }
    f.result = result;
    // "Finish them!" A clean win gives the winner a few seconds to enter a finisher combo. The song has already moved.
    if (winner && Fight.finaleEligible(reason)) {
      f.finish = { by: winner, offer: Fight.finaleOffer(this.rand), done: null };
      this.fightPhase('finish', Fight.TIMES.finishMs, now);
    } else this.fightPhase('over', noContest || !winner ? Fight.TIMES.declinedMs : Fight.TIMES.outroMs, now);
    this.bump(now);
  }

  /** The finisher stage ends: with a finishing move (key) or without one (null, the time ran out). */
  closeFinish(now, key) {
    const f = this.fight;
    if (!f || f.phase !== 'finish') return;
    if (key) {
      f.finish.done = key; f.result.finale = key;
      L.count('fights.finale'); L.count('fights.finale.' + key);
      const w = f[f.finish.by], l = f[f.finish.by === 'a' ? 'b' : 'a'];
      this.addLog(`${w.name} finished ${l.name} with a ${Fight.FINALES[key].title}.`);
    }
    this.fightPhase('over', key ? Fight.TIMES.finaleMs : Fight.TIMES.outroMs, now);
  }

  /** The winner enters a finisher combo (a list of arrows) on their phone. */
  finishFight(guestId, moves, now = Date.now()) {
    const f = this.fight;
    if (!f || f.phase !== 'finish' || !f.finish) return { ok: false, error: 'There is nobody to finish right now.' };
    if (f[f.finish.by].id !== guestId) return { ok: false, error: 'Only the winner can do a finisher.' };
    const m = Fight.matchCombo(f.finish.offer, moves);
    if (m.status !== 'done') return { ok: false, error: 'That combo is not one of the finishers. Try again!' };
    this.closeFinish(now, m.key);
    return { ok: true, finale: m.key };
  }

  /** A guest leaves mid-duel. Before anyone has picked a move the duel is off; afterwards the one who stayed wins. */
  fightGuestLeft(id, now = Date.now()) {
    const f = this.fight;
    if (!f || f.phase === 'over' || (f.a.id !== id && f.b.id !== id)) return;
    if (f.phase === 'finish') { this.closeFinish(now, null); return; }   // the result stands; skip the show
    const left = f.a.id === id ? 'a' : 'b', stayed = left === 'a' ? 'b' : 'a';
    if (f.phase === 'challenge' || f.phase === 'intro') this.endFight(now, { winner: null, reason: 'cancelled', text: `${f[left].name} left, so the duel is off.` });
    else this.endFight(now, { winner: stayed, reason: 'forfeit', text: `${f[left].name} left, so ${f[stayed].name} wins.` });
  }

  /** The host calls a duel off. Nobody wins and nothing moves. */
  cancelFight(now = Date.now()) {
    if (!this.fight || this.fight.phase === 'over') return false;
    if (this.fight.phase === 'finish') { this.closeFinish(now, null); return true; }   // already won: just skip the finisher
    this.endFight(now, { winner: null, reason: 'cancelled', text: 'The host called the duel off.' });
    return true;
  }

  fightSide(s) {
    const f = this.fight;
    return { id: f[s].id, name: f[s].name, color: f[s].color, hp: f.hp[s], streak: f.streak[s], song: f.song[s], locked: f.phase === 'pick' && !!f.picks[s] };
  }

  // What the TV shows. Moves stay hidden until they are revealed, so nobody can read them from the screen.
  fightPublic(now = Date.now()) {
    const f = this.fight;
    if (!f) return null;
    return {
      id: f.id, phase: f.phase, phaseMs: f.phaseMs, leftMs: Math.max(0, f.deadline - now),
      round: f.round, maxRounds: Fight.MAX_ROUNDS, sudden: f.sudden,
      a: this.fightSide('a'), b: this.fightSide('b'),
      chaos: f.chaos ? { key: f.chaos, ...Fight.CHAOS[f.chaos] } : null,
      reveal: f.reveal, result: f.phase === 'over' || f.phase === 'finish' ? f.result : null,
      // The combos are public on purpose: the room can shout them at the winner.
      finish: f.finish ? {
        by: f.finish.by, done: f.finish.done,
        offer: f.finish.offer.map((o) => ({ key: o.key, title: Fight.FINALES[o.key].title, text: Fight.FINALES[o.key].text, code: o.code.slice() })),
      } : null,
    };
  }

  // What one guest's phone shows: the rules in force, their allowance, who they can challenge, and the live duel.
  fightGuestView(guestId, now = Date.now()) {
    const o = this.fightOpts;
    if (!o.enabled) return { enabled: false };
    const q = this.fightQuota(guestId, now);
    const roster = [];
    for (const g of this.guests.values()) {
      if (g.id === guestId || this.fightReady(g.id, false)) continue;
      const c = this.canChallenge(guestId, g.id, now), stake = this.stakeOf(g.id);
      roster.push({ id: g.id, name: g.name, color: g.color, song: stake ? { title: stake.title, artist: stake.artist } : null, can: c.ok, reason: c.ok ? '' : c.error });
    }
    const f = this.fight;
    const side = f ? (f.a.id === guestId ? 'a' : f.b.id === guestId ? 'b' : null) : null;
    const live = f ? { ...this.fightPublic(now), you: side, picked: side && f.phase === 'pick' ? f.picks[side] : null } : null;
    const mine = this.fightReady(guestId, true);
    return {
      enabled: true, perWindow: o.perWindow, windowMin: o.windowMin, used: q.used, left: q.left, resetInMs: q.resetAt ? Math.max(0, q.resetAt - now) : 0,
      ready: !mine, notReady: mine, roster: roster.slice(0, 20), live,
    };
  }

  // ---------- views ----------
  why() {
    const it = this.nowItem;
    if (!it) return '';
    let min = Infinity, minName = '', known = 0;
    for (const f of it.fits) {
      const g = this.guests.get(f.id);
      if (!g) continue;
      known++;
      if (f.fit < min) { min = f.fit; minName = g.name; }
    }
    if (!known) {
      // Nobody here: the house is choosing (it never counts as a guest).
      const kind = this.houseGuest() ? this.houseKind() : 'off';
      if (kind === 'playlist') return 'From the house playlist, until guests arrive.';
      if (kind === 'similar') return 'House music: the playlist and songs like it, until guests arrive.';
      if (kind === 'style') return 'House music in your style, until guests arrive.';
      return 'Everyone who was here has left. Add a guest to pick up again.';
    }
    if (it.mode === 'blend') {
      return known > 1
        ? `Blend pick. Room score ${it.room.toFixed(2)}. The least-happy guest, ${minName}, is at ${pct(min)}% fit.`
        : `Only one guest is in the blend, so this follows their taste. Room score ${it.room.toFixed(2)}.`;
    }
    const o = this.guests.get(it.owner);
    return `Rotation pick for ${o ? o.name : 'a guest'}. No song reaches a room score of ${this.opts.tau.toFixed(2)} for everyone, so slots take turns. This one scores ${it.room.toFixed(2)} for the room.`;
  }

  setInfo(o) {
    if (typeof o.name === 'string') this.name = cleanName2(o.name);
    if (typeof o.discoverable === 'boolean') this.discoverable = o.discoverable;
    this.bump();
  }

  // Merge the independent jukebox and blend queues in the exact order advance() will use.
  // This read-only projection lets the TV view show requests without consuming either queue.
  upNext(limit = 6) {
    const requests = this.requestQueue.slice(), blends = this.queue.slice(), out = [];
    let streak = this.requestStreak, lastGuest = this.lastRequestGuest;
    while (out.length < limit && (requests.length || blends.length)) {
      const useRequest = requests.length > 0 && (streak < 2 || blends.length === 0);
      if (useRequest) {
        let index = requests.findIndex((r) => (r.guestId || '__host__') !== lastGuest);
        if (index < 0) index = 0;
        const request = requests.splice(index, 1)[0];
        out.push({ track: { id: 'request-' + request.id, title: request.title, artist: request.artist, genres: request.genres || [] }, mode: 'request', requester: request.requester });
        streak++; lastGuest = request.guestId || '__host__';
      } else if (blends.length) {
        out.push(blends.shift()); streak = 0;
      } else break;
    }
    return out;
  }

  // What a TV or projector shows: the same things guests see, with no personal details.
  screenView() {
    const it = this.nowItem;
    return {
      role: 'screen', code: this.code, name: this.name, people: this.active().length, mode: this.mode,
      now: it ? { title: it.track.title, artist: it.track.artist, mode: it.mode, artwork: cleanArtwork(it.track.artwork) || undefined } : null,
      next: this.upNext(4).map((q) => ({ title: q.track.title, artist: q.track.artist, mode: q.mode, artwork: cleanArtwork(q.track.artwork) || undefined })),
    };
  }

  trackView(t) { return { id: t.id, title: t.title, artist: t.artist, genres: t.genres, ...(t.nid ? { nid: t.nid } : {}), ...(t.yt ? { yt: t.yt } : {}), ...(cleanArtwork(t.artwork) ? { artwork: cleanArtwork(t.artwork) } : {}) }; }

  hostView() {
    const it = this.nowItem;
    const hist = this.history.slice(-VIEW_HISTORY).map((h) => ({ track: this.trackView(h.track), mode: h.mode, requester: h.request && h.request.requester, owner: h.owner, room: h.room, fits: h.fits, votes: this.voteCounts(h.track.id) }));
    return {
      // The playlist itself can be 500 songs and this view goes out on every change, so only its summary: GET host/house has the songs.
      role: 'host', house: { ...this.house, playlist: this.house.playlist ? { id: this.house.playlist.id, name: this.house.playlist.name, count: this.house.playlist.songs.length } : null, playing: !!this.houseGuest(), listeners: this.active().map((g) => g.name), kind: this.houseKind(), found: this.playlistGenres() }, knownOnly: this.knownOnly, songCount: this.catalog.tracks.length, code: this.code, name: this.name, discoverable: this.discoverable, version: this.version, recoveryNeeded: this.recoveryNeeded, opts: this.opts, mode: this.mode, bestRoom: this.bestRoom,
      now: it ? { track: this.trackView(it.track), groove: grooveOf(it.track.genres), mode: it.mode, request: !!it.request, requester: it.request && it.request.requester, owner: it.owner, room: it.room, fits: it.fits, why: it.request ? 'Requested by ' + it.request.requester + '.' : this.why(), votes: this.voteCounts(it.track.id) } : null,
      queue: this.queue.map((q) => ({ track: this.trackView(q.track), mode: q.mode, owner: q.owner, room: q.room, fits: q.fits, isNew: !!q.isNew })),
      upNext: this.upNext(6).map((q) => ({ ...q, track: this.trackView(q.track) })),
      requests: this.requestQueue.map((r, i) => ({ ...r, position: i + 1 })), requestLimit: this.requestLimit,
      fightOpts: this.fightOpts, fight: this.fightPublic(),
      remoteCommand: this.remoteCommand, remotePaused: this.remotePaused,
      blockedArtists: this.blockedArtists.slice(), blockedSongs: this.blockedSongs.map((x) => ({ ...x })),
      guests: [...this.guests.values()].map((g) => ({ id: g.id, name: g.name, genres: g.genres, inferred: g.genres.length ? [] : this.inferredGenres(g), picks: g.artists.length + g.songs.length, artistCount: g.artists.length, songCount: g.songs.length, color: g.color, status: g.status, sit: g.sit, hostSit: g.hostSit, away: g.away, dozing: !!g.hiddenAt && !g.connected, manual: g.manual, connected: g.connected, look: g.look || null, progress: progressOf(g), arriveIn: g.status === 'arriving' ? Math.max(1, Math.ceil((g.arriveAt - Date.now()) / 1000)) : 0 })),
      history: hist, log: this.log, wantGenres: this.wantGenres(), wantEras: this.wantEras(), wantArtists: this.wantArtists(),
      // Deeper pages for the host's browser to search: only those the server found no shared copy of (see server.js feedPages).
      wantMore: this.wantMore().filter((w) => this.pageAsk.has(w.genre + ':' + w.page)), catalogSize: this.catalog.tracks.length, poolMode: this.poolMode, source: this.source,
      fairness: [...this.guests.values()].map((g) => {
        let sum = 0, cnt = 0, own = 0; const trail = [];
        for (const h of this.history) { for (const f of h.fits) if (f.id === g.id) { sum += f.fit; cnt++; trail.push(Math.round((sum / cnt) * 100) / 100); } if (h.owner === g.id) own++; }
        // trail: how happy they have been overall after each song they heard (a running average), most recent last
        return { id: g.id, avg: cnt ? sum / cnt : 0, songs: cnt, own, trail: trail.slice(-16) };
      }),
    };
  }

  // Guests see the room, never other people's tastes or scores.
  guestView(guestId) {
    const me = this.guests.get(guestId);
    const it = this.nowItem;
    const myFit = (x) => { const f = x.fits.find((q) => q.id === guestId); return f ? pct(f.fit) : null; };
    const mine = this.votes[it && it.track.id] ? this.votes[it.track.id][guestId] || null : null;
    const requestPositions = this.requestPositions();
    return {
      role: 'guest', code: this.code, name: this.name, version: this.version, mode: this.mode,
      people: this.active().length,
      me: me ? { id: me.id, name: me.name, genres: me.genres, inferred: me.genres.length ? [] : this.inferredGenres(me), artists: me.artists, songs: me.songs, lookupGenres: me.lookupGenres, genreLookupStatus: me.genreLookupStatus, status: me.status, sit: me.sit, hostSit: me.hostSit, away: me.away, ask: !!me.askAt, color: me.color, look: me.look || Wardrobe.defaultLook(me.id), chosenLook: !!me.look, progress: progressOf(me), account: !!me.userId } : null,
      now: it ? { track: { title: it.track.title, artist: it.track.artist }, mode: it.mode, request: !!it.request, fit: myFit(it), why: it.request ? 'Requested by ' + (it.request.requester || 'a guest') + '.' : this.guestWhy(it, guestId), myVote: mine, skipVotes: this.voteCounts(it.track.id).skip, skipNeeded: Math.floor(this.skipEligible().length / 2) + 1 } : null,
      next: this.queue.slice(0, 3).map((q) => ({ title: q.track.title, artist: q.track.artist, mode: q.mode, mine: q.owner === guestId })),
      requests: this.requestQueue.map((r, i) => ({ id: r.id, title: r.title, artist: r.artist, requester: r.requester, mine: r.guestId === guestId, position: requestPositions.get(r.id) || i + 1 })),
      myRequestCount: this.requestQueue.filter((r) => r.guestId === guestId).length + (it && it.request && it.request.guestId === guestId ? 1 : 0), requestLimit: this.requestLimit,
      fights: me ? this.fightGuestView(guestId) : { enabled: false },
      // Everything that played since this guest arrived (or first arrived, when they rejoin), newest first.
      played: me ? this.history.filter((h) => (h.at || 0) >= me.sinceAt).slice(-VIEW_HISTORY).reverse().map((h) => ({
        id: h.track.id, title: h.track.title, artist: h.track.artist, genres: h.track.genres, mode: h.mode, requester: h.request && h.request.requester, at: h.at, fit: myFit(h), playing: !!it && h.track.id === it.track.id && h === this.history[this.history.length - 1],
      })) : [],
    };
  }

  // ---------- accounts: a signed-in guest's unlocks follow them across rooms and devices ----------
  /**
   * Link a guest to an account. rec is what the account has saved: { presentMs, wins, played, look } (or null for a new account).
   * What the guest already earned in this room is kept and will be added to the account at the next save.
   */
  linkAccount(id, userId, rec) {
    const g = this.guests.get(id);
    if (!g || typeof userId !== 'string' || !userId) return false;
    if (g.userId === userId) return true;
    if (g.userId) this.unlinkAccount(id);
    const saved = cleanCounts(rec, 100 * 365 * 86400000);
    // Signing back in to the same account here: what this room already saved is in the account's totals, so it is not counted twice.
    const before = g.savedFor && g.savedFor.userId === userId ? g.savedFor.mark : { presentMs: 0, wins: 0, played: 0 };
    g.userId = userId; g.flushed = { ...before };
    g.base = { presentMs: Math.max(0, saved.presentMs - before.presentMs), wins: Math.max(0, saved.wins - before.wins), played: Math.max(0, saved.played - before.played) };
    // The account's saved look wins (it is what they chose last time); otherwise this room's look is saved to the account.
    if (rec && rec.look) g.look = Wardrobe.clean(rec.look, progressOf(g), g.id);
    g.lookDirty = !(rec && rec.look) && !!g.look;
    this.bump();
    return true;
  }
  /** Sign-out: the guest keeps playing with only this room's progress. Returns the last save for their account, if any. */
  unlinkAccount(id) {
    const g = this.guests.get(id);
    if (!g || !g.userId) return null;
    const last = this.wardrobeDelta(g);
    g.savedFor = { userId: g.userId, mark: { presentMs: g.presentMs || 0, wins: g.wins || 0, played: g.played || 0 } };   // assumes the last save lands
    delete g.userId; delete g.base; delete g.flushed; delete g.lookDirty;
    if (g.look) g.look = Wardrobe.clean(g.look, progressOf(g), g.id);
    this.bump();
    return last;
  }
  /** What a linked guest earned here since the last save: { userId, delta, look } (look only when it changed), or null. */
  wardrobeDelta(g) {
    if (!g || !g.userId) return null;
    const f = g.flushed || { presentMs: 0, wins: 0, played: 0 };
    const delta = { presentMs: Math.max(0, (g.presentMs || 0) - f.presentMs), wins: Math.max(0, (g.wins || 0) - f.wins), played: Math.max(0, (g.played || 0) - f.played) };
    const look = g.lookDirty ? g.look : null;
    if (!delta.presentMs && !delta.wins && !delta.played && !look) return null;
    return { userId: g.userId, guestId: g.id, delta, look, mark: { presentMs: g.presentMs || 0, wins: g.wins || 0, played: g.played || 0 } };
  }
  /** Every account save this room owes: guests who left, then everyone linked. Call savedWardrobe() for each one written. */
  wardrobeSaves() {
    const out = this.wardrobeOut.splice(0);
    for (const g of this.guests.values()) { const d = this.wardrobeDelta(g); if (d) out.push(d); }
    return out;
  }
  /** A save reached the store: count it as flushed, so it is never added twice. */
  savedWardrobe(save) {
    const g = this.guests.get(save.guestId);
    if (!g || g.userId !== save.userId) return;
    g.flushed = { ...save.mark };
    if (save.look && JSON.stringify(save.look) === JSON.stringify(g.look)) g.lookDirty = false;
  }

  guestWhy(it, guestId) {
    if (it.mode === 'blend') return 'Blended from what everyone here likes.';
    return it.owner === guestId ? 'This one is your turn.' : 'The room has little in common right now, so songs take turns.';
  }
}

module.exports = { DOZE_DEFAULT_MIN, Room, grooveOf, cleanName, cleanGenres, cleanArtists, cleanSongs, cleanPlaylist, cleanPlaylistName, MAX_PLAYLIST, rid, DISCONNECT_GRACE_MS, IDLE_ASK_S, IDLE_ANSWER_MS, AWAY_REMOVE_MS };
