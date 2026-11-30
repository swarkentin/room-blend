'use strict';
const Engine = require('./engine');

// Song, artist and album search through Deezer's public API (https://api.deezer.com): no key, no account, and results ranked by
// popularity, so "tool" finds the band. Its limit is about 50 requests per 5 seconds per server, against MusicBrainz's 1 a second.
// Same result shape as lib/musicbrainz.js search(), so the room search can use either. MusicBrainz stays the source for genres
// and release years; Deezer is only asked what songs exist.
//
// Deezer answers a quota or query problem with HTTP 200 and { error: { type, message, code } } (code 4 is the quota), so every
// answer is checked for that, not just the status.

/**
 * @typedef {{ id?: unknown, name?: unknown }} DzArtist
 * @typedef {{ id?: unknown, title?: unknown, artist?: DzArtist }} DzAlbum
 * @typedef {{ id?: unknown, title?: unknown, title_short?: unknown, artist?: DzArtist, album?: DzAlbum }} DzTrack
 * @typedef {{ data?: Array<any>, error?: { type?: unknown, message?: unknown, code?: unknown } }} DzResponse
 */

const abortError = () => Object.assign(new Error('Deezer request was cancelled'), { name: 'AbortError' });
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function createClient({
  fetchImpl = globalThis.fetch, now = Date.now, timeoutMs = 5000,
  // Stay well under Deezer's ~50 per 5 s, leaving room for anything else on the same address.
  maxPerWindow = 35, windowMs = 5000, maxWaitMs = 6000,
  base = 'https://api.deezer.com',
} = {}) {
  const sent = []; // times of recent requests, oldest first
  const searchCache = new Map();
  const pendingSearches = new Map();

  // Wait for a free slot in the window, giving up if the caller leaves or the wait would be too long to be useful.
  async function slot(signal) {
    const started = now();
    for (;;) {
      if (signal && signal.aborted) throw abortError();
      while (sent.length && now() - sent[0] >= windowMs) sent.shift();
      if (sent.length < maxPerWindow) { sent.push(now()); return; }
      const delay = sent[0] + windowMs - now();
      if (now() + delay - started > maxWaitMs) throw new Error('Deezer is busy; the search waited too long');
      await wait(Math.max(1, delay));
    }
  }

  /** @param {string} path @param {Record<string, string>} params @param {AbortSignal} [signal] @returns {Promise<DzResponse>} */
  async function request(path, params, signal) {
    await slot(signal);
    if (typeof fetchImpl !== 'function') throw new Error('Fetch is unavailable for Deezer searches');
    const url = new URL(base + path);
    url.search = new URLSearchParams(params).toString();
    const timeout = AbortSignal.timeout(timeoutMs);
    const response = await fetchImpl(url, { headers: { Accept: 'application/json' }, signal: signal ? AbortSignal.any([timeout, signal]) : timeout });
    if (!response.ok) throw new Error(`Deezer returned HTTP ${response.status}`);
    const data = /** @type {DzResponse} */ (await response.json());
    if (data && data.error) {
      const code = Number(data.error.code);
      if (code === 4) sent.push(...Array(maxPerWindow).fill(now())); // over quota: hold back for a full window
      throw new Error(`Deezer error ${code || ''}: ${String(data.error.message || data.error.type || 'unknown').slice(0, 80)}`.trim());
    }
    return data || {};
  }

  const name = (x) => (x && typeof x.name === 'string' ? x.name.trim() : '');
  const titleOf = (t) => (typeof t.title === 'string' ? t.title : typeof t.title_short === 'string' ? t.title_short : '').trim();
  const quoted = (v) => '"' + String(v).replace(/["\\]/g, ' ').trim() + '"';

  /** @param {string} query @param {string} [artist] @param {{ signal?: AbortSignal }} [opts] */
  async function search(query, artist, opts = {}) {
    const q = String(query || '').trim().replace(/\s+/g, ' ');
    const a = String(artist || '').trim().replace(/\s+/g, ' ');
    const key = Engine.normKey(q) + (a ? '|' + Engine.normKey(a) : '');
    if (Engine.normKey(q).length < 2) return { artists: [], songs: [], albums: [] };
    if (searchCache.has(key)) return searchCache.get(key);
    if (opts.signal && opts.signal.aborted) throw abortError(); // the guest has already gone: send nothing
    const shared = pendingSearches.get(key);
    if (shared && !shared.controller.signal.aborted) return join(shared, opts.signal);

    const controller = new AbortController(), signal = controller.signal;
    const task = (async () => {
      // A title and an artist together: one precise track search. Otherwise one track search (which also tells us the albums)
      // and one artist search, sent together: two requests where MusicBrainz needed three at one a second.
      const [tracks, artists] = await Promise.all([
        request('/search', { q: a ? `track:${quoted(q)} artist:${quoted(a)}` : q, limit: '15' }, signal),
        a ? Promise.resolve({ data: [] }) : request('/search/artist', { q, limit: '8' }, signal),
      ]);
      const songs = [], albums = [], seenSongs = new Set(), seenAlbums = new Set();
      for (const t of /** @type {DzTrack[]} */ (Array.isArray(tracks.data) ? tracks.data : [])) {
        const title = titleOf(t), by = name(t.artist);
        if (!title || !by) continue;
        const sk = Engine.songKey(title, by);
        if (!seenSongs.has(sk) && songs.length < 8) { seenSongs.add(sk); songs.push({ title, artist: by, source: 'deezer' }); }
        const album = t.album;
        if (!a && album && typeof album.title === 'string' && Number.isFinite(Number(album.id))) {
          const ak = Engine.normKey(album.title + ' ' + by);
          if (!seenAlbums.has(ak) && albums.length < 8) { seenAlbums.add(ak); albums.push({ id: 'dz:' + Number(album.id), title: album.title, artist: by }); }
        }
      }
      const people = [], seenPeople = new Set();
      for (const x of /** @type {DzArtist[]} */ (Array.isArray(artists.data) ? artists.data : [])) {
        const n = name(x), k = Engine.normKey(n);
        if (!n || seenPeople.has(k)) continue;
        seenPeople.add(k); people.push({ name: n, songs: 0, source: 'deezer' });
      }
      return { artists: people.slice(0, 8), songs, albums };
    })();
    const entry = { task, controller, waiters: 0 };
    pendingSearches.set(key, entry);
    task.then((result) => {
      searchCache.set(key, result);
      if (searchCache.size > 2000) searchCache.delete(searchCache.keys().next().value);
    }, () => {}).finally(() => { if (pendingSearches.get(key) === entry) pendingSearches.delete(key); });
    return join(entry, opts.signal);
  }

  // As in lib/musicbrainz.js: callers share one search, which is cancelled only when every one of them has gone.
  /** @param {{ task: Promise<any>, controller: AbortController, waiters: number }} entry @param {AbortSignal} [signal] */
  function join(entry, signal) {
    entry.waiters++;
    if (!signal) return entry.task;
    return new Promise((resolve, reject) => {
      const leave = () => { if (--entry.waiters <= 0) entry.controller.abort(); reject(abortError()); };
      if (signal.aborted) return leave();
      signal.addEventListener('abort', leave, { once: true });
      entry.task.then(resolve, reject).finally(() => signal.removeEventListener('abort', leave));
    });
  }

  // Up to five songs from an album found by search(). Ids look like "dz:302127".
  /** @param {string} id @param {{ signal?: AbortSignal }} [opts] */
  async function albumTracks(id, opts = {}) {
    const m = /^dz:(\d{1,15})$/.exec(String(id || ''));
    if (!m) return [];
    const data = await request(`/album/${m[1]}/tracks`, { limit: '25' }, opts.signal);
    const out = [], seen = new Set();
    for (const t of /** @type {DzTrack[]} */ (Array.isArray(data.data) ? data.data : [])) {
      const title = titleOf(t), by = name(t.artist);
      if (!title || !by) continue;
      const k = Engine.songKey(title, by);
      if (seen.has(k)) continue;
      seen.add(k); out.push({ title, artist: by });
      if (out.length >= 5) break;
    }
    return out;
  }

  return { search, albumTracks };
}

module.exports = { createClient };
