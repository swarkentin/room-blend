// The playlist editor in the host's Music tab (public/house.js): name, search, 30-second previews, a pasted YouTube playlist,
// reorder (drag, or the arrow buttons) and remove (with Undo). It edits one playlist at a time and reports every change; the
// Music tab decides where it is kept (the host's account library or the room), saves it automatically, and puts its own
// buttons (Play in this room, Delete) in the editor's header: RoomBlendPlaylistEditor.create(onChange) -> { el, actions, get, open, add }.
// RoomBlendPlaylistEditor.cover(name, songs) draws a playlist's cover tile (artwork mosaic, or a coloured initial).
(function () {
  'use strict';
  var MAX = 500, FILTER_FROM = 9, UNDO_MS = 8000;
  function key(s) { return (s.title + '|' + s.artist).toLowerCase().replace(/[^a-z0-9|]+/g, ' ').trim(); }
  function fold(s) { return String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, ''); }
  function make(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }

  // A playlist's cover: four covers from its songs, or one, or a coloured tile with its first letter.
  function cover(name, songs, big) {
    var tile = make('span', 'pl-cover' + (big ? ' big' : '')); tile.setAttribute('aria-hidden', 'true');
    var arts = [];
    (songs || []).forEach(function (s) { if (s.artwork && arts.indexOf(s.artwork) < 0 && arts.length < 4) arts.push(s.artwork); });
    if (arts.length) {
      (arts.length >= 4 ? arts : arts.slice(0, 1)).forEach(function (src) {
        var img = make('img'); img.src = src; img.alt = ''; img.loading = 'lazy'; img.referrerPolicy = 'no-referrer';
        img.onerror = function () { img.remove(); };
        tile.appendChild(img);
      });
      if (arts.length >= 4) tile.classList.add('mosaic');
      return tile;
    }
    var n = String(name || '').trim(), hash = 0;
    for (var i = 0; i < n.length; i++) hash = (hash * 31 + n.charCodeAt(i)) >>> 0;
    tile.classList.add('initial');
    tile.style.setProperty('--tile', 'var(--g' + (hash % 6 + 1) + ')');
    tile.textContent = (n.match(/[\p{L}\p{N}]/u) || ['♪'])[0].toUpperCase();
    return tile;
  }

  // One preview at a time, from Deezer's 30-second clips. Starting another, or closing the panel, stops the last.
  var audio = null, playingBtn = null;
  function stopPreview() { if (playingBtn) playingBtn._set(false); playingBtn = null; if (audio) { audio.pause(); audio.removeAttribute('src'); } }
  function wirePreview(b, song, set) {
    b._set = set; set(false);
    b.addEventListener('click', function () {
      if (playingBtn === b) { stopPreview(); return; }
      stopPreview();
      audio = audio || new Audio();
      audio.src = song.preview; audio.volume = 0.8;
      audio.onended = stopPreview;
      audio.play().then(function () { playingBtn = b; set(true); }).catch(stopPreview);
    });
    return b;
  }
  // In search results: a plain "Preview" button.
  function previewButton(h, song) {
    if (!song.preview) return null;
    var b = h('button', { type: 'button', class: 'btn small ghost', title: '30-second preview on this device only' });
    return wirePreview(b, song, function (on) { b.textContent = on ? 'Stop' : 'Preview'; b.setAttribute('aria-pressed', on ? 'true' : 'false'); });
  }
  // In the playlist: the song's cover is the play button.
  function artPreview(h, song) {
    var art = h('span', { class: 'sr-art' }, song.artwork ? [h('img', { src: song.artwork, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer', onerror: function () { this.remove(); } })] : []);
    if (!song.preview) { art.setAttribute('aria-hidden', 'true'); return art; }
    var b = h('button', { type: 'button', class: 'pl-art', title: '30-second preview on this device only' }, [art, h('span', { class: 'pl-art-icon', 'aria-hidden': 'true' })]);
    return wirePreview(b, song, function (on) { b.setAttribute('aria-pressed', on ? 'true' : 'false'); b.setAttribute('aria-label', (on ? 'Stop preview of ' : 'Preview ') + song.title); });
  }
  // What a room song keeps: the preview link is only for building the list.
  function forSaving(s) { var o = { title: s.title, artist: s.artist }; ['id', 'yt', 'artwork', 'duration', 'genres'].forEach(function (k) { if (s[k] !== undefined) o[k] = s[k]; }); return o; }
  function totalTime(songs) {
    var sec = songs.reduce(function (t, s) { return t + (Number(s.duration) || 0); }, 0);
    if (!sec) return '';
    var hrs = Math.floor(sec / 3600), min = Math.round((sec % 3600) / 60);
    return hrs ? hrs + ' h ' + min + ' min' : min + ' min';
  }
  var ICON_SEARCH = '<svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true"><circle cx="8.5" cy="8.5" r="5.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M13 13l4.5 4.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';

  /** @param {() => void} onChange called whenever the host changes the playlist */
  function create(onChange) {
    var H = window.RoomBlendHost, UI = window.RoomBlendUI, RS = window.RBSearch;
    if (!H || !UI || !UI.liveSearch || !RS) return null;
    var h = UI.h, http = UI.http, code = H.code;
    var u = { songs: [], name: 'House playlist', id: null };
    var body = h('div', { class: 'pl-editor', id: 'pl-editor' });

    // ---- header: cover, name, size, and the Music tab's buttons ----
    var coverBox = h('div', { class: 'pl-cover-box' });
    var nameInput = h('input', { type: 'text', id: 'pl-name', class: 'pl-name', maxlength: '60', autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Playlist name', placeholder: 'Name this playlist', title: 'Rename' });
    var summary = h('p', { class: 'pl-summary', role: 'status' });
    var actions = h('div', { class: 'pl-actions' });
    body.append(h('div', { class: 'pl-head' }, [coverBox, h('div', { class: 'pl-head-text' }, [nameInput, summary]), actions]));

    // ---- add songs: search, or a whole YouTube playlist ----
    var search = h('input', { type: 'search', id: 'pl-q', maxlength: '80', autocomplete: 'off', placeholder: 'Add songs: search a song, artist or album', 'aria-label': 'Search for songs to add' });
    var searchWrap = h('div', { class: 'pl-search' }, [search]);
    searchWrap.insertAdjacentHTML('afterbegin', ICON_SEARCH);
    var results = h('div', { id: 'pl-results', class: 'song-suggestions pl-results', role: 'listbox', 'aria-label': 'Songs to add', hidden: 'hidden' });
    var searchMsg = h('p', { class: 'hint pl-search-msg', role: 'status' });
    // Its songs keep their videos, so they play through YouTube with no key.
    var ytLink = h('input', { type: 'url', id: 'pl-yt-link', placeholder: 'https://www.youtube.com/playlist?list=…', 'aria-label': 'YouTube playlist link', autocomplete: 'off' });
    var ytBtn = h('button', { type: 'button', class: 'btn', id: 'pl-yt-import', text: 'Add from YouTube' });
    var ytMsg = h('p', { class: 'hint', role: 'status', id: 'pl-yt-msg' });
    var yt = h('details', { class: 'pl-yt' }, [
      h('summary', { text: 'Paste a YouTube playlist' }),
      h('div', { class: 'pl-yt-body' }, [
        h('p', { class: 'hint', text: 'Any public or unlisted YouTube playlist (the first 200 videos). Its songs play through YouTube, with or without a Google key.' }),
        h('div', { class: 'row' }, [ytLink, ytBtn]), ytMsg,
      ]),
    ]);
    body.append(h('div', { class: 'pl-add' }, [searchWrap, searchMsg, results, yt]));
    yt.addEventListener('toggle', function () { if (yt.open) ytLink.focus(); });
    ytLink.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); ytBtn.click(); } });
    ytBtn.addEventListener('click', async function () {
      var src = window.Providers && window.Providers.get && window.Providers.get('youtube');
      if (!src || !src.importPlaylist) { ytMsg.textContent = 'YouTube is not available on this page.'; return; }
      ytBtn.disabled = true;
      try {
        var got = await src.importPlaylist(ytLink.value, function (text) { ytMsg.textContent = text; });
        var n = add(got.songs);
        ytMsg.textContent = n
          ? 'Added ' + n + (n === 1 ? ' song' : ' songs') + (got.skipped ? '. Left out ' + got.skipped + ' that were unavailable or not clearly a song.' : '.')
          : got.songs.length ? 'Those songs are already in the playlist.' : 'No songs could be read from that playlist.';
        if (n) ytLink.value = '';
      } catch (e) { ytMsg.textContent = e.message || 'Could not read that playlist.'; }
      ytBtn.disabled = false;
    });

    // ---- the songs ----
    var filter = h('input', { type: 'search', id: 'pl-filter', class: 'pl-filter', autocomplete: 'off', placeholder: 'Find in this playlist', 'aria-label': 'Find in this playlist' });
    var filterNote = h('span', { class: 'pl-filter-note', role: 'status' });
    var listHead = h('div', { class: 'pl-list-head' }, [filter, filterNote]);
    var undoBar = h('div', { class: 'pl-undo', role: 'status', hidden: 'hidden' });
    var list = h('ol', { class: 'pl-songs', id: 'pl-songs', 'aria-label': 'Songs in this playlist' });
    var empty = h('div', { class: 'pl-empty' }, [
      h('p', { class: 'pl-empty-title', text: 'This playlist is empty' }),
      h('p', { class: 'hint', text: 'Search above to add songs, or paste a YouTube playlist.' }),
    ]);
    body.append(listHead, undoBar, list, empty);

    function dirty() { if (onChange) onChange(); }
    function have(s) { var k = key(s); return u.songs.some(function (x) { return key(x) === k; }); }
    function add(songs) {
      var added = 0;
      songs.forEach(function (s) { if (u.songs.length < MAX && !have(s)) { u.songs.push(Object.assign({}, s)); added++; } });
      if (added) { dirty(); renderList(); refreshResults(); }
      return added;
    }
    // Move a song and keep the keyboard where it was (the same button on the song's new row).
    function move(from, to, focusAct) {
      if (to < 0 || to >= u.songs.length || from === to) return;
      var x = u.songs.splice(from, 1)[0]; u.songs.splice(to, 0, x);
      dirty(); renderList();
      if (focusAct) {
        var row = list.querySelector('li[data-i="' + to + '"]'), b = row && row.querySelector('[data-act="' + focusAct + '"]');
        if (b && b.disabled) b = row.querySelector('[data-act="' + (focusAct === 'up' ? 'down' : 'up') + '"]');
        if (b) b.focus();
      }
    }
    var undo = null;
    function remove(i) {
      var s = u.songs.splice(i, 1)[0];
      clearTimeout(undo && undo.timer);
      undo = { song: s, at: i, timer: setTimeout(hideUndo, UNDO_MS) };
      undoBar.replaceChildren(
        h('span', null, ['Removed ', h('strong', { text: s.title }), '.']),
        h('button', { type: 'button', class: 'btn small ghost', id: 'pl-undo', text: 'Undo', onclick: function () {
          if (!undo) return;
          if (u.songs.length < MAX && !have(undo.song)) { u.songs.splice(Math.min(undo.at, u.songs.length), 0, undo.song); dirty(); renderList(); refreshResults(); }
          hideUndo();
        } }));
      undoBar.hidden = false;
      dirty(); renderList(); refreshResults();
      // Keep the keyboard in the list: on the next song's Remove, or the one before.
      var next = list.querySelector('li[data-i="' + Math.min(i, u.songs.length - 1) + '"] [data-act="remove"]');
      if (next) next.focus();
    }
    function hideUndo() { if (undo) clearTimeout(undo.timer); undo = null; undoBar.hidden = true; undoBar.replaceChildren(); }

    function renderHead() {
      var t = totalTime(u.songs);
      summary.textContent = u.songs.length ? u.songs.length + (u.songs.length === 1 ? ' song' : ' songs') + (t ? ' · ' + t : '') + (u.songs.length >= MAX ? ' · full' : '') : 'No songs yet';
      coverBox.replaceChildren(cover(nameInput.value || u.name, u.songs, true));
    }
    function iconBtn(act, label, glyph, onClick, disabled) {
      return h('button', { type: 'button', class: 'pl-icon' + (act === 'remove' ? ' danger' : ''), 'data-act': act, 'aria-label': label, title: label, disabled: disabled ? 'disabled' : null, text: glyph, onclick: onClick });
    }
    function renderList() {
      renderHead();
      var q = fold(filter.value.trim()), n = u.songs.length;
      listHead.hidden = n < FILTER_FROM && !q;
      list.classList.toggle('filtering', !!q);
      empty.hidden = n > 0;
      var frag = document.createDocumentFragment(), shown = 0;
      u.songs.forEach(function (s, i) {
        if (q && fold(s.title + ' ' + s.artist + ' ' + (s.album || '')).indexOf(q) < 0) return;
        shown++;
        var li = h('li', { class: 'pl-song', 'data-i': i }, [
          h('span', { class: 'pl-num', 'aria-hidden': 'true' }, [h('span', { class: 'pl-n', text: String(i + 1) }), h('span', { class: 'pl-grip', title: 'Drag to reorder', text: '⠿' })]),
          artPreview(h, s),
          h('span', { class: 'sr-text' }, [h('span', { class: 'sr-title', text: s.title }), h('span', { class: 'sr-meta', text: [s.artist, s.album].filter(Boolean).join(' · ') })]),
          h('span', { class: 'pl-dur', text: RS.duration(s.duration) || '' }),
          h('span', { class: 'pl-row-actions' }, [
            iconBtn('up', 'Move ' + s.title + ' up', '↑', function () { move(i, i - 1, 'up'); }, i === 0 || q),
            iconBtn('down', 'Move ' + s.title + ' down', '↓', function () { move(i, i + 1, 'down'); }, i === n - 1 || q),
            iconBtn('remove', 'Remove ' + s.title, '✕', function () { remove(i); }),
          ]),
        ]);
        frag.appendChild(li);
      });
      list.replaceChildren(frag);
      filterNote.textContent = q ? (shown ? shown + ' of ' + n : 'No song matches') + ' · clear to reorder' : '';
    }
    filter.addEventListener('input', renderList);
    filter.addEventListener('keydown', function (e) { if (e.key === 'Escape' && filter.value) { e.preventDefault(); filter.value = ''; renderList(); } });

    // Drag a song by its number (the grip) to move it. Touch screens use the arrows.
    var drag = null;
    function clearMarks() { list.querySelectorAll('.drop-before, .drop-after, .dragging').forEach(function (x) { x.classList.remove('drop-before', 'drop-after', 'dragging'); }); }
    list.addEventListener('pointerdown', function (e) {
      var grip = e.target.closest('.pl-num'); if (!grip || list.classList.contains('filtering')) return;
      var li = grip.closest('li'); li.draggable = true;
      var off = function () { li.draggable = false; document.removeEventListener('pointerup', off); };
      document.addEventListener('pointerup', off);
    });
    list.addEventListener('dragstart', function (e) {
      var li = e.target.closest && e.target.closest('li.pl-song'); if (!li || !li.draggable) return;
      drag = { from: +li.getAttribute('data-i'), to: null };
      e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', u.songs[drag.from].title);
      requestAnimationFrame(function () { li.classList.add('dragging'); });
    });
    list.addEventListener('dragover', function (e) {
      if (!drag) return;
      var li = e.target.closest('li.pl-song'); if (!li) return;
      e.preventDefault(); e.dataTransfer.dropEffect = 'move';
      var r = li.getBoundingClientRect(), after = e.clientY > r.top + r.height / 2, i = +li.getAttribute('data-i');
      var to = after ? i + 1 : i; if (to > drag.from) to--;
      if (to === drag.to) return;
      drag.to = to;
      list.querySelectorAll('.drop-before, .drop-after').forEach(function (x) { x.classList.remove('drop-before', 'drop-after'); });
      if (to !== drag.from) li.classList.add(after ? 'drop-after' : 'drop-before');
    });
    list.addEventListener('drop', function (e) {
      if (!drag) return; e.preventDefault();
      var d = drag; drag = null; clearMarks();
      if (d.to != null) move(d.from, d.to);
    });
    list.addEventListener('dragend', function (e) { drag = null; clearMarks(); var li = e.target.closest && e.target.closest('li'); if (li) li.draggable = false; });

    // ---- search results ----
    function songRow(s) {
      var on = have(s);
      return UI.resultRow({ tag: 'div', art: s.artwork || '', title: s.title, meta: RS.songMeta(s), badge: s.explicit ? 'Explicit' : '', actions: [
        previewButton(h, s),
        h('button', { type: 'button', class: 'btn small' + (on ? ' added' : ''), text: on ? 'Added' : 'Add', disabled: on || u.songs.length >= MAX ? 'disabled' : null, onclick: function () { add([s]); } }),
      ] });
    }
    function openRow(item, kind) {
      var url = kind === 'artist' ? UI.artistUrl(code, item) : UI.albumUrl(code, item);
      if (!url) return null;
      var title = kind === 'artist' ? item.name : item.title + ' · ' + item.artist;
      var open = function () {
        UI.browse(results, { title: title, url: url, headers: H.headers, row: songRow, back: refreshResults });
        // An album can be added whole once its tracks are open.
        if (kind === 'album') setTimeout(function () {
          var head = results.querySelector('.sr-browse-head');
          if (head && !head.querySelector('.pl-add-all')) head.appendChild(h('button', { type: 'button', class: 'btn small pl-add-all', text: 'Add all', onclick: async function () {
            var r = await http('GET', url, null, H.headers);
            var n = r.ok && r.data && Array.isArray(r.data.songs) ? add(r.data.songs) : 0;
            searchMsg.textContent = n ? 'Added ' + n + (n === 1 ? ' song' : ' songs') + ' from ' + item.title + '.' : 'Those songs are already in the playlist.';
          } }));
        }, 0);
      };
      return UI.resultRow({ tag: 'div', art: item.artwork || '', round: kind === 'artist', title: kind === 'artist' ? item.name : item.title,
        meta: kind === 'artist' ? 'Artist' : 'Album · ' + item.artist, actions: [h('button', { type: 'button', class: 'btn small', text: 'See songs', onclick: open })] });
    }
    var last = null;
    function draw(data, interim) {
      last = { data: data, interim: interim };
      results._view = (results._view || 0) + 1;
      results.replaceChildren();
      var songs = data.songs || [], top = data.top;
      if (top && top.kind === 'artist') { var tr = openRow(top, 'artist'); if (tr) { tr.classList.add('sr-top'); results.appendChild(tr); } }
      songs.forEach(function (s) { results.appendChild(songRow(s)); });
      if (!interim) {
        (data.artists || []).filter(function (a) { return !top || top.kind !== 'artist' || a.name !== top.name; }).slice(0, 3).forEach(function (a) { var r = openRow(a, 'artist'); if (r) results.appendChild(r); });
        (data.albums || []).slice(0, 4).forEach(function (al) { var r = openRow(al, 'album'); if (r) results.appendChild(r); });
      }
      results.hidden = !results.children.length;
      searchMsg.textContent = interim ? 'Looking for more…' : results.children.length ? '' : (data.lookupUnavailable ? 'Online search is unavailable right now.' : 'Nothing found. Try another search.');
    }
    function refreshResults() { if (last && !results.querySelector('.sr-browse-head')) draw(last.data, last.interim); }
    var live = UI.liveSearch({
      query: function () { return search.value.trim(); },
      url: function (q) { return '/api/rooms/' + code + '/search?q=' + encodeURIComponent(q); },
      headers: function () { return H.headers; },
      onClear: function () { last = null; results._view = (results._view || 0) + 1; results.replaceChildren(); results.hidden = true; searchMsg.textContent = ''; },
      onLoading: function () { last = null; results._view = (results._view || 0) + 1; results.replaceChildren(); results.hidden = true; searchMsg.textContent = 'Searching…'; },
      onResults: function (data, q, interim) { draw(data, interim); },
      onError: function () { searchMsg.textContent = 'Search is not available right now.'; },
    });
    search.addEventListener('input', live.changed);
    UI.keyNav(search, results, function () { live.cancel(); });

    nameInput.addEventListener('input', function () { u.name = nameInput.value; renderHead(); dirty(); });
    nameInput.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); search.focus(); } });

    u.el = body;
    u.actions = actions;
    u.stopPreview = stopPreview;
    // Add songs from elsewhere (Now playing, the Played list): reported as a change, so they save with the rest. Returns how many were new.
    u.add = function (songs) { return add((songs || []).map(forSaving)); };
    // The playlist being edited: {id, name, songs}. songs is empty for a new one.
    u.get = function () {
      var name = nameInput.value.replace(/\s+/g, ' ').trim() || 'House playlist';
      return { id: u.id, name: name, songs: u.songs.map(forSaving) };
    };
    // Open a playlist to edit (no change is reported for this).
    u.open = function (pl) {
      stopPreview(); hideUndo();
      var same = (pl && pl.id || null) === u.id;
      u.id = pl && pl.id || null; u.songs = pl && pl.songs ? pl.songs.slice() : []; u.name = pl && pl.name || 'House playlist';
      if (!same) filter.value = '';
      nameInput.value = u.name; renderList(); refreshResults();
    };
    renderList();
    return u;
  }

  window.RoomBlendPlaylistEditor = { create: create, cover: cover };
})();
