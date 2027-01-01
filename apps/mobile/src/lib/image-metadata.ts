/**
 * A camera writes where and when a picture was taken into the file, beside the pixels, and the picker copies those tags
 * into the file it hands over. These take them out before it is sent. No React Native imports: tested in
 * image-metadata.test.ts.
 *
 * Each gives back a new array for a whole picture of its kind, and the very array it was given for anything else.
 */

const APP1 = 0xe1; // Exif and XMP
const APP2 = 0xe2;
const APP13 = 0xed; // IPTC
const COMMENT = 0xfe;
const SOS = 0xda;
const EOI = 0xd9;

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/** The chunks that hold tags or free text. */
const PNG_TAG_CHUNKS = ['eXIf', 'tEXt', 'zTXt', 'iTXt'];

const says = (bytes: Uint8Array, at: number, words: string): boolean => Array.from(words).every((letter, i) => bytes[at + i] === letter.charCodeAt(0));

function join(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((size, part) => size + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** The orientation an Exif block asks for; 1 (as stored) when none can be read. */
function orientationIn(tiff: Uint8Array): number {
  const little = says(tiff, 0, 'II');
  if (!little && !says(tiff, 0, 'MM')) return 1;
  // A read past the end gives 0, which matches nothing below.
  const u16 = (at: number) => (little ? tiff[at] | (tiff[at + 1] << 8) : (tiff[at] << 8) | tiff[at + 1]);
  const u32 = (at: number) => (little ? u16(at) + u16(at + 2) * 0x10000 : u16(at) * 0x10000 + u16(at + 2));
  if (u16(2) !== 42) return 1;
  const directory = u32(4);
  const entries = u16(directory);
  for (let i = 0; i < entries; i++) {
    const entry = directory + 2 + i * 12;
    if (entry + 12 > tiff.length) break;
    // Written as a number of 16 bits (type 3) or of 32 (type 4).
    if (u16(entry) === 0x0112) return u16(entry + 2) === 4 ? u32(entry + 8) : u16(entry + 8);
  }
  return 1;
}

/** An Exif segment that says the orientation and nothing else. */
const orientationSegment = (orientation: number) =>
  new Uint8Array([
    0xff, APP1, 0x00, 0x22,
    0x45, 0x78, 0x69, 0x66, 0x00, 0x00, // "Exif"
    0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08, // big-endian TIFF, its directory next
    0x00, 0x01, // of one entry
    0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, orientation, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00, // and no further directory
  ]);

/**
 * Drops Exif, XMP, IPTC, comments and whatever follows the end of the picture. The turn the Exif asks for (2 to 8) is
 * kept, in an Exif segment of its own, since the pixels are then stored unturned.
 */
export function stripJpegMetadata(bytes: Uint8Array): Uint8Array {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return bytes;
  const parts = [bytes.subarray(0, 2)];
  let turned = false;
  let scanned = false;
  let at = 2;
  while (bytes[at] === 0xff) {
    // A marker may be padded with any number of FF bytes.
    let code = at + 1;
    while (bytes[code] === 0xff) code++;
    const marker = bytes[code];
    if (marker === EOI) {
      // Further pictures can follow the end, with tags of their own: they are left behind.
      return scanned ? join([...parts, bytes.subarray(at, code + 1)]) : bytes;
    }
    const length = (bytes[code + 1] << 8) | bytes[code + 2];
    let end = code + 1 + length;
    if (!marker || length < 2 || end > bytes.length) return bytes;

    // MPF is the index of those further pictures.
    if (marker === APP1 || marker === APP13 || marker === COMMENT || (marker === APP2 && says(bytes, code + 3, 'MPF\0'))) {
      if (marker === APP1 && !turned && says(bytes, code + 3, 'Exif\0\0')) {
        const orientation = orientationIn(bytes.subarray(code + 9, end));
        if (orientation >= 2 && orientation <= 8) {
          parts.push(orientationSegment(orientation));
          turned = true;
        }
      }
    } else {
      parts.push(bytes.subarray(at, end));
    }

    if (marker === SOS) {
      scanned = true;
      // The picture's own data runs to the next marker: inside it FF is followed by 00 or a restart (D0 to D7).
      const data = end;
      for (;;) {
        end = bytes.indexOf(0xff, end);
        if (end < 0 || end + 1 >= bytes.length) return bytes;
        const next = bytes[end + 1];
        if (next === 0xff) end += 1;
        else if (next === 0x00 || (next >= 0xd0 && next <= 0xd7)) end += 2;
        else break;
      }
      parts.push(bytes.subarray(data, end));
    }
    at = end;
  }
  return bytes;
}

/** Drops the tag and text chunks, and whatever follows the end of the picture. */
export function stripPngMetadata(bytes: Uint8Array): Uint8Array {
  if (!PNG_SIGNATURE.every((byte, i) => bytes[i] === byte)) return bytes;
  const parts = [bytes.subarray(0, 8)];
  let at = 8;
  while (at + 12 <= bytes.length) {
    // A chunk is a length, a name, the data and a checksum: it stays or goes whole.
    const end = at + 12 + bytes[at] * 0x1000000 + (bytes[at + 1] << 16) + (bytes[at + 2] << 8) + bytes[at + 3];
    if (end > bytes.length) return bytes;
    if (!PNG_TAG_CHUNKS.some((name) => says(bytes, at + 4, name))) parts.push(bytes.subarray(at, end));
    if (says(bytes, at + 4, 'IEND')) return join(parts);
    at = end;
  }
  return bytes;
}
