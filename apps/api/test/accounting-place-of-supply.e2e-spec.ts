import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { gstinCheckChar } from '../src/common/utils/gstin';
import { PrismaService } from '../src/prisma/prisma.service';
import { accountBalance, activateBooks } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, grLineItem, todayDateString, uniqueCode, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

type Invoice = { id: string; placeOfSupply: string | null; totalCgst: string; totalSgst: string; totalIgst: string; totalValue: string };
type Order = { id: string; placeOfSupply: string | null; gstSupplyType: string; totalIgst: string; totalCgst: string };

const gstin = (stateAndPan: string) => `${stateAndPan}${gstinCheckChar(stateAndPan)}`;

/**
 * Place of supply (accounting roadmap slice 4.2b). A sale is supplied to the place given, else the
 * customer's GSTIN state, else the state in their address, else the shop's own; that decides CGST + SGST
 * or IGST. Invoices and sales orders keep it, and invoices for an order and debit notes follow theirs.
 * POS is over the counter. Credit notes follow their invoice, e-way bills carry the states, and a
 * supplier without a GSTIN is placed by its address.
 */
describe('Place of supply (e2e)', () => {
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

  it('taxes each sale by where it is supplied, and keeps that place on the documents', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    const { accounts } = await activateBooks(app, ctx);
    const bal = (key: string) => accountBalance(app, ctx.companyId, accounts[key]);

    // The shop is registered in Karnataka (29).
    await asSystem(() => prisma.shop.update({ where: { id: ctx.shopId }, data: { taxId: gstin('29AAACW1234K1Z') } }));
    const newCustomer = (name: string, data: { taxId?: string; state?: string }) =>
      asSystem(() => prisma.customer.create({ data: { shopId: ctx.shopId, customerCode: uniqueCode('C'), customerName: `${name} ${uniqueCode('')}`, ...data } }));
    // An unregistered buyer in Tamil Nadu (33), and a Maharashtra-registered (27) buyer whose address says Karnataka.
    const chennai = await newCustomer('Chennai Buyer', { state: 'Tamil Nadu' });
    const pune = await newCustomer('Pune Traders', { taxId: gstin('27AABCT1332L1Z'), state: 'Karnataka' });
    const saree = { description: 'Silk saree', quantity: 1, unitPrice: 10000, gstRate: 5, hsnCode: '5007' };

    // 1. The unregistered buyer's goods go to Tamil Nadu: IGST.
    const toChennai = ok<Invoice>(await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: chennai.id, invoiceDate: today, items: [saree] }));
    expect(toChennai).toMatchObject({ placeOfSupply: '33', totalIgst: '500', totalCgst: '0', totalValue: '10500' });
    expect(await bal('output_igst')).toBe('-500.00');

    // 2. The same buyer collecting in the shop: supplied in Karnataka, CGST + SGST.
    const inStore = ok<Invoice>(await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: chennai.id, invoiceDate: today, placeOfSupply: '29', items: [saree] }));
    expect(inStore).toMatchObject({ placeOfSupply: '29', totalCgst: '250', totalSgst: '250', totalIgst: '0' });

    // Only current GST state codes are places of supply.
    for (const placeOfSupply of ['99', '25', 'KA']) {
      const refused = await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: chennai.id, invoiceDate: today, placeOfSupply, items: [saree] });
      expect({ placeOfSupply, status: refused.status }).toEqual({ placeOfSupply, status: 400 });
    }

    // 3. A registered buyer is supplied at their GSTIN's state, whatever their address says.
    const toPune = ok<Invoice>(await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: pune.id, invoiceDate: today, items: [saree] }));
    expect(toPune).toMatchObject({ placeOfSupply: '27', totalIgst: '500' });

    // 4. A sales order keeps its place of supply, and its invoice follows it.
    const line = { productId: ctx.productId, quantity: 2, unitPrice: 500, cgstRate: 0, sgstRate: 0, igstRate: 12 };
    const conflict = await api.post('/api/v1/sales-orders').send({ shopId: ctx.shopId, orderDate: today, customerId: chennai.id, placeOfSupply: '29', gstSupplyType: 'INTER_STATE', items: [line] });
    expect(conflict.status).toBe(400);
    expect(JSON.stringify(conflict.body)).toMatch(/Karnataka \(29\), this is an in-state/);
    const order = ok<Order>(await api.post('/api/v1/sales-orders').send({ shopId: ctx.shopId, orderDate: today, customerId: chennai.id, gstSupplyType: 'INTER_STATE', items: [line] }));
    expect(order).toMatchObject({ placeOfSupply: '33', gstSupplyType: 'INTER_STATE', totalIgst: '120' });
    ok(await api.post(`/api/v1/sales-orders/${order.id}/confirm`));
    const wrongPlace = await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: chennai.id, salesOrderId: order.id, invoiceDate: today, placeOfSupply: '29' });
    expect(wrongPlace.status).toBe(400);
    const fromOrder = ok<Invoice>(await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: chennai.id, salesOrderId: order.id, invoiceDate: today }));
    expect(fromOrder).toMatchObject({ placeOfSupply: '33', totalIgst: '120' });

    // 5. Over the counter (POS) the unregistered buyer is supplied at the shop: CGST + SGST.
    await asSystem(() => prisma.product.update({ where: { id: ctx.productId }, data: { sellingPrice: 1000, gstRate: 18 } }));
    const gr = ok<{ id: string }>(
      await api.post('/api/v1/goods-receipts').send({ grDate: today, shopId: ctx.shopId, supplierName: 'Stock Supplier', items: [grLineItem({ productId: ctx.productId, storageLocationId: ctx.storageLocationId, quantity: 5, purchaseRate: 600 })] }),
    );
    ok(await api.post(`/api/v1/goods-receipts/${gr.id}/post`));
    const sale = ok<{ invoice: Invoice }>(
      await api.post('/api/v1/pos/sales').send({ shopId: ctx.shopId, customerId: chennai.id, lines: [{ productId: ctx.productId, quantity: 1 }], payments: [{ method: 'CASH', amount: 1180 }] }),
    ).invoice;
    expect(sale).toMatchObject({ placeOfSupply: '29', totalCgst: '90', totalSgst: '90', totalIgst: '0' });

    // 6. A credit note on the Tamil Nadu invoice reverses IGST; a debit note on it is supplied there too.
    const note = ok<{ igstAmount: string; cgstAmount: string }>(
      await api.post('/api/v1/credit-notes').send({ customerId: chennai.id, invoiceId: toChennai.id, reason: 'Damaged border', items: [{ description: 'Silk saree (part)', quantity: 1, unitPrice: 2000, gstRate: 5 }] }),
    );
    expect([note.igstAmount, note.cgstAmount]).toEqual(['100', '0']);
    const debitElsewhere = await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: chennai.id, kind: 'DEBIT_NOTE', againstInvoiceId: toChennai.id, placeOfSupply: '29', items: [{ description: 'Freight', quantity: 1, unitPrice: 400, gstRate: 18 }] });
    expect(debitElsewhere.status).toBe(400);
    const debit = ok<Invoice>(
      await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: chennai.id, kind: 'DEBIT_NOTE', againstInvoiceId: toChennai.id, items: [{ description: 'Freight', quantity: 1, unitPrice: 400, gstRate: 18 }] }),
    );
    expect(debit).toMatchObject({ placeOfSupply: '33', totalIgst: '72' });

    // 7. An e-way bill from the invoice dispatches from Karnataka to Tamil Nadu.
    const eway = ok<{ fromStateCode: string | null; toStateCode: string | null }>(await api.post('/api/v1/eway-bills/from-invoice').send({ invoiceId: toChennai.id }));
    expect([eway.fromStateCode, eway.toStateCode]).toEqual(['29', '33']);
    const pdf = await api.get(`/api/v1/documents/invoice/${toChennai.id}/pdf`);
    expect(pdf.status).toBe(200);

    // 8. A supplier without a GSTIN is placed by its address: reverse-charge freight from Maharashtra is IGST.
    const transporter = await asSystem(() =>
      prisma.supplier.create({ data: { companyId: ctx.companyId, supplierCode: uniqueCode('SUP'), supplierName: `Pune Transport ${uniqueCode('')}`, state: 'Maharashtra' } }),
    );
    const freight = ok<{ totalIgst: string; totalCgst: string; totalValue: string }>(
      await api.post('/api/v1/supplier-bills').send({
        supplierId: transporter.id,
        shopId: ctx.shopId,
        billDate: today,
        reverseCharge: true,
        items: [{ description: 'Freight, Pune to Bengaluru', accountId: accounts.freight_inward, quantity: 1, unitCost: 10000, gstRate: 5 }],
      }),
    );
    expect(freight).toMatchObject({ totalIgst: '500', totalCgst: '0', totalValue: '10000' });
    expect(await bal('output_igst_rcm')).toBe('-500.00');

    // A posted invoice keeps its place of supply, and the books balance.
    await expect(asSystem(() => prisma.invoiceHeader.update({ where: { id: toChennai.id }, data: { placeOfSupply: '29' } }))).rejects.toThrow(/place_of_supply/);
    expect(ok<{ balanced: boolean }>(await api.get('/api/v1/accounting/reports/trial-balance')).balanced).toBe(true);
  });
});
