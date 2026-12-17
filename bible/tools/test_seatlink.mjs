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

console.log(`\n${n} checks passed`);
