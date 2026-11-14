import type { INestApplication } from '@nestjs/common';
import { ConfigDraftService } from '../src/common/config/config-draft.service';
import { ConfigPublishService } from '../src/common/config/config-publish.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

type Check = { key: string; severity: 'BLOCKER' | 'WARNING'; ok: boolean; detail: string };
type Readiness = { books: string; canActivate: boolean; checks: Check[] };

/**
 * Readiness checklist and activation (accounting roadmap slice 1.5): blockers
 * stop activation, opening balances must net to zero, and once active the
 * books start today, keep their default accounts and cannot be switched off.
 */
describe('Accounting readiness and activation (e2e)', () => {
  let app: INestApplication;
  jest.setTimeout(180_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  it('blocks activation until the books are ready, then activates once and locks the essentials', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const drafts = app.get(ConfigDraftService);
    const publisher = app.get(ConfigPublishService);
    await drafts.create({ companyId: ctx.companyId, moduleKey: 'accounting', enabled: true, actorId: ctx.user.id });
    await publisher.publish({ companyId: ctx.companyId, expectedBaseVersion: 0, actorId: ctx.user.id });
    const api = authed(app, ctx.token);
    await api.post('/api/v1/accounting/setup').send({}).expect(201);
    const accounts = unwrap<{ id: string; templateKey: string | null; code: string }[]>((await api.get('/api/v1/accounting/accounts').expect(200)).body);
    const acc = Object.fromEntries(accounts.filter((a) => a.templateKey).map((a) => [a.templateKey!, a.id]));
    const readiness = async () => unwrap<Readiness>((await api.get('/api/v1/accounting/readiness').expect(200)).body);
    const check = (r: Readiness, key: string) => r.checks.find((c) => c.key === key)!;

    // Fresh books: the chart, period and opening checks pass; PAN and a bank account are missing.
    let r = await readiness();
    expect(r).toMatchObject({ books: 'SETTING_UP', canActivate: false });
    expect(r.checks.filter((c) => c.severity === 'BLOCKER' && !c.ok).map((c) => c.key).sort()).toEqual(['bank_account', 'pan']);
    expect(check(r, 'default_accounts').ok).toBe(true);
    expect(check(r, 'current_period').ok).toBe(true);
    expect(check(r, 'opening_balances').ok).toBe(false);
    const refused = await api.post('/api/v1/accounting/activate').send({});
    expect(refused.status).toBe(409);
    expect(JSON.stringify(refused.body)).toContain('BOOKS_NOT_READY');

    // PAN: validated, stored upper case.
    expect((await api.patch('/api/v1/accounting/settings').send({ pan: 'NOTAPAN' })).status).toBe(400);
    await api.patch('/api/v1/accounting/settings').send({ pan: 'aaacw1234k' }).expect(200);
    expect(unwrap<{ pan: string }>((await api.get('/api/v1/accounting/status').expect(200)).body).pan).toBe('AAACW1234K');

    // A bank account under Bank Accounts.
    const bank = unwrap<{ id: string }>(
      (await api.post('/api/v1/accounting/accounts').send({ parentId: acc.bank_accounts, code: '1121', name: 'HDFC Current Account', accountType: 'BANK' }).expect(201)).body,
    );

    // A one-sided opening leaves Temporary Opening off zero: that blocks activation.
    const opening = (lines: unknown[]) => ({ entryType: 'OPENING', remarks: 'Opening balance', lines });
    const bankOpening = unwrap<{ id: string }>(
      (await api.post('/api/v1/accounting/journal-entries').send(opening([{ accountId: bank.id, debit: 10000 }, { accountId: acc.temporary_opening, credit: 10000 }])).expect(201)).body,
    );
    await api.post(`/api/v1/accounting/journal-entries/${bankOpening.id}/submit`).send({}).expect(201);
    r = await readiness();
    expect(check(r, 'temporary_opening_cleared')).toMatchObject({ ok: false });
    expect(check(r, 'temporary_opening_cleared').detail).toContain('10000.00 Cr');
    expect(r.canActivate).toBe(false);

    // The other side (owner's capital) clears it.
    const capital = unwrap<{ id: string }>(
      (await api.post('/api/v1/accounting/journal-entries').send(opening([{ accountId: acc.temporary_opening, debit: 10000 }, { accountId: acc.owners_capital, credit: 10000 }])).expect(201)).body,
    );
    await api.post(`/api/v1/accounting/journal-entries/${capital.id}/submit`).send({}).expect(201);
    r = await readiness();
    expect(r.checks.filter((c) => c.severity === 'BLOCKER' && !c.ok)).toEqual([]);
    expect(check(r, 'opening_balances').ok).toBe(true);
    expect(r.canActivate).toBe(true);

    // Activate: once.
    const activated = unwrap<{ status: string; booksStartDate: string }>((await api.post('/api/v1/accounting/activate').send({}).expect(201)).body);
    expect(activated.status).toBe('ACTIVE');
    const status = unwrap<{ books: string; booksStartDate: string }>((await api.get('/api/v1/accounting/status').expect(200)).body);
    expect(status).toMatchObject({ books: 'ACTIVE', booksStartDate: activated.booksStartDate });
    expect((await api.post('/api/v1/accounting/activate').send({})).status).toBe(409);
    expect((await readiness()).canActivate).toBe(false);

    // Nothing is posted with a date before the books start.
    const dayBefore = new Date(`${activated.booksStartDate}T00:00:00Z`);
    dayBefore.setUTCDate(dayBefore.getUTCDate() - 1);
    const late = unwrap<{ id: string }>(
      (
        await api
          .post('/api/v1/accounting/journal-entries')
          .send({ postingDate: dayBefore.toISOString().slice(0, 10), lines: [{ accountId: bank.id, debit: 5 }, { accountId: acc.owners_capital, credit: 5 }] })
          .expect(201)
      ).body,
    );
    const lateSubmit = await api.post(`/api/v1/accounting/journal-entries/${late.id}/submit`).send({});
    expect(lateSubmit.status).toBe(400);
    expect(JSON.stringify(lateSubmit.body)).toContain(`The books start on ${activated.booksStartDate}`);

    // Default accounts stay switched on and keep their type; other accounts are free to change.
    expect((await api.patch(`/api/v1/accounting/accounts/${acc.debtors}`).send({ isActive: false })).status).toBe(400);
    expect((await api.patch(`/api/v1/accounting/accounts/${acc.debtors}`).send({ accountType: 'BANK' })).status).toBe(400);
    await api.patch(`/api/v1/accounting/accounts/${acc.debtors}`).send({ name: 'Sundry Debtors' }).expect(200);
    await api.patch(`/api/v1/accounting/accounts/${acc.telephone}`).send({ isActive: false }).expect(200);

    // The accounting module cannot be switched off while the books are active.
    await TenantContext.runWithSystemAccess(() =>
      app.get(PrismaService).tenantModuleConfig.updateMany({ where: { companyId: ctx.companyId, moduleKey: 'accounting', shopId: null }, data: { enabled: false } }),
    );
    const preview = await publisher.compileDraft(ctx.companyId);
    expect(preview.issues).toEqual(expect.arrayContaining([expect.objectContaining({ path: 'modules.accounting.enabled' })]));
    await expect(publisher.publish({ companyId: ctx.companyId, expectedBaseVersion: preview.baseVersion, actorId: ctx.user.id })).rejects.toThrow();
  });
});
