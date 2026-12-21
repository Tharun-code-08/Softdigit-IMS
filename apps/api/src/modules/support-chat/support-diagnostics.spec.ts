import { decimal } from './support-diagnostics.spec-helpers';
import { integrationRow, ledgerRow, lineOf, memberRow, normalizeDocNo, shopRow, stockRow, toNum } from './support-diagnostics';

const at = new Date('2026-12-21T10:00:00.000Z');

describe('normalizeDocNo', () => {
  it('trims, removes spaces and upper-cases, so the same document matches however it is written', () => {
    expect(normalizeDocNo(' PO-1024 ')).toBe('PO-1024');
    expect(normalizeDocNo('po 1024')).toBe('PO1024');
    expect(normalizeDocNo(null)).toBe('');
  });
});

describe('toNum', () => {
  it('reads Prisma decimals and refuses junk', () => {
    expect(toNum(decimal('12.500'))).toBe(12.5);
    expect(toNum('abc')).toBeNull();
    expect(toNum(null)).toBeNull();
  });
});

describe('stockRow', () => {
  it('gives the shop, on hand, reserved and the free remainder', () => {
    expect(stockRow({ shop: { shopName: 'Chennai Branch' }, currentStock: decimal('100.000'), reservedQty: decimal('7.500'), lastMovementAt: at })).toEqual({
      shop: 'Chennai Branch',
      onHand: 100,
      reserved: 7.5,
      available: 92.5,
      lastMovementAt: '2026-12-21',
    });
  });
});

describe('ledgerRow', () => {
  it('keeps type, reference, shop, the in/out movement and the running balance', () => {
    expect(
      ledgerRow({
        transactionType: 'GOODS_RECEIPT',
        transactionRef: 'GR-77',
        transactionDate: at,
        shop: { shopName: 'Chennai Branch' },
        inQty: decimal('50.000'),
        outQty: decimal('0.000'),
        balanceQty: decimal('150.000'),
        createdAt: at,
      }),
    ).toEqual({
      type: 'GOODS_RECEIPT',
      reference: 'GR-77',
      date: '2026-12-21',
      shop: 'Chennai Branch',
      in: 50,
      out: 0,
      balance: 150,
      recordedAt: at.toISOString(),
    });
  });
});

describe('lineOf', () => {
  it('reads a line either way round the rate field', () => {
    expect(lineOf({ product: { productCode: 'RICE-001', description: 'Rice 25kg' }, quantity: decimal('4'), uom: 'BAG', rate: decimal('600') })).toEqual({
      code: 'RICE-001',
      description: 'Rice 25kg',
      quantity: 4,
      uom: 'BAG',
      price: 600,
    });
    expect(lineOf({ product: null, quantity: 1, uom: 'PCS', purchaseRate: 10 }).price).toBe(10);
  });
});

describe('memberRow', () => {
  it('reports the role, its grant count, a few permissions and the per-shop narrower roles', () => {
    expect(
      memberRow({
        role: { name: 'SALES', permissions: ['billing:read', 'sales:read', 'sales:write'] },
        status: 'ACTIVE',
        defaultShop: { shopName: 'Chennai Branch' },
        shopAccess: [{ shop: { shopName: 'Delhi Branch' }, shopId: 's2', role: { name: 'VIEWER' } }],
      }),
    ).toEqual({
      role: 'SALES',
      membershipStatus: 'ACTIVE',
      homeShop: 'Chennai Branch',
      permissionsGranted: 3,
      permissions: ['billing:read', 'sales:read', 'sales:write'],
      otherShopAccess: [{ shop: 'Delhi Branch', narrowedRole: 'VIEWER' }],
    });
  });
});

describe('integrationRow', () => {
  it('says when it was never tested, and carries the sync states', () => {
    expect(integrationRow({ name: 'Shopify', kind: 'REST', lastTestOk: null, lastTestedAt: null, lastTestDetail: null, syncs: [] })).toMatchObject({ lastTest: 'never tested' });
    expect(
      integrationRow({
        name: 'Shopify',
        kind: 'REST',
        lastTestOk: false,
        lastTestedAt: at,
        lastTestDetail: '401 unauthorized'.repeat(40),
        syncs: [{ name: 'stock push', entity: 'invoice', enabled: false, lastRunAt: at, lastDetail: 'queued 0' }],
      }),
    ).toMatchObject({
      lastTest: `failed at ${at.toISOString()}`,
      syncs: [{ enabled: false, detail: 'queued 0' }],
    });
  });
});

describe('shopRow', () => {
  it('keeps the name and whether it is active', () => {
    expect(shopRow({ shopName: 'Chennai Branch', isActive: true })).toEqual({ name: 'Chennai Branch', active: true });
  });
});
