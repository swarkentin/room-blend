// The host's Music tab: what the room plays on the host's behalf, and the host's playlists. Everything saves as it changes.
//
// House music, one choice:
//   Guests' picks only  - no house music; the room plays only what guests pick (nothing until someone joins).
//   Play a playlist     - the playlist the room has; guests' tastes decide the order and songs they name are added.
//                         "Also play similar songs" adds songs in the genres found in the playlist (the host can drop any).
//   Play a style        - genres and artists the host picks; it can step aside when guests arrive or keep playing with them.
// A sentence says what is playing now and why. The house is never shown or counted as a person.
//
// Playlists: signed-in hosts keep a library in their account (any of it can play in any of their rooms); without an account the
// room keeps one playlist. The open playlist is edited in place and saved a moment after each change.
// Mounts into #house-mount on the host page; the room view arrives through RoomBlendHouse.update(st).
(function () {
  'use strict';
  var C = window.CONFIG || {};
  var SAVE_MS = 600;
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  var state = null, ui = null;

  function names(list) {
    if (!list.length) return '';
    if (list.length === 1) return list[0];
    if (list.length === 2) return list[0] + ' and ' + list[1];
    if (list.length === 3) return list[0] + ', ' + list[1] + ' and ' + list[2];
    return list[0] + ', ' + list[1] + ' and ' + (list.length - 2) + ' others';
  }
  function quoted(s) { return '“' + s + '”'; }
  function list(items) { return items.length < 2 ? items.join('') : items.slice(0, -1).join(', ') + ' and ' + items[items.length - 1]; }
  function songs(n) { return n + (n === 1 ? ' song' : ' songs'); }

  // What the room is doing, in one or two plain sentences, from the settings on screen and who is here.
  // s: { use: 'off'|'playlist'|'style', playlist: {name, count}|null, similar, found: [genres], skip: [genres], genres, artists, mode }
  function explain(s, listeners) {
    var who = names(listeners), many = listeners.length > 1;
    var tastes = who + (many ? '’s tastes decide' : '’s taste decides');
    if (s.use === 'off') {
      return listeners.length ? 'The room plays what ' + who + (many ? ' pick.' : ' picks.') + ' No house music.'
        : 'Nothing plays yet: there are no guests and no house music. Play a playlist or a style so music starts before anyone joins.';
    }
    if (s.use === 'playlist') {
      if (!s.playlist || !s.playlist.count) return 'Add songs to a playlist below and the room starts playing it.';
      var name = quoted(s.playlist.name) + ' (' + songs(s.playlist.count) + ')';
      var like = (s.found || []).filter(function (g) { return (s.skip || []).indexOf(g) < 0; });
      if (s.similar) {
        var head = 'The room plays ' + name + ' and similar songs' + (like.length ? ' (' + list(like) + ')' : '') + '. ';
        return head + (listeners.length ? tastes + ' the order, and any song a guest names is added.' : 'Nobody is here yet; when guests arrive, their tastes decide the order.')
          + ' Playlist songs come round again once half the list has played.';
      }
      return 'The room plays only ' + name + '. ' + (listeners.length
        ? tastes + ' which of its songs come next, and any song a guest names is added.'
        : 'Nobody is here yet, so it plays the list in a shuffled order. When guests arrive, their tastes decide what comes next.');
    }
    var what = list((s.genres || []).concat(s.artists || []));
    if (!what) return 'Pick at least one genre or artist below and the room plays that style.';
    if (s.mode === 'always') {
      return 'The room blends the house style (' + what + ') with ' + (listeners.length ? who + '’s picks, as if the house were one more guest.' : 'what guests pick, once they arrive. Until then it plays the house style.');
    }
    return listeners.length
      ? 'The house style is resting while guests are here: the room plays what ' + who + (many ? ' pick.' : ' picks.') + ' It comes back when the room empties.'
      : 'Nobody is here, so the room plays the house style: ' + what + '. When guests arrive, it steps aside for their picks.';
  }
  // The short line under Now playing.
  function brief(s, playing) {
    if (s.use === 'off') return 'House music: off.';
    if (s.use === 'playlist') return s.playlist && s.playlist.count ? 'House music: ' + quoted(s.playlist.name) + (s.similar ? ' and similar songs' : '') + '.' : 'House music: no playlist yet.';
    if (!(s.genres || []).length && !(s.artists || []).length) return 'House music: no style picked yet.';
    return 'House music: your style' + (playing ? '' : ', resting while guests are here') + '.';
  }

  function build(box) {
    var H = window.RoomBlendHost, UI = window.RoomBlendUI, E = window.RoomBlendPlaylistEditor;
    if (!H || !UI || !UI.chipPicker || !E) return null;
    var http = UI.http;
    var u = { picked: [], artists: [], skip: [], pending: 0, shown: '', plShown: '', signedIn: false, library: [], room: null, editing: null, plTimer: null, setTimer: null };

    // ================= House music =================
    var card = el('section', 'panel house'); card.id = 'house'; card.setAttribute('aria-labelledby', 'house-h');
    var head = el('div', 'sec-h'); var h2 = el('h2', null, 'House music'); h2.id = 'house-h';
    var status = el('span', 'meta house-status'); status.id = 'house-status'; status.setAttribute('role', 'status');
    head.append(h2, status); card.appendChild(head);
    var now = el('p', 'house-now'); now.id = 'house-now'; now.setAttribute('aria-live', 'polite');
    card.appendChild(now);

    var fsUse = el('fieldset', 'house-use'); fsUse.appendChild(el('legend', 'sr', 'What should the room play?'));
    var seg = el('div', 'seg'); fsUse.appendChild(seg);
    var radios = {};
    [['off', 'Guests’ picks only'], ['playlist', 'Play a playlist'], ['style', 'Play a style']].forEach(function (o) {
      var r = el('input'); r.type = 'radio'; r.name = 'house-use'; r.value = o[0]; r.id = 'house-use-' + o[0];
      var lab = el('label', 'seg-opt'); lab.setAttribute('for', r.id); lab.append(r, el('span', null, o[1]));
      seg.appendChild(lab); radios[o[0]] = r;
      r.addEventListener('change', function () { showSections(); changed(); });
    });
    card.appendChild(fsUse);

    // Play a playlist: which one, and whether similar songs join it.
    var plOpts = el('div', 'house-opts'); plOpts.id = 'house-playlist-opts';
    var plNow = el('p', 'house-plnow'); plNow.id = 'house-plnow';
    var similar = el('input'); similar.type = 'checkbox'; similar.id = 'house-similar';
    var simLabel = el('label', 'switch'); simLabel.setAttribute('for', 'house-similar'); simLabel.append(similar, el('span', null, 'Also play similar songs'));
    var foundBox = el('div', 'house-found'); foundBox.id = 'house-found';
    plOpts.append(plNow, simLabel, foundBox);
    similar.addEventListener('change', function () { showSections(); changed(); });
    card.appendChild(plOpts);

    // Play a style: genres, artists, and what happens when guests come.
    var styleSec = el('div', 'house-opts house-style'); styleSec.id = 'house-style';
    var fs = el('fieldset'); fs.appendChild(el('legend', null, 'Genres, moods and eras, up to 4'));
    var pickerBox = el('div', 'chips'); pickerBox.id = 'house-picker'; fs.appendChild(pickerBox); styleSec.appendChild(fs);
    var artistsBox = el('fieldset'); artistsBox.appendChild(el('legend', null, 'Artists, up to 6 (optional)'));
    var artistInput = el('input'); artistInput.type = 'text'; artistInput.placeholder = 'Add an artist'; artistInput.maxLength = 60; artistInput.setAttribute('aria-label', 'Add an artist');
    var addBtn = el('button', 'btn', 'Add'); addBtn.type = 'button';
    var artistList = el('div', 'house-artists');
    var row = el('div', 'row'); row.append(artistInput, addBtn); artistsBox.append(row, artistList); styleSec.appendChild(artistsBox);
    var modeLabel = el('label', 'house-mode', 'When guests are here: ');
    var mode = el('select'); mode.id = 'house-mode';
    [['alone', 'step aside for their picks'], ['always', 'keep playing as one more listener']].forEach(function (o) { var op = el('option', null, o[1]); op.value = o[0]; mode.appendChild(op); });
    modeLabel.appendChild(mode); styleSec.appendChild(modeLabel);
    mode.addEventListener('change', changed);
    card.appendChild(styleSec);
    box.appendChild(card);

    // ================= Playlists =================
    var plCard = el('section', 'panel playlists'); plCard.id = 'playlists'; plCard.setAttribute('aria-labelledby', 'pl-h');
    var plHead = el('div', 'sec-h'); var plH = el('h2', null, 'Playlists'); plH.id = 'pl-h';
    var plStatus = el('span', 'meta'); plStatus.id = 'pl-status'; plStatus.setAttribute('role', 'status');
    plHead.append(plH, plStatus); plCard.appendChild(plHead);
    var cols = el('div', 'pl-cols');
    var side = el('div', 'pl-side');
    var sideHead = el('div', 'pl-side-head');
    var newBtn = el('button', 'btn small', '+ New'); newBtn.type = 'button'; newBtn.id = 'pl-new'; newBtn.setAttribute('aria-label', 'New playlist');
    sideHead.append(el('span', 'pl-side-label', 'Your playlists'), newBtn);
    var lib = el('ul', 'pl-lib'); lib.id = 'pl-library'; lib.setAttribute('aria-label', 'Your playlists');
    var where = el('p', 'hint pl-where');
    side.append(sideHead, lib, where);
    var main = el('div', 'pl-main');
    var playBtn = el('button', 'btn primary', '▶ Play in this room'); playBtn.type = 'button'; playBtn.id = 'pl-play';
    var delBtn = el('button', 'btn ghost pl-del', 'Delete'); delBtn.type = 'button'; delBtn.id = 'pl-delete'; delBtn.title = 'Delete this playlist from your account';
    var playingTag = el('span', 'pl-pill pl-playing', 'Playing in this room'); playingTag.id = 'pl-playing';
    var editor = E.create(function () { editorChanged(); });
    editor.actions.append(playingTag, playBtn, delBtn);
    main.append(editor.el);
    cols.append(side, main); plCard.appendChild(cols);
    box.appendChild(plCard);

    // ---------- shared ----------
    function use() { return radios.playlist.checked ? 'playlist' : radios.style.checked ? 'style' : 'off'; }
    function roomPl() { return u.room; } // {id, name, count} of the room's playlist, as the room last told us (or as just saved)
    function settings() {
      var pl = roomPl(), h = (state && state.house) || {};
      return { use: use(), playlist: pl, similar: similar.checked, found: h.found || [], skip: u.skip, genres: u.picked, artists: u.artists, mode: mode.value };
    }
    function explainNow() {
      var s = settings(), h = (state && state.house) || {};
      now.textContent = explain(s, h.listeners || []);
      var line = document.getElementById('now-house'); if (line) line.textContent = brief(s, !!h.playing);
      plNow.textContent = s.playlist ? 'Playing ' + quoted(s.playlist.name) + ' · ' + songs(s.playlist.count) + '. ' + (u.signedIn ? 'Open another below and choose “Play in this room” to switch.' : 'Edit it below; changes save as you go.') : 'No playlist yet. Make one below.';
    }
    function showSections() {
      plOpts.hidden = use() !== 'playlist';
      styleSec.hidden = use() !== 'style';
      foundBox.hidden = !similar.checked;
      explainNow();
    }
    function setStatus(t) { status.textContent = t; }
    var saving = 0;
    async function post(body) {
      saving++; setStatus('Saving…');
      var r = await http('POST', '/api/rooms/' + H.code + '/host/house', body, H.headers);
      saving--;
      if (!saving) setStatus(r.ok ? '✓ Saved' : 'Could not save. Check the connection.');
      return r.ok;
    }

    // ---------- house settings: save a moment after each change ----------
    function settingsBody() {
      var c = use(), b = { use: c === 'off' ? undefined : c, genres: u.picked.slice(), artists: u.artists.slice(), mode: mode.value, skip: u.skip.slice(), similar: similar.checked };
      if (c === 'off') b.enabled = false;
      else if (c === 'playlist') { b.enabled = true; b.playlistOn = true; }
      else { b.enabled = true; b.playlistOn = false; }
      return b;
    }
    function changed() {
      u.pending++; explainNow(); setStatus('Saving…');
      clearTimeout(u.setTimer);
      u.setTimer = setTimeout(async function () { await post(settingsBody()); u.setTimer = null; u.pending = 0; u.shown = ''; }, SAVE_MS);
    }

    function renderArtists() {
      artistList.replaceChildren();
      u.artists.forEach(function (a, i) {
        var b = el('button', 'chip', a + ' ×'); b.type = 'button'; b.setAttribute('aria-label', 'Remove ' + a);
        b.addEventListener('click', function () { u.artists.splice(i, 1); renderArtists(); changed(); });
        artistList.appendChild(b);
      });
      addBtn.disabled = u.artists.length >= 6;
    }
    function addArtist() {
      var v = artistInput.value.replace(/\s+/g, ' ').trim().slice(0, 60);
      if (!v || u.artists.length >= 6 || u.artists.some(function (a) { return a.toLowerCase() === v.toLowerCase(); })) { artistInput.value = ''; return; }
      u.artists.push(v); artistInput.value = ''; renderArtists(); changed();
    }
    addBtn.addEventListener('click', addArtist);
    artistInput.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); addArtist(); } });
    // The shared chip picker marks chips by what is in `picked`; to show a saved pick it is "clicked" on, the way a host would.
    function rebuildPicker(genres) {
      pickerBox.replaceChildren(); u.picked = [];
      var loading = true; // showing saved picks is not an edit
      UI.chipPicker(pickerBox, u.picked, function () { if (!loading) changed(); });
      genres.forEach(function (g) { var b = pickerBox.querySelector('button[data-g="' + String(g).replace(/"/g, '') + '"]'); if (b) b.click(); });
      loading = false;
    }
    // The genres found in the playlist, each a toggle: on steers the similar songs, off is left out.
    function renderFound() {
      var found = ((state && state.house) || {}).found || [];
      foundBox.replaceChildren();
      if (!found.length) { foundBox.appendChild(el('p', 'hint', 'Its genres show here once the room knows its songs. Until then, similar songs follow its artists’ styles.')); return; }
      foundBox.appendChild(el('p', 'hint', 'Similar songs come from the genres found in the playlist. Turn off any you don’t want.'));
      var chips = el('div', 'chips');
      found.forEach(function (g) {
        var on = u.skip.indexOf(g) < 0;
        var b = el('button', 'chip', g); b.type = 'button'; b.setAttribute('aria-pressed', on ? 'true' : 'false'); b.setAttribute('data-g', g);
        b.addEventListener('click', function () {
          var i = u.skip.indexOf(g); if (i >= 0) u.skip.splice(i, 1); else u.skip.push(g);
          renderFound(); changed();
        });
        chips.appendChild(b);
      });
      foundBox.appendChild(chips);
    }

    // ---------- playlists ----------
    function isRoomPl(p) { var r = roomPl(); return !!r && (p.id ? r.id === p.id : !r.id); }
    function renderLibrary() {
      lib.replaceChildren();
      var items = [];
      var r = roomPl();
      if (u.signedIn) {
        // A playlist kept only by this room (made before signing in, or with no library yet) is listed too.
        if (r && !r.id) items.push({ id: null, name: r.name, count: r.count, roomOnly: true });
        else if (u.editing && !u.editing.id) items.push({ id: null, name: editor.get().name, count: editor.get().songs.length, roomOnly: true });
        u.library.forEach(function (p) { items.push({ id: p.id, name: p.name, count: p.count }); });
      } else {
        items.push(r ? { id: null, name: r.name, count: r.count, roomOnly: true } : { id: null, name: 'This room’s playlist', count: 0, roomOnly: true });
      }
      items.forEach(function (p) {
        var li = el('li');
        var b = el('button', 'pl-item'); b.type = 'button';
        var on = u.editing && (u.editing.id || null) === (p.id || null);
        b.setAttribute('aria-current', on ? 'true' : 'false');
        // The open one shows its name as it is being typed.
        var name = on ? editor.get().name : p.name, count = on ? editor.get().songs.length : p.count;
        var text = el('span', 'pl-item-text');
        var meta = el('span', 'pl-item-meta', songs(count) + (p.roomOnly ? ' · this room only' : ''));
        if (isRoomPl(p)) { meta.append(' · '); meta.appendChild(el('span', 'pl-live', 'Playing here')); }
        text.append(el('span', 'pl-item-name', name), meta);
        b.append(E.cover(name, null), text);
        b.addEventListener('click', function () { openPlaylist(p.id); });
        li.appendChild(b); lib.appendChild(li);
      });
      newBtn.hidden = !u.signedIn;
      where.replaceChildren();
      if (u.libError) {
        where.append('Your playlists could not be loaded. ');
        var retry = el('button', 'btn small', 'Retry'); retry.type = 'button'; retry.id = 'pl-retry'; retry.addEventListener('click', loadLibrary);
        where.appendChild(retry);
      } else where.textContent = u.signedIn ? 'Kept in your account, ready for any of your rooms.'
        : C.auth ? 'Without an account, a room keeps one playlist. Sign in to keep several and use them in any of your rooms.' : 'This room keeps one playlist.';
      // The editor's header: is the open playlist the one playing here?
      var open = u.editing || { id: null };
      var here = isRoomPl(open) && !!roomPl();
      playingTag.hidden = !here;
      playBtn.hidden = here || !u.signedIn; // without an account the one playlist is the room's
      delBtn.hidden = !u.signedIn || !open.id;
    }
    // Signed in or not comes from the account menu (public/account.js), which announces every change, including the moment a
    // sign-in finishes after coming back from Google. Only a 401 means signed out; any other failure says so and offers a retry.
    async function loadLibrary() {
      u.libError = false;
      if (!C.auth || (window.RoomBlendAccount && window.RoomBlendAccount.known && !window.RoomBlendAccount.user)) { u.signedIn = false; u.library = []; renderLibrary(); return; }
      var r; try { r = await http('GET', '/api/me/playlists'); } catch (e) { r = { ok: false, status: 0 }; }
      if (r.ok) { u.signedIn = true; u.library = (r.data && r.data.playlists) || []; }
      else if (r.status === 401) { u.signedIn = false; u.library = []; }
      else u.libError = true; // keep whatever was known; say the library could not be loaded
      renderLibrary();
    }
    window.addEventListener('rb-account', function () {
      var was = u.signedIn;
      loadLibrary().then(function () { if (was !== u.signedIn && !u.plTimer) openPlaylist(roomPl() ? roomPl().id : u.signedIn && u.library.length ? u.library[0].id : null); });
    });
    async function openPlaylist(id) {
      if (!(await flushPlaylist())) return;
      var pl = null;
      if (id) {
        var r = await http('GET', '/api/me/playlists/' + encodeURIComponent(id));
        if (!r.ok) { plStatus.textContent = 'Could not open that playlist.'; return; }
        pl = r.data.playlist;
      } else {
        var h = await http('GET', '/api/rooms/' + H.code + '/host/house', null, H.headers);
        var full = h.ok && h.data && h.data.house && h.data.house.playlist;
        pl = full && !full.id ? full : { id: null, name: 'House playlist', songs: [] };
      }
      u.editing = { id: pl.id || null };
      editor.open(pl); renderLibrary();
    }
    // Save the open playlist: to the account library, and to the room too when it is the one playing here.
    function editorChanged() {
      plStatus.textContent = 'Saving…';
      renderLibrary();
      clearTimeout(u.plTimer);
      u.plTimer = setTimeout(function () { flushPlaylist(); }, SAVE_MS);
    }
    var plSaving = null;
    async function flushPlaylist() {
      if (!u.plTimer) return plSaving ? plSaving : true;
      clearTimeout(u.plTimer); u.plTimer = null;
      plSaving = (async function () {
        var pl = editor.get(), ok = true;
        if (pl.id) {
          var r = await http('PUT', '/api/me/playlists/' + encodeURIComponent(pl.id), { name: pl.name, songs: pl.songs });
          ok = r.ok;
          u.library.forEach(function (p) { if (p.id === pl.id) { p.name = pl.name; p.count = pl.songs.length; } });
        }
        // The room's own playlist (no account id) is always the room's; a library one updates the room too when it is playing here.
        if (ok && (!pl.id || isRoomPl(pl))) ok = await setRoomPlaylist(pl, false);
        plStatus.textContent = ok ? '✓ Saved' : 'Could not save. Check the connection.';
        renderLibrary();
        return ok;
      })();
      var ok = await plSaving; plSaving = null; return ok;
    }
    // Make `pl` the room's playlist. play: also switch the room to "Play a playlist".
    async function setRoomPlaylist(pl, play) {
      var body = { playlist: pl.songs.length ? pl : null };
      if (play) { radios.playlist.checked = true; showSections(); Object.assign(body, settingsBody()); }
      u.room = pl.songs.length ? { id: pl.id || null, name: pl.name, count: pl.songs.length } : null;
      u.plShown = JSON.stringify(u.room);
      explainNow();
      return post(body);
    }
    playBtn.addEventListener('click', async function () {
      if (!(await flushPlaylist())) return;
      var pl = editor.get();
      if (!pl.songs.length) { plStatus.textContent = 'Add some songs first.'; return; }
      await setRoomPlaylist(pl, true); renderLibrary();
    });
    newBtn.addEventListener('click', async function () {
      if (!(await flushPlaylist())) return;
      var r = await http('POST', '/api/me/playlists', { name: 'New playlist', songs: [] });
      if (!r.ok) { plStatus.textContent = (r.data && r.data.error) || 'Could not make a new playlist.'; return; }
      u.library.unshift({ id: r.data.playlist.id, name: 'New playlist', count: 0 });
      u.editing = { id: r.data.playlist.id };
      editor.open({ id: r.data.playlist.id, name: 'New playlist', songs: [] }); renderLibrary();
      var name = document.getElementById('pl-name'); if (name) { name.focus(); name.select(); }
      plStatus.textContent = 'Name it, then add songs.';
    });
    delBtn.addEventListener('click', async function () {
      var pl = editor.get();
      if (!pl.id || !confirm('Delete “' + pl.name + '” from your account? A room already playing it keeps its copy.')) return;
      clearTimeout(u.plTimer); u.plTimer = null;
      var r = await http('DELETE', '/api/me/playlists/' + encodeURIComponent(pl.id));
      plStatus.textContent = r.ok ? 'Deleted.' : 'Could not delete it.';
      if (!r.ok) return;
      u.library = u.library.filter(function (p) { return p.id !== pl.id; });
      var next = roomPl() ? roomPl().id : (u.library[0] && u.library[0].id) || null;
      u.editing = null; await openPlaylist(next);
    });

    // ---------- saving songs from elsewhere: Now playing, the TV view and the Played list (public/savesong.js) ----------
    // A playlist open in the editor takes the songs there, so they save with whatever else is being changed; any other one is
    // added to on the server, so a save never overwrites edits.
    function openId() { return u.editing ? (u.editing.id || null) : undefined; }
    u.targets = async function () {
      await u.loaded;
      var r = roomPl(), out = [], playing = function (p) { return !!r && isRoomPl(p) && use() === 'playlist'; };
      var mine = function (p) { if (openId() !== (p.id || null)) return p; var e = editor.get(); return Object.assign({}, p, { name: e.name, count: e.songs.length }); };
      if (u.signedIn) {
        if (r && !r.id) out.push(mine({ id: null, name: r.name, count: r.count, roomOnly: true }));
        u.library.forEach(function (p) { out.push(mine({ id: p.id, name: p.name, count: p.count })); });
      } else out.push(mine(r ? { id: null, name: r.name, count: r.count, roomOnly: true } : { id: null, name: 'This room’s playlist', count: 0, roomOnly: true }));
      out.forEach(function (p) { p.playing = playing(p); });
      return { signedIn: u.signedIn, canCreate: u.signedIn, list: out };
    };
    u.addSongs = async function (id, list) {
      id = id || null;
      if (openId() === id) {
        var n = editor.add(list), name = editor.get().name;
        if (!n) return { ok: true, added: 0, name: name, full: editor.get().songs.length >= 500 };
        var ok = await flushPlaylist();
        return ok ? { ok: true, added: n, name: name } : { ok: false, error: 'Could not save. Check the connection.' };
      }
      if (id) {
        var r = await http('POST', '/api/me/playlists/' + encodeURIComponent(id) + '/songs', { songs: list });
        if (!r.ok) return { ok: false, error: (r.data && r.data.error) || 'Could not save to that playlist.' };
        var pl = r.data.playlist;
        u.library.forEach(function (p) { if (p.id === id) p.count = pl.songs.length; });
        if (r.data.added && isRoomPl({ id: id }) && roomPl()) await setRoomPlaylist(pl, false); // the copy playing here gets the songs too
        renderLibrary();
        return { ok: true, added: r.data.added, name: pl.name, full: r.data.full };
      }
      var h = await http('POST', '/api/rooms/' + H.code + '/host/playlist-songs', { songs: list }, H.headers);
      if (!h.ok) return { ok: false, error: (h.data && h.data.error) || 'Could not save to this room’s playlist.' };
      return { ok: true, added: h.data.added, name: h.data.name, full: h.data.full };
    };
    u.newPlaylist = async function (name, list) {
      await u.loaded;
      if (!u.signedIn) return { ok: false, error: 'Sign in to keep more than one playlist.' };
      var r = await http('POST', '/api/me/playlists', { name: name, songs: list });
      if (!r.ok) return { ok: false, error: (r.data && r.data.error) || 'Could not make a new playlist.' };
      var pl = r.data.playlist;
      u.library.unshift({ id: pl.id, name: pl.name, count: pl.count });
      renderLibrary();
      return { ok: true, id: pl.id, added: pl.count, name: pl.name };
    };

    u.sync = function () {
      var h = state.house;
      var c = !h.enabled ? 'off' : h.use === 'playlist' ? 'playlist' : 'style';
      if (!u.pending && !u.setTimer) {
        var sig = JSON.stringify([c, h.genres, h.artists, h.mode, h.similar, h.skip]);
        if (sig !== u.shown) {
          u.shown = sig;
          radios[c].checked = true; similar.checked = !!h.similar; mode.value = h.mode || 'alone';
          u.artists = (h.artists || []).slice(); u.skip = (h.skip || []).slice();
          rebuildPicker(h.genres || []); renderArtists();
        }
      }
      // The room's playlist (only its name and size come with the live view).
      var plSig = JSON.stringify(h.playlist || null);
      if (plSig !== u.plShown && !u.plTimer && !plSaving) {
        u.plShown = plSig; u.room = h.playlist ? { id: h.playlist.id || null, name: h.playlist.name, count: h.playlist.count } : null;
        // Show the room's playlist in the editor unless the host is working on another one.
        if (!u.editing || isRoomPl(u.editing) || (!u.editing.id && !u.signedIn)) openPlaylist(u.room ? u.room.id : (u.editing && u.editing.id) || null);
        else renderLibrary();
      }
      renderFound(); showSections();
    };
    rebuildPicker([]); renderArtists(); radios.off.checked = true; showSections();
    u.loaded = loadLibrary().then(function () {
      if (u.editing) return;
      // Open what the room plays; a signed-in host with nothing set yet starts on their newest playlist.
      openPlaylist(roomPl() ? roomPl().id : u.signedIn && u.library.length ? u.library[0].id : null);
    });
    return u;
  }

  async function sync() {
    if (!ui || !state || !state.house) return;
    ui.sync();
  }
  function scan() {
    var m = document.getElementById('house-mount');
    if (!m || m.getAttribute('data-ready')) return;
    var u = build(m); if (!u) return;
    m.setAttribute('data-ready', '1'); ui = u; sync();
  }
  new MutationObserver(scan).observe(document.documentElement, { childList: true, subtree: true });
  scan();
  window.RoomBlendHouse = {
    update: function (st) { state = st; scan(); sync(); }, explain: explain,
    // For "Save to playlist" (public/savesong.js): where a song can go, and saving it there.
    targets: function () { return ui ? ui.targets() : Promise.resolve(null); },
    addSongs: function (id, songs) { return ui ? ui.addSongs(id, songs) : Promise.resolve({ ok: false, error: 'Playlists are still loading.' }); },
    newPlaylist: function (name, songs) { return ui ? ui.newPlaylist(name, songs) : Promise.resolve({ ok: false, error: 'Playlists are still loading.' }); },
  };
})();
