(function () {
  'use strict';
  var C = window.CONFIG, SP = window.Spotify_;
  var app = document.getElementById('app');
  var COLORS = ['var(--g1)', 'var(--g2)', 'var(--g3)', 'var(--g4)', 'var(--g5)', 'var(--g6)'];

  // ---------- helpers ----------
  function h(tag, props, kids) {
    var e = document.createElement(tag), k;
    if (props) for (k in props) {
      if (k === 'class') e.className = props[k];
      else if (k === 'text') e.textContent = props[k];
      else if (k === 'style') e.style.cssText = props[k];
      else if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2), props[k]);
      else if (props[k] !== false && props[k] != null) e.setAttribute(k, props[k]);
    }
    (kids || []).forEach(function (c) { if (c != null) e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return e;
  }
  function $(id) { return document.getElementById(id); }

  // Keeps the display from sleeping while a big-screen view is up (Screen Wake Lock API; Chrome, Edge, Safari 16.4+).
  // The browser drops the lock whenever the tab is hidden or minimised, so it is taken again when the tab comes back.
  // Browsers without the API, or a page not served over HTTPS/localhost, simply keep their normal sleep behaviour.
  function screenWake() {
    var want = false, lock = null, asking = false;
    async function take() {
      if (!want || lock || asking || !navigator.wakeLock || document.visibilityState !== 'visible') return;
      asking = true;
      try {
        var l = await navigator.wakeLock.request('screen');
        l.addEventListener('release', function () { if (lock === l) lock = null; });
        lock = l;
        if (!want) release();
      } catch (e) { /* refused (battery saver, policy): nothing more to do */ }
      asking = false;
    }
    function release() { var l = lock; lock = null; if (l) l.release().catch(function () {}); }
    document.addEventListener('visibilitychange', take);
    return { set: function (on) { want = !!on; if (want) take(); else release(); } };
  }

  // Song autocomplete is deliberately advisory: a guest can always submit the text they typed.
  // One search box: type a song, an artist or both ("creep radiohead"), choose a result, and the request is sent. The artist field
  // stays hidden unless the person chooses to enter a song search cannot find ("Can't find it?"), or presses Enter with no match.
  function songAutocomplete(code, titleInput, artistInput, status, headers, onSelect) {
    var results = h('div', { class: 'song-suggestions', role: 'listbox', 'aria-label': 'Matching songs' });
    artistInput.insertAdjacentElement('afterend', results);
    var artistLabel = artistInput.previousElementSibling && artistInput.previousElementSibling.tagName === 'LABEL' ? artistInput.previousElementSibling : null;
    var titleLabel = titleInput.previousElementSibling && titleInput.previousElementSibling.tagName === 'LABEL' ? titleInput.previousElementSibling : null;
    var manualBtn = h('button', { type: 'button', class: 'link-btn sr-manual', text: 'Can’t find it? Enter the song and artist yourself' });
    results.insertAdjacentElement('afterend', manualBtn);
    var manual = false;
    function setManual(on, focusArtist) {
      manual = !!on;
      artistInput.hidden = !manual; if (artistLabel) artistLabel.hidden = !manual;
      artistInput.required = manual;
      manualBtn.textContent = manual ? 'Back to search' : 'Can’t find it? Enter the song and artist yourself';
      if (titleLabel) titleLabel.textContent = manual ? 'Song' : 'Search';
      titleInput.setAttribute('placeholder', manual ? 'Song title' : 'Search for a song or an artist');
      titleInput.setAttribute('aria-label', manual ? 'Song title' : 'Search for a song or an artist');
      if (manual && focusArtist) artistInput.focus();
    }
    manualBtn.addEventListener('click', function () {
      live.cancel(); clear();
      if (manual) { setManual(false); artistInput.value = ''; status.textContent = ''; titleInput.focus(); return; }
      setManual(true, true); status.textContent = 'Type the song and the artist, then press Enter.';
    });
    setManual(false);
    var shown = null;
    function clear() { results._view = (results._view || 0) + 1; results.replaceChildren(); results.hidden = true; shown = null; }
    function pick(song) {
      titleInput.value = song.title; artistInput.value = song.artist;
      live.reset(); clear();
      if (onSelect) onSelect(song);
      else { status.textContent = 'Selected ' + song.title + ' — ' + song.artist + '.'; titleInput.focus(); }
    }
    function songButton(song, top) {
      return resultRow({ tag: 'button', cls: 'song-suggestion', top: top, art: song.artwork || '', title: song.title,
        meta: top ? RS.topMeta({ kind: 'song', artist: song.artist, album: song.album, duration: song.duration }) : RS.songMeta(song),
        badge: RS.stateLabel(song), attrs: { role: 'option', onclick: function () { pick(song); } } });
    }
    function openRow(item, kind, top) {
      var url = kind === 'artist' ? artistUrl(code, item) : albumUrl(code, item);
      if (!url) return null;
      return resultRow({ art: item.artwork || '', round: kind === 'artist', top: top, title: kind === 'artist' ? item.name : item.title,
        meta: kind === 'artist' ? (top ? RS.topMeta({ kind: 'artist', songs: item.songs }) : 'Artist') : 'Album · ' + item.artist,
        actions: [h('button', { type: 'button', class: 'btn small', text: 'See songs', onclick: function () {
          browse(results, { title: kind === 'artist' ? item.name : item.title + ' · ' + item.artist, url: url, headers: headers, focus: true,
            row: function (s) { return songButton(s, false); }, back: function () { if (shown) draw(shown.data, shown.interim); } });
        } })] });
    }
    function draw(data, interim) {
      results._view = (results._view || 0) + 1;
      shown = { data: data, interim: interim };
      var songs = data.songs || [], top = data.top || (songs[0] ? { kind: 'song', title: songs[0].title, artist: songs[0].artist } : null);
      var topArtist = top && top.kind === 'artist' ? openRow(top, 'artist', true) : null;
      results.replaceChildren();
      if (!songs.length && !topArtist) {
        results.hidden = true;
        status.textContent = data.lookupUnavailable ? 'Song search is unavailable right now. You can still enter the song yourself.' : 'No matching songs found. You can still enter the song yourself.';
        return;
      }
      results.hidden = false;
      if (topArtist) results.appendChild(topArtist);
      songs.slice(0, 6).forEach(function (s, i) { results.appendChild(songButton(s, !topArtist && i === 0)); });
      if (!interim) {
        (data.artists || []).filter(function (a) { return !top || top.kind !== 'artist' || a.name !== top.name; }).slice(0, 2)
          .forEach(function (a) { var r = openRow(a, 'artist', false); if (r) results.appendChild(r); });
        (data.albums || []).slice(0, 2).forEach(function (al) { var r = openRow(al, 'album', false); if (r) results.appendChild(r); });
      }
      status.textContent = interim ? 'Looking for more…' : 'Choose a song to request it.';
    }
    var live = liveSearch({
      query: function () { return titleInput.value.trim() || artistInput.value.trim(); },
      url: function () {
        // Searching, the box is free text; entering a song by hand, the artist narrows it.
        var params = new URLSearchParams(), title = titleInput.value.trim(), artist = manual ? artistInput.value.trim() : '';
        if (title) params.set('title', title);
        if (artist) params.set('artist', artist);
        return '/api/rooms/' + code + '/search?' + params.toString();
      },
      headers: function () { return headers; },
      onClear: function () { clear(); status.textContent = ''; },
      onLoading: function () { clear(); status.textContent = 'Looking for matching songs…'; },
      onResults: function (data, q, interim) { draw(data, interim); },
      onError: function () { status.textContent = 'Song suggestions are unavailable. You can still enter the song yourself.'; },
    });
    titleInput.addEventListener('input', live.changed);
    artistInput.addEventListener('input', live.changed);
    function close() { live.cancel(); clear(); }
    keyNav(titleInput, results, close);
    keyNav(artistInput, results, close);
    // Enter in the search box chooses the first match; with none, it opens the artist field so the song can be sent as typed.
    titleInput.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter' || manual) return;
      e.preventDefault();
      var first = results.hidden ? null : results.querySelector('button.song-suggestion');
      if (first) first.click();
      else if (titleInput.value.trim()) { close(); setManual(true, true); status.textContent = 'No match chosen. Add the artist to request it as typed.'; }
    });
    // A request needs an artist: never send one without (the field may still be hidden).
    if (titleInput.form) titleInput.form.addEventListener('submit', function (e) {
      if (artistInput.value.trim()) return;
      e.preventDefault(); e.stopImmediatePropagation();
      close(); setManual(true, true); status.textContent = 'Add the artist to request it as typed.';
    });
    // After a request is sent: back to one search box.
    results.reset = function () { live.reset(); clear(); setManual(false); status.textContent = ''; };
    return results;
  }
  function pct(v) { return Math.round(v * 100); }
  function clock(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) return '--:--';
    seconds = Math.floor(seconds);
    return Math.floor(seconds / 60) + ':' + ('0' + (seconds % 60)).slice(-2);
  }
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* ignore */ } }
  function lsDel(k) { try { localStorage.removeItem(k); } catch (e) { /* ignore */ } }

  // Full room recovery data is opaque AES-GCM ciphertext in a separate IndexedDB database.
  // localStorage retains only the small signed receipt needed to authenticate a restore.
  var ROOM_DB = 'room-blend-room-state', ROOM_STORE = 'snapshots', roomDbPromise = null;
  function openRoomDb() {
    if (!window.indexedDB) return Promise.resolve(null);
    if (!roomDbPromise) roomDbPromise = new Promise(function (resolve) {
      var req;
      try { req = indexedDB.open(ROOM_DB, 1); } catch (e) { resolve(null); return; }
      req.onupgradeneeded = function () { if (!req.result.objectStoreNames.contains(ROOM_STORE)) req.result.createObjectStore(ROOM_STORE, { keyPath: 'code' }); };
      req.onsuccess = function () {
        var db = req.result;
        // Recovery receipts expire after 30 days by default; discard older ciphertext as well.
        try {
          var tx = db.transaction(ROOM_STORE, 'readwrite'), cursor = tx.objectStore(ROOM_STORE).openCursor(), cutoff = Date.now() - (Math.max(1, Number(C.restoreDays) || 30) + 1) * 86400000;
          cursor.onsuccess = function () {
            var item = cursor.result;
            if (!item) return;
            if (!item.value.savedAt || item.value.savedAt < cutoff) item.delete();
            item.continue();
          };
        } catch (e) { /* storage cleanup is best effort */ }
        resolve(db);
      };
      req.onerror = function () { resolve(null); };
      req.onblocked = function () { resolve(null); };
    });
    return roomDbPromise;
  }
  async function readRoomSnapshot(code) {
    var db = await openRoomDb(); if (!db) return null;
    return new Promise(function (resolve) {
      try {
        var req = db.transaction(ROOM_STORE, 'readonly').objectStore(ROOM_STORE).get(code);
        req.onsuccess = function () { resolve(req.result || null); };
        req.onerror = function () { resolve(null); };
      } catch (e) { resolve(null); }
    });
  }
  async function writeRoomSnapshot(code, snapshot, version) {
    var db = await openRoomDb(); if (!db) return false;
    return new Promise(function (resolve) {
      try {
        var tx = db.transaction(ROOM_STORE, 'readwrite'), store = tx.objectStore(ROOM_STORE), req = store.get(code);
        req.onsuccess = function () {
          // Multiple host tabs can checkpoint the same room. Never let a late, older response overwrite newer state.
          // Only a recent one counts: after a restart the room's version can restart lower than a checkpoint saved before it,
          // and refusing every newer save then left this browser holding old settings for the next restore.
          var r0 = req.result;
          if (r0 && Number(r0.version) > Number(version) && Date.now() - (Number(r0.savedAt) || 0) < 60000) return;
          store.put({ code: code, snapshot: snapshot, version: version, savedAt: Date.now() });
        };
        tx.oncomplete = function () { resolve(true); };
        tx.onerror = tx.onabort = function () { resolve(false); };
      } catch (e) { resolve(false); }
    });
  }
  async function deleteRoomSnapshot(code) {
    var db = await openRoomDb(); if (!db) return;
    return new Promise(function (resolve) {
      try {
        var tx = db.transaction(ROOM_STORE, 'readwrite');
        tx.objectStore(ROOM_STORE).delete(code);
        tx.oncomplete = tx.onerror = tx.onabort = function () { resolve(); };
      } catch (e) { resolve(); }
    });
  }

  // The host's browser keeps the signed receipt plus the latest encrypted state. The key is 'rb-snap-' and not
  // 'rb-host-...', because the landing page treats every 'rb-host-' key as a room to list.
  function readSnap(code) { try { var s = JSON.parse(lsGet('rb-snap-' + code) || 'null'); return s && typeof s.token === 'string' ? s : null; } catch (e) { return null; } }
  function saveSnap(code, st) {
    if (!st || !st.restoreToken) return;
    var next = JSON.stringify({ token: st.restoreToken, version: st.version || 0, name: st.name || '', discoverable: st.discoverable !== false, opts: st.opts || {} });
    if (lsGet('rb-snap-' + code) !== next) lsSet('rb-snap-' + code, next);
  }

  // A listener's picks follow them from room to room (they are kept in this browser, so a server restart cannot lose them).
  function readPrefs() { try { var p = JSON.parse(lsGet('rb-prefs') || 'null'); return p && typeof p === 'object' ? p : null; } catch (e) { return null; } }
  function savePrefs(r) {
    if (!r) return;
    var genres = (r.genres || []).slice(0, 4), artists = (r.artists || []).slice(0, 5), songs = (r.songs || []).slice(0, 5);
    if (!genres.length && !artists.length && !songs.length) return; // never replace a good profile with an empty one
    lsSet('rb-prefs', JSON.stringify({ genres: genres, artists: artists, songs: songs, lookupGenres: true }));
  }
  async function http(method, url, body, headers, keepalive, signal) {
    var r = await fetch(url, { keepalive: !!keepalive, signal: signal, method: method, headers: Object.assign(body ? { 'Content-Type': 'application/json' } : {}, headers || {}), body: body ? JSON.stringify(body) : undefined });
    var data = null; try { data = await r.json(); } catch (e) { /* none */ }
    return { ok: r.ok, status: r.status, data: data };
  }
  // Where an outside search result came from, for its small label. Null for the room's own music.
  function sourceName(x) { return x && x.source === 'deezer' ? 'Deezer' : x && x.source === 'musicbrainz' ? 'MusicBrainz' : null; }
  // Room searches, shared by every search box on the page. Each box waits until typing pauses before calling get(); on top of that:
  // - one live search per box: a new one (or cancel(), on typing again or Escape) aborts the last, and the server then drops its
  //   outside requests instead of spending them on an answer nobody will read;
  // - answers are remembered for five minutes, so going back to an earlier query (deleting a letter, a trailing space) sends nothing.
  var searchMemo = new Map(), SEARCH_MEMO_MS = 5 * 60 * 1000, SEARCH_MEMO_MAX = 60;
  function searchBox() {
    var c = null;
    function cancel() { if (c) c.abort(); c = null; }
    async function get(url, headers) {
      var hit = searchMemo.get(url);
      if (hit && Date.now() - hit.at < SEARCH_MEMO_MS) { cancel(); return hit.r; }
      cancel();
      var mine = c = typeof AbortController === 'function' ? new AbortController() : null;
      var r = await http('GET', url, null, headers || {}, false, mine ? mine.signal : undefined);
      if (c === mine) c = null;
      // Keep only complete answers: a partial one (outside search unavailable) should be asked again next time.
      if (r.ok && r.data && !r.data.lookupUnavailable) {
        searchMemo.delete(url); searchMemo.set(url, { at: Date.now(), r: r });
        if (searchMemo.size > SEARCH_MEMO_MAX) searchMemo.delete(searchMemo.keys().next().value);
      }
      return r;
    }
    return { cancel: cancel, get: get };
  }

  var RS = window.RBSearch;
  // One search result: artwork, a title with a line under it, a badge for what the room is doing with it, and any buttons.
  // tag 'button' makes the whole row the action (request forms, block list); 'div' rows hold buttons of their own.
  function resultRow(o) {
    var art = o.art === undefined ? null : h('span', { class: 'sr-art' + (o.round ? ' round' : ''), 'aria-hidden': 'true' },
      o.art ? [h('img', { src: o.art, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer', onerror: function () { this.remove(); } })] : []); // a cover that fails leaves the plain tile
    var props = { class: (o.cls ? o.cls + ' ' : '') + 'sr-row' + (o.top ? ' sr-top' : '') };
    if (o.tag === 'button') props.type = 'button';
    for (var k in (o.attrs || {})) props[k] = o.attrs[k];
    return h(o.tag || 'div', props, [
      art,
      h('span', { class: 'sr-text' }, [h('span', { class: 'sr-title', text: o.title }), o.meta ? h('span', { class: 'sr-meta', text: o.meta }) : null]),
      o.badge ? h('span', { class: 'sr-badge', text: o.badge }) : null,
    ].concat(o.actions || []));
  }

  // Arrow keys move between the buttons in a results list and back to the search box; Escape closes the list.
  function keyNav(input, container, onEscape) {
    function items() { return [].slice.call(container.querySelectorAll('button:not([disabled])')).filter(function (b) { return b.offsetParent !== null; }); }
    function move(e) {
      if (e.key === 'Escape') { if (onEscape) onEscape(); input.focus(); return; }
      if (['ArrowDown', 'ArrowUp', 'Home', 'End'].indexOf(e.key) < 0) return;
      if (e.target === input && (e.key === 'Home' || e.key === 'End')) return; // the text box keeps Home and End
      var list = items(), next = RS.step(list.indexOf(document.activeElement), list.length, e.key);
      if (!list.length) return;
      e.preventDefault();
      if (next < 0) input.focus(); else list[next].focus();
    }
    input.addEventListener('keydown', move);
    container.addEventListener('keydown', move);
  }

  // Search as you type. Waits a quarter second after the last key; while the new answer loads, shows the earlier one narrowed
  // to what is typed now; an older answer never replaces a newer one. o: query() -> text, url(q), headers(), min,
  // onLoading(q), onResults(data, q, interim), onClear(), onError().
  function liveSearch(o) {
    var box = searchBox(), timer = null, seq = 0, last = null, lastQ = '';
    function cancel() { clearTimeout(timer); seq++; box.cancel(); }
    function changed() {
      cancel();
      var q = o.query(), mine = seq;
      if (RS.norm(q).length < (o.min || 2)) { last = null; lastQ = ''; o.onClear(q); return; }
      var interim = RS.narrow(last, lastQ, q);
      if (interim) o.onResults(interim, q, true); else o.onLoading(q);
      timer = setTimeout(async function () {
        var r;
        try { r = await box.get(o.url(q), o.headers ? o.headers() : {}); }
        catch (e) { if (mine === seq) o.onError(); return; }
        if (mine !== seq) return;
        if (!r.ok || !r.data) { o.onError(); return; }
        last = r.data; lastQ = q;
        o.onResults(r.data, q, false);
      }, RS.DEBOUNCE_MS);
    }
    return { changed: changed, cancel: cancel, reset: function () { cancel(); last = null; lastQ = ''; } };
  }

  // Show an artist's top songs or an album's tracks in place of the results, with a way back. A newer search or a second
  // browse makes an older one drop its answer (container._view counts views).
  async function browse(container, o) {
    var view = container._view = (container._view || 0) + 1;
    var head = h('div', { class: 'sr-browse-head' }, [h('button', { type: 'button', class: 'btn small', text: 'Back', onclick: o.back }), h('strong', { text: o.title })]);
    container.replaceChildren(head, h('p', { class: 'hint', text: 'Loading songs…' }));
    container.hidden = false;
    var r = null;
    try { r = await http('GET', o.url, null, o.headers || {}); } catch (e) { r = null; }
    if (container._view !== view) return;
    var songs = r && r.ok && r.data && Array.isArray(r.data.songs) ? r.data.songs : [];
    container.replaceChildren(head);
    if (!songs.length) { container.appendChild(h('p', { class: 'hint', text: r && r.ok ? 'No songs found.' : 'Could not load these songs. Try again.' })); return; }
    songs.forEach(function (s) { container.appendChild(o.row(s)); });
    var first = container.querySelector('button:not([disabled]):not(.btn)'); if (first && o.focus) first.focus();
  }
  function artistUrl(code, a) { return a && /^dz:\d+$/.test(String(a.id || '')) ? '/api/rooms/' + code + '/search/artist/' + encodeURIComponent(a.id) : null; }
  function albumUrl(code, al) { return al && al.id ? '/api/rooms/' + code + '/search/album/' + encodeURIComponent(al.id) + '?all=1' : null; }
  function copy(text, el) {
    function fb() { el.textContent = 'Select and copy it'; }
    try { navigator.clipboard.writeText(text).then(function () { el.textContent = 'Copied'; setTimeout(function () { el.textContent = 'Copy'; }, 1500); }, fb); } catch (e) { fb(); }
  }
  // The id "All <group>" is stored under: the group's own id when it has one, else its lower-cased name with dashes.
  function groupKey(grp) { return 'any:' + (grp[2] || grp[0].toLowerCase().replace(/\s+/g, '-')); }
  // How a pick reads in a tag. A broad pick shows the group's real name ("all hip hop & r&b"), not its id.
  function gl(g) {
    if (!/^any:/.test(g)) return g;
    var grp = (C.genreGroups || []).filter(function (x) { return groupKey(x) === g; })[0];
    return 'all ' + (grp ? grp[0].toLowerCase() : g.slice(4).replace(/-/g, ' '));
  }
  // What a guest named, as counts only. The host never sees the names themselves.
  function namedLine(g) {
    var a = g.artistCount || 0, n = g.songCount || 0;
    if (!a && !n) return null;
    var parts = []; if (a) parts.push(a + (a === 1 ? ' artist' : ' artists')); if (n) parts.push(n + (n === 1 ? ' song' : ' songs'));
    return h('div', { class: 'hint gnamed', text: 'Named ' + parts.join(' and ') + (g.genres.length ? '' : '. Genres guessed from these.') });
  }
  function tagList(genres) { return genres.map(function (g) { return h('span', { class: 'tag', text: gl(g) }); }); }
  function chipPicker(container, picked, onChange) {
    // Moods and eras lead, the way the big music apps open, then the genres, and the odd styles come last.
    var shortcuts = C.genreAliasGroups || [], lead = shortcuts.filter(function (g) { return g[0] !== 'More styles'; });
    var groups = lead.concat((C.genreGroups || [['Genres', C.genres]]).slice(), shortcuts.filter(function (g) { return lead.indexOf(g) < 0; }));
    var synonyms = C.genreSynonyms || {};
    var search = h('input', { type: 'search', class: 'genre-search', placeholder: 'Search genres, moods, eras, or styles', 'aria-label': 'Search genres, moods, eras, or styles' });
    var status = h('p', { class: 'hint genre-search-status', role: 'status', 'aria-live': 'polite' });
    container.appendChild(h('div', { class: 'genre-search-box' }, [search, status]));
    function sync() {
      Array.prototype.forEach.call(container.querySelectorAll('button'), function (c) {
        var g = c.getAttribute('data-g'), on = picked.indexOf(g) >= 0;
        c.setAttribute('aria-pressed', on ? 'true' : 'false'); c.disabled = !on && picked.length >= 4;
      });
      if (onChange) onChange();
    }
    function chip(g, label) {
      return h('button', { class: 'chip', type: 'button', 'data-g': g, 'aria-pressed': 'false', text: label || g, onclick: function () {
        var i = picked.indexOf(g); if (i >= 0) picked.splice(i, 1); else if (picked.length < 4) picked.push(g); sync();
      } });
    }
    groups.forEach(function (grp) {
      var isAliasGroup = grp === (C.genreAliasGroups || []).filter(function (x) { return x[0] === grp[0]; })[0];
      var all = !isAliasGroup && grp[1].length > 1 && grp[0] !== 'Holiday' ? chip(groupKey(grp), 'All ' + grp[0].toLowerCase()) : null;
      if (all) all.classList.add('chip-all');
      var buttons = (all ? [all] : []).concat(grp[1].map(function (g) { return chip(g); }));
      container.appendChild(h('div', { class: 'chipgroup', 'data-genre-group': grp[0] }, [h('div', { class: 'chipgroup-name', text: grp[0] }), h('div', { class: 'chips' }, buttons), grp[0] === 'Holiday' ? h('div', { class: 'hint', text: 'Holiday songs play only while someone in the room has picked that holiday.' }) : null].filter(Boolean)));
    });
    function filter() {
      var q = search.value.trim().toLowerCase(), shown = 0;
      Array.prototype.forEach.call(container.querySelectorAll('.chipgroup'), function (group) {
        var matches = 0;
        Array.prototype.forEach.call(group.querySelectorAll('button'), function (button) {
          var g = button.getAttribute('data-g'), text = (button.textContent + ' ' + (synonyms[g] || '')).toLowerCase();
          var visible = !q || text.indexOf(q) >= 0;
          button.hidden = !visible; if (visible) matches++;
        });
        group.hidden = !!q && !matches; if (matches) shown += matches;
      });
      status.textContent = q ? (shown ? shown + ' matching genres' : 'No matching genres') : '';
    }
    search.addEventListener('input', filter);
    sync();
    return sync;
  }
  function fitMeters(fits, people) {
    var box = h('div', { class: 'fits' });
    fits.forEach(function (f) {
      var p = people[f.id]; if (!p) return;
      var c = COLORS[p.color % COLORS.length];
      box.appendChild(h('span', { class: 'fit', title: p.name + ': ' + pct(f.fit) + '% fit' }, [
        h('span', { class: 'dot', style: 'background:' + c }),
        h('span', { class: 'meter' }, [h('span', { style: 'width:' + pct(f.fit) + '%;background:' + c })]),
        h('span', { class: 'pct', text: String(pct(f.fit)) }),
      ]));
    });
    return box;
  }
  function spotifySearchUrl(t) { return 'https://open.spotify.com/search/' + encodeURIComponent(t.title + ' ' + t.artist); }
  function setBodyClass() { document.body.style.padding = ''; }

  // ---------- landing ----------
  function codeFrom(text) {
    var t = String(text || '').trim();
    var m = /(?:\/(?:r|host|screen)\/)?\b([A-Za-z0-9]{5})\/?(?:[?#].*)?$/.exec(t);
    return m ? m[1].toUpperCase() : '';
  }
  function landing() {
    var hostRooms = [], guestRooms = [];
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (k.indexOf('rb-host-') === 0) hostRooms.push(k.slice(8));
        else if (k.indexOf('rb-guest-') === 0) guestRooms.push(k.slice(9));
      }
    } catch (e) { /* ignore */ }
    var codeIn = h('input', { class: 'code-input', id: 'join-code', maxlength: '60', placeholder: 'CODE', 'aria-label': 'Room code or link', autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', inputmode: 'text' });
    var msg = h('p', { class: 'hint', role: 'status' });
    var nearby = h('div', { class: 'card', id: 'nearby', hidden: 'hidden' });
    var mine = h('div', { class: 'card', id: 'mine', hidden: 'hidden' });
    app.replaceChildren(h('div', { class: 'wrap' }, [h('div', { class: 'hero' }, [
      h('div', { class: 'acct-bar' }, [
        h('a', { class: 'brand', href: '/', 'aria-label': 'Room Blend home' }, [h('img', { src: '/brand-mark.svg', alt: '' }), h('span', null, ['room ', h('b', { text: 'blend' })])]),
        h('div', { id: 'account-mount', 'data-mode': 'landing' }),
      ]),
      h('h1', { text: 'Music that fits the whole room.' }),
      h('p', { class: 'lead', text: 'Everyone scans a QR code and picks a few genres. Room Blend plays what the room has in common, and takes turns when there is none. No app to install, no accounts for guests.' }),
      h('div', { class: 'cta-row' }, [
        h('button', { class: 'btn primary big', id: 'start-room', type: 'button', text: 'Start a room', onclick: async function () {
          var r = await http('POST', '/api/rooms');
          if (!r.ok) { msg.textContent = (r.data && r.data.error) || 'Could not start a room. Try again in a moment.'; return; }
          lsSet('rb-host-' + r.data.code, r.data.hostKey); lsSet('rb-new-room-' + r.data.code, '1'); location.href = '/host/' + r.data.code;
        } }),
        h('a', { class: 'btn big', href: '/demo', text: 'See how it blends' }),
      ]),
      h('p', { class: 'hint cta-note', text: 'Free. About a minute to set up. Plays from your own music files, YouTube or Spotify.' }),
      h('ol', { class: 'how-line' }, [
        h('li', { text: 'Start a room' }), h('li', { text: 'Friends scan the QR code' }), h('li', { text: 'The music blends' }),
      ]),
      nearby, mine,
      h('form', { class: 'joinline', id: 'join-form' }, [
        h('label', { for: 'join-code', text: 'Got a code?' }),
        codeIn,
        h('button', { class: 'btn', type: 'submit', text: 'Join' }),
        msg,
      ]),
    ])]));

    async function go(code) {
      if (!code) return;
      var r = await http('GET', '/api/rooms/' + code);
      if (!r.ok) { msg.textContent = 'No room with code ' + code + '. Check the letters and try again.'; return; }
      location.href = '/r/' + code;
    }
    $('join-form').addEventListener('submit', function (e) { e.preventDefault(); go(codeFrom(codeIn.value)); });
    codeIn.addEventListener('input', function () {
      var c = codeFrom(codeIn.value);
      if (/^[A-Za-z0-9]{5}$/.test(codeIn.value.trim()) || (codeIn.value.length > 8 && c)) go(c); // joins as soon as the code is complete
    });

    // Rooms on the same Wi-Fi, started by someone who is here now.
    http('GET', '/api/nearby').then(function (r) {
      var rooms = r.ok && r.data ? r.data.rooms : [];
      if (!rooms.length) return;
      nearby.hidden = false;
      nearby.replaceChildren.apply(nearby, [h('h2', { text: 'Playing near you' }), h('p', { class: 'hint', text: 'Rooms on this Wi-Fi. Tap one to join.' })].concat(rooms.map(function (x) {
        return h('a', { class: 'roomlink', href: '/r/' + x.code }, [
          h('span', { class: 'rl-name', text: x.name || 'Room ' + x.code }),
          h('span', { class: 'rl-meta', text: x.people + (x.people === 1 ? ' person' : ' people') + ' · ' + x.code }),
          h('span', { class: 'btn small primary', text: 'Join' }),
        ]);
      })));
    });

    // Rooms this browser already belongs to or runs.
    var codes = hostRooms.map(function (c) { return { c: c, host: true }; }).concat(guestRooms.map(function (c) { return { c: c, host: false }; }));
    Promise.all(codes.map(function (x) {
      return http('GET', '/api/rooms/' + x.c).then(function (r) {
        if (r.ok) return Object.assign({ name: r.data.name }, x);
        // The server forgot a room this browser hosts (restart or redeploy): it still opens, and comes back with its settings.
        var snap = r.status === 404 && x.host ? readSnap(x.c) : null;
        return snap ? Object.assign({ name: snap.name, saved: true }, x) : null;
      });
    })).then(function (list) {
      list = list.filter(Boolean);
      if (!list.length) return;
      mine.hidden = false;
      mine.replaceChildren.apply(mine, [h('h2', { text: 'Your rooms' })].concat(list.map(function (x) {
        return h('a', { class: 'roomlink', href: (x.host ? '/host/' : '/r/') + x.c }, [
          h('span', { class: 'rl-name', text: x.name || 'Room ' + x.c }),
          h('span', { class: 'rl-meta', text: (x.host ? (x.saved ? 'Your saved room' : 'You are the host') : 'You are a guest') + ' · ' + x.c }),
          h('span', { class: 'btn small', text: x.host ? 'Open' : 'Rejoin' }),
        ]);
      })));
    });
  }

  // ---------- host ----------
  function hostView(code) {
    var key = lsGet('rb-host-' + code);
    if (!key) {
      app.replaceChildren(h('div', { class: 'wrap' }, [h('div', { class: 'hero' }, [
        h('h1', { text: 'This browser did not start room ' + code }),
        h('p', { class: 'lead', text: 'Only the browser that started a room can run it. Open the room on that device, or start a new one.' }),
        h('div', { class: 'row' }, [h('a', { class: 'btn primary', href: '/', text: 'Start a new room' })]),
        h('div', { id: 'account-mount', 'data-mode': 'locked', 'data-code': code }),
      ])]));
      return;
    }
    var H = { 'x-host-key': key };
    // For panels in their own files (house picks, house playlists): the shared chip picker and the shared search pieces.
    window.RoomBlendUI = { chipPicker: chipPicker, h: h, http: http, resultRow: resultRow, liveSearch: liveSearch, keyNav: keyNav, browse: browse, artistUrl: artistUrl, albumUrl: albumUrl };
    window.RoomBlendHost = { code: code, headers: H }; // lets the YouTube source reach the shared catalogue as this room's host
    var post = function (p, body) { return http('POST', '/api/rooms/' + code + '/host/' + p, body || {}, H); };
    var joinUrl = (C.publicUrl || location.origin) + '/' + code;
    var S = { st: null, prov: null, reup: 0, srcSig: '', playing: null, status: '', busy: false, extrasBusy: false, tried: {}, paused: false, snapshotTimer: null, snapshotBusy: false, snapshotWantedVersion: -1, snapshotSavedVersion: -1, snapshotEpoch: 0, recovering: false, snapshotUnavailable: false };
    var addPicked = [];
    // A deployment can replace the client code while this host tab remains open. Detect it,
    // but wait for a natural idle gap so reloading never cuts off a song mid-playback.
    var serverBuild = null, updatePending = false;
    function refreshIfSafe() {
      if (updatePending && S.st && !S.st.now && !S.playing && !S.busy && !S.recovering) location.reload();
    }
    async function checkForServerUpdate() {
      try {
        var response = await http('GET', '/version.json');
        var build = response.ok && response.data && response.data.build;
        if (!build) return;
        if (serverBuild === null) serverBuild = build;
        else if (build !== serverBuild) updatePending = true;
        refreshIfSafe();
      } catch (e) { /* transient deploy/network errors; retry on the next poll */ }
    }
    checkForServerUpdate();
    setInterval(checkForServerUpdate, 30000);

    function scheduleRoomSnapshot(version) {
      if (S.snapshotUnavailable || !Number.isFinite(version) || version <= S.snapshotSavedVersion) return;
      S.snapshotWantedVersion = Math.max(S.snapshotWantedVersion, version);
      clearTimeout(S.snapshotTimer);
      S.snapshotTimer = setTimeout(async function () {
        if (S.snapshotBusy) return;
        var epoch = S.snapshotEpoch;
        S.snapshotBusy = true;
        var result = null;
        try {
          result = await http('GET', '/api/rooms/' + code + '/host/snapshot', null, H);
          if (epoch === S.snapshotEpoch && result.ok && result.data && typeof result.data.snapshot === 'string') {
            if (await writeRoomSnapshot(code, result.data.snapshot, result.data.version)) S.snapshotSavedVersion = result.data.version;
            else if (!await openRoomDb()) { S.snapshotUnavailable = true; console.warn('Room recovery is unavailable because IndexedDB could not be opened.'); }
          }
        } catch (e) { /* a later room update or reload will retry */ }
        finally {
          if (epoch === S.snapshotEpoch) {
            S.snapshotBusy = false;
            // If the room changed while this checkpoint was in flight, take one more snapshot.
            if (S.snapshotWantedVersion > S.snapshotSavedVersion) {
              var delay = result && result.ok && result.data && S.snapshotWantedVersion > result.data.version ? 0 : 5000;
              S.snapshotTimer = setTimeout(function () { scheduleRoomSnapshot(S.snapshotWantedVersion); }, delay);
            }
          }
        }
      }, 500);
    }

    app.replaceChildren(h('div', { class: 'wrap' }, []));
    var wrap = app.firstChild;
    wrap.innerHTML =
      '<header class="roomhead">' +
        '<div class="rh-brand"><a class="brand" href="/" aria-label="Room Blend home"><img src="/brand-mark.svg" alt=""><span>room <b>blend</b></span></a><div id="account-mount" data-mode="host" data-code="' + code + '"></div></div>' +
        '<div class="rh-left"><small>Room code</small><div class="roomcode" id="rc"></div>' +
          '<input type="text" id="room-name" class="roomname" maxlength="30" placeholder="Name your room (optional)" aria-label="Room name" autocomplete="off">' +
          '<label class="disc"><input type="checkbox" id="disc"> Show to people on this Wi-Fi so they can tap to join</label><div class="keep-row" id="keep-mount" data-code="' + code + '"></div></div>' +
        '<div class="joinbox"><div id="qr" role="img" aria-label="QR code to join this room"></div><div><small>Friends scan, or open</small><div class="link" id="jl"></div>' +
        '<div class="row" style="margin-top:8px"><button class="btn small" id="jc" type="button">Copy</button><button class="btn small" id="js" type="button" hidden>Share</button>' +
        '<a class="btn small" id="jtv" target="_blank" rel="noopener" title="Open a separate join-code display without music playback">QR screen</a>' +
        '<button class="btn small" id="tv-mode" type="button" aria-pressed="false">TV / cast view</button></div></div></div>' +
      '</header>' +
      '<main class="host">' +
        '<aside class="host-now" aria-label="Now playing">' +
          '<div class="now" id="now"><div class="now-head"><span class="label">Now playing</span><span id="mode-badge" class="badge"><i></i><span id="mode-text">Waiting for guests</span></span></div>' +
          '<h2 class="now-title" id="now-title">Nothing yet</h2><p class="now-artist" id="now-artist">Waiting for the first guest.</p>' +
          '<div class="tags" id="now-genres"></div><p class="why" id="now-why"></p><div class="fits" id="now-fits"></div><p class="why" id="now-votes" style="margin:10px 0 0"></p>' +
          '<div class="controls" style="margin-top:16px"><button class="btn primary" type="button" id="btn-next">Next song</button>' +
          '<button class="btn" type="button" id="btn-pause" hidden>Pause</button></div>' +
          '<p class="now-house" id="now-house"></p><div class="now-next" id="now-next" hidden></div><div class="host-media" id="host-media" hidden><label class="sr" for="host-seek">Seek through the current song</label><input id="host-seek" type="range" min="0" max="0" step="0.1" value="0" aria-label="Seek through the current song"><div class="media-times"><span id="host-time">0:00</span><span id="host-duration">--:--</span></div></div></div>' +
          '<div id="video-slot" class="video-slot"></div>' +
        '</aside>' +
        '<div class="host-main">' +
          '<div class="host-tabbar"><nav class="host-tabs" role="tablist" aria-label="Host controls">' +
            '<button type="button" role="tab" id="tabbtn-queue" data-tab="queue" aria-controls="tab-queue">Up next<span class="tab-count" id="tabcount-queue"></span></button>' +
            '<button type="button" role="tab" id="tabbtn-played" data-tab="played" aria-controls="tab-played">Played</button>' +
            '<button type="button" role="tab" id="tabbtn-music" data-tab="music" aria-controls="tab-music">Music</button>' +
            '<button type="button" role="tab" id="tabbtn-guests" data-tab="guests" aria-controls="tab-guests">Guests<span class="tab-count" id="tabcount-guests"></span></button>' +
            '<button type="button" role="tab" id="tabbtn-settings" data-tab="settings" aria-controls="tab-settings">Settings</button>' +
          '</nav><div class="goto" id="goto-mount"></div></div>' +
          '<section class="tabpanel tab-queue" id="tab-queue" role="tabpanel" aria-labelledby="tabbtn-queue">' +
          '<div class="panel request-panel"><div class="sec-h"><h2>Jukebox requests</h2><span class="meta" id="request-count"></span></div><ol class="queue" id="host-requests"></ol><form class="host-add-song" id="host-request-form" autocomplete="off" aria-label="Add a song"><div class="host-add-heading">Add a song</div><label for="host-request-title">Song</label><input id="host-request-title" maxlength="100" required autocomplete="off" placeholder="Song title"><label for="host-request-artist">Artist</label><input id="host-request-artist" maxlength="100" required autocomplete="off" placeholder="Artist name"><p class="hint host-request-status" id="host-request-search-status" role="status"></p><p class="hint host-request-status" id="host-request-hint" role="status"></p></form></div>' +
          '<div class="panel up-next-panel"><div class="sec-h"><h2>Up next</h2><span class="meta"><span id="q-meta"></span> <button class="btn small" type="button" id="copy-queue">Copy list</button></span></div>' +
          '<p class="overlap" id="overlap"></p><ol class="queue" id="queue"></ol></div>' +
          '</section>' +
          '<section class="tabpanel tab-played" id="tab-played" role="tabpanel" aria-labelledby="tabbtn-played" hidden><div id="played-mount"></div></section>' +
          '<section class="tabpanel tab-music" id="tab-music" role="tabpanel" aria-labelledby="tabbtn-music" hidden>' +
            '<div id="house-mount"></div>' +
            '<div id="sp-music"></div>' +
          '</section>' +
          '<section class="tabpanel tab-guests" id="tab-guests" role="tabpanel" aria-labelledby="tabbtn-guests" hidden>' +
        '<section class="room panel" aria-label="In the room"><div class="sec-h"><h2>In the room</h2><span class="meta" id="room-count"></span></div>' +
          '<ul class="guests" id="guests"></ul>' +
          '<details class="secondary"><summary>Add someone by hand</summary><form class="add" id="add-form" autocomplete="off"><h3>Add someone by hand</h3><div><label for="g-name">Name</label><input type="text" id="g-name" maxlength="20" placeholder="Guest name"></div>' +
          '<fieldset><legend>Favourite genres, up to 4</legend><div class="chips" id="picker"></div></fieldset>' +
          '<div class="row"><button class="btn primary" type="submit">Add to the room</button></div><p class="hint" id="add-hint"></p></form></details>' +
        '</section>' +
          '<details class="panel secondary" id="blocked-panel"><summary>Blocked songs &amp; artists</summary>' +
          '<p class="hint">Blocked items are never played in this room, even when guests request them.</p>' +
          '<div class="block-search"><div class="block-tabs" role="group" aria-label="What to block"><button class="btn small primary" type="button" id="block-mode-artist" aria-pressed="true">Artist</button><button class="btn small" type="button" id="block-mode-song" aria-pressed="false">Song</button></div>' +
          '<label class="hint" id="block-search-label" for="block-search-input">Search for an artist</label><input id="block-search-input" type="search" maxlength="100" autocomplete="off" placeholder="Start typing an artist name…">' +
          '<div id="block-search-results" class="song-suggestions" role="listbox" aria-label="Search results" hidden></div><p class="hint" id="block-search-status" role="status">Select a search result to add it to the blocklist.</p>' +
          '<div class="block-selection" id="block-selection" hidden><div><strong id="block-selection-title"></strong><span id="block-selection-subtitle"></span></div><button class="btn primary small" type="button" id="block-confirm">Block this item</button></div></div>' +
          '<div class="block-list-heading">Currently blocked</div><div id="blocked-list" class="block-list"></div></details>' +
          '</section>' +
          '<section class="tabpanel tab-settings" id="tab-settings" role="tabpanel" aria-labelledby="tabbtn-settings" hidden>' +
            '<div id="share-mount" data-code="' + code + '"></div>' +
            '<div id="recap-mount"></div>' +
          '<details class="panel secondary"><summary>Tuning and request limits</summary>' +
          '<div class="slider"><label for="s-lambda"><span>Protect the least-happy guest</span><output id="o-lambda"></output></label><input type="range" id="s-lambda" min="0" max="100" step="5"><p class="hint">0% chases the room average. 100% only counts whoever likes the song least.</p></div>' +
          '<div class="slider"><label for="s-tau"><span>Blend only above overlap</span><output id="o-tau"></output></label><input type="range" id="s-tau" min="0.2" max="0.9" step="0.05"><p class="hint">Below this, songs rotate between guests instead.</p></div>' +
          '<div class="slider"><label for="s-settle"><span>New guest counts after</span><output id="o-settle"></output></label><input type="range" id="s-settle" min="0" max="30" step="1"><p class="hint">Stops a passer-by from reshuffling the room.</p></div><div class="slider"><label for="s-doze"><span>Keep a guest counted after their phone locks</span><output id="o-doze"></output></label><input type="range" id="s-doze" min="5" max="120" step="5"><p class="hint">A locked phone cannot say it is still here, so it is trusted for this long, then they are dropped until they open the page again.</p></div><div class="slider"><label for="s-request-limit"><span>Outstanding song requests per guest</span><output id="o-request-limit">2 requests</output></label><input type="range" id="s-request-limit" min="1" max="11" step="1" value="2"><p class="hint">Choose a fixed limit, or move all the way right for unlimited requests. Requests currently playing still count.</p></div></details>' +
          '<details class="panel secondary" id="duel-panel"><summary>Duels</summary>' +
          '<p class="hint">Guests with a song waiting can challenge each other on the TV view. The winner’s song moves up the request list; the loser’s never drops.</p>' +
          '<label class="disc"><input type="checkbox" id="duel-on" checked> Allow duels in this room</label>' +
          '<div class="slider"><label for="s-duel-n"><span>Challenges each guest can declare</span><output id="o-duel-n"></output></label><input type="range" id="s-duel-n" min="1" max="6" step="1"></div>' +
          '<div class="slider"><label for="s-duel-w"><span>Per window of</span><output id="o-duel-w"></output></label><input type="range" id="s-duel-w" min="5" max="120" step="5"><p class="hint">Whatever the settings, nobody can be dragged into back-to-back duels, and the ring runs one duel at a time.</p></div>' +
          '<div class="row"><button class="btn small" type="button" id="duel-cancel" hidden>Call off the current duel</button></div></details>' +
          '<details class="panel secondary"><summary>Fairness so far</summary><div class="sec-h"><span class="meta" id="f-meta"></span></div><div id="fairness"></div></details>' +
          '<details class="panel secondary"><summary>Room log</summary><ol class="log" id="log"></ol></details>' +
          '<details class="panel secondary"><summary>Session notes</summary><p class="hint">Copy the notes to share what worked.</p>' +
          '<div class="row" style="margin-top:10px"><button class="btn" type="button" id="copy-notes">Copy session notes</button><span class="hint" id="copy-state" role="status"></span></div>' +
          '<textarea class="notes" id="notes" readonly hidden aria-label="Session notes"></textarea></details>' +
          '</section>' +
        '</div>' +
      '</main>';

    // ---- tabs: Up next / Played / Music / Guests / Settings. The Now playing column beside them never moves, so a video in it keeps playing. ----
    var TABS = ['queue', 'played', 'music', 'guests', 'settings'];
    function showTab(name, focus) {
      if (TABS.indexOf(name) < 0) name = 'queue';
      TABS.forEach(function (t) {
        var b = wrap.querySelector('#tabbtn-' + t), p = wrap.querySelector('#tab-' + t), on = t === name;
        b.setAttribute('aria-selected', on ? 'true' : 'false'); b.tabIndex = on ? 0 : -1; p.hidden = !on;
      });
      try { sessionStorage.setItem('rb-tab-' + code, name); } catch (e) { /* ignore */ }
      if (focus) wrap.querySelector('#tabbtn-' + name).focus();
    }
    wrap.querySelector('.host-tabs').addEventListener('click', function (e) { var b = e.target.closest('[role="tab"]'); if (b) showTab(b.getAttribute('data-tab')); });
    wrap.querySelector('.host-tabs').addEventListener('keydown', function (e) {
      var i = TABS.indexOf((e.target.getAttribute && e.target.getAttribute('data-tab')) || ''), k = e.key;
      if (i < 0) return;
      var next = k === 'ArrowRight' ? (i + 1) % TABS.length : k === 'ArrowLeft' ? (i + TABS.length - 1) % TABS.length : k === 'Home' ? 0 : k === 'End' ? TABS.length - 1 : -1;
      if (next >= 0) { e.preventDefault(); showTab(TABS[next], true); }
    });
    var savedTab = null; try { savedTab = sessionStorage.getItem('rb-tab-' + code); } catch (e) { /* ignore */ }
    showTab(savedTab || 'queue');
    window.RoomBlendTabs = { show: showTab };

    // ---- "Save to playlist" for the song playing now: in the Now playing box, and (subtly) in the TV view's bottom bar. ----
    var SV = window.RoomBlendSave;
    function nowSong() {
      var n = S.st && S.st.now; if (!n || !SV) return [];
      var t = n.track, here = S.playing === t.id, yt = null, media = null;
      try { yt = here && S.prov && S.prov.nowVideo ? S.prov.nowVideo() : null; } catch (e) { /* ignore */ }
      try { media = here && S.prov && S.prov.progress ? S.prov.progress() : null; } catch (e) { /* ignore */ }
      var song = SV.songOf({ title: t.title, artist: t.artist, yt: yt || t.yt, artwork: t.artwork, duration: media && media.duration, genres: t.genres });
      return song ? [song] : [];
    }
    var nowSave = SV ? SV.create({ id: 'now-save', label: '+ Save to playlist', songs: nowSong }) : null;
    if (nowSave) wrap.querySelector('#now .controls').appendChild(nowSave.el);

    // The TV / cast view: a full-screen jukebox display. Backgrounds come from CastScenes (public/castscenes.js).
    var tvCastView = h('div', { class: 'tv-cast', id: 'tv-cast-view', hidden: 'hidden' }, [
      h('div', { class: 'tv-cast-backdrop', 'aria-hidden': 'true' }, [
        h('img', { class: 'tv-cast-blur', id: 'tv-cast-blur', alt: '', hidden: 'hidden' }),
        h('canvas', { class: 'tv-cast-canvas', id: 'tv-cast-canvas' }),
        h('div', { class: 'tv-cast-scrim' }),
      ]),
      h('div', { class: 'tv-cast-guavas', id: 'tv-cast-guavas', 'aria-hidden': 'true' }),
      h('div', { class: 'tv-cast-avatars', id: 'tv-cast-avatars', role: 'group', 'aria-label': 'Guests in the room', hidden: 'hidden' }),
      h('div', { id: 'tv-cast-fight', hidden: 'hidden' }),
      h('header', { class: 'tv-cast-top' }, [
        h('div', { class: 'tv-cast-roomline' }, [
          h('p', { class: 'tv-cast-room', id: 'tv-cast-room', text: 'Now playing' }),
          h('p', { class: 'tv-cast-meta', id: 'tv-cast-meta' }),
        ]),
        h('p', { class: 'tv-cast-clock', id: 'tv-cast-clock', 'aria-hidden': 'true' }),
      ]),
      h('div', { class: 'tv-cast-main' }, [
        h('div', { class: 'tv-cast-art', id: 'tv-cast-art' }, [
          h('img', { id: 'tv-cast-cover', class: 'tv-cast-cover', alt: '', hidden: 'hidden' }),
          h('canvas', { id: 'tv-cast-sleeve', class: 'tv-cast-sleeve', width: '640', height: '640', 'aria-hidden': 'true', hidden: 'hidden' }),
          h('div', { id: 'tv-cast-idle-qr', class: 'tv-cast-idle-qr', role: 'img', 'aria-label': 'QR code to join this room', hidden: 'hidden' }),
        ]),
        h('div', { class: 'tv-cast-info' }, [
          h('p', { class: 'tv-cast-eyebrow', id: 'tv-cast-eyebrow', text: 'Now playing' }),
          h('h1', { id: 'tv-cast-title', text: 'Waiting for the first guest' }),
          h('p', { class: 'tv-cast-artist', id: 'tv-cast-artist' }),
          h('div', { class: 'tags', id: 'tv-cast-genres' }),
          h('div', { class: 'tv-cast-progress', id: 'tv-cast-progress', hidden: 'hidden', role: 'group', 'aria-label': 'Song progress' }, [
            h('div', { class: 'tv-cast-progress-track', role: 'progressbar', 'aria-label': 'Song progress', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': '0' }, [h('div', { id: 'tv-cast-progress-bar' })]),
            h('div', { class: 'tv-cast-times' }, [h('span', { id: 'tv-cast-time', text: '0:00' }), h('span', { id: 'tv-cast-duration', text: '--:--' })]),
          ]),
        ]),
      ]),
      h('aside', { class: 'tv-cast-rail' }, [
        h('div', { class: 'tv-cast-join' }, [
          h('div', { id: 'tv-cast-qr', role: 'img', 'aria-label': 'QR code to join this room' }),
          h('div', { class: 'tv-cast-join-copy' }, [
            h('p', { class: 'tv-cast-label', text: 'Scan to join' }),
            h('p', { class: 'tv-cast-code', id: 'tv-cast-code', text: code }),
            h('p', { class: 'tv-cast-url', id: 'tv-cast-url' }),
          ]),
        ]),
        h('div', { class: 'tv-cast-next-wrap' }, [h('h2', { text: 'Coming up' }), h('ol', { id: 'tv-cast-next', class: 'tv-cast-next' })]),
      ]),
      h('div', { class: 'tv-cast-controls' }, [
        h('button', { class: 'btn tv-cast-next-btn', id: 'tv-cast-guests-btn', type: 'button', 'aria-pressed': 'true', text: 'Guests: on' }),
        h('button', { class: 'btn tv-cast-next-btn', id: 'tv-cast-next-btn', type: 'button', text: 'Next song' }),
        h('button', { class: 'btn tv-cast-exit', id: 'tv-cast-exit', type: 'button', text: 'Exit TV view' }),
      ]),
    ]);
    wrap.appendChild(tvCastView);
    // Little avatars for the guests, who mostly stand still and only wander now and then. They keep clear of the QR code and the video.
    var avatarsOn = lsGet('rb-tv-avatars') !== 'off';   // remembered per browser; on by default
    var castAvatars = window.Avatars ? window.Avatars.create($('tv-cast-avatars'), Object.assign({
      enabled: avatarsOn,
      avoid: function () { return [tvCastView.querySelector('.tv-cast-join'), $('yt-dock')]; },
      // The guest cards also keep off the text column: title, artist, genres and the up-next list.
      spotAvoid: function () { return ['tv-cast-title', 'tv-cast-artist', 'tv-cast-meta', 'tv-cast-genres', 'tv-cast-next', 'tv-cast-art'].map($); },
      reduced: function () { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; },
    }, window.__rbAvatarOptions || {})) : { update: function () {}, layout: function () {}, setEnabled: function () {}, setFight: function () {} };
    // Duels: the overlay on the cast view (round clock, Chaos Cards, move reveal). The fighters' health bars and name tags live on the avatars.
    var castFight = window.FightUI ? window.FightUI.createTV($('tv-cast-fight'), {
      avatars: castAvatars, view: tvCastView,
      color: function (i) { return COLORS[i % COLORS.length]; },
      avatarsVisible: function () { return avatarsOn; },
    }) : { update: function () {} };
    function castEntries(st) {
      var fits = {}, fair = {}, asking = {}, song = st.now ? { id: st.now.track.id, groove: st.now.groove || null } : null;
      (st.requests || []).forEach(function (r) { if (r.guestId) asking[r.guestId] = true; });
      if (st.now) st.now.fits.forEach(function (f) { fits[f.id] = f.fit; });
      st.fairness.forEach(function (f) { fair[f.id] = f; });
      return st.guests.filter(function (g) { return g.status !== 'arriving'; }).map(function (g) {
        var f = fair[g.id] || { avg: 0, songs: 0, own: 0 }, now = fits[g.id], resting = g.status === 'sitting' || !!g.away;
        var stats = [];
        stats.push(['Overall', f.songs ? pct(f.avg) + '% happy over ' + f.songs + (f.songs === 1 ? ' song' : ' songs') : 'Not heard yet']);
        stats.push(['Own turns', String(f.own)]);
        if (st.now) stats.push(['This song', now == null ? 'n/a' : pct(now) + '% fit']);
        if (g.picks) stats.push(['Named', g.artistCount + (g.artistCount === 1 ? ' artist, ' : ' artists, ') + g.songCount + (g.songCount === 1 ? ' song' : ' songs')]);
        return {
          id: g.id, name: g.name, color: COLORS[g.color % COLORS.length], requesting: !!asking[g.id], look: g.look || null, progress: g.progress || null,
          dancing: !!(st.now && st.now.mode === 'request' && st.now.owner === g.id), song: song,
          genres: (g.genres.length ? g.genres : g.inferred || []).map(gl), stats: stats,
          mood: { fit: now == null ? null : now, avg: f.avg, songs: f.songs, trail: f.trail || [], resting: resting, restLabel: g.hostSit ? 'Sat out by the host' : g.away ? 'Stepped away' : 'Sitting this one out' },
        };
      });
    }

    var base = C.publicUrl || location.origin;
    $('rc').textContent = code; $('jl').textContent = joinUrl.replace(/^https?:\/\//, '');
    $('jc').addEventListener('click', function () { copy(joinUrl, $('jc')); });
    $('jtv').setAttribute('href', '/screen/' + code);
    // A plain dark-on-light code scans best from across a room, whatever the background is doing.
    try { $('tv-cast-qr').innerHTML = $('tv-cast-idle-qr').innerHTML = window.QR.svg(joinUrl, { ecc: 'M', dark: '#0b1019', light: '#ffffff', label: 'QR code to join room ' + code }); } catch (e) { $('tv-cast-qr').hidden = true; }
    $('tv-cast-url').textContent = joinUrl.replace(/^https?:\/\//, '');
    var castWake = screenWake();
    function setTvMode(on) {
      document.body.classList.toggle('tv-cast-mode', on);
      castWake.set(on);
      if (!on) document.body.classList.remove('tv-cast-playing');
      tvCastView.hidden = !on;
      if (on) { castAvatars.layout(); castBackdrop.start(); fitCastTitle(); placeCastVideo(); wakeCastControls(); } else castBackdrop.stop();
      $('tv-mode').setAttribute('aria-pressed', on ? 'true' : 'false');
      $('tv-mode').textContent = on ? 'Exit TV view' : 'TV / cast view';
    }
    $('tv-mode').addEventListener('click', function () { setTvMode(!document.body.classList.contains('tv-cast-mode')); });
    $('tv-cast-exit').addEventListener('click', function () { setTvMode(false); });
    function setAvatars(on) {
      avatarsOn = on; lsSet('rb-tv-avatars', on ? 'on' : 'off');
      castAvatars.setEnabled(on);
      if (S.st) castFight.update(S.st.fight || null);
      $('tv-cast-guests-btn').setAttribute('aria-pressed', on ? 'true' : 'false');
      $('tv-cast-guests-btn').textContent = on ? 'Guests: on' : 'Guests: off';
    }
    $('tv-cast-guests-btn').addEventListener('click', function () { setAvatars(!avatarsOn); });
    setAvatars(avatarsOn);
    $('tv-cast-next-btn').addEventListener('click', function () { post('advance'); });
    // Saving from the TV view: a quiet button in the bar that fades with the others. The bar stays while its menu is open.
    var castSave = SV ? SV.create({ id: 'tv-cast-save', label: '+ Save', cls: 'tv-cast-next-btn tv-cast-save', up: true, align: 'right', songs: nowSong,
      onOpen: function () { castSaveOpen = true; wakeCastControls(); }, onClose: function () { castSaveOpen = false; wakeCastControls(); } }) : null;
    var castSaveOpen = false;
    if (castSave) tvCastView.querySelector('.tv-cast-controls').prepend(castSave.el);
    window.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && document.body.classList.contains('tv-cast-mode')) {
        e.preventDefault(); setTvMode(false);
      }
    });
    // The moving background: a new scene and new colours for every song (see public/castscenes.js).
    var CS = window.CastScenes, castReduced = function () { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; };
    var castBackdrop = CS ? CS.create($('tv-cast-canvas'), {
      reduced: castReduced,
      levels: function () { return S.prov && S.prov.levels && document.body.classList.contains('tv-cast-playing') ? S.prov.levels(24) : null; },
      playing: function () { var m = S.prov && S.prov.progress ? S.prov.progress() : null; return !!(S.st && S.st.now && !(m && m.paused)); },
    }) : { setTrack: function () {}, setPalette: function () {}, start: function () {}, stop: function () {} };
    try { window.matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', function () { if (document.body.classList.contains('tv-cast-mode')) { castBackdrop.stop(); castBackdrop.start(); } }); } catch (e) { /* old browsers */ }
    function setCastColours(P) {
      var v = tvCastView.style;
      v.setProperty('--cast-a', P.a); v.setProperty('--cast-b', P.b); v.setProperty('--cast-c', P.c); v.setProperty('--cast-bg', P.bg);
    }
    // The song title gets as big as it can while fitting in two lines (three for very long titles), never cut off with an ellipsis.
    var fitKey = '';
    function fitCastTitle() {
      var el = $('tv-cast-title'); if (!document.body.classList.contains('tv-cast-mode') || !el.clientWidth) return;
      var k = el.textContent + '|' + el.clientWidth + '|' + window.innerHeight;
      if (k === fitKey && el.style.fontSize) return;
      fitKey = k;
      var vw = window.innerWidth, max = Math.min(120, Math.max(40, vw * 0.058)), min = Math.max(22, vw * 0.022), size = max;
      el.style.fontSize = size + 'px';
      var lines = function () { return Math.round(el.scrollHeight / (parseFloat(getComputedStyle(el).lineHeight) || size)); };
      while (size > min && (lines() > 2 || el.scrollWidth > el.clientWidth + 1)) { size = Math.max(min, size - 3); el.style.fontSize = size + 'px'; }
      el.classList.toggle('is-squeezed', lines() > 2);
    }
    window.addEventListener('resize', function () { fitCastTitle(); placeCastVideo(); });
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { fitCastTitle(); });
    // YouTube must stay visible while it plays: on the TV the video takes the artwork's place.
    function placeCastVideo() {
      var dock = $('yt-dock'), on = !!dock && document.body.classList.contains('tv-cast-mode') && dock.style.display !== 'none' && !dock.hidden && !!$('yt-holder');
      document.body.classList.toggle('tv-cast-video', on);
      if (!on) return;
      var r = $('tv-cast-art').getBoundingClientRect(), b = document.body.style;
      b.setProperty('--yt-top', r.top + 'px'); b.setProperty('--yt-left', r.left + 'px'); b.setProperty('--yt-width', r.width + 'px');
    }
    // The host's buttons fade away when the mouse is still, so the TV is all music.
    var controlsTimer = null;
    function wakeCastControls() {
      tvCastView.classList.add('is-awake'); clearTimeout(controlsTimer);
      if (castSaveOpen) return; // stays up while the host picks a playlist
      controlsTimer = setTimeout(function () { tvCastView.classList.remove('is-awake'); }, 3500);
    }
    ['pointermove', 'pointerdown', 'keydown'].forEach(function (ev) { tvCastView.addEventListener(ev, wakeCastControls); });
    tvCastView.addEventListener('focusin', wakeCastControls);
    function castClock() { var d = new Date(); $('tv-cast-clock').textContent = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); }
    castClock(); setInterval(castClock, 15000);
    var castCoverKey = null;
    // A song's picture: its artwork when there is some, otherwise a sleeve drawn for it. The background takes its colours.
    function castShowArt(track) {
      var key = track ? (track.id || track.title + '|' + track.artist) : 'idle';
      var cover = $('tv-cast-cover'), sleeve = $('tv-cast-sleeve'), blur = $('tv-cast-blur'), url = track ? castArtwork(track) : '';
      var idle = !track;
      $('tv-cast-idle-qr').hidden = !idle;
      tvCastView.classList.toggle('is-idle', idle);
      var P = CS ? CS.palette(track || { id: 'idle:' + code }) : null, holiday = CS && track ? CS.holidayOf(track) : '';
      if (key === castCoverKey && (!url || cover.getAttribute('src') === url)) return;
      castCoverKey = key;
      // A holiday song dresses the whole screen for the holiday: its own scenes, colours and a touch of trim (app.css).
      tvCastView.classList.toggle('is-christmas', holiday === 'christmas');
      tvCastView.classList.toggle('is-halloween', holiday === 'halloween');
      if (P) { setCastColours(P); castBackdrop.setTrack(key, P, holiday); }
      cover.hidden = sleeve.hidden = blur.hidden = true;
      if (idle) return;
      if (url) {
        cover.onload = function () { if (castCoverKey === key) cover.hidden = false; };
        cover.onerror = function () { if (castCoverKey === key) { cover.hidden = blur.hidden = true; drawSleeve(); } };
        cover.src = url; blur.src = url; blur.hidden = false;
        // Colours from the artwork, when its host lets the page read the pixels (a separate request, so a refusal never hides the cover).
        if (CS && !holiday) {   // holiday colours stay, whatever the cover looks like
          var probe = new Image(); probe.crossOrigin = 'anonymous';
          probe.onload = function () { var fromArt = castCoverKey === key && CS.fromImage(probe); if (fromArt) { setCastColours(fromArt); castBackdrop.setPalette(fromArt); } };
          probe.src = url;
        }
      } else { cover.removeAttribute('src'); blur.removeAttribute('src'); drawSleeve(); }
      function drawSleeve() { if (CS) { CS.cover(sleeve, track, P); sleeve.hidden = false; } }
    }
    if (navigator.share) {
      $('js').hidden = false;
      $('js').addEventListener('click', function () { navigator.share({ title: ($('room-name').value || 'Room ' + code) + ' on Room Blend', text: 'Join the music. Pick your genres and it fits everyone.', url: joinUrl }).catch(function () { /* dismissed */ }); });
    }
    try { $('qr').innerHTML = window.QR.svg(joinUrl, { ecc: 'M', label: 'QR code to join room ' + code }); } catch (e) { $('qr').hidden = true; }
    var nameTimer = null;
    $('room-name').addEventListener('input', function () { clearTimeout(nameTimer); nameTimer = setTimeout(function () { post('room', { name: $('room-name').value }); }, 400); });
    $('disc').addEventListener('change', function () { post('room', { discoverable: $('disc').checked }); });

    chipPicker($('picker'), addPicked);
    $('add-form').addEventListener('submit', async function (e) {
      e.preventDefault();
      if (!addPicked.length) { $('add-hint').textContent = 'Pick at least one genre first.'; return; }
      var r = await post('guests', { name: $('g-name').value, genres: addPicked.slice() });
      if (!r.ok) { $('add-hint').textContent = 'Could not add them.'; return; }
      addPicked.length = 0; $('g-name').value = ''; $('add-hint').textContent = '';
      Array.prototype.forEach.call($('picker').querySelectorAll('button'), function (c) { c.setAttribute('aria-pressed', 'false'); c.disabled = false; });
    });
    songAutocomplete(code, $('host-request-title'), $('host-request-artist'), $('host-request-search-status'), H, function () { $('host-request-form').requestSubmit(); });
    $('host-request-artist').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); $('host-request-form').requestSubmit(); }
    });
    $('host-request-form').addEventListener('submit', async function (e) { e.preventDefault(); var result = await post('requests', { title: $('host-request-title').value, artist: $('host-request-artist').value }); $('host-request-hint').textContent = result.ok ? 'Added to the jukebox.' : (result.data && result.data.error) || 'Could not add that request.'; if (result.ok) { $('host-request-title').value = ''; $('host-request-artist').value = ''; $('host-request-search-status').textContent = ''; $('host-request-form').querySelector('.song-suggestions').reset(); } });
    $('btn-next').addEventListener('click', function () { post('advance'); });
    $('btn-pause').addEventListener('click', function () {
      if (S.paused) { S.prov.resume(); S.paused = false; $('btn-pause').textContent = 'Pause'; post('player', { event: 'pause-state', paused: false }); }
      else { S.prov.pause(); S.paused = true; $('btn-pause').textContent = 'Resume'; post('player', { event: 'pause-state', paused: true }); }
    });
    $('host-seek').addEventListener('input', function () { $('host-time').textContent = clock(Number(this.value)); });
    $('host-seek').addEventListener('change', function () { if (S.prov && S.prov.seek) S.prov.seek(Number(this.value)); });
    function slider(id, key, scale) {
      $(id).addEventListener('input', function () { outputs(Object.assign({}, S.st && S.st.opts, (function () { var o = {}; o[key] = Number($(id).value) / scale; return o; })())); });
      $(id).addEventListener('change', function () { var o = {}; o[key] = Number($(id).value) / scale; post('opts', o); });
    }
    function outputs(o) { $('o-lambda').textContent = pct(o.lambda) + '%'; $('o-tau').textContent = Number(o.tau).toFixed(2); $('o-settle').textContent = o.settle + ' s'; if ($('o-doze')) $('o-doze').textContent = (o.doze || 30) + ' min'; }
    slider('s-lambda', 'lambda', 100); slider('s-tau', 'tau', 1); slider('s-settle', 'settle', 1); slider('s-doze', 'doze', 1);
    function requestLimitValue() { var value = Number($('s-request-limit').value); return value === 11 ? 0 : value; }
    function requestLimitLabel(value) { return value === 0 ? 'Unlimited' : value + (value === 1 ? ' request' : ' requests'); }
    $('s-request-limit').addEventListener('input', function () { $('o-request-limit').textContent = requestLimitLabel(requestLimitValue()); });
    $('s-request-limit').addEventListener('change', function () { post('opts', { requestLimit: requestLimitValue() }); });
    // Duel settings: on or off, how many challenges a guest may declare, and how long the window is.
    function duelOutputs(n, w) { $('o-duel-n').textContent = n + (n === 1 ? ' challenge' : ' challenges'); $('o-duel-w').textContent = w + ' min'; }
    function duelSettings(st) {
      var o = st.fightOpts || {}, n = o.perWindow || 2, w = o.windowMin || 15;
      $('duel-on').checked = o.enabled !== false;
      if (document.activeElement !== $('s-duel-n')) $('s-duel-n').value = n;
      if (document.activeElement !== $('s-duel-w')) $('s-duel-w').value = w;
      duelOutputs(n, w);
      $('s-duel-n').disabled = $('s-duel-w').disabled = o.enabled === false;
      $('duel-cancel').hidden = !(st.fight && st.fight.phase !== 'over' && st.fight.phase !== 'finish');   // a decided duel cannot be called off
    }
    $('duel-on').addEventListener('change', function () { post('fights', { enabled: this.checked }); });
    [['s-duel-n', 'perWindow'], ['s-duel-w', 'windowMin']].forEach(function (p) {
      $(p[0]).addEventListener('input', function () { duelOutputs(Number($('s-duel-n').value), Number($('s-duel-w').value)); });
      $(p[0]).addEventListener('change', function () { var o = {}; o[p[1]] = Number($(p[0]).value); post('fights', o); });
    });
    $('duel-cancel').addEventListener('click', function () { post('fights', { cancel: true }); });
    var blockMode = 'artist', blockSelection = null;
    function clearBlockSelection() { blockSelection = null; $('block-selection').hidden = true; }
    function blockStatus(text) { $('block-search-status').textContent = text; }
    function blockClear() { var results = $('block-search-results'); results._view = (results._view || 0) + 1; results.replaceChildren(); results.hidden = true; }
    function chooseBlock(selection, title, subtitle) {
      blockSelection = selection; blockClear();
      $('block-selection-title').textContent = title; $('block-selection-subtitle').textContent = subtitle;
      $('block-selection').hidden = false; blockStatus('Confirm to add this exclusion.');
    }
    function blockSongRow(item) {
      return resultRow({ tag: 'button', cls: 'song-suggestion', art: item.artwork || '', title: item.title, meta: RS.songMeta(item), badge: RS.stateLabel(item),
        attrs: { role: 'option', onclick: function () { chooseBlock({ type: 'song', title: item.title, artist: item.artist }, item.title, item.artist); } } });
    }
    var blockLive = liveSearch({
      min: 3,
      query: function () { return $('block-search-input').value.trim(); },
      url: function (q) { var params = new URLSearchParams(); if (blockMode === 'artist') params.set('q', q); else params.set('title', q); return '/api/rooms/' + code + '/search?' + params.toString(); },
      headers: function () { return H; },
      onClear: function () { clearBlockSelection(); blockClear(); blockStatus('Type at least 3 characters to search.'); },
      onLoading: function () { clearBlockSelection(); blockClear(); blockStatus('Searching…'); },
      onError: function () { blockStatus('Search is temporarily unavailable. Try again.'); },
      onResults: function (data, q, interim) {
        var mode = blockMode, items = (mode === 'artist' ? data.artists : data.songs) || [], results = $('block-search-results');
        blockClear();
        if (!items.length) { if (!interim) blockStatus(data.lookupUnavailable ? 'Music search is unavailable right now.' : 'No matches found. Try another search.'); return; }
        results.hidden = false;
        items.slice(0, 8).forEach(function (item) {
          if (mode === 'song') { results.appendChild(blockSongRow(item)); return; }
          var url = artistUrl(code, item);
          results.appendChild(resultRow({ tag: 'button', cls: 'song-suggestion', art: item.artwork || '', round: true, title: item.name,
            meta: item.disambiguation || (item.songs ? item.songs + (item.songs === 1 ? ' song in this room' : ' songs in this room') : 'Artist'),
            attrs: { role: 'option', onclick: function () { chooseBlock({ type: 'artist', artist: item.name }, item.name, item.disambiguation || 'Artist'); } } }));
          if (url && !interim) results.lastChild.insertAdjacentElement('afterend', h('button', { type: 'button', class: 'btn small sr-more', text: 'Block one of ' + item.name + '’s songs instead', onclick: function () {
            browse(results, { title: item.name, url: url, headers: H, focus: true, row: blockSongRow, back: function () { blockLive.changed(); } });
          } }));
        });
        blockStatus(interim ? 'Looking for more…' : 'Choose the correct match from the results.');
      },
    });
    function setBlockMode(mode) {
      blockLive.reset(); blockMode = mode; clearBlockSelection(); $('block-search-input').value = ''; blockClear();
      blockStatus(mode === 'artist' ? 'Search and select the artist you want to exclude.' : 'Search and select the exact song you want to exclude.');
      $('block-search-label').textContent = mode === 'artist' ? 'Search for an artist' : 'Search for a song';
      $('block-search-input').placeholder = mode === 'artist' ? 'Start typing an artist name…' : 'Start typing a song title…';
      $('block-mode-artist').classList.toggle('primary', mode === 'artist'); $('block-mode-song').classList.toggle('primary', mode === 'song');
      $('block-mode-artist').setAttribute('aria-pressed', String(mode === 'artist')); $('block-mode-song').setAttribute('aria-pressed', String(mode === 'song'));
    }
    $('block-mode-artist').addEventListener('click', function () { setBlockMode('artist'); });
    $('block-mode-song').addEventListener('click', function () { setBlockMode('song'); });
    $('block-search-input').addEventListener('input', blockLive.changed);
    keyNav($('block-search-input'), $('block-search-results'), function () { blockLive.cancel(); blockClear(); clearBlockSelection(); });
    $('block-confirm').addEventListener('click', async function () {
      if (!blockSelection) return;
      var selected = blockSelection, result = await post('blocks', selected);
      $('block-search-status').textContent = result.ok ? 'Added to the blocklist.' : (result.data && result.data.error) || 'Could not add this exclusion.';
      if (result.ok) { $('block-search-input').value = ''; clearBlockSelection(); $('block-search-results').hidden = true; }
    });
    $('copy-queue').addEventListener('click', function () {
      var st = S.st, lines = [];
      if (st && st.now) lines.push('Now: ' + st.now.track.title + ' - ' + st.now.track.artist);
      if (st) st.queue.forEach(function (q, i) { lines.push((i + 1) + '. ' + q.track.title + ' - ' + q.track.artist); });
      if (!lines.length) { $('copy-state').textContent = 'Nothing to copy yet.'; return; }
      var text = lines.join('\n');
      function fb() { $('notes').value = text; $('notes').hidden = false; $('notes').select(); $('copy-state').textContent = 'Select and copy the list below.'; }
      try { navigator.clipboard.writeText(text).then(function () { $('copy-state').textContent = 'Queue copied.'; }, fb); } catch (e) { fb(); }
    });
    $('copy-notes').addEventListener('click', function () {
      var text = notesText(S.st);
      function fb() { $('notes').value = text; $('notes').hidden = false; $('notes').select(); $('copy-state').textContent = 'Select and copy the notes below.'; }
      try { navigator.clipboard.writeText(text).then(function () { $('copy-state').textContent = 'Copied.'; $('notes').hidden = true; }, fb); } catch (e) { fb(); }
    });

    function notesText(st) {
      if (!st) return '';
      var names = {}; st.guests.forEach(function (g) { names[g.id] = g.name; });
      var lines = ['Room Blend session ' + code,
        'Settings: protect least-happy ' + pct(st.opts.lambda) + '%, blend threshold ' + st.opts.tau.toFixed(2) + ', settle ' + st.opts.settle + ' s',
        'Guests: ' + (st.guests.length ? st.guests.map(function (g) { return g.name + ' (' + (g.genres.length ? g.genres : g.inferred || []).map(gl).join(', ') + ')'; }).join('; ') : 'none'), 'Played:'];
      st.history.forEach(function (x, i) {
        lines.push((i + 1) + '. ' + x.track.title + ' - ' + x.track.artist + ' | ' + x.mode + (x.owner && names[x.owner] ? ' (' + names[x.owner] + ')' : '') + ' | room ' + pct(x.room) + ' | ' +
          x.fits.filter(function (f) { return names[f.id]; }).map(function (f) { return names[f.id] + ' ' + pct(f.fit) + '%'; }).join(', ') +
          (x.votes && (x.votes.up || x.votes.down) ? ' | guests: ' + x.votes.up + ' good, ' + x.votes.down + ' bad' : ''));
      });
      return lines.join('\n');
    }

    // Free hosts (Render) put an idle server to sleep after 15 minutes and forget live rooms. A light request from the host page every 5 minutes keeps it awake while a room is open.
    setInterval(function () { try { fetch('/healthz', { cache: 'no-store' }).catch(function () {}); } catch (e) { /* ignore */ } }, 300000);

    // ----- music source (provider) -----
    var Pv = window.Providers;
    var ctx = {
      code: code, genres: C.genres,
      st: function () { return S.st; },
      rerender: function () { renderSource(); },
      status: function (m) { S.status = m; renderSource(); },
      ended: function () { var n = S.st && S.st.now; var genres = n && n.mode === 'request' && window.GenreMap ? window.GenreMap.classifyAll(n.track.title, 2) : []; post('player', { event: 'ended', trackId: S.playing, genres: genres }); },
      uploadLibrary: function (provider, label, tracks, refresh) { return post('library', { provider: provider, label: label, tracks: tracks, refresh: !!refresh }); },
      clearLibrary: function () { return http('DELETE', '/api/rooms/' + code + '/host/library', null, H); },
      changed: function () { S.playing = null; maybePlay(); maybeExtras(); },
    };
    // A new host starts on YouTube: it needs no account and no setup (one press of Start, because browsers only play sound after a click).
    S.prov = Pv.get(lsGet('rb-source') || 'youtube');

    function choose(id) {
      var prev = S.prov, next = Pv.get(id);
      if (prev === next) return;
      try { prev.stop(); } catch (e) { /* ignore */ }
      S.prov = next; S.status = ''; S.playing = null; S.reup = 0; S.tried = {};
      if (prev.pool) post('extras', { reset: true });
      lsSet('rb-source', id);
      if (next.kind !== 'library' && S.st && S.st.source && S.st.source.kind === 'library') ctx.clearLibrary();
      if (next.kind === 'library' && next.activate) next.activate(ctx);
      renderSource();
    }

    // The next thing the host needs to do, shown in the Now playing card until music plays: start or set up the music source,
    // then invite friends (or give the room house music). Nothing shows once the room is under way.
    var nextSig = '';
    function renderNext(st) {
      var box = $('now-next'); if (!box || !S.prov) return;
      var P = S.prov, ready = !!(P.ready() || (P.kind === 'manual' && !!lsGet('rb-source')));
      var house = st.house || {}, guests = (st.guests || []).length, hasHouse = !!house.enabled;
      // A source that needs only one press (start YouTube; reopen the music folder after a reload) offers that press here.
      var one = !ready ? ['yt-start', 'loc-reopen'].map(function (id) { return document.getElementById(id); }).filter(Boolean)[0] : null;
      var step = !ready ? (one ? 'start' : 'setup') : !guests && !hasHouse ? 'invite' : '';
      var sig = step + '|' + P.name + '|' + (one ? one.id + one.textContent + one.disabled : '');
      if (sig === nextSig) return; nextSig = sig;
      box.replaceChildren(); box.hidden = !step;
      function openSource() {
        if (window.RoomBlendTabs) window.RoomBlendTabs.show('music');
        var d = document.querySelector('#sp details.source-settings'); if (d) { d.open = true; d.scrollIntoView({ block: 'start', behavior: 'smooth' }); }
      }
      if (step === 'start') {
        var said = one.id === 'yt-start' ? P.name + ' is ready, no setup needed. Start it to play music in this tab.' : 'Your browser needs one click to open the music folder again.';
        box.append(h('p', { text: said }), h('div', { class: 'row' }, [
          h('button', { class: 'btn primary', type: 'button', id: 'next-start', text: one.disabled ? 'Starting…' : one.textContent, onclick: function () { var b = document.getElementById(one.id); if (b) b.click(); } }),
          h('button', { class: 'btn small', type: 'button', id: 'next-source', text: 'Use another source', onclick: openSource }),
        ]));
      } else if (step === 'setup') {
        box.append(h('p', { text: P.name + ' needs setting up before music can play here.' }), h('div', { class: 'row' }, [
          h('button', { class: 'btn primary', type: 'button', id: 'next-source', text: 'Set up the music', onclick: openSource }),
        ]));
      } else if (step === 'invite') {
        box.append(h('p', { text: 'Invite friends: they scan the code at the top or open the link, then pick what they like. Or start the music now with a playlist.' }), h('div', { class: 'row' }, [
          h('button', { class: 'btn primary', type: 'button', id: 'next-invite', text: 'Copy invite link', onclick: function () { var c = $('jc'); if (c) c.click(); } }),
          h('button', { class: 'btn small', type: 'button', id: 'next-house', text: 'Play a playlist', onclick: function () { if (window.RoomBlendTabs) window.RoomBlendTabs.show('music'); var d = $('house'); if (d) d.scrollIntoView({ block: 'start', behavior: 'smooth' }); } }),
        ]));
      }
    }

    function renderSource() {
      var box = $('sp') || h('div', { id: 'sp', class: 'sp panel' }), P = S.prov;
      var picker = h('div', { class: 'srcs', role: 'group', 'aria-label': 'Music source' }, Pv.list.map(function (x) {
        return h('button', { class: 'src', type: 'button', 'data-src': x.id, 'aria-pressed': x === P ? 'true' : 'false', title: x.blurb, onclick: function () { choose(x.id); } }, [
          h('span', { class: 'src-name', text: x.name }), h('span', { class: 'src-blurb', text: x.blurb }),
        ]);
      }));
      var body = h('div', { class: 'srcbody', id: 'sp-body' }, [P.render(ctx)]);
      var sourceReady = P.ready() || (P.kind === 'manual' && !!lsGet('rb-source'));
      // Open while setup is needed; once ready, stay as the host left it (a rebuild must not snap it shut under them).
      var prevSettings = box.querySelector('details.source-settings');
      var settings = h('details', { class: 'source-settings', 'data-ready': sourceReady ? '1' : '0' });
      settings.open = !sourceReady || !!(prevSettings && prevSettings.getAttribute('data-ready') === '1' && prevSettings.open);
      settings.appendChild(h('summary', { class: 'source-summary' }, [
        h('span', { text: 'Music source' }), h('strong', { text: P.name }),
        h('span', { class: 'source-state', text: sourceReady ? 'Ready' : 'Setup needed' }),
      ]));
      settings.appendChild(picker); settings.appendChild(body);
      box.replaceChildren.apply(box, [settings].concat(S.status ? [h('p', { class: 'hint', role: 'status', id: 'sp-status', text: S.status })] : []));
      // The source lives in the Music tab; what still needs doing shows as the next step in the Now playing card.
      var home = $('sp-music');
      if (home && box.parentNode !== home) home.appendChild(box);
      if (S.st) renderNext(S.st);
      $('btn-pause').hidden = !P.ready();
    }

    var castEffectTrackId = null, guavaTrackId = null, guavaTimer = null;
    function stopGuavas() {
      if (guavaTimer) { clearInterval(guavaTimer); guavaTimer = null; }
      guavaTrackId = null;
      var layer = $('tv-cast-guavas');
      if (layer) layer.replaceChildren();
    }
    function triggerGuavas(trackId) {
      stopGuavas();
      var layer = $('tv-cast-guavas');
      if (!layer || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      guavaTrackId = trackId;
      function dropGuava(stagger) {
        // A steady stream keeps fruit falling for the whole song without accumulating old nodes.
        var fruit = h('span', { class: 'tv-cast-guava' }, [h('i')]);
        fruit.style.left = (2 + Math.random() * 96) + '%';
        fruit.style.animationDuration = (4.2 + Math.random() * 2.8) + 's';
        fruit.style.animationDelay = stagger ? (-Math.random() * 2.4) + 's' : '0s';
        fruit.style.setProperty('--guava-turn', (Math.random() * 100 - 50) + 'deg');
        fruit.addEventListener('animationend', function () { this.remove(); });
        layer.appendChild(fruit);
      }
      for (var i = 0; i < 12; i++) dropGuava(true);
      guavaTimer = setInterval(function () {
        if (guavaTrackId !== trackId || !document.getElementById('tv-cast-guavas')) { stopGuavas(); return; }
        dropGuava(false);
      }, 420);
    }
    function castArtwork(track) {
      var url = track && (track.artwork || (SP && SP.artworkFor ? SP.artworkFor(track) : ''));
      if (!url) return '';
      try { var parsed = new URL(url); return parsed.protocol === 'https:' && !parsed.username && !parsed.password && parsed.hostname && parsed.href.length <= 2048 ? parsed.href : ''; } catch (e) { return ''; }
    }
    function updateMedia() {
      var P = S.prov, media = P && P.progress ? P.progress() : null;
      var current = media && Number.isFinite(media.currentTime) ? Math.max(0, media.currentTime) : 0;
      var duration = media && Number.isFinite(media.duration) && media.duration > 0 ? media.duration : 0;
      var canSeek = !!(duration && P.canSeek && P.canSeek());
      $('host-media').hidden = !canSeek;
      if (canSeek) {
        var seek = $('host-seek');
        seek.max = String(duration);
        if (document.activeElement !== seek) seek.value = String(Math.min(current, duration));
        $('host-time').textContent = clock(document.activeElement === seek ? Number(seek.value) : current);
        $('host-duration').textContent = clock(duration);
      }
      var castProgress = $('tv-cast-progress');
      castProgress.hidden = !duration;
      if (duration) {
        var percent = Math.max(0, Math.min(100, current / duration * 100));
        $('tv-cast-progress-bar').style.width = percent + '%';
        var track = castProgress.querySelector('[role="progressbar"]');
        track.setAttribute('aria-valuenow', String(Math.round(percent)));
        $('tv-cast-time').textContent = clock(current);
        $('tv-cast-duration').textContent = clock(duration);
      }
      if (document.body.classList.contains('tv-cast-mode')) placeCastVideo();
    }
    setInterval(updateMedia, 100);

    function trackFor(st) {
      var t = st.now.track;
      return Object.assign({}, t, { nativeId: st.source && st.source.kind === 'library' ? t.id.slice(1) : t.id, request: st.now.mode === 'request' });
    }
    async function maybePlay() {
      var st = S.st, P = S.prov;
      if (!st || !st.now || !P.ready() || S.playing === st.now.track.id) return;
      var src = st.source || { kind: 'curated' };
      if (P.kind === 'library' ? !(src.kind === 'library' && src.provider === P.id) : src.kind !== 'curated') return;
      var track = trackFor(st);
      S.playing = track.id;
      var r = await P.play(track);
      if (S.playing !== track.id) return;
      if (r === null) { S.status = P.lastError ? P.lastError() : 'That song could not be played, so it was skipped.'; renderSource(); post('player', { event: 'unplayable', reason: P.lastReason ? P.lastReason() : '', trackId: track.id }); return; }
      if (!r) { S.playing = null; S.status = P.lastError ? P.lastError() : 'Could not start playback.'; renderSource(); }
      else {
        // Trigger visual effects only after the provider confirms playback; selected-but-unplayable
        // tracks must not produce a guava shower before being skipped.
        if (castEffectTrackId !== track.id) {
          castEffectTrackId = track.id;
          if (window.Avatars && window.Avatars.isWeenArtist(track.artist)) triggerGuavas(track.id);
          else stopGuavas();
        }
        if (track.artwork && S.st && S.st.now && S.st.now.track.id === track.id) { S.st.now.track.artwork = track.artwork; render(S.st); }
        if (S.status) { S.status = ''; renderSource(); }
        skipIfTooLong(P, track);
      }
    }
    // Any source can hand us a track far too long for a jukebox (a 22-minute album cut, a 40-minute set). The length is only
    // known once it plays, so look for a few seconds and move on if it is over the limit.
    function skipIfTooLong(P, track) {
      var M = window.Match, tries = 0;
      if (!M || !P.progress) { reportPlayed(P, track, 0); return; }
      (function look() {
        if (S.playing !== track.id) return;
        var media = null; try { media = P.progress(); } catch (e) { /* ignore */ }
        var len = media && Number.isFinite(media.duration) ? media.duration : 0;
        if (M.tooLong(len)) {
          try { P.pause(); } catch (e) { /* ignore */ }
          S.status = '"' + track.title + '" runs ' + Math.round(len / 60) + ' minutes, too long for the jukebox, so it was skipped.';
          renderSource(); post('player', { event: 'unplayable', reason: 'too-long', trackId: track.id });
        } else if (!(len > 0) && ++tries < 10) setTimeout(look, 1000);
        else reportPlayed(P, track, len);
      })();
    }
    // Tell the room which video is playing for this song and how long it runs, so the Played list can save or replay it as heard.
    function reportPlayed(P, track, len) {
      var yt = null; try { yt = P.nowVideo ? P.nowVideo() : null; } catch (e) { /* ignore */ }
      if (yt || len > 0) post('player', { event: 'video', trackId: track.id, yt: yt || undefined, duration: len > 0 ? Math.round(len) : undefined });
    }

    // A decade picked next to styles narrows them rather than adding the styles of its day (as Engine.genrePicks on the server).
    function genrePicks(picks) {
      var eras = C.eras || [], g = picks.filter(function (x) { return eras.indexOf(x) < 0; });
      return g.length ? g : picks;
    }
    // Genres the guests picked (broad picks spread out), so a search can prefer songs two of them can share.
    function partnersOf(st) {
      var out = [];
      function add(x) { if (out.indexOf(x) < 0) out.push(x); }
      (st.guests || []).forEach(function (g) {
        genrePicks(g.genres || []).forEach(function (p) {
          var grp = /^any:/.test(p) ? (C.genreGroups || []).filter(function (x) { return groupKey(x) === p; })[0] : null;
          (grp ? grp[1] : (C.genreLegacy && C.genreLegacy[p]) || (C.genreAliases && C.genreAliases[p]) || [p]).forEach(add);
        });
      });
      return out;
    }

    // Date the songs the room just learned about (and tag those that play) from MusicBrainz, in the background: the room never waits.
    function dateSongs(P, tracks) {
      if (!P || !P.enrich || !tracks || !tracks.length) return;
      P.enrich(tracks, false).then(function (list) { if (list.length) return post('songmeta', { songs: list }); }).catch(function () {});
    }
    window.addEventListener('rb-song-meta', function (e) { var list = e.detail; if (list && list.length) post('songmeta', { songs: list }).catch(function () {}); });
    async function maybeExtras() {
      var st = S.st, P = S.prov;
      if (!st || !P.canExtras || !P.canExtras() || (st.source && st.source.kind === 'library')) return;
      // Discovery is deliberately incremental: one unit of work per pass gives playback and
      // newly-arrived guest requests a chance between catalogue expansions.
      if (S.extrasBusy) { S.extrasAgain = true; return; }

      var guests = (st.guests || []).filter(function (g) { return g.status === 'active'; });
      function expandedPicks(g) {
        var out = [];
        genrePicks(g.genres || []).forEach(function (p) {
          var grp = /^any:/.test(p) ? (C.genreGroups || []).filter(function (x) { return groupKey(x) === p; })[0] : null;
          ((grp && grp[1]) || (C.genreLegacy && C.genreLegacy[p]) || (C.genreAliases && C.genreAliases[p]) || [p]).forEach(function (x) {
            if (out.indexOf(x) < 0) out.push(x);
          });
        });
        return out;
      }
      var tasks = [];
      (st.wantEras || []).forEach(function (era) {
        (era.genres || []).forEach(function (genre) {
          var key = 'era:' + era.era + ':' + genre;
          if (P.eraTracks && !S.tried[key]) {
            var fans = guests.filter(function (g) { return (g.genres || []).indexOf(era.era) >= 0; }).length;
            tasks.push({ type: 'era', key: key, era: era.era, genre: genre, score: 800 + fans * 10 });
          }
        });
      });
      (st.wantArtists || []).forEach(function (artist) {
        var key = 'a:' + artist.name.toLowerCase();
        if (P.artistTracks && !S.tried[key]) {
          var fans = guests.filter(function (g) { return (g.artists || []).some(function (name) { return name.toLowerCase() === artist.name.toLowerCase(); }); }).length;
          tasks.push({ type: 'artist', key: key, artist: artist, score: 900 + fans * 10 });
        }
      });
      (st.wantGenres || []).forEach(function (genre, index) {
        if (S.tried[genre]) return;
        var fans = guests.filter(function (g) { return expandedPicks(g).indexOf(genre) >= 0; }).length;
        // Prefer genres requested by more people; preserve server order as a stable tie-break.
        tasks.push({ type: 'genre', key: genre, genre: genre, score: 100 + fans * 10 - index / 1000 });
      });
      // Deeper pages of genres the room is running out of (no other room had found them yet). Below every first search.
      (st.wantMore || []).forEach(function (w) {
        var key = 'more:' + w.genre + ':' + w.page;
        if (!P.morePages || S.tried[key]) return;
        var fans = guests.filter(function (g) { return expandedPicks(g).indexOf(w.genre) >= 0; }).length;
        tasks.push({ type: 'more', key: key, genre: w.genre, page: w.page, score: 50 + fans * 10 });
      });
      if (!tasks.length) return;
      tasks.sort(function (a, b) { return b.score - a.score; });
      var task = tasks[0];
      S.extrasBusy = true;
      try {
        S.tried[task.key] = true;
        if (task.type === 'era') {
          var eraTracks = [];
          try { eraTracks = await P.eraTracks(task.era, task.genre) || []; } catch (e) { eraTracks = []; }
          await post('extras', { genre: task.genre, tracks: eraTracks, pool: !!P.pool && eraTracks.length > 0, source: P.id });
          dateSongs(P, eraTracks);
        } else if (task.type === 'artist') {
          var found = [];
          try { found = await P.artistTracks(task.artist.name, task.artist.genre) || []; } catch (e) { found = []; }
          await post('extras', { genre: task.artist.genre, artist: task.artist.name, tracks: found, pool: false, source: P.id });
          dateSongs(P, found);
        } else if (task.type === 'more') {
          var more = null;
          try { more = await P.morePages(task.genre, task.page); } catch (e) { more = null; }
          // A failed search says nothing about the genre: it is tried again later (another pass, or another room) instead.
          if (Array.isArray(more)) { await post('extras', { genre: task.genre, page: task.page, tracks: more, pool: true, source: P.id }); dateSongs(P, more); }
          else setTimeout(function () { delete S.tried[task.key]; }, 120000);
        } else {
          var tracks = [];
          try { tracks = await P.extras(task.genre, partnersOf(st)) || []; } catch (e) { tracks = []; }
          await post('extras', { genre: task.genre, tracks: tracks, pool: !!P.pool && tracks.length > 0, source: P.id });
          dateSongs(P, tracks);
        }
      } finally {
        S.extrasBusy = false;
        // A room update that arrived during discovery may have introduced a more urgent request.
        if (S.extrasAgain) { S.extrasAgain = false; maybeExtras(); }
      }
    }

    // ----- rendering -----
    var lastRemoteCommandId = null;
    function render(st) {
      S.st = st;
      if (st.remoteCommand && st.remoteCommand.id !== lastRemoteCommandId) {
        lastRemoteCommandId = st.remoteCommand.id;
        var command = st.remoteCommand;
        if (command.action === 'pause') { S.prov.pause(); S.paused = true; }
        else if (command.action === 'resume') { S.prov.resume(); S.paused = false; }
        $('btn-pause').textContent = S.paused ? 'Resume' : 'Pause';
        post('player', { event: 'remote-ack', commandId: command.id, paused: S.paused });
      }
      if (typeof st.remotePaused === 'boolean' && !st.remoteCommand) {
        S.paused = st.remotePaused;
        $('btn-pause').textContent = S.paused ? 'Resume' : 'Pause';
      }
      if (window.RoomBlendHouse) window.RoomBlendHouse.update(st);
      if (window.RoomBlendPlayed) window.RoomBlendPlayed.update(st);
      if (nowSave) nowSave.refresh();
      if (castSave) castSave.refresh();
      renderNext(st);
      refreshIfSafe();
      saveSnap(code, st);
      scheduleRoomSnapshot(st.version);
      var castTitle = $('tv-cast-title');
      var currentTrackId = st.now && st.now.track && st.now.track.id || null;
      // A room-state transition away from the confirmed playing Ween track ends its guava shower.
      if (guavaTrackId && currentTrackId !== guavaTrackId) stopGuavas();
      var listening = st.guests.filter(function (g) { return g.status === 'active'; }).length;
      var castTitleText = st.now ? st.now.track.title : 'Scan to join the music';
      $('tv-cast-room').textContent = st.name || 'Room ' + code;
      $('tv-cast-meta').textContent = !listening && st.house && st.house.playing ? 'House picks until guests join'
        : !listening ? 'Waiting for guests' : listening + ' listening · ' + (st.now && st.now.mode === 'rotate' ? 'taking turns' : 'blending everyone’s taste');
      var guestNames = {}; st.guests.forEach(function (g) { guestNames[g.id] = g.name; });
      $('tv-cast-eyebrow').textContent = !st.now ? 'Nothing playing yet'
        : st.now.mode === 'request' ? (st.now.requester === 'Host' ? 'Requested by the host' : 'Requested by ' + (st.now.requester || guestNames[st.now.owner] || 'a guest'))
        : st.now.mode === 'rotate' && st.now.owner && guestNames[st.now.owner] ? 'Now playing · ' + guestNames[st.now.owner] + '’s turn' : 'Now playing';
      if (castTitle.textContent !== castTitleText) { castTitle.textContent = castTitleText; castTitle.style.fontSize = ''; }
      document.body.classList.toggle('tv-cast-playing', !!st.now);
      $('tv-cast-artist').textContent = st.now ? st.now.track.artist : 'Point your phone camera at the code, pick a few genres, and the playlist bends toward everyone here.';
      castShowArt(st.now ? st.now.track : null);
      $('tv-cast-genres').replaceChildren.apply($('tv-cast-genres'), st.now ? tagList((st.now.track.genres || []).slice(0, 4)) : []);
      castAvatars.update(castEntries(st));
      castFight.update(st.fight || null);
      var tvNext = $('tv-cast-next'); tvNext.replaceChildren();
      var comingUp = Array.isArray(st.upNext) ? st.upNext : st.queue;
      comingUp.slice(0, 4).forEach(function (item) {
        var track = item.track || item, art = castArtwork(track), row = [];
        if (art) row.push(h('img', { class: 'tv-cast-next-art', src: art, alt: '', loading: 'lazy' }));
        else if (CS) { var mini = h('canvas', { class: 'tv-cast-next-art', width: '96', height: '96', 'aria-hidden': 'true' }); CS.cover(mini, track); row.push(mini); }
        row.push(h('span', { class: 'tv-cast-next-copy' }, [h('strong', { text: track.title }), h('span', { text: item.mode === 'request' ? track.artist + (item.requester === 'Host' ? ' · host request' : ' · for ' + (item.requester || 'a guest')) : track.artist })]));
        tvNext.appendChild(h('li', { class: item.mode === 'request' ? 'is-request' : '' }, row));
      });
      if (!comingUp.length) tvNext.appendChild(h('li', { class: 'tv-cast-empty', text: 'Songs show up here once someone joins.' }));
      fitCastTitle();
      if (document.activeElement !== $('room-name') && $('room-name').value !== st.name) $('room-name').value = st.name || '';
      $('disc').checked = st.discoverable !== false;
      var people = {}; st.guests.forEach(function (g) { people[g.id] = g; });
      if (document.activeElement !== $('s-lambda')) $('s-lambda').value = Math.round(st.opts.lambda * 100);
      if (document.activeElement !== $('s-tau')) $('s-tau').value = st.opts.tau;
      if (document.activeElement !== $('s-settle')) $('s-settle').value = st.opts.settle;
      if (document.activeElement !== $('s-doze')) $('s-doze').value = st.opts.doze || 30;
      outputs(st.opts);
      var requestLimit = Number.isInteger(st.requestLimit) ? st.requestLimit : (st.requestLimitEnabled === false ? 0 : 2);
      if (document.activeElement !== $('s-request-limit')) $('s-request-limit').value = requestLimit === 0 ? 11 : requestLimit;
      $('o-request-limit').textContent = requestLimitLabel(requestLimit);
      duelSettings(st);
      var blockedList = $('blocked-list'); blockedList.replaceChildren();
      (st.blockedArtists || []).forEach(function (artist) {
        blockedList.appendChild(h('div', { class: 'block-row' }, [
          h('span', { text: artist + ' (artist)' }),
          h('button', { class: 'btn small', type: 'button', text: 'Unblock', onclick: function () { post('blocks', { type: 'artist', artist: artist, remove: true }); } }),
        ]));
      });
      (st.blockedSongs || []).forEach(function (song) {
        blockedList.appendChild(h('div', { class: 'block-row' }, [
          h('span', { text: song.title + ' — ' + song.artist }),
          h('button', { class: 'btn small', type: 'button', text: 'Unblock', onclick: function () { post('blocks', { type: 'song', title: song.title, artist: song.artist, remove: true }); } }),
        ]));
      });
      if (!(st.blockedArtists || []).length && !(st.blockedSongs || []).length) blockedList.appendChild(h('p', { class: 'hint', text: 'Nothing blocked.' }));

      var it = st.now, badge = $('mode-badge');
      if (!it) {
        $('now-title').textContent = 'Nothing yet';
        $('now-artist').textContent = st.guests.length ? 'Building the first queue.' : 'Waiting for the first guest.';
        $('now-genres').replaceChildren(); $('now-why').textContent = ''; $('now-votes').textContent = ''; $('now-fits').replaceChildren();
        $('mode-text').textContent = 'Waiting for guests'; badge.className = 'badge';
      } else {
        $('now-title').textContent = it.track.title; $('now-artist').textContent = it.track.artist;
        $('now-genres').replaceChildren.apply($('now-genres'), tagList(it.track.genres));
        $('now-why').textContent = it.why;
        $('now-votes').textContent = it.votes && (it.votes.up || it.votes.down || it.votes.skip) ? 'Guests on their phones: ' + it.votes.up + ' good, ' + it.votes.down + ' bad, ' + (it.votes.skip || 0) + ' skip.' : '';
        $('now-fits').replaceChildren.apply($('now-fits'), Array.prototype.slice.call(fitMeters(it.fits, people).childNodes));
        $('mode-text').textContent = it.mode === 'request' ? 'Requested song' : it.mode === 'blend' ? 'Blending' : 'Rotating';
        badge.className = 'badge' + (it.mode === 'rotate' ? ' rotate' : '');
      }

      var q = $('queue'); q.replaceChildren();
      var active = st.guests.filter(function (g) { return g.status === 'active'; });
      if (!active.length) {
        $('overlap').textContent = ''; $('q-meta').textContent = '';
        q.appendChild(h('li', { class: 'empty', text: 'Nobody is in the blend yet. Share the link above, or add someone by hand.' }));
      } else {
        $('overlap').replaceChildren(document.createTextNode('Best overlap for this room is '), h('strong', { text: st.bestRoom.toFixed(2) }),
          document.createTextNode(', against a blend threshold of ' + st.opts.tau.toFixed(2) + '. '), h('strong', { text: st.mode === 'rotate' ? 'Songs are rotating between guests.' : 'Songs are blending.' }));
        $('q-meta').textContent = st.queue.length + ' lined up';
        st.queue.forEach(function (x, i) {
          var o = people[x.owner];
          q.appendChild(h('li', { class: 'qrow' }, [
            h('span', { class: 'pos', text: String(i + 1) }),
            h('div', null, [h('div', { class: 'qtitle' }, [document.createTextNode(x.track.title + ' '), h('span', { text: x.track.artist })]), h('div', { class: 'tags' }, tagList(x.track.genres))]),
            h('div', { class: 'qside' }, [
              h('span', { class: 'modetag' + (x.mode === 'rotate' ? ' rotate' : '') }, [h('i'), document.createTextNode(x.mode === 'blend' ? 'Blend' : 'Turn: ' + (o ? o.name : 'guest'))]),
              x.isNew ? h('span', { class: 'new', text: 'New' }) : null,
              S.prov.ready() ? null : h('a', { class: 'listen', href: spotifySearchUrl(x.track), target: '_blank', rel: 'noopener', text: 'Find it' }),
            ]),
            fitMeters(x.fits, people),
          ]));
        });
      }

      var requests = $('host-requests'); requests.replaceChildren(); $('request-count').textContent = (st.requests || []).length + ' waiting';
      (st.requests || []).forEach(function (x, i) { requests.appendChild(h('li', { class: 'qrow' }, [h('span', { class: 'pos', text: String(i + 1) }), h('div', null, [h('div', { class: 'qtitle' }, [document.createTextNode(x.title + ' '), h('span', { text: x.artist })]), h('div', { class: 'hint', text: 'Requested by ' + x.requester })]), h('button', { class: 'btn small', type: 'button', text: 'Remove', onclick: function () { post('requests', { remove: true, id: x.id }); } })])); });
      if (!(st.requests || []).length) requests.appendChild(h('li', { class: 'empty', text: 'No song requests waiting.' }));
      $('room-count').textContent = active.length + ' of ' + st.guests.length + ' counting';
      $('tabcount-guests').textContent = st.guests.length ? String(st.guests.length) : '';
      $('tabcount-queue').textContent = (st.requests || []).length ? String(st.requests.length) : '';
      var ul = $('guests'); ul.replaceChildren();
      if (!st.guests.length) ul.appendChild(h('li', { class: 'empty', text: 'The room is empty.' }));
      st.guests.forEach(function (g) {
        var out = g.status !== 'active';
        var stat = g.status === 'arriving' ? 'Arriving, counts in ' + g.arriveIn + ' s' : g.away === 'network' ? 'Away: left the Wi-Fi' : g.away === 'idle' ? 'Quiet: no answer to "still here?"' : g.hostSit ? 'Sat out by you' : g.status === 'sitting' ? 'Sitting out' : (!g.connected && !g.manual ? (g.dozing ? 'Phone locked, still counted' : 'Reconnecting…') : 'In the blend');
        ul.appendChild(h('li', { class: 'guest' + (out ? ' out' : '') }, [
          h('span', { class: 'swatch', style: 'background:' + COLORS[g.color % COLORS.length] }),
          h('div', null, [h('div', { class: 'gname', text: g.name + (g.manual ? ' (added by you)' : '') }), h('div', { class: 'gstate', text: stat }), h('div', { class: 'tags' }, tagList(g.genres.length ? g.genres : g.inferred || [])), namedLine(g)]),
          h('div', { class: 'gactions' }, [
            g.status === 'arriving' ? null : h('button', { class: 'btn small', type: 'button', text: g.hostSit ? 'Bring back' : 'Sit out', onclick: function () { post('guests/' + g.id, { sit: !g.hostSit }); } }),
            h('button', { class: 'btn small', type: 'button', text: 'Remove', onclick: function () { post('guests/' + g.id, { remove: true }); } }),
          ]),
        ]));
      });

      var fb = $('fairness'); fb.replaceChildren();
      $('f-meta').textContent = st.history.length + (st.history.length === 1 ? ' song played' : ' songs played');
      if (!st.guests.length) fb.appendChild(h('p', { class: 'hint', text: 'Fairness shows once guests are in.' }));
      st.fairness.forEach(function (f) {
        var p = people[f.id]; if (!p) return;
        fb.appendChild(h('div', { class: 'frow' }, [
          h('div', { class: 'fname' }, [h('span', { class: 'swatch', style: 'background:' + COLORS[p.color % COLORS.length] + ';margin-top:0' }), document.createTextNode(p.name)]),
          h('div', { class: 'fbar' }, [h('span', { style: 'width:' + pct(f.avg) + '%;background:' + COLORS[p.color % COLORS.length] })]),
          h('div', { class: 'fmeta', text: f.songs ? 'Average fit ' + pct(f.avg) + '% over ' + f.songs + (f.songs === 1 ? ' song, ' : ' songs, ') + f.own + ' own turn' + (f.own === 1 ? '' : 's') : 'Not heard yet' }),
        ]));
      });
      var lg = $('log'); lg.replaceChildren();
      st.log.forEach(function (m) { lg.appendChild(h('li', { text: m })); });
      if (!st.log.length) lg.appendChild(h('li', { text: 'Nothing has happened yet.' }));

      var sig = JSON.stringify(st.source || {});
      if (sig !== S.srcSig) { S.srcSig = sig; renderSource(); }
      if (S.prov.kind === 'library' && S.prov.ready() && S.prov.activate && st.source && st.source.kind === 'curated' && S.reup < 1) { S.reup++; S.prov.activate(ctx); }
      maybePlay(); maybeExtras();
    }

    renderSource();
    var es, lastRestore = 0;
    // The server forgot this room (restart, redeploy, or it slept). Hand back the receipt to get the same room and settings.
    // Returns 'back' (the room is back), 'wait' (could not tell yet, try again soon), or 'gone' (no receipt, or the server refused it).
    async function restoreRoom() {
      var snap = readSnap(code);
      if (!snap) return 'gone';
      if (Date.now() - lastRestore < 5000) return 'wait';
      lastRestore = Date.now();
      var saved = await readRoomSnapshot(code);
      var body = { hostKey: key, token: snap.token, version: snap.version, name: snap.name, discoverable: snap.discoverable, opts: snap.opts };
      if (saved && typeof saved.snapshot === 'string') body.snapshot = saved.snapshot;
      else S.status = 'No encrypted room checkpoint was available. The room can be reopened with its saved name and settings, but its live state may be lost.';
      var r = await http('POST', '/api/rooms/' + code + '/restore', body);
      // If a stored checkpoint is corrupt or from an unsupported schema, keep the signed room identity
      // and settings rather than abandoning the room entirely.
      if (!r.ok && r.status === 400 && body.snapshot) {
        delete body.snapshot;
        r = await http('POST', '/api/rooms/' + code + '/restore', body);
        if (r.ok) {
          await deleteRoomSnapshot(code);
          S.status = 'The saved room checkpoint could not be read. The room was reopened with its name and settings only.';
        }
      }
      if (r.ok) return 'back';
      return r.status >= 500 || r.status === 429 ? 'wait' : 'gone';
    }
    function roomEnded() {
      lsDel('rb-host-' + code); lsDel('rb-snap-' + code); deleteRoomSnapshot(code);
      app.replaceChildren(h('div', { class: 'wrap' }, [h('div', { class: 'hero' }, [h('h1', { text: 'This room has ended' }), h('p', { class: 'lead', text: 'A room can only be reopened for a while after its host last used it.' }), h('a', { class: 'btn primary', href: '/', text: 'Start a new room' })])]));
    }
    function resetAfterRestore() {
      S.reup = 0; S.tried = {}; S.playing = null; S.srcSig = '';
      clearTimeout(S.snapshotTimer);
      S.snapshotEpoch++; S.snapshotBusy = false; S.snapshotSavedVersion = -1; S.snapshotWantedVersion = -1;
    }
    async function reconnect() {
      try {
        var r = await http('GET', '/api/rooms/' + code);
        if (r.status >= 500) return setTimeout(connect, 3000); // the server is still starting up
        if (r.status !== 404) return;
        var back = await restoreRoom();
        if (back === 'wait') return setTimeout(connect, 3000);
        if (back === 'gone') return roomEnded();
        resetAfterRestore();
        connect();
      } catch (e) { setTimeout(connect, 3000); } // offline or mid-restart: try again
    }
    function connect() {
      if (es) es.close();
      es = new EventSource('/api/rooms/' + code + '/events?key=' + encodeURIComponent(key));
      es.onmessage = function (m) {
        try {
          var st = JSON.parse(m.data);
          if (st.recoveryNeeded) {
            if (S.recovering) return;
            S.recovering = true; es.close();
            restoreRoom().then(function (back) {
              S.recovering = false;
              if (back === 'back') { resetAfterRestore(); connect(); }
              else if (back === 'wait') setTimeout(connect, 3000);
              else roomEnded();
            }).catch(function () { S.recovering = false; setTimeout(connect, 3000); });
            return;
          }
          render(st);
        } catch (e) { console.error(e); }
      };
      es.onerror = function () { if (es.readyState === EventSource.CLOSED) reconnect(); };
    }
    connect();
  }

  // ---------- guest ----------
  function guestView(code) {
    var regKey = 'rb-guest-' + code;
    var reg = null; try { reg = JSON.parse(lsGet(regKey) || 'null'); } catch (e) { reg = null; }
    function saveReg() { lsSet(regKey, JSON.stringify(reg)); savePrefs(reg); }
    var params = new URLSearchParams(location.search);
    var es = null, st = null, findOpen = Object.create(null), goneAt = 0, requestDetails = null, duelUI = null, dressUI = null;

    app.replaceChildren(h('div', { class: 'wrap guest-wrap' }, [
      h('header', { class: 'top guest-top' }, [h('div', { class: 'guest-brandline' }, [h('a', { class: 'brand', href: '/', 'aria-label': 'Room Blend home' }, [h('img', { src: '/brand-mark.svg', alt: '' }), h('span', null, ['room ', h('b', { text: 'blend' })])]), h('span', { class: 'room-pill', text: 'ROOM ' + code })]), h('div', null, [h('h1', { id: 'gv-title-h', text: 'Room ' + code }), h('p', { id: 'g-sub', text: 'Pick genres, or name artists and songs you like. The room\'s music shifts to fit everyone who is here.' })])]),
      h('section', { class: 'gcol', id: 'gform-sec' }),
      h('section', { class: 'gcol', id: 'glive-sec', hidden: 'hidden' }),
    ]));

    http('GET', '/api/rooms/' + code).then(function (r) {
      if (r.status === 404) return roomGone();
      if (r.ok && r.data && r.data.name && $('gv-title-h')) { $('gv-title-h').textContent = r.data.name; document.title = r.data.name + ' on Room Blend'; }
    });
    function showForm(editing, note) {
      // Joining a new room starts from what this person picked last time (kept in this browser), so they only change what is different.
      var prefs = reg ? null : readPrefs();
      var known = function (g) { return typeof g === 'string' && (C.genres.indexOf(g) >= 0 || !!(C.genreAliases && Object.prototype.hasOwnProperty.call(C.genreAliases, g))); };
      var picked = reg ? reg.genres.slice() : prefs && Array.isArray(prefs.genres) ? prefs.genres.filter(known).slice(0, 4) : [];
      var nameIn = h('input', { type: 'text', id: 'gv-name', maxlength: '20', placeholder: 'First name or nickname', autocomplete: 'given-name', value: reg ? reg.name : (lsGet('rb-name') || '') });
      var picker = h('div', { class: 'chips', id: 'gv-picker' });
      var named = {
        artists: reg && reg.artists ? reg.artists.slice() : prefs && Array.isArray(prefs.artists) ? prefs.artists.slice(0, 5) : [],
        songs: reg && reg.songs ? reg.songs.slice() : prefs && Array.isArray(prefs.songs) ? prefs.songs.slice(0, 5) : [],
      };
      var reused = !editing && !reg && !!(picked.length || named.artists.length || named.songs.length);
      var hint = h('p', { class: 'hint', id: 'gv-hint', role: 'status', text: note || (reused ? 'Filled in from your last room. Change anything you like, then join.' : '') });
      var np = editing ? null : namedPicker(named, function () { hint.textContent = ''; });
      var lookupChoice = editing ? null : h('p', { class: 'hint', text: 'We automatically check MusicBrainz for genre tags from up to five artists you name, including artists on your song picks. Only artist names are sent.' });
      var importBox = null;
      if (C.clientId && !editing) {
        importBox = h('div', { class: 'import' }, [
          h('button', { class: 'btn', type: 'button', id: 'gv-import', text: 'Fill in from my Spotify', onclick: function () { lsSet('rb-name', nameIn.value); SP.login(['user-top-read'], '/r/' + code + '?import=1'); } }),
          h('p', { class: 'hint', text: 'Optional. Reads your top artists once and picks genres for you. You can change them.' }),
        ]);
      }
      var form = h('form', { class: 'add', id: 'gv-form', autocomplete: 'off' }, [
        h('h3', { text: editing ? 'Change your genres' : 'Join the room' }),
        h('div', null, [h('label', { for: 'gv-name', text: 'Your name (optional)' }), nameIn]),
        importBox,
        np ? h('fieldset', null, [h('legend', { text: 'Artists and songs you want to hear' }), h('p', { class: 'hint', text: 'Optional. Not sure about genres? Start here. Up to 5 of each, and only you can see them.' }), np.el]) : null,
        lookupChoice,
        h('fieldset', null, [h('legend', { text: 'Favourite genres, up to 4 (first pick counts most)' }), picker]),
        h('div', { class: 'row' }, [h('button', { class: 'btn primary', type: 'submit', id: 'gv-submit', text: editing ? 'Save' : 'Join the room' }), editing ? h('button', { class: 'btn', type: 'button', text: 'Cancel', onclick: function () { showLive(); } }) : null]),
        hint,
      ]);
      $('gform-sec').replaceChildren(form); $('gform-sec').hidden = false; $('glive-sec').hidden = true;
      chipPicker(picker, picked);
      if (!editing && params.get('import') === '1') runImport(picked, picker, hint);
      form.addEventListener('submit', async function (e) {
        e.preventDefault();
        var hasNamed = np ? named.artists.length + named.songs.length : (reg ? (reg.artists || []).length + (reg.songs || []).length : 0);
        if (!picked.length && !hasNamed) { hint.textContent = 'Pick a genre, or name an artist or song, to join.'; return; }
        var name = nameIn.value.trim() || 'Guest'; lsSet('rb-name', name);
        if (editing && reg) {
          var r = await http('PATCH', '/api/rooms/' + code + '/guests/' + reg.id, { name: name, genres: picked }, { 'x-guest-id': reg.id, 'x-guest-key': reg.key });
          if (!r.ok) { hint.textContent = 'Could not save. Try again.'; return; }
          reg.name = name; reg.genres = picked.slice(); saveReg(); showLive();
        } else {
          var j = await http('POST', '/api/rooms/' + code + '/guests', { name: name, genres: picked, artists: named.artists, songs: named.songs, lookupGenres: true, since: (reg && reg.since) || undefined });
          if (j.status === 404) { return roomGone(); }
          if (!j.ok) { hint.textContent = 'Could not join. Try again.'; return; }
          reg = { id: j.data.guestId, key: j.data.guestKey, name: name, genres: picked.slice(), artists: named.artists.slice(), songs: named.songs.slice(), lookupGenres: true, since: (reg && reg.since) || j.data.since || Date.now() }; saveReg();
          history.replaceState(null, '', '/r/' + code); showLive();
        }
      });
    }

    async function runImport(picked, picker, hint) {
      history.replaceState(null, '', '/r/' + code);
      hint.textContent = 'Reading your Spotify…';
      try {
        var lists = await SP.topArtistGenres();
        if (!lists) { hint.textContent = 'Could not read your Spotify taste. This app may only allow a few listed people. Pick your genres by hand instead.'; return; }
        var gs = window.GenreMap.fromArtists(lists, 4);
        if (!gs.length) { hint.textContent = 'Spotify did not return genres for your top artists. Pick them by hand.'; return; }
        picked.length = 0; gs.forEach(function (g) { picked.push(g); });
        Array.prototype.forEach.call(picker.querySelectorAll('button'), function (c) { var on = picked.indexOf(c.getAttribute('data-g')) >= 0; c.setAttribute('aria-pressed', on ? 'true' : 'false'); c.disabled = !on && picked.length >= 4; });
        hint.textContent = 'Picked from your top artists. Change them if you like, then join.';
      } catch (e) { hint.textContent = 'Could not read your Spotify taste. Pick your genres by hand.'; }
    }

    function roomGone() {
      if (es) es.close();
      app.replaceChildren(h('div', { class: 'wrap' }, [h('div', { class: 'hero' }, [h('h1', { text: 'This room has ended' }), h('p', { class: 'lead', text: 'The code may be wrong, or the host closed the room.' }), h('a', { class: 'btn primary', href: '/', text: 'Back' })])]));
    }

    function showLive() {
      $('gform-sec').hidden = true; $('glive-sec').hidden = false;
      // Duels: challenge another guest, answer a challenge, pick moves. The server decides everything; this only draws it.
      if (duelUI) duelUI.destroy();
      var duelEl = h('section');
      duelUI = window.FightUI ? window.FightUI.createPhone(duelEl, {
        color: function (i) { return COLORS[i % COLORS.length]; },
        post: function (action, body) { return http('POST', '/api/rooms/' + code + '/fight/' + action, body || {}, auth()); },
      }) : null;
      if (!duelUI) duelEl = h('section', { hidden: 'hidden' });
      // The dressing room: guests pick their pixel character, and earn more parts by staying (public/dressing.js).
      var dressMount = h('div', { class: 'dr' });
      dressUI = window.RoomBlendDressing ? window.RoomBlendDressing.create(dressMount, {
        color: function (me) { return COLORS[(me && me.color || 0) % COLORS.length]; },
        save: function (look) { return http('PATCH', '/api/rooms/' + code + '/guests/' + reg.id, { look: look }, auth()).then(function (r) { return r.ok; }, function () { return false; }); },
        onNew: function (n) { var b = $('gv-dress-new'); if (b) { b.hidden = !n; b.textContent = n + ' new'; } },
        account: function () { return reg ? { code: code, gid: reg.id, gkey: reg.key } : null; },   // read fresh: a rejoin gives new credentials
      }) : null;
      $('glive-sec').replaceChildren(
        h('section', { class: 'playback-tracker' }, [
        h('div', { class: 'now' }, [
          h('div', { class: 'now-head' }, [h('span', { class: 'label', text: 'Now playing' }), h('span', { class: 'meta', id: 'gv-count', text: 'Connecting…' }), h('span', { id: 'gv-mode', class: 'badge' }, [h('i'), h('span', { id: 'gv-mode-text', text: 'Waiting' })])]),
          h('h2', { class: 'now-title', id: 'gv-title', text: 'Waiting for the music' }), h('p', { class: 'now-artist', id: 'gv-artist' }),
          h('p', { class: 'why', id: 'gv-why' }),
          h('div', { class: 'controls' }, [h('span', { class: 'label', text: 'Your call' }), h('button', { class: 'btn small', type: 'button', id: 'gv-good', title: 'Tell the host you like this song. Your vote is shown with the current song.', 'aria-label': 'Good pick: tell the host you like this song', 'aria-pressed': 'false', text: 'Good pick', onclick: function () { vote('up'); } }), h('button', { class: 'btn small', type: 'button', id: 'gv-bad', title: 'Tell the host this song is not working for you. Your vote is shown with the current song.', 'aria-label': 'Bad pick: tell the host this song is not working for you', 'aria-pressed': 'false', text: 'Bad pick', onclick: function () { vote('down'); } }), h('button', { class: 'btn small skip-vote', type: 'button', id: 'gv-skip', title: 'Vote to move on. A majority of active guests skips the current song.', 'aria-label': 'Vote to skip this song', 'aria-pressed': 'false', text: 'Skip song', onclick: function () { vote('skip'); } })]),
          h('p', { class: 'hint skip-vote-status', id: 'gv-skip-status', role: 'status', 'aria-live': 'polite' }),
        ]),
        h('section', { class: 'up-next-strip' }, [h('div', { class: 'sec-h' }, [h('h2', { text: 'Up next' }), h('span', { class: 'meta', id: 'gv-next-count' })]), h('ol', { class: 'gnext', id: 'gv-next' })]),
        ]),
        h('section', { class: 'panel' }, [h('div', { class: 'sec-h' }, [h('h2', { text: 'Request a song' })]), h('p', { class: 'hint', text: 'Ask the host to play any song. It does not need to be in the room’s music library.' }), h('form', { id: 'guest-request-form', class: 'guest-add-song', autocomplete: 'off', 'aria-label': 'Request a song' }, [h('label', { htmlFor: 'guest-request-title', text: 'Song' }), h('input', { id: 'guest-request-title', type: 'text', maxlength: '100', required: 'required', autocomplete: 'off', placeholder: 'Song title' }), h('label', { htmlFor: 'guest-request-artist', text: 'Artist' }), h('input', { id: 'guest-request-artist', type: 'text', maxlength: '100', required: 'required', autocomplete: 'off', placeholder: 'Artist name' }), h('p', { class: 'hint guest-request-status', id: 'guest-request-search-status', role: 'status' }), h('p', { class: 'hint guest-request-status', id: 'guest-request-hint', role: 'status' })])]),
        duelEl,
        (requestDetails = h('details', { class: 'secondary', id: 'gv-request-details' }, [h('summary', { text: 'Requested songs' }), h('ol', { class: 'gnext', id: 'gv-requests' })])),
        h('details', { class: 'secondary dress', id: 'gv-dress' }, [h('summary', null, ['Your character on the TV ', h('span', { class: 'dr-badge', id: 'gv-dress-new', hidden: 'hidden' })]), dressMount]),
        h('details', { class: 'secondary', id: 'gv-preferences-details' }, [h('summary', { text: 'Profile & music preferences' }), picksSection()]),
        h('details', { class: 'secondary', id: 'gv-played-sec' }, [h('summary', { text: 'Played while you were here' }),
          h('div', { class: 'sec-h' }, [h('span', { class: 'meta', id: 'gv-played-n' })]),
          h('p', { class: 'hint', id: 'gv-played-msg', role: 'status' }),
          h('ol', { class: 'played', id: 'gv-played' }),
        ]),
        h('details', { class: 'saved', id: 'gv-saved' }, [h('summary', { id: 'gv-saved-sum', text: 'Songs I saved' }), h('ol', { class: 'played', id: 'gv-saved-list' }), h('div', { class: 'row' }, [h('button', { class: 'btn small', type: 'button', id: 'gv-saved-copy', text: 'Copy my list', onclick: function () { copy(savedList().map(function (x) { return x.title + ' - ' + x.artist; }).join('\n'), $('gv-saved-copy')); } })])]),
        h('div', { class: 'ask', id: 'gv-ask', role: 'alert', hidden: 'hidden' }, [
          h('p', { text: 'Still here? Tap to keep your picks in the mix.' }),
          h('button', { class: 'btn primary', type: 'button', id: 'gv-here', text: 'I\'m still here', onclick: function () { touch(true); } }),
        ]),
        h('p', { class: 'hint', id: 'gv-me' }),
        h('details', { class: 'secondary guest-actions' }, [h('summary', { text: 'Room options' }), h('div', { class: 'gbtns' }, [
          h('button', { class: 'btn', type: 'button', id: 'gv-sit', 'aria-pressed': 'false', text: 'Sit out for now', onclick: function () { patch({ sit: !(st && st.me && st.me.sit) }); } }),
          h('button', { class: 'btn', type: 'button', id: 'gv-leave', text: 'Leave the room', onclick: leave }),
        ])])
      );
      songAutocomplete(code, $('guest-request-title'), $('guest-request-artist'), $('guest-request-search-status'), auth(), function () { $('guest-request-form').requestSubmit(); });
      $('guest-request-artist').addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); $('guest-request-form').requestSubmit(); } });
      $('guest-request-form').addEventListener('submit', async function (e) { e.preventDefault(); var hint = $('guest-request-hint'); var result = await http('POST', '/api/rooms/' + code + '/request', { title: $('guest-request-title').value, artist: $('guest-request-artist').value }, auth()); hint.textContent = result.ok ? 'Request added to the queue.' : (result.data && result.data.error) || 'Could not add that request.'; hint.dataset.holdUntil = String(Date.now() + 4000); if (result.ok) { $('guest-request-title').value = ''; $('guest-request-artist').value = ''; $('guest-request-search-status').textContent = ''; $('guest-request-form').querySelector('.song-suggestions').reset(); } });
      if (st) renderLive(st);
      connect(); startBeats();
    }

    var auth = function () { return { 'x-guest-id': reg.id, 'x-guest-key': reg.key }; };

    // Artists and songs a guest names. They count as a perfect match for that guest, but never override what the room shares.
    // One picker serves the join form (before the guest exists) and the room view (after), over a holder with artists and songs lists.
    var MAX_ARTISTS = 5, MAX_SONGS = 5;
    function songKeyOf(x) { return (x.title + '|' + x.artist).toLowerCase().replace(/[^a-z0-9|]+/g, ' ').trim(); }
    function namedPicker(holder, onChange, keepOne) {
      var input = h('input', { type: 'search', class: 'genre-search', id: 'gv-q', maxlength: '60', placeholder: 'Search by artist, song or album', autocomplete: 'off', 'aria-label': 'Search for an artist, song or album' });
      var results = h('div', { id: 'gv-results', 'aria-live': 'polite' });
      var chosen = h('div', { class: 'chips', id: 'gv-chosen' });
      var msg = h('p', { class: 'hint search-status', id: 'gv-picks-msg', role: 'status' });
      var last = null, lastInterim = false;
      function busy(on) { results.setAttribute('aria-busy', on ? 'true' : 'false'); msg.classList.toggle('is-loading', !!on); }
      var live = liveSearch({
        query: function () { return input.value.trim(); },
        url: function (q) { return '/api/rooms/' + code + '/search?q=' + encodeURIComponent(q); },
        headers: function () { return reg ? auth() : {}; },
        onClear: function () { last = null; results._view = (results._view || 0) + 1; results.replaceChildren(); busy(false); msg.textContent = ''; },
        // A new search (not a longer version of the last one): clear the old results so nobody adds a match for the old query.
        onLoading: function () { last = null; results._view = (results._view || 0) + 1; results.replaceChildren(); busy(true); msg.textContent = 'Searching the room and online…'; },
        onResults: function (data, q, interim) { last = data; lastInterim = interim; busy(interim); draw(); if (interim) msg.textContent = 'Searching the room and online…'; },
        onError: function () { busy(false); msg.textContent = 'Search is not available right now.'; },
      });
      input.addEventListener('input', function () { browsing = null; live.changed(); });
      keyNav(input, results, function () { live.cancel(); });
      function artistRow(x, top) {
        var haveA = holder.artists.map(function (v) { return v.toLowerCase(); }), on = haveA.indexOf(x.name.toLowerCase()) >= 0, url = artistUrl(code, x);
        return resultRow({ cls: 'rrow', top: top, art: x.artwork || '', round: true, title: x.name,
          meta: x.songs ? x.songs + (x.songs === 1 ? ' song here' : ' songs here') : 'Artist',
          actions: [
            url ? h('button', { class: 'btn small ghost', type: 'button', text: 'Songs', onclick: function () { openBrowse(x.name, url); } }) : null,
            h('button', { class: 'btn small', type: 'button', text: on ? 'Added' : 'Add artist', disabled: on || holder.artists.length >= MAX_ARTISTS ? 'disabled' : null, onclick: function () { addArtist(x.name); } }),
          ] });
      }
      function songRow(x, top) {
        var on = holder.songs.map(songKeyOf).indexOf(songKeyOf(x)) >= 0;
        return resultRow({ cls: 'rrow', top: top, art: x.artwork || '', title: x.title, meta: RS.songMeta(x), badge: RS.stateLabel(x),
          actions: [h('button', { class: 'btn small', type: 'button', text: on ? 'Added' : 'Add song', disabled: on || holder.songs.length >= MAX_SONGS ? 'disabled' : null, onclick: function () { addSong(x); } })] });
      }
      function albumRow(x) {
        var roomLeft = holder.songs.length < MAX_SONGS, url = albumUrl(code, x);
        return resultRow({ cls: 'rrow', art: x.artwork || '', title: x.title, meta: 'Album · ' + x.artist, actions: [
          url && /^dz:/.test(String(x.id)) ? h('button', { class: 'btn small ghost', type: 'button', text: 'Songs', onclick: function () { openBrowse(x.title + ' · ' + x.artist, url); } }) : null,
          h('button', { class: 'btn small', type: 'button', text: roomLeft ? 'Add album tracks' : 'Song limit reached', disabled: !roomLeft ? 'disabled' : null, onclick: function (event) { addAlbum(x, event.currentTarget); } }),
        ] });
      }
      var browsing = null;
      function openBrowse(title, url) {
        browsing = { title: title, url: url };
        browse(results, { title: title, url: url, headers: reg ? auth() : {}, row: function (s) { return songRow(s, false); }, back: function () { browsing = null; draw(); } });
      }
      function draw() {
        if (browsing) { openBrowse(browsing.title, browsing.url); return; } // redraw the open list, e.g. after adding a song from it
        results._view = (results._view || 0) + 1;
        results.replaceChildren();
        if (!last) return;
        var a = last.artists || [], t = last.songs || [], albums = last.albums || [];
        var typed = input.value.trim().replace(/\s+/g, ' ');
        var haveA = holder.artists.map(function (x) { return x.toLowerCase(); });
        var canTyped = !a.length && !t.length && !albums.length && typed.length >= 2 && holder.artists.length < MAX_ARTISTS && haveA.indexOf(typed.toLowerCase()) < 0;
        if (!lastInterim) msg.textContent = last.lookupUnavailable ? 'Online search is unavailable; showing matches from the room.' : '';
        if (!a.length && !t.length && !albums.length) {
          if (lastInterim) return;
          msg.textContent += (msg.textContent ? ' ' : '') + 'Nothing in the room or online matches.';
          if (canTyped) msg.textContent += ' You can still add this name as an artist.';
        }
        if (canTyped) results.appendChild(h('div', { class: 'rrow' }, [h('span', { class: 'rname', text: typed }), h('button', { class: 'btn small', type: 'button', id: 'gv-add-typed', text: 'Add artist', onclick: function () { addArtist(typed); } })]));
        // Picks are mostly artists, so artists come first. The top result is highlighted: an artist named exactly what was typed
        // leads the list; otherwise the best song leads the songs.
        var top = last.top, topArtist = top && top.kind === 'artist' ? a.find(function (x) { return x.name === top.name; }) : null;
        if (topArtist) results.appendChild(artistRow(topArtist, true));
        a.forEach(function (x) { if (x !== topArtist) results.appendChild(artistRow(x, false)); });
        t.forEach(function (x, i) { results.appendChild(songRow(x, !topArtist && i === 0)); });
        if (!lastInterim) albums.forEach(function (x) { results.appendChild(albumRow(x)); });
      }
      function change() { showChosen(); draw(); if (onChange) onChange(); }
      function addArtist(name) { holder.artists = holder.artists.concat([name]).slice(0, MAX_ARTISTS); change(); }
      function addSong(x) { holder.songs = holder.songs.concat([{ title: x.title, artist: x.artist }]).slice(0, MAX_SONGS); change(); }
      async function addAlbum(album, button) {
        button.disabled = true; button.textContent = 'Loading tracks…';
        var r;
        try { r = await http('GET', '/api/rooms/' + code + '/search/album/' + encodeURIComponent(album.id), null, reg ? auth() : {}); }
        catch (e) {
          button.disabled = false; button.textContent = 'Add album tracks';
          msg.textContent = 'Could not load this album’s tracks. Try again.';
          return;
        }
        if (!r.ok || !r.data || !Array.isArray(r.data.songs)) {
          button.disabled = false; button.textContent = 'Add album tracks';
          msg.textContent = 'Could not load this album’s tracks. Try again.';
          return;
        }
        var existing = holder.songs.map(songKeyOf), added = [];
        r.data.songs.forEach(function (song) {
          var key = songKeyOf(song);
          if (existing.indexOf(key) < 0 && added.length + holder.songs.length < MAX_SONGS) { added.push(song); existing.push(key); }
        });
        if (!added.length) { button.disabled = false; button.textContent = 'Add album tracks'; msg.textContent = r.data.songs.length ? 'Your five-song limit is full, or these album tracks are already picked.' : 'No tracklist is available for this album.'; return; }
        holder.songs = holder.songs.concat(added);
        change();
        msg.textContent = 'Added ' + added.length + ' track' + (added.length === 1 ? '' : 's') + ' from ' + album.title + '.';
      }
      // A guest who named no genres needs at least one artist or song to go on.
      function lastOne() {
        if (keepOne && keepOne() && holder.artists.length + holder.songs.length === 1) { msg.textContent = 'Add a genre before removing your last artist or song.'; return true; }
        return false;
      }
      function showChosen() {
        var chips = [];
        holder.artists.forEach(function (n) { chips.push(h('button', { class: 'chip', type: 'button', 'aria-pressed': 'true', 'aria-label': 'Remove artist ' + n, text: n + ' ×', onclick: function () { if (lastOne()) return; holder.artists = holder.artists.filter(function (x) { return x !== n; }); change(); } })); });
        holder.songs.forEach(function (x) { chips.push(h('button', { class: 'chip', type: 'button', 'aria-pressed': 'true', 'aria-label': 'Remove song ' + x.title, text: x.title + ' ×', onclick: function () { if (lastOne()) return; holder.songs = holder.songs.filter(function (q) { return songKeyOf(q) !== songKeyOf(x); }); change(); } })); });
        chosen.replaceChildren.apply(chosen, chips);
      }
      showChosen();
      return { el: h('div', { class: 'picker' }, [chosen, input, results, msg]), refresh: function () { showChosen(); draw(); } };
    }

    // One place for a guest's name, genres, artists and songs.
    function picksSection() {
      var meta = h('span', { class: 'meta', id: 'gv-picks-n' });
      var holder = { get artists() { return reg.artists || []; }, set artists(v) { reg.artists = v; }, get songs() { return reg.songs || []; }, set songs(v) { reg.songs = v; } };
      var nameInput = h('input', { type: 'text', id: 'gv-profile-name', maxlength: '20', value: reg.name || '', autocomplete: 'given-name', 'aria-label': 'Your name' });
      var genreBox = h('div', { class: 'chips', id: 'gv-profile-genres' });
      var genreStatus = h('p', { class: 'hint', id: 'gv-profile-status', role: 'status' });
      var pickedGenres = (reg.genres || []).slice();
      var saveProfile = h('button', { class: 'btn small primary', type: 'button', id: 'gv-save-profile', text: 'Save profile', onclick: async function () {
        var name = nameInput.value.trim() || 'Guest';
        var genres = pickedGenres.slice();
        var r = await http('PATCH', '/api/rooms/' + code + '/guests/' + reg.id, { name: name, genres: genres }, auth());
        if (!r.ok) { genreStatus.textContent = (r.data && r.data.error) || 'Could not save your profile. Try again.'; return; }
        reg.name = name; reg.genres = genres; saveReg(); nameInput.value = name;
        genreStatus.textContent = 'Your name and music preferences are saved.';
      } });
      function count() { var n = holder.artists.length + holder.songs.length; meta.textContent = n ? n + ' named' : ''; }
      chipPicker(genreBox, pickedGenres);
      var pk = namedPicker(holder, function () { saveReg(); patch({ artists: reg.artists, songs: reg.songs }); count(); }, function () { return !(reg.genres && reg.genres.length); });
      picksSection.refresh = function () {
        nameInput.value = reg.name || '';
        pickedGenres.splice(0, pickedGenres.length); (reg.genres || []).forEach(function (g) { pickedGenres.push(g); });
        Array.prototype.forEach.call(genreBox.querySelectorAll('button'), function (c) {
          var on = pickedGenres.indexOf(c.getAttribute('data-g')) >= 0;
          c.setAttribute('aria-pressed', on ? 'true' : 'false'); c.disabled = !on && pickedGenres.length >= 4;
        });
        pk.refresh(); count();
      };
      count();
      return h('div', { id: 'gv-picks' }, [
        h('div', { class: 'sec-h' }, [h('h2', { text: 'Your profile and music preferences' }), meta]),
        h('label', { class: 'hint profile-name-label', for: 'gv-profile-name', text: 'Your name' }), nameInput,
        h('h3', { class: 'pref-subhead', text: 'Favourite genres (up to 4; first pick counts most)' }), genreBox,
        h('p', { class: 'hint', text: 'Artists and songs you name count as perfect matches for you, but only play when they fit the room or it is your turn. Only you can see them.' }),
        h('p', { class: 'hint', text: 'MusicBrainz genre tags are checked automatically for up to five named artists. Only artist names are sent.' }),
        pk.el, h('div', { class: 'row profile-save-row' }, [saveProfile, genreStatus]),
      ]);
    }

    // Presence: tell the room we are still here about once a minute, and how long since we touched the page.
    var lastTouch = Date.now(), lastBeat = 0, beatTimer = null;
    function beat() {
      if (!reg) return;
      lastBeat = Date.now();
      http('POST', '/api/rooms/' + code + '/guests/' + reg.id + '/here', { idleSec: Math.round((Date.now() - lastTouch) / 1000), hidden: document.visibilityState === 'hidden' }, auth(), true).catch(function () { /* offline: the connection handles it */ });
    }
    function touch(force) {
      lastTouch = Date.now();
      var needs = st && st.me && (st.me.away || st.me.ask);
      if (force || (needs && Date.now() - lastBeat > 2000)) beat();
    }
    ['pointerdown', 'keydown', 'touchstart', 'scroll'].forEach(function (ev) { window.addEventListener(ev, function () { touch(false); }, { passive: true }); });
    // Going to the background (phone locked, app switched) is not leaving: say so, and the room keeps this guest for the host's doze time.
    document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') touch(true); else beat(); });
    function startBeats() { if (!beatTimer) beatTimer = setInterval(beat, C.beatMs || 60000); }
    function vote(v) { var mine = st && st.now && st.now.myVote; http('POST', '/api/rooms/' + code + '/vote', { v: mine === v ? null : v }, auth()); }
    function patch(p) { http('PATCH', '/api/rooms/' + code + '/guests/' + reg.id, p, auth()); }

    // ----- songs I heard: save them, find them, and let them widen my picks -----
    function savedList() { try { return JSON.parse(lsGet('rb-saved') || '[]') || []; } catch (e) { return []; } }
    function songKey(t) { return (t.title + '|' + t.artist).toLowerCase(); }
    function isSaved(t) { var k = songKey(t); return savedList().some(function (x) { return songKey(x) === k; }); }
    function toggleSaved(t) {
      var k = songKey(t), list = savedList(), i = list.findIndex(function (x) { return songKey(x) === k; });
      if (i >= 0) list.splice(i, 1); else list.unshift({ title: t.title, artist: t.artist, genres: t.genres || [], at: Date.now(), room: code });
      lsSet('rb-saved', JSON.stringify(list.slice(0, 500)));
      if (st) renderPlayed(st);
    }
    function findLinks(t) {
      var q = encodeURIComponent(t.title + ' ' + t.artist), key = songKey(t), details;
      details = h('details', {
        class: 'find',
        open: findOpen[key] ? 'open' : null,
        ontoggle: function () { findOpen[key] = details.open; },
      }, [h('summary', { text: 'Find it', onclick: function () { findOpen[key] = !details.open; } }), h('span', { class: 'findlinks' }, [
        h('a', { href: 'https://open.spotify.com/search/' + q, target: '_blank', rel: 'noopener', text: 'Spotify' }),
        h('a', { href: 'https://music.youtube.com/search?q=' + q, target: '_blank', rel: 'noopener', text: 'YouTube Music' }),
      ])]);
      return details;
    }
    // Adds the first genre of the song that is not already in my picks. At four picks the last (least weight) makes room.
    function widen(t) {
      var msg = $('gv-played-msg'), add = (t.genres || []).filter(function (g) { return reg.genres.indexOf(g) < 0; })[0];
      if (!add) { msg.textContent = 'Its genres are already in your picks.'; return; }
      var picks = reg.genres.slice(); if (picks.length >= 4) picks.pop(); picks.push(add);
      reg.genres = picks; saveReg(); patch({ genres: picks });
      msg.textContent = 'Added ' + add + ' to your picks. The room will start to include it.';
    }
    function songRow(t, withMore) {
      var saved = isSaved(t);
      return h('li', { class: 'prow' }, [
        h('div', { class: 'ptxt' }, [h('div', { class: 'qtitle' }, [document.createTextNode(t.title + ' '), h('span', { text: t.artist })]), h('div', { class: 'tags' }, tagList(t.genres || [])), t.mode === 'request' ? h('span', { class: 'modetag' }, [h('i'), document.createTextNode('Requested')]) : null]),
        h('div', { class: 'pact' }, [
          h('button', { class: 'btn small heart', type: 'button', 'aria-pressed': saved ? 'true' : 'false', 'aria-label': (saved ? 'Remove ' : 'Save ') + t.title, text: saved ? '♥ Saved' : '♡ Save', onclick: function () { toggleSaved(t); } }),
          withMore ? h('button', { class: 'btn small', type: 'button', text: 'More like this', onclick: function () { widen(t); } }) : null,
          findLinks(t),
        ]),
      ]);
    }
    function renderPlayed(s) {
      var ol = $('gv-played'); if (!ol) return;
      var list = s.played || [];
      $('gv-played-n').textContent = list.length ? list.length + (list.length === 1 ? ' song' : ' songs') : '';
      ol.replaceChildren.apply(ol, list.length ? list.map(function (t) { return songRow(t, true); }) : [h('li', { class: 'prow' }, [h('span', { class: 'hint', text: 'Songs will show up here as they play.' })])]);
      var sv = savedList(), sl = $('gv-saved-list');
      $('gv-saved-sum').textContent = 'Songs I saved' + (sv.length ? ' (' + sv.length + ')' : '');
      sl.replaceChildren.apply(sl, sv.length ? sv.map(function (t) { return songRow(t, false); }) : [h('li', { class: 'prow' }, [h('span', { class: 'hint', text: 'Tap Save on a song you like. Your list stays on this phone.' })])]);
      $('gv-saved-copy').hidden = !sv.length;
    }
    async function leave() {
      if (es) es.close(); es = null;
      await http('DELETE', '/api/rooms/' + code + '/guests/' + reg.id, null, auth());
      if (beatTimer) { clearInterval(beatTimer); beatTimer = null; }
      lsDel(regKey); reg = null; st = null; showForm(false, 'You left the room. Join again any time.');
    }

    function renderLive(s) {
      st = s;
      if (!$('gv-title')) return;
      $('gv-count').textContent = s.people + (s.people === 1 ? ' person' : ' people') + ' in the room';
      var it = s.now;
      if (!it) { $('gv-title').textContent = 'Waiting for the music'; $('gv-artist').textContent = ''; $('gv-why').textContent = ''; $('gv-mode-text').textContent = 'Waiting'; $('gv-mode').className = 'badge'; }
      else {
        $('gv-title').textContent = it.track.title; $('gv-artist').textContent = it.track.artist;
        $('gv-mode-text').textContent = it.mode === 'request' ? 'Requested song' : it.mode === 'rotate' ? 'Rotating' : 'Blending'; $('gv-mode').className = 'badge' + (it.mode === 'rotate' ? ' rotate' : '');
        $('gv-why').textContent = (typeof it.fit === 'number' ? 'This one fits you ' + it.fit + '%. ' : '') + it.why;
      }
      $('gv-good').setAttribute('aria-pressed', it && it.myVote === 'up' ? 'true' : 'false');
      $('gv-bad').setAttribute('aria-pressed', it && it.myVote === 'down' ? 'true' : 'false');
      $('gv-skip').setAttribute('aria-pressed', it && it.myVote === 'skip' ? 'true' : 'false');
      $('gv-skip').textContent = it && it.myVote === 'skip' ? 'Cancel skip vote' : 'Skip song';
      $('gv-skip').disabled = !it || !s.me || s.me.status !== 'active';
      $('gv-skip-status').textContent = !it ? '' : (it.skipNeeded === 1 ? 'You are the only active guest. Your vote skips immediately.' : it.skipVotes + ' of ' + it.skipNeeded + ' votes needed to skip (majority of active guests).');
      var ol = $('gv-next'); ol.replaceChildren();
      var upcoming = s.next || [];
      $('gv-next-count').textContent = upcoming.length ? upcoming.length + ' queued' : 'Queue empty';
      upcoming.forEach(function (n, i) { ol.appendChild(h('li', { class: 'nextrow' }, [h('span', { class: 'next-position', text: String(i + 1) }), h('span', { class: 'next-track' }, [document.createTextNode(n.title + ' '), h('span', { text: n.artist + (n.mine ? ' · your turn' : '') })])])); });
      if (!upcoming.length) ol.appendChild(h('li', { class: 'nextrow', text: 'Nothing lined up yet.' }));
      var requests = s.requests || [];
      var rq = $('gv-requests'); rq.replaceChildren();
      requests.forEach(function (x) { rq.appendChild(h('li', { class: 'nextrow' }, [document.createTextNode(x.title + ' '), h('span', { text: x.artist + ' · ' + (x.mine ? 'your request' : 'requested by ' + x.requester) + ' · about ' + x.position + (x.position === 1 ? ' song away' : ' songs away') })])); });
      if (!requests.length) rq.appendChild(h('li', { class: 'nextrow', text: 'No requests waiting.' }));
      if (requestDetails) requestDetails.open = requests.length > 0;
      // The outcome of a request the guest just sent stays readable for a few seconds before the count takes its place again.
      var rh = $('guest-request-hint'); if (rh && !(Number(rh.dataset.holdUntil) > Date.now())) { var limit = Number.isInteger(s.requestLimit) ? s.requestLimit : (s.requestLimitEnabled === false ? 0 : 2); rh.textContent = limit === 0 ? (s.myRequestCount || 0) + ' outstanding requests. There is no per-guest limit.' : (s.myRequestCount || 0) + ' of ' + limit + ' outstanding requests.'; }
      var me = s.me;
      if (me && reg && typeof me.lookupGenres === 'boolean' && me.lookupGenres !== !!reg.lookupGenres) { reg.lookupGenres = me.lookupGenres; saveReg(); if (picksSection.refresh) picksSection.refresh(); }
      if (me && Array.isArray(me.artists) && reg) { var ch = JSON.stringify([me.artists, me.songs, me.genres]) !== JSON.stringify([reg.artists || [], reg.songs || [], reg.genres || []]); if (ch) { reg.artists = me.artists; reg.songs = me.songs; reg.genres = me.genres || []; saveReg(); if (picksSection.refresh) picksSection.refresh(); } }
      if (duelUI) duelUI.update(s.fights);
      if (dressUI && me) dressUI.update(me);
      renderPlayed(s);
      $('gv-ask').hidden = !(me && me.ask && !me.away);
      $('gv-sit').setAttribute('aria-pressed', me && me.sit ? 'true' : 'false');
      $('gv-sit').textContent = me && me.sit ? 'Rejoin the blend' : 'Sit out for now';
      var meMessage = me ? (me.status === 'arriving' ? 'You are in. Your picks count in a few seconds.' : me.away === 'network' ? 'You seem to have left the Wi-Fi, so songs are chosen without you. Open this page when you are back.' : me.away === 'idle' ? 'Songs are chosen without you because you did not answer. Tap anywhere to rejoin the blend.' : me.hostSit ? 'The host has sat you out for now.' : me.sit ? 'You are sitting out, so songs are chosen without you.' : (me.genres.length ? 'Your picks: ' + me.genres.map(gl).join(', ') + '.' : me.inferred && me.inferred.length ? 'Starting you on ' + me.inferred.map(gl).join(', ') + ', guessed from what you named. Change my genres lets you steer it.' : 'The songs you named play as the room\'s music finds them.')) : '';
      if (me && me.lookupGenres && !me.genres.length) {
        if (me.genreLookupStatus === 'pending') meMessage += ' Checking MusicBrainz tags…';
        else if (me.genreLookupStatus === 'no-match') meMessage += ' MusicBrainz had no useful genre tags; the room’s music is used when possible.';
        else if (me.genreLookupStatus === 'unavailable') meMessage += ' MusicBrainz was unavailable; this guess uses the room’s music.';
        else if (me.genreLookupStatus === 'partial') meMessage += ' MusicBrainz could not check all names; some artist tags are used.';
      }
      $('gv-me').textContent = meMessage;
    }

    function connect() {
      if (es) es.close();
      es = new EventSource('/api/rooms/' + code + '/events?gid=' + encodeURIComponent(reg.id) + '&gkey=' + encodeURIComponent(reg.key));
      es.onmessage = function (m) {
        var d; try { d = JSON.parse(m.data); } catch (e) { console.error(e); return; }
        // The room no longer knows this guest (state without "me", or not a guest's view at all): rejoin, as after a dropped connection.
        if (d.role !== 'guest' || !d.me) { es.close(); recover(true); return; }
        try { renderLive(d); } catch (e) { console.error(e); }
      };
      es.onerror = function () { if (es.readyState === EventSource.CLOSED) recover(); };
    }
    var recovering = false;
    // forgotten: the room answered without this guest in it, so there is no point asking whether it still knows them.
    async function recover(forgotten) {
      if (recovering) return;
      recovering = true;
      try { await rejoin(forgotten); } finally { recovering = false; }
    }
    async function rejoin(forgotten) {
      // Server restarted or dropped us: check the room, then rejoin quietly with the same picks.
      var r;
      try { r = await http('GET', '/api/rooms/' + code); } catch (e) { return setTimeout(connect, 4000); } // offline or mid-restart
      if (r.status >= 500 || r.status === 429) return setTimeout(connect, 4000);
      if (r.status === 404 || (r.ok && r.data && r.data.recoveryNeeded)) {
        // A restart empties the room until its host's page brings it back. Keep trying for a few minutes.
        if (!goneAt) goneAt = Date.now();
        if (Date.now() - goneAt > 5 * 60 * 1000) return roomGone();
        if ($('gv-me')) $('gv-me').textContent = 'The room is restarting. Reconnecting you…';
        return setTimeout(connect, 4000);
      }
      goneAt = 0;
      // The host may already have restored us with our original credentials. Check before creating
      // a new guest, otherwise a reconnect racing the host would create a duplicate guest.
      var check = { ok: false, status: 401 };
      if (!forgotten) try { check = await http('POST', '/api/rooms/' + code + '/guests/' + reg.id + '/here', { idleSec: 0, hidden: document.visibilityState === 'hidden' }, auth()); }
      catch (e) { return setTimeout(connect, 4000); }
      if (check.ok) { connect(); return; }
      if (check.status >= 500 || check.status === 429) return setTimeout(connect, 4000);
      var j;
      try { j = await http('POST', '/api/rooms/' + code + '/guests', { name: reg.name, genres: reg.genres, since: reg.since, artists: reg.artists, songs: reg.songs, lookupGenres: true }); } catch (e) { return setTimeout(connect, 4000); }
      if (j.ok) { reg.id = j.data.guestId; reg.key = j.data.guestKey; saveReg(); connect(); }
        else setTimeout(connect, 3000);
    }

    if (reg) { showLive(); } else showForm(false);
  }

  // ---------- big screen (TV / projector) ----------
  function screenView(code) {
    var joinUrl = (C.publicUrl || location.origin) + '/' + code;
    document.body.classList.add('tv-body');
    screenWake().set(true);
    app.replaceChildren(h('div', { class: 'tv' }, [
      h('div', { class: 'tv-join' }, [
        h('div', { id: 'tv-qr', role: 'img', 'aria-label': 'QR code to join' }),
        h('p', { class: 'tv-scan', text: 'Scan to join and pick your music' }),
        h('p', { class: 'tv-url', text: joinUrl.replace(/^https?:\/\//, '') }),
        h('p', { class: 'tv-code', text: code }),
      ]),
      h('div', { class: 'tv-now' }, [
        h('p', { class: 'tv-label', id: 'tv-name', text: 'Now playing' }),
        h('img', { id: 'tv-current-art', class: 'tv-current-art', alt: '', hidden: 'hidden' }),
        h('h1', { id: 'tv-title', text: 'Waiting for the first guest' }),
        h('p', { class: 'tv-artist', id: 'tv-artist' }),
        h('p', { class: 'tv-meta', id: 'tv-meta' }),
        h('h2', { text: 'Up next' }), h('ol', { id: 'tv-next', class: 'tv-next' }),
      ]),
    ]));
    try { $('tv-qr').innerHTML = window.QR.svg(joinUrl, { ecc: 'M', label: 'QR code to join room ' + code }); } catch (e) { $('tv-qr').hidden = true; }
    function draw(st) {
      $('tv-name').textContent = st.name ? st.name : 'Now playing';
      $('tv-title').textContent = st.now ? st.now.title : 'Waiting for the first guest';
      $('tv-artist').textContent = st.now ? st.now.artist : '';
      $('tv-meta').textContent = st.people + (st.people === 1 ? ' person' : ' people') + ' in the room' + (st.now ? (st.now.mode === 'rotate' ? ' · taking turns' : ' · blending everyone\'s taste') : '');
      var currentArt = $('tv-current-art'), currentUrl = st.now && st.now.artwork;
      currentArt.hidden = !currentUrl;
      if (currentUrl && currentArt.src !== currentUrl) currentArt.src = currentUrl;
      if (!currentUrl) currentArt.removeAttribute('src');
      var ol = $('tv-next'); ol.replaceChildren();
      st.next.forEach(function (n) {
        var content = [];
        if (n.artwork) content.push(h('img', { class: 'tv-next-art', src: n.artwork, alt: '', loading: 'lazy' }));
        content.push(h('span', { class: 'tv-next-copy' }, [h('strong', { text: n.title }), h('span', { text: n.artist })]));
        if (n.mode === 'request') content.push(h('small', { class: 'tv-request-label', text: 'REQUEST' }));
        ol.appendChild(h('li', { class: n.mode === 'request' ? 'is-request' : '' }, content));
      });
    }
    var es = new EventSource('/api/rooms/' + code + '/events?screen=1');
    es.onmessage = function (m) { try { draw(JSON.parse(m.data)); } catch (e) { console.error(e); } };
    es.onerror = function () { if (es.readyState === EventSource.CLOSED) { $('tv-title').textContent = 'This room has ended'; } };
  }

  function remoteView(code) {
    var root = h('div', { class: 'remote-wrap' }, [
      h('header', { class: 'remote-head' }, [h('a', { class: 'brand', href: '/', text: 'room blend' }), h('span', { class: 'remote-code', text: 'ROOM ' + code })]),
      h('main', { class: 'remote-main' }, [
        h('p', { class: 'remote-eyebrow', text: 'HOST REMOTE' }), h('h1', { text: 'Room remote' }),
        h('p', { class: 'remote-status', id: 'remote-status', role: 'status', text: 'Connecting to your room…' }),
        h('section', { class: 'remote-now' }, [
          h('span', { class: 'label', text: 'NOW PLAYING' }), h('h2', { id: 'remote-title', text: 'Loading…' }), h('p', { id: 'remote-artist' }),
          h('div', { class: 'remote-controls' }, [h('button', { class: 'btn primary', id: 'remote-skip', type: 'button', text: 'Next song' }), h('button', { class: 'btn', id: 'remote-pause', type: 'button', text: 'Pause' })]),
        ]),
        h('section', { class: 'panel remote-request' }, [
          h('h2', { text: 'Add a song' }),
          h('form', { id: 'remote-request-form', class: 'host-add-song', autocomplete: 'off' }, [
            h('label', { for: 'remote-request-title', text: 'Song' }), h('input', { id: 'remote-request-title', maxlength: '100', required: 'required', placeholder: 'Song title', autocomplete: 'off' }),
            h('label', { for: 'remote-request-artist', text: 'Artist' }), h('input', { id: 'remote-request-artist', maxlength: '100', required: 'required', placeholder: 'Artist name', autocomplete: 'off' }),
            h('p', { class: 'hint', id: 'remote-search-status', role: 'status' }), h('p', { class: 'hint', id: 'remote-request-status', role: 'status' }),
            h('button', { class: 'btn primary', type: 'submit', text: 'Add to queue' }),
          ]),
        ]),
        h('section', { class: 'panel remote-queue' }, [h('h2', { text: 'Requested songs' }), h('ol', { id: 'remote-requests', class: 'queue' })]),
      ]),
    ]);
    app.replaceChildren(root);
    var state = null, connected = false, busy = false, paused = false;
    var endpoint = '/api/me/rooms/' + code + '/remote';
    async function load() {
      var r = await http('GET', endpoint);
      if (!r.ok) {
        $('remote-status').textContent = r.status === 401 ? 'Sign in to the account that owns this room to use its remote.' : 'This room is not available to your account.';
        $('remote-skip').disabled = $('remote-pause').disabled = true; return;
      }
      connected = !!r.data.connected; paused = !!r.data.paused; update(r.data.state);
      $('remote-status').textContent = connected ? 'Playback station connected' : 'Playback station offline — open the host page on the music PC';
    }
    function update(st) {
      if (!st) return; state = st;
      $('remote-title').textContent = st.now ? st.now.track.title : 'Waiting for music';
      $('remote-artist').textContent = st.now ? st.now.track.artist : 'The room will show its next song here.';
      paused = !!st.remotePaused;
      $('remote-pause').textContent = paused ? 'Resume stream' : 'Pause stream';
      $('remote-pause').disabled = !connected || !st.now; $('remote-skip').disabled = !connected || !st.now;
      var list = $('remote-requests'); list.replaceChildren();
      (st.requests || []).forEach(function (q) { list.appendChild(h('li', { class: 'queue-row' }, [h('strong', { text: q.title }), h('span', { text: q.artist })])); });
      if (!(st.requests || []).length) list.appendChild(h('li', { class: 'hint', text: 'No requests waiting.' }));
    }
    async function act(action, data) {
      if (busy) return null; busy = true;
      var r = await http('POST', endpoint, Object.assign({ action: action }, data || {})); busy = false;
      if (!r.ok) $('remote-request-status').textContent = (r.data && r.data.error) || 'Could not control this room.';
      else if (r.data && r.data.state) update(r.data.state);
      return r;
    }
    $('remote-skip').addEventListener('click', function () { act('skip'); });
    $('remote-pause').addEventListener('click', function () { act(paused ? 'resume' : 'pause'); });
    songAutocomplete(code, $('remote-request-title'), $('remote-request-artist'), $('remote-search-status'), {}, function () { $('remote-request-form').requestSubmit(); });
    $('remote-request-form').addEventListener('submit', async function (e) {
      e.preventDefault();
      var title = $('remote-request-title').value.trim(), artist = $('remote-request-artist').value.trim();
      var r = await act('request', { title: title, artist: artist });
      if (r && r.ok) { $('remote-request-title').value = ''; $('remote-request-artist').value = ''; var sg = $('remote-request-form').querySelector('.song-suggestions'); if (sg) sg.reset(); $('remote-request-status').textContent = 'Added to the room’s request queue.'; }
    });
    var es = new EventSource('/api/rooms/' + code + '/events?remote=1');
    es.onmessage = function (m) { try { update(JSON.parse(m.data)); } catch (e) { /* ignore malformed update */ } };
    es.onerror = function () { $('remote-status').textContent = 'Reconnecting to the room…'; };
    load(); setInterval(load, 10000);
  }

  // ---------- router ----------
  function route() {
    var p = location.pathname, m;
    if (p === '/callback') {
      app.replaceChildren(h('p', { class: 'boot', text: 'Finishing sign-in…' }));
      SP.handleCallback().then(function (to) { location.replace(to); }).catch(function (e) {
        app.replaceChildren(h('div', { class: 'wrap' }, [h('div', { class: 'hero' }, [h('h1', { text: 'Spotify sign-in did not finish' }), h('p', { class: 'lead', text: e.message || 'Try again.' }), h('a', { class: 'btn primary', href: '/', text: 'Back' })])]));
      });
    } else if ((m = p.match(/^\/remote\/([A-Za-z0-9]{5})$/))) remoteView(m[1].toUpperCase());
    else if ((m = p.match(/^\/host\/([A-Za-z0-9]{5})$/))) hostView(m[1].toUpperCase());
    else if ((m = p.match(/^\/screen\/([A-Za-z0-9]{5})$/))) screenView(m[1].toUpperCase());
    else if ((m = p.match(/^\/([A-Za-z0-9]{5})$/))) { history.replaceState(null, '', '/r/' + m[1].toUpperCase()); guestView(m[1].toUpperCase()); }
    else if ((m = p.match(/^\/r\/([A-Za-z0-9]{5})$/))) guestView(m[1].toUpperCase());
    else if (p === '/demo') demoPage();
    else landing();
  }
  function demoPage() {
    app.replaceChildren(h('div', { class: 'wrap' }, [h('div', { class: 'hero' }, [
      h('a', { class: 'back', href: '/', text: '\u2190 Back' }),
      h('h1', { text: 'See how it blends' }),
      h('p', { class: 'lead', text: 'Tap people in and out of the room, or add your own taste. These are the songs Room Blend would line up.' }),
      h('div', { id: 'demo-mount' }),
      h('div', { class: 'cta-row' }, [h('a', { class: 'btn primary big', href: '/', text: 'Start a room' })]),
    ])]));
  }
  route();
})();
