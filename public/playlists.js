// House playlists: the host builds a playlist ahead of time (search, 30-second previews, reorder), and the room plays it with the
// guests' tastes deciding the order. Signed-in hosts keep a library of playlists in their account; without an account the playlist
// is kept with this room only. Mounts under house picks on the host page; the room view arrives through RoomBlendPlaylists.update(st).
(function () {
  'use strict';
  var C = window.CONFIG || {}, state = null, ui = null;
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

  function build(box) {
    var H = window.RoomBlendHost, UI = window.RoomBlendUI, RS = window.RBSearch;
    if (!H || !UI || !UI.liveSearch || !RS) return null;
    var h = UI.h, http = UI.http, code = H.code;
    var u = { songs: [], name: 'House playlist', libId: null, signedIn: false, dirty: false, shownSig: '' };

    var det = h('details', { class: 'panel secondary playlists', id: 'playlists' });
    var badge = h('span', { class: 'house-badge' });
    det.appendChild(h('summary', null, ['House playlist', badge]));
    var body = h('div', { class: 'house-body' });
    det.appendChild(body);
    body.appendChild(h('p', { class: 'hint', text: 'Build a playlist ahead of time. The room plays it, and the genres and songs your guests pick decide what comes up next.' }));

    // Which playlist: the account library when signed in, otherwise this room's own.
    var libRow = h('div', { class: 'row pl-lib', hidden: 'hidden' });
    var libSelect = h('select', { id: 'pl-library', 'aria-label': 'Your playlists' });
    var newBtn = h('button', { type: 'button', class: 'btn small', text: 'New playlist' });
    var delBtn = h('button', { type: 'button', class: 'btn small', text: 'Delete' });
    libRow.append(libSelect, newBtn, delBtn);
    var libHint = h('p', { class: 'hint pl-where' });
    var nameInput = h('input', { type: 'text', id: 'pl-name', maxlength: '60', 'aria-label': 'Playlist name', placeholder: 'Playlist name' });
    body.append(libRow, libHint, h('label', { class: 'pl-name-label', for: 'pl-name', text: 'Name' }), nameInput);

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
          ? 'Added ' + n + (n === 1 ? ' song' : ' songs') + (got.skipped ? '. Left out ' + got.skipped + ' that were unavailable or not clearly a song.' : '.') + ' Save to use them.'
          : got.songs.length ? 'Those songs are already in the playlist.' : 'No songs could be read from that playlist.';
        if (n) ytLink.value = '';
      } catch (e) { ytMsg.textContent = e.message || 'Could not read that playlist.'; }
      ytBtn.disabled = false;
    });

    // The list itself.
    var summary = h('p', { class: 'hint pl-summary', role: 'status' });
    var list = h('ol', { class: 'pl-songs', id: 'pl-songs' });
    body.append(summary, list);

    // How the room uses it.
    var useOn = h('input', { type: 'checkbox', id: 'pl-use' });
    var onlyOn = h('input', { type: 'checkbox', id: 'pl-only' });
    body.append(
      h('label', { class: 'house-on', for: 'pl-use' }, [useOn, ' Play this playlist in the room']),
      h('label', { class: 'house-on', for: 'pl-only' }, [onlyOn, ' Only this playlist (plus songs guests name)']),
      h('p', { class: 'hint', text: 'Otherwise the playlist joins the room’s other music, and the house plays its songs on its turns. Whether the house keeps playing when guests arrive is set under House picks.' })
    );
    var save = h('button', { type: 'button', class: 'btn primary', id: 'pl-save', text: 'Save playlist' });
    var status = h('p', { class: 'hint', role: 'status', id: 'pl-status' });
    body.append(save, status);
    box.appendChild(det);
    det.addEventListener('toggle', function () { if (!det.open) stopPreview(); });

    function dirty() { u.dirty = true; status.textContent = ''; }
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

    // ---- the account library ----
    async function loadLibrary(selectId) {
      var r = await http('GET', '/api/me/playlists');
      u.signedIn = r.ok;
      libRow.hidden = !u.signedIn;
      libHint.textContent = u.signedIn ? 'Playlists are kept in your account, ready for any of your rooms.' : (C.auth ? 'This playlist is kept with this room. Sign in to keep a library of playlists for all your rooms.' : 'This playlist is kept with this room.');
      if (!u.signedIn) return;
      libSelect.replaceChildren(h('option', { value: '', text: 'This room’s playlist (not saved to your account)' }));
      (r.data.playlists || []).forEach(function (p) { libSelect.appendChild(h('option', { value: p.id, text: p.name + ' (' + p.count + ')' })); });
      libSelect.value = selectId !== undefined ? selectId || '' : u.libId || '';
      delBtn.disabled = !libSelect.value;
    }
    libSelect.addEventListener('change', async function () {
      if (u.dirty && !confirm('Switch playlists? Changes not saved will be lost.')) { libSelect.value = u.libId || ''; return; }
      var id = libSelect.value;
      delBtn.disabled = !id;
      if (!id) { u.libId = null; u.dirty = false; u.shownSig = ''; sync(true); return; }
      var r = await http('GET', '/api/me/playlists/' + encodeURIComponent(id));
      if (!r.ok) { status.textContent = 'Could not open that playlist.'; return; }
      u.libId = id; u.name = r.data.playlist.name; u.songs = r.data.playlist.songs.slice();
      nameInput.value = u.name; renderList(); refreshResults();
      u.dirty = true; status.textContent = 'Opened “' + u.name + '”. Save to use it in this room.';
    });
    newBtn.addEventListener('click', async function () {
      if (u.dirty && !confirm('Start a new playlist? Changes not saved will be lost.')) return;
      var r = await http('POST', '/api/me/playlists', { name: 'New playlist', songs: [] });
      if (!r.ok) { status.textContent = (r.data && r.data.error) || 'Could not make a new playlist.'; return; }
      u.libId = r.data.playlist.id; u.name = 'New playlist'; u.songs = [];
      nameInput.value = u.name; renderList(); refreshResults(); await loadLibrary(u.libId);
      u.dirty = true; nameInput.focus(); nameInput.select(); status.textContent = 'Name it, then add songs.';
    });
    delBtn.addEventListener('click', async function () {
      if (!u.libId || !confirm('Delete “' + u.name + '” from your account? Rooms already playing it keep their copy.')) return;
      var r = await http('DELETE', '/api/me/playlists/' + encodeURIComponent(u.libId));
      status.textContent = r.ok ? 'Deleted.' : 'Could not delete it.';
      if (r.ok) { u.libId = null; await loadLibrary(''); }
    });
    nameInput.addEventListener('input', function () { u.name = nameInput.value; dirty(); });
    useOn.addEventListener('change', dirty); onlyOn.addEventListener('change', dirty);

    save.addEventListener('click', async function () {
      var name = nameInput.value.replace(/\s+/g, ' ').trim() || 'House playlist', songs = u.songs.map(forSaving);
      save.disabled = true; status.textContent = 'Saving…';
      try {
        if (u.signedIn && u.libId) {
          var lr = await http('PUT', '/api/me/playlists/' + encodeURIComponent(u.libId), { name: name, songs: songs });
          if (!lr.ok) throw new Error('library');
        }
        if (useOn.checked && !songs.length) { status.textContent = 'Add at least one song before playing the playlist.'; save.disabled = false; return; }
        // Not playing it still keeps it with the room, so a host without an account does not lose it.
        var playlist = songs.length ? { id: u.libId, name: name, songs: songs } : null;
        var room = await http('POST', '/api/rooms/' + code + '/host/house', useOn.checked
          ? { enabled: true, playlistOn: true, only: onlyOn.checked, playlist: playlist }
          : { playlistOn: false, only: false, playlist: playlist }, H.headers);
        if (!room.ok) throw new Error('room');
        u.dirty = false; u.shownSig = '';
        status.textContent = useOn.checked ? (onlyOn.checked ? 'Saved. The room now plays only this playlist, in the order your guests’ tastes suggest.' : 'Saved. The playlist is now part of the room’s music.') : 'Saved.';
        if (u.signedIn) loadLibrary();
      } catch (e) { status.textContent = 'Could not save. Try again.'; }
      save.disabled = false;
    });

    u.det = det; u.badge = badge; u.useOn = useOn; u.onlyOn = onlyOn; u.nameInput = nameInput; u.renderList = renderList; u.status = status;
    u.loadLibrary = loadLibrary;
    renderList();
    loadLibrary();
    return u;
  }

  // Show what the room has, unless the host is in the middle of editing.
  async function sync(force) {
    if (!ui || !state || !state.house) return;
    var hs = state.house, pl = hs.playlist;
    var live = pl && hs.enabled && hs.playlistOn;
    ui.badge.textContent = pl ? ' · ' + pl.count + (pl.count === 1 ? ' song' : ' songs') + (live ? (hs.playing ? ', playing' : ', on') : '') : '';
    ui.badge.className = 'house-badge' + (live ? ' on' : '');
    var sig = JSON.stringify([hs.enabled, hs.playlistOn, hs.only, pl]);
    if ((!force && sig === ui.shownSig) || ui.dirty) return;
    ui.shownSig = sig;
    ui.useOn.checked = !!(hs.enabled && hs.playlistOn && pl); ui.onlyOn.checked = !!hs.only;
    if (!pl) { if (force) { ui.songs = []; ui.name = 'House playlist'; ui.nameInput.value = ui.name; ui.renderList(); } return; }
    // The live view carries only the playlist's name and size; the songs come from the room.
    var r = await window.RoomBlendUI.http('GET', '/api/rooms/' + window.RoomBlendHost.code + '/host/house', null, window.RoomBlendHost.headers);
    if (!r.ok || !r.data || !r.data.house || !r.data.house.playlist || ui.dirty) return;
    var full = r.data.house.playlist;
    ui.songs = full.songs.slice(); ui.name = full.name; ui.libId = full.id || null; ui.nameInput.value = full.name;
    ui.renderList();
    if (ui.signedIn) ui.loadLibrary(ui.libId || '');
  }

  function scan() {
    var m = document.getElementById('house-mount');
    if (!m || m.getAttribute('data-playlists')) return;
    var u = build(m); if (!u) return;
    m.setAttribute('data-playlists', '1'); ui = u; sync();
  }
  new MutationObserver(scan).observe(document.documentElement, { childList: true, subtree: true });
  scan();
  window.RoomBlendPlaylists = { update: function (st) { state = st; scan(); sync(); } };
})();
