import { Prisma } from '@prisma/client';

const ZERO = new Prisma.Decimal(0);
const money = (value: Prisma.Decimal.Value) => new Prisma.Decimal(value).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);

/** The seeded accounts an advance may be owed on; every other account the books post to by themselves is not a loan. */
export const LOAN_TEMPLATE_KEYS = ['secured_loans', 'unsecured_loans', 'bank_overdraft'];

/**
 * Whether an advance can be owed on the account: an active liability that is posted to, not payable or tax, and not one
 * of the accounts the books post to by themselves (received-not-billed, customer advances, deferred revenue…) other
 * than the loan accounts.
 */
export function isLoanAccount(a: { rootType: string; accountType: string | null; templateKey: string | null; isGroup: boolean; isActive: boolean } | null | undefined): boolean {
  if (!a || a.isGroup || !a.isActive || a.rootType !== 'LIABILITY') return false;
  if (a.accountType === 'PAYABLE' || a.accountType === 'TAX' || a.accountType === 'STOCK_RECEIVED_NOT_BILLED') return false;
  return !a.templateKey || LOAN_TEMPLATE_KEYS.includes(a.templateKey);
}

export type DiscountingTerms = {
  /** What the pledged invoices have outstanding. */
  invoiceTotal: Prisma.Decimal.Value;
  /** The advance: what is owed to the financier. */
  loanAmount: Prisma.Decimal.Value;
  /** Kept back from the advance (discount, interest, fees). */
  charges: Prisma.Decimal.Value;
  discountDate: Date;
  dueDate: Date;
};

/** What a financier's terms come to: the advance, the charges kept back, and what reaches the bank. */
export function discountingFigures(terms: Pick<DiscountingTerms, 'invoiceTotal' | 'loanAmount' | 'charges'>) {
  const invoiceTotal = money(terms.invoiceTotal);
  const loanAmount = money(terms.loanAmount);
  const charges = money(terms.charges);
  return {
    invoiceTotal,
    loanAmount,
    charges,
    net: loanAmount.sub(charges),
    /** The advance as a share of what the invoices have outstanding. */
    advancePercent: invoiceTotal.gt(0) ? loanAmount.mul(100).div(invoiceTotal).toFixed(2) : '0.00',
  };
}

/** Why the terms cannot stand, or null. */
export function termsProblem(terms: DiscountingTerms): string | null {
  const { invoiceTotal, loanAmount, charges } = discountingFigures(terms);
  if (invoiceTotal.lte(0)) return 'The invoices have nothing outstanding';
  if (loanAmount.lte(0)) return 'Give the amount advanced';
  if (loanAmount.gt(invoiceTotal)) return `The advance (${loanAmount.toFixed(2)}) is more than the invoices have outstanding (${invoiceTotal.toFixed(2)})`;
  if (charges.lt(0)) return 'The charges cannot be negative';
  if (charges.gte(loanAmount)) return 'The charges take the whole advance';
  if (terms.dueDate.getTime() < terms.discountDate.getTime()) return 'The repayment date is before the advance';
  return null;
}

/** A voucher line: debit positive, credit negative. */
export type DiscountingLine = { account: 'BANK' | 'LOAN' | 'CHARGES' | 'INTEREST'; amount: Prisma.Decimal };

/** The advance received: the net into the bank, the charges to expense, the whole advance owed on the loan. */
export function disbursementLines(terms: Pick<DiscountingTerms, 'invoiceTotal' | 'loanAmount' | 'charges'>): DiscountingLine[] {
  const { loanAmount, charges, net } = discountingFigures(terms);
  const lines: DiscountingLine[] = [{ account: 'BANK', amount: net }];
  if (charges.gt(0)) lines.push({ account: 'CHARGES', amount: charges });
  lines.push({ account: 'LOAN', amount: loanAmount.neg() });
  return lines;
}

/** The advance repaid: the loan cleared, any further interest to expense, the whole of it out of the bank. */
export function settlementLines(input: { loanAmount: Prisma.Decimal.Value; interest?: Prisma.Decimal.Value | null }): DiscountingLine[] {
  const loanAmount = money(input.loanAmount);
  const interest = money(input.interest ?? 0);
  const lines: DiscountingLine[] = [{ account: 'LOAN', amount: loanAmount }];
  if (interest.gt(0)) lines.push({ account: 'INTEREST', amount: interest });
  lines.push({ account: 'BANK', amount: loanAmount.add(interest).neg() });
  return lines;
}

export const linesBalance = (lines: DiscountingLine[]) => lines.reduce((sum, l) => sum.add(l.amount), ZERO);

export type PledgedInvoice = {
  /** What it had outstanding when pledged. */
  pledged: Prisma.Decimal.Value;
  /** What it has outstanding now. */
  outstanding: Prisma.Decimal.Value;
  dueDate: Date | null;
};

/**
 * Where the pledged invoices stand against the advance: what the customers have paid on them since they were pledged,
 * what they still owe, and how much of that is past its due date. With recourse, what the customers do not pay the
 * company still owes the financier.
 */
export function coverage(invoices: PledgedInvoice[], loanAmount: Prisma.Decimal.Value, today: Date) {
  let collected = ZERO;
  let open = ZERO;
  let overdue = ZERO;
  let paidUp = 0;
  for (const invoice of invoices) {
    const outstanding = money(invoice.outstanding);
    const paid = money(invoice.pledged).sub(outstanding);
    if (paid.gt(0)) collected = collected.add(paid);
    if (outstanding.lte(0)) {
      paidUp += 1;
      continue;
    }
    open = open.add(outstanding);
    if (invoice.dueDate && invoice.dueDate.getTime() < today.getTime()) overdue = overdue.add(outstanding);
  }
  const loan = money(loanAmount);
  return {
    collected,
    open,
    overdue,
    /** Invoices with nothing left to pay. */
    paidUp,
    /** The customers have paid at least the advance since the invoices were pledged. */
    covered: collected.gte(loan),
  };
}
