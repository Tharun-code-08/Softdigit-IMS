import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { ConfigDraftService } from '../src/common/config/config-draft.service';
import { ConfigPublishService } from '../src/common/config/config-publish.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, grLineItem, todayDateString, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

type Line = { accountCode: string; shopId: string | null; partyId: string | null; debit: string; credit: string; detail: string };
type Section = { key: string; lines: Line[]; total: { debit: string; credit: string }; entries: { id: string; status: string }[]; locked: boolean };
type Proposal = {
  sections: Section[];
  unvaluedStock: { productId: string; quantity: string; suggestedUnitCost: string }[];
  unattributedReturns: { returnNumber: string; amount: string }[];
  temporaryOpening: { accountId: string; balance: string };
  pendingOpenings: number;
};

/**
 * The opening-balance tool (accounting roadmap slice 1.5b): it proposes stock,
 * customer and supplier balances and goods received but not billed from the
 * documents in the system, writes them as OPENING drafts against Temporary
 * Opening, balances the rest to capital, and values stock that has none.
 */
describe('Opening balances (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  jest.setTimeout(180_000);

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

  it('proposes, drafts, posts and balances the opening position, then values unvalued stock', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    await app.get(ConfigDraftService).create({ companyId: ctx.companyId, moduleKey: 'accounting', enabled: true, actorId: ctx.user.id });
    await app.get(ConfigPublishService).publish({ companyId: ctx.companyId, expectedBaseVersion: 0, actorId: ctx.user.id });
    const api = authed(app, ctx.token);
    const today = todayDateString();
    ok(await api.post('/api/v1/accounting/setup').send({}), 201);
    const supplier = await asSystem(() => prisma.supplier.findUniqueOrThrow({ where: { id: ctx.supplierId } }));

    // Goods receipt 1 (10 × 30), billed, 100 paid: 200 owed to the supplier.
    const receipt = async (quantity: number, purchaseRate: number) => {
      const gr = ok<{ id: string }>(
        await api.post('/api/v1/goods-receipts').send({
          grDate: today,
          shopId: ctx.shopId,
          supplierName: supplier.supplierName,
          items: [grLineItem({ productId: ctx.productId, storageLocationId: ctx.storageLocationId, quantity, purchaseRate })],
        }),
        201,
      );
      ok(await api.post(`/api/v1/goods-receipts/${gr.id}/post`), 201);
      return gr.id;
    };
    const billed = await receipt(10, 30);
    const bill = ok<{ id: string }>(await api.post(`/api/v1/supplier-bills/from-gr/${billed}`).send({ supplierId: ctx.supplierId, billDate: today }), 201);
    ok(await api.post('/api/v1/supplier-payments').send({ supplierBillId: bill.id, amount: 100, paymentDate: today, method: 'BANK' }), 201);
    // Goods receipt 2 (5 × 40), not billed.
    const unbilled = await receipt(5, 40);

    // An invoice of 250 with 50 received, and an unapplied credit note of 30: the customer owes 170.
    const invoice = ok<{ id: string }>(await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, totalValue: 250 }), 201);
    ok(await api.post('/api/v1/payments').send({ invoiceId: invoice.id, amount: 50 }), 201);
    await asSystem(async () => {
      await prisma.creditNote.create({ data: { creditNumber: `CN-OPEN-${Date.now()}`, creditDate: new Date(), shopId: ctx.shopId, customerId: ctx.customerId, status: 'ISSUED', amount: 30 } });
      const ret = (n: string, total: number, supplierId: string | null, goodsReceiptId: string) =>
        prisma.supplierReturn.create({
          data: { returnNumber: `SR-OPEN-${n}-${Date.now()}`, returnDate: new Date(), shopId: ctx.shopId, supplierName: supplier.supplierName, supplierId, goodsReceiptId, status: 'POSTED', totalValue: total },
        });
      await ret('billed', 20, ctx.supplierId, billed); // reduces what is owed
      await ret('unbilled', 40, ctx.supplierId, unbilled); // owed back by the supplier too (the bill will credit them in full): 200 − 20 − 40 = 140
      await ret('anon', 15, null, billed); // no supplier recorded: reported, not opened
    });

    // A second product with stock but no value.
    const bare = ok<{ id: string }>(
      await api.post('/api/v1/products').send({
        productCode: `SKU-BARE-${Date.now()}`.slice(0, 40),
        description: 'Unvalued widget',
        uom: 'PCS',
        category: 'e2e',
        purchasePrice: 0,
        sellingPrice: 5,
        plants: [{ shopId: ctx.shopId, openingStock: 0, minStockLevel: 0 }],
      }),
      201,
    );
    // Stock written by code from before movements carried a value (value null).
    await asSystem(() =>
      prisma.stockLedger.create({
        data: { transactionType: 'OPENING', transactionRef: 'E2E-LEGACY', transactionDate: new Date(), shopId: ctx.shopId, productId: bare.id, inQty: 4, balanceQty: 0 },
      }),
    );

    const proposal = async () => ok<Proposal>(await api.get('/api/v1/accounting/opening-balances'), 200);
    const section = (p: Proposal, key: string) => p.sections.find((s) => s.key === key)!;
    let p = await proposal();
    expect(section(p, 'STOCK').lines).toEqual([expect.objectContaining({ accountCode: '1161', shopId: ctx.shopId, debit: '500.00', credit: '0.00' })]);
    expect(section(p, 'RECEIVABLES').lines).toEqual([expect.objectContaining({ partyId: ctx.customerId, debit: '170.00', credit: '0.00' })]);
    expect(section(p, 'RECEIVABLES').lines[0].detail).toContain('unapplied credit 30.00');
    expect(section(p, 'PAYABLES').lines).toEqual([expect.objectContaining({ partyId: ctx.supplierId, debit: '0.00', credit: '140.00' })]);
    expect(section(p, 'RECEIVED_NOT_BILLED').lines).toEqual([expect.objectContaining({ accountCode: '2121', debit: '0.00', credit: '200.00' })]);
    expect(p.unattributedReturns).toEqual([expect.objectContaining({ amount: '15.00' })]);
    expect(p.unvaluedStock).toEqual([expect.objectContaining({ productId: bare.id, quantity: '4' })]);

    // Confirm the unit cost of the unvalued stock: the stock section grows by 4 × 12.50.
    expect((await api.post('/api/v1/accounting/opening-balances/unit-cost').send({ shopId: ctx.shopId, productId: ctx.productId, unitCost: 1 })).status).toBe(409);
    ok(await api.post('/api/v1/accounting/opening-balances/unit-cost').send({ shopId: ctx.shopId, productId: bare.id, unitCost: 12.5 }), 201);
    const summary = await asSystem(() => prisma.stockSummary.findUniqueOrThrow({ where: { shopId_productId: { shopId: ctx.shopId, productId: bare.id } } }));
    expect({ qty: summary.currentStock.toString(), value: summary.stockValue.toFixed(2) }).toEqual({ qty: '4', value: '50.00' });
    p = await proposal();
    expect(p.unvaluedStock).toEqual([]);
    expect(section(p, 'STOCK').total.debit).toBe('550.00');

    // Activation asks about every balance the books do not hold yet.
    type Gaps = { checks: { key: string; ok: boolean; gaps?: { key: string; expected: string | null; inBooks: string | null }[] }[] };
    const openingCheck = async () => ok<Gaps>(await api.get('/api/v1/accounting/readiness'), 200).checks.find((c) => c.key === 'opening_balances')!;
    expect(await openingCheck()).toMatchObject({
      ok: false,
      gaps: [
        { key: 'STOCK', expected: '550.00', inBooks: '0.00' },
        { key: 'RECEIVABLES', expected: '170.00', inBooks: '0.00' },
        { key: 'PAYABLES', expected: '140.00', inBooks: '0.00' },
        { key: 'RECEIVED_NOT_BILLED', expected: '200.00', inBooks: '0.00' },
        { key: 'CASH_AND_BANK', expected: null, inBooks: null },
      ],
    });

    // Drafting twice replaces the first drafts; nothing is posted yet.
    type Drafts = { created: { section: string; id: string }[]; skipped: { section: string }[] };
    const first = ok<Drafts>(await api.post('/api/v1/accounting/opening-balances/drafts').send({}), 201);
    expect(first.created.map((c) => c.section).sort()).toEqual(['PAYABLES', 'RECEIVABLES', 'RECEIVED_NOT_BILLED', 'STOCK']);
    const second = ok<Drafts>(await api.post('/api/v1/accounting/opening-balances/drafts').send({}), 201);
    expect(second.created).toHaveLength(4);
    const remaining = await asSystem(() => prisma.journalEntry.count({ where: { companyId: ctx.companyId, generatedBy: { startsWith: 'OPENING:' } } }));
    expect(remaining).toBe(4);
    expect((await proposal()).pendingOpenings).toBe(4);
    // Balancing to capital waits until the drafts are posted.
    const accounts = ok<{ id: string; templateKey: string | null }[]>(await api.get('/api/v1/accounting/accounts'), 200);
    const acc = Object.fromEntries(accounts.filter((a) => a.templateKey).map((a) => [a.templateKey!, a.id]));
    expect((await api.post('/api/v1/accounting/opening-balances/close-temporary').send({ equityAccountId: acc.owners_capital })).status).toBe(409);

    for (const entry of second.created) ok(await api.post(`/api/v1/accounting/journal-entries/${entry.id}/submit`).send({}), 201);
    p = await proposal();
    // Temporary Opening holds the other side of every opening: 550 + 170 − 140 − 200 = 380 Cr.
    expect(p.temporaryOpening.balance).toBe('-380.00');
    expect(p.sections.every((s) => s.locked)).toBe(true);
    const again = ok<Drafts>(await api.post('/api/v1/accounting/opening-balances/drafts').send({ sections: ['STOCK'] }), 201);
    expect(again).toEqual({ created: [], skipped: [expect.objectContaining({ section: 'STOCK' })] });

    // The difference goes to capital; an income account is refused.
    expect((await api.post('/api/v1/accounting/opening-balances/close-temporary').send({ equityAccountId: acc.sales })).status).toBe(400);
    const closing = ok<{ id: string; totalDebit: string }>(await api.post('/api/v1/accounting/opening-balances/close-temporary').send({ equityAccountId: acc.owners_capital }), 201);
    expect(closing.totalDebit).toBe('380.00');
    ok(await api.post(`/api/v1/accounting/journal-entries/${closing.id}/submit`).send({}), 201);
    expect((await proposal()).temporaryOpening.balance).toBe('0.00');
    const readiness = ok<{ checks: { key: string; ok: boolean }[] }>(await api.get('/api/v1/accounting/readiness'), 200);
    expect(readiness.checks.find((c) => c.key === 'temporary_opening_cleared')?.ok).toBe(true);
    // Everything the system knows about is in; only cash and bank were never entered.
    expect((await openingCheck()).gaps).toEqual([{ key: 'CASH_AND_BANK', expected: null, inBooks: null }]);

    // The trial balance agrees with the stock and the documents.
    const tb = ok<{ balanced: boolean; rows: { code: string; closing: { debit: string; credit: string } }[] }>(
      await api.get('/api/v1/accounting/reports/trial-balance'),
      200,
    );
    expect(tb.balanced).toBe(true);
    const closingOf = (code: string) => tb.rows.find((r) => r.code === code)?.closing;
    expect(closingOf('1161')).toEqual({ debit: '550.00', credit: '0.00' });
    expect(closingOf('2121')).toEqual({ debit: '0.00', credit: '200.00' });
    expect(closingOf('1401')).toEqual({ debit: '0.00', credit: '0.00' });

    // Read-only for someone without accounting:post; nothing after activation.
    ok(await api.patch('/api/v1/accounting/settings').send({ pan: 'AAACW1234K' }), 200);
    const bankGroup = accounts.find((a) => a.templateKey === 'bank_accounts')!;
    ok(await api.post('/api/v1/accounting/accounts').send({ parentId: bankGroup.id, code: '1121', name: 'Bank', accountType: 'BANK' }), 201);
    ok(await api.post('/api/v1/accounting/activate').send({}), 201);
    expect((await api.post('/api/v1/accounting/opening-balances/drafts').send({})).status).toBe(409);
    expect((await api.post('/api/v1/accounting/opening-balances/unit-cost').send({ shopId: ctx.shopId, productId: bare.id, unitCost: 1 })).status).toBe(409);
  });
});
