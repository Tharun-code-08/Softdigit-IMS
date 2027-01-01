/**
 * A journal entry and a payment entry as the phone shows them, read only: the header and every line,
 * with the accounts by code and name. Amounts stay the server's decimal texts. Pure rules, tested in
 * entry-view.test.ts.
 */

export type EntryKind = 'JOURNAL_ENTRY' | 'PAYMENT_ENTRY';

export type PartyKind = 'CUSTOMER' | 'SUPPLIER';

export type Fact = { label: string; value: string };

export type EntryLine = {
  key: string;
  /** "1200 Trade receivables", or the document the money is for. */
  title: string;
  party: { type: PartyKind; id: string } | null;
  note: string | null;
  debit: string | null;
  credit: string | null;
  amount: string | null;
};

export type EntryView = {
  kind: EntryKind;
  number: string;
  status: string;
  date: string;
  facts: Fact[];
  /** Money facts, shown as amounts. */
  amounts: Fact[];
  lines: EntryLine[];
  linesTitle: string;
  /** Some of what an approval would set the money against could not be read: it is not approved from here. */
  unresolved: boolean;
};

export type AccountNames = Record<string, string>;

const record = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : typeof value === 'number' ? String(value) : '');
const rows = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value.map(record) : []);
/** An amount worth showing: zero on the other side of a line is left out. */
const amountOf = (value: unknown): string | null => {
  const given = text(value);
  return given && Number(given) !== 0 ? given : null;
};

/** GET /accounting/accounts as names by id. */
export function accountNames(raw: unknown): AccountNames {
  const names: AccountNames = {};
  for (const account of rows(raw)) {
    const id = text(account.id);
    if (id) names[id] = [text(account.code), text(account.name)].filter(Boolean).join(' ');
  }
  return names;
}

const STATUS: Record<string, string> = {
  DRAFT: 'Draft',
  PENDING_APPROVAL: 'Waiting for approval',
  POSTED: 'Posted',
  SUBMITTED: 'Posted',
  REJECTED: 'Rejected',
  CANCELLED: 'Cancelled',
};

const sentence = (code: string): string => {
  const words = code.toLowerCase().split('_').filter(Boolean).join(' ');
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : '';
};

export const entryStatus = (status: string): string => STATUS[status] ?? sentence(status);

const facts = (pairs: Array<[string, string]>): Fact[] => pairs.filter(([, value]) => value).map(([label, value]) => ({ label, value }));

const partyOf = (type: unknown, id: unknown): EntryLine['party'] => {
  const kind = text(type);
  return (kind === 'CUSTOMER' || kind === 'SUPPLIER') && text(id) ? { type: kind, id: text(id) } : null;
};

/** The person's role is refused. A 403 about the plan, or a part switched off, is not about the role. */
export const isRoleRefusal = (status: number | undefined, code: string | undefined): boolean =>
  status === 403 && code !== 'MODULE_DISABLED' && !code?.startsWith('PLAN_');

export function toJournalEntry(raw: unknown, names: AccountNames): EntryView | null {
  const entry = record(raw);
  if (!text(entry.id)) return null;
  return {
    kind: 'JOURNAL_ENTRY',
    number: text(entry.entryNumber) || 'Journal entry',
    status: entryStatus(text(entry.status)),
    date: text(entry.postingDate),
    facts: facts([
      ['Kind', sentence(text(entry.entryType))],
      ['Reference', text(entry.reference)],
      ['Remarks', text(entry.remarks)],
      ['Rejected because', text(entry.rejectionReason)],
    ]),
    amounts: facts([
      ['Total debit', text(entry.totalDebit)],
      ['Total credit', text(entry.totalCredit)],
    ]),
    linesTitle: 'Lines',
    unresolved: false,
    lines: rows(entry.items).map((item, index) => ({
      key: text(item.id) || String(index),
      title: names[text(item.accountId)] || 'Account name not shown',
      party: partyOf(item.partyType, item.partyId),
      note: text(item.remarks) || null,
      debit: amountOf(item.debit),
      credit: amountOf(item.credit),
      amount: null,
    })),
  };
}

/** Amounts as paise, so that adding and taking away stays exact. */
const paise = (value: unknown): number => Math.round(Number(text(value) || 0) * 100);

export function toPaymentEntry(raw: unknown): EntryView | null {
  const entry = record(raw);
  if (!text(entry.id)) return null;
  const received = text(entry.paymentType) === 'RECEIVE';
  const partyName = text(entry.partyName);
  const made = rows(entry.allocations).filter((a) => a.reversed !== true && !text(a.reversesAllocationId));
  // Until it is approved nothing is set against anything: what was asked for is what an approval would do.
  const waiting = text(entry.status) === 'PENDING_APPROVAL' && made.length === 0;
  const asked = waiting ? rows(entry.requestedAllocations) : [];
  const free = waiting ? (paise(entry.amount) - asked.reduce((sum, a) => sum + paise(a.amount), 0)) / 100 : entry.unallocated;
  return {
    kind: 'PAYMENT_ENTRY',
    number: text(entry.entryNumber) || 'Payment entry',
    status: entryStatus(text(entry.status)),
    date: text(entry.postingDate),
    facts: facts([
      [received ? 'Received from' : 'Paid to', partyName],
      ['Method', sentence(text(entry.method))],
      [received ? 'Into' : 'From', text(entry.accountName)],
      ['Reference', text(entry.reference)],
      ['Remarks', text(entry.remarks)],
      // Not deducted yet: the amount of it is worked out when the entry is approved.
      ['TDS to be deducted under', waiting ? text(entry.tdsSectionCode) : ''],
      ['Rejected because', text(entry.rejectionReason)],
    ]),
    amounts: facts([
      ['Amount', text(entry.amount)],
      ['TDS deducted', amountOf(entry.tdsAmount) ?? ''],
      [received ? 'Received in the account' : 'Paid from the account', amountOf(entry.tdsAmount) ? text(entry.paidOut) : ''],
      ['Not set against a bill', amountOf(free) ?? ''],
    ]),
    linesTitle: waiting ? 'To be set against' : 'Set against',
    unresolved: asked.some((a) => !text(a.documentNumber) || !text(a.amount)),
    lines: (waiting ? asked : made).map((allocation, index) => ({
        key: text(allocation.id) || String(index),
        title: [text(allocation.documentType) === 'SUPPLIER_BILL' ? 'Bill' : 'Invoice', text(allocation.documentNumber)].filter(Boolean).join(' '),
        party: null,
        note: null,
        debit: null,
        credit: null,
        amount: text(allocation.amount) || null,
      })),
  };
}
