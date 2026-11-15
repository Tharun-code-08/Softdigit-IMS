import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { gstinCheckChar } from '../src/common/utils/gstin';
import { PrismaService } from '../src/prisma/prisma.service';
import { activateBooks } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, todayDateString, uniqueCode, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

type Amounts = { taxable: string; igst: string; cgst: string; sgst: string; cess: string };
type Gstr3b = {
  gstin: string | null;
  outward: { taxable: Amounts; nilExempt: Amounts; reverseCharge: Amounts };
  interStateUnregistered: { placeOfSupply: string; taxable: string; igst: string }[];
  itc: { reverseCharge: Amounts; others: Amounts; available: Amounts; reversedRules: Amounts; net: Amounts };
  inwardExempt: { interState: string; intraState: string };
};

const gstin = (stateAndPan: string) => `${stateAndPan}${gstinCheckChar(stateAndPan)}`;

/**
 * GSTR-3B (accounting roadmap slice 4.4c): a month's outward supplies (net of a credit note), nil-rated sales, reverse
 * charge purchases, inter-state supplies to unregistered buyers by state, input tax credit with blocked credit reversed,
 * and exempt purchases; the same in the GST portal's JSON. The GST summary report now counts invoices made with their
 * own lines.
 */
describe('GSTR-3B (e2e)', () => {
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

  it('summarises a month of sales and purchases as GSTR-3B and writes its JSON', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    const { accounts } = await activateBooks(app, ctx);

    const ownGstin = gstin('29AAACW1234K1Z');
    await asSystem(() => prisma.shop.update({ where: { id: ctx.shopId }, data: { taxId: ownGstin } }));
    const newCustomer = (name: string, data: { taxId?: string; state?: string }) =>
      asSystem(() => prisma.customer.create({ data: { shopId: ctx.shopId, customerCode: uniqueCode('C'), customerName: `${name} ${uniqueCode('')}`, ...data } }));
    const registered = await newCustomer('Bengaluru Traders', { taxId: gstin('29AABCT1332L1Z') });
    const chennai = await newCustomer('Chennai Buyer', { state: 'Tamil Nadu' });
    const silk = (quantity: number, unitPrice: number) => ({ description: 'Silk saree', quantity, unitPrice, gstRate: 5, hsnCode: '5007' });

    // Sales: in-state B2B (with nil-rated rice), inter-state B2C to Tamil Nadu, and a credit note on the latter.
    ok(await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: registered.id, invoiceDate: today, items: [silk(2, 10000), { description: 'Rice', quantity: 10, unitPrice: 50, gstRate: 0, hsnCode: '1006' }] }));
    const toChennai = ok<{ id: string }>(await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: chennai.id, invoiceDate: today, items: [silk(1, 10000)] }));
    ok(await api.post('/api/v1/credit-notes').send({ customerId: chennai.id, invoiceId: toChennai.id, creditDate: today, reason: 'Price agreed lower', items: [silk(1, 1000)] }));

    // Purchases: a registered supplier's bill (credit blocked on staff lunch, rice exempt), and reverse charge freight.
    const supplier = await asSystem(() =>
      prisma.supplier.create({ data: { companyId: ctx.companyId, supplierCode: uniqueCode('SUP'), supplierName: `Mysore Mills ${uniqueCode('')}`, taxId: gstin('29AAFCM4321P1Z') } }),
    );
    const transporter = await asSystem(() =>
      prisma.supplier.create({ data: { companyId: ctx.companyId, supplierCode: uniqueCode('SUP'), supplierName: `Pune Transport ${uniqueCode('')}`, state: 'Maharashtra' } }),
    );
    ok(
      await api.post('/api/v1/supplier-bills').send({
        supplierId: supplier.id,
        shopId: ctx.shopId,
        billDate: today,
        items: [
          { description: 'Packing material', accountId: accounts.misc_expenses, hsnCode: '4819', quantity: 100, unitCost: 40, gstRate: 5 },
          { description: 'Staff lunch', accountId: accounts.misc_expenses, hsnCode: '9963', quantity: 1, unitCost: 2000, gstRate: 5, itcEligible: false },
          { description: 'Unbranded rice', accountId: accounts.misc_expenses, hsnCode: '1006', quantity: 1, unitCost: 300, gstRate: 0 },
        ],
      }),
    );
    ok(
      await api.post('/api/v1/supplier-bills').send({
        supplierId: transporter.id,
        shopId: ctx.shopId,
        billDate: today,
        reverseCharge: true,
        items: [{ description: 'Freight', accountId: accounts.freight_inward, hsnCode: '9965', quantity: 1, unitCost: 10000, gstRate: 5 }],
      }),
    );

    const r = ok<Gstr3b>(await api.get('/api/v1/accounting/gst-reports/gstr3b'));
    expect(r.gstin).toBe(ownGstin);
    // 3.1: taxable sales net of the credit note, the nil-rated rice, and the reverse charge freight.
    expect(r.outward.taxable).toEqual({ taxable: '29000.00', igst: '450.00', cgst: '500.00', sgst: '500.00', cess: '0.00' });
    expect(r.outward.nilExempt.taxable).toBe('500.00');
    expect(r.outward.reverseCharge).toMatchObject({ taxable: '10000.00', igst: '500.00' });
    // 3.2: inter-state sales to the unregistered buyer, by state.
    expect(r.interStateUnregistered).toEqual([{ placeOfSupply: '33', taxable: '9000.00', igst: '450.00' }]);
    // 4: credit on the freight's IGST and the bill's GST; the staff lunch's credit reversed.
    expect(r.itc.reverseCharge).toMatchObject({ igst: '500.00' });
    expect(r.itc.others).toMatchObject({ cgst: '150.00', sgst: '150.00' });
    expect(r.itc.reversedRules).toMatchObject({ cgst: '50.00', sgst: '50.00' });
    expect(r.itc.net).toMatchObject({ igst: '500.00', cgst: '100.00', sgst: '100.00' });
    // 5: the exempt rice bought in-state.
    expect(r.inwardExempt).toEqual({ interState: '0.00', intraState: '300.00' });

    // The month in the GST portal's JSON.
    const month = today.slice(0, 7);
    const file = await api.get('/api/v1/accounting/gst-reports/gstr3b/json').query({ month });
    expect(file.status).toBe(200);
    expect(String(file.headers['content-disposition'])).toContain(`GSTR3B_${ownGstin}_${month.slice(5, 7)}${month.slice(0, 4)}.json`);
    const json = JSON.parse(file.text) as { ret_period: string; sup_details: { osup_det: { txval: number; camt: number } }; inter_sup: { unreg_details: unknown[] }; itc_elg: { itc_net: unknown } };
    expect(json.ret_period).toBe(`${month.slice(5, 7)}${month.slice(0, 4)}`);
    expect(json.sup_details.osup_det).toMatchObject({ txval: 29000, camt: 500 });
    expect(json.inter_sup.unreg_details).toEqual([{ pos: '33', txval: 9000, iamt: 450 }]);
    expect(json.itc_elg.itc_net).toEqual({ iamt: 500, camt: 100, samt: 100, csamt: 0 });

    // The GST summary report counts invoices made with their own lines (none is left out as "without lines").
    const summary = ok<{ outward: { invoices: number; taxable: number }; reconciliation: { invoicesWithoutLines: string[] } }>(
      await api.get('/api/v1/reports/gst-summary').query({ from: today, to: today, shop_id: ctx.shopId }),
    );
    expect(summary.outward.invoices).toBe(2);
    expect(summary.outward.taxable).toBe(30500);
    expect(summary.reconciliation.invoicesWithoutLines).toEqual([]);
  });
});
