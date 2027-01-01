import { needsBills, type RecordAction } from '@/lib/kit/actions';
import { isPayable } from '@/lib/payment-form';

export type SupplierBillFacts = {
  id: string;
  billNumber: string;
  status: string;
  /** What is still to pay (`billToPay`). */
  toPay: number;
};
export type SupplierBillAction = 'pay';

export const SUPPLIER_BILL_ACTIONS: readonly RecordAction<SupplierBillFacts, SupplierBillAction>[] = [
  { id: 'pay', label: 'Pay this bill', icon: 'cash-outline', when: ({ status, toPay }, { usable }) => usable('supplier-payments') && isPayable(status, toPay), may: needsBills },
];
