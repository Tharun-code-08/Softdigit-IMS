import { randomUUID } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import request = require('supertest');
import { AuthService } from '../src/modules/auth/auth.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { accountBalance, activateBooks } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

type Json = Record<string, any>;
type Shop = WorkflowContext & { accounts: Record<string, string>; today: string };
type Expense = { id: string; entryNumber: string; status: string; amount: string; rejectionReason: string | null };
type Day = { id: string; status: string; cashExpenses: string; expectedCash: string; variance: string };

/**
 * A cash expense over HTTP on a real database, and the store closing of its day: what leaves the drawer is expected to be
 * missing from it, so a day that was counted exactly ends without a difference and the books hold what was counted.
 */
describe('Cash expenses and the store closing (e2e)', () => {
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

  async function call(token: string, method: 'get' | 'post' | 'patch' | 'put', path: string, status: number, body?: Json, headers: Record<string, string> = {}) {
    const asked = request(app.getHttpServer())[method](`/api/v1${path}`).set({ Authorization: `Bearer ${token}`, ...headers });
    const res = await (body ? asked.send(body) : asked);
    expect({ path, status: res.status, body: res.body }).toMatchObject({ path, status });
    return status < 400 ? unwrap<any>(res.body) : res.body.error;
  }

  /** A shop whose books start today, with a tin of petty cash beside its drawer. */
  async function shopWithBooks(): Promise<Shop> {
    const ctx = await seedWorkflowMasterData(app);
    const { accounts, booksStartDate } = await activateBooks(app, ctx);
    await call(ctx.token, 'post', '/accounting/modes-of-payment', 201, { name: 'Petty cash', type: 'CASH', accountId: accounts.petty_cash });
    return { ...ctx, accounts, today: booksStartDate };
  }
  async function colleague(shop: WorkflowContext, role: RoleName) {
    const { id: roleId } = await prisma.role.findFirstOrThrow({ where: { name: role } });
    const email = `expense-${randomUUID().slice(0, 8)}@e2e.local`;
    const { id } = await prisma.user.create({ data: { name: `Colleague ${role}`, email, passwordHash: await bcrypt.hash(randomUUID(), 4), roleId, shopId: shop.shopId } });
    return { id, token: (await app.get(AuthService, { strict: false }).issueSessionForUser(id)).accessToken };
  }

  const spend = (shop: Shop, status = 201, more: Json = {}, { token = shop.token, key }: { token?: string; key?: string } = {}) =>
    call(token, 'post', '/accounting/cash-expenses', status, { shopId: shop.shopId, accountId: shop.accounts.office_rent, amount: 200, method: 'Cash', note: 'Tea and snacks', ...more }, key ? { 'X-Idempotency-Key': key } : {});
  const listed = async (shop: Shop, token = shop.token): Promise<Expense[]> => call(token, 'get', '/accounting/cash-expenses', 200);
  const startDay = (shop: Shop): Promise<Day> => call(shop.token, 'post', '/store-closings', 201, { shopId: shop.shopId, closingDate: shop.today, openingCash: 1000 });
  const dayOf = async (shop: Shop): Promise<Day> => (await call(shop.token, 'get', `/store-closings?shop_id=${shop.shopId}`, 200))[0];
  const figures = ({ cashExpenses, expectedCash }: Day) => [Number(cashExpenses), Number(expectedCash)];
  const count = (shop: Shop, id: string, actualCash: number, status = 201, more: Json = {}) => call(shop.token, 'post', `/store-closings/${id}/submit`, status, { actualCash, ...more });
  async function finish(shop: Shop, id: string, approver: { token: string }) {
    await call(approver.token, 'post', `/store-closings/${id}/approve`, 201);
    await call(shop.token, 'post', `/store-closings/${id}/complete`, 201);
  }
  const balance = (shop: Shop, account: string) => accountBalance(app, shop.companyId, account);

  it('leaves no difference on a day whose drawer is counted exactly, with a supplier paid from it too', async () => {
    if (!E2E_DB_ENABLED) return;
    const shop = await shopWithBooks();
    const admin = await colleague(shop, RoleName.ADMIN);
    const day = await startDay(shop);

    const made: Expense = await spend(shop);
    expect(made).toMatchObject({ status: 'POSTED', amount: '200.00', method: 'Cash', note: 'Tea and snacks', account: { id: shop.accounts.office_rent }, paidFrom: { id: shop.accounts.cash }, createdBy: { id: shop.user.id } });
    // Petty cash never was in the drawer.
    expect(await spend(shop, 201, { amount: 70, method: 'petty cash' })).toMatchObject({ status: 'POSTED', paidFrom: { id: shop.accounts.petty_cash } });
    const bill = await call(shop.token, 'post', '/supplier-bills', 201, { supplierId: shop.supplierId, shopId: shop.shopId, items: [{ description: 'Cleaning', accountId: shop.accounts.office_rent, quantity: 1, unitCost: 500, gstRate: 0 }] });
    await call(shop.token, 'post', '/supplier-payments', 201, { supplierBillId: bill.id, amount: 300, method: 'CASH' });
    await call(shop.token, 'post', '/supplier-payments', 201, { supplierBillId: bill.id, amount: 100, method: 'Bank transfer' });

    // 1000 in the morning, 200 and 300 paid from it.
    expect(figures(await dayOf(shop))).toEqual([500, 500]);
    const counted: Day = await count(shop, day.id, 500);
    expect([...figures(counted), Number(counted.variance)]).toEqual([500, 500, 0]);
    // The day summary of the till has every part of it, so that the page adds up.
    const { closing } = await call(shop.token, 'get', `/pos/day-summary?shopId=${shop.shopId}&date=${shop.today}`, 200);
    const [opening, received, handedBack] = [closing.openingCash, closing.cashSales, closing.cashRefunds].map(Number);
    expect([opening, received, handedBack, ...figures(closing)]).toEqual([1000, 0, 0, 500, 500]);
    await finish(shop, day.id, admin);

    // The money left Cash once: nothing was booked as short.
    expect(await balance(shop, shop.accounts.cash)).toBe('-500.00');
    expect(await balance(shop, shop.accounts.cash_short_over)).toBe('0.00');
    expect(await balance(shop, shop.accounts.petty_cash)).toBe('-70.00');
    expect(await prisma.glVoucher.count({ where: { companyId: shop.companyId, sourceType: 'STORE_CLOSING' } })).toBe(0);
    expect((await call(shop.token, 'get', '/accounting/reports/trial-balance', 200)).balanced).toBe(true);
  });

  it('is saved once for each key, also sent twice at once, and the look-up of the save finds it', async () => {
    if (!E2E_DB_ENABLED) return;
    const shop = await shopWithBooks();
    const key = randomUUID();
    const [first, twin] = await Promise.all([spend(shop, 201, {}, { key }), spend(shop, 201, {}, { key })]);
    expect(twin.id).toBe(first.id);
    expect(await call(shop.token, 'get', `/saves/${key}`, 200)).toEqual({ saved: true, kind: 'cash-expense', id: first.id });
    expect(await listed(shop)).toHaveLength(1);
    expect(await balance(shop, shop.accounts.cash)).toBe('-200.00');

    // Another amount is another expense: it is refused, not taken for the first.
    expect((await spend(shop, 409, { amount: 300 }, { key })).message).toBeTruthy();
    expect(await listed(shop)).toHaveLength(1);

    // Once the day is counted a late repeat still gets its answer.
    const day = await startDay(shop);
    await count(shop, day.id, 800);
    expect((await spend(shop, 201, {}, { key })).id).toBe(first.id);
  });

  it('neither comes nor goes once its day is counted, until the count is sent back', async () => {
    if (!E2E_DB_ENABLED) return;
    const shop = await shopWithBooks();
    const admin = await colleague(shop, RoleName.ADMIN);
    const first: Expense = await spend(shop);
    const day = await startDay(shop);
    await count(shop, day.id, 800);

    expect(await spend(shop, 409, { amount: 50 })).toMatchObject({ code: 'DAY_COUNTED', message: expect.stringContaining('is already counted. Choose another day, or pay from another account.') });
    expect(await call(shop.token, 'post', `/accounting/journal-entries/${first.id}/cancel`, 409, { reason: 'Typed twice' })).toMatchObject({ code: 'DAY_COUNTED' });
    // Money from elsewhere has nothing to do with the count.
    await spend(shop, 201, { amount: 50, method: 'Petty cash' });
    expect(await listed(shop)).toHaveLength(2);
    expect(await balance(shop, shop.accounts.cash)).toBe('-200.00');

    await call(admin.token, 'post', `/store-closings/${day.id}/reject`, 201, { reason: 'Count again' });
    await spend(shop, 201, { amount: 50 });
    expect(figures(await dayOf(shop))).toEqual([250, 750]);
    await call(shop.token, 'post', `/accounting/journal-entries/${first.id}/cancel`, 201, { reason: 'Typed twice' });
    expect(figures(await dayOf(shop))).toEqual([50, 950]);
    await count(shop, day.id, 950);
    await finish(shop, day.id, admin);
    expect(await balance(shop, shop.accounts.cash)).toBe('-50.00');
    expect(await balance(shop, shop.accounts.cash_short_over)).toBe('0.00');
  });

  it('above the limit waits for its approver, and its money is missing from the drawer meanwhile', async () => {
    if (!E2E_DB_ENABLED) return;
    const shop = await shopWithBooks();
    const [admin, accountant] = [await colleague(shop, RoleName.ADMIN), await colleague(shop, RoleName.ACCOUNTANT)];
    await call(shop.token, 'patch', '/accounting/settings', 200, { journalApprovalThreshold: 300 });
    const day = await startDay(shop);

    expect(await spend(shop, 400, { amount: 300 })).toMatchObject({ code: 'APPROVER_REQUIRED', message: 'Entries of 300.00 or more need an approver' });
    const approvers: { id: string }[] = await call(shop.token, 'get', '/accounting/cash-expenses/approvers', 200);
    expect(approvers.map(({ id }) => id)).toEqual(expect.arrayContaining([accountant.id]));
    expect(approvers.map(({ id }) => id)).not.toContain(shop.user.id);

    const refused: Expense = await spend(shop, 201, { amount: 300, approverId: accountant.id });
    const agreed: Expense = await spend(shop, 201, { amount: 400, approverId: accountant.id });
    expect([refused.status, agreed.status]).toEqual(['PENDING_APPROVAL', 'PENDING_APPROVAL']);
    expect(await balance(shop, shop.accounts.cash)).toBe('0.00');
    expect(figures(await dayOf(shop))).toEqual([700, 300]);
    const approvalOf = async (id: string) => (await prisma.journalEntry.findUniqueOrThrow({ where: { id } })).approvalId;

    // Sent back while the day is open: a draft, and the drawer is expected to hold its money again.
    await call(accountant.token, 'post', `/approvals/${await approvalOf(refused.id)}/reject`, 200, { rejectionReason: 'No bill' });
    expect((await listed(shop)).find(({ id }) => id === refused.id)).toMatchObject({ status: 'DRAFT', rejectionReason: 'No bill' });
    expect(figures(await dayOf(shop))).toEqual([400, 600]);

    // Corrected as a journal entry, where a cash line can do without a shop: this one cannot, or no closing would have it.
    const corrected = (shopId?: string) => ({ lines: [{ accountId: shop.accounts.office_rent, debit: 300, shopId: shop.shopId }, { accountId: shop.accounts.cash, credit: 300, shopId }] });
    const entry = `/accounting/journal-entries/${refused.id}`;
    await call(shop.token, 'put', entry, 200, corrected());
    expect((await call(shop.token, 'post', `${entry}/submit`, 400, { approverId: accountant.id })).message).toContain('Choose the shop on the line of the cash account');
    await call(shop.token, 'put', entry, 200, corrected(shop.shopId));

    await count(shop, day.id, 600);
    // The draft does not come in again on this day; what was counted with it can still be approved.
    expect(await call(shop.token, 'post', `${entry}/submit`, 409, { approverId: accountant.id })).toMatchObject({ code: 'DAY_COUNTED' });
    await call(accountant.token, 'post', `/approvals/${await approvalOf(agreed.id)}/approve`, 200, {});
    await finish(shop, day.id, admin);
    expect(await balance(shop, shop.accounts.cash)).toBe('-400.00');
    expect(await balance(shop, shop.accounts.cash_short_over)).toBe('0.00');
  });

  it('saved in the second the day is submitted is either in the count or refused', async () => {
    if (!E2E_DB_ENABLED) return;
    const shop = await shopWithBooks();
    const day = await startDay(shop);
    const send = (path: string, body: Json) => request(app.getHttpServer()).post(`/api/v1${path}`).set('Authorization', `Bearer ${shop.token}`).send(body);
    const [submitted, expense] = await Promise.all([
      send(`/store-closings/${day.id}/submit`, { actualCash: 900, varianceReason: 'Counted at close' }),
      send('/accounting/cash-expenses', { shopId: shop.shopId, accountId: shop.accounts.office_rent, amount: 200, method: 'Cash', note: 'Tea' }),
    ]);
    expect(submitted.status).toBe(201);
    expect([201, 409]).toContain(expense.status);
    expect(figures(unwrap<Day>(submitted.body))).toEqual(expense.status === 201 ? [200, 800] : [0, 1000]);
  });

  it('is for who may write bills, in their own company and its shops, charged to an expense account', async () => {
    if (!E2E_DB_ENABLED) return;
    const shop = await shopWithBooks();
    const other = await shopWithBooks();
    await spend(shop);

    const accountant = await colleague(shop, RoleName.ACCOUNTANT);
    expect(await listed(shop, accountant.token)).toHaveLength(1);
    const staff = await colleague(shop, RoleName.WAREHOUSE_STAFF);
    await spend(shop, 403, {}, { token: staff.token });
    for (const path of ['', '/approvers']) await call(staff.token, 'get', `/accounting/cash-expenses${path}`, 403);

    expect(await listed(other)).toEqual([]);
    await spend(shop, 403, {}, { token: other.token });
    await call(other.token, 'get', `/accounting/cash-expenses?shop_id=${shop.shopId}`, 403);
    await spend(shop, 400, { accountId: other.accounts.office_rent });
    await spend(shop, 400, { accountId: shop.accounts.furniture_fixtures });
    await spend(shop, 400, { date: '2099-01-01' });
    await spend(shop, 400, { amount: 0 });
    await spend(shop, 400, { note: '  ' });
    expect(await listed(shop)).toHaveLength(1);

    // A company whose books are not active has no cash expenses to make.
    const dark = await seedWorkflowMasterData(app);
    const refusal = await request(app.getHttpServer()).post('/api/v1/accounting/cash-expenses').set('Authorization', `Bearer ${dark.token}`).send({ shopId: dark.shopId, accountId: shop.accounts.office_rent, amount: 1, method: 'Cash', note: 'Tea' });
    expect([403, 409]).toContain(refusal.status);
  });
});
