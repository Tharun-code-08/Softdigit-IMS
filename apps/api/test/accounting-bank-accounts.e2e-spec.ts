import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import * as XLSX from 'xlsx';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { activateBooks } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, todayDateString, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

type BankAccount = {
  id: string;
  bankName: string;
  accountNumber: string;
  ifsc: string | null;
  kind: string;
  isDefault: boolean;
  glAccount: { id: string; code: string; name: string };
  bookBalance?: string;
  statement?: { lastDate: string | null; lastBalance: string | null; transactions: number; unreconciled: number };
};
type Preview = { headerRow: number; headers: string[]; suggestedMapping: Record<string, number>; dateOrder: string; sheet: string; trial: { transactions: number; skipped: number; problems: string[] } | null };
type ImportResult = { import: { id: string; importedCount: number; duplicateCount: number; closingBalance: string | null; fromDate: string; toDate: string }; imported: number; duplicates: number; skipped: number };
type Transactions = { rows: { txnDate: string; description: string; reference: string | null; deposit: string; withdrawal: string; balance: string | null; status: string }[]; totals: { count: number; deposits: string; withdrawals: string } };

const csv = (rows: string[][]) => Buffer.from(rows.map((r) => r.map((c) => (/[",]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(',')).join('\n') + '\n');
const xlsx = (rows: string[][]) => {
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), 'OpTransactionHistory');
  return XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
};
const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/**
 * Company bank accounts and statement imports (accounting roadmap slice 5.1): a bank account for an existing bank
 * ledger and one with a new ledger, their book balances, an HDFC-style CSV statement previewed (header found below the
 * title rows, columns suggested) and imported (narrations carried over, opening balance and summary skipped), an
 * overlapping statement adding only its new line, an ICICI-style XLSX statement, a statement with a bad row refused
 * whole, and an import undone.
 */
describe('Bank accounts and statements (e2e)', () => {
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

  it('keeps bank accounts for bank ledgers and imports their statements', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    const { accounts } = await activateBooks(app, ctx);
    const ledgers = ok<{ id: string; code: string; name: string }[]>(await api.get('/api/v1/accounting/accounts'));
    const bankLedger = ledgers.find((l) => l.code === '1121')!;

    // One for the existing bank ledger (the first is the default), one with a new ledger under Bank Accounts.
    const hdfc = ok<BankAccount>(
      await api.post('/api/v1/accounting/bank-accounts').send({ glAccountId: bankLedger.id, bankName: 'HDFC Bank', branch: 'MG Road', accountHolder: 'Welsolved Retail Pvt Ltd', accountNumber: '5020 0012 345678', ifsc: 'hdfc0001234' }),
    );
    expect(hdfc).toMatchObject({ accountNumber: '50200012345678', ifsc: 'HDFC0001234', kind: 'CURRENT', isDefault: true, glAccount: { id: bankLedger.id, code: '1121' } });
    const icici = ok<BankAccount>(await api.post('/api/v1/accounting/bank-accounts').send({ bankName: 'ICICI Bank', accountNumber: '000401234567', ifsc: 'ICIC0000004', kind: 'SAVINGS' }));
    expect(icici).toMatchObject({ isDefault: false, glAccount: { code: '1122', name: 'ICICI Bank 4567' } });

    expect((await api.post('/api/v1/accounting/bank-accounts').send({ bankName: 'HDFC Bank', accountNumber: '50200012345678' })).status).toBe(409);
    const badIfsc = await api.post('/api/v1/accounting/bank-accounts').send({ bankName: 'Axis Bank', accountNumber: '917020012345678', ifsc: 'AXIS123' });
    expect(badIfsc.status).toBe(400);
    expect(messageOf(badIfsc)).toContain('is not an IFSC');
    expect((await api.post('/api/v1/accounting/bank-accounts').send({ glAccountId: accounts.debtors, bankName: 'Axis Bank', accountNumber: '917020012345678' })).status).toBe(400);
    expect((await api.post('/api/v1/accounting/bank-accounts').send({ glAccountId: bankLedger.id, bankName: 'Axis Bank', accountNumber: '917020012345678' })).status).toBe(409);

    // The book balance is the ledger's: cash paid into the bank.
    const entry = ok<{ id: string }>(
      await api.post('/api/v1/accounting/journal-entries').send({ postingDate: today, remarks: 'Cash paid into HDFC', lines: [{ accountId: bankLedger.id, debit: 50000 }, { accountId: accounts.cash, credit: 50000 }] }),
    );
    ok(await api.post(`/api/v1/accounting/journal-entries/${entry.id}/submit`).send({}));

    // An HDFC-style statement: title rows above the header, a narration carried over, an opening balance and a summary.
    const statement = [
      ['HDFC BANK Ltd.', '', '', '', '', '', ''],
      ['Statement of account', '', '', '', '', '', ''],
      ['Date', 'Narration', 'Chq./Ref.No.', 'Value Dt', 'Withdrawal Amt.', 'Deposit Amt.', 'Closing Balance'],
      ['', 'Opening Balance', '', '', '', '', '10,000.00'],
      ['01/11/26', 'UPI-ACME TRADERS-ACME@OKHDFC', '0000412345678901', '01/11/26', '', '25,000.00', '35,000.00'],
      ['', 'PAYMENT FOR INV-00012', '', '', '', '', ''],
      ['02/11/26', 'NEFT DR-SUPPLIER LTD', 'N306262111', '02/11/26', '12,500.50', '', '22,499.50'],
      ['03/11/26', 'CHQ DEP 123456', '123456', '03/11/26', '', '1,000.00', '23,499.50'],
      ['', '', '', '', '', '', ''],
      ['STATEMENT SUMMARY', '', '', '', '', '', ''],
      ['Total', '', '', '', '12,500.50', '26,000.00', ''],
    ];
    const statements = `/api/v1/accounting/bank-accounts/${hdfc.id}/statements`;
    const preview = ok<Preview>(await api.post(`${statements}/preview`).attach('file', csv(statement), { filename: 'hdfc-nov.csv', contentType: 'text/csv' }));
    expect(preview).toMatchObject({ headerRow: 3, dateOrder: 'DMY', suggestedMapping: { date: 0, description: 1, reference: 2, valueDate: 3, withdrawal: 4, deposit: 5, balance: 6 }, trial: { transactions: 3, problems: [] } });

    const importStatement = (file: Buffer, name: string, fields: { headerRow: number; mapping: Record<string, number>; dateOrder: string }, url = statements, contentType = 'text/csv') =>
      api
        .post(url)
        .field('headerRow', String(fields.headerRow))
        .field('mapping', JSON.stringify(fields.mapping))
        .field('dateOrder', fields.dateOrder)
        .attach('file', file, { filename: name, contentType });
    const first = ok<ImportResult>(await importStatement(csv(statement), 'hdfc-nov.csv', { headerRow: 3, mapping: preview.suggestedMapping, dateOrder: 'DMY' }));
    expect(first).toMatchObject({ imported: 3, duplicates: 0, skipped: 3, import: { closingBalance: '23499.5' } });
    expect(first.import.fromDate.slice(0, 10)).toBe('2026-11-01');
    expect(first.import.toDate.slice(0, 10)).toBe('2026-11-03');
    const txns = ok<Transactions>(await api.get(`/api/v1/accounting/bank-accounts/${hdfc.id}/transactions`));
    expect(txns.totals).toEqual({ count: 3, deposits: '26000.00', withdrawals: '12500.50' });
    expect(txns.rows[2]).toMatchObject({ description: 'UPI-ACME TRADERS-ACME@OKHDFC PAYMENT FOR INV-00012', reference: '0000412345678901', deposit: '25000', status: 'UNRECONCILED' });

    // An overlapping statement adds only its new line.
    const overlap = [
      ['Date', 'Narration', 'Chq./Ref.No.', 'Value Dt', 'Withdrawal Amt.', 'Deposit Amt.', 'Closing Balance'],
      ['02/11/26', 'NEFT DR-SUPPLIER LTD', 'N306262111', '02/11/26', '12,500.50', '', '22,499.50'],
      ['03/11/26', 'CHQ DEP 123456', '123456', '03/11/26', '', '1,000.00', '23,499.50'],
      ['04/11/26', 'BANK CHARGES', '', '04/11/26', '59.00', '', '23,440.50'],
    ];
    const second = ok<ImportResult>(await importStatement(csv(overlap), 'hdfc-overlap.csv', { headerRow: 1, mapping: preview.suggestedMapping, dateOrder: 'DMY' }));
    expect(second).toMatchObject({ imported: 1, duplicates: 2 });

    const listed = ok<BankAccount[]>(await api.get('/api/v1/accounting/bank-accounts'));
    expect(listed.find((a) => a.id === hdfc.id)).toMatchObject({ bookBalance: '50000.00', statement: { lastBalance: '23440.50', transactions: 4, unreconciled: 4 } });
    expect(listed.find((a) => a.id === icici.id)).toMatchObject({ bookBalance: '0.00', statement: { transactions: 0, lastBalance: null } });

    // A statement with a bad row among its transactions imports nothing and names the row.
    const bad = [
      ['Date', 'Narration', 'Withdrawal Amt.', 'Deposit Amt.', 'Closing Balance'],
      ['05/11/26', 'GOOD', '', '10.00', '23,450.50'],
      ['32/11/26', 'BAD DATE', '', '10.00', '23,460.50'],
      ['06/11/26', 'GOOD TOO', '', '10.00', '23,470.50'],
    ];
    const refused = await importStatement(csv(bad), 'bad.csv', { headerRow: 1, mapping: { date: 0, description: 1, withdrawal: 2, deposit: 3, balance: 4 }, dateOrder: 'DMY' });
    expect(refused.status).toBe(400);
    expect(messageOf(refused)).toContain('Line 3: "32/11/26" is not a date');
    expect((await importStatement(csv(bad), 'bad.csv', { headerRow: 1, mapping: { description: 1, deposit: 3 }, dateOrder: 'DMY' })).status).toBe(400);
    expect((await importStatement(csv(bad), 'bad.csv', { headerRow: 1, mapping: { date: 0, description: 0, deposit: 3 }, dateOrder: 'DMY' })).status).toBe(400);
    expect((await api.post(`${statements}/preview`).attach('file', Buffer.from('%PDF-1.4'), { filename: 'statement.pdf', contentType: 'application/pdf' })).status).toBe(400);
    expect(ok<Transactions>(await api.get(`/api/v1/accounting/bank-accounts/${hdfc.id}/transactions`)).totals.count).toBe(4);

    // An ICICI-style workbook for the other account: one amount column per side, value date first.
    const workbook = xlsx([
      ['DETAILED STATEMENT', '', '', '', '', '', '', ''],
      ['S No.', 'Value Date', 'Transaction Date', 'Cheque Number', 'Transaction Remarks', 'Withdrawal Amount (INR )', 'Deposit Amount (INR )', 'Balance (INR )'],
      ['1', '03/11/2026', '03/11/2026', '', 'INT PD 01-10-2026 TO 31-10-2026', '0.00', '412.00', '1,00,412.00'],
      ['2', '05/11/2026', '05/11/2026', '000123', 'CLG/RENT NOV', '30,000.00', '0.00', '70,412.00'],
    ]);
    const iciciStatements = `/api/v1/accounting/bank-accounts/${icici.id}/statements`;
    const xPreview = ok<Preview>(await api.post(`${iciciStatements}/preview`).attach('file', workbook, { filename: 'icici.xlsx', contentType: XLSX_TYPE }));
    expect(xPreview).toMatchObject({ sheet: 'OpTransactionHistory', headerRow: 2, suggestedMapping: { valueDate: 1, date: 2, reference: 3, description: 4, withdrawal: 5, deposit: 6, balance: 7 }, trial: { transactions: 2 } });
    expect(ok<ImportResult>(await importStatement(workbook, 'icici.xlsx', { headerRow: 2, mapping: xPreview.suggestedMapping, dateOrder: 'DMY' }, iciciStatements, XLSX_TYPE))).toMatchObject({ imported: 2, import: { closingBalance: '70412' } });

    // Undoing the overlapping import takes its one new line away.
    const imports = ok<{ id: string; fileName: string; importedCount: number }[]>(await api.get(statements));
    expect(imports.map((i) => i.fileName)).toEqual(['hdfc-overlap.csv', 'hdfc-nov.csv']);
    expect(ok<{ removed: number }>(await api.delete(`${statements}/${imports[0].id}`))).toEqual({ removed: 1 });
    expect(ok<Transactions>(await api.get(`/api/v1/accounting/bank-accounts/${hdfc.id}/transactions`)).totals.count).toBe(3);
    expect(await TenantContext.runWithSystemAccess(() => prisma.bankStatementImport.count({ where: { bankAccountId: hdfc.id } }))).toBe(1);

    // The default moves; the default cannot be set inactive.
    expect(ok<BankAccount>(await api.patch(`/api/v1/accounting/bank-accounts/${icici.id}`).send({ isDefault: true }))).toMatchObject({ isDefault: true });
    expect((await api.patch(`/api/v1/accounting/bank-accounts/${icici.id}`).send({ isActive: false })).status).toBe(400);
    expect(ok<BankAccount[]>(await api.get('/api/v1/accounting/bank-accounts')).find((a) => a.id === hdfc.id)).toMatchObject({ isDefault: false });
  });
});
