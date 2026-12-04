/*
 * The sync server: a locker for the parts that src/sync.js sends.
 *
 * It runs as a Vercel function beside the app (bible/api/ -> /api/sync) and
 * keeps each part as a private blob in Vercel Blob. There are two ways in:
 *
 * With a code (since November 2026): the parts sit under sync/<id>/<part>.bin,
 * where <id> is a hash of the person's sync code. They are locked (encrypted)
 * on the device with a key made from the code before they get here, so this
 * code and the store only ever hold bytes nobody can read without the code.
 *
 *   GET    /api/sync?id=<id>&part=<part>   the part's bytes, its version in X-Sync-Etag;
 *                                          X-Sync-If-None-Match: <etag> -> 304; 404 when none
 *   PUT    /api/sync?id=<id>&part=<part>   stores the bytes; X-Sync-If-Match: <etag>
 *                                          writes only over that copy (else 412),
 *                                          X-Sync-If-None-Match: * only when there is none (else 409)
 *   DELETE /api/sync?id=<id>               removes every part under the id and
 *                                          leaves a marker: a GET for a part now
 *                                          answers 410, so the other devices stop
 *                                          (a PUT with X-Sync-If-None-Match: * clears it)
 *
 * Signed in (since December 2026): the request carries
 * `Authorization: Bearer <Firebase ID token>` and no id. The token is checked
 * here against Google's published keys (verifyIdToken below: the signature,
 * the project, the times), and the account's parts sit under acct/<uid>/.
 * They are locked on the device too, but with a key this server made for the
 * account the first time it was asked (acct/<uid>/key.bin, 32 random bytes)
 * and hands to every device that signs in as that account: that is what lets
 * a new device bring everything back with nothing but the sign-in. It also
 * means this function, and the store behind it, can read an account's copy;
 * the code-locked copies it cannot. The account's copy therefore holds what
 * the person's own devices hold, nothing more, and only a signed-in device
 * of that account ever receives it.
 *
 *   GET    /api/sync?account            who is signed in, the account's key, when every
 *                                       device was last signed out, and the devices seen
 *                                       (X-Sync-Device: an id of the device, X-Sync-Device-Kind:
 *                                       tablet, phone, pc …, noted here so the person can see
 *                                       which devices use the account)
 *   POST   /api/sync?account=signout    "sign out everywhere": from now on only a token from a
 *                                       sign-in newer than this moment is accepted; every
 *                                       device, this one too, has to sign in again
 *   DELETE /api/sync?account            removes the account's copy and signs every device out
 *   GET/PUT /api/sync?part=<part>       the parts, as with a code, under acct/<uid>/
 *
 * A token from a sign-in older than the last "sign out everywhere" is
 * answered with 401 {error: 'signed-out'}: that device stops syncing and asks
 * the person to sign in again (sync.js). An unreadable or expired token gets
 * 401 {error: 'bad-token'}.
 *
 * The version travels in headers of the app's own (X-Sync-…), not in ETag,
 * If-Match and If-None-Match: Vercel's network in front of the function may
 * change a standard ETag on its way to the browser, and a changed ETag sent
 * back in If-Match never matches, so every write from that device was turned
 * away as a conflict. The standard headers are still read, with a weak W/
 * taken off, for a copy of the app from before this change.
 *
 * Reading a blob is tried three times when the store answers with a server
 * error, which it sometimes does when many parts come at once; the SDK's
 * other calls retry on their own.
 *
 * The store is Vercel Blob when a Blob store is connected to the project.
 * Vercel now connects a store by setting BLOB_STORE_ID, and the SDK signs
 * each call with the deployment's own short-lived OIDC token; an older
 * connection sets BLOB_READ_WRITE_TOKEN instead. Either is enough.
 * tools/dev_server.mjs sets SYNC_MEMORY_STORE to keep the parts in memory for
 * local tries, and SYNC_FAKE_AUTH so a made-up token (fake.<claims>.sig) counts
 * as signed in there; the fake is honoured only with the memory store, never
 * with a real one. Without any store the function answers 503
 * {error: 'no-store'} and the app says the storage still has to be switched on.
 */
import { put, get, head, del, list, BlobNotFoundError } from '@vercel/blob';
import { createPublicKey, verify, randomBytes } from 'node:crypto';
import { ACCOUNT } from '../src/account-config.js';

const ID = /^[0-9a-f]{32}$/;
const UID = /^[A-Za-z0-9_-]{1,128}$/;
const PART = /^[a-z]{3,20}$/;
const DEVICE = /^[0-9a-f]{8,32}$/;
const KIND = /^[a-z-]{1,20}$/;
const MAX_BYTES = 4 * 1024 * 1024;
const RETRY_MS = [200, 600];
const MAX_DEVICES = 20;
const SEEN_AGAIN_MS = 6 * 3600 * 1000;   // a device is noted again at most this often
const META_CACHE_MS = 15000;              // an account's meta is read from the store at most this often in one warm function

function send(res, status, body, headers) {
  res.statusCode = status;
  res.setHeader('Cache-Control', 'no-store');
  for (const [k, v] of Object.entries(headers || {})) res.setHeader(k, v);
  if (body === undefined || body === null) { res.end(); return; }
  if (Buffer.isBuffer(body)) { res.setHeader('Content-Type', 'application/octet-stream'); res.setHeader('Content-Length', String(body.length)); res.end(body); return; }
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(body));
}

/** The version headers of a reply: the app reads X-Sync-Etag; ETag stays for a copy of the app from before. */
function versionHeaders(etag) { return { 'X-Sync-Etag': etag, ETag: etag }; }

/** An ETag as the store wrote it: a weak W/ that something on the way added is taken off. */
function bare(v) { return String(v || '').trim().replace(/^W\//, ''); }

/** The request body as a Buffer: Vercel has usually read it already (req.body), a plain Node server has not. */
async function readBody(req) {
  const given = req.body;
  if (Buffer.isBuffer(given)) return given;
  if (given instanceof Uint8Array) return Buffer.from(given);
  if (typeof given === 'string') return Buffer.from(given, 'utf8');
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > MAX_BYTES + 1024) throw Object.assign(new Error('too big'), { status: 413 });
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}

function isConflict(e) {
  const name = e && e.name || '';
  const msg = e && e.message || '';
  return name === 'BlobPreconditionFailedError' || /precondition/i.test(msg) || /already exists/i.test(msg);
}

/** A server error from the store or a dropped connection: worth another try. */
function isPassing(e) {
  const msg = String(e && e.message || e || '');
  return /\b5\d\d\b/.test(msg) || /fetch failed|ECONNRESET|ETIMEDOUT|socket|terminated/i.test(msg);
}

async function tryAgain(fn) {
  for (let i = 0; ; i++) {
    try { return await fn(); }
    catch (e) {
      if (i >= RETRY_MS.length || !isPassing(e)) throw e;
      await new Promise(r => setTimeout(r, RETRY_MS[i]));
    }
  }
}

/* ---- the two stores: Vercel Blob, and memory for a local server ---- */

const blobStore = {
  async get(path, ifNoneMatch) {
    const r = await tryAgain(() => get(path, { access: 'private', useCache: false, ...(ifNoneMatch ? { ifNoneMatch } : {}) }));
    if (!r) return null;
    if (r.statusCode === 304) return { unchanged: true };
    return { etag: bare(r.blob.etag), body: Buffer.from(await new Response(r.stream).arrayBuffer()) };
  },
  async exists(path) {
    try { await head(path); return true; }
    catch (e) {
      if (e instanceof BlobNotFoundError || (e && e.name === 'BlobNotFoundError') || /does not exist|not found/i.test(e && e.message || '')) return false;
      throw e;
    }
  },
  async put(path, body, { ifMatch, createOnly }) {
    try {
      const r = await put(path, body, {
        access: 'private', addRandomSuffix: false, contentType: 'application/octet-stream',
        ...(ifMatch ? { ifMatch } : { allowOverwrite: !createOnly }),
      });
      return { etag: bare(r.etag) };
    } catch (e) {
      if (isConflict(e)) return { conflict: true };
      throw e;
    }
  },
  async deleteAll(prefix) {
    let cursor, n = 0;
    do {
      const r = await list({ prefix, cursor, limit: 100 });
      if (r.blobs.length) { await del(r.blobs.map(b => b.url)); n += r.blobs.length; }
      cursor = r.cursor;
    } while (cursor);
    return n;
  },
};

const memory = globalThis.__syncMemory || (globalThis.__syncMemory = new Map());
const memoryStore = {
  async get(path, ifNoneMatch) {
    const row = memory.get(path);
    if (!row) return null;
    if (ifNoneMatch && ifNoneMatch === row.etag) return { unchanged: true };
    return { etag: row.etag, body: row.body };
  },
  async exists(path) { return memory.has(path); },
  async put(path, body, { ifMatch, createOnly }) {
    const row = memory.get(path);
    if (ifMatch && (!row || row.etag !== ifMatch)) return { conflict: true };
    if (createOnly && row) return { conflict: true };
    const etag = '"' + (Date.now().toString(36) + Math.random().toString(36).slice(2, 10)) + '"';
    memory.set(path, { etag, body });
    return { etag };
  },
  async deleteAll(prefix) {
    let n = 0;
    for (const k of [...memory.keys()]) if (k.startsWith(prefix)) { memory.delete(k); n++; }
    return n;
  },
};

function storeFor() {
  if (process.env.BLOB_STORE_ID || process.env.BLOB_READ_WRITE_TOKEN) return blobStore;
  if (process.env.SYNC_MEMORY_STORE) return memoryStore;
  return null;
}

/* ---- the sign-in: checking a Firebase ID token here, without Firebase's own server library ---- */

const CERTS_URL = 'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
let certs = { keys: null, until: 0 };

/** Google's current public keys for ID tokens, {kid: certificate}, kept as long as Google's Cache-Control says. */
async function googleCerts(fresh) {
  if (!fresh && certs.keys && Date.now() < certs.until) return certs.keys;
  const r = await fetch(CERTS_URL);
  if (!r.ok) throw new Error('certs ' + r.status);
  const keys = await r.json();
  const m = /max-age=(\d+)/.exec(r.headers.get('cache-control') || '');
  certs = { keys, until: Date.now() + Math.max(60, (m ? Number(m[1]) : 3600) - 60) * 1000 };
  return keys;
}

const fromB64url = s => Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64');
const badToken = () => Object.assign(new Error('bad token'), { status: 401 });

/** A fake is honoured only on a local server with the memory store, never beside a real store. */
function fakeAuth() { return !!(process.env.SYNC_FAKE_AUTH && process.env.SYNC_MEMORY_STORE && !process.env.BLOB_STORE_ID && !process.env.BLOB_READ_WRITE_TOKEN); }

/** Is a sign-in set up at all? (account-config.js, or the local fake) */
function accountReady() { return fakeAuth() || !!(ACCOUNT.enabled && ACCOUNT.projectId); }

/**
 * Checks a Firebase ID token as Firebase's own documentation lists it: RS256,
 * signed with the key named in its header among Google's published keys,
 * made for this project (aud and iss), not expired, issued and authenticated
 * in the past, with a uid. Returns {uid, email, name, authTime, provider}.
 * `opts.certs` and `opts.projectId` let a test bring its own.
 */
export async function verifyIdToken(token, opts = {}) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) throw badToken();
  let header = null, payload;
  const fake = !opts.certs && fakeAuth() && parts[0] === 'fake' && parts[2] === 'sig';   // fake.<claims>.sig from tools/dev_server.mjs and the browser checks
  try {
    if (!fake) header = JSON.parse(fromB64url(parts[0]).toString('utf8'));
    payload = JSON.parse(fromB64url(parts[1]).toString('utf8'));
  } catch (e) { throw badToken(); }
  if (!payload || typeof payload !== 'object') throw badToken();
  if (!fake) {
    if (!header || header.alg !== 'RS256' || typeof header.kid !== 'string') throw badToken();
    let keys = opts.certs || await googleCerts(false);
    if (!keys[header.kid] && !opts.certs) keys = await googleCerts(true);   // the keys rolled over since they were fetched
    const pem = keys[header.kid];
    if (!pem) throw badToken();
    let ok = false;
    try { ok = verify('RSA-SHA256', Buffer.from(parts[0] + '.' + parts[1]), createPublicKey(pem), fromB64url(parts[2])); } catch (e) { ok = false; }
    if (!ok) throw badToken();
    const projectId = opts.projectId || ACCOUNT.projectId;
    if (!projectId || payload.aud !== projectId || payload.iss !== `https://securetoken.google.com/${projectId}`) throw badToken();
  }
  const now = Math.floor(Date.now() / 1000);
  const n = v => (typeof v === 'number' && Number.isFinite(v) ? v : NaN);
  if (!(n(payload.exp) > now)) throw badToken();
  if (!(n(payload.iat) <= now + 300)) throw badToken();
  if (!(n(payload.auth_time) <= now + 300)) throw badToken();
  if (typeof payload.sub !== 'string' || !UID.test(payload.sub)) throw badToken();
  return {
    uid: payload.sub,
    email: typeof payload.email === 'string' ? payload.email.slice(0, 200) : '',
    name: typeof payload.name === 'string' ? payload.name.slice(0, 100) : '',
    authTime: n(payload.auth_time),
    provider: payload.firebase && typeof payload.firebase.sign_in_provider === 'string' ? payload.firebase.sign_in_provider : '',
  };
}

/* ---- an account's meta: when every device was signed out, and the devices seen ---- */

const metaCache = new Map();   // uid -> {meta, at}

async function readMeta(store, uid, prefix) {
  const c = metaCache.get(uid);
  if (c && Date.now() - c.at < META_CACHE_MS) return c.meta;
  let meta = null;
  const r = await store.get(prefix + 'meta.json');
  if (r && r.body) { try { meta = JSON.parse(r.body.toString('utf8')); } catch (e) { meta = null; } }
  if (!meta || typeof meta !== 'object') meta = { v: 1, validAfter: 0, devices: {} };
  if (typeof meta.validAfter !== 'number') meta.validAfter = 0;
  if (!meta.devices || typeof meta.devices !== 'object') meta.devices = {};
  metaCache.set(uid, { meta, at: Date.now() });
  return meta;
}

async function writeMeta(store, uid, prefix, meta) {
  await store.put(prefix + 'meta.json', Buffer.from(JSON.stringify(meta)), {});
  metaCache.set(uid, { meta, at: Date.now() });
}

/** The account's key, made once (32 random bytes) and read from then on. */
async function accountKey(store, prefix) {
  const path = prefix + 'key.bin';
  let r = await store.get(path);
  if (!r) {
    const made = await store.put(path, randomBytes(32), { createOnly: true });
    if (made.conflict) r = await store.get(path);   // another device of the account made it first
    else r = await store.get(path);
  }
  if (!r || !r.body || r.body.length !== 32) throw new Error('key');
  return r.body.toString('base64');
}

/** The devices seen, newest first, for the Settings screen; `me` marks the device asking. */
function deviceList(meta, me) {
  return Object.entries(meta.devices)
    .map(([id, d]) => ({ id, kind: d.kind || 'other', seen: d.seen || '', me: id === me }))
    .sort((a, b) => b.seen.localeCompare(a.seen));
}

/* ---- one part: the same for a code and for an account ---- */

async function partRequest(req, res, method, h, store, path, gone) {
  const ifMatch = bare(h['x-sync-if-match'] || h['if-match']);
  const ifNoneMatch = String(h['x-sync-if-none-match'] || h['if-none-match'] || '').trim();
  if (method === 'GET' || method === 'HEAD') {
    const r = await store.get(path, ifNoneMatch === '*' ? '' : bare(ifNoneMatch));
    if (!r) return send(res, (gone && await store.exists(gone)) ? 410 : 404, { error: 'none' });
    if (r.unchanged) return send(res, 304, null);
    return send(res, 200, method === 'HEAD' ? null : r.body, versionHeaders(r.etag));
  }
  if (method === 'PUT') {
    const body = await readBody(req);
    if (!body.length) return send(res, 400, { error: 'empty' });
    if (body.length > MAX_BYTES) return send(res, 413, { error: 'too-big' });
    const createOnly = !ifMatch && ifNoneMatch === '*';
    if (createOnly && gone && await store.exists(gone)) await store.deleteAll(gone);   // a fresh start under a code that was deleted
    const r = await store.put(path, body, { ifMatch, createOnly });
    if (r.conflict) return send(res, ifMatch ? 412 : 409, { error: 'changed' });
    return send(res, 200, { etag: r.etag }, versionHeaders(r.etag));
  }
  return send(res, 405, { error: 'method' });
}

/* ---- signed in ---- */

async function accountRequest(req, res, url, method, h, store, token) {
  if (!accountReady()) return send(res, 503, { error: 'no-account' });
  let who;
  try { who = await verifyIdToken(token); }
  catch (e) {
    if (e && e.status === 401) return send(res, 401, { error: 'bad-token' });
    throw e;   // Google's keys could not be fetched: a 500, and the device tries again later
  }
  const prefix = `acct/${who.uid}/`;
  const meta = await readMeta(store, who.uid, prefix);
  if (meta.validAfter && who.authTime < meta.validAfter) return send(res, 401, { error: 'signed-out', validAfter: meta.validAfter });
  const nowSeconds = () => Math.floor(Date.now() / 1000);

  if (url.searchParams.has('account')) {
    const what = url.searchParams.get('account') || '';
    if (method === 'GET' && !what) {
      const device = String(h['x-sync-device'] || '').trim();
      const kind = String(h['x-sync-device-kind'] || '').trim();
      if (DEVICE.test(device) && KIND.test(kind)) {
        const seen = meta.devices[device];
        if (!seen || seen.kind !== kind || !seen.seen || Date.now() - Date.parse(seen.seen) > SEEN_AGAIN_MS) {
          meta.devices[device] = { kind, seen: new Date().toISOString() };
          const ids = Object.keys(meta.devices).sort((a, b) => (meta.devices[b].seen || '').localeCompare(meta.devices[a].seen || ''));
          for (const old of ids.slice(MAX_DEVICES)) delete meta.devices[old];
          await writeMeta(store, who.uid, prefix, meta);
        }
      }
      const key = await accountKey(store, prefix);
      return send(res, 200, { uid: who.uid, email: who.email, name: who.name, provider: who.provider, key, validAfter: meta.validAfter, devices: deviceList(meta, device) });
    }
    if (method === 'POST' && what === 'signout') {
      const fresh = { v: 1, validAfter: nowSeconds(), devices: {} };
      await writeMeta(store, who.uid, prefix, fresh);
      return send(res, 200, { validAfter: fresh.validAfter });
    }
    if (method === 'DELETE' && !what) {
      const n = await store.deleteAll(prefix);
      await writeMeta(store, who.uid, prefix, { v: 1, validAfter: nowSeconds(), devices: {} });
      return send(res, 200, { deleted: n });
    }
    return send(res, 405, { error: 'method' });
  }

  const part = url.searchParams.get('part') || '';
  if (!PART.test(part) || part === 'meta' || part === 'key') return send(res, 400, { error: 'bad-part' });
  return partRequest(req, res, method, h, store, `${prefix}${part}.bin`, null);
}

/* ---- the function ---- */

export default async function handler(req, res) {
  const url = new URL(req.url || '/', 'http://localhost');
  const method = (req.method || 'GET').toUpperCase();
  const h = req.headers || {};
  const store = storeFor();
  if (!store) return send(res, 503, { error: 'no-store' });
  try {
    const bearer = /^Bearer\s+(\S+)$/i.exec(String(h.authorization || ''));
    if (bearer) return await accountRequest(req, res, url, method, h, store, bearer[1]);

    const id = url.searchParams.get('id') || '';
    const part = url.searchParams.get('part') || '';
    if (!ID.test(id)) return send(res, 400, { error: 'bad-id' });
    const prefix = `sync/${id}/`, gone = `${prefix}gone.bin`;
    if (method === 'DELETE' && !part) {
      const n = await store.deleteAll(prefix);
      await store.put(gone, Buffer.from('1'), {});
      return send(res, 200, { deleted: n });
    }
    if (!PART.test(part) || part === 'gone') return send(res, 400, { error: 'bad-part' });
    return await partRequest(req, res, method, h, store, `${prefix}${part}.bin`, gone);
  } catch (e) {
    if (e && e.status === 413) return send(res, 413, { error: 'too-big' });
    console.error('sync', e);
    return send(res, 500, { error: 'server', message: String(e && e.message || e).slice(0, 200) });
  }
}
