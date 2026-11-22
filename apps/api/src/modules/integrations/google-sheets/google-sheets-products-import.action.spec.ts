import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { ConfigResolverService } from '@/common/config/config-resolver.service';
import type { CustomFieldSnapshot } from '@/common/config/custom-fields';
import type { SheetCell } from '@/common/integrations/google-sheets/google-sheets-api';
import { fakeGoogleSheets, SPREADSHEET_ID } from '@/common/integrations/google-sheets/google-sheets-test-kit';
import { policyFor, runConnector } from '@/common/workflow-engine/connectors/connector-test-kit';
import type { PrismaService } from '@/prisma/prisma.service';
import { PRODUCT_CHANGES_PER_RUN, SheetsProductsImportAction } from './google-sheets-products-import.action';

const COMPANY = '00000000-0000-4000-8000-000000000001';
const CONNECTION = '00000000-0000-4000-8000-0000000000aa';
const SYNC = '00000000-0000-4000-8000-0000000000e1';
const SHOP = '00000000-0000-4000-8000-0000000000b1';
const USER = '00000000-0000-4000-8000-0000000000d1';
const NOW = new Date('2026-11-17T10:00:00Z');
const d = (n: number) => new Prisma.Decimal(n);

const HEADER = ['SKU', 'Name', 'Category', 'UOM', 'Purchase price', 'Selling price', 'GST rate'];
const PEN = {
  id: '00000000-0000-4000-8000-000000000201',
  productCode: 'PEN-01',
  description: 'Blue pen',
  category: 'Stationery',
  uom: 'PCS',
  hsnCode: '9608',
  gstRate: d(18),
  purchasePrice: d(8),
  sellingPrice: d(10),
  brand: null,
  isActive: true,
  customFields: null,
};

function setup(
  opts: {
    rows?: SheetCell[][];
    existing?: (typeof PEN)[];
    permissions?: string[];
    user?: false;
    moduleOn?: boolean;
    mandatory?: string[];
    customFields?: Partial<CustomFieldSnapshot>[];
    refuse?: string;
    /** Every create from this SKU on is refused outright, as the plan's SKU limit refuses. */
    limitFrom?: string;
    /** Every create of a SKU with this prefix is refused, as a duplicate barcode might be. */
    refusePrefix?: string;
    /** The clock the action reads; a fixed one by default. */
    now?: () => Date;
    /** The tab's title as the spreadsheet has it; the sync names "Products". */
    tab?: string;
  } = {},
) {
  const tab = opts.tab ?? 'Products';
  const google = fakeGoogleSheets({ [tab]: opts.rows ?? [HEADER] });
  let limited = false;
  const syncUpdates: Record<string, unknown>[] = [];
  const leases: { localId: string; detail: { holder: string } }[] = [];
  const role = { name: 'MANAGER', permissions: opts.permissions ?? ['product:read', 'product:write'] };
  const prisma = {
    integrationSync: {
      findFirst: jest.fn(async () => ({ id: SYNC, connectionId: CONNECTION, createdById: USER, cursorAt: null, cursorId: null, options: { spreadsheetId: SPREADSHEET_ID, sheet: 'Products', shopId: SHOP } })),
      update: jest.fn(async ({ data }: { data: Record<string, unknown> }) => syncUpdates.push(data)),
    },
    integrationLink: {
      create: jest.fn(async ({ data }: { data: { localId: string; detail: { holder: string } } }) => leases.push(data)),
      updateMany: jest.fn(async () => ({ count: 0 })),
      deleteMany: jest.fn(async () => leases.splice(0) && { count: 1 }),
    },
    shop: { findFirst: jest.fn(async () => ({ id: SHOP })), findMany: jest.fn(async () => [{ id: SHOP }]) },
    product: { findMany: jest.fn(async ({ where }: { where: { productCode: { in: string[] } } }) => (opts.existing ?? []).filter((p) => where.productCode.in.includes(p.productCode))) },
    user: { findFirst: jest.fn(async () => (opts.user === false ? null : { id: USER, email: 'manager@acme.test', shopId: SHOP, role })) },
    // No per-company role overrides: the role's own permissions apply.
    systemSetting: { findUnique: jest.fn(async () => null) },
    companyMembership: { findUnique: jest.fn(async () => (opts.user === false ? null : { status: 'ACTIVE', defaultShopId: SHOP, role })) },
  };
  const products = {
    create: jest.fn(async (_user: unknown, dto: Record<string, unknown>) => {
      if (opts.refuse && dto.productCode === opts.refuse) throw new BadRequestException({ code: 'PLAN_LIMIT_REACHED', message: 'Your plan allows up to 100 SKUs' });
      if (opts.refusePrefix && String(dto.productCode).startsWith(opts.refusePrefix)) throw new BadRequestException('Barcode already used by another product');
      if (dto.productCode === opts.limitFrom) limited = true;
      if (limited) throw new ForbiddenException('Your plan allows up to 100 SKUs. Upgrade to add more products.');
      return dto;
    }),
    update: jest.fn(async (_user: unknown, _id: string, dto: Record<string, unknown>) => dto),
  };
  const config = {
    resolve: jest.fn(async () => ({
      modules: { products: { enabled: opts.moduleOn ?? true, config: { mandatoryFields: opts.mandatory ?? [], hiddenFields: [] } } },
      customFields: { products: (opts.customFields ?? []) as CustomFieldSnapshot[] },
    })),
  };
  const action = new SheetsProductsImportAction(
    {
      prisma: prisma as unknown as PrismaService,
      connections: async (name) => (name === 'sheets' ? { id: CONNECTION, kind: 'GOOGLE_SHEETS', baseUrl: 'https://sheets.googleapis.com', headers: {}, googleSheets: google.access } : null),
      policy: policyFor('sheets.googleapis.com'),
      http: () => google.deps,
      products: products as never,
      config: config as unknown as ConfigResolverService,
    },
    opts.now ?? (() => NOW),
  );
  const run = () => runConnector(action, { connection: 'sheets' }, { companyId: COMPANY, syncId: SYNC });
  return { run, google, products, syncUpdates, leases, status: () => google.tab(tab)!.map((r) => r[HEADER.length] ?? '') };
}

describe('SheetsProductsImportAction', () => {
  it("creates new SKUs in the sync's shop as the sync's creator, with no stock, and writes each row's outcome", async () => {
    const t = setup({ rows: [HEADER, ['pen-01', 'Blue pen', 'Stationery', 'PCS', 8, 10, '18%'], [], ['BOX-9', 'Box', 'Packing', 'PCS', 2, 3]] });
    expect(await t.run()).toEqual({ performed: true, detail: 'google sheets: "Products": created 2, updated 0, 0 unchanged' });
    expect(t.products.create).toHaveBeenCalledTimes(2);
    const [user, dto] = t.products.create.mock.calls[0];
    expect(user).toMatchObject({ id: USER, companyId: COMPANY, permissions: expect.arrayContaining(['product:write']) });
    expect({ ...dto }).toEqual({ productCode: 'PEN-01', description: 'Blue pen', category: 'Stationery', uom: 'pcs', purchasePrice: 8, sellingPrice: 10, gstRate: 18, plants: [expect.objectContaining({ shopId: SHOP })] });
    expect((dto.plants as { openingStock: number }[])[0].openingStock).toBe(0);
    expect(t.status()).toEqual(['Import status', 'Created 2026-11-17', '', 'Created 2026-11-17']);
    expect(t.leases).toEqual([]);
  });

  it('changes only the cells that are filled in and differ, and leaves an unchanged row and its status alone', async () => {
    const rows = [[...HEADER, 'Import status'], ['PEN-01', '', '', '', 8, 12, ''], ['PEN-02', 'Red pen', 'Stationery', 'PCS', 8, 10, 18, 'Created 2026-11-01']];
    const t = setup({ rows, existing: [PEN, { ...PEN, id: '00000000-0000-4000-8000-000000000202', productCode: 'PEN-02', description: 'Red pen' }] });
    expect(await t.run()).toEqual({ performed: true, detail: 'google sheets: "Products": created 0, updated 1, 1 unchanged' });
    expect(t.products.update).toHaveBeenCalledTimes(1);
    expect(t.products.update.mock.calls[0][1]).toBe(PEN.id);
    expect({ ...t.products.update.mock.calls[0][2] }).toEqual({ sellingPrice: 12 });
    expect(t.status()).toEqual(['Import status', 'Updated 2026-11-17', 'Created 2026-11-01']);
    // Only the changed status cell is written.
    const write = t.google.requests.find((r) => r.path === '/values:batchUpdate')!;
    expect((write.body as { data: { range: string }[] }).data.map((x) => x.range)).toEqual(["'Products'!H2"]);
  });

  it('writes nothing to the sheet when every row is already in sync', async () => {
    const t = setup({ rows: [[...HEADER, 'Import status'], ['PEN-01', 'Blue pen', 'Stationery', 'PCS', 8, 10, 18, 'Updated 2026-11-02']], existing: [PEN] });
    expect((await t.run()).detail).toBe('google sheets: "Products": created 0, updated 0, 1 unchanged');
    expect(t.google.requests.some((r) => r.path === '/values:batchUpdate')).toBe(false);
  });

  it('reports each refused row and goes on with the others: bad values, a missing field, the plan, the field rules', async () => {
    const t = setup({
      rows: [HEADER, ['A-1', 'Thing', 'Misc', 'PCS', 'free', 3], ['A-2', 'Thing'], ['A-3', 'Thing', 'Misc', 'PCS', 1, 2], ['A-4', 'Thing', 'Misc', 'PCS', 1, 2]],
      refuse: 'A-3',
    });
    expect((await t.run()).detail).toBe('google sheets: "Products": created 1, updated 0, 0 unchanged, 3 row(s) refused (see the Import status column)');
    expect(t.status()).toEqual([
      'Import status',
      'Error: purchase price is not a number of 0 or more',
      'Error: a new product needs category, uom, purchase price, selling price',
      'Error: Your plan allows up to 100 SKUs',
      'Created 2026-11-17',
    ]);

    const rules = setup({
      rows: [HEADER, ['A-5', 'Thing', 'Misc', 'PCS', 1, 2]],
      mandatory: ['brand'],
    });
    await rules.run();
    expect(rules.products.create).not.toHaveBeenCalled();
    expect(rules.status()[1]).toBe('Error: brand is required in Products');

    const custom = setup({
      rows: [HEADER, ['A-6', 'Thing', 'Misc', 'PCS', 1, 2]],
      customFields: [{ fieldKey: 'grade', label: 'Grade', fieldType: 'text', required: true, writeRoles: [], readRoles: [] }],
    });
    await custom.run();
    expect(custom.products.create).not.toHaveBeenCalled();
    expect(custom.status()[1]).toBe('Error: Grade is required');
  });

  it('stops after its share of changes and runs again at once', async () => {
    const rows: SheetCell[][] = [HEADER, ...Array.from({ length: PRODUCT_CHANGES_PER_RUN + 2 }, (_, i) => [`N-${i}`, 'Thing', 'Misc', 'PCS', 1, 2])];
    const t = setup({ rows });
    expect((await t.run()).detail).toBe(`google sheets: "Products": created ${PRODUCT_CHANGES_PER_RUN}, updated 0, 0 unchanged, more on the next run`);
    expect(t.syncUpdates).toEqual([{ nextRunAt: NOW }]);
    expect(t.status().filter((s) => s === '')).toHaveLength(2);
  });

  it('asks about no more new products once the plan refuses one outright, and still updates existing ones', async () => {
    const rows: SheetCell[][] = [HEADER, ['B-1', 'Thing', 'Misc', 'PCS', 1, 2], ['B-2', 'Thing', 'Misc', 'PCS', 1, 2], ['B-3', 'Thing', 'Misc', 'PCS', 1, 2], ['PEN-01', '', '', '', 8, 12, ''], ['B-4', 'Thing', 'Misc', 'PCS', 1, 2]];
    const t = setup({ rows, existing: [PEN], limitFrom: 'B-2' });
    expect((await t.run()).detail).toBe('google sheets: "Products": created 1, updated 1, 0 unchanged, 3 row(s) refused (see the Import status column)');
    // B-1 made, B-2 refused by the plan; B-3 and B-4 never asked about.
    expect(t.products.create.mock.calls.map((c) => (c[1] as { productCode: string }).productCode)).toEqual(['B-1', 'B-2']);
    const limit = 'Error: Your plan allows up to 100 SKUs. Upgrade to add more products.';
    expect(t.status()).toEqual(['Import status', 'Created 2026-11-17', limit, limit, 'Updated 2026-11-17', limit]);
  });

  it('goes on past rows the products service refuses to the rows below them', async () => {
    const refused = Array.from({ length: PRODUCT_CHANGES_PER_RUN + 5 }, (_, i) => [`R-${i}`, 'Thing', 'Misc', 'PCS', 1, 2]);
    const t = setup({ rows: [HEADER, ...refused, ['G-1', 'Thing', 'Misc', 'PCS', 1, 2]], refusePrefix: 'R-' });
    expect((await t.run()).detail).toBe(`google sheets: "Products": created 1, updated 0, 0 unchanged, ${PRODUCT_CHANGES_PER_RUN + 5} row(s) refused (see the Import status column)`);
    expect(t.status().at(-1)).toBe('Created 2026-11-17');
  });

  it('stops asking after its time and waits for its interval when a run made nothing', async () => {
    const rows: SheetCell[][] = [HEADER, ...Array.from({ length: 40 }, (_, i) => [`R-${i}`, 'Thing', 'Misc', 'PCS', 1, 2])];
    // Each look at the clock is half a minute later.
    let tick = 0;
    const t = setup({ rows, refusePrefix: 'R-', now: () => new Date(NOW.getTime() + tick++ * 30_000) });
    const res = await t.run();
    expect(res.detail).toMatch(/created 0, updated 0, 0 unchanged, \d+ row\(s\) refused .*more on the next run$/);
    expect(t.products.create.mock.calls.length).toBeLessThan(40);
    // Nothing made: no run at once.
    expect(t.syncUpdates).toEqual([]);
  });

  it('reads the tab of that name in any case, as Google matches it', async () => {
    const t = setup({ tab: 'products', rows: [HEADER, ['C-1', 'Thing', 'Misc', 'PCS', 1, 2]] });
    expect((await t.run()).detail).toBe('google sheets: "Products": created 1, updated 0, 0 unchanged');
    expect(t.status()).toEqual(['Import status', 'Created 2026-11-17']);
  });

  it('refuses to run for a creator who may not change products, a creator gone, or with Products turned off', async () => {
    expect(await setup({ permissions: ['product:read'] }).run()).toEqual({ performed: false, detail: 'google sheets: the user who created the sync may not change products (product:write)', retryable: false });
    expect(await setup({ user: false }).run()).toMatchObject({ performed: false, retryable: false, detail: expect.stringContaining('can no longer act for the company') });
    expect(await setup({ moduleOn: false }).run()).toEqual({ performed: false, detail: 'google sheets: the Products module is turned off for this company', retryable: false });
  });

  it('says what is wrong with a tab it cannot read', async () => {
    expect(await setup({ rows: [['Name', 'Price'], ['Pen', 3]] }).run()).toEqual({
      performed: false,
      detail: 'google sheets: the tab "Products": row 1 has no SKU column: name one "SKU"',
      retryable: false,
    });
  });
});
