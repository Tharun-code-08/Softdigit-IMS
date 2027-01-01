import type { INestApplication } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, login, todayDateString, uniqueCode, unwrap } from './helpers/e2e-http';
import { setModule } from './helpers/module-config';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

type Row = { id: string };
type Page = { data: Row[]; meta: { nextCursor?: string | null; hasMore?: boolean; limit?: number } };
type Api = ReturnType<typeof authed>;

/**
 * The phone finds any document: every list is searched on the server and read page by page. A caller that asks for no
 * page (the website, an older app) gets the whole list exactly as before.
 */
describe('Phone: finding documents and payments (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let ctx: WorkflowContext;
  let api: Api;
  let other: { id: string; shopName: string };
  let anand: string;
  let bala: string;
  const tag = uniqueCode('F').slice(-8);
  jest.setTimeout(300_000);
  const asSystem = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);

  const ok = <T>(res: Response): T => {
    if (res.status >= 300) throw new Error(`${res.request.method} ${res.request.url} → ${res.status}: ${JSON.stringify(res.body)}`);
    return unwrap<T>(res.body);
  };
  const list = async (path: string, query: Record<string, string | number> = {}, as: Api = api): Promise<Page> => {
    const res = await as.get(`/api/v1/${path}`).query(query);
    if (res.status !== 200) throw new Error(`${path} ${JSON.stringify(query)} → ${res.status}: ${JSON.stringify(res.body)}`);
    return res.body as Page;
  };
  const ids = (page: Page) => page.data.map((row) => row.id);

  async function person(shopId: string) {
    const email = `${uniqueCode('seller').toLowerCase()}@e2e.local`;
    await asSystem(async () => {
      const role = await prisma.role.findFirstOrThrow({ where: { name: RoleName.SALES } });
      await prisma.user.create({ data: { name: 'Seller', email, passwordHash: await bcrypt.hash('E2eUser@123', 4), roleId: role.id, shopId, isActive: true } });
    });
    return authed(app, (await login(app, email, 'E2eUser@123')).accessToken);
  }

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    ctx = await seedWorkflowMasterData(app);
    api = authed(app, ctx.token);
    await setModule(app, ctx, 'dispatch', true);
    const shopId = ctx.shopId;
    const day = new Date(todayDateString());

    await asSystem(async () => {
      other = await prisma.shop.create({ data: { companyId: ctx.companyId, shopNumber: uniqueCode('S2').slice(0, 20), shopName: `Hill shop ${tag}`, address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `${uniqueCode('s2').toLowerCase()}@e2e.local` } });
      const customer = async (name: string, phone: string) => (await prisma.customer.create({ data: { customerCode: `${name}-${tag}`, customerName: `${name} Stores ${tag}`, phone, shopId } })).id;
      anand = await customer('Anand', '+91 98765-43210');
      bala = await customer('Bala', '044 2345 6789');
      // Three of each. The second is Bala's (or from Bala), the others are Anand's.
      for (const n of [1, 2, 3]) {
        const customerId = n === 2 ? bala : anand;
        const party = `${n === 2 ? 'Bala' : 'Anand'} Stores ${tag}`;
        const of = (prefix: string) => `${prefix}-${tag}-${n}`;
        const order = await prisma.salesOrderHeader.create({ data: { soNumber: of('SO'), orderDate: day, customerId, shopId, currency: 'INR' } });
        await prisma.salesQuotationHeader.create({ data: { quoteNumber: of('QT'), quoteDate: day, customerId, shopId, totalValue: 10 } });
        const invoice = await prisma.invoiceHeader.create({ data: { invoiceNumber: of('INV'), invoiceDate: day, customerId, shopId, status: 'ISSUED', currency: 'INR', totalValue: 100 } });
        await prisma.creditNote.create({ data: { creditNumber: of('CN'), creditDate: day, customerId, shopId, invoiceId: invoice.id, status: 'ISSUED', amount: 10 } });
        await prisma.deliveryNote.create({ data: { companyId: ctx.companyId, dnNumber: of('DN'), dnDate: day, customerId, shopId, salesOrderId: order.id } });
        await prisma.customerReturn.create({ data: { returnNumber: of('CR'), returnDate: day, customerId, shopId, invoiceId: invoice.id } });
        await prisma.ewayBill.create({ data: { ewayBillNumber: of('EWB'), documentNumber: of('DOC'), documentDate: day, shopId, fromName: 'Our own shop', toName: party } });
        await prisma.materialRequest.create({ data: { companyId: ctx.companyId, requestNumber: of('MR'), requestDate: day, shopId } });
        const receipt = await prisma.goodsReceiptHeader.create({ data: { grNumber: of('GR'), grDate: day, shopId, supplierName: party } });
        await prisma.supplierReturn.create({ data: { returnNumber: of('SR'), returnDate: day, shopId, supplierName: party, goodsReceiptId: receipt.id } });
        await prisma.goodsIssueHeader.create({ data: { giNumber: of('GI'), giDate: day, shopId, issueReason: 'Sample', issueType: 'Sample' } });
        await prisma.stockTransferHeader.create({ data: { transferNumber: of('ST'), transferDate: day, fromShopId: shopId, toShopId: other.id } });
        await prisma.damagedStock.create({ data: { damageNumber: of('DS'), damageDate: day, shopId, productId: ctx.productId, damagedQuantity: 1, reason: 'Broken' } });
      }
    });
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  const WHOLE = ['sales-quotations', 'credit-notes', 'delivery-notes', 'returns/customer', 'returns/supplier', 'eway-bills', 'material-requests'];
  const PAGED = ['sales-orders', 'goods-receipts', 'goods-issues', 'stock-transfers', 'damaged-stock', 'invoices'];

  it('keeps sending the whole list to a caller that asks for no page, and pages to one that does', async () => {
    if (!E2E_DB_ENABLED) return;
    for (const path of WHOLE) {
      const whole = await list(path);
      expect({ path, rows: whole.data.length, paged: 'nextCursor' in whole.meta }).toEqual({ path, rows: 3, paged: false });
    }
    for (const path of [...WHOLE, ...PAGED]) {
      const first = await list(path, { take: 2 });
      expect({ path, rows: first.data.length, hasMore: first.meta.hasMore, limit: first.meta.limit }).toEqual({ path, rows: 2, hasMore: true, limit: 2 });
      const second = await list(path, { take: 2, cursor: first.meta.nextCursor! });
      expect({ path, rows: second.data.length, hasMore: second.meta.hasMore, next: second.meta.nextCursor }).toEqual({ path, rows: 1, hasMore: false, next: null });
      expect({ path, seen: new Set([...ids(first), ...ids(second)]).size }).toEqual({ path, seen: 3 });
    }
    // These lists have always ignored what they do not know.
    for (const path of ['sales-quotations', 'returns/customer', 'returns/supplier']) expect((await list(path, { page: 2, take: 'many' })).data).toHaveLength(3);
  });

  it('finds every kind by its number and by whom it is with', async () => {
    if (!E2E_DB_ENABLED) return;
    const found = async (path: string, search: string) => (await list(path, { search, take: 20 })).data.length;
    const kinds: [path: string, number: string, search: Record<string, number>][] = [
      ['sales-orders', 'so', { bala: 1, anand: 2 }],
      ['sales-quotations', 'qt', { bala: 1, anand: 2 }],
      ['credit-notes', 'cn', { bala: 1, anand: 2, [`inv-${tag}-3`]: 1 }],
      ['delivery-notes', 'dn', { bala: 1, anand: 2, [`so-${tag}-3`]: 1 }],
      ['returns/customer', 'cr', { bala: 1, anand: 2, [`inv-${tag}-3`]: 1 }],
      ['returns/supplier', 'sr', { bala: 1, anand: 2, [`gr-${tag}-3`]: 1 }],
      ['eway-bills', 'ewb', { bala: 1, anand: 2, [`doc-${tag}-3`]: 1, 'our own': 0 }],
      ['material-requests', 'mr', {}],
      ['goods-receipts', 'gr', { bala: 1, anand: 2 }],
      ['goods-issues', 'gi', {}],
      ['stock-transfers', 'st', { 'hill shop': 3 }],
      ['damaged-stock', 'ds', { 'e2e widget': 3 }],
    ];
    for (const [path, prefix, others] of kinds) {
      expect({ path, byNumber: await found(path, ` ${prefix}-${tag.toLowerCase()}-2 `) }).toEqual({ path, byNumber: 1 });
      expect({ path, nothing: await found(path, 'no such thing') }).toEqual({ path, nothing: 0 });
      for (const [search, count] of Object.entries(others)) expect({ path, search, count: await found(path, search) }).toEqual({ path, search, count });
    }
    // Searching does not turn the whole list into pages.
    const whole = await list('sales-quotations', { search: 'anand' });
    expect([whole.data.length, 'nextCursor' in whole.meta]).toEqual([2, false]);
  });

  it('keeps quotations and returns to the shop asked for, and refuses a shop that is not theirs', async () => {
    if (!E2E_DB_ENABLED) return;
    const seller = await person(other.id);
    for (const path of ['sales-quotations', 'returns/customer', 'returns/supplier']) {
      expect({ path, here: (await list(path, { shop_id: ctx.shopId })).data.length, there: (await list(path, { shop_id: other.id })).data.length }).toEqual({ path, here: 3, there: 0 });
      expect({ path, own: (await list(path, {}, seller)).data.length, status: (await seller.get(`/api/v1/${path}`).query({ shop_id: ctx.shopId })).status }).toEqual({ path, own: 0, status: 403 });
    }
    // A search never leaves the shops of the person who searches, nor the company.
    expect((await list('sales-quotations', { search: tag }, seller)).data).toEqual([]);
    expect((await list('invoices', { search: '9876543210' }, seller)).data).toEqual([]);
    const strangers = await seedWorkflowMasterData(app);
    await setModule(app, strangers, 'dispatch', true);
    const stranger = authed(app, strangers.token);
    for (const path of [...WHOLE, ...PAGED]) expect({ path, rows: (await list(path, { search: tag, take: 20 }, stranger)).data.length }).toEqual({ path, rows: 0 });
  });

  it('finds people, orders and invoices by a mobile number, however it is typed', async () => {
    if (!E2E_DB_ENABLED) return;
    const seller = await person(other.id);
    for (const search of ['9876543210', '98765 43210', '+91 98765 43210', '098765-43210', '43210']) {
      expect({ search, customers: ids(await list('customers', { search })) }).toEqual({ search, customers: [anand] });
      expect({ search, orders: (await list('sales-orders', { search })).data.length, invoices: (await list('invoices', { search })).data.length }).toEqual({ search, orders: 2, invoices: 2 });
      expect((await list('customers', { search }, seller)).data).toEqual([]);
    }
    expect(ids(await list('customers', { search: '(044) 2345-6789' }))).toEqual([bala]);
    // Too little to be a number.
    expect((await list('customers', { search: '43 2' })).data).toEqual([]);

    const supplier = await asSystem(() => prisma.supplier.update({ where: { id: ctx.supplierId }, data: { phone: '(+91) 90000 12345' } }));
    expect(ids(await list('suppliers', { search: '9000012345' }))).toEqual([supplier.id]);

    const walkIn = ok<Row>(await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, walkIn: true, walkInName: 'Ravi', walkInPhone: '91234 56789', totalValue: 10 }));
    expect(ids(await list('invoices', { search: '91234 56789' }))).toEqual([walkIn.id]);
  });

  it('lists payments by whom they are with, by day and by shop, and says who paid', async () => {
    if (!E2E_DB_ENABLED) return;
    const invoice = async (customer: object, amount: number) => ok<Row & { invoiceNumber: string }>(await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, totalValue: amount, ...customer }));
    const pay = async (to: Row, amount: number, reference: string) => ok<Row & { receiptNumber: string }>(await api.post('/api/v1/payments').send({ invoiceId: to.id, amount, method: 'UPI', reference }));
    const [billed, walkInBill] = [await invoice({ customerId: anand }, 50), await invoice({ walkIn: true, walkInName: 'Selvi' }, 20)];
    const [paid, walkInPaid] = [await pay(billed, 50, `UTR${tag}A`), await pay(walkInBill, 20, `UTR${tag}B`)];

    const row = (await list('payments', { customer_id: anand })).data;
    expect(row).toEqual([expect.objectContaining({ id: paid.id, customer: expect.objectContaining({ id: anand, customerName: `Anand Stores ${tag}` }), walkInName: null, currency: 'INR', paymentEntryId: null, reversedAt: null })]);
    // The invoice on the row is what it was.
    expect(Object.keys((row[0] as unknown as { invoice: object }).invoice).sort()).toEqual(['creditedValue', 'id', 'invoiceNumber', 'paidValue', 'totalValue']);
    for (const search of [paid.receiptNumber, `utr${tag}a`, billed.invoiceNumber, 'anand']) expect({ search, found: ids(await list('payments', { search })) }).toEqual({ search, found: [paid.id] });
    expect((await list('payments', { search: 'selvi' })).data).toEqual([expect.objectContaining({ id: walkInPaid.id, walkInName: 'Selvi' })]);
    const today = todayDateString();
    expect((await list('payments', { date_from: today, date_to: today, shop_id: ctx.shopId })).data).toHaveLength(2);
    expect((await list('payments', { date_to: '2020-01-31' })).data).toEqual([]);
    expect((await list('payments', { shop_id: other.id })).data).toEqual([]);
    const seller = await person(other.id);
    expect((await seller.get('/api/v1/payments').query({ shop_id: ctx.shopId })).status).toBe(403);

    const bill = ok<Row & { billNumber: string }>(await api.post('/api/v1/supplier-bills').send({ shopId: ctx.shopId, supplierId: ctx.supplierId, supplierInvoiceNumber: `S-${tag}`, billDate: today, items: [{ description: 'Cleaning', quantity: 1, unitCost: 300, gstRate: 0 }] }));
    const given = ok<Row & { paymentNumber: string }>(await api.post('/api/v1/supplier-payments').send({ supplierBillId: bill.id, amount: 300, method: 'Cash' }));
    for (const query of [{ supplier_id: ctx.supplierId }, { search: given.paymentNumber }, { search: bill.billNumber }, { search: `s-${tag}` }, { search: 'e2e supplier' }, { date_from: today }, { shop_id: ctx.shopId }]) {
      expect({ query, found: ids(await list('supplier-payments', query)) }).toEqual({ query, found: [given.id] });
    }
    expect((await list('supplier-payments')).data).toEqual([expect.objectContaining({ supplier: expect.objectContaining({ id: ctx.supplierId }), oneTimeSupplierName: null, paymentEntryId: null })]);
    expect((await list('supplier-payments', { shop_id: other.id })).data).toEqual([]);
  });

  it('keeps the remarks of a supplier bill that is voided, and stops asking for a voided invoice', async () => {
    if (!E2E_DB_ENABLED) return;
    const bill = ok<Row>(await api.post('/api/v1/supplier-bills').send({ shopId: ctx.shopId, supplierId: ctx.supplierId, billDate: todayDateString(), remarks: 'Freight to be claimed', items: [{ description: 'Transport', quantity: 1, unitCost: 80, gstRate: 0 }] }));
    ok(await api.post(`/api/v1/supplier-bills/${bill.id}/void`).send({ reason: 'Entered twice' }));
    expect(ok<{ status: string; remarks: string }>(await api.get(`/api/v1/supplier-bills/${bill.id}`))).toMatchObject({ status: 'VOID', remarks: 'Freight to be claimed\nVoided: Entered twice' });

    const invoice = ok<Row>(await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: bala, totalValue: 90 }));
    const [open, ended] = await asSystem(async () => {
      const ask = (status: string) => prisma.paymentRequest.create({ data: { companyId: ctx.companyId, invoiceId: invoice.id, amount: 90, recipient: 'bala@e2e.local', status } });
      return [await ask('OPEN'), await ask('CANCELLED')];
    });
    ok(await api.post(`/api/v1/invoices/${invoice.id}/void`).send({ reason: 'Wrong customer' }));
    const after = await asSystem(() => prisma.paymentRequest.findMany({ where: { invoiceId: invoice.id } }));
    expect(after.find((r) => r.id === open.id)).toMatchObject({ status: 'CANCELLED', cancelledAt: expect.any(Date) });
    expect(after.find((r) => r.id === ended.id)).toMatchObject({ status: 'CANCELLED', cancelledAt: null });
  });
});
