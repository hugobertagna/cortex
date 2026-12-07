// The pictures that text recognition reads (lib/ocr.js), made ready on this PC: a photo or a screenshot of the notes
// folder (turned upright by its EXIF, grey, at a size Tesseract reads well), and the pages of a scanned PDF. A scanned
// PDF is one picture per page (sometimes a few strips): pdf.js gives each picture of a page with its pixels, and
// sharp makes a PNG of it. No canvas, no drawing of the page: the text of a page is in its pictures.
// Runs in the worker of lib/ocr-worker.js (never on the server's own thread), and in the tests.
'use strict';
const fs = require('fs');

const LIMITS = {
  MAX_IMAGE_BYTES: 30 * 1024 * 1024, // a photo or a screenshot bigger than this is left aside
  MAX_IMAGE_PIXELS: 60e6, // what sharp agrees to decode (a 60-megapixel picture at most)
  MAX_SIDE: 3600, // longer side given to Tesseract: a phone photo (4000 x 3000) is brought down to it
  SMALL_SIDE: 1300, // below this, a picture is enlarged twice (small screenshots, low-resolution scans)
  MIN_SIDE: 200, // an icon, a logo, an emoji: nothing to read
  MIN_PDF_PIXELS: 200000, // a picture of a page smaller than this (a logo, a stamp) is not read
  MAX_PICTURES_PER_PAGE: 6,
};
const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp']);

const sharp = () => require('sharp');

// a picture ready for Tesseract: grey, upright, neither too small nor too big; dark paper (a negative, a mask) is turned back
async function prepare(input, opts, { rotate = 0 } = {}) {
  let img = sharp()(input, { limitInputPixels: LIMITS.MAX_IMAGE_PIXELS, ...opts });
  img = rotate ? img.rotate(rotate) : img.rotate(); // the angle of the page, else the photo's EXIF orientation
  const { data, info } = await img.flatten({ background: '#ffffff' }).grayscale().extractChannel(0).raw().toBuffer({ resolveWithObject: true });
  const { width, height } = info;
  if (Math.min(width, height) < LIMITS.MIN_SIDE) return null;
  let sum = 0;
  for (let i = 0; i < data.length; i += 97) sum += data[i];
  const dark = sum / Math.ceil(data.length / 97) < 96;
  let out = sharp()(data, { raw: { width, height, channels: 1 } });
  if (dark) out = out.negate({ alpha: false });
  const long = Math.max(width, height);
  if (long > LIMITS.MAX_SIDE) out = out.resize({ width: width >= height ? LIMITS.MAX_SIDE : null, height: height > width ? LIMITS.MAX_SIDE : null });
  else if (long < LIMITS.SMALL_SIDE) out = out.resize({ width: width * 2, height: height * 2, kernel: 'lanczos3' });
  return out.toColourspace('b-w').png({ compressionLevel: 1 }).toBuffer();
}

/** A picture file -> a PNG ready to be read, or null when it is too small to hold text. Throws when it can't be decoded. */
async function imageFile(file) {
  const st = fs.statSync(file);
  if (st.size > LIMITS.MAX_IMAGE_BYTES) throw new Error('image trop grande');
  return prepare(fs.readFileSync(file), {});
}

// pdf.js gives a picture as { width, height, kind, data }: 1 = one bit per pixel (1 = white), 2 = RGB, 3 = RGBA
function rawOf(img) {
  const { width, height } = img;
  if (!width || !height || !img.data) return null;
  if (img.kind === 2) return { data: Buffer.from(img.data.buffer, img.data.byteOffset, width * height * 3), raw: { width, height, channels: 3 } };
  if (img.kind === 3) return { data: Buffer.from(img.data.buffer, img.data.byteOffset, width * height * 4), raw: { width, height, channels: 4 } };
  // one bit per pixel, each row padded to a byte (also an image mask: its colours are set right by prepare())
  const row = (width + 7) >> 3;
  if (img.data.length < row * height) return null;
  const out = Buffer.alloc(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) out[y * width + x] = (img.data[y * row + (x >> 3)] >> (7 - (x & 7))) & 1 ? 255 : 0;
  }
  return { data: out, raw: { width, height, channels: 1 } };
}

/**
 * The pictures of some pages of a PDF, page after page: yields { page, pngs: [Buffer] } for each page asked
 * (1-based numbers). A page without a picture big enough yields no PNG. Throws when the PDF can't be opened.
 */
async function* pdfPageImages(file, pages) {
  const pdfjs = await require('./pdf').loadPdfjs();
  const data = new Uint8Array(fs.readFileSync(file));
  const task = pdfjs.getDocument({ data, isEvalSupported: false, useSystemFonts: false, verbosity: 0, isOffscreenCanvasSupported: false, isImageDecoderSupported: false });
  const doc = await task.promise;
  const OPS = pdfjs.OPS;
  try {
    for (const n of pages) {
      if (n < 1 || n > doc.numPages) continue;
      const page = await doc.getPage(n);
      const ops = await page.getOperatorList();
      // a picture is given by its name (kept by the page, or by the document for a shared one), or inline
      const obj = (id) => Promise.race([
        new Promise((resolve) => { try { (String(id).startsWith('g_') ? page.commonObjs : page.objs).get(id, resolve); } catch { resolve(null); } }),
        new Promise((resolve) => setTimeout(() => resolve(null), 15000)),
      ]);
      const found = [];
      for (let k = 0; k < ops.fnArray.length; k++) {
        const fn = ops.fnArray[k];
        const arg = ops.argsArray[k]?.[0];
        let img = null;
        if (fn === OPS.paintImageXObject || fn === OPS.paintImageXObjectRepeat) img = await obj(arg);
        else if (fn === OPS.paintInlineImageXObject) img = arg;
        else if (fn === OPS.paintImageMaskXObject && arg) img = typeof arg.data === 'string' ? await obj(arg.data) : { ...arg, kind: 1 };
        if (img && img.width * img.height >= LIMITS.MIN_PDF_PIXELS) found.push(img);
      }
      // the biggest pictures, in the order the page draws them
      const keep = new Set([...found].sort((a, b) => b.width * b.height - a.width * a.height).slice(0, LIMITS.MAX_PICTURES_PER_PAGE));
      const pngs = [];
      for (const img of found.filter((x) => keep.has(x))) {
        const raw = rawOf(img);
        if (!raw) continue;
        const png = await prepare(raw.data, { raw: raw.raw }, { rotate: page.rotate || 0 });
        if (png) pngs.push(png);
      }
      page.cleanup();
      yield { page: n, pngs };
    }
  } finally {
    await task.destroy();
  }
}

module.exports = { LIMITS, IMAGE_EXT, imageFile, pdfPageImages, prepare };
