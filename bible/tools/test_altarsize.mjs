#!/usr/bin/env node
// Checks the text size at the altar (src/altarsize.js) without a browser:  node tools/test_altarsize.mjs
// A few stand-ins for the page let the module load; the size is kept on the device, which Node has not, so
// only what the screen shows is checked here, not the saving.
import assert from 'node:assert/strict';

const noop = () => {};
class FakeNode {
  constructor(tag) { this.nodeType = 1; this.tagName = tag.toUpperCase(); this.children = []; this.attrs = {}; this.on = {}; this.className = ''; this.textContent = ''; this.disabled = false; this.vars = {}; }
  setAttribute(k, v) { if (k === 'class') this.className = v; else this.attrs[k] = v; }
  addEventListener(k, fn) { this.on[k] = fn; }
  append(...c) { this.children.push(...c); }
  get classList() { const n = this; return { add: c => { if (!n.className.split(' ').includes(c)) n.className = (n.className + ' ' + c).trim(); }, contains: c => n.className.split(' ').includes(c) }; }
  get style() { const n = this; return { setProperty: (k, v) => { n.vars[k] = v; } }; }
  querySelectorAll(sel) { const cls = sel.replace(/^\./, ''); const found = []; const walk = n => { for (const c of n.children || []) { if (c instanceof FakeNode) { if (c.classList.contains(cls)) found.push(c); walk(c); } } }; walk(this); return found; }
  click() { this.on.click && this.on.click(); }
}
globalThis.window = globalThis;
globalThis.addEventListener = noop;
globalThis.localStorage = { getItem: () => null, setItem: noop, removeItem: noop };
globalThis.document = { addEventListener: noop, documentElement: { lang: 'en', setAttribute: noop, dataset: {} }, createElement: tag => new FakeNode(tag), createTextNode: s => String(s), querySelector: () => null };
process.on('unhandledRejection', noop);   // saveSetting reaches for IndexedDB, which Node has not

const A = await import('../src/altarsize.js');
const { state } = await import('../src/store.js');

let n = 0;
const test = async (name, fn) => { await fn(); n++; console.log('ok  ', name); };

await test('a stored size is made safe: whole steps of 10, between 60% and 160%, 90% when there is none', () => {
  const cases = [[undefined, 90], [null, 90], ['', 90], ['x', 90], [0, 90], [-20, 90], [30, 60], [60, 60], [64, 60], [65, 70], [90, 90], [94, 90], [100, 100], [160, 160], [400, 160], ['120', 120]];
  for (const [v, want] of cases) assert.equal(A.clampSize(v), want, String(v));
});

await test('it starts at 90%, a little under the reader\'s Normal size', () => {
  delete state.settings.altarSize;
  assert.equal(A.size(), 90);
  state.settings.altarSize = 120;
  assert.equal(A.size(), 120);
});

await test('apply takes the reader\'s size class away and gives the altar size in its place', () => {
  state.settings.altarSize = 80;
  const node = new FakeNode('article');
  node.className = 'read-view cue-view size-xl';
  A.apply(node);
  assert.equal(node.className, 'read-view cue-view alt-size');
  assert.equal(node.vars['--alt-scale'], '0.8');
});

await test('A− and A+ change the size by 10, stop at the ends, and every card on the screen follows', async () => {
  state.settings.altarSize = 70;
  const root = new FakeNode('div');
  const card = A.apply(new FakeNode('div'));
  root.append(card);
  const seen = [];
  const box = A.stepper(v => { seen.push(v); A.refresh(root, v); });
  const [down, out, up] = box.children;
  assert.equal(out.textContent, '70%');
  down.click();
  assert.equal(out.textContent, '60%');
  assert.equal(down.disabled, true, 'A− stops at 60%');
  down.click();
  assert.deepEqual(seen, [60], 'no change below 60%');
  assert.equal(card.vars['--alt-scale'], '0.6');
  up.click(); up.click();
  assert.equal(out.textContent, '80%');
  assert.equal(down.disabled, false);
  assert.equal(card.vars['--alt-scale'], '0.8');
  assert.equal(state.settings.altarSize, 80, 'the new size is the setting');
});

console.log(`\n${n} tests passed`);
