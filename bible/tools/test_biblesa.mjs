/*
 * The addresses of the BibleSA links (bible.js bibleSaUrl, saVersion): the
 * form the Bible Society gave, the chapter and the verse, the version chosen,
 * and the Apocrypha, which link to the 2020 edition with the Deuterocanonical
 * books where BibleSA has the book and get no link where it does not.
 * Run from bible/: node tools/test_biblesa.mjs
 */
import { bibleSaUrl, saVersion, EXTERNAL, SA_DEUTERO } from '../src/bible.js';

let fails = 0, n = 0;
const check = (name, got, want) => { n++; if (got !== want) { fails++; console.log(`FAIL ${name}\n  got  ${got}\n  want ${want}`); } };

const afr83 = EXTERNAL.find(x => x.id === 'afr83');
check('verse, the form the Society gave', bibleSaUrl(afr83, 'MAT', 18, 21), 'https://www.biblesa.co.za/af/bybel/AFR83/MAT.18.21');
check('chapter alone', bibleSaUrl(afr83, 'PSA', 23), 'https://www.biblesa.co.za/af/bybel/AFR83/PSA.23');
check('a verse of null is a chapter', bibleSaUrl(afr83, 'PSA', 23, null), 'https://www.biblesa.co.za/af/bybel/AFR83/PSA.23');
check('a version code works too', bibleSaUrl('AFR20', 'JHN', 3, 16), 'https://www.biblesa.co.za/af/bybel/AFR20/JHN.3.16');
check('a numbered book keeps its code', bibleSaUrl('AFR53', '1SA', 17, 45), 'https://www.biblesa.co.za/af/bybel/AFR53/1SA.17.45');
check('Song of Solomon', bibleSaUrl('AFR83', 'SNG', 2, 1), 'https://www.biblesa.co.za/af/bybel/AFR83/SNG.2.1');
check('no version, no link', bibleSaUrl(EXTERNAL.find(x => x.id === 'nkjv'), 'MAT', 1), null);
check('no book, no link', bibleSaUrl(afr83, '', 1), null);
check('no chapter, no link', bibleSaUrl(afr83, 'MAT', 0), null);

// the Apocrypha: the 2020 edition with the Deuterocanonical books, whatever version is chosen
for (const book of Object.keys(SA_DEUTERO)) check(`${book} links to AFR20DC`, bibleSaUrl(afr83, book, 1), `https://www.biblesa.co.za/af/bybel/AFR20DC/${book}.1`);
check('Wisdom from the 1953 Bible too', bibleSaUrl('AFR53', 'WIS', 7, 7), 'https://www.biblesa.co.za/af/bybel/AFR20DC/WIS.7.7');
for (const book of ['1ES', '2ES', 'S3Y', 'SUS', 'BEL', 'MAN']) check(`${book}: BibleSA lacks it, no link`, bibleSaUrl(afr83, book, 1), null);
check('an unknown book gets the plain address', bibleSaUrl(afr83, 'XYZ', 1), 'https://www.biblesa.co.za/af/bybel/AFR83/XYZ.1');

// the version chosen in Settings
check('AFR83 by default', saVersion(undefined).label, 'AFR83');
check('AFR20 when chosen', saVersion('AFR20').label, 'AFR20');
check('AFR53 when chosen', saVersion('AFR53').label, 'AFR53');
check('a code BibleSA lacks falls back to AFR83', saVersion('NKJV').label, 'AFR83');
check('an empty choice falls back to AFR83', saVersion('').label, 'AFR83');

console.log(fails ? `${fails} of ${n} checks failed` : `${n} checks passed`);
process.exit(fails ? 1 : 0);
