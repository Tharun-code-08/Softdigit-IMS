import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';

const ZERO = new Prisma.Decimal(0);

/** The columns a bank statement can have; each maps to a column (0-based) of the file. */
export const STATEMENT_FIELDS = ['date', 'valueDate', 'description', 'reference', 'deposit', 'withdrawal', 'amount', 'drCr', 'balance'] as const;
export type StatementField = (typeof STATEMENT_FIELDS)[number];
export type StatementMapping = Partial<Record<StatementField, number>>;
/** How numeric dates are written: day first (Indian banks), month first, or year first. */
export type DateOrder = 'DMY' | 'MDY' | 'YMD';

export type StatementRow = {
  /** The row in the sheet (1-based), for messages. */
  line: number;
  date: Date;
  valueDate: Date | null;
  description: string;
  reference: string | null;
  deposit: Prisma.Decimal;
  withdrawal: Prisma.Decimal;
  balance: Prisma.Decimal | null;
};

const normalize = (header: string) => header.toLowerCase().replace(/[._()\-:]/g, ' ').replace(/\s+/g, ' ').trim();

/**
 * The likely column for each field from the header row, as Indian banks name them (HDFC "Narration", "Chq./Ref.No.",
 * "Withdrawal Amt.", "Deposit Amt.", "Closing Balance"; ICICI "Transaction Date", "Transaction Remarks"; SBI "Txn Date",
 * "Debit", "Credit"; Axis "Tran Date", "PARTICULARS", "DR", "CR", "BAL").
 */
export function suggestStatementMapping(headers: string[]): StatementMapping {
  const names = headers.map(normalize);
  const taken = new Set<number>();
  const find = (test: (h: string) => boolean) => {
    const i = names.findIndex((h, index) => !taken.has(index) && h && test(h));
    if (i >= 0) taken.add(i);
    return i >= 0 ? i : undefined;
  };
  const mapping: StatementMapping = {};
  const valueDate = find((h) => /^value (date|dt)$/.test(h));
  const date = find((h) => /^((txn|tran|trans|transaction|posting|post|book|booking) )?(date|dt)$/.test(h) || h === 'date');
  if (date !== undefined) mapping.date = date;
  else if (valueDate !== undefined) mapping.date = valueDate;
  if (valueDate !== undefined && mapping.date !== valueDate) mapping.valueDate = valueDate;
  const balance = find((h) => /\bbal(ance)?\b/.test(h) || h.startsWith('closing'));
  const drCr = find((h) => /^(dr ?\/ ?cr|cr ?\/ ?dr|dr cr|cr dr|debit ?\/ ?credit|type|txn type|transaction type)$/.test(h));
  const withdrawal = find((h) => /withdrawal|debit|^dr( amount| amt)?( inr)?$|payments?|paid out/.test(h));
  const deposit = find((h) => /deposit|credit|^cr( amount| amt)?( inr)?$|receipts?|paid in/.test(h));
  const amount = withdrawal === undefined && deposit === undefined ? find((h) => /^(txn |transaction )?(amount|amt)( inr)?$/.test(h)) : undefined;
  const reference = find((h) => /(chq|cheque|check|ref|reference|utr|instrument)/.test(h) && !/date|dt$/.test(h));
  const description = find((h) => /narration|description|particulars|remarks|details|transaction remarks/.test(h));
  if (description !== undefined) mapping.description = description;
  if (reference !== undefined) mapping.reference = reference;
  if (withdrawal !== undefined) mapping.withdrawal = withdrawal;
  if (deposit !== undefined) mapping.deposit = deposit;
  if (amount !== undefined) mapping.amount = amount;
  if (drCr !== undefined && amount !== undefined) mapping.drCr = drCr;
  if (balance !== undefined) mapping.balance = balance;
  return mapping;
}

const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };

function makeDate(y: number, m: number, d: number): Date | null {
  if (y < 100) y += 2000;
  if (m < 1 || m > 12 || d < 1 || d > 31 || y < 1990 || y > 2100) return null;
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCMonth() === m - 1 && date.getUTCDate() === d ? date : null;
}

/**
 * A statement date: 2026-11-05 (as spreadsheets give dates), 05/11/2026, 05-11-26, 05.11.2026 (in the given order),
 * 05-Nov-2026, 05 Nov 26, Nov 05, 2026, an Excel serial day number; a time after it is ignored.
 */
export function parseStatementDate(raw: string, order: DateOrder = 'DMY'): Date | null {
  const text = raw.trim().replace(/\s+\d{1,2}:\d{2}(:\d{2})?(\s*[ap]m)?$/i, '');
  if (!text) return null;
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(text);
  if (m) return makeDate(Number(m[1]), Number(m[2]), Number(m[3]));
  m = /^(\d{1,2})[-/. ](\d{1,2})[-/. ](\d{2}|\d{4})$/.exec(text);
  if (m) {
    const [a, b, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
    return order === 'MDY' ? makeDate(y, a, b) : makeDate(y, b, a);
  }
  m = /^(\d{1,2})[-/. ]?([A-Za-z]{3,4})[a-z]*[-/., ]+(\d{2}|\d{4})$/.exec(text);
  if (m && MONTHS[m[2].toLowerCase()]) return makeDate(Number(m[3]), MONTHS[m[2].toLowerCase()], Number(m[1]));
  m = /^([A-Za-z]{3,4})[a-z]*[-/. ](\d{1,2}),?[-/. ]+(\d{2}|\d{4})$/.exec(text);
  if (m && MONTHS[m[1].toLowerCase()]) return makeDate(Number(m[3]), MONTHS[m[1].toLowerCase()], Number(m[2]));
  if (/^\d{5}(\.\d+)?$/.test(text)) {
    const serial = Math.floor(Number(text));
    if (serial > 30000 && serial < 80000) return new Date(Date.UTC(1899, 11, 30) + serial * 24 * 60 * 60 * 1000);
  }
  return null;
}

/** Day first unless the dates show otherwise: a first number over 12 is a day; a second over 12 means month first. */
export function detectDateOrder(values: string[]): DateOrder {
  let monthFirst = false;
  for (const value of values) {
    const m = /^(\d{1,2})[-/. ](\d{1,2})[-/. ](\d{2}|\d{4})/.exec(value.trim());
    if (!m) continue;
    if (Number(m[1]) > 12) return 'DMY';
    if (Number(m[2]) > 12) monthFirst = true;
  }
  return monthFirst ? 'MDY' : 'DMY';
}

/**
 * An amount as statements write it: 1,23,456.78, ₹ 1,234.00, (500.00) or 500- for a debit, 1,200.00 Cr / Dr, "-" or
 * blank for none. Returns null for text that is not an amount; the sign says which way a "Cr"/"Dr" or minus points.
 */
export function parseStatementAmount(raw: string | undefined): { value: Prisma.Decimal; side: 'CR' | 'DR' | null } | null {
  let text = (raw ?? '').trim().replace(/₹|inr|rs\.?/gi, '').replace(/\s+/g, ' ').trim();
  if (!text || text === '-' || text === '--') return { value: ZERO, side: null };
  let side: 'CR' | 'DR' | null = null;
  const tag = /^(cr|dr)\.?\s*|\s*(cr|dr)\.?$/i.exec(text);
  if (tag) {
    side = (tag[1] ?? tag[2]).toUpperCase() as 'CR' | 'DR';
    text = text.replace(tag[0], '').trim();
  }
  let negative = false;
  if (/^\(.*\)$/.test(text)) {
    negative = true;
    text = text.slice(1, -1).trim();
  }
  if (text.endsWith('-')) {
    negative = true;
    text = text.slice(0, -1).trim();
  }
  if (text.startsWith('-')) {
    negative = !negative;
    text = text.slice(1).trim();
  } else if (text.startsWith('+')) text = text.slice(1).trim();
  text = text.replace(/,/g, '');
  if (!/^\d+(\.\d+)?$/.test(text)) return null;
  const value = new Prisma.Decimal(text);
  return { value: negative ? value.neg() : value, side };
}

/**
 * The statement's transactions from its rows below the header: dates in the given order, money in (deposit) and out
 * (withdrawal) from their own columns or from one amount column (its sign, a Cr/Dr tag, or a Dr/Cr column). A row
 * with only text continues the previous row's description; rows without a date or money (blank lines, opening balance,
 * page footers) are skipped, as are summary rows after the last transaction (and undated ones before the first). A
 * row among the transactions with money but no date, or a date with money that does not read, is a problem: nothing
 * is imported until the mapping or the file is fixed.
 */
export function readStatementRows(rows: string[][], headerRow: number, mapping: StatementMapping, order: DateOrder): { rows: StatementRow[]; skipped: number; problems: string[] } {
  const out: StatementRow[] = [];
  /** The row index of each transaction taken. */
  const taken: number[] = [];
  const issues: { index: number; undated: boolean; message: string }[] = [];
  let skipped = 0;
  const cell = (row: string[], field: StatementField) => (mapping[field] === undefined ? '' : (row[mapping[field]!] ?? '').trim());
  const problem = (index: number, undated: boolean, message: string) => issues.push({ index, undated, message });
  const signature = (row: string[] | undefined) => (row ?? []).map((c) => normalize(c ?? '')).join('|');
  const header = signature(rows[headerRow - 1]);
  for (let i = headerRow; i < rows.length; i++) {
    const row = rows[i];
    const line = i + 1;
    if (!row || row.every((c) => !c?.trim())) continue;
    // The header again (each page of a multi-page export repeats it).
    if (header && signature(row) === header) {
      skipped += 1;
      continue;
    }
    const dateText = cell(row, 'date');
    const date = parseStatementDate(dateText, order);
    const description = cell(row, 'description');
    const reference = cell(row, 'reference');

    let deposit = ZERO;
    let withdrawal = ZERO;
    let bad = false;
    if (mapping.amount !== undefined) {
      const amount = parseStatementAmount(cell(row, 'amount'));
      if (!amount) bad = true;
      else {
        const drCr = cell(row, 'drCr').toUpperCase();
        const isOut = drCr ? /^(D|DR|DEBIT|W)/.test(drCr) : amount.side ? amount.side === 'DR' : amount.value.isNegative();
        if (isOut) withdrawal = amount.value.abs();
        else deposit = amount.value.abs();
      }
    } else {
      const inAmount = parseStatementAmount(cell(row, 'deposit'));
      const outAmount = parseStatementAmount(cell(row, 'withdrawal'));
      if (!inAmount || !outAmount) bad = true;
      else {
        deposit = inAmount.value.abs();
        withdrawal = outAmount.value.abs();
      }
    }
    const hasMoney = bad || deposit.gt(0) || withdrawal.gt(0);

    const balanceText = cell(row, 'balance');
    if (!date && !hasMoney) {
      // A narration carried onto the next line (text alone), or a line that is not a transaction.
      if (!dateText && description && !reference && !balanceText && out.length) out[out.length - 1].description = `${out[out.length - 1].description} ${description}`.trim().slice(0, 1000);
      else skipped += 1;
      continue;
    }
    if (!date) {
      problem(i, !dateText, dateText ? `Line ${line}: "${dateText}" is not a date the mapping reads.` : `Line ${line}: it has money but no date.`);
      continue;
    }
    if (bad) {
      problem(i, false, `Line ${line}: the amount is not a number.`);
      continue;
    }
    if (deposit.isZero() && withdrawal.isZero()) {
      skipped += 1;
      continue;
    }
    if (deposit.gt(0) && withdrawal.gt(0)) {
      problem(i, false, `Line ${line}: it has both money in and money out.`);
      continue;
    }
    const balance = balanceText ? parseStatementAmount(balanceText) : null;
    if (balanceText && !balance) {
      problem(i, false, `Line ${line}: the balance is not a number.`);
      continue;
    }
    taken.push(i);
    out.push({
      line,
      date,
      valueDate: mapping.valueDate === undefined ? null : parseStatementDate(cell(row, 'valueDate'), order),
      description: description.slice(0, 1000),
      reference: reference ? reference.slice(0, 100) : null,
      deposit,
      withdrawal,
      balance: balance ? (balance.side === 'DR' ? balance.value.abs().neg() : balance.value) : null,
    });
  }
  // Summary rows after the last transaction, and undated rows before the first, are not transactions.
  const first = taken.length ? taken[0] : Infinity;
  const last = taken.length ? taken[taken.length - 1] : -Infinity;
  const problems: string[] = [];
  for (const issue of issues) {
    if (issue.index > last || (issue.index < first && issue.undated)) skipped += 1;
    else problems.push(issue.message);
  }
  return { rows: out, skipped, problems };
}

/**
 * A key per transaction that is the same each time it is imported: its date, money, text and balance, with a count
 * for identical lines (two equal UPI receipts on one day), so a statement overlapping an earlier one adds only what is new.
 */
export function statementKeys(rows: StatementRow[]): string[] {
  const seen = new Map<string, number>();
  return rows.map((r) => {
    const base = createHash('sha256')
      .update([r.date.toISOString().slice(0, 10), r.deposit.toFixed(2), r.withdrawal.toFixed(2), r.description.toLowerCase().replace(/\s+/g, ' '), (r.reference ?? '').toLowerCase(), r.balance?.toFixed(2) ?? ''].join('|'))
      .digest('hex')
      .slice(0, 40);
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return `${base}#${n}`;
  });
}
