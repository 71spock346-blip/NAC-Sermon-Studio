/*
 * Where the Scripture text comes from.
 *
 * Two translations travel with the app as JSON files in data/: the King James
 * Version with the Apocrypha and the World English Bible with the
 * Deuterocanon. Both are public domain, so they can be bundled and read
 * offline.
 *
 * The NKJV and the Afrikaans Bibles are copyrighted and cannot be shipped.
 * They are read live, with the person's own keys, from two licensed services:
 * API.Bible and the YouVersion Platform. The keys are kept in Settings on the
 * device and never in this repository. Fetched chapters are cached (30 days
 * for API.Bible, the limit its terms allow; 7 days for YouVersion) so a
 * chapter read on Sunday morning is still there in the pulpit.
 */
import { state, cacheGet, cachePut, getText, textCount } from './store.js';
import { t } from './i18n.js';
import { BY_ID } from './books.js';   // which books are Apocrypha, for the BibleSA links

const API = 'https://api.scripture.api.bible/v1';
const YV = 'https://api.youversion.com/v1';

export const BUILT_IN = {
  kjv: { id: 'kjv', short: 'KJV', name: 'King James Version with Apocrypha', lang: 'en', builtin: true },
  web: { id: 'web', short: 'WEB', name: 'World English Bible with Deuterocanon', lang: 'en', builtin: true },
};

/* Where to read the licensed Bibles when there is no key: BibleSA (the Bible
   Society of South Africa's own free site, which carries the Afrikaans Bibles;
   `sa` is its code for the version), YouVersion and BibleGateway deep links,
   opened in the browser. The Society does not license its Afrikaans text to
   other apps (its answer of 2026-12-03) and asks for links to BibleSA instead,
   so the Afrikaans Bibles are read there: bibleSaUrl below, biblesa.js. */
export const EXTERNAL = [
  { id: 'nkjv', label: 'NKJV', name: 'New King James Version', holder: 'Thomas Nelson', lang: 'en', you: { v: 114, abbr: 'NKJV' }, gateway: 'NKJV' },
  { id: 'afr83', label: 'AFR83', name: 'Afrikaans 1983-vertaling', holder: 'Bybelgenootskap van Suid-Afrika', lang: 'af', you: { v: 6, abbr: 'AFR83' }, sa: 'AFR83' },
  { id: 'afr20', label: 'AFR20', name: 'Die Bybel 2020-vertaling', holder: 'Bybelgenootskap van Suid-Afrika', lang: 'af', you: { v: 3499, abbr: 'AFR20' }, sa: 'AFR20' },
  { id: 'afr53', label: 'AFR53', name: 'Afrikaans 1933/1953-vertaling', holder: 'Bybelgenootskap van Suid-Afrika', lang: 'af', you: { v: 5, abbr: 'AFR53' }, sa: 'AFR53' },
];

const memory = new Map();   // url -> parsed JSON, so a chapter is fetched once per visit

async function fetchJson(url) {
  if (memory.has(url)) return memory.get(url);
  const p = fetch(url).then(r => {
    if (!r.ok) throw new Error(`Could not load ${url} (${r.status})`);
    return r.json();
  });
  memory.set(url, p);
  try { return await p; } catch (e) { memory.delete(url); throw e; }
}

/** The body as JSON. An empty body (204 No Content, some 404s) gives null instead of a parse error. */
async function readJson(r) {
  const text = await r.text();
  if (!text.trim()) return null;
  try { return JSON.parse(text); } catch (e) { throw new Error(t('The service sent an answer the app could not read.')); }
}

/** Every source the person can read from: the bundled two, the API Bibles they ticked, and the versions they paste in themselves. */
export function sources() {
  const list = Object.values(BUILT_IN);
  for (const x of EXTERNAL) {
    if ((state.settings.myTexts || []).includes(x.id) || textCount(x.id)) {
      list.push({ id: 'mine:' + x.id, short: x.label, name: t('{name}, pasted in by you', { name: x.name }), lang: x.lang, builtin: false, provider: 'mine', ext: x });
    }
  }
  for (const b of state.settings.apiBibles || []) {
    list.push({ id: 'api:' + b.id, short: b.abbreviation || b.name, name: b.name, lang: b.language || '', builtin: false, apiId: b.id, provider: 'api' });
  }
  for (const b of state.settings.yvBibles || []) {
    list.push({ id: 'yv:' + b.id, short: b.abbreviation || b.name, name: b.name, lang: b.language || '', builtin: false, yvId: b.id, provider: 'yv' });
  }
  return list;
}

export function source(id) {
  return sources().find(s => s.id === id) || null;
}

/** Chapter counts per book for navigation (the bundled index; the canon is the same for the API Bibles). */
export async function bookIndex(sourceId) {
  const key = source(sourceId)?.builtin ? sourceId : 'kjv';
  const idx = await fetchJson(`data/${key}/index.json`);
  return idx.books;
}

/**
 * One whole book of a built-in translation, for the search (search.js):
 * {id, chapters: [[verse, …], …]}, or null when the translation does not
 * have the book. It is not kept here: the search keeps what it reads.
 */
export async function bookFile(sourceId, book) {
  const r = await fetch(`data/${sourceId}/${book}.json`);
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`Could not load ${book} (${r.status})`);
  return r.json();
}

export async function copyrightOf(sourceId) {
  const s = source(sourceId);
  if (!s) return '';
  if (s.builtin) return (await fetchJson(`data/${s.id}/index.json`)).copyright;
  if (s.provider === 'mine') return pastedCopyright(s.ext);
  if (s.provider === 'yv') return t('{name}. Scripture text from the YouVersion Platform, © its publisher.', { name: s.name });
  return t('{name}. Scripture text provided by API.Bible.', { name: s.name });
}

function pastedCopyright(ext) {
  return t('{name} © {holder}. Text you pasted in yourself, kept on this device only.', { name: ext.name, holder: ext.holder });
}

/**
 * One chapter: {verses: [{n, text}], title, copyright, fums, missing, unpasted}.
 * `missing` is set when the Bible does not contain the book (an Apocrypha
 * book in a Protestant Bible, for instance) instead of throwing; `unpasted`
 * when the person has not pasted that chapter of their own text in yet.
 */
export async function getChapter(sourceId, book, chapter) {
  const s = source(sourceId);
  if (!s) throw new Error(t('Unknown translation'));
  if (s.builtin) {
    let data;
    try { data = await fetchJson(`data/${s.id}/${book}.json`); } catch (e) { return { verses: [], missing: true }; }
    const verses = (data.chapters[chapter - 1] || []).map((text, i) => ({ n: i + 1, text }));
    if (!verses.length) return { verses: [], missing: true };
    return { verses, title: data.titles ? data.titles[String(chapter)] : undefined };
  }
  if (s.provider === 'mine') {
    const t = await getText(s.ext.id, book, chapter);
    if (!t) return { verses: [], unpasted: true };
    return { verses: t.verses, title: t.title || undefined, copyright: pastedCopyright(s.ext) };
  }
  if (s.provider === 'yv') return yvChapter(s.yvId, book, chapter);
  return apiChapter(s.apiId, book, chapter);
}

/* ---------------------------------------------------------------- API.Bible */

function apiHeaders() {
  const key = (state.settings.apiKey || '').trim();
  if (!key) throw new Error(t('Add your API.Bible key in Settings to read this translation.'));
  return { 'api-key': key, 'Accept': 'application/json' };
}

async function apiGet(path) {
  let r;
  try {
    r = await fetch(API + path, { headers: apiHeaders() });
  } catch (e) {
    throw new Error(t('No connection to API.Bible. Check your network, or read the bundled KJV.'));
  }
  if (r.status === 204 || r.status === 404) return null;
  if (!r.ok) {
    const e = new Error(r.status === 401 || r.status === 403 ? t('API.Bible did not accept the key. Check it in Settings.')
      : r.status === 429 ? t('API.Bible limit reached for this month. Cached chapters still work.')
      : t('API.Bible error {status}', { status: r.status }));
    e.status = r.status;   // for a caller that can do something else on one answer (apiSearch)
    throw e;
  }
  return readJson(r);
}

/** The Bibles this key may read: [{id, abbreviation, name, language}]. */
export async function listBibles() {
  const res = await apiGet('/bibles');
  if (!res) return [];
  return res.data.map(b => ({
    id: b.id,
    abbreviation: b.abbreviationLocal || b.abbreviation,
    name: b.nameLocal || b.name,
    language: b.language ? (b.language.nameLocal || b.language.name) : '',
    description: b.descriptionLocal || b.description || '',
  })).sort((a, b) => (a.language + a.name).localeCompare(b.language + b.name));
}

/** Split "[1] In the beginning ... [2] And the earth" into verses. */
function parseApiText(content) {
  const verses = [];
  const re = /\[(\d+)\]\s*/g;
  let m, last = null, lastIndex = 0;
  while ((m = re.exec(content))) {
    if (last !== null) verses.push({ n: last, text: content.slice(lastIndex, m.index).replace(/\s+/g, ' ').trim() });
    last = parseInt(m[1], 10);
    lastIndex = re.lastIndex;
  }
  if (last !== null) verses.push({ n: last, text: content.slice(lastIndex).replace(/\s+/g, ' ').trim() });
  else if (content.trim()) verses.push({ n: 1, text: content.trim() });
  return verses;
}

async function apiChapter(bibleId, book, chapter) {
  const cacheKey = `api:${bibleId}:${book}.${chapter}`;
  const hit = await cacheGet(cacheKey);
  if (hit) return hit;
  const q = 'content-type=text&include-verse-numbers=true&include-titles=false&include-notes=false' +
    '&include-chapter-numbers=false&include-verse-spans=false';
  const res = await apiGet(`/bibles/${bibleId}/chapters/${book}.${chapter}?${q}`);
  if (!res) return { verses: [], missing: true };
  const out = {
    verses: parseApiText(res.data.content || ''),
    copyright: res.data.copyright || '',
    reference: res.data.reference,
    fums: res.meta && res.meta.fumsNoScript ? res.meta.fumsNoScript : '',
  };
  cachePut(cacheKey, out).catch(() => {});
  return out;
}

/**
 * The verses of an API.Bible translation that carry the words typed
 * (search.js): {verses: [{id, text}], total, fums}. API.Bible does the
 * searching: a verse must have every word, in any order, and it forgives a
 * spelling slip by itself (fuzziness AUTO). The best matches come first,
 * or with `sort` 'canonical' the verses in the order of the Bible.
 * `range` narrows the search to a stretch of the Bible, as a passage id such
 * as "MAT.1.1-REV.22.21", or to one book by its id ("JHN").
 */
export async function apiSearch(bibleId, words, { range = '', limit = 50, offset = 0, sort = 'relevance' } = {}) {
  const q = `query=${encodeURIComponent(words)}&limit=${limit}&offset=${offset}` + (range ? `&range=${encodeURIComponent(range)}` : '');
  let res;
  try {
    res = await apiGet(`/bibles/${bibleId}/search?${q}&sort=${sort}&fuzziness=AUTO`);
  } catch (e) {
    // the key reads this translation, so a refusal here is about searching it
    if (e.status === 401 || e.status === 403) throw new Error(t('API.Bible does not allow a search in this translation.'));
    if (e.status !== 400) throw e;
    res = await apiGet(`/bibles/${bibleId}/search?${q}`);   // the order and the forgiving of slips were refused: the plain search
  }
  if (!res) throw new Error(t('API.Bible has no search for this translation.'));   // no answer at all (204 or 404); a search without verses is answered with an empty list
  const data = res.data || {};
  const verses = (data.verses || []).map(v => ({ id: String(v.id || ''), text: String(v.text || '').replace(/\s+/g, ' ').trim() }));
  return { verses, total: Number(data.total) || verses.length, fums: res.meta && res.meta.fumsNoScript ? res.meta.fumsNoScript : '' };
}

/* ---------------------------------------------------------------- YouVersion Platform */

function yvHeaders() {
  const key = (state.settings.yvKey || '').trim();
  if (!key) throw new Error(t('Add your YouVersion app key in Settings to read this translation.'));
  return { 'X-YVP-App-Key': key, 'Accept': 'application/json' };
}

async function yvGet(path) {
  let r;
  try {
    r = await fetch(YV + path, { headers: yvHeaders() });
  } catch (e) {
    throw new Error(t('No connection to YouVersion. Check your network, or read the bundled KJV.'));
  }
  // 204 means nothing matches (a language with no Bibles for this key); it is not an error.
  if (r.status === 204 || r.status === 404) return null;
  if (r.status === 401) throw new Error(t('YouVersion did not accept the app key. Check it in Settings.'));
  if (r.status === 403) throw new Error(t('This Bible is not licensed to your YouVersion app yet. Request it for your app at platform.youversion.com, then try again.'));
  if (r.status === 412) throw new Error(t('YouVersion says this app was archived or removed. Create a new app at platform.youversion.com and paste its key in Settings.'));
  if (r.status === 429) throw new Error(t('YouVersion limit reached for now. Cached chapters still work.'));
  if (!r.ok) {
    const body = await readJson(r).catch(() => null);
    throw new Error(t('YouVersion error {status}', { status: r.status }) + (body && body.message ? `: ${body.message}` : ''));
  }
  return readJson(r);
}

/**
 * The Bibles the app key may read, one language at a time (the Platform only
 * answers for the first language that has Bibles): [{id, abbreviation, name, language}].
 * With allAvailable, everything YouVersion carries in that language, licensed or not.
 */
let yvFields = '&fields[]=id&fields[]=abbreviation&fields[]=localized_abbreviation&fields[]=title&fields[]=localized_title&fields[]=language_tag';

export async function yvListBibles(languages, { allAvailable = false } = {}) {
  const out = new Map();
  for (const lang of languages) {
    let token = '';
    for (let page = 0; page < 100; page++) {   // the whole catalogue is a few thousand Bibles at most
      const q = `language_ranges[]=${encodeURIComponent(lang)}&page_size=99` + (allAvailable ? '&all_available=true' : '') + (token ? `&page_token=${encodeURIComponent(token)}` : '');
      let res;
      try {
        res = await yvGet(`/bibles?${q}${yvFields}`);
      } catch (e) {
        // the slim field list was refused: ask for whole Bible records instead
        if (!yvFields || !/error 4(00|22)/.test(e.message)) throw e;
        yvFields = '';
        res = await yvGet(`/bibles?${q}`);
      }
      if (!res) break;   // 204: no Bibles in this language for this key
      for (const b of res.data || []) {
        out.set(b.id, { id: b.id, abbreviation: b.abbreviation || b.localized_abbreviation || String(b.id), name: b.localized_title || b.title || b.abbreviation, language: b.language_tag || lang });
      }
      token = res.next_page_token || '';
      if (!token) break;
    }
  }
  return [...out.values()].sort((a, b) => (a.language + a.name).localeCompare(b.language + b.name));
}

/**
 * Everything YouVersion carries in those languages, each marked `licensed`:
 * whether this app key may read its text. Only the passage endpoint checks the
 * licence, so the licensed list is compared with the whole catalogue here.
 */
export async function yvCatalogue(languages) {
  const licensed = await yvListBibles(languages);
  const ids = new Set(licensed.map(b => String(b.id)));
  let all = [];
  try { all = await yvListBibles(languages, { allAvailable: true }); } catch (e) { all = []; }
  const out = new Map(all.map(b => [String(b.id), { ...b, licensed: ids.has(String(b.id)) }]));
  for (const b of licensed) if (!out.has(String(b.id))) out.set(String(b.id), { ...b, licensed: true });
  return [...out.values()].sort((a, b) => (b.licensed - a.licensed) || (a.language + a.name).localeCompare(b.language + b.name));
}

/** The licence YouVersion applies to a Bible: {id, name, uri} or null. */
export async function yvLicence(bibleId) {
  const res = await yvGet(`/licenses?bible_id=${encodeURIComponent(bibleId)}`);
  const lic = res && Array.isArray(res.data) ? res.data[0] : null;
  return lic ? { id: lic.id, name: lic.name || t('Licence {id}', { id: lic.id }), uri: lic.uri || '' } : null;
}

/**
 * Split the Platform's chapter HTML into verses. YouVersion marks each verse
 * with class "verse vN" (a verse split over paragraphs appears more than once)
 * and its number in a "label" span; headings and notes are dropped.
 */
export function parseYvHtml(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const byN = new Map();
  for (const node of doc.querySelectorAll('.verse')) {
    const cls = node.getAttribute('class') || '';
    const m = cls.match(/\bv(\d+)\b/);
    const usfm = node.getAttribute('data-usfm') || '';
    const n = m ? parseInt(m[1], 10) : parseInt((usfm.split('.')[2] || ''), 10);
    if (!n) continue;
    const copy = node.cloneNode(true);
    for (const x of copy.querySelectorAll('.label, .note, .heading, .footnote, sup')) x.remove();
    const text = copy.textContent.replace(/\s+/g, ' ').trim();
    if (!text) continue;
    byN.set(n, byN.has(n) ? byN.get(n) + ' ' + text : text);
  }
  return [...byN.entries()].sort((a, b) => a[0] - b[0]).map(([n, text]) => ({ n, text }));
}

async function yvChapter(bibleId, book, chapter) {
  const cacheKey = `yv:${bibleId}:${book}.${chapter}`;
  const hit = await cacheGet(cacheKey, 7);
  if (hit) return hit;
  const res = await yvGet(`/bibles/${bibleId}/passages/${book}.${chapter}?format=html&include_headings=false&include_notes=false`);
  if (!res) return { verses: [], missing: true };
  let verses = parseYvHtml(res.content || '');
  if (!verses.length) {
    // no verse markup: show the chapter as one block rather than nothing
    const plain = new DOMParser().parseFromString(res.content || '', 'text/html').body.textContent.replace(/\s+/g, ' ').trim();
    if (!plain) return { verses: [], missing: true };
    verses = [{ n: 1, text: plain }];
  }
  const out = { verses, copyright: '', reference: res.reference, fums: '' };
  cachePut(cacheKey, out).catch(() => {});
  return out;
}

/* ---------------------------------------------------------------- links out */

/** https://www.bible.com/bible/114/JHN.3.16.NKJV */
export function youVersionUrl(ext, book, chapter, verse) {
  const v = verse ? `.${verse}` : '';
  return `https://www.bible.com/bible/${ext.you.v}/${book}.${chapter}${v}.${ext.you.abbr}`;
}

/*
 * BibleSA has no Apocrypha in the 1983 and 2020 Bibles, but the 2020
 * edition with the Deuterocanonical books (AFR20DC) carries these seven, so
 * their chapters link there whatever version is chosen. For a book BibleSA
 * lacks it shows Genesis 1 without a word, which would only mislead, so the
 * other Apocrypha get no link at all (bibleSaUrl gives null).
 */
export const SA_DEUTERO = { TOB: 'AFR20DC', JDT: 'AFR20DC', ESG: 'AFR20DC', WIS: 'AFR20DC', SIR: 'AFR20DC', BAR: 'AFR20DC', '1MA': 'AFR20DC', '2MA': 'AFR20DC' };

/** The Afrikaans Bible the BibleSA links open: the one chosen in Settings (its BibleSA code, 'AFR83' by default), as an entry of EXTERNAL. */
export function saVersion(code = state.settings.saBible) {
  return EXTERNAL.find(x => x.sa && x.sa === code) || EXTERNAL.find(x => x.id === 'afr83');
}

/**
 * The address of a chapter or verse on BibleSA, in the form the Bible
 * Society gave: https://www.biblesa.co.za/af/bybel/AFR83/MAT.18.21 (version,
 * then the book's code as books.js has it, the chapter and, when there is
 * one, the verse; the page shows the whole chapter). `ext` is an entry of
 * EXTERNAL or a BibleSA version code. Null for a version BibleSA does not
 * carry and for a book it lacks (see SA_DEUTERO).
 */
export function bibleSaUrl(ext, book, chapter, verse) {
  let code = typeof ext === 'string' ? ext : ext && ext.sa;
  if (!code || !book || !chapter) return null;
  const b = BY_ID[book];
  if (b && b.group === 'ap') { code = SA_DEUTERO[book]; if (!code) return null; }
  return `https://www.biblesa.co.za/af/bybel/${code}/${book}.${chapter}${verse ? '.' + verse : ''}`;
}

export function bibleGatewayUrl(refText, version) {
  return `https://www.biblegateway.com/passage/?search=${encodeURIComponent(refText)}&version=${version || 'NKJV'}`;
}

/** The text of a few verses as one string, for a sermon or the clipboard. */
export function joinVerses(verses, from, to) {
  return verses
    .filter(v => v.n >= from && v.n <= (to || from))
    .map(v => `${v.n} ${v.text}`)
    .join(' ');
}

/**
 * The words of a verse, or of a few (ref.verse to ref.verseEnd), from the
 * first of `sourceIds` that has them, for the verses a sermon names
 * (verses.js, prepare.js fetchQuotes): {text, short, lang, source}, or null
 * when none has them. A source that cannot answer (no key, no connection, a
 * chapter not pasted in yet, a book that Bible lacks) is passed over for the
 * next. A passage carries its verse numbers, as the text word does
 * (joinVerses); one verse comes bare.
 */
export async function versesFrom(sourceIds, ref) {
  for (const id of sourceIds) {
    const s = source(id);
    if (!s || !ref || !ref.verse) continue;
    let ch;
    try { ch = await getChapter(id, ref.book, ref.chapter); } catch (e) { continue; }
    if (!ch || ch.missing || ch.unpasted) continue;
    const to = ref.verseEnd || ref.verse;
    const vs = (ch.verses || []).filter(v => v.n >= ref.verse && v.n <= to && String(v.text || '').trim());
    if (!vs.length) continue;
    return { text: vs.length > 1 ? joinVerses(vs, ref.verse, to) : String(vs[0].text).trim(), short: s.short, lang: s.lang || '', source: id };
  }
  return null;
}
