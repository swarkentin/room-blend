// "Save to playlist": a small button that opens a menu of the host's playlists and adds a song (or several) to the one picked.
// Used by Now playing, the TV / cast view and the Played list (public/app.js). The playlists, and the saving, come from the Music
// tab (RoomBlendHouse in public/house.js), so a playlist open there takes the song with the host's other edits.
//
//   RoomBlendSave.create({ songs: () => [{title, artist, yt?, artwork?, duration?, genres?}], label, id, up, align, onOpen, onClose,
//                          note(text) }) -> { el, button, refresh(), close() }
// up: the menu opens above the button (the TV view's bottom bar). note: where to say what happened (default: a line by the button).
(function () {
  'use strict';
  var LAST = 'rb-save-last';
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* private mode */ } }
  function songs(n) { return n + (n === 1 ? ' song' : ' songs'); }
  function quoted(s) { return '“' + s + '”'; }
  var openOne = null; // one menu open at a time; a press anywhere else closes it
  document.addEventListener('pointerdown', function (e) { if (openOne && !openOne.el.contains(e.target)) openOne.close(); });

  function create(o) {
    var wrap = el('span', 'save-wrap' + (o.up ? ' up' : '') + (o.align === 'right' ? ' right' : ''));
    var label = o.label || '+ Save';
    var btn = el('button', 'btn small save-btn' + (o.cls ? ' ' + o.cls : ''), label); btn.type = 'button';
    if (o.id) btn.id = o.id;
    btn.setAttribute('aria-haspopup', 'menu'); btn.setAttribute('aria-expanded', 'false');
    btn.title = o.title || 'Save to a playlist';
    if (o.ariaLabel) btn.setAttribute('aria-label', o.ariaLabel);
    var menu = el('div', 'save-menu'); menu.setAttribute('role', 'menu'); menu.hidden = true;
    if (o.id) menu.id = o.id + '-menu';
    menu.setAttribute('aria-label', 'Save to a playlist');
    var note = el('span', 'save-note'); note.setAttribute('role', 'status');
    wrap.append(btn, menu);
    if (!o.note) wrap.appendChild(note);
    var noteTimer = null;
    function say(text) {
      if (o.note) { o.note(text); return; }
      note.textContent = text; clearTimeout(noteTimer);
      noteTimer = setTimeout(function () { note.textContent = ''; }, 5000);
    }
    var flashTimer = null;
    function flash(text) { btn.textContent = text; clearTimeout(flashTimer); flashTimer = setTimeout(function () { btn.textContent = label; }, 2200); }

    function items() { return [].slice.call(menu.querySelectorAll('[role="menuitem"]:not([disabled]), input')); }
    function close(focus) {
      if (menu.hidden) return;
      menu.hidden = true; btn.setAttribute('aria-expanded', 'false');
      if (openOne === api) openOne = null;
      if (o.onClose) o.onClose();
      if (focus) btn.focus();
    }
    async function save(target, list) {
      close(true);
      var H = window.RoomBlendHouse;
      if (!H) { say('Playlists are not available on this page.'); return; }
      btn.disabled = true; btn.textContent = 'Saving…';
      var r;
      try { r = target.create ? await H.newPlaylist(target.name, list) : await H.addSongs(target.id, list); }
      catch (e) { r = { ok: false, error: 'Could not save. Check the connection.' }; }
      btn.disabled = false; btn.textContent = label;
      if (!r || !r.ok) { say((r && r.error) || 'Could not save.'); return; }
      lsSet(LAST, r.id || target.id || '');
      var what = list.length === 1 ? quoted(list[0].title) : songs(list.length);
      if (r.added) { flash('✓ Saved'); say((r.added === list.length ? 'Saved ' + what : 'Saved ' + songs(r.added) + ' (the rest were already there)') + ' to ' + quoted(r.name) + '.'); }
      else say(r.full ? quoted(r.name) + ' is full (500 songs).' : (list.length === 1 ? 'Already in ' : 'All already in ') + quoted(r.name) + '.');
    }
    function newForm(list) {
      menu.replaceChildren();
      var f = el('form', 'save-new');
      var input = el('input'); input.type = 'text'; input.maxLength = 60; input.placeholder = 'New playlist name'; input.setAttribute('aria-label', 'New playlist name');
      var d = new Date(); input.value = 'Heard ' + d.toLocaleDateString([], { month: 'short', day: 'numeric' });
      var ok = el('button', 'btn small primary', 'Make and save'); ok.type = 'submit';
      f.append(input, ok); menu.appendChild(f);
      f.addEventListener('submit', function (e) { e.preventDefault(); var name = input.value.replace(/\s+/g, ' ').trim() || 'Saved songs'; save({ create: true, name: name }, list); });
      input.focus(); input.select();
    }
    async function open() {
      var list = o.songs() || [];
      if (!list.length) return;
      if (openOne && openOne !== api) openOne.close();
      openOne = api;
      menu.replaceChildren(el('p', 'save-head', 'Loading your playlists…'));
      menu.hidden = false; btn.setAttribute('aria-expanded', 'true');
      if (o.onOpen) o.onOpen();
      var H = window.RoomBlendHouse, t = H ? await H.targets() : null;
      if (menu.hidden) return;
      menu.replaceChildren();
      if (!t) { menu.appendChild(el('p', 'save-head', 'Playlists are not available on this page.')); return; }
      menu.appendChild(el('p', 'save-head', list.length === 1 ? 'Save ' + quoted(list[0].title) + ' to' : 'Save ' + songs(list.length) + ' to'));
      var last = lsGet(LAST), targets = t.list.slice();
      // The playlist used last comes first, so the usual save is two taps.
      targets.sort(function (a, b) { return ((b.id || '') === last) - ((a.id || '') === last); });
      targets.forEach(function (p) {
        var b = el('button', 'save-item'); b.type = 'button'; b.setAttribute('role', 'menuitem'); b.tabIndex = -1;
        b.setAttribute('data-id', p.id || '');
        var meta = [songs(p.count)];
        if (p.playing) meta.push('playing here'); else if (p.roomOnly) meta.push(t.signedIn ? 'this room only' : 'kept by this room');
        b.append(el('span', 'save-name', p.name), el('span', 'save-meta', meta.join(' · ')));
        if (p.count >= 500) { b.disabled = true; b.title = 'This playlist is full.'; }
        b.addEventListener('click', function () { save(p, list); });
        menu.appendChild(b);
      });
      if (t.canCreate) {
        var nb = el('button', 'save-item save-create', '+ New playlist'); nb.type = 'button'; nb.setAttribute('role', 'menuitem'); nb.tabIndex = -1;
        nb.addEventListener('click', function () { newForm(list); });
        menu.appendChild(nb);
      }
      var first = items()[0]; if (first) first.focus();
    }
    btn.addEventListener('click', function () { if (menu.hidden) open(); else close(); });
    menu.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(true); return; }
      if (e.key === 'Tab') { close(); return; }
      if (e.target.tagName === 'INPUT') return;
      var list = items(), i = list.indexOf(document.activeElement);
      var next = e.key === 'ArrowDown' ? (i + 1) % list.length : e.key === 'ArrowUp' ? (i + list.length - 1) % list.length : e.key === 'Home' ? 0 : e.key === 'End' ? list.length - 1 : -1;
      if (next >= 0 && list.length) { e.preventDefault(); list[next].focus(); }
    });

    var api = {
      el: wrap, button: btn, close: close, isOpen: function () { return !menu.hidden; },
      // Enable or disable the button for what there is to save now (nothing playing, an empty list).
      refresh: function () { var n = (o.songs() || []).length; btn.disabled = !n; if (!n) close(); },
    };
    api.refresh();
    return api;
  }

  /** The playlist fields of a song the room played or is playing. */
  function songOf(x) {
    if (!x || !x.title || !x.artist) return null;
    var s = { title: x.title, artist: x.artist };
    if (/^[A-Za-z0-9_-]{11}$/.test(x.yt || '')) s.yt = x.yt;
    if (x.artwork) s.artwork = x.artwork;
    if (x.duration > 0) s.duration = Math.round(x.duration);
    if (x.genres && x.genres.length) s.genres = x.genres.slice(0, 3);
    return s;
  }

  window.RoomBlendSave = { create: create, songOf: songOf };
})();
