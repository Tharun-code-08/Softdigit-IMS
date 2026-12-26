import type { INestApplication } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { randomUUID } from 'crypto';
import { ConfigDraftService } from '../src/common/config/config-draft.service';
import { ConfigPublishService } from '../src/common/config/config-publish.service';
import { EventRelayService } from '../src/common/event-platform/event-relay.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, login, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

type Entry = { id: string; status: string; approvalId: string | null };

/**
 * S17: approvals tell people. A journal entry above the approval threshold notifies its approver when submitted, and
 * its requester when approved or rejected (through the approval events and the notification engine, once each); a
 * request made in the approvals inbox notifies its approver once.
 */
describe('Approval notifications (e2e)', () => {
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

  const asSystem = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);
  const PASSWORD = 'E2eUser@123';
  async function addUser(ctx: WorkflowContext, role: RoleName, tag: string) {
    const user = await asSystem(async () => {
      const row = await prisma.role.findFirstOrThrow({ where: { name: role } });
      return prisma.user.create({ data: { name: `${role} ${tag}`, email: `an-${tag}-${Date.now()}@e2e.local`, passwordHash: await bcrypt.hash(PASSWORD, 4), roleId: row.id, shopId: ctx.shopId, isActive: true } });
    });
    return { user, api: authed(app, (await login(app, user.email, PASSWORD)).accessToken) };
  }
  /** Publishes waiting events until the approval's are acknowledged (as the relay job does). Events of other suites can wait before them, so it takes as many turns as it needs. */
  async function relay(approvalId: string) {
    const MOST_TURNS = 60;
    for (let turn = 1; turn <= MOST_TURNS; turn += 1) {
      await asSystem(() => app.get(EventRelayService).tick());
      const pending = await asSystem(() => prisma.outboxEvent.count({ where: { aggregateId: approvalId, status: { not: 'ACKNOWLEDGED' } } }));
      if (!pending) return;
    }
    throw new Error(`The events of this approval still wait after ${MOST_TURNS} turns of the relay`);
  }
  const notesFor = (userId: string, approvalId: string) => asSystem(() => prisma.notification.findMany({ where: { userId, referenceId: approvalId }, orderBy: { createdAt: 'asc' } }));

  it('notifies the approver on submit and the requester on each decision, once', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    await app.get(ConfigDraftService).create({ companyId: ctx.companyId, moduleKey: 'accounting', enabled: true, actorId: ctx.user.id });
    await app.get(ConfigPublishService).publish({ companyId: ctx.companyId, expectedBaseVersion: 0, actorId: ctx.user.id });
    const api = authed(app, ctx.token);
    await api.post('/api/v1/accounting/setup').send({}).expect(201);
    const accounts = unwrap<{ id: string; templateKey: string | null }[]>((await api.get('/api/v1/accounting/accounts').expect(200)).body);
    const acc = Object.fromEntries(accounts.filter((a) => a.templateKey).map((a) => [a.templateKey!, a.id]));
    const status = unwrap<{ currentFiscalYear: { start: string } }>((await api.get('/api/v1/accounting/status').expect(200)).body);
    const day = status.currentFiscalYear.start.slice(0, 8) + '15';
    await api.patch('/api/v1/accounting/settings').send({ journalApprovalThreshold: 10000 }).expect(200);
    const accountant = await addUser(ctx, RoleName.ACCOUNTANT, 'acct');
    const journal = (remarks: string) =>
      api.post('/api/v1/accounting/journal-entries').send({
        postingDate: day,
        remarks,
        lines: [
          { accountId: acc.debtors, debit: 15000, shopId: ctx.shopId, partyType: 'CUSTOMER', partyId: ctx.customerId },
          { accountId: acc.sales, credit: 15000, shopId: ctx.shopId },
        ],
      });

    // Submitted above the threshold: the approver is told, with a link to the approval.
    const big = unwrap<Entry>((await journal('Credit sale').expect(201)).body);
    const pending = unwrap<Entry>((await api.post(`/api/v1/accounting/journal-entries/${big.id}/submit`).send({ approverId: accountant.user.id }).expect(201)).body);
    expect(pending.status).toBe('PENDING_APPROVAL');
    const approvalId = pending.approvalId!;
    await relay(approvalId);
    const asked = await notesFor(accountant.user.id, approvalId);
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({ companyId: ctx.companyId, deepLink: `/approvals/${approvalId}` });
    expect(asked[0].title).toContain('Approval needed');
    // Redelivered by the relay: still one notification.
    await asSystem(() => prisma.outboxEvent.updateMany({ where: { aggregateId: approvalId }, data: { status: 'PENDING' } }));
    await relay(approvalId);
    expect(await notesFor(accountant.user.id, approvalId)).toHaveLength(1);

    // Approved in the inbox: the requester is told, once.
    await accountant.api.post(`/api/v1/approvals/${approvalId}/approve`).send({}).expect(200);
    await relay(approvalId);
    const approved = await notesFor(ctx.user.id, approvalId);
    expect(approved).toHaveLength(1);
    expect(approved[0].title).toContain('Approved');

    // Rejected: the requester is told why.
    const other = unwrap<Entry>((await journal('Another sale').expect(201)).body);
    const waiting = unwrap<Entry>((await api.post(`/api/v1/accounting/journal-entries/${other.id}/submit`).send({ approverId: accountant.user.id }).expect(201)).body);
    await accountant.api.post(`/api/v1/approvals/${waiting.approvalId}/reject`).send({ rejectionReason: 'Wrong customer' }).expect(200);
    await relay(waiting.approvalId!);
    const rejected = await notesFor(ctx.user.id, waiting.approvalId!);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].message).toContain('Wrong customer');

    // A request made in the approvals inbox: its approver is told once (no second, direct notification).
    const manual = unwrap<{ id: string }>(
      (await api.post('/api/v1/approvals').send({ approvalType: 'PURCHASE_ORDER', assignedTo: accountant.user.id, referenceId: randomUUID(), documentNumber: 'PO-NOTE-1', description: 'Check this order' }).expect(201)).body,
    );
    await relay(manual.id);
    expect(await notesFor(accountant.user.id, manual.id)).toHaveLength(1);
  });
});
