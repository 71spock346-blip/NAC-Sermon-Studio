/*
 * "Read in Afrikaans on BibleSA ↗": the link to a passage on the Bible
 * Society of South Africa's free Bible site, wherever the app names a place
 * in the Bible.
 *
 * The Afrikaans Bibles are copyrighted, and the Society does not license
 * their text to other apps (its answer of 2026-12-03 to the minister's
 * request); it asked for links to BibleSA instead, where every passage has
 * an address of its own, https://www.biblesa.co.za/af/bybel/AFR83/MAT.18.21
 * (bible.js bibleSaUrl). So beside a chapter in the reader, the text word of
 * a preparation and of the Sunday screen, a verse the sermon names, a note
 * and the Guide's text word, one link opens the same passage there, in a new
 * tab, and the minister comes back to the app afterwards. The Bible text
 * itself stays on BibleSA; the app keeps none of it. The chapters pasted in
 * by hand (paste.js) are another matter and stay as they are.
 *
 * The version the links open is chosen under Settings → Translations
 * (saBible: AFR83 by default, or AFR20 or AFR53). Where the app already shows
 * an Afrikaans Bible, the link says "Read on BibleSA" and opens that version.
 */
import { el } from './ui.js';
import { t } from './i18n.js';
import { formatRef } from './books.js';
import { state } from './store.js';
import { EXTERNAL, saVersion, bibleSaUrl } from './bible.js';

/** Whether a translation's short name ("AFR83", "Afrikaans 1983-vertaling") is an Afrikaans Bible's. */
export function isAfrikaans(short) {
  const x = String(short || '').trim();
  if (!x) return false;
  const ext = EXTERNAL.find(e => e.label.toLowerCase() === x.toLowerCase() || e.name.toLowerCase() === x.toLowerCase());
  return ext ? ext.lang === 'af' : /^afr|afrikaans|bybel/i.test(x);
}

/**
 * The BibleSA version to link to beside a text: the Afrikaans Bible shown
 * (`shown` is its short name, "AFR83"), else the one chosen in Settings.
 */
export function versionFor(shown) {
  const x = String(shown || '').trim().toLowerCase();
  return EXTERNAL.find(e => e.sa && e.lang === 'af' && (e.label.toLowerCase() === x || e.name.toLowerCase() === x)) || saVersion();
}

/** The address of a reference ({book, chapter, verse}) on BibleSA, in the version for the text shown; null where BibleSA has no page for it. */
export function urlFor(ref, shown = '') {
  if (!ref || !ref.book || !ref.chapter) return null;
  return bibleSaUrl(versionFor(shown), ref.book, ref.chapter, ref.verse || null);
}

/**
 * The link itself: an <a> that opens the passage on BibleSA in a new tab, or
 * null when there is nothing to link to (no reference, a book BibleSA lacks).
 *   shown  the short name of the translation whose text stands beside the
 *          link ("NKJV", "AFR83"): an Afrikaans one makes the link
 *          "Read on BibleSA" to that version; anything else "Read in
 *          Afrikaans on BibleSA" to the version chosen in Settings
 *   short  "AFR83 ↗" alone, for a row of buttons or a pill
 *   cls    the classes of the link: 'sa-link' (the plain link) by default;
 *          'btn small ghost' or 'pill link' make it one of those
 * The title and the label for a screen reader name the passage, the version
 * and that a new tab opens.
 */
export function link(ref, { shown = '', short = false, cls = 'sa-link' } = {}) {
  if (!ref || !ref.book || !ref.chapter) return null;
  const v = versionFor(shown);
  const href = bibleSaUrl(v, ref.book, ref.chapter, ref.verse || null);
  if (!href) return null;
  const af = isAfrikaans(shown);
  const text = short ? `${v.label} ↗` : af ? t('Read on BibleSA ↗') : t('Read in Afrikaans on BibleSA ↗');
  const name = t('{ref} in the {version} on BibleSA (opens in a new tab)', { ref: formatRef(ref, state.settings.bookLang), version: v.label });
  return el('a', { class: cls, href, target: '_blank', rel: 'noopener', text, title: name, 'aria-label': name });
}
