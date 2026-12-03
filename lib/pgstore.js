'use strict';
// Postgres backend for lib/store.js. Built for Neon's free tier, but any Postgres 13+ works.
//
// Neon notes:
//   - Use the pooled connection string (host contains "-pooler") for the app. It tolerates many short-lived connections.
//   - The compute scales to zero after ~5 idle minutes, so the first query after a quiet spell can take a second. Calls here
//     retry once on connection errors, and the server keeps serving rooms from memory while the database wakes.
//   - `pg` is loaded lazily, so servers and tests that do not use a database never need it installed.
const { VOTE_LIFE_MS, VOTE_KEEP_MS, PLAY_LOG_KEEP_MS, newPlaylistId } = require('./store');

// Ordered, append-only. Never edit a migration that has shipped: add a new one.
const MIGRATIONS = [
  {
    name: 'rooms, catalogue votes and artist genres',
    sql: `
      CREATE TABLE rooms (
        code             TEXT PRIMARY KEY,
        host_key         TEXT NOT NULL,
        created_at       BIGINT NOT NULL,
        touched_at       BIGINT NOT NULL,
        name             TEXT NOT NULL DEFAULT '',
        discoverable     BOOLEAN NOT NULL DEFAULT TRUE,
        net_key          TEXT NOT NULL DEFAULT '',
        opts             JSONB NOT NULL DEFAULT '{}',
        snapshot         TEXT,
        snapshot_version INTEGER NOT NULL DEFAULT 0,
        snapshot_at      BIGINT NOT NULL DEFAULT 0
      );
      CREATE INDEX rooms_touched_idx ON rooms (touched_at);

      -- One standing opinion per room per video: did it play there or fail there?
      CREATE TABLE yt_play_votes (
        video_id TEXT   NOT NULL,
        voter    TEXT   NOT NULL,
        ok       BOOLEAN NOT NULL,
        at       BIGINT NOT NULL,
        PRIMARY KEY (video_id, voter)
      );
      CREATE INDEX yt_play_votes_at_idx ON yt_play_votes (at);

      -- One vote per room for "this video answers this song lookup", cast when it played successfully.
      CREATE TABLE yt_lookup_votes (
        key      TEXT   NOT NULL,
        video_id TEXT   NOT NULL,
        voter    TEXT   NOT NULL,
        at       BIGINT NOT NULL,
        PRIMARY KEY (key, video_id, voter)
      );
      CREATE INDEX yt_lookup_votes_at_idx ON yt_lookup_votes (at);

      CREATE TABLE artist_genres (
        name_key   TEXT PRIMARY KEY,
        genres     TEXT[] NOT NULL,
        fetched_at BIGINT NOT NULL,
        expires_at BIGINT NOT NULL
      );
      CREATE INDEX artist_genres_expires_idx ON artist_genres (expires_at);
    `,
  },
  {
    name: 'song metadata',
    sql: `
      -- What is known about one song, from sources ranked by trust (MusicBrainz first). tags is a list of
      -- {facet, value, source, weight}: facets are genre now, mood and others later. year is the first release year.
      CREATE TABLE songs (
        song_key   TEXT PRIMARY KEY,
        title      TEXT    NOT NULL,
        artist     TEXT    NOT NULL,
        year       INTEGER,
        tags       JSONB   NOT NULL DEFAULT '[]',
        detail     BOOLEAN NOT NULL DEFAULT false,
        fetched_at BIGINT  NOT NULL,
        expires_at BIGINT  NOT NULL
      );
      CREATE INDEX songs_expires_idx ON songs (expires_at);
    `,
  },
  {
    name: 'room play log',
    sql: `
      -- What each room played. Keyed by an opaque room hash (not the room code), and holds no guest names or ids.
      CREATE TABLE room_plays (
        room_hash TEXT    NOT NULL,
        played_at BIGINT  NOT NULL,
        track_id  TEXT    NOT NULL,
        title     TEXT    NOT NULL,
        artist    TEXT    NOT NULL,
        genres    TEXT[]  NOT NULL DEFAULT '{}',
        mode      TEXT    NOT NULL,
        present   INTEGER NOT NULL DEFAULT 0,
        up        INTEGER NOT NULL DEFAULT 0,
        down      INTEGER NOT NULL DEFAULT 0,
        skips     INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (room_hash, played_at)
      );
      CREATE INDEX room_plays_at_idx ON room_plays (played_at);
    `,
  },
  {
    name: 'room owners',
    sql: `
      -- The signed-in host who owns a room (an auth provider's user id). Null for anonymous rooms.
      ALTER TABLE rooms ADD COLUMN owner_user_id TEXT;
      CREATE INDEX rooms_owner_idx ON rooms (owner_user_id) WHERE owner_user_id IS NOT NULL;
    `,
  },
  {
    name: 'forget artist genres resolved to the wrong same-named artist',
    sql: `
      -- Before ties were broken by tag votes, an artist sharing a name with others (Tool, for one) could be filed under another
      -- artist's genres. The table is only a cache: each artist is looked up again the next time someone asks.
      DELETE FROM artist_genres;
    `,
  },
  {
    name: 'house playlists',
    sql: `
      -- A host account's saved house playlists. songs is the ordered list of {title, artist, id?, artwork?, duration?, genres?}.
      CREATE TABLE playlists (
        id            TEXT PRIMARY KEY,
        owner_user_id TEXT NOT NULL,
        name          TEXT NOT NULL,
        songs         JSONB NOT NULL,
        created_at    BIGINT NOT NULL,
        updated_at    BIGINT NOT NULL
      );
      CREATE INDEX playlists_owner_idx ON playlists (owner_user_id, updated_at DESC);
    `,
  },
  {
    name: 'guest wardrobes',
    sql: `
      -- What a signed-in guest has earned for their pixel character, across rooms and devices (an auth provider's user id).
      -- Totals only grow: rooms add what was earned since their last save, so two rooms at once never overwrite each other.
      CREATE TABLE user_wardrobes (
        user_id    TEXT    PRIMARY KEY,
        present_ms BIGINT  NOT NULL DEFAULT 0,
        wins       INTEGER NOT NULL DEFAULT 0,
        played     INTEGER NOT NULL DEFAULT 0,
        look       JSONB,
        updated_at BIGINT  NOT NULL
      );
    `,
  },
  {
    name: 'restore song metadata table',
    sql: `
      -- Some deployed databases recorded later migrations under earlier version numbers.
      -- Recreate the missing cache table without disturbing any existing metadata.
      CREATE TABLE IF NOT EXISTS songs (
        song_key   TEXT PRIMARY KEY,
        title      TEXT    NOT NULL,
        artist     TEXT    NOT NULL,
        year       INTEGER,
        tags       JSONB   NOT NULL DEFAULT '[]',
        detail     BOOLEAN NOT NULL DEFAULT false,
        fetched_at BIGINT  NOT NULL,
        expires_at BIGINT  NOT NULL
      );
      CREATE INDEX IF NOT EXISTS songs_expires_idx ON songs (expires_at);
    `,
  },
  {
    name: 'shared genre pages',
    sql: `
      -- Deeper pages of a music service's genre search, found by one room and used by every room on that service.
      CREATE TABLE IF NOT EXISTS genre_pages (
        source     TEXT    NOT NULL,
        genre      TEXT    NOT NULL,
        page       INTEGER NOT NULL,
        tracks     JSONB   NOT NULL,
        writer     TEXT    NOT NULL,
        fetched_at BIGINT  NOT NULL,
        expires_at BIGINT  NOT NULL,
        PRIMARY KEY (source, genre, page)
      );
      CREATE INDEX IF NOT EXISTS genre_pages_expires_idx ON genre_pages (expires_at);
    `,
  },
];

const MIGRATION_LOCK = 727001; // arbitrary constant; serialises migrations when two instances start together

// Errors worth one retry: Neon waking from scale-to-zero, or an idle connection the platform closed.
const retryable = (e) => !!e && (/^(08|57P0|53)/.test(String(e.code || '')) || /ECONNRESET|ECONNREFUSED|ETIMEDOUT|EPIPE|Connection terminated|timeout exceeded when trying to connect/i.test(String(e.message || '')));

/** @param {{url: string, max?: number, pool?: any, log?: {warn: Function}}} opts  `pool` is for tests: anything with query()/connect()/end(). */
function createPgStore({ url, max = 5, pool: injected, log }) {
  let pool = injected || null;
  function getPool() {
    if (pool) return pool;
    let pg;
    // @ts-ignore pg ships no type declarations
    try { pg = require('pg'); } catch { throw new Error('DATABASE_URL is set but the "pg" package is not installed. Run `npm install`.'); }
    pool = new pg.Pool({
      connectionString: url, max,
      idleTimeoutMillis: 20000, connectionTimeoutMillis: 15000, // generous: covers a Neon cold start
      ssl: /localhost|127\.0\.0\.1|sslmode=disable/.test(url) ? undefined : { rejectUnauthorized: true },
    });
    // An idle client can be dropped by the platform. Without this handler that would crash the process.
    pool.on('error', (e) => { if (log) log.warn('db.idle_client_error', { message: String(e && e.message).slice(0, 120) }); });
    return pool;
  }
  async function q(text, params) {
    try { return await getPool().query(text, params); }
    catch (e) {
      if (!retryable(e)) throw e;
      if (log) log.warn('db.retry', { code: e.code || '', message: String(e.message).slice(0, 100) });
      await new Promise((r) => setTimeout(r, 400));
      return getPool().query(text, params);
    }
  }
  const num = (v) => Number(v) || 0;

  // Each migration runs in one transaction that first takes a transaction-level advisory lock, so two instances starting together
  // cannot both apply it. (Session-level locks are avoided on purpose: Neon's pooled connections do not support them.)
  async function migrate() {
    const applied = [];
    for (let i = 0; i < MIGRATIONS.length; i++) {
      const version = i + 1, client = await getPool().connect();
      try {
        await client.query('BEGIN');
        await client.query('SELECT pg_advisory_xact_lock($1)', [MIGRATION_LOCK]);
        await client.query('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at BIGINT NOT NULL)');
        const done = (await client.query('SELECT 1 FROM schema_migrations WHERE version = $1', [version])).rowCount > 0;
        if (!done) {
          await client.query(MIGRATIONS[i].sql);
          await client.query('INSERT INTO schema_migrations (version, name, applied_at) VALUES ($1, $2, $3)', [version, MIGRATIONS[i].name, Date.now()]);
          applied.push(version);
        }
        await client.query('COMMIT');
      } catch (e) {
        try { await client.query('ROLLBACK'); } catch { /* the connection is already gone */ }
        throw e;
      } finally { client.release(); }
    }
    return applied;
  }

  return {
    kind: 'postgres', persistent: true,
    async init() { const applied = await migrate(); return { applied }; },
    async close() { if (pool) { const p = pool; pool = null; await p.end(); } },
    async ping() { await q('SELECT 1'); return true; },

    // ----- rooms -----
    async upsertRoom(r) {
      await q(
        `INSERT INTO rooms (code, host_key, created_at, touched_at, name, discoverable, net_key, opts, owner_user_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9)
         ON CONFLICT (code) DO UPDATE SET host_key = EXCLUDED.host_key, touched_at = EXCLUDED.touched_at, name = EXCLUDED.name,
           discoverable = EXCLUDED.discoverable, net_key = EXCLUDED.net_key, opts = EXCLUDED.opts, owner_user_id = EXCLUDED.owner_user_id`,
        [r.code, r.hostKey, r.createdAt, r.touchedAt, r.name || '', r.discoverable !== false, r.netKey || '', JSON.stringify(r.opts || {}), r.ownerUserId || null]);
    },
    async saveSnapshot(code, envelope, version, now = Date.now()) {
      const res = await q('UPDATE rooms SET snapshot = $2, snapshot_version = $3, snapshot_at = $4 WHERE code = $1 AND snapshot_version <= $3', [code, envelope, Math.floor(version), now]);
      return res.rowCount > 0;
    },
    /** Rooms used since `since`; kept rooms used since `ownedSince` (null or omitted: every kept room, whenever last used). */
    async loadRooms(since, ownedSince = since) {
      const res = await q('SELECT * FROM rooms WHERE touched_at >= $1 OR (owner_user_id IS NOT NULL AND ($2::bigint IS NULL OR touched_at >= $2))', [since, ownedSince == null ? null : ownedSince]);
      return res.rows.map((r) => ({
        code: r.code, hostKey: r.host_key, createdAt: num(r.created_at), touchedAt: num(r.touched_at), name: r.name, discoverable: r.discoverable, netKey: r.net_key,
        opts: r.opts || {}, ownerUserId: r.owner_user_id || null, snapshot: r.snapshot, snapshotVersion: num(r.snapshot_version), snapshotAt: num(r.snapshot_at),
      }));
    },
    async deleteRooms(codes) { if (codes.length) await q('DELETE FROM rooms WHERE code = ANY($1::text[])', [codes]); },
    async deleteExpiredRooms(unownedBefore, ownedBefore) {
      await q('DELETE FROM rooms WHERE (owner_user_id IS NULL AND touched_at < $1) OR (owner_user_id IS NOT NULL AND $2::bigint IS NOT NULL AND touched_at < $2)', [unownedBefore, ownedBefore == null ? null : ownedBefore]);
    },

    // ----- shared YouTube catalogue: votes -----
    async recordPlay(voter, videoId, ok, key, now = Date.now()) {
      await q(
        `INSERT INTO yt_play_votes (video_id, voter, ok, at) VALUES ($1,$2,$3,$4)
         ON CONFLICT (video_id, voter) DO UPDATE SET ok = EXCLUDED.ok, at = EXCLUDED.at`,
        [videoId, voter, ok, now]);
      if (!key) return;
      if (ok) await q(
        `INSERT INTO yt_lookup_votes (key, video_id, voter, at) VALUES ($1,$2,$3,$4)
         ON CONFLICT (key, video_id, voter) DO UPDATE SET at = EXCLUDED.at`,
        [key, videoId, voter, now]);
      else await q('DELETE FROM yt_lookup_votes WHERE key = $1 AND video_id = $2 AND voter = $3', [key, videoId, voter]);
    },
    async getPlayback(ids) {
      if (!ids.length) return {};
      const res = await q(
        `SELECT video_id, count(*) FILTER (WHERE ok) AS successes, count(*) FILTER (WHERE NOT ok) AS failures
         FROM yt_play_votes WHERE video_id = ANY($1::text[]) GROUP BY video_id`, [ids]);
      return Object.fromEntries(res.rows.map((r) => [r.video_id, { successes: num(r.successes), failures: num(r.failures) }]));
    },
    async knownSongs(quorum, limit = 500, now = Date.now()) {
      const res = await q(
        `WITH v AS (
           SELECT key, video_id, count(*) AS votes FROM yt_lookup_votes WHERE at > $2 GROUP BY key, video_id HAVING count(*) >= $1
         ), playing AS (
           SELECT v.* FROM v LEFT JOIN (
             SELECT video_id, count(*) FILTER (WHERE ok) AS s, count(*) FILTER (WHERE NOT ok) AS f FROM yt_play_votes GROUP BY video_id
           ) p ON p.video_id = v.video_id
           WHERE COALESCE(p.f, 0) <= COALESCE(p.s, 0)
         )
         SELECT DISTINCT ON (key) key, video_id, votes FROM playing ORDER BY key, votes DESC, video_id`,
        [quorum, now - VOTE_LIFE_MS]);
      const picked = res.rows.map((r) => ({ key: r.key, videoId: r.video_id, votes: num(r.votes) }))
        .sort((a, b) => b.votes - a.votes || (a.key < b.key ? -1 : 1)).slice(0, limit);
      if (!picked.length) return [];
      // Names and genres as a room showed them, from the play log (one scan, not one per song).
      const named = await q(
        `SELECT DISTINCT ON (k) lower(title || '|' || artist) AS k, title, artist, genres FROM room_plays
         WHERE lower(title || '|' || artist) = ANY($1::text[]) ORDER BY k, played_at DESC`,
        [picked.map((x) => x.key)]);
      const names = new Map(named.rows.map((r) => [r.k, r]));
      return picked.map((x) => { const r = names.get(x.key); return { ...x, title: r ? r.title : null, artist: r ? r.artist : null, genres: r ? r.genres || [] : [] }; });
    },
    async getSearches(keys, quorum, now = Date.now()) {
      if (!keys.length) return {};
      const res = await q(
        `SELECT key, video_id, count(*) AS n FROM yt_lookup_votes WHERE key = ANY($1::text[]) AND at > $2
         GROUP BY key, video_id HAVING count(*) >= $3 ORDER BY key, n DESC, video_id`,
        [keys, now - VOTE_LIFE_MS, quorum]);
      if (!res.rows.length) return {};
      const tallies = await this.getPlayback([...new Set(res.rows.map((r) => r.video_id))]);
      const out = {};
      for (const r of res.rows) { const t = tallies[r.video_id] || { successes: 0, failures: 0 }; if (t.failures <= t.successes) (out[r.key] = out[r.key] || []).push(r.video_id); }
      return out;
    },

    // ----- play log -----
    async upsertPlays(roomHash, rows) {
      for (const r of rows) {
        await q(
          `INSERT INTO room_plays (room_hash, played_at, track_id, title, artist, genres, mode, present, up, down, skips)
           VALUES ($1,$2,$3,$4,$5,$6::text[],$7,$8,$9,$10,$11)
           ON CONFLICT (room_hash, played_at) DO UPDATE SET present = EXCLUDED.present, up = EXCLUDED.up, down = EXCLUDED.down, skips = EXCLUDED.skips`,
          [roomHash, r.at, r.trackId, r.title, r.artist, r.genres, r.mode, r.present, r.up, r.down, r.skips]);
      }
    },
    async getPlays(roomHash, limit = 2000) {
      const res = await q('SELECT * FROM (SELECT * FROM room_plays WHERE room_hash = $1 ORDER BY played_at DESC LIMIT $2) t ORDER BY played_at', [roomHash, limit]);
      return res.rows.map((r) => ({ at: num(r.played_at), trackId: r.track_id, title: r.title, artist: r.artist, genres: r.genres || [], mode: r.mode, present: r.present, up: r.up, down: r.down, skips: r.skips }));
    },

    // ----- guest wardrobes -----
    async getWardrobe(userId) {
      const res = await q('SELECT present_ms, wins, played, look FROM user_wardrobes WHERE user_id = $1', [userId]);
      const r = res.rows[0];
      return r ? { presentMs: num(r.present_ms), wins: r.wins, played: r.played, look: r.look || null } : null;
    },
    async addWardrobe(userId, delta, look, now = Date.now()) {
      await q(
        `INSERT INTO user_wardrobes (user_id, present_ms, wins, played, look, updated_at) VALUES ($1,$2,$3,$4,$5::jsonb,$6)
         ON CONFLICT (user_id) DO UPDATE SET present_ms = user_wardrobes.present_ms + EXCLUDED.present_ms, wins = user_wardrobes.wins + EXCLUDED.wins,
           played = user_wardrobes.played + EXCLUDED.played, look = COALESCE(EXCLUDED.look, user_wardrobes.look), updated_at = EXCLUDED.updated_at`,
        [userId, Math.max(0, Math.floor(delta.presentMs || 0)), Math.max(0, delta.wins || 0), Math.max(0, delta.played || 0), look ? JSON.stringify(look) : null, now]);
    },

    // ----- artist genres -----
    async getArtistGenres(key, now = Date.now()) {
      const res = await q('SELECT genres FROM artist_genres WHERE name_key = $1 AND expires_at > $2', [key, now]);
      return res.rows[0] ? res.rows[0].genres : undefined;
    },
    async putArtistGenres(key, genres, ttlMs, now = Date.now()) {
      await q(
        `INSERT INTO artist_genres (name_key, genres, fetched_at, expires_at) VALUES ($1,$2::text[],$3,$4)
         ON CONFLICT (name_key) DO UPDATE SET genres = EXCLUDED.genres, fetched_at = EXCLUDED.fetched_at, expires_at = EXCLUDED.expires_at`,
        [key, genres, now, now + ttlMs]);
    },

    // ----- genre pages -----
    async getGenrePage(source, genre, page, now = Date.now()) {
      const res = await q('SELECT tracks FROM genre_pages WHERE source = $1 AND genre = $2 AND page = $3 AND expires_at > $4', [source, genre, page, now]);
      return res.rows[0] ? res.rows[0].tracks : undefined;
    },
    async putGenrePage(source, genre, page, tracks, writer, ttlMs, now = Date.now()) {
      // The first answer stands until it expires: an expired row may be replaced, a live one never.
      const res = await q(
        `INSERT INTO genre_pages (source, genre, page, tracks, writer, fetched_at, expires_at) VALUES ($1,$2,$3,$4::jsonb,$5,$6,$7)
         ON CONFLICT (source, genre, page) DO UPDATE SET tracks = EXCLUDED.tracks, writer = EXCLUDED.writer, fetched_at = EXCLUDED.fetched_at, expires_at = EXCLUDED.expires_at
         WHERE genre_pages.expires_at <= $6`,
        [source, genre, page, JSON.stringify(tracks), writer, now, now + ttlMs]);
      return res.rowCount > 0;
    },

    // ----- house playlists -----
    async listPlaylists(owner) {
      const res = await q('SELECT id, name, jsonb_array_length(songs) AS count, updated_at FROM playlists WHERE owner_user_id = $1 ORDER BY updated_at DESC', [owner]);
      return res.rows.map((r) => ({ id: r.id, name: r.name, count: Number(r.count), updatedAt: Number(r.updated_at) }));
    },
    async getPlaylist(owner, id) {
      const res = await q('SELECT id, name, songs, created_at, updated_at FROM playlists WHERE id = $1 AND owner_user_id = $2', [id, owner]);
      const r = res.rows[0];
      return r ? { id: r.id, name: r.name, songs: r.songs || [], createdAt: Number(r.created_at), updatedAt: Number(r.updated_at) } : undefined;
    },
    async savePlaylist(owner, pl, now = Date.now()) {
      if (pl.id) {
        const res = await q('UPDATE playlists SET name = $3, songs = $4::jsonb, updated_at = $5 WHERE id = $1 AND owner_user_id = $2 RETURNING id', [pl.id, owner, pl.name, JSON.stringify(pl.songs), now]);
        return res.rows[0] ? { id: pl.id, name: pl.name, count: pl.songs.length, updatedAt: now } : undefined;
      }
      const id = newPlaylistId();
      await q('INSERT INTO playlists (id, owner_user_id, name, songs, created_at, updated_at) VALUES ($1,$2,$3,$4::jsonb,$5,$5)', [id, owner, pl.name, JSON.stringify(pl.songs), now]);
      return { id, name: pl.name, count: pl.songs.length, updatedAt: now };
    },
    async deletePlaylist(owner, id) {
      const res = await q('DELETE FROM playlists WHERE id = $1 AND owner_user_id = $2', [id, owner]);
      return res.rowCount > 0;
    },

    // ----- song metadata -----
    async getSongMeta(key, now = Date.now()) {
      const res = await q('SELECT year, tags, detail FROM songs WHERE song_key = $1 AND expires_at > $2', [key, now]);
      const r = res.rows[0];
      return r ? { year: r.year === null ? null : Number(r.year), tags: r.tags || [], detail: !!r.detail } : undefined;
    },
    async putSongMeta(key, meta, ttlMs, now = Date.now()) {
      await q(
        `INSERT INTO songs (song_key, title, artist, year, tags, detail, fetched_at, expires_at) VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7,$8)
         ON CONFLICT (song_key) DO UPDATE SET year = EXCLUDED.year, tags = EXCLUDED.tags, detail = EXCLUDED.detail, fetched_at = EXCLUDED.fetched_at, expires_at = EXCLUDED.expires_at`,
        [key, String(meta.title || '').slice(0, 200), String(meta.artist || '').slice(0, 200), meta.year || null, JSON.stringify(meta.tags || []), !!meta.detail, now, now + ttlMs]);
    },

    async sweep(now = Date.now()) {
      await q('DELETE FROM artist_genres WHERE expires_at <= $1', [now]);
      await q('DELETE FROM genre_pages WHERE expires_at <= $1', [now]);
      await q('DELETE FROM songs WHERE expires_at <= $1', [now]);
      await q('DELETE FROM yt_play_votes WHERE at < $1', [now - VOTE_KEEP_MS]);
      await q('DELETE FROM yt_lookup_votes WHERE at < $1', [now - VOTE_KEEP_MS]);
      await q('DELETE FROM room_plays WHERE played_at < $1', [now - PLAY_LOG_KEEP_MS]);
    },
    async stats(quorum = 2, now = Date.now()) {
      const res = await q(`SELECT
        (SELECT count(DISTINCT key) FROM (SELECT key FROM yt_lookup_votes WHERE at > $1 GROUP BY key, video_id HAVING count(*) >= $2) c) AS confirmed,
        (SELECT count(DISTINCT key) FROM yt_lookup_votes) AS lookups, (SELECT count(DISTINCT video_id) FROM yt_play_votes) AS rated,
        (SELECT count(*) FROM yt_play_votes) AS votes, (SELECT count(*) FROM yt_play_votes WHERE ok) AS plays,
        (SELECT count(*) FROM yt_play_votes WHERE NOT ok) AS fails,
        (SELECT count(*) FROM artist_genres WHERE expires_at > $3) AS artists, (SELECT count(*) FROM rooms) AS rooms, (SELECT count(DISTINCT room_hash) FROM room_plays) AS logrooms, (SELECT count(*) FROM genre_pages WHERE expires_at > $3) AS pages`, [now - VOTE_LIFE_MS, quorum, now]);
      const r = res.rows[0];
      return { playLogRooms: num(r.logrooms), confirmedLookups: num(r.confirmed), lookupsWithVotes: num(r.lookups), ratedVideos: num(r.rated), playVotes: num(r.votes), playSuccesses: num(r.plays), playFailures: num(r.fails), artists: num(r.artists), rooms: num(r.rooms), genrePages: num(r.pages) };
    },
    _migrations: MIGRATIONS,
  };
}

module.exports = { createPgStore, MIGRATIONS };
