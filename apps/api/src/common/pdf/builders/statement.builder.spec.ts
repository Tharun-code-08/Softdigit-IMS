import { buildStatementPdfViewModel, buildSupplierStatementPdfViewModel, type StatementForPdf } from './statement.builder';

jest.mock('./shop-company', () => ({
  ...jest.requireActual('./shop-company'),
  loadShopCompanyContext: jest.fn().mockResolvedValue({ companyName: 'Acme Traders', companyLines: ['Chennai'], shopName: 'Main shop' }),
}));

const statement = (closing: number): StatementForPdf => ({
  party: { customerName: 'Sharma Supplies', customerCode: 'SUP-001' },
  period: { from: new Date('2026-11-01T00:00:00Z'), to: new Date('2026-11-29T00:00:00Z') },
  openingBalance: 0,
  closingBalance: closing,
  entries: [
    { date: new Date('2026-11-05T00:00:00Z'), type: 'BILL', reference: 'B-1', description: '', debit: 5000, credit: 0, balance: 5000 },
    { date: new Date('2026-11-10T00:00:00Z'), type: 'TDS', reference: 'B-1', description: '', debit: 0, credit: 50, balance: 4950 },
    { date: new Date('2026-11-20T00:00:00Z'), type: 'PAYMENT', reference: 'PAY-1', description: 'Payment made', debit: 0, credit: 2000, balance: 2950 },
  ],
});

describe('Statement PDF wording (mobile A13)', () => {
  it('reads a supplier statement as what is owed to the supplier', async () => {
    const vm = await buildSupplierStatementPdfViewModel({} as never, 'shop-1', statement(2950), { city: 'Pune', email: 'accounts@sharma.test' });
    expect(vm.partyLabel).toBe('Supplier');
    expect(vm.partyName).toBe('Sharma Supplies');
    expect(vm.totals.map((t) => t.label)).toEqual(['Opening balance', 'Billed', 'Paid, returned and TDS', 'Balance due to you']);
    expect(vm.lines.map((l) => l.description)).toEqual(['Opening balance', 'Bill', 'TDS deducted', 'Payment · Payment made']);
  });

  it('says "In our favour" when the supplier owes us', async () => {
    const vm = await buildSupplierStatementPdfViewModel({} as never, 'shop-1', statement(-100), {});
    expect(vm.totals.at(-1)).toMatchObject({ label: 'In our favour', bold: true });
  });

  it('does not count money handed back as invoiced', async () => {
    const back = statement(3450);
    back.entries.push({ date: new Date('2026-11-25T00:00:00Z'), type: 'REFUND', reference: 'CRT-1', description: 'Money handed back · CASH', debit: 500, credit: 0, balance: 3450 });
    const vm = await buildStatementPdfViewModel({} as never, 'shop-1', back, {});
    expect(vm.totals.map((t) => t.label)).toEqual(['Opening balance', 'Invoiced', 'Paid and credited', 'Money handed back', 'Balance due']);
    expect(vm.totals[1]!.value).toContain('5,000');
    expect(vm.totals[3]!.value).toContain('500');
    expect(vm.lines.at(-1)!.description).toBe('Refund · Money handed back · CASH');
  });

  it('keeps the customer wording unchanged', async () => {
    const vm = await buildStatementPdfViewModel({} as never, 'shop-1', statement(2950), {});
    expect(vm.partyLabel).toBe('Customer');
    expect(vm.totals.map((t) => t.label)).toEqual(['Opening balance', 'Invoiced', 'Paid and credited', 'Balance due']);
  });
});
