import { NoteDocumentsService } from './note-documents.service';
import type { ReadingDraft } from './reading-draft';

/** A supplier return drafted from a live form arrives with its receipt and reason already chosen; the chat's own check keeps them while they still fit. */
const receiptRow = (id: string, quantity: number) => ({ id, grNumber: `GR-${id}`, grDate: new Date('2026-12-10'), items: [{ productId: 'p-1', quantity }] });

function setup(receipts: unknown[]) {
  const prisma = { goodsReceiptHeader: { findMany: jest.fn().mockResolvedValue(receipts) } };
  const none = {} as never;
  return new NoteDocumentsService(prisma as never, none, none, none, none, none);
}

const draft = (chosen: { document?: string; reason?: string }): ReadingDraft =>
  ({
    action: 'supplier_return',
    shop: { id: 's', number: 'HQ-001', name: 'HQ' },
    supplier: { id: 'sup-1', name: 'Anand Foods' },
    lines: [{ index: 1, name: 'Rice', productId: 'p-1', quantity: 4, removed: false, isNew: false, doubts: [] }],
    asks: [
      { field: 'document', label: 'Goods receipt', question: 'Which goods receipt did these come in on?', none: '', options: [], chosen: chosen.document ? { id: chosen.document, label: 'GR' } : null },
      { field: 'reason', label: 'Reason', question: 'Why are they going back?', none: '', options: [], chosen: chosen.reason ? { id: chosen.reason, label: 'x' } : null },
    ],
  }) as unknown as ReadingDraft;

const user = { companyId: 'c' } as never;
const ask = (d: ReadingDraft, field: string) => d.asks!.find((a) => a.field === field)!;

describe('a supplier return with its receipt and reason already chosen', () => {
  it('keeps both while the receipt still has the goods, and does not ask again', async () => {
    const d = draft({ document: 'gr-1', reason: 'DAMAGED' });
    await setup([receiptRow('gr-1', 10), receiptRow('gr-2', 10)]).annotate(user, d);
    expect(ask(d, 'document').chosen?.id).toBe('gr-1');
    expect(ask(d, 'document').options.map((o) => o.id)).toEqual(['gr-1', 'gr-2']);
    expect(ask(d, 'reason').chosen).toEqual({ id: 'DAMAGED', label: 'Damaged' });
  });

  it('asks again which receipt when the chosen one no longer covers the goods, and still keeps the reason', async () => {
    const d = draft({ document: 'gr-1', reason: 'EXPIRED' });
    // The receipt now holds fewer than the 4 being returned: only the other one fits.
    await setup([receiptRow('gr-1', 2), receiptRow('gr-2', 10)]).annotate(user, d);
    expect(ask(d, 'document').options.map((o) => o.id)).toEqual(['gr-2']);
    expect(ask(d, 'reason').chosen?.id).toBe('EXPIRED');
  });

  it('leaves the reason to the person when none was chosen: why goods go back is never guessed', async () => {
    const d = draft({ document: 'gr-1' });
    await setup([receiptRow('gr-1', 10)]).annotate(user, d);
    expect(ask(d, 'reason').chosen).toBeNull();
  });
});

describe('creating a supplier return from an approved draft', () => {
  function made(taken: Array<{ goodsReceiptItemId: string; quantity: number }>, quantity: number) {
    const prisma = {
      goodsReceiptHeader: { findUniqueOrThrow: jest.fn().mockResolvedValue({ items: [{ id: 'gi-1', productId: 'p-1', quantity: 10 }, { id: 'gi-3', productId: 'p-1', quantity: 3 }] }) },
      supplierReturnItem: { findMany: jest.fn().mockResolvedValue(taken) },
    };
    const returns = { createSupplierReturn: jest.fn().mockResolvedValue({ id: 'r1' }) };
    const none = {} as never;
    const service = new NoteDocumentsService(prisma as never, returns as never, none, none, none, none);
    const d = { ...draft({ document: 'gr-1', reason: 'DAMAGED' }), readingNumber: 5, remarks: 'Torn bags', lines: [{ index: 1, name: 'Rice', productId: 'p-1', quantity, removed: false, isNew: false, doubts: [] }] } as unknown as ReadingDraft;
    return { service, d, prisma, returns };
  }

  it('spreads a product over the receipt’s lines by what is left of each, not by what was received', async () => {
    // Line gi-1 received 10 and 4 are already on an earlier return: 6 left. Returning 8 takes 6 from it and 2 from the other line.
    const { service, d, returns, prisma } = made([{ goodsReceiptItemId: 'gi-1', quantity: 4 }], 8);
    await service.supplierReturn({ id: 'u1' } as never, d, 'key-1');
    expect(returns.createSupplierReturn).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      goodsReceiptId: 'gr-1',
      items: [{ goodsReceiptItemId: 'gi-1', returnQty: 6, reasonCode: 'DAMAGED' }, { goodsReceiptItemId: 'gi-3', returnQty: 2, reasonCode: 'DAMAGED' }],
      remarks: 'Torn bags',
      idempotencyKey: 'key-1',
    }));
    // The earlier returns are counted with the statuses the API counts.
    expect(prisma.supplierReturnItem.findMany.mock.calls[0]![0].where.header.status.in).toEqual(['DRAFT', 'SUBMITTED', 'ACKNOWLEDGED', 'DONE', 'POSTED']);
  });

  it('is unchanged when nothing was returned before, and refuses what the receipt no longer has', async () => {
    const fresh = made([], 8);
    await fresh.service.supplierReturn({ id: 'u1' } as never, fresh.d, 'key-1');
    expect(fresh.returns.createSupplierReturn.mock.calls[0]![1].items).toEqual([{ goodsReceiptItemId: 'gi-1', returnQty: 8, reasonCode: 'DAMAGED' }]);
    const used = made([{ goodsReceiptItemId: 'gi-1', quantity: 10 }, { goodsReceiptItemId: 'gi-3', quantity: 3 }], 1);
    await expect(used.service.supplierReturn({ id: 'u1' } as never, used.d, 'key-1')).rejects.toThrow('no longer has enough of Rice');
  });
});
