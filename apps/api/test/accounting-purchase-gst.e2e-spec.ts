import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { gstinCheckChar } from '../src/common/utils/gstin';
import { PrismaService } from '../src/prisma/prisma.service';
import { accountBalance, activateBooks } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, grLineItem, todayDateString, uniqueCode, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

type BillItem = { productId: string | null; hsnCode: string | null; gstRate: string; taxableValue: string; itcEligible: boolean; lineValue: string };
type Bill = {
  id: string;
  billNumber: string;
  totalValue: string;
  taxableValue: string;
  totalCgst: string;
  totalSgst: string;
  totalIgst: string;
  totalCess: string;
  varianceAmount: string;
  reverseCharge: boolean;
  taxTemplateId: string | null;
  items: BillItem[];
};
type Preview = {
  supplier: { registered: boolean };
  supplyType: string;
  lines: { grItemId: string; gstRate: string; rateSource: string; taxableValue: string }[];
  totals: { taxableValue: string; totalValue: string; totalCgst: string; totalCess: string };
  receiptValue: string;
  overBilling: { message: string } | null;
  blockedTax: string;
  reverseChargeTax: string;
};

const gstin = (stateAndPan: string) => `${stateAndPan}${gstinCheckChar(stateAndPan)}`;

const KEYS = [
  'stock_received_not_billed',
  'purchase_variance',
  'creditors',
  'input_cgst',
  'input_sgst',
  'input_igst',
  'input_cess',
  'input_cgst_rcm',
  'input_sgst_rcm',
  'output_cgst_rcm',
  'output_sgst_rcm',
  'legal_professional',
  'misc_expenses',
] as const;

/**
 * Purchase GST (accounting roadmap slice 4.2a). Bills from goods receipts carry the GST the supplier
 * charged: given per line, else the product's HSN code rate, else its own rate, when the supplier has
 * a GSTIN. A line whose input tax cannot be claimed (blocked credit) carries the tax as cost. A
 * reverse-charge bill owes the supplier the value before GST, with the tax on the Input and Output
 * RCM accounts.
 */
describe('Purchase GST (e2e)', () => {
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

  it('bills goods receipts and services with GST, blocked credit and reverse charge', async () => {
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

    // The shop is registered in Karnataka (29). Suppliers: one in Karnataka, one in Maharashtra (27), one unregistered.
    await asSystem(() => prisma.shop.update({ where: { id: ctx.shopId }, data: { taxId: gstin('29AAACW1234K1Z') } }));
    const inState = await asSystem(() => prisma.supplier.update({ where: { id: ctx.supplierId }, data: { taxId: gstin('29AABCT1332L1Z') } }));
    const newSupplier = (name: string, taxId: string | null) =>
      asSystem(() => prisma.supplier.create({ data: { companyId: ctx.companyId, supplierCode: uniqueCode('SUP'), supplierName: `${name} ${uniqueCode('')}`, taxId } }));
    const outOfState = await newSupplier('Pune Mills', gstin('27AAGCP4567M1Z'));
    const unregistered = await newSupplier('Village Farm', null);

    // Rice is 5% (its own rate); a car's HSN code 8703 carries 28% plus 12% and 100 a unit cess.
    await asSystem(() => prisma.product.update({ where: { id: ctx.productId }, data: { gstRate: 5 } }));
    const carRate = ok<{ id: string }>(await api.post('/api/v1/accounting/tax/item-tax-templates').send({ name: 'GST 28% + cess', gstRate: 28, cessRate: 12, cessPerUnit: 100 }));
    ok(await api.post('/api/v1/accounting/tax/hsn-codes').send({ code: '8703', itemTaxTemplateId: carRate.id }));
    const car = ok<{ id: string }>(
      await api.post('/api/v1/products').send({
        productCode: uniqueCode('CAR'),
        description: 'Delivery van',
        uom: 'NOS',
        category: 'e2e',
        purchasePrice: 400000,
        sellingPrice: 450000,
        hsnCode: '87032291',
        gstRate: 18,
        plants: [{ shopId: ctx.shopId, openingStock: 0, minStockLevel: 0 }],
      }),
    ).id;

    const receipt = async (supplierName: string, lines: { productId: string; quantity: number; purchaseRate: number }[]) => {
      const gr = ok<{ id: string; items: { id: string; productId: string }[] }>(
        await api.post('/api/v1/goods-receipts').send({
          grDate: today,
          shopId: ctx.shopId,
          supplierName,
          items: lines.map((l) => grLineItem({ ...l, storageLocationId: ctx.storageLocationId })),
        }),
      );
      ok(await api.post(`/api/v1/goods-receipts/${gr.id}/post`));
      return gr;
    };

    // 1. A Karnataka supplier's bill: rice at 5% (the product's rate) and the van at 28% + cess (its HSN code's).
    const gr1 = await receipt(inState.supplierName, [
      { productId: ctx.productId, quantity: 10, purchaseRate: 30 },
      { productId: car, quantity: 1, purchaseRate: 400000 },
    ]);
    const rice1 = gr1.items.find((i) => i.productId === ctx.productId)!.id;
    const van1 = gr1.items.find((i) => i.productId === car)!.id;
    const preview = ok<Preview>(await api.post(`/api/v1/supplier-bills/from-gr/${gr1.id}/preview`).send({ supplierId: inState.id }));
    expect(preview.supplier.registered).toBe(true);
    expect(preview.supplyType).toBe('INTRA_STATE');
    expect(Object.fromEntries(preview.lines.map((l) => [l.grItemId, [Number(l.gstRate), l.rateSource]]))).toEqual({ [rice1]: [5, 'PRODUCT'], [van1]: [28, 'HSN'] });
    expect([preview.totals.taxableValue, preview.totals.totalCgst, preview.totals.totalCess, preview.totals.totalValue].map(Number)).toEqual([400300, 56007.5, 48100, 560415]);

    // The supplier's rice price is 31.50, and the van's credit is blocked (motor vehicles). Over-billing is judged
    // before GST: 400,315 against the receipt's 400,300 is refused with no allowance, whatever the GST adds.
    const billBody = {
      supplierId: inState.id,
      billDate: today,
      supplierInvoiceNumber: 'KT/2026/118',
      lines: [
        { grItemId: rice1, unitCost: 31.5 },
        { grItemId: van1, itcEligible: false },
      ],
    };
    const refused = ok<Preview>(await api.post(`/api/v1/supplier-bills/from-gr/${gr1.id}/preview`).send(billBody));
    expect(refused.overBilling?.message).toMatch(/400315\.00 before GST, more than the receipt's 400300\.00/);
    expect((await api.post(`/api/v1/supplier-bills/from-gr/${gr1.id}`).send(billBody)).status).toBe(400);
    await api.patch('/api/v1/accounting/settings').send({ overBillingPercent: 1 }).expect(200);

    let bill1!: Bill;
    const step1 = await moved(async () => {
      bill1 = ok<Bill>(await api.post(`/api/v1/supplier-bills/from-gr/${gr1.id}`).send(billBody));
    });
    expect(bill1).toMatchObject({ taxableValue: '400315', totalCgst: '56007.88', totalSgst: '56007.87', totalCess: '48100', totalValue: '560430.75', varianceAmount: '15', reverseCharge: false });
    expect(bill1.taxTemplateId).toEqual(expect.any(String));
    expect(Object.fromEntries(bill1.items.map((i) => [i.productId, [i.hsnCode, Number(i.gstRate), i.itcEligible]]))).toEqual({
      [ctx.productId]: [null, 5, true],
      [car]: ['87032291', 28, false],
    });
    // The receipt is cleared at its value; the price difference and the van's 1,60,100 tax are costs.
    expect(step1).toEqual({ stock_received_not_billed: 400300, purchase_variance: 160115, input_cgst: 7.88, input_sgst: 7.87, creditors: -560430.75 });

    // 2. A Maharashtra supplier: IGST.
    const gr2 = await receipt(outOfState.supplierName, [{ productId: ctx.productId, quantity: 10, purchaseRate: 30 }]);
    let bill2!: Bill;
    const step2 = await moved(async () => {
      bill2 = ok<Bill>(await api.post(`/api/v1/supplier-bills/from-gr/${gr2.id}`).send({ supplierId: outOfState.id }));
    });
    expect(bill2).toMatchObject({ totalIgst: '15', totalCgst: '0', totalValue: '315' });
    expect(step2).toEqual({ stock_received_not_billed: 300, input_igst: 15, creditors: -315 });

    // 3. An unregistered supplier cannot charge GST: the bill is the receipt's value.
    const gr3 = await receipt(unregistered.supplierName, [{ productId: ctx.productId, quantity: 10, purchaseRate: 30 }]);
    const noGst = ok<Preview>(await api.post(`/api/v1/supplier-bills/from-gr/${gr3.id}/preview`).send({ supplierId: unregistered.id }));
    expect([noGst.supplier.registered, noGst.lines[0].rateSource, noGst.totals.totalValue]).toEqual([false, 'NONE', '300']);
    const bill3 = ok<Bill>(await api.post(`/api/v1/supplier-bills/from-gr/${gr3.id}`).send({ supplierId: unregistered.id }));
    expect(bill3).toMatchObject({ totalValue: '300', totalCgst: '0' });

    // 4. Under reverse charge we pay its GST ourselves: the supplier is owed the value before GST.
    const gr4 = await receipt(unregistered.supplierName, [{ productId: ctx.productId, quantity: 4, purchaseRate: 50 }]);
    const rcmPreview = ok<Preview>(await api.post(`/api/v1/supplier-bills/from-gr/${gr4.id}/preview`).send({ supplierId: unregistered.id, reverseCharge: true }));
    expect([rcmPreview.totals.totalValue, rcmPreview.reverseChargeTax]).toEqual(['200', '10']);
    let bill4!: Bill;
    const step4 = await moved(async () => {
      bill4 = ok<Bill>(await api.post(`/api/v1/supplier-bills/from-gr/${gr4.id}`).send({ supplierId: unregistered.id, reverseCharge: true }));
    });
    expect(bill4).toMatchObject({ reverseCharge: true, taxableValue: '200', totalCgst: '5', totalSgst: '5', totalValue: '200', taxTemplateId: null });
    expect(step4).toEqual({ stock_received_not_billed: 200, input_cgst_rcm: 5, input_sgst_rcm: 5, output_cgst_rcm: -5, output_sgst_rcm: -5, creditors: -200 });

    // 5. Legal fees from an unregistered advocate under reverse charge, at the SAC code's 18%.
    const services = ok<{ id: string }>(await api.post('/api/v1/accounting/tax/item-tax-templates').send({ name: 'GST 18% services', gstRate: 18 }));
    ok(await api.post('/api/v1/accounting/tax/hsn-codes').send({ code: '9982', itemTaxTemplateId: services.id }));
    let legal!: Bill;
    const step5 = await moved(async () => {
      legal = ok<Bill>(
        await api.post('/api/v1/supplier-bills').send({
          supplierId: unregistered.id,
          shopId: ctx.shopId,
          billDate: today,
          reverseCharge: true,
          items: [{ description: 'Legal fees, lease deed', accountId: accounts.legal_professional, quantity: 1, unitCost: 10000, hsnCode: '998211' }],
        }),
      );
    });
    expect(legal).toMatchObject({ reverseCharge: true, totalCgst: '900', totalSgst: '900', totalValue: '10000' });
    expect(step5).toEqual({ legal_professional: 10000, input_cgst_rcm: 900, input_sgst_rcm: 900, output_cgst_rcm: -900, output_sgst_rcm: -900, creditors: -10000 });
    const pdf = await api.get(`/api/v1/documents/supplier-bill/${legal.id}/pdf`);
    expect(pdf.status).toBe(200);

    // 6. Staff lunch: blocked credit, so the expense carries its 5% tax and no input tax is taken.
    const step6 = await moved(async () => {
      ok(
        await api.post('/api/v1/supplier-bills').send({
          supplierId: inState.id,
          shopId: ctx.shopId,
          billDate: today,
          items: [{ description: 'Staff lunch, Diwali', accountId: accounts.misc_expenses, quantity: 1, unitCost: 1000, gstRate: 5, itcEligible: false }],
        }),
      );
    });
    expect(step6).toEqual({ misc_expenses: 1050, creditors: -1050 });

    // Voiding the legal bill reverses its reverse-charge entries.
    const step7 = await moved(async () => ok(await api.post(`/api/v1/supplier-bills/${legal.id}/void`).send({ reason: 'Duplicate' })));
    expect(step7).toEqual({ legal_professional: -10000, input_cgst_rcm: -900, input_sgst_rcm: -900, output_cgst_rcm: 900, output_sgst_rcm: 900, creditors: 10000 });

    // A posted bill keeps its reverse charge and its lines' credit.
    await expect(asSystem(() => prisma.supplierBillHeader.update({ where: { id: bill4.id }, data: { reverseCharge: false } }))).rejects.toThrow(/reverse_charge/);
    const line = await asSystem(() => prisma.supplierBillItem.findFirstOrThrow({ where: { billHeaderId: bill1.id, productId: car } }));
    await expect(asSystem(() => prisma.supplierBillItem.update({ where: { id: line.id }, data: { itcEligible: true } }))).rejects.toThrow(/itc_eligible/);

    // The books balance, and the supplier balances agree with the open bills.
    expect(ok<{ balanced: boolean }>(await api.get('/api/v1/accounting/reports/trial-balance')).balanced).toBe(true);
    const health = ok<{ checks: { key: string; ok: boolean }[] }>(await api.post('/api/v1/accounting/health/run'));
    expect(health.checks.find((c) => c.key === 'payables_match')?.ok).toBe(true);
  });
});
