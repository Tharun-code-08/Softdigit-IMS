import { randomUUID } from 'crypto';
import { existsSync, readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import request = require('supertest');
import { signStepUpPass } from '../src/common/auth/step-up';
import { MailService } from '../src/common/mail/mail.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { answerIn, differences, listIn } from '../../mobile/src/contracts/check';
import { CONTRACTS } from '../../mobile/src/contracts/index';
import { partsIn } from '../../mobile/src/contracts/parts';
import type { Contract } from '../../mobile/src/contracts/shape';
import { activateBooks } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, grLineItem, todayDateString, uniqueCode, unwrap } from './helpers/e2e-http';
import { addProduct, receive } from './helpers/report-fixture';
import { seedWorkflowMasterData, WORKFLOW_OWNER_PASSWORD, type WorkflowContext } from './helpers/workflow-fixture';

type Row = { id: string };
type Sent = { name: string; path: string; body: object };
/** A version of the app in people's hands: what it reads, and what it sends. */
type Version = { name: string; contracts: readonly Contract[]; compare: typeof differences; requests: Sent[] };

const MOBILE = join(__dirname, '../../mobile');
/** A till has one open shift, so the second is refused, whatever its key. */
const ONCE_ONLY = '/pos/shifts';
const APP_VERSION = (JSON.parse(readFileSync(join(MOBILE, 'package.json'), 'utf8')) as { version: string }).version;

/** Each folder is a copy of src/contracts as it was released (apps/mobile/RELEASE.md). It goes only once no phone can use that version any more. */
function versions(): Version[] {
  const released = join(MOBILE, 'released-contracts');
  const folders = existsSync(released) ? readdirSync(released, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map(({ name }) => name) : [];
  return [['now', join(MOBILE, 'src/contracts')], ...folders.map((name) => [name, join(released, name)])].map(([name, folder]) => ({
    name,
    contracts: (require(join(folder, 'index')) as { CONTRACTS: readonly Contract[] }).CONTRACTS,
    compare: (require(join(folder, 'check')) as { differences: typeof differences }).differences,
    requests: JSON.parse(readFileSync(join(folder, 'requests.json'), 'utf8')) as Sent[],
  }));
}

/** `days` after today, or before it. */
const dayFromToday = (days: number) => new Date(Date.parse(todayDateString()) + days * 24 * 60 * 60_000).toISOString().slice(0, 10);

/**
 * What the phone app reads and what it sends stands in apps/mobile/src/contracts. Here each of its routes is asked as the app asks it, and the answer is held to
 * that: a field that gets another name or another kind, or a new field that a request must have, fails here, before a shop sees it.
 */
describe('What the phone app reads and sends (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  jest.setTimeout(600_000);
  const asSystem = <T>(work: () => Promise<T>) => TenantContext.runWithSystemAccess(work);
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    // An invitation counts as sent once its mail has gone.
    jest.spyOn(app.get(MailService), 'sendTenantMailOrPlatform').mockResolvedValue(undefined as never);
  });
  afterAll(async () => {
    if (app) await app.close();
  });

  const ok = <T>(res: request.Response): T => {
    if (res.status >= 300) throw new Error(`${res.request.method} ${res.request.url} → ${res.status}: ${JSON.stringify(res.body)}`);
    return unwrap<T>(res.body);
  };

  /** `like`: the route whose page shows the same, when a step answers with the whole record. */
  type Asked = { id?: string; query?: object; body?: object; key?: string; like?: string };
  /** The owner of a company on their phone. Every answer is kept under its route. */
  async function phoneOf(ctx: WorkflowContext) {
    const device = `answers-${uniqueCode('D')}`;
    const headers = { 'X-Client': 'mobile-app', 'X-Device-Id': device, 'X-Device-Name': 'Pixel', 'X-App-Version': APP_VERSION };
    const signedIn = ok<{ refreshToken: string; user: Row }>(await http().post('/api/v1/auth/mobile/login').set(headers).send({ email: ctx.user.email, password: WORKFLOW_OWNER_PASSWORD }));
    const answers = new Map<string, unknown[]>();
    const renewed = await http().post('/api/v1/auth/mobile/refresh').set(headers).send({ refreshToken: signedIn.refreshToken });
    answers.set('POST /auth/mobile/refresh', [renewed.body]);
    const auth = { ...headers, Authorization: `Bearer ${ok<{ accessToken: string }>(renewed).accessToken}` };
    /** "It is me", as the app shows it for money. */
    const pass = () => signStepUpPass(app.get(ConfigService), signedIn.user.id, device).token;

    const send = (path: string, body: object, key: string = randomUUID()) => http().post(`/api/v1${path}`).set({ ...auth, 'X-Idempotency-Key': key, 'X-Step-Up': pass() }).send(body);
    async function keep<T>(route: string, res: request.Response): Promise<T> {
      const answer = ok<T>(res);
      answers.set(route, [...(answers.get(route) ?? []), res.body]);
      return answer;
    }
    return {
      answers,
      send,
      get: async <T = unknown>(route: string, { id = '', query = {} }: Asked = {}) => keep<T>(`GET ${route}`, await http().get(`/api/v1${route.replace(/:\w+/, id)}`).set(auth).query(query)),
      post: async <T = Row>(route: string, { id = '', body = {}, key, like = `POST ${route}` }: Asked) => keep<T>(like, await send(route.replace(/:\w+/, id), body, key)),
    };
  }

  /** One of each record, with everything that can hang on it, and each route of the app asked for it. */
  async function answersOfACompany(): Promise<Map<string, unknown[]>> {
    const ctx = await seedWorkflowMasterData(app);
    const { shopId, productId, customerId, supplierId, storageLocationId, companyId } = ctx;
    const website = authed(app, ctx.token);
    const today = todayDateString();
    const { accounts, booksStartDate } = await activateBooks(app, ctx, {
      // Long overdue, for both homes.
      beforeActivate: async () => {
        ok(await website.post('/api/v1/invoices').send({ shopId, customerId, totalValue: 100, invoiceDate: dayFromToday(-40), dueDate: dayFromToday(-10) }));
        ok(await website.post('/api/v1/supplier-bills').send({ shopId, supplierId, billDate: dayFromToday(-40), dueDate: dayFromToday(-10), supplierInvoiceNumber: uniqueCode('OLD'), items: [{ description: 'Rent', quantity: 1, unitCost: 100, gstRate: 0 }] }));
      },
    });
    const inBooks = booksStartDate.slice(0, 10);
    const phone = await phoneOf(ctx);
    const item = { productId, quantity: 2, unitPrice: 30, uom: 'PCS' };

    // The start.
    await phone.get('/me/config');
    await phone.get('/shops');
    // Where they are signed in: this phone, and one to which the sign-in was carried over.
    const here = await asSystem(() => prisma.session.findFirstOrThrow({ where: { userId: ctx.user.id, client: 'mobile-app', revokedAt: null }, select: { id: true } }));
    await asSystem(() => prisma.session.create({ data: { userId: ctx.user.id, refreshHash: 'none', client: 'mobile-app', deviceId: uniqueCode('NEW'), deviceName: 'Pixel 9', restoredFromId: here.id } }));
    const { sessions } = await phone.get<{ sessions: { restored: boolean }[] }>('/auth/sessions');
    expect(sessions.map(({ restored }) => restored)).toEqual(expect.arrayContaining([true, false]));

    // Products, one of them sold out, and codes: of a box, and one that nobody knows.
    await addProduct(app, ctx, { description: 'Nearly gone', purchasePrice: 5, sellingPrice: 10, minStockLevel: 10 });
    const { units } = ok<{ units: { id: string; code: string }[] }>(await website.post('/api/v1/uoms/standard'));
    const box = units.find(({ code }) => code === 'BOX')!;
    const boxCode = uniqueCode('BOX');
    ok(await website.put(`/api/v1/products/${productId}/units`).send({ units: [{ uomId: box.id, factor: 12 }] }));
    ok(await website.post(`/api/v1/barcodes/products/${productId}`).send({ barcodeValue: boxCode, uomId: box.id }));
    await phone.get('/barcodes/lookup', { query: { code: boxCode, source: 'CAMERA', shopId } });
    await phone.get('/barcodes/lookup', { query: { code: uniqueCode('NOBODY'), source: 'CAMERA', shopId } });
    // What the phone keeps for work without a signal, beside the lists below.
    await phone.get('/barcodes', { query: { limit: 500 } });
    await phone.get('/storage-locations');

    // Buying: an order, a part of it received and billed, and a bill without goods.
    const order = await phone.post('/purchase-orders', { body: { shopId, poDate: today, supplier: 'E2E Supplier', supplierId, items: [{ productId, orderQty: 50, rate: 10 }] } });
    ok(await website.post(`/api/v1/purchase-orders/${order.id}/confirm`));
    const goods = await phone.post('/goods-receipts', {
      body: { grDate: today, shopId, receiptType: 'PARTIAL', receiptSource: 'PURCHASE_ORDER', purchaseOrderId: order.id, supplierName: 'E2E Supplier', items: [grLineItem({ productId, storageLocationId, quantity: 30, purchaseRate: 10 })] },
    });
    ok(await website.post(`/api/v1/goods-receipts/${goods.id}/post`));
    // What is said about it, with a file that has not arrived yet, and something that was deleted again.
    const COMMENTS = '/goods-receipts/:id/comments';
    await phone.post(COMMENTS, { id: goods.id, body: { key: randomUUID(), body: 'Two boxes came wet', files: [{ key: randomUUID(), name: 'photo-1.jpg', size: 1200 }] } });
    const wrong = await phone.post(COMMENTS, { id: goods.id, body: { key: randomUUID(), body: 'On the wrong receipt' } });
    ok(await website.delete(`/api/v1/goods-receipts/${goods.id}/comments/${wrong.id}`));
    // A draft of the rest, in boxes: it can still be changed, so its lines are read whole.
    const boxes = await phone.post('/goods-receipts', {
      body: { grDate: today, shopId, receiptType: 'PARTIAL', receiptSource: 'PURCHASE_ORDER', purchaseOrderId: order.id, supplierName: 'E2E Supplier', items: [{ ...grLineItem({ productId, storageLocationId, quantity: 1, uom: 'BOX', purchaseRate: 100 }), batchNumber: 'B-2', serialNumbers: ['S-1'] }] },
    });
    const goodsBill = await phone.post('/supplier-bills/from-gr/:id', { id: goods.id, body: { supplierId, supplierInvoiceNumber: uniqueCode('GR') } });
    const line = { description: 'Civil work', accountId: accounts.repairs_maintenance, quantity: 1, unitCost: 200_000, gstRate: 18 };
    const { sections } = ok<{ sections: { id: string; code: string }[] }>(await website.get('/api/v1/accounting/tds'));
    const contractor = await asSystem(() => prisma.supplier.create({ data: { companyId, supplierCode: uniqueCode('CON'), supplierName: `Contractor ${uniqueCode('')}`, tdsSectionId: sections.find(({ code }) => code === '194C')!.id } }));
    await phone.post('/supplier-bills/preview', { body: { shopId, supplierId: contractor.id, billDate: today, items: [line] } });
    const expense = await phone.post('/supplier-bills', { body: { shopId, supplierId, billDate: today, supplierInvoiceNumber: uniqueCode('EXP'), items: [{ ...line, unitCost: 500 }] } });
    const [{ name: way }] = await phone.get<{ name: string }[]>('/supplier-payments/modes-of-payment');
    const spent = await phone.post('/supplier-payments', { body: { supplierBillId: expense.id, paymentDate: today, amount: 10, method: way } });

    // What suppliers are asked for prices of, and the answer of one.
    const asked = ok<{ id: string; items: Row[] }>(await website.post('/api/v1/rfqs').send({ shopId, rfqDate: today, title: 'Prices for rice', suppliers: [supplierId], items: [{ productId, quantity: 10, uom: 'PCS' }] }));
    ok(await website.post(`/api/v1/rfqs/${asked.id}/send`));
    const offer = ok<Row>(await website.post('/api/v1/quotations').send({ rfqId: asked.id, supplierId, items: [{ rfqItemId: asked.items[0].id, productId, quantity: 10, uom: 'PCS', unitPrice: 9 }] }));
    ok(await website.post(`/api/v1/quotations/${offer.id}/submit`));
    await phone.get('/rfqs');
    await phone.get('/rfqs/:id', { id: asked.id });
    await phone.get('/quotations', { query: { rfq_id: asked.id } });

    // Selling: a quote, an order with its delivery and its bill, and a bill with everything that can hang on it.
    await phone.post('/sales-quotations/preview', { body: { customerId, quoteDate: today, items: [item] } });
    const quote = await phone.post('/sales-quotations', { body: { customerId, quoteDate: today, items: [item] } });
    await phone.post('/sales-orders/preview', { body: { shopId, customerId, orderDate: today, items: [item] } });
    const key = randomUUID();
    const sold = await phone.post('/sales-orders', { body: { shopId, customerId, orderDate: today, items: [item] }, key });
    await phone.get('/saves/:key', { id: key });
    await phone.get('/saves/:key', { id: randomUUID() });
    ok(await website.post(`/api/v1/sales-orders/${sold.id}/confirm`));
    ok(await website.post('/api/v1/invoices').send({ shopId, customerId, salesOrderId: sold.id, invoiceDate: today }));
    await asSystem(() => prisma.deliveryNote.create({ data: { companyId, shopId, customerId, salesOrderId: sold.id, dnNumber: uniqueCode('DN'), dnDate: new Date(today) } }));
    const billBody = { shopId, customerId, invoiceDate: today, items: [{ productId, quantity: 2, uom: 'PCS' }, { description: 'Installation', quantity: 1, unitPrice: 500, gstRate: 18 }] };
    await phone.post('/invoices/preview', { body: billBody });
    const bill = await phone.post('/invoices', { body: billBody });
    const [{ name: paidBy }] = await phone.get<{ name: string }[]>('/payments/modes-of-payment');
    const receipt = await phone.post('/payments', { body: { invoiceId: bill.id, receiptDate: today, amount: 10, method: paidBy } });
    ok(await website.post('/api/v1/credit-notes').send({ customerId, invoiceId: bill.id, creditDate: today, reason: 'Price agreed lower', items: [{ description: 'Price adjustment', quantity: 1, unitPrice: 20, gstRate: 18 }] }));

    // Goods that go out.
    const issue = await phone.post('/goods-issues', { body: { giDate: today, shopId, issueType: 'Others', otherReason: 'Sample', items: [{ productId, quantity: 1, uom: 'PCS', serialNumbers: ['S-1'] }] } });

    // The till: a sale in the shift of a till, and one that is more than there is.
    const till = ok<Row>(await website.post('/api/v1/pos/profiles').send({ name: 'Counter 1', shopId, paymentMethods: ['CASH', 'UPI'], requiresShift: true, defaultCustomerId: customerId }));
    const SHIFT = 'GET /pos/shifts/:id';
    const shift = await phone.post('/pos/shifts', { body: { shopId, posProfileId: till.id, openingCash: 500 }, like: SHIFT });
    const cart = { shopId, posProfileId: till.id, lines: [{ productId, quantity: 1 }] };
    const { totals } = await phone.post<{ totals: { totalValue: string } }>('/pos/sales/preview', { body: cart });
    await phone.post('/pos/sales/preview', { body: { ...cart, lines: [{ productId, quantity: 1000 }] } });
    const { invoice: counter } = await phone.post<{ invoice: Row }>('/pos/sales', { body: { ...cart, payments: [{ method: 'CASH', amount: Number(totals.totalValue) }] } });
    await phone.get('/pos/sales', { query: { shopId } });
    await phone.get('/pos/profiles', { query: { shopId } });
    await phone.get('/pos/shifts', { query: { shopId } });
    const { expectedCash } = await phone.get<{ expectedCash: string }>('/pos/shifts/:id', { id: shift.id });
    await phone.post('/pos/shifts/:id/close', { id: shift.id, body: { actualCash: Number(expectedCash) }, like: SHIFT });
    await phone.get('/pos/shifts', { query: { shopId, status: 'CLOSED' } });

    const waiting = await asSystem(() =>
      prisma.approvalRequest.create({ data: { companyId, requestedBy: ctx.user.id, assignedTo: ctx.user.id, approvalType: 'PURCHASE_ORDER', referenceId: order.id, documentNumber: 'PO-1', amount: 400, description: 'A large order' }, select: { id: true } }),
    );
    await phone.get('/approvals', { query: { box: 'mine', status: 'PENDING', sortBy: 'createdAt', sortOrder: 'asc', limit: 25 } });

    // What the portals have said of the bill. Last, as it changes how the next bills are made.
    await asSystem(async () => {
      await prisma.ewayBill.create({ data: { ewayBillNumber: uniqueCode('EWB'), documentNumber: uniqueCode('DOC'), documentDate: new Date(today), shopId, invoiceId: bill.id, fromName: 'Our shop', toName: 'E2E Customer' } });
      const registration = await prisma.gstRegistration.create({ data: { companyId, gstin: '27AAPFU0939F1ZV', stateCode: '27' } });
      await prisma.einvoiceDocument.create({ data: { companyId, registrationId: registration.id, documentType: 'INVOICE', documentId: bill.id, documentNumber: 'INV', status: 'FAILED', errorMessage: 'The portal refused it' } });
      // The bill of the till has its number, and its buyer one of GST.
      await prisma.einvoiceDocument.create({
        data: { companyId, registrationId: registration.id, documentType: 'INVOICE', documentId: counter.id, documentNumber: 'INV-2', status: 'GENERATED', irn: 'a1b2'.repeat(16), ackNumber: '112010054321', ackDate: new Date() },
      });
      await prisma.customer.update({ where: { id: customerId }, data: { taxId: '27AAPFU0939F1ZV' } });
    });

    // Everything by itself, and in its list.
    const records: [string, string[]][] = [
      ['/approvals/:id', [waiting.id]], ['/purchase-orders/:id', [order.id]], ['/goods-receipts/:id', [goods.id, boxes.id]], [COMMENTS, [goods.id]], ['/supplier-bills/:id', [goodsBill.id, expense.id]], ['/supplier-payments/:id', [spent.id]],
      ['/sales-quotations/:id', [quote.id]], ['/sales-orders/:id', [sold.id]], ['/invoices/:id', [bill.id, counter.id]], ['/payments/:id', [receipt.id]], ['/goods-issues/:id', [issue.id]],
      ['/products/:id', [productId]], ['/customers/:id', [customerId]], ['/suppliers/:id', [supplierId]],
    ];
    for (const [route, ids] of records) for (const id of ids) await phone.get(route, { id });
    const PAGE = { take: 25 };
    for (const route of ['/goods-receipts', '/supplier-bills', '/sales-quotations', '/sales-orders', '/invoices', '/payments', '/goods-issues', '/customers', '/suppliers']) await phone.get(route, { query: PAGE });
    await phone.get('/supplier-payments', { query: { ...PAGE, include_reversed: 'true' } });
    for (const route of ['/products', '/purchase-orders']) await phone.get(route, { query: { limit: 25 } });
    // What is still to come, and what is still to pay. Each has something here: a part of the order, and the old bills.
    for (const [route, query] of [['/purchase-orders', { limit: 25, lifecycle: 'TO_RECEIVE' }], ['/invoices', { ...PAGE, unpaid: true }], ['/supplier-bills', { ...PAGE, unpaid: true }]] as const) {
      await phone.get(route, { query });
      const { rows } = listIn(phone.answers.get(`GET ${route}`)?.slice(-1)[0]);
      expect([route, Array.isArray(rows) && rows.length > 0]).toEqual([route, true]);
    }
    await phone.get('/dashboard/summary', { query: { shop_id: shopId, date_from: today, date_to: today } });
    await phone.get('/finance/overview');

    // Cash and bank from the books, and a cash expense, which an approver could be asked for.
    ok(await website.post('/api/v1/users').send({ name: 'Asha', email: `asha-${randomUUID().slice(0, 8)}@e2e.local`, password: WORKFLOW_OWNER_PASSWORD, roleId: 'ADMIN', shopId }));
    ok(await website.post('/api/v1/accounting/bank-accounts').send({ bankName: 'HDFC Bank', accountNumber: '50200012344821' }));
    await phone.post('/accounting/cash-expenses', { body: { shopId, accountId: accounts.office_rent, amount: 200, method: 'Cash', date: inBooks, note: 'Tea and snacks', reference: '77' } });
    await phone.get('/accounting/cash-expenses', { query: { ...PAGE, shop_id: shopId } });
    await phone.get('/accounting/cash-expenses/approvers');
    await phone.get('/accounting/bank-accounts');
    const { rows: balances } = await phone.get<{ rows: { accountId: string; accountType: string | null }[] }>('/accounting/reports/trial-balance', { query: { from: inBooks, to: inBooks, cashAtZero: true } });
    const cash = balances.find(({ accountType }) => accountType === 'CASH');
    await phone.get('/accounting/reports/general-ledger', { query: { accountId: cash?.accountId, from: inBooks, to: inBooks, take: 25 } });
    // The day of the shop, with the shift of above. It was counted and sent back: so it has a count, and its figures are those of now again.
    const day = ok<Row>(await website.post('/api/v1/store-closings').send({ shopId }));
    ok(await website.post(`/api/v1/store-closings/${day.id}/submit`).send({ actualCash: 1, varianceReason: 'Change given wrongly' }));
    ok(await website.post(`/api/v1/store-closings/${day.id}/reject`).send({ reason: 'Count it again' }));
    const [counted] = await phone.get<{ cashExpenses: string }[]>('/store-closings', { query: { shop_id: shopId } });
    expect(counted).toMatchObject({ actualCash: expect.anything(), varianceReason: 'Change given wrongly', rejectionReason: 'Count it again', submittedById: ctx.user.id });
    expect(Number(counted.cashExpenses)).toBeGreaterThan(0);

    // E-way bills that end soon and that are over, and the settings of a company whose own credentials at the portal were verified.
    await asSystem(async () => {
      const hours = (many: number) => new Date(Date.now() + many * 60 * 60_000);
      for (const validUpto of [hours(5), hours(-5)]) {
        await prisma.ewayBill.create({ data: { ewayBillNumber: uniqueCode('EWB'), documentNumber: uniqueCode('DOC'), documentDate: new Date(today), shopId, fromName: 'Our shop', toName: 'E2E Customer', status: 'GENERATED', validUpto } });
      }
      await prisma.gstRegistration.updateMany({ where: { companyId }, data: { gspProvider: 'MOCK', gspVerifiedAt: new Date() } });
    });
    await phone.get('/compliance/summary');
    await phone.get('/me/config');

    // The people: one with another shop beside the home shop, and one who was invited. Last, as a second shop makes other lists.
    const mail = (name: string) => `${name}-${randomUUID().slice(0, 8)}@e2e.local`;
    const second = await asSystem(() => prisma.shop.create({ data: { companyId, shopNumber: uniqueCode('S2'), shopName: 'Second shop', address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: mail('shop') }, select: { id: true } }));
    const person = ok<Row>(await website.post('/api/v1/users').send({ name: 'Ravi', email: mail('ravi'), password: WORKFLOW_OWNER_PASSWORD, roleId: 'SALES', shopId }));
    ok(await website.put(`/api/v1/users/${person.id}/shop-access`).send({ grants: [{ shopId: second.id, role: 'VIEWER' }] }));
    await phone.post('/users/invite', { body: { email: mail('anil'), name: 'Anil', roleId: 'SALES', shopId } });
    for (const route of ['/users', '/users/roles/list', '/users/invitations']) await phone.get(route);
    for (const route of ['/users/:id', '/users/:id/shop-access']) await phone.get(route, { id: person.id });
    return phone.answers;
  }

  it('answers every route as each version of the app reads it', async () => {
    if (!E2E_DB_ENABLED) return;
    const answers = await answersOfACompany();
    const of = ({ method, path }: Contract) => answers.get(`${method} ${path}`) ?? [];

    const wrong = versions().flatMap(({ name: version, contracts, compare }) =>
      contracts.flatMap((contract) => {
        const bodies = of(contract);
        if (bodies.length === 0) return [`${version}: this test asks nothing for ${contract.method} ${contract.path}`];
        return bodies.flatMap((body) => compare(contract, body).map(({ field, expected, got }) => `${version}: ${contract.name}: ${field} expected ${expected}, got ${got}`));
      }),
    );
    expect([...new Set(wrong)]).toEqual([]);

    // An empty list or a null proves nothing about what would stand in it, so each part has to have been there once.
    const neverSeen = CONTRACTS.flatMap((contract) => {
      const seen = new Map<string, boolean>();
      for (const body of of(contract)) for (const [part, isThere] of partsIn(contract, contract.pages ? listIn(body).rows : answerIn(body))) seen.set(part, isThere || seen.get(part) === true);
      return [...seen].filter(([, isThere]) => !isThere).map(([part]) => `${contract.name}: ${part}`);
    });
    expect(neverSeen).toEqual([]);

    // And this is what a field with another name looks like.
    const bill = CONTRACTS.find(({ name }) => name === 'invoice.one')!;
    const renamed = JSON.parse(JSON.stringify(of(bill)[0]).replaceAll('"gstRate"', '"taxRate"')) as unknown;
    expect(differences(bill, renamed)[0]).toEqual({ field: 'items.0.gstRate', expected: 'amount', got: 'missing' });
  });

  // Not it.each: the test kit gives only plain tests their access to the database.
  for (const { name: version, contracts, compare, requests } of versions()) {
    it(`takes what the app sends, and answers it (${version})`, async () => {
      if (!E2E_DB_ENABLED) return;
      const ctx = await seedWorkflowMasterData(app);
      const { shopId, productId, customerId, supplierId, storageLocationId } = ctx;
      const website = authed(app, ctx.token);
      const today = todayDateString();
      // As the requests say it: the sale is paid to the paisa, and the receipt is that of the supplier.
      await asSystem(async () => {
        await prisma.product.update({ where: { id: productId }, data: { sellingPrice: 20, gstRate: 0 } });
        await prisma.supplier.update({ where: { id: supplierId }, data: { supplierName: 'Kumar Traders' } });
      });
      const receiptId = await receive(app, ctx, productId, 50, 10, 'Kumar Traders');
      const { id: grItemId } = await asSystem(() => prisma.goodsReceiptItem.findFirstOrThrow({ where: { grHeaderId: receiptId }, select: { id: true } }));
      const order = ok<Row>(await website.post('/api/v1/purchase-orders').send({ shopId, poDate: today, supplier: 'Kumar Traders', supplierId, items: [{ productId, orderQty: 5, rate: 10 }] }));
      ok(await website.post(`/api/v1/purchase-orders/${order.id}/confirm`));
      const invoice = ok<Row>(await website.post('/api/v1/invoices').send({ shopId, customerId, totalValue: 500, invoiceDate: today }));
      const supplierBill = ok<Row>(await website.post('/api/v1/supplier-bills').send({ shopId, supplierId, billDate: today, supplierInvoiceNumber: uniqueCode('ANY'), items: [{ description: 'Rent', quantity: 1, unitCost: 500, gstRate: 0 }] }));

      const rfq = ok<{ id: string; items: Row[] }>(await website.post('/api/v1/rfqs').send({ shopId, rfqDate: today, title: 'Prices for rice', suppliers: [supplierId], items: [{ productId, quantity: 10, uom: 'PCS' }] }));
      ok(await website.post(`/api/v1/rfqs/${rfq.id}/send`));

      // A company that keeps its books, for what is written in them. The other one does not, as its bills name no account.
      const books = await seedWorkflowMasterData(app);
      const { accounts, booksStartDate } = await activateBooks(app, books);
      const bookkeeper = await phoneOf(books);

      const phone = await phoneOf(ctx);
      const known: Record<string, string> = {
        shopId, productId, customerId, supplierId, storageLocationId, receiptId, grItemId, today, later: dayFromToday(30),
        orderId: order.id, invoiceId: invoice.id, supplierBillId: supplierBill.id, rfqId: rfq.id, rfqItemId: rfq.items[0].id, words: 'Words',
      };
      const refused: string[] = [];
      for (const [index, { name, path, body }] of requests.entries()) {
        const isInBooks = path.startsWith('/accounting/');
        const own: Record<string, string> = { ...known, ...(isInBooks ? { shopId: books.shopId, expenseAccountId: accounts.office_rent, today: booksStartDate.slice(0, 10) } : {}), key: randomUUID(), CODE: `${uniqueCode('SENT')}-${index}`, email: `sent-${randomUUID().slice(0, 8)}@e2e.local`, name: `Somebody ${uniqueCode('N')}-${index}` };
        const filled = (text: string) =>
          text.replace(/\{(\w+)\}/g, (_whole, word: string) => {
            if (!(word in own)) throw new Error(`${name}: this test does not know what {${word}} stands for`);
            return own[word];
          });
        const send = () => (isInBooks ? bookkeeper : phone).send(filled(path), JSON.parse(filled(JSON.stringify(body))) as object, own.key);
        const res = await send();
        if (res.status >= 300) {
          refused.push(`${name}: ${res.status} ${JSON.stringify((res.body as { error?: unknown }).error ?? res.body)}`);
          continue;
        }
        // After a lost answer the app sends it once more under the same key, and reads that answer the same way.
        const again = path === ONCE_ONLY ? [] : [await send()];
        const contract = contracts.find((one) => one.method === 'POST' && one.path === path.replace(/\{\w+\}/g, ':id'));
        for (const { status, body: answer } of [res, ...again]) {
          if (status >= 300) refused.push(`${name}, sent again: ${status} ${JSON.stringify(answer)}`);
          else if (contract) refused.push(...compare(contract, answer).map(({ field, expected, got }) => `${name}: ${field} expected ${expected}, got ${got}`));
        }
      }
      expect(refused).toEqual([]);
    });
  }
});
