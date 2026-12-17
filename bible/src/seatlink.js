/*
 * The seating link: one seating plan that anyone with the link can open and
 * fill in (Jerome, 17 Dec 2026: "there is a seating function, which I also
 * want to make freely available to anybody with the link").
 *
 * It works as the deacons' link to the service record does (fill.js). The
 * minister makes the link once, from a saved plan (Seating → Plans, "Share
 * this plan with a link"), and sends it on WhatsApp. Whoever opens it sees
 * that plan and nothing else of the app or of his: the floor plan of the
 * congregation, the seats, the serving stations, the communion and cups, the
 * date and the service; they fill in seats and stations, and save, share or
 * print the sheet. No sign-in, no menu, and nothing is kept on their device.
 * They can also change the roster (Jerome, 17 Dec 2026: "Users must be able
 * to edit the roster, even to create a new plan from scratch") and start a
 * new, empty plan; they cannot change the layout.
 *
 * The plan travels locked with a key made from the link's code, as the part
 * "seating" on the app's sync server (linkslot.js); the code stands after the
 * # of the link and never reaches the server. The link reads as a page of
 * the congregation: /seating-plan/Gezina#<code>, in Afrikaans
 * /sitplekplan/Gezina#<code> (api/record.js makes the WhatsApp card), which
 * goes on to #seat/<code> here.
 *
 * On the minister's devices the link's plan is the saved plan it was made
 * from: what others change comes into it field by field (each seat, each
 * group of stations, the date, the service, the note, the cups, the
 * communion), and what he changes in it goes out as he changes it, so there
 * is no Save for that plan. When both changed the same field since they last
 * agreed, the server's copy wins, as with the record. "Show this plan on the
 * link" puts another saved plan on the same link; "Stop the link" deletes the
 * copy on the server, and the link then says it was stopped.
 *
 * The roster travels with the plan and is merged the same way, as one field:
 * what others change in it comes into the minister's roster, which all his
 * plans use. A new plan started on the link comes to the minister's devices
 * as a new saved plan, and the link stays on it; the plan that was on the
 * link before stays in his saved plans as it was.
 */
import { el, clear, toast, sheet, confirmBox, copyText } from './ui.js';
import { t, lang } from './i18n.js';
import { state, saveSetting, saveSeating, onChange } from './store.js';
import { newCode } from './sync.js';
import { slot } from './linkslot.js';

const Raw = slot('seating', 'seat');
/** The slot, with what is read from it held to the shape of the link's copy (cleanData). */
const Slot = { ...Raw, fetch: async (code, etag) => { const got = await Raw.fetch(code, etag); if (got.data) got.data = cleanData(got.data); return got; } };
const OPEN_POLL = 15000;     // ms between looks while the plan is open and something is happening
const QUIET_POLL = 60000;    // once nothing has happened for QUIET_AFTER: the store counts every look
const QUIET_AFTER = 180000;
const IDLE_POLL = 600000;    // the minister's device, with the plan not open
const SEND_AFTER = 1200;     // ms after the last change

function pace() {
  let stirred = Date.now(), looked = 0;
  return {
    stir() { stirred = Date.now(); },
    due() {
      const now = Date.now();
      if (now - looked < (now - stirred < QUIET_AFTER ? OPEN_POLL : QUIET_POLL) - 1000) return false;
      looked = now;
      return true;
    },
  };
}

/* ------------------------------------------------------------ the plan, field by field */


const str = (v, max) => (typeof v === 'string' || typeof v === 'number' ? String(v).slice(0, max) : '');
const obj = v => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const arr = (v, max) => (Array.isArray(v) ? v.slice(0, max) : []);
const num = (v, max) => Math.max(0, Math.min(max, Math.round(Number(v) || 0)));
const KEY = /^[A-Za-z0-9_.:-]{1,24}$/;

/**
 * The plan as it travels: only what makes the sheet, nothing of the device
 * (savedId, savedHash). Anyone with the link can write to its copy, so what
 * comes from there is held to the shape a plan has: text cut to a sensible
 * length, the lists and counts kept small.
 */
export function planOf(p) {
  p = obj(p);
  const out = { layoutId: str(p.layoutId, 80), date: str(p.date, 10), service: str(p.service, 120), note: str(p.note, 2000) };
  out.seats = {};
  for (const [k, v] of Object.entries(obj(p.seats)).slice(0, 400)) if (KEY.test(k) && str(v, 80)) out.seats[k] = str(v, 80);
  out.stations = {};
  for (const [k, v] of Object.entries(obj(p.stations)).slice(0, 20)) if (KEY.test(k)) out.stations[k] = arr(v, 6).map(x => str(x, 24));
  const cups = obj(p.cups);
  out.cups = { left: num(cups.left, 8), right: num(cups.right, 8) };
  const com = obj(p.communion);
  out.communion = {
    serves: arr(com.serves, 60).map(x => ({ seat: str(obj(x).seat, 24), text: str(obj(x).text, 200) })),
    pairs: arr(com.pairs, 60).map(x => [str(arr(x, 2)[0], 24), str(arr(x, 2)[1], 24)]),
    openers: arr(com.openers, 20).map(x => str(x, 80)).filter(Boolean),
  };
  return out;
}

/** The fields one person can change apart from another's: each seat, each group of stations, and the rest whole. */
export function flat(p) {
  const q = planOf(p), out = { date: q.date, service: q.service, note: q.note, cups: JSON.stringify(q.cups), com: JSON.stringify(q.communion) };
  for (const [id, name] of Object.entries(q.seats)) if (name) out['seat:' + id] = String(name);
  for (const [g, arr] of Object.entries(q.stations)) out['st:' + g] = JSON.stringify(arr || []);
  return out;
}

/** The plan's fields and the roster as one more: what the two sides merge. */
export const flatAll = (p, roster) => ({ ...flat(p), roster: JSON.stringify(cleanRoster(roster)) });
/** The roster in merged fields (flatAll), or null when there is none. */
export function rosterIn(f) { try { return f.roster ? cleanRoster(JSON.parse(f.roster)) : null; } catch (e) { return null; } }
const planPart = f => { const o = { ...f }; delete o.roster; return o; };

/** The plan again from its fields; the layout it is drawn on is `layoutId`'s. */
export function unflat(f, layoutId) {
  const p = planOf({ layoutId });
  p.date = f.date || ''; p.service = f.service || ''; p.note = f.note || '';
  try { p.cups = JSON.parse(f.cups || 'null') || { left: 0, right: 0 }; } catch (e) { /* the default stays */ }
  try { p.communion = JSON.parse(f.com || 'null') || { serves: [], pairs: [], openers: [] }; } catch (e) { /* the default stays */ }
  for (const [k, v] of Object.entries(f)) {
    if (k.startsWith('seat:') && v) p.seats[k.slice(5)] = v;
    else if (k.startsWith('st:')) { try { p.stations[k.slice(3)] = JSON.parse(v) || []; } catch (e) { p.stations[k.slice(3)] = []; } }
  }
  return p;
}

/**
 * Both sides' plans, as fill.js merges the record: a field changed on one
 * side only since `base` takes that side's; changed on both, the server's
 * (`theirs`). Without a base (a device that has not seen this link's plan
 * before), an empty field takes the other side's and two different entries
 * the server's. Plans are given as their fields (flat).
 */
export function merge3(base, mine, theirs) {
  const out = { ...mine };
  for (const k of new Set([...Object.keys(mine), ...Object.keys(theirs)])) {
    const m = mine[k] || '', x = theirs[k] || '';
    if (m === x) continue;
    if (base) {
      if (x !== (base[k] || '')) { if (x) out[k] = x; else delete out[k]; }
    } else if (!m || x) {
      if (x) out[k] = x; else delete out[k];
    }
  }
  return out;
}

const sameFlat = (a, b) => {
  const ka = Object.keys(a).filter(k => a[k]), kb = Object.keys(b).filter(k => b[k]);
  return ka.length === kb.length && ka.every(k => a[k] === b[k]);
};

const COLOUR = /^#[0-9a-f]{3,8}$/i;
/**
 * The layout as the link carries it. The page draws it as SVG text, so every
 * piece of text is kept to plain words (no quotes or angle brackets), a colour
 * must be a colour, and the traced picture behind a layout stays at home.
 */
export function cleanLayout(l) {
  const walk = (v, key, depth) => {
    if (depth > 8) return null;
    if (typeof v === 'string') return /colou?r|fill|ink/i.test(key || '') ? (COLOUR.test(v) ? v : '#E0E0E0') : v.replace(/[<>"'`\\]/g, '').slice(0, 200);
    if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
    if (typeof v === 'boolean' || v === null) return v;
    if (Array.isArray(v)) return v.slice(0, 2000).map(x => walk(x, key, depth + 1));
    if (typeof v === 'object') {
      const o = {};
      for (const [k, x] of Object.entries(v).slice(0, 200)) if (k !== 'background' && k !== '__proto__') o[k] = walk(x, k, depth + 1);
      return o;
    }
    return null;
  };
  return l && typeof l === 'object' ? walk(l, '', 0) : null;
}
/** The roster as the link carries it: rank, name and colour, nothing more. */
export const cleanRoster = r => arr(r, 200).map(p => ({ rank: str(obj(p).rank, 20).replace(/[<>"'`&]/g, ''), name: str(obj(p).name, 60).replace(/[<>"'`&]/g, ''), color: COLOUR.test(obj(p).color || '') ? obj(p).color : '#FFFFFF' }));
/** What comes from the link's copy: anyone with the link can write there, so it is held to the shape it should have. */
export function cleanData(d) {
  d = obj(d);
  return { ...d, rowId: str(d.rowId, 80), name: str(d.name, 80).replace(/[<>"'`&]/g, ''), lang: d.lang === 'af' ? 'af' : 'en', layout: cleanLayout(d.layout), roster: cleanRoster(d.roster), plan: planOf(d.plan),
    made: d.made === 'guest' ? 'guest' : '', moved: str(d.moved, 30), prev: cleanPrev(d.prev) };
}
/** The plan that was on the link when a new one was started there, as it last stood: so the minister's app keeps what was filled in last. */
function cleanPrev(p) {
  if (!p || typeof p !== 'object' || !p.plan) return null;
  const rowId = str(p.rowId, 80);
  return rowId ? { rowId, made: p.made === 'guest' ? 'guest' : '', plan: planOf(p.plan) } : null;
}

/** The id a plan started on the link is given: as the app's own saved plans are named (plan:<uid>). */
export const GUEST_ROW = /^plan:[a-z0-9]{8,24}$/;
const newRowId = () => 'plan:' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

/* ------------------------------------------------------------ the link's address */

/** The code of a link opened as the address (#seat/<code>), or ''. */
export function codeFromHash(hash = location.hash) {
  const m = /^#\/?seat\/([A-Z2-9]{20})$/.exec(String(hash || '').trim());
  return m ? m[1] : '';
}
const slug = name => encodeURIComponent(String(name || '').normalize('NFC').replace(/[^\p{L}\p{N}\s.'’-]/gu, '').trim().replace(/[\s-]+/g, '-').slice(0, 40).replace(/-+$/, ''));
/** The heading of the message and of the page: Seating Plan Gezina (Sitplekplan Gezina). */
export const heading = name => (name ? t('Seating Plan {congregation}', { congregation: name }) : t('Seating Plan'));
/** /seating-plan/Gezina#<code>, in Afrikaans /sitplekplan/Gezina#<code>: api/record.js makes the card and goes on to #seat/<code>. */
export const linkFor = (code, name) => {
  const root = `${location.origin}${location.pathname.replace(/[^/]*$/, '')}`;
  const part = slug(name);
  return `${root}${lang() === 'af' ? 'sitplekplan' : 'seating-plan'}${part ? '/' + part : ''}#${code}`;
};

/* ------------------------------------------------------------ the minister's side */

/** The minister's link, when there is one: {code, rowId, at}. */
const link = () => (state.settings.seatLink && state.settings.seatLink.code ? state.settings.seatLink : null);
export const linkOn = () => !!link();
/** The id of the saved plan on the link, or null. */
export const linkRowId = () => (link() ? link().rowId : null);

const seenFor = code => { const x = state.settings.seatSeen; return x && x.code === code ? x : null; };
const keep = (code, rowId, etag, base, data) => saveSetting('seatSeen', JSON.parse(JSON.stringify({ code, rowId, etag, base, data })));

let hooks = { layoutOf: () => null, roster: () => [], saveRoster: async () => {}, open: () => false };
/** What seating.js gives this side: the layout of a plan as it travels, the roster and how to keep a changed one, and whether the link's plan is open on the screen. */
export function connect(h) { hooks = { ...hooks, ...h }; }

const rowOf = id => state.seating.find(r => r.id === id && r.plan) || null;
const nameOf = lay => (lay && lay.name) || '';
const rosterOut = () => cleanRoster(hooks.roster() || []);

function dataFor(row) {
  const layout = cleanLayout(hooks.layoutOf(row.plan.layoutId));
  return { v: 1, rowId: row.id, name: nameOf(layout), lang: lang(), layout, roster: rosterOut(), plan: planOf(row.plan), moved: (link() && link().at) || '', by: 'minister', at: new Date().toISOString() };
}
const frame = d => JSON.stringify([d.rowId, d.name, d.layout, d.roster]);

async function publish(code, row, etag) {
  const data = dataFor(row);
  let tag = await Slot.send(code, data, etag);
  if (!tag) {
    const got = await Slot.fetch(code, '');
    if (got.gone) return 'gone';
    tag = await Slot.send(code, data, got.missing ? '' : got.etag);
    if (!tag) return null;
  }
  await keep(code, row.id, tag, flatAll(data.plan, data.roster), data);
  return data;
}

let applying = false;   // the tick writes what came in: not a change of the minister's to send back
let running = null, again = false, idleTimer = null, openTimer = null, sendTimer = null;
const pacer = pace();

/** One look at the link from the minister's device: others' changes into the saved plan, his out, the layout and roster kept current. */
export function tick() {
  if (running) { again = true; return running; }
  running = once().catch(e => { if (!e.offline) console.warn('seatlink', e); }).finally(() => {
    running = null;
    if (again) { again = false; tick(); }
  });
  return running;
}

async function once() {
  let ln = link();
  if (!ln) return;
  const code = ln.code;
  let seen = seenFor(code);
  for (let round = 0; round < 4; round++) {
    const got = await Slot.fetch(code, seen && seen.data ? seen.etag : '');
    if (got.gone) {
      if (link() && link().code === code) { await saveSetting('seatLink', null); document.dispatchEvent(new CustomEvent('sb-seatlink', { detail: { stopped: true } })); }
      return;
    }
    let row = rowOf(ln.rowId);
    if (got.missing) { if (row) await publish(code, row, ''); return; }
    const data = got.unchanged ? seen.data : got.data;
    const etag = got.unchanged ? seen.etag : got.etag;
    if (data.rowId !== ln.rowId) {
      const known = rowOf(data.rowId);
      const started = data.made === 'guest' && GUEST_ROW.test(data.rowId) && !known;   // a new plan started on the link
      if (started || (known && (data.moved || '') > (ln.at || ''))) {   // the link moved on after this device last moved it: follow it
        applying = true;
        try {
          await keepPrev(data.prev, ln.rowId, seen);
          if (started) await saveSeating({ id: data.rowId, kind: 'plan', plan: planOf(data.plan) });
          await saveSetting('seatLink', { ...ln, rowId: data.rowId, at: data.moved || new Date().toISOString() });
        } finally { applying = false; }
        document.dispatchEvent(new CustomEvent('sb-seatlink', { detail: { moved: data.rowId, from: ln.rowId } }));
        ln = link();
        seen = null;
        continue;
      }
      if (!known && data.made !== 'guest') return;   // a plan of the minister's that has not come to this device through the sync yet
    }
    if (!row) {
      if (data.rowId !== ln.rowId || !data.plan) return;   // the plan has not come to this device through the sync yet
      row = { id: ln.rowId, kind: 'plan', plan: planOf(data.plan) };   // deleted here, or never here: the link's plan is kept all the same
      applying = true;
      try { await saveSeating(row); } finally { applying = false; }
    }
    if (data.rowId !== row.id) { await publish(code, row, etag); return; }   // another plan was put on the link
    const base = seen && seen.rowId === row.id ? seen.base : null;
    const mine = flatAll(row.plan, rosterOut()), theirs = flatAll(data.plan, data.roster);
    const merged = merge3(base, mine, theirs);
    if (!sameFlat(planPart(merged), planPart(mine))) {
      row.plan = { ...row.plan, ...unflat(merged, row.plan.layoutId) };
      applying = true;
      try { await saveSeating(row); } finally { applying = false; }
      pacer.stir();
      document.dispatchEvent(new CustomEvent('sb-seatlink', { detail: { rowId: row.id } }));
    }
    const roster = rosterIn(merged) || cleanRoster(data.roster);
    if ((merged.roster || '') !== (mine.roster || '')) {   // others changed the roster: it comes into the minister's
      applying = true;
      try { await hooks.saveRoster(roster); } finally { applying = false; }
      pacer.stir();
      document.dispatchEvent(new CustomEvent('sb-seatlink', { detail: { roster: true } }));
    }
    const next = { ...dataFor(row), roster, plan: unflat(merged, row.plan.layoutId) };
    if (!sameFlat(merged, theirs) || frame(next) !== frame(data)) {
      const tag = await Slot.send(code, next, etag);
      if (!tag) { seen = { code, rowId: row.id, etag: '', base, data: null }; continue; }   // someone wrote first: once more
      await keep(code, row.id, tag, merged, next);
    } else if (!seen || seen.etag !== etag || !sameFlat(seen.base || {}, merged)) {
      await keep(code, row.id, etag, merged, data);
    }
    return;
  }
}

/** What was filled in on the plan the link left, kept in the minister's saved plan before the link moves on. */
async function keepPrev(prev, rowId, seen) {
  if (!prev || !prev.plan) return;
  const row = rowOf(prev.rowId);
  if (row && row.plan) {
    if (prev.rowId !== rowId) return;   // only the plan this device last had on the link
    const base = seen && seen.rowId === row.id && seen.base ? planPart(seen.base) : null;
    const mine = planPart(flatAll(row.plan, [])), merged = merge3(base, mine, planPart(flatAll(prev.plan, [])));
    if (sameFlat(merged, mine)) return;
    await saveSeating({ ...row, plan: { ...row.plan, ...unflat(merged, row.plan.layoutId) } });
  } else if (prev.made === 'guest' && GUEST_ROW.test(prev.rowId)) {   // a plan started on the link that this device never saw
    await saveSeating({ id: prev.rowId, kind: 'plan', plan: planOf(prev.plan) });
  }
}

/** The minister changed the link's plan (or its layout or roster): it goes out once he stops. */
export function changed() {
  if (!linkOn()) return;
  pacer.stir();
  clearTimeout(sendTimer);
  sendTimer = setTimeout(tick, SEND_AFTER);
}

/** The looks in the background: at start, when the app comes back, every ten minutes, and often while the link's plan is open. */
export function start() {
  onChange(part => { if (part === 'seating' && !applying) changed(); });   // the plan, its layout or the roster changed here: out to the link
  setTimeout(tick, 4000);
  clearInterval(idleTimer);
  idleTimer = setInterval(() => { if (document.visibilityState === 'visible') tick(); }, IDLE_POLL);
  clearInterval(openTimer);
  openTimer = setInterval(() => { if (linkOn() && document.visibilityState === 'visible' && hooks.open() && pacer.due()) tick(); }, OPEN_POLL);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && linkOn()) { pacer.stir(); tick(); } });
}

async function makeLink(rowId) {
  const row = rowOf(rowId);
  if (!row) throw new Error(t('Save the plan first.'));
  const code = newCode();
  const done = await publish(code, row, '');
  if (!done || done === 'gone') throw new Error(t('The link could not be made. Try again in a moment.'));
  await saveSetting('seatLink', { code, rowId, at: new Date().toISOString() });
  return code;
}

/** Puts another saved plan on the link: whoever has it open sees that plan from now on. */
export async function showOnLink(rowId) {
  const ln = link();
  const row = rowOf(rowId);
  if (!ln || !row) return;
  await saveSetting('seatLink', { ...ln, rowId, at: new Date().toISOString() });
  const got = await Slot.fetch(ln.code, '');
  if (got.gone) { await saveSetting('seatLink', null); throw new Error(t('The link was stopped on another of your devices.')); }
  const done = await publish(ln.code, row, got.missing ? '' : got.etag);
  if (!done || done === 'gone') throw new Error(t('The link could not be changed. Try again in a moment.'));
}

/** Stops the link: the copy on the server goes, whoever opens it is told so, and this device forgets it. */
export async function stopLink() {
  const ln = link();
  if (!ln) return;
  await Slot.remove(ln.code);
  await saveSetting('seatLink', null);
  await saveSetting('seatSeen', null);
}

const message = (code, name) => [`*${heading(name)}*`, t('Open this link to see the seating plan and fill it in. No sign-in is needed.'), linkFor(code, name)].join('\n');

/** The sheet with the link: send it, copy it, put the open plan on it, or stop it. */
export function linkSheet({ openRowId, title, redraw }) {
  const ln = link();
  if (!ln) return;
  const sh = sheet(t('The seating link'));
  const row = rowOf(ln.rowId);
  const name = row ? nameOf(hooks.layoutOf(row.plan.layoutId)) : '';
  const url = linkFor(ln.code, name);
  sh.body.append(
    el('p', { text: row ? t('The link shows the plan "{name}". What is changed there comes into that plan here, and what you change in it goes out.', { name: title(row) }) : t('The link shows one of your saved plans.') }),
    el('div', { class: 'fill-msg' }, [
      el('p', { class: 'fill-msg-head', text: heading(name) }),
      el('p', { text: t('Open this link to see the seating plan and fill it in. No sign-in is needed.') }),
      el('p', { class: 'fill-url', text: url }),
    ]),
    el('div', { class: 'row' }, [
      el('a', { class: 'btn rem-wa', href: 'https://wa.me/?text=' + encodeURIComponent(message(ln.code, name)), target: '_blank', rel: 'noreferrer', text: t('Send on WhatsApp') }),
      el('button', { class: 'btn ghost', type: 'button', text: t('Copy the link'), onclick: async () => { toast((await copyText(url)) ? t('Copied.') : t('Could not copy.')); } }),
    ]),
  );
  if (openRowId && openRowId !== ln.rowId && rowOf(openRowId)) {
    sh.body.append(el('div', { class: 'row' }, [el('button', { class: 'btn ghost', type: 'button', text: t('Show the open plan on the link instead'), onclick: async () => {
      if (!(await confirmBox(t('Show "{name}" on the link? Whoever has the link open sees that plan from now on. The plan that was on it stays in your saved plans.', { name: title(rowOf(openRowId)) }), t('Show it')))) return;
      try { await showOnLink(openRowId); sh.close(); toast(t('The link now shows the open plan.')); redraw(); } catch (e) { toast(e.message || String(e), true); }
    } })]));
  }
  sh.body.append(
    el('p', { class: 'small muted', text: t('Anyone who has the link can see this plan, with the names in it and on your roster, change both, and start a new plan. Stop the link when it has gone further than it should; then make a new one.') }),
    el('div', { class: 'row end' }, [
      el('button', { class: 'btn ghost danger', type: 'button', text: t('Stop the link'), onclick: async () => {
        if (!(await confirmBox(t('Stop the seating link? Nobody can open it any more. The plan stays in your saved plans.'), t('Stop the link'), true))) return;
        try { await stopLink(); sh.close(); toast(t('The link is stopped.')); redraw(); } catch (e) { toast(t('The link could not be stopped: {error}', { error: e.message || e }), true); }
      } }),
    ]),
  );
}

/** The sheet that makes the link from the open plan (saved first when it is not yet). */
export function makeSheet({ ensureSaved, redraw, title }) {
  const sh = sheet(t('Share this plan with a link'));
  const go = el('button', { class: 'btn', type: 'button', text: t('Make the link'), onclick: async () => {
    go.disabled = true;
    try {
      const rowId = await ensureSaved();
      await makeLink(rowId);
      sh.close();
      redraw();
      linkSheet({ openRowId: rowId, title, redraw });
    } catch (e) {
      go.disabled = false;
      toast(e.message || String(e), true);
    }
  } });
  sh.body.append(
    el('p', { text: t('Make one link to this plan and send it on WhatsApp. Whoever opens it sees this seating plan and nothing else of the app or of yours, with no sign-in. They can fill in seats, serving stations and the communion, and save, share or print the sheet.') }),
    el('p', { text: t('They can also change your roster and start a new, empty plan; they cannot change the layout. What they change comes into this plan and your roster here, a plan they start comes into your saved plans, and what you change goes to them.') }),
    el('p', { class: 'small muted', text: t('Anyone who has the link can see the plan, with the names in it and on your roster, and change both. Your roster is the one all your plans use. You can stop the link at any time.') }),
    el('div', { class: 'row end' }, [el('button', { class: 'btn ghost', type: 'button', text: t('Cancel'), onclick: () => sh.close() }), go]),
  );
}

/* ------------------------------------------------------------ the page the link opens */

/**
 * The page whoever has the link opens (#seat/<code>, app.js): only the plan
 * on the link, sent as it is changed; the minister's changes show in it as
 * they come. Nothing is kept on the device. One look or one send at a time.
 * show(container, data, onChange) draws the plan (seating.js openShared);
 * current() is the plan on the screen and roster() its roster; apply(data,
 * plan) puts a newer one there (data.roster the roster to show).
 */
export function openPage(container, code, { show, current, roster = () => [], apply, setPlace, setLang }) {
  let etag = '', data = null, base = null, sendT = null, pollT = null, busy = false, note = null, chosenLang = false;
  const pacing = pace();
  const status = el('span', { class: 'fill-status small muted', role: 'status' });
  const say = (text, cls = '') => { status.textContent = text; status.className = 'fill-status small ' + (cls || 'muted'); };
  let sentAt = null;
  const hhmm = d => d.toLocaleTimeString(lang() === 'af' ? 'af-ZA' : 'en-ZA', { hour: '2-digit', minute: '2-digit' });
  const sayDone = () => say(sentAt ? t('Saved at {time}.', { time: hhmm(sentAt) }) : t('Changes are saved for everyone with the link.'));

  const notice = make => {
    note = make;
    const [title, text, retry] = make();
    clear(container);
    container.append(el('div', { class: 'record fill-note' }, [
      el('div', { class: 'docbar' }, [el('h2', { text: title })]),
      el('p', { text }),
      retry ? el('div', { class: 'row' }, [el('button', { class: 'btn', type: 'button', text: t('Try again'), onclick: () => load() })]) : null,
    ]));
  };
  const stopped = () => {
    clearInterval(pollT); clearTimeout(sendT); sendT = null; data = null;
    notice(() => [t('This link was stopped'), t('Ask the minister who sent it for a new link.')]);
  };
  const draw = keepPlan => {
    note = null;
    if (setPlace) setPlace(data.name || '');
    show(container, data, { status, changed: onChange, newPlan: startNew, plan: keepPlan || null });
    sayDone();
  };

  function onChange() {
    pacing.stir();
    clearTimeout(sendT);
    say(t('Saving…'));
    sendT = setTimeout(send, SEND_AFTER);
  }

  async function load() {
    notice(() => [t('Seating plan'), t('Opening the seating plan…')]);
    let got;
    try { got = await Slot.fetch(code, ''); } catch (e) { notice(() => [t('Seating plan'), t('The seating plan could not be opened: {error}', { error: e.message || e }), true]); return; }
    if (got.gone) { stopped(); return; }
    if (got.missing) { notice(() => [t('Seating plan'), t('There is no seating plan on this link yet. Ask the minister who sent it to open his app once, then try again.'), true]); return; }
    ({ etag, data } = got);
    base = flatAll(data.plan, data.roster);
    if (!chosenLang && data.lang && setLang && data.lang !== lang()) setLang(data.lang);
    draw();
    clearInterval(pollT);
    pollT = setInterval(() => { if (document.visibilityState === 'visible' && pacing.due()) poll(); }, OPEN_POLL);
  }

  async function poll() {
    if (!data || busy || sendT) return;
    busy = true;
    let resend = false;
    try {
      let got;
      try { got = await Slot.fetch(code, etag); } catch (e) { return; }
      if (got.gone) { stopped(); return; }
      if (got.unchanged || got.missing) return;
      pacing.stir();
      if (got.data.rowId !== data.rowId) {   // the minister put another plan on the link
        ({ etag, data } = got);
        base = flatAll(data.plan, data.roster);
        sentAt = null;
        draw();
        toast(t('The link now shows another plan: {name}.', { name: [data.plan.date, data.plan.service].filter(Boolean).join(' · ') }));
        return;
      }
      const mine = flatAll(current(), roster());
      const merged = merge3(base, mine, flatAll(got.data.plan, got.data.roster));
      ({ etag, data } = got);
      base = flatAll(data.plan, data.roster);
      apply({ ...data, roster: rosterIn(merged) || data.roster }, unflat(merged, data.plan.layoutId));
      resend = !sameFlat(merged, base);
    } finally { busy = false; }
    if (resend) send();
  }

  async function send() {
    sendT = null;
    if (!data) return;
    if (busy) { sendT = setTimeout(send, 500); return; }
    busy = true;
    try {
      for (let round = 0; round < 4; round++) {
        const mine = flatAll(current(), roster());
        const theirs = flatAll(data.plan, data.roster);
        const merged = merge3(base, mine, theirs);
        const mergedRoster = rosterIn(merged) || data.roster;
        if (!sameFlat(merged, mine)) apply({ ...data, roster: mergedRoster }, unflat(merged, data.plan.layoutId));
        if (sameFlat(merged, theirs)) { base = merged; sayDone(); return; }
        const next = { ...data, roster: mergedRoster, plan: unflat(merged, data.plan.layoutId), by: 'guest', at: new Date().toISOString() };
        let tag;
        try { tag = await Slot.send(code, next, etag); } catch (e) { say(e.offline ? t('Not saved yet: no connection. It is saved once there is one.') : t('Not saved: {error}', { error: e.message || e }), 'warn'); sendT = setTimeout(send, 10000); return; }
        if (tag) { etag = tag; data = next; base = merged; sentAt = new Date(); sayDone(); return; }
        let got;
        try { got = await Slot.fetch(code, ''); } catch (e) { sendT = setTimeout(send, 10000); return; }
        if (got.gone) { stopped(); return; }
        if (got.missing || got.data.rowId !== data.rowId) { say(t('Not saved: the link now shows another plan.'), 'warn'); return; }
        ({ etag, data } = got);   // the base stays what was last agreed: their changes come in through the merge, ours stay
      }
      sendT = setTimeout(send, 3000);
    } finally { busy = false; }
  }

  /** A new, empty plan in place of the one on the link: the minister's devices keep it as a new saved plan, and the old one stays as it was. */
  async function startNew(plan) {
    if (!data) return false;
    clearTimeout(sendT); sendT = null;
    while (busy) await new Promise(r => setTimeout(r, 200));
    busy = true;
    say(t('Saving…'));
    try {
      const now = new Date().toISOString();
      const fresh = planOf({ ...plan, layoutId: data.plan.layoutId });
      const leaving = data.rowId;
      for (let round = 0; round < 4; round++) {
        if (data.rowId !== leaving) break;   // someone else moved the link meanwhile
        // the plan being left, with what was filled in here and not sent yet: the minister's app keeps it
        const last = merge3(base, flatAll(current(), roster()), flatAll(data.plan, data.roster));
        const prev = { rowId: data.rowId, made: data.made || '', plan: unflat(last, data.plan.layoutId) };
        const next = { ...data, rowId: newRowId(), made: 'guest', moved: now, prev, roster: rosterIn(last) || cleanRoster(roster()), plan: fresh, by: 'guest', at: now };
        let tag;
        try { tag = await Slot.send(code, next, etag); } catch (e) { say(e.offline ? t('The new plan could not be started: no connection.') : t('Not saved: {error}', { error: e.message || e }), 'warn'); return false; }
        if (tag) { etag = tag; data = next; base = flatAll(data.plan, data.roster); sentAt = new Date(); draw(); return true; }
        let got;
        try { got = await Slot.fetch(code, ''); } catch (e) { break; }
        if (got.gone) { stopped(); return false; }
        if (got.missing) break;
        ({ etag, data } = got);
      }
      say(t('The new plan could not be started. Try again in a moment.'), 'warn');
      return false;
    } finally { busy = false; }
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') { pacing.stir(); poll(); return; }
    if (data && sendT && !busy) { clearTimeout(sendT); send(); }
  });
  load();
  return {
    redraw() {
      chosenLang = true;
      if (!data) { if (note) notice(note); return; }
      draw(current());
    },
  };
}
