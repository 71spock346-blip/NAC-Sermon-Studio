#!/usr/bin/env node
// Checks how the seating link merges two people's changes to one plan, and its address (src/seatlink.js), without a browser:  node tools/test_seatlink.mjs
import assert from 'node:assert/strict';

// seatlink.js runs in the browser; these stand-ins are only what loading it touches
globalThis.location = { hash: '', href: 'https://example.test/', origin: 'https://example.test', pathname: '/' };
globalThis.window = globalThis;
globalThis.document = { querySelector: () => null, addEventListener() {}, dispatchEvent() {}, documentElement: { lang: 'en' }, createElement: () => ({}) };
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
Object.defineProperty(globalThis, 'navigator', { value: { language: 'en', onLine: true }, configurable: true });
globalThis.addEventListener = () => {};

const S = await import('../src/seatlink.js');

let n = 0;
const test = (name, fn) => { fn(); n++; console.log('ok  ', name); };
const plan = extra => ({ layoutId: 'gezina', date: '2026-12-20', service: 'Divine service', seats: { 1: 'Pr. Swart', 2: 'Ap' }, stations: { left: ['3', ''] }, cups: { left: 1, right: 1 }, communion: { serves: [], pairs: [] }, note: '', ...extra });

test('a plan goes to its fields and back unchanged', () => {
  const p = plan();
  assert.deepEqual(S.unflat(S.flat(p), 'gezina'), S.planOf(p));
});

test('the device\'s own marks do not travel', () => {
  const p = S.planOf({ ...plan(), savedId: 'plan:x', savedHash: 'h' });
  assert.equal(p.savedId, undefined);
  assert.equal(p.savedHash, undefined);
});

test('two people filling different seats keep both', () => {
  const base = S.flat(plan());
  const mine = S.flat(plan({ seats: { 1: 'Pr. Swart', 2: 'Ap', 5: 'Pr. Liddle' } }));
  const theirs = S.flat(plan({ seats: { 1: 'Pr. Swart', 2: 'Ap', 7: 'Dn Crerar' } }));
  const out = S.unflat(S.merge3(base, mine, theirs), 'gezina');
  assert.deepEqual(out.seats, { 1: 'Pr. Swart', 2: 'Ap', 5: 'Pr. Liddle', 7: 'Dn Crerar' });
});

test('a seat cleared on one side stays cleared', () => {
  const base = S.flat(plan());
  const theirs = S.flat(plan({ seats: { 2: 'Ap' } }));
  const out = S.unflat(S.merge3(base, base, theirs), 'gezina');
  assert.deepEqual(out.seats, { 2: 'Ap' });
  const out2 = S.unflat(S.merge3(base, theirs, base), 'gezina');
  assert.deepEqual(out2.seats, { 2: 'Ap' });
});

test('the same seat changed on both sides takes the server\'s', () => {
  const base = S.flat(plan());
  const mine = S.flat(plan({ seats: { 1: 'Pr. Coskey', 2: 'Ap' } }));
  const theirs = S.flat(plan({ seats: { 1: 'Pr. Findlay', 2: 'Ap' } }));
  assert.equal(S.unflat(S.merge3(base, mine, theirs), 'gezina').seats[1], 'Pr. Findlay');
});

test('stations, date and communion merge as their own fields', () => {
  const base = S.flat(plan());
  const mine = S.flat(plan({ date: '2026-12-25', stations: { left: ['3', '4'] } }));
  const theirs = S.flat(plan({ communion: { serves: [{ seat: '3', text: 'Choir' }], pairs: [] } }));
  const out = S.unflat(S.merge3(base, mine, theirs), 'gezina');
  assert.equal(out.date, '2026-12-25');
  assert.deepEqual(out.stations.left, ['3', '4']);
  assert.equal(out.communion.serves[0].text, 'Choir');
});

test('without a base, an empty field takes the other side\'s and a clash the server\'s', () => {
  const mine = S.flat(plan({ seats: { 1: 'Pr. Coskey' }, note: '' }));
  const theirs = S.flat(plan({ seats: { 1: 'Pr. Findlay', 4: 'De' }, note: 'Bring the cups' }));
  const out = S.unflat(S.merge3(null, mine, theirs), 'gezina');
  assert.deepEqual(out.seats, { 1: 'Pr. Findlay', 4: 'De' });
  assert.equal(out.note, 'Bring the cups');
});

test('the link opens only with a code of the right shape', () => {
  assert.equal(S.codeFromHash('#seat/ABCDEFGHJKLMNPQRSTUV'), 'ABCDEFGHJKLMNPQRSTUV');
  assert.equal(S.codeFromHash('#seat/abc'), '');
  assert.equal(S.codeFromHash('#fill/ABCDEFGHJKLMNPQRSTUV'), '');
});

test('the link reads as a page of the congregation', () => {
  assert.equal(S.linkFor('ABCDEFGHJKLMNPQRSTUV', 'Pretoria East'), 'https://example.test/seating-plan/Pretoria-East#ABCDEFGHJKLMNPQRSTUV');
  assert.equal(S.linkFor('ABCDEFGHJKLMNPQRSTUV', ''), 'https://example.test/seating-plan#ABCDEFGHJKLMNPQRSTUV');
});

test('a roster changed on the link comes in, and a plan change beside it is kept', () => {
  const roster = [{ rank: 'Pr.', name: 'Swart', color: '#A9D18E' }];
  const base = S.flatAll(plan(), roster);
  const mine = S.flatAll(plan({ date: '2026-12-25' }), roster);
  const theirs = S.flatAll(plan(), [...roster, { rank: 'Pr.', name: 'Nel', color: '#9DC3E6' }]);
  const out = S.merge3(base, mine, theirs);
  assert.deepEqual(S.rosterIn(out).map(p => p.name), ['Swart', 'Nel']);
  assert.equal(S.unflat(out, 'gezina').date, '2026-12-25');
});

test('a roster from the link is held to rank, name and colour', () => {
  const r = S.rosterIn({ roster: JSON.stringify([{ rank: 'Pr.<b>', name: 'Nel"', color: 'red;x', extra: 1 }]) });
  assert.deepEqual(r, [{ rank: 'Pr.b', name: 'Nel', color: '#FFFFFF' }]);
});

test('a plan started on the link is told apart, and only with a plan id', () => {
  assert.ok(S.GUEST_ROW.test('plan:mjb2k3x9a1b2c3'));
  assert.ok(!S.GUEST_ROW.test('roster'));
  assert.ok(!S.GUEST_ROW.test('plan:../x'));
  const d = S.cleanData({ rowId: 'plan:mjb2k3x9a1b2c3', made: 'guest', moved: '2026-12-17T12:00:00Z', plan: plan(), roster: [] });
  assert.equal(d.made, 'guest');
  assert.equal(S.cleanData({ made: 'admin' }).made, '');
});

test('the plan left behind when a new one is started travels whole, or not at all', () => {
  const d = S.cleanData({ rowId: 'plan:mjb2k3x9a1b2c3', made: 'guest', plan: plan(), roster: [], prev: { rowId: 'plan:old', made: 'admin', plan: plan({ seats: { 1: 'Pr. Coskey' } }) } });
  assert.equal(d.prev.rowId, 'plan:old');
  assert.equal(d.prev.made, '');
  assert.deepEqual(d.prev.plan.seats, { 1: 'Pr. Coskey' });
  assert.equal(S.cleanData({ prev: { rowId: '', plan: plan() } }).prev, null);
  assert.equal(S.cleanData({ prev: 'x' }).prev, null);
  assert.equal(S.cleanData({}).prev, null);
});

test('who opens the cups travels with the plan, also a name that is not on the roster', () => {
  const p = plan({ communion: { serves: [], pairs: [], openers: ['Pr. Swart', 'Br. Smith', '', 42] } });
  const back = S.unflat(S.flat(p), 'gezina');
  assert.deepEqual(back.communion.openers, ['Pr. Swart', 'Br. Smith', '42']);
  assert.deepEqual(S.planOf(plan()).communion.openers, []);
  assert.equal(S.planOf(plan({ communion: { openers: Array(30).fill('X') } })).communion.openers.length, 20);
});

test('a station taken away or added, and cups changed, travel with the link and merge', () => {
  const base = S.flat(plan({ stations: { left: ['3', '', '5'], right: ['7'] } }));
  const mine = S.flat(plan({ stations: { left: ['3', '5'], right: ['7', ''] }, cups: { left: 4, right: 0 } }));
  const theirs = S.flat(plan({ stations: { left: ['3', '', '5'], right: ['7'] }, seats: { 1: 'Pr. Findlay' } }));
  const out = S.unflat(S.merge3(base, mine, theirs), 'gezina');
  assert.deepEqual(out.stations.left, ['3', '5']);
  assert.deepEqual(out.stations.right, ['7', '']);
  assert.deepEqual(out.cups, { left: 4, right: 0 });
  assert.equal(out.seats[1], 'Pr. Findlay');
  assert.deepEqual(S.unflat(S.flat(plan({ stations: { left: [] } })), 'gezina').stations.left || [], []);
});

console.log(`\n${n} checks passed`);
