/*
 * Signing in and out, on the screen.
 *
 * The Google button and the email link (Settings → Your account, the second
 * step of the first-time setup, and the sheet at the start of a device in use
 * that is not signed in, offerAtStart), the card of a signed-in device with
 * its devices and the ways out, the sheets, and what follows a sign-in: the
 * account becomes this device's sync (sync.js enableAccount), so the notes,
 * preparations, settings and keys of the account come down to the device and
 * what was on the device goes up into the account. Shared by settings.js and
 * welcome.js, so neither imports the other for it; account.js does the
 * signing in itself.
 *
 * Signing out of this device takes the account's things off it, as every
 * app does, unless "Keep a copy" is ticked for a device that is only the
 * person's. "Sign out everywhere" is for a device that was lost: every device
 * has to sign in again, and the lost one is cut off (api/sync.js refuses its
 * token from then on). Nothing of that deletes anything from the account.
 */
import { el, clear, sheet, toast, busy, confirmBox, fmtDate } from './ui.js';
import { t, tn } from './i18n.js';
import { state, saveSetting, wipeProfile } from './store.js';
import * as Account from './account.js';
import * as Sync from './sync.js';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Google's four-colour G, for its button. */
function googleLogo() {
  const span = el('span', { class: 'g-logo', 'aria-hidden': 'true' });
  span.innerHTML = '<svg viewBox="0 0 48 48" width="20" height="20"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9 3.5l6.7-6.7C35.6 2.6 30.2 0 24 0 14.6 0 6.5 5.4 2.6 13.3l7.8 6C12.3 13.4 17.7 9.5 24 9.5z"/><path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.6 5.9c4.4-4.1 7-10.1 7-17.6z"/><path fill="#FBBC05" d="M10.4 28.7A14.5 14.5 0 0 1 9.5 24c0-1.6.3-3.2.8-4.7l-7.8-6A24 24 0 0 0 0 24c0 3.9.9 7.5 2.6 10.7l7.8-6z"/><path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.6-5.9c-2.1 1.4-4.9 2.3-8.3 2.3-6.3 0-11.7-3.9-13.6-9.5l-7.8 6C6.5 42.6 14.6 48 24 48z"/></svg>';
  return span;
}

/** The Google button: the sign-in, then the account's copy on this device. onDone(user) runs once that is through. */
export function googleButton(onDone) {
  return el('button', { class: 'btn google', type: 'button', onclick: async e => {
    const b = e.currentTarget;
    b.disabled = true;
    try {
      const user = await Account.signInWithGoogle();   // null: the person closed Google's window, or the page is leaving for it
      if (user) await afterSignIn(user, onDone);
    } catch (err) {
      toast(err.message || t('Could not sign in.'), true);
    } finally { b.disabled = false; }
  } }, [googleLogo(), el('span', { text: t('Sign in with Google') })]);
}

/** "Email me a sign-in link": the address, Send, and the line that says it went. */
export function emailLinkBox() {
  const box = el('div', { class: 'email-link' });
  const open = el('button', { class: 'btn ghost', type: 'button', text: t('Email me a sign-in link'), onclick: () => form() });
  box.append(el('div', { class: 'row' }, [open]));
  function form() {
    clear(box);
    const input = el('input', { type: 'email', autocomplete: 'email', inputmode: 'email', placeholder: t('Your email address'), 'aria-label': t('Your email address') });
    const hint = el('p', { class: 'hint small muted', text: t('The link opens the app signed in. Open the email on the device you want to sign in.') });
    const send = el('button', { class: 'btn', type: 'button', text: t('Send the link') });
    input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); send.click(); } });
    send.addEventListener('click', async () => {
      const email = input.value.trim();
      if (!EMAIL.test(email)) { hint.textContent = t('That is not an email address.'); hint.classList.add('error'); input.focus(); return; }
      send.disabled = true;
      hint.classList.remove('error');
      hint.textContent = t('Sending…');
      try {
        await Account.sendEmailLink(email);
        clear(box);
        box.append(
          el('p', { class: 'small', text: t('A link went to {email}. Open that email on this device and tap the link: the app opens signed in. The link works once, for a short while.', { email }) }),
          el('div', { class: 'row' }, [el('button', { class: 'btn small ghost', type: 'button', text: t('Send again'), onclick: () => form() })]),
        );
      } catch (e) {
        send.disabled = false;
        hint.textContent = e.message || t('The link could not be sent.');
        hint.classList.add('error');
      }
    });
    box.append(el('label', { class: 'f' }, [t('Your email address'), input]), hint, el('div', { class: 'row end' }, [send]));
    setTimeout(() => input.focus(), 30);
  }
  return box;
}

/** The two ways in, for a device that is not signed in: the Google button, then the email link. */
export function signInBox(onDone) {
  return el('div', { class: 'signin-box' }, [el('div', { class: 'row' }, [googleButton(onDone)]), emailLinkBox()]);
}

/* ---------------------------------------------------------------- after a sign-in */

/** The account becomes this device's sync: its copy comes down, what was here goes up. Says what is on the device now. */
export async function afterSignIn(user, onDone) {
  const b = busy(t('Signing in'));
  b.say(t('Fetching your notes, preparations and settings…'));
  try {
    await Sync.enableAccount(user.uid);
    b.done();
    const n = Sync.summary();
    toast(t('Signed in as {name}. On this device now: {notes} and {sermons}.', { name: Account.displayName(), notes: tn(n.notes, '{n} note', '{n} notes'), sermons: tn(n.sermons, '{n} preparation', '{n} preparations') }));
    if (onDone) onDone(user);
  } catch (e) {
    await Account.signOut().catch(() => {});   // signed in at Firebase but without the account's copy: not half-way
    b.fail(e.message || t('Could not sign in.'));
  }
}

/** Once at start (app.js): finishes a sign-in begun before this start, the email link that opened the app or Google's page coming back. */
export async function finishAtStart() {
  if (!Account.pendingAtStart()) return;
  try {
    const user = await Account.finish(askEmail);
    if (user) await afterSignIn(user);
  } catch (e) {
    toast(e.message || t('Could not sign in.'), true);
  }
}

/** The email link was opened on a device that did not ask for it: the address it went to, typed here. Resolves '' when the sheet is closed. */
function askEmail() {
  return new Promise(resolve => {
    const s = sheet(t('Confirm your email'), { sticky: true, onclose: () => resolve('') });
    const input = el('input', { type: 'email', autocomplete: 'email', inputmode: 'email', placeholder: t('Your email address'), 'aria-label': t('Your email address') });
    const hint = el('p', { class: 'hint small muted' });
    const go = el('button', { class: 'btn', type: 'button', text: t('Sign in'), onclick: () => {
      const v = input.value.trim();
      if (!EMAIL.test(v)) { hint.textContent = t('That is not an email address.'); hint.classList.add('error'); input.focus(); return; }
      resolve(v);
      s.close();
    } });
    input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); go.click(); } });
    s.body.append(
      el('p', { class: 'small', text: t('This sign-in link was opened on a device that did not ask for it. Type the email address the link was sent to.') }),
      el('label', { class: 'f' }, [t('Your email address'), input]),
      hint,
      el('div', { class: 'row end' }, [el('button', { class: 'btn ghost', type: 'button', text: t('Cancel'), onclick: () => s.close() }), go]),
    );
    setTimeout(() => input.focus(), 30);
  });
}

/* ---------------------------------------------------------------- at the start, on a device in use */

/**
 * Once at start (app.js), on a device that is not signed in: the sheet "Sign
 * in or create your account", after the splash, so the sign-in is the first
 * thing the app asks and not a row to find under Settings. It comes once per
 * device: closing it, with "Not now" or the ✕, is remembered on the device
 * (settings.signinAsked, store.js DEVICE_ONLY), and Settings → Your account
 * keeps the way in. A device the account signed out (sync.js kicked) is asked
 * again at its next start. A fresh device asks the same in its first-time
 * setup (welcome.js), so app.js leaves this out while that walk is due; and
 * an address that is more than a tab (a verse, an open preparation, a card
 * at the altar, a sync link) is not interrupted.
 */
export function offerAtStart() {
  if (!Account.enabled() || Account.isSignedIn() || Account.pendingAtStart() || state.settings.signinAsked) return;
  const parts = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  if (parts.length > 1 || parts[0] === 'join') return;
  const splash = document.getElementById('splash');
  setTimeout(() => {
    if (Account.isSignedIn() || document.querySelector('.overlay')) return;   // signed in meanwhile, or another sheet stands already
    offerSheet();
  }, splash ? Math.max(0, 1300 - performance.now()) + 700 : 150);
}

/** The sheet: the two ways in, and "Not now". */
function offerSheet() {
  const s = sheet(t('Sign in or create your account'), { onclose: () => saveSetting('signinAsked', new Date().toISOString()) });
  s.root.classList.add('signin-offer');
  s.body.append(el('div', {}, [
    el('p', { class: 'small', text: t('With your Google account, or with a link sent to your email. The first sign-in creates your account. From then on your notes, preparations, settings and keys follow you to every device where you sign in, and a lost device loses nothing.') }),
    signInBox(() => s.close()),
    Sync.mode() === 'code' ? el('p', { class: 'small', text: t('This device syncs with a code now. When you sign in, the code sync stops here and everything on this device goes into your account.') }) : null,
    el('p', { class: 'muted small', text: t('Not now? The app works as before, and Settings → Your account has the sign-in whenever you want it.') }),
    el('div', { class: 'row end' }, [el('button', { class: 'btn ghost', type: 'button', text: t('Not now'), onclick: () => s.close() })]),
  ]));
}

/* ---------------------------------------------------------------- Settings → Your account */

/** "Synced 3 minutes ago": the time of the last sync in words. */
function ago(iso) {
  if (!iso) return t('Not synced yet.');
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (s < 60) return t('Synced just now.');
  if (s < 3600) return t('Synced {ago}.', { ago: tn(Math.round(s / 60), '{n} minute ago', '{n} minutes ago') });
  if (s < 86400) return t('Synced {ago}.', { ago: tn(Math.round(s / 3600), '{n} hour ago', '{n} hours ago') });
  return t('Synced on {date}.', { date: fmtDate(iso, true) });
}

/** "today", "yesterday" or the date: when a device was last seen. */
function seenWords(iso) {
  if (!iso) return t('not seen yet');
  const days = Math.floor((Date.now() - Date.parse(iso)) / 86400000);
  if (days <= 0) return t('today');
  if (days === 1) return t('yesterday');
  return fmtDate(iso, false);
}

/** How the person signed in, in words. */
function howSignedIn(provider) {
  if (provider === 'google.com') return t('with Google');
  if (provider === 'password' || provider === 'emailLink') return t('with an email link');
  return '';
}

/**
 * The body of Settings → Your account. Signed in: who, the sync's state, the
 * devices seen and the ways out. Not signed in: why to, and the ways in. It
 * redraws itself as the sign-in and the sync change, until it leaves the page.
 */
export function accountBody() {
  const body = el('div', { class: 'account' });
  let first = true, stopA = null, stopS = null, asked = false;
  const draw = () => {
    if (!first && !body.isConnected) { if (stopA) stopA(); if (stopS) stopS(); return; }
    first = false;
    clear(body);
    const u = Account.user();
    if (!u) { body.append(notSignedIn()); return; }
    body.append(signedIn(u, Sync.getStatus()));
    if (!asked) { asked = true; Sync.refreshAccount(); }   // the devices seen, fresh from the server, once each time the section is opened
  };
  stopA = Account.onStatus(draw);
  stopS = Sync.onStatus(draw);
  draw();
  return body;
}

function notSignedIn() {
  return el('div', {}, [
    el('p', { class: 'small', text: t('Sign in once, and your notes, preparations, settings, Church files and keys follow you to every device where you sign in. Lose a device, sign in on the next one, and everything is back: there is no code to keep.') }),
    signInBox(),
    el('p', { class: 'muted small', text: t('With your Google account, or with a link sent to your email. The app never sees your Google password; Google only tells it who you are.') }),
    Sync.mode() === 'code' ? el('p', { class: 'small', text: t('This device syncs with a code now. When you sign in, the code sync stops here and everything on this device goes into your account.') }) : null,
  ]);
}

function signedIn(u, st) {
  const n = Sync.summary();
  const dot = el('span', { class: 'sync-dot' + (st.busy ? ' busy' : st.error ? ' error' : ''), 'aria-hidden': 'true' });
  const line = el('span', { class: 'grow', role: 'status', text: st.busy ? t('Syncing…') : ago(st.lastAt) });
  const syncBtn = el('button', { class: 'btn small ghost', type: 'button', text: t('Sync now'), disabled: st.busy, onclick: () => Sync.syncNow() });
  const carry = el('input', { type: 'checkbox', checked: st.carryKeys });
  carry.addEventListener('change', async () => { await Sync.setCarryKeys(carry.checked); toast(carry.checked ? t('Your keys travel with your account from now on.') : t('Your keys stay on each device from now on.')); });
  const how = howSignedIn(u.provider);
  const devices = st.devices || [];
  return el('div', {}, [
    el('div', { class: 'account-who' }, [
      el('b', { text: t('Signed in as {name}', { name: u.name || u.email }) }),
      el('span', { class: 'muted small', text: [u.name && u.email ? u.email : '', how].filter(Boolean).join(' · ') }),
    ]),
    el('div', { class: 'row sync-status' }, [dot, line, syncBtn]),
    st.error ? el('p', { class: 'small error', text: st.error }) : null,
    el('p', { class: 'small', text: t('In your account, and on every device where you are signed in: {notes}, {sermons}, {texts}, {guides}, {booklets}, {handbooks} and the Catechism text{cat}. A change here reaches the others within a few seconds of their opening the app.', {
      notes: tn(n.notes, '{n} note', '{n} notes'), sermons: tn(n.sermons, '{n} preparation', '{n} preparations'),
      texts: tn(n.texts, '{n} pasted chapter', '{n} pasted chapters'), guides: tn(n.guides, '{n} Guide', '{n} Guides'), booklets: tn(n.liturgy, '{n} altar booklet', '{n} altar booklets'), handbooks: tn(n.handbooks, '{n} handbook', '{n} handbooks'),
      cat: n.catechism ? '' : t(' (not loaded here)'),
    }) }),
    el('p', { class: 'small account-devices-head' }, [el('b', { text: t('Devices signed in') + ': ' }), devices.length ? '' : t('only this one so far.')]),
    devices.length ? el('ul', { class: 'small account-devices' }, devices.map(d => el('li', { text: `${Account.kindName(d.kind)}${d.me ? ' (' + t('this device') + ')' : ''} · ${seenWords(d.seen)}` }))) : null,
    el('div', { class: 'row' }, [
      el('button', { class: 'btn small ghost', type: 'button', text: t('Sign out of this device'), onclick: () => signOutSheet() }),
      el('button', { class: 'btn small ghost', type: 'button', text: t('Sign out everywhere'), onclick: () => signOutEverywhere() }),
      el('button', { class: 'btn small ghost danger', type: 'button', text: t('Delete the copy on the server'), onclick: () => deleteCopy() }),
    ]),
    el('label', { class: 'check sync-keys' }, [carry, el('span', { class: 'grow', text: t('Carry my keys too (API.Bible, YouVersion, Anthropic and ElevenLabs), so I need not paste them again on another device.') })]),
    el('p', { class: 'small heads-up' }, [
      el('b', { text: t('Good to know') + ': ' }),
      t('if the app is removed from this device, or a device is lost, nothing is lost: sign in again and it all comes back. "Sign out everywhere" is for a device you no longer have: every device, this one too, then signs in again, and the lost one is cut off from your account.'),
    ]),
  ]);
}

/** Signing out of this device: its copy goes, unless the device is only the person's. The last changes go up first. */
function signOutSheet() {
  const s = sheet(t('Sign out of this device'));
  const keep = el('input', { type: 'checkbox' });
  const hint = el('p', { class: 'hint small muted' });
  const go = el('button', { class: 'btn', type: 'button', text: t('Sign out') });
  go.addEventListener('click', async () => {
    go.disabled = true;
    hint.classList.remove('error');
    if (!keep.checked) {
      hint.textContent = t('Sending the last changes to your account…');
      await Sync.syncNow();
      const st = Sync.getStatus();
      if (st.error || Sync.hasUnsent()) {
        hint.textContent = t('The last changes on this device have not reached your account yet ({error}). Connect to the internet and try again, or tick "Keep a copy on this device".', { error: st.error || t('not sent yet') });
        hint.classList.add('error');
        go.disabled = false;
        return;
      }
    }
    await Sync.disable();
    await Account.signOut();
    if (!keep.checked) await wipeProfile();
    s.close();
    document.dispatchEvent(new CustomEvent('sb-account'));   // the open screen is drawn again without the account's things
    toast(keep.checked ? t('Signed out. Everything stays on this device; sign in again to keep it the same as your account.') : t('Signed out. This device is empty now; sign in again and everything comes back.'));
  });
  s.body.append(
    el('p', { class: 'small', text: t('Your notes, preparations, settings and keys are taken off this device. They stay in your account and come back the moment you sign in again, here or anywhere.') }),
    el('label', { class: 'check' }, [keep, el('span', { class: 'grow', text: t('Keep a copy on this device (for a device that is only yours)') })]),
    hint,
    el('div', { class: 'row end' }, [el('button', { class: 'btn ghost', type: 'button', text: t('Cancel'), onclick: () => s.close() }), go]),
  );
}

/** Every device signs in again; a lost one is cut off. This device's last changes go up first. */
async function signOutEverywhere() {
  if (!(await confirmBox(t('Sign out everywhere? Every device, this one too, has to sign in again, and a device you no longer have is cut off from your account from now on. Nothing is deleted.'), t('Sign out everywhere'), true))) return;
  const b = busy(t('Signing out everywhere'));
  b.say(t('Sending the last changes of this device to your account…'));
  try {
    await Sync.signOutEverywhere();
    b.done();
    toast(t('Signed out everywhere. Sign in again on this device to carry on, and on each of your other devices when you next use it.'));
  } catch (e) {
    b.fail(e.message || t('Could not sign out everywhere.'));
  }
}

/** The account's copy on the server goes; every device is signed out and keeps what it has. */
async function deleteCopy() {
  if (!(await confirmBox(t('Delete your account\'s copy on the server? Every device is signed out and keeps what it has. Signing in again later starts the account afresh from that device.'), t('Delete the copy'), true))) return;
  try {
    await Sync.deleteAccountCopy();
    toast(t('The copy on the server was deleted. This device is signed out and keeps everything.'));
  } catch (e) {
    toast(e.message || t('Could not delete the copy.'), true);
  }
}
