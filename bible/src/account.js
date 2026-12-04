/*
 * Your account: the sign-in that lets the person carry on as themselves on
 * any device.
 *
 * Until December 2026 the only way to have the same notes on two devices was
 * the sync code (sync.js): twenty letters that nobody can recover. When the
 * minister's phone and laptop were stolen, the code went with them and so did
 * everything the code locked. A sign-in cannot be lost like that: the person
 * signs in with their Google account, or with a link sent to their email, and
 * the account's copy on the server (api/sync.js, acct/<uid>/) comes down to
 * the device. Lose a device, sign in on the next one, and it is all there;
 * "Sign out everywhere" cuts a lost device off.
 *
 * The sign-in itself is Firebase Authentication (account-config.js names the
 * project). Its browser SDK is fetched from Google's CDN the first time it is
 * needed, not before: a device that is not signed in never loads it, and
 * sw.js keeps a copy once it has been fetched, so a signed-in device finds it
 * offline too. What this module keeps on the device itself is one small row
 * in the sync store ("account": uid, email, name), so the app knows at once,
 * before the SDK is loaded and even offline, who is signed in here. The SDK
 * holds the session proper (its own storage) and mints the short-lived token
 * every request to the server carries (token()).
 *
 * sync.js asks here for the token and for the device's id; signin.js draws
 * the buttons and sheets and runs what follows a sign-in. Nothing here
 * touches the notes: signing in and out is sync.js's and signin.js's to act
 * on (they merge the device into the account, or clear the device).
 */
import { ACCOUNT } from './account-config.js';
import { syncGet, syncPut, syncDel } from './store.js';
import { t } from './i18n.js';

const status = {
  enabled: !!(ACCOUNT.enabled && ACCOUNT.apiKey && ACCOUNT.projectId && ACCOUNT.authDomain),
  ready: false,      // the row on the device has been read
  user: null,        // {uid, email, name, provider, at} while signed in here
};
const watchers = new Set();
let fb = null;          // {auth, mod} once the SDK is loaded
let loading = null;     // the load under way
let device = null;      // {id, kind}: this device, as the server lists it
let signingOut = false;

/* ---------------------------------------------------------------- status */

/** Is a sign-in set up in this copy of the app at all? (account-config.js) */
export function enabled() { return status.enabled; }
export function isSignedIn() { return !!status.user; }
/** {uid, email, name, provider, at}, or null. */
export function user() { return status.user; }
/** The name to show: the account's name, else its email. */
export function displayName() { const u = status.user; return u ? (u.name || u.email || '') : ''; }
export function getStatus() { return { ...status }; }

/** fn(status) is called when the sign-in here changes; returns the function that stops the calls. */
export function onStatus(fn) { watchers.add(fn); return () => watchers.delete(fn); }
function notify() {
  const s = getStatus();
  for (const fn of watchers) { try { fn(s); } catch (e) { console.error(e); } }
  document.dispatchEvent(new CustomEvent('sb-account', { detail: s }));
}

/* ---------------------------------------------------------------- this device */

/** What kind of device this is, for the list of devices in the account: the words are chosen on the screen (kindName). */
export function deviceKind() {
  const ua = navigator.userAgent || '';
  const touch = (navigator.maxTouchPoints || 0) > 1;
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && touch)) return 'ipad';
  if (/iPhone|iPod/.test(ua)) return 'iphone';
  if (/Android/.test(ua)) return /Mobile/.test(ua) ? 'android-phone' : 'android-tablet';
  if (/Windows/.test(ua)) return 'windows-pc';
  if (/Macintosh/.test(ua)) return 'mac';
  if (/CrOS/.test(ua)) return 'chromebook';
  if (/Linux/.test(ua)) return 'linux-pc';
  return 'other';
}

/** The kind of a device in the person's words. */
export function kindName(kind) {
  switch (kind) {
    case 'android-tablet': return t('Android tablet');
    case 'android-phone': return t('Android phone');
    case 'ipad': return t('iPad');
    case 'iphone': return t('iPhone');
    case 'windows-pc': return t('Windows PC');
    case 'mac': return t('Mac');
    case 'chromebook': return t('Chromebook');
    case 'linux-pc': return t('Linux PC');
    default: return t('Another device');
  }
}

/** {id, kind}: the id is made once on this device and kept (the server lists devices by it). */
export function thisDevice() { return device; }

/* ---------------------------------------------------------------- start */

/** Reads who is signed in on this device (the row kept here), and this device's id. Called once at start, before Sync.init(). */
export async function init() {
  const [row, dev] = await Promise.all([syncGet('account'), syncGet('device')]);
  status.user = status.enabled && row && row.uid ? row : null;
  device = dev && dev.id ? dev : null;
  if (!device) {
    device = { id: [...crypto.getRandomValues(new Uint8Array(8))].map(b => b.toString(16).padStart(2, '0')).join(''), kind: deviceKind() };
    await syncPut('device', device);
  }
  status.ready = true;
}

/* ---------------------------------------------------------------- the SDK */

/** Loads Firebase (once) from its CDN: {auth, mod}. Throws a TypeError offline, as a fetch does, which the callers read as "no connection". */
async function load() {
  if (fb) return fb;
  if (!status.enabled) throw new Error(t('Signing in is not switched on in this copy of the app yet.'));
  if (!loading) {
    loading = (async () => {
      const [appMod, authMod] = await Promise.all([import(ACCOUNT.sdk + 'firebase-app.js'), import(ACCOUNT.sdk + 'firebase-auth.js')]);
      const app = appMod.getApps().length ? appMod.getApp() : appMod.initializeApp({ apiKey: ACCOUNT.apiKey, authDomain: ACCOUNT.authDomain, projectId: ACCOUNT.projectId, appId: ACCOUNT.appId });
      const auth = authMod.getAuth(app);
      try { auth.useDeviceLanguage(); } catch (e) { /* the sign-in pages then speak English */ }
      authMod.onAuthStateChanged(auth, u => { seen(u).catch(e => console.warn('account', e)); });
      fb = { auth, mod: authMod };
      return fb;
    })().catch(e => { loading = null; throw e; });
  }
  return loading;
}

/** Firebase's word on who is signed in here, kept in the row on the device; null while signing out is Firebase agreeing. */
async function seen(u) {
  if (u) {
    const was = status.user;
    const now = {
      uid: u.uid, email: u.email || '', name: u.displayName || '',
      provider: (u.providerData && u.providerData[0] && u.providerData[0].providerId) || (u.email ? 'password' : ''),
      at: was && was.uid === u.uid && was.at ? was.at : new Date().toISOString(),
    };
    if (!was || was.uid !== now.uid || was.email !== now.email || was.name !== now.name || was.provider !== now.provider) {
      status.user = now;
      await syncPut('account', now);
      notify();
    }
  } else if (status.user && !signingOut) {
    // Firebase has no sign-in here any more (its storage was cleared, or the session ended): this device is signed out
    status.user = null;
    await syncDel('account');
    notify();
  }
}

/** The words for a Firebase error, in the person's language. */
function friendly(e) {
  const code = e && e.code || '';
  if (e instanceof TypeError || code === 'auth/network-request-failed') return new TypeError(t('No connection. Signing in needs the network.'));
  if (code === 'auth/unauthorized-domain' || code === 'auth/unauthorized-continue-uri') return new Error(t('This address is not allowed to sign in yet (Firebase: Authorized domains).'));
  if (code === 'auth/operation-not-allowed') return new Error(t('This way of signing in is not switched on in the Firebase project.'));
  if (code === 'auth/invalid-email') return new Error(t('That is not an email address.'));
  if (code === 'auth/too-many-requests' || code === 'auth/quota-exceeded') return new Error(t('Too many tries for now. Wait a little and try again.'));
  if (code === 'auth/invalid-action-code' || code === 'auth/expired-action-code') return new Error(t('This sign-in link was used already or has expired. Ask for a new one.'));
  if (code === 'auth/account-exists-with-different-credential') return new Error(t('This email is already signed in another way. Use the way you used before.'));
  return new Error(t('Could not sign in: {error}', { error: (e && (e.code || e.message)) || e }));
}

/* ---------------------------------------------------------------- signing in */

/**
 * Sign in with Google, in a popup; where the browser will not open one, by
 * leaving for Google's page and coming back (finish() then completes it at
 * the next start). Resolves to the user, or null when the person closed the
 * popup or the page is leaving.
 */
export async function signInWithGoogle() {
  const { auth, mod } = await load().catch(e => { throw friendly(e); });
  const provider = new mod.GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  try {
    const r = await mod.signInWithPopup(auth, provider);
    await seen(r.user);
    return status.user;
  } catch (e) {
    const code = e && e.code || '';
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request' || code === 'auth/user-cancelled') return null;
    if (code === 'auth/popup-blocked' || code === 'auth/operation-not-supported-in-this-environment') {
      try { sessionStorage.setItem('sb-signin-redirect', '1'); } catch (err) { /* then Firebase's own note decides */ }
      await mod.signInWithRedirect(auth, provider);
      return null;
    }
    throw friendly(e);
  }
}

/** Sends the sign-in link to `email`; the link opens the app at this address, signed in. The email is remembered here for finish(). */
export async function sendEmailLink(email) {
  const { auth, mod } = await load().catch(e => { throw friendly(e); });
  const url = location.origin + location.pathname.replace(/[^/]*$/, '');
  try {
    await mod.sendSignInLinkToEmail(auth, email, { url, handleCodeInApp: true });
  } catch (e) { throw friendly(e); }
  try { localStorage.setItem('sb-signin-email', email); } catch (e) { /* finish() asks for it then */ }
}

/** Is a sign-in half-way at this start: an email link opened, or Google's page coming back? Known without the SDK. */
export function pendingAtStart() {
  if (!status.enabled) return false;
  if (/[?&](oobCode|mode)=/.test(location.search)) return true;
  try {
    if (sessionStorage.getItem('sb-signin-redirect')) return true;
    return Object.keys(sessionStorage).some(k => k.startsWith('firebase:pendingRedirect'));
  } catch (e) { return false; }
}

/**
 * Completes a sign-in begun before this start: the email link that opened
 * the app, or the return from Google's page. askEmail() is called when the
 * link was opened on a device that did not ask for it, and resolves to the
 * address or ''. Returns the user, or null when there was nothing to finish.
 */
export async function finish(askEmail) {
  if (!pendingAtStart()) return null;
  const { auth, mod } = await load().catch(e => { throw friendly(e); });
  const href = location.href;
  if (/[?&](oobCode|mode)=/.test(location.search)) {
    history.replaceState(null, '', location.pathname + location.hash);   // the link's code is used once and must not stay in the address bar
    if (!mod.isSignInWithEmailLink(auth, href)) return null;
    let email = '';
    try { email = localStorage.getItem('sb-signin-email') || ''; } catch (e) { /* ask */ }
    if (!email && askEmail) email = String(await askEmail() || '').trim();
    if (!email) return null;
    try {
      const r = await mod.signInWithEmailLink(auth, email, href);
      try { localStorage.removeItem('sb-signin-email'); } catch (e) { /* fine */ }
      await seen(r.user);
      return status.user;
    } catch (e) { throw friendly(e); }
  }
  try { sessionStorage.removeItem('sb-signin-redirect'); } catch (e) { /* fine */ }
  try {
    const r = await mod.getRedirectResult(auth);
    if (r && r.user) { await seen(r.user); return status.user; }
    return null;
  } catch (e) { throw friendly(e); }
}

/* ---------------------------------------------------------------- the token, and signing out */

/** A fresh ID token for the server, or '' when nobody is signed in here (or Firebase no longer has the session). Throws a TypeError offline. */
export async function token(force) {
  if (!status.user) return '';
  const { auth, mod } = await load();
  if (auth.authStateReady) await auth.authStateReady();
  const u = auth.currentUser;
  if (!u) { await seen(null); return ''; }
  return mod.getIdToken(u, !!force);
}

/** Signs this device out. The notes on the device are not touched here (signin.js decides); Firebase's own memory of the sign-in goes. */
export async function signOut() {
  signingOut = true;
  try {
    try {
      const f = await load();
      await f.mod.signOut(f.auth);
    } catch (e) {
      await forgetFirebase();   // the SDK could not be loaded (offline, never fetched): take Firebase's own storage away by hand
    }
  } finally { signingOut = false; }
  if (status.user) {
    status.user = null;
    await syncDel('account');
  }
  notify();
}

async function forgetFirebase() {
  try { for (const k of Object.keys(localStorage)) if (k.startsWith('firebase:')) localStorage.removeItem(k); } catch (e) { /* fine */ }
  try {
    await new Promise(resolve => { const q = indexedDB.deleteDatabase('firebaseLocalStorageDb'); q.onsuccess = q.onerror = q.onblocked = () => resolve(); });
  } catch (e) { /* fine */ }
}
