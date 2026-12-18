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
