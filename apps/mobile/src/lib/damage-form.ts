/** The form of a damage report. Pure rules, tested in damage-form.test.ts. */
import type { FieldErrors } from '@/lib/errors';
import type { Product } from '@/lib/product-record';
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

/** The serial numbers are asked for where the company uses them, and the product has them. */
export const hasSerialNumbers = ({ product }: DamageForm, isOn: boolean): boolean => isOn && Boolean(product?.isSerialised);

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
