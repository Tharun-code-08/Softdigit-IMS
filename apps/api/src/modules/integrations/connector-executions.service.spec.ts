import { ConflictException, NotFoundException } from '@nestjs/common';
import type { ConnectorExecution } from '@prisma/client';
import type { EventRelayService } from '../../common/event-platform/event-relay.service';
import { TenantContext } from '../../common/tenant/tenant-context';
import type { RequestUser } from '../../common/types/request-user';
import type { PrismaService } from '../../prisma/prisma.service';
import type { AuditService } from '../audit/audit.service';
import { ConnectorExecutionsService } from './connector-executions.service';

const COMPANY = '11111111-1111-4111-8111-111111111111';
const at = new Date('2026-11-08T10:00:00Z');

const execution = (id: string, status: ConnectorExecution['status'], extra: Partial<ConnectorExecution> = {}): ConnectorExecution => ({
  id,
  eventId: `e-${id}`,
  companyId: COMPANY,
  correlationId: `c-${id}`,
  workflowKey: 'invoice-dunning',
  workflowVersion: 3,
  threadId: null,
  nodeKey: 'tell-erp',
  actionType: 'webhook',
  connection: 'erp',
  target: '/orders',
  status,
  attempts: 1,
  detail: 'webhook: HTTP 503',
  createdAt: at,
  updatedAt: at,
  ...extra,
});

function setup(rows: ConnectorExecution[], events: { eventId: string; status: string; retryCount: number; nextAttemptAt: Date | null }[] = []) {
  const prisma = {
    // lastRuns: the first row of each connection asked for.
    $queryRaw: jest.fn(async (sql: { values: unknown[] }) =>
      (sql.values[0] as string[]).flatMap((name) => rows.filter((r) => r.connection === name).slice(0, 1).map(({ id, status, detail, updatedAt }) => ({ connection: name, id, status, detail, updatedAt }))),
    ),
    connectorExecution: {
      // Copies, as Prisma returns: a later update must not change what the service read.
      findMany: jest.fn(async () => rows.map((r) => ({ ...r }))),
      findFirst: jest.fn(async ({ where }: { where: { id?: string; connection?: string } }) => {
        const row = rows.find((r) => (where.id ? r.id === where.id : r.connection === where.connection));
        return row ? { ...row } : null;
      }),
      updateMany: jest.fn(async ({ where, data }: { where: Partial<ConnectorExecution>; data: Partial<ConnectorExecution> }) => {
        const keys = Object.keys(where) as (keyof ConnectorExecution)[];
        const row = rows.find((r) => keys.every((k) => r[k] === where[k]));
        if (row) Object.assign(row, data);
        return { count: row ? 1 : 0 };
      }),
    },
    outboxEvent: {
      findMany: jest.fn(async ({ where }: { where: { eventId: { in: string[] } } }) => events.filter((e) => where.eventId.in.includes(e.eventId))),
      findUnique: jest.fn(async ({ where }: { where: { eventId: string } }) => events.find((e) => e.eventId === where.eventId) ?? null),
    },
  };
  const relay = { replay: jest.fn(async () => true) };
  const audit = { logTenant: jest.fn(async () => undefined) };
  const service = new ConnectorExecutionsService(prisma as unknown as PrismaService, relay as unknown as EventRelayService, audit as unknown as AuditService);
  const asTenant = <T>(fn: () => Promise<T>) => TenantContext.run({ companyId: COMPANY, inRLSTx: false, systemAccess: false }, fn);
  return { service, prisma, relay, audit, asTenant };
}

const USER = { id: '33333333-3333-4333-8333-333333333333', companyId: COMPANY, email: 'owner@example.com' } as RequestUser;
const event = (eventId: string, status: string) => ({ eventId, status, retryCount: 0, nextAttemptAt: null });

describe('ConnectorExecutionsService', () => {
  it("lists the company's executions newest first and says what the relay is doing with the ones still retrying", async () => {
    const next = new Date('2026-11-08T10:05:00Z');
    const { service, prisma, asTenant } = setup(
      [execution('a', 'RETRYING'), execution('b', 'RETRYING'), execution('c', 'FAILED', { detail: 'webhook: HTTP 400' })],
      [
        { eventId: 'e-a', status: 'FAILED', retryCount: 2, nextAttemptAt: next },
        { eventId: 'e-b', status: 'DEAD', retryCount: 6, nextAttemptAt: next },
      ],
    );
    const page = await asTenant(() => service.list({ status: undefined, connection: 'erp', take: 10 }));

    expect(prisma.connectorExecution.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ companyId: COMPANY, connection: 'erp' }), orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 11 }),
    );
    // Only the retrying ones are looked up in the outbox.
    expect(prisma.outboxEvent.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { eventId: { in: ['e-a', 'e-b'] } } }));
    expect(page.items.map((i) => [i.id, i.retry])).toEqual([
      ['a', { attempts: 2, nextAttemptAt: next, gaveUp: false }],
      ['b', { attempts: 6, nextAttemptAt: null, gaveUp: true }],
      ['c', null],
    ]);
    expect(page.items[2]).toMatchObject({ status: 'FAILED', connection: 'erp', target: '/orders', workflow: { key: 'invoice-dunning', version: 3, nodeKey: 'tell-erp' } });
    expect(page.items[2]).not.toHaveProperty('companyId');
    expect(page.meta).toEqual({ nextCursor: null, limit: 10, hasMore: false });
  });

  it('pages with a cursor', async () => {
    const rows = Array.from({ length: 3 }, (_, i) => execution(`r${i}`, 'SUCCEEDED'));
    const { service, prisma, asTenant } = setup(rows);
    const page = await asTenant(() => service.list({ take: 2, cursor: '22222222-2222-4222-8222-222222222222' }));
    expect(prisma.connectorExecution.findMany).toHaveBeenCalledWith(expect.objectContaining({ take: 3, skip: 1, cursor: { id: '22222222-2222-4222-8222-222222222222' } }));
    expect(page.items.map((i) => i.id)).toEqual(['r0', 'r1']);
    expect(page.meta).toEqual({ nextCursor: 'r1', limit: 2, hasMore: true });
    expect(prisma.outboxEvent.findMany).not.toHaveBeenCalled();
  });

  it('finds one execution of this company, and 404s otherwise', async () => {
    const { service, prisma, asTenant } = setup([execution('a', 'BLOCKED')]);
    await expect(asTenant(() => service.get('a'))).resolves.toMatchObject({ id: 'a', status: 'BLOCKED', retry: null });
    expect(prisma.connectorExecution.findFirst).toHaveBeenCalledWith({ where: { id: 'a', companyId: COMPANY } });
    await expect(asTenant(() => service.get('missing'))).rejects.toBeInstanceOf(NotFoundException);
  });

  it("gives each connection its latest execution, and none for one that wasn't used", async () => {
    const { service, prisma, asTenant } = setup([execution('a', 'FAILED', { detail: 'webhook: HTTP 401' })]);
    const runs = await asTenant(() => service.lastRuns(['erp', 'crm']));
    expect(runs.get('erp')).toEqual({ id: 'a', status: 'FAILED', detail: 'webhook: HTTP 401', at });
    expect(runs.has('crm')).toBe(false);
    // Both connections in one query.
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
  });

  it('runs a failed execution again through its own event, once, and audits it', async () => {
    const { service, relay, audit, asTenant } = setup([execution('a', 'FAILED', { detail: 'webhook: HTTP 400', attempts: 1 })], [event('e-a', 'ACKNOWLEDGED')]);
    const retried = await asTenant(() => service.retry(USER, 'a'));
    expect(retried).toMatchObject({ id: 'a', status: 'RETRYING', detail: 'retry requested', attempts: 1 });
    expect(relay.replay).toHaveBeenCalledWith('e-a');
    expect(audit.logTenant).toHaveBeenCalledWith(USER, expect.objectContaining({
      action: 'CONNECTOR_RETRIED',
      entityId: 'a',
      newValues: { actionType: 'webhook', connection: 'erp', previousStatus: 'FAILED', attempts: 1 },
    }));
    // A second click finds it running again.
    await expect(asTenant(() => service.retry(USER, 'a'))).rejects.toBeInstanceOf(ConflictException);
    expect(relay.replay).toHaveBeenCalledTimes(1);
  });

  it('runs a RETRYING execution again only once the relay gave up on it', async () => {
    const { service, relay, asTenant } = setup(
      [execution('live', 'RETRYING'), execution('dead', 'RETRYING')],
      [event('e-live', 'FAILED'), event('e-dead', 'DEAD')],
    );
    await expect(asTenant(() => service.retry(USER, 'live'))).rejects.toThrow('This execution is still being retried');
    await expect(asTenant(() => service.retry(USER, 'dead'))).resolves.toMatchObject({ status: 'RETRYING', detail: 'retry requested' });
    expect(relay.replay).toHaveBeenCalledWith('e-dead');
    expect(relay.replay).toHaveBeenCalledTimes(1);
  });

  it('never runs a succeeded execution again, nor one whose request is gone or that changed meanwhile', async () => {
    const changing = execution('c', 'BLOCKED');
    const { service, prisma, relay, asTenant } = setup(
      [execution('ok', 'SUCCEEDED'), execution('old', 'FAILED'), changing],
      [event('e-ok', 'ACKNOWLEDGED'), event('e-c', 'ACKNOWLEDGED')],
    );
    await expect(asTenant(() => service.retry(USER, 'ok'))).rejects.toThrow('A succeeded execution is not run again');
    await expect(asTenant(() => service.retry(USER, 'old'))).rejects.toThrow(/no longer stored/);
    // Another retry claims it between the read and the claim.
    prisma.connectorExecution.updateMany.mockImplementationOnce(async () => ({ count: 0 }));
    await expect(asTenant(() => service.retry(USER, 'c'))).rejects.toThrow(/changed meanwhile/);
    expect(relay.replay).not.toHaveBeenCalled();
    await expect(asTenant(() => service.retry(USER, 'missing'))).rejects.toBeInstanceOf(NotFoundException);
  });

  it('puts the execution back as it was if its event is pruned between the check and the replay', async () => {
    const { service, relay, audit, asTenant } = setup([execution('a', 'FAILED', { detail: 'webhook: HTTP 400' })], [event('e-a', 'ACKNOWLEDGED')]);
    relay.replay.mockResolvedValueOnce(false);
    await expect(asTenant(() => service.retry(USER, 'a'))).rejects.toThrow(/no longer stored/);
    await expect(asTenant(() => service.get('a'))).resolves.toMatchObject({ status: 'FAILED', detail: 'webhook: HTTP 400' });
    expect(audit.logTenant).not.toHaveBeenCalled();
  });

  it('needs a tenant context', async () => {
    const { service } = setup([]);
    await expect(service.list({})).rejects.toThrow();
  });
});
