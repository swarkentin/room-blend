// YouTube source: plays each queued song in YouTube's official embedded player, in the host's browser.
// No Premium account is needed. A free Google API key is optional: it is used only to look songs up (YouTube Data API search)
// and stays in this browser; the Room Blend server never sees it.
// Without a key the player still plays any video by its id, so the room plays only songs whose video is already known: those
// other rooms have confirmed in the shared catalogue (GET /api/catalog/known), and songs from a YouTube playlist the host pastes
// (importPlaylist: the player lists the playlist's videos, and the server names them through YouTube's oEmbed, with no key).
//
// Songs come from YouTube playlists, one per genre in the room (see poolQuery). Search requests have a separate
// daily limit (typically 100 calls per project); playlist-item and video-detail requests use the much larger quota.
// Search results, discovered pools and playback feedback are cached in this browser (IndexedDB). When the server has a database
// (CONFIG.catalog), two things are also shared between hosts: which video answers a song lookup and how well a video plays, both built from
// plays that several different rooms agree on (lib/ytcatalog.js). The API key never leaves this browser.
// YouTube requires the player to stay visible, so it sits in a corner of the page. Free YouTube may play ads between songs.
(function () {
  'use strict';
  var P = window.Providers, C = window.CONFIG || {}, el = P.el, state = P.state;
  var KEY = 'rb-yt-key', CACHE_MAX = 12000, QUOTA_DAY = 'rb-yt-quota-day', API_NEXT = 'rb-yt-api-next';
  var DB_NAME = 'room-blend-youtube', DB_VERSION = 2, DB_STORE = 'entries';
  var cacheDbPromise = null, cacheMemory = Object.create(null), cacheWarning = '';
  var SEARCH_DAILY_LIMIT = 100, DISCOVERY_DAILY_LIMIT = 65, SEARCH_BUDGET_KEY = 'rb-yt-search-budget';
  var on = false, paused = true, busy = false, note = '', reason = '', knownOnlySent = null, player = null, dock = null, cur = null, curStarted = false, waiter = null, rctx = null, catalogueRequestId = 0;
  var apiQueue = Promise.resolve(), apiRetryMs = 1000, playbackAttempt = 0;
  var quotaPausedDay = '', API_INTERVAL_MS = Number.isFinite(Number(C.ytApiIntervalMs)) && Number(C.ytApiIntervalMs) >= 0 ? Number(C.ytApiIntervalMs) : 2000, MAX_RETRY_WAIT_MS = 5000, MIN_GENRE_TRACKS = 12;

  function lsGet(k) { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* ignore */ } }
  function lsDel(k) { try { localStorage.removeItem(k); } catch (e) { /* ignore */ } }
  function apiKey() { return lsGet(KEY).trim(); }
  function keyLooksRight(k) { return /^[A-Za-z0-9_-]{30,60}$/.test(k); }
  function artworkFor(id) { return /^[A-Za-z0-9_-]{11}$/.test(String(id || '')) ? 'https://i.ytimg.com/vi/' + id + '/hqdefault.jpg' : ''; }

  function storedObject(key) {
    try { return JSON.parse(lsGet(key) || '{}') || {}; } catch (e) { return {}; }
  }
  function openCacheDb() {
    if (!window.indexedDB) {
      cacheWarning = 'Persistent browser storage is unavailable; discoveries will only be cached until this tab closes.';
      return Promise.resolve(null);
    }
    if (!cacheDbPromise) cacheDbPromise = new Promise(function (resolve, reject) {
      var request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = function () {
        var db = request.result;
        var store = db.objectStoreNames.contains(DB_STORE) ? request.transaction.objectStore(DB_STORE) : db.createObjectStore(DB_STORE, { keyPath: 'id' });
        if (!store.indexNames.contains('kindUsedAt')) store.createIndex('kindUsedAt', ['kind', 'usedAt'], { unique: false });
      };
      request.onsuccess = function () { resolve(request.result); };
      request.onerror = function () { reject(request.error || new Error('Could not open the browser cache')); };
      request.onblocked = function () { reject(new Error('The browser cache is blocked by another tab')); };
    }).catch(function () {
      cacheWarning = 'Persistent browser storage is unavailable; discoveries will only be cached until this tab closes.';
      if (rctx) rctx.status(cacheWarning);
      return null;
    });
    return cacheDbPromise;
  }

  async function cacheGet(id) {
    var local = cacheMemory[id];
    if (local && local.expiresAt > Date.now()) { local.usedAt = Date.now(); return local.value; }
    if (local) delete cacheMemory[id];
    var db = await openCacheDb();
    if (!db) return undefined;
    return new Promise(function (resolve) {
      var tx = db.transaction(DB_STORE, 'readwrite'), store = tx.objectStore(DB_STORE), request = store.get(id);
      request.onsuccess = function () {
        var record = request.result;
        if (!record) return resolve(undefined);
        if (record.expiresAt <= Date.now()) { store.delete(id); return resolve(undefined); }
        record.usedAt = Date.now(); store.put(record); resolve(record.value);
      };
      request.onerror = function () { resolve(undefined); };
    });
  }
  async function cachePut(id, value, kind, ttlDays) {
    var now = Date.now(), record = { id: id, kind: kind, value: value, at: now, usedAt: now, expiresAt: now + ttlDays * 86400000 };
    var db = await openCacheDb();
    if (!db) { cacheMemory[id] = record; return false; }
    try {
      await new Promise(function (resolve, reject) {
        var tx = db.transaction(DB_STORE, 'readwrite'), store = tx.objectStore(DB_STORE), index = store.index('kindUsedAt');
        var limit = kind === 'pool' ? 1200 : CACHE_MAX;
        store.put(record);
        var range = IDBKeyRange.bound([kind, 0], [kind, Number.MAX_SAFE_INTEGER]);
        var count = index.count(range);
        count.onsuccess = function () {
          var excess = count.result - limit;
          if (excess <= 0) return;
          var cursor = index.openCursor(range);
          cursor.onsuccess = function () {
            var item = cursor.result;
            if (!item || excess <= 0) return;
            store.delete(item.primaryKey); excess--; item.continue();
          };
        };
        tx.oncomplete = resolve; tx.onerror = function () { reject(tx.error); }; tx.onabort = function () { reject(tx.error); };
      });
      return true;
    } catch (error) {
      cacheMemory[id] = record;
      cacheWarning = 'The browser could not persist some cache entries; playback can continue, but they may need to be discovered again.';
      if (rctx) rctx.status(cacheWarning);
      return false;
    }
  }

  // ---------- shared catalogue (server side, optional) ----------
  // Two things are shared between hosts, and only these: which video answers a song lookup, and how well a video plays. Both are built
  // from successful and failed plays reported by hosts, one vote per room, and the server trusts a lookup only once several different
  // rooms have played the same video for the same song (see lib/ytcatalog.js). Playlists and everything else stay in this browser.
  // Every call is best effort: if the server has no catalogue, is asleep or errors, the local cache alone carries on, and after a
  // failure we leave the server alone for 30 seconds. Nothing here may ever block or break playback.
  var QUALITY_FRESH_MS = 5 * 60000;
  var shared = (function () {
    var down = 0, mem = Object.create(null);
    function on() { return !!C.catalog && !!window.RoomBlendHost && Date.now() >= down; }
    function call(method, path, body) {
      if (!on()) return Promise.resolve(null);
      var h = window.RoomBlendHost;
      return fetch('/api/catalog/' + path, {
        method: method, headers: { 'Content-Type': 'application/json', 'x-room-code': h.code, 'x-host-key': h.headers['x-host-key'] },
        body: body ? JSON.stringify(body) : undefined,
      }).then(function (r) {
        if (r.status >= 500) { down = Date.now() + 30000; return null; }
        return r.ok ? r.json() : null;
      }).catch(function () { down = Date.now() + 30000; return null; });
    }
    return {
      enabled: on,
      // Videos other rooms have confirmed for this song lookup, best first, or undefined when the community has no confirmed answer yet.
      getSearch: async function (k) { var j = await call('POST', 'get', { searches: [k] }); return j && j.searches && j.searches[k] && j.searches[k].length ? j.searches[k] : undefined; },
      // One play outcome. `key` is the song lookup it answers, so a successful play confirms that lookup.
      feedback: function (id, ok, key) { delete mem[id]; return call('POST', 'feedback', { id: id, ok: ok, key: key }); },
      // Community tally for a video (rooms where it played, rooms where it failed), or undefined when unknown.
      quality: function (id) { var q = mem[id]; return q && !q.none && Date.now() - q.at < QUALITY_FRESH_MS ? q : undefined; },
      prefetchQuality: async function (ids) {
        var now = Date.now(), need = ids.filter(function (id) { return id && !(mem[id] && now - mem[id].at < QUALITY_FRESH_MS); }).slice(0, 300);
        if (!need.length || !on()) return;
        var j = await call('POST', 'get', { quality: need });
        if (!j) return;
        need.forEach(function (id) { var q = j.quality && j.quality[id]; mem[id] = q ? { successes: q.successes, failures: q.failures, at: now } : { none: true, at: now }; });
      },
      stats: function () { return call('GET', 'stats'); },
    };
  })();

  function retryAfterMs(response) {
    var value = response.headers && response.headers.get('Retry-After');
    if (!value) return 0;
    var seconds = Number(value);
    if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
    var date = Date.parse(value);
    return Number.isFinite(date) ? Math.max(0, date - Date.now()) : 0;
  }

  function wait(ms) { return new Promise(function (resolve) { setTimeout(resolve, ms); }); }

  function pacificDay() {
    var parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
    var date = {};
    parts.forEach(function (part) { date[part.type] = part.value; });
    return date.year + '-' + date.month + '-' + date.day;
  }
  function quotaPaused() {
    var today = pacificDay(), stored = lsGet(QUOTA_DAY);
    if (quotaPausedDay === today || stored === today) { quotaPausedDay = today; return true; }
    if (stored) lsDel(QUOTA_DAY);
    quotaPausedDay = '';
    return false;
  }
  function clearQuotaFuse() { quotaPausedDay = ''; lsDel(QUOTA_DAY); }
  // Search.list's 100-request daily limit is shared by API keys in the same Google Cloud project.
  // Use one browser-wide counter so switching keys cannot accidentally reset the local guard.
  // The whole allowance is usable: hold back 35 calls for playback lookups. If Google refuses first (another browser or
  // app spent some of the project's searches), its quotaExceeded answer pauses searches for the day (pauseForQuota).
  function searchBudget() {
    var value = storedObject(SEARCH_BUDGET_KEY), today = pacificDay();
    if (value.day !== today) value = { day: today, count: 0, discovery: 0 };
    return { key: SEARCH_BUDGET_KEY, value: value };
  }
  function reserveSearch(purpose) {
    var budget = searchBudget(), value = budget.value;
    if (value.count >= SEARCH_DAILY_LIMIT || (purpose === 'discovery' && value.discovery >= DISCOVERY_DAILY_LIMIT)) {
      var e = new Error(purpose === 'discovery'
        ? 'YouTube discovery has used its daily search allowance. Playback lookups are being preserved; cached songs remain available.'
        : 'The host browser has reached its conservative daily YouTube search limit. Cached songs remain available until the quota resets at midnight Pacific time.');
      e.budgetLimited = true; e.quotaExceeded = true;
      if (purpose !== 'discovery') syncKnownOnly();
      throw e;
    }
    value.count++;
    if (purpose === 'discovery') value.discovery++;
    lsSet(budget.key, JSON.stringify(value));
  }
  function searchBudgetStatus() {
    var v = searchBudget().value;
    return Math.max(0, SEARCH_DAILY_LIMIT - v.count) + ' of ' + SEARCH_DAILY_LIMIT + ' YouTube searches left today (' + Math.max(0, DISCOVERY_DAILY_LIMIT - v.discovery) + ' reserved discovery searches available).';
  }
  function quotaError() {
    var e = new Error('YouTube searches are paused until midnight Pacific time after the daily quota or repeated rate limits; cached songs can still play.');
    e.quotaExceeded = true;
    return e;
  }
  function pauseForQuota() {
    quotaPausedDay = pacificDay();
    lsSet(QUOTA_DAY, quotaPausedDay);
    lsDel(API_NEXT);
    note = quotaError().message;
    if (rctx) rctx.status(note);
    syncKnownOnly();
  }
  // No song lookups are possible: no key, YouTube paused us for the day, or this browser's playback searches are spent.
  // Then the room must choose only songs whose video is already known, or every other pick fails at once and the host
  // sees a burst of skips (each one costs no time, so the room races through its queue).
  function searchOff() { return !apiKey() || quotaPaused() || searchBudget().value.count >= SEARCH_DAILY_LIMIT; }
  // Tell the room when that changes (checked on start, when the quota trips, and before each song, which catches midnight Pacific).
  function syncKnownOnly() {
    var want = on && searchOff();
    if (want === knownOnlySent) return Promise.resolve();
    knownOnlySent = want;
    return setKnownOnly(want, apiKey() ? 'quota' : '');
  }
  function requestCancelled() {
    var e = new Error('YouTube request cancelled.');
    e.cancelled = true;
    return e;
  }
  async function requestApi(url, isCurrent, searchPurpose) {
    async function run() {
      while (true) {
        if (isCurrent && !isCurrent()) throw requestCancelled();
        if (quotaPaused()) throw quotaError();
        var delay = Number(lsGet(API_NEXT)) - Date.now();
        if (delay > 0) { await wait(Math.min(delay, 1000)); continue; }
        lsSet(API_NEXT, String(Date.now() + API_INTERVAL_MS));
        if (quotaPaused()) throw quotaError();
        if (searchPurpose) reserveSearch(searchPurpose);
        var r;
        try { r = await fetch(url); }
        catch (e) { throw new Error('Could not reach YouTube. Check the internet connection.'); }
        var j = null; try { j = await r.json(); } catch (e) { /* not json */ }
        if (isCurrent && !isCurrent()) throw requestCancelled();
        var reason = j && j.error && j.error.errors && j.error.errors[0] && j.error.errors[0].reason || '';
        if (reason === 'quotaExceeded' || reason === 'dailyLimitExceeded') pauseForQuota();
        if (r.status === 429 || reason === 'rateLimitExceeded' || reason === 'userRateLimitExceeded') {
          var retryMs = Math.min(300000, Math.max(retryAfterMs(r), apiRetryMs));
          lsSet(API_NEXT, String(Math.max(Number(lsGet(API_NEXT)) || 0, Date.now() + retryMs)));
        }
        return { response: r, json: j, reason: reason };
      }
    }
    if (navigator.locks && navigator.locks.request) return navigator.locks.request('room-blend-youtube-api', { mode: 'exclusive' }, run);
    return run();
  }

  window.addEventListener('storage', function (event) {
    if (event.key === KEY && event.newValue !== event.oldValue) { quotaPausedDay = ''; note = ''; }
    if (event.key === QUOTA_DAY && quotaPaused()) {
      note = quotaError().message;
      if (rctx) rctx.status(note);
    }
  });

  // Serialize API requests so a rate limit pauses all callers instead of causing a retry storm.
  function noKeyError() {
    return Object.assign(new Error('YouTube search needs a free Google key, so this song was skipped. Without one, the room plays songs with a known video.'), { skipTrack: true, noKey: true });
  }
  function yapi(path, params, isCurrent, searchPurpose) {
    if (!apiKey()) return Promise.reject(noKeyError());
    var qs = Object.keys(params).map(function (k) { return k + '=' + encodeURIComponent(params[k]); }).join('&');
    var rateLimitAttempts = 0, maxRateLimitRetries = 1;
    var request = apiQueue.then(async function () {
      while (true) {
        if (isCurrent && !isCurrent()) throw requestCancelled();
        if (quotaPaused()) throw quotaError();
        var result = await requestApi(C.ytApiBase + path + '?' + qs + '&key=' + encodeURIComponent(apiKey()), isCurrent, path === '/search' ? (searchPurpose || 'playback') : '');
        var r = result.response, j = result.json, reason = result.reason;
        if (r.ok) { apiRetryMs = 1000; return j || {}; }
        if (reason === 'quotaExceeded' || reason === 'dailyLimitExceeded') throw quotaError();
        if (r.status === 429 || reason === 'rateLimitExceeded' || reason === 'userRateLimitExceeded') {
          var delay = Math.max(retryAfterMs(r), apiRetryMs);
          if (rateLimitAttempts >= maxRateLimitRetries || delay > MAX_RETRY_WAIT_MS) {
            if (r.status === 429 || (r.status === 403 && reason === 'rateLimitExceeded')) { pauseForQuota(); throw quotaError(); }
            var limited = new Error('YouTube is still rate limiting requests. Skipping this song so playback can continue.');
            limited.skipTrack = true;
            note = limited.message;
            if (rctx) rctx.status(note);
            throw limited;
          }
          rateLimitAttempts++;
          apiRetryMs = Math.min(MAX_RETRY_WAIT_MS, apiRetryMs * 2);
          note = 'YouTube is rate limiting requests. Retrying in ' + Math.ceil(delay / 1000) + ' seconds; playback will resume automatically.';
          if (rctx) rctx.status(note);
          var remaining = delay;
          while (remaining > 0) {
            var slice = Math.min(1000, remaining);
            await wait(slice); remaining -= slice;
            if (isCurrent && !isCurrent()) throw requestCancelled();
          }
          continue;
        }
        if (r.status === 400 || reason === 'keyInvalid' || reason === 'API_KEY_INVALID') throw new Error('YouTube did not accept the API key. Check that the YouTube Data API v3 is enabled for it.');
        if (r.status === 403) throw new Error('YouTube refused the key. It may be restricted to websites, or the YouTube Data API v3 is not enabled for it.');
        throw new Error('YouTube search failed (' + r.status + ').');
      }
    });
    apiQueue = request.then(function () {}, function () {});
    return request;
  }

  // Finds embeddable videos for a song by title and artist (used for songs from the built-in list).
  // Returns a list of video ids, best first (empty when YouTube has nothing).
  // One search costs the same however many results it returns, so we ask for several and keep them as fallbacks.
  // Playback feedback is local to this host. A single failure demotes a candidate;
  // repeated failures matter more than a handful of successful starts.
  async function qualityAdjustment(id) {
    var stats = shared.quality(id) || await cacheGet('quality:' + id); // the community record, else this browser's own
    if (!stats) return 0;
    return Math.min(5, stats.successes || 0) * 0.04 - (stats.failures || 0) * 1.25;
  }
  async function qualityOrder(items, getId) {
    await shared.prefetchQuality(items.map(function (item) { return getId ? getId(item) : item.id; }));
    var scored = await Promise.all(items.map(async function (item, index) {
      var id = getId ? getId(item) : item.id;
      return { item: item, index: index, score: ((item && item.quality) || 0) + await qualityAdjustment(id) };
    }));
    scored.sort(function (a, b) { return b.score - a.score || a.index - b.index; });
    return scored.map(function (x) { return x.item; });
  }
  async function recordPlayback(id, success, track) {
    if (!id) return;
    shared.feedback(id, success, track ? (track.title + '|' + track.artist).toLowerCase() : undefined); // fire and forget: one vote for this room
    var key = 'quality:' + id, stats = await cacheGet(key) || { successes: 0, failures: 0 };
    if (success) { stats.successes = (stats.successes || 0) + 1; stats.lastSuccessAt = Date.now(); }
    else { stats.failures = (stats.failures || 0) + 1; stats.lastFailureAt = Date.now(); }
    await cachePut(key, stats, 'quality', 90);
    if (rctx && rctx.rerender) rctx.rerender();
  }

  async function cachedPoolCandidates(track) {
    var db = await openCacheDb();
    var rows = !db ? [] : await new Promise(function (resolve) {
      var tx = db.transaction(DB_STORE, 'readonly'), req = tx.objectStore(DB_STORE).index('kindUsedAt')
        .getAll(IDBKeyRange.bound(['pool', 0], ['pool', Number.MAX_SAFE_INTEGER]));
      req.onsuccess = function () { resolve(req.result || []); };
      req.onerror = function () { resolve([]); };
    });
    var candidates = [], seen = Object.create(null);

    rows.forEach(function (row) {
      (Array.isArray(row.value) ? row.value : []).forEach(function (song) {
        if (!song || !song.id || seen[song.id]) return;
        seen[song.id] = true;
        candidates.push(song);
      });
    });
    var M = window.Match;
    return M.rank(track, candidates, function (song) { return { title: song.title, channel: song.artist }; }, M.scoreVideo)
      .filter(function (item) { return M.acceptable(item.s); })
      .slice(0, 8).map(function (item) { return item.item.id; });
  }

  // Search results carry no length, so one videos.list call (1 quota unit, not the scarce search quota) drops anything
  // too long for a jukebox: 22-minute extended cuts, full albums, hour-long loops. If it fails, the player checks again.
  async function songLengthOnly(ids, isCurrent) {
    if (!ids.length) return ids;
    try {
      var v = await yapi('/videos', { part: 'contentDetails', id: ids.join(',') }, isCurrent), len = {};
      (v.items || []).forEach(function (it) { len[it.id] = seconds((it.contentDetails || {}).duration); });
      return ids.filter(function (id) { return !window.Match.tooLong(len[id]); });
    } catch (e) { if (e && e.cancelled) throw e; return ids; }
  }
  async function search(track, isCurrent) {
    var ck = (track.title + '|' + track.artist).toLowerCase(), hit = await cacheGet('search:' + ck);
    if (hit !== undefined) {
      var cachedIds = Array.isArray(hit) ? hit : (hit ? [hit] : []);
      return qualityOrder(cachedIds, function (id) { return id; });
    }
    // A title/artist already present in any cached genre or artist playlist is playable by ID.
    // This path deliberately runs before Search.list, so it also works after the daily search quota is gone.
    var sharedHit = await shared.getSearch(ck);
    if (sharedHit !== undefined) {
      await cachePut('search:' + ck, sharedHit, 'search', sharedHit.length ? 30 : 0.25);
      return qualityOrder(sharedHit, function (id) { return id; });
    }
    var pooledIds = await cachedPoolCandidates(track);
    if (pooledIds.length) {
      var pooledRanked = await qualityOrder(pooledIds, function (id) { return id; });
      await cachePut('search:' + ck, pooledRanked, 'search', 30);
      return pooledRanked;
    }
    var M = window.Match, q = M.cleanTitle(track.title) + ' ' + M.cleanArtist(track.artist);
    var j = await yapi('/search', { part: 'snippet', type: 'video', videoEmbeddable: 'true', videoSyndicated: 'true', maxResults: 8, q: q }, isCurrent);
    var items = (j.items || []).filter(function (it) { return it && it.id && it.id.videoId; });
    // Do not queue a plausible-looking but wrong song. Keep only candidates whose title and artist both match,
    // and reject live, remix, cover, lyric and other unwanted versions unless the guest asked for that version.
    var matches = M.rank(track, items, function (it) { return { title: (it.snippet || {}).title, channel: (it.snippet || {}).channelTitle }; }, M.scoreVideo)
      .filter(function (x) { return M.acceptable(x.s); })
      .map(function (x) { return x.item.id.videoId; });
    matches = await songLengthOnly(matches, isCurrent);
    var ranked = await qualityOrder(matches, function (id) { return id; });
    await cachePut('search:' + ck, ranked, 'search', ranked.length ? 30 : 0.25);
    return ranked;
  }

  // Learn from every successful play. Prefer source tags, then local title/artist clues,
  // then MusicBrainz's curated artist genres. Artist results are cached locally so repeat
  // plays never make another metadata request (and this never spends YouTube quota).
  async function artistGenres(artist) {
    var name = String(artist || '').trim();
    if (!name) return [];
    var key = 'artist-genres:v3:' + name.toLowerCase(), cached = await cacheGet(key);
    if (cached !== undefined) return Array.isArray(cached) ? cached : [];
    try {
      var response = await fetch('/api/musicbrainz/artist-genres?artist=' + encodeURIComponent(name));
      if (!response.ok) return [];
      var data = await response.json(), genres = Array.isArray(data.genres) ? data.genres.map(function (x) { return typeof x === 'string' ? x : x.genre; }).filter(function (g) { return window.CONFIG.genres.indexOf(g) >= 0; }) : [];
      await cachePut(key, genres, 'artist-genres', 90);
      return genres;
    } catch (e) { return []; }
  }
  // What MusicBrainz knows about songs (asked through the server, which keeps every answer): the release decade, and with `detail`
  // the song's own genres. Only verified facts come back; a song nobody could date or tag stays untagged, to be tagged later,
  // never guessed. Remembered here too, so a repeat costs nothing. Returns one { eras, genres } per song, in order.
  var metaBusy = null;
  async function songMeta(songs, detail) {
    var ERAS = window.CONFIG.eras || [], found = {}, ask = [];
    function eraOf(y) { y = Number(y); if (!(y >= 1950)) return ''; if (y >= 2020) return '2020s'; if (y >= 2010) return '2010s'; if (y >= 2000) return '00s'; return String(Math.floor(y / 10) % 10) + '0s'; }
    function k(s) { return 'song-meta:v1:' + String(s.title).toLowerCase() + '|' + String(s.artist).toLowerCase(); }
    function pack(year, genres, det) { return [year ? 'y' + year : ''].concat(genres.map(function (g) { return 'g' + g; }), det ? ['D'] : []); }
    function unpack(v) { var y = (v[0] || '').slice(1); return { year: y ? Number(y) : null, genres: v.filter(function (x) { return x.charAt(0) === 'g'; }).map(function (x) { return x.slice(1); }), detail: v.indexOf('D') >= 0 }; }
    for (var i = 0; i < songs.length; i++) {
      var c = await cacheGet(k(songs[i]));
      if (c !== undefined && (!detail || unpack(c).detail || !unpack(c).year)) found[k(songs[i])] = unpack(c);
      else ask.push(songs[i]);
    }
    ask = ask.slice(0, 12);
    if (ask.length) {
      try {
        var r = await fetch('/api/songs/meta', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ songs: ask.map(function (s) { return { title: s.title, artist: s.artist, detail: !!detail }; }) }) });
        if (r.ok) {
          var data = await r.json();
          for (var j = 0; j < (data.songs || []).length; j++) {
            var d = data.songs[j], gs = Array.isArray(d.genres) ? d.genres : [];
            await cachePut(k(d), pack(d.year, gs, !!detail), 'artist-genres', d.year || gs.length ? 365 : 14);
            found[k(d)] = { year: d.year, genres: gs, detail: !!detail };
          }
        }
      } catch (e) { /* offline or busy: tag later */ }
    }
    return songs.map(function (s) {
      var m = found[k(s)], e = m && m.year ? eraOf(m.year) : '';
      return { eras: e && (!ERAS.length || ERAS.indexOf(e) >= 0) ? [e] : [], genres: m ? m.genres : [] };
    });
  }
  // Date and (for songs that play) tag songs in the background; one batch at a time so MusicBrainz is never hammered.
  // Resolves to [{ title, artist, eras, genres }] for the songs that learned something.
  async function enrich(tracks, detail) {
    while (metaBusy) await metaBusy.catch(function () {});
    var todo = (tracks || []).filter(function (t) { return t && t.title && t.artist; }).slice(0, 12), out = [];
    var run = (async function () {
      var metas = await songMeta(todo, detail);
      todo.forEach(function (t, i) { if (metas[i].eras.length || metas[i].genres.length) out.push({ title: t.title, artist: t.artist, eras: metas[i].eras, genres: metas[i].genres }); });
    })();
    metaBusy = run; try { await run; } finally { if (metaBusy === run) metaBusy = null; }
    return out;
  }
  // A song that plays is worth reading in full: its own genres as well as its year. The host page listens and tells the room.
  function playedMeta(track) {
    enrich([track], true).then(function (list) { if (list.length) window.dispatchEvent(new CustomEvent('rb-song-meta', { detail: list })); }).catch(function () {});
  }
  async function rememberPlayed(track, id) {
    if (!id) return;
    var GM = window.GenreMap, allowed = window.CONFIG.genres;
    var clean = function (list) { return list.filter(function (g, i) { return allowed.indexOf(g) >= 0 && list.indexOf(g) === i; }).slice(0, 3); };
    var same = function (x, song) { return x.id === song.id || (String(x.title || '').toLowerCase() === String(song.title || '').toLowerCase() && String(x.artist || '').toLowerCase() === String(song.artist || '').toLowerCase()); };
    async function file(genres) {
      var song = { title: track.title, artist: track.artist, id: id, genres: genres, quality: 1 };
      for (var i = 0; i < genres.length; i++) {
        var have = await poolGet(genres[i]) || [];
        if (!have.some(function (x) { return same(x, song); })) await poolPut(genres[i], [song].concat(have).slice(0, 600));
      }
    }
    // The artist's own genres win over the room's tag: a song a guest picked by artist carries that guest's genre, not the artist's.
    // Playback never waits for a lookup: with the artist not yet known, the song is filed by its own clues at once, and moved to the
    // artist's genres if the background lookup disagrees.
    var name = String(track.artist || '').trim(), hit = name ? await cacheGet('artist-genres:v3:' + name.toLowerCase()) : [];
    var own = clean(Array.isArray(hit) ? hit : []);
    var genres = own.length ? own : clean((track.genres || []).slice());
    if (!genres.length && GM) genres = clean(GM.classifyAll([track.title, track.artist].filter(Boolean).join(' '), 3));
    if (!genres.length && hit === undefined) genres = clean(await artistGenres(name));
    if (genres.length) await file(genres);
    if (hit === undefined && !own.length && name) {
      artistGenres(name).then(async function (found) {
        found = clean(found);
        if (!found.length || found.every(function (g) { return genres.indexOf(g) >= 0; }) && genres.every(function (g) { return found.indexOf(g) >= 0; })) return;
        var song = { id: id, title: track.title, artist: track.artist };
        for (var i = 0; i < genres.length; i++) {
          if (found.indexOf(genres[i]) >= 0) continue;
          var have = await poolGet(genres[i]);
          if (have) await poolPut(genres[i], have.filter(function (x) { return !same(x, song); }));
        }
        await file(found);
      }).catch(function () {});
    }
  }

  // ---------- songs by genre (playlist reads and video details use 1 quota unit per request; search has its own daily call cap) ----------
  async function poolGet(k) {
    var hit = await cacheGet('pool:' + k);
    return hit === undefined ? undefined : qualityOrder(hit);
  }
  async function poolPut(k, tracks) {
    var saved = await cachePut('pool:' + k, tracks, 'pool', tracks.length ? 30 : 0.5);
    // Re-render after the committed write. Each render invalidates older asynchronous
    // catalogue reads, so an initial read cannot overwrite this up-to-date summary.
    if (rctx && rctx.rerender) rctx.rerender();
    return saved;
  }
  // One-time migration: songs filed under a genre their artist does not play (an artist a classical fan picked, tagged "classical")
  // move to the artist's own genres. Uses artist genres already known (this browser's cache, then the server's shared artist cache);
  // songs whose artist is unknown stay where they are. Bounded per run, and retried on later loads until every artist is resolved.
  var retagPromise = null, RETAG_KEY = 'rb-yt-genre-retag-v2', RETAG_LOOKUPS = 30;
  async function retagCatalogue() {
    if (lsGet(RETAG_KEY) === 'done') return { skipped: true, moved: 0 };
    if (retagPromise) return retagPromise;
    retagPromise = (async function () {
      var allowed = window.CONFIG.genres, db = await openCacheDb();
      if (!db) return { skipped: true, moved: 0 };
      var rows = await new Promise(function (resolve) {
        var req = db.transaction(DB_STORE, 'readonly').objectStore(DB_STORE).getAll();
        req.onsuccess = function () { resolve((req.result || []).filter(function (r) { return r.kind === 'pool' && r.expiresAt > Date.now() && Array.isArray(r.value) && allowed.indexOf(String(r.id).slice(5)) >= 0; })); };
        req.onerror = function () { resolve([]); };
      });
      var known = Object.create(null), lookups = 0, unresolved = 0;
      async function genresOf(artist) {
        var k = String(artist || '').trim().toLowerCase(); if (!k) return null;
        if (k in known) return known[k];
        var cached = await cacheGet('artist-genres:v3:' + k);
        if (cached === undefined) {
          if (lookups >= RETAG_LOOKUPS) { unresolved++; return (known[k] = null); }
          lookups++; cached = await artistGenres(artist);
          if (!cached.length && (await cacheGet('artist-genres:v3:' + k)) === undefined) { unresolved++; return (known[k] = null); } // lookup failed: try again later
        }
        return (known[k] = Array.isArray(cached) && cached.length ? cached.slice(0, 3) : null);
      }
      var moves = Object.create(null), keep = Object.create(null), moved = 0;
      for (var r = 0; r < rows.length; r++) {
        var genre = String(rows[r].id).slice(5), stay = [];
        for (var i = 0; i < rows[r].value.length; i++) {
          var song = rows[r].value[i], own = song && song.id ? await genresOf(song.artist) : null;
          if (!own || own.indexOf(genre) >= 0) { stay.push(song); continue; }
          moved++;
          own.forEach(function (g) { (moves[g] = moves[g] || []).push({ title: song.title, artist: song.artist, id: song.id, genres: own, quality: song.quality || 1 }); });
        }
        if (stay.length !== rows[r].value.length) keep[genre] = stay;
      }
      for (var g1 in keep) await poolPut(g1, keep[g1]);
      for (var g2 in moves) {
        var have = await poolGet(g2) || [], ids = Object.create(null);
        have.forEach(function (x) { if (x.id) ids[x.id] = true; });
        var fresh = moves[g2].filter(function (x) { if (ids[x.id]) return false; ids[x.id] = true; return true; });
        if (fresh.length) await poolPut(g2, fresh.concat(have).slice(0, 600));
      }
      if (!unresolved) lsSet(RETAG_KEY, 'done');
      return { skipped: false, moved: moved, unresolved: unresolved };
    })().finally(function () { retagPromise = null; });
    return retagPromise;
  }
  // One-time, local-only migration: blend genre-labelled cached playlists and clearly classifiable
  // search results into canonical genre pools. No YouTube API requests are made here.
  // v2 also backfills tracks with a recorded successful play, using their cached search metadata.
  // Keep a separate version so browsers that already completed v1 still receive this additive pass.
  var enrichmentPromise = null, ENRICHMENT_KEY = 'rb-yt-genre-enrichment-v3';
  async function enrichCatalogue(onProgress) {
    if (lsGet(ENRICHMENT_KEY) === 'done') return { skipped: true, added: 0, scanned: 0 };
    if (enrichmentPromise) return enrichmentPromise;
    enrichmentPromise = (async function () {
      var db = await openCacheDb();
      if (!db) throw new Error('The local YouTube catalogue is unavailable in IndexedDB.');
      var rows = await new Promise(function (resolve, reject) {
        var tx = db.transaction(DB_STORE, 'readonly'), req = tx.objectStore(DB_STORE).getAll();
        req.onsuccess = function () { resolve((req.result || []).filter(function (r) { return r.expiresAt > Date.now(); })); };
        req.onerror = function () { reject(req.error || new Error('Could not read the local catalogue.')); };
      });
      var GM = window.GenreMap, allowed = window.CONFIG.genres, candidates = [], candidateById = Object.create(null), successfulIds = Object.create(null), scanned = 0, added = 0;
      rows.forEach(function (row) {
        if (row.kind === 'quality' && row.value && Number(row.value.successes) > 0) {
          successfulIds[String(row.id || '').replace(/^quality:/, '')] = true;
        }
      });
      function addCandidate(song, genres) {
        if (!song || !song.id || !song.title || !song.artist) return;
        genres = (genres || []).filter(function (g, i, a) { return allowed.indexOf(g) >= 0 && a.indexOf(g) === i; }).slice(0, 3);
        if (!genres.length) return;
        var id = String(song.id), existing = candidateById[id];
        if (existing) {
          genres.forEach(function (genre) { if (existing.genres.indexOf(genre) < 0 && existing.genres.length < 3) existing.genres.push(genre); });
          return;
        }
        var candidate = { title: String(song.title), artist: String(song.artist), id: id, genres: genres, quality: Number(song.quality) || 0 };
        candidateById[id] = candidate; candidates.push(candidate);
      }
      // Use an async-capable loop: artist genre fallback is awaited for historical plays.
      for (var rowIndex = 0; rowIndex < rows.length; rowIndex++) {
        var row = rows[rowIndex];
        if (row.kind !== 'pool' && row.kind !== 'search') continue;
        scanned++;
        if (row.kind === 'pool') {
          // A compound search's pool ("blues rock") is filed under its own genre and the genres its words name (Pools.tagsFor).
          var poolName = String(row.id || '').replace(/^pool:/, ''), poolGenres = window.Pools ? window.Pools.tagsFor(poolName) : GM ? GM.classifyAll(poolName, 3) : [];
          (Array.isArray(row.value) ? row.value : []).forEach(function (song) {
            var tags = (song.genres || []).filter(function (g) { return allowed.indexOf(g) >= 0; });
            addCandidate(song, tags.length ? tags : poolGenres);
          });
        } else {
          var key = String(row.id || '').replace(/^search:/, ''), split = key.lastIndexOf('|');
          if (split < 1 || !Array.isArray(row.value)) continue;
          var title = key.slice(0, split).trim(), artist = key.slice(split + 1).trim();
          var genres = GM ? GM.classifyAll(title + ' ' + artist, 3) : [];
          var successfulMatches = row.value.filter(function (videoId) { return typeof videoId === 'string' && successfulIds[videoId]; });
          // Older playback feedback stores only the video ID. Join it to the cached search key
          // to recover title/artist, then use MusicBrainz only for confirmed successful plays
          // whose title/artist text is not enough to classify locally.
          var artistMetadataGenres = successfulMatches.length ? await artistGenres(artist) : [];
          // For confirmed historical plays, prefer curated artist metadata over fuzzy local
          // title guesses. Otherwise three weak local matches can crowd out the artist's genres.
          var genreSources = successfulMatches.length
            ? artistMetadataGenres.concat(genres)
            : genres;
          var blendedGenres = genreSources.filter(function (g, i, a) {
            return allowed.indexOf(g) >= 0 && a.indexOf(g) === i;
          }).slice(0, 3);
          if (!blendedGenres.length) continue; // Unplayed, unclassifiable search entries stay untouched.
          var idsToBlend = successfulMatches.length ? successfulMatches : row.value;
          idsToBlend.forEach(function (videoId) {
            if (typeof videoId === 'string') addCandidate({ title: title, artist: artist, id: videoId }, blendedGenres);
          });
        }
      }
      var byGenre = Object.create(null);
      candidates.forEach(function (song) {
        song.genres.forEach(function (genre) { if (!byGenre[genre]) byGenre[genre] = []; byGenre[genre].push(song); });
      });
      var genresToWrite = Object.keys(byGenre), done = 0;
      for (var i = 0; i < genresToWrite.length; i++) {
        var genre = genresToWrite[i], existing = await poolGet(genre) || [], merged = existing.slice();
        var ids = Object.create(null), names = Object.create(null);
        existing.forEach(function (song) {
          if (song.id) ids[song.id] = true;
          names[String(song.title || '').toLowerCase() + '|' + String(song.artist || '').toLowerCase()] = true;
        });
        byGenre[genre].forEach(function (song) {
          var name = song.title.toLowerCase() + '|' + song.artist.toLowerCase();
          if (ids[song.id] || names[name]) return;
          ids[song.id] = true; names[name] = true; merged.push(song); added++;
        });
        if (merged.length > existing.length) await poolPut(genre, merged.slice(0, 600));
        done++;
        if (onProgress) onProgress(done, genresToWrite.length, added);
      }
      lsSet(ENRICHMENT_KEY, 'done');
      return { skipped: false, added: added, scanned: scanned };
    })();
    try { return await enrichmentPromise; } finally { enrichmentPromise = null; }
  }

  // ---------- without a key ----------
  // Songs other rooms have confirmed (title, artist, video id, genres), fetched at most every ten minutes.
  var known = null, knownAt = 0;
  async function knownSongs() {
    if (known && Date.now() - knownAt < 10 * 60000) return known;
    known = known || []; knownAt = Date.now();
    var h = window.RoomBlendHost;
    if (!C.catalog || !h) return known;
    try {
      var r = await fetch('/api/catalog/known', { headers: { 'x-room-code': h.code, 'x-host-key': h.headers['x-host-key'] } });
      if (r.ok) known = ((await r.json()).songs || []).filter(function (x) { return x && /^[A-Za-z0-9_-]{11}$/.test(x.id); });
    } catch (e) { /* keep what we had */ }
    return known;
  }
  // Tell the room to choose only songs with a known video (no key), or from everything (key added, or YouTube stopped).
  function setKnownOnly(on, why) {
    var h = window.RoomBlendHost;
    if (!h) return Promise.resolve();
    return fetch('/api/rooms/' + h.code + '/host/known-only', { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, h.headers), body: JSON.stringify({ on: !!on, why: why || '' }) }).catch(function () {});
  }
  function knownTrack(x, genres) { return { title: x.title, artist: x.artist, id: x.id, genres: genres, artwork: artworkFor(x.id) }; }

  // A YouTube playlist link (or its id) -> the playlist id, or ''.
  function playlistIdOf(text) {
    var t = String(text || '').trim(), m = /[?&]list=([A-Za-z0-9_-]{10,64})/.exec(t);
    if (m) return m[1];
    return /^(PL|OL|UU|FL|LL|RD)[A-Za-z0-9_-]{8,62}$/.test(t) ? t : '';
  }
  // The video ids of a public YouTube playlist, from a hidden player (the player's own playlist support needs no key).
  async function playlistVideoIds(listId) {
    await loadApi();
    var holder = el('div', { 'aria-hidden': 'true' });
    holder.setAttribute('style', 'position:fixed;left:-10000px;top:0;width:200px;height:200px;overflow:hidden');
    var inner = el('div'); holder.appendChild(inner); document.body.appendChild(holder);
    try {
      return await new Promise(function (resolve, reject) {
        var t = setTimeout(function () { reject(new Error('YouTube did not open that playlist. Check that it is public or unlisted.')); }, 20000), p;
        function read() {
          var ids = []; try { ids = p.getPlaylist() || []; } catch (e) { ids = []; }
          if (ids.length) { clearTimeout(t); resolve(ids.filter(function (id) { return /^[A-Za-z0-9_-]{11}$/.test(id); })); }
        }
        p = new window.YT.Player(inner, {
          width: 200, height: 200, playerVars: { listType: 'playlist', list: listId, autoplay: 0, origin: location.origin },
          events: {
            onReady: function () { read(); setTimeout(read, 1500); setTimeout(read, 4000); },
            onStateChange: read,
            onError: function () { clearTimeout(t); reject(new Error('YouTube did not open that playlist. Check that it is public or unlisted.')); },
          },
        });
      });
    } finally { holder.remove(); }
  }
  // A pasted YouTube playlist as songs: [{title, artist, yt, artwork}], in playlist order. Videos that are unavailable,
  // not embeddable or not clearly a song ("Artist - Title", or a "- Topic" channel) are left out and counted.
  async function importPlaylist(link, onProgress) {
    var listId = playlistIdOf(link);
    if (!listId) throw new Error('That does not look like a YouTube playlist link. It should contain "list=".');
    var h = window.RoomBlendHost;
    if (!h) throw new Error('Open your room first.');
    if (onProgress) onProgress('Opening the playlist…');
    var ids = (await playlistVideoIds(listId)).slice(0, 500), songs = [], skipped = 0;
    for (var i = 0; i < ids.length; i += 50) {
      if (onProgress) onProgress('Reading songs ' + (i + 1) + '–' + Math.min(ids.length, i + 50) + ' of ' + ids.length + '…');
      var r = await fetch('/api/rooms/' + h.code + '/host/youtube-titles?ids=' + ids.slice(i, i + 50).join(','), { headers: h.headers });
      var videos = r.ok ? ((await r.json()).videos || {}) : {};
      ids.slice(i, i + 50).forEach(function (id) {
        var v = videos[id], t = v && !window.Match.isBad(v.title) ? parseVideo({ title: v.title, channel: v.channel }) : null;
        if (t) songs.push({ title: t.title, artist: t.artist, yt: id, artwork: artworkFor(id) }); else skipped++;
      });
    }
    return { songs: songs, skipped: skipped, total: ids.length };
  }

  function seconds(iso) { var m = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(iso || ''); return m ? (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0) : 0; }
  // "Artist - Song (Official Video)" on a channel, or "Song" on the artist's "Artist - Topic" channel.
  function parseVideo(v) {
    var M = window.Match, title = M.cleanTitle(v.title);
    var ch = String(v.channel || '').replace(/\s*-\s*Topic$/i, '').replace(/VEVO$/i, '').trim();
    var m = /^(.+?)\s+[-\u2013\u2014|:]\s+(.+)$/.exec(title);
    var artist = m ? m[1] : ch, song = m ? m[2] : title;
    artist = M.cleanArtist(artist.replace(/\s+(feat\.?|ft\.?|featuring)\s+.*$/i, ''));
    song = M.cleanTitle(song);
    return artist && song && artist.length < 80 && song.length < 100 ? { title: song, artist: artist } : null;
  }
  async function playlistFor(q) {
    var j = await yapi('/search', { part: 'snippet', type: 'playlist', maxResults: 5, q: q + ' songs' }, null, 'discovery');
    var items = (j.items || []).filter(function (it) { return it && it.id && it.id.playlistId; });
    var good = items.filter(function (it) { return !/\b(hours?|mix|study|sleep|full albums?)\b/i.test((it.snippet || {}).title || ''); });
    return ((good[0] || items[0] || {}).id || {}).playlistId || '';
  }
  // Genres a video's own words point to: its title, its tags and the #hashtags in its description ("#jungle #idm #synth").
  // A title counts double. Keeps the strongest genre plus any that are clearly there too, so one stray tag cannot add a genre.
  function inferGenres(sn) {
    var GM = window.GenreMap;
    if (!GM) return [];
    var score = {}, order = [], seen = {};
    function add(g, w) { if (!(g in score)) { score[g] = 0; order.push(g); } score[g] += w; }
    GM.classifyAll(sn.title || '', 2).forEach(function (g) { add(g, 2); });
    var words = (sn.tags || []).slice(0, 30).map(String);
    (String(sn.description || '').match(/#[\w-]{2,40}/g) || []).slice(0, 30).forEach(function (h) { words.push(h.slice(1)); });
    words.forEach(function (w) {
      var k = w.toLowerCase().trim();
      if (!k || seen[k]) return; seen[k] = 1;
      var g = GM.classify(k); if (g) add(g, 1);
    });
    var top = order.slice().sort(function (a, b) { return score[b] - score[a]; });
    if (!top.length) return [];
    var floor = Math.max(2, score[top[0]] * 0.4);
    return top.filter(function (g, i) { return i === 0 || score[g] >= floor; }).slice(0, 3);
  }
  // Reads a playlist's videos and keeps single, embeddable songs. parse(title, channel) returns {title, artist} or null.
  async function readPlaylist(pl, parse, pages, loose) {
    var M = window.Match, ids = [], token = '';
    for (var page = 0; page < pages; page++) {
      var p = { part: 'snippet', maxResults: 50, playlistId: pl }; if (token) p.pageToken = token;
      var j = await yapi('/playlistItems', p);
      (j.items || []).forEach(function (it) { var id = it.snippet && it.snippet.resourceId && it.snippet.resourceId.videoId; if (id && !/^(Private|Deleted) video$/.test(it.snippet.title)) ids.push(id); });
      token = j.nextPageToken || ''; if (!token) break;
    }
    var out = [], seen = {};
    for (var i = 0; i < ids.length; i += 50) {
      var v = await yapi('/videos', { part: 'snippet,contentDetails,status', id: ids.slice(i, i + 50).join(',') });
      (v.items || []).forEach(function (it) {
        var st = it.status || {}, sn = it.snippet || {}, d = seconds((it.contentDetails || {}).duration);
        if (st.embeddable !== true || st.privacyStatus !== 'public' || d < 60 || M.tooLong(d) || (loose ? M.notSong(sn.title) : M.isBad(sn.title))) return;
        var t = parse(sn.title, sn.channelTitle);
        if (!t || seen[it.id]) return;
        seen[it.id] = 1;
        var rec = { title: t.title, artist: t.artist, id: it.id, quality: M.scoreVideo(t, { title: sn.title, channel: sn.channelTitle }).score };
        if (loose) rec.genres = inferGenres(sn); // a channel the guest named: its genres come from its own videos
        out.push(rec);
      });
    }
    return out;
  }
  // Songs for one query ("blues rock"): the best matching playlist, read and filtered to single, embeddable songs.
  async function poolQuery(q) {
    var hit = await poolGet(q.q);
    if (hit !== undefined) return hit;
    var pl = await playlistFor(q.q);
    if (!pl) { await poolPut(q.q, []); return []; }
    var out = await readPlaylist(pl, function (title, channel) { return parseVideo({ title: title, channel: channel }); }, 5);
    await poolPut(q.q, out);
    return qualityOrder(out);
  }
  // Every playlist one search finds for a query, usable ones first (as playlistFor picks them). One search, kept for 30 days.
  async function playlistsFor(q) {
    var hit = await cacheGet('pls:' + q);
    if (Array.isArray(hit)) return hit;
    var j = await yapi('/search', { part: 'snippet', type: 'playlist', maxResults: 10, q: q + ' songs' }, null, 'discovery');
    var items = (j.items || []).filter(function (it) { return it && it.id && it.id.playlistId; });
    var good = items.filter(function (it) { return !/\b(hours?|mix|study|sleep|full albums?)\b/i.test((it.snippet || {}).title || ''); });
    var ids = good.concat(items.filter(function (it) { return good.indexOf(it) < 0; })).map(function (it) { return it.id.playlistId; });
    await cachePut('pls:' + q, ids, 'search', 30);
    return ids;
  }
  // A deeper page of a genre (page 1, 2, ...): the next playlist the genre's own search name finds, after the one the room's first
  // search read. The same for every room, so the server keeps it for other rooms on YouTube (lib/sharedpool.js).
  // Returns the songs ([] when there are no more playlists), or null when no search is possible or it failed.
  async function genrePage(genre, page) {
    if (!apiKey() || page < 1) return null;
    var q = window.Pools.queries(genre, 1)[0];
    if (!q) return [];
    try {
      var key = q.q + '#' + page, got = await poolGet(key);
      if (got === undefined) {
        var pl = (await playlistsFor(q.q))[page];
        got = pl ? await readPlaylist(pl, function (title, channel) { return parseVideo({ title: title, channel: channel }); }, 5) : [];
        await poolPut(key, got);
        got = await qualityOrder(got);
      }
      return got.map(function (t) { return { title: t.title, artist: t.artist, id: t.id, genres: q.tags, artwork: artworkFor(t.id) }; });
    } catch (e) { note = e.message; if (rctx) rctx.status(e.message); return null; }
  }
  // Share of a named artist's words found in a channel or credit name ("DJ Crocs & Socks" vs "DJ Crocs n Socks" still matches).
  function nameFit(name, other) {
    var M = window.Match, want = M.core(name), have = {};
    M.core(other).forEach(function (w) { have[w] = 1; });
    if (!want.length) return 0;
    return want.filter(function (w) { return have[w]; }).length / want.length;
  }
  // A channel's uploads, credited to the artist as the guest typed them. A title "Artist - Song" loses the "Artist - " part.
  async function uploadsOf(playlistId, name) {
    var M = window.Match, who = name.replace(/^@/, '');
    var out = await readPlaylist(playlistId, function (title) {
      var t = M.cleanTitle(title), m = /^(.+?)\s+[-\u2013\u2014|:]\s+(.+)$/.exec(t);
      var song = m && (nameFit(who, m[1]) >= 0.99 || M.core(m[1]).join('') === M.core(who).join('')) ? M.cleanTitle(m[2]) : t;
      return song && song.length < 100 ? { title: song, artist: name } : null;
    }, 5, true); // a channel the guest picked on purpose: keep its mixes, remixes and longer tracks (up to 20 minutes)
    return withTypicalGenre(out);
  }
  // A video with no genre clues gets the genre most of the channel's other videos point to.
  function withTypicalGenre(out) {
    var n = {}, best = '';
    out.forEach(function (t) { (t.genres || []).forEach(function (g, i) { n[g] = (n[g] || 0) + (i === 0 ? 2 : 1); if (!best || n[g] > n[best]) best = g; }); });
    if (best) out.forEach(function (t) { if (!t.genres || !t.genres.length) t.genres = [best]; });
    return out;
  }
  // "@djcrocsnsocks" (or a youtube.com/@handle link) names one exact channel, so it is looked up directly: no guessing from a name.
  // Costs about 1 unit to find the channel (a search costs 100), plus a few to read its uploads.
  function handleOf(name) {
    var m = /^\s*(?:https?:\/\/(?:www\.|m\.)?youtube\.com\/)?@([\w.\-]{3,30})\/?\s*$/i.exec(String(name || ''));
    return m ? m[1] : '';
  }
  async function handleSongs(name, handle) {
    var key = 'handle:' + handle.toLowerCase(), hit = await poolGet(key);
    if (hit !== undefined) return hit;
    var j = await yapi('/channels', { part: 'contentDetails', forHandle: '@' + handle });
    var up = (((((j.items || [])[0] || {}).contentDetails || {}).relatedPlaylists || {}).uploads) || '';
    if (!/^UU[\w-]{22}$/.test(up)) { await poolPut(key, []); return []; }
    var out = await uploadsOf(up, name);
    if (!out.length) { note = 'Found the YouTube channel ' + name + ', but none of its videos can be used (they must be public, embeddable and 1 to 20 minutes long).'; if (rctx) rctx.status(note); }
    await poolPut(key, out);
    return qualityOrder(out);
  }
  // A smaller artist often has no "greatest hits" playlist but does have their own channel: find it and read its uploads.
  // Costs one search (100 units) and a few units to read; the result is remembered like any other pool.
  async function channelSongs(name) {
    var key = 'channel:' + name.toLowerCase(), hit = await poolGet(key);
    if (hit !== undefined) return hit;
    var j = await yapi('/search', { part: 'snippet', type: 'channel', maxResults: 5, q: name }, null, 'discovery');
    var best = null, bestFit = 0;
    (j.items || []).forEach(function (it) {
      var id = it && it.id && it.id.channelId, fit = id ? nameFit(name, (it.snippet || {}).channelTitle || (it.snippet || {}).title || '') : 0;
      if (fit > bestFit) { best = id; bestFit = fit; }
    });
    if (!best || bestFit < 0.99 || !/^UC[\w-]{22}$/.test(best)) { await poolPut(key, []); return []; }
    // Every channel's uploads are a playlist whose id is the channel id with UC changed to UU.
    var out = await uploadsOf('UU' + best.slice(2), name);
    await poolPut(key, out);
    return qualityOrder(out);
  }

  // A video that would not play goes to the back of the song's list, so next time the others are tried first.
  // A video too long for a jukebox never comes back for this song.
  async function forget(track, id) {
    var ck = (track.title + '|' + track.artist).toLowerCase(), hit = await cacheGet('search:' + ck);
    if (Array.isArray(hit) && hit.indexOf(id) >= 0) await cachePut('search:' + ck, hit.filter(function (x) { return x !== id; }), 'search', 30);
  }
  async function demote(track, id) {
    var ck = (track.title + '|' + track.artist).toLowerCase(), hit = await cacheGet('search:' + ck);
    if (Array.isArray(hit) && hit.indexOf(id) >= 0) await cachePut('search:' + ck, hit.filter(function (x) { return x !== id; }).concat(id), 'search', 30);
  }

  function loadApi() {
    return new Promise(function (resolve, reject) {
      if (window.YT && window.YT.Player) return resolve();
      var prev = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = function () { if (prev) prev(); resolve(); };
      var s = document.createElement('script'); s.src = C.ytIframeUrl; s.async = true;
      s.onerror = function () { reject(new Error('Could not load the YouTube player. Check the internet connection.')); };
      document.head.appendChild(s);
    });
  }

  function makeDock() {
    if (dock) return dock;
    dock = el('div', { id: 'yt-dock', role: 'region', 'aria-label': 'YouTube player' }, [
      el('div', { class: 'hint', text: 'YouTube player. Keep it visible.' }),
      el('div', { id: 'yt-holder' }),
    ]);
    // On the host page the player sits in the Now playing column (#video-slot), where it never covers anything.
    // Elsewhere it floats in a corner. It is placed once: moving a YouTube iframe reloads it.
    var slot = document.getElementById('video-slot');
    if (slot) { dock.className = 'yt-docked'; slot.appendChild(dock); return dock; }
    dock.setAttribute('style', 'position:fixed;right:12px;bottom:12px;z-index:60;padding:8px;border-radius:12px;background:Canvas;color:CanvasText;border:1px solid rgba(128,128,128,.4);box-shadow:0 6px 24px rgba(0,0,0,.25)');
    document.body.appendChild(dock);
    return dock;
  }

  function stateChange(e) {
    var s = e && e.data;
    if (s === 1) {
      paused = false; curStarted = true;
      if (waiter) {
        // The last line of defence: a known video, a pasted playlist or an old cached lookup can still be far too long.
        var len = 0; try { len = player.getDuration(); } catch (err) { /* unknown: let it play */ }
        if (window.Match.tooLong(len)) { try { player.stopVideo(); } catch (err) { /* ignore */ } waiter('long', len); }
        else waiter(true);
      }
    }
    else if (s === 2) paused = true;
    // Ignore an ENDED event until this particular load has first reached PLAYING.
    // YouTube can emit a delayed end-state from the previous video while a new one loads.
    else if (s === 0) { paused = true; if (cur && curStarted && !waiter) { cur = null; curStarted = false; if (rctx) rctx.ended(); } }
  }
  function playerError(e) {
    var code = e && e.data;
    note = code === 101 || code === 150 ? 'The owner of that video does not allow embedding, so it was skipped.' : 'YouTube could not play that video, so it was skipped.';
    if (waiter) waiter(null);
    else if (cur && rctx) { cur = null; rctx.ended(); }
  }

  // Loads one video. true: playing. null: this video cannot be played (try another). 'long': it is too long (try another). false: timed out.
  function tryVideo(id) {
    return new Promise(function (resolve) {
      var done = false, timer;
      function fin(v, len) {
        if (done) return; done = true; clearTimeout(timer); waiter = null;
        if (v === 'long') { cur = null; curStarted = false; note = 'That video runs ' + Math.round(len / 60) + ' minutes, too long for the jukebox, so it was skipped.'; }
        resolve(v);
      }
      timer = setTimeout(function () { note = 'YouTube did not start the song. Press play on the YouTube player in the corner.'; fin(false); }, 15000);
      waiter = fin; cur = id; curStarted = false; note = '';
      try { player.loadVideoById(id); } catch (e) { note = 'The YouTube player is not ready.'; fin(false); }
    });
  }

  var yt = {
    id: 'youtube', name: 'YouTube', blurb: 'Free. Plays in YouTube\'s own player.', kind: 'curated',
    render: function (ctx) {
      rctx = ctx;
      if (dock) dock.hidden = !on;
      var box = el('div'), k = apiKey(), quotaNote = quotaPaused() ? quotaError().message : '';
      // The key-entry steps, shown first when there is no key and offered again (folded) while playing without one.
      function keyForm(folded) {
        var input = el('input', { type: 'text', id: 'yt-key', placeholder: 'API key (starts with AIza)', autocomplete: 'off', spellcheck: 'false' });
        var msg = el('p', { class: 'hint', id: 'yt-msg', role: 'status' });
        var inner = el('div', null, [
          el('ol', { class: 'steps' }, [
            el('li', { text: 'Open console.cloud.google.com and create a project (free, no card needed for this).' }),
            el('li', { text: 'Go to APIs & Services, then Library. Search for "YouTube Data API v3" and press Enable.' }),
            el('li', { text: 'Go to Credentials, then Create credentials, then API key. Copy it.' }),
            el('li', { text: 'Under the key\'s restrictions, restrict it to the YouTube Data API v3 only. Do not restrict it to websites: Room Blend sends no referrer, so a website restriction would block it.' }),
            el('li', { text: 'Paste the key here.' }),
          ]),
          el('div', { class: 'row' }, [input, el('button', { class: 'btn', type: 'button', id: 'yt-save', text: 'Save key', onclick: function () {
            var v = input.value.trim();
            if (!keyLooksRight(v)) { msg.textContent = 'That does not look like an API key. It is 39 letters and numbers.'; return; }
            if (v !== apiKey()) clearQuotaFuse();
            lsSet(KEY, v);
            syncKnownOnly(); // search may work now: the room may choose from everything again
            ctx.rerender();
          } })]),
          msg,
          el('p', { class: 'hint', text: 'YouTube Search has a separate daily limit (typically 100 requests). Room Blend uses up to all 100 per Pacific day, reserving 35 for playback lookups and using at most 65 for discovery. Playlist reads and video details use a much larger quota. Successful discoveries stay in this browser for 30 days; empty searches are retried after 12 hours. ' + cacheWarning }),
        ]);
        return folded ? el('details', { class: 'yt-key-more' }, [el('summary', { text: 'Add a free Google key to search any song' }), inner]) : inner;
      }
      if (!k && !on) {
        box.appendChild(state('dot-ok', 'Ready, no setup needed.', 'Without a key, YouTube plays songs whose video is already known: ones other rooms have found, and any YouTube playlist you paste under House playlist. Add a free Google key to search for any song.'));
        box.appendChild(el('div', { class: 'row' }, [
          el('button', { class: 'btn primary', type: 'button', id: 'yt-start', text: busy ? 'Starting…' : 'Start the music', disabled: busy ? 'disabled' : false, onclick: function () { yt.start(ctx); } }),
        ]));
        if (note) box.appendChild(el('p', { class: 'hint', role: 'status', text: note }));
        box.appendChild(keyForm(true));
      } else if (!on) {
        box.appendChild(state('dot-ok', 'Key saved.', note || quotaNote || cacheWarning || ('Start the music to play through this browser. ' + searchBudgetStatus())));
        box.appendChild(el('div', { class: 'row' }, [
          el('button', { class: 'btn primary', type: 'button', id: 'yt-start', text: busy ? 'Starting…' : 'Start the music', disabled: busy ? 'disabled' : false, onclick: function () { yt.start(ctx); } }),
          el('button', { class: 'btn small', type: 'button', id: 'yt-forget', text: 'Remove key', onclick: function () { clearQuotaFuse(); lsDel(KEY); ctx.rerender(); } }),
        ]));
      } else {
        box.appendChild(state('dot-ok', k ? 'Playing through YouTube.' : 'Playing through YouTube, without a key.', note || quotaNote || cacheWarning || (k ? 'Keep this tab open and the player visible. Free YouTube may play an ad between songs.' : 'Only songs with a known video play: ones other rooms have found, and YouTube playlists you paste under House playlist. Keep this tab open and the player visible.')));
        if (k) box.appendChild(el('div', { class: 'row' }, [el('button', { class: 'btn small', type: 'button', id: 'yt-forget', text: 'Remove key', onclick: function () { yt.stop(); on = false; clearQuotaFuse(); lsDel(KEY); ctx.rerender(); } })]));
        else box.appendChild(keyForm(true));
        var catalogue = el('p', { class: 'hint', id: 'yt-catalogue-status', text: 'Loading catalogue quality and coverage…' });
        var requestId = ++catalogueRequestId;
        box.appendChild(catalogue);
        // Catalogue enrichment runs automatically once per local database; no host action required.
        yt.cacheInfo().then(function (info) {
          if (requestId !== catalogueRequestId || !catalogue.isConnected) return;
          if (info.mode !== 'indexeddb') catalogue.textContent = 'Catalogue feedback is temporary in this browser session. ' + (info.warning || '');
          else catalogue.textContent = 'Catalogue: ' + info.pools + ' cached pools · ' + info.poolTracks + ' tracks · ' + info.searches + ' song lookups · playback feedback for ' + info.ratedVideos + ' videos (' + info.playbackSuccesses + ' starts, ' + info.playbackFailures + ' failures).' + (info.warning ? ' ' + info.warning : '');
          if (shared.enabled()) shared.stats().then(function (st) {
            if (st && requestId === catalogueRequestId && catalogue.isConnected) catalogue.textContent += ' Shared by all hosts: ' + st.confirmedLookups + ' confirmed song lookups · ' + st.ratedVideos + ' videos with play history.';
          });
        });
      }
      return box;
    },
    start: async function (ctx) {
      busy = true; note = ''; ctx.rerender();
      try {
        await loadApi();
        makeDock().hidden = false;
        await new Promise(function (resolve, reject) {
          var t = setTimeout(function () { reject(new Error('The YouTube player did not start.')); }, 15000);
          player = new window.YT.Player('yt-holder', {
            width: 240, height: 240, playerVars: { playsinline: 1, rel: 0, origin: location.origin },
            events: { onReady: function () { clearTimeout(t); resolve(); }, onStateChange: stateChange, onError: playerError },
          });
        });
        on = true; busy = false;
        knownOnlySent = null;
        await syncKnownOnly(); // no key or no searches left today: the room chooses only songs whose video is known
        ctx.rerender(); ctx.changed();
      } catch (e) { busy = false; note = e.message; if (dock) dock.hidden = true; ctx.rerender(); }
    },
    pool: true, // the room's songs come from YouTube playlists for each genre; the built-in list is only a fallback
    canExtras: function () { return on; },
    enrich: enrich, // dates songs and, with detail, reads their own genres (MusicBrainz via the server)
    retagCatalogue: retagCatalogue, // internal migration hook (also run once after enrichment)
    enrichCatalogue: enrichCatalogue, // internal migration hook; normal users never need to invoke this
    cacheInfo: async function () { var db = await openCacheDb(); if (!db) return { mode: 'memory', warning: cacheWarning }; return new Promise(function (resolve) { var tx = db.transaction(DB_STORE, 'readonly'), req = tx.objectStore(DB_STORE).getAll(); req.onsuccess = function () { var rows = req.result.filter(function (x) { return x.expiresAt > Date.now(); }), pools = rows.filter(function (x) { return x.kind === 'pool'; }), feedback = rows.filter(function (x) { return x.kind === 'quality'; }); resolve({ mode: 'indexeddb', pools: pools.length, poolTracks: pools.reduce(function (n, x) { return n + (Array.isArray(x.value) ? x.value.length : 0); }, 0), searches: rows.filter(function (x) { return x.kind === 'search'; }).length, ratedVideos: feedback.length, playbackSuccesses: feedback.reduce(function (n, x) { return n + (x.value.successes || 0); }, 0), playbackFailures: feedback.reduce(function (n, x) { return n + (x.value.failures || 0); }, 0), warning: cacheWarning }); }; req.onerror = function () { resolve({ mode: 'indexeddb', warning: cacheWarning }); }; }); },
    extras: async function (genre, partners) {
      if (!apiKey()) return qualityOrder((await knownSongs()).filter(function (x) { return (x.genres || []).indexOf(genre) >= 0; }).map(function (x) { return knownTrack(x, [genre]); }));
      var out = [], seen = {};
      try {
        var qs = window.Pools.queries(genre, 4, partners);
        for (var i = 0; i < qs.length; i++) {
          var got = await poolQuery(qs[i]);
          got.forEach(function (t) { if (!seen[t.id]) { seen[t.id] = 1; out.push({ title: t.title, artist: t.artist, id: t.id, genres: qs[i].tags, artwork: artworkFor(t.id) }); } });
          if (out.length >= MIN_GENRE_TRACKS) break;
        }
      } catch (e) { note = e.message; if (rctx) rctx.status(e.message); }
      return qualityOrder(out);
    },
    morePages: function (genre, page) { return genrePage(genre, page); }, // a deeper page when a genre runs low
    // Era-qualified searches ("1980s video game music hits"): the decade with the styles picked beside it, or with its own styles.
    // Each query is cached like every other playlist, and tags only the genre it actually searched.
    eraTracks: async function (era, genre) {
      if (!apiKey()) return []; // decades need a search; known songs already arrive through their genres
      try {
        var decade = { '50s': '1950s', '60s': '1960s', '70s': '1970s', '80s': '1980s', '90s': '1990s', '00s': '2000s' }[era] || era;
        var got = await poolQuery({ q: decade + ' ' + genre + ' hits', tags: [genre] });
        // The decade searched for is a guess (eraGuess): it dates songs nothing has dated yet, never overrides a known date, and
        // MusicBrainz replaces it when it finds the real release year.
        return qualityOrder(got.map(function (t) { return { title: t.title, artist: t.artist, id: t.id, genres: [genre], eras: [era], eraGuess: true, artwork: artworkFor(t.id) }; }));
      } catch (e) { note = e.message; if (rctx) rctx.status(e.message); return []; }
    },
    // A named artist: one playlist search ("<artist> greatest hits"); the room keeps only that artist's songs.
    artistTracks: async function (name, genre) {
      if (!apiKey()) return qualityOrder((await knownSongs()).filter(function (x) { return nameFit(name, x.artist) >= 0.99; }).map(function (x) { return knownTrack(x, (x.genres || []).slice(0, 3)); }));
      try {
        var handle = handleOf(name);
        if (handle) return qualityOrder((await handleSongs(name, handle)).map(function (t) { return { title: t.title, artist: t.artist, id: t.id, quality: t.quality, genres: t.genres && t.genres.length ? t.genres : [], artwork: artworkFor(t.id) }; }));
        var got = (await poolQuery({ q: name + ' greatest hits', tags: [genre] })).filter(function (t) { return nameFit(name, t.artist) >= 0.99; });
        if (!got.length) got = await channelSongs(name);
        // An artist's songs take the artist's own genres (MusicBrainz), then what each video's words say. The guest's first genre
        // is only a last resort: it describes the guest, not the artist ("Tool" picked by a classical fan is still metal).
        var own = (await artistGenres(name)).slice(0, 3);
        return qualityOrder(got.map(function (t) { return { title: t.title, artist: t.artist, id: t.id, quality: t.quality, genres: own.length ? own : t.genres && t.genres.length ? t.genres : [], artwork: artworkFor(t.id) }; }));
      } catch (e) { note = e.message; if (rctx) rctx.status(e.message); return []; }
    },
    importPlaylist: importPlaylist, // a pasted YouTube playlist -> songs with their videos (no key; used by House playlist)
    ready: function () { return on; },
    lastError: function () { return note; },
    // Why the last song was skipped, for the server's log: not-found, blocked, too-long, quota, no-key, rate-limited.
    lastReason: function () { return reason; },
    play: async function (track) {
      var attempt = ++playbackAttempt, isCurrent = function () { return attempt === playbackAttempt && on; };
      var ids;
      reason = '';
      if (track.nid) ids = [track.nid]; // found by genre: already a known, embeddable video
      else if (track.yt) ids = [track.yt]; // from a pasted YouTube playlist: its own video, no search needed
      else {
        await syncKnownOnly(); // searches may have run out (or come back at midnight Pacific) since the last song
        try { ids = await search(track, isCurrent); }
        catch (e) {
          if (!e.cancelled) note = e.message;
          if (!(e.quotaExceeded || e.skipTrack)) return false;
          reason = e.quotaExceeded ? 'quota' : e.noKey ? 'no-key' : 'rate-limited';
          await syncKnownOnly(); // before the skip, so the room drops the other songs that would fail the same way
          return null;
        }
      }
      if (!isCurrent()) return false;
      if (!ids.length) { note = '"' + track.title + '" was not found on YouTube, so it was skipped.'; reason = 'not-found'; return null; }
      var tries = ids.slice(0, 4), longOnes = 0;
      for (var i = 0; i < tries.length; i++) {
        var r = await tryVideo(tries[i]);
        if (r === true) { track.artwork = track.artwork || artworkFor(tries[i]); await recordPlayback(tries[i], true, track); await rememberPlayed(track, tries[i]); playedMeta(track); return true; }
        if (r === false) return false;
        if (r === 'long') { longOnes++; await forget(track, tries[i]); await recordPlayback(tries[i], false, track); continue; }
        await recordPlayback(tries[i], false, track);
        await demote(track, tries[i]); // null: this video is unavailable or not embeddable, try the next one
      }
      reason = longOnes && longOnes === tries.length ? 'too-long' : 'blocked';
      note = longOnes && longOnes === tries.length ? '"' + track.title + '" is too long for the jukebox (over ' + Math.round(window.Match.MAX_SONG_SECONDS / 60) + ' minutes), so it was skipped.'
        : '"' + track.title + '" has no playable video on YouTube, so it was skipped.';
      return null;
    },
    // The video playing now (its 11-character id), so the host can save or replay exactly what was heard.
    nowVideo: function () { return on && cur ? cur : null; },
    pause: function () { paused = true; try { player.pauseVideo(); } catch (e) { /* ignore */ } },
    resume: function () { paused = false; try { player.playVideo(); } catch (e) { /* ignore */ } },
    stop: function () { playbackAttempt++; on = false; knownOnlySent = null; paused = true; try { if (player) player.stopVideo(); } catch (e) { /* ignore */ } cur = null; if (dock) dock.hidden = true; },
    progress: function () {
      try {
        if (!player || typeof player.getDuration !== 'function' || typeof player.getCurrentTime !== 'function') return null;
        return { currentTime: player.getCurrentTime(), duration: player.getDuration(), paused: paused || !on };
      } catch (e) { return null; }
    },
  };
  P.register(yt);
  // Automatically enrich this browser's existing cache once. This is entirely local and quota-free.
  Promise.resolve().then(function () {
    return enrichCatalogue(function (done, total, added) {
      if (rctx && rctx.status) rctx.status('Enriching your cached music catalogue: ' + done + ' of ' + total + ' genres (' + added + ' tracks added)');
    });
  }).then(function (result) {
    return retagCatalogue().then(function (moved) {
      if (moved && moved.moved && rctx && rctx.status) rctx.status('Corrected the genre of ' + moved.moved + ' cached songs');
      return result;
    });
  }).then(function (result) {
    if (!result.skipped && rctx && rctx.status) rctx.status('Music catalogue enrichment complete: ' + result.added + ' tracks added locally');
    if (rctx && rctx.rerender) rctx.rerender();
  }).catch(function (error) {
    if (rctx && rctx.status) rctx.status('Local catalogue enrichment will retry next time: ' + error.message);
  });
})();
