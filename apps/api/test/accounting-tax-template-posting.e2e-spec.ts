import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { gstinCheckChar } from '../src/common/utils/gstin';
import { PrismaService } from '../src/prisma/prisma.service';
import { accountBalance, activateBooks } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, grLineItem, todayDateString, uniqueCode, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

type Overview = { templates: { id: string; name: string; kind: string }[]; itemTaxTemplates: { id: string; name: string }[] };
type Invoice = { id: string; taxTemplateId: string | null; totalValue: string };

const gstin = (stateAndPan: string) => `${stateAndPan}${gstinCheckChar(stateAndPan)}`;

/**
 * Posting through tax templates (accounting roadmap slice 4.1c): the tax rules
 * pick each document's template, the document keeps it, and its tax posts to the
 * template's accounts: invoices, POS sales and supplier bills; credit notes and
 * returns follow their invoice's. E-way bills carry the invoice's lines and cess,
 * and the product list says which rate a line will charge.
 */
describe('Posting through tax templates (e2e)', () => {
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

  it("posts each document's tax through the template its rules pick, and credit notes follow their invoice's", async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    const { accounts } = await activateBooks(app, ctx);
    const bal = (accountId: string) => accountBalance(app, ctx.companyId, accountId);

    // Two accounts of our own: output CGST for jewellery, input CGST for services.
    const parentOf = async (id: string) => (await asSystem(() => prisma.glAccount.findUniqueOrThrow({ where: { id }, select: { parentId: true } }))).parentId!;
    const used = new Set((await asSystem(() => prisma.glAccount.findMany({ where: { companyId: ctx.companyId }, select: { code: true } }))).map((a) => a.code));
    const freeCode = (from: number) => {
      let code = from;
      while (used.has(String(code))) code++;
      used.add(String(code));
      return String(code);
    };
    const jewelleryCgst = ok<{ id: string }>(await api.post('/api/v1/accounting/accounts').send({ parentId: await parentOf(accounts.output_cgst), code: freeCode(2190), name: 'Output CGST - Jewellery', accountType: 'TAX' })).id;
    const servicesCgst = ok<{ id: string }>(await api.post('/api/v1/accounting/accounts').send({ parentId: await parentOf(accounts.input_cgst), code: freeCode(1190), name: 'Input CGST - Services', accountType: 'TAX' })).id;

    // Sales to unregistered buyers in the state go through the jewellery template; purchases through the services one.
    const jewellery = ok<{ id: string }>(
      await api.post('/api/v1/accounting/tax/templates').send({
        name: 'Output GST In-State (jewellery)',
        kind: 'SALES',
        components: [
          { component: 'CGST', accountId: jewelleryCgst },
          { component: 'SGST', accountId: accounts.output_sgst },
        ],
      }),
    );
    ok(await api.post('/api/v1/accounting/tax/rules').send({ kind: 'SALES', priority: 5, supply: 'INTRA_STATE', partyRegistered: 'UNREGISTERED', taxTemplateId: jewellery.id }));
    const services = ok<{ id: string }>(
      await api.post('/api/v1/accounting/tax/templates').send({
        name: 'Input GST (services)',
        kind: 'PURCHASE',
        components: [
          { component: 'CGST', accountId: servicesCgst },
          { component: 'SGST', accountId: accounts.input_sgst },
        ],
      }),
    );
    ok(await api.post('/api/v1/accounting/tax/rules').send({ kind: 'PURCHASE', priority: 5, taxTemplateId: services.id }));

    // An invoice to an unregistered customer: 10,000 at 18% → CGST 900 to the jewellery account, SGST 900 to the default.
    const invoice = ok<Invoice>(
      await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, invoiceDate: today, items: [{ description: 'Necklace', quantity: 1, unitPrice: 10000, gstRate: 18, hsnCode: '7113' }] }),
    );
    expect(invoice.taxTemplateId).toBe(jewellery.id);
    expect(await bal(jewelleryCgst)).toBe('-900.00');
    expect(await bal(accounts.output_cgst)).toBe('0.00');
    expect(await bal(accounts.output_sgst)).toBe('-900.00');

    // Its credit note reverses on the same accounts, whatever the rules say by then.
    await asSystem(() => prisma.customer.update({ where: { id: ctx.customerId }, data: { taxId: gstin('29AABCT1332L1Z') } }));
    const note = ok<{ taxTemplateId: string | null }>(
      await api.post('/api/v1/credit-notes').send({ customerId: ctx.customerId, invoiceId: invoice.id, reason: 'Clasp broken', items: [{ description: 'Necklace (part)', quantity: 1, unitPrice: 5000, gstRate: 18 }] }),
    );
    expect(note.taxTemplateId).toBe(jewellery.id);
    expect(await bal(jewelleryCgst)).toBe('-450.00');

    // The customer is registered now: the rule for unregistered buyers no longer applies, the default in-state template does.
    const registered = ok<Invoice>(await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, invoiceDate: today, items: [{ description: 'Ring', quantity: 1, unitPrice: 1000, gstRate: 18 }] }));
    const overview = ok<Overview>(await api.get('/api/v1/accounting/tax'));
    expect(registered.taxTemplateId).toBe(overview.templates.find((t) => t.name === 'Output GST In-State')!.id);
    expect(await bal(accounts.output_cgst)).toBe('-90.00');

    // A supplier bill: input CGST to the services account.
    const bill = ok<{ taxTemplateId: string | null }>(
      await api.post('/api/v1/supplier-bills').send({
        supplierId: ctx.supplierId,
        shopId: ctx.shopId,
        billDate: today,
        items: [{ description: 'Security services, November', accountId: accounts.office_rent, quantity: 1, unitCost: 10000, gstRate: 18 }],
      }),
    );
    expect(bill.taxTemplateId).toBe(services.id);
    expect(await bal(servicesCgst)).toBe('900.00');
    expect(await bal(accounts.input_cgst)).toBe('0.00');

    // A POS sale to a walk-in (unregistered) customer goes through the jewellery template; its return follows it.
    const product = ok<{ id: string }>(
      await api.post('/api/v1/products').send({
        productCode: uniqueCode('JW'),
        description: 'Silver anklet',
        uom: 'NOS',
        category: 'e2e',
        purchasePrice: 800,
        sellingPrice: 1000,
        gstRate: 18,
        plants: [{ shopId: ctx.shopId, openingStock: 0, minStockLevel: 0 }],
      }),
    );
    const gr = ok<{ id: string }>(
      await api.post('/api/v1/goods-receipts').send({ grDate: today, shopId: ctx.shopId, supplierName: 'Silver Supplier', items: [grLineItem({ productId: product.id, storageLocationId: ctx.storageLocationId, quantity: 5, purchaseRate: 800 })] }),
    );
    ok(await api.post(`/api/v1/goods-receipts/${gr.id}/post`));
    const sale = ok<{ invoice: { id: string; taxTemplateId: string | null; customerId: string } }>(
      await api.post('/api/v1/pos/sales').send({ shopId: ctx.shopId, lines: [{ productId: product.id, quantity: 1 }], payments: [{ method: 'CASH', amount: 1180 }] }),
    ).invoice;
    expect(sale.taxTemplateId).toBe(jewellery.id);
    expect(await bal(jewelleryCgst)).toBe('-540.00');
    const ret = ok<{ id: string }>(
      await api.post('/api/v1/returns/customer').send({ shopId: ctx.shopId, returnDate: today, customerId: sale.customerId, invoiceId: sale.id, reason: 'Size', items: [{ productId: product.id, quantity: 1, unitPrice: 1000 }] }),
    );
    ok(await api.post(`/api/v1/returns/customer/${ret.id}/post`));
    const returnNote = await asSystem(() => prisma.creditNote.findFirstOrThrow({ where: { returnId: ret.id }, select: { taxTemplateId: true } }));
    expect(returnNote.taxTemplateId).toBe(jewellery.id);
    expect(await bal(jewelleryCgst)).toBe('-450.00');

    // A posted invoice keeps its template.
    await expect(asSystem(() => prisma.invoiceHeader.update({ where: { id: invoice.id }, data: { taxTemplateId: null } }))).rejects.toThrow(/tax_template_id/);

    expect(ok<{ balanced: boolean }>(await api.get('/api/v1/accounting/reports/trial-balance')).balanced).toBe(true);
  });

  it("builds an e-way bill from the invoice's lines with cess, and lists the rate each product will charge", async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    await activateBooks(app, ctx);
    const carRate = ok<{ id: string }>(await api.post('/api/v1/accounting/tax/item-tax-templates').send({ name: 'GST 28% + cess', gstRate: 28, cessRate: 12, cessPerUnit: 100 }));
    ok(await api.post('/api/v1/accounting/tax/hsn-codes').send({ code: '8703', itemTaxTemplateId: carRate.id }));
    const car = ok<{ id: string }>(
      await api.post('/api/v1/products').send({
        productCode: uniqueCode('CAR'),
        description: 'Hatchback',
        uom: 'NOS',
        category: 'e2e',
        purchasePrice: 400000,
        sellingPrice: 500000,
        hsnCode: '87032291',
        gstRate: 18,
        plants: [{ shopId: ctx.shopId, openingStock: 0, minStockLevel: 0 }],
      }),
    ).id;

    // The product list says what a line will charge: the HSN code's 28% and cess, not the product's 18%.
    const listed = ok<{ id: string; gstRate: string; effectiveGstRate: string; effectiveCessRate: string; effectiveCessPerUnit: string; gstRateSource: string }[]>(
      await api.get('/api/v1/products').query({ search: 'Hatchback' }),
    ).find((p) => p.id === car)!;
    expect([Number(listed.gstRate), Number(listed.effectiveGstRate), Number(listed.effectiveCessRate), Number(listed.effectiveCessPerUnit), listed.gstRateSource]).toEqual([18, 28, 12, 100, 'HSN']);

    const invoice = ok<{ id: string }>(
      await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, invoiceDate: today, items: [{ productId: car, quantity: 1 }, { description: 'Delivery', quantity: 1, unitPrice: 1000, gstRate: 18, hsnCode: '996511' }] }),
    );
    const eway = ok<{ id: string; cessValue: string; cgstValue: string; items: { hsnCode: string; taxableAmount: string; gstRate: string; cess: string }[] }>(
      await api.post('/api/v1/eway-bills/from-invoice').send({ invoiceId: invoice.id }),
    );
    // By name, now and when the bill is opened later: Delivery, then the hatchback.
    expect(eway.items.map((i) => [i.hsnCode, Number(i.taxableAmount), Number(i.gstRate), Number(i.cess)])).toEqual([
      ['996511', 1000, 18, 0],
      ['87032291', 500000, 28, 60100],
    ]);
    expect(ok<typeof eway>(await api.get(`/api/v1/eway-bills/${eway.id}`)).items.map((i) => i.hsnCode)).toEqual(['996511', '87032291']);
    expect([Number(eway.cessValue), Number(eway.cgstValue)]).toEqual([60100, 70090]);
  });
});
