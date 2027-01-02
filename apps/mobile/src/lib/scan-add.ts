/**
 * What a scanned code adds to a document: the till, a count, a receipt and an issue all follow these
 * rules. A barcode on a pack adds the pieces in the pack; a product that only groups sizes or colours,
 * and a switched-off product, add nothing. Pure rules, tested in scan-add.test.ts.
 */

/** The product's unit a barcode is on, and how many stock units it holds. `isUnknown`: that is not on this phone, and the server did not answer. */
export type ScanUnit = { code: string; factor: number; isUnknown?: boolean };

export type ScannableProduct = { productCode: string; uom: string; isActive: boolean; isTemplate?: boolean };

export type UnknownBarcodePolicy = 'AUTO_CREATE' | 'ASK' | 'REJECT';

export type ScanLookup<P> =
  | { found: true; barcode: string; duplicate: boolean; unit?: ScanUnit | null; product: P }
  | { found: false; barcode: string; duplicate: boolean; policy?: UnknownBarcodePolicy };

export type ScanAdd<P> =
  | {
      kind: 'add';
      product: P;
      /** Stock units to add to the line. */
      quantity: number;
      /** For a pack barcode: "1 box = 12 pcs". */
      pack: string | null;
      /** "PEN-1 +12 (1 box = 12 pcs)", for the scanner's status line. */
      message: string;
    }
  | { kind: 'refused'; reason: 'switched-off' | 'variant-parent' | 'bad-pack'; product: P; message: string }
  | { kind: 'unknown'; barcode: string; policy: UnknownBarcodePolicy }
  /** The same code twice in a blink: add nothing, say nothing. */
  | { kind: 'repeat' };

/** Without an answer of the server, and not in the work copy: nobody knows then whether the code is unknown, so no new product is offered for it. */
export type NotHere = { kind: 'not-here'; barcode: string; message: string };
export const notHere = (barcode: string): NotHere => ({ kind: 'not-here', barcode, message: `Not on this phone: ${barcode}. It may be new. Scan it again when you have a signal.` });

/** A shop takes three decimals of a quantity, and refuses more. Only a guest house has four (`quantityPlaces`, lib/po-form). */
const SHOP_PLACES = 3;
const tidy = (quantity: number, places: number) => Math.round(quantity * 10 ** places) / 10 ** places;

/** A line's quantity with more added, without the small errors of adding decimals. It can have four of them, as in a guest house. */
export function addQuantity(current: number | string, add: number): number {
  const before = Number(current);
  return Math.round(((Number.isFinite(before) ? before : 0) + add) * 10_000) / 10_000;
}

/** `places`: how many decimals a quantity can have here. */
export function scanAdds<P extends ScannableProduct>(result: ScanLookup<P>, isTemplate?: boolean, places = SHOP_PLACES): ScanAdd<P> {
  if (result.duplicate) return { kind: 'repeat' };
  if (!result.found) return { kind: 'unknown', barcode: result.barcode, policy: result.policy ?? 'ASK' };

  const { product, unit } = result;
  const code = product.productCode;
  if (!product.isActive) return { kind: 'refused', reason: 'switched-off', product, message: `${code} is switched off, so it can’t be added.` };
  if (isTemplate ?? product.isTemplate) {
    return { kind: 'refused', reason: 'variant-parent', product, message: `${code} comes in sizes or colours. Scan or pick the one you have.` };
  }
  if (unit?.isUnknown) {
    return { kind: 'refused', reason: 'bad-pack', product, message: `${code}: this is a pack, and how many are in it is not on this phone. Scan one piece or type the number.` };
  }
  if (unit && !(Number.isFinite(unit.factor) && unit.factor > 0)) {
    return { kind: 'refused', reason: 'bad-pack', product, message: `${code}: this pack’s size is not set. Set it on the website.` };
  }
  const quantity = unit ? tidy(unit.factor, places) : 1;
  const pack = unit && quantity !== 1 ? `1 ${unit.code.toLowerCase()} = ${quantity} ${product.uom.toLowerCase()}` : null;
  return { kind: 'add', product, quantity, pack, message: pack ? `${code} +${quantity} (${pack})` : `${code} +${quantity}` };
}
