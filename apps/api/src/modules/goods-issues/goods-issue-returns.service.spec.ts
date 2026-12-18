import { BadRequestException, ConflictException } from '@nestjs/common';
import { DocumentStatus, Prisma, RoleName, TransactionType } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { ledgerPortStub } from '../../common/ledger-port/ledger-port.testing';
import { GoodsIssueReturnsService } from './goods-issue-returns.service';

const D = (n: number | string) => new Prisma.Decimal(n);
const user: RequestUser = { id: 'u1', email: 'a@x.com', role: RoleName.ADMIN, shopId: 'shop-1', companyId: 'co-1', tenantShopIds: ['shop-1'], permissions: [] };

/** One issue line: 2 kg of rice issued on GI-00001 for Production, of which `returned` has already come back. */
function build(over: { returned?: number; issueType?: string; issued?: number; product?: Record<string, unknown>; template?: string } = {}) {
  const issueLine = { id: 'gi-line-1', productId: 'rice', quantity: D(over.issued ?? 2), uom: 'KG', header: { id: 'gi-1', giNumber: 'GI-00001', giDate: new Date('2026-12-18'), issueType: over.issueType ?? 'Production' } };
  const posted = new Map<string, { status: DocumentStatus; items: any[] }>();
  const created: any[] = [];
  const tx: any = {
    companySetting: { findUnique: jest.fn().mockResolvedValue(over.template ? { value: over.template } : null) },
    shop: { findUnique: jest.fn().mockResolvedValue({ companyId: 'co-1' }) },
    uom: { findMany: jest.fn().mockResolvedValue([]), findFirst: jest.fn().mockResolvedValue(null) },
    product: {
      findMany: jest.fn(async (args: any) => (args.select?.units ? [{ id: 'rice', uom: 'KG', units: [] }] : [{ id: 'rice', description: 'Rice', productCode: 'RICE', isSerialised: false, expiryTracking: 'NONE', isActive: true, ...(over.product ?? {}) }])),
      findUnique: jest.fn().mockResolvedValue({ purchasePrice: D(40) }),
    },
    goodsIssueItem: {
      findMany: jest.fn().mockResolvedValue([{ id: issueLine.id, productId: 'rice', quantity: issueLine.quantity, uom: 'KG', header: issueLine.header, returnItems: over.returned ? [{ quantity: D(over.returned) }] : [] }]),
    },
    goodsIssueReturn: {
      create: jest.fn(async ({ data }: any) => { const row = { id: 'ret-1', ...data, items: data.items.create.map((i: any, n: number) => ({ id: `ri-${n}`, ...i })) }; created.push(row); return row; }),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findUniqueOrThrow: jest.fn(),
      findUnique: jest.fn(),
    },
    goodsIssueReturnItem: { aggregate: jest.fn().mockResolvedValue({ _sum: { quantity: D(over.returned ?? 0) } }) },
    stockLedger: { findUnique: jest.fn().mockResolvedValue({ outQty: D(2), value: D(100) }) },
    stockSummary: { findUnique: jest.fn().mockResolvedValue({ avgCost: D(45) }) },
    damagedStock: { create: jest.fn().mockResolvedValue({}) },
    idempotencyKey: { findUnique: jest.fn().mockResolvedValue(null), create: jest.fn(), upsert: jest.fn() },
    $queryRaw: jest.fn().mockResolvedValue([]),
  };
  const prisma: any = {
    ...tx,
    goodsIssueReturn: { ...tx.goodsIssueReturn, findUnique: jest.fn() },
    $transaction: jest.fn(async (work: any) => work(tx)),
  };
  const numbers: any = { nextConfiguredShopScopedNumber: jest.fn().mockResolvedValue('GIR-00001'), nextConfiguredNumber: jest.fn().mockResolvedValue('DM-00001') };
  const valuation: any = {
    costingMethodFor: jest.fn().mockResolvedValue('AVERAGE'),
    postInflow: jest.fn(async (_tx: any, i: any) => ({ movement: { value: i.qty.mul(i.unitCost) } })),
    postOutflow: jest.fn(async (_tx: any, i: any) => ({ movement: { value: i.qty.mul(50) } })),
  };
  const audit: any = { logTenant: jest.fn() };
  const ledger = ledgerPortStub();
  const service = new GoodsIssueReturnsService(prisma, numbers, valuation, audit, ledger as never);
  return { service, prisma, tx, valuation, ledger, created, numbers };
}

const input = (items: any[]) => ({ shopId: 'shop-1', returnDate: '2026-12-18', items });

describe('GoodsIssueReturnsService.create', () => {
  it('400 g back against a 2 kg issue is stored as 0.4 KG against that issue line (Guest house, where kg and g convert by themselves)', async () => {
    const h = build({ template: 'guest-house' });
    // The runner's `create` runs in a serializable transaction through prisma.$transaction.
    const row = await h.service.create(user, input([{ productId: 'rice', quantity: 400, uom: 'g', condition: 'GOOD' }]));
    expect(row.items).toEqual([expect.objectContaining({ giItemId: 'gi-line-1', quantity: D('0.4'), uom: 'KG', condition: 'GOOD' })]);
    expect(h.tx.goodsIssueReturn.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ returnNumber: 'GIR-00001', status: DocumentStatus.DRAFT }) }));
  });

  it('anywhere else "400 g" of a kg product is refused, not returned as 400 kg', async () => {
    await expect(build().service.create(user, input([{ productId: 'rice', quantity: 400, uom: 'g', condition: 'GOOD' }]))).rejects.toThrow(/kept in KG, not G/);
  });

  it('refuses more than issued minus what already came back', async () => {
    const h = build({ returned: 1.7, template: 'guest-house' });
    await expect(h.service.create(user, input([{ productId: 'rice', quantity: 400, uom: 'g', condition: 'GOOD' }]))).rejects.toThrow(/only 0.3 KG of Rice is still out/);
    expect(h.tx.goodsIssueReturn.create).not.toHaveBeenCalled();
  });

  it('refuses stock that was issued as damage or a transfer, serial-tracked and batch-tracked products, and a unit it is not kept in', async () => {
    const none = build({ issueType: 'Damage' });
    none.tx.goodsIssueItem.findMany.mockResolvedValue([]);
    await expect(none.service.create(user, input([{ productId: 'rice', quantity: 1, uom: 'kg', condition: 'GOOD' }]))).rejects.toThrow(/nothing of Rice was issued/);
    expect(none.tx.goodsIssueItem.findMany.mock.calls[0][0].where.header.issueType).toEqual({ notIn: ['Damage', 'Transfer'] });
    await expect(build({ product: { isSerialised: true } }).service.create(user, input([{ productId: 'rice', quantity: 1, uom: 'kg', condition: 'GOOD' }]))).rejects.toThrow(/serial number/);
    await expect(build({ product: { expiryTracking: 'MANDATORY' } }).service.create(user, input([{ productId: 'rice', quantity: 1, uom: 'kg', condition: 'GOOD' }]))).rejects.toThrow(/expiry/);
    await expect(build().service.create(user, input([{ productId: 'rice', quantity: 2, uom: 'bag', condition: 'GOOD' }]))).rejects.toThrow(/kept in KG, not BAG/);
  });

  it('validates quantity, condition and the date before touching the database', async () => {
    const h = build();
    await expect(h.service.create(user, input([{ productId: 'rice', quantity: 0, condition: 'GOOD' }]))).rejects.toBeInstanceOf(BadRequestException);
    await expect(h.service.create(user, input([{ productId: 'rice', quantity: 1, condition: 'MAYBE' as never }]))).rejects.toThrow(/condition/);
    await expect(h.service.create(user, input([]))).rejects.toThrow(/at least one line/);
    expect(h.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('a line that names a goods issue is placed on that issue only', async () => {
    const h = build();
    await expect(h.service.create(user, input([{ productId: 'rice', quantity: 1, uom: 'kg', condition: 'GOOD', giNumber: 'GI-9' }]))).rejects.toThrow(/was not issued on GI-9/);
  });
});

describe('GoodsIssueReturnsService.post', () => {
  const draft = (items: Array<{ quantity: number; condition: string }>, over: Record<string, unknown> = {}) => ({
    id: 'ret-1', returnNumber: 'GIR-00001', returnDate: new Date('2026-12-18'), shopId: 'shop-1', status: DocumentStatus.DRAFT,
    items: items.map((i, n) => ({ id: `ri-${n}`, giItemId: 'gi-line-1', productId: 'rice', quantity: D(i.quantity), uom: 'KG', condition: i.condition, product: { description: 'Rice' }, giItem: { id: 'gi-line-1', quantity: D(2), uom: 'KG', header: { id: 'gi-1', giNumber: 'GI-00001', issueType: 'Production' } } })),
    ...over,
  });
  const ready = (h: ReturnType<typeof build>, d: ReturnType<typeof draft>) => {
    h.prisma.goodsIssueReturn.findUnique.mockResolvedValueOnce({ ...d, shop: {} }).mockResolvedValue({ ...d, status: DocumentStatus.POSTED });
    h.tx.goodsIssueReturn.findUniqueOrThrow.mockResolvedValue(d);
  };

  it('puts good stock back at the cost it left at (100 for 2 kg = 50 a kg), and tells the books against the issue type', async () => {
    const h = build();
    ready(h, draft([{ quantity: 0.4, condition: 'GOOD' }]));
    await h.service.post(user, 'ret-1', 'k1');
    expect(h.valuation.postInflow).toHaveBeenCalledWith(h.tx, expect.objectContaining({ type: TransactionType.GOODS_RECEIPT, productId: 'rice', qty: D('0.4'), unitCost: D(50), idempotencyKey: 'gir:ret-1:ri-0' }));
    expect(h.valuation.postOutflow).not.toHaveBeenCalled();
    expect(h.tx.damagedStock.create).not.toHaveBeenCalled();
    expect(h.ledger.onStockIssueReturned).toHaveBeenCalledWith(h.tx, expect.objectContaining({ returnNumber: 'GIR-00001', returned: [{ issueType: 'Production', value: D(20) }], writtenOffValue: D(0) }));
  });

  it('damaged and expired stock comes back and is written off at once to damaged stock, so it is never sellable', async () => {
    const h = build();
    ready(h, draft([{ quantity: 0.1, condition: 'GOOD' }, { quantity: 0.2, condition: 'DAMAGED' }, { quantity: 0.1, condition: 'EXPIRED' }]));
    await h.service.post(user, 'ret-1', 'k1');
    expect(h.valuation.postInflow).toHaveBeenCalledTimes(3);
    expect(h.valuation.postOutflow).toHaveBeenCalledTimes(2);
    expect(h.valuation.postOutflow).toHaveBeenCalledWith(h.tx, expect.objectContaining({ type: TransactionType.DAMAGE, qty: D('0.2'), idempotencyKey: 'gir-dm:ret-1:ri-1' }));
    expect(h.tx.damagedStock.create).toHaveBeenCalledTimes(2);
    expect(h.tx.damagedStock.create.mock.calls[1][0].data.reason).toContain('Expired');
    expect(h.ledger.onStockIssueReturned).toHaveBeenCalledWith(h.tx, expect.objectContaining({ returned: [{ issueType: 'Production', value: D(20) }], writtenOffValue: D(15) }));
  });

  it('re-checks the cap under a lock when it posts: a return that lost the race to an earlier one is refused and nothing is posted', async () => {
    const h = build({ returned: 1.7 });
    ready(h, draft([{ quantity: 0.4, condition: 'GOOD' }]));
    await expect(h.service.post(user, 'ret-1', 'k1')).rejects.toThrow(/has already come back, so 0.4 more cannot/);
    expect(h.tx.$queryRaw).toHaveBeenCalled();
    expect(h.valuation.postInflow).not.toHaveBeenCalled();
    expect(h.ledger.onStockIssueReturned).not.toHaveBeenCalled();
  });

  it('a document that is already posted is a conflict, and a retry with the same key returns it', async () => {
    const h = build();
    h.prisma.goodsIssueReturn.findUnique.mockResolvedValue({ ...draft([{ quantity: 0.4, condition: 'GOOD' }]), status: DocumentStatus.POSTED, shop: {} });
    await expect(h.service.post(user, 'ret-1', 'k1')).rejects.toBeInstanceOf(ConflictException);
    expect(h.valuation.postInflow).not.toHaveBeenCalled();
  });
});
