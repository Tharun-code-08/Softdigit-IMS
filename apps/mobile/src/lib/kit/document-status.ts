import { humanizeCode } from '@/lib/format';
import type { Status, StatusTone } from '@/lib/kit/status';

/**
 * How a document stands, in the words of the website: the server's code becomes a word and a colour. Tested against the codes
 * of the server in document-status.test.ts. A kind has one line here, and its pages ask for it by that name.
 */
const draft: Status = { label: 'Draft', tone: 'warning' };
const cancelled: Status = { label: 'Cancelled', tone: 'danger' };
const is = (label: string, tone: StatusTone = 'success'): Status => ({ label, tone });

/** A bill, whichever side pays it. */
const BILL = { DRAFT: draft, ISSUED: is('Issued', 'info'), PARTIALLY_PAID: is('Partially paid', 'warning'), PAID: is('Paid'), VOID: is('Void', 'danger') };
/** What is posted once, and then stays. */
const POSTED_ONCE = { DRAFT: draft, POSTED: is('Posted'), DISPATCHED: is('Dispatched', 'info') };
const MONEY = { REVERSED: is('Reversed', 'danger') };

const WORDS = {
  approval: { PENDING: is('Pending', 'warning'), APPROVED: is('Approved'), REJECTED: is('Rejected', 'danger') },
  /** A draft of one is only what its approver has sent back. */
  'cash-expense': { DRAFT: is('Sent back', 'danger'), PENDING_APPROVAL: is('Waiting for approval', 'info'), POSTED: is('Posted'), CANCELLED: cancelled },
  'credit-note': { DRAFT: draft, ISSUED: is('Issued', 'info'), APPLIED: is('Applied'), VOID: is('Void', 'danger') },
  'customer-return': { DRAFT: draft, POSTED: is('Posted'), SUBMITTED: is('Submitted', 'info'), ACKNOWLEDGED: is('Acknowledged', 'info'), DONE: is('Completed'), CANCELLED: cancelled },
  'damage-report': POSTED_ONCE,
  'delivery-note': { DRAFT: draft, POSTED: is('Delivered'), CANCELLED: cancelled },
  'eway-bill': { DRAFT: draft, GENERATED: is('Generated'), CANCELLED: cancelled, EXPIRED: is('Expired', 'danger') },
  'goods-issue': POSTED_ONCE,
  'goods-receipt': POSTED_ONCE,
  invoice: BILL,
  'material-request': { DRAFT: draft, PENDING_APPROVAL: is('Waiting for approval', 'info'), APPROVED: is('Approved'), REJECTED: is('Rejected', 'danger'), ORDERED: is('Ordered'), CANCELLED: cancelled },
  /** Only a payment that was taken back has a word. */
  payment: MONEY,
  'pos-shift': { OPEN: is('Open', 'info'), CLOSED: is('Closed', 'default') },
  /** Also how much of it has come: its `lifecycleStatus`. */
  'purchase-order': { DRAFT: draft, CONFIRMED: is('Confirmed'), PARTIALLY_RECEIVED: is('Partially received', 'info'), FULLY_RECEIVED: is('Fully received'), CANCELLED: cancelled },
  'sales-order': { DRAFT: draft, CONFIRMED: is('Confirmed'), FULFILLED: is('Fulfilled'), CLOSED: is('Closed', 'default'), CANCELLED: cancelled },
  'sales-quotation': { DRAFT: draft, SENT: is('Sent', 'info'), ACCEPTED: is('Accepted'), USER_REQUESTED: is('Customer request', 'warning'), CONVERTED: is('Converted', 'primary'), CANCELLED: cancelled },
  /** SUBMITTED, OPEN and REVIEW are on counts of earlier days only. */
  'stock-count': {
    DRAFT: draft, COUNTING: is('In progress', 'info'), REJECTED: is('Recount required', 'danger'), PENDING_APPROVAL: is('Pending approval', 'info'), APPROVED: is('Approved, not posted', 'warning'), POSTED: is('Posted'), CANCELLED: cancelled,
    SUBMITTED: is('Submitted', 'info'), OPEN: is('Open', 'info'), REVIEW: is('Review', 'info'),
  },
  'stock-transfer': POSTED_ONCE,
  'store-day': { DRAFT: draft, SUBMITTED: is('Submitted', 'info'), PENDING_APPROVAL: is('Pending approval', 'info'), APPROVED: is('Approved'), REJECTED: is('Rejected', 'danger'), COMPLETED: is('Completed') },
  'supplier-bill': BILL,
  'supplier-payment': MONEY,
  'supplier-return': {
    DRAFT: draft, SUBMITTED: is('Awaiting supplier acknowledgement', 'info'), ACKNOWLEDGED: is('Acknowledged', 'info'), POSTED: is('Posted'), DONE: is('Completed'), CANCELLED: cancelled,
  },
} satisfies Record<string, Record<string, Status>>;

export type DocumentKind = keyof typeof WORDS;
export const DOCUMENT_KINDS = Object.keys(WORDS) as DocumentKind[];

const wordsOf = (kind: DocumentKind) => WORDS[kind] as Record<string, Status>;

/** The word and the colour for `code`. A code of a newer server that the app does not know still reads as words, in grey. */
export const documentStatus = (kind: DocumentKind, code: string): Status => wordsOf(kind)[code] ?? { label: humanizeCode(code) || 'Unknown', tone: 'default' };

/** Whether this app has a word of its own for `code`. */
export const isKnownStatus = (kind: DocumentKind, code: string): boolean => wordsOf(kind)[code] !== undefined;

/** The chips over a list, for FilterChips: "All", and one for each of these codes in the words of its badge. */
export const statusChips = (kind: DocumentKind, codes: readonly string[]): { value: string; label: string }[] => [
  { value: '', label: 'All' }, ...codes.map((code) => ({ value: code, label: documentStatus(kind, code).label })),
];
