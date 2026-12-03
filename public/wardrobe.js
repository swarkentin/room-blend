// @ts-nocheck -- a browser file the server also loads (to check unlocks); the server type check covers lib/ and server.js only.
// Guest characters: the wardrobe of parts, what each one takes to unlock, and the pixel-art drawing.
// The same file runs on the server (it checks that a guest only wears what they have earned) and in the browser
// (the TV draws the sprites; the guest's phone shows the dressing room).
//
// Unlocks are earned by being in the room (10, 30, 60 and 120 minutes), by winning duels, and by having a request played.
// Everyone starts with plenty: every skin tone, most hair, everyday clothes. The earned parts are the fun extras.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Wardrobe = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function hash(str) { var h = 2166136261; str = String(str); for (var i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
  function rng(seed) { var t = seed >>> 0; return function () { t = (t + 0x6D2B79F5) >>> 0; var r = Math.imul(t ^ (t >>> 15), 1 | t); r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r; return ((r ^ (r >>> 14)) >>> 0) / 4294967296; }; }
  function shade(hex, f) {   // f < 0 darker, f > 0 lighter
    var n = parseInt(hex.slice(1), 16), r = n >> 16 & 255, g = n >> 8 & 255, b = n & 255, t = f < 0 ? 0 : 255, p = Math.abs(f);
    var c = function (v) { var s = Math.round((t - v) * p + v).toString(16); return s.length < 2 ? '0' + s : s; };
    return '#' + c(r) + c(g) + c(b);
  }

  // ----- the catalogue -----
  // unlock: 0 (everyone), 'm10' / 'm30' / 'm60' / 'm120' (minutes in the room), 'w1' / 'w3' (duels won), 'p1' (a request of theirs played)
  var SKINS = ['#f7dcc8', '#efc6a4', '#e3b088', '#d49c72', '#c0865a', '#a66f45', '#8b5a35', '#704426', '#57331c', '#3f2414'];
  var SLOTS = [
    ['skin', 'Skin'], ['hair', 'Hair'], ['hairColor', 'Hair colour'], ['top', 'Top'], ['bottoms', 'Bottoms'], ['shoes', 'Shoes'],
    ['hat', 'Hat'], ['eyes', 'Eyes'], ['extra', 'Extra'], ['held', 'In hand'], ['dance', 'Dance'],
  ];
  var ITEMS = {
    skin: SKINS.map(function (c, i) { return { id: 'skin' + i, label: 'Tone ' + (i + 1), color: c, unlock: 0 }; }),
    hair: [
      ['short', 'Short'], ['side', 'Side part'], ['buzz', 'Buzz cut'], ['long', 'Long'], ['bob', 'Bob'], ['ponytail', 'Ponytail'], ['bun', 'Bun'],
      ['curly', 'Curls'], ['afro', 'Afro'], ['braids', 'Braids'], ['locs', 'Locs'], ['bald', 'Bald'], ['hijab', 'Hijab'], ['wrap', 'Headwrap'],
      ['mohawk', 'Mohawk', 'm30'], ['spikes', 'Spikes', 'm60'],
    ].map(function (x) { return { id: x[0], label: x[1], unlock: x[2] || 0 }; }),
    hairColor: [
      ['black', 'Black', '#1c1410'], ['darkbrown', 'Dark brown', '#3a2416'], ['brown', 'Brown', '#5e3a20'], ['auburn', 'Auburn', '#8a3a1c'],
      ['blonde', 'Blonde', '#d8b468'], ['grey', 'Grey', '#9a948e'], ['white', 'White', '#e8e4de'],
      ['pink', 'Pink hair', '#ff6fb5', 'm10'], ['teal', 'Teal hair', '#2ec4b6', 'm10'], ['purple', 'Purple hair', '#9b6bff', 'm10'],
      ['fire', 'Fire-red hair', '#ff4a1c', 'm60'], ['gold', 'Gold hair', '#ffcf3a', 'm120'],
    ].map(function (x) { return { id: x[0], label: x[1], color: x[2], unlock: x[3] || 0 }; }),
    top: [
      ['tee', 'T-shirt'], ['hoodie', 'Hoodie'], ['stripes', 'Stripes'], ['sweater', 'Sweater'], ['tank', 'Tank top'],
      ['jacket', 'Denim jacket', 'm30'], ['leather', 'Leather jacket', 'm60'], ['varsity', 'Varsity jacket', 'm60'],
      ['bandtee', 'Band tee', 'p1'], ['sequins', 'Sequin jacket', 'm120'],
    ].map(function (x) { return { id: x[0], label: x[1], unlock: x[2] || 0 }; }),
    bottoms: [
      ['jeans', 'Blue jeans', '#3f5f9a'], ['blackjeans', 'Black jeans', '#22252d'], ['khakis', 'Khakis', '#a08a62'], ['shorts', 'Shorts', '#34435e'], ['skirt', 'Skirt', '#2b2f3a'],
      ['plaid', 'Plaid trousers', '#b03a3a', 'm30'], ['disco', 'Disco flares', '#d6d9e0', 'm120'],
    ].map(function (x) { return { id: x[0], label: x[1], color: x[2], unlock: x[3] || 0 }; }),
    shoes: [
      ['white', 'White sneakers', '#f1f1ec'], ['black', 'Black boots', '#1b1e26'], ['red', 'Red sneakers', '#d94545'],
      ['hightops', 'High-tops', '#3b7bff', 'm30'], ['goldkicks', 'Gold kicks', '#ffcf3a', 'm60'],
    ].map(function (x) { return { id: x[0], label: x[1], color: x[2], unlock: x[3] || 0 }; }),
    hat: [
      ['none', 'No hat'], ['beanie', 'Beanie', 'm10'], ['cap', 'Cap', 'm10'], ['bucket', 'Bucket hat', 'm30'], ['headphones', 'Headphones', 'm30'],
      ['cowboy', 'Cowboy hat', 'm60'], ['tophat', 'Top hat', 'm60'], ['crown', 'Crown', 'm120'],
    ].map(function (x) { return { id: x[0], label: x[1], unlock: x[2] || 0 }; }),
    eyes: [
      ['none', 'Nothing'], ['round', 'Round glasses'], ['square', 'Square glasses'], ['shades', 'Shades', 'm10'], ['stars', 'Star shades', 'm60'], ['visor', 'Visor', 'm120'],
    ].map(function (x) { return { id: x[0], label: x[1], unlock: x[2] || 0 }; }),
    extra: [
      ['none', 'Nothing'], ['scarf', 'Scarf', 'm10'], ['chain', 'Gold chain', 'm30'], ['medal', 'Duel medal', 'w1'], ['belt', 'Champion belt', 'w3'],
    ].map(function (x) { return { id: x[0], label: x[1], unlock: x[2] || 0 }; }),
    held: [
      ['none', 'Nothing'], ['mic', 'Microphone', 'p1'], ['glowsticks', 'Glow sticks', 'm30'], ['guitar', 'Guitar', 'm60'], ['keytar', 'Keytar', 'm120'],
    ].map(function (x) { return { id: x[0], label: x[1], unlock: x[2] || 0 }; }),
    // How the character dances on the TV when they love the music, or their request is playing. "Mix it up" picks a move
    // that suits each song from every move they have unlocked; any other choice is their move for every song.
    // vibes: the kinds of song the move suits (see vibeOf): chill, groove, rock, club.
    dance: [
      ['mix', 'Mix it up', 0, []],
      ['bounce', 'Bounce', 0, ['groove', 'club', 'rock']], ['sway', 'Sway', 0, ['chill', 'groove']], ['twist', 'Twist', 0, ['groove', 'rock']],
      ['disco', 'Disco point', 'm10', ['club', 'groove']], ['wave', 'Wave', 'm30', ['chill', 'club']], ['robot', 'Robot', 'm30', ['club']],
      ['moonwalk', 'Moonwalk', 'm60', ['groove', 'club']], ['spin', 'Spin', 'm60', ['groove', 'club', 'chill']],
      ['starjump', 'Star jump', 'm120', ['club', 'rock']], ['headbang', 'Headbang', 'w1', ['rock']], ['airguitar', 'Air guitar', 'p1', ['rock']],
    ].map(function (x) { return { id: x[0], label: x[1], unlock: x[2] || 0, vibes: x[3] }; }),
  };
  var BY_ID = {};
  SLOTS.forEach(function (s) { BY_ID[s[0]] = {}; ITEMS[s[0]].forEach(function (it) { BY_ID[s[0]][it.id] = it; }); });

  // ----- unlocking -----
  function prog(p) { p = p || {}; return { minutes: Math.max(0, +p.minutes || 0), wins: Math.max(0, +p.wins || 0), played: Math.max(0, +p.played || 0) }; }
  function isUnlocked(it, p) {
    var u = it.unlock; if (!u) return true;
    var n = +u.slice(1), k = u.charAt(0);
    return k === 'm' ? p.minutes >= n : k === 'w' ? p.wins >= n : k === 'p' ? p.played >= n : false;
  }
  /** How an item is earned, in words ("10 min in the room", "Win a duel", ...). */
  function howToEarn(it) {
    var u = it.unlock; if (!u) return '';
    var n = +u.slice(1), k = u.charAt(0);
    return k === 'm' ? (n >= 60 ? n / 60 + (n === 60 ? ' hour' : ' hours') : n + ' min') + ' in the room' : k === 'w' ? (n === 1 ? 'Win a duel' : 'Win ' + n + ' duels') : 'Get a request played';
  }
  /** Every item id this progress has unlocked, as "slot:id" strings. */
  function unlocked(p) {
    p = prog(p); var out = [];
    SLOTS.forEach(function (s) { ITEMS[s[0]].forEach(function (it) { if (isUnlocked(it, p)) out.push(s[0] + ':' + it.id); }); });
    return out;
  }
  /** The earned (not starting) items unlocked between two progress points: [{ slot, id, label }]. */
  function newlyUnlocked(before, after) {
    var b = prog(before), a = prog(after), out = [];
    SLOTS.forEach(function (s) { ITEMS[s[0]].forEach(function (it) { if (it.unlock && !isUnlocked(it, b) && isUnlocked(it, a)) out.push({ slot: s[0], id: it.id, label: it.label }); }); });
    return out;
  }
  var STEPS = [10, 30, 60, 120];
  /** The next time-based unlock: { minutes, items: [label] }, or null when all are earned. */
  function nextByTime(p) {
    p = prog(p);
    for (var i = 0; i < STEPS.length; i++) {
      if (p.minutes < STEPS[i]) {
        var labels = []; SLOTS.forEach(function (s) { ITEMS[s[0]].forEach(function (it) { if (it.unlock === 'm' + STEPS[i]) labels.push(it.label); }); });
        return { minutes: STEPS[i], left: Math.ceil(STEPS[i] - p.minutes), items: labels };
      }
    }
    return null;
  }

  // ----- looks -----
  var COVERED = { hijab: 1, wrap: 1 };
  /** A starting look for a guest who has not chosen one: random everyday pieces, fixed by their id. */
  function defaultLook(id) {
    var r = rng(hash('look:' + id)), free = function (slot) { var l = ITEMS[slot].filter(function (it) { return !it.unlock; }); return l[Math.floor(r() * l.length)].id; };
    var look = { skin: 'skin' + Math.floor(r() * SKINS.length), hair: free('hair'), hairColor: free('hairColor'), top: free('top'), bottoms: free('bottoms'), shoes: free('shoes'), hat: 'none', eyes: r() < 0.22 ? (r() < 0.5 ? 'round' : 'square') : 'none', extra: 'none', held: 'none', dance: 'mix' };
    if (look.hairColor === 'grey' || look.hairColor === 'white') { if (r() < 0.6) look.hairColor = 'darkbrown'; }   // fewer grey heads in a random room
    return look;
  }
  /**
   * A look made safe: only known items that this progress has unlocked; anything else falls back to the guest's starting look.
   * The server runs this on every change a guest sends, so nobody can wear what they have not earned.
   */
  function clean(look, p, id) {
    var base = defaultLook(id || ''), out = {}, pr = prog(p), l = look && typeof look === 'object' && !Array.isArray(look) ? look : {};
    SLOTS.forEach(function (s) {
      var k = s[0], v = typeof l[k] === 'string' ? l[k] : '', it = BY_ID[k][v];
      out[k] = it && isUnlocked(it, pr) ? v : base[k];
    });
    if (COVERED[out.hair] && (out.hat !== 'none')) out.hat = 'none';
    return out;
  }

  // ----- pixel art -----
  // A sprite is a 22 x 32 grid. The sheet has 12 poses across (idle, idle-b, walk-a, walk-b, cheer-a, cheer-b, punch, guard,
  // and four dance poses: point right, point left, arms wide, a dip with hands on hips) and 5 faces down (smile, grin, flat,
  // frown, asleep). Every sprite gets a one-pixel dark outline, drawn automatically.
  var W = 22, H = 32, POSES = 12, FACES = 5;
  var POSE = { idle: 0, idleB: 1, walkA: 2, walkB: 3, cheerA: 4, cheerB: 5, punch: 6, guard: 7, point: 8, pointL: 9, wide: 10, dip: 11 };
  var FACE = { smile: 0, grin: 1, flat: 2, frown: 3, sleep: 4 };
  var INK = '#14100e', OUTLINE = '#0b0d12', WHITE = '#ffffff';

  // A guest colour may be a CSS variable ("var(--g1)"); the drawing needs the actual hex value.
  function hexOf(c) {
    if (/^#[0-9a-f]{6}$/i.test(c || '')) return c;
    var m = /^var\((--[\w-]+)\)$/.exec(c || '');
    if (m && typeof document !== 'undefined') {
      var v = getComputedStyle(document.documentElement).getPropertyValue(m[1]).trim();
      if (/^#[0-9a-f]{6}$/i.test(v)) return v;
      if (/^#[0-9a-f]{3}$/i.test(v)) return '#' + v.slice(1).split('').map(function (x) { return x + x; }).join('');
    }
    return '#5b8cff';
  }
  function colorsFor(look, shirt) {
    shirt = hexOf(shirt);
    var skin = (BY_ID.skin[look.skin] || ITEMS.skin[0]).color, hc = (BY_ID.hairColor[look.hairColor] || ITEMS.hairColor[0]).color;
    var dark = parseInt(skin.slice(1, 3), 16) < 0x90;
    return {
      skin: skin, skinS: shade(skin, -0.16), blush: shade(skin, dark ? 0.12 : -0.06), mouth: dark ? '#e9a08c' : '#5a2a22',
      hair: hc, hairS: shade(hc, -0.25), hairL: shade(hc, 0.2),
      shirt: shirt, shirtS: shade(shirt, -0.22), shirtL: shade(shirt, 0.25),
      pants: (BY_ID.bottoms[look.bottoms] || ITEMS.bottoms[0]).color, shoes: (BY_ID.shoes[look.shoes] || ITEMS.shoes[0]).color,
      wrap: shade(shirt, -0.35),
    };
  }

  function draw(look, shirt, pose, face) {
    var g = [], i;
    for (i = 0; i < H; i++) g.push(new Array(W).fill(null));
    var c = colorsFor(look, shirt);
    function px(x, y, col) { if (col && x >= 0 && x < W && y >= 0 && y < H) g[y][x] = col; }
    function rect(x, y, w, h, col) { for (var yy = y; yy < y + h; yy++) for (var xx = x; xx < x + w; xx++) px(xx, yy, col); }

    var up = pose === POSE.idleB || pose === POSE.dip ? 1 : pose === POSE.cheerA || pose === POSE.point || pose === POSE.pointL ? -1 : 0;   // the upper body bobs
    var liftL = pose === POSE.walkA ? 1 : 0, liftR = pose === POSE.walkB || pose === POSE.cheerB ? 1 : 0;
    var armsUp = pose === POSE.cheerA || pose === POSE.cheerB;
    var Y = function (y) { return y + up; };

    // hair that hangs behind the head and shoulders
    var hb = look.hair;
    if (hb === 'long') { rect(5, Y(7), 12, 14, c.hair); rect(5, Y(18), 3, 3, c.hairS); rect(14, Y(18), 3, 3, c.hairS); }
    if (hb === 'bob') rect(5, Y(7), 12, 9, c.hair);
    if (hb === 'afro') { rect(4, Y(3), 14, 11, c.hair); rect(5, Y(2), 12, 1, c.hair); rect(3, Y(5), 1, 7, c.hair); rect(18, Y(5), 1, 7, c.hair); }
    if (hb === 'curly') { rect(5, Y(4), 12, 8, c.hair); for (i = 5; i <= 16; i += 2) px(i, Y(3), c.hair); px(4, Y(6), c.hair); px(17, Y(6), c.hair); px(4, Y(8), c.hair); px(17, Y(8), c.hair); }
    if (hb === 'ponytail') { rect(16, Y(7), 2, 2, c.hairS); rect(17, Y(8), 2, 8, c.hair); px(18, Y(16), c.hairS); }
    if (hb === 'bun') { rect(9, Y(3), 4, 2, c.hair); rect(10, Y(2), 2, 1, c.hair); px(10, Y(2), c.hairL); }
    if (hb === 'braids') { for (i = 0; i < 9; i++) { px(5, Y(12 + i), i % 2 ? c.hairS : c.hair); px(16, Y(12 + i), i % 2 ? c.hairS : c.hair); px(4, Y(12 + i), i % 2 ? c.hair : c.hairS); px(17, Y(12 + i), i % 2 ? c.hair : c.hairS); } }
    if (hb === 'locs') { for (i = 4; i <= 17; i += 2) rect(i, Y(8), 1, i < 7 || i > 14 ? 13 : 9, i % 4 ? c.hair : c.hairS); }
    if (hb === 'hijab') { rect(4, Y(5), 14, 14, c.wrap); rect(3, Y(14), 16, 5, c.wrap); }

    // legs and shoes
    var legTop = Y(24) > 24 ? 24 : Y(24), bt = look.bottoms;
    [[7, liftL], [12, liftR]].forEach(function (L) {
      var x = L[0], bottom = 28 - L[1];
      var legCol = bt === 'shorts' || bt === 'skirt' ? c.skin : c.pants;
      rect(x, legTop, 3, bottom - legTop + 1, legCol);
      if (bt === 'shorts') rect(x, legTop, 3, 2, c.pants);
      if (bt === 'plaid') { px(x, legTop + 1, '#e8d36a'); px(x + 2, legTop + 3, '#1d2a4a'); px(x + 1, legTop + 2, '#e8d36a'); }
      if (bt === 'disco') { rect(x - 1, bottom - 1, 5, 2, c.pants); px(x + 1, legTop + 1, '#ffffff'); px(x, legTop + 3, '#b8bcc8'); }
      else px(x + 2, legTop, shade(legCol, -0.15));
      rect(x - (x === 7 ? 1 : 0), bottom + 1, 4, 2, c.shoes);
      px(x - (x === 7 ? 1 : 0) + (x === 7 ? 0 : 3), bottom + 2, shade(c.shoes, -0.3));
      if (look.shoes === 'hightops') rect(x, bottom, 3, 1, c.shoes);
    });
    if (bt === 'skirt') rect(6, Y(22), 10, 4, c.pants);

    // torso
    var top = look.top, sleeve = top === 'tank' ? c.skin : top === 'jacket' ? '#4a6fa8' : top === 'leather' ? '#24262c' : top === 'varsity' ? '#efe6d2' : top === 'bandtee' ? '#1c1d22' : c.shirt;
    var body = top === 'bandtee' ? '#1c1d22' : c.shirt;
    rect(6, Y(16), 10, 8, body); rect(15, Y(16), 1, 8, shade(body, -0.2));
    if (top === 'tee' || top === 'bandtee') rect(9, Y(16), 4, 1, c.skin);
    if (top === 'bandtee') { px(11, Y(18), '#ffcf3a'); px(10, Y(19), '#ffcf3a'); px(11, Y(19), '#ffcf3a'); px(10, Y(20), '#ffcf3a'); }
    if (top === 'hoodie') { rect(7, Y(16), 8, 1, c.shirtS); px(9, Y(17), WHITE); px(9, Y(18), WHITE); px(12, Y(17), WHITE); px(12, Y(18), WHITE); rect(8, Y(20), 6, 2, c.shirtS); }
    if (top === 'stripes') { rect(6, Y(17), 10, 1, c.shirtL); rect(6, Y(19), 10, 1, c.shirtL); rect(6, Y(21), 10, 1, c.shirtL); }
    if (top === 'sweater') { rect(8, Y(16), 6, 1, c.shirtL); rect(6, Y(23), 10, 1, c.shirtS); }
    if (top === 'tank') { rect(6, Y(16), 2, 2, c.skin); rect(14, Y(16), 2, 2, c.skin); }
    if (top === 'jacket' || top === 'leather' || top === 'varsity' || top === 'sequins') {
      var jc = top === 'jacket' ? '#4a6fa8' : top === 'leather' ? '#24262c' : top === 'varsity' ? c.shirt : c.shirt;
      rect(6, Y(16), 4, 8, jc); rect(12, Y(16), 4, 8, jc); rect(10, Y(16), 2, 8, top === 'varsity' ? '#efe6d2' : top === 'sequins' ? '#1c1d22' : c.shirt);
      px(9, Y(16), shade(jc, -0.3)); px(12, Y(16), shade(jc, -0.3));
      if (top === 'leather') { px(10, Y(18), '#c9ccd4'); px(11, Y(20), '#c9ccd4'); }
      if (top === 'varsity') { rect(7, Y(18), 2, 2, '#efe6d2'); rect(6, Y(23), 4, 1, '#efe6d2'); rect(12, Y(23), 4, 1, '#efe6d2'); }
      if (top === 'sequins') { for (var sy = 16; sy < 24; sy++) for (var sx = 6; sx < 16; sx++) if (sx < 10 || sx > 11) if ((sx + sy + pose) % 3 === 0) px(sx, Y(sy), (sx * sy + pose) % 2 ? WHITE : c.shirtL); }
    }
    if (look.extra === 'belt') { rect(6, Y(22), 10, 2, '#c99700'); rect(9, Y(21), 4, 4, '#ffcf3a'); px(10, Y(22), '#ff5d73'); }

    // arms (and where the hands end up, for held things)
    var hands = [];
    function arm(side, mode) {
      var sx = side === 'l' ? 4 : 16;
      if (mode === 'down') { rect(sx, Y(16), 2, 6, sleeve); rect(sx, Y(22), 2, 2, c.skin); hands.push([sx, Y(22)]); }
      else if (mode === 'up') { rect(sx, Y(11), 2, 6, sleeve); rect(sx, Y(9), 2, 2, c.skin); hands.push([sx, Y(9)]); }
      else if (mode === 'out') { var ox = side === 'l' ? 1 : 17; rect(Math.min(sx, ox + 1), Y(16), 4, 2, sleeve); rect(side === 'l' ? 1 : 19, Y(15), 2, 3, c.skin); hands.push([side === 'l' ? 1 : 19, Y(15)]); }
      else if (mode === 'hip') { var ex = side === 'l' ? 3 : 17; rect(ex, Y(17), 2, 3, sleeve); rect(side === 'l' ? 4 : 16, Y(20), 2, 2, c.skin); hands.push([side === 'l' ? 4 : 16, Y(20)]); }
      else if (mode === 'guard') { var gx = side === 'l' ? 7 : 13; rect(gx - (side === 'l' ? 2 : -1), Y(17), 3, 2, sleeve); rect(gx, Y(14), 2, 3, c.skin); hands.push([gx, Y(14)]); }
    }
    if (armsUp && pose === POSE.cheerA) { arm('l', 'up'); arm('r', 'up'); }
    else if (pose === POSE.cheerB) { arm('l', 'up'); arm('r', 'out'); }
    else if (pose === POSE.punch) { arm('l', 'guard'); arm('r', 'out'); }
    else if (pose === POSE.guard) { arm('l', 'guard'); arm('r', 'guard'); }
    else if (pose === POSE.point) { arm('l', 'hip'); arm('r', 'up'); }
    else if (pose === POSE.pointL) { arm('r', 'hip'); arm('l', 'up'); }
    else if (pose === POSE.wide) { arm('l', 'out'); arm('r', 'out'); }
    else if (pose === POSE.dip) { arm('l', 'hip'); arm('r', 'hip'); }
    else { arm('l', 'down'); arm('r', 'down'); }
    if (look.held === 'mic') { var hR = hands[hands.length - 1]; rect(hR[0] + 1, hR[1] - 3, 1, 3, '#2b2f3a'); rect(hR[0], hR[1] - 5, 2, 2, '#b8bcc8'); }
    if (look.held === 'glowsticks') hands.forEach(function (hd, k) { rect(hd[0] + (k ? 1 : 0), hd[1] - 4, 1, 4, k ? '#39ff8e' : '#ff4fd8'); });
    if (look.held === 'guitar' || look.held === 'keytar') {
      var gb = look.held === 'guitar' ? '#c0612b' : '#ff4fd8';
      rect(6, Y(19), 5, 4, gb); rect(7, Y(18), 3, 6, gb); px(8, Y(20), INK);
      for (i = 0; i < 6; i++) px(11 + i, Y(19 - i), '#6b4422');
      rect(16, Y(12), 2, 2, look.held === 'guitar' ? '#3b2412' : '#ff4fd8');
      if (look.held === 'keytar') { px(7, Y(21), WHITE); px(9, Y(21), WHITE); }
    }

    // head
    var hy = Y(6);
    if (!COVERED[look.hair]) { rect(5, hy + 4, 1, 2, c.skin); rect(16, hy + 4, 1, 2, c.skin); }
    rect(6, hy, 10, 10, c.skin); px(6, hy, null); px(15, hy, null); px(6, hy + 9, null); px(15, hy + 9, null);
    rect(7, hy + 10, 8, 1, c.skinS);   // a shadow under the chin
    if (look.extra === 'scarf') { rect(6, Y(16), 10, 2, '#e0b13a'); rect(13, Y(18), 2, 3, '#e0b13a'); px(13, Y(19), '#b8862a'); }
    if (look.extra === 'chain') { px(8, Y(17), '#ffcf3a'); px(9, Y(18), '#ffcf3a'); px(10, Y(18), '#ffcf3a'); px(11, Y(18), '#ffcf3a'); px(12, Y(18), '#ffcf3a'); px(13, Y(17), '#ffcf3a'); }
    if (look.extra === 'medal') { px(9, Y(17), '#ff5d73'); px(12, Y(17), '#ff5d73'); px(10, Y(18), '#ff5d73'); px(11, Y(18), '#ff5d73'); rect(10, Y(19), 2, 2, '#ffcf3a'); }

    // face
    var ey = hy + 4;
    if (face === FACE.sleep) { rect(8, ey + 1, 2, 1, INK); rect(12, ey + 1, 2, 1, INK); }
    else { rect(8, ey, 2, 2, INK); rect(12, ey, 2, 2, INK); px(8, ey, WHITE); px(12, ey, WHITE); }
    if (face === FACE.smile || face === FACE.grin) { px(7, ey + 2, c.blush); px(14, ey + 2, c.blush); }
    var my = hy + 7;
    if (face === FACE.smile) { px(9, my, c.mouth); px(12, my, c.mouth); rect(10, my + 1, 2, 1, c.mouth); }
    else if (face === FACE.grin) { rect(9, my, 4, 1, INK); rect(10, my + 1, 2, 1, '#e0525e'); px(9, my, WHITE); px(12, my, WHITE); }
    else if (face === FACE.flat || face === FACE.sleep) rect(10, my + 1, face === FACE.sleep ? 2 : 3, 1, c.mouth);
    else if (face === FACE.frown) { rect(10, my, 2, 1, c.mouth); px(9, my + 1, c.mouth); px(12, my + 1, c.mouth); px(8, ey - 2, INK); px(9, ey - 1, INK); px(13, ey - 2, INK); px(12, ey - 1, INK); }

    // hair on top and in front
    var H0 = hy;
    if (hb === 'short' || hb === 'ponytail' || hb === 'bun' || hb === 'braids' || hb === 'locs') { rect(6, H0 - 1, 10, 3, c.hair); px(6, H0 - 1, null); px(15, H0 - 1, null); rect(6, H0 + 2, 1, 2, c.hair); rect(15, H0 + 2, 1, 2, c.hair); rect(7, H0 + 2, 3, 1, c.hair); px(7, H0 - 1, c.hairL); }
    if (hb === 'side') { rect(6, H0 - 1, 10, 3, c.hair); px(6, H0 - 1, null); px(15, H0 - 1, null); rect(6, H0 + 2, 5, 1, c.hair); rect(6, H0 + 3, 2, 1, c.hair); rect(15, H0 + 2, 1, 2, c.hair); px(12, H0, c.hairL); px(13, H0, c.hairL); }
    if (hb === 'buzz') { rect(7, H0 - 1, 8, 1, c.hairS); rect(6, H0, 10, 1, c.hairS); px(6, H0 + 1, c.hairS); px(15, H0 + 1, c.hairS); }
    if (hb === 'long' || hb === 'bob') { rect(6, H0 - 1, 10, 3, c.hair); px(6, H0 - 1, null); px(15, H0 - 1, null); rect(6, H0 + 2, 1, hb === 'long' ? 8 : 6, c.hair); rect(15, H0 + 2, 1, hb === 'long' ? 8 : 6, c.hair); rect(11, H0 + 2, 4, 1, c.hair); px(8, H0 - 1, c.hairL); }
    if (hb === 'afro') { rect(6, H0, 10, 2, c.hair); px(6, H0 + 2, c.hair); px(15, H0 + 2, c.hair); px(9, H0 - 2, c.hairL); px(12, H0 - 3, c.hairL); }
    if (hb === 'curly') { for (i = 6; i <= 15; i++) px(i, H0 + (i % 2), c.hair); rect(6, H0 - 1, 10, 1, c.hair); px(6, H0 + 2, c.hair); px(15, H0 + 2, c.hair); px(8, H0 - 2, c.hairL); }
    if (hb === 'braids' || hb === 'locs') { px(9, H0, c.hairS); px(12, H0, c.hairS); }
    if (hb === 'mohawk') { rect(9, H0 - 4, 4, 5, c.hair); px(10, H0 - 5, c.hair); px(11, H0 - 5, c.hairL); rect(6, H0, 3, 1, c.hairS); rect(13, H0, 3, 1, c.hairS); }
    if (hb === 'spikes') { rect(6, H0 - 1, 10, 2, c.hair); for (i = 6; i <= 15; i += 3) { px(i, H0 - 2, c.hair); px(i + 1, H0 - 3, c.hair); } px(15, H0 + 1, c.hair); px(6, H0 + 1, c.hair); }
    if (hb === 'bald') px(8, H0 + 1, shade(c.skin, 0.25));
    if (hb === 'hijab') { rect(5, H0 - 1, 12, 2, c.wrap); rect(5, H0 + 1, 1, 10, c.wrap); rect(16, H0 + 1, 1, 10, c.wrap); rect(6, H0 + 1, 10, 1, c.wrap); rect(6, H0 + 10, 10, 1, c.wrap); px(6, H0 + 9, c.wrap); px(15, H0 + 9, c.wrap); px(8, H0 - 1, shade(c.wrap, 0.2)); }
    if (hb === 'wrap') { rect(5, H0 - 2, 12, 4, c.wrap); rect(12, H0 - 4, 3, 2, c.wrap); px(13, H0 - 5, c.wrap); rect(6, H0 - 1, 10, 1, shade(c.wrap, 0.18)); }

    // eyewear
    var ew = look.eyes;
    if (ew === 'round' || ew === 'square') { var fc = ew === 'round' ? '#c99a3a' : INK; rect(7, ey - 1, 4, 1, fc); rect(11, ey - 1, 4, 1, fc); px(7, ey, fc); px(7, ey + 1, fc); px(14, ey, fc); px(14, ey + 1, fc); px(10, ey, fc); px(11, ey, fc); if (ew === 'square') { rect(7, ey + 2, 4, 1, fc); rect(11, ey + 2, 4, 1, fc); } }
    if (ew === 'shades') { rect(7, ey, 3, 2, INK); rect(12, ey, 3, 2, INK); rect(10, ey, 2, 1, INK); px(8, ey, '#5a6070'); px(13, ey, '#5a6070'); }
    if (ew === 'stars') { [[8, '#ffcf3a'], [13, '#ff4fd8']].forEach(function (s) { var x0 = s[0]; px(x0, ey - 1, s[1]); rect(x0 - 1, ey, 3, 1, s[1]); px(x0, ey + 1, s[1]); px(x0 - 1, ey + 2, s[1]); px(x0 + 1, ey + 2, s[1]); }); rect(10, ey, 2, 1, INK); }
    if (ew === 'visor') { rect(6, ey, 10, 2, '#39e6ff'); rect(6, ey, 10, 1, '#b5f6ff'); }

    // hats
    var ht = COVERED[look.hair] ? 'none' : look.hat;
    if (ht === 'beanie') { rect(6, H0 - 2, 10, 4, '#d94545'); rect(6, H0 + 1, 10, 1, '#f1f1ec'); px(6, H0 - 2, null); px(15, H0 - 2, null); rect(10, H0 - 4, 2, 2, '#f1f1ec'); }
    if (ht === 'cap') { rect(6, H0 - 2, 10, 3, '#2f6fdf'); px(6, H0 - 2, null); px(15, H0 - 2, null); rect(13, H0 + 1, 6, 1, '#1d4fb0'); px(10, H0 - 2, '#f1f1ec'); }
    if (ht === 'bucket') { rect(7, H0 - 3, 8, 3, '#c9b48a'); rect(5, H0, 12, 2, '#c9b48a'); rect(7, H0 - 1, 8, 1, '#8a7650'); }
    if (ht === 'headphones') { rect(6, H0 - 2, 10, 1, '#2b2f3a'); px(5, H0 - 1, '#2b2f3a'); px(16, H0 - 1, '#2b2f3a'); rect(4, H0 + 3, 2, 4, '#2b2f3a'); rect(16, H0 + 3, 2, 4, '#2b2f3a'); px(4, H0 + 4, '#ff4fd8'); px(17, H0 + 4, '#ff4fd8'); }
    if (ht === 'cowboy') { rect(8, H0 - 4, 6, 4, '#8a5a2b'); rect(4, H0, 14, 1, '#8a5a2b'); px(3, H0 - 1, '#8a5a2b'); px(18, H0 - 1, '#8a5a2b'); rect(8, H0 - 1, 6, 1, '#4a2e16'); px(10, H0 - 4, null); px(11, H0 - 4, '#6e4422'); }
    if (ht === 'tophat') { rect(8, H0 - 7, 6, 7, '#1b1e26'); rect(5, H0, 12, 1, '#1b1e26'); rect(8, H0 - 2, 6, 1, '#d94545'); }
    if (ht === 'crown') { rect(7, H0 - 2, 8, 2, '#ffcf3a'); px(7, H0 - 3, '#ffcf3a'); px(10, H0 - 4, '#ffcf3a'); px(11, H0 - 4, '#ffcf3a'); px(14, H0 - 3, '#ffcf3a'); px(10, H0 - 3, '#ffcf3a'); px(11, H0 - 3, '#ffcf3a'); px(11, H0 - 1, '#ff5d73'); px(8, H0 - 1, '#5ac8fa'); px(13, H0 - 1, '#5ac8fa'); }

    // outline: every empty cell that touches the sprite
    var out = g.map(function (row) { return row.slice(); });
    for (var y = 0; y < H; y++) for (var x = 0; x < W; x++) {
      if (g[y][x]) continue;
      if ((y > 0 && g[y - 1][x]) || (y < H - 1 && g[y + 1][x]) || (x > 0 && g[y][x - 1]) || (x < W - 1 && g[y][x + 1])) out[y][x] = OUTLINE;
    }
    return out;
  }

  /** One frame as plain SVG (used on the server side of tests, and anywhere a canvas is not available). */
  function svgFor(look, shirt, pose, face) {
    var g = draw(look, hexOf(shirt), pose || 0, face || 0), rects = '';
    for (var y = 0; y < H; y++) {
      var x = 0;
      while (x < W) {
        var col = g[y][x]; if (!col) { x++; continue; }
        var x2 = x; while (x2 + 1 < W && g[y][x2 + 1] === col) x2++;
        rects += '<rect x="' + x + '" y="' + y + '" width="' + (x2 - x + 1) + '" height="1" fill="' + col + '"/>';
        x = x2 + 1;
      }
    }
    return '<svg viewBox="0 0 ' + W + ' ' + H + '" shape-rendering="crispEdges" aria-hidden="true" focusable="false">' + rects + '</svg>';
  }

  var sheetCache = {};
  /** The whole sprite sheet (8 poses x 5 faces) as a PNG data URL. Browser only. */
  function drawn(look) { var o = {}; Object.keys(look || {}).forEach(function (k) { if (k !== 'dance') o[k] = look[k]; }); return o; }
  function sheet(look, shirt) {
    shirt = hexOf(shirt);
    var key = JSON.stringify([drawn(look), shirt]);   // the dance is CSS, so a new move does not redraw the sheet
    if (sheetCache[key]) return sheetCache[key];
    var cv = document.createElement('canvas'); cv.width = W * POSES; cv.height = H * FACES;
    var x2 = cv.getContext('2d');
    for (var f = 0; f < FACES; f++) for (var p = 0; p < POSES; p++) {
      var g = draw(look, shirt, p, f);
      for (var y = 0; y < H; y++) for (var x = 0; x < W; x++) if (g[y][x]) { x2.fillStyle = g[y][x]; x2.fillRect(p * W + x, f * H + y, 1, 1); }
    }
    var url = cv.toDataURL('image/png');
    var keys = Object.keys(sheetCache); if (keys.length > 80) delete sheetCache[keys[0]];
    sheetCache[key] = url;
    return url;
  }

  // ----- dancing -----
  /**
   * What kind of song this is to dance to, from its sound profile { energy, dance, electronic } (each 0..9, from the genres'
   * TRAITS on the server): 'chill' (slow, sway), 'rock' (loud guitars, headbang), 'club' (machines and a four-on-the-floor), or 'groove'.
   */
  function vibeOf(groove) {
    if (!groove || typeof groove.energy !== 'number') return 'groove';
    var e = groove.energy, d = +groove.dance || 0, x = +groove.electronic || 0;
    if (e <= 4) return 'chill';
    if (e >= 7 && x <= 3 && d <= 6) return 'rock';
    if ((x >= 5 && d >= 6) || d >= 8) return 'club';
    return 'groove';
  }
  var TEMPO = { chill: 1.4, groove: 1, rock: 0.85, club: 0.8 };
  /**
   * The move a guest does to this song: { move, vibe, tempo } (tempo scales the move's speed; under 1 is faster).
   * A chosen move is danced to every song. "Mix it up" picks, from the moves this guest has unlocked, one that suits the song,
   * fixed by the song and the guest, so neighbours do different things and each new song brings a new move.
   * song: { id, groove } or null.
   */
  function danceFor(look, p, guestId, song) {
    var vibe = vibeOf(song && song.groove), pr = prog(p), pick = look && look.dance, it = BY_ID.dance[pick];
    var open = ITEMS.dance.filter(function (d) { return d.id !== 'mix' && isUnlocked(d, pr); });
    var move;
    if (it && it.id !== 'mix' && isUnlocked(it, pr)) move = it.id;
    else {
      var fits = open.filter(function (d) { return d.vibes.indexOf(vibe) >= 0; });
      var from = fits.length ? fits : open;
      move = from[hash((song && song.id || '') + ':' + guestId) % from.length].id;
    }
    return { move: move, vibe: vibe, tempo: TEMPO[vibe] };
  }

  return {
    SLOTS: SLOTS, ITEMS: ITEMS, SKINS: SKINS, W: W, H: H, POSES: POSES, FACES: FACES, POSE: POSE, FACE: FACE,
    item: function (slot, id) { return BY_ID[slot] && BY_ID[slot][id] || null; },
    isUnlocked: function (slot, id, p) { var it = BY_ID[slot] && BY_ID[slot][id]; return !!it && isUnlocked(it, prog(p)); },
    howToEarn: howToEarn, unlocked: unlocked, newlyUnlocked: newlyUnlocked, nextByTime: nextByTime,
    defaultLook: defaultLook, clean: clean, draw: draw, svgFor: svgFor, sheet: sheet, danceFor: danceFor, vibeOf: vibeOf,
  };
});
