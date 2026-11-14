import type { INestApplication } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { accountBalance, activateBooks } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, login, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

/**
 * Store closing (accounting roadmap Phase 2.5): once the books are active a
 * completed closing posts its cash variance (short: Dr Cash Short/Over / Cr
 * Cash), and nothing else; without active books it posts nothing.
 */
describe('Store closing variance voucher (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  jest.setTimeout(180_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  async function approverFor(shopId: string) {
    const user = await TenantContext.runWithSystemAccess(async () => {
      const role = await prisma.role.findFirstOrThrow({ where: { name: RoleName.ADMIN } });
      return prisma.user.create({
        data: { name: 'Closing approver', email: `closing-${Date.now()}@e2e.local`, passwordHash: await bcrypt.hash('E2eApprover@123', 4), roleId: role.id, shopId, isActive: true },
      });
    });
    return authed(app, (await login(app, user.email, 'E2eApprover@123')).accessToken);
  }

  async function closeTheDay(api: ReturnType<typeof authed>, approver: ReturnType<typeof authed>, closingDate: string, counted: number) {
    const session = unwrap<{ id: string }>((await api.post('/api/v1/store-closings').send({ closingDate, openingCash: 1000 }).expect(201)).body);
    await api.post(`/api/v1/store-closings/${session.id}/submit`).send({ actualCash: counted, varianceReason: 'Counted at close' }).expect(201);
    await approver.post(`/api/v1/store-closings/${session.id}/approve`).expect(201);
    await api.post(`/api/v1/store-closings/${session.id}/complete`).expect(201);
    return session.id;
  }

  it('posts the cash variance of a completed closing once the books are active', async () => {
    if (!E2E_DB_ENABLED) return;

    // Without active books: nothing.
    const dark = await seedWorkflowMasterData(app);
    await closeTheDay(authed(app, dark.token), await approverFor(dark.shopId), new Date().toISOString().slice(0, 10), 990);
    expect(await TenantContext.runWithSystemAccess(() => prisma.glVoucher.count({ where: { companyId: dark.companyId } }))).toBe(0);

    // Active books: counted 990 against 1000 expected → 10 short.
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const { accounts, booksStartDate } = await activateBooks(app, ctx);
    const id = await closeTheDay(api, await approverFor(ctx.shopId), booksStartDate, 990);
    expect(await accountBalance(app, ctx.companyId, accounts.cash, ctx.shopId)).toBe('-10.00');
    expect(await accountBalance(app, ctx.companyId, accounts.cash_short_over, ctx.shopId)).toBe('10.00');
    const voucher = await TenantContext.runWithSystemAccess(() => prisma.glVoucher.findFirst({ where: { companyId: ctx.companyId, sourceType: 'STORE_CLOSING', sourceId: id } }));
    expect(voucher?.postingDate.toISOString().slice(0, 10)).toBe(booksStartDate);
    // Completing again posts nothing more.
    await api.post(`/api/v1/store-closings/${id}/complete`).expect(201);
    expect(await TenantContext.runWithSystemAccess(() => prisma.glVoucher.count({ where: { companyId: ctx.companyId, sourceType: 'STORE_CLOSING' } }))).toBe(1);
    expect(unwrap<{ balanced: boolean }>((await api.get('/api/v1/accounting/reports/trial-balance').expect(200)).body).balanced).toBe(true);
  });
});
