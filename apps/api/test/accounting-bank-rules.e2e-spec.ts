import type { INestApplication } from '@nestjs/common';
import type { Job } from 'bullmq';
import type { Response } from 'supertest';
import { BankAutoMatchProcessor } from '../src/modules/accounting/banking/bank-auto-match.jobs';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { activateBooks } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, todayDateString, uniqueCode, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

type Posting = { id: string; side: string; amount: string; reference: string | null; outsideReference: string | null; description: string | null; sourceType: string };
type Line = { id: string; description: string; status: string; rule: { id: string; name: string } | null; matches: { method: string; posting: Posting }[] };
type Rule = { id: string; name: string; matchText: string; timesApplied: number; lastAppliedAt: string | null };
type RulesOutcome = { journals: number; ignored: number; needsApproval: number; skipped: number; failed: number };
type ClearanceRow = Posting & { postingDate: string; against: string | null; clearedOn: string | null; method: string | null; daysToClear: number | null };
type Clearance = {
  period: { from: string; to: string };
  rows: ClearanceRow[];
  totals: { count: number; clearedIn: { count: number; amount: string }; clearedOut: { count: number; amount: string }; unclearedIn: { count: number; amount: string }; unclearedOut: { count: number; amount: string } };
};

const csv = (rows: string[][]) => Buffer.from(rows.map((r) => r.map((c) => (/[",]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(',')).join('\n') + '\n');

/**
 * Bank rules and the clearance summary (accounting roadmap slice 5.2b): rules checked as they are written; on import,
 * after the automatic matching, charges and interest recorded as journals and a duplicate set aside, while a line the
 * books may already hold and one whose journal would need approval are left to a person; matching again records
 * nothing twice; the nightly run matches a receipt recorded after the import; the clearance summary and its CSV.
 */
describe('Bank rules and clearance summary (e2e)', () => {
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

  it('records and sets aside bank-only lines by rule, leaves doubtful ones, and summarises clearance', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    const [y, m, d] = today.split('-');
    const statementDay = `${d}/${m}/${y}`;
    const { accounts } = await activateBooks(app, ctx);
    const chart = ok<{ id: string; code: string; accountType: string | null; isGroup: boolean }[]>(await api.get('/api/v1/accounting/accounts'));
    const ledger = chart.find((a) => a.code === '1121')!;
    const receivable = chart.find((a) => a.accountType === 'RECEIVABLE' && !a.isGroup)!;
    const bank = ok<{ id: string }>(await api.post('/api/v1/accounting/bank-accounts').send({ glAccountId: ledger.id, bankName: 'HDFC Bank', accountNumber: '50200087654321', ifsc: 'HDFC0001234' }));
    ok(await api.post('/api/v1/accounting/modes-of-payment').send({ name: 'NEFT', type: 'BANK', accountId: ledger.id }));
    // Journals of 15,000 or more need an approver.
    ok(await api.patch('/api/v1/accounting/settings').send({ journalApprovalThreshold: 10000 }));

    // In the books: two payments of 1,180 by bank (so a statement line of 1,180 is not sure to be either).
    for (const reference of ['LOCK-1', 'ADV-2']) {
      const entry = ok<{ id: string }>(
        await api.post('/api/v1/accounting/journal-entries').send({ entryType: 'BANK', postingDate: today, reference, remarks: 'Paid by bank', lines: [{ accountId: accounts.office_rent, debit: 1180, shopId: ctx.shopId }, { accountId: ledger.id, credit: 1180 }] }),
      );
      ok(await api.post(`/api/v1/accounting/journal-entries/${entry.id}/submit`).send({}));
    }

    // Rules are checked as they are written.
    const rules = '/api/v1/accounting/bank-rules';
    const charges = { name: 'Bank charges', side: 'OUT', matchText: 'chrg,  charges', action: 'JOURNAL', accountId: accounts.bank_charges, shopId: ctx.shopId };
    const refused = async (body: Record<string, unknown>, status: number, pattern: RegExp) => {
      const res = await api.post(rules).send(body);
      expect(res.status).toBe(status);
      expect(messageOf(res)).toMatch(pattern);
    };
    await refused({ ...charges, accountId: undefined }, 400, /Choose the account/);
    await refused({ ...charges, accountId: receivable.id }, 400, /customer or supplier/);
    await refused({ ...charges, shopId: undefined }, 400, /needs a shop/);
    await refused({ ...charges, amountMin: 500, amountMax: 100 }, 400, /smallest amount is more than the largest/);
    await refused({ ...charges, matchText: ' , ' }, 400, /words or phrases/);
    await refused({ ...charges, bankAccountId: bank.id, accountId: ledger.id }, 400, /other side/);
    await refused({ ...charges, bankAccountId: '00000000-0000-4000-8000-000000000000' }, 404, /Bank account not found/);

    const chargesRule = ok<Rule>(await api.post(rules).send(charges));
    expect(chargesRule).toMatchObject({ name: 'Bank charges', matchText: 'CHRG, CHARGES', timesApplied: 0 });
    ok(await api.post(rules).send({ name: 'Interest', bankAccountId: bank.id, side: 'IN', matchText: 'INT.PD, interest', action: 'JOURNAL', accountId: accounts.interest_income, shopId: ctx.shopId, remarks: 'Savings interest' }));
    const duplicates = ok<Rule>(await api.post(rules).send({ name: 'Duplicates', matchText: 'REV-DUP', action: 'IGNORE', priority: 10 }));
    expect(ok<Rule[]>(await api.get(rules)).map((r) => r.name)).toEqual(['Duplicates', 'Bank charges', 'Interest']);

    // The statement: charges and interest the books lack, a duplicate, a line of 1,180, large charges, an unknown credit.
    const statement = [
      ['Date', 'Narration', 'Chq./Ref.No.', 'Withdrawal Amt.', 'Deposit Amt.', 'Closing Balance'],
      [statementDay, 'CHRG: SMS ALERT QTR-SEP', '', '17.70', '', '-17.70'],
      [statementDay, 'INT.PD 01-10 TO 31-10', '', '', '12.00', '-5.70'],
      [statementDay, 'NEFT CR REV-DUP ACME', '', '', '500.00', '494.30'],
      [statementDay, 'LOCKER RENT CHARGES', '', '1,180.00', '', '-685.70'],
      [statementDay, 'LOAN PROCESSING CHARGES', '', '15,000.00', '', '-15,685.70'],
      [statementDay, 'UNKNOWN CREDIT', '', '', '300.00', '-15,385.70'],
    ];
    const imported = ok<{ imported: number; autoMatched: number; rules: RulesOutcome }>(
      await api
        .post(`/api/v1/accounting/bank-accounts/${bank.id}/statements`)
        .field('headerRow', '1')
        .field('mapping', JSON.stringify({ date: 0, description: 1, reference: 2, withdrawal: 3, deposit: 4, balance: 5 }))
        .field('dateOrder', 'DMY')
        .attach('file', csv(statement), { filename: 'hdfc.csv', contentType: 'text/csv' }),
    );
    // The 1,180 line fits the charges rule but the books hold postings of 1,180 (skipped); 15,000 would need approval.
    expect(imported).toMatchObject({ imported: 6, autoMatched: 0, rules: { journals: 2, ignored: 1, needsApproval: 1, skipped: 1, failed: 0 } });

    const recon = '/api/v1/accounting/bank-reconciliation';
    const linesNow = async () => new Map(ok<Line[]>(await api.get(`${recon}/accounts/${bank.id}/lines`)).map((l) => [l.description, l]));
    let byText = await linesNow();
    expect(byText.get('CHRG: SMS ALERT QTR-SEP')).toMatchObject({ status: 'RECONCILED', rule: { name: 'Bank charges' }, matches: [{ method: 'RULE', posting: { sourceType: 'JOURNAL_ENTRY', amount: '17.70' } }] });
    expect(byText.get('CHRG: SMS ALERT QTR-SEP')!.matches[0].posting.description).toMatch(/CHRG: SMS ALERT QTR-SEP \(bank rule: Bank charges\)/);
    expect(byText.get('INT.PD 01-10 TO 31-10')).toMatchObject({ status: 'RECONCILED', rule: { name: 'Interest' }, matches: [{ method: 'RULE', posting: { description: 'Savings interest (bank rule: Interest)' } }] });
    expect(byText.get('NEFT CR REV-DUP ACME')).toMatchObject({ status: 'IGNORED', rule: { name: 'Duplicates' } });
    for (const left of ['LOCKER RENT CHARGES', 'LOAN PROCESSING CHARGES', 'UNKNOWN CREDIT']) expect(byText.get(left)).toMatchObject({ status: 'UNRECONCILED', rule: null, matches: [] });
    expect(ok<Rule[]>(await api.get(rules)).map((r) => [r.name, r.timesApplied, Boolean(r.lastAppliedAt)])).toEqual([
      ['Duplicates', 1, true],
      ['Bank charges', 1, true],
      ['Interest', 1, true],
    ]);

    // A preview shows what a rule would handle now.
    expect(ok<{ count: number; lines: { description: string }[] }>(await api.post(`${rules}/preview`).send({ side: 'IN', matchText: 'unknown' }))).toMatchObject({ count: 1, lines: [{ description: 'UNKNOWN CREDIT' }] });
    expect(ok<{ count: number }>(await api.post(`${rules}/preview`).send({ side: 'OUT', matchText: 'charges', amountMax: 2000 })).count).toBe(1);

    // Unmatched, the rule's journal stays in the books: matching again pairs them and records nothing twice.
    const smsLine = byText.get('CHRG: SMS ALERT QTR-SEP')!;
    expect(ok<Line>(await api.post(`${recon}/lines/${smsLine.id}/unmatch`).send({}))).toMatchObject({ status: 'UNRECONCILED', rule: null, matches: [] });
    const again = ok<{ matched: number; rules: RulesOutcome }>(await api.post(`${recon}/accounts/${bank.id}/auto-match`).send({}));
    // The 1,180 line is still doubtful and the 15,000 one still needs approval.
    expect(again).toEqual({ matched: 1, rules: { journals: 0, ignored: 0, needsApproval: 1, skipped: 1, failed: 0 } });
    byText = await linesNow();
    expect(byText.get('CHRG: SMS ALERT QTR-SEP')).toMatchObject({ status: 'RECONCILED', rule: null, matches: [{ method: 'AUTO' }] });

    // Brought back, the duplicate is no longer the rule's; deleting the rule leaves set-aside lines as they are.
    const dup = byText.get('NEFT CR REV-DUP ACME')!;
    expect(ok<Line>(await api.post(`${recon}/lines/${dup.id}/ignore`).send({ ignored: false }))).toMatchObject({ status: 'UNRECONCILED', rule: null });
    expect(ok<{ rules: RulesOutcome }>(await api.post(`${recon}/accounts/${bank.id}/auto-match`).send({})).rules.ignored).toBe(1);
    ok(await api.delete(`${rules}/${duplicates.id}`));
    expect((await linesNow()).get('NEFT CR REV-DUP ACME')).toMatchObject({ status: 'IGNORED', rule: null });

    // A receipt recorded after the import: the nightly run matches it.
    const customer = await TenantContext.runWithSystemAccess(() =>
      prisma.customer.create({ data: { shopId: ctx.shopId, customerCode: uniqueCode('C'), customerName: `Walk-in ${uniqueCode('')}` } }),
    );
    const invoice = ok<{ id: string }>(await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: customer.id, invoiceDate: today, items: [{ description: 'Repairs', quantity: 1, unitPrice: 300, gstRate: 0 }] }));
    ok(await api.post('/api/v1/payments').send({ invoiceId: invoice.id, amount: 300, method: 'NEFT' }));
    const nightly = await app.get(BankAutoMatchProcessor).process({} as Job);
    expect(nightly.matched).toBeGreaterThanOrEqual(1);
    expect((await linesNow()).get('UNKNOWN CREDIT')).toMatchObject({ status: 'RECONCILED', matches: [{ method: 'AUTO', posting: { sourceType: 'PAYMENT_RECEIPT' } }] });

    // The clearance summary: this month's postings on the ledger with when and how they cleared.
    const summary = ok<Clearance>(await api.get(`${recon}/accounts/${bank.id}/clearance`));
    expect(summary.period).toEqual({ from: `${y}-${m}-01`, to: today });
    expect(summary.totals).toEqual({
      count: 5,
      clearedIn: { count: 2, amount: '312.00' },
      clearedOut: { count: 1, amount: '17.70' },
      unclearedIn: { count: 0, amount: '0.00' },
      unclearedOut: { count: 2, amount: '2360.00' },
    });
    const receiptRow = summary.rows.find((r) => r.sourceType === 'PAYMENT_RECEIPT')!;
    expect(receiptRow).toMatchObject({ amount: '300.00', side: 'IN', against: customer.customerName, clearedOn: today, method: 'AUTO', daysToClear: 0 });
    expect(summary.rows.find((r) => r.amount === '12.00')).toMatchObject({ against: expect.stringMatching(/Interest Income/), method: 'RULE' });
    expect(summary.rows.filter((r) => r.amount === '1180.00').map((r) => [r.outsideReference, r.clearedOn])).toEqual([
      ['LOCK-1', null],
      ['ADV-2', null],
    ]);
    expect(ok<Clearance>(await api.get(`${recon}/accounts/${bank.id}/clearance?status=UNCLEARED`)).rows).toHaveLength(2);
    expect(ok<Clearance>(await api.get(`${recon}/accounts/${bank.id}/clearance?status=CLEARED`)).rows).toHaveLength(3);
    expect((await api.get(`${recon}/accounts/${bank.id}/clearance?from=${today}&to=${y}-01-01`)).status).toBe(400);
    const file = await api.get(`${recon}/accounts/${bank.id}/clearance/csv`);
    expect(file.status).toBe(200);
    expect(file.headers['content-type']).toMatch(/text\/csv/);
    expect(file.headers['content-disposition']).toContain(`bank-clearance-${y}-${m}-01-to-${today}.csv`);
    const text = file.text;
    expect(text.split('\r\n')[0]).toBe('"Posting date","Document","Number","Cheque / UTR","Against","Description","Money in","Money out","Cleared on","How","Days to clear"');
    expect(text).toContain('"Matched by a rule"');
    expect(text).toContain('"Not cleared"');
  });
});
