'use strict';
// Room blend engine. Pure functions: no I/O, no clock, no randomness (jitter is seeded).
//
// A person is a taste vector over canonical genres. A genre graph says which genres sit
// close together, so "rock + blues" lands on blues rock instead of an empty intersection.
// For every candidate song we score each person's fit, then score the room as a blend of
// the least-happy person and the average. If nothing scores above a threshold the room
// has no real overlap, and slots rotate between people by who has been served least.

// The genre data (groups, shortcuts, search words, sound profiles and links) lives in lib/genres.js.
const {
  GENRE_GROUPS, LEGACY_GROUPS, HOLIDAYS, GENRES, GENRE_ALIASES, GENRE_ALIAS_GROUPS, GENRE_SYNONYMS, TRAITS, REGIONS, EDGES,
} = require('./genres');
const groupKey = (g) => 'any:' + (g[2] || g[0].toLowerCase().replace(/\s+/g, '-'));
// A broad pick ("any:rock") means "I like this whole family". It stands for every genre in the group.
// Older broad picks keep their old meaning unless a current group now uses the same id.
const GROUPS = Object.assign(
  {},
  LEGACY_GROUPS,
  Object.fromEntries(GENRE_GROUPS.filter((g) => g[1].length > 1 && g[0] !== 'Holiday').map((g) => [groupKey(g), g[1]])),
);

// Decades a song can belong to, taken from its real release year (never guessed from its genre).
const ERAS = ['50s', '60s', '70s', '80s', '90s', '00s', '2010s', '2020s'];
const eraOfYear = (y) => {
  y = Number(y);
  if (!(y >= 1950)) return '';
  if (y >= 2020) return '2020s';
  if (y >= 2010) return '2010s';
  if (y >= 2000) return '00s';
  return String(Math.floor(y / 10) % 10) + '0s';
};
// How much an era pick favours a song: its decade is picked, its decade is known and not picked, or it is not tagged yet.
const ERA_MATCH = 1, ERA_UNKNOWN = 0.55, ERA_OTHER = 0.15;
const isPick = (x) => typeof x === 'string' && (GENRES.includes(x) || Object.prototype.hasOwnProperty.call(GROUPS, x) || Object.prototype.hasOwnProperty.call(GENRE_ALIASES, x));
// Genres a pick stands for, and a person's taste vector from their ordered picks (first counts most).
const expandPick = (x) => (GROUPS[x] || GENRE_ALIASES[x] || [x]);
// The picks that say which styles someone wants. A decade picked next to a style narrows that style instead of adding its own
// (80s + video game music means 80s video game music, not Wham! between game themes); the decade still counts through the era
// fit (see rawFit). A decade picked on its own stands for the styles of its day.
/** @param {string[]} picks @returns {string[]} */
const genrePicks = (picks) => { const g = picks.filter((x) => !ERAS.includes(x)); return g.length ? g : picks; };
/** @param {string[]} picks @param {number[]} [weights] @returns {Taste} */
function tasteFromPicks(picks, weights = [4, 3, 2, 1]) {
  /** @type {Taste} */
  const t = {};
  genrePicks(picks).forEach((x, i) => {
    const w = weights[i] || 1, gs = expandPick(x);
    for (const g of gs) t[g] = (t[g] || 0) + w / gs.length;
  });
  return t;
}

// ---------- how close two genres are ----------
// Hand-written links (EDGES) count as written. Genres joined only through others (a path of links) count too, but only
// as much as the path's weakest product allows AND only if the two genres also sound alike (TRAITS). Without that check
// everything ends up "a bit related" through pop or rock, and a k-pop fan and a classic rock fan would blend on pop.
/** @type {Record<string, number>} */
const IDX = Object.fromEntries(GENRES.map((g, i) => [g, i]));
const N = GENRES.length;
/** @type {number[][]} Direct links only. */
const DIRECT = Array.from({ length: N }, (_, i) => Array.from({ length: N }, (_, j) => (i === j ? 1 : 0)));
for (const [a, b, v] of EDGES) {
  DIRECT[IDX[a]][IDX[b]] = Math.max(DIRECT[IDX[a]][IDX[b]], v);
  DIRECT[IDX[b]][IDX[a]] = DIRECT[IDX[a]][IDX[b]];
}
// How alike two genres sound, 0 to 1, from their profiles: energy, electronic, decade, danceability.
function soundAlike(a, b) {
  const x = TRAITS[a], y = TRAITS[b];
  if (!x || !y) return 0;
  const d = 0.08 * Math.abs(x[0] - y[0]) + 0.07 * Math.abs(x[1] - y[1]) + Math.min(0.25, 0.04 * Math.abs(x[2] - y[2])) + 0.04 * Math.abs(x[3] - y[3]);
  // A different scene costs a quarter, except within the UK and Anglo-American scenes, which share radio and charts.
  const ra = REGIONS[a] || 'anglo', rb = REGIONS[b] || 'anglo';
  const sameScene = ra === rb || (ra === 'uk' && rb === 'anglo') || (ra === 'anglo' && rb === 'uk');
  return Math.max(0, 1 - d) * (sameScene ? 1 : 0.75);
}
// The strongest path between every pair (a path's strength is the product of its links).
const PATH = DIRECT.map((row) => row.slice());
for (let k = 0; k < N; k++) for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
  const v = PATH[i][k] * PATH[k][j];
  if (v > PATH[i][j]) PATH[i][j] = v;
}
// Links through other genres below this are dropped, so distant genres take turns instead of half-blending.
const INDIRECT_MIN = 0.3;
/** @type {number[][]} Similarity between genres by index, 0 to 1. */
const SIM = Array.from({ length: N }, (_, i) => Array.from({ length: N }, (_, j) => {
  if (i === j) return 1;
  if (DIRECT[i][j] > 0) return DIRECT[i][j];
  const v = PATH[i][j] * soundAlike(GENRES[i], GENRES[j]);
  return v >= INDIRECT_MIN ? Math.round(v * 1000) / 1000 : 0;
}));

/** @param {string} a @param {string} b */
const sim = (a, b) => { const i = IDX[a], j = IDX[b]; return i === undefined || j === undefined ? 0 : SIM[i][j]; };
/** Genre index, or -1 for a genre the engine does not know (which is similar to nothing). @param {string | null | undefined} g */
const gIdx = (g) => (g != null && IDX[g] !== undefined ? IDX[g] : -1);
const simIdx = (i, j) => (i < 0 || j < 0 ? 0 : SIM[i][j]);
/** Each track's genre tags as indices, worked out once per catalogue. @param {Catalog} catalog @returns {number[][]} */
function trackGenreIdx(catalog) {
  if (!catalog.genreIdx) catalog.genreIdx = catalog.tracks.map((t) => t.genres.map(gIdx));
  return catalog.genreIdx;
}

let catalogSeq = 0;
// ---------- artist and song picks ----------
// A guest can name artists and songs they care about. They are matched by plain-text keys, so the same song
// found through Spotify, YouTube or the host's own files lines up.
const normKey = (s) => String(s == null ? '' : s).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();
/** Keys an artist credit answers to: the whole credit, and each name in "A feat. B", "A, B", "A x B". */
function artistKeys(credit) {
  const whole = normKey(credit);
  const out = new Set(whole ? [whole] : []);
  for (const part of String(credit == null ? '' : credit).split(/\s*(?:,|;|\bfeat\.?|\bft\.?|\bfeaturing\b|\bwith\b|\bx\b)\s*/i)) { const k = normKey(part); if (k) out.add(k); }
  return out;
}
const songKey = (title, artist) => normKey(title) + '|' + normKey(artist);
/** @param {Catalog} catalog */
function trackKeys(catalog) {
  if (!catalog.keys) catalog.keys = catalog.tracks.map((t) => ({ artists: artistKeys(t.artist), song: songKey(t.title, t.artist) }));
  return catalog.keys;
}

// A catalogue is a list of tracks {id, title, artist, genres[]} plus per-taste fit caches.
/** @param {Track[]} tracks @returns {Catalog} */
function makeCatalog(tracks) {
  return { version: ++catalogSeq, tracks, cache: new Map() };
}

function normalise(taste) {
  let sum = 0;
  const out = {};
  for (const g in taste) if (taste[g] > 0 && IDX[g] !== undefined) sum += taste[g];
  if (!sum) return out;
  for (const g in taste) if (taste[g] > 0 && IDX[g] !== undefined) out[g] = taste[g] / sum;
  return out;
}

// A song's tags are ordered strongest first. A later tag still counts, a little less: a song tagged "hyperpop, metal" is
// mostly hyperpop, and should not suit a metal fan as well as a metal song does.
const TAG_WEIGHT = [1, 0.9, 0.8];
// The least fit (scaled, 1 = this catalogue's best for that person) a song needs to be chosen for someone. Low enough that a
// right-genre song from another decade (ERA_OTHER) still counts; high enough to keep out a far-off genre (prog rock is 0.08
// for "focus" and "soundtrack", metal 0).
const FIT_FLOOR = 0.12;
// When a room has used up every suitable song, the ones played in this many recent songs still wait before coming round again.
const REPEAT_GAP = 40;
function rawFit(taste, track, eras) {
  let total = 0;
  for (const g in taste) {
    let best = 0;
    track.genres.forEach((tg, i) => { const s = sim(g, tg) * (TAG_WEIGHT[i] ?? 0.8); if (s > best) best = s; });
    total += taste[g] * best;
  }
  if (eras && eras.length) {
    const te = track.eras && track.eras.length ? track.eras : null;
    total *= !te ? ERA_UNKNOWN : te.some((e) => eras.includes(e)) ? ERA_MATCH : ERA_OTHER;
  }
  return total;
}

// Fit scaled so 1.0 means "as good as this catalogue gets for this person".
function relFits(taste, catalog, eras) {
  const key = JSON.stringify(taste) + (eras && eras.length ? '|' + eras.join(',') : '');
  let hit = catalog.cache.get(key);
  if (hit) return hit;
  const t = normalise(taste);
  const raws = catalog.tracks.map((tr) => rawFit(t, tr, eras));
  const mx = Math.max(...raws, 0) || 1;
  hit = raws.map((v) => v / mx);
  catalog.cache.set(key, hit);
  return hit;
}

function hash01(n) { const x = Math.sin(n * 12.9898 + 78.233) * 43758.5453; return x - Math.floor(x); }
const avg = (a) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0);

/*
 people: [{id, taste}] who count right now
 opts: catalog (required), lambda (weight on the least-happy person), tau (min room score to blend),
       n (slots), recentIds, recentArtists, genreHistory {personId: {genre: recent play count}}, served {personId: airtime so far},
       keep [queue items to leave in place], lastPrimary/prevPrimary (genres of the last two songs),
       recentPrimaries (main genres of the last few songs, oldest first; overrides lastPrimary/prevPrimary for the
       variety check), seed,
       loop (a small, chosen catalogue such as a house playlist: when nothing else is left, relax artist spacing, then repeat
       songs not heard in the last half-pass, rather than go quiet)
*/
/** @param {Person[]} people @param {BuildOptions} opts @returns {any} */
function buildQueue(people, opts) {
  const catalog = opts.catalog;
  const lambda = opts.lambda ?? 0.6;
  const tau = opts.tau ?? 0.65;
  const n = opts.n || 5;
  const artists = (opts.recentArtists || []).slice(-10);
  const served = {};
  const seed = opts.seed || 0;
  for (const p of people) served[p.id] = (opts.served && opts.served[p.id]) || 0;
  if (!people.length) return { mode: 'empty', bestRoom: 0, queue: [] };

  // Holiday songs need a holiday fan in the room. Everyone else is still served by the song's style tags.
  const wanted = new Set(HOLIDAYS.filter((h) => people.some((p) => (p.taste[h] || 0) > 0)));
  const seasonal = (t) => t.genres.some((g) => HOLIDAYS.includes(g) && !wanted.has(g));
  // Fit is scaled to the best song that is actually eligible, so a held-back holiday song cannot drag everyone's scores down.
  const held = catalog.tracks.map(seasonal);
  const keys = trackKeys(catalog);
  const tagIdx = trackGenreIdx(catalog);
  const fits = people.map((p) => {
    const f = relFits(p.taste, catalog, p.eras);
    let mx = 0;
    for (let i = 0; i < f.length; i++) if (!held[i] && f[i] > mx) mx = f[i];
    const out = mx > 0 && mx < 1 ? f.map((v) => Math.min(1, v / mx)) : f.slice();
    // Named artists and songs count as a perfect fit for the person who named them.
    // Track keys are already normalised (normKey is idempotent), so they are looked up as they are; the whole credit is among
    // them unless it normalises to '', which is the only case that still needs its own check.
    if ((p.artists && p.artists.length) || (p.songs && p.songs.length)) {
      const wa = new Set(p.artists || []), ws = new Set(p.songs || []);
      const emptyNamed = wa.has('');
      for (let i = 0; i < keys.length; i++) {
        const k = keys[i];
        let hit = ws.has(k.song);
        if (!hit) for (const a of k.artists) if (wa.has(a)) { hit = true; break; }
        if (!hit && emptyNamed && !normKey(catalog.tracks[i].artist)) hit = true;
        if (hit) out[i] = 1;
      }
    }
    return out;
  });
  const P = people.length;
  const rows = [];
  for (let ti = 0; ti < catalog.tracks.length; ti++) {
    if (held[ti]) continue;
    const f = new Array(P);
    let mn = Infinity, mx = 0, sum = 0;
    for (let k = 0; k < P; k++) { const v = fits[k][ti]; f[k] = v; if (v < mn) mn = v; if (v > mx) mx = v; sum += v; }
    const mean = sum / P;
    rows.push({ t: catalog.tracks[ti], ti, f, min: mn, max: mx, mean, U: lambda * mn + (1 - lambda) * mean });
  }
  const rowById = new Map(rows.map((r) => [r.t.id, r]));
  // How much a song is wanted by name: 1 for a named song, 0.5 for a named artist, for whoever named it.
  // Each person's names are normalised once (not once per candidate song), and the answer is remembered per song.
  // A track's artist keys always include its whole normalised credit when that is not empty, so a set lookup covers both checks.
  const wantSongs = people.map((p) => (p.songs && p.songs.length ? new Set(p.songs) : null));
  const wantArtists = people.map((p) => {
    if (!p.artists || !p.artists.length) return null;
    const set = new Set(p.artists.map(normKey).filter(Boolean));
    return set.size ? set : null;
  });
  const anyWanted = wantSongs.some(Boolean) || wantArtists.some(Boolean);
  const wantedMemo = anyWanted ? new Float64Array(catalog.tracks.length * P).fill(-1) : null;
  const wantedBy = (r, k) => {
    if (!wantedMemo) return 0;
    const at = r.ti * P + k;
    let v = wantedMemo[at];
    if (v >= 0) return v;
    const kk = keys[r.ti], ws = wantSongs[k], wa = wantArtists[k];
    v = 0;
    if (ws && ws.has(kk.song)) v = 1;
    else if (wa) for (const a of kk.artists) if (wa.has(a)) { v = 0.5; break; }
    wantedMemo[at] = v;
    return v;
  };

  // Songs already heard stay out of this queue. A repeatable song (a house playlist's, mixed in with other music) is out only
  // while it is among the last `repeatAfter` repeatable songs played, so the playlist comes round again instead of being used up.
  const recentAll = opts.recentIds || [];
  const repeatable = opts.repeatable instanceof Set ? opts.repeatable : new Set(opts.repeatable || []);
  const repeatAfter = Math.max(1, Number(opts.repeatAfter) || 1);
  const used = new Set(recentAll.filter((id) => !repeatable.has(id)));
  for (let i = recentAll.length - 1, seen = 0; i >= 0 && seen < repeatAfter; i--) if (repeatable.has(recentAll[i])) { used.add(recentAll[i]); seen++; }
  const queue = [], inQueue = new Set();
  // Keep independent genre coverage for every listener. A blended song counts
  // for each person whose selected genres include the song's primary genre.
  const selectedGenres = people.map((p) => Object.keys(p.taste).filter((g) => p.taste[g] > 0));
  // Seed the in-queue balance with recent room history. This stops every five-song
  // rebuild from forgetting what each listener has already heard.
  const genreCounts = selectedGenres.map((genres, k) => Object.fromEntries(genres.map((g) => [
    g, Math.max(0, Math.min(1000, Number(opts.genreHistory && opts.genreHistory[people[k].id] && opts.genreHistory[people[k].id][g]) || 0)),
  ])));
  // How much a song counts toward one of a guest's picked genres: a close neighbour counts (classic rock for a "rock" pick),
  // in proportion to how close it is. Counting exact tags only made bridge songs look like they served nobody's picks.
  const COVER_MIN = 0.6;
  const coverage = (g, tags) => { let b = 0; for (const t of tags) { const v = sim(g, t); if (v > b) b = v; } return b >= COVER_MIN ? b : 0; };
  // The same, by genre index against a track's precomputed tag indices (the per-candidate hot path).
  const coverageIdx = (gi, tags) => { let b = 0; for (const t of tags) { const v = simIdx(gi, t); if (v > b) b = v; } return b >= COVER_MIN ? b : 0; };
  // Variety: the main genres of the last few songs (oldest first). A genre that keeps coming back costs a little more each time,
  // so a room that agrees on one bridge genre still hears the others it shares, and each guest's own picks in between.
  const recentPrim = (Array.isArray(opts.recentPrimaries) ? opts.recentPrimaries : [opts.prevPrimary, opts.lastPrimary]).filter(Boolean).slice(-6);
  let lastPrimary = recentPrim.length ? recentPrim[recentPrim.length - 1] : (opts.lastPrimary || null);
  const ids = people.map((p) => p.id);
  // A preferred artist should receive a meaningful boost, not bypass diversity.
  // Count artist credits consistently (including featured-artist variants) across the
  // rolling room history and songs already selected for this queue.
  const artistWanted = (r) => people.some((p, k) => wantedBy(r, k) > 0);
  // Index recent artist credits once. The queue builder evaluates thousands of
  // candidates per call, so reparsing every historical credit for every candidate
  // makes the unit suite (and large catalogues) needlessly expensive.
  const recentArtistCredits = [];
  const recentArtistIndexes = new Map();
  const rememberArtistCredit = (credit) => {
    const index = recentArtistCredits.length;
    const aliases = artistKeys(credit);
    recentArtistCredits.push(aliases);
    for (const alias of aliases) {
      if (!recentArtistIndexes.has(alias)) recentArtistIndexes.set(alias, new Set());
      recentArtistIndexes.get(alias).add(index);
    }
  };
  artists.forEach(rememberArtistCredit);
  const recentlyHeard = (r) => {
    const floor = recentArtistCredits.length - 10;
    for (const alias of keys[r.ti].artists) {
      const indexes = recentArtistIndexes.get(alias);
      if (indexes) for (const index of indexes) if (index >= floor) return true;
    }
    return false;
  };
  const matchingRecentArtists = (r) => {
    const matches = new Set();
    for (const alias of keys[r.ti].artists) {
      const indexes = recentArtistIndexes.get(alias);
      if (indexes) for (const index of indexes) {
        if (index >= recentArtistCredits.length - 10) matches.add(index);
      }
    }
    return matches;
  };
  const artistAllowed = (r) => {
    if (!recentArtistCredits.length || !recentlyHeard(r)) return true;
    const matches = matchingRecentArtists(r);
    if (!matches.size) return true;
    if (!artistWanted(r)) return false; // normal ten-song artist cooldown
    // Explicit artist preferences may recur, but no more than three times in the
    // rolling ten-song window, and never within two intervening tracks.
    if (matches.size >= 3) return false;
    for (let i = Math.max(0, recentArtistCredits.length - 2); i < recentArtistCredits.length; i++) {
      for (const alias of keys[r.ti].artists) {
        if (recentArtistCredits[i].has(alias)) return false;
      }
    }
    return true;
  };
  const open = rows.filter((r) => !used.has(r.t.id) && artistAllowed(r));
  const bestRoomAll = open.length ? Math.max(...open.map((r) => r.U)) : 0;

  function take(r, mode, owner) {
    used.add(r.t.id); inQueue.add(r.t.id); artists.push(r.t.artist); rememberArtistCredit(r.t.artist);
    const credit = {};
    people.forEach((p, k) => {
      credit[p.id] = mode === 'blend' ? r.f[k] : (k === owner ? 1 : 0);
      served[p.id] += credit[p.id];
    });
    people.forEach((_, k) => {
      // A bridge track can serve more than one picked genre, each by how close it is.
      for (const g of Object.keys(genreCounts[k])) genreCounts[k][g] += coverage(g, r.t.genres);
    });
    lastPrimary = r.t.genres[0] || null;
    if (lastPrimary) { recentPrim.push(lastPrimary); if (recentPrim.length > 6) recentPrim.shift(); }
    queue.push({
      credit, track: r.t, mode, owner: owner >= 0 ? people[owner].id : null,
      fits: people.map((p, k) => ({ id: p.id, fit: r.f[k] })), room: r.U,
    });
  }

  // Songs already lined up stay put when the room has not changed; only new slots are filled.
  for (const kp of opts.keep || []) {
    if (queue.length >= n || used.has(kp.track.id)) continue;
    const row = rowById.get(kp.track.id);
    if (!row) continue;
    const ow = kp.mode === 'rotate' ? ids.indexOf(kp.owner) : -1;
    take(row, ow >= 0 ? 'rotate' : 'blend', ow);
  }

  // For a looping catalogue: songs heard in the last half-pass stay out, so a playlist cycles instead of repeating its last few.
  const lastHalf = opts.loop ? new Set((opts.recentIds || []).slice(-Math.floor(rows.length / 2))) : null;
  // Songs played this recently are not repeated even when the room has run out of suitable fresh ones (see FIT_FLOOR).
  const recentGap = new Set((opts.recentIds || []).slice(-REPEAT_GAP));
  while (queue.length < n) {
    let cand = rows.filter((r) => !used.has(r.t.id) && artistAllowed(r));
    if (!cand.length && opts.loop) cand = rows.filter((r) => !used.has(r.t.id));
    if (!cand.length && lastHalf) cand = rows.filter((r) => !inQueue.has(r.t.id) && !lastHalf.has(r.t.id));
    // Artist spacing gives way before the room goes quiet (a pool of a few composers once stopped after nine songs), and after
    // that a song heard long enough ago comes round again.
    if (!cand.length) cand = rows.filter((r) => !used.has(r.t.id));
    if (!cand.length) cand = rows.filter((r) => !inQueue.has(r.t.id) && !recentGap.has(r.t.id));
    if (!cand.length) break;
    let bestU = -Infinity;
    for (const r of cand) if (r.U > bestU || r.U !== r.U) bestU = r.U; // same as Math.max(...), NaN included, without spreading thousands of args
    const mode = bestU >= tau ? 'blend' : 'rotate';
    let owner = -1;
    if (mode === 'rotate') {
      let lowest = Infinity;
      people.forEach((p, k) => { if (served[p.id] < lowest - 1e-9) { lowest = served[p.id]; owner = k; } });
    }
    // A song has to suit someone it is for: the owner on a turn, anyone in a blend. Without this floor, a room whose own songs
    // were used up (no-repeat window, artist spacing) fell through to whatever was left in the pool, such as a guest who had
    // already gone home's metal in a focus room. Suitable songs are tried fresh, then by an artist heard lately, then again
    // after a long gap; only a room with nothing suitable at all falls back to the closest of the rest.
    // A song someone named (or one by an artist they named) always suits them, whatever its genres.
    const suits = mode === 'rotate'
      ? (r) => r.f[owner] >= FIT_FLOOR || wantedBy(r, owner) > 0
      : (r) => r.max >= FIT_FLOOR || artistWanted(r);
    let fit = cand.filter(suits);
    if (!fit.length) fit = rows.filter((r) => !used.has(r.t.id) && suits(r));
    if (!fit.length) fit = rows.filter((r) => !inQueue.has(r.t.id) && !recentGap.has(r.t.id) && suits(r));
    if (fit.length) cand = fit;
    let best = null, bestScore = -Infinity;
    const slot = queue.length;
    // Fairness between guests: whoever has been served less so far counts for more in this slot's average, up to three times
    // as much once they are two songs' worth behind. In a room that blends well this is what keeps one guest's taste from
    // quietly winning every bridge song.
    const meanServed = avg(people.map((p) => served[p.id]));
    const weight = people.map((p) => 1 + Math.min(2, Math.max(0, meanServed - served[p.id])));
    const wsum = weight.reduce((a, b) => a + b, 0);
    // The genre-coverage bonus matters most for a guest on their own (it is the only thing spreading their picks); with
    // several guests, fairness between them does most of that work.
    const BAL = people.length === 1 ? 0.8 : 0.35;
    // Each guest's least-heard picks only change when a song is taken, so they are worked out once per slot, not per candidate.
    const balancePeople = mode === 'rotate' ? [owner] : people.map((_, k) => k);
    const balWeights = balancePeople.map((k) => (mode === 'rotate' ? 1 : weight[k]));
    const balW = balWeights.reduce((a, b) => a + b, 0);
    const leastPicked = balancePeople.map((k) => {
      const counts = genreCounts[k], picked = Object.keys(counts);
      if (picked.length < 2) return null;
      const least = Math.min(...picked.map((g) => counts[g]));
      return picked.filter((g) => counts[g] <= least + 0.5).map(gIdx);
    });
    const lastI = lastPrimary ? gIdx(lastPrimary) : -1;
    const balAny = leastPicked.some(Boolean);
    for (const r of cand) {
      const prim = r.t.genres[0];
      const tags = tagIdx[r.ti];
      const trans = !prim ? 1 : lastPrimary ? simIdx(lastI, tags[0]) : 0.5; // an untagged song has no genre to clash with the last one
      let repeats = 0;
      if (prim) for (const x of recentPrim) if (x === prim) repeats++;
      // In a blend the variety cost grows with each repeat; on a guest's own turn only an immediate repeat costs anything,
      // so their turn stays on their own genre instead of drifting to songs that carry it only as a side tag.
      const pen = !prim ? 0 : mode === 'blend' ? 0.05 * repeats + (prim === lastPrimary ? 0.04 : 0)
        : (prim === lastPrimary ? 0.06 : 0) + (prim === lastPrimary && recentPrim.length > 1 && recentPrim[recentPrim.length - 2] === prim ? 0.08 : 0);
      const jitter = (hash01(r.ti + seed * 31 + slot * 7) - 0.5) * 0.04;
      // A solo guest's explicitly selected artist is a real preference in both
      // blend and rotate mode. In particular, rotate mode must not reduce it to
      // a tiny nudge when the artist's catalogue genres differ from their picks.
      // Keep the existing diversity gate above; this changes ranking, not eligibility.
      let named = 0;
      if (people.length === 1) named = 4.0 * wantedBy(r, 0);
      else if (mode === 'rotate') named = 0.12 * wantedBy(r, owner);
      else if (r.U >= tau - 0.1) {
        let sum = 0;
        for (let k = 0; k < people.length; k++) sum += wantedBy(r, k);
        named = 0.06 * (sum / people.length);
      }
      // Genre coverage within each guest's own picks: a song is rewarded for serving whichever of a guest's picked genres
      // they have heard least, by how close it is to that genre. A guest with a single pick has nothing to balance.
      // In rotate mode the slot belongs to one listener, so only their picks count.
      // Each guest's share of the bonus is weighted like their fit (a guest who is behind counts for more), and the total is
      // divided over everyone, so one guest's spread of picks can never outvote another guest's turn.
      let balSum = 0;
      if (balAny) for (let b = 0; b < balancePeople.length; b++) {
        const under = leastPicked[b];
        if (!under) continue;
        let best = 0;
        for (const gi of under) { const c = coverageIdx(gi, tags); if (c > best) best = c; }
        balSum += balWeights[b] * best;
      }
      // A solo named artist/song is an explicit request and must not be displaced by the genre-coverage bonus.
      const namedPick = people.length === 1 && wantedBy(r, 0) > 0;
      // A named artist's song that has no genre tag yet (tagged later, not wrongly) gets the full coverage bonus, so waiting
      // for its tag never costs the guest who asked for the artist.
      const untaggedNamed = !r.t.genres.length && people.some((_, k) => wantedBy(r, k) > 0);
      const genreBalance = untaggedNamed ? BAL : !namedPick && balAny ? BAL * balSum / balW : 0;
      let fair = r.U;
      if (mode === 'blend' && people.length > 1) {
        let ws = 0;
        for (let k = 0; k < people.length; k++) ws += weight[k] * r.f[k];
        fair = lambda * r.min + (1 - lambda) * ws / wsum;
      }
      const score = mode === 'blend'
        ? fair + 0.08 * trans - pen + jitter + named + genreBalance
        : 0.75 * r.f[owner] + 0.25 * r.U + 0.15 * trans - pen + jitter + named + genreBalance;
      if (score > bestScore) { bestScore = score; best = r; }
    }
    if (!best) break;
    take(best, mode, owner);
  }
  return { mode: queue.length ? queue[0].mode : 'empty', bestRoom: bestRoomAll, queue };
}

module.exports = { ERAS, eraOfYear, EDGES, TRAITS, GENRES, GENRE_GROUPS, GENRE_ALIASES, GENRE_ALIAS_GROUPS, GENRE_SYNONYMS, LEGACY_GROUPS, HOLIDAYS, GROUPS, groupKey, isPick, expandPick, genrePicks, tasteFromPicks, normKey, artistKeys, songKey, trackKeys, sim, makeCatalog, normalise, relFits, buildQueue };
