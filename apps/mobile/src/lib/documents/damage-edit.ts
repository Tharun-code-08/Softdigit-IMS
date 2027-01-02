/** Changing a draft damage report: the saved report in the fields of a new one (lib/damage-form), and back again only what was changed. Pure rules, tested in damage-edit.test.ts. */
import { isSameText } from '@/lib/as-sent';
import { DAMAGE_REASONS, damageProblems, isOtherReason, type DamageForm } from '@/lib/damage-form';
import type { FieldErrors } from '@/lib/errors';
import type { SameRules } from '@/lib/kit/form-values';
import type { Product } from '@/lib/product-record';
import { parseQuantity } from '@/lib/quantity';

/** Its shop and its day stay. */
export type DamageEdit = Omit<DamageForm, 'shopId'>;
type SavedDamage = { product?: Product | null; damagedQuantity: number; reason: string; remarks?: string | null; serialNumbers: readonly string[] };

const OTHER = DAMAGE_REASONS[DAMAGE_REASONS.length - 1];

export function damageEdit({ product, damagedQuantity, reason, remarks, serialNumbers }: SavedDamage): DamageEdit {
  const isListed = (DAMAGE_REASONS as readonly string[]).includes(reason) && !isOtherReason(reason);
  return { product: product ?? null, quantity: String(damagedQuantity), ...(isListed ? { reason, otherReason: '' } : { reason: OTHER, otherReason: reason }), remarks: remarks ?? '', serials: [...serialNumbers] };
}

export type DamagePatch = { productId?: string; damagedQuantity?: number; serialNumbers?: string[]; reason?: string; remarks?: string };
/** Only what was changed. `now`: the whole form. */
export function damagePatch({ product, quantity, serials, reason, otherReason, remarks }: Partial<DamageEdit>, now: DamageEdit): DamagePatch {
  return {
    ...(product ? { productId: product.id } : {}),
    ...(quantity !== undefined ? { damagedQuantity: parseQuantity(quantity) } : {}),
    // Those of the product before would stay with another one, also where it has none.
    ...(product || serials ? { serialNumbers: now.serials } : {}),
    ...(reason !== undefined || otherReason !== undefined ? { reason: isOtherReason(now.reason) ? now.otherReason.trim() : now.reason } : {}),
    ...(remarks !== undefined ? { remarks: remarks.trim() } : {}),
  };
}

/** What is wrong in the form. The goods are not looked at while nobody has touched them: the server took them once. */
export function damageEditProblems(shopId: string, values: DamageEdit, typed: Partial<DamageEdit>, serialsOn: boolean): FieldErrors {
  const areGoodsTouched = typed.product !== undefined || typed.quantity !== undefined || typed.serials !== undefined;
  const isReasonTouched = typed.reason !== undefined || typed.otherReason !== undefined;
  return Object.fromEntries(Object.entries(damageProblems({ ...values, shopId }, serialsOn)).filter(([name]) => (name === 'otherReason' ? isReasonTouched : areGoodsTouched)));
}

const isSameProduct = (one: Product | null, other: Product | null): boolean => one?.id === other?.id;
const inOrder = (serials: readonly string[]): string => JSON.stringify(serials.map((serial) => serial.trim()).sort());

/** For `same` of the form. A product out of a list says more of itself than that of the report, and is the same one. */
export const DAMAGE_SAME: SameRules<DamageEdit> = { product: isSameProduct };
/** For `stands` of the form: what was sent against the report as it is read again. */
export const DAMAGE_STANDS: SameRules<DamageEdit> = {
  product: isSameProduct, quantity: (one, other) => parseQuantity(one) === parseQuantity(other), serials: (one, other) => inOrder(one) === inOrder(other), otherReason: isSameText, remarks: isSameText,
};

export const DAMAGE_LABELS: Record<keyof DamageEdit, string> = { product: 'Product', quantity: 'Damaged quantity', reason: 'Reason', otherReason: 'What happened', remarks: 'Remarks', serials: 'Serial numbers' };
