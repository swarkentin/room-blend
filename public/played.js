// The host's Played tab: every song the room played in the last 24 hours, newest first. Any of them can be saved to a playlist
// or played again (it joins the jukebox requests with the video it played as, so it needs no search). Reads GET host/played.
// Mounts into #played-mount (public/app.js) and refreshes while the tab is open, whenever another song starts.
(function () {
  'use strict';
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function songs(n) { return n + (n === 1 ? ' song' : ' songs'); }
  function norm(s) { return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim(); }

  /** "9:42 pm", or "Yesterday 11:05 pm" for a song from the day before. Exposed for tests. */
  function when(at, now) {
    var d = new Date(at), today = new Date(now || Date.now());
    var t = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    return d.toDateString() === today.toDateString() ? t : 'Yesterday ' + t;
  }

  var ui = null, sig = '';
  function mount(box) {
    var H = window.RoomBlendHost, UI = window.RoomBlendUI, SV = window.RoomBlendSave;
    if (!H || !UI || !SV || box.getAttribute('data-ready')) return null;
    box.setAttribute('data-ready', '1');
    var panel = el('section', 'panel played'); panel.id = 'played'; panel.setAttribute('aria-labelledby', 'played-h');
    var head = el('div', 'sec-h'), h2 = el('h2', null, 'Played in the last 24 hours'); h2.id = 'played-h';
    var meta = el('span', 'meta'); meta.id = 'played-count';
    head.append(h2, meta); panel.appendChild(head);
    panel.appendChild(el('p', 'hint', 'Save a song you heard to a playlist, or play it again: it joins the jukebox requests.'));
    var tools = el('div', 'played-tools');
    var find = el('input'); find.type = 'search'; find.id = 'played-find'; find.placeholder = 'Find a song or artist'; find.setAttribute('aria-label', 'Find a played song'); find.autocomplete = 'off';
    var status = el('p', 'hint played-status'); status.setAttribute('role', 'status'); status.id = 'played-status';
    var list = el('ol', 'played-list'); list.id = 'played-list';
    var u = { rows: [], loading: false, again: false, error: '' };
    function shown() {
      var q = norm(find.value);
      return q ? u.rows.filter(function (r) { return norm(r.title + ' ' + r.artist).indexOf(q) >= 0; }) : u.rows;
    }
    function unique(rows) {
      var seen = {}, out = [];
      rows.forEach(function (r) { var k = norm(r.title) + '|' + norm(r.artist), s = SV.songOf(r); if (s && !seen[k]) { seen[k] = 1; out.push(s); } });
      return out;
    }
    var all = SV.create({ id: 'played-save-all', label: '+ Save all', title: 'Save every song listed here to a playlist', align: 'right', songs: function () { return unique(shown()); }, note: function (t) { status.textContent = t; } });
    tools.append(find, all.el);
    panel.append(tools, status, list);
    box.appendChild(panel);
    var menus = [];

    function replayButton(r) {
      var b = el('button', 'btn small', 'Play again'); b.type = 'button';
      b.setAttribute('aria-label', 'Play ' + r.title + ' again');
      b.addEventListener('click', async function () {
        b.disabled = true;
        var body = { title: r.title, artist: r.artist };
        if (r.yt) body.yt = r.yt;
        if (r.artwork) body.artwork = r.artwork;
        var res = await UI.http('POST', '/api/rooms/' + H.code + '/host/requests', body, H.headers);
        if (res.ok) { b.textContent = '✓ Requested'; status.textContent = '“' + r.title + '” joins the jukebox requests.'; setTimeout(function () { b.textContent = 'Play again'; b.disabled = false; }, 4000); }
        else { b.disabled = false; status.textContent = (res.data && res.data.error) || 'Could not request it again.'; }
      });
      return b;
    }
    function render() {
      // A save menu open in the list stays put until it closes; the list catches up on the next song.
      if (menus.some(function (m) { return m.isOpen(); })) return;
      menus = [];
      list.replaceChildren();
      var rows = shown(), now = Date.now();
      meta.textContent = u.rows.length ? songs(u.rows.length) : '';
      all.refresh();
      if (!u.rows.length) { list.appendChild(el('li', 'empty', u.error || (u.loading ? 'Loading…' : 'Nothing has played in the last 24 hours.'))); return; }
      if (!rows.length) { list.appendChild(el('li', 'empty', 'No played song matches “' + find.value.trim() + '”.')); return; }
      rows.forEach(function (r) {
        var save = SV.create({ label: '+ Save', ariaLabel: 'Save ' + r.title + ' to a playlist', align: 'right', songs: function () { var s = SV.songOf(r); return s ? [s] : []; }, note: function (t) { status.textContent = t; } });
        menus.push(save);
        var bits = [r.artist, when(r.at, now)];
        if (r.requester) bits.push('requested by ' + r.requester);
        var row = UI.resultRow({ tag: 'div', art: r.artwork || '', title: r.title, meta: bits.join(' · '), badge: r.playing ? 'Playing now' : '', actions: [replayButton(r), save.el] });
        var li = el('li'); li.appendChild(row); list.appendChild(li);
      });
    }
    async function load() {
      if (u.loading) { u.again = true; return; }
      u.loading = true; if (!u.rows.length) render();
      try {
        var r = await UI.http('GET', '/api/rooms/' + H.code + '/host/played?hours=24', null, H.headers);
        if (r.ok && r.data && Array.isArray(r.data.played)) { u.rows = r.data.played; u.error = ''; }
        else u.error = u.rows.length ? '' : 'Could not load the songs played. Check the connection.';
      } catch (e) { u.error = u.rows.length ? '' : 'Could not load the songs played. Check the connection.'; }
      u.loading = false; render();
      if (u.again) { u.again = false; load(); }
    }
    find.addEventListener('input', render);
    u.visible = function () { var p = document.getElementById('tab-played'); return !!p && !p.hidden; };
    u.load = load;
    // Load when the tab opens.
    var tab = document.getElementById('tab-played');
    if (tab) new MutationObserver(function () { if (u.visible()) load(); }).observe(tab, { attributes: true, attributeFilter: ['hidden'] });
    if (u.visible()) load();
    return u;
  }

  function scan() {
    if (ui) return;
    var b = document.getElementById('played-mount');
    if (b) ui = mount(b);
  }
  scan();
  new MutationObserver(scan).observe(document.getElementById('app') || document.body, { childList: true, subtree: true });
  window.RoomBlendPlayed = {
    when: when,
    // From the host page on every room update: a new song starting refreshes the list while it is open.
    update: function (st) {
      scan();
      var h = st && st.history || [], last = h[h.length - 1];
      var s = h.length + '|' + (last ? last.track.id : '') + '|' + (st && st.now ? st.now.track.id : '');
      if (s === sig) return;
      sig = s;
      if (ui && ui.visible()) ui.load();
    },
  };
})();
