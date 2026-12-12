/*
 * The text size at the altar: the cue cards (read.js, on their own and in
 * Altar mode), the altar cards of the Liturgy (liturgy.js) and the sermon in
 * Altar mode have a size of their own, apart from the Bible reader's. Until
 * now they took the reader's size, so a reader set to Large or Pulpit made
 * the cards far too big, and the only way to make them smaller was to make
 * the Bible smaller too (Jerome, 2026-12-12: "the altar cue card text size
 * needs to be adjustable, it is currently way too big").
 *
 * The size is a percentage of the reader's Normal size (styles.css,
 * .alt-size): A− and A+ move it by 10 at a time, from 60% to 160%. It starts
 * at 90%, a little under Normal, so the cards come up smaller than before for
 * anyone whose reader is on Normal or above. Like the reader's size it is
 * kept on this device only (store.js DEVICE_ONLY): a phone at the altar and a
 * PC at the desk may well want different sizes.
 */
import { el } from './ui.js';
import { t } from './i18n.js';
import { state, saveSetting } from './store.js';

export const MIN = 60;
export const MAX = 160;
export const STEP = 10;
export const START = 90;

/** A stored size made safe: a whole step between MIN and MAX, or START when there is none. */
export function clampSize(v) {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return START;
  return Math.min(MAX, Math.max(MIN, Math.round(n / STEP) * STEP));
}

/** The size at the altar on this device, in percent. */
export function size() {
  return clampSize(state.settings.altarSize);
}

/** Gives `node` the altar size in place of the reader's (its size-* class goes); returns it. */
export function apply(node, v = size()) {
  node.className = node.className.replace(/\bsize-\w+\b/g, ' ').replace(/\s+/g, ' ').trim();
  node.classList.add('alt-size');
  node.style.setProperty('--alt-scale', String(v / 100));
  return node;
}

/** Sets a new size on every node with the altar size inside `root`. */
export function refresh(root, v = size()) {
  for (const n of root.querySelectorAll('.alt-size')) n.style.setProperty('--alt-scale', String(v / 100));
}

/**
 * The control: A− , the size in percent, A+. Each tap keeps the new size
 * (saveSetting) and calls onChange(v), so the screen follows at once. The
 * buttons stop at the smallest and the largest size.
 */
export function stepper(onChange) {
  let v = size();
  const out = el('output', { class: 'alt-pct', 'aria-live': 'polite' });
  const down = el('button', { class: 'btn small ghost alt-down', type: 'button', text: 'A−', 'aria-label': t('Smaller text'), title: t('Smaller text'), onclick: () => go(-STEP) });
  const up = el('button', { class: 'btn small ghost alt-up', type: 'button', text: 'A+', 'aria-label': t('Larger text'), title: t('Larger text'), onclick: () => go(STEP) });
  function draw() {
    out.textContent = v + '%';
    down.disabled = v <= MIN;
    up.disabled = v >= MAX;
  }
  async function go(by) {
    const next = clampSize(v + by);
    if (next === v) return;
    v = next;
    draw();
    onChange(v);
    await saveSetting('altarSize', v);
  }
  draw();
  return el('div', { class: 'alt-stepper', role: 'group', 'aria-label': t('Text size at the altar') }, [down, out, up]);
}
