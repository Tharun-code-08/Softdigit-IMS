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

  it('saveTyped keeps a list for a purchase order as a supplier-side reading with no photo, matched to the company’s products, and returns its number', async () => {
    matcher.match.mockClear();
    store.save.mockClear();
    const number = await service.saveTyped({ user: ctx.user as never, companyId: 'c1', conversationId: 'conv1', action: 'purchase_order', lines: typedLines([{ name: 'Basmati rice 5kg', quantity: 10, unit: 'bags', rate: 380 }]), party: 'Anand Foods', date: null });
    expect(number).toBe(42);
    expect(matcher.match).toHaveBeenCalledWith('c1', { reading: expect.objectContaining({ kind: 'PURCHASE_ORDER', party: expect.objectContaining({ name: 'Anand Foods', role: 'supplier' }) }), truncated: false }, { typed: true });
    expect(store.save).toHaveBeenCalledWith(expect.objectContaining({ companyId: 'c1', userId: 'u1', conversationId: 'conv1', turnId: null, source: 'WHATSAPP', images: [], model: 'typed', costMicros: 0 }));
  });

  it('saveTyped on the web is a web reading', async () => {
    prisma.conversation.findUnique.mockResolvedValueOnce({ userChannelLink: { channel: 'WEB' } } as never);
    store.save.mockClear();
    await service.saveTyped({ user: ctx.user as never, companyId: 'c1', conversationId: 'conv1', action: 'purchase_order', lines: typedLines([{ name: 'Rice' }]), party: null, date: null });
    expect(store.save).toHaveBeenCalledWith(expect.objectContaining({ source: 'WEB' }));
  });

  describe('saveChosen (the live form’s lines: the products are already chosen)', () => {
    const asMatched = (parsed: { reading: { lines: unknown[] } }) => ({
      ...parsed.reading,
      lines: parsed.reading.lines.map((l, i) => ({ ...(l as object), index: i + 1, match: { productId: null, label: null, code: null, uom: null, score: 0, method: 'none', suggestions: [] }, issues: [{ code: 'no_product_match' }, { code: 'no_quantity' }] })),
      truncated: false,
      supplier: { id: null, label: null, score: 0, suggestions: [] },
      customer: null,
    });
    const chosen = (productId: string, label: string) => ({ name: label, code: null, quantity: 5, unit: 'BAG', rate: 1250, productId, label, uom: 'BAG' });

    it('sets each line to the product that was chosen, and drops the "no product" issue only', async () => {
      matcher.match.mockImplementationOnce(async (_c: string, parsed: never) => asMatched(parsed) as never);
      store.save.mockClear();
      const number = await service.saveChosen({ user: ctx.user as never, companyId: 'c1', conversationId: 'conv1', action: 'purchase_order', lines: [chosen('p-1', 'RICE25 Rice'), chosen('p-2', 'DAL2 Dal')], party: 'Anand Foods', supplierId: 'sup-1', date: '2026-12-18' });
      expect(number).toBe(42);
      const saved = (store.save.mock.calls[0] as unknown as [unknown])[0] as unknown as { matched: { lines: Array<{ match: Record<string, unknown>; issues: Array<{ code: string }> }>; supplier: Record<string, unknown> } };
      expect(saved.matched.lines.map((l) => l.match)).toEqual([
        { productId: 'p-1', label: 'RICE25 Rice', code: null, uom: 'BAG', score: 1, method: 'manual', suggestions: [] },
        { productId: 'p-2', label: 'DAL2 Dal', code: null, uom: 'BAG', score: 1, method: 'manual', suggestions: [] },
      ]);
      expect(saved.matched.lines[0]!.issues).toEqual([{ code: 'no_quantity' }]);
      expect(saved.matched.supplier).toEqual({ id: 'sup-1', label: 'Anand Foods', score: 1, suggestions: [] });
      expect(store.save).toHaveBeenCalledWith(expect.objectContaining({ model: 'typed', images: [], source: 'WHATSAPP' }));
    });

    it('leaves the supplier to the matcher when the name was typed', async () => {
      matcher.match.mockImplementationOnce(async (_c: string, parsed: never) => asMatched(parsed) as never);
      store.save.mockClear();
      await service.saveChosen({ user: ctx.user as never, companyId: 'c1', conversationId: 'conv1', action: 'purchase_order', lines: [chosen('p-1', 'RICE25 Rice')], party: 'New Co', supplierId: null, date: null });
      expect(((store.save.mock.calls[0] as unknown as [unknown])[0] as unknown as { matched: { supplier: { id: string | null } } }).matched.supplier.id).toBeNull();
    });

    it('refuses rather than attach products to the wrong lines when the reading changed the number of lines', async () => {
      matcher.match.mockImplementationOnce(async (_c: string, parsed: never) => ({ ...asMatched(parsed), lines: [] }) as never);
      await expect(service.saveChosen({ user: ctx.user as never, companyId: 'c1', conversationId: 'conv1', action: 'purchase_order', lines: [chosen('p-1', 'RICE25 Rice')], party: 'A', supplierId: null, date: null })).rejects.toThrow('line by line');
    });
  });

  it('refuses an action from another area and an empty list', async () => {
    await expect(registered[0]!.handler(ctx, { action: 'opening_stock', lines: [{ name: 'x', quantity: 1 }] })).rejects.toThrow('action must be one of');
    await expect(registered[2]!.handler(ctx, { action: 'stocktake', lines: [{ quantity: 1 }] })).rejects.toThrow('at least one line');
    await expect(registered[2]!.handler({ ...ctx, conversationId: undefined }, { action: 'stocktake', lines: [{ name: 'x' }] })).rejects.toThrow('chat conversation');
  });
});
