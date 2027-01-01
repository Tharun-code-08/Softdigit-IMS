import { needsBills, type ActionContext, type RecordAction } from '@/lib/kit/actions';
import { inState } from '@/lib/kit/step-rules';
import { isPayable } from '@/lib/payment-form';

export type SupplierBillFacts = {
  id: string;
  billNumber: string;
  status: string;
  /** What is still to pay (`billToPay`). */
  toPay: number;
  paidValue: number;
  /** Returns set against it. */
  debitedValue: number;
};
export type SupplierBillAction = 'pay' | 'void';

/** An older server writes the reason over what stands on the bill, so there it is voided on the website. */
const canVoid = ({ serverCan }: ActionContext) => serverCan('document-search');

export const SUPPLIER_BILL_ACTIONS: readonly RecordAction<SupplierBillFacts, SupplierBillAction>[] = [
  { id: 'pay', label: 'Pay this bill', icon: 'cash-outline', when: ({ status, toPay }, { usable }) => usable('supplier-payments') && isPayable(status, toPay), may: needsBills },
  // A window asks why.
  {
    id: 'void',
    label: 'Void the bill',
    icon: 'close-circle-outline',
    tone: 'danger',
    when: ({ status, paidValue, debitedValue }, now) => status === 'ISSUED' && paidValue === 0 && debitedValue === 0 && canVoid(now),
    may: needsBills,
    step: { done: ({ billNumber }) => `${billNumber} voided`, stands: inState('VOID'), isFresh: true },
  },
];

/** In place of "Void the bill": what comes first. Only for whoever could void it. */
export function voidHint({ status, paidValue, debitedValue }: SupplierBillFacts, now: ActionContext): string | null {
  if (status === 'VOID' || now.isReadOnly || !needsBills(now) || !canVoid(now)) return null;
  if (paidValue > 0) return 'To void this bill, reverse its payment first.';
  return debitedValue > 0 ? 'Goods of this bill went back to the supplier, so it can’t be voided.' : null;
}
