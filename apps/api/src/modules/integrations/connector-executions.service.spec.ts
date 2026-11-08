import { NotFoundException } from '@nestjs/common';
import type { ConnectorExecution } from '@prisma/client';
import { TenantContext } from '../../common/tenant/tenant-context';
import type { PrismaService } from '../../prisma/prisma.service';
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
    connectorExecution: {
      findMany: jest.fn(async () => rows),
      findFirst: jest.fn(async ({ where }: { where: { id?: string; connection?: string } }) =>
        rows.find((r) => (where.id ? r.id === where.id : r.connection === where.connection)) ?? null,
      ),
    },
    outboxEvent: { findMany: jest.fn(async ({ where }: { where: { eventId: { in: string[] } } }) => events.filter((e) => where.eventId.in.includes(e.eventId))) },
  };
  const service = new ConnectorExecutionsService(prisma as unknown as PrismaService);
  const asTenant = <T>(fn: () => Promise<T>) => TenantContext.run({ companyId: COMPANY, inRLSTx: false, systemAccess: false }, fn);
  return { service, prisma, asTenant };
}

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
    const { service, asTenant } = setup([execution('a', 'FAILED', { detail: 'webhook: HTTP 401' })]);
    const runs = await asTenant(() => service.lastRuns(['erp', 'crm']));
    expect(runs.get('erp')).toEqual({ id: 'a', status: 'FAILED', detail: 'webhook: HTTP 401', at });
    expect(runs.has('crm')).toBe(false);
  });

  it('needs a tenant context', async () => {
    const { service } = setup([]);
    await expect(service.list({})).rejects.toThrow();
  });
});
