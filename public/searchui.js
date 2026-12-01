// Pure helpers for the search boxes (request forms, a guest's picks, the host's block list). No DOM here, so Node tests can
// load it; public/app.js draws the rows. Exposes window.RBSearch in the browser and module.exports in Node.
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.RBSearch = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // The same folding the server uses (lib/engine.js normKey): lower case, accents and punctuation gone, spaces collapsed.
  function norm(s) {
    return String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/&/g, ' and ')
      .replace(/[^a-z0-9]+/g, ' ').trim();
  }
  function words(q) { return norm(q).split(' ').filter(Boolean); }
  function hasAll(hay, ws) { for (var i = 0; i < ws.length; i++) if (hay.indexOf(ws[i]) < 0) return false; return true; }

  /**
   * While the answer for "radiohe" is on its way, keep showing what "radioh" found that still matches, so the list narrows as
   * you type instead of going blank. Returns null when nothing earlier is worth showing (a new search, not a longer one).
   */
  function narrow(previous, prevQuery, query) {
    if (!previous || !prevQuery) return null;
    var p = norm(prevQuery), q = norm(query);
    if (!p || q.indexOf(p) !== 0 || q === p) return null; // only when the new query extends the old one
    var ws = words(query);
    var keep = function (list, text) { return (Array.isArray(list) ? list : []).filter(function (x) { return hasAll(norm(text(x)), ws); }); };
    var songs = keep(previous.songs, function (s) { return s.title + ' ' + s.artist + ' ' + (s.album || ''); });
    var artists = keep(previous.artists, function (a) { return a.name; });
    var albums = keep(previous.albums, function (a) { return a.title + ' ' + a.artist; });
    var top = previous.top && (previous.top.kind === 'artist' ? artists : songs).some(function (x) {
      return previous.top.kind === 'artist' ? x.name === previous.top.name : x.title === previous.top.title && x.artist === previous.top.artist;
    }) ? previous.top : null;
    if (!songs.length && !artists.length && !albums.length) return null;
    return { top: top, songs: songs, artists: artists, albums: albums, narrowed: true };
  }

  function duration(sec) {
    sec = Math.round(Number(sec));
    if (!isFinite(sec) || sec <= 0) return '';
    var h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    return (h ? h + ':' + (m < 10 ? '0' : '') : '') + m + ':' + (s < 10 ? '0' : '') + s;
  }

  // What the room is doing with a song, in words for a small badge. Empty when there is nothing to say.
  function stateLabel(song) {
    if (!song) return '';
    if (song.state === 'playing') return 'Playing now';
    if (song.state === 'queued') return 'Coming up';
    if (song.state === 'requested') return 'Requested';
    if (song.inRoom) return 'In this room';
    return '';
  }

  // The line under a song's title: artist, album and length, whichever are known.
  function songMeta(song) {
    return [song.artist, song.album, duration(song.duration)].filter(Boolean).join(' · ');
  }

  // The line under the top result.
  function topMeta(top) {
    if (!top) return '';
    if (top.kind === 'artist') return 'Artist' + (top.songs ? ' · ' + top.songs + (top.songs === 1 ? ' song in this room' : ' songs in this room') : '');
    return ['Song', top.artist, top.album, duration(top.duration)].filter(Boolean).join(' · ');
  }

  // Move the highlight in a results list with the arrow keys: index -1 is the search box itself.
  function step(index, count, key) {
    if (!count) return -1;
    if (key === 'ArrowDown') return index + 1 >= count ? count - 1 : index + 1;
    if (key === 'ArrowUp') return index - 1 < -1 ? -1 : index - 1;
    if (key === 'Home') return 0;
    if (key === 'End') return count - 1;
    return index;
  }

  return { norm: norm, narrow: narrow, duration: duration, stateLabel: stateLabel, songMeta: songMeta, topMeta: topMeta, step: step, DEBOUNCE_MS: 250 };
});
