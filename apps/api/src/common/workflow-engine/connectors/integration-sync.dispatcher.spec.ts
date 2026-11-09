import type { OutboxService } from '@/common/event-platform/outbox.service';
import type { PrismaService } from '@/prisma/prisma.service';
import type { FeatureFlagsService } from '../ops/feature-flags.service';
import { IntegrationSyncDispatcher, SYNC_BATCH } from './integration-sync.dispatcher';

const NOW = new Date('2026-11-09T10:00:00Z');
const sync = (over: Record<string, unknown> = {}) => ({
  id: '11111111-1111-4111-8111-111111111111',
  company_id: '22222222-2222-4222-8222-222222222222',
  connection_id: 'conn-1',
  name: 'erp-invoices',
  path: '/invoices',
  body: { n: '{{invoice.number}}' },
  interval_minutes: 15,
  version: 2,
  cursor_at: new Date('2026-11-09T09:00:00Z'),
  cursor_id: '33333333-3333-4333-8333-333333333333',
  ...over,
});
const invoices = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ id: `inv-${i}`, invoiceNumber: `INV-${i}`, customerId: 'cust-1', updatedAt: new Date(NOW.getTime() - (n - i) * 1000) }));

function setup(opts: { due?: unknown[]; claimed?: unknown[]; entitled?: boolean; connection?: unknown; rows?: unknown[] } = {}) {
  const updates: { where: unknown; data: Record<string, unknown> }[] = [];
  const tx = {
    $queryRaw: jest.fn(async () => opts.claimed ?? [sync()]),
    integrationSync: { update: jest.fn(async (args: { where: unknown; data: Record<string, unknown> }) => updates.push(args)) },
    integrationConnection: { findUnique: jest.fn(async () => (opts.connection === undefined ? { name: 'erp' } : opts.connection)) },
    invoiceHeader: { findMany: jest.fn(async () => opts.rows ?? invoices(2)) },
  };
  const prisma = {
    integrationSync: { findMany: jest.fn(async () => opts.due ?? [{ id: sync().id, companyId: sync().company_id }]) },
    $transaction: jest.fn(async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx)),
  };
  const outbox = { emit: jest.fn(async () => 'event-id') };
  const features = { isEnabled: jest.fn(async () => opts.entitled ?? true) };
  const dispatcher = new IntegrationSyncDispatcher(prisma as unknown as PrismaService, outbox as unknown as OutboxService, features as unknown as FeatureFlagsService);
  return { dispatcher, tx, prisma, outbox, features, updates };
}

describe('IntegrationSyncDispatcher', () => {
  it('queues one connector webhook per changed invoice and moves the cursor to the last one', async () => {
    const { dispatcher, tx, outbox, updates } = setup();
    expect(await dispatcher.dispatchDue(NOW)).toBe(2);
    // Changes after (cursor_at, cursor_id), oldest first.
    expect(tx.invoiceHeader.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          shop: { companyId: sync().company_id },
          OR: [{ updatedAt: { gt: sync().cursor_at } }, { updatedAt: sync().cursor_at, id: { gt: sync().cursor_id } }],
        },
        orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
        take: SYNC_BATCH,
      }),
    );
    expect(outbox.emit).toHaveBeenCalledTimes(2);
    expect((outbox.emit.mock.calls[0] as unknown[])[1]).toMatchObject({
      eventType: 'workflow.action-requested',
      aggregateType: 'integration-sync',
      payload: { workflowKey: 'sync:erp-invoices', workflowVersion: 2, threadId: sync().id, actionType: 'webhook', params: { connection: 'erp', path: '/invoices', body: { n: '{{invoice.number}}' } }, invoiceId: 'inv-0' },
    });
    expect(updates[0].data).toMatchObject({ cursorId: 'inv-1', lastQueued: 2, nextRunAt: new Date(NOW.getTime() + 15 * 60_000), lastRunAt: NOW });
  });

  it('runs again on the next tick when a batch was full, to catch up', async () => {
    const { dispatcher, updates } = setup({ rows: invoices(SYNC_BATCH) });
    await dispatcher.dispatchDue(NOW);
    expect(updates[0].data.nextRunAt).toEqual(NOW);
  });

  it('reads every record when the sync starts from the beginning', async () => {
    const { dispatcher, tx } = setup({ claimed: [sync({ cursor_at: null, cursor_id: null })] });
    await dispatcher.dispatchDue(NOW);
    expect(tx.invoiceHeader.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { shop: { companyId: sync().company_id } } }));
  });

  it('queues nothing, and keeps the cursor, for a company without connectors or a sync whose connection is gone', async () => {
    const notEntitled = setup({ entitled: false });
    await notEntitled.dispatcher.dispatchDue(NOW);
    expect(notEntitled.outbox.emit).not.toHaveBeenCalled();
    expect(notEntitled.updates[0].data).toEqual(expect.objectContaining({ lastQueued: 0, lastDetail: expect.stringContaining('not enabled') }));
    expect(notEntitled.updates[0].data).not.toHaveProperty('cursorAt');

    const gone = setup({ connection: null });
    await gone.dispatcher.dispatchDue(NOW);
    expect(gone.outbox.emit).not.toHaveBeenCalled();
    expect(gone.updates[0].data.lastDetail).toMatch(/connection no longer exists/);
  });

  it('leaves a sync another instance claimed, and carries on past one that fails', async () => {
    const claimed = setup({ claimed: [] });
    expect(await claimed.dispatcher.dispatchDue(NOW)).toBe(0);
    expect(claimed.updates).toEqual([]);

    const two = setup({ due: [{ id: 'a', companyId: 'c-1' }, { id: 'b', companyId: 'c-2' }] });
    two.tx.$queryRaw.mockRejectedValueOnce(new Error('deadlock detected'));
    expect(await two.dispatcher.dispatchDue(NOW)).toBe(2);
    expect(two.prisma.$transaction).toHaveBeenCalledTimes(2);
  });
});
