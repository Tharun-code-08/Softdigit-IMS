import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { TenantContext } from '../../src/common/tenant/tenant-context';
import { PrismaService } from '../../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from '../helpers/e2e-bootstrap';
import { authed, grLineItem, todayDateString, uniqueCode, unwrap } from '../helpers/e2e-http';
import { seedWorkflowMasterData } from '../helpers/workflow-fixture';

type Invoice = { id: string; status: string; totalValue: string; paidValue: string; creditedValue: string };

/**
 * RET-05 (#209): payments and credit notes settle invoices, never beyond what is
 * owed. A partial payment, a return whose credit note is applied to its invoice,
 * leftover credit applied to another invoice, a payment racing a return, and a
 * customer statement whose closing balance equals the open invoice balances less
 * unapplied credit.
 */
describe('RET-05 payment allocation and reconciliation (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  jest.setTimeout(120_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  const ok = <T>(res: Response, status: number): T => {
    if (res.status !== status) throw new Error(`${res.request.method} ${res.request.url} → ${res.status}: ${JSON.stringify(res.body)}`);
    return unwrap<T>(res.body);
  };
  const asSystem = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);

  it('settles invoices with payments and credit notes without over-settling, and the statement reconciles', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    const tag = uniqueCode('R5');

    const product = ok<{ id: string }>(
      await api.post('/api/v1/products').send({
        productCode: `PAY-${tag}`.slice(0, 40),
        description: `Pay item ${tag}`,
        uom: 'PCS',
        category: 'e2e',
        gstRate: 18,
        purchasePrice: 60,
        sellingPrice: 100,
        plants: [{ shopId: ctx.shopId, openingStock: 0, minStockLevel: 0 }],
      }),
      201,
    );
    const gr = ok<{ id: string }>(
      await api.post('/api/v1/goods-receipts').send({
        grDate: today,
        shopId: ctx.shopId,
        supplierName: 'RET-05 Supplier',
        items: [grLineItem({ productId: product.id, storageLocationId: ctx.storageLocationId, quantity: 50, purchaseRate: 60 })],
      }),
      201,
    );
    ok(await api.post(`/api/v1/goods-receipts/${gr.id}/post`), 201);
    const customerId = ok<{ id: string }>(
      await api.post('/api/v1/customers').send({
        customerCode: `PAY-${tag}`.slice(0, 30),
        customerName: `Pay customer ${tag}`,
        email: `pay-${tag.toLowerCase()}@e2e.local`,
        phone: '+919000000005',
        shopId: ctx.shopId,
      }),
      201,
    ).id;

    /** Sales order of `quantity` at 100 + 18% GST, confirmed and invoiced. */
    const invoiceFor = async (quantity: number) => {
      const so = ok<{ id: string; totalValue: string }>(
        await api.post('/api/v1/sales-orders').send({
          shopId: ctx.shopId,
          orderDate: today,
          customerId,
          items: [{ productId: product.id, quantity, unitPrice: 100, discountAmount: 0, taxRate: 0.18 }],
        }),
        201,
      );
      ok(await api.post(`/api/v1/sales-orders/${so.id}/confirm`), 201);
      const res = ok<{ invoice?: { id: string }; id?: string }>(
        await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId, salesOrderId: so.id, invoiceDate: today, totalValue: Number(so.totalValue) }),
        201,
      );
      return (res.invoice?.id ?? res.id) as string;
    };
    const invoice = (id: string) => asSystem(() => prisma.invoiceHeader.findUniqueOrThrow({ where: { id } })) as Promise<unknown> as Promise<Invoice>;
    const state = async (id: string) => {
      const i = await invoice(id);
      return { status: i.status, paid: Number(i.paidValue), credited: Number(i.creditedValue), open: Number(i.totalValue) - Number(i.paidValue) - Number(i.creditedValue) };
    };
    const pay = (invoiceId: string, amount: number, key?: string) => {
      const req = api.post('/api/v1/payments');
      if (key) req.set('x-idempotency-key', key);
      return req.send({ invoiceId, amount, receiptDate: today, method: 'CASH' });
    };
    const returnOne = async (invoiceId: string) => {
      const ret = ok<{ id: string }>(
        await api.post('/api/v1/returns/customer').send({
          shopId: ctx.shopId,
          returnDate: today,
          customerId,
          invoiceId,
          reason: 'Defective',
          items: [{ productId: product.id, quantity: 1, unitPrice: 100 }],
        }),
        201,
      );
      return ret.id;
    };
    const creditNoteOf = (returnId: string) => asSystem(() => prisma.creditNote.findUniqueOrThrow({ where: { returnId } }));

    // ── Invoice A (2 × 118 = 236): part-paid 100, replay is idempotent ──────
    const A = await invoiceFor(2);
    expect(await state(A)).toMatchObject({ paid: 0, open: 236 });
    const first = ok<{ id: string }>(await pay(A, 100, `pay-${tag}`), 201);
    const replay = ok<{ id: string }>(await pay(A, 100, `pay-${tag}`), 201);
    expect(replay.id).toBe(first.id);
    expect(await state(A)).toEqual({ status: 'PARTIALLY_PAID', paid: 100, credited: 0, open: 136 });

    // ── Return 1 against A: its 118 credit note settles A's balance ─────────
    const r1 = await returnOne(A);
    ok(await api.post(`/api/v1/returns/customer/${r1}/post`), 201);
    expect(await state(A)).toEqual({ status: 'PARTIALLY_PAID', paid: 100, credited: 118, open: 18 });
    expect(await creditNoteOf(r1)).toMatchObject({ status: 'APPLIED' });
    expect(Number((await creditNoteOf(r1)).appliedAmt)).toBe(118);

    // A payment above the open balance is refused; paying it exactly settles A.
    expect((await pay(A, 20)).status).toBe(400);
    ok(await pay(A, 18), 201);
    expect(await state(A)).toEqual({ status: 'PAID', paid: 118, credited: 118, open: 0 });

    // ── Return the second unit: A owes nothing, so the credit stays unapplied ─
    const r2 = await returnOne(A);
    ok(await api.post(`/api/v1/returns/customer/${r2}/post`), 201);
    expect(await state(A)).toMatchObject({ credited: 118, open: 0 });
    const cn2 = await creditNoteOf(r2);
    expect([cn2.status, Number(cn2.amount), Number(cn2.appliedAmt)]).toEqual(['ISSUED', 118, 0]);

    // ── Apply the leftover credit to invoice B (1 × 118) ────────────────────
    const B = await invoiceFor(1);
    const applied = ok<{ applied: string; invoice: { status: string; balanceDue: string } }>(
      await api.post(`/api/v1/returns/credit-notes/${cn2.id}/apply`).send({ invoiceId: B, amount: 50 }),
      201,
    );
    expect([Number(applied.applied), applied.invoice.status, Number(applied.invoice.balanceDue)]).toEqual([50, 'PARTIALLY_PAID', 68]);
    // More than is left on the note, or applying to a settled invoice, is refused.
    expect((await api.post(`/api/v1/returns/credit-notes/${cn2.id}/apply`).send({ invoiceId: B, amount: 100 })).status).toBe(400);
    expect((await api.post(`/api/v1/returns/credit-notes/${cn2.id}/apply`).send({ invoiceId: A })).status).toBe(400);
    ok(await api.post(`/api/v1/returns/credit-notes/${cn2.id}/apply`).send({ invoiceId: B }), 201);
    expect(await state(B)).toEqual({ status: 'PAID', paid: 0, credited: 118, open: 0 });
    expect(await creditNoteOf(r2)).toMatchObject({ status: 'APPLIED' });
    // A fully applied note has nothing left to apply.
    const C0 = await invoiceFor(1);
    expect((await api.post(`/api/v1/returns/credit-notes/${cn2.id}/apply`).send({ invoiceId: C0 })).status).toBe(400);
    ok(await pay(C0, 118), 201);

    // ── A full payment racing a return against invoice C never over-settles ─
    const C = await invoiceFor(1);
    const r3 = await returnOne(C);
    const [payRes, postRes] = await Promise.all([pay(C, 118), api.post(`/api/v1/returns/customer/${r3}/post`)]);
    expect([201, 400, 409]).toContain(payRes.status);
    expect([201, 409]).toContain(postRes.status);
    const c = await state(C);
    expect(c.open).toBeGreaterThanOrEqual(0);
    expect(c.paid + c.credited).toBeLessThanOrEqual(118);
    const receipts = await asSystem(() => prisma.paymentReceipt.findMany({ where: { invoiceId: C } }));
    expect(receipts.reduce((s, r) => s + Number(r.amount), 0)).toBe(c.paid);
    const cn3 = await asSystem(() => prisma.creditNote.findUnique({ where: { returnId: r3 } }));
    expect(Number(cn3?.appliedAmt ?? 0)).toBe(c.credited);

    // ── Statement: closing = open invoice balances − unapplied credit ───────
    const invoices = await asSystem(() => prisma.invoiceHeader.findMany({ where: { customerId } }));
    const credits = await asSystem(() => prisma.creditNote.findMany({ where: { customerId } }));
    const openTotal = invoices.reduce((s, i) => s + Number(i.totalValue) - Number(i.paidValue) - Number(i.creditedValue), 0);
    const unapplied = credits.reduce((s, n) => s + Number(n.amount) - Number(n.appliedAmt), 0);
    const statement = ok<{ openingBalance: number; closingBalance: number; entries: Array<{ type: string }> }>(
      await api.get(`/api/v1/statements/customers/${customerId}`).query({ shop_id: ctx.shopId, date_from: today, date_to: today }),
      200,
    );
    expect(statement.openingBalance).toBe(0);
    expect(statement.closingBalance).toBe(Math.round((openTotal - unapplied) * 100) / 100);
    // Each return is credited once, through its credit note.
    expect(statement.entries.filter((e) => e.type === 'CREDIT_NOTE')).toHaveLength(credits.length);
    expect(statement.entries.some((e) => e.type === 'RETURN')).toBe(false);
  });
});
