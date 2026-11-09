import { Prisma } from '@prisma/client';
import type { ShopifyAccess } from '@/common/integrations/shopify/shopify-admin';
import { ownOrderQuery } from '@/common/integrations/shopify/shopify-invoice-orders';
import type { PrismaService } from '@/prisma/prisma.service';
import { policyFor, runConnector } from './connector-test-kit';
import { ShopifyInvoiceSyncAction } from './shopify-invoice-action';

const CONNECTION = '00000000-0000-4000-8000-0000000000aa';
const INVOICE = '00000000-0000-4000-8000-0000000000f1';
const SO = '00000000-0000-4000-8000-0000000000f2';
const PRODUCT = '00000000-0000-4000-8000-0000000000b1';
const D = (n: number | string) => new Prisma.Decimal(n);

const invoiceRow = (over: Record<string, unknown> = {}) => ({
  id: INVOICE,
  invoiceNumber: 'INV-0001',
  invoiceDate: new Date('2026-11-09T00:00:00Z'),
  status: 'ISSUED',
  currency: 'INR',
  totalValue: D('236.00'),
  taxAmount: D('36.00'),
  paidValue: D(0),
  salesOrderId: SO,
  customer: { customerName: 'Asha Rao', email: 'asha@example.com' },
  salesOrder: {
    totalValue: D('236.00'),
    items: [{ productId: PRODUCT, quantity: D(2), uom: 'PCS', unitPrice: D('110.00'), discountAmount: D('20.00'), taxRate: D('0.18'), taxAmount: D('36.00'), product: { productCode: 'ELEC-0001', description: 'LED Bulb' } }],
  },
  ...over,
});

function setup(opts: { invoice?: Record<string, unknown>; links?: Record<string, { externalId: string; detail: Record<string, unknown> }>; earlier?: boolean; productVariant?: string } = {}) {
  const links = new Map(Object.entries(opts.links ?? {}));
  const sent: { op: string; variables: Record<string, unknown> }[] = [];
  const answers: Record<string, unknown> = {
    OwnOrder: { orders: { nodes: opts.earlier ? [{ id: 'gid://shopify/Order/55', name: '#1055', displayFinancialStatus: 'PENDING', cancelledAt: null }] : [] } },
    CreateInvoiceOrder: { orderCreate: { order: { id: 'gid://shopify/Order/56', name: '#1056', displayFinancialStatus: 'PENDING' }, userErrors: [] } },
    MarkInvoiceOrderPaid: { orderMarkAsPaid: { order: { id: 'x', displayFinancialStatus: 'PAID' }, userErrors: [] } },
    CancelInvoiceOrder: { orderCancel: { orderCancelUserErrors: [] } },
  };
  const fetch = jest.fn(async (_url: URL, init: { body: string }) => {
    const { query, variables } = JSON.parse(init.body) as { query: string; variables: Record<string, unknown> };
    const op = /(?:query|mutation) (\w+)/.exec(query)![1];
    sent.push({ op, variables });
    return new Response(JSON.stringify({ data: answers[op] }), { status: 200 });
  });
  const key = (entity: string, localId: string) => `${entity}:${localId}`;
  const prisma = {
    invoiceHeader: { findFirst: jest.fn(async () => invoiceRow(opts.invoice)) },
    integrationLink: {
      findUnique: jest.fn(async ({ where }: { where: { connectionId_entity_localId: { entity: string; localId: string } } }) => {
        const l = links.get(key(where.connectionId_entity_localId.entity, where.connectionId_entity_localId.localId));
        return l ? { id: 'l', ...l } : null;
      }),
      findMany: jest.fn(async () => (opts.productVariant ? [{ localId: PRODUCT, externalId: opts.productVariant }] : [])),
      upsert: jest.fn(async ({ create, update }: { create: { entity: string; localId: string; externalId: string; detail: Record<string, unknown> }; update: { detail: Record<string, unknown> } }) => {
        const k = key(create.entity, create.localId);
        links.set(k, links.has(k) ? { ...links.get(k)!, detail: update.detail } : { externalId: create.externalId, detail: create.detail });
      }),
    },
  };
  const access: ShopifyAccess = { storeUrl: 'https://acme.myshopify.com', token: async () => 'shpat_x' };
  const action = new ShopifyInvoiceSyncAction({
    prisma: prisma as unknown as PrismaService,
    connections: async () => ({ id: CONNECTION, kind: 'SHOPIFY', baseUrl: access.storeUrl, headers: {}, shopify: access }),
    policy: policyFor('*.myshopify.com'),
    http: () => ({ resolve: async () => [{ address: '23.227.38.65', family: 4 }], fetch: fetch as never }),
  });
  const run = () => runConnector(action, { connection: 'store' }, { invoiceId: INVOICE });
  return { run, sent, links };
}

describe('ShopifyInvoiceSyncAction', () => {
  it("creates an issued invoice's order once: fulfilled, no receipt, stock left alone, its lines from the sales order", async () => {
    const t = setup({ productVariant: 'gid://shopify/ProductVariant/1' });
    expect(await t.run()).toEqual({ performed: true, detail: 'shopify: INV-0001: created #1056' });
    expect(t.sent.map((s) => s.op)).toEqual(['OwnOrder', 'CreateInvoiceOrder']);
    expect(t.sent[0].variables).toEqual({ query: ownOrderQuery('INV-0001') });
    expect(ownOrderQuery('INV-0001')).toBe('source_identifier:"INV-0001" AND tag:"softdigit-ims"');
    expect(t.sent[1].variables).toEqual({
      order: {
        sourceIdentifier: 'INV-0001',
        tags: ['softdigit-ims', 'invoice'],
        note: 'SoftdigitIMS invoice INV-0001',
        processedAt: '2026-11-09T00:00:00.000Z',
        currency: 'INR',
        taxesIncluded: false,
        financialStatus: 'PENDING',
        fulfillmentStatus: 'FULFILLED',
        // 2 × 110 less 20 discount: 100.00 a unit before tax, and the line's 18% tax.
        lineItems: [
          {
            variantId: 'gid://shopify/ProductVariant/1',
            quantity: 2,
            priceSet: { shopMoney: { amount: '100.00', currencyCode: 'INR' } },
            requiresShipping: false,
            taxLines: [{ title: 'Tax', rate: 0.18, priceSet: { shopMoney: { amount: '36.00', currencyCode: 'INR' } } }],
          },
        ],
        customer: { toUpsert: { email: 'asha@example.com', firstName: 'Asha Rao' } },
      },
      options: { sendReceipt: false, sendFulfillmentReceipt: false, inventoryBehaviour: 'BYPASS' },
    });
    expect(t.links.get(`invoice:${INVOICE}`)).toEqual({ externalId: 'gid://shopify/Order/56', detail: { name: '#1056', financialStatus: 'PENDING', cancelled: false } });

    // Again: nothing new.
    expect((await t.run()).detail).toBe('shopify: INV-0001: #1056 is in Shopify');
    expect(t.sent).toHaveLength(2);
  });

  it('marks the order paid once the invoice is, and cancels it when the invoice is voided', async () => {
    const linked = { [`invoice:${INVOICE}`]: { externalId: 'gid://shopify/Order/56', detail: { name: '#1056', financialStatus: 'PENDING', cancelled: false } } };
    const paid = setup({ invoice: { status: 'PAID', paidValue: D('236.00') }, links: linked });
    expect((await paid.run()).detail).toBe('shopify: INV-0001: #1056 is in Shopify, marked it paid');
    expect(paid.sent.map((s) => s.op)).toEqual(['MarkInvoiceOrderPaid']);
    expect(paid.sent[0].variables).toEqual({ input: { id: 'gid://shopify/Order/56' } });

    const voided = setup({ invoice: { status: 'VOID' }, links: linked });
    expect((await voided.run()).detail).toBe('shopify: INV-0001: #1056 is in Shopify, cancelled it');
    expect(voided.sent.map((s) => s.op)).toEqual(['CancelInvoiceOrder']);
    expect(voided.links.get(`invoice:${INVOICE}`)?.detail).toMatchObject({ cancelled: true });
  });

  it('finds the order made for it before rather than making another, and sends one line when the invoice is not the whole order', async () => {
    const earlier = setup({ earlier: true });
    expect((await earlier.run()).detail).toBe('shopify: INV-0001: found #1055, made for it earlier');
    expect(earlier.sent.map((s) => s.op)).toEqual(['OwnOrder']);

    const partial = setup({ invoice: { totalValue: D('118.00'), taxAmount: D('18.00'), paidValue: D('50.00'), customer: { customerName: 'Walk-in', email: null } } });
    await partial.run();
    expect((partial.sent[1].variables.order as Record<string, unknown>).lineItems).toEqual([
      { title: 'Invoice INV-0001', quantity: 1, priceSet: { shopMoney: { amount: '100.00', currencyCode: 'INR' } }, requiresShipping: false, taxLines: [{ title: 'Tax', rate: 0.18, priceSet: { shopMoney: { amount: '18.00', currencyCode: 'INR' } } }] },
    ]);
    expect(partial.sent[1].variables.order).toMatchObject({ financialStatus: 'PARTIALLY_PAID' });
    expect(partial.sent[1].variables.order).not.toHaveProperty('customer');
  });

  it('does not send drafts, invoices voided before they were sent, or invoices for an order that came from Shopify', async () => {
    expect((await setup({ invoice: { status: 'DRAFT' } }).run()).detail).toBe('shopify: INV-0001 is a draft; not sent');
    expect((await setup({ invoice: { status: 'VOID' } }).run()).detail).toBe('shopify: INV-0001 is void; not sent');
    const fromShopify = setup({ links: { [`shopify-order:${SO}`]: { externalId: 'gid://shopify/Order/9001', detail: { name: '#9001' } } } });
    expect(await fromShopify.run()).toEqual({ performed: true, detail: 'shopify: INV-0001 is for Shopify order #9001; not sent back' });
    expect(fromShopify.sent).toEqual([]);
  });
});
