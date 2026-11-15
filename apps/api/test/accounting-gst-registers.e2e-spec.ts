import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { gstinCheckChar } from '../src/common/utils/gstin';
import { PrismaService } from '../src/prisma/prisma.service';
import { activateBooks } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, grLineItem, todayDateString, uniqueCode, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

type Invoice = { id: string; invoiceNumber: string };
type DocRow = { documentType: string; number: string; reference: string | null; partyGstin: string | null; placeOfSupply: string | null; interState: boolean; reverseCharge: boolean; taxable: string; cgst: string; sgst: string; igst: string; total: string; itcEligible?: string; itcIneligible?: string };
type Totals = { documents: number; taxable: string; cgst: string; sgst: string; igst: string; total: string; itcEligible?: string; itcIneligible?: string };
type Register<R> = { period: { from: string; to: string }; view: string; rows: R[]; totals: Totals };
type HsnRow = { b2b?: boolean; hsn: string; rate: string; quantity: string; taxable: string; igst: string; cgst: string; sgst: string };

const gstin = (stateAndPan: string) => `${stateAndPan}${gstinCheckChar(stateAndPan)}`;

/**
 * GST registers (accounting roadmap slice 4.4a): the sales register (invoices, a POS sale, a debit note and a credit
 * note) and the purchase register (a bill with blocked credit, a reverse charge bill), by document and by line, and the
 * HSN summary of outward supplies split B2B and B2C, net of the credit note; each also as CSV.
 */
describe('GST registers (e2e)', () => {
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

  it('lists sales and purchases with their GST by document and by line, and summarises by HSN', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    const { accounts } = await activateBooks(app, ctx);

    // The shop is registered in Karnataka (29). A registered buyer there, and an unregistered one in Tamil Nadu (33).
    const ownGstin = gstin('29AAACW1234K1Z');
    await asSystem(() => prisma.shop.update({ where: { id: ctx.shopId }, data: { taxId: ownGstin } }));
    const newCustomer = (name: string, data: { taxId?: string; state?: string }) =>
      asSystem(() => prisma.customer.create({ data: { shopId: ctx.shopId, customerCode: uniqueCode('C'), customerName: `${name} ${uniqueCode('')}`, ...data } }));
    const buyerGstin = gstin('29AABCT1332L1Z');
    const registered = await newCustomer('Bengaluru Traders', { taxId: buyerGstin });
    const chennai = await newCustomer('Chennai Buyer', { state: 'Tamil Nadu' });
    const saree = (quantity: number, unitPrice = 10000) => ({ description: 'Silk saree', quantity, unitPrice, gstRate: 5, hsnCode: '5007' });

    // Sales: a B2B invoice in-state, a B2C invoice to Tamil Nadu (IGST), a debit note and a credit note on the first.
    const b2b = ok<Invoice>(await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: registered.id, invoiceDate: today, items: [saree(2)] }));
    const b2c = ok<Invoice>(await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: chennai.id, invoiceDate: today, items: [saree(1)] }));
    const debit = ok<Invoice>(
      await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: registered.id, kind: 'DEBIT_NOTE', againstInvoiceId: b2b.id, invoiceDate: today, items: [{ description: 'Freight', quantity: 1, unitPrice: 400, gstRate: 18, hsnCode: '9965' }] }),
    );
    const credit = ok<{ id: string; creditNumber: string }>(
      await api.post('/api/v1/credit-notes').send({ customerId: registered.id, invoiceId: b2b.id, creditDate: today, reason: 'One returned', items: [saree(1, 2000)] }),
    );
    // A POS sale over the counter (1,000 at 18%): its lines are its sales order's.
    await asSystem(() => prisma.product.update({ where: { id: ctx.productId }, data: { sellingPrice: 1000, gstRate: 18 } }));
    const gr = ok<{ id: string }>(
      await api.post('/api/v1/goods-receipts').send({ grDate: today, shopId: ctx.shopId, supplierName: 'Stock Supplier', items: [grLineItem({ productId: ctx.productId, storageLocationId: ctx.storageLocationId, quantity: 5, purchaseRate: 600 })] }),
    );
    ok(await api.post(`/api/v1/goods-receipts/${gr.id}/post`));
    const pos = ok<{ invoice: Invoice }>(
      await api.post('/api/v1/pos/sales').send({ shopId: ctx.shopId, customerId: chennai.id, lines: [{ productId: ctx.productId, quantity: 1 }], payments: [{ method: 'CASH', amount: 1180 }] }),
    ).invoice;

    const sales = ok<Register<DocRow>>(await api.get('/api/v1/accounting/gst-reports/sales-register'));
    expect(sales.period.to).toBe(today);
    const sale = new Map(sales.rows.map((r) => [r.number, r]));
    expect(sale.get(b2b.invoiceNumber)).toMatchObject({ documentType: 'INVOICE', partyGstin: buyerGstin, placeOfSupply: '29', interState: false, taxable: '20000.00', cgst: '500.00', sgst: '500.00', igst: '0.00', total: '21000.00' });
    expect(sale.get(b2c.invoiceNumber)).toMatchObject({ partyGstin: null, placeOfSupply: '33', interState: true, taxable: '10000.00', igst: '500.00' });
    expect(sale.get(debit.invoiceNumber)).toMatchObject({ documentType: 'DEBIT_NOTE', reference: b2b.invoiceNumber, taxable: '400.00', cgst: '36.00' });
    expect(sale.get(credit.creditNumber)).toMatchObject({ documentType: 'CREDIT_NOTE', reference: b2b.invoiceNumber, taxable: '-2000.00', cgst: '-50.00', total: '-2100.00' });
    expect(sale.get(pos.invoiceNumber)).toMatchObject({ documentType: 'INVOICE', interState: false, taxable: '1000.00', cgst: '90.00', sgst: '90.00' });
    expect(sales.totals).toMatchObject({ documents: 5, taxable: '29400.00', cgst: '576.00', sgst: '576.00', igst: '500.00' });

    // By line: the credit note's line is signed.
    const salesItems = ok<Register<{ number: string; hsn: string | null; quantity: string; taxable: string }>>(await api.get('/api/v1/accounting/gst-reports/sales-register').query({ view: 'items' }));
    expect(salesItems.rows).toHaveLength(5);
    expect(salesItems.rows.find((r) => r.number === credit.creditNumber)).toMatchObject({ hsn: '5007', quantity: '-1', taxable: '-2000.00' });

    // HSN summary of outward supplies: B2B saree net of the credit note, B2C saree, and the B2B freight.
    const hsn = ok<{ rows: HsnRow[] }>(await api.get('/api/v1/accounting/gst-reports/hsn-summary'));
    const group = (b2bSupply: boolean, code: string) => hsn.rows.find((r) => r.b2b === b2bSupply && r.hsn === code);
    expect(group(true, '5007')).toMatchObject({ rate: '5', quantity: '1', taxable: '18000.00', cgst: '450.00' });
    expect(group(false, '5007')).toMatchObject({ quantity: '1', taxable: '10000.00', igst: '500.00' });
    expect(group(true, '9965')).toMatchObject({ rate: '18', taxable: '400.00' });

    // Purchases: a registered supplier's bill with credit blocked on one line, and reverse charge freight from Maharashtra.
    const supplier = await asSystem(() =>
      prisma.supplier.create({ data: { companyId: ctx.companyId, supplierCode: uniqueCode('SUP'), supplierName: `Mysore Mills ${uniqueCode('')}`, taxId: gstin('29AAFCM4321P1Z') } }),
    );
    const transporter = await asSystem(() =>
      prisma.supplier.create({ data: { companyId: ctx.companyId, supplierCode: uniqueCode('SUP'), supplierName: `Pune Transport ${uniqueCode('')}`, state: 'Maharashtra' } }),
    );
    const bill = ok<{ billNumber: string }>(
      await api.post('/api/v1/supplier-bills').send({
        supplierId: supplier.id,
        shopId: ctx.shopId,
        billDate: today,
        supplierInvoiceNumber: uniqueCode('MM'),
        items: [
          { description: 'Packing material', accountId: accounts.misc_expenses, hsnCode: '4819', quantity: 100, unitCost: 40, gstRate: 5 },
          { description: 'Staff lunch', accountId: accounts.misc_expenses, hsnCode: '9963', quantity: 1, unitCost: 2000, gstRate: 5, itcEligible: false },
        ],
      }),
    );
    const freight = ok<{ billNumber: string }>(
      await api.post('/api/v1/supplier-bills').send({
        supplierId: transporter.id,
        shopId: ctx.shopId,
        billDate: today,
        reverseCharge: true,
        items: [{ description: 'Freight, Pune to Bengaluru', accountId: accounts.freight_inward, hsnCode: '9965', quantity: 1, unitCost: 10000, gstRate: 5 }],
      }),
    );
    const purchases = ok<Register<DocRow>>(await api.get('/api/v1/accounting/gst-reports/purchase-register'));
    const bought = new Map(purchases.rows.map((r) => [r.number, r]));
    expect(bought.get(bill.billNumber)).toMatchObject({ documentType: 'BILL', interState: false, reverseCharge: false, taxable: '6000.00', cgst: '150.00', total: '6300.00', itcEligible: '200.00', itcIneligible: '100.00' });
    expect(bought.get(freight.billNumber)).toMatchObject({ reverseCharge: true, interState: true, partyGstin: null, taxable: '10000.00', igst: '500.00', total: '10000.00', itcEligible: '500.00' });
    // The goods receipt's own bill is not in this period's purchases (none was made); the totals are the two bills.
    expect(purchases.totals).toMatchObject({ documents: 2, taxable: '16000.00', itcEligible: '700.00', itcIneligible: '100.00' });
    const inward = ok<{ rows: HsnRow[] }>(await api.get('/api/v1/accounting/gst-reports/hsn-summary').query({ side: 'inward' }));
    expect(inward.rows.map((r) => r.hsn).sort()).toEqual(['4819', '9963', '9965']);
    expect(inward.rows.every((r) => r.b2b === undefined)).toBe(true);

    // Each as CSV.
    for (const path of ['sales-register/csv', 'sales-register/csv?view=items', 'purchase-register/csv', 'hsn-summary/csv', 'hsn-summary/csv?side=inward']) {
      const file = await api.get(`/api/v1/accounting/gst-reports/${path}`);
      expect([path, file.status, String(file.headers['content-type']).includes('text/csv')]).toEqual([path, 200, true]);
    }
    const csv = await api.get('/api/v1/accounting/gst-reports/sales-register/csv');
    expect(csv.text.trimEnd().split('\n')).toHaveLength(6);
  });
});
