import { WhatsAppIntakeDocType, WhatsAppIntakeSenderKind, WhatsAppIntakeStatus } from '@prisma/client';
import { IntakeApplyService } from './intake-apply.service';
import { IntakeService } from './intake.service';
import { fakePrisma } from './__fixtures__/fake-prisma';

const COMPANY = '00000000-0000-4000-8000-000000000001';
const SHOP = '00000000-0000-4000-8000-0000000000a1';
const LOCATION = '00000000-0000-4000-8000-0000000000b1';
const SUPPLIER = '00000000-0000-4000-8000-0000000000c1';
const PRODUCT = '00000000-0000-4000-8000-0000000000d1';
const USER = '00000000-0000-4000-8000-0000000000e1';

const bill = {
  supplier: { name: 'Sri Balaji Traders', gstin: null, phone: null, address: null },
  invoiceNumber: 'SBT-118',
  invoiceDate: '2026-12-01',
  lines: [{ name: 'Brake oil 250 ml', code: null, hsn: null, quantity: 10, unit: 'PCS', rate: 120, discount: null, taxRate: 18, taxAmount: 216, amount: 1416, batch: 'B1', expiry: '2028-06-30' }],
  subtotal: 1200,
  taxTotal: 216,
  roundOff: 0,
  grandTotal: 1416,
};
const matches = {
  kind: 'PURCHASE_BILL',
  shopId: SHOP,
  supplier: { id: SUPPLIER, score: 1, method: 'gstin', suggestions: [], createName: null },
  lines: [{ productId: PRODUCT, score: 1, method: 'code', suggestions: [], uom: 'EA', gstRate: 18 }],
  storageLocationId: LOCATION,
  totals: { subtotal: 1200, tax: 216, total: 1416 },
};

/**
 * The engine's apply step with the real IntakeApplyService, and the stock services faked so the test can count what
 * they did: "stock" goes up only when a goods receipt is posted, as in the real service.
 */
async function setup() {
  const prisma = fakePrisma();
  await prisma.supplier.create({ data: { id: SUPPLIER, companyId: COMPANY, supplierName: 'Sri Balaji Traders' } });
  await prisma.whatsAppIntakeSettings.create({ data: { companyId: COMPANY, enabled: true, allowCustomers: false, autoConfirmTypes: [] } });
  const doc = await prisma.whatsAppIntakeDocument.create({
    data: {
      companyId: COMPANY, waMessageId: 'wamid.bill1', channelKey: 'platform', phoneNumber: '919840011111', senderKind: WhatsAppIntakeSenderKind.STAFF,
      senderUserId: USER, senderCustomerId: null, docType: WhatsAppIntakeDocType.PURCHASE_BILL, status: WhatsAppIntakeStatus.AWAITING_CONFIRMATION,
      mediaKey: 'k', mediaMime: 'image/jpeg', mediaBytes: 1, extracted: bill, corrected: null, matches, validation: [], appliedRefs: null,
    },
  });

  const stock = { onHand: 0 };
  let receipts = 0;
  const goodsReceipts = {
    create: jest.fn(async (_user: unknown, dto: { items: Array<{ productId: string; quantity: number }> }): Promise<{ id: string; grNumber: string }> => {
      receipts += 1;
      const id = `gr-${receipts}`;
      for (const item of dto.items) await prisma.goodsReceiptItem.create({ data: { grHeaderId: id, productId: item.productId, quantity: item.quantity } });
      return { id, grNumber: `GR-000${receipts}` };
    }),
    post: jest.fn(async () => {
      stock.onHand += 10;
      return {};
    }),
  };
  const supplierBills = { createFromGoodsReceipt: jest.fn(async () => ({ id: 'bill-1', billNumber: 'SB-0001' })) };
  const suppliers = { create: jest.fn() };
  const applier = new IntakeApplyService(prisma as never, suppliers as never, goodsReceipts as never, supplierBills as never, {} as never, {} as never, {} as never);
  const user = { id: USER, companyId: COMPANY, shopId: SHOP, permissions: ['*'], role: 'ADMIN', tenantShopIds: [SHOP] };
  const senders = { requestUser: jest.fn(async () => user) };
  // The re-check just before applying finds the same thing: nothing to fix.
  const evaluator = { evaluate: jest.fn(async () => ({ matches, issues: [], confidence: 1, summary: 'Stock IN: 10 x Brake oil 250 ml.' })) };
  const channels = { send: jest.fn(async () => true), webUrl: (p: string) => `https://app.test${p}` };
  const audit = { logTenant: jest.fn(async () => undefined) };
  const queue = { add: jest.fn() };
  const engine = new IntakeService(prisma as never, {} as never, senders as never, channels as never, {} as never, evaluator as never, applier, audit as never, queue as never);
  const job = { kind: 'apply' as const, companyId: COMPANY, documentId: doc.id, actorUserId: USER, via: 'WHATSAPP' as const };
  const current = async () => (await prisma.whatsAppIntakeDocument.findUnique({ where: { id: doc.id } }))!;
  return { prisma, engine, job, stock, goodsReceipts, supplierBills, channels, audit, current };
}

describe('WhatsApp document engine: applying is safe to repeat', () => {
  it('applies a confirmed purchase bill once: stock in, goods receipt and bill', async () => {
    const t = await setup();
    await t.engine.handleApply(t.job);
    const doc = await t.current();
    expect(doc.status).toBe(WhatsAppIntakeStatus.APPLIED);
    expect(doc.appliedRefs).toMatchObject({ supplierId: SUPPLIER, goodsReceiptId: 'gr-1', goodsReceiptPosted: true, supplierBillId: 'bill-1' });
    expect(t.stock.onHand).toBe(10);
    expect(t.goodsReceipts.create).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ idempotencyKey: `wi:${doc.id}:gr`, receiptSource: 'OUTSIDE', grDate: '2026-12-01' }));
    expect(t.goodsReceipts.post).toHaveBeenCalledWith(expect.anything(), 'gr-1', `wi:${doc.id}:gr-post`);
    expect(t.supplierBills.createFromGoodsReceipt).toHaveBeenCalledWith(expect.anything(), 'gr-1', expect.objectContaining({ supplierInvoiceNumber: 'SBT-118', idempotencyKey: `wi:${doc.id}:bill` }));
    expect(t.audit.logTenant).toHaveBeenCalledTimes(1);
    expect(t.channels.send).toHaveBeenCalledWith(COMPANY, 'platform', '919840011111', { text: expect.stringContaining('Done.') });
  });

  it('the same message applied twice changes stock once', async () => {
    const t = await setup();
    await t.engine.handleApply(t.job);
    await t.engine.handleApply(t.job); // e.g. Confirm tapped twice, or the job delivered again
    expect(t.stock.onHand).toBe(10);
    expect(t.goodsReceipts.create).toHaveBeenCalledTimes(1);
    expect(t.goodsReceipts.post).toHaveBeenCalledTimes(1);
    expect(t.supplierBills.createFromGoodsReceipt).toHaveBeenCalledTimes(1);
    const events = t.prisma.whatsAppIntakeEvent.rows.filter((e) => e.toStatus === WhatsAppIntakeStatus.APPLIED);
    expect(events).toHaveLength(1);
  });

  it('two applies at the same moment: only one runs', async () => {
    const t = await setup();
    await Promise.all([t.engine.handleApply(t.job), t.engine.handleApply(t.job)]);
    expect(t.stock.onHand).toBe(10);
    expect(t.goodsReceipts.create).toHaveBeenCalledTimes(1);
  });

  it('a failure half way carries on from the last step on retry, without a second receipt', async () => {
    const t = await setup();
    t.goodsReceipts.post.mockRejectedValueOnce(new Error('connection reset'));
    await expect(t.engine.handleApply(t.job, false)).rejects.toThrow('connection reset');
    const half = await t.current();
    expect(half.status).toBe(WhatsAppIntakeStatus.APPLYING);
    expect(half.appliedRefs).toMatchObject({ goodsReceiptId: 'gr-1' });
    expect(half.appliedRefs).not.toHaveProperty('goodsReceiptPosted');

    await t.engine.handleApply({ ...t.job, via: 'WHATSAPP' }, true, true); // the queue's retry of the same job
    expect((await t.current()).status).toBe(WhatsAppIntakeStatus.APPLIED);
    expect(t.goodsReceipts.create).toHaveBeenCalledTimes(1);
    expect(t.goodsReceipts.post).toHaveBeenCalledTimes(2);
    expect(t.stock.onHand).toBe(10);
  });

  it('a business refusal (e.g. the bill is already entered) fails the document and tells the sender, without retrying', async () => {
    const t = await setup();
    const { ConflictException } = await import('@nestjs/common');
    t.supplierBills.createFromGoodsReceipt.mockRejectedValueOnce(new ConflictException("The supplier's invoice number is already recorded."));
    await t.engine.handleApply(t.job, false);
    const doc = await t.current();
    expect(doc.status).toBe(WhatsAppIntakeStatus.FAILED);
    expect(doc.error).toMatch(/already recorded/);
    expect(t.channels.send).toHaveBeenCalledWith(COMPANY, 'platform', '919840011111', { text: expect.stringContaining('Could not apply it') });
  });

  it('refuses someone without the permission to receive goods', async () => {
    const t = await setup();
    const user = { id: USER, companyId: COMPANY, permissions: ['shop:read'] };
    expect(IntakeApplyService.missingPermission(user as never, { docType: WhatsAppIntakeDocType.PURCHASE_BILL, matches: matches as never })).toBe('goods_receipt:create');
    expect(IntakeApplyService.missingPermission({ ...user, permissions: ['goods_receipt:create', 'shop:write'] } as never, { docType: WhatsAppIntakeDocType.PURCHASE_BILL, matches: matches as never })).toBeNull();
    expect(t.stock.onHand).toBe(0);
  });

  it('a new apply leaves a document another apply is working on, but takes over one that went stale', async () => {
    const t = await setup();
    await t.prisma.whatsAppIntakeDocument.update({ where: { id: t.job.documentId }, data: { status: WhatsAppIntakeStatus.APPLYING } });
    await t.engine.handleApply(t.job);
    expect(t.goodsReceipts.create).not.toHaveBeenCalled();
    t.prisma.whatsAppIntakeDocument.rows[0].updatedAt = new Date(Date.now() - 11 * 60_000);
    await t.engine.handleApply(t.job);
    expect((await t.current()).status).toBe(WhatsAppIntakeStatus.APPLIED);
    expect(t.stock.onHand).toBe(10);
  });

  it('does nothing to a rejected document', async () => {
    const t = await setup();
    await t.prisma.whatsAppIntakeDocument.update({ where: { id: t.job.documentId }, data: { status: WhatsAppIntakeStatus.REJECTED } });
    await t.engine.handleApply(t.job);
    expect(t.goodsReceipts.create).not.toHaveBeenCalled();
    expect(t.stock.onHand).toBe(0);
  });
});
