import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { activateBooks } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, todayDateString, uniqueCode, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

type Posting = { id: string; side: string; amount: string; reference: string | null; outsideReference: string | null; sourceType: string };
type Line = { id: string; description: string; side: string; amount: string; status: string; matched: string; remaining: string; matches: { method: string; amount: string; posting: Posting }[] };
type Statement = {
  bookBalance: string;
  unclearedDeposits: { total: string; count: number; entries: Posting[] };
  unclearedPayments: { total: string; count: number; entries: Posting[] };
  calculatedBankBalance: string;
  statementBalance: string | null;
  bankOnly: { net: string; count: number };
  ignored: { net: string; count: number };
  difference: string | null;
  unexplained: string | null;
};

const csv = (rows: string[][]) => Buffer.from(rows.map((r) => r.map((c) => (/[",]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(',')).join('\n') + '\n');

/**
 * Bank reconciliation (accounting roadmap slice 5.2a): receipts by NEFT and rent payments on the bank ledger; a
 * statement whose import matches what matches beyond doubt; a deposit of two receipts matched by hand; bank charges
 * recorded as a journal and matched; a line set aside; a line unmatched and matched again from its suggestions; the
 * reconciliation statement explaining the difference to the paisa; postings cleared by hand and taken back.
 */
describe('Bank reconciliation (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  jest.setTimeout(300_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  const ok = <T>(res: Response): T => {
    if (res.status >= 300) throw new Error(`${res.request.method} ${res.request.url} → ${res.status}: ${JSON.stringify(res.body)}`);
    return unwrap<T>(res.body);
  };
  const messageOf = (res: Response) => String(res.body?.error?.message ?? res.body?.message ?? '');

  it('matches statement lines to postings, records bank-only lines, and reconciles to the paisa', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    const [y, m, d] = today.split('-');
    const statementDay = `${d}/${m}/${y}`;
    const { accounts } = await activateBooks(app, ctx);
    const ledger = ok<{ id: string; code: string }[]>(await api.get('/api/v1/accounting/accounts')).find((a) => a.code === '1121')!;
    const bank = ok<{ id: string }>(await api.post('/api/v1/accounting/bank-accounts').send({ glAccountId: ledger.id, bankName: 'HDFC Bank', accountNumber: '50200012345678', ifsc: 'HDFC0001234' }));
    ok(await api.post('/api/v1/accounting/modes-of-payment').send({ name: 'NEFT', type: 'BANK', accountId: ledger.id }));

    // In the books: receipts by NEFT (25,000; two of 500; 2,000 not yet in the bank) and two rent payments.
    const customer = await TenantContext.runWithSystemAccess(() =>
      prisma.customer.create({ data: { shopId: ctx.shopId, customerCode: uniqueCode('C'), customerName: `Acme Traders ${uniqueCode('')}` } }),
    );
    const receive = async (amount: number) => {
      const invoice = ok<{ id: string }>(await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: customer.id, invoiceDate: today, items: [{ description: 'Consulting', quantity: 1, unitPrice: amount, gstRate: 0 }] }));
      return ok<{ id: string; receiptNumber: string }>(await api.post('/api/v1/payments').send({ invoiceId: invoice.id, amount, method: 'NEFT' }));
    };
    await receive(25000);
    await receive(500);
    await receive(500);
    await receive(2000);
    const payRent = async (amount: number, reference: string) => {
      const entry = ok<{ id: string }>(
        await api.post('/api/v1/accounting/journal-entries').send({ entryType: 'BANK', postingDate: today, reference, remarks: 'Shop rent', lines: [{ accountId: accounts.office_rent, debit: amount, shopId: ctx.shopId }, { accountId: ledger.id, credit: amount }] }),
      );
      ok(await api.post(`/api/v1/accounting/journal-entries/${entry.id}/submit`).send({}));
    };
    await payRent(12500.5, 'N306262111');
    await payRent(5000, '000777');

    // The statement: two lines match on import (one posting of each amount); the rest wait.
    const statement = [
      ['Date', 'Narration', 'Chq./Ref.No.', 'Withdrawal Amt.', 'Deposit Amt.', 'Closing Balance'],
      [statementDay, 'UPI-ACME TRADERS PAYMENT', '', '', '25,000.00', '25,000.00'],
      [statementDay, 'NEFT DR-SUPPLIER LTD', 'N306262111', '12,500.50', '', '12,499.50'],
      [statementDay, 'CASH DEPOSIT', '', '', '1,000.00', '13,499.50'],
      [statementDay, 'BANK CHARGES', '', '59.00', '', '13,440.50'],
      [statementDay, 'INT.PD', '', '', '12.00', '13,452.50'],
      [statementDay, 'UNKNOWN CREDIT', '', '', '300.00', '13,752.50'],
    ];
    const imported = ok<{ imported: number; autoMatched: number }>(
      await api
        .post(`/api/v1/accounting/bank-accounts/${bank.id}/statements`)
        .field('headerRow', '1')
        .field('mapping', JSON.stringify({ date: 0, description: 1, reference: 2, withdrawal: 3, deposit: 4, balance: 5 }))
        .field('dateOrder', 'DMY')
        .attach('file', csv(statement), { filename: 'hdfc.csv', contentType: 'text/csv' }),
    );
    expect(imported).toMatchObject({ imported: 6, autoMatched: 2 });
    const recon = `/api/v1/accounting/bank-reconciliation`;
    const lines = async () => new Map(ok<Line[]>(await api.get(`${recon}/accounts/${bank.id}/lines`)).map((l) => [l.description, l]));
    let byText = await lines();
    expect(byText.get('UPI-ACME TRADERS PAYMENT')).toMatchObject({ status: 'RECONCILED', matches: [{ method: 'AUTO', amount: '25000.00', posting: { sourceType: 'PAYMENT_RECEIPT' } }] });
    expect(byText.get('NEFT DR-SUPPLIER LTD')).toMatchObject({ status: 'RECONCILED', matches: [{ method: 'AUTO', posting: { sourceType: 'JOURNAL_ENTRY', outsideReference: 'N306262111' } }] });
    expect(byText.get('CASH DEPOSIT')).toMatchObject({ status: 'UNRECONCILED', remaining: '1000.00', matches: [] });

    // A deposit of two receipts: both suggested, matched one at a time; refused when they would not fit.
    const deposit = byText.get('CASH DEPOSIT')!;
    const suggested = ok<(Posting & { exact: boolean })[]>(await api.get(`${recon}/lines/${deposit.id}/suggestions`));
    expect(suggested.map((s) => s.amount)).toEqual(['500.00', '500.00']);
    const first = ok<Statement>(await api.get(`${recon}/accounts/${bank.id}/statement`));
    const inTransit = first.unclearedDeposits.entries.find((e) => e.amount === '2000.00')!;
    const chequeOut = first.unclearedPayments.entries.find((e) => e.outsideReference === '000777')!;
    const tooBig = await api.post(`${recon}/lines/${deposit.id}/match`).send({ glEntryIds: [inTransit.id] });
    expect(tooBig.status).toBe(400);
    expect(messageOf(tooBig)).toContain('more than the 1000.00 left');
    expect((await api.post(`${recon}/lines/${deposit.id}/match`).send({ glEntryIds: [chequeOut.id] })).status).toBe(400);
    const upiPosting = byText.get('UPI-ACME TRADERS PAYMENT')!.matches[0].posting.id;
    expect((await api.post(`${recon}/lines/${deposit.id}/match`).send({ glEntryIds: [upiPosting] })).status).toBe(409);
    expect(ok<Line>(await api.post(`${recon}/lines/${deposit.id}/match`).send({ glEntryIds: [suggested[0].id] }))).toMatchObject({ status: 'UNRECONCILED', matched: '500.00', remaining: '500.00' });
    expect(ok<Line>(await api.post(`${recon}/lines/${deposit.id}/match`).send({ glEntryIds: [suggested[1].id] }))).toMatchObject({ status: 'RECONCILED', remaining: '0.00' });

    // Bank charges: recorded as a bank journal to Bank Charges, and matched.
    const charges = byText.get('BANK CHARGES')!;
    const recorded = ok<{ journal: { status: string }; matched: boolean; line: Line }>(
      await api.post(`${recon}/lines/${charges.id}/journal`).send({ accountId: accounts.bank_charges, shopId: ctx.shopId }),
    );
    expect(recorded).toMatchObject({ journal: { status: 'POSTED' }, matched: true, line: { status: 'RECONCILED', matches: [{ posting: { sourceType: 'JOURNAL_ENTRY', amount: '59.00' } }] } });
    expect((await api.post(`${recon}/lines/${charges.id}/journal`).send({ accountId: accounts.bank_charges, shopId: ctx.shopId })).status).toBe(400);

    // Interest set aside (nothing in the books for it yet); a matched line cannot be.
    const interest = byText.get('INT.PD')!;
    expect(ok<Line>(await api.post(`${recon}/lines/${interest.id}/ignore`).send({ ignored: true })).status).toBe('IGNORED');
    expect((await api.post(`${recon}/lines/${charges.id}/ignore`).send({ ignored: true })).status).toBe(400);

    // Unmatched and matched again: its suggestion names the payment by reference.
    const neft = byText.get('NEFT DR-SUPPLIER LTD')!;
    expect(ok<Line>(await api.post(`${recon}/lines/${neft.id}/unmatch`))).toMatchObject({ status: 'UNRECONCILED', matches: [] });
    const neftSuggestions = ok<(Posting & { exact: boolean; referenceHit: boolean })[]>(await api.get(`${recon}/lines/${neft.id}/suggestions`));
    expect(neftSuggestions[0]).toMatchObject({ outsideReference: 'N306262111', exact: true, referenceHit: true });
    expect(ok<Line>(await api.post(`${recon}/lines/${neft.id}/match`).send({ glEntryIds: [neftSuggestions[0].id] })).status).toBe('RECONCILED');

    // The statement: books 10,440.50, less 2,000 not yet deposited, plus the 5,000 cheque not yet presented, is
    // 13,440.50; the bank shows 13,752.50: the 300 the books lack and the 12 set aside explain it all.
    const rec = ok<Statement>(await api.get(`${recon}/accounts/${bank.id}/statement`).query({ asOf: today }));
    expect(rec).toMatchObject({
      bookBalance: '10440.50',
      unclearedDeposits: { total: '2000.00', count: 1 },
      unclearedPayments: { total: '5000.00', count: 1 },
      calculatedBankBalance: '13440.50',
      statementBalance: '13752.50',
      bankOnly: { net: '300.00', count: 1 },
      ignored: { net: '12.00', count: 1 },
      difference: '312.00',
      unexplained: '0.00',
    });

    // Clearing by hand (a posting the bank cleared before statements were imported), and taking it back.
    const yesterday = new Date(new Date(`${today}T00:00:00.000Z`).getTime() - 86_400_000).toISOString().slice(0, 10);
    expect((await api.post(`${recon}/accounts/${bank.id}/clear`).send({ glEntryIds: [inTransit.id], clearedOn: yesterday })).status).toBe(400);
    expect((await api.post(`${recon}/accounts/${bank.id}/clear`).send({ glEntryIds: [upiPosting], clearedOn: today })).status).toBe(409);
    expect(ok<{ cleared: number }>(await api.post(`${recon}/accounts/${bank.id}/clear`).send({ glEntryIds: [inTransit.id], clearedOn: today }))).toEqual({ cleared: 1 });
    expect(ok<Statement>(await api.get(`${recon}/accounts/${bank.id}/statement`)).unclearedDeposits.count).toBe(0);
    const cleared = ok<{ clearedOn: string; amount: string; posting: Posting }[]>(await api.get(`${recon}/accounts/${bank.id}/cleared`));
    expect(cleared).toHaveLength(1);
    expect(cleared[0]).toMatchObject({ amount: '2000.00', posting: { id: inTransit.id, side: 'IN', sourceType: 'PAYMENT_RECEIPT' } });
    expect(cleared[0].clearedOn.slice(0, 10)).toBe(today);
    expect(ok<{ uncleared: number }>(await api.post(`${recon}/accounts/${bank.id}/unclear`).send({ glEntryIds: [inTransit.id] }))).toEqual({ uncleared: 1 });
    expect(ok<Statement>(await api.get(`${recon}/accounts/${bank.id}/statement`)).unclearedDeposits.count).toBe(1);
    expect(ok<unknown[]>(await api.get(`${recon}/accounts/${bank.id}/cleared`))).toEqual([]);

    // An import whose lines are matched cannot be undone; the lines list filters by status.
    const imports = ok<{ id: string }[]>(await api.get(`/api/v1/accounting/bank-accounts/${bank.id}/statements`));
    const undo = await api.delete(`/api/v1/accounting/bank-accounts/${bank.id}/statements/${imports[0].id}`);
    expect(undo.status).toBe(409);
    expect(messageOf(undo)).toContain('unmatch them');
    byText = new Map(ok<Line[]>(await api.get(`${recon}/accounts/${bank.id}/lines`).query({ status: 'UNRECONCILED' })).map((l) => [l.description, l]));
    expect([...byText.keys()]).toEqual(['UNKNOWN CREDIT']);
  });
});
