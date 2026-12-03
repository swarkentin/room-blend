// The dressing room on a guest's phone: pick how your character looks on the TV.
// Everything starting is there from the first minute; the rest unlocks with time in the room, duel wins and played requests
// (the rules are in wardrobe.js, and the server checks them too). New unlocks get a "New" mark until the guest has seen them.
(function () {
  'use strict';
  var WR = window.Wardrobe;
  function el(tag, attrs, kids) {
    var e = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      if (k === 'text') e.textContent = attrs[k];
      else if (k === 'onclick') e.addEventListener('click', attrs[k]);
      else if (attrs[k] != null) e.setAttribute(k, attrs[k]);
    });
    (kids || []).forEach(function (c) { if (c) e.appendChild(c); });
    return e;
  }
  var SEEN_KEY = 'rb-wardrobe-seen';
  function seen() { try { return JSON.parse(localStorage.getItem(SEEN_KEY) || '[]') || []; } catch (e) { return []; } }
  function markSeen(ids) { try { var s = seen(); ids.forEach(function (x) { if (s.indexOf(x) < 0) s.push(x); }); localStorage.setItem(SEEN_KEY, JSON.stringify(s)); } catch (e) { /* private mode */ } }

  /**
   * opts: { color(me) -> shirt colour, save(look) -> Promise, onNew(count),
   *         account() -> { code, gid, gkey } (when accounts are on; a function, because a guest who rejoins gets new credentials) }
   */
  function create(root, opts) {
    var me = null, look = null, progress = { minutes: 0, wins: 0, played: 0 }, slot = 'hair', savedAt = 0, msg = '';
    var preview = el('div', { class: 'av-sprite dr-sprite', role: 'img', 'aria-label': 'Your character' });
    var stats = el('div', { class: 'dr-stats' });
    var tabs = el('div', { class: 'dr-tabs', role: 'tablist', 'aria-label': 'Parts' });
    var grid = el('div', { class: 'dr-grid', role: 'tabpanel' });
    var status = el('p', { class: 'hint dr-status', role: 'status' });
    var surprise = el('button', { class: 'btn small', type: 'button', disabled: 'disabled', text: 'Surprise me', onclick: function () {
      if (!look) return;
      var r = function (l) { return l[Math.floor(Math.random() * l.length)]; }, next = {};
      WR.SLOTS.forEach(function (s) { var open = WR.ITEMS[s[0]].filter(function (it) { return WR.isUnlocked(s[0], it.id, progress); }); next[s[0]] = r(open).id; });
      if (Math.random() < 0.6) next.held = 'none';
      if (Math.random() < 0.5) next.extra = 'none';
      choose(next);
    } });
    // Signed-in guests keep their unlocks everywhere; account.js draws into this mount when the server has accounts on.
    // The mount goes in only once the room has sent this guest's state, so it never links with credentials the room has
    // forgotten (a guest saved in this browser who left long ago, or a room that restarted), and it follows the guest's
    // credentials when the page rejoins them under a new id.
    var account = typeof opts.account === 'function' ? opts.account : opts.account ? function () { return opts.account; } : null;
    var acct = account && window.CONFIG && window.CONFIG.auth ? el('div', { class: 'dr-acct', id: 'wardrobe-mount', 'data-linked': 'false' }) : null;
    status.textContent = 'Connecting to the room…';
    root.replaceChildren.apply(root, [
      el('div', { class: 'dr-head' }, [el('div', { class: 'dr-preview' }, [preview]), el('div', { class: 'dr-intro' }, [
        el('p', { class: 'dr-lead', text: 'This is you on the TV. Stay a while to unlock more.' }), stats, el('div', { class: 'row' }, [surprise]),
      ])]),
      tabs, grid, status,
    ]);

    function shirt() { return opts.color ? opts.color(me) : '#5b8cff'; }
    function newIds() {
      var s = seen(), out = [];
      WR.SLOTS.forEach(function (sl) { WR.ITEMS[sl[0]].forEach(function (it) { if (it.unlock && WR.isUnlocked(sl[0], it.id, progress) && s.indexOf(sl[0] + ':' + it.id) < 0) out.push(sl[0] + ':' + it.id); }); });
      return out;
    }
    function choose(next) {
      look = WR.clean(next, progress, me && me.id);
      savedAt = Date.now(); msg = 'Saving…'; paint();
      Promise.resolve(opts.save(look)).then(function (ok) { msg = ok === false ? 'Could not save that. Try again.' : 'Saved. Look up at the TV.'; paint(); });
    }
    function paint() {
      if (!look) return;
      try { preview.style.backgroundImage = 'url(' + WR.sheet(look, shirt()) + ')'; } catch (e) { preview.innerHTML = WR.svgFor(look, shirt(), 0, 0); }
      var next = WR.nextByTime(progress), m = progress.minutes;
      stats.replaceChildren(
        el('p', { text: 'In the room ' + (m < 60 ? m + ' min' : Math.floor(m / 60) + ' h ' + (m % 60) + ' min') + (progress.wins ? ' · ' + progress.wins + (progress.wins === 1 ? ' duel won' : ' duels won') : '') + (progress.played ? ' · ' + progress.played + (progress.played === 1 ? ' request played' : ' requests played') : '') }),
        el('p', { class: 'dr-next', text: next ? 'In ' + next.left + ' min: ' + next.items.join(', ') : 'You have unlocked everything time can buy. Duels and requests still earn extras.' })
      );
      var fresh = newIds();
      tabs.replaceChildren.apply(tabs, WR.SLOTS.map(function (s) {
        var hasNew = fresh.some(function (x) { return x.indexOf(s[0] + ':') === 0; });
        var b = el('button', { type: 'button', role: 'tab', class: 'dr-tab' + (hasNew ? ' has-new' : ''), 'aria-selected': s[0] === slot ? 'true' : 'false', text: s[1], onclick: function () { slot = s[0]; paint(); } });
        return b;
      }));
      var showNew = fresh.slice(), sheetBg = '';
      if (slot === 'dance') { try { sheetBg = 'background-image:url(' + WR.sheet(look, shirt()) + ')'; } catch (e) { sheetBg = ''; } }
      // On the Dance tab the big preview dances the chosen move too.
      var stagePrev = preview.parentNode;
      stagePrev.classList.toggle('dr-move', slot === 'dance');
      if (slot === 'dance') stagePrev.setAttribute('data-dance', look.dance || 'mix'); else stagePrev.removeAttribute('data-dance');
      grid.replaceChildren.apply(grid, WR.ITEMS[slot].map(function (it) {
        var open = WR.isUnlocked(slot, it.id, progress), on = look[slot] === it.id, isNew = showNew.indexOf(slot + ':' + it.id) >= 0;
        var pic;
        if (it.color && (slot === 'skin' || slot === 'hairColor')) pic = el('span', { class: 'dr-swatch', style: 'background:' + it.color });
        else if (slot === 'dance') pic = el('span', { class: 'dr-pic dr-move', 'data-dance': it.id }, [el('span', { class: 'av-sprite', style: sheetBg })]);   // the move itself, danced by their character
        else { var t = {}; Object.keys(look).forEach(function (k) { t[k] = look[k]; }); t[slot] = it.id; pic = el('span', { class: 'dr-pic' }); pic.innerHTML = WR.svgFor(t, shirt(), 0, 0); }   // drawn from the catalogue only, no user text
        var blocked = open && slot === 'hat' && it.id !== 'none' && (look.hair === 'hijab' || look.hair === 'wrap');
        var b = el('button', { type: 'button', class: 'dr-item' + (open ? '' : ' is-locked') + (blocked ? ' is-blocked' : '') + (isNew ? ' is-new' : ''), 'aria-pressed': on ? 'true' : 'false', 'aria-disabled': open ? null : 'true', title: open ? it.label : it.label + ': ' + WR.howToEarn(it) }, [
          pic, el('span', { class: 'dr-label', text: it.label }), open ? null : el('span', { class: 'dr-lock', text: WR.howToEarn(it) }), isNew ? el('span', { class: 'dr-new', text: 'New' }) : null,
        ]);
        b.addEventListener('click', function () {
          if (!open) { msg = it.label + ' unlocks with: ' + WR.howToEarn(it).toLowerCase() + '.'; paint(); return; }
          if (slot === 'hat' && it.id !== 'none' && (look.hair === 'hijab' || look.hair === 'wrap')) { msg = 'Hats do not go over a ' + (look.hair === 'hijab' ? 'hijab' : 'headwrap') + '. Pick another hairstyle first.'; paint(); return; }
          var n = {}; Object.keys(look).forEach(function (k) { n[k] = look[k]; }); n[slot] = it.id; choose(n);
        });
        return b;
      }));
      // Opening a tab counts as seeing what is new in it.
      var seenHere = showNew.filter(function (x) { return x.indexOf(slot + ':') === 0; });
      if (seenHere.length && root.closest('details') && root.closest('details').open) setTimeout(function () { markSeen(seenHere); if (opts.onNew) opts.onNew(newIds().length); }, 1500);
      status.textContent = msg;
      if (opts.onNew) opts.onNew(fresh.length);
    }
    /** The server's view of this guest (me from the guest state). */
    function update(m) {
      if (!m) return;
      var first = !me;
      me = m; progress = m.progress || progress;
      surprise.disabled = false;
      if (acct) {
        var a = account() || {}, changed = false;
        [['data-code', a.code], ['data-gid', a.gid], ['data-gkey', a.gkey], ['data-linked', String(!!m.account)]].forEach(function (kv) {
          if (acct.getAttribute(kv[0]) !== String(kv[1])) { acct.setAttribute(kv[0], String(kv[1])); changed = true; }
        });
        if (!acct.isConnected) root.insertBefore(acct, tabs);   // account.js finds it when it goes in, and draws it
        else if (changed && window.RoomBlendAccount && window.RoomBlendAccount.redraw) window.RoomBlendAccount.redraw();
      }
      if (first || Date.now() - savedAt > 2500) look = m.look;   // keep the guest's quick taps while a save is on its way
      paint();
    }
    return { update: update, repaint: paint };
  }
  window.RoomBlendDressing = { create: create };
})();
