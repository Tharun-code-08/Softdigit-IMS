import { Prisma } from '@prisma/client';
import type { WooAccess } from '@/common/integrations/woocommerce/woocommerce-rest';
import type { PrismaService } from '@/prisma/prisma.service';
import { policyFor, runConnector } from './connector-test-kit';
import { CLAIM_IN_FLIGHT_MS, WooInvoiceSyncAction } from './woocommerce-invoice-action';

const COMPANY = '00000000-0000-4000-8000-000000000001';
const CONNECTION = '00000000-0000-4000-8000-0000000000aa';
const INVOICE = '00000000-0000-4000-8000-0000000000f1';
const SO = '00000000-0000-4000-8000-0000000000f2';
const SHOP = '00000000-0000-4000-8000-0000000000c1';
const P1 = '00000000-0000-4000-8000-0000000000b1';
const P2 = '00000000-0000-4000-8000-0000000000b2';
const NOW = new Date('2026-11-09T10:00:00Z');

type Row = { id: string; entity: string; localId: string; externalId: string; detail: Record<string, unknown>; updatedAt: Date };

/** A fake store (orders and products by path) and a fake database (the invoice, links, stock, the stock sync). */
function setup(
  opts: {
    status?: string;
    paid?: number;
    salesOrder?: boolean;
    links?: Omit<Row, 'id' | 'updatedAt'>[] & { updatedAt?: Date }[];
    claimTaken?: boolean;
    stockSyncShop?: string | null;
    taxes?: 'yes' | 'no';
    found?: unknown[];
    total?: string;
  } = {},
) {
  const rows: Row[] = (opts.links ?? []).map((l, i) => ({ id: `link-${i}`, updatedAt: new Date('2026-11-09T09:00:00Z'), ...l }));
  const requests: { method: string; path: string; query: Record<string, string>; body: Record<string, unknown> | null }[] = [];
  let nextOrder = 500;
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
  const fetch = jest.fn(async (url: unknown, init?: unknown) => {
    const u = new URL(String(url));
    const { method, body } = init as { method: string; body?: string };
    const path = u.pathname.replace('/wp-json/wc/v3', '');
    const sent = body ? (JSON.parse(body) as Record<string, unknown>) : null;
    requests.push({ method, path, query: Object.fromEntries(u.searchParams), body: sent });
    if (path === '/settings/general/woocommerce_calc_taxes') return json(200, { id: 'woocommerce_calc_taxes', value: opts.taxes ?? 'yes' });
    if (path === '/products' && method === 'GET') return json(200, u.searchParams.get('sku') === 'ELEC-0001' ? [{ id: 41, type: 'simple', parent_id: 0, sku: 'ELEC-0001', status: 'publish' }] : []);
    if (/^\/products\/\d+$/.test(path)) return json(200, { id: 41, status: 'publish' });
    if (path === '/orders' && method === 'GET') return new Response(JSON.stringify(opts.found ?? []), { status: 200, headers: { 'x-wp-totalpages': '1' } });
    if (path === '/orders' && method === 'POST') {
      nextOrder += 1;
      return json(201, { id: nextOrder, number: String(nextOrder), status: sent!.status, total: opts.total ?? '118.00' });
    }
    const one = /^\/orders\/(\d+)$/.exec(path);
    if (one) return json(200, { id: Number(one[1]), number: one[1], status: sent!.status });
    return json(404, { code: 'rest_no_route' });
  });
  const find = (where: { connectionId_entity_localId: { entity: string; localId: string } }) =>
    rows.find((r) => r.entity === where.connectionId_entity_localId.entity && r.localId === where.connectionId_entity_localId.localId) ?? null;
  const prisma = {
    invoiceHeader: {
      findFirst: jest.fn(async () => ({
        id: INVOICE,
        shopId: SHOP,
        invoiceNumber: 'INV-0042',
        invoiceDate: new Date('2026-11-09T00:00:00Z'),
        status: opts.status ?? 'ISSUED',
        currency: 'INR',
        totalValue: new Prisma.Decimal(118),
        taxAmount: new Prisma.Decimal(18),
        paidValue: new Prisma.Decimal(opts.paid ?? 0),
        salesOrderId: opts.salesOrder ? SO : null,
        customer: { customerName: 'Asha Rao' },
        salesOrder: opts.salesOrder
          ? {
              totalValue: new Prisma.Decimal(118),
              items: [
                { productId: P1, quantity: new Prisma.Decimal(2), uom: 'PCS', unitPrice: new Prisma.Decimal(45), discountAmount: new Prisma.Decimal(5), product: { productCode: 'ELEC-0001', description: 'LED Bulb' } },
                { productId: P2, quantity: new Prisma.Decimal(1.5), uom: 'KG', unitPrice: new Prisma.Decimal(10), discountAmount: new Prisma.Decimal(0), product: { productCode: 'RICE-1', description: 'Rice' } },
              ],
            }
          : null,
      })),
    },
    integrationLink: {
      findUnique: jest.fn(async ({ where }: { where: { connectionId_entity_localId: { entity: string; localId: string } } }) => find(where)),
      create: jest.fn(async ({ data }: { data: Omit<Row, 'id' | 'updatedAt'> }) => {
        if (opts.claimTaken || rows.some((r) => r.entity === data.entity && r.localId === data.localId)) {
          throw new Prisma.PrismaClientKnownRequestError('Unique constraint failed', { code: 'P2002', clientVersion: 'test' });
        }
        const row = { ...data, id: `link-${rows.length}`, updatedAt: NOW };
        rows.push(row);
        return row;
      }),
      update: jest.fn(async ({ where, data }: { where: { id: string }; data: Partial<Row> }) => Object.assign(rows.find((r) => r.id === where.id)!, data)),
      updateMany: jest.fn(async ({ where, data }: { where: { id: string; updatedAt: Date }; data: Partial<Row> }) => {
        const row = rows.find((r) => r.id === where.id && r.updatedAt.getTime() === where.updatedAt.getTime());
        if (row) Object.assign(row, data, { updatedAt: NOW });
        return { count: row ? 1 : 0 };
      }),
      deleteMany: jest.fn(async ({ where }: { where: { id: string } }) => {
        rows.splice(rows.findIndex((r) => r.id === where.id), 1);
        return { count: 1 };
      }),
      upsert: jest.fn(async ({ create }: { create: Omit<Row, 'id' | 'updatedAt'> }) => {
        const row = { ...create, id: `link-${rows.length}`, updatedAt: NOW };
        rows.push(row);
        return row;
      }),
      findMany: jest.fn(async () => []),
    },
    integrationSync: { findFirst: jest.fn(async () => (opts.stockSyncShop ? { options: { shopId: opts.stockSyncShop } } : null)) },
    stockSummary: { findFirst: jest.fn(async () => ({ currentStock: new Prisma.Decimal(6) })) },
    salesOrderItem: { findMany: jest.fn(async () => []) },
  };
  const access: WooAccess = { storeUrl: 'https://shop.acme.test', credentials: async () => ({ key: 'ck_x', secret: 'cs_y' }) };
  const action = new WooInvoiceSyncAction(
    {
      prisma: prisma as unknown as PrismaService,
      connections: async () => ({ id: CONNECTION, kind: 'WOOCOMMERCE', baseUrl: access.storeUrl, headers: {}, woocommerce: access }),
      policy: policyFor('shop.acme.test'),
      http: () => ({ resolve: async () => [{ address: '93.184.216.34', family: 4 }], fetch: fetch as never }),
    },
    () => NOW,
  );
  const run = () => runConnector(action, { connection: 'woo' }, { companyId: COMPANY, invoiceId: INVOICE });
  const invoiceLink = () => rows.find((r) => r.entity === 'invoice') ?? null;
  return { run, requests, rows, invoiceLink, prisma };
}

describe('WooInvoiceSyncAction', () => {
  it('claims an issued invoice, makes its order on hold once, with one line for its amount and its tax, and links it', async () => {
    const t = setup();
    expect(await t.run()).toEqual({ performed: true, detail: 'woocommerce: INV-0042: created #501 (on-hold)' });
    const made = t.requests.find((r) => r.method === 'POST' && r.path === '/orders')!;
    expect(made.body).toMatchObject({
      status: 'on-hold',
      payment_method: 'softdigit-ims',
      transaction_id: 'INV-0042',
      line_items: [],
      fee_lines: [
        { name: 'Invoice INV-0042', total: '100.00', tax_status: 'none' },
        { name: 'Tax', total: '18.00', tax_status: 'none' },
      ],
    });
    // A search for an order made for the claim came first; no product line, so no tax setting was read.
    expect(t.requests.map((r) => `${r.method} ${r.path}`)).toEqual(['GET /orders', 'POST /orders']);
    expect(t.invoiceLink()).toMatchObject({ externalId: '501', detail: { number: '501', status: 'on-hold' } });

    // Run again: it is in the store; nothing more is made.
    expect((await t.run()).detail).toBe('woocommerce: INV-0042: #501 is in WooCommerce');
    expect(t.requests.filter((r) => r.method === 'POST')).toHaveLength(1);
  });

  it('sends a whole sales order: store products as product lines under Zero rate, the rest as fees, and sets their stock', async () => {
    const t = setup({ salesOrder: true, stockSyncShop: SHOP });
    const result = await t.run();
    expect(result).toEqual({ performed: true, detail: 'woocommerce: INV-0042: created #501 (on-hold), set ELEC-0001 stock 6' });
    const made = t.requests.find((r) => r.method === 'POST' && r.path === '/orders')!;
    expect(made.body).toMatchObject({
      line_items: [{ product_id: 41, quantity: 2, subtotal: '90.00', total: '85.00', tax_class: 'zero-rate' }],
      fee_lines: [
        { name: 'Rice (1.5 KG)', total: '15.00', tax_status: 'none' },
        { name: 'Tax', total: '18.00', tax_status: 'none' },
      ],
    });
    // WooCommerce took stock for the order: the store gets what it may sell again.
    expect(t.requests.at(-1)).toMatchObject({ method: 'POST', path: '/products/41', body: { manage_stock: true, stock_quantity: 6 } });
  });

  it('completes the order once the invoice is paid, and cancels it, setting stock again, once it is voided', async () => {
    const order = { entity: 'invoice', localId: INVOICE, externalId: '501', detail: { number: '501', status: 'on-hold' } };
    const paid = setup({ status: 'PAID', paid: 118, links: [order] });
    expect((await paid.run()).detail).toBe('woocommerce: INV-0042: #501 is in WooCommerce, completed it (paid)');
    expect(paid.requests).toEqual([expect.objectContaining({ method: 'POST', path: '/orders/501', body: { status: 'completed' } })]);
    expect(paid.invoiceLink()!.detail).toEqual({ number: '501', status: 'completed' });

    const voided = setup({ status: 'VOID', salesOrder: true, stockSyncShop: SHOP, links: [order, { entity: 'product', localId: P1, externalId: '41', detail: { parentId: null } }] });
    expect((await voided.run()).detail).toBe('woocommerce: INV-0042: #501 is in WooCommerce, cancelled it, set ELEC-0001 stock 6');
  });

  it('does not send drafts, invoices voided before they were sent, or invoices for an order that came from the store', async () => {
    expect((await setup({ status: 'DRAFT' }).run()).detail).toBe('woocommerce: INV-0042 is a draft; not sent');
    const voided = setup({ status: 'VOID' });
    expect((await voided.run()).detail).toBe('woocommerce: INV-0042 is void; not sent');
    expect(voided.requests).toEqual([]);
    const imported = setup({ salesOrder: true, links: [{ entity: 'woocommerce-order', localId: SO, externalId: '9001', detail: { number: '9001' } }] });
    expect((await imported.run()).detail).toBe('woocommerce: INV-0042 is for WooCommerce order #9001; not sent back');
  });

  it('waits while another run holds the claim, and takes over an old one, finding the order its run made', async () => {
    const busy = setup({ claimTaken: true });
    expect(await busy.run()).toEqual({ performed: false, detail: 'woocommerce: INV-0042 is being sent by another run; trying again', retryable: true });

    const pending = (claimedAt: Date) => ({ entity: 'invoice', localId: INVOICE, externalId: `pending:${INVOICE}`, detail: { claimedAt: claimedAt.toISOString() } });
    const fresh = setup({ links: [pending(new Date(NOW.getTime() - CLAIM_IN_FLIGHT_MS / 2))] });
    expect((await fresh.run()).retryable).toBe(true);
    expect(fresh.requests).toEqual([]);

    const old = setup({
      links: [pending(new Date(NOW.getTime() - 10 * 60_000))],
      found: [{ id: 499, number: '499', status: 'on-hold', payment_method: 'softdigit-ims', meta_data: [{ key: 'softdigit_ims_invoice', value: INVOICE }] }],
    });
    expect((await old.run()).detail).toBe('woocommerce: INV-0042: found #499, made for it earlier');
    expect(old.requests.filter((r) => r.method === 'POST')).toEqual([]);
    expect(old.invoiceLink()).toMatchObject({ externalId: '499' });

    // An old claim for an invoice voided since, with no order made: nothing to send, and the claim goes.
    const gone = setup({ status: 'VOID', links: [pending(new Date(NOW.getTime() - 10 * 60_000))] });
    expect((await gone.run()).detail).toBe('woocommerce: INV-0042 is void; not sent');
    expect(gone.invoiceLink()).toBeNull();
  });

  it("says when WooCommerce's total differs from the invoice's, and retries when the store is busy", async () => {
    const differs = setup({ total: '139.24' });
    expect((await differs.run()).detail).toBe("woocommerce: INV-0042: created #501 (on-hold), WooCommerce's total 139.24 differs from the invoice's 118.00");
    const t = setup({ links: [{ entity: 'invoice', localId: INVOICE, externalId: '501', detail: { number: '501', status: 'on-hold' } }], status: 'PAID', paid: 118 });
    const busy = await runConnector(
      new WooInvoiceSyncAction({
        prisma: t.prisma as unknown as PrismaService,
        connections: async () => ({ id: CONNECTION, kind: 'WOOCOMMERCE', baseUrl: 'https://shop.acme.test', headers: {}, woocommerce: { storeUrl: 'https://shop.acme.test', credentials: async () => ({ key: 'k', secret: 's' }) } }),
        policy: policyFor('shop.acme.test'),
        http: () => ({ resolve: async () => [{ address: '93.184.216.34', family: 4 }], fetch: (async () => new Response('', { status: 503 })) as never }),
      }),
      { connection: 'woo' },
      { companyId: COMPANY, invoiceId: INVOICE },
    );
    expect(busy).toEqual({ performed: false, detail: 'woocommerce: the store failed (HTTP 503)', retryable: true });
  });
});
