import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { gstinCheckChar } from '../src/common/utils/gstin';
import { PrismaService } from '../src/prisma/prisma.service';
import { accountBalance, activateBooks } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, todayDateString, uniqueCode, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

type Bill = { id: string; billNumber: string; isImport: boolean; reverseCharge: boolean; totalIgst: string; totalValue: string };
type Amounts = { taxable: string; igst: string; cgst: string; sgst: string; cess: string };
type Gstr3b = { outward: { reverseCharge: Amounts }; itc: { importGoods: Amounts; importServices: Amounts; reverseCharge: Amounts; reversedRules: Amounts; available: Amounts }; inwardExempt: { interState: string; intraState: string } };
type BillOfEntry = { id: string; number: string; portCode: string; supplierBillId: string | null; customsDuty: string; igst: string; totalAmount: string; status: string; vouchers: { sourceEvent: string }[] };
const gstin = (stateAndPan: string) => `${stateAndPan}${gstinCheckChar(stateAndPan)}`;

/**
 * Imports (accounting roadmap 2, slice 9.4): a bill from a supplier outside India is an import; its goods carry no GST,
 * and the IGST and customs duty paid on them are recorded on a bill of entry (posted, voidable), which is GSTR-3B
 * 4(A)(1); services from abroad under reverse charge are an import of services, 4(A)(2) and 3.1(d).
 */
describe('Imports (e2e)', () => {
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
  const refused = (res: Response, status: number, text: string) => {
    expect({ status: res.status, body: JSON.stringify(res.body).includes(text) ? text : res.body }).toEqual({ status, body: text });
  };
  const asSystem = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);

  it('records a bill of entry for imported goods and an import of services, and reports them in GSTR-3B', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    const { accounts } = await activateBooks(app, ctx);
    // A chart seeded from the India template has the customs accounts.
    expect(accounts.customs_duty).toBeDefined();
    expect(accounts.customs_duty_payable).toBeDefined();
    await asSystem(() => prisma.shop.update({ where: { id: ctx.shopId }, data: { taxId: gstin('29AAACW1234K1Z') } }));
    const supplier = await asSystem(() =>
      prisma.supplier.create({ data: { companyId: ctx.companyId, supplierCode: uniqueCode('IMP'), supplierName: `Shenzhen Spindles ${uniqueCode('')}`, country: 'China' } }),
    );
    const bill = (body: Record<string, unknown>) => api.post('/api/v1/supplier-bills').send({ supplierId: supplier.id, shopId: ctx.shopId, billDate: today, ...body });

    // Goods from abroad, billed in dollars: an import, and no GST on the bill (the IGST is paid at customs).
    const spindles = { description: 'Spindles', accountId: accounts.repairs_maintenance, quantity: 100, unitCost: 30 };
    refused(await bill({ currency: 'USD', exchangeRate: 84, items: [{ ...spindles, gstRate: 18 }] }), 400, 'a supplier outside India charges no GST');
    const goods = ok<Bill>(await bill({ currency: 'USD', exchangeRate: 84, items: [{ ...spindles, hsnCode: '84483310' }] }));
    expect(goods).toMatchObject({ isImport: true, reverseCharge: false, totalIgst: '0' });

    // The bill of entry starts from the bill: its lines in rupees.
    const draft = ok<{ supplierBill: { id: string }; lines: { hsnCode: string | null; assessableValue: string }[] }>(await api.get(`/api/v1/accounting/bills-of-entry/from-bill/${goods.id}`));
    expect(draft).toMatchObject({ supplierBill: { id: goods.id }, lines: [{ hsnCode: '84483310', assessableValue: '252000.00' }] });

    const boeBody = {
      shopId: ctx.shopId,
      number: '4567890',
      date: today,
      portCode: 'inmaa1',
      supplierBillId: goods.id,
      lines: [
        // Basic customs duty 10% and the 10% surcharge on it; IGST 5% on 2,77,500.
        { description: 'Spindles', hsnCode: '84483310', assessableValue: 250000, customsDuty: 27500, gstRate: 5 },
        { description: 'Staff uniforms', hsnCode: '62052000', assessableValue: 1000, customsDuty: 200, gstRate: 12, itcEligible: false },
      ],
    };
    refused(await api.post('/api/v1/accounting/bills-of-entry').send({ ...boeBody, number: 'BE/45' }), 400, 'is not a bill of entry number');
    refused(await api.post('/api/v1/accounting/bills-of-entry').send({ ...boeBody, lines: [{ ...boeBody.lines[0], igst: 13900 }] }), 400, 'IGST 13900.00 is not 5%');
    const boe = ok<BillOfEntry>(await api.post('/api/v1/accounting/bills-of-entry').send(boeBody));
    expect(boe).toMatchObject({ number: '4567890', portCode: 'INMAA1', supplierBillId: goods.id, customsDuty: '27700', igst: '14019', totalAmount: '41719', status: 'POSTED', vouchers: [{ sourceEvent: 'POST' }] });
    refused(await api.post('/api/v1/accounting/bills-of-entry').send(boeBody), 409, 'is already recorded');
    const listed = ok<{ id: string; number: string; supplierBill: { billNumber: string } | null }[]>(await api.get('/api/v1/accounting/bills-of-entry').query({ status: 'POSTED' }));
    expect(listed).toEqual([expect.objectContaining({ id: boe.id, number: '4567890', supplierBill: expect.objectContaining({ billNumber: goods.billNumber }) })]);
    // Dr Input IGST for the credit, Dr Customs Duty for the duty and the blocked IGST, Cr Customs Duty Payable for all of it.
    expect(await accountBalance(app, ctx.companyId, accounts.input_igst)).toBe('13875.00');
    expect(await accountBalance(app, ctx.companyId, accounts.customs_duty)).toBe('27844.00');
    expect(await accountBalance(app, ctx.companyId, accounts.customs_duty_payable)).toBe('-41719.00');

    // Services from abroad under reverse charge: an import of services.
    const design = ok<Bill>(await bill({ reverseCharge: true, items: [{ description: 'Design services', accountId: accounts.legal_professional, quantity: 1, unitCost: 50000, gstRate: 18 }] }));
    expect(design).toMatchObject({ isImport: true, reverseCharge: true, totalIgst: '9000' });
    // A bill of entry is for goods.
    refused(await api.post('/api/v1/accounting/bills-of-entry').send({ ...boeBody, number: '4567891', supplierBillId: design.id }), 400, 'is an import of services');

    const g3 = ok<Gstr3b>(await api.get('/api/v1/accounting/gst-reports/gstr3b').query({ itc: 'books' }));
    expect(g3.itc.importGoods).toMatchObject({ igst: '14019.00', cess: '0.00' });
    expect(g3.itc.importServices).toMatchObject({ igst: '9000.00' });
    expect(g3.itc.reverseCharge).toMatchObject({ igst: '0.00' });
    expect(g3.outward.reverseCharge).toMatchObject({ taxable: '50000.00', igst: '9000.00' });
    expect(g3.itc.reversedRules).toMatchObject({ igst: '144.00' });
    expect(g3.inwardExempt).toEqual({ interState: '0.00', intraState: '0.00' });
    const register = ok<{ rows: { documentType: string; number: string; reference: string | null; interState: boolean }[] }>(await api.get('/api/v1/accounting/gst-reports/purchase-register'));
    // Imports are inter-state, the goods bill too though it carries no GST.
    expect(register.rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ documentType: 'BILL_OF_ENTRY', number: '4567890', reference: 'INMAA1', interState: true }),
        expect.objectContaining({ documentType: 'BILL', number: goods.billNumber, interState: true }),
      ]),
    );

    // Voided: the voucher is reversed and the credit leaves GSTR-3B.
    refused(await api.post(`/api/v1/accounting/bills-of-entry/${boe.id}/void`).send({ reason: ' ' }), 400, 'Say why the bill of entry is voided');
    const voided = ok<BillOfEntry>(await api.post(`/api/v1/accounting/bills-of-entry/${boe.id}/void`).send({ reason: 'Recorded against the wrong port' }));
    expect(voided).toMatchObject({ status: 'VOID', vouchers: [{ sourceEvent: 'POST' }, { sourceEvent: 'REVERSE:POST' }] });
    expect(await accountBalance(app, ctx.companyId, accounts.customs_duty_payable)).toBe('0.00');
    const after = ok<Gstr3b>(await api.get('/api/v1/accounting/gst-reports/gstr3b').query({ itc: 'books' }));
    expect(after.itc.importGoods).toMatchObject({ igst: '0.00' });
    // A void one does not stop the same bill of entry being recorded again.
    ok<BillOfEntry>(await api.post('/api/v1/accounting/bills-of-entry').send({ ...boeBody, portCode: 'INMAA1' }));
  });
});
