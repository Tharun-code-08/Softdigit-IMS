import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { accountBalance, activateBooks } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, todayDateString, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

const shift = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

type OpenInvoice = { id: string; invoiceNumber: string; outstanding: string };
type Discounting = {
  id: string;
  discountingNumber: string;
  status: string;
  invoiceTotal: string;
  loanAmount: string;
  charges: string;
  net: string;
  advancePercent: string;
  overdue: boolean;
  interest: string | null;
  coverage: { collected: string; open: string; overdue: string; paidUp: number; covered: boolean } | null;
  invoices: { invoiceNumber: string; pledged: string; outstanding: string }[];
  cancelReason: string | null;
};

/**
 * Invoice discounting (accounting roadmap slice 7.4): open invoices pledged to a financier for an advance, with
 * recourse. The invoices stay in Debtors; the advance is a loan, posted on disbursement and cleared on settlement.
 */
describe('Invoice discounting (e2e)', () => {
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

  it('pledges invoices, posts the advance and its repayment, and keeps the invoices in Debtors', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    const { accounts } = await activateBooks(app, ctx);
    const bank = ok<{ id: string; code: string }[]>(await api.get('/api/v1/accounting/accounts')).find((a) => a.code === '1121')!.id;
    const loanAccount = accounts.secured_loans;
    const invoice = async (amount: number, dueDate?: string) =>
      ok<{ id: string; invoiceNumber: string }>(await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, invoiceDate: today, dueDate, items: [{ description: 'Supply', quantity: 1, unitPrice: amount, gstRate: 0 }] }));
    const [a, b, c] = [await invoice(150000, shift(today, 30)), await invoice(100000, shift(today, 45)), await invoice(20000)];
    const balances = async () => [
      await accountBalance(app, ctx.companyId, bank),
      await accountBalance(app, ctx.companyId, loanAccount),
      await accountBalance(app, ctx.companyId, accounts.bank_charges),
      await accountBalance(app, ctx.companyId, accounts.debtors),
    ];
    expect(await balances()).toEqual(['0.00', '0.00', '0.00', '270000.00']);

    // The shop's open invoices can be pledged.
    const open = ok<OpenInvoice[]>(await api.get(`/api/v1/accounting/invoice-discountings/open-invoices?shopId=${ctx.shopId}`));
    expect(open.map((i) => i.invoiceNumber).sort()).toEqual([a.invoiceNumber, b.invoiceNumber, c.invoiceNumber].sort());

    const body = { shopId: ctx.shopId, financier: 'HDFC Bank', reference: 'BD/0417', discountDate: today, dueDate: shift(today, 60), invoiceIds: [a.id, b.id], loanAmount: 200000, charges: 3500, bankAccountId: bank, loanAccountId: loanAccount };
    // The terms must stand.
    const tooMuch = await api.post('/api/v1/accounting/invoice-discountings').send({ ...body, loanAmount: 250000.01 });
    expect(tooMuch.status).toBe(400);
    expect(messageOf(tooMuch)).toMatch(/more than the invoices have outstanding/);
    expect((await api.post('/api/v1/accounting/invoice-discountings').send({ ...body, dueDate: shift(today, -1) })).status).toBe(400);
    expect((await api.post('/api/v1/accounting/invoice-discountings').send({ ...body, bankAccountId: accounts.cash })).status).toBe(400);
    expect((await api.post('/api/v1/accounting/invoice-discountings').send({ ...body, loanAccountId: accounts.debtors })).status).toBe(400);

    // A draft: nothing is posted, and its invoices cannot go into another discounting.
    const draft = ok<Discounting>(await api.post('/api/v1/accounting/invoice-discountings').send(body));
    expect(draft.discountingNumber).toMatch(/^INVD-/);
    expect([draft.status, draft.invoiceTotal, draft.loanAmount, draft.charges, draft.net, draft.advancePercent]).toEqual(['DRAFT', '250000.00', '200000.00', '3500.00', '196500.00', '80.00']);
    expect(await balances()).toEqual(['0.00', '0.00', '0.00', '270000.00']);
    const twice = await api.post('/api/v1/accounting/invoice-discountings').send({ ...body, invoiceIds: [a.id], loanAmount: 1000, charges: 0 });
    expect(twice.status).toBe(409);
    expect(messageOf(twice)).toMatch(new RegExp(`${a.invoiceNumber} is pledged in ${draft.discountingNumber}`));
    expect(ok<OpenInvoice[]>(await api.get(`/api/v1/accounting/invoice-discountings/open-invoices?shopId=${ctx.shopId}`)).map((i) => i.invoiceNumber)).toEqual([c.invoiceNumber]);
    // A pledged invoice cannot be voided.
    const voided = await api.post(`/api/v1/invoices/${a.id}/void`).send({ reason: 'Raised in error' });
    expect(voided.status).toBe(400);
    expect(messageOf(voided)).toMatch(new RegExp(`pledged in invoice discounting ${draft.discountingNumber}`));

    // Disbursed: 196,500 into the bank, 3,500 to bank charges, 2,00,000 owed on the loan; Debtors untouched.
    const disbursed = ok<Discounting>(await api.post(`/api/v1/accounting/invoice-discountings/${draft.id}/disburse`).send({}));
    expect([disbursed.status, disbursed.overdue]).toEqual(['DISBURSED', false]);
    expect(await balances()).toEqual(['196500.00', '-200000.00', '3500.00', '270000.00']);
    expect((await api.post(`/api/v1/accounting/invoice-discountings/${draft.id}/disburse`).send({})).status).toBe(409);
    expect((await api.patch(`/api/v1/accounting/invoice-discountings/${draft.id}`).send(body)).status).toBe(409);
    expect((await api.delete(`/api/v1/accounting/invoice-discountings/${draft.id}`)).status).toBe(409);

    // The customers pay as usual; the discounting shows what has come in against the advance.
    ok(await api.post('/api/v1/payments').send({ invoiceId: a.id, amount: 150000, method: 'NEFT' }));
    ok(await api.post('/api/v1/payments').send({ invoiceId: b.id, amount: 60000, method: 'NEFT' }));
    const covered = ok<Discounting>(await api.get(`/api/v1/accounting/invoice-discountings/${draft.id}`));
    expect(covered.coverage).toEqual({ collected: '210000.00', open: '40000.00', overdue: '0.00', paidUp: 1, covered: true });
    expect(covered.invoices.map((i) => [i.invoiceNumber, i.pledged, i.outstanding])).toEqual([
      [a.invoiceNumber, '150000.00', '0.00'],
      [b.invoiceNumber, '100000.00', '40000.00'],
    ]);

    // Settled with 1,250 more interest: the loan cleared, 2,01,250 out of the bank. The invoices are free again.
    expect((await api.post(`/api/v1/accounting/invoice-discountings/${draft.id}/settle`).send({ settledDate: shift(today, -1), accountId: bank })).status).toBe(400);
    expect((await api.post(`/api/v1/accounting/invoice-discountings/${draft.id}/settle`).send({ settledDate: shift(today, 1), accountId: bank })).status).toBe(400);
    expect((await api.post(`/api/v1/accounting/invoice-discountings/${draft.id}/settle`).send({ settledDate: today, accountId: loanAccount })).status).toBe(400);
    const settled = ok<Discounting>(await api.post(`/api/v1/accounting/invoice-discountings/${draft.id}/settle`).send({ settledDate: today, accountId: bank, interest: 1250 }));
    expect([settled.status, settled.interest, settled.coverage]).toEqual(['SETTLED', '1250.00', null]);
    // Bank: 1,96,500 advanced + 2,10,000 from customers − 2,01,250 repaid. Debtors: what the customers still owe.
    expect(await balances()).toEqual(['205250.00', '0.00', '4750.00', '60000.00']);
    expect((await api.post(`/api/v1/accounting/invoice-discountings/${draft.id}/settle`).send({ settledDate: today, accountId: bank })).status).toBe(409);
    expect((await api.post(`/api/v1/accounting/invoice-discountings/${draft.id}/cancel`).send({ reason: 'Too late' })).status).toBe(409);
    expect(ok<OpenInvoice[]>(await api.get(`/api/v1/accounting/invoice-discountings/open-invoices?shopId=${ctx.shopId}`)).map((i) => [i.invoiceNumber, i.outstanding]).sort()).toEqual(
      [
        [b.invoiceNumber, '40000.00'],
        [c.invoiceNumber, '20000.00'],
      ].sort(),
    );
  });

  it('cancels a draft as it is and a disbursed one by reversing it; checks the invoices again on disbursement', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    const { accounts } = await activateBooks(app, ctx);
    const bank = ok<{ id: string; code: string }[]>(await api.get('/api/v1/accounting/accounts')).find((a) => a.code === '1121')!.id;
    const invoice = async (amount: number) =>
      ok<{ id: string; invoiceNumber: string }>(await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, invoiceDate: today, items: [{ description: 'Supply', quantity: 1, unitPrice: amount, gstRate: 0 }] }));
    const [a, b] = [await invoice(50000), await invoice(30000)];
    const body = { shopId: ctx.shopId, financier: 'Axis Bank', discountDate: today, dueDate: shift(today, 90), invoiceIds: [a.id, b.id], loanAmount: 70000, bankAccountId: bank, loanAccountId: accounts.unsecured_loans };

    // A draft cancelled: nothing posted, the invoices free again.
    const first = ok<Discounting>(await api.post('/api/v1/accounting/invoice-discountings').send(body));
    expect((await api.post(`/api/v1/accounting/invoice-discountings/${first.id}/cancel`).send({})).status).toBe(400);
    const cancelled = ok<Discounting>(await api.post(`/api/v1/accounting/invoice-discountings/${first.id}/cancel`).send({ reason: 'Sanction withdrawn' }));
    expect([cancelled.status, cancelled.cancelReason]).toEqual(['CANCELLED', 'Sanction withdrawn']);
    expect(ok<OpenInvoice[]>(await api.get(`/api/v1/accounting/invoice-discountings/open-invoices?shopId=${ctx.shopId}`))).toHaveLength(2);

    // A draft whose invoice is then part paid: on disbursement the advance is checked against what is owed now.
    const second = ok<Discounting>(await api.post('/api/v1/accounting/invoice-discountings').send(body));
    ok(await api.post('/api/v1/payments').send({ invoiceId: a.id, amount: 15000, method: 'NEFT' }));
    const short = await api.post(`/api/v1/accounting/invoice-discountings/${second.id}/disburse`).send({});
    expect(short.status).toBe(400);
    expect(messageOf(short)).toMatch(/advance \(70000.00\) is more than the invoices have outstanding \(65000.00\)\. Change the draft first/);
    // Changed to 60,000, it is disbursed; without charges, no charges line.
    ok<Discounting>(await api.patch(`/api/v1/accounting/invoice-discountings/${second.id}`).send({ ...body, loanAmount: 60000 }));
    const disbursed = ok<Discounting>(await api.post(`/api/v1/accounting/invoice-discountings/${second.id}/disburse`).send({}));
    expect([disbursed.invoiceTotal, disbursed.net]).toEqual(['65000.00', '60000.00']);
    expect([await accountBalance(app, ctx.companyId, bank), await accountBalance(app, ctx.companyId, accounts.unsecured_loans), await accountBalance(app, ctx.companyId, accounts.bank_charges)]).toEqual(['75000.00', '-60000.00', '0.00']);

    // Cancelled after disbursement: the disbursement is reversed; the invoices are free again and can be voided.
    ok<Discounting>(await api.post(`/api/v1/accounting/invoice-discountings/${second.id}/cancel`).send({ reason: 'Entered against the wrong bank' }));
    expect([await accountBalance(app, ctx.companyId, bank), await accountBalance(app, ctx.companyId, accounts.unsecured_loans)]).toEqual(['15000.00', '0.00']);
    ok(await api.post(`/api/v1/invoices/${b.id}/void`).send({ reason: 'Raised in error' }));

    // A future discount date cannot be disbursed yet; a draft is deleted outright.
    const later = ok<Discounting>(await api.post('/api/v1/accounting/invoice-discountings').send({ ...body, invoiceIds: [a.id], loanAmount: 10000, discountDate: shift(today, 2), dueDate: shift(today, 30) }));
    expect((await api.post(`/api/v1/accounting/invoice-discountings/${later.id}/disburse`).send({})).status).toBe(400);
    expect(ok<{ deleted: boolean }>(await api.delete(`/api/v1/accounting/invoice-discountings/${later.id}`))).toEqual({ deleted: true });
    expect(ok<Discounting[]>(await api.get('/api/v1/accounting/invoice-discountings')).map((d) => d.status)).toEqual(['CANCELLED', 'CANCELLED']);
  });
});
