import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { activateBooks } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, todayDateString, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

type Template = { id: string; name: string; paper: string; widthMm: number; heightMm: number; offsetXMm: number; dateStyle: string; acPayee: boolean; layout: Record<string, { x: number; y: number }>; bankAccount: { id: string } | null };
type Guarantee = { id: string; kind: string; bankName: string; partyName: string | null; status: string; state: string; daysToExpiry: number | null; closedOn: string | null; notes: string | null };
type Register = { asOf: string; rows: Guarantee[]; summary: Record<'given' | 'received', { active: number; activeAmount: string; expiring: number; lapsed: number; marginMoney: string }> };

const shift = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
/** Reads a binary response (the PDF) into a Buffer. */
const binary = (res: NodeJS.ReadableStream, done: (err: Error | null, body: Buffer) => void) => {
  const chunks: Buffer[] = [];
  res.on('data', (c: Buffer) => chunks.push(c));
  res.on('end', () => done(null, Buffer.concat(chunks)));
};

/**
 * Cheque printing and the bank guarantee register (accounting roadmap slice 5.2c): templates checked as they are
 * written; cheques printed as PDFs for a supplier payment, a payment entry (net of TDS, with the payee and date
 * changed) and for details given, each print audited, refused for reversed, received, unposted or mismatched payments;
 * guarantees given and received with their validity, expiring and claim-period states, summary, filters, extension,
 * release and invocation.
 */
describe('Cheque printing and bank guarantees (e2e)', () => {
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

  it('prints cheques from templates and keeps the bank guarantee register', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    const { accounts } = await activateBooks(app, ctx);
    const ledger = ok<{ id: string; code: string }[]>(await api.get('/api/v1/accounting/accounts')).find((a) => a.code === '1121')!;
    const bank = ok<{ id: string }>(await api.post('/api/v1/accounting/bank-accounts').send({ glAccountId: ledger.id, bankName: 'HDFC Bank', accountNumber: '50200011112222', ifsc: 'HDFC0001234' }));
    const { supplierName, customerName } = await TenantContext.runWithSystemAccess(async () => ({
      supplierName: (await prisma.supplier.findUniqueOrThrow({ where: { id: ctx.supplierId }, select: { supplierName: true } })).supplierName,
      customerName: (await prisma.customer.findUniqueOrThrow({ where: { id: ctx.customerId }, select: { customerName: true } })).customerName,
    }));

    // Templates: a CTS-2010 leaf by default, checked as they are written.
    const T = '/api/v1/accounting/cheque-templates';
    const template = ok<Template>(await api.post(T).send({ name: 'HDFC cheque', bankAccountId: bank.id, signatoryText: 'For E2E Retail', printAccountNumber: true }));
    expect(template).toMatchObject({ name: 'HDFC cheque', paper: 'CHEQUE', widthMm: 202, heightMm: 92, dateStyle: 'BOXES', acPayee: true, bankAccount: { id: bank.id }, layout: { date: { x: 152, y: 8 } } });
    const offLeaf = await api.post(T).send({ name: 'Narrow', widthMm: 150, layout: template.layout });
    expect(offLeaf.status).toBe(400);
    expect(messageOf(offLeaf)).toMatch(/date falls outside the cheque/);
    expect((await api.post(T).send({ name: 'Elsewhere', bankAccountId: '00000000-0000-4000-8000-000000000000' })).status).toBe(404);
    expect((await api.post(T).send({ name: 'Bad layout', layout: { date: { x: 1 } } })).status).toBe(400);
    expect(ok<Template>(await api.patch(`${T}/${template.id}`).send({ offsetXMm: 2.5, dateStyle: 'TEXT' }))).toMatchObject({ offsetXMm: 2.5, dateStyle: 'TEXT', layout: { date: { x: 152, y: 8 } } });
    const spare = ok<Template>(await api.post(T).send({ name: 'Spare' }));
    ok(await api.delete(`${T}/${spare.id}`));
    expect(ok<Template[]>(await api.get(T)).map((t) => t.name)).toEqual(['HDFC cheque']);

    const print = (body: Record<string, unknown>) => api.post(`${T}/${template.id}/print`).send(body).buffer(true).parse(binary);
    const printed = async (body: Record<string, unknown>) => {
      const res = await print(body);
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toBe('application/pdf');
      expect((res.body as Buffer).subarray(0, 4).toString('ascii')).toBe('%PDF');
      return res;
    };
    const lastPrint = (entityId: string) =>
      TenantContext.runWithSystemAccess(() => prisma.auditLog.findFirst({ where: { companyId: ctx.companyId, entityType: 'CHEQUE', entityId }, orderBy: { createdAt: 'desc' }, select: { newValues: true } }));

    // A supplier payment: its supplier, amount and date.
    const bill = ok<{ id: string }>(
      await api.post('/api/v1/supplier-bills').send({ supplierId: ctx.supplierId, shopId: ctx.shopId, billDate: today, items: [{ description: 'Civil work', accountId: accounts.repairs_maintenance, quantity: 1, unitCost: 10000, gstRate: 18 }] }),
    );
    const payment = ok<{ id: string }>(await api.post('/api/v1/supplier-payments').send({ supplierBillId: bill.id, amount: 5000, paymentDate: today, method: 'BANK' }));
    const file = await printed({ source: { type: 'SUPPLIER_PAYMENT', id: payment.id } });
    expect(file.headers['content-disposition']).toMatch(/^attachment; filename="cheque-.+\.pdf"$/);
    expect((await lastPrint(payment.id))?.newValues).toMatchObject({ template: 'HDFC cheque', payee: supplierName, amount: '5000.00', date: today, source: 'SUPPLIER_PAYMENT' });
    ok(await api.post(`/api/v1/supplier-payments/${payment.id}/reverse`).send({ reason: 'Paid twice' }));
    const reversed = await api.post(`${T}/${template.id}/print`).send({ source: { type: 'SUPPLIER_PAYMENT', id: payment.id } });
    expect(reversed.status).toBe(400);
    expect(messageOf(reversed)).toMatch(/reversed/);

    // A payment entry: the payee and date can be changed (a post-dated cheque), the amount cannot.
    const entry = ok<{ id: string }>(await api.post('/api/v1/accounting/payment-entries').send({ paymentType: 'PAY', partyId: ctx.supplierId, shopId: ctx.shopId, method: 'Bank transfer', amount: 2500, postingDate: today }));
    await printed({ source: { type: 'PAYMENT_ENTRY', id: entry.id }, payee: 'Sharma Civil Contractors', date: shift(today, 10) });
    expect((await lastPrint(entry.id))?.newValues).toMatchObject({ payee: 'Sharma Civil Contractors', amount: '2500.00', date: shift(today, 10), source: 'PAYMENT_ENTRY' });
    const mismatch = await api.post(`${T}/${template.id}/print`).send({ source: { type: 'PAYMENT_ENTRY', id: entry.id }, amount: 999 });
    expect(mismatch.status).toBe(400);
    expect(messageOf(mismatch)).toMatch(/payment's 2500\.00/);
    const receipt = ok<{ id: string }>(await api.post('/api/v1/accounting/payment-entries').send({ paymentType: 'RECEIVE', partyId: ctx.customerId, shopId: ctx.shopId, method: 'Bank transfer', amount: 100, postingDate: today }));
    const received = await api.post(`${T}/${template.id}/print`).send({ source: { type: 'PAYMENT_ENTRY', id: receipt.id } });
    expect(received.status).toBe(400);
    expect(messageOf(received)).toMatch(/payments made/);

    // Details given: all three are needed.
    await printed({ payee: 'Municipal Corporation', amount: 1234.5, date: today });
    expect((await lastPrint(template.id))?.newValues).toMatchObject({ payee: 'Municipal Corporation', amount: '1234.50' });
    const missing = await api.post(`${T}/${template.id}/print`).send({ payee: 'Municipal Corporation', amount: 10 });
    expect(missing.status).toBe(400);
    expect(messageOf(missing)).toMatch(/payee, the amount and the date/);

    // The bank guarantee register.
    const G = '/api/v1/accounting/bank-guarantees';
    const given = ok<Guarantee>(
      await api.post(G).send({
        kind: 'GIVEN',
        guaranteeNumber: 'BG/26/001',
        bankAccountId: bank.id,
        partyType: 'CUSTOMER',
        partyId: ctx.customerId,
        beneficiary: customerName,
        purpose: 'Performance guarantee',
        amount: 500000,
        issueDate: today,
        expiryDate: shift(today, 20),
        marginMoney: 50000,
        charges: 1180,
      }),
    );
    expect(given).toMatchObject({ kind: 'GIVEN', bankName: 'HDFC Bank', partyName: customerName, status: 'ACTIVE', state: 'EXPIRING', daysToExpiry: 20 });
    const incoming = {
      kind: 'RECEIVED',
      guaranteeNumber: 'SBI/BG/778',
      bankName: 'State Bank of India',
      partyType: 'SUPPLIER',
      partyId: ctx.supplierId,
      beneficiary: 'E2E Retail',
      amount: 100000,
      issueDate: shift(today, -400),
      expiryDate: shift(today, -1),
      claimExpiryDate: shift(today, 29),
    };
    const receivedBg = ok<Guarantee>(await api.post(G).send(incoming));
    expect(receivedBg).toMatchObject({ partyName: supplierName, state: 'CLAIM_PERIOD', daysToExpiry: -1 });

    const refused = async (body: Record<string, unknown>, status: number, pattern: RegExp) => {
      const res = await api.post(G).send(body);
      expect(res.status).toBe(status);
      expect(messageOf(res)).toMatch(pattern);
    };
    await refused({ ...incoming, guaranteeNumber: 'X1', bankAccountId: bank.id }, 400, /Only a guarantee given/);
    await refused({ ...incoming }, 409, /already recorded/);
    await refused({ ...incoming, guaranteeNumber: 'X2', expiryDate: shift(today, -500) }, 400, /expires before it is issued/);
    await refused({ ...incoming, guaranteeNumber: 'X3', claimExpiryDate: shift(today, -2) }, 400, /claim period ends before/);
    await refused({ ...incoming, guaranteeNumber: 'X4', marginMoney: 100001 }, 400, /margin money is more/);
    await refused({ ...incoming, guaranteeNumber: 'X5', partyId: undefined }, 400, /both the kind of party and the party/);
    await refused({ ...incoming, guaranteeNumber: 'X6', partyId: '00000000-0000-4000-8000-000000000000' }, 404, /Supplier not found/);
    await refused({ ...incoming, guaranteeNumber: 'X7', bankName: undefined }, 400, /issuing bank/);

    let register = ok<Register>(await api.get(G));
    expect(register.asOf).toBe(today);
    expect(register.rows.map((r) => r.id)).toEqual([receivedBg.id, given.id]);
    expect(register.summary).toEqual({
      given: { active: 1, activeAmount: '500000.00', expiring: 1, lapsed: 0, marginMoney: '50000.00' },
      received: { active: 1, activeAmount: '100000.00', expiring: 0, lapsed: 1, marginMoney: '0.00' },
    });
    expect(ok<Register>(await api.get(`${G}?kind=GIVEN`)).rows.map((r) => r.id)).toEqual([given.id]);
    expect(ok<Register>(await api.get(`${G}?expiringWithinDays=30`)).rows).toHaveLength(2);
    expect(ok<Register>(await api.get(`${G}?status=RELEASED`)).rows).toHaveLength(0);

    // Extended, it is no longer expiring; released and invoked, it is closed for good.
    expect(ok<Guarantee>(await api.patch(`${G}/${given.id}`).send({ expiryDate: shift(today, 200) }))).toMatchObject({ state: 'ACTIVE', daysToExpiry: 200 });
    const released = ok<Guarantee>(await api.post(`${G}/${receivedBg.id}/release`).send({ notes: 'Returned to the supplier' }));
    expect(released).toMatchObject({ status: 'RELEASED', state: 'RELEASED', closedOn: today });
    expect(released.notes).toContain('released: Returned to the supplier');
    const late = await api.patch(`${G}/${receivedBg.id}`).send({ amount: 1 });
    expect(late.status).toBe(400);
    expect(messageOf(late)).toMatch(/Only an active guarantee/);
    expect((await api.post(`${G}/${receivedBg.id}/invoke`).send({})).status).toBe(400);
    expect(ok<Guarantee>(await api.post(`${G}/${given.id}/invoke`).send({ date: today }))).toMatchObject({ status: 'INVOKED', closedOn: today });
    register = ok<Register>(await api.get(G));
    expect(register.summary.given.active + register.summary.received.active).toBe(0);
  });
});
