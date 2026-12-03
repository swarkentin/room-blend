'use strict';
// "Go to…" on the host page (public/goto.js): which sections a few typed letters find, and in what order.
const assert = require('assert');
const G = require('../public/goto.js');
const ok = (m) => console.log('  ok  ' + m);

const E = (label, tab, kind = 'section', crumb = '') => ({ label, tab, kind, crumb, keywords: G.keywordsFor(label) });
const entries = [
  E('Up next', 'queue', 'tab'), E('Jukebox requests', 'queue'),
  E('Music', 'music', 'tab'), E('House music', 'music'), E('Music source', 'music'),
  E('Guests', 'guests', 'tab'), E('In the room', 'guests'), E('Blocked songs & artists', 'guests'),
  E('Settings', 'settings', 'tab'), E('Share your room', 'settings'), E('Discord', 'settings', 'control', 'Share your room'),
  E('Tuning and request limits', 'settings'), E('Outstanding song requests per guest', 'settings', 'control', 'Tuning and request limits'),
  E('Duels', 'settings'), E('Allow duels in this room', 'settings', 'control', 'Duels'), E('Night in review', 'settings'),
];
const top = (q) => (G.rank(entries, q)[0] || {}).label;

assert.strictEqual(top('block'), 'Blocked songs & artists');
assert.strictEqual(top('Blocked'), 'Blocked songs & artists');
ok('the start of a section name finds it');
assert.strictEqual(top('ban'), 'Blocked songs & artists');
assert.strictEqual(top('exclude'), 'Blocked songs & artists');
assert.strictEqual(top('spotify'), 'Music source');
assert.strictEqual(top('recap'), 'Night in review');
assert.strictEqual(top('invite'), 'Share your room');
ok('other words people use find the right place');
assert.strictEqual(top('duel'), 'Duels');
assert.strictEqual(top('finisher'), 'Duels', 'the duel finishers lead to the duel settings');
assert.deepStrictEqual(G.rank(entries, 'duel').map((e) => e.label), ['Duels', 'Allow duels in this room']);
ok('a whole section ranks above a setting inside it');
assert.strictEqual(top('request limit'), 'Tuning and request limits');
assert.ok(G.rank(entries, 'request limit').some((e) => e.label === 'Outstanding song requests per guest'));
ok('every word typed must match, and settings are found by name');
assert.strictEqual(top('music'), 'Music');
ok('an exact name wins');
assert.strictEqual(G.rank(entries, 'zzzz').length, 0); assert.strictEqual(G.rank(entries, 'xq').length, 0);
ok('nonsense finds nothing');
const all = G.rank(entries, '  ');
assert.ok(all.length > 5 && all.every((e) => e.kind !== 'control')); assert.strictEqual(all[0].label, 'Up next');
ok('an empty box lists the tabs and sections in page order, without single settings');
assert.strictEqual(top('blöcked'), 'Blocked songs & artists'); assert.strictEqual(top('songs & art'), 'Blocked songs & artists');
ok('accents and punctuation are ignored');
assert.ok(G.rank(entries, 'e').length <= 8);
ok('at most eight results');
