// Backgrounds for the TV / cast view. A jukebox screen runs for hours, so it must not loop one look:
// every song gets its own scene (one of a dozen, never one of the last few shown), its own colours
// (from the album art when the browser can read it, otherwise from the genres, nudged per song so two
// rock songs in a row still differ), and a long song changes scene part-way through.
// Songs without artwork get a generated sleeve instead of an empty box.
// Works in the browser (window.CastScenes) and in Node (tests, for the pure parts).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.CastScenes = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ----- small helpers -----
  function hash(str) { var h = 2166136261; str = String(str); for (var i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
  function rng(seed) { var t = seed >>> 0; return function () { t = (t + 0x6D2B79F5) >>> 0; var r = Math.imul(t ^ (t >>> 15), 1 | t); r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r; return ((r ^ (r >>> 14)) >>> 0) / 4294967296; }; }
  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }

  function hexToHsl(hex) {
    var m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '')); if (!m) return [220, 50, 50];
    var n = parseInt(m[1], 16), r = (n >> 16 & 255) / 255, g = (n >> 8 & 255) / 255, b = (n & 255) / 255;
    var max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, h = 0, s = 0, d = max - min;
    if (d) {
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
      h *= 60;
    }
    return [h, s * 100, l * 100];
  }
  function hslToHex(h, s, l) {
    h = ((h % 360) + 360) % 360; s = clamp(s, 0, 100) / 100; l = clamp(l, 0, 100) / 100;
    var c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs((h / 60) % 2 - 1)), m = l - c / 2, rgb;
    if (h < 60) rgb = [c, x, 0]; else if (h < 120) rgb = [x, c, 0]; else if (h < 180) rgb = [0, c, x];
    else if (h < 240) rgb = [0, x, c]; else if (h < 300) rgb = [x, 0, c]; else rgb = [c, 0, x];
    return '#' + rgb.map(function (v) { var s2 = Math.round((v + m) * 255).toString(16); return s2.length < 2 ? '0' + s2 : s2; }).join('');
  }
  function rgba(hex, a) {
    var n = parseInt(String(hex).slice(1), 16);
    return 'rgba(' + (n >> 16 & 255) + ',' + (n >> 8 & 255) + ',' + (n & 255) + ',' + clamp(a, 0, 1).toFixed(3) + ')';
  }

  // ----- colour -----
  // A starting point per family of genres; every song then turns the wheel a little (see palette()).
  var FAMILIES = [
    [/metal|punk|hardcore|grunge/, ['#ff3d57', '#ff9f1c', '#7b2cbf']],
    [/rock|alternative|indie|garage|shoegaze/, ['#ff6b6b', '#ffd166', '#5e60ce']],
    [/electronic|dance|techno|house|edm|trance|drum|dubstep|synth/, ['#00e5d4', '#7b61ff', '#ff4fd8']],
    [/ambient|chill|lo-?fi|downtempo|new age/, ['#7ad7f0', '#9b8cff', '#c3f0ca']],
    [/hip.?hop|rap|trap|grime/, ['#ffd23f', '#ee4266', '#3bceac']],
    [/r&b|rnb|soul|funk|disco|motown/, ['#ff8fab', '#ffb703', '#8338ec']],
    [/jazz|swing|bossa|lounge/, ['#f4a261', '#2a9d8f', '#e9c46a']],
    [/blues/, ['#4895ef', '#f72585', '#4cc9f0']],
    [/country|folk|americana|bluegrass|roots/, ['#e9c46a', '#e76f51', '#8ab17d']],
    [/reggae|ska|dancehall|afro|latin|salsa|cumbia|reggaeton|world/, ['#06d6a0', '#ffd166', '#ef476f']],
    [/classical|orchestra|opera|soundtrack|score/, ['#caa8f5', '#f2d0a4', '#7fb7be']],
    [/pop|k-?pop|j-?pop/, ['#ff70a6', '#70d6ff', '#ffd670']],
    [/holiday|christmas/, ['#e63946', '#2a9d8f', '#f1faee']],
  ];
  var DEFAULT = ['#72dfd1', '#7776e8', '#ff9fb2'];

  /** Three accent colours and a deep background for a song: { a, b, c, bg }. Same song, same colours. */
  function palette(track) {
    var t = track || {}, genres = (t.genres || []).join(' ').toLowerCase(), base = DEFAULT;
    for (var i = 0; i < FAMILIES.length; i++) if (FAMILIES[i][0].test(genres)) { base = FAMILIES[i][1]; break; }
    var r = rng(hash('pal:' + (t.id || '') + ':' + (t.title || '') + ':' + (t.artist || '')));
    var turn = (r() - 0.5) * 50, order = r() < 0.5 ? [0, 1, 2] : r() < 0.5 ? [1, 2, 0] : [2, 0, 1];
    var out = order.map(function (k) { var h = hexToHsl(base[k]); return hslToHex(h[0] + turn, Math.max(55, h[1]), clamp(h[2], 52, 70)); });
    return fromAccents(out);
  }
  function fromAccents(cols) {
    var h = hexToHsl(cols[1]);
    return { a: cols[0], b: cols[1], c: cols[2], bg: hslToHex(h[0], Math.min(55, h[1] * 0.6), 7) };
  }
  /** The colours of an album cover (an <img> the browser may read), or null. Picks three vivid, different hues. */
  function fromImage(img) {
    try {
      if (typeof document === 'undefined' || !img || !img.naturalWidth) return null;
      var c = document.createElement('canvas'); c.width = c.height = 24;
      var x = c.getContext('2d'); x.drawImage(img, 0, 0, 24, 24);
      var d = x.getImageData(0, 0, 24, 24).data, picks = [];   // throws on a cover the server did not allow us to read
      var seen = [];
      for (var i = 0; i < d.length; i += 4) {
        var hex = '#' + [d[i], d[i + 1], d[i + 2]].map(function (v) { var s = v.toString(16); return s.length < 2 ? '0' + s : s; }).join('');
        var hsl = hexToHsl(hex); seen.push({ hsl: hsl, score: hsl[1] * (1 - Math.abs(hsl[2] - 55) / 55) });
      }
      seen.sort(function (p, q) { return q.score - p.score; });
      for (var k = 0; k < seen.length && picks.length < 3; k++) {
        var cand = seen[k].hsl;
        if (cand[1] < 25) break;
        if (picks.every(function (p) { var dh = Math.abs(p[0] - cand[0]); return Math.min(dh, 360 - dh) > 28; })) picks.push(cand);
      }
      if (picks.length < 2) return null;
      while (picks.length < 3) picks.push([picks[0][0] + 150, picks[0][1], picks[0][2]]);
      return fromAccents(picks.map(function (p) { return hslToHex(p[0], Math.max(60, p[1]), clamp(p[2], 52, 68)); }));
    } catch (e) { return null; }
  }

  // ----- scenes: each is { init(r, w, h) -> state, draw(g, s, t, e, w, h, P, alpha) } -----
  // t: seconds, e: energy 0..1 (from the audio when the source can measure it), P: palette, alpha: crossfade.
  var TAU = Math.PI * 2;
  var SCENES = {
    aurora: {
      init: function (r) { var s = []; for (var i = 0; i < 5; i++) s.push({ sp: 0.12 + r() * 0.25, ph: r() * TAU, y: 0.18 + i * 0.13 + r() * 0.05, k: 0.0025 + r() * 0.003 }); return s; },
      draw: function (g, s, t, e, w, h, P, alpha) {
        g.globalCompositeOperation = 'lighter';
        s.forEach(function (rb, i) {
          var col = [P.a, P.b, P.c][i % 3], th = h * (0.16 + 0.1 * e);
          g.beginPath();
          for (var x = 0; x <= w + 30; x += 30) {
            var y = h * rb.y + Math.sin(x * rb.k + t * rb.sp + rb.ph) * h * 0.09 * (1 + e * 0.6) + Math.sin(x * rb.k * 2.7 - t * rb.sp * 0.7) * h * 0.025;
            if (x === 0) g.moveTo(x, y); else g.lineTo(x, y);
          }
          for (var x2 = w + 30; x2 >= 0; x2 -= 30) g.lineTo(x2, h * rb.y + Math.sin(x2 * rb.k + t * rb.sp + rb.ph + 0.5) * h * 0.09 + th);
          g.closePath();
          var gr = g.createLinearGradient(0, h * rb.y - h * 0.1, 0, h * rb.y + th + h * 0.1);
          gr.addColorStop(0, rgba(col, 0)); gr.addColorStop(0.45, rgba(col, 0.2 * alpha)); gr.addColorStop(1, rgba(col, 0));
          g.fillStyle = gr; g.fill();
        });
      },
    },
    vinyl: {
      init: function (r) { return { x: 0.74 + r() * 0.12, y: 0.5 + (r() - 0.5) * 0.24, spin: 0.35 + r() * 0.2 }; },
      draw: function (g, s, t, e, w, h, P, alpha) {
        var cx = w * s.x, cy = h * s.y, R = h * 0.66, a = t * s.spin;
        g.globalAlpha = 0.55 * alpha; g.fillStyle = '#060709'; g.beginPath(); g.arc(cx, cy, R, 0, TAU); g.fill();
        g.globalAlpha = alpha; g.lineWidth = 1;
        for (var k = 0; k < 36; k++) { g.strokeStyle = 'rgba(255,255,255,' + (0.025 + (k % 5 === 0 ? 0.025 : 0)) + ')'; g.beginPath(); g.arc(cx, cy, R * (0.36 + k * 0.0175), 0, TAU); g.stroke(); }
        if (g.createConicGradient) {
          var cg = g.createConicGradient(a, cx, cy);
          cg.addColorStop(0, rgba(P.a, 0)); cg.addColorStop(0.08, rgba(P.a, 0.16 + e * 0.1)); cg.addColorStop(0.16, rgba(P.a, 0));
          cg.addColorStop(0.5, rgba(P.b, 0)); cg.addColorStop(0.58, rgba(P.b, 0.12 + e * 0.1)); cg.addColorStop(0.66, rgba(P.b, 0)); cg.addColorStop(1, rgba(P.a, 0));
          g.fillStyle = cg; g.beginPath(); g.arc(cx, cy, R, 0, TAU); g.arc(cx, cy, R * 0.34, 0, TAU, true); g.fill();
        }
        g.globalAlpha = 0.3 * alpha; g.fillStyle = P.a; g.beginPath(); g.arc(cx, cy, R * 0.3, 0, TAU); g.fill();
        g.fillStyle = P.c; g.beginPath(); g.arc(cx, cy, R * 0.3, a, a + Math.PI * 0.5); g.lineTo(cx, cy); g.fill();
        g.fillStyle = '#060709'; g.beginPath(); g.arc(cx, cy, R * 0.025, 0, TAU); g.fill();
      },
    },
    contours: {
      init: function (r) { return { x: 0.55 + r() * 0.3, y: 0.35 + r() * 0.3, f1: 2 + Math.floor(r() * 3), f2: 4 + Math.floor(r() * 3), sp: 0.08 + r() * 0.08 }; },
      draw: function (g, s, t, e, w, h, P, alpha) {
        var cx = w * s.x, cy = h * s.y; g.lineWidth = 1.6;
        for (var k = 0; k < 22; k++) {
          var base = h * 0.05 + k * h * 0.055;
          g.strokeStyle = rgba(k % 4 === 0 ? P.a : k % 2 ? P.b : P.c, (0.16 + (k % 4 === 0 ? 0.1 : 0)) * alpha);
          g.beginPath();
          for (var q = 0; q <= 96; q++) {
            var th = q / 96 * TAU, rr = base * (1 + 0.14 * Math.sin(s.f1 * th + t * s.sp + k * 0.33) + 0.07 * Math.sin(s.f2 * th - t * s.sp * 1.3 + k * 0.5) + e * 0.04 * Math.sin(9 * th + t * 2));
            var x = cx + Math.cos(th) * rr * 1.25, y = cy + Math.sin(th) * rr;
            if (q === 0) g.moveTo(x, y); else g.lineTo(x, y);
          }
          g.stroke();
        }
      },
    },
    bauhaus: {
      init: function (r) {
        var s = [], kinds = ['circle', 'half', 'quarter', 'ring', 'stripes', 'tri'];
        for (var i = 0; i < 10; i++) s.push({ k: kinds[Math.floor(r() * kinds.length)], x: r(), y: r(), z: 0.12 + r() * 0.3, rot: r() * TAU, vr: (r() - 0.5) * 0.08, c: Math.floor(r() * 3), ph: r() * TAU });
        return s;
      },
      draw: function (g, s, t, e, w, h, P, alpha) {
        s.forEach(function (o) {
          var x = w * o.x + Math.sin(t * 0.05 + o.ph) * w * 0.03, y = h * o.y + Math.cos(t * 0.04 + o.ph) * h * 0.04, z = h * o.z * (1 + e * 0.08 * Math.sin(t * 3 + o.ph));
          g.save(); g.translate(x, y); g.rotate(o.rot + t * o.vr);
          var col = [P.a, P.b, P.c][o.c]; g.fillStyle = rgba(col, 0.2 * alpha); g.strokeStyle = rgba(col, 0.32 * alpha); g.lineWidth = z * 0.08;
          g.beginPath();
          if (o.k === 'circle') { g.arc(0, 0, z, 0, TAU); g.fill(); }
          else if (o.k === 'half') { g.arc(0, 0, z, 0, Math.PI); g.fill(); }
          else if (o.k === 'quarter') { g.moveTo(0, 0); g.arc(0, 0, z * 1.3, 0, Math.PI / 2); g.fill(); }
          else if (o.k === 'ring') { g.arc(0, 0, z * 0.8, 0, TAU); g.stroke(); }
          else if (o.k === 'tri') { g.moveTo(0, -z); g.lineTo(z * 0.9, z * 0.6); g.lineTo(-z * 0.9, z * 0.6); g.closePath(); g.fill(); }
          else { for (var j = -3; j <= 3; j++) g.rect(-z, j * z * 0.26, z * 2, z * 0.1); g.fill(); }
          g.restore();
        });
      },
    },
    horizon: {
      init: function (r) { return { x: 0.55 + r() * 0.25, sp: 0.25 + r() * 0.2 }; },
      draw: function (g, s, t, e, w, h, P, alpha) {
        var hy = h * 0.6, cx = w * s.x, R = h * 0.27;
        var sg = g.createLinearGradient(0, hy - R, 0, hy);
        sg.addColorStop(0, rgba(P.c, 0.55 * alpha)); sg.addColorStop(1, rgba(P.a, 0.5 * alpha));
        g.save(); g.beginPath(); g.rect(0, 0, w, hy); g.clip();
        g.fillStyle = sg; g.beginPath(); g.arc(cx, hy, R * (1 + e * 0.04), 0, TAU); g.fill();
        g.globalCompositeOperation = 'destination-out';
        for (var k = 0; k < 7; k++) { var by = hy - R * 0.08 - k * R * 0.13, bh = R * (0.07 - k * 0.008); if (bh > 0) g.fillRect(cx - R - 2, by, R * 2 + 4, bh); }
        g.restore();
        g.globalCompositeOperation = 'source-over';
        var off = (t * s.sp) % 1; g.lineWidth = 1.3;
        for (var i = 0; i < 18; i++) {
          var p = (i + off) / 18, y = hy + (h - hy) * p * p;
          g.strokeStyle = rgba(P.b, (0.08 + 0.32 * p) * alpha); g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke();
        }
        for (var v = -16; v <= 16; v++) { g.strokeStyle = rgba(P.b, 0.22 * alpha); g.beginPath(); g.moveTo(cx + v * w * 0.012, hy); g.lineTo(cx + v * w * 0.16, h); g.stroke(); }
        var hg = g.createLinearGradient(0, hy - 2, 0, hy + h * 0.06); hg.addColorStop(0, rgba(P.a, 0.35 * alpha)); hg.addColorStop(1, rgba(P.a, 0));
        g.fillStyle = hg; g.fillRect(0, hy - 2, w, h * 0.06);
      },
    },
    lava: {
      init: function (r) { var s = []; for (var i = 0; i < 7; i++) s.push({ ax: 0.2 + r() * 0.35, ay: 0.15 + r() * 0.3, fx: 0.03 + r() * 0.05, fy: 0.025 + r() * 0.05, ph: r() * TAU, z: 0.22 + r() * 0.22, c: i % 3, cx: 0.35 + r() * 0.4, cy: 0.3 + r() * 0.4 }); return s; },
      draw: function (g, s, t, e, w, h, P, alpha) {
        g.globalCompositeOperation = 'lighter';
        s.forEach(function (b) {
          var x = w * (b.cx + Math.sin(t * b.fx + b.ph) * b.ax), y = h * (b.cy + Math.cos(t * b.fy + b.ph * 1.3) * b.ay), R = h * b.z * (1 + e * 0.15);
          var col = [P.a, P.b, P.c][b.c], gr = g.createRadialGradient(x, y, 0, x, y, R);
          gr.addColorStop(0, rgba(col, 0.32 * alpha)); gr.addColorStop(0.6, rgba(col, 0.1 * alpha)); gr.addColorStop(1, rgba(col, 0));
          g.fillStyle = gr; g.beginPath(); g.arc(x, y, R, 0, TAU); g.fill();
        });
      },
    },
    skyline: {
      init: function (r) { var s = { bars: [], seed: r() * 100 }; for (var i = 0; i < 56; i++) s.bars.push(0.1); return s; },
      draw: function (g, s, t, e, w, h, P, alpha, levels) {
        var n = s.bars.length, bw = w / n, top = h * 0.5;
        for (var i = 0; i < n; i++) {
          var want = levels && levels.length ? levels[Math.floor(i / n * levels.length)] : 0.18 + 0.5 * e * (0.5 + 0.5 * Math.sin(t * (1.3 + (i % 7) * 0.21) + i * 0.9 + s.seed));
          s.bars[i] += (clamp(want, 0.04, 1) - s.bars[i]) * 0.2;
          var bh = (h - top) * s.bars[i], x = i * bw + bw * 0.18;
          var gr = g.createLinearGradient(0, h - bh, 0, h); gr.addColorStop(0, rgba(i % 2 ? P.a : P.b, 0.32 * alpha)); gr.addColorStop(1, rgba(P.c, 0.04 * alpha));
          g.fillStyle = gr; g.fillRect(x, h - bh, bw * 0.64, bh);
          g.fillStyle = rgba(P.a, 0.5 * alpha); g.fillRect(x, h - bh - 6, bw * 0.64, 2);
        }
      },
    },
    warp: {
      init: function (r) { var s = { stars: [], x: 0.55 + r() * 0.2, y: 0.4 + r() * 0.15 }; for (var i = 0; i < 240; i++) s.stars.push({ x: (r() - 0.5) * 2, y: (r() - 0.5) * 2, z: r(), c: Math.floor(r() * 3) }); return s; },
      draw: function (g, s, t, e, w, h, P, alpha, levels, dt) {
        var cx = w * s.x, cy = h * s.y, sp = (0.05 + e * 0.18) * (dt || 0.033) * 3;
        g.lineCap = 'round';
        s.stars.forEach(function (st) {
          var z0 = st.z; st.z -= sp; if (st.z <= 0.02) { st.z = 1; return; }
          var x1 = cx + st.x / z0 * w * 0.25, y1 = cy + st.y / z0 * h * 0.25, x2 = cx + st.x / st.z * w * 0.25, y2 = cy + st.y / st.z * h * 0.25;
          g.strokeStyle = rgba([P.a, P.b, P.c][st.c], (1 - st.z) * 0.7 * alpha); g.lineWidth = (1 - st.z) * 3;
          g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke();
        });
      },
    },
    halftone: {
      init: function (r) { return { sp: 0.6 + r() * 0.6, a1: r() * TAU, gap: 30 + Math.floor(r() * 8) }; },
      draw: function (g, s, t, e, w, h, P, alpha) {
        var gap = s.gap, cx = w * (0.6 + 0.2 * Math.cos(t * 0.05 + s.a1)), cy = h * (0.5 + 0.25 * Math.sin(t * 0.07 + s.a1));
        for (var y = gap / 2; y < h; y += gap) {
          for (var x = gap / 2; x < w; x += gap) {
            var d = Math.sqrt((x - cx) * (x - cx) + (y - cy) * (y - cy)), v = 0.5 + 0.5 * Math.sin(d * 0.013 - t * s.sp);
            var rr = gap * 0.42 * v * v * (0.75 + e * 0.35); if (rr < 1) continue;
            g.fillStyle = rgba(x / w < 0.5 ? P.a : P.b, (0.12 + 0.14 * v) * alpha);
            g.beginPath(); g.arc(x, y, rr, 0, TAU); g.fill();
          }
        }
      },
    },
    ridges: {
      init: function (r) { var s = { lines: 28, seeds: [] }; for (var i = 0; i < 28; i++) s.seeds.push([r() * TAU, r() * TAU, r() * TAU]); return s; },
      draw: function (g, s, t, e, w, h, P, alpha) {
        var x0 = w * 0.3, x1 = w * 0.97, top = h * 0.16, step = h * 0.026, mid = (x0 + x1) / 2, span = (x1 - x0) / 2;
        g.lineWidth = 1.6;
        for (var i = 0; i < s.lines; i++) {
          var base = top + i * step, sd = s.seeds[i];
          var pts = [];
          for (var x = x0; x <= x1; x += 8) {
            var u = (x - mid) / span, env = Math.exp(-u * u * 5);
            var bump = env * (Math.sin(x * 0.02 + t * 0.9 + sd[0]) * 0.5 + Math.sin(x * 0.047 - t * 1.3 + sd[1]) * 0.35 + Math.sin(x * 0.09 + t * 2.1 + sd[2]) * 0.15 + 0.6) * h * 0.07 * (1 + e);
            pts.push(x, base - Math.max(0, bump));
          }
          g.beginPath(); g.moveTo(pts[0], pts[1]);
          for (var p = 2; p < pts.length; p += 2) g.lineTo(pts[p], pts[p + 1]);
          g.lineTo(x1, base + step * 4); g.lineTo(x0, base + step * 4); g.closePath();
          g.globalAlpha = 0.85 * alpha; g.fillStyle = P.bg; g.fill();   // hides the lines behind, like hills
          g.beginPath(); g.moveTo(pts[0], pts[1]);
          for (var q = 2; q < pts.length; q += 2) g.lineTo(pts[q], pts[q + 1]);
          var fadeL = g.createLinearGradient(x0, 0, x1, 0), col = i % 6 === 0 ? P.a : P.b;
          fadeL.addColorStop(0, rgba(col, 0)); fadeL.addColorStop(0.15, rgba(col, 0.5 * alpha)); fadeL.addColorStop(0.85, rgba(col, 0.5 * alpha)); fadeL.addColorStop(1, rgba(col, 0));
          g.globalAlpha = 1; g.strokeStyle = fadeL; g.stroke();
        }
      },
    },
    bokeh: {
      init: function (r) { var s = []; for (var i = 0; i < 46; i++) s.push({ x: r(), y: r(), z: 0.01 + r() * 0.06, v: 0.004 + r() * 0.012, c: Math.floor(r() * 3), ph: r() * TAU }); return s; },
      draw: function (g, s, t, e, w, h, P, alpha) {
        g.globalCompositeOperation = 'lighter';
        s.forEach(function (b) {
          var y = ((b.y - t * b.v) % 1 + 1) % 1, x = b.x + Math.sin(t * 0.2 + b.ph) * 0.02, R = h * b.z * (1 + e * 0.3);
          var gr = g.createRadialGradient(w * x, h * y, R * 0.6, w * x, h * y, R);
          var col = [P.a, P.b, P.c][b.c]; gr.addColorStop(0, rgba(col, 0.16 * alpha)); gr.addColorStop(1, rgba(col, 0));
          g.fillStyle = gr; g.beginPath(); g.arc(w * x, h * y, R, 0, TAU); g.fill();
        });
      },
    },
    rays: {
      init: function (r) { return { x: 0.6 + r() * 0.25, y: 0.35 + r() * 0.3, n: 14 + Math.floor(r() * 10), sp: (r() < 0.5 ? -1 : 1) * (0.03 + r() * 0.04) }; },
      draw: function (g, s, t, e, w, h, P, alpha) {
        var cx = w * s.x, cy = h * s.y, R = Math.max(w, h) * 1.2, a0 = t * s.sp;
        for (var i = 0; i < s.n; i++) {
          var a = a0 + i / s.n * TAU, wd = TAU / s.n * 0.42;
          g.fillStyle = rgba(i % 2 ? P.a : P.b, 0.07 * alpha);
          g.beginPath(); g.moveTo(cx, cy); g.arc(cx, cy, R, a, a + wd); g.closePath(); g.fill();
        }
        g.lineWidth = 2;
        for (var k = 0; k < 4; k++) {
          var p = ((t * 0.12 + k / 4) % 1), rr = h * (0.1 + p * 0.9) * (1 + e * 0.05);
          g.strokeStyle = rgba(P.c, (1 - p) * 0.3 * alpha); g.beginPath(); g.arc(cx, cy, rr, 0, TAU); g.stroke();
        }
      },
    },
  };
  var NAMES = Object.keys(SCENES);

  /**
   * The next scene to show: never one of the last `memory` shown, so a long night keeps changing.
   * Seeded by the song, so the same song in the same spot gets the same scene (handy for tests).
   */
  function pick(key, recent, memory) {
    memory = memory == null ? 5 : memory;
    var last = (recent || []).slice(-memory), pool = NAMES.filter(function (n) { return last.indexOf(n) < 0; });
    if (!pool.length) pool = NAMES.slice();
    return pool[Math.floor(rng(hash('scene:' + key + ':' + (recent || []).length))() * pool.length)];
  }

  // ----- the running background -----
  function create(canvas, opts) {
    opts = opts || {};
    var g = canvas.getContext('2d'), cur = null, prev = null, fade = 1, recent = [], P = palette(null), key = null, since = 0;
    var raf = 0, last = 0, t0 = 0, energy = 0.3, w = 0, h = 0, running = false;
    var HOLD = opts.holdSecs || 150;   // a long song changes scene after this long
    function reduced() { return !!(opts.reduced && opts.reduced()); }
    function size() {
      var r = canvas.getBoundingClientRect(), nw = Math.max(1, Math.round(r.width)), nh = Math.max(1, Math.round(r.height));
      if (nw !== w || nh !== h) { w = canvas.width = nw; h = canvas.height = nh; }
    }
    function make(name) { var r = rng(hash(name + ':' + key + ':' + recent.length)); return { name: name, s: SCENES[name].init(r, w, h), born: now() }; }
    function now() { return (typeof performance !== 'undefined' ? performance.now() : Date.now()) / 1000; }
    function next() {
      var name = pick(key, recent);
      recent.push(name); if (recent.length > 24) recent.shift();
      prev = cur; cur = make(name); fade = prev ? 0 : 1; since = now();
      canvas.setAttribute('data-scene', name);
      if (reduced()) { fade = 1; prev = null; frame(now()); }
    }
    /** A new song (key) and its colours. The scene changes with the song. */
    function setTrack(k, pal) {
      if (pal) P = pal;
      if (k === key && cur) { if (reduced()) frame(now()); return; }
      key = k; size(); next();
    }
    function setPalette(pal) { if (pal) P = pal; if (reduced()) frame(now()); }
    function draw1(sc, t, a, levels, dt) {
      g.save(); g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
      SCENES[sc.name].draw(g, sc.s, t - sc.born + 40, energy, w, h, P, a, levels, dt);
      g.restore();
    }
    function frame(ts) {
      size();
      var t = ts, dt = last ? Math.min(0.1, t - last) : 0.033; last = t;
      var levels = opts.levels ? opts.levels() : null, want;
      if (levels && levels.length) { var sum = 0; for (var i = 0; i < levels.length; i++) sum += levels[i]; want = clamp(sum / levels.length * 1.6, 0, 1); }
      else want = opts.playing && opts.playing() ? 0.35 + 0.15 * Math.sin(t * 2.2) : 0.12;
      energy += (want - energy) * 0.08;
      g.clearRect(0, 0, w, h);
      if (prev && fade < 1) { fade = Math.min(1, fade + dt / 2.6); draw1(prev, t, 1 - fade, levels, dt); }
      if (fade >= 1) prev = null;
      if (cur) draw1(cur, t, fade, levels, dt);
      if (!reduced() && cur && t - since > HOLD) next();
    }
    function loop(ms) {
      if (!running) return;
      if (reduced()) { running = false; frame(now()); return; }   // motion turned off while running: settle on a still frame
      raf = requestAnimationFrame(loop);
      var t = ms / 1000;
      if (t - (loop.at || 0) < 1 / 30) return;   // 30 frames a second is plenty for a background
      loop.at = t; frame(t);
    }
    function start() {
      if (running) return;
      if (reduced()) { size(); frame(now()); return; }   // one still frame per song
      running = true; last = 0; raf = requestAnimationFrame(loop);
    }
    function stop() { running = false; cancelAnimationFrame(raf); }
    if (typeof window !== 'undefined') window.addEventListener('resize', function () { if (!running && cur) { size(); frame(now()); } });
    return { setTrack: setTrack, setPalette: setPalette, start: start, stop: stop, scene: function () { return cur && cur.name; }, recent: function () { return recent.slice(); } };
  }

  // ----- a sleeve for songs without artwork -----
  var MOTIFS = ['rings', 'stripes', 'dots', 'split', 'sunburst', 'waves', 'letter', 'blocks'];
  /** Which motif a song's generated sleeve uses (by its title and artist). */
  function motifFor(track) { var t = track || {}; return MOTIFS[hash('motif:' + (t.title || '') + '|' + (t.artist || '')) % MOTIFS.length]; }
  function cover(canvas, track, P) {
    var g = canvas.getContext('2d'), S = canvas.width, t = track || {}, m = motifFor(t), r = rng(hash('cover:' + (t.title || '') + '|' + (t.artist || '')));
    P = P || palette(t);
    var bgG = g.createLinearGradient(0, 0, S, S); bgG.addColorStop(0, hslToHex(hexToHsl(P.b)[0], 45, 16)); bgG.addColorStop(1, P.bg);
    g.fillStyle = bgG; g.fillRect(0, 0, S, S);
    g.save();
    if (m === 'rings') { for (var k = 9; k > 0; k--) { g.fillStyle = k % 2 ? P.a : P.bg; g.globalAlpha = k % 2 ? 0.25 + k * 0.06 : 1; g.beginPath(); g.arc(S * (0.3 + r() * 0.1), S * 0.7, S * k * 0.09, 0, TAU); g.fill(); } }
    else if (m === 'stripes') { g.translate(S / 2, S / 2); g.rotate(-Math.PI / 4 + r() * 0.3); for (var j = -8; j <= 8; j++) { g.fillStyle = [P.a, P.b, P.c][(j + 9) % 3]; g.globalAlpha = 0.85; g.fillRect(-S, j * S * 0.09, S * 2, S * 0.045); } }
    else if (m === 'dots') { var n = 7; for (var y = 0; y < n; y++) for (var x = 0; x < n; x++) { var v = (Math.sin(x * 0.9 + y * 0.7 + r() * 0.4) + 1) / 2; g.fillStyle = v > 0.5 ? P.a : P.c; g.beginPath(); g.arc((x + 0.5) * S / n, (y + 0.5) * S / n, S / n * 0.42 * (0.3 + v * 0.7), 0, TAU); g.fill(); } }
    else if (m === 'split') { g.fillStyle = P.a; g.beginPath(); g.arc(S / 2, S / 2, S * 0.34, Math.PI / 2, Math.PI * 1.5); g.fill(); g.fillStyle = P.c; g.beginPath(); g.arc(S / 2, S / 2, S * 0.34, -Math.PI / 2, Math.PI / 2); g.fill(); g.fillStyle = P.bg; g.fillRect(S / 2 - S * 0.012, S * 0.1, S * 0.024, S * 0.8); }
    else if (m === 'sunburst') { for (var q = 0; q < 24; q++) { g.fillStyle = q % 2 ? P.a : P.b; g.globalAlpha = 0.7; g.beginPath(); g.moveTo(S / 2, S * 0.62); g.arc(S / 2, S * 0.62, S, q / 24 * TAU, (q + 0.5) / 24 * TAU); g.fill(); } g.globalAlpha = 1; g.fillStyle = P.c; g.beginPath(); g.arc(S / 2, S * 0.62, S * 0.16, 0, TAU); g.fill(); }
    else if (m === 'waves') { g.lineWidth = S * 0.035; g.lineCap = 'round'; for (var wv = 0; wv < 7; wv++) { g.strokeStyle = [P.a, P.b, P.c][wv % 3]; g.beginPath(); for (var xx = 0; xx <= S; xx += S / 40) { var yy = S * (0.2 + wv * 0.1) + Math.sin(xx / S * TAU * 1.5 + wv * 0.6) * S * 0.04; if (xx === 0) g.moveTo(xx, yy); else g.lineTo(xx, yy); } g.stroke(); } }
    else if (m === 'blocks') { for (var b = 0; b < 9; b++) { g.fillStyle = [P.a, P.b, P.c][Math.floor(r() * 3)]; g.globalAlpha = 0.55 + r() * 0.45; g.fillRect(Math.floor(r() * 4) * S / 4, Math.floor(r() * 4) * S / 4, S / 4 * (1 + Math.floor(r() * 2)), S / 4 * (1 + Math.floor(r() * 2))); } }
    else {
      var ch = String(t.title || '?').replace(/^(the|a|an)\s+/i, '').trim().charAt(0).toUpperCase() || '?';
      g.fillStyle = P.a; g.globalAlpha = 0.9; g.beginPath(); g.arc(S * 0.62, S * 0.42, S * 0.32, 0, TAU); g.fill();
      g.globalAlpha = 1; g.fillStyle = '#f6f4ee'; g.font = '700 ' + Math.round(S * 0.62) + 'px "Bricolage Grotesque", system-ui, sans-serif'; g.textBaseline = 'alphabetic';
      g.fillText(ch, S * 0.1, S * 0.9);
    }
    g.restore();
    var sh = g.createLinearGradient(0, 0, S, S); sh.addColorStop(0, 'rgba(255,255,255,.08)'); sh.addColorStop(0.5, 'rgba(255,255,255,0)'); sh.addColorStop(1, 'rgba(0,0,0,.25)');
    g.fillStyle = sh; g.fillRect(0, 0, S, S);
    canvas.setAttribute('data-motif', m);
  }

  /** One frame of a named scene, for galleries and tests. */
  function still(canvas, name, P, t, e) {
    var g = canvas.getContext('2d'), w = canvas.width, h = canvas.height, sc = SCENES[name];
    g.clearRect(0, 0, w, h); g.save(); sc.draw(g, sc.init(rng(hash(name)), w, h), t || 40, e == null ? 0.4 : e, w, h, P || palette(null), 1, null, 0.033); g.restore();
  }

  return { palette: palette, still: still, fromImage: fromImage, pick: pick, create: create, cover: cover, motifFor: motifFor, NAMES: NAMES, MOTIFS: MOTIFS, hexToHsl: hexToHsl, hslToHex: hslToHex };
});
