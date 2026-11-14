import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { gstinCheckChar } from '../src/common/utils/gstin';
import { PrismaService } from '../src/prisma/prisma.service';
import { accountBalance, activateBooks } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, grLineItem, todayDateString, uniqueCode, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

type Return = { id: string; status: string; totalValue: string; taxableValue: string; totalCgst: string; totalSgst: string; totalIgst: string; reverseCharge: boolean; items: { unitCost: string; itcEligible: boolean }[] };

const gstin = (stateAndPan: string) => `${stateAndPan}${gstinCheckChar(stateAndPan)}`;

const KEYS = ['creditors', 'stock_in_hand', 'purchase_variance', 'input_cgst', 'input_sgst', 'input_igst_rcm', 'output_igst_rcm'] as const;

/**
 * GST on returns to suppliers (accounting roadmap slice 4.2c). A return is priced as the receipt's bill priced
 * the goods: the supplier's price and the GST charged, set against the bill with its GST; posting gives the input
 * tax back (or reverses both RCM sides). Without a bill it takes the receipt's price and the item's rate. A return
 * waiting for the supplier's acknowledgement has posted nothing, and the payables check knows it.
 */
describe('GST on returns to suppliers (e2e)', () => {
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
  const asSystem = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);

  it('debits the supplier for returned goods at their billed price and GST, and gives the input tax back', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    const { accounts } = await activateBooks(app, ctx);

    /** How much each account moved during a step (debit positive), leaving out those that did not move. */
    const moved = async (step: () => Promise<unknown>) => {
      const read = async () => Object.fromEntries(await Promise.all(KEYS.map(async (k) => [k, Number(await accountBalance(app, ctx.companyId, accounts[k]))] as const)));
      const before = await read();
      await step();
      const after = await read();
      return Object.fromEntries(KEYS.map((k) => [k, Math.round((after[k] - before[k]) * 100) / 100]).filter(([, v]) => v !== 0));
    };
    const payablesMatch = async () => ok<{ checks: { key: string; ok: boolean }[] }>(await api.post('/api/v1/accounting/health/run')).checks.find((c) => c.key === 'payables_match')?.ok;

    // A Karnataka shop and supplier (CGST + SGST); a new product with no other stock, so it leaves at its receipt cost.
    await asSystem(() => prisma.shop.update({ where: { id: ctx.shopId }, data: { taxId: gstin('29AAACW1234K1Z') } }));
    const supplier = await asSystem(() => prisma.supplier.update({ where: { id: ctx.supplierId }, data: { taxId: gstin('29AABCT1332L1Z') } }));
    const newProduct = async (description: string, gstRate: number) =>
      ok<{ id: string }>(
        await api.post('/api/v1/products').send({
          productCode: uniqueCode('P'),
          description,
          uom: 'NOS',
          category: 'e2e',
          purchasePrice: 30,
          sellingPrice: 50,
          gstRate,
          plants: [{ shopId: ctx.shopId, openingStock: 0, minStockLevel: 0 }],
        }),
      ).id;
    const receipt = async (supplierName: string, productId: string, quantity: number, purchaseRate: number) => {
      const gr = ok<{ id: string; items: { id: string }[] }>(
        await api.post('/api/v1/goods-receipts').send({ grDate: today, shopId: ctx.shopId, supplierName, items: [grLineItem({ productId, storageLocationId: ctx.storageLocationId, quantity, purchaseRate })] }),
      );
      ok(await api.post(`/api/v1/goods-receipts/${gr.id}/post`));
      return gr;
    };
    const draft = (grId: string, grItemId: string, returnQty: number) =>
      api.post('/api/v1/returns/supplier').send({ shopId: ctx.shopId, returnDate: today, goodsReceiptId: grId, items: [{ goodsReceiptItemId: grItemId, returnQty, reasonCode: 'DAMAGED' }] });

    // 1. Rice received at 30, billed at the supplier's 31.50 plus 5%.
    const rice = await newProduct('Sona masoori rice', 5);
    const gr1 = await receipt(supplier.supplierName, rice, 10, 30);
    await api.patch('/api/v1/accounting/settings').send({ overBillingPercent: 5 }).expect(200);
    const bill = ok<{ id: string; totalValue: string }>(
      await api.post(`/api/v1/supplier-bills/from-gr/${gr1.id}`).send({ supplierId: supplier.id, billDate: today, lines: [{ grItemId: gr1.items[0].id, unitCost: 31.5 }] }),
    );
    expect(bill.totalValue).toBe('330.75');

    // Returning 4 of them: the draft is at the bill's price and GST, 126 + 3.15 + 3.15.
    const ret = ok<Return>(await draft(gr1.id, gr1.items[0].id, 4));
    expect(ret).toMatchObject({ taxableValue: '126', totalCgst: '3.15', totalSgst: '3.15', totalValue: '132.3', reverseCharge: false });
    expect(ret.items.map((i) => [i.unitCost, i.itcEligible])).toEqual([['31.5', true]]);

    // Submitted, nothing has posted yet, and the payables still agree with the bills.
    ok(await api.post(`/api/v1/returns/supplier/${ret.id}/submit`));
    expect(await payablesMatch()).toBe(true);

    // Acknowledged: the supplier owes back 132.30, the stock leaves at its cost of 120, the input tax is given back.
    const step1 = await moved(async () => ok(await api.post(`/api/v1/returns/supplier/${ret.id}/acknowledge`)));
    expect(step1).toEqual({ creditors: 132.3, stock_in_hand: -120, purchase_variance: -6, input_cgst: -3.15, input_sgst: -3.15 });
    const debited = await asSystem(() => prisma.supplierBillHeader.findUniqueOrThrow({ where: { id: bill.id }, select: { debitedValue: true } }));
    expect(debited.debitedValue.toFixed(2)).toBe('132.30');

    // 2. Reverse charge: an unregistered Maharashtra supplier's cotton (5%), billed with us paying the IGST.
    const transporter = await asSystem(() =>
      prisma.supplier.create({ data: { companyId: ctx.companyId, supplierCode: uniqueCode('SUP'), supplierName: `Pune Cotton ${uniqueCode('')}`, state: 'Maharashtra', email: `pune-${uniqueCode('').toLowerCase()}@e2e.local` } }),
    );
    const cotton = await newProduct('Cotton bale', 5);
    const gr2 = await receipt(transporter.supplierName, cotton, 10, 100);
    const rcmBill = ok<{ totalValue: string; totalIgst: string }>(await api.post(`/api/v1/supplier-bills/from-gr/${gr2.id}`).send({ supplierId: transporter.id, billDate: today, reverseCharge: true }));
    expect([rcmBill.totalValue, rcmBill.totalIgst]).toEqual(['1000', '50']);
    const rcmReturn = ok<Return>(await draft(gr2.id, gr2.items[0].id, 2));
    expect(rcmReturn).toMatchObject({ taxableValue: '200', totalIgst: '10', totalValue: '200', reverseCharge: true });
    ok(await api.post(`/api/v1/returns/supplier/${rcmReturn.id}/submit`));
    const step2 = await moved(async () => ok(await api.post(`/api/v1/returns/supplier/${rcmReturn.id}/acknowledge`)));
    expect(step2).toEqual({ creditors: 200, stock_in_hand: -200, input_igst_rcm: -10, output_igst_rcm: 10 });

    // 3. Not billed yet: the receipt's price, and the item's 5% from the registered supplier.
    const dal = await newProduct('Toor dal', 5);
    const gr3 = await receipt(supplier.supplierName, dal, 10, 30);
    const unbilled = ok<Return>(await draft(gr3.id, gr3.items[0].id, 10));
    expect(unbilled).toMatchObject({ taxableValue: '300', totalCgst: '7.5', totalSgst: '7.5', totalValue: '315' });

    // The return note shows its value and GST.
    const pdf = await api.get(`/api/v1/documents/goods-return/${ret.id}/pdf`);
    expect(pdf.status).toBe(200);

    // The books balance, and the supplier balances agree with the bills and returns.
    expect(await payablesMatch()).toBe(true);
    expect(ok<{ balanced: boolean }>(await api.get('/api/v1/accounting/reports/trial-balance')).balanced).toBe(true);
  });
});
