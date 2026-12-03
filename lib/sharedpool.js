'use strict';
// Deeper pages of a music service's genre search, shared by every room on that service.
//
// Each room searches its service once per genre (the host's browser does it, partner-aware, see public/pools.js). When a genre
// runs low, the room needs more of it: page 1, 2, 3... of the genre's own search. Those deeper pages do not depend on the room
// (no partners, no guests), so the first room to need one asks its host's browser, posts the songs here, and every later room on
// the same service gets that page from the server without another search. That saves Spotify calls and, above all, YouTube's
// daily search quota.
//
// A page holds what a stranger's browser reported, so it is checked before anyone else gets it: song ids must be the service's
// own (a Spotify track uri, a YouTube video id), covers must come from the service's own image host, genres are set here from
// the search that was run (never taken from the client), the first answer for a page stands until it expires, and one room may
// only contribute so many pages an hour.

const Pools = require('../public/pools.js');

const HOUR = 3600000, DAY = 24 * HOUR;
const SOURCES = {
  spotify: { id: /^spotify:track:[A-Za-z0-9]{22}$/, art: /^https:\/\/i\.scdn\.co\/image\/[A-Za-z0-9]{1,64}$/ },
  youtube: { id: /^[A-Za-z0-9_-]{11}$/, art: /^https:\/\/i\.ytimg\.com\/vi\/[A-Za-z0-9_-]{11}\/[a-z]{1,20}\.jpg$/ },
};
const MAX_PAGE_SONGS = 60;

/** The tags a deeper page's songs get: those of the genre's own search name (public/pools.js), led by the genre. */
function pageTags(genre) {
  const q = Pools.queries(genre, 1)[0];
  return q ? q.tags.slice(0, 3) : [];
}

const text = (v) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 100) : '');

/**
 * The songs of a page as everyone may see them, or null when the page cannot be shared (unknown service or genre, or songs
 * that are not plainly the service's own).
 * @returns {Array<{title: string, artist: string, id: string, genres: string[], artwork?: string}> | null}
 */
function cleanPage(source, genre, tracks) {
  const rules = SOURCES[source], tags = pageTags(genre);
  if (!rules || !tags.length || !Array.isArray(tracks)) return null;
  const out = [], seen = new Set();
  for (const t of tracks.slice(0, MAX_PAGE_SONGS)) {
    if (!t || typeof t !== 'object') continue;
    const title = text(t.title), artist = text(t.artist), id = typeof t.id === 'string' ? t.id : '';
    if (!title || !artist || !rules.id.test(id) || seen.has(id)) continue;
    seen.add(id);
    const song = { title, artist, id, genres: tags.slice() };
    if (typeof t.artwork === 'string' && rules.art.test(t.artwork)) song.artwork = t.artwork;
    out.push(song);
  }
  // A page that had songs but none that pass is not evidence the genre ran out: it is not shared at all.
  if (!out.length && tracks.length) return null;
  return out;
}

/**
 * @param {{store: any, log?: any, ttlMs?: number, emptyTtlMs?: number, missMs?: number, maxMemory?: number, pagesPerHour?: number}} opts
 */
function createSharedPool({ store, log, ttlMs = 14 * DAY, emptyTtlMs = 3 * DAY, missMs = 10 * 60000, maxMemory = 2000, pagesPerHour = 40 }) {
  const mem = new Map();      // key -> { tracks, until }: pages read recently, so a busy server does not ask the database each time
  const misses = new Map();   // key -> until: pages the database does not have, remembered briefly
  const inflight = new Map(); // key -> Promise: one database read per page, however many rooms ask at once
  const writes = new Map();   // writer -> [times]: pages each room contributed in the last hour
  const keyOf = (source, genre, page) => source + '|' + genre + '|' + page;
  const warn = (what, e) => { if (log) log.warn('pool.shared_failed', { what, message: String(e && e.message || e).slice(0, 100) }); };
  function remember(map, key, value) { map.delete(key); map.set(key, value); while (map.size > maxMemory) map.delete(map.keys().next().value); }

  return {
    /** Whether rooms on this service can share pages. */
    shareable: (source) => Object.prototype.hasOwnProperty.call(SOURCES, source),

    /** A page another room already found: its songs ([] = the genre ran out there), or undefined when nobody has it yet. */
    async get(source, genre, page, now = Date.now()) {
      if (!this.shareable(source) || !pageTags(genre).length) return undefined;
      const key = keyOf(source, genre, page);
      const hit = mem.get(key);
      if (hit && hit.until > now) return hit.tracks;
      if ((misses.get(key) || 0) > now) return undefined;
      if (!inflight.has(key)) {
        inflight.set(key, (async () => {
          try {
            const tracks = await store.getGenrePage(source, genre, page, now);
            if (tracks === undefined) { remember(misses, key, now + missMs); return undefined; }
            remember(mem, key, { tracks, until: now + Math.min(ttlMs, HOUR) });
            return tracks;
          } catch (e) { warn('read', e); return undefined; } finally { inflight.delete(key); }
        })());
      }
      return inflight.get(key);
    },

    /**
     * A page a room's browser just found. Returns the songs as shared (cleaned and tagged) when it was kept, or null when it was
     * refused (bad songs, unknown service, or the room has contributed too many pages this hour). A page already shared by
     * another room is not replaced, but the caller may still use its own answer.
     */
    async put(source, genre, page, tracks, writer, now = Date.now()) {
      const clean = cleanPage(source, genre, tracks);
      if (!clean || !Number.isInteger(page) || page < 1) return null;
      const recent = (writes.get(writer) || []).filter((t) => t > now - HOUR);
      if (recent.length >= pagesPerHour) { if (log) log.count('pool.shared_throttled'); return null; }
      recent.push(now); remember(writes, writer, recent);
      const key = keyOf(source, genre, page);
      try {
        const kept = await store.putGenrePage(source, genre, page, clean, writer, clean.length ? ttlMs : emptyTtlMs, now);
        misses.delete(key);
        if (kept) remember(mem, key, { tracks: clean, until: now + Math.min(ttlMs, HOUR) }); else mem.delete(key);
        if (log) log.count(kept ? 'pool.shared_pages' : 'pool.shared_dupes');
      } catch (e) { warn('write', e); }
      return clean;
    },
  };
}

module.exports = { createSharedPool, cleanPage, pageTags };
