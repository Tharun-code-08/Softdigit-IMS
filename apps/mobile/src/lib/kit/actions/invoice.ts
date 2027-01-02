import { returnableStatus } from '@/lib/bill-return';
import { einvoiceNotice, hasPortalNumber as hasNumber, type EinvoiceSummary } from '@/lib/einvoice';
import { canAskForPayment, canEmailInvoice } from '@/lib/invoice-chase';
import { isLive, needs, needsBills, type ActionContext, type Linked, type RecordAction } from '@/lib/kit/actions';
import { inState, type Standing, type StepRules } from '@/lib/kit/step-rules';
import { isPayable } from '@/lib/payment-form';

export type InvoiceFacts = {
  id: string;
  invoiceNumber: string;
  status: string;
  /** What is still to pay (`invoiceBalance`). */
  balance: number;
  paidValue: number;
  creditedValue?: number;
  customer?: { email?: string | null } | null;
  /** Its number from the GST portal, where one was asked for. */
  einvoice?: EinvoiceSummary | null;
  /** Only on the bill itself, not in a list. */
  creditNotes?: readonly Linked[];
  ewayBills?: readonly Linked[];
  voidReason?: string | null;
  voidedById?: string | null;
};
export type InvoiceAction = 'receive-payment' | 'email' | 'ask-for-payment' | 'print-receipt' | 'return-goods' | 'give-credit' | 'make-eway-bill' | 'void';

const isUntouched = ({ paidValue, creditedValue = 0, creditNotes = [] }: InvoiceFacts) => paidValue === 0 && creditedValue === 0 && !creditNotes.some(isLive);
const hasEwayBill = ({ ewayBills = [] }: InvoiceFacts) => ewayBills.some(({ status }) => status === 'GENERATED');
/** One that is still waited for, or was refused, is withdrawn with the bill. */
const hasPortalNumber = ({ einvoice }: InvoiceFacts) => hasNumber(einvoice);

/** It is one's own doing only with the same reason and the same person. */
export const voidedAs = (reason: string, userId: string) => (bill: InvoiceFacts | null): Standing => {
  if (bill?.status !== 'VOID') return 'open';
  return bill.voidReason === reason && (bill.voidedById ?? userId) === userId ? 'done' : 'other';
};

/** In place of "Void the bill": what comes first. Only for whoever could void it. */
export function voidHint(bill: InvoiceFacts, now: ActionContext): string | null {
  const { status } = bill;
  if (status === 'DRAFT' || status === 'VOID' || now.isReadOnly || !needsBills(now)) return null;
  if (status !== 'ISSUED' || !isUntouched(bill)) return 'A bill that was paid or credited can’t be voided. Give credit instead.';
  if (hasEwayBill(bill)) return 'To void this bill, cancel its e-way bill first.';
  return hasPortalNumber(bill) ? 'To void this bill, cancel its e-invoice on the website first (within 24 hours), or give credit.' : null;
}

/** It stands on the card of a refused e-invoice, where the reason is, and not among the buttons of the page. */
export const canAskPortal = ({ status, einvoice }: InvoiceFacts, now: ActionContext): boolean =>
  einvoice?.status === 'FAILED' && canEmailInvoice(status) && now.usable('compliance') && !now.isReadOnly && now.can('compliance:write');
/** The portal can refuse it again, and then somebody asks again. */
export const ASK_PORTAL: StepRules<InvoiceFacts> = {
  done: ({ invoiceNumber }) => `The portal is asked again for ${invoiceNumber}`,
  stands: (bill) => (bill !== null && bill.einvoice?.status !== 'FAILED' ? 'done' : 'open'),
  isRepeatable: true,
};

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
      ask: ({ invoiceNumber, customer, einvoice }) => {
        const notice = einvoiceNotice(einvoice);
        const message = `It goes to ${customer?.email?.trim()} with its PDF.`;
        return { title: `Email ${invoiceNumber}?`, message: notice ? `${notice.message} ${message}` : message, confirmLabel: 'Email invoice', ...(notice ? { icon: 'warning-outline' as const } : {}) };
      },
      done: ({ invoiceNumber }) => `${invoiceNumber} emailed to the customer`,
      isRepeatable: true,
    },
  },
  { id: 'ask-for-payment', label: 'Ask for payment', icon: 'notifications-outline', isAside: true, when: ({ status, balance }, { usable }) => usable('accounting') && canAskForPayment(status, balance), may: needs('accounting:post') },
  // The slip of the till, 80 mm wide. The invoice itself is under "Send or print".
  { id: 'print-receipt', label: 'Print receipt', icon: 'print-outline', isAside: true, when: ({ status }) => canEmailInvoice(status), may: needs('shop:read'), onEndedPlan: 'stays' },
  { id: 'return-goods', label: 'Return goods', icon: 'arrow-undo-outline', isAside: true, when: ({ status }, { sees }) => sees('returns') && returnableStatus(status), may: needs('shop:write') },
  { id: 'give-credit', label: 'Give credit', icon: 'return-down-back-outline', isAside: true, when: ({ status }) => canEmailInvoice(status), may: needsBills },
  { id: 'make-eway-bill', label: 'Make e-way bill', icon: 'car-outline', isAside: true, when: ({ status }, { sees }) => sees('eway-bills') && canEmailInvoice(status), may: needs('shop:write', 'eway_bill:write') },
  // A window asks why. What is said about somebody else who was faster comes from `voidedAs`.
  {
    id: 'void',
    label: 'Void the bill',
    icon: 'close-circle-outline',
    tone: 'danger',
    when: (bill) => bill.status === 'ISSUED' && isUntouched(bill) && !hasEwayBill(bill) && !hasPortalNumber(bill),
    may: needsBills,
    step: {
      done: ({ invoiceNumber }) => `${invoiceNumber} voided`,
      stands: inState('VOID'),
      other: 'This bill was already voided by somebody else.',
      isFresh: true,
    },
  },
];
