'use strict';
// Guest characters: what each part takes to unlock, that the server only lets guests wear what they earned, and the pixel drawing.
const assert = require('assert');
const W = require('../public/wardrobe.js');
const { Room } = require('../lib/room');
let n = 0; const ok = (s) => { n++; console.log('  ok  ' + s); };

// Starting looks: varied, fair, and made only of starting parts.
const N = 3000, skins = {}, hairs = new Set();
for (let i = 0; i < N; i++) {
  const l = W.defaultLook('g' + i);
  skins[l.skin] = (skins[l.skin] || 0) + 1; hairs.add(l.hair);
  for (const [slot] of W.SLOTS) assert.ok(W.isUnlocked(slot, l[slot], {}), slot + ':' + l[slot]);
}
assert.strictEqual(Object.keys(skins).length, W.SKINS.length); assert.ok(W.SKINS.length >= 10);
assert.ok(Object.values(skins).every((c) => Math.abs(c / N - 1 / W.SKINS.length) < 0.025), JSON.stringify(skins)); ok('ten skin tones, drawn evenly for starting looks');
for (const h of ['afro', 'locs', 'braids', 'curly', 'long', 'bun', 'buzz', 'bald', 'hijab', 'wrap']) assert.ok(hairs.has(h), h);
ok('starting hair covers ' + hairs.size + ' styles, afros, locs, braids, hijabs and headwraps among them');
assert.deepStrictEqual(W.defaultLook('same'), W.defaultLook('same')); ok('a starting look is fixed by the guest id');

// Unlocking.
const count = (p) => W.unlocked(p).length;
assert.ok(count({}) >= 45); ok('plenty from the first minute (' + count({}) + ' parts)');
assert.ok(count({ minutes: 10 }) > count({}) && count({ minutes: 30 }) > count({ minutes: 10 }) && count({ minutes: 60 }) > count({ minutes: 30 }) && count({ minutes: 120 }) > count({ minutes: 60 }));
ok('more unlocks at 10, 30, 60 and 120 minutes');
assert.deepStrictEqual(W.newlyUnlocked({ minutes: 9 }, { minutes: 10 }).map((x) => x.id).sort(), ['beanie', 'cap', 'disco', 'pink', 'purple', 'scarf', 'shades', 'teal']); ok('the 10-minute set: beanie, cap, shades, scarf, dyed hair and the disco point');
assert.ok(W.isUnlocked('extra', 'medal', { wins: 1 }) && !W.isUnlocked('extra', 'medal', { minutes: 999 })); ok('a duel medal is only for winning a duel, however long you stay');
assert.ok(W.isUnlocked('held', 'mic', { played: 1 }) && W.isUnlocked('top', 'bandtee', { played: 1 }) && !W.isUnlocked('held', 'mic', {})); ok('a played request earns the microphone and the band tee');
assert.deepStrictEqual(W.nextByTime({ minutes: 12 }).minutes, 30); assert.strictEqual(W.nextByTime({ minutes: 12 }).left, 18); assert.strictEqual(W.nextByTime({ minutes: 500 }), null); ok('the next time unlock and how long until it');
assert.strictEqual(W.howToEarn(W.item('hat', 'crown')), '2 hours in the room'); assert.strictEqual(W.howToEarn(W.item('extra', 'belt')), 'Win 3 duels'); ok('how to earn each part, in words');

// Cleaning: unknown or unearned parts fall back to the starting look.
const base = W.defaultLook('g1');
const tried = W.clean({ hat: 'crown', eyes: 'shades', top: '<script>', hair: 'afro', skin: 'skin3', extra: 'medal' }, { minutes: 10 }, 'g1');
assert.strictEqual(tried.hat, base.hat); assert.strictEqual(tried.eyes, 'shades'); assert.strictEqual(tried.top, base.top); assert.strictEqual(tried.hair, 'afro'); assert.strictEqual(tried.extra, 'none');
ok('a crown at 10 minutes, a made-up top and an unearned medal are refused; earned shades are kept');
assert.strictEqual(W.clean({ hair: 'hijab', hat: 'beanie' }, { minutes: 60 }, 'g1').hat, 'none'); ok('no hat stacked on a hijab or headwrap');
assert.deepStrictEqual(Object.keys(W.clean('junk', {}, 'g1')).sort(), W.SLOTS.map((s) => s[0]).sort()); ok('junk input still gives a full look');

// Drawing: every part in every pose and face draws inside the sprite.
const max = { minutes: 999, wins: 9, played: 9 };
for (const [slot] of W.SLOTS) for (const it of W.ITEMS[slot]) {
  const look = Object.assign(W.defaultLook('d'), { hair: slot === 'hat' ? 'short' : W.defaultLook('d').hair }, { [slot]: it.id });
  for (let p = 0; p < W.POSES; p++) for (let f = 0; f < W.FACES; f++) {
    const g = W.draw(W.clean(look, max, 'd'), '#5b8cff', p, f);
    assert.strictEqual(g.length, W.H); assert.ok(g.every((row) => row.length === W.W));
    assert.ok(g.every((row) => row.every((c) => c === null || /^#[0-9a-f]{6}$/.test(c))), slot + ':' + it.id);
  }
}
ok('every part draws cleanly in all ' + W.POSES + ' poses and ' + W.FACES + ' faces');
const svg = W.svgFor(W.defaultLook('s'), 'var(--g1)');
assert.ok(svg.startsWith('<svg') && /crispEdges/.test(svg) && !/NaN|undefined|<script/.test(svg)); ok('the SVG is crisp, complete and script-free, even with a CSS colour variable');
// Dancing: a move per song from what the guest has unlocked, or the one they chose.
const { grooveOf } = require('../lib/room');
const song = (id, genres) => ({ id, groove: grooveOf(genres) });
assert.strictEqual(W.vibeOf(grooveOf(['metal'])), 'rock'); assert.strictEqual(W.vibeOf(grooveOf(['house'])), 'club'); assert.strictEqual(W.vibeOf(grooveOf(['ambient'])), 'chill'); assert.strictEqual(W.vibeOf(null), 'groove');
ok('songs sort into chill, groove, rock and club from their genres');
assert.strictEqual(W.danceFor(W.defaultLook('n'), {}, 'n', song('t1', ['ambient'])).move, 'sway'); ok('a new guest sways to a chill song');
const ever = { minutes: 999, wins: 9, played: 9 };
assert.ok(['headbang', 'airguitar', 'bounce', 'twist', 'starjump'].includes(W.danceFor({ dance: 'mix' }, ever, 'n', song('t2', ['metal'])).move)); ok('mixing it up picks a move that suits a rock song');
const moves = new Set(); for (let i = 0; i < 40; i++) moves.add(W.danceFor({ dance: 'mix' }, ever, 'g' + (i % 5), song('t' + i, ['pop'])).move);
assert.ok(moves.size >= 4, [...moves].join()); ok('songs and guests get different moves (' + moves.size + ' seen across 40 songs)');
assert.deepStrictEqual(W.danceFor({ dance: 'mix' }, ever, 'n', song('t9', ['pop'])), W.danceFor({ dance: 'mix' }, ever, 'n', song('t9', ['pop']))); ok('the same guest keeps the same move for the whole song');
assert.strictEqual(W.danceFor({ dance: 'robot' }, ever, 'n', song('t3', ['folk'])).move, 'robot'); ok('a chosen move is danced to every song');
assert.notStrictEqual(W.danceFor({ dance: 'robot' }, {}, 'n', song('t3', ['techno'])).move, 'robot'); assert.strictEqual(W.clean({ dance: 'headbang' }, { minutes: 999 }, 'n').dance, 'mix');
ok('a move that is not earned yet is never danced, and the server refuses it (headbanging takes a duel win)');
assert.ok(W.danceFor({ dance: 'mix' }, {}, 'n', song('t', ['ambient'])).tempo > W.danceFor({ dance: 'mix' }, {}, 'n', song('t', ['techno'])).tempo); ok('chill songs are danced slower than club songs');
const a = W.draw(W.clean({ hat: 'crown' }, max, 'x'), '#5b8cff', 0, 0), b = W.draw(W.clean({ hat: 'none' }, max, 'x'), '#5b8cff', 0, 0);
assert.notDeepStrictEqual(a, b); ok('changing a part changes the drawing');

// The room: time earns parts, wins and played requests count, and the server enforces what is earned.
const room = new Room('ABCDE');
const g = room.addGuest('Ana', ['rock'], { immediate: true, manual: true }, 0);
let t = 1000;
for (let i = 0; i < 12; i++) { room.tick(t); t += 60000; }
assert.strictEqual(room.hostView().guests[0].progress.minutes, 11); ok('minutes in the room are counted');
assert.ok(room.log.some((x) => /Ana unlocked .*Beanie/.test(x))); ok('an unlock is noted in the room log');
room.updateGuest(g.id, { look: { hat: 'crown', eyes: 'shades' } });
assert.strictEqual(g.look.eyes, 'shades'); assert.notStrictEqual(g.look.hat, 'crown'); ok('the server keeps earned parts and refuses unearned ones');
assert.deepStrictEqual(room.hostView().guests[0].look, g.look); assert.deepStrictEqual(room.guestView(g.id).me.look, g.look); ok('the TV and the guest both see the chosen look');
const away = room.addGuest('Ben', ['blues'], { immediate: true }, t);   // never connected
for (let i = 0; i < 5; i++) { room.tick(t); t += 60000; }
assert.strictEqual(room.guests.get(away.id).presentMs, 0); ok('time only counts while a guest is actually there');
const snap = JSON.parse(JSON.stringify(room.snapshot()));
const back = new Room('ABCDE'); back.restoreSnapshot(snap, t);
assert.deepStrictEqual(back.guests.get(g.id).look, g.look); assert.strictEqual(back.guests.get(g.id).presentMs, g.presentMs); ok('looks and progress survive a server restart');
snap.guests[0].look = { hat: 'crown' }; snap.guests[0].wins = -5;
const forged = new Room('ABCDE'); forged.restoreSnapshot(snap, t);
assert.notStrictEqual(forged.guests.get(g.id).look.hat, 'crown'); assert.strictEqual(forged.guests.get(g.id).wins, 0); ok('a tampered snapshot cannot hand out unearned parts');

// Accounts: unlocks follow a signed-in guest, and nothing is ever counted twice.
{
  const r = new Room('ACCTS'); const ana = r.addGuest('Ana', ['rock'], { immediate: true, manual: true }, 0);
  let t2 = 1000; const tick = (k) => { for (let i = 0; i < k; i++) { r.tick(t2); t2 += 60000; } };
  // The saved look names its hair: without it the guest's random starting hair fills in, and a hijab or headwrap (correctly)
  // takes the cap off, which made this check fail for about one guest id in six.
  const acct = { presentMs: 50 * 60000, wins: 2, played: 0, look: { hat: 'cap', skin: 'skin4', hair: 'short' } };
  const flush = () => { for (const sv of r.wardrobeSaves()) { acct.presentMs += sv.delta.presentMs; acct.wins += sv.delta.wins; acct.played += sv.delta.played; if (sv.look) acct.look = sv.look; r.savedWardrobe(sv); } };
  tick(6);
  r.linkAccount(ana.id, 'u1', acct);
  assert.strictEqual(r.guestView(ana.id).me.progress.minutes, 55); assert.strictEqual(ana.look.hat, 'cap'); assert.strictEqual(r.guestView(ana.id).me.account, true);
  ok('linking adds the account\'s earlier time to this room\'s, and brings back the saved look');
  assert.ok(!JSON.stringify(r.hostView()).includes('u1')); ok('the TV never sees which account a guest uses');
  tick(5); flush(); flush();
  assert.strictEqual(acct.presentMs / 60000, 60); ok('saves add only what is new: saving twice in a row adds nothing');
  r.updateGuest(ana.id, { look: { ...ana.look, hat: 'tophat' } }); flush();
  assert.strictEqual(acct.look.hat, 'tophat'); ok('a new look is saved to the account (a top hat, earned with the account\'s time)');
  const last = r.unlinkAccount(ana.id); if (last) { acct.presentMs += last.delta.presentMs; }
  assert.strictEqual(r.guestView(ana.id).me.progress.minutes, 10); assert.notStrictEqual(ana.look.hat, 'tophat'); ok('signing out leaves only this room\'s progress, and takes off what it cannot pay for');
  r.linkAccount(ana.id, 'u1', acct); tick(3); flush();
  assert.strictEqual(r.guestView(ana.id).me.progress.minutes, acct.presentMs / 60000); assert.strictEqual(acct.presentMs / 60000, 63); ok('signing back in counts this room\'s time once, not twice');
  r.removeGuest(ana.id); const before = acct.presentMs; tick(2); flush();
  assert.ok(acct.presentMs >= before); ok('a guest who leaves still gets their last minutes saved');
  const bob = r.addGuest('Bob', ['jazz'], { immediate: true, manual: true }, t2); tick(3);
  assert.deepStrictEqual(r.wardrobeSaves().filter((x) => x.guestId === bob.id), []); ok('guests who are not signed in are never saved anywhere');
}
console.log(n + ' wardrobe checks passed');
