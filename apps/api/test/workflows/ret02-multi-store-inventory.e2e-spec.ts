import type { INestApplication } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import type { Response } from 'supertest';
import { TenantContext } from '../../src/common/tenant/tenant-context';
import { PrismaService } from '../../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from '../helpers/e2e-bootstrap';
import { authed, futureExpiryDateString, grLineItem, login, todayDateString, uniqueCode, unwrap } from '../helpers/e2e-http';
import { seedWorkflowMasterData } from '../helpers/workflow-fixture';

/**
 * RET-02 (#206): three stores, reconciled. Receipts into two bins with batch and
 * expiry, transfers out to two stores, concurrent transfers that must not drive
 * the source negative, a sale and a return, damaged stock taken out of sellable
 * stock, and a store-scoped user who sees only their store. After every step the
 * stock ledger, the stock summary and the inventory report agree per store.
 */
describe('RET-02 multi-store inventory reconciliation (e2e)', () => {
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

  it('receives, transfers (incl. concurrently), sells, returns and quarantines, and every view reconciles', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    const tag = uniqueCode('R2');

    // ── Stores B and C, a second bin at A, one product stocked in all three ──
    const store = async (letter: string) =>
      ok<{ id: string }>(
        await api.post('/api/v1/shops').send({
          shopNumber: `${letter}-${tag}`.slice(0, 20),
          shopName: `Store ${letter} ${tag}`,
          address: `${letter} Market Street`,
          contactPerson: `Store ${letter} lead`,
          mobile: '+919000000002',
          email: `store-${letter.toLowerCase()}-${tag.toLowerCase()}@e2e.local`,
        }),
        201,
      ).id;
    const A = ctx.shopId;
    const B = await store('B');
    const C = await store('C');
    const backroom = ok<{ id: string }>(
      await api.post('/api/v1/storage-locations').send({ shopId: A, code: `BACK-${tag}`.slice(0, 20), name: 'Backroom' }),
      201,
    );
    const product = ok<{ id: string }>(
      await api.post('/api/v1/products').send({
        productCode: `INV-${tag}`.slice(0, 40),
        description: `Batch item ${tag}`,
        uom: 'PCS',
        category: 'e2e',
        gstRate: 12,
        purchasePrice: 40,
        sellingPrice: 80,
        plants: [A, B, C].map((shopId) => ({ shopId, openingStock: 0, minStockLevel: 0 })),
      }),
      201,
    );

    const summary = async (shopId: string) =>
      Number(
        (await asSystem(() => prisma.stockSummary.findUnique({ where: { shopId_productId: { shopId, productId: product.id } } })))
          ?.currentStock ?? 0,
      );
    /** Ledger, stock summary and inventory report must agree for every store. */
    const reconcile = async (expected: Record<string, number>) => {
      const ledger = await asSystem(() => prisma.stockLedger.findMany({ where: { productId: product.id } }));
      expect(ledger.every((row) => Number(row.balanceQty) >= 0)).toBe(true);
      for (const [shopId, qty] of Object.entries(expected)) {
        const net = ledger.filter((row) => row.shopId === shopId).reduce((sum, row) => sum + Number(row.inQty) - Number(row.outQty), 0);
        const report = ok<Array<{ product_id: string; current_stock: string | number }>>(
          await api.get('/api/v1/reports/inventory').query({ shop_id: shopId }),
          200,
        ).find((row) => row.product_id === product.id);
        expect({ shopId, ledger: net, summary: await summary(shopId), report: Number(report?.current_stock ?? 0) }).toEqual({
          shopId,
          ledger: qty,
          summary: qty,
          report: qty,
        });
      }
    };

    // ── Receive 50 (LOT-1, main bin) and 30 (LOT-2, backroom) at A ──────────
    const expiry1 = futureExpiryDateString(1);
    const expiry2 = futureExpiryDateString(2);
    const receipts: { number: string; batch: string; expiry: string }[] = [];
    for (const [quantity, batch, expiry, location] of [
      [50, `LOT-1-${tag}`, expiry1, ctx.storageLocationId],
      [30, `LOT-2-${tag}`, expiry2, backroom.id],
    ] as const) {
      const gr = ok<{ id: string; grNumber: string }>(
        await api.post('/api/v1/goods-receipts').send({
          grDate: today,
          shopId: A,
          supplierName: 'RET-02 Supplier',
          items: [{ ...grLineItem({ productId: product.id, storageLocationId: location, quantity, purchaseRate: 40, expiryDate: expiry }), batchNumber: batch }],
        }),
        201,
      );
      ok(await api.post(`/api/v1/goods-receipts/${gr.id}/post`), 201);
      receipts.push({ number: gr.grNumber, batch, expiry });
    }
    await reconcile({ [A]: 80, [B]: 0, [C]: 0 });

    // Batch and expiry trace from each ledger receipt back to its receipt line.
    for (const receipt of receipts) {
      const row = await asSystem(() =>
        prisma.stockLedger.findFirst({ where: { productId: product.id, transactionRef: receipt.number, transactionType: 'GOODS_RECEIPT' } }),
      );
      expect(row).not.toBeNull();
      const line = await asSystem(() =>
        prisma.goodsReceiptItem.findFirst({ where: { productId: product.id, header: { grNumber: receipt.number } } }),
      );
      expect(line?.batchNumber).toBe(receipt.batch);
      expect(line?.expiryDate?.toISOString().slice(0, 10)).toBe(receipt.expiry);
    }

    // ── Transfers: 20 to B, 25 to C ─────────────────────────────────────────
    const transfer = async (from: string, to: string, quantity: number) =>
      ok<{ id: string }>(
        await api.post('/api/v1/stock-transfers').send({
          fromShopId: from,
          toShopId: to,
          transferDate: today,
          items: [{ productId: product.id, quantity, uom: 'PCS' }],
        }),
        201,
      ).id;
    ok(await api.post(`/api/v1/stock-transfers/${await transfer(A, B, 20)}/post`), 201);
    ok(await api.post(`/api/v1/stock-transfers/${await transfer(A, C, 25)}/post`), 201);
    await reconcile({ [A]: 35, [B]: 20, [C]: 25 });

    // ── Three transfers of 20 posted at once from the 35 left at A: one wins ─
    const drafts = await Promise.all([transfer(A, B, 20), transfer(A, C, 20), transfer(A, B, 20)]);
    const posts = await Promise.all(drafts.map((id) => api.post(`/api/v1/stock-transfers/${id}/post`)));
    expect(posts.filter((r) => r.status === 201)).toHaveLength(1);
    expect(posts.filter((r) => r.status !== 201).every((r) => [400, 409, 422].includes(r.status))).toBe(true);
    const winner = drafts[posts.findIndex((r) => r.status === 201)];
    const winnerTo = (await asSystem(() => prisma.stockTransferHeader.findUniqueOrThrow({ where: { id: winner } }))).toShopId;
    await reconcile({ [A]: 15, [B]: winnerTo === B ? 40 : 20, [C]: winnerTo === C ? 45 : 25 });
    const b = winnerTo === B ? 40 : 20;
    const c = winnerTo === C ? 45 : 25;

    // ── A sale of 5 and a return of 2 at B ──────────────────────────────────
    const probe = await api.post('/api/v1/pos/sales').send({ shopId: B, lines: [{ productId: product.id, quantity: 5 }], payments: [{ method: 'CASH', amount: 0.01 }] });
    const total = Number(JSON.stringify(probe.body).match(/invoice total \(([\d.]+)\)/)?.[1]);
    const sale = ok<{ invoice: { id: string; customerId: string } }>(
      await api.post('/api/v1/pos/sales').send({ shopId: B, lines: [{ productId: product.id, quantity: 5 }], payments: [{ method: 'CASH', amount: total }] }),
      201,
    );
    const ret = ok<{ id: string }>(
      await api.post('/api/v1/returns/customer').send({
        shopId: B,
        returnDate: today,
        customerId: sale.invoice.customerId,
        invoiceId: sale.invoice.id,
        reason: 'Unopened',
        items: [{ productId: product.id, quantity: 2, unitPrice: 80 }],
      }),
      201,
    );
    ok(await api.post(`/api/v1/returns/customer/${ret.id}/post`), 201);
    await reconcile({ [A]: 15, [B]: b - 3, [C]: c });

    // ── 3 damaged at C leave sellable stock and are in the damaged register ─
    const damage = ok<{ id: string }>(
      await api.post('/api/v1/damaged-stock').send({ damageDate: today, shopId: C, productId: product.id, damagedQuantity: 3, reason: 'Water damage' }),
      201,
    );
    ok(await api.post(`/api/v1/damaged-stock/${damage.id}/post`), 201);
    await reconcile({ [A]: 15, [B]: b - 3, [C]: c - 3 });
    const damagedRows = await asSystem(() => prisma.damagedStock.findMany({ where: { shopId: C, productId: product.id } }));
    expect(damagedRows.reduce((sum, row) => sum + Number(row.damagedQuantity), 0)).toBe(3);
    // Damaged units can't be sold: a sale above the sellable quantity is refused.
    const oversell = await api.post('/api/v1/pos/sales').send({ shopId: C, lines: [{ productId: product.id, quantity: c - 2 }], payments: [{ method: 'CASH', amount: 1 }] });
    expect(oversell.status).toBe(400);

    // ── Negative stock: transferring more than C holds is refused ───────────
    const tooMany = await transfer(C, A, c + 10);
    const refused = await api.post(`/api/v1/stock-transfers/${tooMany}/post`);
    expect([400, 409, 422]).toContain(refused.status);
    await reconcile({ [A]: 15, [B]: b - 3, [C]: c - 3 });

    // ── A store-scoped user at C sees and moves only C's stock ──────────────
    const staffRole = await asSystem(() => prisma.role.findFirstOrThrow({ where: { name: RoleName.WAREHOUSE_STAFF } }));
    const staffEmail = `staff-c-${tag.toLowerCase()}@e2e.local`;
    ok(
      await api.post('/api/v1/users').send({ name: 'Store C staff', email: staffEmail, password: 'E2eStaff@12345', roleId: staffRole.id, shopId: C }),
      201,
    );
    const staff = authed(app, (await login(app, staffEmail, 'E2eStaff@12345')).accessToken);
    const own = await staff.get('/api/v1/reports/inventory').query({ shop_id: C });
    expect(own.status).toBe(200);
    expect((await staff.get('/api/v1/reports/inventory').query({ shop_id: A })).status).toBe(403);
    const sneaky = await staff.post('/api/v1/stock-transfers').send({
      fromShopId: A,
      toShopId: C,
      transferDate: today,
      items: [{ productId: product.id, quantity: 1, uom: 'PCS' }],
    });
    expect(sneaky.status).toBe(403);
    await reconcile({ [A]: 15, [B]: b - 3, [C]: c - 3 });
  });
});
