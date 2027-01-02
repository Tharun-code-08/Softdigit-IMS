/** The form of a damage report. Pure rules, tested in damage-form.test.ts. */
import type { FieldErrors } from '@/lib/errors';
import { normalizeProduct, type Product } from '@/lib/product-record';
import { parseQuantity } from '@/lib/quantity';
import { serialProblem } from '@/lib/serials';

const OTHER = 'Other';
export const DAMAGE_REASONS = ['Broken', 'Expired', 'Leaking', 'Water damage', OTHER] as const;

export type DamageForm = { shopId: string; product: Product | null; quantity: string; reason: string; otherReason: string; remarks: string; serials: string[] };
export type DamageBody = {
  damageDate: string;
  shopId: string;
  productId: string;
  damagedQuantity: number;
  /** The serial numbers damaged, of a product that has them. */
  serialNumbers?: string[];
  reason: string;
  remarks?: string;
};

export const emptyDamage = (shopId: string): DamageForm => ({ shopId, product: null, quantity: '1', reason: DAMAGE_REASONS[0], otherReason: '', remarks: '', serials: [] });
export const isEmptyDamage = ({ product, remarks, otherReason }: DamageForm): boolean => product === null && !remarks.trim() && !otherReason.trim();
export const isOtherReason = (reason: string): boolean => reason === OTHER;

/**
 * A product that was scanned. A box stands for the pieces in it. One piece leaves the number as it is: it may have been typed before. How much there is of it
 * nobody has said with the code.
 */
export const scannedDamage = (product: object, quantity: number): Pick<DamageForm, 'product' | 'serials'> & { quantity?: string } => ({ product: normalizeProduct(product), serials: [], ...(quantity === 1 ? {} : { quantity: String(quantity) }) });

export type DamageGoods = Partial<Pick<DamageForm, 'product' | 'serials' | 'quantity'>>;
/**
 * Other goods in the form, or none yet. `ofBox`: the number that came with the box that was scanned before. It says nothing of the next product, so it goes with
 * its own. A number that was typed stays.
 */
export const withGoods = (goods: DamageGoods, quantity: string, ofBox: string | null): DamageGoods => (goods.quantity === undefined && quantity === ofBox ? { ...goods, quantity: '1' } : goods);

/** The serial numbers are asked for where the company uses them, and the product has them. */
const hasSerialNumbers = ({ product }: DamageForm, isOn: boolean): boolean => isOn && Boolean(product?.isSerialised);

/** What is missing or wrong, by the fields of the form. */
export function damageProblems(form: DamageForm, serialsOn: boolean): FieldErrors {
  const { shopId, product, quantity, reason, otherReason, serials } = form;
  const isCounted = parseQuantity(quantity) > 0;
  const serial = product && isCounted && hasSerialNumbers(form, serialsOn) ? serialProblem(product.productCode, quantity, serials) : null;
  return {
    ...(shopId ? {} : { shopId: 'Choose the shop where the stock was damaged' }),
    ...(product ? {} : { product: 'Search for the damaged product and select it' }),
    ...(isCounted ? {} : { quantity: 'Enter a quantity greater than 0' }),
    ...(serial ? { serials: serial } : {}),
    ...(isOtherReason(reason) && !otherReason.trim() ? { otherReason: 'Describe what happened to the stock' } : {}),
  };
}

/** What is sent, or null while there is no product. */
export function damageBody(form: DamageForm, { today, serialsOn }: { today: string; serialsOn: boolean }): DamageBody | null {
  const { shopId, product, quantity, reason, otherReason, remarks, serials } = form;
  if (!product) return null;
  return {
    damageDate: today,
    shopId,
    productId: product.id,
    damagedQuantity: parseQuantity(quantity),
    ...(hasSerialNumbers(form, serialsOn) ? { serialNumbers: serials } : {}),
    reason: isOtherReason(reason) ? otherReason.trim() : reason,
    ...(remarks.trim() ? { remarks: remarks.trim() } : {}),
  };
}
