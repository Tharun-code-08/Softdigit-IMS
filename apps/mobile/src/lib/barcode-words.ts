import { humanizeCode } from '@/lib/format';

/** The kinds of barcodes, in the words of the website. */
const KINDS: Record<string, string> = { EAN13: 'EAN-13', UPC_A: 'UPC', CODE128: 'Code 128', CODE39: 'Code 39', QR: 'QR code', INTERNAL: 'Internal' };
/** A kind of a newer server is said in plain words. */
export const barcodeKind = (kind: string): string => KINDS[kind] ?? humanizeCode(kind);
