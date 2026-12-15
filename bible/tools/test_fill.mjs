#!/usr/bin/env node
// Checks which service the deacons' link follows, and the record the deacons start for a later service (src/fill.js), without a browser:  node tools/test_fill.mjs
import assert from 'node:assert/strict';

// fill.js runs in the browser; these stand-ins are only what loading it touches
globalThis.location = { hash: '', href: 'https://example.test/', origin: 'https://example.test', pathname: '/' };
globalThis.window = globalThis;
globalThis.document = { querySelector: () => null, addEventListener() {}, documentElement: { lang: 'en' }, createElement: () => ({}) };
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
Object.defineProperty(globalThis, 'navigator', { value: { language: 'en', onLine: true }, configurable: true });
globalThis.addEventListener = () => {};

const { state } = await import('../src/store.js');
const F = await import('../src/fill.js');

let n = 0;
const test = (name, fn) => { fn(); n++; console.log('ok  ', name); };
const svc = (id, date, congregation, extra) => ({ id, date, congregation, ...extra });

test('a service at another congregation is not one the link follows', () => {
  state.settings.congregation = 'Pretoria East';
  assert.equal(F.ofHome(svc('a', '2026-12-13', 'Pretoria East')), true);
  assert.equal(F.ofHome(svc('b', '2026-12-13', ' pretoria east ')), true);
  assert.equal(F.ofHome(svc('c', '2026-12-13', '')), true);
  assert.equal(F.ofHome(svc('d', '2026-12-13', 'Centurion')), false);
  state.settings.congregation = '';
  assert.equal(F.ofHome(svc('d', '2026-12-13', 'Centurion')), true);   // no congregation set under You: every service is his
});

test('the link keeps to his own congregation when he preaches elsewhere that day', () => {
  state.settings.congregation = 'Pretoria East';
  const list = [svc('home', '2026-12-06', 'Pretoria East'), svc('away', '2026-12-13', 'Centurion')];
  assert.equal(F.linkService(list, '2026-12-13').id, 'home');
  list.push(svc('home2', '2026-12-13', 'Pretoria East'));
  assert.equal(F.linkService(list, '2026-12-13').id, 'home2');
  assert.equal(F.linkService([svc('away', '2026-12-13', 'Centurion')], '2026-12-13'), null);
});

test('a record the deacons started counts as a service of his own congregation', () => {
  state.settings.congregation = 'Pretoria East';
  const e = F.entryFor({ sid: 'x1', head: { date: '2026-12-13', congregation: 'Pretoria East', occasion: 'Sunday divine service' }, record: { attendance: { adults: '42' } } });
  assert.equal(e.id, 'x1');
  assert.equal(e.date, '2026-12-13');
  assert.equal(e.recordOnly, true);
  assert.equal(e.status, 'held');
  assert.equal(e.record.attendance.adults, '42');
  assert.equal(F.linkService([svc('old', '2026-12-06', 'Pretoria East'), e], '2026-12-15').id, 'x1');
});

test('an entry with no congregation on it takes his usual one', () => {
  state.settings.congregation = 'Pretoria East';
  const e = F.entryFor({ sid: 'x2', head: { date: '2026-12-10' }, record: {} });
  assert.equal(e.congregation, 'Pretoria East');
  assert.equal(e.occasion, 'Sunday divine service');
});

test('the kind of a later service follows its weekday', () => {
  assert.equal(F.kindOf('2026-12-13'), 'Sunday divine service');   // a Sunday
  assert.equal(F.kindOf('2026-12-16'), 'Midweek divine service');  // a Wednesday
  assert.equal(F.kindOf('2026-12-15'), 'Other');                   // a Tuesday
});

test('the day after crosses months and years', () => {
  assert.equal(F.nextDay('2026-12-13'), '2026-12-14');
  assert.equal(F.nextDay('2026-11-30'), '2026-12-01');
  assert.equal(F.nextDay('2026-12-31'), '2027-01-01');
});

console.log(`\n${n} checks passed`);
