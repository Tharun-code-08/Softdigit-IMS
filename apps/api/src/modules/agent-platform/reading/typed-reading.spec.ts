import { TypedReadingService, typedLines, typedReading } from './typed-reading.service';

describe('typed lists become readings', () => {
  it('keeps the person’s items and figures, cleaned', () => {
    const lines = typedLines([
      { name: ' Parle-G 100g ', quantity: '10', unit: 'pcs', rate: '₹9' },
      { name: 'Good Day', quantity: 5, rate: 30 },
      { name: '', quantity: 3 },
      { name: 'Tea', quantity: -2, rate: 'abc' },
    ]);
    expect(lines).toEqual([
      { name: 'Parle-G 100g', quantity: 10, unit: 'pcs', rate: 9, code: null },
      { name: 'Good Day', quantity: 5, unit: null, rate: 30, code: null },
      { name: 'Tea', quantity: null, unit: null, rate: null, code: null },
    ]);
  });

  it('reads as the paper it stands for, with the party on the right side', () => {
    const quote = typedReading('quotation', typedLines([{ name: 'Rice 25kg', quantity: 2, rate: 1200 }]), 'Ravi Stores', '2026-12-12');
    expect(quote).toMatchObject({ kind: 'QUOTATION_REQUEST', legibility: 'clear', date: '2026-12-12', party: { name: 'Ravi Stores', role: 'customer' } });
    expect(quote.lines[0]).toMatchObject({ written: 'Rice 25kg', english: 'Rice 25kg', quantity: 2, rate: 1200, amount: 2400, unclear: [] });

    const bill = typedReading('supplier_bill', typedLines([{ name: 'Sugar', quantity: 50 }]), 'Kumar Traders', 'tomorrow');
    expect(bill).toMatchObject({ kind: 'SUPPLIER_BILL', date: null, party: { role: 'supplier' } });
    expect(typedReading('stocktake', typedLines([{ name: 'Sugar', quantity: 50 }]), null, null)).toMatchObject({ kind: 'STOCK_COUNT', party: null });
  });
});

describe('TypedReadingService', () => {
  const registered: Array<{ name: string; handler: (ctx: unknown, input: Record<string, unknown>) => Promise<unknown> }> = [];
  const registry = { register: (t: (typeof registered)[number]) => registered.push(t) };
  const drafts = { draftFromTool: jest.fn(async () => ({ task_number: 7, summary: 'draft' })) };
  const matcher = { match: jest.fn(async (_c: string, parsed: { reading: { lines: unknown[] } }) => ({ ...parsed.reading, truncated: false })) };
  const store = { save: jest.fn(async () => ({ id: 'r1', number: 42 })) };
  const prisma = { conversation: { findUnique: jest.fn(async () => ({ userChannelLink: { channel: 'WHATSAPP' } })) } };
  const service = new TypedReadingService(registry as never, drafts as never, matcher as never, store as never, prisma as never);
  service.onModuleInit();
  const ctx = { user: { id: 'u1', permissions: ['shop:write'] }, companyId: 'c1', conversationId: 'conv1' };

  it('offers one tool per assistant area, for the records chat could not make before', () => {
    expect(registered.map((t) => t.name)).toEqual(['draft_sales_document_from_message', 'draft_purchase_document_from_message', 'draft_stock_change_from_message']);
  });

  it('keeps the list as a reading with no photo and drafts it like a photo of the list', async () => {
    const sales = registered[0]!;
    const out = await sales.handler(ctx, { action: 'quotation', customer: 'Ravi', lines: [{ name: 'Parle-G', quantity: 10, rate: 9 }], remarks: 'by Monday' });
    expect(store.save).toHaveBeenCalledWith(expect.objectContaining({ companyId: 'c1', userId: 'u1', conversationId: 'conv1', source: 'WHATSAPP', images: [], model: 'typed', costMicros: 0 }));
    expect(drafts.draftFromTool).toHaveBeenCalledWith(ctx, expect.objectContaining({ reading: 42, customer: 'Ravi', remarks: 'by Monday' }), 'quotation');
    expect(out).toEqual({ task_number: 7, summary: 'draft' });
  });

  it('refuses an action from another area and an empty list', async () => {
    await expect(registered[0]!.handler(ctx, { action: 'opening_stock', lines: [{ name: 'x', quantity: 1 }] })).rejects.toThrow('action must be one of');
    await expect(registered[2]!.handler(ctx, { action: 'stocktake', lines: [{ quantity: 1 }] })).rejects.toThrow('at least one line');
    await expect(registered[2]!.handler({ ...ctx, conversationId: undefined }, { action: 'stocktake', lines: [{ name: 'x' }] })).rejects.toThrow('chat conversation');
  });
});
