# Study Bible

A personal study bible for a New Apostolic Church minister: Scripture in several
translations, the person's own notes on verses, an index of where the Catechism of
the New Apostolic Church refers to each verse, theological background to every book
of the Bible (and, with Claude, to any chapter or passage), and a guided path from a
text word to a divine service with printable sermon notes and a cue card.

Like the other apps in this repository it is a static site: no build step. It is
built from the `bible/` folder as its own Vercel project. The one piece of server
code is `api/sync.js`, a Vercel function that stores the locked parts of the sync
between the person's devices (see "Sync" below) and, since December 2026, checks
the sign-in of a device and keeps each account's copy (see "Your account").
On a phone, open the link and use "Add to Home Screen". The user manual is
`help.html` (the Help button in the app).

## Seating and communion

The Seating tab is the congregation's seating and communion plan: the floor plan of
the building, with the ministers put into the numbered seats and the hatched serving
stations, and the A4 sheet that comes out of it for WhatsApp. It was the standalone
Seating & Communion Planner and is now part of this app, which is what makes the
difference: the congregations' layouts, the saved plans and the roster of ministers
are rows in the `seating` store, so they travel with the sync and the backup. A layout
traced on a PC is on the phone and on the rector's devices without anyone sending a
file. The plan being worked on is the one thing that stays on its own device, until it
is saved, so two people are never editing each other's half-finished plan.

`seating-layouts.js` (the built-in congregations and the SVG), `seating-editor.js` (drag
the pieces of a layout) and `seating-pdf.js` (the sheet) are the standalone app's own
code, carried over as it was.

## The choir programme

The Choir tab is the conductor's Choir Programme Planner, which was also an app of its
own: the hymn index of 1317 entries, the music programme, the timed before-service
running order, the festive preparation form and the practices, each printed as the
workbook printed it. `choir-app.js` is that app's own code, handed its storage instead
of reaching for localStorage, and `choir-markup.js` is its page, with its six panes
renamed (`choir-tabs`, `choir-pane`, `#choir-<name>`) so they cannot be mistaken for
this app's tabs. Its stylesheet is held inside `#tab-choir`.

Each service is a row of its own in the `choir` store, with the conductor's settings
and hymn edits beside it, so two devices that each write a programme keep both rather
than the last one to save winning.

## Birthdays and anniversaries

The Reminders tab is the Congregation Reminders app (repository `weddings-and-birdays`,
live on GitHub Pages) brought in as a tab. It reads the church office's Birthday Listing
and Marriage Anniversary Listing PDFs on the device (`reminders-lib.js`: pdf.js text
items, grouped into lines by y and into columns by the header's x positions, so a
surname such as VAN DER MERWE is never guessed at), keeps one roster keyed on the member
number (a new listing updates, never duplicates; the printed age becomes a birth year so
it stays right next year; a husband and wife are paired on surname, date and year), and
shows the dates coming up with a greeting for each (`reminders-templates.js`: the
wordings in English and Afrikaans, with and without a verse, filled in with the name,
the count and the sender). "Open in WhatsApp" is a `wa.me` link with the message in it.
`reminders-ics.js` writes the roster as a calendar file with a yearly rule and an alarm,
so the phone's calendar rings whether or not the app is open; `reminders-sheet.js`
exports the members without a number to Excel for a priest to fill in and reads the
sheet back, taking only the three columns they were asked for, matched on the member
number. The two Excel libraries (`vendor/write-excel-file.min.js`,
`vendor/read-excel-file.min.js`, MIT) are fetched only when a sheet is made or read.

`reminders.js` is the tab. Everything is rows in the `reminders` store, so it travels
with the sync and the backup: `person:<memberNo>` the roster, `sent:<eventId>` a
greeting marked sent (so two ministers greeting from one list see each other's), and
`settings` and `template:<id>` the tab's settings and the person's own wordings.
Settings left blank fall back to the app's own name, congregation and language. A
section filter lets ministers who share one congregation each see their own members.
`tools/fixtures/reminders-*.pdf` are fictional listings in the office's two layouts (August's, with a Month column; November's, without one and with address columns, the member number and title in one cell) for
trying the import; the real listings are personal data and are never committed.

## The month plan

Every month the district sends its programme as an Excel sheet: a title with the month,
a header of merged rows (DAY, DATE, a column per leader, DISTRICT CROSS BOOKINGS, Comments,
Ministries), a row per day with the day number only (the month rolls over where the
numbers drop; a date can take two rows), the district's notes, and a table of the
ministers with their codes. The Month plan tab opens that file on the device and gives
back the same file with the congregation's own column written in, plus a one-page
programme and a WhatsApp text for the priests, and a calendar feed Google Calendar
follows.

`plan-xlsx.js` reads and writes the .xlsx without a library: the zip is parsed by hand
and inflated with the browser's `DecompressionStream` (deflated again with
`CompressionStream`), the sheet's XML is read for its cells (shared and inline strings)
and merges, and the congregation's column is patched into that XML in place, as inline
strings, so the district's styles, widths, merges, conditional formats and picture stay
as they were. Inserting a column shifts the cell references, the merges, the `<cols>`,
the conditional-format ranges, the pane and selection and the drawing anchors to its
right. `plan-lib.js` turns the grid into a plan (`parseProgramme`: the month and year
from the title or the file name, the columns by their headings, the days with their
leaders, cross bookings and comments, the ministers, the notes), derives the service
days (every Sunday and Wednesday, plus any day the rector adds; a public holiday is off
and its Wednesday service moves to the day the note names, else the Thursday; a leader
the sheet puts in the congregation holds that service; a comment with the service's own
time attaches to it), sorts the sheet's lines into events (service, district, meeting,
deadline, and the rector's own, such as a service at another congregation) with the
rector's ticks over the defaults, and writes the iCalendar feed and the WhatsApp text. `plan-pdf.js` lays the month out as the A4
landscape grid the congregation's programme always was, with a second page listing
everything in full. `plan.js` is the tab.

What is kept is rows in the `plans` store, so it travels with the sync and the backup:
`plan:<year>-<month>` a month (the sheet as read, the rector's choices per date, the
ticks per event, and the file itself as base64, so the Excel file can be written on any
device) and `settings` the tab's settings (the congregation, the rector's code, his
ministers' labels with any he added or took off, the service times, which events go into
the calendar by default, and the feed's key). `api/plan.js` is the feed's Vercel function: PUT with the `X-Plan-Key`
header stores the calendar under the id derived from the key (the first 32 hex digits of
its SHA-256) in Vercel Blob, GET serves it as `text/calendar`, DELETE removes it; Google
Calendar subscribes to the GET address once ("Other calendars → From URL") and reads it a
few times a day. `tools/fixtures/plan-sample.xlsx` is a made-up district programme for
`tools/test_plan.mjs`; the real programme holds the ministers' mobile numbers and is
never committed.

## The Church's MIS

The MIS section (`src/mis.js`; under Tools in the side menu, on a phone under More, under the same heading)
opens the Church's MIS, https://mis.nac-sa.org.za/sign-in. The menu button and the More
row show the section and open the site at once; the section is the place to come back
to, with a button to open it again. In the installed app (`display-mode: standalone`, or
`navigator.standalone` on an iPhone) the app's own window goes to the site, 0.6 s after
the tap so that a save still waiting on a typed change is written first: a phone shows
the site over the app with a way back (Done on an iPhone, ✕ on Android), a PC shows it
in the app's window with a bar at the top whose ✕ returns to the app. In a browser tab
the site opens in a tab of its own (`noopener`). The sign-in happens on the site; the
app cannot see what is typed and keeps no password.

The site allows being shown inside another page (no X-Frame-Options and no
Content-Security-Policy on its pages, checked 2026-11-04), and the first version held
it in a frame; the sign-in went through but the site did not move on, because it signs
in with a cookie, which inside another site's page is a third-party cookie that the
browser holds back (Safari always, Chrome and Edge unless the site marks it for
cross-site use). A page of its own is the only place the cookie holds.

## Coming from the standalone apps

Settings has "Bring in a file from the old apps": save a backup in the standalone
Seating or Choir planner or the Congregation Reminders app and load it here, and the
layouts, plans, roster, choir programmes or congregants and sent marks come across and
travel with the sync from then on.

## How it looks

`styles.css` is the whole look, dressed like the Church's slides: the NAC blue
(#0168B5) with the white line emblem for the frame (the header on a phone, the side
menu on a PC), white pages, small spaced capitals over a heading, light-blue cards
and numbers in blue circles. Every letter is Montserrat, as Jerome asked: one variable
font for every weight, vendored under `vendor/fonts/` (SIL Open Font License) so a
phone and a PC look the same offline. The tokens `--display`, `--serif` and `--sans`
all point to `--font`, so one line changes the letters. "White" is that look,
"Paper" keeps the blue with warm cream pages, "Dark" is a deep blue for the night, and
"System" follows the device; they swap the same tokens, and the choice (Settings →
Appearance, or the reader's "Aa" button) is mirrored in localStorage so the page paints
in the right colours before the database is open. "Easy-read" swaps Montserrat for
plain letters (Verdana where the device has it) in the whole app, with more room in the
reading text. Under 760px the tabs are a bar under the thumb (five of them: Sunday,
Read, Notes, Prepare and More, which lists the other ten sections in groups, Handbooks
first and the Tools under a heading, `src/more.js`) and the text runs full width on white;
from 760px they are a side menu with every section (Sunday first; Seating, Choir,
Reminders, MIS and Reflection evening grouped under the heading Tools; the Catechism and
the Liturgy are rows under Handbooks; Church files sits before Settings) and each screen is a white page on a pale ground,
with the small blue emblem in its corner.

`icons/emblem-line.svg` is the official white line emblem, traced from
`icons/emblem-white.png`; the app draws it through a CSS mask (`.emblem`), so it takes
the colour of the text around it. The app icon is the official NAC icon: a square of
the Church blue with the white emblem 89% of its height, centred (`icons/emblem.svg`,
the browser tab; `icon-192.png`, `icon-512.png`, `apple-touch-icon.png`). In
`icon-maskable-512.png` the whole emblem stays inside the central circle (40% radius)
that every Android launcher shape keeps. The icon links carry `?v=2` in `manifest.json`,
`index.html`, `help.html` and `sw.js`; raise it whenever the icons change, so browsers
and installed apps fetch the new ones. The welcome screen in `index.html` (styled as the blue title slide) shows once
each time the app is opened and fades when `app.js` has drawn the first screen.

## Two languages

The interface speaks English or Afrikaans: the EN / AF switch is in the header on a
phone and at the foot of the side menu on a PC, and the same choice is under
Settings → Language and in the reader's "Aa" sheet. `src/i18n.js` is the layer: every
text the app shows goes through `t('English text')` (`tn()` for a count, `data-t`
attributes in `index.html`), with the English as the key, and `src/af.js` maps each
key to its Afrikaans, in the Church's own words from the Afrikaans Divine Service
Guide (godsdiens, Boodskap, Kategismus, preeknotas). A key without an entry falls back
to the English, so a new text never breaks the app; `python3 tools/check_i18n.py`
(from `bible/`) lists the texts without an Afrikaans entry and the entries no longer
used, so run it after adding a text or a line to `af.js`. Switching sets `uiLang` and
with it the book names (`bookLang`) and the language of Claude's suggestions
(`aiLang`), each still changeable on its own in Settings; the choice is mirrored to
localStorage (`sb-lang`) so the page paints in the right language before the database
is open, and `help.html` carries both languages and opens in the app's. The Bible text
stays in whichever translation is chosen; the Catechism's text and index are English.

## How it works

- **Texts.** Two public-domain translations are bundled as JSON in `data/`: the King
  James Version with the Apocrypha (`data/kjv/`) and the World English Bible with the
  Deuterocanon (`data/web/`). One file per book, `{"chapters": [[verse, ...], ...]}`,
  plus an `index.json` with chapter counts and the copyright line.
- **Licensed translations.** The NKJV and the Afrikaans Bibles are copyrighted and
  are not in the repository. `src/bible.js` reads them live from two services with
  the person's own keys, which live in the app's Settings on the device and are
  never exported: [API.Bible](https://scripture.api.bible) (chapter text with verse
  markers; cached 30 days as its terms allow, with the FUMS beacon and attribution
  they require) and the [YouVersion Platform](https://platform.youversion.com)
  (chapter HTML parsed into verses by `parseYvHtml`; cached 7 days). Without a key
  the reader links to the same chapter on YouVersion and BibleGateway.
- **Afrikaans on BibleSA.** The Bible Society of South Africa declined (3 December
  2026) to license its Afrikaans Bibles to other apps and asked for links to
  [BibleSA](https://www.biblesa.co.za), its free site, instead. So `src/biblesa.js`
  puts a link "Read in Afrikaans on BibleSA ↗" wherever a reference shows: under the
  chapter's title in the reader and in the bar of a tapped verse, beside the text word
  in a preparation, on the Sunday card and in the readings, in each verse box of the
  sermon on the screen, on a note and after the Guide's text word. The address is the
  Society's own form, `https://www.biblesa.co.za/af/bybel/AFR83/MAT.18.21`
  (`bible.js bibleSaUrl`: version, book code, chapter, verse; the page shows the
  whole chapter). The version is chosen under Settings → Translations (`saBible`:
  AFR83, AFR20 or AFR53); beside an Afrikaans text the link opens that version. The
  Apocrypha link to the 2020 edition with the Deuterocanonical books (`SA_DEUTERO`)
  where BibleSA has the book, and get no link where it does not, because BibleSA
  answers an unknown book with Genesis 1 and no message. `tools/test_biblesa.mjs`
  checks the addresses. The chapters pasted in by hand (below) are unchanged.
- **Finding a verse.** The box in the reader's bar takes a place or words
  (`reader.js`). A text with a number is tried as a place first (`books.js parseRef`,
  which also reads "Joh 3.16", "John 3 16", "Ps 23 vers 1" and, from this box, a
  book name with a slip in it: "Jhon 3:16"). Anything else is searched: the verses
  that carry the words are listed in place of the chapter at `#read/search/<words>`,
  with `/ot`, `/ap`, `/nt` or a book's id after it to narrow the list
  (`src/search.js`). The finding itself is `src/search-lib.js`, plain functions
  over text that `node tools/test_search.mjs` checks against both built-in Bibles:
  a verse must have every word that carries meaning; a word finds its endings
  ("love" finds "loved" and "loveth"), today's English finds the King James's
  ("your" finds "thy"), a word no verse has is looked up by its spelling
  ("sheperd" finds "shepherd") and the page says so; the small words ("the",
  "my") only decide the order; words in quotes must stand side by side; when no
  verse has all the words, the verses with most of them are given. The verses
  with the words close together come first. What is searched is the translation
  the reader is set to: the KJV and the WEB are read whole, once, and searched on
  the device; a pasted version in the chapters pasted; an API.Bible translation by
  API.Bible's own search, with the person's key (nothing of it is kept); a
  YouVersion translation cannot be searched, and then, or when API.Bible does not
  answer, the KJV is searched and the page says so. The page always names the
  text that was searched.
- **Catechism.** `data/catechism.json` is an index: section numbers, titles, the id of
  each section's page at nak.org, and the Bible verses each section quotes. The text
  of the sections is the Church's copyright and is not in the repository or on the
  site: the person loads it under Church files (`src/files.js`) straight from the
  Catechism's PDF, which `src/catechism-pdf.js` reads on the device (pdf.js through
  `booklet.js readPages`; the sections matched to the index by number and title, with
  the summaries, the footnotes and the table of the Ten Commandments) into IndexedDB; the
  `catechism-text.json` that `tools/build_catechism.py --text` made from the PDF's text
  loads there too. `node tools/test_catechism_pdf.mjs` checks the parser against a
  made-up fixture, and with a PDF or a pages file reads the real book. With it
  loaded, `src/catechism.js` shows the sections (with the book's own summaries,
  footnotes and the table of the Ten Commandments), searches them by word, and
  `src/pdf.js` prints the sections chosen for a service into the sermon notes. Where the
  helper is unlocked, the tab also has "Ask the Catechism" (`src/ask.js`): Claude answers a
  question from the sections `relevant()` picks, naming them. For that, and for the Handbooks
  tab, which searches and asks the Catechism together with the handbooks, `asHandbook()`
  gives the Catechism the shape of a loaded handbook.
- **Theology.** `src/theology.js` gives background at three levels: a book with its
  writer (`#theology/ROM`), a chapter (`#theology/ROM/8`) and a passage
  (`#theology/ROM/8/28-30`); `#theology` lists the books in the Catechism's groups
  (CNAC 1.2.2.2, 1.2.3, 1.2.4.2), the Apocrypha as "the later writings of the Old
  Testament". Built in, free and offline, is a short introduction to each of the 80
  books in `data/theology/en.json` and `af.json`, written for the app in plain words:
  `title`, `line` (one line on the book), `writer`, `when`, `to` (written for whom),
  `why`, `summary`, `themes`, `parts` (`[from, to, title]` by chapter), `key` verses
  (`"ROM.8.28"`) and `christ` (how it points to Christ). The two files hold the same
  parts and key verses, and `python3 tools/check_theology.py` checks that every book is
  there, every field is filled and every part and key verse exists in the KJV text.
  Beside each level stand the Catechism sections that quote it, counted from the
  index (`catechism.js quoting`), with the Catechism's own "in short" when its text is
  on the device. "Ask Claude" (`ai.js insight`, with the person's own key) adds the
  plain meaning, background, writer, place in the book, parts, key words, themes, what
  the Church teaches (from the Catechism text on the device, cited by section number
  only from the index), up to three readings of other Christians each marked as in
  line with New Apostolic teaching, different or left open, how it points to Christ,
  other passages, Catechism sections and a word for today; the instructions, the Creed
  and the index form a cached opening, so asking again soon costs less. The answer is
  kept in the `theology` store, one row per place and language (`en:ROM.8`,
  `af:ROM.8.28-30`), and goes with the sync and the backup file. Asking again keeps the
  answer it replaces in the row's `earlier` list, shown folded under the new one to read,
  put first again or remove; Remove asks first and takes away one answer, with Undo.
  Under it, "Save all of this" keeps everything the page shows (the verses or the book's introduction, all
  that Claude wrote and the Catechism sections, built once by `theology.js savedPage`)
  as a PDF (`pdf.js theologyPdf`, with `winAnsi` for Greek or Hebrew letters the PDF's
  letters lack) or as a Doctrine note. In the reader,
  "Theology" in the verse bar opens a sheet on the chosen verses and the button beside
  the chapter title opens the chapter. A PC has "Theology" in the side menu; the phone's
  bar keeps five tabs, so there it is listed under More and reached from the reader as
  well, and More stays lit.
- **The helper is the minister's own.** `src/lock.js`: under Settings → AI helper the
  minister chooses a password; the app keeps a PBKDF2 hash of it (`settings.helperLock`,
  which travels with the sync and the backup) and remembers an unlocked device in
  `settings.helperOpen` (device only). Where the helper is locked, nothing says it exists:
  Prepare, Notes and Reflection evening show none of Claude's buttons, panels or words,
  the Guide cannot be loaded, the sync code is not shown, Settings has only Theology's key
  box, the help page hides its part for the minister (class `mo`, shown by a small script
  that reads the same settings), and `ai.js` refuses every request but Theology's. The way
  in is five quick taps on the heading "AI helper" in Settings (`settings.js secretTap`),
  which open the password sheet. Theology stays open to anyone, with a key of their own
  (`settings.guestAiKey`, device only); the minister's key never goes out while the helper
  is locked (`ai.js activeKey`). Before a password is chosen, the helper shows wherever the
  minister's key is, as it did before.
- **AI helper.** `src/ai.js` calls Claude (Anthropic) straight from the browser with the
  person's own key (Settings → AI helper, on the device only, never exported), streaming
  and with the answer held to a JSON schema. Two jobs: a monthly Divine Service Guide
  (PDF, sent as a document block) comes back as one entry per service, which `src/guides.js`
  keeps in the `guides` store on the device, lists in the Prepare tab and uses to fill a
  preparation. A month's Guide can be loaded in English and in Afrikaans: `partnerOf` links each
  service to the same service in the other language (same text on the same day), the card switches
  between the two lists, a preparation follows the Guide it was started from and is preached in its
  language, and `switchEdition` moves it to the other one, changing only what still holds the Guide's
  own words; "Break down the article" under step 2 takes that article apart sentence by
  sentence (the Guide's words, the plain words, what it gives the sermon, and a Bible passage or
  Catechism section where one brings depth, each with a Use button, plus a study-sheet PDF and the
  whole article in plain words as one PDF, `src/plain.js`);
  "Suggest answers" under step 5 of a preparation returns the context of
  the text, key words, Catechism sections, cross references and sermon thoughts, each with
  a "Use" button; "Suggest the sermon" under step 4 returns the build itself (introduction,
  main points, application, conclusion, illustrations and, where it fits, a lighter moment, each with a line on why it works),
  drawing on the minister's own draft and notes. The Guide is the skeleton: one golden thread (`build.thread`, the one
  line the sermon says with the everyday picture that carries it; the minister's own `s.thread` is kept when he wrote
  one) is woven through every heading, each main point opens in the world of the text or in an everyday picture, and
  `build.woven` says for every part how the thread shows in it and the feeling it carries (`ai.js weaveRules`); "Use"
  on the thread keeps it in the box under step 4, from where it prints on the notes, the sermon and the cue cards. The introduction stands on the Guide's own introduction and opens, after the welcome, with a hook the whole sermon answers (`build.intro.hook`, shown under the introduction in the outline; "Use" on the Guide's introduction under step 3 puts its words in the box to build on). Under each main point the minister can write his own thought on it
  (`points[i].thought`); before the build, `readThoughts` has Claude read those thoughts and ask, in a sheet, about any
  that is unclear (the questions and answers stay under the point as `talk`, and `read` marks what Claude has seen, so
  only a changed thought is read again), then the outline weaves every thought in and reports where each went
  (`thoughts`). "Weave my thought into this point" under a point asks `weaveThought` for that point alone: its text
  comes back with the thought in it (or a question first, kept in `talk`), waits under the point as `weave` and goes
  in with "Use" (undoable); the rest of the sermon is left alone. `pdf.js sermonTextPdf` prints the sermon itself in reading order, from the preparation's boxes or from
  the outline (each of Claude's illustrations under the point it serves), beside the sermon notes and the cue card.
  The Illustrations box of step 7 is not part of the sermon (Read, the PDF, Altar mode, the voice): the minister
  tells an illustration within the part it serves, so it is there already; the sermon notes still print the box.
  Every verse the sermon names, "(John 1:14)", is at hand on the screen, not on paper: the reference is a button
  (`read.js withRefs`, `refButton`, `verseBox`), and a tap opens the verse at the end of the sentence that names it,
  in the Read sheet, in Altar mode and in Claude's suggestions in Prepare; under each box in Prepare a row "Verses:"
  (`prepare.js versesUnder`) does the same. The prints and the voice leave the verses out (Jerome, 2026-11-25: they
  are there to understand what the sermon refers to, not to be read out). `src/verses.js` finds the references and
  picks the words (`quoteOf`, `quotesFor`); `prepare.js fetchQuotes` fetches them once, from the text word's
  translation, else another Bible in the sermon's language, else the bundled English, via `bible.js versesFrom`,
  and keeps them in the preparation as `quotes`, so the screens and the other device have them offline (`read.js
  fetchMissing` fetches what is missing when the sermon is read from Sunday or Altar mode). A citation of the text
  word takes its words from step 1 (`s.text`), and step 4 shows the text word above the main points. A passage over six verses stays a reference, and
  a reference that is in no Bible is named under its box in Prepare ("Not found"). Opening the preparation asks the
  better Bibles again (a chapter pasted in since), and drops the words of verses no longer named.
  The main points always come from the Guide: the parts of
  its article, in its order, are main point 1, 2, 3 and so on (`guides.js mainPoints`); a preparation taken from the
  Guide starts with them, `ai.js` gives the model that list as fixed and `alignPoints` holds the answer to it (a point
  the model adds is left out, one it leaves out stays in the Guide's words), and without the article the model is told
  to propose none and to say so, unless the minister wrote the points himself or the service is a funeral or a
  wedding, which the Guide has no article for. The minister may move a point up or down under step 4 (the arrows
  beside its heading, 2026-12-05): each point keeps its number in the Guide (`guide`), `guides.js pointsInOrder`
  gives the Guide's parts in his order, and the model (told that the order is his), `alignPoints`, the notes, the
  sermon, the cue cards and the reflection slides all follow it. Every answer is written in short sentences and everyday words, shaped
  for the people the preparation names (age group, a line about the congregation, its own language) with the humour
  level the person chose (none at a funeral or a service for the departed) and the person's own note on how they preach
  (Settings → AI helper). Any suggestion can first be put into the person's own words in place: a tap on its
  text or its pencil opens its words in growing boxes, the change lives in the saved suggestion itself (so Use,
  "Use all", the study sheet and the next request carry it) and is kept with the preparation; the Guide's own
  words in the breakdown stay as they are. The Catechism sections' text and the Guide's article go along in the
  request when they are on the device; the Guide, like the Catechism, is the Church's text
  and stays out of the repository and the backup.
- **Notes in English and Afrikaans.** Each note card (`src/notes.js`) has an EN | AF switch. The
  note shows in the app's language when it has it, else as written. Tapping the other language
  has Claude translate it once (`ai.js translateNote`, effort low, Church words as the NAC in
  South Africa says them, quoted Bible verses left as they are); the translation is kept in the
  note as `alt` ({lang, title, body, of, at, model, edited}), so it syncs and backs up with it and
  switching needs no connection. `lang` is the language the note is written in, guessed from
  its short words (`guessLang`) until it is kept. `of` marks the note as translated: when the note
  changes later, the translation says so and offers "Translate again". Edit changes the language
  on the screen; the other stays. "Insert from my notes" in Prepare takes the preparation's language.
- **Theology in English and Afrikaans.** Each of Claude's answers in Theology (`src/theology.js`)
  has the same EN | AF switch. A place shows the language picked on its switch, else the
  language of Claude's answers when there is an answer in it, else the other. Tapping a language
  without an answer has Claude translate the one on the screen (`ai.js translateInsight`: the
  answer's words go piece by piece, `insightPieces`, so numbers, Catechism sections, Bible
  references and the marks on other churches' readings never change). The translation is kept
  as the row of that language (`af:COL.1`), its answer marked `translated` ({from, of}), so it
  syncs and backs up like any answer; `of` marks the answer it came from, and when that one
  changes, the translation says so and offers "Translate again" (the old translation goes under
  the new one, as with Ask again). The list under Theology and a chapter's passages show each
  place once, in the language it opens in.
- **Church files.** `src/files.js` (`#files`) is the one place where the Church's own texts
  are loaded, each once from its own file: the text of the Catechism, the altar booklet in
  English and in Afrikaans, the handbooks for ministers and, where the helper is unlocked,
  the Divine Service Guides. A row per file says whether it is on this device, with one
  Load button and Remove; Liturgy, Handbooks, the Catechism and Settings point here. On a
  PC it sits in the side menu before Settings; a phone lists it under More.
- **Liturgy.** `src/liturgy.js` is the Church's altar booklet, *Liturgy for Altar Use*
  (English and Afrikaans), one card per rite with the words said at the altar. The
  booklet is the Church's text, so it is not in the repository: the person loads its PDF
  under Church files (`src/files.js`), and `src/booklet.js` reads it on the device with pdf.js
  (`vendor/pdfjs/`, fetched only then): `readPages` takes every piece of text with its
  place, letters and size, and the dotted rules between the rows; `parse` turns the pages
  into cards (`{key, title, rows}`; a row `{label, sub, blocks}`; a block a paragraph, a
  note in italics or small letters, or a list item with its depth), joining a row or a
  card that runs over the page. The cards are kept in the `liturgy` store, one row per
  language (`en`, `af`), travel with the sync and are not in the backup. `#liturgy`
  lists the cards in the app's language (or the other's when only that booklet is
  loaded); `#liturgy/<key>` is one card, with an EN | AF switch when both are loaded, the
  text size at the altar under A− and A+ (`src/altarsize.js`) and a screen wake lock. Liturgy is a row under
  Handbooks, with the Catechism, on a PC and on a phone, and Handbooks stays lit while
  it is open; on a phone the cards sit at the top of Prepare as well. `node tools/test_booklet.mjs booklet.pdf` reads a PDF in Node and prints
  the cards (after `npm install --no-save pdfjs-dist@5.4.624` in `bible/`). **Print** on a card,
  and at the top of the list, opens "Print or save" (`src/handbook-pdf.js`): the card, or
  all the cards, as a PDF on A4, A5 or "A5, one side" with the label left and the words right,
  with Save as PDF, Print and Share as in Prepare. A card is fitted on one page in the largest letters
  that fit there (`fitCard` tries the settings by drawing the card on scratch paper: first
  the lines close up, from 1.4 to 1.2 letter sizes apart, then the letters grow smaller,
  never under 10 pt; a card too long for that keeps to the fewest sheets, printed front and
  back, in the largest letters that keep it to them), the sheet says how the cards go on
  the paper chosen (`cardNote`), and Ctrl+P on a card prints that same PDF (`printNow`, the
  key handler in `liturgy.js`). "A5, one side" (`a5s` in `PAPER`) is the same A5 page with
  the letters allowed down to 7 pt, for who wants a long card on one side of a small card:
  the Divine Service is on one side in 8 pt, only Holy Baptism still takes two, and the
  sheet says the size of the letters.
- **Handbooks.** `src/handbooks.js` is the Church's handbooks for ministers: the *Guide for
  Ministers* (the rule book), the *"Serving and Leading"* guiding principle and the *Liturgy
  of the New Apostolic Church* (2024), or any other handbook with numbered chapters. They are
  the Church's text, so nothing of them is in the repository: the person loads each one once
  under Church files, as the PDF or as a text file saved from it, and `src/handbook.js` reads it on the device
  (the PDF through `booklet.js readPages` and pdf.js) into chapters: `{n, title, level,
  page, blocks}`, a block a paragraph, a heading inside the chapter, a list item with its
  depth, a quotation (the Liturgy's binding texts) or a footnote, with italics, bold, small
  letters and raised figures as runs. The parser drops running heads, page numbers, the
  table of contents and a cover's repeats, finds numbered headings by the table of contents
  or by their order, joins words broken over a line and the two columns of the booklet, and
  keeps footnotes with their page. The chapters are kept in the `handbooks` store, one row
  per handbook and language (`guide-for-ministers:en`), travel with the sync and are not in
  the backup. `#handbooks` lists the loaded handbooks with a word search across them (and
  "Ask the handbooks", `src/ask.js`, where the helper is unlocked: Claude answers from the
  chapters `relevant()` picks, naming them; the Catechism, once its text is loaded, is listed,
  searched and asked here too, and opens its own screen, as the Liturgy's row does); `#handbooks/<key>` is a handbook's contents;
  `#handbooks/<key>/<n>` one chapter with the chapters under it and previous/next. A PC has
  Handbooks in the side menu after Catechism; a phone lists it under More. `node
  tools/test_handbook.mjs` checks the parser against a made-up fixture
  (`tools/fixtures/handbook-sample.txt`); with a file it reads a real handbook and prints its
  chapters (a PDF after `npm install --no-save pdfjs-dist@5.4.624` in `bible/`).
  **Print** on a chapter, a handbook's contents page, the Creed and a Catechism section opens
  "Print or save" (`src/handbook-pdf.js`, on `pdf.js`'s `Writer`): the chapter, the chapter
  with those under it, the whole handbook, the Creed or the section as an A4 PDF in large
  clear type, with Save as PDF, Print and Share as in Prepare. The browser's own Print
  (Ctrl+P) on a page under Handbooks, the Liturgy or the Catechism gives the page alone,
  without the app around it, on white paper whatever the look on the screen (`styles.css`,
  `@media print`); every other section prints as it did. On an altar card Ctrl+P is taken
  by the app and prints the card's fitted PDF; the browser's own menu still prints the
  screen's page there.
- **Storage.** Notes, preparations, settings and what Claude wrote in Theology live
  in IndexedDB on the device (`src/store.js`). At start the app asks the browser to keep
  that storage when the device runs short of space (`app.js keepData`,
  `navigator.storage.persist`). Settings → Backup exports and merges a JSON file.
- **Sync.** Settings → "Sync between your devices" keeps a PC and a phone the same
  without an account: the first device makes a code of 20 letters (100 bits), the
  other joins by typing it or scanning its QR square (`vendor/qrcode.mjs`, MIT; the
  square carries `#sync/<code>`, which `app.js` turns into the join sheet). The code
  is the whole secret. `src/sync.js` derives a key from it (PBKDF2) and locks each of
  eight parts (notes, preparations, settings, pasted text, the Catechism text, the
  Guides, the theology Claude wrote, the altar booklet) with AES-GCM, gzip first, before sending it to
  `api/sync.js`, which keeps
  the bytes as private blobs in Vercel Blob under `sync/<hash of the code>/<part>.bin`.
  The server and the store never hold anything readable, so the Church's texts and
  the person's keys travel too (the keys only while "Carry my keys" is ticked); the
  look of the app (theme, text size) stays per device. Each part has an ETag: a sync
  asks for each part with `If-None-Match`, merges a changed one with the device's rows
  (`src/merge.js`: the newer row wins, a deletion leaves a dated marker in the `sync`
  store so it is not undone by the other device, settings merge per key) and sends the
  result back with `If-Match`, so two devices writing at once just merge again. It runs
  at start, a few seconds after a change (a minute after a chapter turn), when the app
  comes back to the front, and every five minutes; `sw.js` never caches `/api/`.
  "Delete the copy on the server" leaves a marker that makes the other devices stop
  (410). `node tools/test_merge.mjs` checks the merge rules; `node tools/dev_server.mjs`
  (after `npm install` in `bible/`) serves the app with the function keeping the parts
  in memory, for trying it with two browser windows. On Vercel the function needs a
  Blob store connected to the project: Vercel sets `BLOB_STORE_ID` and the function
  signs in with the deployment's own OIDC token (an older connection sets
  `BLOB_READ_WRITE_TOKEN` instead). Until then it answers 503 and the app says the
  storage still has to be switched on.
- **Offline.** `sw.js` serves the shell network-first and the texts, library and
  icons cache-first. Settings → Offline fetches all texts once. The books of the
  two built-in Bibles are kept in a cache of their own (`TEXTS` in `sw.js`), which
  a new version of the app does not throw away, so they are fetched once and the
  search works without a connection after an update too.
- **Sunday.** `src/sunday.js` is the front door, where the app opens: the next divine
  service, the first still to come that is not marked as held, or a service of a loaded
  Guide with no preparation yet, which one tap starts. The card has the date ("Today",
  "In 2 days"), the congregation and the occasion, the text word in large letters, the
  title, the status and "5 of 7 steps filled" (`prepare.js FILLED`), and under it one
  tap to the cue cards and the sermon on the screen (`read.js`), the altar card of the
  Liturgy for that kind of service (`#liturgy/divine-service`, `funeral` or `wedding`)
  and the text word alone in large letters (`read.js word`). **Altar mode** on the card
  (`src/altar.js`, `#altar/<id>`) is the service itself on one full screen: the cue cards,
  then the altar card, a swipe apart (panes that snap sideways; the names at the top and
  the arrow keys move too), and the sermon as a third pane when it is written, in the
  text size at the altar, the screen kept awake, the header, menu and bar hidden (`body.altar`).
  **The text size at the altar** (`src/altarsize.js`, setting `altarSize`, this device only)
  is apart from the reader's: the cue cards (Read and Altar mode), the altar cards of the
  Liturgy and the sermon in Altar mode take it, as a percentage of the reader's Normal size
  (60% to 160% in steps of 10, 90% to start; `.alt-size` in styles.css). A− and A+ sit in the
  bar of Altar mode, the head of the cue cards' sheet and a Liturgy card, and under
  Settings → Appearance.
  "Mark as held" (with Undo)
  puts the next service in its place; a past service not marked as held is named under
  the card with the same button, and the two services after the next are listed. On a
  phone Sunday has the first place in the bar, and Handbooks moved under More.
- **Preparing a service.** `src/prepare.js` walks one divine service in the order of
  the Divine Service Guide's article, so the booklet and the form can be read side by
  side: 1 the text word (the Guide's Bible text, and under it the Bible reading a member of the congregation
  reads after it when the minister invites one: `s.reading`, filled from the Guide's reading, printed before the
  introduction on the sermon, the notes and the cue cards and named by the voice, Jerome 2026-12-05), 2 title and message, 3 introduction
  (the Guide's own introduction can be opened beside the person's), 4 main points,
  5 context (the Guide's Context box, with key words, Catechism sections and cross
  references), 6 summary and conclusion (the application, the Guide's Summary, the
  conclusion), then the person's own 7 illustrations and 8 reflection after the
  service, and 9 the slides for the reflection evening. `guides.js prefill` puts each part of the article into its own step;
  `guides.js upgrade` moves the Summary and Context of a preparation made before
  November 2026 out of "Notes from the Guide" into steps 6 and 5 while those notes are
  still the Guide's own words. A service whose preparation is marked Held leaves both
  lists under Prepare (the Guide's services and the preparations) until "Show held
  services" is tapped (`guides.js heldToggle`, at the top of the Guide's list and at the
  end of the preparations, where the held ones show); the choice lasts while the app is
  open, and the search still finds held services. The editor folds: every step is a
  section whose heading row opens and closes it (`prepare.js step`), a closed step says
  in one line what it holds, and a bar of the steps in the pinned heading (a column
  beside the page from 1480px) jumps to any step, marks the ones with something in
  them and the one on the screen; the steps open on a device are remembered for each
  preparation (`localStorage sb-prep-open`).
- **PDF.** `src/pdf.js` draws the sermon notes (A4, in the order of the steps), the sermon
  itself and the cue cards (A5 portrait, the size of the minister's cards on the altar: the
  introduction and each main point with its main thoughts under it, picked by `mainThoughts`, and
  the minister's own thought in blue; a point never splits over two cards; while the minister's own
  introduction is empty, the Guide's stands there, marked as the Guide's) with the vendored jsPDF.
  The words on the cue cards (`src/cues.js`) are the app's cues from the text, which change
  as the text changes and are not stored, or the minister's own line where one was changed
  (`s.cues`, a point's `cues`), kept with the signature of the text it was written for
  (`cuesFor`, `textSig`). An own line whose cues are no longer in the text (`cuesNotIn`) is
  `stale`: the lines under "Print or save", the cue cards in Read and Altar mode say so, with a
  tap to take the text's cues again or to keep them (Jerome, 2026-11-25: "Cue cards and
  service do not correlate").
- **Read aloud.** `src/speech.js` has an ElevenLabs voice read the sermon, the same text
  as "The sermon" (`pdf.js sermonParts`), straight from the browser with the person's own
  key (`settings.voiceKey`, kept on the device like the other keys). The text goes in
  pieces of about 3,000 characters cut between paragraphs, each with the text before and
  after it so the voice runs on, and the MP3 pieces are joined into one recording kept in
  the `audio` store (one per preparation, this device only, never in sync or a backup)
  with a mark of the text, so the screen says when the sermon has changed since. The
  newest model that reads Afrikaans (`eleven_v4`; "Cheaper" takes `eleven_v4_turbo`) is
  used, with the older models as fallbacks when an account has no such model; the
  headings are spoken in the language of the preparation. Under step 2 the Guide's article
  is read the same way (`guideScript`, in the Guide's language; its recording is keyed
  `guide:<guide id>:<service>` and goes with the Guide). `src/listen.js` is the player card
  both use: the estimate and "Read aloud", then the player, "Read again", "Save as MP3"
  and "Remove". The standard voices (`STANDARD_VOICES`) are Jerome's own clones, one per
  language; a key whose account lacks them gets `voice_not_found` and the reading falls
  back to the chosen English voice or to George. Settings → Read aloud holds the
  key, what the plan has left, the voice for each language with a sample, the speed,
  the quality, the feeling and the tone words. Every piece goes with `voice_settings`
  (`voiceSettings`): the stability for the Feeling chosen (`FEELINGS`: steady 0.85,
  natural 0.5, lively 0.3; `eleven_v3` takes 1, 0.5 or 0), the likeness 0.75, for the
  older models style 0 and the speaker boost, and the speed when it is not normal; a 422
  that names a field drops it (`trimmed`) and sends the piece again. The tone words
  (`settings.voiceTone`, Jerome's "gentle, reassuring, encouraging, inspirational") go
  before each paragraph in square brackets (`tagged`) for v3 and v4, the way ElevenLabs'
  prompting guide directs a narration, and count as characters; the older models get the
  text without them (`untagged`). `clean` lowers words in capitals (LORD, HERE), which
  the newer models would stress; short abbreviations and roman numerals stay.
- **Hear a note.** "Listen" on a note card (`notes.js hear`) reads the note as shown, in
  its language, with the voice built into the device: `src/say.js` wraps the browser's
  `speechSynthesis` (free, nothing sent anywhere), picks the region's voice (af-ZA,
  en-ZA, then en-GB), reads in pieces of 220 letters so Chrome does not cut off, takes
  the Speed setting as its rate, and reads one note at a time; leaving the page stops it.
  `settings.voiceNotes` = `'eleven'` reads a note with ElevenLabs' cheapest model for the
  language instead (`speech.js makeNote`, quality `cheaper`, so the turbo or flash model
  at half a character per letter); the recording is kept in the audio store under
  `note:<id>:<lang>`, shown on the card with Remove, played again for nothing, and
  removed with the note (`store.js deleteNote`). A device without a voice for the
  language offers the ElevenLabs reading once per tap, when a key is set, or says how to
  add a voice. `speech.js noteScript` shapes the text: title, then body, a short heading
  line given its full stop, "(CNAC …)" dropped.
- **Reflection evening.** "Reflection evening" has its own place in the side menu
  (`#reflect`, `prepare.js renderReflect`): load the Church's reflection guide, the
  evenings with slides, and the latest services held. `src/reflect.js` is the screen
  `#reflect/<id>` (the old `#prepare/<id>/reflect` still leads there): the
  slides for the evening when the congregation looks back on a held service, one question
  at a time. What the slides say is kept on the preparation as `s.reflect` (language, date
  of the evening, title, text word, message, questions, closing words, the facilitator's
  own notes), so it syncs and backs up with it; the preparation's own boxes are not changed. "Load the reflection
  guide (PDF)" sends the Church's one-page discussion guide to Claude (`ai.js
  readReflection`), which copies its title, Bible text and questions word for word;
  `prepare.js newFromReflection` finds the service among the preparations or adds it as
  held. "Delete these slides" removes `s.reflect` (with Undo) and leaves the preparation;
  cards with slides show a "Slides" mark in the lists. Each slide carries notes for the
  facilitator (`slides.js notesFor`, English and Afrikaans): the welcome, the text word with
  the Guide's background, the main points with their main thoughts (`pdf.js mainThoughts`),
  how to lead each question (with a tip for each of the Church's four), and the close. The
  minister's own words replace a suggestion (`s.reflect.notes`, questions' notes in the order
  of the questions, moving with them); they go into the PowerPoint as slide notes and print
  with `pdf.js facilitatorPdf`, where they run on over the page (`Writer.flow`: a paragraph of
  up to three lines stays whole, a longer one keeps two lines on either page, a slide's heading,
  question or main point never stands alone at the foot of a page, and a page that goes on
  with a slide says so in its top margin). The main points on the slide are always the headings of the Guide's article
  (`guides.js mainPoints`), in the language of the slides when the Guide is loaded in
  both. `src/slides.js` has no DOM: `deck()` lays every slide out as boxes on a
  13.33 × 7.5 inch page in the standard theme (blue #0168B5 opening and closing slides
  with the white emblem, white slides with pale blue cards, Cambria headings, Calibri
  text), and fits each text with Calibri and Cambria widths; the in-app show draws the
  same boxes in HTML, and `pptx()` writes them with the vendored PptxGenJS as a
  PowerPoint file with two layouts, sections and the theme's colours and fonts.

## Files

- `index.html`, `styles.css`, `help.html`, `manifest.json`, `sw.js` – the page
- `api/sync.js` – the sync server (Vercel function, Vercel Blob); `package.json` holds its one dependency
- `api/plan.js` – the month plan's calendar feed for Google Calendar (Vercel function, Vercel Blob)
- `icons/` – the emblem (SVG and the PNG sizes a phone's home screen wants; `emblem-white.png` and `emblem-blue.png` for the slides)
- `src/app.js` – start-up and the hash router (`#read/PSA/130/7`, `#read/search/shepherd%20want`, `#notes`,
  `#prepare/<id>`, `#reflect/<id>`, `#catechism/3.4.1`, `#theology/ROM/8`, `#liturgy/baptism`, `#handbooks/guide-for-ministers/4.5.4`, `#reminders/people`, `#plan/2025-10`, `#settings`)
- `src/books.js` – the 80 books, English and Afrikaans names, reference parsing
- `src/i18n.js`, `src/af.js` – the language of the interface: `t()` and the Afrikaans table
- `src/store.js` – IndexedDB, in-memory state, backup, change events and deletion markers for sync
- `src/sync.js`, `src/merge.js` – sync between devices: the code, the locking, the server calls, the merge rules
- `src/bible.js` – bundled texts, API.Bible client and cache, links out
- `src/biblesa.js` – the "Read in Afrikaans on BibleSA" links beside every reference
- `src/catechism.js` – Catechism index and tab
- `src/theology.js` – the Theology tab, the book, chapter and passage pages, and the sheet the reader opens
- `data/theology/en.json`, `data/theology/af.json` – the built-in introduction to every book, in English and Afrikaans
- `src/liturgy.js` – the Liturgy tab: the altar booklet's cards, loading and removing a booklet, the EN | AF switch, the screen wake lock
- `src/booklet.js` – reads the altar booklet's PDF into cards (pdf.js on the device, then a pure parse of the pages)
- `src/handbooks.js` – the Handbooks tab: the loaded handbooks, the word search, a handbook's contents and chapters, loading and removing a file, "Ask the handbooks"
- `src/handbook.js` – reads a handbook (the pages of a PDF, or a text file) into chapters and blocks, and searches them
- `src/ask.js` – "Ask Claude" about a book: the box, the chapters `relevant()` picks, the answer with its citations as links; under Handbooks and on the Catechism tab
- `src/reader.js`, `src/notes.js`, `src/prepare.js`, `src/settings.js` – the tabs
- `src/sunday.js` – the Sunday tab, the front door where the app opens: the next divine service, how far its preparation is, one tap to the cue cards, the sermon, the altar card and the text word in large letters, Mark as held
- `src/altar.js` – Altar mode: the cue cards, the altar card and the sermon of one preparation on one full screen, a swipe apart, from the Sunday card
- `src/altarsize.js` – the text size at the altar: A− and A+ for the cue cards and the altar cards, apart from the reader's size
- `src/search.js` – the verses a search found, in the reader: reading the built-in Bibles whole, the pasted chapters, API.Bible's search; `src/search-lib.js` – the finding itself (word endings, spelling, order), without the page
- `src/more.js` – the phone's More tab: the nine sections its bar has no room for, in groups, Handbooks first and the Tools under their heading
- `src/mis.js` – the MIS section: opens the Church's site over the installed app, or in a tab of its own from a browser
- `src/reminders.js` – the Reminders tab; `src/reminders-lib.js` (the listing PDFs, the roster, phone numbers, the dates coming up), `src/reminders-templates.js` (the greetings), `src/reminders-ics.js` (the calendar file), `src/reminders-sheet.js` (Excel out and back)
- `src/plan.js` – the Month plan tab; `src/plan-lib.js` (the district's sheet as a plan: the days, the service days and what each is (a service, or the meeting or training the sheet's note describes), the events, the calendar feed, the message), `src/plan-xlsx.js` (reading the .xlsx and writing the congregation's column into it, without a library), `src/plan-pdf.js` (the month as a one-page programme)
- `src/ai.js` – Claude: the request, the prompts and their JSON schemas
- `src/guides.js` – the Divine Service Guides read by Claude: the card in Prepare, prefilling a preparation, the article
- `src/pdf.js` – printed outputs
- `src/speech.js` – read aloud: the sermon or the Guide's article spoken by an ElevenLabs voice, the pieces it goes in, the recording kept on the device
- `src/listen.js` – the player card under a text read aloud: estimate, Read aloud, the player, Read again, Save as MP3, Remove
- `src/say.js` – the device's own voice (the browser's speechSynthesis): reads a note free, in short pieces, one at a time
- `src/reflect.js`, `src/slides.js` – the reflection evening: the screen and the show; the slide layout, the facilitator's notes and the PowerPoint file
- `src/ui.js` – small DOM helpers (elements, sheets, toasts, the theme, segmented choices, text boxes that grow with their text)
- `vendor/jspdf.umd.min.js` – jsPDF 2.5.2 (MIT)
- `vendor/pptxgen.bundle.js` – PptxGenJS 4.0.1 with JSZip 3.10.1 inside (MIT), loaded only when a PowerPoint file is made
- `vendor/fonts/` – Montserrat, variable (SIL OFL 1.1), Latin and Latin-extended subsets, the letters of the app; Caladea and Carlito (SIL OFL 1.1), standing in for Cambria and Calibri on the slides of a reflection evening
- `vendor/qrcode.mjs` – QR Code Generator by Kazuhiko Arase (MIT), for the sync code
- `vendor/pdfjs/` – pdf.js 5.4.624 (Apache 2.0; `vendor/pdfjs.LICENSE`), fetched only when an altar booklet or a listing is loaded
- `vendor/write-excel-file.min.js`, `vendor/read-excel-file.min.js` – write-excel-file and read-excel-file (MIT; `vendor/excel.LICENSE`), fetched only when a spreadsheet is made or read
- `tools/` – the scripts that generate `data/` (see below), `check_i18n.py`, which lists the texts still without Afrikaans, `check_theology.py`, which checks the book introductions, `test_merge.mjs` and `dev_server.mjs` for sync, `test_search.mjs` for the Bible search and the typed references, `test_verses.mjs` for the verses the sermon names, `test_biblesa.mjs` for the addresses of the BibleSA links, `test_booklet.mjs` for the altar booklet, `test_handbook.mjs` for the handbooks (with `fixtures/handbook-sample.txt`, a made-up handbook), `test_plan.mjs` for the month plan, `fixtures/` the fictional listing PDFs for the Reminders tab, in both layouts the office has printed (with a Month column, and November’s without one), and `plan-sample.xlsx`, a made-up district programme for the month plan

## Rebuilding the data

The scripts need Python 3 and no packages.

```sh
cd bible/tools
# King James Version with Apocrypha, from the SWORD KJVA module as JSON
# (https://github.com/scrollmapper/bible_databases, formats/json/KJVA.json)
python3 build_bible.py kjv /path/to/KJVA.json
# World English Bible with Deuterocanon, USFX from ebible.org
# (https://github.com/seven1m/open-bibles, eng-web.usfx.xml)
python3 build_bible.py web /path/to/eng-web.usfx.xml
# Catechism index: the text of the English Catechism PDF (pdftotext -layout)
# plus the table of contents with nak.org ids
pdftotext -layout /path/to/Catechism-of-the-NAC--ENGLISH.pdf /path/to/catechism.txt
python3 build_catechism.py /path/to/catechism.txt catechism-toc.txt
# ... and, with --text, the sections' text as the file to load in the app
# (keep it out of the repository: it is the Church's text, for the person's own device)
python3 build_catechism.py /path/to/catechism.txt catechism-toc.txt --text /path/to/catechism-text.json
```

The book introductions in `data/theology/` are written by hand, not generated: one
book per line, in the order of the books, so a change shows as one line in the diff.
Change the English and the Afrikaans together (the parts and key verses must stay the
same in both), then run `python3 tools/check_theology.py` from `bible/`.

## Releasing a change

Bump `VERSION` in `sw.js` so phones pick up the new build, and the `?v=` on
`styles.css` and `src/app.js` in `index.html` (and `styles.css` in `help.html`) when
those change. Run `python3 tools/check_i18n.py` so every new text has its Afrikaans, and
`python3 tools/check_theology.py` when the book introductions change. When a file
under `data/kjv/` or `data/web/` changes, give `TEXTS` in `sw.js` a new name: the
books stay on a device from one version to the next, and only a new name makes it
fetch them again. Run `node tools/test_search.mjs` after a change to the search or
to `parseRef`. The Vercel project for this app has its root directory set to `bible`.

## Licences

- King James Version (1769) with Apocrypha: public domain. Text via the SWORD KJVA
  module (scrollmapper/bible_databases).
- World English Bible with Deuterocanon: public domain, ebible.org. "World English
  Bible" is a trademark of eBible.org.
- Catechism of the New Apostolic Church: © New Apostolic Church International.
  Only section numbers, titles and Bible references are in the repository; the text
  file built with `--text` is loaded by the person onto their own device and is not
  published.
- Liturgy for Altar Use: © New Apostolic Church Cape. Nothing of it is in the
  repository; the person loads the PDF onto their own device, and it is not published.
- Guide for Ministers, "Serving and Leading" and the Liturgy of the New Apostolic Church:
  © New Apostolic Church International, Zurich. Nothing of them is in the repository; the
  person loads each file onto their own device, and they are not published.
- jsPDF: MIT (`vendor/jspdf.LICENSE`).
- pdf.js: Apache License 2.0 (`vendor/pdfjs.LICENSE`).
- PptxGenJS and JSZip: MIT (`vendor/pptxgen.LICENSE`).
- Montserrat: © The Montserrat Project Authors; Caladea: © The Caladea Project Authors; Carlito: © The Carlito Project Authors; all SIL Open Font License 1.1 (`vendor/fonts/OFL-Montserrat.txt`, `vendor/fonts/OFL-Caladea.txt`, `vendor/fonts/OFL-Carlito.txt`).

## Your account

Until December 2026 the only way to have the same notes on two devices was the
sync code: twenty letters that nobody can recover. When the minister's phone and
laptop were stolen, the code went with them and so did everything it locked. Now
the person can sign in instead (`src/account.js`, `src/signin.js`): with the
Google account on the device, or with a link sent to their email. The sign-in is
Firebase Authentication, in a Firebase project of the minister's own; its web
config is in `src/account-config.js` (public values, as every Firebase page
carries), and while `enabled` is false there the app shows no Sign in and works
as before. The SDK is loaded from Google's CDN the first time it is needed and
kept by `sw.js`. Once enabled, the sign-in is the first thing the app asks: the
second step of the first-time setup on a fresh device (`src/welcome.js`), and
once, after the splash, on a device in use that is not signed in
(`src/signin.js` offerAtStart, remembered in the device-only setting
`signinAsked`; "Not now" leaves Settings → Your account as the way in, and a
device that "Sign out everywhere" signed out is asked again).

A signed-in device syncs with its account: the same parts, locked the same way,
go to `acct/<uid>/` on the server under `Authorization: Bearer <ID token>`.
`api/sync.js` checks the token itself against Google's published keys (no
Firebase server library) and hands the device the account's key, 32 random bytes
it made once per account (`acct/<uid>/key.bin`). That is the trade: unlike a
code's copy, the server can read an account's copy, which is what lets a new
device bring everything back with nothing but the sign-in. "Sign out everywhere"
writes `validAfter` into `acct/<uid>/meta.json`; a token from an earlier sign-in
is answered 401 `signed-out`, and that device stops syncing and signs itself out,
keeping what it has (offline work is never thrown away; it merges back at the
next sign-in). The meta also lists the devices seen (kind and last day), for the
card under Settings → Your account. Signing out of a device takes the account's
things off it unless "Keep a copy" is ticked (`store.js wipeProfile`). A signed-in
device needs no password for the AI helper (`lock.js`): the sign-in is the lock.

`tools/dev_server.mjs` accepts a made-up token (`fake.<base64url claims>.sig`,
`SYNC_FAKE_AUTH`, memory store only) so the screens can be tried without
Firebase; `node tools/test_account_api.mjs` checks the function, including the
real token check with a certificate made for the test.
