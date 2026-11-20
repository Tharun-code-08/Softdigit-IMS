import { Prisma } from '@prisma/client';
import { SHEETS_LEASE, SHEETS_LEASE_MS } from '@/common/integrations/google-sheets/google-sheets-syncs';
import { fakeGoogleSheets, SERVICE_ACCOUNT, SPREADSHEET_ID } from '@/common/integrations/google-sheets/google-sheets-test-kit';
import type { SheetCell } from '@/common/integrations/google-sheets/google-sheets-api';
import type { PrismaService } from '@/prisma/prisma.service';
import { policyFor, runConnector } from './connector-test-kit';
import { GOOGLE_SHEETS_MAX_BODY_BYTES } from '@/common/integrations/google-sheets/google-sheets-api';
import { INVOICE_COLUMNS, INVOICES_PER_RUN, SheetsInvoicesSyncAction, SheetsStockSyncAction, STOCK_COLUMNS } from './google-sheets-actions';

const COMPANY = '00000000-0000-4000-8000-000000000001';
const CONNECTION = '00000000-0000-4000-8000-0000000000aa';
const SYNC = '00000000-0000-4000-8000-0000000000e1';
const SHOP = '00000000-0000-4000-8000-0000000000b1';
const NOW = new Date('2026-11-17T10:00:00Z');
const id = (n: number) => `00000000-0000-4000-8000-0000000001${String(n).padStart(2, '0')}`;
const d = (n: number) => new Prisma.Decimal(n);

type Lease = { id: string; companyId: string; connectionId: string; entity: string; localId: string; externalId: string; detail: { holder: string }; updatedAt: Date };

function invoice(n: number, over: Record<string, unknown> = {}) {
  return {
    id: id(n),
    invoiceNumber: `INV-${String(n).padStart(4, '0')}`,
    kind: 'INVOICE',
    status: 'ISSUED',
    invoiceDate: new Date('2026-11-10'),
    dueDate: new Date('2026-11-25'),
    placeOfSupply: '29',
    currency: 'INR',
    totalValue: d(118),
    paidValue: d(18),
    creditedValue: d(0),
    totalCgst: d(9),
    totalSgst: d(9),
    totalIgst: d(0),
    totalCess: d(0),
    updatedAt: new Date(`2026-11-17T09:0${n % 10}:00Z`),
    customer: { customerName: 'Asha Rao', taxId: '29ABCDE1234F1Z5' },
    items: [{ taxableValue: d(100) }],
    ...over,
  };
}

/** A fake database: the sync, its lease rows, invoices, and one shop's products and stock. */
function setup(
  opts: {
    entity?: 'invoice' | 'stock';
    cursorAt?: Date | null;
    cursorId?: string | null;
    invoices?: ReturnType<typeof invoice>[];
    sheet?: Record<string, SheetCell[][]>;
    google?: Parameters<typeof fakeGoogleSheets>[1];
    lease?: Partial<Lease>;
    changed?: boolean;
    plants?: { productId: string }[];
    summaries?: { productId: string; currentStock: Prisma.Decimal; avgCost: Prisma.Decimal; stockValue: Prisma.Decimal; lastMovementAt: Date }[];
    products?: { id: string; productCode: string; description: string; category: string; uom: string; hsnCode: string | null }[];
  } = {},
) {
  const google = fakeGoogleSheets(opts.sheet ?? {}, opts.google);
  const leases: Lease[] = opts.lease ? [{ id: 'lease-0', companyId: COMPANY, connectionId: CONNECTION, entity: SHEETS_LEASE, localId: SYNC, externalId: `lease:${SYNC}`, detail: { holder: 'other' }, updatedAt: NOW, ...opts.lease }] : [];
  const syncUpdates: Record<string, unknown>[] = [];
  const entity = opts.entity ?? 'invoice';
  // The sync's cursor as stored: each run reads what the last one left.
  const cursor = { at: opts.cursorAt === undefined ? null : opts.cursorAt, id: opts.cursorId ?? null };
  const prisma = {
    integrationSync: {
      findFirst: jest.fn(async () => ({
        id: SYNC,
        connectionId: CONNECTION,
        createdById: null,
        cursorAt: cursor.at,
        cursorId: cursor.id,
        options: { spreadsheetId: SPREADSHEET_ID, sheet: entity === 'invoice' ? 'Invoices' : 'Stock', ...(entity === 'stock' ? { shopId: SHOP } : {}) },
      })),
      update: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
        syncUpdates.push(data);
        if ('cursorAt' in data) cursor.at = data.cursorAt as Date | null;
        if ('cursorId' in data) cursor.id = data.cursorId as string | null;
      }),
    },
    integrationLink: {
      create: jest.fn(async ({ data }: { data: Omit<Lease, 'id' | 'updatedAt'> }) => {
        if (leases.some((l) => l.localId === data.localId && l.entity === data.entity)) throw new Prisma.PrismaClientKnownRequestError('Unique constraint failed', { code: 'P2002', clientVersion: 'test' });
        leases.push({ ...data, id: `lease-${leases.length}`, updatedAt: NOW });
      }),
      updateMany: jest.fn(async ({ where, data }: { where: { localId: string; updatedAt: { lt: Date } }; data: Partial<Lease> }) => {
        const lease = leases.find((l) => l.localId === where.localId && l.updatedAt < where.updatedAt.lt);
        if (lease) Object.assign(lease, data);
        return { count: lease ? 1 : 0 };
      }),
      deleteMany: jest.fn(async ({ where }: { where: { localId: string; detail: { equals: string } } }) => {
        const i = leases.findIndex((l) => l.localId === where.localId && l.detail.holder === where.detail.equals);
        if (i >= 0) leases.splice(i, 1);
        return { count: i >= 0 ? 1 : 0 };
      }),
    },
    invoiceHeader: {
      findFirst: jest.fn(async () => (opts.invoices?.length ? { id: opts.invoices[0].id } : null)),
      findMany: jest.fn(async ({ take }: { take: number }) => (opts.invoices ?? []).slice(0, take)),
    },
    shop: { findFirst: jest.fn(async () => ({ id: SHOP, shopNumber: 'PL-01' })) },
    stockSummary: {
      findFirst: jest.fn(async () => (opts.changed ? { id: 's' } : null)),
      findMany: jest.fn(async () => opts.summaries ?? []),
    },
    productPlant: { findFirst: jest.fn(async () => null), findMany: jest.fn(async () => opts.plants ?? []) },
    product: {
      findFirst: jest.fn(async () => null),
      findMany: jest.fn(async ({ where }: { where: { id: { in: string[] } } }) =>
        (opts.products ?? []).filter((p) => where.id.in.includes(p.id)).sort((a, b) => a.productCode.localeCompare(b.productCode)),
      ),
    },
  };
  const deps = {
    prisma: prisma as unknown as PrismaService,
    connections: async (name: string) => (name === 'sheets' ? { id: CONNECTION, kind: 'GOOGLE_SHEETS', baseUrl: 'https://sheets.googleapis.com', headers: {}, googleSheets: google.access } : null),
    policy: policyFor('sheets.googleapis.com'),
    http: () => google.deps,
  };
  const action = entity === 'invoice' ? new SheetsInvoicesSyncAction(deps, () => NOW) : new SheetsStockSyncAction(deps, () => NOW);
  const run = (connection = 'sheets') => runConnector(action, { connection }, { companyId: COMPANY, syncId: SYNC });
  return { run, google, prisma, leases, syncUpdates };
}

const header = [...INVOICE_COLUMNS];

describe('SheetsInvoicesSyncAction', () => {
  it('makes the tab, writes the header and a row per issued invoice (never a draft), as RAW values, and moves the cursor past them all', async () => {
    const t = setup({ invoices: [invoice(1), invoice(2, { status: 'DRAFT' }), invoice(3, { status: 'VOID', customer: { customerName: '=HYPERLINK("http://x")', taxId: null } })] });
    expect(await t.run()).toEqual({ performed: true, detail: 'google sheets: "Invoices": added 2 and updated 0 invoice row(s)' });
    expect(t.google.tab('Invoices')).toEqual([
      header,
      [id(1), 'INV-0001', 'INVOICE', 'ISSUED', '2026-11-10', '2026-11-25', 'Asha Rao', '29ABCDE1234F1Z5', '29', 'INR', 100, 9, 9, 0, 0, 118, 18, 0, 100, '2026-11-17 09:01 UTC'],
      // Void owes nothing; a name that looks like a formula is written as text (RAW), never run.
      [id(3), 'INV-0003', 'INVOICE', 'VOID', '2026-11-10', '2026-11-25', '=HYPERLINK("http://x")', '', '29', 'INR', 100, 9, 9, 0, 0, 118, 18, 0, 0, '2026-11-17 09:03 UTC'],
    ]);
    expect(t.google.requests.every((r) => r.auth === 'Bearer ya29.test-token')).toBe(true);
    // The draft is passed over, not left for later.
    expect(t.syncUpdates).toEqual([{ cursorAt: invoice(3).updatedAt, cursorId: id(3) }]);
    expect(t.leases).toEqual([]);
  });

  it("updates an invoice's row in place, wherever it now is, and adds new invoices after the last row", async () => {
    const t = setup({
      sheet: { Invoices: [header, ['someone typed this', 'x'], [id(1).toUpperCase(), 'INV-0001', 'old']] },
      invoices: [invoice(1, { paidValue: d(118) }), invoice(2)],
    });
    expect((await t.run()).detail).toBe('google sheets: "Invoices": added 1 and updated 1 invoice row(s)');
    const rows = t.google.tab('Invoices')!;
    expect(rows[1]).toEqual(['someone typed this', 'x']);
    expect(rows[2].slice(0, 2)).toEqual([id(1), 'INV-0001']);
    expect(rows[2][18]).toBe(0);
    expect(rows[3].slice(0, 2)).toEqual([id(2), 'INV-0002']);
    // One read of column A, one write: the header is not written again.
    const writes = t.google.requests.filter((r) => r.path === '/values:batchUpdate');
    expect(writes).toHaveLength(1);
    expect((writes[0].body as { data: { range: string }[] }).data.map((x) => x.range)).toEqual(["'Invoices'!A3:T3", "'Invoices'!A4:T4"]);
  });

  it('grows the tab first when the rows would go past its last row', async () => {
    const t = setup({ sheet: { Invoices: [header] }, google: { rowCount: 2 }, invoices: [invoice(1), invoice(2)] });
    expect((await t.run()).performed).toBe(true);
    expect(t.google.tabs[0].rowCount).toBe(3);
    expect(t.google.tab('Invoices')).toHaveLength(3);
  });

  it("never writes over a tab that holds someone else's data, and keeps the cursor", async () => {
    const t = setup({ sheet: { Invoices: [['Budget 2026', 'Q1']] }, invoices: [invoice(1)] });
    expect(await t.run()).toEqual({
      performed: false,
      detail: 'google sheets: the tab "Invoices" holds other data (its first cell is not "Invoice ID"): give the sync an empty tab, or the name of a new one',
      retryable: false,
    });
    expect(t.google.tab('Invoices')).toEqual([['Budget 2026', 'Q1']]);
    expect(t.syncUpdates).toEqual([]);
    expect(t.leases).toEqual([]);
  });

  it('waits while another job of the sync holds its lease, and takes over a stale one', async () => {
    const busy = setup({ invoices: [invoice(1)], lease: { updatedAt: new Date(NOW.getTime() - 60_000) } });
    expect(await busy.run()).toEqual({ performed: false, detail: 'google sheets: another run of this sync is writing to the sheet; tried again later', retryable: true });
    expect(busy.google.requests).toEqual([]);
    expect(busy.syncUpdates).toEqual([]);

    const stale = setup({ invoices: [invoice(1)], lease: { updatedAt: new Date(NOW.getTime() - SHEETS_LEASE_MS - 1) } });
    expect((await stale.run()).performed).toBe(true);
    expect(stale.leases).toEqual([]);
  });

  it('calls Google for nothing when no invoice changed', async () => {
    const t = setup({ invoices: [] });
    expect(await t.run()).toEqual({ performed: true, detail: 'google sheets: no changed invoices' });
    expect(t.google.requests).toEqual([]);
    expect(t.syncUpdates).toEqual([]);
  });

  it('says how to share a spreadsheet the account cannot open, and retries throttling', async () => {
    const denied = setup({ invoices: [invoice(1)], google: { fail: 403 } });
    expect(await denied.run()).toEqual({
      performed: false,
      detail: `google sheets: the service account cannot open this spreadsheet (HTTP 403): share it with ${SERVICE_ACCOUNT} as an editor, and enable the Google Sheets API in its Google Cloud project`,
      retryable: false,
    });
    const throttled = setup({ invoices: [invoice(1)], google: { failOnce: 429 } });
    expect(await throttled.run()).toMatchObject({ performed: false, retryable: true });
    expect(throttled.syncUpdates).toEqual([]);
    expect(throttled.leases).toEqual([]);
  });

  it('runs again at once after a full batch', async () => {
    const many = Array.from({ length: INVOICES_PER_RUN }, (_, i) => invoice(i + 1));
    const t = setup({ invoices: many });
    expect((await t.run()).performed).toBe(true);
    expect(t.syncUpdates[0]).toMatchObject({ nextRunAt: NOW, cursorId: many[many.length - 1].id });
  });

  it('writes a full batch of invoices with long customer names: more than the 64 KB a webhook may send', async () => {
    const many = Array.from({ length: INVOICES_PER_RUN }, (_, i) => invoice(i + 1, { customer: { customerName: `Customer ${i} ${'Trading and Distribution Private Limited '.repeat(4)}`, taxId: '29ABCDE1234F1Z5' } }));
    const t = setup({ invoices: many });
    expect(await t.run()).toMatchObject({ performed: true, detail: `google sheets: "Invoices": added ${INVOICES_PER_RUN} and updated 0 invoice row(s)` });
    expect(t.google.tab('Invoices')).toHaveLength(INVOICES_PER_RUN + 1);
    const sent = t.google.requests.filter((r) => r.path === '/values:batchUpdate').reduce((n, r) => n + Buffer.byteLength(JSON.stringify(r.body)), 0);
    expect(sent).toBeGreaterThan(64 * 1024);
  });

  it('refuses a connection that is not a Google Sheets one', async () => {
    const t = setup({ invoices: [invoice(1)] });
    expect(await t.run('other')).toEqual({ performed: false, detail: 'google sheets: no connection named other', retryable: false });
  });
});

describe('SheetsStockSyncAction', () => {
  const P = (n: number) => `00000000-0000-4000-8000-0000000002${String(n).padStart(2, '0')}`;
  const products = [
    { id: P(1), productCode: 'PEN-01', description: 'Blue pen', category: 'Stationery', uom: 'PCS', hsnCode: '9608' },
    { id: P(2), productCode: 'BOX-09', description: 'Box', category: 'Packing', uom: 'PCS', hsnCode: null },
    { id: P(3), productCode: 'OLD-01', description: 'Old stock', category: 'Misc', uom: 'KG', hsnCode: null },
  ];
  const summary = (productId: string, stock: number) => ({ productId, currentStock: d(stock), avgCost: d(2.5), stockValue: d(stock * 2.5), lastMovementAt: new Date('2026-11-16T08:30:00Z') });

  it("writes the shop's products by SKU, with the stock it holds, and moves the cursor to a minute ago", async () => {
    const t = setup({ entity: 'stock', plants: [{ productId: P(1) }, { productId: P(2) }], summaries: [summary(P(1), 40), summary(P(3), 5), summary(P(2), 0)], products });
    expect(await t.run()).toEqual({ performed: true, detail: 'google sheets: "Stock": wrote 3 product(s) of shop PL-01' });
    expect(t.google.tab('Stock')).toEqual([
      [...STOCK_COLUMNS],
      ['BOX-09', 'Box', 'Packing', 'PCS', '', 0, 2.5, 0, '2026-11-16 08:30 UTC'],
      // Not stocked here any more, but it still holds stock: listed.
      ['OLD-01', 'Old stock', 'Misc', 'KG', '', 5, 2.5, 12.5, '2026-11-16 08:30 UTC'],
      ['PEN-01', 'Blue pen', 'Stationery', 'PCS', '9608', 40, 2.5, 100, '2026-11-16 08:30 UTC'],
    ]);
    expect(t.syncUpdates).toEqual([{ cursorAt: new Date(NOW.getTime() - 60_000), cursorId: SYNC }]);
  });

  it('clears the rows left below when fewer products are written than before', async () => {
    const old: SheetCell[][] = [[...STOCK_COLUMNS], ['A', 'a'], ['B', 'b'], ['C', 'c'], ['D', 'd']];
    const t = setup({ entity: 'stock', sheet: { Stock: old }, plants: [{ productId: P(1) }], summaries: [summary(P(1), 1)], products });
    expect((await t.run()).performed).toBe(true);
    expect(t.google.tab('Stock')).toEqual([[...STOCK_COLUMNS], ['PEN-01', 'Blue pen', 'Stationery', 'PCS', '9608', 1, 2.5, 2.5, '2026-11-16 08:30 UTC']]);
    expect(t.google.requests.find((r) => r.path.endsWith(':clear'))?.path).toBe("/values/'Stock'!A3:I5:clear");
  });

  it('writes nothing when nothing changed since it last wrote the tab', async () => {
    const t = setup({ entity: 'stock', cursorAt: new Date('2026-11-17T09:00:00Z'), cursorId: SYNC, changed: false, products });
    expect(await t.run()).toEqual({ performed: true, detail: 'google sheets: no stock changes in shop PL-01' });
    expect(t.google.requests).toEqual([]);
    const changed = setup({ entity: 'stock', cursorAt: new Date('2026-11-17T09:00:00Z'), cursorId: SYNC, changed: true, plants: [{ productId: P(1) }], products });
    expect((await changed.run()).performed).toBe(true);
  });

  it('writes the tab on the first run of a sync made "from now" (or reset), whatever changed since', async () => {
    const t = setup({ entity: 'stock', cursorAt: new Date('2026-11-17T09:59:00Z'), changed: false, plants: [{ productId: P(1) }], summaries: [summary(P(1), 3)], products });
    expect(await t.run()).toEqual({ performed: true, detail: 'google sheets: "Stock": wrote 1 product(s) of shop PL-01' });
    // Then only when something changes.
    expect(await t.run()).toEqual({ performed: true, detail: 'google sheets: no stock changes in shop PL-01' });
  });

  it("writes a large shop's tab in requests Google accepts", async () => {
    const many = Array.from({ length: 5000 }, (_, i) => ({ id: `p-${i}`, productCode: `SKU-${String(i).padStart(5, '0')}`, description: `Product ${i} ${'with a long description '.repeat(14)}`, category: 'General', uom: 'PCS', hsnCode: '9608' }));
    const t = setup({ entity: 'stock', plants: many.map((p) => ({ productId: p.id })), products: many });
    expect(await t.run()).toEqual({ performed: true, detail: 'google sheets: "Stock": wrote 5000 product(s) of shop PL-01' });
    expect(t.google.tab('Stock')).toHaveLength(5001);
    const writes = t.google.requests.filter((r) => r.path === '/values:batchUpdate');
    expect(writes.length).toBeGreaterThan(1);
    for (const w of writes) expect(Buffer.byteLength(JSON.stringify(w.body))).toBeLessThan(GOOGLE_SHEETS_MAX_BODY_BYTES);
  });

  it('writes to the tab of that name in any case, as Google matches it, rather than adding another', async () => {
    const t = setup({ entity: 'stock', sheet: { stock: [] }, plants: [{ productId: P(1) }], products });
    expect((await t.run()).performed).toBe(true);
    expect(t.google.tab('stock')?.[0]).toEqual([...STOCK_COLUMNS]);
    expect(t.google.requests.some((r) => r.path === ':batchUpdate' && JSON.stringify(r.body).includes('addSheet'))).toBe(false);
  });

  it('never rewrites a tab with data under a blank first cell', async () => {
    const t = setup({ entity: 'stock', sheet: { Stock: [['', 'my notes'], ['', 'more']] }, plants: [{ productId: P(1) }], products });
    expect(await t.run()).toMatchObject({ performed: false, retryable: false, detail: expect.stringContaining('its first cell is blank, but not the rest of the tab') });
    expect(t.google.tab('Stock')).toEqual([['', 'my notes'], ['', 'more']]);
  });

  it("never rewrites a tab that holds someone else's data", async () => {
    const t = setup({ entity: 'stock', sheet: { Stock: [['Notes']] }, plants: [{ productId: P(1) }], products });
    expect(await t.run()).toMatchObject({ performed: false, retryable: false });
    expect(t.google.tab('Stock')).toEqual([['Notes']]);
  });
});
