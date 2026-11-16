import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { activateBooks } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, todayDateString, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

type Template = { id: string; name: string; basis: string; rows: { code: string | null; kind: string; accountIds: string[] }[] };
type Run = { columns: { label: string }[]; rows: { label: string; code: string | null; kind: string; isPercent: boolean; values: (string | null)[] }[] };

/**
 * Custom financial statements (accounting roadmap slice 8.1c): templates of headings, account sums and formulas, run
 * from the ledger as a period's movement or as the position at its end.
 */
describe('Custom financial statements (e2e)', () => {
  let app: INestApplication;
  jest.setTimeout(300_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  const ok = <T>(res: Response): T => {
    if (res.status >= 300) throw new Error(`${res.request.method} ${res.request.url} → ${res.status}: ${JSON.stringify(res.body)}`);
    return unwrap<T>(res.body);
  };
  const messageOf = (res: Response) => String(res.body?.error?.message ?? res.body?.message ?? '');

  it('lays out statements, runs them from the books, and refuses layouts that cannot work', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    const { accounts } = await activateBooks(app, ctx);
    const bank = ok<{ id: string; code: string }[]>(await api.get('/api/v1/accounting/accounts')).find((a) => a.code === '1121')!.id;
    const journal = async (lines: Record<string, unknown>[]) => {
      const draft = ok<{ id: string }>(await api.post('/api/v1/accounting/journal-entries').send({ remarks: 'Statement test', lines }));
      ok(await api.post(`/api/v1/accounting/journal-entries/${draft.id}/submit`).send({}));
    };
    // Sales 1,00,000 on credit; cost of goods 60,000; interest 2,000; rent 15,000; a loan of 50,000.
    ok(await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, invoiceDate: today, items: [{ description: 'Supply', quantity: 1, unitPrice: 100000, gstRate: 0 }] }));
    await journal([{ accountId: accounts.cost_of_goods_sold, debit: 60000, shopId: ctx.shopId }, { accountId: bank, credit: 60000 }]);
    await journal([{ accountId: bank, debit: 2000 }, { accountId: accounts.interest_income, credit: 2000, shopId: ctx.shopId }]);
    await journal([{ accountId: accounts.office_rent, debit: 15000, shopId: ctx.shopId }, { accountId: bank, credit: 15000 }]);
    await journal([{ accountId: bank, debit: 50000 }, { accountId: accounts.secured_loans, credit: 50000 }]);

    // The sample management profit and loss, on the chart's own groups.
    const sample = ok<Template>(await api.post('/api/v1/accounting/statement-templates/sample').send({}));
    expect([sample.name, sample.basis, sample.rows.map((r) => r.code).filter(Boolean)]).toEqual(['Management profit and loss', 'PERIOD', ['REV', 'DIRECT', 'GP', 'GPM', 'OTHER', 'OVER', 'NP', 'NPM']]);
    const run = ok<Run>(await api.get(`/api/v1/accounting/statement-templates/${sample.id}/run`));
    const value = (r: Run, code: string, c = 0) => r.rows.find((row) => row.code === code)!.values[c];
    expect(['REV', 'DIRECT', 'GP', 'GPM', 'OTHER', 'OVER', 'NP', 'NPM'].map((code) => value(run, code))).toEqual(['100000.00', '60000.00', '40000.00', '40.00', '2000.00', '15000.00', '27000.00', '26.47']);
    expect(run.rows.find((r) => r.kind === 'HEADING')!.values).toEqual([null]);
    expect(run.rows.find((r) => r.code === 'GPM')!.isPercent).toBe(true);
    // A second sample takes the next free name; one shop's run is the same here.
    expect(ok<Template>(await api.post('/api/v1/accounting/statement-templates/sample').send({})).name).toBe('Management profit and loss (2)');
    expect(value(ok<Run>(await api.get(`/api/v1/accounting/statement-templates/${sample.id}/run?shopId=${ctx.shopId}`)), 'NP')).toBe('27000.00');
    // Month by month: everything is dated today, so the last column carries it all.
    const monthly = ok<Run>(await api.get(`/api/v1/accounting/statement-templates/${sample.id}/run?periodicity=MONTHLY`));
    expect(value(monthly, 'NP', monthly.columns.length - 1)).toBe('27000.00');

    // A position statement of its own: cash and bank by type, debtors, loans; gearing from a hidden total.
    const position = ok<Template>(
      await api.post('/api/v1/accounting/statement-templates').send({
        name: 'Liquidity',
        basis: 'BALANCE',
        rows: [
          { kind: 'HEADING', label: 'Current position' },
          { kind: 'ACCOUNTS', label: 'Cash and bank', code: 'CASH', accountTypes: ['BANK', 'CASH'] },
          { kind: 'ACCOUNTS', label: 'Debtors', code: 'DEBTORS', accountTypes: ['RECEIVABLE'] },
          { kind: 'FORMULA', label: 'Liquid assets', code: 'LIQ', formula: 'CASH + DEBTORS', hidden: true },
          { kind: 'ACCOUNTS', label: 'Loans', code: 'LOANS', accountIds: [accounts.secured_loans], creditPositive: true },
          { kind: 'FORMULA', label: 'Loans to liquid assets', formula: 'loans ÷ liq × 100', isPercent: true },
        ],
      }),
    );
    const at = ok<Run>(await api.get(`/api/v1/accounting/statement-templates/${position.id}/run?to=${today}`));
    // Bank: −60,000 + 2,000 − 15,000 + 50,000 = −23,000; debtors 1,00,000; liquid 77,000 (hidden).
    expect(at.rows.map((r) => [r.label, r.values[0]])).toEqual([
      ['Current position', null],
      ['Cash and bank', '-23000.00'],
      ['Debtors', '100000.00'],
      ['Loans', '50000.00'],
      ['Loans to liquid assets', '64.94'],
    ]);

    // CSV.
    const csv = await api.get(`/api/v1/accounting/statement-templates/${sample.id}/run/csv`);
    expect(csv.status).toBe(200);
    expect(csv.text).toContain('"  Gross margin %","40"');
    expect(csv.text).toContain('"Net profit","27000"');

    // Layouts that cannot work are refused with the reason.
    const base = { name: 'Broken', rows: [{ kind: 'ACCOUNTS', label: 'Sales', code: 'REV', accountIds: [accounts.sales], creditPositive: true }] };
    const typo = await api.post('/api/v1/accounting/statement-templates').send({ ...base, rows: [...base.rows, { kind: 'FORMULA', label: 'Margin', formula: 'GP / REV' }] });
    expect(typo.status).toBe(400);
    expect(messageOf(typo)).toBe('Row 2 (Margin): no row has the code GP');
    const circle = await api.post('/api/v1/accounting/statement-templates').send({ name: 'Circle', rows: [{ kind: 'FORMULA', label: 'A', code: 'A', formula: 'B' }, { kind: 'FORMULA', label: 'B', code: 'B', formula: 'A + 1' }] });
    expect(messageOf(circle)).toBe('The formulas go round in a circle: A → B → A');
    const code = await api.post('/api/v1/accounting/statement-templates').send({ ...base, rows: [...base.rows, { kind: 'FORMULA', label: 'Hack', formula: 'process.exit()' }] });
    expect(messageOf(code)).toMatch(/is not allowed/);
    expect((await api.post('/api/v1/accounting/statement-templates').send({ ...base, rows: [{ kind: 'ACCOUNTS', label: 'Nothing', code: 'N' }] })).status).toBe(400);
    const other = await seedWorkflowMasterData(app);
    const otherBooks = await activateBooks(app, other);
    expect(messageOf(await api.post('/api/v1/accounting/statement-templates').send({ ...base, rows: [{ ...base.rows[0], accountIds: [otherBooks.accounts.sales] }] }))).toMatch(/not in this company/);
    expect((await api.post('/api/v1/accounting/statement-templates').send({ ...base, name: 'Liquidity' })).status).toBe(409);

    // Changed and deleted; the list shows what is left.
    const renamed = ok<Template>(await api.patch(`/api/v1/accounting/statement-templates/${position.id}`).send({ name: 'Liquidity check', basis: 'BALANCE', rows: base.rows }));
    expect([renamed.name, renamed.rows.length]).toEqual(['Liquidity check', 1]);
    ok(await api.delete(`/api/v1/accounting/statement-templates/${renamed.id}`));
    expect(ok<{ name: string }[]>(await api.get('/api/v1/accounting/statement-templates')).map((t) => t.name)).toEqual(['Management profit and loss', 'Management profit and loss (2)']);
    // Another company's template is not found.
    expect((await authed(app, other.token).get(`/api/v1/accounting/statement-templates/${sample.id}`)).status).toBe(404);
  });
});
