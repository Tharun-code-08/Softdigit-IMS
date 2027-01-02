/**
 * A scanned code as the server reads it, so that the phone finds the same product: the server's modules/barcodes/barcode-normalize, which the website
 * has a copy of too. A change goes into all of them. Pure, tested in barcode-clean.test.ts with the examples of the server.
 */
const MOST_LETTERS = 255;

// Scanners send control characters around a code.
// eslint-disable-next-line no-control-regex
const UNSEEN = new RegExp('[\\u0000-\\u001f\\u007f\\u200b-\\u200d\\ufeff]', 'g');

/** Null when nothing is left of it, or when it is too long for a code. */
export function cleanBarcode(raw: string): string | null {
  const cleaned = raw.normalize('NFKC').replace(UNSEEN, '').trim();
  return cleaned.length === 0 || cleaned.length > MOST_LETTERS ? null : cleaned;
}
