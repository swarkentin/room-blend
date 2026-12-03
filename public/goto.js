// "Go to…": a small search box on the host page that jumps to any section or setting across the tabs.
// Press / (or Ctrl/Cmd+K), type a few letters ("block", "duel", "spotify"), Enter. It switches tab, opens the collapsed
// panel the target sits in, scrolls it into view, focuses it and flashes it briefly.
// The list is read from the page each time the box opens, so new sections appear without touching this file; KEYWORDS
// only adds other words people might type. Mounts into #goto-mount (see public/app.js).
// The matching (rank) is DOM-free and exported for Node tests; window.RoomBlendGoto in the browser.
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else { root.RoomBlendGoto = api; api.boot(); }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var TAB_NAMES = { queue: 'Up next', played: 'Played', music: 'Music', guests: 'Guests', settings: 'Settings' };

  // Other words for a place, keyed by the folded start of its label. Matching on any of them finds it.
  var KEYWORDS = {
    'up next': 'queue playlist coming songs order',
    'jukebox requests': 'request add song queue',
    'played': 'history heard earlier last 24 hours replay again save',
    'music': 'source player',
    'music source': 'spotify youtube apple local files subsonic navidrome jellyfin provider player connect',
    'house music': 'background default style genre mood era when empty idle',
    'playlists': 'saved playlist library new create rename delete reorder drag move find filter undo',
    'paste a youtube playlist': 'import link url',
    'add a free google key': 'youtube api key search any song',
    'guests': 'people listeners',
    'in the room': 'guests people listeners who',
    'add someone by hand': 'manual guest add person',
    'blocked songs': 'block ban exclude blacklist never play remove artist hide skip',
    'share your room': 'invite discord zoom meet teams obs stream link',
    'night in review': 'recap summary stats history',
    'tuning and request limits': 'blend fairness overlap settle limit',
    'outstanding song requests': 'request limit per guest',
    'duels': 'fight challenge battle finisher finish them fatality combo',
    'fairness so far': 'stats happy share balance',
    'room log': 'history activity events',
    'session notes': 'copy notes export',
    'room name': 'rename title',
    'invite link': 'join qr code copy share',
    'tv cast view': 'tv cast big screen fullscreen display chromecast',
    'show to people on this wi fi': 'nearby discover wifi lan',
    'now playing': 'current song skip next pause',
  };

  // Lower case, accents and punctuation gone, spaces collapsed (the same folding as public/searchui.js).
  function norm(s) {
    return String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/&/g, ' and ')
      .replace(/[^a-z0-9]+/g, ' ').trim();
  }
  function keywordsFor(label) {
    var n = norm(label), out = [];
    for (var k in KEYWORDS) if (n === k || n.indexOf(k + ' ') === 0 || n.indexOf(k) === 0) out.push(KEYWORDS[k]);
    return out.join(' ');
  }

  // How well one entry matches a query: 0 means no match. Every word typed must match the start of a word somewhere
  // (label, other words, the section or tab it is in); hits in the label itself count most.
  function score(entry, q) {
    var words = norm(q).split(' ').filter(Boolean);
    if (!words.length) return 0;
    var label = norm(entry.label), lw = label.split(' '), kw = norm(entry.keywords || '').split(' '),
      ctx = norm((entry.crumb || '') + ' ' + (TAB_NAMES[entry.tab] || '')).split(' ');
    var total = 0, joined = words.join(' ');
    if (label === joined) total += 100;
    else if (label.indexOf(joined) === 0) total += 60;
    for (var i = 0; i < words.length; i++) {
      var w = words[i], s = 0;
      if (lw.some(function (x) { return x.indexOf(w) === 0; })) s = 20;
      else if (w.length >= 3 && label.indexOf(w) >= 0) s = 12;
      else if (kw.some(function (x) { return x && x.indexOf(w) === 0; })) s = 10;
      else if (ctx.some(function (x) { return x && x.indexOf(w) === 0; })) s = 4;
      if (!s) return 0;
      total += s;
    }
    if (entry.kind !== 'control') total += 3; // a whole section beats one setting inside it
    return total;
  }

  // The entries to show for a query, best first. With nothing typed: every tab and section (not single settings), in order.
  function rank(entries, q, max) {
    max = max || 8;
    if (!norm(q)) return entries.filter(function (e) { return e.kind !== 'control'; }).slice(0, 40);
    return entries.map(function (e, i) { return { e: e, s: score(e, q), i: i }; })
      .filter(function (x) { return x.s > 0; })
      .sort(function (a, b) { return b.s - a.s || a.i - b.i; })
      .slice(0, max).map(function (x) { return x.e; });
  }

  // ---------------------------------------------------------------- browser only below

  function text(el) {
    // A summary or label may carry extra bits (a badge, a live value); the first text is its name.
    if (!el) return '';
    var first = el.querySelector && el.querySelector(':scope > span:first-child');
    if ((el.tagName === 'LABEL') && first && first.textContent.trim()) return first.textContent.trim();
    for (var n = el.firstChild; n; n = n.nextSibling) {
      var t = (n.nodeType === 3 ? n.nodeValue : n.nodeType === 1 && !/^(OUTPUT|INPUT|SELECT|BUTTON|SMALL)$/.test(n.tagName) && !(n.classList && (n.classList.contains('badge') || n.classList.contains('meta'))) ? n.textContent : '').trim();
      if (t) return t.replace(/\s+/g, ' ');
    }
    return el.textContent.trim().replace(/\s+/g, ' ');
  }
  // Shown at all once its tab is open and its panels expanded? (hidden by the app for another reason means no.)
  function reachable(el) {
    for (var n = el; n && n !== document.body; n = n.parentElement) {
      if (n.hidden && !(n.classList && n.classList.contains('tabpanel'))) return false;
      if (n.id === 'goto-mount') return false;
    }
    return true;
  }
  function sectionOf(el) {
    var d = el.parentElement && el.parentElement.closest('details');
    if (d) { var s = d.querySelector(':scope > summary'); if (s) return text(s); }
    var p = el.closest('.panel, section.room');
    var hd = p && p.querySelector('h2');
    return hd && hd !== el ? text(hd) : '';
  }

  // Everything one can jump to: the tabs, then each tab's headings and panels, then the settings inside them.
  function collect(wrap) {
    var out = [], seen = {};
    function add(e) {
      var key = e.tab + '|' + norm(e.label);
      if (!e.label || seen[key] || !reachable(e.el)) return;
      seen[key] = 1; e.keywords = keywordsFor(e.label); out.push(e);
    }
    var top = [], addTop = function (e) { top.push(e); };
    var head = wrap.querySelector('header');
    if (head) {
      [['#room-name', 'Room name'], ['#jl', 'Invite link and QR code'], ['#tv-mode', 'TV / cast view']].forEach(function (x) {
        var el = head.querySelector(x[0]); if (el) addTop({ label: x[1], kind: 'section', tab: '', crumb: 'Top of page', el: el });
      });
      var disc = head.querySelector('#disc'); if (disc && disc.closest('label')) addTop({ label: text(disc.closest('label')), kind: 'control', tab: '', crumb: 'Top of page', el: disc });
    }
    var now = wrap.querySelector('#now'); if (now) addTop({ label: 'Now playing', kind: 'section', tab: '', crumb: '', el: now });
    var panels = wrap.querySelectorAll('.tabpanel');
    for (var i = 0; i < panels.length; i++) {
      var tab = panels[i].id.replace(/^tab-/, ''), btn = wrap.querySelector('#tabbtn-' + tab);
      if (btn) add({ label: TAB_NAMES[tab] || text(btn), kind: 'tab', tab: tab, crumb: 'Tab', el: btn });
      panels[i].querySelectorAll('h2, summary').forEach(function (el) {
        // A panel inside another panel (each app under "Share your room") is found by searching, not listed up front.
        var nested = !!(el.parentElement && el.parentElement.parentElement && el.parentElement.parentElement.closest('details'));
        add({ label: text(el), kind: nested ? 'control' : 'section', tab: tab, crumb: sectionOf(el), el: el });
      });
    }
    for (var j = 0; j < panels.length; j++) {
      var t2 = panels[j].id.replace(/^tab-/, '');
      panels[j].querySelectorAll('.slider label, label.disc, legend').forEach(function (el) {
        var target = el.tagName === 'LEGEND' ? el.parentElement : (el.control || el);
        add({ label: text(el), kind: 'control', tab: t2, crumb: sectionOf(el), el: target });
      });
    }
    top.forEach(add); // the room's header and Now playing column sit outside the tabs; listed after them
    return out;
  }

  function go(entry) {
    if (entry.tab && window.RoomBlendTabs) window.RoomBlendTabs.show(entry.tab);
    var el = entry.el;
    for (var d = el.closest('details'); d; d = d.parentElement && d.parentElement.closest('details')) d.open = true;
    if (el.tagName === 'SUMMARY' && el.parentElement) el.parentElement.open = true;
    var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollIntoView({ block: 'center', behavior: reduce ? 'auto' : 'smooth' });
    var focusable = /^(INPUT|SELECT|TEXTAREA|BUTTON|SUMMARY|A)$/.test(el.tagName) || el.tabIndex >= 0;
    if (!focusable) el.setAttribute('tabindex', '-1');
    try { el.focus({ preventScroll: true }); } catch (e) { el.focus(); }
    var box = entry.kind === 'tab' ? null : (el.tagName === 'SUMMARY' ? el.parentElement : el.closest('details, .panel, section.room, .slider, fieldset') || el);
    if (box) { box.classList.remove('goto-flash'); void box.offsetWidth; box.classList.add('goto-flash'); setTimeout(function () { box.classList.remove('goto-flash'); }, 1700); }
  }

  function mount(m) {
    if (m._goto) return; m._goto = true;
    var wrap = m.closest('#app') || document;
    var mac = /Mac|iPhone|iPad/.test(navigator.platform || '');
    m.innerHTML =
      '<button type="button" class="goto-btn" id="goto-btn" aria-haspopup="dialog" aria-expanded="false" title="Go to a section (/ or ' + (mac ? '⌘' : 'Ctrl+') + 'K)">' +
        '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><circle cx="7" cy="7" r="4.5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M10.4 10.4 14 14" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>' +
        '<span class="goto-word">Go to…</span><kbd aria-hidden="true">/</kbd></button>' +
      '<div class="goto-pop" id="goto-pop" role="dialog" aria-label="Go to a section" hidden>' +
        '<input id="goto-input" type="text" role="combobox" aria-expanded="true" aria-controls="goto-list" aria-autocomplete="list" autocomplete="off" spellcheck="false" placeholder="Go to… (blocked, duels, music source)">' +
        '<ul id="goto-list" class="goto-list" role="listbox" aria-label="Sections"></ul>' +
        '<p class="goto-empty" id="goto-empty" hidden>No section matches. Try another word.</p>' +
      '</div>';
    var btn = m.querySelector('#goto-btn'), pop = m.querySelector('#goto-pop'), input = m.querySelector('#goto-input'),
      list = m.querySelector('#goto-list'), empty = m.querySelector('#goto-empty');
    var entries = [], shown = [], active = 0, returnTo = null;

    function draw() {
      shown = rank(entries, input.value);
      active = Math.min(active, Math.max(0, shown.length - 1));
      list.replaceChildren();
      shown.forEach(function (e, i) {
        var li = document.createElement('li');
        li.id = 'goto-opt-' + i; li.setAttribute('role', 'option'); li.className = 'goto-opt goto-' + e.kind;
        li.setAttribute('aria-selected', i === active ? 'true' : 'false');
        var name = document.createElement('span'); name.className = 'goto-name'; name.textContent = e.label;
        var where = document.createElement('span'); where.className = 'goto-where';
        where.textContent = e.kind === 'tab' ? 'Tab' : [TAB_NAMES[e.tab], e.crumb && e.crumb !== e.label ? e.crumb : ''].filter(Boolean).join(' › ') || 'Top of page';
        li.append(name, where);
        li.addEventListener('mousedown', function (ev) { ev.preventDefault(); }); // keep focus in the box until the click lands
        li.addEventListener('click', function () { pick(i); });
        li.addEventListener('mousemove', function () { if (active !== i) { active = i; mark(); } });
        list.appendChild(li);
      });
      empty.hidden = shown.length > 0; list.hidden = !shown.length;
      mark();
    }
    function mark() {
      [].forEach.call(list.children, function (li, i) { li.setAttribute('aria-selected', i === active ? 'true' : 'false'); });
      if (shown.length) { input.setAttribute('aria-activedescendant', 'goto-opt-' + active); var a = list.children[active]; if (a && a.scrollIntoView) a.scrollIntoView({ block: 'nearest' }); }
      else input.removeAttribute('aria-activedescendant');
    }
    function open() {
      if (!pop.hidden) { input.select(); return; }
      returnTo = document.activeElement !== document.body ? document.activeElement : btn;
      entries = collect(wrap); input.value = ''; active = 0;
      pop.hidden = false; btn.setAttribute('aria-expanded', 'true'); draw(); input.focus();
    }
    function close(restore) {
      if (pop.hidden) return;
      pop.hidden = true; btn.setAttribute('aria-expanded', 'false');
      if (restore && returnTo && returnTo.focus) returnTo.focus();
    }
    function pick(i) { var e = shown[i]; if (!e) return; close(false); go(e); }

    btn.addEventListener('click', function () { if (pop.hidden) open(); else close(true); });
    input.addEventListener('input', function () { active = 0; draw(); });
    input.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown') { e.preventDefault(); if (shown.length) { active = (active + 1) % shown.length; mark(); } }
      else if (e.key === 'ArrowUp') { e.preventDefault(); if (shown.length) { active = (active + shown.length - 1) % shown.length; mark(); } }
      else if (e.key === 'Enter') { e.preventDefault(); pick(active); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(true); }
      else if (e.key === 'Tab') close(false);
    });
    document.addEventListener('mousedown', function (e) { if (!pop.hidden && !m.contains(e.target)) close(false); });
    document.addEventListener('keydown', function (e) {
      if (!document.body.contains(m) || document.body.classList.contains('tv-cast-mode')) return;
      var k = (e.key || '').toLowerCase(), t = e.target, typing = t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable);
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && k === 'k') { e.preventDefault(); open(); }
      else if (e.key === '/' && !typing && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); open(); }
    });
  }

  function boot() {
    function scan() { var m = document.getElementById('goto-mount'); if (m) mount(m); }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', scan);
    new MutationObserver(scan).observe(document.documentElement, { childList: true, subtree: true });
    scan();
  }

  return { norm: norm, score: score, rank: rank, keywordsFor: keywordsFor, KEYWORDS: KEYWORDS, boot: boot };
});
