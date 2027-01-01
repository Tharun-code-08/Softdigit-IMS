import { describe, expect, it } from 'vitest';
import { stripJpegMetadata, stripPngMetadata } from './image-metadata';

const text = (words: string) => Array.from(words, (letter) => letter.charCodeAt(0));
const segment = (marker: number, data: number[]) => [0xff, marker, (data.length + 2) >> 8, (data.length + 2) & 0xff, ...data];
const bytes = (...parts: number[][]) => new Uint8Array(parts.flat());

const START = [0xff, 0xd8];
const END = [0xff, 0xd9];
const JFIF = segment(0xe0, [...text('JFIF\0'), 1, 2, 0, 0, 1, 0, 1, 0, 0]);
const COLOUR_PROFILE = segment(0xe2, [...text('ICC_PROFILE\0'), 1, 1, 9, 9]);
const ADOBE = segment(0xee, [...text('Adobe'), 0, 100, 0, 0, 0, 0, 1]);
const TABLES = [...segment(0xdb, [0, 1, 2, 3]), ...segment(0xc0, [8, 0, 1, 0, 1, 1, 1, 0x11, 0]), ...segment(0xc4, [0, 0, 0])];
const SCAN_HEAD = segment(0xda, [1, 1, 0, 0, 63, 0]);
// Picture data, with an escaped FF and a restart marker inside it.
const SCAN = [...SCAN_HEAD, 0x12, 0xff, 0x00, 0x34, 0xff, 0xd0, 0x56];

// Little-endian: the orientation and a pointer to a GPS directory, followed by words standing for the place.
const exifWithPlace = (orientation: number) =>
  segment(0xe1, [
    ...text('Exif\0\0'),
    ...text('II'), 42, 0, 8, 0, 0, 0,
    2, 0,
    0x12, 0x01, 3, 0, 1, 0, 0, 0, orientation, 0, 0, 0,
    0x25, 0x88, 4, 0, 1, 0, 0, 0, 38, 0, 0, 0,
    0, 0, 0, 0,
    1, 0,
    1, 0, 2, 0, 2, 0, 0, 0, ...text('N\0'), 0, 0,
    0, 0, 0, 0,
    ...text('WHERE-IT-WAS'),
  ]);

// Big-endian, the orientation alone, written as a 16 or 32 bit number.
const exifBigEndian = (orientation: number, type: 3 | 4) =>
  segment(0xe1, [
    ...text('Exif\0\0'),
    ...text('MM'), 0, 42, 0, 0, 0, 8,
    0, 1,
    0x01, 0x12, 0, type, 0, 0, 0, 1, ...(type === 3 ? [0, orientation, 0, 0] : [0, 0, 0, orientation]),
    0, 0, 0, 0,
  ]);

/** The segment that says a turn and nothing else. */
const turnOnly = (orientation: number) => [
  0xff, 0xe1, 0x00, 0x22, ...text('Exif\0\0'),
  ...text('MM'), 0, 42, 0, 0, 0, 8,
  0, 1,
  0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0,
  0, 0, 0, 0,
];

const XMP = segment(0xe1, [...text('http://ns.adobe.com/xap/1.0/\0'), ...text('<x:xmpmeta>WHERE-IT-WAS</x:xmpmeta>')]);
const IPTC = segment(0xed, [...text('Photoshop 3.0\0'), ...text('WHERE-IT-WAS')]);
const COMMENT = segment(0xfe, text('WHERE-IT-WAS'));
const FURTHER_PICTURES = segment(0xe2, [...text('MPF\0'), 1, 2, 3, 4]);

const PLAIN = bytes(START, JFIF, TABLES, SCAN, END);

describe('the tags of a JPEG', () => {
  it('takes out what the camera and editors wrote, and keeps the turn, the colours and the picture', () => {
    const picked = bytes(START, JFIF, exifWithPlace(6), XMP, exifWithPlace(3), FURTHER_PICTURES, COLOUR_PROFILE, IPTC, ADOBE, COMMENT, TABLES, SCAN, END);
    expect(stripJpegMetadata(picked)).toEqual(bytes(START, JFIF, turnOnly(6), COLOUR_PROFILE, ADOBE, TABLES, SCAN, END));
  });

  it('keeps no Exif when the pixels are stored the right way up', () => {
    for (const orientation of [0, 1, 9]) {
      expect(stripJpegMetadata(bytes(START, JFIF, exifWithPlace(orientation), TABLES, SCAN, END))).toEqual(PLAIN);
    }
  });

  it('reads the turn in either byte order and either number size', () => {
    for (const type of [3, 4] as const) {
      const out = stripJpegMetadata(bytes(START, exifBigEndian(8, type), TABLES, SCAN, END));
      expect(out).toEqual(bytes(START, turnOnly(8), TABLES, SCAN, END));
    }
  });

  it('drops an Exif block it cannot read', () => {
    const broken = segment(0xe1, [...text('Exif\0\0'), ...text('MM'), 0, 42, 0xff, 0xff, 0xff, 0xff]);
    expect(stripJpegMetadata(bytes(START, JFIF, broken, TABLES, SCAN, END))).toEqual(PLAIN);
  });

  it('goes through every scan of a picture stored in several', () => {
    const second = [...segment(0xc4, [1, 0, 0]), ...SCAN];
    const out = stripJpegMetadata(bytes(START, TABLES, SCAN, XMP, second, END));
    expect(out).toEqual(bytes(START, TABLES, SCAN, second, END));
  });

  it('reads past the padding before a marker, and drops it only with a dropped segment', () => {
    const padded = bytes(START, JFIF, [0xff, 0xff], XMP, TABLES, SCAN, [0xff], END);
    expect(stripJpegMetadata(padded)).toEqual(bytes(START, JFIF, TABLES, SCAN, [0xff], END));
  });

  it('leaves behind whatever follows the end of the picture', () => {
    expect(stripJpegMetadata(bytes(START, JFIF, TABLES, SCAN, END, START, exifWithPlace(1), END))).toEqual(PLAIN);
  });

  it('gives back as it was anything that is not a whole JPEG', () => {
    const whole = bytes(START, JFIF, exifWithPlace(6), XMP, TABLES, SCAN, END);
    const others = [
      bytes([]),
      bytes(START),
      bytes(text('%PDF-1.7 not a picture')),
      bytes(START, END),
      bytes(START, [0xff, 0xe1, 0x00, 0x01], SCAN, END),
      bytes(START, [0xff, 0xe1, 0x7f, 0xff], SCAN, END),
    ];
    // Cut off anywhere: in a header, in the picture's data, or just before the end.
    for (let length = 0; length < whole.length; length++) others.push(whole.slice(0, length));
    for (const other of others) {
      const before = Array.from(other);
      expect(stripJpegMetadata(other)).toBe(other);
      expect(Array.from(other)).toEqual(before);
    }
  });

  it('never throws on damaged bytes', () => {
    const whole = bytes(START, JFIF, exifWithPlace(6), TABLES, SCAN, END);
    for (let at = 0; at < whole.length; at++) {
      for (const value of [0x00, 0x7f, 0xff]) {
        const damaged = whole.slice();
        damaged[at] = value;
        expect(() => stripJpegMetadata(damaged)).not.toThrow();
      }
    }
  });
});

describe('the tags of a PNG', () => {
  const SIGNATURE = [0x89, ...text('PNG\r\n'), 0x1a, 0x0a];
  // The checksum is not looked at.
  const chunk = (name: string, data: number[]) => [0, 0, data.length >> 8, data.length & 0xff, ...text(name), ...data, 1, 2, 3, 4];
  const HEADER = chunk('IHDR', [0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0]);
  const DATA = chunk('IDAT', [5, 6, 7]);
  const LAST = chunk('IEND', []);
  const tagged = bytes(
    SIGNATURE,
    HEADER,
    ...['eXIf', 'tEXt', 'zTXt', 'iTXt'].map((name) => chunk(name, text('WHERE-IT-WAS'))),
    DATA,
    LAST,
    text('WHERE-IT-WAS'),
  );

  it('takes out the tag and text chunks and what follows the end', () => {
    expect(stripPngMetadata(tagged)).toEqual(bytes(SIGNATURE, HEADER, DATA, LAST));
  });

  it('gives back as it was anything that is not a whole PNG, and the other way round', () => {
    for (const other of [PLAIN, bytes(SIGNATURE), tagged.slice(0, 40)]) expect(stripPngMetadata(other)).toBe(other);
    expect(stripJpegMetadata(tagged)).toBe(tagged);
  });
});
