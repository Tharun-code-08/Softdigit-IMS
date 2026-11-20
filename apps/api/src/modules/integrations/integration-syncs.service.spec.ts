import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { TenantContext } from '../../common/tenant/tenant-context';
import type { RequestUser } from '../../common/types/request-user';
import type { PrismaService } from '../../prisma/prisma.service';
import type { AuditService } from '../audit/audit.service';
import { IntegrationSyncsService, ZOHO_SYNC_MAX_SHOPS, zohoInvoiceOptions } from './integration-syncs.service';

const refusal = (options: unknown) => {
  try {
    zohoInvoiceOptions(options);
    return null;
  } catch (err) {
    expect(err).toBeInstanceOf(BadRequestException);
    return ((err as BadRequestException).getResponse() as { message: string }).message;
  }
};

describe("a Zoho Books invoice sync's tax map", () => {
  it('keys each rate as the sync reads it, intra- and inter-state', () => {
    expect(zohoInvoiceOptions({ taxes: { 'intra:18': '9001', 'inter:18.0': '9002', 'intra:0.25': '9003', 'inter:05.00': '9004' } })).toEqual({
      taxes: { 'intra:18': '9001', 'inter:18': '9002', 'intra:0.25': '9003', 'inter:5': '9004' },
    });
    expect(zohoInvoiceOptions({ taxes: {} })).toEqual({ taxes: {} });
  });

  it('takes only "intra:<rate>" or "inter:<rate>" to a Zoho tax id, and nothing else', () => {
    expect(refusal(null)).toMatch(/needs options \{ taxes, shopIds\? \}/);
    expect(refusal({ taxes: [] })).toMatch(/needs options \{ taxes, shopIds\? \}/);
    expect(refusal({ taxes: {}, shopId: 'x' })).toBe('options has no setting shopId');
    expect(refusal({ taxes: { '18': '9001' } })).toBe('options.taxes key 18 is not "intra:<rate>" or "inter:<rate>"');
    expect(refusal({ taxes: { 'igst:18': '9001' } })).toMatch(/not "intra:<rate>"/);
    expect(refusal({ taxes: { 'intra:100': '9001' } })).toMatch(/not "intra:<rate>"/);
    expect(refusal({ taxes: { 'intra:18': 9001 } })).toBe('options.taxes["intra:18"] must be a Zoho tax id');
    expect(refusal({ taxes: { 'intra:18': '{{secret:X}}' } })).toBe('options.taxes["intra:18"] must be a Zoho tax id');
    expect(refusal({ taxes: Object.fromEntries(Array.from({ length: 41 }, (_, i) => [`intra:${i}`, '1'])) })).toBe('options.taxes takes at most 40 rates');
  });

  it('names the shops whose invoices it sends, once each, or none for every shop', () => {
    const A = '55555555-5555-4555-8555-55555555555A';
    const B = '55555555-5555-4555-8555-555555555551';
    expect(zohoInvoiceOptions({ taxes: {}, shopIds: [A, B, A.toLowerCase()] })).toEqual({ taxes: {}, shopIds: [A.toLowerCase(), B] });
    expect(zohoInvoiceOptions({ taxes: {}, shopIds: null })).toEqual({ taxes: {} });
    for (const shopIds of [[], 'all', [A, 'not-a-shop'], [42]]) expect(refusal({ taxes: {}, shopIds })).toBe("options.shopIds must list this company's shops by id (leave it out for every shop)");
    const many = Array.from({ length: ZOHO_SYNC_MAX_SHOPS + 1 }, (_, i) => `55555555-5555-4555-8555-${String(i).padStart(12, '0')}`);
    expect(refusal({ taxes: {}, shopIds: many })).toBe(`options.shopIds takes at most ${ZOHO_SYNC_MAX_SHOPS} shops`);
  });
});

describe('syncs that write into the books', () => {
  const COMPANY = '00000000-0000-4000-8000-000000000001';
  const CONNECTION = '00000000-0000-4000-8000-0000000000aa';
  const BANK = '00000000-0000-4000-8000-0000000000b1';
  const user = (permissions: string[]) => ({ id: '00000000-0000-4000-8000-0000000000d1', companyId: COMPANY, permissions }) as unknown as RequestUser;

  function setup(opts: { bankActive?: boolean; kind?: string; stored?: { entity: string; options: unknown } } = {}) {
    const bank = { id: BANK, isActive: opts.bankActive ?? true };
    const stored = {
      id: '00000000-0000-4000-8000-0000000000e1',
      companyId: COMPANY,
      name: 'rzp-sync',
      connectionId: CONNECTION,
      connection: { name: 'rzp' },
      entity: opts.stored?.entity ?? 'settlement',
      options: opts.stored?.options ?? { bankAccountId: BANK },
      path: null,
      body: null,
      intervalMinutes: 60,
      enabled: true,
      version: 1,
    };
    const tx = {
      $executeRaw: jest.fn(async () => 1),
      integrationSync: { count: jest.fn(async () => 0), create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({ ...stored, ...data, connection: { name: 'rzp' } })) },
    };
    const prisma = {
      integrationConnection: { findUnique: jest.fn(async () => ({ id: CONNECTION, name: 'rzp', kind: opts.kind ?? 'RAZORPAY' })) },
      shop: { findFirst: jest.fn(async ({ where }: { where: { id: string } }) => ({ id: where.id })) },
      companyBankAccount: { findFirst: jest.fn(async () => bank) },
      integrationSync: {
        findUnique: jest.fn(async () => stored),
        findFirst: jest.fn(async () => null),
        findMany: jest.fn(async () => []),
        update: jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({ ...stored, ...data, connection: { name: 'rzp' } })),
      },
      $transaction: jest.fn(async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx)),
    };
    const service = new IntegrationSyncsService(prisma as unknown as PrismaService, { logTenant: jest.fn(async () => undefined) } as unknown as AuditService);
    const asTenant = <T>(fn: () => Promise<T>) => TenantContext.run({ companyId: COMPANY, inRLSTx: false, systemAccess: false }, fn);
    return { service, prisma, asTenant };
  }
  const code = async (p: Promise<unknown>) => {
    try {
      await p;
      return 'ok';
    } catch (err) {
      return ((err as { getResponse(): { code?: string } }).getResponse().code ?? (err as Error).constructor.name) as string;
    }
  };

  it('needs the permissions the sync writes with to define one: accounting:bank for a settlement sync, shop:write or billing:write for a payment sync', async () => {
    const t = setup();
    const settlement = { connection: 'rzp', entity: 'settlement', intervalMinutes: 60, options: { bankAccountId: BANK } };
    const payment = { connection: 'rzp', entity: 'payment', intervalMinutes: 60 };
    await t.asTenant(async () => {
      await expect(t.service.create(user(['api:manage']), 'rzp-statement', settlement)).rejects.toBeInstanceOf(ForbiddenException);
      expect(await code(t.service.create(user(['api:manage']), 'rzp-statement', settlement))).toBe('SYNC_FORBIDDEN');
      expect(await code(t.service.create(user(['api:manage', 'accounting:bank']), 'rzp-statement', settlement))).toBe('ok');
      expect(await code(t.service.create(user(['api:manage', 'accounting:read']), 'rzp-payments', payment))).toBe('SYNC_FORBIDDEN');
      expect(await code(t.service.create(user(['api:manage', 'billing:write']), 'rzp-payments', payment))).toBe('ok');
      expect(await code(t.service.create(user(['*']), 'rzp-payments', payment))).toBe('ok');
      // A sync that writes nothing into the books needs only what the route asks.
      expect(await code(t.service.create(user(['api:manage']), 'rzp-links', { connection: 'rzp', entity: 'invoice', intervalMinutes: 60 }))).toBe('ok');
    });
  });

  it('lets anyone who may manage syncs switch one on or off, or change its interval, but not point it elsewhere without the permissions', async () => {
    const t = setup();
    await t.asTenant(async () => {
      const manager = user(['api:manage']);
      expect(await code(t.service.update(manager, 'rzp-sync', { enabled: false }))).toBe('ok');
      expect(await code(t.service.update(manager, 'rzp-sync', { intervalMinutes: 30 }))).toBe('ok');
      expect(await code(t.service.update(manager, 'rzp-sync', { options: { bankAccountId: BANK } }))).toBe('SYNC_FORBIDDEN');
      expect(await code(t.service.update(manager, 'rzp-sync', { entity: 'payment' }))).toBe('SYNC_FORBIDDEN');
      expect(await code(t.service.update(user(['api:manage', 'accounting:bank']), 'rzp-sync', { options: { bankAccountId: BANK } }))).toBe('ok');
    });
  });

  it('can switch off a settlement sync whose clearing account was deactivated, and refuses to point one at an inactive account', async () => {
    const t = setup({ bankActive: false });
    await t.asTenant(async () => {
      const bookkeeper = user(['api:manage', 'accounting:bank']);
      expect(await code(t.service.update(bookkeeper, 'rzp-sync', { enabled: false }))).toBe('ok');
      expect(t.prisma.companyBankAccount.findFirst).not.toHaveBeenCalled();
      expect(await code(t.service.update(bookkeeper, 'rzp-sync', { options: { bankAccountId: BANK } }))).toBe('BAD_SYNC');
    });
  });

  it('needs product:write to define a Google Sheets product sync, or to point one at another spreadsheet', async () => {
    const SHOP = '00000000-0000-4000-8000-0000000000c1';
    const sheet = { spreadsheet: '1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789', sheet: 'Products', shopId: SHOP };
    const t = setup({ kind: 'GOOGLE_SHEETS', stored: { entity: 'product', options: { spreadsheetId: sheet.spreadsheet, sheet: 'Products', shopId: SHOP } } });
    await t.asTenant(async () => {
      const define = { connection: 'rzp', entity: 'product', intervalMinutes: 60, options: sheet };
      expect(await code(t.service.create(user(['api:manage']), 'sheet-products', define))).toBe('SYNC_FORBIDDEN');
      expect(await code(t.service.create(user(['api:manage', 'product:write']), 'sheet-products', define))).toBe('ok');
      expect(await code(t.service.update(user(['api:manage']), 'rzp-sync', { options: { ...sheet, spreadsheet: 'https://docs.google.com/spreadsheets/d/9ZyXwVuTsRqPoNmLkJiHgFeDcBa9876543210/edit' } }))).toBe('SYNC_FORBIDDEN');
      expect(await code(t.service.update(user(['api:manage']), 'rzp-sync', { enabled: false }))).toBe('ok');
      // An invoice sync to a sheet writes nothing into the books.
      expect(await code(t.service.create(user(['api:manage']), 'sheet-invoices', { connection: 'rzp', entity: 'invoice', intervalMinutes: 60, options: { spreadsheet: sheet.spreadsheet } }))).toBe('ok');
    });
  });

  it("makes a Google Sheets stock sync write its tab again when it is pointed at another tab or shop, not when it is switched off", async () => {
    const SHOP = '00000000-0000-4000-8000-0000000000c1';
    const t = setup({ kind: 'GOOGLE_SHEETS', stored: { entity: 'stock', options: { spreadsheetId: '1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789', sheet: 'Stock', shopId: SHOP } } });
    await t.asTenant(async () => {
      await t.service.update(user(['api:manage']), 'rzp-sync', { options: { spreadsheet: '1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789', sheet: 'Stock (new)', shopId: SHOP } });
      expect(t.prisma.integrationSync.update.mock.calls.at(-1)![0].data).toMatchObject({ cursorId: null });
      await t.service.update(user(['api:manage']), 'rzp-sync', { enabled: false });
      expect(t.prisma.integrationSync.update.mock.calls.at(-1)![0].data).not.toHaveProperty('cursorId');
    });
  });
});
