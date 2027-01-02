import { ScanAction, ScanSource } from '@prisma/client';
import { BarcodesService } from './barcodes.service';
import type { PrismaService } from '../../prisma/prisma.service';
import type { RequestUser } from '../../common/types/request-user';
import { CompanySettingsService } from '../company-settings/company-settings.service';

const COMPANY_A = '11111111-1111-1111-1111-111111111111';
const COMPANY_B = '22222222-2222-2222-2222-222222222222';

function makeUser(companyId: string, id: string): RequestUser {
  return {
    id,
    email: 'u@example.com',
    role: 'COMPANY_ADMIN' as RequestUser['role'],
    shopId: null,
    companyId,
    tenantShopIds: [],
    permissions: [],
  };
}

type BarcodeRow = {
  id: string;
  companyId: string;
  barcodeType: string;
  product: { id: string; productCode: string };
};

function makePrismaMock(barcodesByCompany: Record<string, BarcodeRow | undefined>) {
  return {
    productBarcode: {
      findUnique: jest.fn(({ where }) =>
        Promise.resolve(barcodesByCompany[where.companyId_barcode.companyId] ?? null),
      ),
      update: jest.fn(() => Promise.resolve({})),
    },
    product: {
      findFirst: jest.fn(() => Promise.resolve(null)),
    },
    scanLog: {
      create: jest.fn(() => Promise.resolve({})),
    },
  };
}

describe('BarcodesService.lookup', () => {
  const productA = { id: 'prod-a', productCode: 'PRD-A' };
  const productB = { id: 'prod-b', productCode: 'PRD-B' };

  function setup() {
    const prisma = makePrismaMock({
      [COMPANY_A]: { id: 'bc-a', companyId: COMPANY_A, barcodeType: 'EAN13', product: productA },
      [COMPANY_B]: { id: 'bc-b', companyId: COMPANY_B, barcodeType: 'EAN13', product: productB },
    });
    const companySettings = {
      getUnknownBarcodePolicy: jest.fn(() => Promise.resolve('ASK')),
    } as unknown as CompanySettingsService;
    return {
      prisma,
      companySettings,
      service: new BarcodesService(prisma as unknown as PrismaService, companySettings),
    };
  }

  it('resolves the same barcode to different products per company (no tenant leakage)', async () => {
    const { service } = setup();
    const a = await service.lookup(makeUser(COMPANY_A, 'user-a'), '8901234567890');
    const b = await service.lookup(makeUser(COMPANY_B, 'user-b'), '8901234567890');
    expect(a.found && a.product.id).toBe('prod-a');
    expect(b.found && b.product.id).toBe('prod-b');
  });

  it('normalizes whitespace before lookup', async () => {
    const { prisma, service } = setup();
    const result = await service.lookup(makeUser(COMPANY_A, 'user-a'), '  8901234567890 ');
    expect(result.found).toBe(true);
    expect(prisma.productBarcode.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { companyId_barcode: { companyId: COMPANY_A, barcode: '8901234567890' } },
      }),
    );
  });

  it('flags double-fired scans within the debounce window and skips log/counters', async () => {
    const { prisma, service } = setup();
    const user = makeUser(COMPANY_A, 'user-a');
    const first = await service.lookup(user, '8901234567890');
    const second = await service.lookup(user, '8901234567890');
    expect(first.duplicate).toBe(false);
    expect(second.duplicate).toBe(true);
    expect(prisma.scanLog.create).toHaveBeenCalledTimes(1);
    expect(prisma.productBarcode.update).toHaveBeenCalledTimes(0);
  });

  it('does not debounce different users scanning the same code', async () => {
    const { prisma, service } = setup();
    await service.lookup(makeUser(COMPANY_A, 'user-1'), '8901234567890');
    const other = await service.lookup(makeUser(COMPANY_A, 'user-2'), '8901234567890');
    expect(other.duplicate).toBe(false);
    expect(prisma.scanLog.create).toHaveBeenCalledTimes(2);
  });

  it('debounce expires after the window so deliberate rescans count', async () => {
    const { prisma, service } = setup();
    const user = makeUser(COMPANY_A, 'user-a');
    const nowSpy = jest.spyOn(Date, 'now');
    nowSpy.mockReturnValue(1_000);
    await service.lookup(user, '8901234567890');
    nowSpy.mockReturnValue(1_600); // beyond the 400ms window
    const again = await service.lookup(user, '8901234567890');
    nowSpy.mockRestore();
    expect(again.duplicate).toBe(false);
    expect(prisma.scanLog.create).toHaveBeenCalledTimes(2);
  });

  it('logs unknown barcodes as NOT_FOUND with source and returns recovery payload', async () => {
    const prisma = makePrismaMock({});
    const companySettings = {
      getUnknownBarcodePolicy: jest.fn(() => Promise.resolve('ASK')),
    } as unknown as CompanySettingsService;
    const service = new BarcodesService(prisma as unknown as PrismaService, companySettings);
    const result = await service.lookup(
      makeUser(COMPANY_A, 'user-a'),
      'UNKNOWN-1',
      ScanAction.GOODS_RECEIPT,
      undefined,
      ScanSource.WEB,
    );
    expect(result).toMatchObject({ found: false, barcode: 'UNKNOWN-1', duplicate: false });
    expect(prisma.scanLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        result: 'NOT_FOUND',
        action: ScanAction.GOODS_RECEIPT,
        source: ScanSource.WEB,
        barcode: 'UNKNOWN-1',
      }),
    });
  });

  it('rejects empty scans and logs them as INVALID', async () => {
    const prisma = makePrismaMock({});
    const companySettings = {
      getUnknownBarcodePolicy: jest.fn(() => Promise.resolve('ASK')),
    } as unknown as CompanySettingsService;
    const service = new BarcodesService(prisma as unknown as PrismaService, companySettings);
    await expect(service.lookup(makeUser(COMPANY_A, 'user-a'), '   ')).rejects.toThrow(
      'Scanned barcode is empty or invalid',
    );
    expect(prisma.scanLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ result: 'INVALID' }),
    });
  });
});

describe('BarcodesService.listAll', () => {
  const made = new Date('2027-01-02T10:00:00Z');
  const row = (id: string, productId: string, uom: { id: string; code: string } | null) => ({ id, productId, barcode: id, uomId: uom?.id ?? null, uom: uom && { code: uom.code }, createdAt: made, product: { id: productId } });
  const box = { id: 'uom-box', code: 'BOX' };
  const carton = { id: 'uom-ctn', code: 'CTN' };

  function setup(rows: ReturnType<typeof row>[], factors: Array<{ productId: string; uomId: string; factor: number }>) {
    const prisma = {
      productBarcode: { findMany: jest.fn().mockResolvedValue(rows), count: jest.fn().mockResolvedValue(rows.length) },
      productUom: { findMany: jest.fn().mockResolvedValue(factors) },
    };
    return { prisma, service: new BarcodesService(prisma as unknown as PrismaService, {} as CompanySettingsService) };
  }

  it('says for each code which unit it stands for, by the product it is on', async () => {
    const { prisma, service } = setup(
      [row('a', 'pen', box), row('b', 'pencil', box), row('c', 'pen', null), row('d', 'pencil', carton)],
      // A box of pens is not a box of pencils. Pencils have no cartons any more.
      [{ productId: 'pen', uomId: box.id, factor: 12 }, { productId: 'pencil', uomId: box.id, factor: 144 }],
    );
    const { items, total } = await service.listAll(makeUser(COMPANY_A, 'user-a'), { page: 2, limit: 4 });
    expect(items.map(({ barcode, unit }) => [barcode, unit])).toEqual([['a', { code: 'BOX', factor: 12 }], ['b', { code: 'BOX', factor: 144 }], ['c', null], ['d', null]]);
    expect(total).toBe(4);
    // What an app in use reads stays as it is.
    expect(items[0]).toMatchObject({ id: 'a', uomId: box.id, product: { id: 'pen' } });
    expect(prisma.productUom.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.productBarcode.findMany.mock.calls[0][0]).toMatchObject({ where: { companyId: COMPANY_A }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: 4, take: 4 });
  });

  it('asks for no units when every code is one piece', async () => {
    const { prisma, service } = setup([row('c', 'pen', null)], []);
    expect((await service.listAll(makeUser(COMPANY_A, 'user-a'), {})).items[0].unit).toBeNull();
    expect(prisma.productUom.findMany).not.toHaveBeenCalled();
  });
});
