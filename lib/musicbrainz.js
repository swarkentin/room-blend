'use strict';
const GenreMap = require('../public/genremap');
const Engine = require('./engine');

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * @typedef {{id?: unknown, name?: unknown, score?: unknown, aliases?: Array<{name?: unknown}>, tags?: Array<{name?: unknown, count?: unknown}>}} MbArtist
 * @typedef {{name?: unknown, artist?: {name?: unknown}, joinphrase?: unknown}} MbCreditPart
 * @typedef {{title?: unknown, score?: unknown, id?: unknown, 'artist-credit'?: Array<MbCreditPart>}} MbRecording
 * @typedef {{title?: unknown, score?: unknown, id?: unknown, 'artist-credit'?: Array<MbCreditPart>}} MbReleaseGroup
 * @typedef {{artists?: MbArtist[], recordings?: MbRecording[], 'release-groups'?: MbReleaseGroup[], genres?: Array<{name?: unknown, count?: unknown}>, releases?: Array<{id?: unknown}> , media?: Array<{tracks?: Array<{title?: unknown, recording?: MbRecording, 'artist-credit'?: Array<MbCreditPart>}>}>}} MbSearchResponse
 */

const abortError = () => Object.assign(new Error('MusicBrainz request was cancelled'), { name: 'AbortError' });

/**
 * MusicBrainz allows about one request a second from us, so every request waits its turn in one of two lanes:
 * - `interactive`: someone is looking at a search box. Always served first. A request whose caller has gone (signal aborted,
 *   e.g. the guest kept typing) is dropped before it spends a slot, and one that has waited longer than `maxWaitMs` fails fast
 *   instead of answering after the person has given up.
 * - `background`: genre and song-year lookups nobody is watching. Served only when no search is waiting, so a host's batch of
 *   song lookups can never make a guest's search slow or fail.
 */
function createClient({
  fetchImpl = globalThis.fetch, intervalMs = 1100, now = Date.now, timeoutMs = 5000,
  maxQueuedRequests = 40, maxQueuedSearches = 24, maxWaitMs = 8000,
} = {}) {
  const cache = new Map();
  const pending = new Map();
  const searchCache = new Map();
  const pendingSearches = new Map();
  let nextRequestAt = 0;
  /** @typedef {{ url: URL, signal?: AbortSignal, queuedAt: number, resolve: (v: any) => void, reject: (e: any) => void }} Job */
  /** @type {{ interactive: Job[], background: Job[] }} */
  const lanes = { interactive: [], background: [] };
  let pumping = false;

  /** @param {URL} url @param {{ priority?: 'interactive' | 'background', signal?: AbortSignal }} [opts] @returns {Promise<MbSearchResponse>} */
  function request(url, opts = {}) {
    const interactive = opts.priority === 'interactive', signal = opts.signal;
    return new Promise((resolve, reject) => {
      if (signal && signal.aborted) return reject(abortError());
      const lane = interactive ? lanes.interactive : lanes.background;
      // Bound outstanding work so bursts cannot build an unbounded backlog.
      if (lane.length >= (interactive ? maxQueuedSearches : maxQueuedRequests)) return reject(new Error('MusicBrainz request queue is full'));
      /** @type {Job} */
      const job = { url, signal, queuedAt: now(), resolve, reject };
      if (signal) signal.addEventListener('abort', () => {
        const i = lane.indexOf(job);
        if (i >= 0) { lane.splice(i, 1); reject(abortError()); }
      }, { once: true });
      lane.push(job);
      pump();
    });
  }

  function nextJob() {
    while (lanes.interactive.length) {
      const job = /** @type {Job} */ (lanes.interactive.shift());
      if (job.signal && job.signal.aborted) { job.reject(abortError()); continue; }
      if (now() - job.queuedAt > maxWaitMs) { job.reject(new Error('MusicBrainz is busy; the search waited too long')); continue; }
      return job;
    }
    return lanes.background.shift();
  }

  async function pump() {
    if (pumping) return;
    pumping = true;
    try {
      while (lanes.interactive.length || lanes.background.length) {
        // Wait for the slot first and choose the job after, so a search that arrives during the wait goes ahead of background work.
        const delay = Math.max(0, nextRequestAt - now());
        if (delay) await wait(delay);
        const job = nextJob();
        if (!job) continue;
        try { job.resolve(await perform(job.url, job.signal)); } catch (e) { job.reject(e); }
      }
    } finally {
      pumping = false;
    }
  }

  /** @param {URL} url @param {AbortSignal} [signal] */
  async function perform(url, signal) {
    for (let attempt = 0; ; attempt++) {
      const delay = Math.max(0, nextRequestAt - now());
      if (delay) await wait(delay);
      nextRequestAt = now() + intervalMs;
      if (typeof fetchImpl !== 'function') throw new Error('Fetch is unavailable for MusicBrainz lookups');
      const timeout = AbortSignal.timeout(timeoutMs);
      const response = await fetchImpl(url, {
        headers: { 'User-Agent': 'RoomBlend/0.1.0 (https://github.com/swarkentin/room-blend)' },
        signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
      });
      if (response.status === 503 && attempt === 0) {
        if (response.body) await response.body.cancel();
        continue;
      }
      if (!response.ok) throw new Error(`MusicBrainz returned HTTP ${response.status}`);
      return await response.json();
    }
  }

  async function lookupArtist(name) {
    const key = Engine.normKey(name);
    if (!key) return [];
    if (cache.has(key)) return cache.get(key);
    if (pending.has(key)) return pending.get(key);

    const task = (async () => {
      // Search only resolves the artist identity. MusicBrainz does not include
      // entity tags/genres in search results; those require an MBID lookup.
      const url = new URL('https://musicbrainz.org/ws/2/artist/');
      url.search = new URLSearchParams({ query: `artist:"${String(name).replace(/["\\\\]/g, ' ')}"`, fmt: 'json', limit: '25' }).toString();
      const data = await request(url);
      // Many artists share a name ("Tool" the rock band and several others), and exact-name matches all score alike, so
      // MusicBrainz's order would pick one at random. Break ties by how many tag votes each has: the artist people mean is
      // almost always the one listeners have tagged most.
      const votes = (a) => (Array.isArray(a.tags) ? a.tags : []).reduce((sum, t) => sum + (Number(t && t.count) > 0 ? Number(t.count) : 0), 0);
      const artist = (data.artists || [])
        .filter((a) => {
          const exact = Engine.normKey(a.name) === key || (Array.isArray(a.aliases) && a.aliases.some((alias) => Engine.normKey(alias.name) === key));
          return exact && Number(a.score) >= 80 && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(a.id || ''));
        })
        .sort((a, b) => Number(b.score) - Number(a.score) || votes(b) - votes(a))[0];
      if (!artist) return [];

      // Request MusicBrainz's curated genre list, not arbitrary folksonomy tags
      // (which can include moods, eras, locations, jokes and unrelated metadata).
      const detailUrl = new URL(`https://musicbrainz.org/ws/2/artist/${artist.id}`);
      detailUrl.search = new URLSearchParams({ inc: 'genres', fmt: 'json' }).toString();
      const detail = await request(detailUrl);
      return mapGenres(detail.genres);
    })();
    pending.set(key, task);
    try {
      const genres = await task;
      cache.set(key, genres);
      if (cache.size > 5000) cache.delete(cache.keys().next().value);
      return genres;
    } finally {
      pending.delete(key);
    }
  }

  function creditName(credit) {
    if (!Array.isArray(credit)) return '';
    return credit.map((part) => String(part.name || (part.artist && part.artist.name) || '') + String(part.joinphrase || '')).join('').trim();
  }

  /** @param {string} entity @param {string} query @param {string} [artist] @param {{ priority?: 'interactive' | 'background', signal?: AbortSignal }} [opts] */
  async function searchEntity(entity, query, artist, opts) {
    const url = new URL(`https://musicbrainz.org/ws/2/${entity}/`);
    const escaped = (value) => String(value).replace(/["\\]/g, ' ');
    const fieldQuery = entity === 'recording'
      ? (artist ? `recording:"${escaped(query)}" AND artist:"${escaped(artist)}"` : `(recording:"${escaped(query)}" OR artist:"${escaped(query)}")`)
      : `${entity === 'artist' ? 'artist' : 'releasegroup'}:"${escaped(query)}"`;
    url.search = new URLSearchParams({ query: fieldQuery, fmt: 'json', limit: '8' }).toString();
    return request(url, opts);
  }

  // Wait for a shared task, or give up when this caller's signal aborts. The task itself is cancelled only when every caller
  // waiting on it has gone, so two guests typing the same name share one search and one leaving does not fail the other.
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

    const controller = new AbortController();
    const ropts = { priority: /** @type {'interactive'} */ ('interactive'), signal: controller.signal };
    const task = (async () => {
      if (a) {
        const recordingData = await searchEntity('recording', q, a, ropts);
        const minScore = (result) => Number(result.score) >= 65;
        const songs = (recordingData.recordings || [])
          .filter((recording) => typeof recording.title === 'string' && minScore(recording))
          .map((recording) => ({ title: recording.title, artist: creditName(recording['artist-credit']), source: 'musicbrainz' }))
          .filter((song) => song.artist);
        return { artists: [], songs, albums: [] };
      }
      const [artistData, recordingData, albumData] = await Promise.all([
        searchEntity('artist', q, '', ropts),
        searchEntity('recording', q, '', ropts),
        searchEntity('release-group', q, '', ropts),
      ]);
      const minScore = (result) => Number(result.score) >= 65;
      const artists = (artistData.artists || [])
        .filter((artist) => typeof artist.name === 'string' && minScore(artist))
        .map((artist) => ({ name: artist.name, songs: 0, source: 'musicbrainz' }));
      const songs = (recordingData.recordings || [])
        .filter((recording) => typeof recording.title === 'string' && minScore(recording))
        .map((recording) => ({ title: recording.title, artist: creditName(recording['artist-credit']), source: 'musicbrainz' }))
        .filter((song) => song.artist);
      const albums = (albumData['release-groups'] || [])
        .filter((album) => typeof album.title === 'string' && typeof album.id === 'string' && minScore(album))
        .map((album) => ({ id: album.id, title: album.title, artist: creditName(album['artist-credit']) }))
        .filter((album) => album.artist);
      return { artists, songs, albums };
    })();
    const entry = { task, controller, waiters: 0 };
    pendingSearches.set(key, entry);
    task.then((result) => {
      searchCache.set(key, result);
      if (searchCache.size > 1000) searchCache.delete(searchCache.keys().next().value);
    }, () => {}).finally(() => { if (pendingSearches.get(key) === entry) pendingSearches.delete(key); });
    return join(entry, opts.signal);
  }

  /** @param {string} id @param {{ signal?: AbortSignal }} [opts] */
  async function albumTracks(id, opts = {}) {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(id || ''))) return [];
    const ropts = { priority: /** @type {'interactive'} */ ('interactive'), signal: opts.signal };
    const groupUrl = new URL(`https://musicbrainz.org/ws/2/release-group/${id}`);
    groupUrl.search = new URLSearchParams({ inc: 'releases', fmt: 'json' }).toString();
    const group = await request(groupUrl, ropts);
    const release = (group.releases || []).find((item) => typeof item.id === 'string');
    if (!release) return [];

    const releaseUrl = new URL(`https://musicbrainz.org/ws/2/release/${release.id}`);
    releaseUrl.search = new URLSearchParams({ inc: 'recordings+artist-credits', fmt: 'json' }).toString();
    const data = await request(releaseUrl, ropts);
    const fallbackArtist = creditName(data['artist-credit']);
    const out = [], seen = new Set();
    for (const medium of data.media || []) for (const track of medium.tracks || []) {
      const title = typeof track.title === 'string' ? track.title : track.recording && track.recording.title;
      const artist = creditName((track.recording && track.recording['artist-credit']) || track['artist-credit']) || fallbackArtist;
      if (typeof title !== 'string' || !artist) continue;
      const key = Engine.songKey(title, artist);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ title, artist });
      if (out.length >= 5) return out;
    }
    return out;
  }

  // Curated MusicBrainz genre votes -> our genres, most-voted first: [{ genre, count }].
  function mapGenres(list) {
    const votes = new Map();
    for (const genre of Array.isArray(list) ? list : []) {
      const count = Number(genre.count);
      if (!(count > 0) || typeof genre.name !== 'string') continue;
      for (const canonical of GenreMap.classifyAll(genre.name, 3)) {
        if (Engine.HOLIDAYS.includes(canonical)) continue;
        votes.set(canonical, (votes.get(canonical) || 0) + count);
      }
    }
    return [...votes].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([genre, count]) => ({ genre, count }));
  }

  // What MusicBrainz knows about one song. The recording search gives its first release year (one request); with `detail` a
  // second request reads the recording's own curated genres, so a song can differ from its artist. Only recordings whose title
  // and credited artist both match count, and the earliest of those wins (later ones are live takes and reissues).
  // Returns { year, mbid, genres, detail }; year null and genres [] when unsure: better untagged than wrong.
  const songCache = new Map();
  async function lookupSong(title, artist, opts = {}) {
    const tk = Engine.songKey(title, artist);
    if (!tk) return { year: null, mbid: null, genres: [], detail: false };
    const hit = songCache.get(tk);
    if (hit && (hit.detail || !opts.detail)) return hit;
    let base = hit;
    if (!base) {
      const data = await searchEntity('recording', String(title).trim(), String(artist).trim());
      const wantTitle = Engine.normKey(title), wantArtists = Engine.artistKeys(artist);
      let best = null, mbid = null;
      for (const r of data.recordings || []) {
        if (Number(r.score) < 80 || Engine.normKey(r.title || '') !== wantTitle) continue;
        const credited = Engine.artistKeys(creditName(r['artist-credit']));
        if (![...wantArtists].some((a) => credited.has(a))) continue;
        const y = Number(String(r['first-release-date'] || '').slice(0, 4));
        if (y >= 1900 && y <= new Date().getFullYear() + 1 && (best === null || y < best)) { best = y; mbid = /^[0-9a-f-]{36}$/i.test(String(r.id || '')) ? r.id : null; }
      }
      base = { year: best, mbid, genres: [], detail: false };
    }
    let out = base;
    if (opts.detail && base.mbid) {
      const url = new URL(`https://musicbrainz.org/ws/2/recording/${base.mbid}`);
      url.search = new URLSearchParams({ inc: 'genres', fmt: 'json' }).toString();
      const detail = await request(url);
      out = { ...base, genres: mapGenres(detail.genres), detail: true };
    } else if (opts.detail) out = { ...base, detail: true };
    songCache.set(tk, out);
    if (songCache.size > 5000) songCache.delete(songCache.keys().next().value);
    return out;
  }
  const lookupSongYear = async (title, artist) => (await lookupSong(title, artist)).year;

  return { lookupArtist, search, albumTracks, lookupSong, lookupSongYear };
}

module.exports = { createClient };
