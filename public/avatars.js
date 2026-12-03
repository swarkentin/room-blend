// Little animated guests for the TV / cast view: one avatar per listener, standing along the bottom of the screen.
// Their pose follows how the whole night has gone for them (not the song playing this second), they only wander now and then,
// and on a TV, where nobody can hover, one guest at a time gets a small, calm card now and then (never over the music).
// Works in the browser (window.Avatars) and in Node (tests, for the mood logic).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Avatars = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var LABELS = {
    thrilled: 'Loving the night',
    happy: 'Having a good time',
    meh: 'It is just okay',
    grumpy: 'Not feeling it',
    waiting: 'Waiting for music',
    resting: 'Taking a break',
  };

  function num(v) { return typeof v === 'number' && isFinite(v) ? v : null; }

  // Match Ween as an artist credit, not as an incidental substring (e.g. "between").
  function isWeenArtist(value) {
    return String(value || '').split(/\s*(?:,|&|;|\bfeat(?:uring)?\.?|\bwith\b)\s*/i)
      .some(function (artist) { return artist.trim().toLowerCase() === 'ween'; });
  }

  /**
   * How a guest is feeling overall: how well the room has served them across the songs they have heard (average fit),
   * not how well the song playing this second suits them. Only before they have heard a whole song does the current fit
   * stand in, so the first song does not leave them blank.
   * input: { fit, avg, songs, resting, restLabel }
   */
  function mood(input) {
    var i = input || {};
    if (i.resting) return { key: 'resting', label: i.restLabel || LABELS.resting, score: null };
    var fit = num(i.fit), avg = num(i.avg), heard = avg !== null && i.songs >= 1;
    var score = heard ? avg : fit;
    var key = score === null ? 'waiting' : score >= 0.72 ? 'thrilled' : score >= 0.5 ? 'happy' : score >= 0.3 ? 'meh' : 'grumpy';
    return { key: key, label: LABELS[key], score: score };
  }

  /** Colour band for a health bar: plenty, getting low, nearly out. */
  function hpTone(hp) { return hp > 50 ? 'ok' : hp > 25 ? 'low' : 'crit'; }

  // What the loser's tag says after a finisher.
  var FINALE_STATUS = { micdrop: 'Flattened', bassdrop: 'Blown away', shred: 'Extra crispy', scratch: 'Scratched' };
  // The finisher's prop, drawn over the stage (constant markup). Bass Drop's speaker stands by the winner; the rest land on the loser.
  var FINALE_PROPS = {
    micdrop: '<svg viewBox="0 0 40 120" aria-hidden="true" focusable="false"><rect x="17" y="0" width="6" height="58" rx="2" fill="#2b2f3a"/><rect x="12" y="54" width="16" height="30" rx="5" fill="#3a3f4d"/><ellipse cx="20" cy="96" rx="18" ry="22" fill="#9aa4b5"/><path d="M5 90h30M4 98h32M6 106h28M20 74v44M11 78v36M29 78v36" stroke="#5c6577" stroke-width="2.2"/></svg>',
    bassdrop: '<svg viewBox="0 0 60 100" aria-hidden="true" focusable="false"><rect x="2" y="2" width="56" height="96" rx="6" fill="#1d2029" stroke="#4b5263" stroke-width="3"/><circle cx="30" cy="28" r="13" fill="#3a3f4d"/><circle cx="30" cy="28" r="5" fill="#9aa4b5"/><circle cx="30" cy="68" r="21" fill="#3a3f4d"/><circle cx="30" cy="68" r="8" fill="#9aa4b5"/></svg>',
    shred: '<svg viewBox="0 0 50 120" aria-hidden="true" focusable="false"><path d="M30 0L8 60h16L12 120 44 46H27L40 0z" fill="#ffe14d" stroke="#fff6b0" stroke-width="2"/></svg><i class="fp-smoke"></i><i class="fp-smoke s2"></i><i class="fp-smoke s3"></i>',
    scratch: '<svg viewBox="0 0 100 100" aria-hidden="true" focusable="false"><circle cx="50" cy="50" r="48" fill="#15171d"/><circle cx="50" cy="50" r="40" fill="none" stroke="#2c3040" stroke-width="2"/><circle cx="50" cy="50" r="30" fill="none" stroke="#2c3040" stroke-width="2"/><circle cx="50" cy="50" r="15" fill="#e23e57"/><circle cx="50" cy="50" r="3" fill="#15171d"/></svg>',
  };

  /**
   * The short line above a fighter's name: what they are doing right now.
   * f is the public duel the server sends the TV; side is "a" (the challenger) or "b".
   */
  function fightStatus(f, side) {
    var me = f[side], r = f.result, rv = f.reveal;
    if (f.phase === 'challenge') return side === 'a' ? 'Challenger' : 'Challenged';
    if (f.phase === 'intro') return 'Ready?';
    if (f.phase === 'pick') return me.locked ? 'Locked in' : me.streak >= 2 ? 'On fire!' : 'Choosing…';
    if (f.phase === 'reveal') return rv && rv.fire === side ? 'On fire!' : rv && rv.underdog === side ? 'Underdog!' : '';
    if (f.phase === 'finish') return r && r.winnerId === me.id ? 'Finish them!' : 'Dazed…';
    if (f.phase === 'over') {
      if (!r || !r.winnerId) return '';
      if (r.winnerId === me.id) return 'Winner!';
      return r.finale ? FINALE_STATUS[r.finale] || 'Finished!' : r.reason === 'ko' ? 'K.O.' : '';
    }
    return '';
  }

  // Cut the interval [lo, hi] out of a list of [start, end] spans.
  function cut(spans, lo, hi) {
    var out = [];
    spans.forEach(function (s) {
      if (hi <= s[0] || lo >= s[1]) { out.push(s); return; }
      if (lo > s[0]) out.push([s[0], lo]);
      if (hi < s[1]) out.push([hi, s[1]]);
    });
    return out;
  }
  function spanIndex(spans, x) {
    for (var k = 0; k < spans.length; k++) if (x >= spans[k][0] - 0.5 && x <= spans[k][1] + 0.5) return k;
    return -1;
  }
  function overlaps(a, b, pad) {
    return a.left < b.right + pad && a.right > b.left - pad && a.top < b.bottom + pad && a.bottom > b.top - pad;
  }

  // ----- look: each guest is a pixel-art character. The parts, and what it takes to earn them, live in wardrobe.js;
  // a guest picks their look on their phone, and until they do they get everyday pieces fixed by their id. -----
  var WR = typeof window !== 'undefined' && window.Wardrobe ? window.Wardrobe : (typeof require === 'function' ? require('./wardrobe.js') : null);
  function outfitFor(id) { return WR.defaultLook(id); }
  function svgFor(look, color) { return WR.svgFor(look, color || '#5b8cff', 0, 0); }

  // ----- mood over the night: a tiny line of how happy the guest has been after each song -----
  function trendPath(trail, w, h) {
    var n = trail.length, pts = [];
    for (var i = 0; i < n; i++) { var v = Math.max(0, Math.min(1, +trail[i] || 0)); pts.push([n === 1 ? w / 2 : (i / (n - 1)) * w, h - 1.5 - v * (h - 3)]); }
    return pts;
  }
  /** SVG markup for a trail of 0..1 scores (numbers only, so it is safe to inject). */
  function trendSVG(trail, w, h) {
    if (!trail || trail.length < 2) return '';
    var pts = trendPath(trail, w, h), last = pts[pts.length - 1];
    return '<svg class="av-trend-svg" viewBox="0 0 ' + w + ' ' + h + '" preserveAspectRatio="none" aria-hidden="true" focusable="false">' +
      '<line class="tr-mid" x1="0" x2="' + w + '" y1="' + (h / 2).toFixed(1) + '" y2="' + (h / 2).toFixed(1) + '"/>' +
      '<polyline class="tr-line" fill="none" points="' + pts.map(function (p) { return p[0].toFixed(1) + ',' + p[1].toFixed(1); }).join(' ') + '"/>' +
      '<circle class="tr-dot" cx="' + last[0].toFixed(1) + '" cy="' + last[1].toFixed(1) + '" r="2.4"/></svg>';
  }
  /** Which way the night is going for a guest: up, down or steady, from their last few scores. */
  function trendDir(trail) {
    if (!trail || trail.length < 3) return 'steady';
    var k = Math.min(3, trail.length - 1), d = trail[trail.length - 1] - trail[trail.length - 1 - k];
    return d > 0.06 ? 'up' : d < -0.06 ? 'down' : 'steady';
  }

  var CROWD = 8;   // more listeners than this and the stage quiets down

  function create(stage, opts) {
    opts = opts || {};
    var recs = new Map(), timer = null, avW = 0, enabled = opts.enabled !== false, fight = null;
    var spotT = null, spotRec = null, spotNext = 0;   // the guest whose card is showing on its own, and who is next

    function reduced() { return !!(opts.reduced && opts.reduced()); }
    function visible() { return stage.getClientRects().length > 0; }
    function avoidRects(extra) {
      var els = (opts.avoid ? opts.avoid() : []).concat(extra || []);
      return els.filter(function (el) { return el && !el.hidden; }).map(function (el) { return el.getBoundingClientRect(); })
        .filter(function (r) { return r.width > 0 && r.height > 0; });
    }

    // Horizontal ranges (in stage pixels) where an avatar may stand without covering the QR code or the video.
    function freeSpans() {
      var sr = stage.getBoundingClientRect(), spans = [[0, Math.max(0, sr.width - avW)]];
      avoidRects().forEach(function (r) {
        if (r.bottom < sr.top - 8 || r.top > sr.bottom + 8) return;
        spans = cut(spans, r.left - sr.left - avW - 14, r.right - sr.left + 14);
      });
      return spans;
    }
    function crowded(x, self) {
      var hit = false;
      recs.forEach(function (r) { if (r !== self && r.placed && Math.abs(r.x - x) < avW * 1.05) hit = true; });
      return hit;
    }
    function randomIn(spans, self) {
      var total = spans.reduce(function (n, s) { return n + (s[1] - s[0]); }, 0);
      for (var t = 0; t < 16; t++) {
        var at = Math.random() * total, x = spans[0][0];
        for (var k = 0; k < spans.length; k++) { var len = spans[k][1] - spans[k][0]; if (at <= len || k === spans.length - 1) { x = spans[k][0] + Math.min(at, len); break; } at -= len; }
        if (!crowded(x, self)) return x;
      }
      return null;
    }

    function setX(rec, x, instant) {
      rec.x = x;
      if (instant) rec.el.style.transition = 'none';
      rec.el.style.transform = 'translateX(' + Math.round(x) + 'px)';
    }
    function stopWalking(rec) {
      clearTimeout(rec.walkT); rec.el.classList.remove('is-walking'); rec.el.style.transition = 'none'; rec.walking = false;
      if (rec.faceAfter === true || rec.faceAfter === false) rec.el.classList.toggle('face-left', rec.faceAfter);   // a fighter ends the walk facing the other one
    }
    // fast: a fighter running to the ring or back, instead of a guest's easy stroll
    function walkTo(rec, x, fast) {
      var dist = Math.abs(x - rec.x), secs = fast ? Math.min(2.2, Math.max(0.9, dist / (avW * 3))) : Math.max(1.4, dist / (avW * 0.8));
      rec.el.classList.toggle('face-left', x < rec.x);
      rec.el.style.transition = 'transform ' + secs.toFixed(2) + 's ease-in-out';
      rec.el.classList.add('is-walking'); rec.walking = true;
      setX(rec, x);
      clearTimeout(rec.walkT);
      rec.walkT = setTimeout(function () { stopWalking(rec); }, secs * 1000 + 80);
    }

    function place(rec) {
      var spans = freeSpans();
      if (!spans.length) { rec.el.hidden = true; return; }
      rec.el.hidden = false;
      var x = randomIn(spans, rec); if (x === null) x = spans[0][0];
      if (reduced()) { setX(rec, x, true); rec.placed = true; return; }
      // A new guest walks in from the near end of their stretch of floor.
      var k = spanIndex(spans, x), s = spans[Math.max(0, k)];
      rec.placed = true;
      setX(rec, x - s[0] < s[1] - x ? s[0] : s[1], true);
      void rec.el.offsetWidth;
      walkTo(rec, x);
    }

    function layout() {
      if (!visible()) return;
      var any = stage.querySelector('.av'); if (!any) return;
      avW = any.offsetWidth || avW;
      var spans = freeSpans();
      recs.forEach(function (rec) {
        if (!rec.placed) { place(rec); return; }
        if (rec.fighting) return;   // the ring is theirs for now
        if (!spans.length) { rec.el.hidden = true; return; }
        rec.el.hidden = false;
        if (spanIndex(spans, rec.x) < 0) {   // the screen changed under them: step to the nearest free spot
          var best = spans[0][0], gap = Infinity;
          spans.forEach(function (s) { [s[0], s[1]].forEach(function (e) { if (Math.abs(e - rec.x) < gap) { gap = Math.abs(e - rec.x); best = e; } }); });
          stopWalking(rec); setX(rec, best, true);
        }
      });
      applyFight();
    }

    // On a TV nobody can hover, so now and then one guest gets a small card: about 5 seconds every ~20. One guest at a time,
    // never during a duel or while a mouse already shows a card, and never on top of the now-playing text, the QR code or the up-next list
    // (opts.spotAvoid): the card goes on a side with room, and if there is none this round is skipped.
    var spotCheck = null, spotWatch = null;
    function hideSpot() {
      clearInterval(spotCheck); spotCheck = null;
      if (spotWatch) { spotWatch.disconnect(); spotWatch = null; }
      if (spotRec) { spotRec.el.classList.remove('is-spot'); spotRec = null; }
    }
    function recheckSpot() { if (spotRec && !placeTip(spotRec, true)) hideSpot(); }
    function spotlight() {
      clearTimeout(spotT);
      hideSpot();
      var show = opts.spotlight !== false ? opts.spotlightMs || 5000 : 0, gap = opts.spotlightGapMs || 15000;
      if (!show) return;
      var ok = enabled && !fight && visible() && !(typeof document !== 'undefined' && document.hidden);
      var list = [];
      recs.forEach(function (r) { if (r.placed && !r.hovered && !r.fighting && !r.walking && !r.el.hidden) list.push(r); });   // a walking guest would carry the card across the text
      if (!ok || !list.length) { spotT = setTimeout(spotlight, 2000); return; }
      var start = spotNext, rec = null;
      for (var k = 0; k < list.length && !rec; k++) {
        var c = list[(start + k) % list.length];
        c.el.classList.add('is-spot');
        if (placeTip(c, true)) { rec = c; spotNext = start + k + 1; } else c.el.classList.remove('is-spot');
      }
      if (!rec) { spotT = setTimeout(spotlight, Math.min(gap, 4000)); return; }   // nowhere calm to put a card: skip, try again soon
      spotRec = rec;
      // The card was placed clear of the music text, but the up-next list, the song title or the card itself can change size
      // while it shows. A ResizeObserver runs before the next paint, so a card that would now cover something is tucked away
      // before it is ever drawn over the text; the interval stays as a fallback (and for browsers without one).
      if (typeof ResizeObserver !== 'undefined') {
        spotWatch = new ResizeObserver(recheckSpot);
        [rec.tip].concat(opts.spotAvoid ? opts.spotAvoid() : []).forEach(function (el) { if (el) spotWatch.observe(el); });
      }
      spotCheck = setInterval(recheckSpot, 400);
      spotT = setTimeout(function () { hideSpot(); spotT = setTimeout(spotlight, gap); }, show);
    }

    // Now and then one guest takes a short stroll. Never while hovered, resting, or while someone else is already walking.
    function stroll() {
      schedule();
      if (!enabled || fight || reduced() || (typeof document !== 'undefined' && document.hidden) || !visible()) return;
      var cands = [], busy = false;
      recs.forEach(function (r) { if (r.walking) busy = true; else if (r !== spotRec && r.placed && !r.hovered && r.mood !== 'resting' && !r.dancing) cands.push(r); });
      if (busy || !cands.length) return;
      var rec = cands[Math.floor(Math.random() * cands.length)], spans = freeSpans(), k = spanIndex(spans, rec.x);
      if (k < 0) return;
      for (var t = 0; t < 10; t++) {
        var x = rec.x + (Math.random() < 0.5 ? -1 : 1) * avW * (1.5 + Math.random() * 3.5);
        if (spanIndex(spans, x) !== k || crowded(x, rec)) continue;
        walkTo(rec, Math.max(spans[k][0], Math.min(spans[k][1], x)));
        return;
      }
    }
    function schedule() { clearTimeout(timer); timer = setTimeout(stroll, 8000 + Math.random() * 9000); }

    // Pick the side of the avatar where the card fits on screen and clear of what must stay readable. Returns false (strict only) if none does.
    function placeTip(rec, strict) {
      var tip = rec.tip, avoid = avoidRects(strict && opts.spotAvoid ? opts.spotAvoid() : null), vw = window.innerWidth, vh = window.innerHeight, choice = null;
      ['top', 'right', 'left'].forEach(function (p) {
        if (choice) return;
        tip.setAttribute('data-place', p);
        var r = tip.getBoundingClientRect();
        if (r.left >= 8 && r.right <= vw - 8 && r.top >= 8 && r.bottom <= vh - 8 && !avoid.some(function (a) { return overlaps(r, a, 6); })) choice = p;
      });
      tip.setAttribute('data-place', choice || 'top');
      return !!choice;
    }

    function fillTip(rec, e, m) {
      var tip = rec.tip; tip.replaceChildren();
      var name = document.createElement('div'); name.className = 'av-tip-name';
      var dot = document.createElement('span'); dot.className = 'av-tip-dot'; dot.style.background = e.color;
      name.appendChild(dot); name.appendChild(document.createTextNode(e.name));
      var feel = document.createElement('div'); feel.className = 'av-tip-mood'; feel.textContent = m.label;
      tip.appendChild(name); tip.appendChild(feel);
      if (e.genres && e.genres.length) {
        var tags = document.createElement('div'); tags.className = 'av-tip-tags';
        e.genres.forEach(function (g) { var t = document.createElement('span'); t.textContent = g; tags.appendChild(t); });
        tip.appendChild(tags);
      }
      var first = (e.stats || [])[0];   // the one line the TV card shows; the full list is for hovering
      if (first) { var line = document.createElement('div'); line.className = 'av-tip-line'; line.textContent = first[0] + ' ' + first[1]; tip.appendChild(line); }
      var tr = e.mood && e.mood.trail;
      if (tr && tr.length >= 2) {
        var box = document.createElement('div'); box.className = 'av-tip-trend'; box.setAttribute('data-trend', trendDir(tr));
        box.innerHTML = trendSVG(tr, 120, 26);   // numbers only
        var cap = document.createElement('div'); cap.className = 'av-tip-trend-label';
        cap.textContent = { up: 'Getting happier', down: 'Cooling off', steady: 'Steady mood' }[trendDir(tr)] + ' · ' + tr.length + ' songs';
        box.appendChild(cap); tip.appendChild(box);
      }
      var dl = document.createElement('dl'); dl.className = 'av-tip-stats';
      (e.stats || []).forEach(function (row) {
        var dt = document.createElement('dt'), dd = document.createElement('dd');
        dt.textContent = row[0]; dd.textContent = row[1]; dl.appendChild(dt); dl.appendChild(dd);
      });
      tip.appendChild(dl);
    }

    function add(e) {
      var el = document.createElement('div'); el.className = 'av'; el.tabIndex = 0; el.setAttribute('role', 'img');
      el.style.setProperty('--d', (-Math.random() * 4).toFixed(2) + 's');
      var flip = document.createElement('div'); flip.className = 'av-flip';
      var sprite = document.createElement('div'); sprite.className = 'av-sprite'; flip.appendChild(sprite);
      var fx = document.createElement('div'); fx.className = 'av-fx'; fx.setAttribute('aria-hidden', 'true');
      fx.innerHTML = '<span class="fx-note n1">♪</span><span class="fx-note n2">♫</span><span class="fx-cloud"><i></i><i></i></span><span class="fx-z z1">z</span><span class="fx-z z2">Z</span>';
      var tip = document.createElement('div'); tip.className = 'av-tip'; tip.setAttribute('aria-hidden', 'true'); tip.setAttribute('data-place', 'top');
      // Above the head: what they are doing (during a duel), their name, and (during a duel) their health. User text goes in with textContent only.
      var hud = document.createElement('div'); hud.className = 'av-hud'; hud.setAttribute('aria-hidden', 'true');
      var statusEl = document.createElement('div'); statusEl.className = 'av-status';
      var nameEl = document.createElement('div'); nameEl.className = 'av-name';
      var hp = document.createElement('div'); hp.className = 'av-hp'; hp.setAttribute('data-tone', 'ok');
      var hpFill = document.createElement('i'), hpNum = document.createElement('b'); hp.appendChild(hpFill); hp.appendChild(hpNum);
      hud.appendChild(statusEl); hud.appendChild(nameEl); hud.appendChild(hp);
      el.appendChild(fx); el.appendChild(flip); el.appendChild(hud); el.appendChild(tip);
      var rec = { id: e.id, el: el, tip: tip, sprite: sprite, lookSig: '', progress: null, x: 0, placed: false, walking: false, hovered: false, mood: '', dancing: false, sig: '',
        nameEl: nameEl, nameText: '', statusEl: statusEl, hp: hp, hpFill: hpFill, hpNum: hpNum,
        fighting: false, inRing: false, faceAfter: null, lastRound: 0, moveT: null, finale: '' };
      function over() { rec.hovered = true; placeTip(rec); }
      function out() { rec.hovered = false; }
      el.addEventListener('pointerenter', over); el.addEventListener('pointerleave', out);
      el.addEventListener('focus', over); el.addEventListener('blur', out);
      stage.appendChild(el); recs.set(e.id, rec);
      return rec;
    }

    // ----- duels -----
    // The two fighters walk to the middle of the floor, grow a little, and show their health. Everyone else cheers.
    function ringSpots() {
      var w = stage.getBoundingClientRect().width, gap = avW * 3.2, mid = w / 2;
      return { a: Math.max(0, mid - gap / 2 - avW / 2), b: Math.min(Math.max(0, w - avW), mid + gap / 2 - avW / 2) };
    }
    function clearMove(rec) {
      clearTimeout(rec.moveT);
      rec.el.classList.remove('mv-strike', 'mv-feint', 'mv-guard', 'is-hit', 'is-fire');
    }
    function release(rec) {   // a fighter goes back to the floor
      var wasInRing = rec.inRing;
      clearMove(rec);
      rec.fighting = false; rec.inRing = false; rec.lastRound = 0; rec.faceAfter = null;
      rec.el.classList.remove('is-fighting', 'in-ring', 'is-win', 'is-ko', 'is-lose', 'is-dazed', 'is-finisher', 'fin-micdrop', 'fin-bassdrop', 'fin-shred', 'fin-scratch', 'fin-by-bassdrop');
      rec.finale = ''; clearProps(rec);
      rec.statusEl.textContent = '';
      if (!wasInRing) return;
      var spans = freeSpans();
      if (!spans.length) return;
      var x = randomIn(spans, rec); if (x === null) x = spans[0][0];
      if (reduced()) setX(rec, x, true); else walkTo(rec, x, true);
    }
    function pop(rec, delta) {   // a number floating up from the fighter's head
      if (!delta) return;
      var p = document.createElement('span'); p.className = 'av-pop ' + (delta < 0 ? 'is-dmg' : 'is-heal');
      p.textContent = (delta > 0 ? '+' : '−') + Math.abs(delta);
      rec.el.appendChild(p); setTimeout(function () { p.remove(); }, 1700);
    }
    function clearProps(rec) { rec.el.querySelectorAll('.av-finale').forEach(function (n) { n.remove(); }); }
    function addProp(rec, key) {
      var p = document.createElement('div'); p.className = 'av-finale fp-' + key; p.setAttribute('aria-hidden', 'true');
      p.innerHTML = FINALE_PROPS[key];   // constant markup
      rec.el.appendChild(p);
    }
    // A finisher plays once per duel: the loser gets the fin-<key> animation, and the prop lands where it belongs.
    function playFinale(rec, f, side) {
      var r = f.result, key = r && r.finale;
      if (!key || !FINALE_PROPS[key]) return;
      var tag = f.id + ':' + key;
      if (rec.finale === tag) return;
      rec.finale = tag;
      var winner = r.winnerId === f[side].id;
      if (winner) { if (key === 'bassdrop') { rec.el.classList.add('fin-by-bassdrop'); addProp(rec, key); } return; }
      rec.el.classList.remove('is-ko', 'is-lose', 'is-dazed');
      rec.el.classList.add('fin-' + key);
      if (key !== 'bassdrop') addProp(rec, key);
    }
    // Onlookers step out of the ring once per duel, so they never stand in front of the fighters or their finisher.
    function clearRing(rec, f, spots) {
      if (rec.ringCleared === f.id || !rec.placed) return;
      rec.ringCleared = f.id;
      var lo = Math.min(spots.a, spots.b) - avW * 1.3, hi = Math.max(spots.a, spots.b) + avW * 2.3;
      if (rec.x + avW <= lo || rec.x >= hi) return;
      var spans = cut(freeSpans(), lo, hi);
      if (!spans.length) return;
      var x = randomIn(spans, rec); if (x === null) x = rec.x < (lo + hi) / 2 ? spans[0][0] : spans[spans.length - 1][1];
      if (reduced()) setX(rec, x, true); else walkTo(rec, x, true);
    }
    function applyFight() {
      if (!visible()) return;
      var any = stage.querySelector('.av'); if (any) avW = any.offsetWidth || avW;
      var f = fight;
      var ring = !!f && (f.phase === 'intro' || f.phase === 'pick' || f.phase === 'reveal' || f.phase === 'finish' || (f.phase === 'over' && !!(f.result && f.result.winnerId)));
      var spots = f ? ringSpots() : null;
      recs.forEach(function (rec, id) {
        var side = f ? (id === f.a.id ? 'a' : id === f.b.id ? 'b' : null) : null;
        rec.el.classList.toggle('is-cheering', !!f && !side && ring);
        if (!side) { if (rec.fighting) release(rec); if (ring) clearRing(rec, f, spots); return; }
        if (!rec.fighting) { rec.fighting = true; stopWalking(rec); rec.el.classList.add('is-fighting'); }
        if (rec.fightId !== f.id) { rec.fightId = f.id; rec.lastRound = 0; }   // a new duel: its rounds count from 1 again
        if (!ring && rec.inRing) { release(rec); rec.fighting = true; rec.el.classList.add('is-fighting'); }
        if (ring && !rec.inRing) {
          rec.inRing = true; rec.faceAfter = side === 'b';
          rec.el.classList.add('in-ring');
          if (reduced()) { setX(rec, spots[side], true); stopWalking(rec); } else walkTo(rec, spots[side], true);
        }
        var me = f[side], won = f.phase === 'over' && f.result && f.result.winnerId;
        rec.hpFill.style.width = Math.max(0, Math.min(100, me.hp)) + '%';
        rec.hpNum.textContent = String(Math.round(me.hp));
        rec.hp.setAttribute('data-tone', hpTone(me.hp));
        rec.statusEl.textContent = fightStatus(f, side);
        rec.el.classList.toggle('is-win', !!won && f.result.winnerId === me.id);
        var finale = !!won && !!f.result.finale, finishing = f.phase === 'finish' && f.result && f.result.winnerId;
        rec.el.classList.toggle('is-ko', !!won && !finale && f.result.winnerId !== me.id && f.result.reason === 'ko');
        rec.el.classList.toggle('is-lose', !!won && !finale && f.result.winnerId !== me.id && f.result.reason !== 'ko');
        rec.el.classList.toggle('is-finisher', !!finishing && f.result.winnerId === me.id);
        rec.el.classList.toggle('is-dazed', !!finishing && f.result.winnerId !== me.id);
        if (finale) playFinale(rec, f, side);
        var rv = f.phase === 'reveal' ? f.reveal : null;
        if (rv && rec.lastRound !== rv.round) {   // each round's reveal plays once
          rec.lastRound = rv.round;
          clearMove(rec);
          rec.el.classList.add('mv-' + rv[side]);
          if (rv.delta[side] < 0) rec.el.classList.add('is-hit');
          if (rv.fire === side) rec.el.classList.add('is-fire');
          pop(rec, rv.delta[side]);
          rec.moveT = setTimeout(function () { clearMove(rec); }, 2200);
        }
      });
    }
    /** The public duel the server sends the TV, or null when there is none. */
    function setFight(f) { fight = f || null; if (fight) hideSpot(); applyFight(); }

    // The guest's look (chosen on their phone, or their starting look) as a sprite sheet. Redrawn only when it changes.
    function dress(rec, e) {
      var look = e.look || outfitFor(e.id), sig = JSON.stringify([look, e.color]);
      if (sig !== rec.lookSig) {
        rec.lookSig = sig;
        try { rec.sprite.style.backgroundImage = 'url(' + WR.sheet(look, e.color) + ')'; } catch (err) { rec.sprite.innerHTML = WR.svgFor(look, e.color, 0, 0); }
        rec.el.setAttribute('data-look', [look.hair + ' hair', look.top, look.hat !== 'none' && look.hat, look.eyes !== 'none' && look.eyes, look.held !== 'none' && look.held].filter(Boolean).join(', '));
        rec.el.classList.toggle('has-hat', look.hat !== 'none' || look.hair === 'mohawk' || look.hair === 'afro' || look.hair === 'wrap');   // the name tag rides higher
      }
      // Something new earned since the last update: a short badge over their head on the TV.
      if (e.progress) {
        var fresh = rec.progress ? WR.newlyUnlocked(rec.progress, e.progress) : [];
        rec.progress = e.progress;
        if (fresh.length) celebrate(rec, fresh);
      }
    }
    var SHOW_FIRST = ['hat', 'held', 'dance', 'top', 'extra', 'eyes', 'hair', 'shoes', 'bottoms', 'hairColor'];
    function celebrate(rec, items) {
      items = items.slice().sort(function (p, q) { return SHOW_FIRST.indexOf(p.slot) - SHOW_FIRST.indexOf(q.slot); });   // lead with the showiest piece
      var b = document.createElement('div'); b.className = 'av-unlock'; b.setAttribute('aria-hidden', 'true');
      var t = document.createElement('span'); t.textContent = 'Unlocked'; var n = document.createElement('b');
      n.textContent = items.length === 1 ? items[0].label : items[0].label + ' +' + (items.length - 1);
      b.appendChild(t); b.appendChild(n); rec.el.appendChild(b);
      setTimeout(function () { b.remove(); }, 6000);
    }

    /** entries: [{ id, name, color, look, progress: {minutes, wins, played}, requesting, dancing, song: {id, groove} | null, genres: [label], stats: [[label, value]], mood: {fit, avg, songs, resting, restLabel} }] */
    function update(entries) {
      var seen = {};
      entries.forEach(function (e) {
        seen[e.id] = true;
        var rec = recs.get(e.id) || add(e), m = mood(e.mood);
        rec.mood = m.key;
        if (rec.nameText !== e.name) { rec.nameText = e.name; rec.nameEl.textContent = e.name; }
        rec.el.classList.toggle('has-req', !!e.requesting);   // a song is waiting: this guest can duel for it
        rec.el.setAttribute('data-mood', m.key);
        rec.dancing = !!e.dancing;
        rec.el.classList.toggle('is-dancing', rec.dancing);
        if (rec.dancing && rec.walking) stopWalking(rec);
        // Loving the night, or their request is on: they dance. Which move depends on the song and on what they have unlocked.
        var mv = WR.danceFor(e.look || outfitFor(e.id), e.progress, e.id, e.song);
        if (rec.el.getAttribute('data-dance') !== mv.move) rec.el.setAttribute('data-dance', mv.move);
        rec.el.style.setProperty('--tempo', (mv.tempo * (rec.dancing ? 0.85 : 1)).toFixed(2));   // their own request: a little faster
        rec.el.classList.toggle('is-grooving', rec.dancing || m.key === 'thrilled');
        rec.el.style.setProperty('--av', e.color);
        dress(rec, e);
        rec.el.setAttribute('aria-label', e.name + ': ' + m.label);
        var trail = e.mood && e.mood.trail || [];
        rec.el.setAttribute('data-trend', trendDir(trail));
        var sig = JSON.stringify([e.name, e.color, e.genres, e.stats, m.label, trail]);
        if (sig !== rec.sig) { rec.sig = sig; fillTip(rec, e, m); }
      });
      recs.forEach(function (rec, id) {
        if (seen[id]) return;
        recs.delete(id); stopWalking(rec);
        rec.el.style.transition = 'opacity .5s ease'; rec.el.style.opacity = '0'; rec.el.style.pointerEvents = 'none';
        setTimeout(function () { rec.el.remove(); }, 600);
      });
      stage.hidden = !enabled || recs.size === 0;
      stage.classList.toggle('is-crowded', recs.size > CROWD);   // a big room: smaller guests, names only on the spotlighted one
      layout();
    }

    /** Show or hide all the avatars. Guests are still tracked while hidden, so turning it back on is instant. */
    function setEnabled(on) {
      enabled = !!on;
      if (!enabled) recs.forEach(function (rec) { stopWalking(rec); });
      stage.hidden = !enabled || recs.size === 0;
      if (enabled) layout();
    }

    if (typeof window !== 'undefined') {
      var rt = null;
      window.addEventListener('resize', function () { clearTimeout(rt); rt = setTimeout(layout, 150); });
    }
    schedule();
    spotT = setTimeout(spotlight, opts.spotlightFirstMs || 12000);
    return { update: update, layout: layout, setEnabled: setEnabled, setFight: setFight, spotlight: spotlight };
  }

  return { mood: mood, outfitFor: outfitFor, svgFor: svgFor, trendSVG: trendSVG, trendDir: trendDir, Wardrobe: WR, create: create, LABELS: LABELS, isWeenArtist: isWeenArtist, hpTone: hpTone, fightStatus: fightStatus, FINALE_PROPS: FINALE_PROPS };
});
