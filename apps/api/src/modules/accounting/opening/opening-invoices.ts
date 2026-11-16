import { Prisma } from '@prisma/client';

/**
 * Opening invoices and bills (accounting roadmap 8.2d): what customers owed and
 * what was owed to suppliers when the books started, taken on from a previous
 * system one document at a time, so they age, take payments and are chased like
 * any other. This file checks the rows of an upload; nothing here touches the
 * database.
 */

export const OPENING_KINDS = ['INVOICE', 'BILL'] as const;
export type OpeningKind = (typeof OPENING_KINDS)[number];

/** Rows in one upload. */
export const MAX_OPENING_ROWS = 2000;

/** A row as uploaded: every field as text (a spreadsheet's numbers may come as numbers). */
export type OpeningRowInput = {
  /** Shop number or name; may be left out when the company has one shop. */
  shop?: string | null;
  /** Customer code (invoices) or supplier code (bills). */
  party: string;
  /** The document's number in the previous system. */
  number: string;
  date: string;
  dueDate?: string | null;
  /** What is still owed on it, in the base currency. */
  amount: string | number;
  remarks?: string | null;
};

export type OpeningShop = { id: string; shopNumber: string; shopName: string };
export type OpeningParty = { id: string; name: string };

export type CheckContext = {
  kind: OpeningKind;
  /** The books' start date, YYYY-MM-DD: opening documents are dated before it. */
  booksStart: string;
  shops: OpeningShop[];
  /** Customers by `${shopId}:${CODE}` (codes upper-cased), or suppliers by CODE. */
  parties: Map<string, OpeningParty>;
  /** Numbers already used: invoices by `${shopId}:${number}`, bills by their supplier-invoice key. */
  taken: Map<string, string>;
  /** The supplier-invoice key of a bill (supplierId, number), as supplier bills record it. */
  billKey: (supplierId: string, number: string) => string | null;
};

export type CheckedRow = {
  /** 1-based, as in the upload. */
  row: number;
  shopId: string | null;
  shopName: string | null;
  partyId: string | null;
  partyName: string | null;
  partyCode: string;
  number: string;
  date: string | null;
  dueDate: string | null;
  amount: string | null;
  remarks: string | null;
  /** The key that keeps the number unique (null when the row could not be placed). */
  key: string | null;
  errors: string[];
};

const MAX_AMOUNT = new Prisma.Decimal('999999999999.99');

/** "1,25,000.50", "125000.5", 125000.5 → 125000.50; null when it is not an amount. */
export function parseAmount(value: string | number | null | undefined): Prisma.Decimal | null {
  if (value === null || value === undefined) return null;
  const text = String(value).trim().replace(/[,\s₹]/g, '');
  if (!/^-?\d+(\.\d+)?$/.test(text)) return null;
  return new Prisma.Decimal(text);
}

const isRealDate = (y: number, m: number, d: number) => {
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
};

/** 2026-03-31, 31-03-2026, 31/03/2026 or 31.03.2026 (day first, as in India) → 2026-03-31; null otherwise. */
export function parseDate(value: string | null | undefined): string | null {
  const text = (value ?? '').trim();
  let y: number, m: number, d: number;
  let match = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text);
  if (match) [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  else {
    match = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(text);
    if (!match) return null;
    [d, m, y] = [Number(match[1]), Number(match[2]), Number(match[3])];
  }
  if (!isRealDate(y, m, d)) return null;
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

const upper = (s: string | null | undefined) => (s ?? '').trim().toUpperCase();

/** The shop a row names (number or name, any case), or the only shop when it names none. */
export function findShop(shops: OpeningShop[], named: string | null | undefined): OpeningShop | string {
  const wanted = upper(named);
  if (!wanted) return shops.length === 1 ? shops[0] : `Name the shop (number or name): the company has ${shops.length} shops`;
  const found = shops.filter((s) => upper(s.shopNumber) === wanted || upper(s.shopName) === wanted);
  if (found.length === 1) return found[0];
  return found.length ? `"${named!.trim()}" names more than one shop: use its number` : `No shop "${named!.trim()}" in this company`;
}

/** Each row with what it resolves to and every problem found; numbers repeated within the upload are refused too. */
export function checkRows(rows: OpeningRowInput[], ctx: CheckContext): CheckedRow[] {
  const partyWord = ctx.kind === 'INVOICE' ? 'customer' : 'supplier';
  const seen = new Map<string, number>();
  return rows.map((input, index) => {
    const errors: string[] = [];
    const shop = findShop(ctx.shops, input.shop);
    if (typeof shop === 'string') errors.push(shop);
    const shopRow = typeof shop === 'string' ? null : shop;

    const partyCode = (input.party ?? '').toString().trim();
    let party: OpeningParty | null = null;
    if (!partyCode) errors.push(`Give the ${partyWord} code`);
    else if (ctx.kind === 'BILL' || shopRow) {
      party = ctx.parties.get(ctx.kind === 'INVOICE' ? `${shopRow!.id}:${upper(partyCode)}` : upper(partyCode)) ?? null;
      if (!party) errors.push(ctx.kind === 'INVOICE' ? `No customer ${partyCode} at ${shopRow!.shopName}` : `No supplier ${partyCode}`);
    }

    const number = (input.number ?? '').toString().trim();
    if (!number) errors.push('Give the document number');
    else if (number.length > 50) errors.push('The number is longer than 50 characters');

    const date = parseDate(input.date);
    if (!date) errors.push(`The date "${(input.date ?? '').toString().trim()}" is not a date (use YYYY-MM-DD or DD-MM-YYYY)`);
    else if (date >= ctx.booksStart) errors.push(`The date must be before the books start (${ctx.booksStart}); later documents are entered as usual`);

    const dueText = (input.dueDate ?? '').toString().trim();
    const dueDate = dueText ? parseDate(dueText) : null;
    if (dueText && !dueDate) errors.push(`The due date "${dueText}" is not a date`);
    else if (dueDate && date && dueDate < date) errors.push('The due date is before the document date');

    const amount = parseAmount(input.amount);
    if (!amount) errors.push('Give the amount still owed, as a number');
    else if (amount.lte(0)) errors.push('The amount still owed must be more than zero');
    else if (amount.decimalPlaces() > 2) errors.push('The amount has more than 2 decimal places');
    else if (amount.gt(MAX_AMOUNT)) errors.push('The amount is too large');

    const remarks = (input.remarks ?? '').toString().trim() || null;
    if (remarks && remarks.length > 500) errors.push('The remarks are longer than 500 characters');

    let key: string | null = null;
    if (number && number.length <= 50) {
      if (ctx.kind === 'INVOICE' && shopRow) key = `${shopRow.id}:${number}`;
      if (ctx.kind === 'BILL' && party) key = ctx.billKey(party.id, number);
    }
    if (key) {
      const already = ctx.taken.get(key);
      if (already) errors.push(ctx.kind === 'INVOICE' ? `Invoice number ${number} is already used at ${shopRow!.shopName}` : `${party!.name}'s invoice ${number} is already recorded as bill ${already}`);
      const earlier = seen.get(key);
      if (earlier) errors.push(`The same number as row ${earlier}`);
      else seen.set(key, index + 1);
    }

    return {
      row: index + 1,
      shopId: shopRow?.id ?? null,
      shopName: shopRow?.shopName ?? null,
      partyId: party?.id ?? null,
      partyName: party?.name ?? null,
      partyCode,
      number,
      date,
      dueDate,
      amount: amount && errors.length === 0 ? amount.toFixed(2) : amount ? amount.toString() : null,
      remarks,
      key,
      errors,
    };
  });
}

/** What an upload comes to: rows with and without problems, and the total of the good ones. */
export function summarize(rows: CheckedRow[]) {
  const good = rows.filter((r) => r.errors.length === 0);
  const total = good.reduce((sum, r) => sum.add(r.amount!), new Prisma.Decimal(0));
  return { rows: rows.length, ready: good.length, withProblems: rows.length - good.length, total: total.toFixed(2) };
}
