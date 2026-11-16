import { coverage, discountingFigures, disbursementLines, isLoanAccount, linesBalance, settlementLines, termsProblem } from './invoice-discounting';

const d = (value: string) => new Date(`${value}T00:00:00.000Z`);
const flat = (lines: { account: string; amount: { toFixed: (n: number) => string } }[]) => lines.map((l) => [l.account, l.amount.toFixed(2)]);
const terms = { invoiceTotal: 250000, loanAmount: 200000, charges: 3500, discountDate: d('2026-11-16'), dueDate: d('2027-02-14') };

describe('invoice discounting', () => {
  it('works out what reaches the bank and the advance as a share of the invoices', () => {
    const figures = discountingFigures(terms);
    expect([figures.loanAmount.toFixed(2), figures.charges.toFixed(2), figures.net.toFixed(2), figures.advancePercent]).toEqual(['200000.00', '3500.00', '196500.00', '80.00']);
    expect(discountingFigures({ invoiceTotal: 0, loanAmount: 0, charges: 0 }).advancePercent).toBe('0.00');
    expect(discountingFigures({ invoiceTotal: '1000.005', loanAmount: '999.995', charges: 0 }).loanAmount.toFixed(2)).toBe('1000.00');
  });

  it('refuses terms that cannot stand', () => {
    expect(termsProblem(terms)).toBeNull();
    expect(termsProblem({ ...terms, loanAmount: 250000 })).toBeNull();
    expect(termsProblem({ ...terms, invoiceTotal: 0 })).toBe('The invoices have nothing outstanding');
    expect(termsProblem({ ...terms, loanAmount: 0 })).toBe('Give the amount advanced');
    expect(termsProblem({ ...terms, loanAmount: 250000.01 })).toBe('The advance (250000.01) is more than the invoices have outstanding (250000.00)');
    expect(termsProblem({ ...terms, charges: -1 })).toBe('The charges cannot be negative');
    expect(termsProblem({ ...terms, charges: 200000 })).toBe('The charges take the whole advance');
    expect(termsProblem({ ...terms, dueDate: d('2026-11-15') })).toBe('The repayment date is before the advance');
    expect(termsProblem({ ...terms, dueDate: d('2026-11-16') })).toBeNull();
  });

  it('posts the advance: the net into the bank, the charges to expense, the whole advance owed', () => {
    const lines = disbursementLines(terms);
    expect(flat(lines)).toEqual([
      ['BANK', '196500.00'],
      ['CHARGES', '3500.00'],
      ['LOAN', '-200000.00'],
    ]);
    expect(linesBalance(lines).toFixed(2)).toBe('0.00');
    // Without charges there is no charges line.
    expect(flat(disbursementLines({ ...terms, charges: 0 }))).toEqual([
      ['BANK', '200000.00'],
      ['LOAN', '-200000.00'],
    ]);
  });

  it('posts the repayment: the loan cleared and any further interest, out of the bank', () => {
    expect(flat(settlementLines({ loanAmount: 200000 }))).toEqual([
      ['LOAN', '200000.00'],
      ['BANK', '-200000.00'],
    ]);
    const withInterest = settlementLines({ loanAmount: 200000, interest: '1234.565' });
    expect(flat(withInterest)).toEqual([
      ['LOAN', '200000.00'],
      ['INTEREST', '1234.57'],
      ['BANK', '-201234.57'],
    ]);
    expect(linesBalance(withInterest).toFixed(2)).toBe('0.00');
  });

  it('tells what the customers have paid on the pledged invoices, what they still owe, and what is overdue', () => {
    const today = d('2026-12-20');
    const invoices = [
      { pledged: 100000, outstanding: 0, dueDate: d('2026-12-10') },
      { pledged: 90000, outstanding: 40000, dueDate: d('2026-12-15') },
      { pledged: 60000, outstanding: 60000, dueDate: d('2027-01-10') },
      { pledged: 5000, outstanding: 5000, dueDate: null },
    ];
    const now = coverage(invoices, 200000, today);
    expect([now.collected.toFixed(2), now.open.toFixed(2), now.overdue.toFixed(2), now.paidUp, now.covered]).toEqual(['150000.00', '105000.00', '40000.00', 1, false]);
    // Once the customers have paid at least the advance, it can be repaid out of what came in.
    expect(coverage(invoices, 150000, today).covered).toBe(true);
    // A credit note that took an invoice below what was pledged counts as settled too.
    expect(coverage([{ pledged: 1000, outstanding: 0, dueDate: null }], 500, today)).toMatchObject({ paidUp: 1, covered: true });
  });

  it('owes an advance only on a loan account', () => {
    const acc = (over: Partial<Parameters<typeof isLoanAccount>[0] & object>) => ({ rootType: 'LIABILITY', accountType: null, templateKey: null, isGroup: false, isActive: true, ...over });
    expect(isLoanAccount(acc({ templateKey: 'secured_loans' }))).toBe(true);
    expect(isLoanAccount(acc({ templateKey: 'bank_overdraft', accountType: 'BANK' }))).toBe(true);
    // An account of the company's own under the liabilities.
    expect(isLoanAccount(acc({}))).toBe(true);
    // Accounts the books post to by themselves are not loans.
    expect(isLoanAccount(acc({ templateKey: 'customer_advances' }))).toBe(false);
    expect(isLoanAccount(acc({ templateKey: 'deferred_revenue' }))).toBe(false);
    expect(isLoanAccount(acc({ templateKey: 'stock_received_not_billed', accountType: 'STOCK_RECEIVED_NOT_BILLED' }))).toBe(false);
    expect(isLoanAccount(acc({ accountType: 'PAYABLE' }))).toBe(false);
    expect(isLoanAccount(acc({ rootType: 'ASSET' }))).toBe(false);
    expect(isLoanAccount(acc({ isGroup: true }))).toBe(false);
    expect(isLoanAccount(null)).toBe(false);
  });
});
