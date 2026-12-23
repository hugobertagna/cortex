// A photo taken on the phone (a whiteboard, a handout): filed in the folder of notes under Journal/Photos/, then a line
// « - HH:MM ![[Journal/Photos/AAAA-MM-JJ HH-MM-SS.jpg]] légende » under « ## Notes rapides » of today's note, by the
// same functions as the quick note (lib/capture.js: openJournal, addToJournal, history « capture »).
// The bytes must really be a JPEG, PNG, WebP or HEIC photo (their first bytes, then decoded by sharp), and the file is
// always encoded again by sharp: no EXIF (place, phone, date), no other metadata ever reaches the folder of notes,
// even if the page's own step (public/m/notes.js shrinks and re-encodes before sending) was skipped.
// What is written is the same on every PC: a path relative to the folder of notes, a name that Windows accepts.
'use strict';
const fs = require('fs');
const path = require('path');
const { captureLines, openJournal, addToJournal, ymd } = require('./capture');

const MAX_PHOTO = 15 * 1024 * 1024; // bytes of the photo as sent
const MAX_SIDE = 4096; // pixels: the page sends at most 2560; a photo sent another way is made smaller here
const MAX_PIXELS = 50e6; // pixels of the photo as sent (width × height): a 50 Mpx camera, never more
const FOLDER = 'Journal/Photos';
const fail = (msg, status = 400) => Object.assign(new Error(msg), { status });
const pad = (n) => String(n).padStart(2, '0');
const NOT_PHOTO = "Ce fichier n'est pas une photo : Cortex accepte les JPEG, PNG, WebP et HEIC.";
const HEIC = "Cette photo est au format HEIC, que Cortex ne sait pas lire sur le PC. Sur iPhone, choisis-la depuis la page de Cortex dans Safari (il la convertit), ou règle Appareil photo › Formats sur « Le plus compatible ».";

// the first bytes -> 'jpeg' | 'png' | 'webp' | 'heif' | null (an extension or a type sent by the phone proves nothing)
function sniff(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg';
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  // ISO BMFF: « ftyp » then a brand of HEIF (HEIC of the iPhone, AVIF)
  if (buf.toString('latin1', 4, 8) === 'ftyp' && /^(heic|heix|hevc|hevx|heim|heis|mif1|msf1|avif|avis)$/.test(buf.toString('latin1', 8, 12))) return 'heif';
  return null;
}

/**
 * bytes -> { buf, ext } encoded again: turned upright by its EXIF orientation, at most MAX_SIDE px, without any metadata
 * (sharp keeps none unless asked). A PNG stays a PNG (a screenshot), a WebP a WebP; JPEG and HEIC become JPEG.
 */
async function clean(bytes) {
  if (!Buffer.isBuffer(bytes) || !bytes.length) throw fail('Aucune photo reçue.');
  if (bytes.length > MAX_PHOTO) throw fail(`Photo trop lourde : ${MAX_PHOTO / 1048576} Mo au plus.`, 413);
  const kind = sniff(bytes);
  if (!kind) throw fail(NOT_PHOTO, 415);
  const sharp = require('sharp'); // loaded at the first photo only: the server starts without it
  let img;
  let meta;
  try {
    // MAX_PIXELS: every phone photo, never a small file that unpacks into gigabytes of memory
    img = sharp(bytes, { failOn: 'error', limitInputPixels: MAX_PIXELS }).rotate()
      .resize({ width: MAX_SIDE, height: MAX_SIDE, fit: 'inside', withoutEnlargement: true });
    meta = await sharp(bytes).metadata(); // the header only: nothing decoded
    if (meta.format !== kind) throw new Error('format'); // a PNG header in front of something else
  } catch { throw fail(kind === 'heif' ? HEIC : NOT_PHOTO, 415); }
  if ((meta.width || 0) * (meta.height || 0) > MAX_PIXELS) throw fail(`Photo trop grande : ${MAX_PIXELS / 1e6} millions de pixels au plus.`, 413);
  const out = kind === 'png' ? { ext: '.png', enc: (s) => s.png({ compressionLevel: 9 }) }
    : kind === 'webp' ? { ext: '.webp', enc: (s) => s.webp({ quality: 88 }) }
      : { ext: '.jpg', enc: (s) => s.jpeg({ quality: 88, mozjpeg: true }) };
  try {
    return { buf: await out.enc(img).toBuffer(), ext: out.ext };
  } catch { throw fail(kind === 'heif' ? HEIC : 'Cette photo est abîmée : Cortex ne sait pas la lire.', 415); }
}

// « AAAA-MM-JJ HH-MM-SS » (no « : », which Windows refuses), « (2) », « (3) »… when that second is already taken
const baseName = (d) => `${ymd(d)} ${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`;

// written with « wx »: a file already there (another photo of the same second, a sync) is never replaced
function writeFree(vault, buf, ext, now) {
  const dir = path.join(vault.root, ...FOLDER.split('/'));
  if (!dir.startsWith(vault.root + path.sep)) throw fail('Dossier des photos invalide.');
  fs.mkdirSync(dir, { recursive: true });
  for (let i = 1; i < 1000; i++) {
    const name = baseName(now) + (i > 1 ? ` (${i})` : '') + ext;
    const full = path.join(dir, name);
    try {
      fs.writeFileSync(full, buf, { flag: 'wx' });
    } catch (e) {
      if (e.code === 'EEXIST') continue;
      throw e;
    }
    vault._cloudAllow?.(full); // written by Cortex: on a Google Drive disk, still shown on the phone
    return { full, rel: `${FOLDER}/${name}` };
  }
  throw fail('Trop de photos à la même seconde : réessaie.', 409);
}

/**
 * bytes (a Buffer) + an optional caption -> the photo filed and its line in today's journal.
 * -> { id, time, created, path } (path: relative to the folder of notes, as written in the note).
 */
async function capturePhoto(vault, bytes, { caption = '', now = new Date(), newNote } = {}) {
  let words = [];
  if (String(caption ?? '').trim()) words = captureLines(caption); // the same rules (and limit) as a quick note
  const { buf, ext } = await clean(bytes);
  const journal = await openJournal(vault, now); // online only: 409, before anything is filed
  const photo = writeFree(vault, buf, ext, now);
  const first = `![[${photo.rel}]]` + (words.length ? ' ' + words[0] : '');
  try {
    return { ...addToJournal(vault, journal, [first, ...words.slice(1)], { now, newNote }), path: photo.rel };
  } catch (e) {
    try { fs.unlinkSync(photo.full); } catch { /* already gone */ }
    throw e;
  }
}

module.exports = { capturePhoto, clean, sniff, MAX_PHOTO, MAX_PIXELS, FOLDER };
