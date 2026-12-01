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
    if (f.phase === 'over') return r && r.winnerId ? (r.winnerId === me.id ? 'Winner!' : r.reason === 'ko' ? 'K.O.' : '') : '';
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

  // ----- look: every guest is a person of their own, fixed by their id so they look the same all night -----
  // A room is made of all kinds of people, so the characters are too: ten skin tones drawn evenly, a wide range of hair
  // (afros, locs, braids, curls, buns, buzz cuts, long hair, a hijab, a headwrap, bald), natural and dyed hair colours,
  // and everyday clothes. The guest's colour is their top, so it still matches their name tag and the rest of the app.
  // Accessories are a light touch on top of that.
  var PALETTE = ['#ff5d73', '#ffb020', '#35c2a1', '#5b8cff', '#b46cff', '#ff7ac8', '#f4f4f0', '#2b2f3a'];
  function hash(str) { var h = 2166136261; str = String(str); for (var i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
  function rng(seed) { var t = seed >>> 0; return function () { t = (t + 0x6D2B79F5) >>> 0; var r = Math.imul(t ^ (t >>> 15), 1 | t); r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r; return ((r ^ (r >>> 14)) >>> 0) / 4294967296; }; }
  // Lightest to deepest. The mouth and nose use a colour that reads on each.
  var SKINS = [
    { skin: '#f7dcc8', shade: '#e2b9a0', ink: '#5a2e24' }, { skin: '#f0c8a8', shade: '#d9a888', ink: '#5a2e24' },
    { skin: '#e6b48e', shade: '#cc9470', ink: '#55291d' }, { skin: '#d9a27a', shade: '#bd845e', ink: '#4d2418' },
    { skin: '#c68a5e', shade: '#a96f46', ink: '#401c11' }, { skin: '#b0764c', shade: '#925c36', ink: '#36160c' },
    { skin: '#956039', shade: '#7a4a28', ink: '#2a0f07' }, { skin: '#7a4a2a', shade: '#62381d', ink: '#f0b9a6' },
    { skin: '#5f3720', shade: '#4a2915', ink: '#eaa892' }, { skin: '#45281a', shade: '#341c10', ink: '#e29b86' },
  ];
  var HAIR_COLORS = ['#17100c', '#17100c', '#2b1b12', '#2b1b12', '#4a2e1c', '#4a2e1c', '#6e4428', '#8e3b1f', '#c79a5b', '#e2c27f', '#8b8580', '#e6e2dc'];
  var DYED = ['#ff6fb5', '#5ac8fa', '#9b6bff', '#3ddc97', '#ff8a3d'];
  var PANTS = ['#2b3346', '#1f2430', '#3a3f4b', '#5b4a3a', '#7a6a52', '#3f5f9a'];
  var SHOES = ['#f4f4f0', '#f4f4f0', '#1b1e26', '#c94f4f', '#2f6fdf', '#e7b33c'];

  // Hair: { back, front } drawn behind and in front of the face (face: a circle at 30,20, radius 14). c = hair colour.
  var HAIR = {
    'bald': { back: function () { return ''; }, front: function () { return '<ellipse cx="25" cy="10.5" rx="4" ry="2" fill="#fff" fill-opacity=".18"/>'; } },
    'buzz': { back: function () { return ''; }, front: function (c) { return '<path d="M16.4 17 Q15.6 5.2 30 5.4 Q44.4 5.2 43.6 17 Q40.5 10.6 30 10.4 Q19.5 10.6 16.4 17 Z" fill="' + c + '" fill-opacity=".9"/>'; } },
    'short': { back: function () { return ''; }, front: function (c) { return '<path d="M15.7 18.5 Q14.2 3.2 30 3.8 Q45.8 3.2 44.3 18.5 Q42.6 11.6 37.4 10.6 Q31 13.8 21.6 10.4 Q17.2 12.4 15.7 18.5 Z" fill="' + c + '"/>'; } },
    'side part': { back: function () { return ''; }, front: function (c) { return '<path d="M15.6 19 Q13.8 2.8 31.5 3.4 Q46.4 4 44.4 19 Q43.4 11.2 38.6 9.6 Q30 12.8 20.8 9.2 Q17.4 11.8 15.6 19 Z" fill="' + c + '"/><path d="M20.8 9.2 Q28 4.4 41.5 8" fill="none" stroke="#fff" stroke-opacity=".12" stroke-width="1.2"/>'; } },
    'afro': { back: function (c) { return '<circle cx="30" cy="14" r="19.5" fill="' + c + '"/>'; }, front: function (c) { return '<path d="M15.8 16 Q17.6 6.4 30 6.4 Q42.4 6.4 44.2 16 Q38.6 10.8 30 11 Q21.4 10.8 15.8 16 Z" fill="' + c + '"/>'; } },
    'curly': {
      back: function (c) { return '<g fill="' + c + '"><circle cx="16.5" cy="13" r="6.4"/><circle cx="21.5" cy="6.6" r="6.6"/><circle cx="30" cy="4.2" r="7.2"/><circle cx="38.5" cy="6.6" r="6.6"/><circle cx="43.5" cy="13" r="6.4"/><circle cx="45.2" cy="20.5" r="5"/><circle cx="14.8" cy="20.5" r="5"/></g>'; },
      front: function (c) { return '<g fill="' + c + '"><circle cx="21" cy="10.8" r="3.6"/><circle cx="27" cy="9.4" r="3.8"/><circle cx="33" cy="9.4" r="3.8"/><circle cx="39" cy="10.8" r="3.6"/></g>'; },
    },
    'long': {
      back: function (c) { return '<path d="M14 19 Q12.6 2 30 2.4 Q47.4 2 46 19 L47.4 44 Q42.6 47 38.4 42 L38.4 24 L21.6 24 L21.6 42 Q17.4 47 12.6 44 Z" fill="' + c + '"/>'; },
      front: function (c) { return '<path d="M15.6 20 Q14.6 4 30 4 Q45.4 4 44.4 20 Q41.8 10 33 9.4 Q24 12.4 15.6 20 Z" fill="' + c + '"/>'; },
    },
    'bob': {
      back: function (c) { return '<path d="M13.8 22 Q12 2.6 30 3 Q48 2.6 46.2 22 Q46.4 30.5 41.4 30.5 L41.4 20 L18.6 20 L18.6 30.5 Q13.6 30.5 13.8 22 Z" fill="' + c + '"/>'; },
      front: function (c) { return '<path d="M15.4 20.5 Q14.4 4 30 4 Q45.6 4 44.6 20.5 Q43.6 12.6 39 11.4 L18.6 13.4 Q16 15.6 15.4 20.5 Z" fill="' + c + '"/>'; },
    },
    'bun': {
      back: function (c) { return '<circle cx="30" cy="1.8" r="6.2" fill="' + c + '"/>'; },
      front: function (c) { return '<path d="M15.8 18 Q15 4 30 4.2 Q45 4 44.2 18 Q41.4 9.4 30 9.6 Q18.6 9.4 15.8 18 Z" fill="' + c + '"/>'; },
    },
    'ponytail': {
      back: function (c) { return '<path d="M41.5 8.5 Q54.5 12.5 50.4 33 Q48 23.5 41 17 Z" fill="' + c + '"/>'; },
      front: function (c) { return '<path d="M15.8 18.4 Q15 4 30 4.2 Q45 4 44.2 18.4 Q41.6 9.6 30 9.4 Q18.4 9.6 15.8 18.4 Z" fill="' + c + '"/>'; },
    },
    'braids': {
      back: function (c) {
        var s = ''; [16.2, 43.8].forEach(function (x) { for (var y = 22; y <= 44; y += 4.4) s += '<ellipse cx="' + x + '" cy="' + y + '" rx="2.6" ry="2.5"/>'; });
        return '<g fill="' + c + '">' + s + '</g>';
      },
      front: function (c) { return '<path d="M15.6 19 Q14.6 3.6 30 3.8 Q45.4 3.6 44.4 19 Q41 9 30 8.8 Q19 9 15.6 19 Z" fill="' + c + '"/><path d="M23 5.2 Q22 9 19 14 M30 4 V9 M37 5.2 Q38 9 41 14" fill="none" stroke="#000" stroke-opacity=".25" stroke-width=".9"/>'; },
    },
    'locs': {
      back: function (c) {
        var s = ''; [[14.4, 38], [17.6, 41], [42.4, 41], [45.6, 38], [20.6, 30], [39.4, 30]].forEach(function (p) { s += '<rect x="' + (p[0] - 1.7) + '" y="12" width="3.4" height="' + (p[1] - 12) + '" rx="1.7"/>'; });
        return '<g fill="' + c + '">' + s + '</g>';
      },
      front: function (c) { return '<path d="M15.6 18.6 Q14.6 3.4 30 3.6 Q45.4 3.4 44.4 18.6 Q42 9.6 30 9.2 Q18 9.6 15.6 18.6 Z" fill="' + c + '"/><g fill="none" stroke="#000" stroke-opacity=".22" stroke-width=".8"><path d="M21 6.2 Q20 10 18.6 13.6"/><path d="M26 4.6 Q25.6 7.6 25 9.6"/><path d="M34 4.6 Q34.4 7.6 35 9.6"/><path d="M39 6.2 Q40 10 41.4 13.6"/></g>'; },
    },
    'mohawk': { back: function () { return ''; }, front: function (c) { return '<path d="M16.4 17 Q15.6 5.4 30 5.6 Q44.4 5.4 43.6 17 Q40.6 10.8 30 10.6 Q19.4 10.8 16.4 17 Z" fill="' + c + '" fill-opacity=".35"/><path d="M25.4 10.6 Q25 -1 30 -6.5 Q35 -1 34.6 10.6 Z" fill="' + c + '"/>'; } },
    'headwrap': {
      back: function () { return ''; },
      front: function (c, k) { return '<path d="M14.6 18.6 Q12.6 -1.6 30 -2 Q47.4 -1.6 45.4 18.6 Q41 10.4 30 10.2 Q19 10.4 14.6 18.6 Z" fill="' + k.wrap + '"/><circle cx="35" cy="-2.4" r="5.2" fill="' + k.wrap + '"/><path d="M18 9 Q30 2.6 42 9 M20 4 Q30 -1 40 4" fill="none" stroke="#000" stroke-opacity=".18" stroke-width="1"/>'; },
    },
    'hijab': {
      back: function (c, k) { return '<path d="M12.2 22 Q11 1.6 30 1.4 Q49 1.6 47.8 22 L50.6 41 Q30 47.6 9.4 41 Z" fill="' + k.wrap + '"/>'; },
      front: function (c, k) { return '<path d="M14.8 27 Q13.2 4.6 30 4.2 Q46.8 4.6 45.2 27 Q46.6 34.2 30 35.2 Q13.4 34.2 14.8 27 Z M17.4 24 Q17.2 31.6 30 32.4 Q42.8 31.6 42.6 24 Q43.4 8.4 30 8.2 Q16.6 8.4 17.4 24 Z" fill="' + k.wrap + '" fill-rule="evenodd"/>'; },
    },
  };
  // Covered heads take no hat or headphones; very tall hair takes no hat.
  var NO_HAT = { 'afro': 1, 'curly': 1, 'bun': 1, 'mohawk': 1, 'headwrap': 1, 'hijab': 1 };
  var COVERED = { 'headwrap': 1, 'hijab': 1 };

  var HATS = {
    'beanie': function (a, b) { return '<path d="M15.5 11 Q15 -1 30 -1 Q45 -1 44.5 11 Z" fill="' + a + '"/><rect x="14.5" y="8.5" width="31" height="4.8" rx="2.4" fill="' + b + '"/><circle cx="30" cy="-2.5" r="3.2" fill="' + b + '"/>'; },
    'baseball cap': function (a, b) { return '<path d="M16 11 Q16 -1.5 30 -1.5 Q44 -1.5 44 11 Z" fill="' + a + '"/><path d="M28 10 Q42 8.6 50 11.6 Q42 13.6 28 12.6 Z" fill="' + b + '"/><circle cx="30" cy="-1.2" r="1.4" fill="' + b + '"/>'; },
    'bucket hat': function (a, b) { return '<path d="M19 9 Q19.6 -2 30 -2 Q40.4 -2 41 9 Z" fill="' + a + '"/><path d="M12.5 12.4 Q14 7.6 19 8 L41 8 Q46 7.6 47.5 12.4 Q30 9.8 12.5 12.4 Z" fill="' + a + '"/><rect x="19" y="5.4" width="22" height="2.4" fill="' + b + '"/>'; },
    'beret': function (a) { return '<path d="M14 9.4 Q13 -1.6 31 -1.6 Q47.6 -0.6 45.6 8 Q40 11.2 30 10.6 Q19 11 14 9.4 Z" fill="' + a + '"/><rect x="29.2" y="-4.4" width="1.6" height="3.4" rx=".8" fill="' + a + '"/>'; },
    'cowboy hat': function (a, b) { return '<ellipse cx="30" cy="7" rx="22" ry="3.6" fill="' + a + '"/><path d="M21 6.4 Q21 -4 30 -4 Q39 -4 39 6.4 Z" fill="' + a + '"/><rect x="21" y="3.2" width="18" height="2.4" fill="' + b + '"/>'; },
    'top hat': function (a, b) { return '<rect x="20" y="-6" width="20" height="13" rx="1.5" fill="' + a + '"/><rect x="14" y="5" width="32" height="3.6" rx="1.8" fill="' + a + '"/><rect x="20" y="2" width="20" height="3" fill="' + b + '"/>'; },
    'party hat': function (a, b) { return '<path d="M30 -10 L40 7 Q30 10 20 7 Z" fill="' + a + '"/><path d="M23.5 2 L36.5 2" stroke="' + b + '" stroke-width="1.8"/><circle cx="30" cy="-10" r="2.5" fill="' + b + '"/>'; },
    'crown': function () { return '<path d="M18 9 L20 -1 L25 5 L30 -3.5 L35 5 L40 -1 L42 9 Z" fill="#ffcf3a" stroke="#c99700" stroke-width="1"/><circle cx="30" cy="4" r="1.8" fill="#ff5d73"/>'; },
  };
  var FACES = {
    'sunglasses': function () { return '<rect x="18.4" y="16" width="10.4" height="6.6" rx="3" fill="#10131a"/><rect x="31.2" y="16" width="10.4" height="6.6" rx="3" fill="#10131a"/><path d="M28.8 18.4 H31.2" stroke="#10131a" stroke-width="1.5"/><path d="M20.6 18 L23 17.2" stroke="#fff" stroke-opacity=".5" stroke-width="1"/>'; },
    'round glasses': function (a) { return '<g fill="none" stroke="' + a + '" stroke-width="1.4"><circle cx="24.5" cy="19.5" r="4.6"/><circle cx="35.5" cy="19.5" r="4.6"/><path d="M29.1 19.2 H30.9"/></g>'; },
    'square glasses': function () { return '<g fill="none" stroke="#1b1e26" stroke-width="1.5"><rect x="19.6" y="15.8" width="9.6" height="7.4" rx="1.6"/><rect x="30.8" y="15.8" width="9.6" height="7.4" rx="1.6"/><path d="M29.2 18.6 H30.8"/></g>'; },
    'cat-eye glasses': function (a) { return '<g fill="none" stroke="' + a + '" stroke-width="1.5"><path d="M19 17 Q24 14.4 29 16.6 Q29 23.4 24.2 23.4 Q19.4 23.4 19 17 Z"/><path d="M41 17 Q36 14.4 31 16.6 Q31 23.4 35.8 23.4 Q40.6 23.4 41 17 Z"/><path d="M29 18 H31"/></g>'; },
    'moustache': function (a, b, k) { return '<path d="M22.6 27 Q26.4 24.2 30 26.4 Q33.6 24.2 37.4 27 Q34 29.4 30 27.8 Q26 29.4 22.6 27 Z" fill="' + k.hair + '"/>'; },
    'freckles': function (a, b, k) { return '<g fill="' + k.shade + '"><circle cx="21" cy="24" r=".7"/><circle cx="23" cy="25.2" r=".6"/><circle cx="20.4" cy="26" r=".55"/><circle cx="39" cy="24" r=".7"/><circle cx="37" cy="25.2" r=".6"/><circle cx="39.6" cy="26" r=".55"/></g>'; },
  };
  var NECKS = {
    'bow tie': function (a, b) { return '<path d="M30 35 L22.5 31 V39 Z M30 35 L37.5 31 V39 Z" fill="' + a + '"/><circle cx="30" cy="35" r="2" fill="' + b + '"/>'; },
    'necktie': function (a) { return '<path d="M28 33.5 H32 L33.4 37 L30 52 L26.6 37 Z" fill="' + a + '"/>'; },
    'scarf': function (a, b) { return '<rect x="15.5" y="31" width="29" height="6.4" rx="3.2" fill="' + a + '"/><rect x="35" y="34" width="5.4" height="15" rx="2.7" fill="' + a + '"/><path d="M36.5 41 H39 M36.5 45 H39" stroke="' + b + '" stroke-width="1.4"/>'; },
    'medal': function (a) { return '<path d="M25.5 32 L30 39.5 L34.5 32" fill="none" stroke="' + a + '" stroke-width="2"/><circle cx="30" cy="42.5" r="3.6" fill="#ffcf3a" stroke="#c99700" stroke-width=".9"/>'; },
    'chain': function () { return '<path d="M23 33 Q30 41 37 33" fill="none" stroke="#e8c45a" stroke-width="1.3" stroke-dasharray="1.4 .8"/>'; },
  };
  // Tops: the guest's colour (CSS var --av) is the shirt. a/b are accent colours; k carries skin and the like.
  var TOPS = {
    'tee': function () { return '<path d="M26 33.2 Q30 36.4 34 33.2" fill="none" stroke="#000" stroke-opacity=".22" stroke-width="1.1"/>'; },
    'hoodie': function (a, b) { return '<path d="M19.5 33.5 Q30 41 40.5 33.5 Q37 31 30 31 Q23 31 19.5 33.5 Z" fill="#000" fill-opacity=".18"/><path d="M27.4 35.6 V42 M32.6 35.6 V42" stroke="#f4f4f0" stroke-width=".9" stroke-linecap="round"/><rect x="22" y="47" width="16" height="7" rx="3" fill="#000" fill-opacity=".14"/>'; },
    'stripes': function (a, b) { return '<g fill="' + b + '" fill-opacity=".75"><rect x="16.2" y="38" width="27.6" height="2.4"/><rect x="16.2" y="43.4" width="27.6" height="2.4"/><rect x="16.2" y="48.8" width="27.6" height="2.4"/><rect x="17" y="54.2" width="26" height="2.4"/></g>'; },
    'jacket': function (a, b, k) { return '<path d="M16 41 Q16 32 26 32.2 L27.6 59 L20 59 Q16 59 16 53 Z" fill="' + k.jacket + '"/><path d="M44 41 Q44 32 34 32.2 L32.4 59 L40 59 Q44 59 44 53 Z" fill="' + k.jacket + '"/><path d="M26 32.2 L29 40 M34 32.2 L31 40" stroke="#000" stroke-opacity=".25" stroke-width="1"/>'; },
    'sweater': function (a, b) { return '<path d="M24.6 32.4 Q30 37.4 35.4 32.4" fill="none" stroke="' + b + '" stroke-width="2.2"/><rect x="16.2" y="54.6" width="27.6" height="3.4" rx="1.6" fill="#000" fill-opacity=".16"/>'; },
    'tank': function (a, b, k) { return '<path d="M16 37 Q16 32 22 32 L24.6 32 Q30 39 35.4 32 L38 32 Q44 32 44 37 L40.6 37 L40.6 34 Q30 43 19.4 34 L19.4 37 Z" fill="' + k.skin + '"/>'; },
  };
  // Legs: each leg is a group so the walking and dancing animations (on .av-leg-l / .av-leg-r) move the trousers with it.
  function shoe(x, k) { return '<path d="M' + (x - 1) + ' 75.4 H' + (x + 7.6) + ' Q' + (x + 10.6) + ' 75.6 ' + (x + 10.6) + ' 78.4 V79.6 H' + (x - 1) + ' Z" fill="' + k.shoes + '"/>'; }
  var LEGS = {
    'trousers': function (side, a, b, k) { return '<rect x="' + side.x + '" y="54" width="7.5" height="23" rx="3" fill="' + k.pants + '"/>' + shoe(side.x, k); },
    'baggy jeans': function (side, a, b, k) { return '<rect x="' + (side.x - 1.6) + '" y="54" width="10.7" height="23.4" rx="3.6" fill="#3f5f9a"/><rect x="' + (side.x - 1.6) + '" y="73.4" width="10.7" height="3.6" rx="1.6" fill="#2f4a7c"/><path d="M' + (side.x + 3.75) + ' 58 V71" stroke="#5878b4" stroke-width="1" stroke-opacity=".7"/>' + shoe(side.x, k); },
    'shorts': function (side, a, b, k) { return '<rect x="' + side.x + '" y="54" width="7.5" height="23" rx="3.4" fill="' + k.skin + '"/><rect x="' + (side.x - 1.4) + '" y="53" width="10.3" height="11.5" rx="3" fill="' + k.pants + '"/>' + shoe(side.x, k); },
    'odd socks': function (side, a, b, k) { return '<rect x="' + side.x + '" y="54" width="7.5" height="23" rx="3.4" fill="' + k.skin + '"/><rect x="' + (side.x - 1.4) + '" y="53" width="10.3" height="11.5" rx="3" fill="' + k.pants + '"/><rect x="' + (side.x - .2) + '" y="68.4" width="7.9" height="7.6" rx="1.6" fill="' + (side.left ? a : b) + '"/><path d="M' + (side.x - .2) + ' 70.6 H' + (side.x + 7.7) + '" stroke="#fff" stroke-opacity=".7" stroke-width="1.1"/>' + shoe(side.x, k); },
    'leggings': function (side, a, b, k) { return '<rect x="' + side.x + '" y="54" width="7.5" height="23" rx="3.2" fill="' + b + '"/>' + shoe(side.x, k); },
  };
  // How often each hair style turns up: everyday cuts most, the loud ones now and then.
  var HAIR_WEIGHT = { 'short': 3, 'side part': 2, 'long': 3, 'bob': 2, 'curly': 2, 'afro': 2, 'braids': 2, 'locs': 2, 'bun': 2, 'ponytail': 2, 'buzz': 2, 'bald': 1.2, 'hijab': 1.2, 'headwrap': 1, 'mohawk': .5 };
  function pickWeighted(r, w) { var keys = Object.keys(w), total = 0, i; for (i = 0; i < keys.length; i++) total += w[keys[i]]; var at = r() * total; for (i = 0; i < keys.length; i++) { at -= w[keys[i]]; if (at < 0) return keys[i]; } return keys[keys.length - 1]; }
  function pickFrom(r, obj) { var k = Object.keys(obj); return k[Math.floor(r() * k.length)]; }
  function pickArr(r, arr) { return arr[Math.floor(r() * arr.length)]; }
  /** A guest's look, fixed by their id: { skin, hair, hairColor, beard, top, hat, face, neck, legs, phones, colors } (a missing piece is null). */
  function outfitFor(id) {
    var r = rng(hash('look:' + id)), col = function () { return PALETTE[Math.floor(r() * PALETTE.length)]; };
    var skin = Math.floor(r() * SKINS.length), hair = pickWeighted(r, HAIR_WEIGHT), hairColor = r() < 0.08 ? pickArr(r, DYED) : pickArr(r, HAIR_COLORS);
    var o = {
      skin: skin, hair: hair, hairColor: hairColor, beard: !COVERED[hair] && r() < 0.14 ? (r() < 0.55 ? 'beard' : 'stubble') : null,
      top: pickFrom(r, TOPS), hat: r() < 0.3 ? pickFrom(r, HATS) : null, face: r() < 0.25 ? pickFrom(r, FACES) : null, neck: r() < 0.15 ? pickFrom(r, NECKS) : null,
      legs: pickFrom(r, LEGS), phones: r() < 0.3, colors: [col(), col()], pants: pickArr(r, PANTS), shoes: pickArr(r, SHOES), wrap: col(), jacket: pickArr(r, PANTS),
    };
    if (o.colors[0] === o.colors[1]) o.colors[1] = PALETTE[(PALETTE.indexOf(o.colors[0]) + 3) % PALETTE.length];
    if (o.wrap === '#f4f4f0' || o.wrap === '#2b2f3a') o.wrap = o.colors[0] === '#f4f4f0' ? '#5b8cff' : o.colors[0];
    if (NO_HAT[hair]) o.hat = null;          // keeps the hat rate a light touch: tall hair and covered heads go without
    if (COVERED[hair]) o.phones = false;
    return o;
  }
  function svgFor(o) {
    var a = o.colors[0], b = o.colors[1], tone = SKINS[o.skin] || SKINS[0], hc = o.hairColor || '#2b1b12';
    var natural = DYED.indexOf(hc) < 0 ? hc : '#2b1b12';   // dyed hair, natural brows and beard
    var k = { skin: tone.skin, shade: tone.shade, ink: tone.ink, hair: DYED.indexOf(hc) < 0 ? hc : '#2b1b12', pants: o.pants || '#2b3346', shoes: o.shoes || '#f4f4f0', wrap: o.wrap || a, jacket: o.jacket || '#2b3346' };
    var hairStyle = HAIR[o.hair] || HAIR.short, covered = !!COVERED[o.hair];
    var legsFn = LEGS[o.legs] || LEGS.trousers, topFn = TOPS[o.top] || TOPS.tee;
    var leg = function (cls, side) { return '<g class="av-leg ' + cls + '">' + legsFn(side, a, b, k) + '</g>'; };
    var sleeve = o.top === 'tank' ? k.skin : o.top === 'jacket' ? k.jacket : null;   // null: the shirt colour (CSS)
    var arm = function (cls, x) {
      return '<g class="av-arm ' + cls + '"><rect class="' + (sleeve ? '' : 'av-sleeve') + '" x="' + x + '" y="34" width="6.6" height="17" rx="3.3"' + (sleeve ? ' fill="' + sleeve + '"' : '') + '/>' +
        '<circle cx="' + (x + 3.3) + '" cy="53" r="3.3" fill="' + k.skin + '"/></g>';
    };
    var beard = o.beard === 'beard' ? '<path d="M16.6 22 Q17 34.6 30 35 Q43 34.6 43.4 22 Q41 29 36 28.6 Q30 31.4 24 28.6 Q19 29 16.6 22 Z" fill="' + natural + '"/>'
      : o.beard === 'stubble' ? '<path d="M17.4 23 Q18 33.6 30 34 Q42 33.6 42.6 23 Q40 30.6 30 31.4 Q20 30.6 17.4 23 Z" fill="' + natural + '" fill-opacity=".28"/>' : '';
    return '<svg viewBox="0 0 60 84" aria-hidden="true" focusable="false">' +
    '<ellipse class="av-shadow" cx="30" cy="80" rx="16" ry="3.2"/>' +
    '<g class="av-legs">' + leg('av-leg-l', { x: 21, left: true }) + leg('av-leg-r', { x: 31.5, left: false }) + '</g>' +
    '<g class="av-figure">' +
      '<rect x="26" y="28" width="8" height="7" fill="' + k.shade + '"/>' +
      '<rect class="av-torso" x="16" y="32" width="28" height="27" rx="10"/>' +
      '<g class="av-top">' + topFn(a, b, k) + '</g>' +
      (o.neck ? '<g class="av-acc av-neck">' + NECKS[o.neck](a, b, k) + '</g>' : '') +
      arm('av-arm-l', 9.6) + arm('av-arm-r', 43.8) +
      '<g class="av-head">' +
        '<g class="av-hair-back">' + hairStyle.back(hc, k) + '</g>' +
        (covered ? '' : '<circle cx="16.2" cy="21" r="2.8" fill="' + k.skin + '"/><circle cx="43.8" cy="21" r="2.8" fill="' + k.skin + '"/>') +
        '<circle class="av-face" cx="30" cy="20" r="14" fill="' + k.skin + '"/>' +
        '<g class="av-cheeks"><circle cx="21" cy="25" r="2.4"/><circle cx="39" cy="25" r="2.4"/></g>' +
        beard +
        '<g class="av-eyes"><ellipse cx="24.5" cy="19.6" rx="2.5" ry="2.8" fill="#fff"/><ellipse cx="35.5" cy="19.6" rx="2.5" ry="2.8" fill="#fff"/>' +
          '<circle cx="24.8" cy="20.2" r="1.6" fill="#1a120e"/><circle cx="35.8" cy="20.2" r="1.6" fill="#1a120e"/><circle cx="25.3" cy="19.5" r=".5" fill="#fff"/><circle cx="36.3" cy="19.5" r=".5" fill="#fff"/></g>' +
        '<g class="av-eyes-closed"><path d="M22 20 Q24.5 22.4 27 20"/><path d="M33 20 Q35.5 22.4 38 20"/></g>' +
        '<g class="av-brows-n" stroke="' + natural + '"><path d="M21.6 15.2 Q24.4 14 27.2 15"/><path d="M32.8 15 Q35.6 14 38.4 15.2"/></g>' +
        '<g class="av-brows" stroke="' + natural + '"><path d="M21.4 14.4 L27.4 16.6"/><path d="M38.6 14.4 L32.6 16.6"/></g>' +
        '<path d="M30 21.6 Q31.2 23.6 29.6 24.2" fill="none" stroke="' + k.shade + '" stroke-width="1.1" stroke-linecap="round"/>' +
        '<path class="av-m av-m-grin" d="M24.6 26 Q30 33.6 35.4 26 Z"/><path d="M25.6 26.6 H34.4 Q34 28 33 28.4 H27 Q26 28 25.6 26.6 Z" fill="#fff" class="av-m av-m-teeth"/>' +
        '<path class="av-m av-m-smile" d="M25.4 26.4 Q30 30.6 34.6 26.4"/>' +
        '<path class="av-m av-m-flat" d="M26.4 28 H33.6"/>' +
        '<path class="av-m av-m-frown" d="M25.4 29.8 Q30 25.4 34.6 29.8"/>' +
        '<g class="av-hair-front">' + hairStyle.front(hc, k) + '</g>' +
        (o.face ? '<g class="av-acc av-face-acc">' + FACES[o.face](a, b, k) + '</g>' : '') +
        (o.phones ? '<path class="av-phones-band" d="M14.6 20 C14.6 2.4 45.4 2.4 45.4 20"/><rect class="av-phones-pad" x="11.6" y="16" width="6" height="10.4" rx="3"/><rect class="av-phones-pad" x="42.4" y="16" width="6" height="10.4" rx="3"/>' : '') +
        (o.hat ? '<g class="av-acc av-hat">' + HATS[o.hat](a, b, k) + '</g>' : '') +
      '</g>' +
    '</g></svg>';
  }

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
    var spotCheck = null;
    function hideSpot() { clearInterval(spotCheck); spotCheck = null; if (spotRec) { spotRec.el.classList.remove('is-spot'); spotRec = null; } }
    function spotlight() {
      clearTimeout(spotT);
      hideSpot();
      var show = opts.spotlight !== false ? opts.spotlightMs || 5000 : 0, gap = opts.spotlightGapMs || 15000;
      if (!show) return;
      var ok = enabled && !fight && visible() && !(typeof document !== 'undefined' && document.hidden);
      var list = [];
      recs.forEach(function (r) { if (r.placed && !r.hovered && !r.fighting && !r.el.hidden) list.push(r); });
      if (!ok || !list.length) { spotT = setTimeout(spotlight, 2000); return; }
      var start = spotNext, rec = null;
      for (var k = 0; k < list.length && !rec; k++) {
        var c = list[(start + k) % list.length];
        c.el.classList.add('is-spot');
        if (placeTip(c, true)) { rec = c; spotNext = start + k + 1; } else c.el.classList.remove('is-spot');
      }
      if (!rec) { spotT = setTimeout(spotlight, Math.min(gap, 4000)); return; }   // nowhere calm to put a card: skip, try again soon
      spotRec = rec;
      // The card was placed clear of the music text, but the up-next list can grow or the guest can move while it shows: keep checking, and tuck it away the moment it would cover something.
      spotCheck = setInterval(function () { if (spotRec && !placeTip(spotRec, true)) hideSpot(); }, 400);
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
      var flip = document.createElement('div'); flip.className = 'av-flip'; var look = outfitFor(e.id); flip.innerHTML = svgFor(look);   // markup built from constants only, no user text
      el.setAttribute('data-look', [look.hair + ' hair', look.top, look.hat, look.face, look.neck, look.legs].filter(Boolean).join(', '));
      if (look.hat || NO_HAT[look.hair]) el.classList.add('has-hat');
      el.style.setProperty('--ink', (SKINS[look.skin] || SKINS[0]).ink);   // the name tag rides a little higher so hats do not cover it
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
      var rec = { id: e.id, el: el, tip: tip, x: 0, placed: false, walking: false, hovered: false, mood: '', dancing: false, sig: '',
        nameEl: nameEl, nameText: '', statusEl: statusEl, hp: hp, hpFill: hpFill, hpNum: hpNum,
        fighting: false, inRing: false, faceAfter: null, lastRound: 0, moveT: null };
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
      rec.el.classList.remove('is-fighting', 'in-ring', 'is-win', 'is-ko', 'is-lose');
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
    function applyFight() {
      if (!visible()) return;
      var any = stage.querySelector('.av'); if (any) avW = any.offsetWidth || avW;
      var f = fight;
      var ring = !!f && (f.phase === 'intro' || f.phase === 'pick' || f.phase === 'reveal' || (f.phase === 'over' && !!(f.result && f.result.winnerId)));
      var spots = f ? ringSpots() : null;
      recs.forEach(function (rec, id) {
        var side = f ? (id === f.a.id ? 'a' : id === f.b.id ? 'b' : null) : null;
        rec.el.classList.toggle('is-cheering', !!f && !side && ring);
        if (!side) { if (rec.fighting) release(rec); return; }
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
        rec.el.classList.toggle('is-ko', !!won && f.result.winnerId !== me.id && f.result.reason === 'ko');
        rec.el.classList.toggle('is-lose', !!won && f.result.winnerId !== me.id && f.result.reason !== 'ko');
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

    /** entries: [{ id, name, color, requesting, genres: [label], stats: [[label, value]], mood: {fit, avg, songs, resting, restLabel} }] */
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
        rec.el.style.setProperty('--av', e.color);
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

  return { mood: mood, outfitFor: outfitFor, svgFor: svgFor, trendSVG: trendSVG, trendDir: trendDir, LOOKS: { hats: Object.keys(HATS), faces: Object.keys(FACES), necks: Object.keys(NECKS), legs: Object.keys(LEGS), hair: Object.keys(HAIR), tops: Object.keys(TOPS), skins: SKINS.length }, create: create, LABELS: LABELS, isWeenArtist: isWeenArtist, hpTone: hpTone, fightStatus: fightStatus };
});
