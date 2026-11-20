import type { OutboxService } from '@/common/event-platform/outbox.service';
import type { PrismaService } from '@/prisma/prisma.service';
import type { FeatureFlagsService } from '../ops/feature-flags.service';
import { IntegrationSyncDispatcher, SYNC_BATCH, SYNC_SETTLE_MS } from './integration-sync.dispatcher';

const NOW = new Date('2026-11-09T10:00:00Z');
const sync = (over: Record<string, unknown> = {}) => ({
  id: '11111111-1111-4111-8111-111111111111',
  company_id: '22222222-2222-4222-8222-222222222222',
  connection_id: 'conn-1',
  name: 'erp-invoices',
  entity: 'invoice',
  options: null,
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
    product: { findMany: jest.fn(async () => [{ id: '44444444-4444-4444-8444-444444444441', updatedAt: new Date(NOW.getTime() - 120_000) }]) },
    stockSummary: {
      findMany: jest.fn(async () => [{ id: 'ss-1', productId: '44444444-4444-4444-8444-444444444441', shopId: '55555555-5555-4555-8555-555555555551', updatedAt: new Date(NOW.getTime() - 90_000) }]),
    },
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
    // Changes after (cursor_at, cursor_id), oldest first, and a minute old: a later commit is not passed by.
    expect(tx.invoiceHeader.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          shop: { companyId: sync().company_id },
          OR: [{ updatedAt: { gt: sync().cursor_at } }, { updatedAt: sync().cursor_at, id: { gt: sync().cursor_id } }],
          updatedAt: { lte: new Date(NOW.getTime() - SYNC_SETTLE_MS) },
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

    // To a WooCommerce store: its invoice action, with no path or body.
    const woo = setup({ claimed: [sync({ path: null, body: null })], connection: { name: 'woo', kind: 'WOOCOMMERCE' } });
    await woo.dispatcher.dispatchDue(NOW);
    expect((woo.outbox.emit.mock.calls[0] as unknown[])[1]).toMatchObject({ payload: { actionType: 'woocommerce.invoice.sync', params: { connection: 'woo' }, invoiceId: 'inv-0' } });

    // To Zoho Books: its invoice action, carrying the sync's tax map.
    const taxes = { 'intra:18': '9001', 'inter:18': '9002' };
    const zoho = setup({ claimed: [sync({ path: null, body: null, options: { taxes } })], connection: { name: 'books', kind: 'ZOHO_BOOKS' } });
    await zoho.dispatcher.dispatchDue(NOW);
    expect((zoho.outbox.emit.mock.calls[0] as unknown[])[1]).toMatchObject({ payload: { actionType: 'zoho.invoice.sync', params: { connection: 'books', taxes }, syncId: sync().id, invoiceId: 'inv-0' } });
    expect(zoho.tx.invoiceHeader.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.not.objectContaining({ shopId: expect.anything() }) }));
    // Naming shops: only their invoices are read.
    const shopIds = ['55555555-5555-4555-8555-555555555551'];
    const shops = setup({ claimed: [sync({ path: null, body: null, options: { taxes, shopIds } })], connection: { name: 'books', kind: 'ZOHO_BOOKS' } });
    await shops.dispatcher.dispatchDue(NOW);
    expect(shops.tx.invoiceHeader.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ shop: { companyId: sync().company_id }, shopId: { in: shopIds } }) }));
  });

  it('runs again on the next tick when a batch was full, to catch up', async () => {
    const { dispatcher, updates } = setup({ rows: invoices(SYNC_BATCH) });
    await dispatcher.dispatchDue(NOW);
    expect(updates[0].data.nextRunAt).toEqual(NOW);
  });

  it('reads every record when the sync starts from the beginning', async () => {
    const { dispatcher, tx } = setup({ claimed: [sync({ cursor_at: null, cursor_id: null })] });
    await dispatcher.dispatchDue(NOW);
    expect(tx.invoiceHeader.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { shop: { companyId: sync().company_id }, updatedAt: { lte: new Date(NOW.getTime() - SYNC_SETTLE_MS) } } }),
    );
  });

  it("queues a Shopify product sync's changed products, and a stock sync's changed stock in its shop for its location", async () => {
    const products = setup({ claimed: [sync({ entity: 'product', path: null, body: null })] });
    expect(await products.dispatcher.dispatchDue(NOW)).toBe(1);
    expect(products.tx.product.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ plants: { some: { shop: { companyId: sync().company_id } } } }) }));
    expect((products.outbox.emit.mock.calls[0] as unknown[])[1]).toMatchObject({
      payload: { actionType: 'shopify.product.sync', params: { connection: 'erp' }, productId: '44444444-4444-4444-8444-444444444441' },
    });
    expect(products.updates[0].data).toMatchObject({ lastDetail: 'queued 1 product(s)', cursorId: '44444444-4444-4444-8444-444444444441' });

    const options = { shopId: '55555555-5555-4555-8555-555555555551', locationId: 'gid://shopify/Location/7' };
    const stock = setup({ claimed: [sync({ entity: 'stock', path: null, body: null, options })] });
    await stock.dispatcher.dispatchDue(NOW);
    expect(stock.tx.stockSummary.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ shopId: options.shopId, shop: { companyId: sync().company_id } }) }));
    expect((stock.outbox.emit.mock.calls[0] as unknown[])[1]).toMatchObject({
      payload: { actionType: 'shopify.inventory.sync', params: { connection: 'erp', locationId: options.locationId }, productId: '44444444-4444-4444-8444-444444444441', shopId: options.shopId },
    });
    expect(stock.updates[0].data).toMatchObject({ lastDetail: 'queued 1 stock level(s)', cursorId: 'ss-1' });

    // A WooCommerce store: its own actions, and a stock sync that names only its shop.
    const wooConnection = { name: 'woo', kind: 'WOOCOMMERCE' };
    const wooProducts = setup({ claimed: [sync({ entity: 'product', path: null, body: null })], connection: wooConnection });
    await wooProducts.dispatcher.dispatchDue(NOW);
    expect((wooProducts.outbox.emit.mock.calls[0] as unknown[])[1]).toMatchObject({ payload: { actionType: 'woocommerce.product.sync', params: { connection: 'woo' } } });
    const wooStock = setup({ claimed: [sync({ entity: 'stock', path: null, body: null, options: { shopId: options.shopId } })], connection: wooConnection });
    await wooStock.dispatcher.dispatchDue(NOW);
    expect((wooStock.outbox.emit.mock.calls[0] as unknown[])[1]).toMatchObject({
      payload: { actionType: 'woocommerce.inventory.sync', params: { connection: 'woo' }, productId: '44444444-4444-4444-8444-444444444441', shopId: options.shopId },
    });
    const wooUnset = setup({ claimed: [sync({ entity: 'stock', options: null })], connection: wooConnection });
    await wooUnset.dispatcher.dispatchDue(NOW);
    expect(wooUnset.updates[0].data.lastDetail).toBe('its shop is not set; nothing queued');

    // Without its shop and location, or an entity this release does not have: nothing, and the cursor stays.
    const unset = setup({ claimed: [sync({ entity: 'stock', options: null })] });
    await unset.dispatcher.dispatchDue(NOW);
    expect(unset.updates[0].data).toEqual(expect.objectContaining({ lastQueued: 0, lastDetail: 'its shop and location are not set; nothing queued' }));
    const future = setup({ claimed: [sync({ entity: 'customer' })] });
    await future.dispatcher.dispatchDue(NOW);
    expect(future.updates[0].data.lastDetail).toBe('this release cannot send customer; nothing queued');
    expect(future.outbox.emit).not.toHaveBeenCalled();
  });

  it("queues one import per run for an order sync, carrying the sync, and leaves its cursor to the import", async () => {
    const orders = setup({ claimed: [sync({ entity: 'order', path: null, body: null, options: { shopId: '55555555-5555-4555-8555-555555555551' } })] });
    expect(await orders.dispatcher.dispatchDue(NOW)).toBe(1);
    expect((orders.outbox.emit.mock.calls[0] as unknown[])[1]).toMatchObject({
      payload: { actionType: 'shopify.orders.import', params: { connection: 'erp', shopId: '55555555-5555-4555-8555-555555555551' }, syncId: sync().id },
    });
    expect(orders.updates[0].data).toEqual(expect.objectContaining({ lastQueued: 1, lastDetail: 'queued 1 import(s)', nextRunAt: new Date(NOW.getTime() + 15 * 60_000) }));
    expect(orders.updates[0].data).not.toHaveProperty('cursorAt');

    // The import is the connection's own: WooCommerce's for a WooCommerce store.
    const woo = setup({ claimed: [sync({ entity: 'order', path: null, body: null, options: { shopId: '55555555-5555-4555-8555-555555555551' } })], connection: { name: 'woo', kind: 'WOOCOMMERCE' } });
    await woo.dispatcher.dispatchDue(NOW);
    expect((woo.outbox.emit.mock.calls[0] as unknown[])[1]).toMatchObject({
      payload: { actionType: 'woocommerce.orders.import', params: { connection: 'woo', shopId: '55555555-5555-4555-8555-555555555551' }, syncId: sync().id },
    });

    const unset = setup({ claimed: [sync({ entity: 'order', options: null })] });
    await unset.dispatcher.dispatchDue(NOW);
    expect(unset.updates[0].data.lastDetail).toBe('its shop is not set; nothing queued');
  });

  it('queues one job per run for each Google Sheets sync, reading none of the changes itself, and leaves the cursor to the job', async () => {
    const SHOP = '55555555-5555-4555-8555-555555555551';
    const sheets = { name: 'books', kind: 'GOOGLE_SHEETS' };
    for (const [entity, options, actionType] of [
      ['invoice', { spreadsheetId: 'x', sheet: 'Invoices' }, 'google-sheets.invoices.sync'],
      ['stock', { spreadsheetId: 'x', sheet: 'Stock', shopId: SHOP }, 'google-sheets.stock.sync'],
      ['product', { spreadsheetId: 'x', sheet: 'Products', shopId: SHOP }, 'google-sheets.products.import'],
    ] as const) {
      const t = setup({ claimed: [sync({ entity, path: null, body: null, options })], connection: sheets });
      expect(await t.dispatcher.dispatchDue(NOW)).toBe(1);
      expect(t.outbox.emit).toHaveBeenCalledTimes(1);
      expect((t.outbox.emit.mock.calls[0] as unknown[])[1]).toMatchObject({ payload: { actionType, params: { connection: 'books' }, syncId: sync().id } });
      expect(t.tx.invoiceHeader.findMany).not.toHaveBeenCalled();
      expect(t.tx.stockSummary.findMany).not.toHaveBeenCalled();
      expect(t.updates[0].data).toEqual(expect.objectContaining({ lastQueued: 1, lastDetail: 'queued 1 sheet run(s)', nextRunAt: new Date(NOW.getTime() + 15 * 60_000) }));
      expect(t.updates[0].data).not.toHaveProperty('cursorAt');
    }
    const unset = setup({ claimed: [sync({ entity: 'stock', options: { spreadsheetId: 'x', sheet: 'Stock' } })], connection: sheets });
    await unset.dispatcher.dispatchDue(NOW);
    expect(unset.updates[0].data.lastDetail).toBe('its shop is not set; nothing queued');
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
