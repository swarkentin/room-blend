// House music: what the room plays on the host's behalf, in one card with one question, "What should the room play?"
//   Guests' picks only  - no house music; the room plays only what guests pick (nothing until someone joins).
//   Our playlist        - only the host's playlist (plus songs guests name); the guests' tastes decide the order.
//   Our style           - genres and artists the host picks, optionally with a playlist mixed in; it can step aside when guests
//                         arrive or keep playing as one more listener.
// A sentence at the top says what is playing now and why. The house is never shown or counted as a person.
// Mounts into #house-mount on the host page; the room view arrives through RoomBlendHouse.update(st).
(function () {
  'use strict';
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
  function styleWords(genres, artists, playlist) {
    return list(genres.concat(artists, playlist ? ['songs from ' + quoted(playlist.name)] : []));
  }

  // What the room is doing, in one or two plain sentences, from the settings (saved or being edited) and who is here.
  function explain(s, listeners) {
    var who = names(listeners), many = listeners.length > 1;
    if (s.use === 'off') {
      return listeners.length ? 'The room plays what ' + who + (many ? ' pick.' : ' picks.') + ' No house music.'
        : 'Nothing plays yet: there are no guests and no house music. Choose a playlist or a style so music starts before anyone joins.';
    }
    if (s.use === 'playlist') {
      if (!s.playlist) return 'Add songs to the playlist below, then save, and the room will play it.';
      var head = 'The room plays only ' + quoted(s.playlist.name) + ' (' + s.playlist.count + (s.playlist.count === 1 ? ' song' : ' songs') + '). ';
      return head + (listeners.length
        ? who + (many ? '’s tastes decide' : '’s taste decides') + ' which of its songs come next, and any song a guest names is added.'
        : 'Nobody is here yet, so it plays the list in a shuffled order. When guests arrive, their tastes decide what comes next.');
    }
    var what = styleWords(s.genres, s.artists, s.mix ? s.playlist : null);
    if (!what) return 'Pick at least one genre or artist below, then save, and the room will play that style.';
    if (s.mode === 'always') {
      return 'The room blends the house style (' + what + ') with ' + (listeners.length ? who + '’s picks, as if the house were one more guest.' : 'what guests pick, once they arrive. Until then it plays the house style.');
    }
    return listeners.length
      ? 'The house style is resting while guests are here: the room plays what ' + who + (many ? ' pick.' : ' picks.') + ' It comes back when the room empties.'
      : 'Nobody is here, so the room plays the house style: ' + what + '. When guests arrive, it steps aside for their picks.';
  }

  function build(box) {
    var H = window.RoomBlendHost, UI = window.RoomBlendUI, E = window.RoomBlendPlaylistEditor;
    if (!H || !UI || !UI.chipPicker || !E) return null;
    var det = el('details', 'panel secondary house'); det.id = 'house';
    var sum = el('summary', null, 'House music'); var badge = el('span', 'house-badge', ''); sum.appendChild(badge); det.appendChild(sum);
    var body = el('div', 'house-body'); det.appendChild(body);

    var now = el('p', 'house-now'); now.id = 'house-now'; now.setAttribute('role', 'status'); now.setAttribute('aria-live', 'polite');
    body.appendChild(now);

    // ---- the question ----
    var fsUse = el('fieldset', 'house-use'); fsUse.appendChild(el('legend', null, 'What should the room play?'));
    var radios = {};
    [['off', 'Guests’ picks only', 'No house music. Nothing plays until someone joins.'],
     ['playlist', 'Our playlist, shaped by guests', 'Only your playlist. Guests’ tastes decide the order, and songs they name are added.'],
     ['style', 'Our style', 'Genres and artists you pick, with a playlist mixed in if you like.']].forEach(function (o) {
      var r = el('input'); r.type = 'radio'; r.name = 'house-use'; r.value = o[0]; r.id = 'house-use-' + o[0];
      var lab = el('label', 'house-choice'); lab.setAttribute('for', r.id);
      var text = el('span', 'house-choice-text'); text.append(el('strong', null, o[1]), el('span', 'hint', o[2]));
      lab.append(r, text); fsUse.appendChild(lab); radios[o[0]] = r;
      r.addEventListener('change', function () { dirty(); showSections(); });
    });
    body.appendChild(fsUse);

    // ---- "Our style": genres, artists, a playlist mixed in, and when ----
    var styleSec = el('div', 'house-style'); styleSec.id = 'house-style';
    var fs = el('fieldset'); fs.appendChild(el('legend', null, 'Genres, moods and eras, up to 4'));
    var pickerBox = el('div', 'chips'); pickerBox.id = 'house-picker'; fs.appendChild(pickerBox); styleSec.appendChild(fs);
    var artistsBox = el('fieldset'); artistsBox.appendChild(el('legend', null, 'Artists, up to 6 (optional)'));
    var artistInput = el('input'); artistInput.type = 'text'; artistInput.placeholder = 'Add an artist'; artistInput.maxLength = 60; artistInput.setAttribute('aria-label', 'Add an artist');
    var addBtn = el('button', 'btn', 'Add'); addBtn.type = 'button';
    var artistList = el('div', 'house-artists');
    var row = el('div', 'row'); row.append(artistInput, addBtn); artistsBox.append(row, artistList); styleSec.appendChild(artistsBox);
    var mix = el('input'); mix.type = 'checkbox'; mix.id = 'house-mix';
    var mixLabel = el('label', 'house-on'); mixLabel.setAttribute('for', 'house-mix'); mixLabel.append(mix, document.createTextNode(' Mix in a playlist'));
    styleSec.appendChild(mixLabel);
    var modeLabel = el('label', 'house-mode', 'When guests are here: ');
    var mode = el('select'); mode.id = 'house-mode';
    [['alone', 'step aside for their picks'], ['always', 'keep playing as one more listener']].forEach(function (o) { var op = el('option', null, o[1]); op.value = o[0]; mode.appendChild(op); });
    modeLabel.appendChild(mode); styleSec.appendChild(modeLabel);
    body.appendChild(styleSec);

    // ---- the playlist, for "Our playlist" and a mixed-in one ----
    var plSec = el('div', 'house-playlist'); plSec.id = 'house-playlist';
    plSec.appendChild(el('h3', 'house-sub', 'Your playlist'));
    var editor = E.create(function () { dirty(); });
    plSec.appendChild(editor.el);
    body.appendChild(plSec);

    var save = el('button', 'btn primary', 'Save'); save.type = 'button'; save.id = 'house-save';
    var status = el('p', 'hint'); status.id = 'house-status'; status.setAttribute('role', 'status');
    body.append(save, status);
    box.appendChild(det);
    det.addEventListener('toggle', function () { if (!det.open) editor.stopPreview(); });

    var u = { det: det, badge: badge, now: now, radios: radios, mix: mix, mode: mode, editor: editor, picked: [], artists: [], dirty: false, shown: '', plShown: '', status: status };
    function use() { return radios.playlist.checked ? 'playlist' : radios.style.checked ? 'style' : 'off'; }
    function showSections() {
      styleSec.hidden = use() !== 'style';
      plSec.hidden = !(use() === 'playlist' || (use() === 'style' && mix.checked));
      explainNow();
    }
    function dirty() { u.dirty = true; status.textContent = ''; explainNow(); }
    // The sentence follows what is on screen, so the host sees what saving would do; unsaved changes say so.
    function explainNow() {
      var pl = editor.get();
      var s = { use: use(), genres: u.picked.slice(), artists: u.artists.slice(), mix: mix.checked, mode: mode.value, playlist: pl ? { name: pl.name, count: pl.songs.length } : null };
      now.textContent = explain(s, (state && state.house && state.house.listeners) || []) + (u.dirty ? ' (Not saved yet.)' : '');
    }
    function renderArtists() {
      artistList.replaceChildren();
      u.artists.forEach(function (a, i) {
        var b = el('button', 'chip', a + ' ×'); b.type = 'button'; b.setAttribute('aria-label', 'Remove ' + a);
        b.addEventListener('click', function () { u.artists.splice(i, 1); renderArtists(); dirty(); });
        artistList.appendChild(b);
      });
      addBtn.disabled = u.artists.length >= 6;
    }
    function addArtist() {
      var v = artistInput.value.replace(/\s+/g, ' ').trim().slice(0, 60);
      if (!v || u.artists.length >= 6 || u.artists.some(function (a) { return a.toLowerCase() === v.toLowerCase(); })) { artistInput.value = ''; return; }
      u.artists.push(v); artistInput.value = ''; renderArtists(); dirty();
    }
    addBtn.addEventListener('click', addArtist);
    artistInput.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); addArtist(); } });
    mix.addEventListener('change', function () { dirty(); showSections(); });
    mode.addEventListener('change', dirty);

    // The shared chip picker marks chips by what is in `picked`; to show a saved pick it is "clicked" on, the way a host would.
    u.rebuildPicker = function (genres) {
      pickerBox.replaceChildren(); u.picked = [];
      var loading = true; // showing saved picks is not an edit: it must not clear "Saved." or mark the card unsaved
      UI.chipPicker(pickerBox, u.picked, function () { if (!loading) dirty(); });
      genres.forEach(function (g) { var b = pickerBox.querySelector('button[data-g="' + String(g).replace(/"/g, '') + '"]'); if (b) b.click(); });
      loading = false;
    };
    u.renderArtists = renderArtists; u.showSections = showSections; u.explainNow = explainNow;
    u.rebuildPicker([]); renderArtists(); radios.off.checked = true; u.dirty = false; showSections();

    save.addEventListener('click', async function () {
      var choice = use(), pl = editor.get();
      if (choice === 'playlist' && !pl) { status.textContent = 'Add at least one song to the playlist first.'; return; }
      if (choice === 'style' && !u.picked.length && !u.artists.length && !(mix.checked && pl)) { status.textContent = 'Pick at least one genre or artist first.'; return; }
      save.disabled = true; status.textContent = 'Saving…';
      try {
        if (!(await editor.saveLibrary())) throw new Error('library');
        // Everything is kept with the room whichever choice is made, so switching back later finds it as it was.
        var body = { genres: u.picked.slice(), artists: u.artists.slice(), mode: mode.value, playlist: pl };
        if (choice === 'off') body.enabled = false;
        else if (choice === 'playlist') { body.enabled = true; body.playlistOn = true; body.only = true; }
        else { body.enabled = true; body.only = false; body.playlistOn = mix.checked && !!pl; }
        var r = await fetch('/api/rooms/' + H.code + '/host/house', { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, H.headers), body: JSON.stringify(body) });
        if (!r.ok) throw new Error('save failed');
        u.dirty = false; u.shown = ''; u.plShown = ''; editor.saved();
        status.textContent = 'Saved.';
        explainNow();
      } catch (e) { status.textContent = 'Could not save. Try again.'; }
      save.disabled = false;
    });
    return u;
  }

  function choiceOf(h) { return !h.enabled ? 'off' : h.only && h.playlistOn && h.playlist ? 'playlist' : 'style'; }
  async function sync() {
    if (!ui || !state || !state.house) return;
    var h = state.house, c = choiceOf(h);
    ui.badge.textContent = c === 'off' ? ' · guests only' : c === 'playlist' ? ' · your playlist' + (h.playing ? ', playing' : '') : ' · your style' + (h.playing ? ', playing' : '');
    ui.badge.className = 'house-badge' + (c !== 'off' ? ' on' : '');
    if (ui.dirty) { ui.explainNow(); return; } // never overwrite what the host is in the middle of editing
    var sig = JSON.stringify([h.enabled, h.only, h.playlistOn, h.genres, h.artists, h.mode]);
    if (sig !== ui.shown) {
      ui.shown = sig;
      ui.radios[c].checked = true;
      ui.mix.checked = !!(h.playlistOn && h.playlist && !h.only);
      ui.mode.value = h.mode || 'alone';
      ui.artists = (h.artists || []).slice(); ui.rebuildPicker(h.genres || []); ui.renderArtists();
      ui.dirty = false; ui.showSections();
    }
    // The live view carries only the playlist's name and size; its songs come from the room when it changes.
    var plSig = JSON.stringify(h.playlist);
    if (plSig !== ui.plShown) {
      ui.plShown = plSig;
      if (!h.playlist) ui.editor.load(null);
      else {
        var r = await window.RoomBlendUI.http('GET', '/api/rooms/' + window.RoomBlendHost.code + '/host/house', null, window.RoomBlendHost.headers);
        if (r.ok && r.data && r.data.house && !ui.dirty) ui.editor.load(r.data.house.playlist);
      }
    }
    ui.explainNow();
  }

  function scan() {
    var m = document.getElementById('house-mount');
    if (!m || m.getAttribute('data-ready')) return;
    var u = build(m); if (!u) return;
    m.setAttribute('data-ready', '1'); ui = u; sync();
  }
  new MutationObserver(scan).observe(document.documentElement, { childList: true, subtree: true });
  scan();
  window.RoomBlendHouse = { update: function (st) { state = st; scan(); sync(); }, explain: explain };
})();
