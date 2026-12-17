/*
 * A locked copy on the app's own sync server that a link opens: the way the
 * deacons' link keeps its record (fill.js), for other links of the same kind
 * (the seating link, seatlink.js).
 *
 * The link's code stands after the # of the link, so it never reaches the
 * server. From the code come the slot's id (a hash, all the server sees) and
 * the key (PBKDF2, AES-GCM) that locks what is kept there; the server only
 * ever holds bytes it cannot read. Each kind of link has its own words in
 * those hashes (`ns`) and its own part name, so one code can never open
 * another kind's copy.
 *
 * A copy is written over only the version that was seen (X-Sync-If-Match),
 * or with none only where there is none yet, so two people never write over
 * each other unseen: the one who was second reads the copy again and merges.
 */
import { t } from './i18n.js';

const API = 'api/sync';

/** The slot of one kind of link: {fetch, send, remove}. part: the server's part name; ns: the words in the hashes. */
export function slot(part, ns) {
  const keys = new Map();   // code -> {id, key}

  async function keysFor(code) {
    if (keys.has(code)) return keys.get(code);
    const enc = new TextEncoder();
    const hash = await crypto.subtle.digest('SHA-256', enc.encode(`nac-study-bible-${ns}-id-v1:` + code));
    const id = [...new Uint8Array(hash)].map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
    const base = await crypto.subtle.importKey('raw', enc.encode(code), 'PBKDF2', false, ['deriveKey']);
    const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt: enc.encode(`nac-study-bible-${ns}-key-v1`), iterations: 120000, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    const k = { id, key };
    keys.set(code, k);
    return k;
  }

  async function seal(key, obj) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(part) }, key, new TextEncoder().encode(JSON.stringify(obj))));
    const out = new Uint8Array(14 + ct.length);
    out[0] = 1; out.set(iv, 2); out.set(ct, 14);
    return out;
  }
  async function unseal(key, bytes) {
    if (bytes.length < 15 || bytes[0] !== 1) throw new Error(t('What is kept on this link is not in a form this app knows.'));
    let plain;
    try {
      plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(2, 14), additionalData: new TextEncoder().encode(part) }, key, bytes.slice(14));
    } catch (e) {
      throw new Error(t('What is kept on this link could not be unlocked with it.'));
    }
    return JSON.parse(new TextDecoder().decode(plain));
  }

  const bare = v => String(v || '').trim().replace(/^W\//, '');
  const etagOf = r => bare(r.headers.get('X-Sync-Etag') || r.headers.get('ETag'));
  const offline = e => Object.assign(new Error(t('No connection to the server.')), { offline: true, cause: e });

  return {
    /** {unchanged} when the copy is the one seen (etag), {missing}, {gone} once the link was stopped, else {etag, data}. */
    async fetch(code, etag) {
      const { id, key } = await keysFor(code);
      let r;
      try {
        r = await fetch(`${API}?id=${id}&part=${part}`, { cache: 'no-store', headers: etag ? { 'X-Sync-If-None-Match': etag } : {} });
      } catch (e) { throw offline(e); }
      if (r.status === 304) return { unchanged: true };
      if (r.status === 404) return { missing: true };
      if (r.status === 410) return { gone: true };
      if (!r.ok) throw new Error(t('The server answered {status}.', { status: r.status }));
      return { etag: etagOf(r), data: await unseal(key, new Uint8Array(await r.arrayBuffer())) };
    },
    /** Writes over the copy `etag` only, or with none only where there is none yet. The new etag, or null when someone else wrote first. */
    async send(code, data, etag) {
      const { id, key } = await keysFor(code);
      const headers = { 'Content-Type': 'application/octet-stream' };
      if (etag) headers['X-Sync-If-Match'] = etag; else headers['X-Sync-If-None-Match'] = '*';
      const body = await seal(key, data);
      let r;
      try {   // keepalive: a send begun as the phone is put away still arrives (browsers take it only up to 64 KB)
        r = await fetch(`${API}?id=${id}&part=${part}`, { method: 'PUT', cache: 'no-store', keepalive: body.length < 60000, headers, body });
      } catch (e) { throw offline(e); }
      if (r.status === 412 || r.status === 409) return null;
      if (!r.ok) throw new Error(t('The server answered {status}.', { status: r.status }));
      const out = await r.json().catch(() => ({}));
      return bare(out.etag) || etagOf(r);
    },
    /** Deletes the copy; the link then answers that it was stopped. */
    async remove(code) {
      const { id } = await keysFor(code);
      let r;
      try { r = await fetch(`${API}?id=${id}`, { method: 'DELETE', cache: 'no-store' }); } catch (e) { throw offline(e); }
      if (!r.ok) throw new Error(t('The server answered {status}.', { status: r.status }));
    },
  };
}
