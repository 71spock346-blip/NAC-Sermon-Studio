#!/usr/bin/env node
/*
 * Checks api/sync.js as a signed-in device uses it, without Vercel or Firebase:
 *
 *   node tools/test_account_api.mjs        (from bible/, after npm ci)
 *
 * The parts are kept in memory (SYNC_MEMORY_STORE) and a made-up token counts
 * as signed in (SYNC_FAKE_AUTH), as on tools/dev_server.mjs. The real token
 * check (verifyIdToken) is run too, with a key pair and certificate made here
 * by openssl, so the signature, the project and the times are checked as they
 * are against Google's keys. Nothing reaches the network.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createSign } from 'node:crypto';

process.env.SYNC_MEMORY_STORE = '1';
process.env.SYNC_FAKE_AUTH = '1';
const { default: handler, verifyIdToken } = await import('../api/sync.js');

let failed = 0;
function check(name, ok, more) {
  if (ok) console.log('  ok   ' + name);
  else { failed++; console.log('  FAIL ' + name + (more !== undefined ? '  -> ' + JSON.stringify(more) : '')); }
}

/** Calls the handler as Vercel would, with a tiny req/res. */
async function call(method, query, { token, headers = {}, body } = {}) {
  const req = {
    method, url: '/api/sync' + query,
    headers: { ...(token ? { authorization: 'Bearer ' + token } : {}), ...headers },
    body: body === undefined ? undefined : Buffer.from(body),
    async *[Symbol.asyncIterator]() { if (body !== undefined) yield Buffer.from(body); },
  };
  const out = { status: 0, headers: {}, chunks: [] };
  const res = {
    set statusCode(v) { out.status = v; }, get statusCode() { return out.status; },
    setHeader(k, v) { out.headers[k.toLowerCase()] = v; },
    end(b) { if (b) out.chunks.push(Buffer.isBuffer(b) ? b : Buffer.from(String(b))); },
  };
  await handler(req, res);
  const buf = Buffer.concat(out.chunks);
  let json = null;
  if ((out.headers['content-type'] || '').includes('json')) { try { json = JSON.parse(buf.toString('utf8')); } catch (e) { json = null; } }
  return { status: out.status, headers: out.headers, body: buf, json };
}

const b64url = s => Buffer.from(s).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const now = () => Math.floor(Date.now() / 1000);
function fakeToken(uid, authTime, extra = {}) {
  return 'fake.' + b64url(JSON.stringify({ sub: uid, email: uid + '@example.com', name: 'Test ' + uid, auth_time: authTime, iat: authTime, exp: now() + 3600, firebase: { sign_in_provider: 'google.com' }, ...extra })) + '.sig';
}

console.log('signed-in requests, memory store, fake tokens');
{
  const t0 = now() - 100;
  const jerome = fakeToken('jeromeUid1', t0);
  let r = await call('GET', '?account');
  check('no token and no id: 400 bad-id', r.status === 400 && r.json && r.json.error === 'bad-id', r.json);
  r = await call('GET', '?account', { token: 'not.a.token' });
  check('a token that is not one: 401 bad-token', r.status === 401 && r.json.error === 'bad-token', r.json);
  r = await call('GET', '?account', { token: fakeToken('x', now() - 10, { exp: now() - 5 }) });
  check('an expired token: 401', r.status === 401, r.json);
  r = await call('GET', '?account', { token: jerome, headers: { 'x-sync-device': 'ab12cd34ef56ab12', 'x-sync-device-kind': 'android-tablet' } });
  check('GET ?account: 200 with who, key and devices', r.status === 200 && r.json.uid === 'jeromeUid1' && r.json.email === 'jeromeUid1@example.com' && r.json.provider === 'google.com', r.json);
  const key = r.json.key;
  check('the key is 32 bytes', Buffer.from(key || '', 'base64').length === 32);
  check('this device is listed, marked me', r.json.devices.length === 1 && r.json.devices[0].kind === 'android-tablet' && r.json.devices[0].me === true, r.json.devices);
  r = await call('GET', '?account', { token: jerome, headers: { 'x-sync-device': '0123456789abcdef', 'x-sync-device-kind': 'windows-pc' } });
  check('the same key again, a second device listed', r.json.key === key && r.json.devices.length === 2 && r.json.devices.find(d => d.kind === 'windows-pc').me === true, r.json.devices);
  r = await call('GET', '?account', { token: jerome, headers: { 'x-sync-device': 'bad id', 'x-sync-device-kind': 'Windows PC!' } });
  check('a device with a bad id or kind is not listed', r.status === 200 && r.json.devices.length === 2, r.json.devices);

  // the parts
  r = await call('GET', '?part=notes', { token: jerome });
  check('GET a part that is not there: 404', r.status === 404, r.json);
  r = await call('PUT', '?part=notes', { token: jerome, headers: { 'x-sync-if-none-match': '*', 'content-type': 'application/octet-stream' }, body: 'locked-notes-1' });
  check('PUT create-only: 200 with an etag', r.status === 200 && r.json.etag && r.headers['x-sync-etag'] === r.json.etag, r.json);
  const etag = r.json.etag;
  r = await call('PUT', '?part=notes', { token: jerome, headers: { 'x-sync-if-none-match': '*' }, body: 'locked-notes-2' });
  check('PUT create-only again: 409', r.status === 409, r.json);
  r = await call('GET', '?part=notes', { token: jerome });
  check('GET the part: the bytes and the etag', r.status === 200 && r.body.toString() === 'locked-notes-1' && r.headers['x-sync-etag'] === etag);
  r = await call('GET', '?part=notes', { token: jerome, headers: { 'x-sync-if-none-match': etag } });
  check('GET with the etag seen: 304', r.status === 304);
  r = await call('PUT', '?part=notes', { token: jerome, headers: { 'x-sync-if-match': '"stale"' }, body: 'locked-notes-3' });
  check('PUT over another copy: 412', r.status === 412);
  r = await call('PUT', '?part=notes', { token: jerome, headers: { 'x-sync-if-match': etag }, body: 'locked-notes-3' });
  check('PUT over the copy seen: 200, new etag', r.status === 200 && r.json.etag && r.json.etag !== etag);
  r = await call('GET', '?part=meta', { token: jerome });
  check('the meta and the key are not parts', r.status === 400 && r.json.error === 'bad-part');
  r = await call('GET', '?part=key', { token: jerome });
  check('…nor the key', r.status === 400);
  r = await call('GET', '?part=notes', { token: fakeToken('otherUid22', t0) });
  check('another account sees nothing of it: 404', r.status === 404);
  r = await call('GET', '?id=' + 'a'.repeat(32) + '&part=notes');
  check('the code way still answers (404 for an unknown id)', r.status === 404);

  // sign out everywhere
  const later = now();
  r = await call('POST', '?account=signout', { token: jerome });
  check('POST ?account=signout: 200 with validAfter', r.status === 200 && typeof r.json.validAfter === 'number' && r.json.validAfter >= later, r.json);
  r = await call('GET', '?part=notes', { token: jerome });
  check('the old sign-in is refused from then on: 401 signed-out', r.status === 401 && r.json.error === 'signed-out', r.json);
  r = await call('GET', '?account', { token: jerome });
  check('…for ?account too', r.status === 401 && r.json.error === 'signed-out');
  await new Promise(r => setTimeout(r, 1100));   // validAfter counts in seconds: the new sign-in must fall in a later second
  const fresh = fakeToken('jeromeUid1', now());
  r = await call('GET', '?part=notes', { token: fresh });
  check('a new sign-in is let in, and the part is still there', r.status === 200 && r.body.toString() === 'locked-notes-3', r.json);
  r = await call('GET', '?account', { token: fresh, headers: { 'x-sync-device': 'ab12cd34ef56ab12', 'x-sync-device-kind': 'android-tablet' } });
  check('the devices start afresh after a sign-out everywhere', r.json.devices.length === 1 && r.json.key === key, r.json.devices);

  // delete the copy
  await new Promise(r => setTimeout(r, 1100));
  r = await call('DELETE', '?account', { token: fresh });
  check('DELETE ?account: 200 with a count', r.status === 200 && r.json.deleted >= 2, r.json);
  r = await call('GET', '?part=notes', { token: fresh });
  check('…and that sign-in is out too', r.status === 401 && r.json.error === 'signed-out');
  await new Promise(r => setTimeout(r, 1100));
  const again = fakeToken('jeromeUid1', now());
  r = await call('GET', '?part=notes', { token: again });
  check('a sign-in after the deletion finds no part', r.status === 404);
  r = await call('GET', '?account', { token: again });
  check('…and gets a new key', r.status === 200 && r.json.key && r.json.key !== key);
}

console.log('the real token check, with a certificate made here');
{
  const dir = mkdtempSync(path.join(tmpdir(), 'sb-cert-'));
  const keyFile = path.join(dir, 'k.pem'), certFile = path.join(dir, 'c.pem');
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', keyFile, '-out', certFile, '-subj', '/CN=test', '-days', '1'], { stdio: 'ignore' });
  const priv = readFileSync(keyFile, 'utf8'), cert = readFileSync(certFile, 'utf8');
  rmSync(dir, { recursive: true, force: true });
  const certs = { kid1: cert };
  const projectId = 'nac-study-bible-test';
  function sign(payload, header = { alg: 'RS256', kid: 'kid1', typ: 'JWT' }, withKey = priv) {
    const h = b64url(JSON.stringify(header)), p = b64url(JSON.stringify(payload));
    const s = createSign('RSA-SHA256'); s.update(h + '.' + p);
    return h + '.' + p + '.' + s.sign(withKey).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  const good = { iss: 'https://securetoken.google.com/' + projectId, aud: projectId, sub: 'abcDEF123', iat: now() - 10, exp: now() + 3600, auth_time: now() - 20, email: 'j@example.com', name: 'Jerome', firebase: { sign_in_provider: 'google.com' } };
  const ok = await verifyIdToken(sign(good), { certs, projectId });
  check('a good token: uid, email, name, authTime, provider', ok.uid === 'abcDEF123' && ok.email === 'j@example.com' && ok.name === 'Jerome' && ok.authTime === good.auth_time && ok.provider === 'google.com', ok);
  async function refused(name, token) {
    try { await verifyIdToken(token, { certs, projectId }); check(name, false, 'accepted'); }
    catch (e) { check(name, e && e.status === 401, e && e.message); }
  }
  await refused('a token signed with another key', sign(good, undefined, execFileSync('openssl', ['genrsa', '2048'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString()));
  await refused('a tampered payload', (() => { const [h, , s] = sign(good).split('.'); return h + '.' + b64url(JSON.stringify({ ...good, sub: 'someoneElse' })) + '.' + s; })());
  await refused('an unknown kid', sign(good, { alg: 'RS256', kid: 'kid9', typ: 'JWT' }));
  await refused('alg none', sign(good, { alg: 'none', kid: 'kid1' }));
  await refused('another project', sign({ ...good, aud: 'other', iss: 'https://securetoken.google.com/other' }));
  await refused('expired', sign({ ...good, exp: now() - 1 }));
  await refused('issued in the future', sign({ ...good, iat: now() + 3600 }));
  await refused('no uid', sign({ ...good, sub: '' }));
  await refused('a uid with a slash', sign({ ...good, sub: 'a/b' }));
  const fakeMode = await verifyIdToken(fakeToken('u1', now() - 5), {}).catch(e => e);
  check('the fake is honoured only without certs of a test (memory store, SYNC_FAKE_AUTH)', fakeMode && fakeMode.uid === 'u1', fakeMode);
}

console.log(failed ? `\n${failed} FAILED` : '\nall passed');
process.exit(failed ? 1 : 0);
