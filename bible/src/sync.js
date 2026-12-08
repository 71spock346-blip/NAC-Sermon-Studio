/*
 * Sync: keeps the person's PC and phone the same.
 *
 * Two ways to be the same device twice:
 *
 * With a code (since November 2026). On the first device "Turn on sync" makes
 * a code of 20 letters and numbers; the other device joins by typing or
 * scanning it. The code is the whole secret: a key is derived from it, every
 * part of the data is locked with that key (AES-GCM) before it leaves the
 * device, and the server (api/sync.js, a small function beside the app that
 * keeps blobs in Vercel Blob) only ever sees the locked bytes under a name
 * that is a hash of the code. It cannot read notes, keys or the Church's
 * texts, and nobody without the code can find or open them. Nobody can
 * recover a lost code either: when the minister's phone and laptop were
 * stolen (December 2026) everything the code locked went with them.
 *
 * Signed in (since December 2026, account.js). The person signs in with their
 * Google account or an email link, and the account is the sync: the same
 * parts, locked the same way, go to acct/<uid>/ on the server, under a token
 * Firebase gives each signed-in device. The key is not derived from a secret
 * the person must keep; the server made it once for the account and hands it
 * to every device that signs in, so a new device brings everything back with
 * nothing but the sign-in. "Sign out everywhere" has the server refuse every
 * token from before that moment: a lost device stops receiving anything and
 * signs itself out the next time it tries (kicked). The copy of a signed-in
 * account is readable by the server, unlike a code's; that is the trade.
 *
 * config says which: {code, …} or {account: uid, …}. A device that signs in
 * while it syncs with a code leaves the code sync (everything on the device
 * goes into the account instead).
 *
 * The data goes in parts (notes, preparations, settings, pasted text,
 * the Catechism text, the Guides, the theology Claude wrote, the altar
 * booklet, the seating, the choir, the reminders and the month plans), each
 * its own blob with an ETag. A sync
 * asks the server for each part "has it changed since the copy I saw?"; a
 * changed part is merged with the rows here (merge.js: newer wins, deletions
 * travel as markers) and, when this device holds anything the server lacks,
 * sent back with "only if it is still the copy I saw", so two devices writing
 * at once simply merge again. It runs when the app opens, a few seconds after
 * a change, when the app comes back to the front, and every few minutes.
 */
import { t } from './i18n.js';
import { toast } from './ui.js';
import { state, db, saveSetting, DEFAULT_SETTINGS, SECRET, DEVICE_ONLY, onChange, getCatechismText, applyRemoteSettings, applyRemoteList, applyRemoteTexts, applyRemoteCatechism, syncGet, syncPut, syncDel } from './store.js';
import { mergeCollection, mergeSettings, mergeSingle } from './merge.js';
import * as Cat from './catechism.js';
import * as Account from './account.js';

export const PARTS = ['notes', 'sermons', 'settings', 'texts', 'catechism', 'guides', 'theology', 'liturgy', 'seating', 'choir', 'reminders', 'plans', 'handbooks'];
const API = 'api/sync';
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';   // no 0, O, 1 or I: nothing to mistake when typing
const CODE_LENGTH = 20;
const MAX_PART = 4 * 1024 * 1024;   // the server takes 4.5 MB per request

let config = null;         // {code, carryKeys, enabledAt, lastAt} with a code; {account: uid, carryKeys, enabledAt, lastAt} signed in
let account = null;        // signed in: what the server last said of the account ({devices, validAfter, email, name}), and when (at)
let etags = {};            // part -> the ETag of the server copy this device last saw (and merged)
let dirty = {};            // part -> true while this device holds changes the server has not got
const gen = {};            // part -> a counter that moves on every local change, so a change made during a sync is not marked as sent
let cryptoKey = null, id = '';
let running = null, again = false, timer = null, timerAt = 0;
const status = { on: false, busy: false, lastAt: '', error: '', ready: false };
const watchers = new Set();

/* ---------------------------------------------------------------- status */

/** {on, busy, lastAt, error, ready, code, account, devices}: ready is true once the settings have been read from the database. */
export function getStatus() {
  return { ...status, code: config && config.code || '', account: config && config.account || '', devices: account ? account.devices : [], carryKeys: config ? config.carryKeys !== false : true };
}
export function isOn() { return !!config; }
/** '' when off, 'code' with a code, 'account' when signed in. */
export function mode() { return !config ? '' : config.account ? 'account' : 'code'; }
/** Does this device hold changes the server has not got? */
export function hasUnsent() { return Object.values(dirty).some(Boolean); }

/** fn(status) is called whenever the status changes; returns the function that stops the calls. */
export function onStatus(fn) { watchers.add(fn); return () => watchers.delete(fn); }
function notify() { const s = getStatus(); for (const fn of watchers) { try { fn(s); } catch (e) { console.error(e); } } }

/* ---------------------------------------------------------------- the code */

/** A fresh code: 20 characters from the alphabet, 100 bits, shown in groups of five. */
export function newCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(CODE_LENGTH));
  let s = '';
  for (const b of bytes) s += ALPHABET[b % 32];
  return s;
}

/** "ABCDE-FGHJK-…" for reading out and typing. */
export function formatCode(code) { return (code || '').replace(/(.{5})(?=.)/g, '$1-'); }

/** What the person typed, as a code: upper case, groups and spaces removed; null when it is not a code. */
export function parseCode(text) {
  const s = String(text || '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/0/g, 'O').replace(/1/g, 'I');
  // O and I are not in the alphabet, so a 0 or 1 someone typed cannot be meant: refuse rather than guess
  if (s.length !== CODE_LENGTH) return null;
  for (const c of s) if (!ALPHABET.includes(c)) return null;
  return s;
}

/** The link a QR code or a message carries: opening it on the other device offers to join. */
export function linkFor(code) {
  return `${location.origin}${location.pathname.replace(/[^/]*$/, '')}#sync/${code}`;
}

/** Signed in: the account's key, who the server says is signed in, and the devices seen, from GET api/sync?account. */
async function deriveAccount() {
  const dev = Account.thisDevice();
  const headers = dev ? { 'X-Sync-Device': dev.id, 'X-Sync-Device-Kind': dev.kind } : {};
  const r = await request(`${API}?account`, { cache: 'no-store', headers });
  if (!r.ok) throw await serverError(r);
  const info = await r.json();
  const raw = Uint8Array.from(atob(info.key || ''), c => c.charCodeAt(0));
  if (raw.length !== 32) throw new Error(t('The server sent no key for your account. Try again in a moment.'));
  cryptoKey = await crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
  account = { devices: Array.isArray(info.devices) ? info.devices : [], validAfter: info.validAfter || 0, email: info.email || '', name: info.name || '', at: Date.now() };
  notify();
}

const ACCOUNT_AGAIN_MS = 10 * 60 * 1000;   // the device list is asked for again at most this often

/** Asks the server again about the account (the devices seen), for the Settings screen. Quiet when it fails. */
export async function refreshAccount() {
  if (!config || !config.account) return;
  try { await deriveAccount(); } catch (e) { /* the status line says what is wrong */ }
}

async function derive(code) {
  const enc = new TextEncoder();
  const hash = await crypto.subtle.digest('SHA-256', enc.encode('nac-study-bible-sync-id-v1:' + code));
  id = [...new Uint8Array(hash)].map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
  const base = await crypto.subtle.importKey('raw', enc.encode(code), 'PBKDF2', false, ['deriveKey']);
  cryptoKey = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt: enc.encode('nac-study-bible-sync-key-v1'), iterations: 120000, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

/* ---------------------------------------------------------------- locking */

async function gzip(bytes, inflate) {
  if (typeof CompressionStream === 'undefined') return null;
  const s = inflate ? new DecompressionStream('gzip') : new CompressionStream('gzip');
  const w = s.writable.getWriter();
  w.write(bytes);
  w.close();
  return new Uint8Array(await new Response(s.readable).arrayBuffer());
}

/** JSON -> bytes: [1][flags][12-byte IV][AES-GCM ciphertext]; flag 1 = gzip. The part name is bound in, so a blob cannot be passed off as another part. */
async function seal(part, obj) {
  let plain = new TextEncoder().encode(JSON.stringify(obj));
  let flags = 0;
  const packed = await gzip(plain, false);
  if (packed && packed.length < plain.length) { plain = packed; flags |= 1; }
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(part) }, cryptoKey, plain));
  const out = new Uint8Array(14 + ct.length);
  out[0] = 1; out[1] = flags; out.set(iv, 2); out.set(ct, 14);
  return out;
}

async function open(part, bytes) {
  if (bytes.length < 15 || bytes[0] !== 1) throw new Error(t('The copy on the server is not in a form this app knows.'));
  const flags = bytes[1], iv = bytes.slice(2, 14), ct = bytes.slice(14);
  let plain;
  try {
    plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(part) }, cryptoKey, ct));
  } catch (e) {
    throw new Error(t('The copy on the server could not be unlocked with this code.'));
  }
  if (flags & 1) plain = await gzip(plain, true);
  return JSON.parse(new TextDecoder().decode(plain));
}

/* ---------------------------------------------------------------- the server */

async function serverError(r) {
  let body = null;
  try { body = await r.json(); } catch (e) { /* no JSON */ }
  const code = body && body.error;
  if (r.status === 503 && code === 'no-store') return new Error(t('The server has no storage for sync yet. It is switched on once in Vercel (see the setup steps); until then nothing can be sent.'));
  if (r.status === 413) return new Error(t('One part of your data is too big to send.'));
  if (r.status === 401 && code === 'signed-out') return Object.assign(new Error(t('This device was signed out of your account.')), { signedOut: true });
  if (r.status === 401) return Object.assign(new Error(t('The server could not check your sign-in. Try again in a moment.')), { retry: true });
  if (r.status === 503 && code === 'no-account') return new Error(t('Signing in is not switched on on the server yet.'));
  const e = new Error(t('The server answered {status}.', { status: r.status + (body && body.message ? ' ' + body.message : '') }));
  e.retry = r.status >= 500;   // a hiccup on the server or in the store: worth another go in a moment
  return e;
}

function partUrl(part) { return config && config.account ? `${API}?part=${part}` : `${API}?id=${id}&part=${part}`; }

/** fetch(), with the account's token when this device is signed in. Throws a TypeError offline, as fetch does; {signedOut} when Firebase no longer holds the sign-in here. */
async function request(url, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  if (config && config.account) {
    const token = await Account.token();
    if (!token) throw Object.assign(new Error(t('This device was signed out of your account.')), { signedOut: true });
    headers.Authorization = 'Bearer ' + token;
  }
  return fetch(url, { ...opts, headers });
}

/*
 * Which copy of a part the server holds travels in X-Sync-Etag and goes back
 * in X-Sync-If-Match / X-Sync-If-None-Match, headers of the app's own: Vercel's
 * network may change a standard ETag on its way here, and a changed one never
 * matches again, so every write was refused as a conflict.
 */
function bare(v) { return String(v || '').trim().replace(/^W\//, ''); }
function etagOf(r) { return bare(r.headers.get('X-Sync-Etag') || r.headers.get('ETag')); }

/** {unchanged} when the server copy is the one we saw, {missing} when there is none, else {etag, data}. */
async function fetchPart(part) {
  const headers = {};
  if (etags[part]) headers['X-Sync-If-None-Match'] = etags[part];
  const r = await request(partUrl(part), { cache: 'no-store', headers });
  if (r.status === 304) return { unchanged: true };
  if (r.status === 404) return { missing: true };
  if (r.status === 410) throw Object.assign(new Error('gone'), { gone: true });
  if (!r.ok) throw await serverError(r);
  const etag = etagOf(r);
  // without it the next write could only be "create", which the server refuses for a part that exists, round after round
  if (!etag) throw Object.assign(new Error(t('The server sent a copy without saying which one it is. Try again in a moment.')), { retry: true });
  const data = await open(part, new Uint8Array(await r.arrayBuffer()));
  return { etag, data };
}

/** Sends a part; with an etag only if the server copy is still that one, without one only if there is none yet. Returns the new etag, or null when someone wrote first. */
async function sendPart(part, obj, etag) {
  const body = await seal(part, obj);
  if (body.length > MAX_PART) throw new Error(t('Too big to sync: {part} ({mb} MB). It stays on this device.', { part: partName(part), mb: (body.length / 1048576).toFixed(1) }));
  const headers = { 'Content-Type': 'application/octet-stream' };
  if (etag) headers['X-Sync-If-Match'] = etag; else headers['X-Sync-If-None-Match'] = '*';
  const r = await request(partUrl(part), { method: 'PUT', cache: 'no-store', headers, body });
  if (r.status === 412 || r.status === 409) return null;
  if (!r.ok) throw await serverError(r);
  const out = await r.json().catch(() => ({}));
  return bare(out.etag) || etagOf(r);
}

function partName(part) {
  return { notes: t('notes|part'), sermons: t('preparations|part'), settings: t('settings|part'), texts: t('pasted chapters|part'), catechism: t('Catechism text|part'), guides: t('Guides|part'), theology: t('theology|part'), liturgy: t('altar booklet|part'), seating: t('seating plans|part'), choir: t('choir programmes|part'), handbooks: t('handbooks|part') }[part] || part;
}

/* ---------------------------------------------------------------- the parts */

/** The settings that travel: not the ones that belong to this screen, and the keys only when the person wants them to. */
function syncedKeys() {
  return Object.keys(DEFAULT_SETTINGS).filter(k => !DEVICE_ONLY.has(k) && (config.carryKeys !== false || !SECRET.has(k)));
}

/** This device's copy of a part, in the form that is locked and sent. */
async function localPayload(part) {
  switch (part) {
    case 'notes': return { v: 1, items: state.notes, deleted: state.deleted.notes };
    case 'sermons': return { v: 1, items: state.sermons, deleted: state.deleted.sermons };
    case 'guides': return { v: 1, items: state.guides, deleted: state.deleted.guides };
    case 'theology': return { v: 1, items: state.theology, deleted: state.deleted.theology };
    case 'liturgy': return { v: 1, items: state.liturgy, deleted: state.deleted.liturgy };
    case 'seating': return { v: 1, items: state.seating, deleted: state.deleted.seating };
    case 'choir': return { v: 1, items: state.choir, deleted: state.deleted.choir };
    case 'reminders': return { v: 1, items: state.reminders, deleted: state.deleted.reminders };
    case 'plans': return { v: 1, items: state.plans, deleted: state.deleted.plans };
    case 'handbooks': return { v: 1, items: state.handbooks, deleted: state.deleted.handbooks };
    case 'texts': return { v: 1, items: await db.all('texts'), deleted: state.deleted.texts };
    case 'settings': {
      const rows = {};
      for (const k of syncedKeys()) if (k in state.settingsAt) rows[k] = { value: state.settings[k], at: state.settingsAt[k] || '' };
      return { v: 1, rows };
    }
    case 'catechism': {
      const meta = state.catechism;
      return { v: 1, at: meta ? meta.loadedAt || '' : state.deleted.catechism || '', meta: meta || null, sections: meta ? await getCatechismText() : null };
    }
  }
  throw new Error('unknown part ' + part);
}

const STAMP = { notes: r => r.updated || '', sermons: r => r.updated || '', guides: r => r.loadedAt || '', texts: r => r.at || '', theology: r => r.updated || '', liturgy: r => r.updated || r.loadedAt || '', seating: r => r.updated || '', choir: r => r.updated || '', reminders: r => r.updated || '', plans: r => r.updated || '', handbooks: r => r.loadedAt || '' };
const KEY = { notes: r => r.id, sermons: r => r.id, guides: r => r.id, texts: r => r.key, theology: r => r.id, liturgy: r => r.id, seating: r => r.id, choir: r => r.id, reminders: r => r.id, plans: r => r.id, handbooks: r => r.id };

/**
 * Merges the server copy into this device and says what must go back:
 * {changed: did this device change, upload: the payload to send or null}.
 */
async function mergeIn(part, local, remote) {
  if (part === 'settings') {
    const m = mergeSettings(local, remote, DEFAULT_SETTINGS);
    // a row for a key this device does not carry (the keys, when "carry my keys" is off here) is not taken, but stays on the server for the devices that do
    const keep = new Set(syncedKeys());
    const put = m.put.filter(r => keep.has(r.key));
    if (put.length) await applyRemoteSettings(put);
    const rows = Object.fromEntries(Object.entries(m.rows).filter(([k]) => !DEVICE_ONLY.has(k)));
    return { changed: put.length > 0, upload: m.remoteDiffers ? { v: 1, rows } : null };
  }
  if (part === 'catechism') {
    const which = mergeSingle({ at: local.at, present: !!local.sections }, { at: remote.at, present: !!remote.sections });
    if (which === 'remote') {
      await applyRemoteCatechism(remote.meta, remote.sections, remote.at);
      Cat.forgetText();
    }
    return { changed: which === 'remote', upload: which === 'local' ? local : null };
  }
  const m = mergeCollection(local, remote, { key: KEY[part], stamp: STAMP[part] });
  const changed = m.put.length > 0 || m.remove.length > 0 || JSON.stringify(m.deleted) !== JSON.stringify(local.deleted || {});
  if (changed) {
    if (part === 'texts') await applyRemoteTexts(m.put, m.remove, m.deleted);
    else await applyRemoteList(part, m.put, m.remove, m.deleted);
  }
  return { changed, upload: m.remoteDiffers ? { v: 1, items: m.items, deleted: m.deleted } : null };
}

/**
 * One part, once: fetch, merge, send. Returns 'conflict' when the server
 * changed under us (the caller goes again), 'changed' when this device took
 * something new, or '' when there was nothing to do.
 */
async function syncPart(part) {
  const g = gen[part] || 0;
  const got = await fetchPart(part);
  if (got.unchanged && !dirty[part]) return '';
  let result = '';
  if (got.unchanged || got.missing) {
    // the server has what we last merged (or nothing): our copy is the whole truth
    const etag = await sendPart(part, await localPayload(part), got.missing ? '' : etags[part]);
    if (!etag) return 'conflict';
    etags[part] = etag;
  } else {
    const local = await localPayload(part);
    const m = await mergeIn(part, local, got.data);
    if (m.changed) result = 'changed';
    if (m.upload || dirty[part]) {
      const etag = await sendPart(part, m.upload || await localPayload(part), got.etag);
      if (!etag) return 'conflict';
      etags[part] = etag;
    } else {
      etags[part] = got.etag;
    }
  }
  if ((gen[part] || 0) === g) dirty[part] = false;
  return result;
}

async function pass() {
  // every part finishes before the pass is judged, so no request of this run is still under way when the next one starts
  const settled = await Promise.allSettled(PARTS.map(p => syncPart(p).catch(e => { if (e && typeof e === 'object') e.part = p; throw e; })));
  const failed = settled.filter(s => s.status === 'rejected').map(s => s.reason);
  if (failed.length) throw failed.find(e => e && e.gone) || failed.find(e => !(e && e.retry)) || failed[0];
  const results = settled.map(s => s.value);
  return { conflict: results.includes('conflict'), changed: PARTS.filter((p, i) => results[i] === 'changed') };
}

const wait = ms => new Promise(r => setTimeout(r, ms));

async function run() {
  status.busy = true; status.error = '';
  notify();
  const changed = new Set();
  try {
    if (config.account) { if (!cryptoKey || !account || Date.now() - account.at > ACCOUNT_AGAIN_MS) await deriveAccount(); }
    else if (!cryptoKey) await derive(config.code);
    for (let round = 0; round < 4; round++) {
      let r;
      try {
        r = await pass();
      } catch (e) {
        if (e && e.retry && round < 3) { await wait(1000 * (round + 1)); continue; }   // a hiccup: try again in a moment
        throw e;
      }
      r.changed.forEach(p => changed.add(p));
      if (!r.conflict) break;
      if (round === 3) throw new Error(t('Another device kept writing at the same time. Try again in a moment.'));
      await wait(300 + Math.random() * 700);   // two devices that collided do not go again in step
    }
    status.lastAt = new Date().toISOString();
    config.lastAt = status.lastAt;
    await saveConfig();
  } catch (e) {
    if (e && e.gone) {
      // another device deleted the copy on the server: this device stops, and keeps what it has
      await disable();
      toast(t('The copy on the server was deleted from another device, so sync is off here. Everything on this device stays.'), true);
      return changed;
    }
    if (e && e.signedOut) { await kicked(); return changed; }
    status.error = e.message || String(e);
    if (!(e instanceof TypeError)) console.warn('sync', e);   // a TypeError is the network being away: nothing to log
    if (e instanceof TypeError) status.error = t('No connection. The app syncs when it is back.');
  } finally {
    await syncPut('etags', etags).catch(() => {});
    await syncPut('dirty', dirty).catch(() => {});
    status.busy = false;
    notify();
  }
  if (changed.size) document.dispatchEvent(new CustomEvent('sb-sync', { detail: { parts: [...changed] } }));
  return changed;
}

/** Runs a sync now, or queues one after the sync in progress. Resolves when done; never throws (the status carries the error). */
export function syncNow() {
  if (!config) return Promise.resolve(new Set());
  clearTimeout(timer); timer = null;
  if (running) { again = true; return running; }
  running = run().finally(() => {
    running = null;
    if (again) { again = false; schedule(500); }
  });
  return running;
}

/** Runs a sync in `ms` from now, unless one is already due sooner. */
function schedule(ms) {
  if (!config) return;
  const at = Date.now() + ms;
  if (timer && timerAt <= at) return;
  clearTimeout(timer);
  timerAt = at;
  timer = setTimeout(() => { timer = null; syncNow(); }, ms);
}

/* ---------------------------------------------------------------- turning on and off */

async function saveConfig() { await syncPut('config', config); }

/** Reads this device's sync settings. Called once at start, before start(). */
export async function init() {
  const [c, e, d] = await Promise.all([syncGet('config'), syncGet('etags'), syncGet('dirty')]);
  config = c && (c.code || c.account) ? c : null;
  etags = (e && typeof e === 'object') ? e : {};
  dirty = (d && typeof d === 'object') ? d : {};
  const me = Account.user();
  if (me && (!config || config.account !== me.uid)) {
    // signed in here, but the sync is not this account's (its row was lost, or a code's): the account takes over, and everything on the device goes into it
    config = { account: me.uid, carryKeys: config ? config.carryKeys !== false : true, enabledAt: new Date().toISOString(), lastAt: '' };
    etags = {};
    dirty = Object.fromEntries(PARTS.map(p => [p, true]));
    await Promise.all([saveConfig(), syncPut('etags', etags), syncPut('dirty', dirty)]);
  } else if (!me && config && config.account) {
    // the account was signed out here: nothing syncs until a sign-in; everything on the device stays
    config = null;
    etags = {}; dirty = {};
    await Promise.all([syncDel('config'), syncDel('etags'), syncDel('dirty')]);
  }
  status.on = !!config;
  status.lastAt = config ? config.lastAt || '' : '';
  status.ready = true;
  notify();
}

/** Watches for changes and the app's comings and goings, and runs the first sync. */
export function start() {
  onChange((part, opts) => {
    if (!config || !PARTS.includes(part)) return;
    dirty[part] = true;
    gen[part] = (gen[part] || 0) + 1;
    syncPut('dirty', dirty).catch(() => {});
    schedule(opts && opts.lazy ? 60000 : 2500);
  });
  document.addEventListener('visibilitychange', () => {
    if (!config) return;
    if (document.visibilityState === 'visible') {
      const last = status.lastAt ? Date.parse(status.lastAt) : 0;
      if (Date.now() - last > 60000) schedule(300);
    } else if (Object.values(dirty).some(Boolean)) {
      schedule(0);
    }
  });
  window.addEventListener('online', () => schedule(500));
  Account.onStatus(s => { if (!s.user && config && config.account) disable(); });   // signed out here (by hand, or Firebase lost the session): the account's sync stops, the device keeps what it has
  setInterval(() => { if (config && document.visibilityState === 'visible' && !running && !timer) syncNow(); }, 5 * 60 * 1000);
  if (config) schedule(700);
}

/**
 * The server refused this device's sign-in: "Sign out everywhere" was used,
 * or Firebase no longer holds the session here. The sync stops and the
 * device signs out; everything on it stays, and merges back into the account
 * at the next sign-in, so nothing written offline is lost.
 */
async function kicked() {
  await disable();
  await Account.signOut().catch(() => {});
  await saveSetting('signinAsked', '').catch(() => {});   // the next start asks for the sign-in again (signin.js offerAtStart)
  toast(t('This device was signed out of your account. Everything on it stays. Sign in again under Settings → Your account to carry on.'), true);
}

/** Does the server hold anything under this code? Used before joining, so a mistyped code is caught. */
export async function probe(code) {
  await derive(code);
  const r = await fetch(`${API}?id=${id}&part=settings`, { cache: 'no-store' });
  if (r.status === 404 || r.status === 410) return false;
  if (!r.ok) throw await serverError(r);
  return true;
}

/** Turns sync on with a new code (the first device) or with the code of another device (join). Everything here merges with what is on the server. */
export async function enable(code, { carryKeys = true } = {}) {
  if (config && config.account) throw new Error(t('You are signed in: your account keeps your devices the same, so a code is not needed.'));
  config = { code, carryKeys, enabledAt: new Date().toISOString(), lastAt: '' };
  account = null;
  etags = {};
  dirty = Object.fromEntries(PARTS.map(p => [p, true]));
  cryptoKey = null;
  status.on = true; status.lastAt = ''; status.error = '';
  await saveConfig();
  await syncPut('etags', etags);
  await syncPut('dirty', dirty);
  notify();
  await syncNow();
  if (status.error) {
    // the first sync failed: do not leave a half-joined device behind
    const msg = status.error;
    await disable();
    throw new Error(msg);
  }
}

/**
 * The account signed in here (account.js) becomes this device's sync: a code
 * sync stops, and everything on the device merges with the account's copy on
 * the server (newer wins, nothing is lost), as a join with a code does.
 */
export async function enableAccount(uid) {
  if (config && config.code) await disable();
  config = { account: uid, carryKeys: true, enabledAt: new Date().toISOString(), lastAt: '' };
  etags = {};
  dirty = Object.fromEntries(PARTS.map(p => [p, true]));
  cryptoKey = null; account = null;
  status.on = true; status.lastAt = ''; status.error = '';
  await saveConfig();
  await syncPut('etags', etags);
  await syncPut('dirty', dirty);
  notify();
  await syncNow();
  if (!config) throw new Error(t('This device was signed out of your account.'));   // the server refused the sign-in at once (kicked)
  if (status.error) {
    // the first sync failed: do not leave a half-joined device behind
    const msg = status.error;
    await disable();
    throw new Error(msg);
  }
}

/**
 * Every device of the account, this one too, has to sign in again: from now
 * on the server refuses every token from an earlier sign-in. A lost device
 * stops receiving anything and signs itself out the next time it is online.
 * This device's last changes go up first; then it signs out, keeping its
 * copy.
 */
export async function signOutEverywhere() {
  if (!config || !config.account) return;
  await syncNow();
  if (status.error) throw new Error(status.error);
  const r = await request(`${API}?account=signout`, { method: 'POST', cache: 'no-store' });
  if (!r.ok) throw await serverError(r);
  await disable();
  await Account.signOut();
}

/** Deletes the account's copy on the server and signs every device out, this one too. What is on each device stays there. */
export async function deleteAccountCopy() {
  if (!config || !config.account) return;
  const r = await request(`${API}?account`, { method: 'DELETE', cache: 'no-store' });
  if (!r.ok) throw await serverError(r);
  await disable();
  await Account.signOut();
}

/** Whether the keys travel from this device, and whether it takes them from the server. */
export async function setCarryKeys(on) {
  if (!config) return;
  config.carryKeys = !!on;
  await saveConfig();
  dirty.settings = true;
  gen.settings = (gen.settings || 0) + 1;
  await syncPut('dirty', dirty);
  notify();
  schedule(300);
}

/** Stops syncing on this device. Everything on the device stays; the copy on the server stays for the other devices. */
export async function disable() {
  clearTimeout(timer); timer = null;
  config = null; cryptoKey = null; id = ''; account = null;
  etags = {}; dirty = {};
  status.on = false; status.lastAt = ''; status.error = ''; status.busy = false;
  await Promise.all([syncDel('config'), syncDel('etags'), syncDel('dirty')]);
  notify();
}

/** Deletes the copy on the server and stops syncing here. The other devices keep what they have and stop finding anything to sync with. */
export async function deleteRemote() {
  if (!config) return;
  if (config.account) return deleteAccountCopy();
  if (!cryptoKey) await derive(config.code);
  const r = await fetch(`${API}?id=${id}`, { method: 'DELETE', cache: 'no-store' });
  if (!r.ok) throw await serverError(r);
  await disable();
}

/** Counts for the status line: what this device holds that travels. */
export function summary() {
  return { notes: state.notes.length, sermons: state.sermons.length, guides: state.guides.length, liturgy: state.liturgy.length, handbooks: state.handbooks.length, seating: state.seating.length, choir: state.choir.length, catechism: !!state.catechism, texts: Object.values(state.texts).reduce((n, s) => n + s.size, 0) };
}
