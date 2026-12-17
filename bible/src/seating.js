/*
 * Seating & Communion: who sits where and who serves communion.
 *
 * The plan of a congregation's building is drawn from a layout
 * (seating-layouts.js); seats and the hatched serving stations are tapped to
 * put a minister in them, and the sheet that comes out is the A4 page a
 * congregation is used to (seating-pdf.js). The layout editor is
 * seating-editor.js.
 *
 * What is kept: the congregations' layouts, the saved plans and the roster of
 * ministers are rows in the `seating` store, so they travel with the sync and
 * the backup - a layout drawn on a PC is on the phone and on the rector's
 * devices without anyone sending a file. The plan being worked on is not one
 * of those rows: it stays on its own device until it is saved, so two people
 * are never editing each other's half-finished plan.
 *
 * #seating opens the tab, #seating/<id> opens a saved plan.
 *
 * A saved plan can be shared with a link that anyone may open without signing
 * in (seatlink.js). On the minister's devices that plan is saved as it is
 * changed, so what he changes goes out to the link and what others change
 * comes in. The link itself opens this tab in a mode of its own (openShared):
 * that one plan, its roster, seats and communion, the sheet, and a button to
 * start a new, empty plan; no congregation to choose, no layout or saved
 * plans, and nothing kept on the device.
 */
import { el, clear, $, $$, toast, seg, sheet, confirmBox, download, copyText } from './ui.js';
import { state, saveSeating, deleteSeating, uid } from './store.js';
import { t, lang } from './i18n.js';
import { Layout } from './seating-layouts.js';
import { Editor } from './seating-editor.js';
import { PdfExport } from './seating-pdf.js';
import * as SeatLink from './seatlink.js';

const DRAFT_KEY = 'sb-seating-draft';
/* The titles on the roster a congregation is sent, as they are written there. A title kept from before that is not
   one of these stays as it is (titleSelect shows it too), so no name on an older roster or plan changes by itself. */
const TITLES = ['C.A.', 'D.A', 'A', 'Bi', 'D.R.', 'D.E.', 'Sh.', 'Ev.', 'Rec.', 'Pr.'];
const DEFAULT_ROSTER = [
  ['A', '', '#FFFFFF'], ['D.E.', '', '#FFD966'], ['Pr.', 'Coskey', '#FFD966'], ['Pr.', 'Swart', '#FFD966'],
  ['Pr.', 'Schlaphoff', '#A9D18E'], ['Pr.', 'Crerar', '#A9D18E'], ['Pr.', 'Liddle', '#A9D18E'],
  ['Pr.', 'Boniface', '#9DC3E6'], ['Pr.', 'Findlay', '#9DC3E6'], ['Pr.', 'Wentzel', '#9DC3E6'],
];
const ZOOMS = [100, 150, 200, 300];

/* The page is four steps, in this order, each with Back and Next: the names off the roster, the seats, the communion,
   and the sheet (save, PDF, print, the link). The layout of the building is not a step: it is reached from the last
   one, since it is drawn once for a congregation and not for each plan. The keys are the sections' old names. */
const steps = () => shared
  ? [['roster', t('Names')], ['seats', t('Seats')], ['communion', t('Communion')], ['plans', t('Print and share')]]
  : [['roster', t('Names')], ['seats', t('Seats')], ['communion', t('Communion')], ['plans', t('Save and share')]];

let view = { section: 'roster', selected: null, zoom: 0, title: 'Pr.' };
let draft = null;
let box = null;            // the tab's container, so a redraw can be asked for from anywhere
let shared = null;         // the page a seating link opens (openShared): {layout, roster, changed, newPlan, status}

/* ------------------------------------------------------------- the rows */

const rows = kind => state.seating.filter(r => r.kind === kind);
const storedLayouts = () => rows('layout').map(r => r.layout).filter(Boolean);

function allLayouts() {
  if (shared) return [shared.layout];
  const list = storedLayouts();
  for (const b of Layout.BUILTIN) if (!list.some(l => l.id === b.id)) list.push(b);
  return list.sort((a, b) => a.name.localeCompare(b.name));
}
function layoutById(id) {
  if (shared) return shared.layout;
  return storedLayouts().find(l => l.id === id) || Layout.BUILTIN.find(l => l.id === id) || null;
}
function layoutRow(id) { return rows('layout').find(r => r.layout && r.layout.id === id) || null; }

function roster() {
  if (shared) return shared.roster;
  const row = state.seating.find(r => r.id === 'roster');
  if (row && Array.isArray(row.roster)) return row.roster;
  return DEFAULT_ROSTER.map(r => ({ id: uid(), rank: r[0], name: r[1], color: r[2] }));
}
async function saveRoster(list) {
  if (shared) { shared.roster = list; shared.changed(); return; }   // the link's page: out to the server, nothing kept here
  await saveSeating({ id: 'roster', kind: 'roster', roster: list });
}
const personLabel = p => ((p.rank || '') + ' ' + (p.name || '')).trim();
function colorOf(name) {
  const p = roster().find(r => personLabel(r) === name);
  return p ? (p.color || '#FFFFFF') : null;
}

/* ------------------------------------------------------- the plan in hand */

function planContent(p) {
  return JSON.stringify({ l: p.layoutId, d: p.date, s: p.service, seats: p.seats, st: p.stations, c: p.cups, com: p.communion, n: p.note });
}
const isDirty = () => draft && planContent(draft) !== draft.savedHash;
function markSaved(p) { p.savedHash = planContent(p); }

function newPlan(layout) {
  const p = {
    layoutId: layout.id,
    date: new Date().toISOString().slice(0, 10),
    service: t('Divine Service'),
    seats: {},
    stations: Layout.blankStations(layout),
    cups: JSON.parse(JSON.stringify(layout.cups || { left: 0, right: 0 })),
    communion: { serves: [], pairs: [], openers: [] },
    note: '',
    savedId: null,
  };
  markSaved(p);
  return p;
}
function saveDraft() {
  if (shared) { shared.changed(); return; }   // the link's page: out to the server, nothing kept here
  const live = isLinkPlan();   // the plan on the seating link is saved as it is changed, so it goes out to the link
  if (live) markSaved(draft);
  try { localStorage.setItem(DRAFT_KEY, JSON.stringify(draft)); } catch (e) { /* a full or blocked store: the plan still works, it is just not kept */ }
  if (live) {
    const copy = JSON.parse(JSON.stringify(draft));
    delete copy.savedHash; delete copy.savedId;
    saveSeating({ id: draft.savedId, kind: 'plan', plan: copy });
  }
}
/** The open plan is the one on the seating link (the minister's side). */
const isLinkPlan = () => !shared && !!draft && !!draft.savedId && draft.savedId === SeatLink.linkRowId();
function loadDraft() {
  let d = null;
  try { d = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null'); } catch (e) { d = null; }
  if (d && d.savedId && d.savedId === SeatLink.linkRowId()) {   // the plan on the seating link opens again as it stands now
    const row = state.seating.find(r => r.id === d.savedId && r.kind === 'plan');
    if (row && row.plan && layoutById(row.plan.layoutId)) { const p = { ...JSON.parse(JSON.stringify(row.plan)), savedId: row.id }; markSaved(p); return p; }
  }
  if (d && d.savedHash != null && planContent(d) !== d.savedHash && layoutById(d.layoutId)) return d;   // work that was never saved
  const lay = (d && layoutById(d.layoutId)) || layoutById(localStorage.getItem('sb-seating-last') || '') || Layout.BUILTIN[0];
  return newPlan(lay);
}
const currentLayout = () => layoutById(draft.layoutId) || Layout.BUILTIN[0];

/** The layout to write into: a built-in one is copied on first edit, as its own row. */
async function editableLayout() {
  const lay = currentLayout();
  if (!lay.builtin) return lay;
  const copy = JSON.parse(JSON.stringify(lay));
  copy.builtin = false;
  await saveSeating({ id: 'layout:' + copy.id, kind: 'layout', layout: copy });
  return layoutById(copy.id);
}
const isForkedBuiltin = () => { const l = currentLayout(); return !l.builtin && Layout.BUILTIN.some(b => b.id === l.id); };

/* ------------------------------------------------------------- rendering */

function drawPlan() {
  const host = $('#plan', box);
  if (!host) return;
  host.innerHTML = Layout.render(currentLayout(), draft, {
    interactive: !Editor.active, selected: view.selected, idPrefix: 'sb',
    colorOf, edit: Editor.active, editSel: Editor.selected,
  });
  host.classList.toggle('editing', !!Editor.active);
  host.style.setProperty('--plan-zoom', ZOOMS[view.zoom] + '%');
}

/** What seating-editor.js is given: the few things it needs from the tab. */
const App = {
  current: () => draft,
  currentLayout,
  editableLayout: () => { const l = currentLayout(); if (!l.builtin) return l; editableLayout().then(() => redraw()); return l; },
  save: () => { const l = currentLayout(); if (!l.builtin) saveSeating({ id: 'layout:' + l.id, kind: 'layout', layout: l }); saveDraft(); },
  renderPlan: drawPlan,
  toast,
};

function redraw() { if (box) render(box, ['seating']); }

export function render(container, route) {
  box = container;
  clear(container);
  if (shared) { renderShared(container); return; }
  if (!draft) draft = loadDraft();
  if (route && route[1]) {
    const row = state.seating.find(r => r.id === 'plan:' + route[1] || r.id === route[1]);
    if (row && row.plan) { openPlan(row); history.replaceState(null, '', '#seating'); }
  }
  if (!layoutById(draft.layoutId)) draft.layoutId = allLayouts()[0].id;

  container.append(el('p', { class: 'eyebrow', text: t('Seating and communion') }));
  container.append(el('h2', { class: 'title', text: t('Who sits where, and who serves') }));

  /* --- the service --- */
  const layoutSel = el('select', { 'aria-label': t('Congregation'), onchange: e => switchLayout(e.target.value) },
    allLayouts().map(l => el('option', { value: l.id, text: l.name, selected: l.id === draft.layoutId ? '' : null })));
  const dateIn = el('input', { type: 'date', value: draft.date || '', oninput: e => { draft.date = e.target.value; saveDraft(); refreshSaveState(); } });
  const serviceIn = el('input', { type: 'text', value: draft.service || '', placeholder: t('e.g. Apostle service'), oninput: e => { draft.service = e.target.value; saveDraft(); refreshSaveState(); } });
  container.append(el('div', { class: 'fields three' }, [
    el('label', { class: 'f', text: t('Congregation') }, [layoutSel]),
    el('label', { class: 'f', text: t('Date') }, [dateIn]),
    el('label', { class: 'f', text: t('Service') }, [serviceIn]),
  ]));
  if (isLinkPlan()) container.append(el('div', { class: 'fill-box on' }, [
    el('p', { text: t('This plan is on your seating link: it is saved as you change it, and what others change on the link comes in here.') }),
    el('button', { class: 'btn small ghost', type: 'button', text: t('The seating link'), onclick: () => SeatLink.linkSheet({ openRowId: draft.savedId, title: planTitle, redraw }) }),
  ]));

  if (!['roster', 'seats', 'communion', 'plans', 'layout'].includes(view.section)) view.section = 'roster';
  stepPage(container);
  Editor.init(App);
}

/**
 * What both pages have below the service: the steps, a line on what to do in this one, the plan of the building
 * where the step needs it, the step itself, and Back and Next.
 */
function stepPage(container) {
  const list = steps();
  if (view.section === 'layout') {
    container.append(el('div', { class: 'row' }, [el('button', { class: 'btn ghost', type: 'button', text: '← ' + t('Back to Save and share'), onclick: () => goStep('plans') })]));
  } else {
    const bar = el('ol', { class: 'seat-steps', 'aria-label': t('Steps') });
    list.forEach(([v, label], i) => bar.append(el('li', {}, [el('button', {
      type: 'button', class: v === view.section ? 'on' : '', 'aria-current': v === view.section ? 'step' : null, onclick: () => goStep(v),
    }, [el('span', { class: 'n', text: String(i + 1) }), el('span', { text: label })])])));
    container.append(bar);
  }
  container.append(el('p', { class: 'step-intro', text: stepIntro() }));
  if (view.section !== 'roster') container.append(planCard());
  container.append(el('div', { id: 'seating-section' }));
  const i = list.findIndex(s => s[0] === view.section);
  if (i >= 0) {
    const foot = el('div', { class: 'row step-foot' });
    if (i > 0) foot.append(el('button', { class: 'btn ghost', type: 'button', text: '← ' + t('Back'), onclick: () => goStep(list[i - 1][0]) }));
    if (i < list.length - 1) foot.append(el('button', { class: 'btn', type: 'button', text: t('Next: {step}', { step: list[i + 1][1] }) + ' →', onclick: () => goStep(list[i + 1][0]) }));
    container.append(foot);
    if (!shared && view.section !== 'plans') container.append(saveStateLine());
  } else if (view.section === 'layout') {
    container.append(el('div', { class: 'row step-foot' }, [el('button', { class: 'btn ghost', type: 'button', text: '← ' + t('Back to Save and share'), onclick: () => goStep('plans') })]));
  }
  drawPlan();
  drawSection();
}

function stepIntro() {
  switch (view.section) {
    case 'roster': return t('Type in the names from the roster you were sent: choose the title, type the surname and tap Add.');
    case 'seats': return t('Tap a seat on the picture, or choose a name next to each seat number below.');
    case 'communion': return t('Below, add or take away serving stations and cups. Tap a striped box on the picture to choose who stands there. Then choose who opens the cups, who serves which part and who takes the cups.');
    case 'plans': return shared ? t('Your changes are already saved on the link. Make the PDF, share it or print it here.') : t('Save the plan, then make the PDF or print it. You can also send it to others with a link.');
    default: return t('This is where the church building is drawn. You only need it for a new congregation, or when the building changes.');
  }
}

function goStep(v) {
  if (v !== 'layout' && Editor.active) Editor.setActive(false);
  view.section = v; view.selected = null;
  if (shared) render(box); else redraw();
  const top = $('.seat-steps', box) || $('#seating-section', box);
  if (top && top.scrollIntoView) top.scrollIntoView({ block: 'start' });
}

/** The plan of the building, to tap seats and stations on. */
function planCard() {
  const lay = currentLayout();
  const card = el('div', { class: 'card seating-plan' });
  card.append(el('div', { class: 'row line plan-tools' }, [
    el('span', { class: 'row', style: 'margin:0;margin-left:auto' }, [
      el('button', { class: 'btn ghost small', type: 'button', 'aria-label': t('Zoom out'), text: '−', onclick: () => setZoom(view.zoom - 1) }),
      el('button', { class: 'btn ghost small', type: 'button', 'aria-label': t('Zoom in'), text: '+', onclick: () => setZoom(view.zoom + 1) }),
    ]),
  ]));
  const planWrap = el('div', { class: 'plan-wrap' }, [el('div', { id: 'plan', 'aria-label': t('Floor plan') })]);
  planWrap.addEventListener('click', onPlanClick);
  planWrap.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.closest('.hit')) { e.preventDefault(); onPlanClick(e); } });
  card.append(planWrap);
  const legend = el('div', { class: 'legend' });
  for (const s of lay.sections || []) legend.append(el('span', { style: '--sw:' + s.color, text: s.name }));
  legend.append(el('span', { class: 'hatch', text: t('Serving station') }));
  card.append(legend);
  return card;
}

function setZoom(i) {
  view.zoom = Math.max(0, Math.min(ZOOMS.length - 1, i));
  drawPlan();
}

/* Whether the plan in hand is saved, in words, with a way to save it from any step. */
function saveStateLine() {
  const p = el('p', { class: 'muted small seat-savestate', 'aria-live': 'polite' });
  fillSaveState(p);
  return p;
}
function fillSaveState(p) {
  clear(p);
  if (shared || !draft) return;
  if (isLinkPlan()) { p.append(t('Saved as you change it, and on your seating link.')); return; }
  if (isDirty() || !draft.savedId) {
    /* in the last step the big Save plan button stands right above this line, so no second one */
    p.append(t('Not saved yet.'));
    if (view.section !== 'plans') p.append(' ', el('button', { class: 'btn ghost small', type: 'button', text: t('Save plan'), onclick: () => savePlan(false) }));
  } else p.append(t('Saved.'));
}
function refreshSaveState() {
  if (box) for (const p of $$('.seat-savestate', box)) fillSaveState(p);
}

async function switchLayout(id) {
  const lay = layoutById(id);
  if (!lay) return;
  if (isDirty() && !(await confirmBox(t('This plan has changes that are not saved. Change congregation and lose them?'), t('Change')))) { redraw(); return; }
  draft = newPlan(lay);
  try { localStorage.setItem('sb-seating-last', id); } catch (e) { /* nothing worth failing for */ }
  view.selected = null; Editor.setActive(false); saveDraft(); redraw();
}

/* --------------------------------------------------------- the plan taps */

function seatOf(name) { return Object.keys(draft.seats).find(k => draft.seats[k] === name) || null; }

function assign(seatId, name) {
  name = (name || '').trim();
  if (!name) { delete draft.seats[seatId]; }
  else {
    const prev = seatOf(name);
    if (prev && prev !== seatId) { delete draft.seats[prev]; toast(t('{name} moved from seat {from} to seat {to}.', { name, from: prev, to: seatId })); }
    draft.seats[seatId] = name;
  }
  saveDraft(); drawPlan(); drawSection(); refreshSaveState();
}
function setStation(key, value) {
  const i = key.lastIndexOf('-'), g = key.slice(0, i), idx = parseInt(key.slice(i + 1), 10);
  draft.stations[g] = draft.stations[g] || [];
  draft.stations[g][idx] = value || '';
  saveDraft(); drawPlan(); drawSection(); refreshSaveState();
}

function onPlanClick(e) {
  if (Editor.active) return;
  const seat = e.target.closest('[data-seat]'), station = e.target.closest('[data-station]');
  if (seat) {
    const id = seat.getAttribute('data-seat');
    view.selected = { type: 'seat', id };
    drawPlan();
    seatSheet(id);
  } else if (station) {
    view.selected = { type: 'station', id: station.getAttribute('data-station') };
    drawPlan();
    stationSheet(view.selected.id);
  }
}

function seatSheet(id) {
  const s = sheet(t('Seat {id}', { id }), { onclose: () => { view.selected = null; drawPlan(); } });
  const name = draft.seats[id] || '';
  s.body.append(el('p', { class: 'muted', text: name ? t('In this seat now: {name}', { name }) : t('This seat is empty. Tap a name to put them here.') }));
  const chips = el('div', { class: 'row chips' });
  for (const person of roster()) {
    const label = personLabel(person);
    if (!label) continue;
    const where = seatOf(label);
    chips.append(el('button', {
      class: 'chip seat-chip' + (where === id ? ' on' : ''), type: 'button',
      style: 'background:' + (person.color || '#fff') + ';color:' + (Layout.dark(person.color) ? '#fff' : '#111'),
      text: label + (where && where !== id ? ' (' + t('seat {id}', { id: where }) + ')' : ''),
      onclick: () => { assign(id, label); s.close(); },
    }));
  }
  if (!chips.childNodes.length) s.body.append(el('p', { text: t('There are no names on the roster yet. Add them in step 1, or type a name here.') }));
  s.body.append(chips);
  const typed = el('input', { type: 'text', placeholder: t('Or type a name…'), 'aria-label': t('Name for this seat') });
  s.body.append(el('form', { class: 'row line', onsubmit: e => { e.preventDefault(); if (typed.value.trim()) { assign(id, typed.value); s.close(); } } },
    [typed, el('button', { class: 'btn', type: 'submit', text: t('Put in seat') })]));
  if (name) s.body.append(el('div', { class: 'row' }, [
    el('button', { class: 'btn ghost', type: 'button', text: t('Empty this seat'), onclick: () => { assign(id, ''); s.close(); } }),
  ]));
}

function stationSheet(key) {
  const i = key.lastIndexOf('-'), g = key.slice(0, i), idx = parseInt(key.slice(i + 1), 10);
  const group = (currentLayout().stationGroups || []).find(x => x.id === g);
  const s = sheet(t('Serving station'), { onclose: () => { view.selected = null; drawPlan(); } });
  const val = (draft.stations[g] || [])[idx] || '';
  s.body.append(el('p', { class: 'muted', text: (group ? group.label : g) + ' · ' + t('position {n}', { n: idx + 1 }) }));
  s.body.append(el('p', { text: t('Who stands here? Tap their seat number.') }));
  const chips = el('div', { class: 'row chips' });
  for (const sid of Layout.seatIds(currentLayout())) {
    const occ = draft.seats[sid];
    chips.append(el('button', {
      class: 'chip seat-chip num' + (val === sid ? ' on' : ''), type: 'button',
      style: occ ? 'background:' + colorOf(occ) + ';color:' + (Layout.dark(colorOf(occ)) ? '#fff' : '#111') : '',
      text: occ ? sid + ' · ' + occ : sid, title: occ || t('Seat {id}', { id: sid }),
      onclick: () => { setStation(key, sid); s.close(); },
    }));
  }
  s.body.append(chips);
  s.body.append(el('div', { class: 'row' }, [
    val ? el('button', { class: 'btn ghost', type: 'button', text: t('Clear station'), onclick: () => { setStation(key, ''); s.close(); } }) : '',
    el('button', { class: 'btn ghost danger', type: 'button', text: t('Take this station away'), onclick: async () => { if (await removeStation(g, idx)) s.close(); } }),
  ]));
}

/* ------------------------------------------------------------- sections */

function drawSection() {
  const panel = $('#seating-section', box);
  if (!panel) return;
  clear(panel);
  ({ seats: secSeats, communion: secCommunion, roster: secRoster, plans: shared ? secFinishShared : secPlans, layout: secLayout })[view.section](panel);
}

function seatSelect(seatId) {
  const value = draft.seats[seatId] || '';
  const labels = roster().map(personLabel).filter(Boolean);
  if (value && !labels.includes(value)) labels.unshift(value);
  const sel = el('select', { 'aria-label': t('Seat {id}', { id: seatId }) }, [
    el('option', { value: '', text: t('(empty)'), selected: value ? null : '' }),
    ...labels.map(l => { const at = seatOf(l); return el('option', { value: l, text: l + (at && at !== seatId ? ' (' + t('seat {id}', { id: at }) + ')' : ''), selected: l === value ? '' : null }); }),
  ]);
  if (value) sel.style.cssText = 'background-color:' + colorOf(value) + ';color:' + (Layout.dark(colorOf(value)) ? '#fff' : '#111');
  sel.addEventListener('change', () => assign(seatId, sel.value));
  return sel;
}

function secSeats(panel) {
  const card = el('div', { class: 'card' });
  const names = roster().map(personLabel).filter(Boolean);
  const placed = new Set(Object.values(draft.seats));
  const left = names.filter(n => !placed.has(n));
  if (!names.length) {
    card.append(el('p', { text: t('There are no names on the roster yet.') }),
      el('div', { class: 'row' }, [el('button', { class: 'btn ghost', type: 'button', text: '← ' + t('Add the names'), onclick: () => goStep('roster') })]));
  } else if (left.length) {
    card.append(el('p', { class: 'seat-left' }, [el('b', { text: t('Not in a seat yet ({n}):', { n: left.length }) }), ' ' + left.join(', ')]));
  } else {
    card.append(el('p', { class: 'seat-left done', text: t('Everyone on the roster has a seat.') }));
  }
  const ul = el('ul', { class: 'seat-list' });
  for (const id of Layout.seatIds(currentLayout())) {
    ul.append(el('li', {}, [el('label', {}, [el('span', { class: 'num', text: t('Seat {id}', { id }) }), seatSelect(id)])]));
  }
  card.append(ul);
  panel.append(card);
}

function numSelect(value, onchange, label) {
  const sel = el('select', { 'aria-label': label }, [
    el('option', { value: '', text: '—', selected: value ? null : '' }),
    ...Layout.seatIds(currentLayout()).map(id => el('option', { value: id, text: id + (draft.seats[id] ? ' · ' + draft.seats[id] : ''), selected: id === value ? '' : null })),
  ]);
  sel.addEventListener('change', () => { onchange(sel.value); saveDraft(); refreshSaveState(); drawSection(); });
  return sel;
}

/**
 * One line of the "how many" controls: the name, how many there are, and two
 * plain buttons, "Take one away" and "Add one", big enough for a thumb.
 */
function countRow(label, count, max, onLess, onMore, noun) {
  return el('div', { class: 'count-row', role: 'group', 'aria-label': label }, [
    el('div', { class: 'count-name' }, [el('b', { text: label }), el('span', { class: 'muted', text: ' · ' + noun(count) })]),
    el('div', { class: 'count-btns' }, [
      el('button', { class: 'btn ghost', type: 'button', text: '− ' + t('Take one away'), 'aria-label': t('Take one away') + ': ' + label, disabled: count <= 0 ? '' : null, onclick: onLess }),
      el('button', { class: 'btn ghost', type: 'button', text: '+ ' + t('Add one'), 'aria-label': t('Add one') + ': ' + label, disabled: count >= max ? '' : null, onclick: onMore }),
    ]),
  ]);
}

/** Who stands at a station, in words: "seat 12 (Pr. Smith)", or "seat 12". */
function standsThere(seat) {
  const name = draft.seats[seat];
  return name ? t('seat {id}', { id: seat }) + ' (' + name + ')' : t('seat {id}', { id: seat });
}

/**
 * Take a serving station away. With no index given it takes the last empty
 * one in the group, so no one loses their place; if every station has someone,
 * it asks first about the last one, and says who is free again.
 */
async function removeStation(groupId, idx) {
  const arr = draft.stations[groupId] = draft.stations[groupId] || [];
  if (!arr.length) return false;
  if (idx == null) { idx = arr.lastIndexOf(''); if (idx < 0) idx = arr.length - 1; }
  const group = (currentLayout().stationGroups || []).find(x => x.id === groupId);
  const label = group ? group.label : groupId;
  const who = arr[idx] || '';
  if (who && !(await confirmBox(t('{who} stands at this station ({group}). Take the station away? They stay in their seat.', { who: standsThere(who), group: label }), t('Take it away'), true))) return false;
  arr.splice(idx, 1);
  view.selected = null; saveDraft(); drawPlan(); drawSection(); refreshSaveState();
  toast(who ? t('Station taken away. {who} no longer stands at a station.', { who: standsThere(who) }) : t('Station taken away.'));
  return true;
}

function addStation(groupId) {
  const arr = draft.stations[groupId] = draft.stations[groupId] || [];
  if (arr.length >= Layout.MAX_STATIONS) return;
  arr.push('');
  view.selected = null; saveDraft(); drawPlan(); drawSection(); refreshSaveState();
}

/** Serving stations and cups: how many there are, out in the open at the top of step 3. */
function stationsAndCups() {
  const out = [el('h3', { class: 'step-head', text: t('Serving stations') })];
  const groups = currentLayout().stationGroups || [];
  if (!groups.length) {
    out.push(el('p', { class: 'muted small', text: shared ? t('This drawing of the building has no places for serving stations.') : t('This drawing of the building has no places for serving stations. You can add them under Change the drawing of the building, in step 4.') }));
  } else {
    out.push(el('p', { class: 'muted small', text: t('Add a station or take one away. Then tap a striped box on the picture to choose who stands there.') }));
    for (const g of groups) {
      const arr = draft.stations[g.id] = draft.stations[g.id] || [];
      out.push(countRow(g.label, arr.length, Layout.MAX_STATIONS, () => removeStation(g.id), () => addStation(g.id),
        n => n === 1 ? t('1 station') : t('{n} stations', { n })));
    }
    out.push(el('div', { class: 'row' }, [el('button', { class: 'btn ghost small', type: 'button', text: t('Put the stations back as they usually are'), onclick: async () => {
      const filled = Object.values(draft.stations).some(a => (a || []).some(Boolean));
      if (filled && !(await confirmBox(t('Put the stations back as they usually are? Who stands at each station is cleared.'), t('Put them back')))) return;
      draft.stations = Layout.defaultStations(currentLayout()); view.selected = null; saveDraft(); drawPlan(); drawSection(); refreshSaveState();
    } })]));
  }
  draft.cups = draft.cups || { left: 0, right: 0 };
  out.push(el('h3', { class: 'step-head', text: t('Cups on the altar') }));
  for (const side of ['left', 'right']) {
    const set = d => { draft.cups[side] = Layout.clamp((draft.cups[side] || 0) + d, 0, Layout.MAX_CUPS); saveDraft(); drawPlan(); drawSection(); refreshSaveState(); };
    out.push(countRow(side === 'left' ? t('Left of the altar') : t('Right of the altar'), draft.cups[side] || 0, Layout.MAX_CUPS, () => set(-1), () => set(1),
      n => n === 1 ? t('1 cup') : t('{n} cups', { n })));
  }
  return out;
}

/**
 * Who opens the cups: names picked from the roster with a tap, and anyone not
 * on it typed in. They are kept as the names stand (com.openers), so a name
 * typed here does not have to be on the roster.
 */
function openersBlock(com) {
  com.openers = Array.isArray(com.openers) ? com.openers : [];
  const changed = () => { saveDraft(); refreshSaveState(); drawSection(); };
  const names = roster().filter(p => (p.name || '').trim()).map(personLabel).filter(Boolean);
  const all = [...names, ...com.openers.filter(n => !names.includes(n))];
  const chips = el('div', { class: 'row chips' });
  for (const n of all) {
    const on = com.openers.includes(n);
    chips.append(el('button', {
      class: 'chip seat-chip' + (on ? ' on' : ''), type: 'button', text: (on ? '✓ ' : '') + n, 'aria-pressed': on ? 'true' : 'false',
      onclick: () => {
        const i = com.openers.indexOf(n);
        if (i >= 0) com.openers.splice(i, 1); else com.openers.push(n);
        changed();
      },
    }));
  }
  const other = el('input', { type: 'text', placeholder: t('Someone not on the roster'), 'aria-label': t('Someone not on the roster'), autocomplete: 'off', autocapitalize: 'words' });
  const form = el('form', { class: 'row line seat-add', onsubmit: e => {
    e.preventDefault();
    const n = other.value.trim().slice(0, 80);
    if (!n) { other.focus(); return; }
    if (!com.openers.includes(n)) com.openers.push(n);
    changed();
  } }, [other, el('button', { class: 'btn', type: 'submit', text: t('Add') })]);
  return [
    el('h3', { class: 'step-head', text: t('Who opens the cups') }),
    el('p', { class: 'muted small', text: all.length ? t('Tap the names of the ones who open the communion cups. Tap a name again to take it off.') : t('There are no names on the roster yet. Type a name below.') }),
    all.length ? chips : '',
    el('p', { class: 'seat-left' + (com.openers.length ? ' done' : ''), text: com.openers.length ? t('Opens the cups: {names}', { names: com.openers.join(', ') }) : t('No one chosen yet.') }),
    form,
  ];
}

function secCommunion(panel) {
  const com = draft.communion;
  const serves = el('tbody');
  com.serves.forEach((s, i) => serves.append(el('tr', {}, [
    el('td', {}, [numSelect(s.seat, v => { s.seat = v; }, t('Serving seat'))]),
    el('td', {}, [el('input', { type: 'text', value: s.text || '', placeholder: t('e.g. Choir side'), 'aria-label': t('What this seat serves'), onchange: e => { s.text = e.target.value; saveDraft(); refreshSaveState(); } })]),
    el('td', {}, [el('button', { class: 'icon', type: 'button', title: t('Remove row'), 'aria-label': t('Remove row'), text: '×', onclick: () => { com.serves.splice(i, 1); saveDraft(); drawSection(); refreshSaveState(); } })]),
  ])));
  const pairs = el('tbody');
  com.pairs.forEach((p, i) => pairs.append(el('tr', {}, [
    el('td', {}, [numSelect(p[0], v => { p[0] = v; }, t('Takes the cup'))]),
    el('td', {}, [numSelect(p[1], v => { p[1] = v; }, t('Takes the inner cup'))]),
    el('td', {}, [el('button', { class: 'icon', type: 'button', title: t('Remove row'), 'aria-label': t('Remove row'), text: '×', onclick: () => { com.pairs.splice(i, 1); saveDraft(); drawSection(); refreshSaveState(); } })]),
  ])));
  const card = el('div', { class: 'card' }, [
    ...stationsAndCups(),
    ...openersBlock(com),
    el('h3', { class: 'step-head', text: t('Who serves which part') }),
    el('p', { class: 'muted small', text: t('Choose the seat number of the minister, then type the part they serve.') }),
    com.serves.length ? el('table', { class: 'grid seating-grid' }, [el('thead', {}, [el('tr', {}, [el('th', { text: t('Seat') }), el('th', { text: t('Serves') }), el('th', {})])]), serves]) : '',
    el('div', { class: 'row' }, [el('button', { class: 'btn ghost', type: 'button', text: '+ ' + t('Add a serving row'), onclick: () => { com.serves.push({ seat: '', text: '' }); saveDraft(); drawSection(); } })]),
    el('h3', { class: 'step-head', text: t('Who takes the cups') }),
    el('p', { class: 'muted small', text: t('Each row is a pair: the seat number of the one who takes the cup, and of the one who takes the inner cup.') }),
    com.pairs.length ? el('table', { class: 'grid seating-grid' }, [el('thead', {}, [el('tr', {}, [el('th', { text: t('Takes the cup') }), el('th', { text: t('Takes the inner cup') }), el('th', {})])]), pairs]) : '',
    el('div', { class: 'row' }, [el('button', { class: 'btn ghost', type: 'button', text: '+ ' + t('Add a cup pair'), onclick: () => { com.pairs.push(['', '']); saveDraft(); drawSection(); } })]),
  ]);
  panel.append(card);
}

/** The title of a minister, from the roster's list; a title from before that is not on it is kept and shown too. */
function titleSelect(value, label) {
  const opts = [...TITLES];
  if (value && !opts.includes(value)) opts.unshift(value);
  return el('select', { class: 'rank', 'aria-label': label }, [
    el('option', { value: '', text: t('Title'), selected: value ? null : '' }),
    ...opts.map(o => el('option', { value: o, text: o, selected: o === value ? '' : null })),
  ]);
}

/** Which part of the church a minister serves: it gives him that part's colour on the plan and the sheet. */
function servesSelect(person, onPick) {
  const cur = (person.color || '#FFFFFF').toUpperCase();
  const opts = [{ color: '#FFFFFF', name: t('No colour') }, ...(currentLayout().sections || [])].map(s => ({ color: s.color, name: s.name }));
  if (!opts.some(o => o.color.toUpperCase() === cur)) opts.push({ color: person.color, name: t('Own colour') });
  const sel = el('select', { class: 'serves', 'aria-label': t('Serves in') },
    opts.map((o, i) => el('option', { value: String(i), text: o.name, selected: o.color.toUpperCase() === cur ? '' : null })));
  const paint = c => { sel.style.cssText = 'background-color:' + c + ';color:' + (Layout.dark(c) ? '#fff' : '#111'); };
  paint(person.color || '#FFFFFF');
  sel.addEventListener('change', () => { const o = opts[+sel.value]; paint(o.color); onPick(o.color); });
  return sel;
}

function secRoster(panel) {
  const list = roster();
  const card = el('div', { class: 'card' });

  /* --- add a name: the title stays as it was, so a list of priests is typed one surname after another --- */
  const newRank = titleSelect(view.title, t('Title'));
  const newName = el('input', { type: 'text', id: 'seat-new-name', placeholder: t('Surname'), 'aria-label': t('Surname'), autocomplete: 'off', autocapitalize: 'words' });
  card.append(el('h3', { class: 'step-head', text: t('Add a name') }));
  card.append(el('form', { class: 'row line seat-add', onsubmit: async e => {
    e.preventDefault();
    if (!newRank.value.trim() && !newName.value.trim()) { newName.focus(); return; }
    view.title = newRank.value;
    list.push({ id: uid(), rank: newRank.value.trim(), name: newName.value.trim(), color: '#FFFFFF' });
    await saveRoster(list); drawSection();
    toast(t('{name} is on the roster.', { name: personLabel(list[list.length - 1]) || newName.value.trim() }));
    const again = $('#seat-new-name', box); if (again) again.focus();
  } }, [newRank, newName, el('button', { class: 'btn', type: 'submit', text: t('Add') })]));

  /* --- the names on it --- */
  card.append(el('h3', { class: 'step-head', text: t('On the roster ({n})', { n: list.length }) }));
  if (!list.length) card.append(el('p', { class: 'muted', text: t('No names yet.') }));
  const ul = el('ul', { class: 'seating-roster' });
  list.forEach((person, i) => {
    const rank = titleSelect(person.rank || '', t('Title'));
    const name = el('input', { type: 'text', value: person.name || '', placeholder: t('Surname'), 'aria-label': t('Surname') });
    const update = async () => {
      const was = personLabel(person);
      person.rank = rank.value.trim(); person.name = name.value.trim();
      const now = personLabel(person), seat = was && seatOf(was);
      if (seat && now !== was) { draft.seats[seat] = now; saveDraft(); }
      const op = draft.communion && draft.communion.openers;   // a name that opens the cups follows the change too
      if (was && now !== was && op && op.includes(was)) { op[op.indexOf(was)] = now; saveDraft(); }
      await saveRoster(list); drawPlan();
    };
    rank.addEventListener('change', update); name.addEventListener('change', update);
    const serves = servesSelect(person, async c => { person.color = c; await saveRoster(list); drawPlan(); });
    ul.append(el('li', {}, [rank, name, serves,
      el('button', { class: 'icon', type: 'button', title: t('Take off the roster'), 'aria-label': t('Take off the roster'), text: '×', onclick: async () => {
        if (!(await confirmBox(t('Take {name} off the roster?', { name: personLabel(person) || t('this name') }), t('Take off')))) return;
        list.splice(i, 1); await saveRoster(list); drawPlan(); drawSection();
      } })]));
  });
  card.append(ul);
  if (list.length) card.append(el('p', { class: 'muted small', text: t('The colour shows which part of the church each minister serves. It follows them to their seat and onto the sheet.') }));
  panel.append(card);
}

/* ----------------------------------------------------------- saved plans */

const planTitle = row => [row.plan.date, row.plan.service, (layoutById(row.plan.layoutId) || {}).name].filter(Boolean).join(' · ');

function openPlan(row) {
  draft = JSON.parse(JSON.stringify(row.plan));
  draft.savedId = row.id;
  markSaved(draft);
  view.selected = null; Editor.setActive(false); saveDraft();
}

async function savePlan(asNew) {
  const copy = JSON.parse(JSON.stringify(draft));
  delete copy.savedHash; delete copy.savedId;
  const existing = !asNew && draft.savedId ? state.seating.find(r => r.id === draft.savedId) : null;
  const id = existing ? existing.id : 'plan:' + uid();
  await saveSeating({ id, kind: 'plan', plan: copy });
  draft.savedId = id; markSaved(draft); saveDraft(); refreshSaveState(); drawSection();
  toast(t('Plan saved.'));
}

/** Save, PDF, share and print, in the order they are usually done. */
function sheetButtons() {
  const row = [el('button', { class: 'btn ghost', type: 'button', text: t('Save PDF'), onclick: () => makePdf(false) })];
  if (PdfExport.canShareFiles()) row.push(el('button', { class: 'btn ghost', type: 'button', text: t('Share PDF'), onclick: () => makePdf(true) }));
  row.push(el('button', { class: 'btn ghost', type: 'button', text: t('Print'), onclick: printSheet }));
  return el('div', { class: 'row' }, row);
}

function secPlans(panel) {
  const card = el('div', { class: 'card' });
  card.append(el('h3', { class: 'step-head', text: t('Save this plan') }));
  if (!isLinkPlan()) card.append(el('div', { class: 'row' }, [el('button', { class: 'btn big-btn', type: 'button', text: t('Save plan'), onclick: () => savePlan(false) })]));
  card.append(saveStateLine());
  card.append(el('h3', { class: 'step-head', text: t('The sheet') }));
  card.append(sheetButtons());

  card.append(el('h3', { class: 'step-head', text: t('Share with a link') }));
  if (SeatLink.linkOn()) {
    const on = rows('plan').find(r => r.id === SeatLink.linkRowId());
    card.append(el('p', { class: 'muted small', text: on ? t('Your seating link shows "{name}".', { name: planTitle(on) }) : t('Your seating link is on.') }));
    card.append(el('div', { class: 'row' }, [el('button', { class: 'btn ghost', type: 'button', text: t('The seating link'), onclick: () => SeatLink.linkSheet({ openRowId: draft.savedId, title: planTitle, redraw }) })]));
  } else {
    card.append(el('p', { class: 'muted small', text: t('Anyone you send the link to can open this plan and fill it in on their own phone, with no sign-in.') }));
    card.append(el('div', { class: 'row' }, [el('button', { class: 'btn ghost', type: 'button', text: t('Share this plan with a link'), onclick: () => SeatLink.makeSheet({
      ensureSaved: async () => { if (!draft.savedId || isDirty()) await savePlan(false); return draft.savedId; },
      title: planTitle, redraw,
    }) })]));
  }

  const saved = rows('plan').filter(r => r.plan).sort((a, b) => (b.plan.date || '').localeCompare(a.plan.date || ''));
  card.append(el('h3', { class: 'step-head', text: t('Saved plans') }));
  card.append(el('p', { class: 'muted small', text: t('Tap a plan to open it. Saved plans are on every device you sync with.') }));
  if (!saved.length) card.append(el('p', { class: 'muted', text: t('No plans saved yet.') }));
  const ul = el('ul', { class: 'seating-plans' });
  for (const row of saved) {
    ul.append(el('li', {}, [
      el('button', { class: 'btn ghost small', type: 'button', text: planTitle(row) + (row.id === SeatLink.linkRowId() ? ' · ' + t('on the link') : ''), onclick: async () => {
        if (isDirty() && !(await confirmBox(t('This plan has changes that are not saved. Open "{name}" and lose them?', { name: planTitle(row) }), t('Open')))) return;
        openPlan(row); view.section = 'seats'; redraw(); toast(t('Opened {name}.', { name: planTitle(row) }));
      } }),
      el('button', { class: 'icon', type: 'button', title: t('Delete this saved plan'), 'aria-label': t('Delete this saved plan'), text: '×', onclick: async () => {
        const onLink = row.id === SeatLink.linkRowId();
        if (!(await confirmBox(onLink ? t('"{name}" is on your seating link. Delete it and stop the link?', { name: planTitle(row) }) : t('Delete the saved plan "{name}"?', { name: planTitle(row) }), t('Delete'), true))) return;
        if (onLink) { try { await SeatLink.stopLink(); } catch (e) { toast(t('The link could not be stopped: {error}', { error: e.message || e }), true); return; } }
        await deleteSeating(row.id);
        if (draft.savedId === row.id) draft.savedId = null;
        drawSection(); refreshSaveState(); toast(t('Saved plan deleted.'));
      } }),
    ]));
  }
  card.append(ul);
  card.append(el('div', { class: 'row' }, [
    el('button', { class: 'btn ghost', type: 'button', text: t('Start an empty plan'), onclick: async () => {
      if (isDirty() && !(await confirmBox(t('This plan has changes that are not saved. Start an empty one and lose them?'), t('Start empty')))) return;
      draft = newPlan(currentLayout()); view.selected = null; view.section = 'roster'; saveDraft(); redraw();
    } }),
    el('button', { class: 'btn ghost', type: 'button', text: t('Save as a new plan'), onclick: () => savePlan(true) }),
  ]));

  card.append(el('h3', { class: 'step-head', text: t('The church building') }));
  card.append(el('p', { class: 'muted small', text: t('The drawing of the building is set up once for each congregation. You only need to change it for a new congregation, or when the building changes.') }));
  card.append(el('div', { class: 'row' }, [el('button', { class: 'btn ghost small', type: 'button', text: t('Change the drawing of the building'), onclick: () => goStep('layout') })]));
  panel.append(card);
}

/** The last step on the link's page: the sheet, and a new plan in place of this one. */
function secFinishShared(panel) {
  const card = el('div', { class: 'card' });
  card.append(el('h3', { class: 'step-head', text: t('The sheet') }));
  card.append(sheetButtons());
  card.append(el('h3', { class: 'step-head', text: t('Another service') }));
  card.append(el('p', { class: 'muted small', text: t('Start a new, empty plan on this link for the next service. The plan here now stays with the minister.') }));
  card.append(el('div', { class: 'row' }, [el('button', { class: 'btn ghost', type: 'button', text: t('Start a new plan'), onclick: startSharedPlan })]));
  panel.append(card);
}

/* --------------------------------------------------------- the layouts */

function secLayout(panel) {
  const lay = currentLayout();
  const card = el('div', { class: 'card' });
  const nameIn = el('input', { type: 'text', value: lay.name, disabled: lay.builtin ? '' : null, 'aria-label': t('Name of this layout') });
  nameIn.addEventListener('change', async () => {
    if (lay.builtin) return;
    lay.name = nameIn.value.trim() || lay.name;
    await saveSeating({ id: 'layout:' + lay.id, kind: 'layout', layout: lay });
    redraw();
  });
  card.append(el('label', { class: 'f', text: t('Name of this layout') }, [nameIn]));

  const buttons = [
    el('button', { class: 'btn' + (Editor.active ? '' : ' ghost'), type: 'button', text: Editor.active ? t('Finished editing') : t('Edit this layout'), onclick: async () => {
      const on = !Editor.active;
      if (on) { await editableLayout(); view.selected = null; }
      Editor.setActive(on); redraw();
      if (on) toast(t('Drag the pieces on the plan. Tap one to change it.'));
    } }),
    el('button', { class: 'btn ghost', type: 'button', text: t('New layout from this one'), onclick: async () => {
      const name = prompt(t('Name of the congregation for the new layout:'), '');
      if (!name) return;
      const copy = JSON.parse(JSON.stringify(lay));
      copy.id = uid(); copy.name = name.trim(); copy.builtin = false;
      await saveSeating({ id: 'layout:' + copy.id, kind: 'layout', layout: copy });
      await switchLayout(copy.id);
    } }),
  ];
  if (!lay.builtin) buttons.push(el('button', { class: 'btn ghost danger', type: 'button', text: t('Delete this layout'), onclick: async () => {
    if (!(await confirmBox(t('Delete the layout "{name}"?', { name: lay.name }), t('Delete'), true))) return;
    const row = layoutRow(lay.id);
    if (row) await deleteSeating(row.id);
    await switchLayout(allLayouts()[0].id);
  } }));
  if (isForkedBuiltin()) buttons.push(el('button', { class: 'btn ghost', type: 'button', text: t('Put the built-in version back'), onclick: async () => {
    if (!(await confirmBox(t('Put the built-in "{name}" back? Your own changes to it are lost.', { name: lay.name }), t('Put it back')))) return;
    const row = layoutRow(lay.id);
    if (row) await deleteSeating(row.id);
    Editor.setActive(false); await switchLayout(lay.id); toast(t('The built-in layout is back.'));
  } }));
  card.append(el('div', { class: 'row' }, buttons));

  const file = el('input', { type: 'file', accept: 'application/json,.json,image/*', hidden: '' });
  file.addEventListener('change', e => { const f = e.target.files[0]; e.target.value = ''; if (f) importLayoutFile(f); });
  card.append(el('div', { class: 'row' }, [
    el('button', { class: 'btn ghost', type: 'button', text: t('Save this layout to a file'), onclick: () => {
      const copy = JSON.parse(JSON.stringify(lay)); delete copy.builtin;
      download(new Blob([JSON.stringify(copy, null, 2)], { type: 'application/json' }), 'layout-' + lay.name.replace(/[^A-Za-z0-9]+/g, '_') + '.json');
    } }),
    el('button', { class: 'btn ghost', type: 'button', text: t('Open a layout file or a picture'), onclick: () => file.click() }),
    file,
  ]));
  card.append(el('p', { class: 'muted small', text: t('Layouts are on every device you sync with, so another congregation only needs a file if they do not share your sync.') }));

  card.append(el('h3', { class: 'eyebrow', style: 'margin-top:14px', text: t('The sections that are served, and their colours') }));
  const ul = el('ul', { class: 'seating-sections' });
  (lay.sections || []).forEach((s, i) => {
    const colour = el('input', { type: 'color', value: s.color, 'aria-label': t('Colour of this section') });
    const name = el('input', { type: 'text', value: s.name, 'aria-label': t('Name of this section') });
    const save = async () => {
      const e = await editableLayout();
      e.sections[i].name = name.value; e.sections[i].color = colour.value;
      await saveSeating({ id: 'layout:' + e.id, kind: 'layout', layout: e });
      redraw();
    };
    name.addEventListener('change', save); colour.addEventListener('change', save);
    ul.append(el('li', {}, [colour, name, el('button', { class: 'icon', type: 'button', title: t('Remove this section'), text: '×', onclick: async () => {
      const e = await editableLayout(); e.sections.splice(i, 1);
      await saveSeating({ id: 'layout:' + e.id, kind: 'layout', layout: e }); redraw();
    } })]));
  });
  card.append(ul);
  card.append(el('div', { class: 'row' }, [el('button', { class: 'btn ghost small', type: 'button', text: t('Add a section'), onclick: async () => {
    const e = await editableLayout(); e.sections.push({ name: t('New section'), color: '#E0E0E0' });
    await saveSeating({ id: 'layout:' + e.id, kind: 'layout', layout: e }); redraw();
  } })]));
  card.append(el('div', { id: 'editor' }));
  panel.append(card);
  Editor.render();
}

const validLayout = l => l && typeof l.name === 'string' && Array.isArray(l.blocks) && Array.isArray(l.seats) && Array.isArray(l.stationGroups) && l.altar && l.altar.inner;

function importLayoutFile(file) {
  if (/^image\//.test(file.type)) {
    const name = prompt(t('Name of the congregation for this picture:'), file.name.replace(/\.[^.]+$/, ''));
    if (!name) return;
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = async () => {
      const scale = Math.min(1, 1400 / img.width, 1100 / img.height), c = document.createElement('canvas');
      c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); ctx.drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      const lay = Layout.blankLayout(name.trim());
      lay.id = uid();
      lay.background = { dataUrl: c.toDataURL('image/jpeg', 0.8), opacity: 0.5, show: true };
      await saveSeating({ id: 'layout:' + lay.id, kind: 'layout', layout: lay });
      await switchLayout(lay.id);
      view.section = 'layout';
      Editor.setActive(true); redraw();
      toast(t('The picture is behind the plan to trace over. Drag the altar into place, then add the blocks, seats and stations.'));
    };
    img.onerror = () => { URL.revokeObjectURL(url); toast(t('That picture could not be read.'), true); };
    img.src = url;
    return;
  }
  const r = new FileReader();
  r.onload = async () => {
    let lay = null;
    try { lay = JSON.parse(r.result); } catch (e) { lay = null; }
    if (!validLayout(lay)) { toast(t('That file is not a layout.'), true); return; }
    lay.id = uid(); lay.builtin = false;
    await saveSeating({ id: 'layout:' + lay.id, kind: 'layout', layout: lay });
    await switchLayout(lay.id);
    toast(t('Layout "{name}" added.', { name: lay.name }));
  };
  r.readAsText(file);
}

/* ------------------------------------------------------------- the sheet */

async function makePdf(share) {
  try {
    if (share) {
      const how = await PdfExport.share(currentLayout(), draft, colorOf);
      if (how === 'shared') toast(t('Sent.'));
      else if (how === 'downloaded') toast(t('Sharing is not available here, so the PDF was saved instead.'));
      return;
    }
    const r = await PdfExport.createPdf(currentLayout(), draft, colorOf);
    download(r.blob, r.name);
    toast(t('PDF saved: {name}', { name: r.name }));
  } catch (e) {
    toast(t('The PDF could not be made: {error}', { error: e.message || e }), true);
  }
}

function printSheet() {
  const host = $('#seating-print') || el('div', { id: 'seating-print' });
  if (!host.parentNode) document.body.append(host);
  host.innerHTML = PdfExport.buildPageSvg(currentLayout(), draft, colorOf);
  document.body.classList.add('printing-seating');
  const after = () => { document.body.classList.remove('printing-seating'); window.removeEventListener('afterprint', after); };
  window.addEventListener('afterprint', after);
  window.print();
}

/** A backup file from the standalone Seating & Communion Planner. */
export async function importStandalone(data) {
  if (!data || !Array.isArray(data.plans) || !Array.isArray(data.roster)) throw new Error(t('Not a seating planner backup file'));
  let layouts = 0, plans = 0;
  for (const lay of data.layouts || []) {
    if (!validLayout(lay)) continue;
    if (!lay.id) lay.id = uid();
    lay.builtin = false;
    await saveSeating({ id: 'layout:' + lay.id, kind: 'layout', layout: lay });
    layouts++;
  }
  for (const p of data.plans) {
    if (!p || !p.layoutId) continue;
    const copy = { ...p };
    delete copy.savedHash; delete copy.savedId; delete copy.id;
    await saveSeating({ id: 'plan:' + uid(), kind: 'plan', plan: copy });
    plans++;
  }
  if (data.roster.length) await saveRoster(data.roster.map(r => ({ id: r.id || uid(), rank: r.rank || '', name: r.name || '', color: r.color || '#FFFFFF' })));
  return { layouts, plans, roster: data.roster.length };
}

/* ------------------------------------------------- the seating link's page */

/** The page a seating link opens: the plan on the link, and only what is done with a plan. */
function renderShared(container) {
  const lay = currentLayout();
  container.append(el('p', { class: 'eyebrow', text: t('Seating and communion') }));
  container.append(el('h2', { class: 'title', text: t('Who sits where, and who serves') }));
  const dateIn = el('input', { type: 'date', value: draft.date || '', oninput: e => { draft.date = e.target.value; saveDraft(); } });
  const serviceIn = el('input', { type: 'text', value: draft.service || '', placeholder: t('e.g. Apostle service'), oninput: e => { draft.service = e.target.value; saveDraft(); } });
  container.append(el('div', { class: 'fields three' }, [
    el('label', { class: 'f', text: t('Congregation') }, [el('input', { type: 'text', value: lay.name || '', disabled: '' })]),
    el('label', { class: 'f', text: t('Date') }, [dateIn]),
    el('label', { class: 'f', text: t('Service') }, [serviceIn]),
  ]));
  if (shared.status) container.append(el('div', { class: 'row' }, [shared.status]));
  if (!['roster', 'seats', 'communion', 'plans'].includes(view.section)) view.section = 'roster';
  stepPage(container);
}

const asDraft = (layout, plan) => ({ ...SeatLink.planOf(plan), layoutId: layout.id, savedId: null });

/** On the link's page: a new, empty plan in place of the one there; the minister keeps that one in his saved plans. */
async function startSharedPlan() {
  if (!shared || !shared.newPlan) return;
  if (!(await confirmBox(t('Start a new, empty plan on this link? Everyone with the link sees the new plan from now on. The plan that is on it now stays with the minister.'), t('Start a new plan')))) return;
  const blank = newPlan(shared.layout);
  if (await shared.newPlan(SeatLink.planOf(blank))) { view.section = 'roster'; toast(t('A new plan is on the link.')); }
}

/**
 * The seating link opened (#seat/<code>, app.js): the plan in `data` on the
 * page, with nothing of this device's own. opts.changed() is called after
 * every change, opts.status is the line that says whether it is saved, and
 * opts.plan, when given, is shown in place of the link's (a change of language
 * keeps what was just changed).
 */
export function openShared(container, data, opts) {
  const layout = { ...data.layout, builtin: true };
  shared = { layout, roster: (data.roster || []).map(p => ({ ...p, id: p.id || uid() })), changed: opts.changed, newPlan: opts.newPlan, status: opts.status };
  draft = asDraft(layout, opts.plan || data.plan);
  view.selected = null;
  render(container);
}
/** The plan on the link's page as it is now. */
export const sharedCurrent = () => SeatLink.planOf(draft);
/** The roster on the link's page as it is now. */
export const sharedRoster = () => (shared ? shared.roster : []);
/** A newer plan, layout or roster from the link: on the page, drawn again unless something is being typed or picked. */
export function applyShared(data, plan) {
  if (!shared) return;
  const layout = { ...data.layout, builtin: true };
  const redrawAll = JSON.stringify(layout) !== JSON.stringify(shared.layout);
  shared.layout = layout;
  shared.roster = (data.roster || []).map(p => ({ ...p, id: p.id || uid() }));
  draft = asDraft(layout, plan);
  const busyHere = document.body.classList.contains('has-sheet') || (document.activeElement && box && box.contains(document.activeElement) && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName));
  if (!box || busyHere) return;
  if (redrawAll) render(box); else { drawPlan(); drawSection(); }
}

/* ---------------------------------------------- the minister's side of it */

SeatLink.connect({
  layoutOf: id => { const l = layoutById(id); if (!l) return null; const c = JSON.parse(JSON.stringify(l)); delete c.background; delete c.builtin; return c; },
  roster: () => roster(),
  saveRoster: list => {   // others changed the roster on the link: a name already here keeps its id
    const here = roster();
    return saveRoster(list.map(p => { const same = here.find(h => personLabel(h) === personLabel(p)); return { id: same ? same.id : uid(), rank: p.rank, name: p.name, color: p.color }; }));
  },
  open: () => !!box && box.isConnected && !box.hidden && isLinkPlan(),
});

/** Others changed the link's plan: the open plan follows, unless something is being typed or picked in it. */
document.addEventListener('sb-seatlink', e => {
  if (shared || !draft) return;
  const d = e.detail || {};
  if (d.moved && draft.savedId === d.from && !isDirty()) d.rowId = d.moved;   // the link moved to a new plan: the open link plan follows it
  if (d.rowId && draft.savedId === d.rowId) {
    const row = state.seating.find(r => r.id === d.rowId);
    if (!row) return;
    draft = { ...JSON.parse(JSON.stringify(row.plan)), savedId: row.id };
    markSaved(draft);
    try { localStorage.setItem(DRAFT_KEY, JSON.stringify(draft)); } catch (err) { /* not kept, still shown */ }
  }
  const busyHere = document.body.classList.contains('has-sheet') || (document.activeElement && box && box.contains(document.activeElement) && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName));
  if (box && box.isConnected && !box.hidden && !busyHere) { if (d.stopped) redraw(); else { drawPlan(); drawSection(); } }
});
