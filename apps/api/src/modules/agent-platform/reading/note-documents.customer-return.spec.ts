import { PreCommitTaskStepError } from '../tasks/task-executor.service';
import { NoteDocumentsService, NO_BILL } from './note-documents.service';
import { applyDraftEdits, type ReadingDraft } from './reading-draft';

/** A customer return drafted by the assistant names the bill the goods were sold on, or is not made. */
const bill = (id: string, lines: Array<{ billLineNo: number; remaining: number; netUnitPrice: number }>, refusal: string | null = null) => ({
  invoiceId: id,
  invoiceNumber: `INV-${id}`,
  invoiceDate: new Date('2026-12-10'),
  refusal,
  lines: lines.map((line) => ({ ...line, productId: 'p-1' })),
});

const draft = (quantity: number, line: Partial<ReadingDraft['lines'][number]> = {}): ReadingDraft =>
  ({
    action: 'customer_return',
    readingNumber: 7,
    poDate: '2027-01-01',
    shop: { id: 's', number: 'HQ-001', name: 'HQ' },
    supplier: { id: null, name: null },
    customer: { id: 'cu-1', name: 'Asha Stores', phone: null, gstin: null },
    lines: [{ index: 1, name: 'Rice', productId: 'p-1', quantity, unit: 'KG', rate: 70, rateFromCatalog: true, removed: false, isNew: false, doubts: [], ...line }],
  }) as unknown as ReadingDraft;

/** The bill as the search for it reads it: its own lines, enough to tell whether it ever held the goods. */
const found = (b: ReturnType<typeof bill>) => ({ id: b.invoiceId, items: b.lines.map((line) => ({ productId: line.productId, quantity: line.remaining })), salesOrder: null });

function setup(bills: Array<ReturnType<typeof bill>>) {
  const prisma = {
    invoiceHeader: { findMany: jest.fn().mockResolvedValue(bills.map(found)) },
    customerReturn: { findFirst: jest.fn().mockResolvedValue(null) },
    // The draft's customer is one of its shop's.
    customer: { findFirst: jest.fn().mockResolvedValue({ id: 'cu-1' }) },
  };
  const returns = {
    returnableBill: jest.fn(async (_user: unknown, id: string) => bills.find((b) => b.invoiceId === id)),
    previewCustomerReturn: jest.fn().mockResolvedValue({ refusal: null, taxableValue: 180, totalValue: 189 }),
    createCustomerReturn: jest.fn().mockResolvedValue({ id: 'r1', returnNumber: 'CRT-1' }),
  };
  const none = {} as never;
  return { service: new NoteDocumentsService(prisma as never, returns as never, none, none, none, none), returns, prisma };
}

const staff = { companyId: 'c', permissions: ['shop:write'] } as never;
const owner = { companyId: 'c', permissions: ['shop:write', 'returns:no_bill'] } as never;
const ask = (d: ReadingDraft) => d.asks!.find((a) => a.field === 'document')!;

describe('a customer return draft and the bill it is against', () => {
  it('fills in the only bill with the goods left, takes its price and shows the credit with GST', async () => {
    const { service, returns } = setup([bill('1', [{ billLineNo: 1, remaining: 1, netUnitPrice: 60 }]), bill('2', [{ billLineNo: 1, remaining: 5, netUnitPrice: 60 }]), bill('3', [{ billLineNo: 1, remaining: 9, netUnitPrice: 60 }], 'no return here')]);
    const d = draft(3);
    await service.annotate(staff, d);
    expect(ask(d).options.map((o) => o.id)).toEqual(['2']);
    expect(ask(d).chosen?.id).toBe('2');
    expect(d.lines[0]).toMatchObject({ rate: 60, rateFromCatalog: false, rateFromBill: true });
    expect(d.credit).toEqual({ total: 189, tax: 9, noBill: false });
    expect(returns.previewCustomerReturn).toHaveBeenCalledWith(staff, expect.objectContaining({ invoiceId: '2', items: [{ productId: 'p-1', uom: 'KG', billLineNo: 1, quantity: 3 }] }));
  });

  it('offers a return without a bill only to somebody who may, and never fills it in', async () => {
    const without = setup([]);
    const mine = draft(3);
    await without.service.annotate(staff, mine);
    expect(ask(mine).options).toEqual([]);

    const theirs = draft(3);
    await without.service.annotate(owner, theirs);
    expect(ask(theirs).options.map((o) => o.id)).toEqual([NO_BILL]);
    expect(ask(theirs).chosen).toBeNull();
    expect(without.returns.previewCustomerReturn).not.toHaveBeenCalled();
  });

  it('shares a quantity over the bill’s lines of the product, and leaves the bill’s own prices to the server', async () => {
    const two = bill('1', [{ billLineNo: 1, remaining: 2, netUnitPrice: 100 }, { billLineNo: 2, remaining: 3, netUnitPrice: 90 }]);
    const { service, returns } = setup([two]);
    const d = draft(4);
    await service.annotate(staff, d);
    await service.customerReturn(staff, d, 'mark');
    expect(returns.createCustomerReturn).toHaveBeenCalledWith(staff, expect.objectContaining({
      invoiceId: '1',
      remarks: 'mark',
      items: [{ productId: 'p-1', uom: 'KG', billLineNo: 1, quantity: 2 }, { productId: 'p-1', uom: 'KG', billLineNo: 2, quantity: 2 }],
    }));
  });

  it('keeps a price the paper gave, and says why the server would refuse it', async () => {
    const { service, returns } = setup([bill('1', [{ billLineNo: 1, remaining: 5, netUnitPrice: 60 }])]);
    returns.previewCustomerReturn.mockResolvedValue({ refusal: 'Return price cannot exceed the net price' });
    const d = draft(2, { rate: 75, rateFromCatalog: false });
    await service.annotate(staff, d);
    expect(d.lines[0]!.rate).toBe(75);
    expect(d.problem).toBe('Return price cannot exceed the net price');
    expect(d.credit).toBeUndefined();
  });

  it('looks past the latest bills until one still has the goods', async () => {
    const newer = Array.from({ length: 50 }, (_, i) => bill(`n${i}`, [{ billLineNo: 1, remaining: 1, netUnitPrice: 60 }]));
    const right = bill('old', [{ billLineNo: 1, remaining: 5, netUnitPrice: 60 }]);
    const { service, prisma, returns } = setup([right]);
    prisma.invoiceHeader.findMany.mockImplementation(async ({ skip }: { skip: number }) => (skip === 0 ? newer : [right]).map(found));
    const d = draft(3);
    await service.annotate(staff, d);
    expect(ask(d).chosen?.id).toBe('old');
    // A bill that never held this many is not read in full.
    expect(returns.returnableBill).toHaveBeenCalledTimes(1);
  });

  it('drops the bill’s price when the line’s product changes', () => {
    const next = applyDraftEdits(draft(3, { rate: 60, rateFromCatalog: false, rateFromBill: true }), [{ op: 'use_product', line: 1, productId: 'p-2', label: 'Wheat' }], '2027-01-01');
    expect(next.lines[0]!.rate).toBeNull();
    expect(next.lines[0]!.rateFromBill).toBeUndefined();
  });

  it('does not make a return that names no bill and never asked', async () => {
    const { service, returns } = setup([]);
    // Nothing was made, and the task has to record it so.
    await expect(service.customerReturn(staff, draft(1), 'mark')).rejects.toThrow(PreCommitTaskStepError);
    await expect(service.customerReturn(staff, draft(1), 'mark')).rejects.toThrow('does not name an invoice');
    expect(returns.createCustomerReturn).not.toHaveBeenCalled();
  });
});
