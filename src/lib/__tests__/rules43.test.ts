// Rules 43n and 43p: a backup's logo must be a whole picture, and digits from any script read as numbers.
import { looksLikePicture } from '../backup';
import * as m from '../money';

const b64 = (bytes: number[]) => btoa(String.fromCharCode(...bytes));
const ascii = (s: string) => s.split('').map(c => c.charCodeAt(0));
// A real 1x1 PNG.
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const pngBytes = () => Array.from(atob(PNG), c => c.charCodeAt(0));

// A minimal JPEG layout: SOI, APP0, a frame header (8x8), the start of scan, a little data, EOI.
const jpeg = [
  0xff, 0xd8,
  0xff, 0xe0, 0, 16, ...ascii('JFIF'), 0, 1, 1, 0, 0, 1, 0, 1, 0, 0,
  0xff, 0xc0, 0, 11, 8, 0, 8, 0, 8, 1, 1, 0x11, 0,
  0xff, 0xda, 0, 8, 1, 1, 0, 0, 0x3f, 0,
  0x12, 0x34, 0x56,
  0xff, 0xd9,
];

describe('43n: a logo in a backup is a whole picture', () => {
  it('a real PNG passes', () => {
    expect(looksLikePicture(PNG)).toBe(true);
  });

  it('a bare 12-byte PNG header is refused', () => {
    expect(looksLikePicture(b64([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]))).toBe(false);
  });

  it('a PNG cut off before its end, or with no image data, is refused', () => {
    const p = pngBytes();
    expect(looksLikePicture(b64(p.slice(0, p.length - 12)))).toBe(false);
    expect(looksLikePicture(b64(p.slice(0, 40)))).toBe(false);
    const noData = [...p.slice(0, 33), ...p.slice(p.length - 12)];
    expect(looksLikePicture(b64(noData))).toBe(false);
  });

  it('a PNG claiming a 0 or absurd size is refused', () => {
    const p = pngBytes();
    const zero = [...p];
    zero[19] = 0;
    expect(looksLikePicture(b64(zero))).toBe(false);
    const huge = [...p];
    huge[16] = 0x7f;
    expect(looksLikePicture(b64(huge))).toBe(false);
  });

  it('a whole JPEG passes; a cut-off one or a bare header is refused', () => {
    expect(looksLikePicture(b64(jpeg))).toBe(true);
    expect(looksLikePicture(b64([...jpeg, 0, 0]))).toBe(true); // zero padding after the end is fine
    expect(looksLikePicture(b64(jpeg.slice(0, jpeg.length - 2)))).toBe(false);
    expect(looksLikePicture(b64([0xff, 0xd8, 0xff, 0xe0, 0, 16, ...ascii('JFIF'), 0, 1, 0xff, 0xd9]))).toBe(false);
  });

  it('a GIF needs its trailer, a WebP its full stated length', () => {
    const gif = [...ascii('GIF89a'), 1, 0, 1, 0, 0, 0, 0, 0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x44, 1, 0, 0x3b];
    expect(looksLikePicture(b64(gif))).toBe(true);
    expect(looksLikePicture(b64(gif.slice(0, -1)))).toBe(false);
    const body = [...ascii('WEBP'), ...ascii('VP8L'), 4, 0, 0, 0, 0x2f, 0, 0, 0];
    const webp = [...ascii('RIFF'), body.length, 0, 0, 0, ...body];
    expect(looksLikePicture(b64(webp))).toBe(true);
    expect(looksLikePicture(b64(webp.slice(0, -4)))).toBe(false);
  });
});

describe('43p: digits from any script', () => {
  it('Devanagari, Bengali, Thai and Arabic-Indic digits read as numbers', () => {
    expect(m.parseCents('१२.५', '.')).toBe(1250);
    expect(m.parseCents('১২৩', '.')).toBe(12300);
    expect(m.parseCents('๑๒.๕๐', '.')).toBe(1250);
    expect(m.parseCents('١٢٫٥٠', '.')).toBe(1250);
    expect(m.parseRate('१५', '.')).toBe(15000);
  });

  it('every Unicode decimal digit reads as its own value', () => {
    // Each script's zero, then 7 places on, across a sample of scripts.
    for (const zero of [0x0966, 0x09e6, 0x0e50, 0x0660, 0x06f0, 0x1040, 0xff10, 0x0be6, 0x0c66]) {
      expect(m.plainDecimal(String.fromCodePoint(zero + 7) + String.fromCodePoint(zero), '.')).toBe('70');
    }
  });

  it('text that is not a number is still refused', () => {
    expect(m.parseCents('१२a', '.')).toBeNull();
  });
});
