// The playlist editor in the host's Music tab (public/house.js): name, search, 30-second previews, a pasted YouTube playlist,
// reorder and remove. It edits one playlist at a time and reports every change; the Music tab decides where it is kept
// (the host's account library or the room) and saves it automatically: RoomBlendPlaylistEditor.create(onChange) -> { el, get, open }.
(function () {
  'use strict';
  var C = window.CONFIG || {};
  var MAX = 500;
  function key(s) { return (s.title + '|' + s.artist).toLowerCase().replace(/[^a-z0-9|]+/g, ' ').trim(); }

  // One preview at a time, from Deezer's 30-second clips. Starting another, or closing the panel, stops the last.
  var audio = null, playingBtn = null;
  function stopPreview() { if (audio) { audio.pause(); audio.removeAttribute('src'); } if (playingBtn) { playingBtn.textContent = 'Preview'; playingBtn.setAttribute('aria-pressed', 'false'); } playingBtn = null; }
  function previewButton(h, song) {
    if (!song.preview) return null;
    var b = h('button', { type: 'button', class: 'btn small ghost', 'aria-pressed': 'false', text: 'Preview', title: '30-second preview on this device only' });
    b.addEventListener('click', function () {
      if (playingBtn === b) { stopPreview(); return; }
      stopPreview();
      audio = audio || new Audio();
      audio.src = song.preview; audio.volume = 0.8;
      audio.onended = stopPreview;
      audio.play().then(function () { playingBtn = b; b.textContent = 'Stop'; b.setAttribute('aria-pressed', 'true'); }).catch(stopPreview);
    });
    return b;
  }
  // What a room song keeps: the preview link is only for building the list.
  function forSaving(s) { var o = { title: s.title, artist: s.artist }; ['id', 'yt', 'artwork', 'duration', 'genres'].forEach(function (k) { if (s[k] !== undefined) o[k] = s[k]; }); return o; }
  function totalTime(songs) {
    var sec = songs.reduce(function (t, s) { return t + (Number(s.duration) || 0); }, 0);
    if (!sec) return '';
    var hrs = Math.floor(sec / 3600), min = Math.round((sec % 3600) / 60);
    return hrs ? hrs + ' h ' + min + ' min' : min + ' min';
  }

  /** @param {() => void} onChange called whenever the host changes the playlist */
  function create(onChange) {
    var H = window.RoomBlendHost, UI = window.RoomBlendUI, RS = window.RBSearch;
    if (!H || !UI || !UI.liveSearch || !RS) return null;
    var h = UI.h, http = UI.http, code = H.code;
    var u = { songs: [], name: 'House playlist', id: null };
    var body = h('div', { class: 'pl-editor', id: 'pl-editor' });
    var nameInput = h('input', { type: 'text', id: 'pl-name', class: 'pl-name', maxlength: '60', 'aria-label': 'Playlist name', placeholder: 'Playlist name' });
    body.append(nameInput);

    // Search and add.
    var search = h('input', { type: 'search', id: 'pl-q', class: 'genre-search', maxlength: '80', autocomplete: 'off', placeholder: 'Add songs: search a song, artist or album', 'aria-label': 'Search for songs to add' });
    var results = h('div', { id: 'pl-results', class: 'song-suggestions', role: 'listbox', 'aria-label': 'Songs to add', hidden: 'hidden' });
    var searchMsg = h('p', { class: 'hint', role: 'status' });
    body.append(search, searchMsg, results);

    // Or bring a whole YouTube playlist: its songs keep their videos, so they play through YouTube with no key.
    var ytLink = h('input', { type: 'url', id: 'pl-yt-link', placeholder: 'https://www.youtube.com/playlist?list=…', 'aria-label': 'YouTube playlist link', autocomplete: 'off' });
    var ytBtn = h('button', { type: 'button', class: 'btn', id: 'pl-yt-import', text: 'Add from YouTube' });
    var ytMsg = h('p', { class: 'hint', role: 'status', id: 'pl-yt-msg' });
    body.append(h('details', { class: 'pl-yt' }, [
      h('summary', { text: 'Paste a YouTube playlist' }),
      h('p', { class: 'hint', text: 'Any public or unlisted YouTube playlist (the first 200 videos). Its songs play through YouTube, with or without a Google key.' }),
      h('div', { class: 'row' }, [ytLink, ytBtn]), ytMsg,
    ]));
    ytBtn.addEventListener('click', async function () {
      var src = window.Providers && window.Providers.get && window.Providers.get('youtube');
      if (!src || !src.importPlaylist) { ytMsg.textContent = 'YouTube is not available on this page.'; return; }
      ytBtn.disabled = true;
      try {
        var got = await src.importPlaylist(ytLink.value, function (text) { ytMsg.textContent = text; });
        var n = add(got.songs);
        ytMsg.textContent = n
          ? 'Added ' + n + (n === 1 ? ' song' : ' songs') + (got.skipped ? '. Left out ' + got.skipped + ' that were unavailable or not clearly a song.' : '.') + ''
          : got.songs.length ? 'Those songs are already in the playlist.' : 'No songs could be read from that playlist.';
        if (n) ytLink.value = '';
      } catch (e) { ytMsg.textContent = e.message || 'Could not read that playlist.'; }
      ytBtn.disabled = false;
    });

    // The list itself.
    var summary = h('p', { class: 'hint pl-summary', role: 'status' });
    var list = h('ol', { class: 'pl-songs', id: 'pl-songs' });
    body.append(summary, list);

    function dirty() { if (onChange) onChange(); }
    function have(s) { var k = key(s); return u.songs.some(function (x) { return key(x) === k; }); }
    function add(songs) {
      var added = 0;
      songs.forEach(function (s) { if (u.songs.length < MAX && !have(s)) { u.songs.push(Object.assign({}, s)); added++; } });
      if (added) { dirty(); renderList(); refreshResults(); }
      return added;
    }

    function renderList() {
      list.replaceChildren();
      var t = totalTime(u.songs);
      summary.textContent = u.songs.length ? u.songs.length + (u.songs.length === 1 ? ' song' : ' songs') + (t ? ' · ' + t : '') + (u.songs.length >= MAX ? ' · full' : '') : 'No songs yet. Search above to add some.';
      u.songs.forEach(function (s, i) {
        var up = h('button', { type: 'button', class: 'btn small ghost', text: '↑', 'aria-label': 'Move ' + s.title + ' up', disabled: i === 0 ? 'disabled' : null });
        var down = h('button', { type: 'button', class: 'btn small ghost', text: '↓', 'aria-label': 'Move ' + s.title + ' down', disabled: i === u.songs.length - 1 ? 'disabled' : null });
        var del = h('button', { type: 'button', class: 'btn small ghost', text: 'Remove', 'aria-label': 'Remove ' + s.title });
        up.addEventListener('click', function () { var x = u.songs.splice(i, 1)[0]; u.songs.splice(i - 1, 0, x); dirty(); renderList(); list.children[i - 1].querySelector('button').focus(); });
        down.addEventListener('click', function () { var x = u.songs.splice(i, 1)[0]; u.songs.splice(i + 1, 0, x); dirty(); renderList(); var b = list.children[i + 1].querySelectorAll('button'); b[b.length > 3 ? 2 : 1].focus(); });
        del.addEventListener('click', function () { u.songs.splice(i, 1); dirty(); renderList(); refreshResults(); });
        var row = UI.resultRow({ tag: 'div', art: s.artwork || '', title: s.title, meta: RS.songMeta(s), actions: [previewButton(h, s), up, down, del] });
        list.appendChild(h('li', null, [row]));
      });
    }

    function songRow(s) {
      var on = have(s);
      return UI.resultRow({ tag: 'div', art: s.artwork || '', title: s.title, meta: RS.songMeta(s), badge: s.explicit ? 'Explicit' : '', actions: [
        previewButton(h, s),
        h('button', { type: 'button', class: 'btn small', text: on ? 'Added' : 'Add', disabled: on || u.songs.length >= MAX ? 'disabled' : null, onclick: function () { add([s]); } }),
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

    nameInput.addEventListener('input', function () { u.name = nameInput.value; dirty(); });

    u.el = body;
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
      stopPreview();
      u.id = pl && pl.id || null; u.songs = pl && pl.songs ? pl.songs.slice() : []; u.name = pl && pl.name || 'House playlist';
      nameInput.value = u.name; renderList(); refreshResults();
    };
    renderList();
    return u;
  }

  window.RoomBlendPlaylistEditor = { create: create };
})();
