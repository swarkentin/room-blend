'use strict';
// Storage for everything the server keeps beyond a single process: room identities and checkpoints, the shared YouTube catalogue
// (song lookups and playback quality, both built from votes) and the artist-genre cache.
//
// Two interchangeable backends, one interface:
//   memory     this file. Used when DATABASE_URL is not set (local development, tests). Nothing survives a restart.
//   postgres   lib/pgstore.js. Used when DATABASE_URL is set (Neon, or any Postgres 13+).
// test/store.contract.js runs one set of expectations against both, so they cannot drift apart.
//
// All timestamps are milliseconds since the epoch. All methods are async. Callers must treat every call as able to fail
// (a database can be asleep or unreachable) and keep the live room service working when it does.
//
// The catalogue is deliberately small and vote-based. A "voter" is an opaque id for one room (later: one account), and each voter counts
// once per video and once per song lookup, however many times it reports. That is what keeps one host from steering everyone's results.

const DAY = 86400000;
const VOTE_LIFE_MS = 90 * DAY; // a lookup vote stops counting after this long without being renewed
const VOTE_KEEP_MS = 180 * DAY; // and is deleted after this long
const PLAY_LOG_KEEP_MS = 365 * DAY; // a room's play log is deleted after a year

/**
 * @typedef {{code: string, hostKey: string, createdAt: number, touchedAt: number, name: string, discoverable: boolean, netKey: string, opts: Record<string, any>}} RoomRecord
 */

const newPlaylistId = () => 'pl_' + require('node:crypto').randomBytes(9).toString('base64url');

function createMemoryStore({ maxVideos = 100000, maxLookups = 50000, persistent = false } = {}) {
  const rooms = new Map(), artistGenres = new Map(), songMeta = new Map(), wardrobes = new Map();
  const genrePages = new Map(); // "source|genre|page" -> { tracks, writer, expiresAt }: one deeper page of a service's genre search, shared by every room
  const playlists = new Map(); // playlist id -> { id, owner, name, songs, createdAt, updatedAt }
  const plays = new Map();    // videoId -> Map(voter -> { ok, at })
  const lookups = new Map();  // lookup key -> Map(videoId -> Map(voter -> at))
  const playLog = new Map();  // room hash -> Map(playedAt -> row)

  function trim(map, max) { while (map.size > max) map.delete(map.keys().next().value); }
  const live = (map, key, now) => { const r = map.get(key); return r && r.expiresAt > now ? r : undefined; };
  function tally(videoId) {
    let successes = 0, failures = 0;
    for (const v of (plays.get(videoId) || new Map()).values()) v.ok ? successes++ : failures++;
    return { successes, failures };
  }

  return {
    kind: 'memory', persistent,
    async init() { return { applied: [] }; },
    async close() {},
    async ping() { return true; },

    // ----- rooms -----
    async upsertRoom(rec) { const have = rooms.get(rec.code) || {}; rooms.set(rec.code, { snapshot: null, snapshotVersion: 0, snapshotAt: 0, ...have, ...rec, opts: { ...(rec.opts || {}) } }); },
    async saveSnapshot(code, envelope, version, now = Date.now()) {
      const r = rooms.get(code);
      if (!r || Number(version) < r.snapshotVersion) return false;
      r.snapshot = envelope; r.snapshotVersion = Number(version); r.snapshotAt = now;
      return true;
    },
    /** Rooms touched at or after `since`, with their latest encrypted checkpoint. */
    async loadRooms(since, ownedSince = since) { return [...rooms.values()].filter((r) => r.touchedAt >= since || (r.ownerUserId && (ownedSince == null || r.touchedAt >= ownedSince))).map((r) => ({ ...r, opts: { ...r.opts } })); },
    async deleteRooms(codes) { for (const c of codes) rooms.delete(c); },
    /** Removes rooms nobody has used for a while: anonymous rooms last touched before `unownedBefore`, owned rooms before `ownedBefore` (null: never). */
    async deleteExpiredRooms(unownedBefore, ownedBefore) {
      for (const [code, r] of rooms) if (r.ownerUserId ? ownedBefore != null && r.touchedAt < ownedBefore : r.touchedAt < unownedBefore) rooms.delete(code);
    },

    // ----- shared YouTube catalogue: votes -----
    /**
     * One room's report that a video played (ok) or failed. A voter has one standing opinion per video: the latest report replaces the last.
     * With `key` (the song lookup the video answered), a successful play also votes for that lookup, and a failure withdraws the vote.
     */
    async recordPlay(voter, videoId, ok, key, now = Date.now()) {
      let m = plays.get(videoId); if (!m) { m = new Map(); plays.set(videoId, m); }
      m.set(voter, { ok, at: now });
      plays.delete(videoId); plays.set(videoId, m); // newest last, so trim() drops the stalest
      trim(plays, maxVideos);
      if (!key) return;
      let byVideo = lookups.get(key);
      if (ok) {
        if (!byVideo) { byVideo = new Map(); lookups.set(key, byVideo); }
        let voters = byVideo.get(videoId); if (!voters) { voters = new Map(); byVideo.set(videoId, voters); }
        voters.set(voter, now);
        trim(lookups, maxLookups);
      } else if (byVideo && byVideo.get(videoId)) {
        byVideo.get(videoId).delete(voter);
      }
    },
    /** Distinct rooms where each video played and failed. Unknown videos are absent. */
    async getPlayback(ids) {
      const out = {};
      for (const id of ids) if (plays.has(id)) out[id] = tally(id);
      return out;
    },
    /**
     * Confirmed answers for song lookups: videos that at least `quorum` different rooms played for that lookup recently, most-confirmed
     * first, leaving out any video that has failed in more rooms than it has played in. Lookups with no confirmed answer are absent.
     */
    async getSearches(keys, quorum, now = Date.now()) {
      const out = {};
      for (const key of keys) {
        const ranked = [];
        for (const [videoId, voters] of lookups.get(key) || []) {
          let n = 0; for (const at of voters.values()) if (at > now - VOTE_LIFE_MS) n++;
          const t = tally(videoId);
          if (n >= quorum && t.failures <= t.successes) ranked.push({ videoId, n });
        }
        if (ranked.length) out[key] = ranked.sort((a, b) => b.n - a.n || (a.videoId < b.videoId ? -1 : 1)).map((r) => r.videoId);
      }
      return out;
    },

    /**
     * Songs the catalogue can play with no YouTube search: each confirmed lookup (the quorum met, the video not failing) with its
     * best video, most agreed first. Names and genres come from the play log when a room played it ({title, artist} as they were
     * shown); otherwise title and artist are null and the caller falls back to the lookup key. For hosts without a YouTube key.
     */
    async knownSongs(quorum, limit = 500, now = Date.now()) {
      const best = [];
      for (const [key, byVideo] of lookups) {
        let top = null;
        for (const [videoId, voters] of byVideo) {
          let n = 0; for (const at of voters.values()) if (at > now - VOTE_LIFE_MS) n++;
          const t = tally(videoId);
          if (n >= quorum && t.failures <= t.successes && (!top || n > top.votes)) top = { videoId, votes: n };
        }
        if (top) best.push({ key, ...top });
      }
      best.sort((a, b) => b.votes - a.votes || (a.key < b.key ? -1 : 1));
      const picked = best.slice(0, limit), want = new Set(picked.map((x) => x.key)), names = new Map();
      for (const m of playLog.values()) for (const r of m.values()) {
        const k = (r.title + '|' + r.artist).toLowerCase();
        const have = names.get(k);
        if (want.has(k) && (!have || r.at > have.at)) names.set(k, r);
      }
      return picked.map((x) => { const r = names.get(x.key); return { ...x, title: r ? r.title : null, artist: r ? r.artist : null, genres: r ? r.genres.slice() : [] }; });
    },

    // ----- guest wardrobes: what a signed-in guest has earned, across every room and device -----
    /** { presentMs, wins, played, look } for an account, or null. */
    async getWardrobe(userId) { const r = wardrobes.get(userId); return r ? { presentMs: r.presentMs, wins: r.wins, played: r.played, look: r.look ? { ...r.look } : null } : null; },
    /** Adds what was earned (never sets totals, so two rooms saving at once both count) and, when given, saves the look. */
    async addWardrobe(userId, delta, look, now = Date.now()) {
      const r = wardrobes.get(userId) || { presentMs: 0, wins: 0, played: 0, look: null, updatedAt: now };
      r.presentMs += delta.presentMs || 0; r.wins += delta.wins || 0; r.played += delta.played || 0;
      if (look) r.look = { ...look };
      r.updatedAt = now; wardrobes.set(userId, r);
    },

    // ----- play log: what each room played, with no names and no guest ids -----
    /** Rows are keyed by (room, time). Writing a row again updates it, which is how votes that arrive after the song started get recorded. */
    async upsertPlays(roomHash, rows) {
      let m = playLog.get(roomHash); if (!m) { m = new Map(); playLog.set(roomHash, m); }
      for (const r of rows) m.set(r.at, { ...r, genres: r.genres.slice() });
    },
    /** A room's plays, oldest first. */
    async getPlays(roomHash, limit = 2000) {
      return [...(playLog.get(roomHash) || new Map()).values()].sort((a, b) => a.at - b.at).slice(-limit).map((r) => ({ ...r, genres: r.genres.slice() }));
    },

    // ----- artist genres (MusicBrainz answers) -----
    async getArtistGenres(key, now = Date.now()) { const r = live(artistGenres, key, now); return r ? r.genres.slice() : undefined; },
    async putArtistGenres(key, genres, ttlMs, now = Date.now()) { artistGenres.delete(key); artistGenres.set(key, { genres: genres.slice(), expiresAt: now + ttlMs }); trim(artistGenres, maxLookups); },

    // ----- house playlists, kept by host accounts -----
    async listPlaylists(owner) {
      return [...playlists.values()].filter((p) => p.owner === owner).sort((a, b) => b.updatedAt - a.updatedAt)
        .map((p) => ({ id: p.id, name: p.name, count: p.songs.length, updatedAt: p.updatedAt }));
    },
    async getPlaylist(owner, id) {
      const p = playlists.get(id);
      return p && p.owner === owner ? { id: p.id, name: p.name, songs: p.songs.map((s) => ({ ...s })), createdAt: p.createdAt, updatedAt: p.updatedAt } : undefined;
    },
    async savePlaylist(owner, pl, now = Date.now()) {
      const have = pl.id ? playlists.get(pl.id) : undefined;
      if (pl.id && (!have || have.owner !== owner)) return undefined;
      const id = have ? have.id : newPlaylistId();
      const rec = { id, owner, name: pl.name, songs: pl.songs.map((s) => ({ ...s })), createdAt: have ? have.createdAt : now, updatedAt: now };
      playlists.set(id, rec);
      return { id, name: rec.name, count: rec.songs.length, updatedAt: now };
    },
    async deletePlaylist(owner, id) { const p = playlists.get(id); if (!p || p.owner !== owner) return false; playlists.delete(id); return true; },

    // ----- song metadata (year and tagged facets per song) -----
    async getSongMeta(key, now = Date.now()) { const r = live(songMeta, key, now); return r ? { year: r.year, tags: r.tags.map((t) => ({ ...t })), detail: r.detail } : undefined; },
    async putSongMeta(key, meta, ttlMs, now = Date.now()) { songMeta.delete(key); songMeta.set(key, { year: meta.year || null, tags: (meta.tags || []).map((t) => ({ ...t })), detail: !!meta.detail, expiresAt: now + ttlMs }); trim(songMeta, maxLookups); },

    // ----- genre pages (deeper pages of a music service's genre search, shared by every room on that service) -----
    /** The songs on one page, or undefined. An empty array is a page the service had nothing on (the genre ran out there). */
    async getGenrePage(source, genre, page, now = Date.now()) { const r = live(genrePages, source + '|' + genre + '|' + page, now); return r ? r.tracks.map((t) => ({ ...t, genres: t.genres.slice() })) : undefined; },
    /** Keeps the first answer for a page until it expires, so a later room cannot replace it. Returns whether it was stored. */
    async putGenrePage(source, genre, page, tracks, writer, ttlMs, now = Date.now()) {
      const key = source + '|' + genre + '|' + page;
      if (live(genrePages, key, now)) return false;
      genrePages.delete(key);
      genrePages.set(key, { tracks: tracks.map((t) => ({ ...t, genres: t.genres.slice() })), writer, expiresAt: now + ttlMs });
      trim(genrePages, maxLookups);
      return true;
    },

    async sweep(now = Date.now()) {
      for (const [k, v] of genrePages) if (v.expiresAt <= now) genrePages.delete(k);
      for (const [k, v] of songMeta) if (v.expiresAt <= now) songMeta.delete(k);
      for (const [k, v] of artistGenres) if (v.expiresAt <= now) artistGenres.delete(k);
      for (const [h, m] of playLog) { for (const [at] of m) if (at < now - PLAY_LOG_KEEP_MS) m.delete(at); if (!m.size) playLog.delete(h); }
      for (const [id, m] of plays) { for (const [voter, v] of m) if (v.at < now - VOTE_KEEP_MS) m.delete(voter); if (!m.size) plays.delete(id); }
      for (const [key, byVideo] of lookups) {
        for (const [id, voters] of byVideo) { for (const [voter, at] of voters) if (at < now - VOTE_KEEP_MS) voters.delete(voter); if (!voters.size) byVideo.delete(id); }
        if (!byVideo.size) lookups.delete(key);
      }
    },
    async stats(quorum = 2, now = Date.now()) {
      let successes = 0, failures = 0, votes = 0;
      for (const id of plays.keys()) { const t = tally(id); successes += t.successes; failures += t.failures; }
      for (const m of plays.values()) votes += m.size;
      let confirmed = 0;
      for (const key of lookups.keys()) if (Object.keys(await this.getSearches([key], quorum, now)).length) confirmed++;
      return { playLogRooms: playLog.size, confirmedLookups: confirmed, lookupsWithVotes: lookups.size, ratedVideos: plays.size, playVotes: votes, playSuccesses: successes, playFailures: failures, artists: artistGenres.size, rooms: rooms.size, genrePages: [...genrePages.values()].filter((v) => v.expiresAt > now).length };
    },
    VOTE_LIFE_MS, VOTE_KEEP_MS,
  };
}

/**
 * Picks the backend from the environment. DATABASE_URL (a Neon connection string, say) selects Postgres.
 * @param {Record<string, string | undefined>} env
 */
const named = new Map();
function createStore(env = process.env) {
  const url = String(env.DATABASE_URL || '').trim();
  if (!url) return createMemoryStore();
  // "memory://name" is for tests only: the server behaves exactly as with a database (checkpoints, restore, catalogue), backed by a
  // memory store that is shared by name within the process, so a test can "restart" the server and find its data again.
  if (/^memory:/i.test(url)) { if (!named.has(url)) named.set(url, createMemoryStore({ persistent: true })); return named.get(url); }
  return require('./pgstore').createPgStore({ url, max: Number(env.DATABASE_POOL_MAX) || 5 });
}

module.exports = { createStore, createMemoryStore, newPlaylistId, VOTE_LIFE_MS, VOTE_KEEP_MS, PLAY_LOG_KEEP_MS };
