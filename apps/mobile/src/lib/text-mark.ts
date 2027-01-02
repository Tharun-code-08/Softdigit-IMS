/** What a long text is known by once it is gone, and how much room it takes. Pure, tested in text-mark.test.ts. */

/** The same text always has the same mark, on every phone and in every version: marks are kept. 53 bits of a hash, and the length. */
export function textMark(text: string): string {
  let one = 0xdeadbeef;
  let other = 0x41c6ce57;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    one = Math.imul(one ^ code, 2654435761);
    other = Math.imul(other ^ code, 1597334677);
  }
  one = Math.imul(one ^ (one >>> 16), 2246822507) ^ Math.imul(other ^ (other >>> 13), 3266489909);
  other = Math.imul(other ^ (other >>> 16), 2246822507) ^ Math.imul(one ^ (one >>> 13), 3266489909);
  const hash = 4294967296 * (2097151 & other) + (one >>> 0);
  return `${text.length.toString(36)}-${hash.toString(36)}`;
}

/** Its size in the store of the phone, which counts bytes: a Tamil letter takes three of them. */
export function textBytes(text: string): number {
  let bytes = 0;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    // Two halves of one sign, such as an emoji, take four together.
    const isHalf = code >= 0xd800 && code <= 0xdfff;
    bytes += code < 0x80 ? 1 : code < 0x800 || isHalf ? 2 : 3;
  }
  return bytes;
}
