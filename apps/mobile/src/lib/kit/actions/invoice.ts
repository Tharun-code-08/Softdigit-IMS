import { returnableStatus } from '@/lib/bill-return';
import { canAskForPayment, canEmailInvoice } from '@/lib/invoice-chase';
import { needs, needsBills, type RecordAction } from '@/lib/kit/actions';
import { isPayable } from '@/lib/payment-form';

export type InvoiceFacts = {
  id: string;
  invoiceNumber: string;
  status: string;
  /** What is still to pay (`invoiceBalance`). */
  balance: number;
  customer?: { email?: string | null } | null;
};
export type InvoiceAction = 'receive-payment' | 'email' | 'ask-for-payment' | 'return-goods' | 'give-credit' | 'make-eway-bill';

export const INVOICE_ACTIONS: readonly RecordAction<InvoiceFacts, InvoiceAction>[] = [
  { id: 'receive-payment', label: 'Receive payment', icon: 'cash-outline', when: ({ status, balance }, { usable }) => usable('payments') && isPayable(status, balance), may: needsBills },
  {
    id: 'email',
    label: 'Email invoice',
    icon: 'mail-outline',
    isAside: true,
    // It goes to the customer's own address: with none there is nothing to press.
    when: ({ status, customer }, { usable }) => usable('invoices') && canEmailInvoice(status) && Boolean(customer?.email?.trim()),
    may: needsBills,
    step: {
      ask: ({ invoiceNumber, customer }) => ({ title: `Email ${invoiceNumber}?`, message: `It goes to ${customer?.email?.trim()} with its PDF.`, confirmLabel: 'Email invoice' }),
      done: ({ invoiceNumber }) => `${invoiceNumber} emailed to the customer`,
      isRepeatable: true,
    },
  },
  { id: 'ask-for-payment', label: 'Ask for payment', icon: 'notifications-outline', isAside: true, when: ({ status, balance }, { usable }) => usable('accounting') && canAskForPayment(status, balance), may: needs('accounting:post') },
  { id: 'return-goods', label: 'Return goods', icon: 'arrow-undo-outline', isAside: true, when: ({ status }, { sees }) => sees('returns') && returnableStatus(status), may: needs('shop:write') },
  { id: 'give-credit', label: 'Give credit', icon: 'return-down-back-outline', isAside: true, when: ({ status }) => canEmailInvoice(status), may: needsBills },
  { id: 'make-eway-bill', label: 'Make e-way bill', icon: 'car-outline', isAside: true, when: ({ status }, { sees }) => sees('eway-bills') && canEmailInvoice(status), may: needs('shop:write', 'eway_bill:write') },
];
