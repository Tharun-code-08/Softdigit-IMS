import type { DateRange } from './periods';

/**
 * What a customer owes or a supplier is owed, and their statement (mobile roadmap 2.2, N1). All
 * amounts come from the server (`GET /finance/customers|suppliers/:id`, `GET /statements/...`); the
 * phone only shows them. Pure rules, tested in party-money.test.ts.
 */
export type PartyType = 'CUSTOMER' | 'SUPPLIER';
export type OpenSummary = { open: string; openCount: number; overdue: string; overdueCount: number; dueIn7Days: string; dueIn7DaysCount: number };
export type PartyDocument = { id: string; number: string; kind: string; documentDate: string; dueDate: string | null; daysOverdue: number; open: string };
export type PartyFinance = {
  partyType: PartyType;
  partyId: string;
  partyName: string;
  asOf: string;
  open: OpenSummary | null;
  documents: PartyDocument[];
  creditLimit: string | null;
  creditAvailable: string | null;
  paymentTerms: string | null;
  gstin: string | null;
  pan: string | null;
  tdsSection: { id: string; code: string; name: string } | null;
};

/** `sourceId`: the record it is from, such as the bill. */
export type StatementEntry = { date: string; type: string; reference: string; description: string; debit: number; credit: number; balance: number; sourceId?: string };
export type Statement = { openingBalance: number; closingBalance: number; entries: StatementEntry[] };

export function toPartyFinance(raw: unknown): PartyFinance | null {
  const o = raw as Partial<PartyFinance> | null;
  if (!o || typeof o !== 'object' || !o.partyType) return null;
  return {
    partyType: o.partyType,
    partyId: o.partyId ?? '',
    partyName: o.partyName ?? '',
    asOf: o.asOf ?? '',
    open: o.open ?? null,
    documents: Array.isArray(o.documents) ? o.documents : [],
    creditLimit: o.creditLimit ?? null,
    creditAvailable: o.creditAvailable ?? null,
    paymentTerms: o.paymentTerms ?? null,
    gstin: o.gstin ?? null,
    pan: o.pan ?? null,
    tdsSection: o.tdsSection ?? null,
  };
}

export function toStatement(raw: unknown): Statement {
  const o = (raw ?? {}) as Partial<Statement>;
  return {
    openingBalance: Number(o.openingBalance ?? 0),
    closingBalance: Number(o.closingBalance ?? 0),
    entries: Array.isArray(o.entries) ? o.entries.map((e) => ({ ...e, debit: Number(e.debit), credit: Number(e.credit), balance: Number(e.balance) })) : [],
  };
}

const KIND_LABELS: Record<string, string> = {
  INVOICE: 'Invoice',
  TAX_INVOICE: 'Invoice',
  BILL_OF_SUPPLY: 'Bill of supply',
  DEBIT_NOTE: 'Debit note',
  CREDIT_NOTE: 'Credit note',
  BILL: 'Bill',
  PAYMENT: 'Payment',
  RETURN: 'Return',
  TDS: 'TDS deducted',
  OPENING_BALANCE: 'Opening balance',
};

/** A document or statement entry type in plain words; unknown types read as words, not codes. */
export function kindLabel(kind: string): string {
  if (KIND_LABELS[kind]) return KIND_LABELS[kind];
  const words = kind.toLowerCase().split('_').filter(Boolean).join(' ');
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : 'Entry';
}

const ID = /^[A-Za-z0-9-]{1,64}$/;

/** A customer's open document opens its invoice; a supplier's, its bill (mobile 2.4). */
export function documentRoute(partyType: PartyType, doc: Pick<PartyDocument, 'id'>): string | null {
  if (!ID.test(doc.id)) return null;
  return partyType === 'CUSTOMER' ? `/invoices/${doc.id}` : `/supplier-bills/${doc.id}`;
}

/**
 * The pages of the entries whose kind says what they are. A payment can be one that was recorded on a bill, or a payment entry of the
 * books, and the statement does not say which (hooks/use-open-payment). Money handed back has no page of its own.
 */
const ENTRY_PAGES: Record<PartyType, Record<string, string | undefined>> = {
  CUSTOMER: { INVOICE: '/invoices', CREDIT_NOTE: '/credit-notes' },
  SUPPLIER: { BILL: '/supplier-bills', RETURN: '/supplier-returns' },
};
export function entryRoute(partyType: PartyType, { type, sourceId }: Pick<StatementEntry, 'type' | 'sourceId'>): string | null {
  const page = ENTRY_PAGES[partyType][type];
  return page && sourceId && ID.test(sourceId) ? `${page}/${sourceId}` : null;
}
/** The record of a payment in a statement, or null for any other entry. */
export const paymentIn = ({ type, sourceId }: Pick<StatementEntry, 'type' | 'sourceId'>): string | null => (type === 'PAYMENT' && sourceId && ID.test(sourceId) ? sourceId : null);

/** "12 days late", "due today", or "due 3 Dec" style text is left to the screen; this is lateness only. */
export function lateness(daysOverdue: number): string | null {
  if (daysOverdue > 0) return `${daysOverdue} day${daysOverdue === 1 ? '' : 's'} late`;
  return null;
}

/** Customers only: their credit limit and what is left, or nothing when they have no limit. */
export function creditState(f: Pick<PartyFinance, 'partyType' | 'creditLimit' | 'creditAvailable'>): { limit: string; available: string; over: boolean } | null {
  if (f.partyType !== 'CUSTOMER' || f.creditLimit === null) return null;
  const available = f.creditAvailable ?? f.creditLimit;
  return { limit: f.creditLimit, available, over: Number(available) < 0 };
}

/** The statement PDF for a period: the customer route, or the supplier one (A13). */
export function statementPdfUrl(partyType: PartyType, partyId: string, range: DateRange): string | null {
  if (!ID.test(partyId)) return null;
  const base = partyType === 'CUSTOMER' ? `/accounting/statements/${partyId}/pdf` : `/accounting/statements/suppliers/${partyId}/pdf`;
  return `${base}?from=${range.from}&to=${range.to}`;
}

export function statementUrl(partyType: PartyType, partyId: string, range: DateRange, shopId?: string): string {
  const shop = shopId && ID.test(shopId) ? `&shop_id=${shopId}` : '';
  return `/statements/${partyType === 'CUSTOMER' ? 'customers' : 'suppliers'}/${partyId}?date_from=${range.from}&date_to=${range.to}${shop}`;
}

/**
 * Which shop a statement is for. That of a supplier is worked out for one shop, '' while none is chosen. Its PDF is always made for
 * the home shop of the person, so it is offered only for that one.
 */
export function statementShop(partyType: PartyType, shopId: string, homeShopId: string): { asks: boolean; shopId: string | undefined; isReady: boolean; hasPdf: boolean } {
  if (partyType === 'CUSTOMER') return { asks: false, shopId: undefined, isReady: true, hasPdf: true };
  return { asks: true, shopId: shopId || undefined, isReady: shopId !== '', hasPdf: shopId !== '' && shopId === homeShopId };
}

/** The PDF's file name on the phone: plain and safe. */
export function statementFileName(partyName: string, range: DateRange): string {
  const name = partyName.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'party';
  return `Statement-${name}-${range.to}.pdf`;
}

/**
 * How the closing balance reads. A customer's positive balance is owed to you; a supplier's
 * positive balance is what you owe them.
 */
export function balanceText(partyType: PartyType, balance: number): string {
  if (Math.abs(balance) < 0.005) return 'Settled';
  if (partyType === 'CUSTOMER') return balance > 0 ? 'They owe you' : 'You owe them (credit)';
  return balance > 0 ? 'You owe them' : 'They owe you (credit)';
}
