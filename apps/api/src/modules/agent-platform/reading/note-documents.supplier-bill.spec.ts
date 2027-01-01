import { NEW_RECEIPT, NoteDocumentsService } from './note-documents.service';
import { draftBlockers, type ReadingDraft } from './reading-draft';

/** A supplier's bill for goods that may be in already: receiving them is filled in by itself only when nothing of this supplier waits for a bill. */
type Receipt = { id: string; shopId: string; quantity: number; supplierName?: string };
const SHOP_NAMES: Record<string, string> = { main: 'Main', town: 'Town', far: 'Far away' };

function setup(receipts: Receipt[]) {
  const of = (shopId: string | { in: string[] }, supplier: string) =>
    receipts.filter((r) => (typeof shopId === 'string' ? r.shopId === shopId : shopId.in.includes(r.shopId)) && (r.supplierName ?? 'Anand Foods') === supplier);
  type Query = { where: { shopId: string | { in: string[] }; supplierName: { equals: string } } };
  const prisma = {
    goodsReceiptHeader: {
      findMany: jest.fn(async ({ where }: Query) =>
        of(where.shopId, where.supplierName.equals).map((r) => ({
          id: r.id,
          grNumber: `GR-${r.id}`,
          grDate: new Date('2026-12-30'),
          shop: { shopName: SHOP_NAMES[r.shopId]! },
          items: [{ productId: 'p-1', quantity: r.quantity }],
        })),
      ),
      count: jest.fn(async ({ where }: Query) => of(where.shopId, where.supplierName.equals).length),
      findUniqueOrThrow: jest.fn().mockResolvedValue({ items: [] }),
    },
    supplier: { findFirst: jest.fn().mockResolvedValue({ id: 'sup-2', supplierName: 'Bharat Mills' }) },
    product: { findMany: jest.fn().mockResolvedValue([{ id: 'p-1', purchasePrice: 60, isSerialised: false, expiryTracking: 'OPTIONAL', isActive: true }]) },
    storageLocation: { findMany: jest.fn().mockResolvedValue([{ id: 'l-1', code: 'A', name: 'Rack A' }]) },
  };
  const bills = { previewFromGoodsReceipt: jest.fn().mockResolvedValue({ overBilling: null }) };
  const modules = { assertEnabled: jest.fn().mockResolvedValue(undefined) };
  const none = {} as never;
  return new NoteDocumentsService(prisma as never, none, none, bills as never, none, modules as never);
}

const draft = (): ReadingDraft =>
  ({
    action: 'supplier_bill',
    readingNumber: 7,
    poDate: '2027-01-01',
    shop: { id: 'town', number: 'S-2', name: 'Town' },
    supplier: { id: 'sup-1', name: 'Anand Foods' },
    lines: [{ index: 1, name: 'Rice', productId: 'p-1', quantity: 4, unit: 'KG', rate: 60, removed: false, isNew: false, doubts: [] }],
  }) as unknown as ReadingDraft;

const person = (more: Record<string, unknown>) => ({ companyId: 'c', permissions: ['goods_receipt:create'], shopId: 'town', ...more }) as never;
const owner = person({ role: 'OWNER', tenantShopIds: ['main', 'town', 'far'] });
const clerk = person({ role: 'WAREHOUSE_STAFF', tenantShopIds: ['main', 'town', 'far'], accessibleShopIds: ['main', 'town'] });
const receiptAsk = (d: ReadingDraft) => d.asks!.find((a) => a.field === 'document')!;

describe('a supplier bill and the goods it is for', () => {
  it('receives them by itself when nothing of this supplier waits for a bill', async () => {
    const d = draft();
    await setup([]).annotate(owner, d);
    expect(receiptAsk(d)).toMatchObject({ question: 'Which goods receipt is this bill for?', chosen: { id: NEW_RECEIPT } });
  });

  it('asks when they were received in another shop, and says where', async () => {
    const d = draft();
    await setup([{ id: '9', shopId: 'main', quantity: 1 }, { id: '12', shopId: 'main', quantity: 4 }]).annotate(owner, d);
    expect(receiptAsk(d).chosen).toBeNull();
    expect(draftBlockers(d).map((b) => b.text).join()).toContain('GR-12 (2026-12-30) in Main and others from this supplier wait for a bill. If the goods are the same, record the bill there and do not receive them again.');
  });

  it('still lets the person receive them here, and keeps that answer', async () => {
    const d = draft();
    const service = setup([{ id: '12', shopId: 'main', quantity: 4 }]);
    await service.annotate(owner, d);
    receiptAsk(d).chosen = receiptAsk(d).options.find((o) => o.id === NEW_RECEIPT)!;
    await service.annotate(owner, d);
    expect(receiptAsk(d).chosen?.id).toBe(NEW_RECEIPT);
  });

  it('asks anew when a receipt of another shop is there since, also where receiving was filled in by itself', async () => {
    const receipts: Receipt[] = [];
    const service = setup(receipts);
    const d = draft();
    await service.annotate(owner, d);
    await service.annotate(owner, d);
    expect(receiptAsk(d).chosen?.id).toBe(NEW_RECEIPT);
    receipts.push({ id: '12', shopId: 'main', quantity: 4 });
    await service.annotate(owner, d);
    expect(receiptAsk(d).chosen).toBeNull();
    expect(receiptAsk(d).question).toContain('GR-12 (2026-12-30) in Main');
  });

  it('bills the receipt of its own shop as before, whatever waits elsewhere', async () => {
    const d = draft();
    await setup([{ id: '3', shopId: 'town', quantity: 4 }, { id: '12', shopId: 'main', quantity: 4 }]).annotate(owner, d);
    expect(receiptAsk(d).chosen?.id).toBe('3');
  });

  it('tells nobody about a shop that is not theirs', async () => {
    const d = draft();
    await setup([{ id: '12', shopId: 'far', quantity: 4 }]).annotate(clerk, d);
    expect(receiptAsk(d)).toMatchObject({ question: 'Which goods receipt is this bill for?', chosen: { id: NEW_RECEIPT } });
    const theirs = draft();
    await setup([{ id: '12', shopId: 'main', quantity: 4 }]).annotate(clerk, theirs);
    expect(receiptAsk(theirs).question).toContain('in Main from this supplier waits for a bill');
  });

  it('asks anew once another supplier is named, as the answer was for the one before', async () => {
    const d = draft();
    const service = setup([{ id: '12', shopId: 'main', quantity: 4, supplierName: 'Bharat Mills' }]);
    await service.annotate(owner, d);
    expect(receiptAsk(d).chosen?.id).toBe(NEW_RECEIPT);
    d.supplier = { id: null, name: 'Bharat Mills' };
    await service.annotate(owner, d);
    expect(receiptAsk(d).chosen).toBeNull();
    expect(receiptAsk(d).question).toContain('GR-12 (2026-12-30) in Main');
  });
});
