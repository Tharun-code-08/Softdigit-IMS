/**
 * Sending a document to the customer on WhatsApp (`/whatsapp-documents`): what each send came to, in words, and when
 * sending again makes sense. Every send is a real message, so nothing is sent while one is still on its way. A shop
 * without a number of its own sends from the app's number, so no words here call it the shop's. Pure rules, tested in
 * whatsapp-send.test.ts.
 */
import { walkInProblem } from '@/lib/pos/walk-in';

export type WhatsAppKind = 'invoice' | 'pos-bill' | 'sales-quotation' | 'sales-order' | 'payment';

export type WhatsAppRow = {
  id: string;
  recipient: string | null;
  /** QUEUED, SENT, DELIVERED, READ, FAILED or SKIPPED. */
  status: string;
  trigger: string;
  lastError: string | null;
  sentAt: string | null;
  deliveredAt: string | null;
  readAt: string | null;
  createdAt: string;
};

export type WhatsAppHistory = { available: boolean; history: WhatsAppRow[] };

export type WhatsAppConsent = { available: boolean; number: string | null; allowed: boolean };

export const WHATSAPP_WORDS = {
  title: 'WhatsApp',
  send: 'Send on WhatsApp',
  again: 'Send again',
  notYet: 'Not sent on WhatsApp yet.',
  noNumber: 'No mobile number',
  mobile: 'Buyer’s mobile number',
  consent: 'This customer gets WhatsApp messages',
  consentHint: 'Switch off if they asked not to get them.',
  queued: 'Sending on WhatsApp',
  unknown: 'No answer came back. Check the list below before sending again, so the customer does not get it twice.',
} as const;

const STATUS: Record<string, string> = {
  QUEUED: 'Sending',
  SENT: 'Sent',
  DELIVERED: 'Delivered',
  READ: 'Read',
  FAILED: 'Not delivered',
  SKIPPED: 'Not sent',
};
export const statusWords = (status: string): string => STATUS[status] ?? 'Not known';

export type Tick = 'waiting' | 'sent' | 'delivered' | 'read' | 'failed' | 'skipped';
export function tickOf(status: string): Tick {
  if (status === 'SENT') return 'sent';
  if (status === 'DELIVERED') return 'delivered';
  if (status === 'READ') return 'read';
  if (status === 'FAILED') return 'failed';
  if (status === 'SKIPPED') return 'skipped';
  return 'waiting';
}

/** What a tap on "Send" came to. `sent`: the send it is about, whose own line says how it goes on once it has left. */
export type SendOutcome = { text: string; isProblem: boolean; sent?: string };
/** The server can take a send and still leave it out, such as for a customer who asked not to get messages. */
export function afterSending(row: Pick<WhatsAppRow, 'id' | 'status' | 'lastError'> | null | undefined): SendOutcome {
  if (row?.status === 'SKIPPED') return { text: row.lastError ?? statusWords(row.status), isProblem: true };
  return { text: WHATSAPP_WORDS.queued, isProblem: false, sent: row?.id };
}

/** The time of the latest step a send reached. */
export const latestTime = (row: WhatsAppRow): string => row.readAt ?? row.deliveredAt ?? row.sentAt ?? row.createdAt;

/** Why it did not go, or why it is still waiting. */
export const reasonOf = (row: WhatsAppRow): string | null =>
  row.status === 'FAILED' || row.status === 'SKIPPED' || row.status === 'QUEUED' ? row.lastError : null;

/** Nothing to show: this workspace cannot send, and nothing was ever sent. */
export const panelHidden = (data: WhatsAppHistory | undefined): boolean => !data || (!data.available && data.history.length === 0);

/** One is on its way: a second tap would be a second message. */
export const onItsWay = (history: readonly WhatsAppRow[]): boolean => history.some((row) => row.status === 'QUEUED');

/** The phone of a customer can be off for days. Once this has gone by, a later tick is seen when the page is opened again. */
const TICKS_WITHIN_MS = 5 * 60_000;
/** Ticks arrive a little after sending: worth looking again while something is on its way, or has just left. */
export const ticksExpected = (history: readonly WhatsAppRow[], now = Date.now()): boolean =>
  history.some((row) => row.status === 'QUEUED' || (row.status === 'SENT' && now - new Date(latestTime(row)).getTime() < TICKS_WITHIN_MS));

export const sendLabel = (history: readonly WhatsAppRow[]): string =>
  history.some((row) => row.status !== 'SKIPPED') ? WHATSAPP_WORDS.again : WHATSAPP_WORDS.send;

/** A typed number is used only for the bill of a walk-in buyer: a named customer's goes to their saved number. */
export const takesMobile = (kind: WhatsAppKind, walkIn: boolean): boolean => walkIn && (kind === 'invoice' || kind === 'pos-bill');

/** What is wrong with the number typed for a walk-in buyer, or null. The server has the last word. */
export function mobileProblem(typed: string, saved: string | null | undefined): string | null {
  if (!typed.trim()) return saved?.trim() ? null : 'Enter the buyer’s mobile number.';
  return walkInProblem('', typed);
}
