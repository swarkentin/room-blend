'use strict';
const assert = require('assert');
const S = require('../public/searchui.js');
const E = require('../lib/engine.js');
const ok = (m) => console.log('  ok  ' + m);

for (const s of ['Beyoncé & Jay-Z', '  Hello,   World! ', 'AC/DC', 'Sigur Rós', 'Motörhead']) assert.strictEqual(S.norm(s), E.normKey(s), s);
ok('text is folded the same way as on the server');

const prev = {
  top: { kind: 'artist', name: 'Radiohead' },
  artists: [{ name: 'Radiohead' }, { name: 'Radio Moscow' }],
  songs: [{ title: 'Creep', artist: 'Radiohead', album: 'Pablo Honey' }, { title: 'Radio Ga Ga', artist: 'Queen' }],
  albums: [{ title: 'OK Computer', artist: 'Radiohead' }],
};
const n = S.narrow(prev, 'radio', 'radiohe');
assert.deepStrictEqual(n.artists.map((a) => a.name), ['Radiohead']);
assert.deepStrictEqual(n.songs.map((s) => s.title), ['Creep']);
assert.deepStrictEqual(n.albums.map((a) => a.title), ['OK Computer']);
assert.strictEqual(n.top, prev.top); assert.strictEqual(n.narrowed, true);
ok('while a longer query loads, the earlier results are narrowed to what is typed');
assert.strictEqual(S.narrow(prev, 'radio', 'jazz'), null, 'a different query starts over');
assert.strictEqual(S.narrow(prev, 'radio', 'radio'), null, 'the same query is not narrowed');
assert.strictEqual(S.narrow(prev, 'radio', 'radiozzz'), null, 'nothing left means nothing to show yet');
assert.strictEqual(S.narrow(null, '', 'radio'), null);
assert.strictEqual(S.narrow(prev, 'radio', 'radio queen').top, null, 'a top result that no longer matches is dropped');
ok('narrowing only applies when the new query extends the old one and something still matches');

assert.strictEqual(S.duration(236), '3:56'); assert.strictEqual(S.duration(3725), '1:02:05'); assert.strictEqual(S.duration(0), ''); assert.strictEqual(S.duration('x'), '');
assert.strictEqual(S.songMeta({ artist: 'Radiohead', album: 'Pablo Honey', duration: 236 }), 'Radiohead · Pablo Honey · 3:56');
assert.strictEqual(S.songMeta({ artist: 'Radiohead' }), 'Radiohead');
assert.strictEqual(S.topMeta({ kind: 'artist', songs: 3 }), 'Artist · 3 songs in this room');
assert.strictEqual(S.topMeta({ kind: 'song', artist: 'Radiohead', duration: 236 }), 'Song · Radiohead · 3:56');
ok('lengths and the lines under titles read naturally');

assert.strictEqual(S.stateLabel({ state: 'playing', inRoom: true }), 'Playing now');
assert.strictEqual(S.stateLabel({ state: 'queued' }), 'Coming up');
assert.strictEqual(S.stateLabel({ state: 'requested' }), 'Requested');
assert.strictEqual(S.stateLabel({ inRoom: true }), 'In this room');
assert.strictEqual(S.stateLabel({}), '');
ok('a result says when the room already has it, is playing it, or has it coming up');

assert.strictEqual(S.step(-1, 3, 'ArrowDown'), 0); assert.strictEqual(S.step(2, 3, 'ArrowDown'), 2);
assert.strictEqual(S.step(0, 3, 'ArrowUp'), -1); assert.strictEqual(S.step(-1, 3, 'ArrowUp'), -1);
assert.strictEqual(S.step(1, 3, 'End'), 2); assert.strictEqual(S.step(1, 0, 'ArrowDown'), -1);
ok('arrow keys move through results and back to the search box');
