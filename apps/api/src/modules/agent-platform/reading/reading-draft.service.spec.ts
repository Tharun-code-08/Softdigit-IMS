import { parsePoRemarks } from '@/common/pdf/po-remarks';
import { ConflictException, ForbiddenException } from '@nestjs/common';
import type { RequestUser } from '@/common/types/request-user';
import { ToolRegistry } from '../ai/tools/tool-registry';
import type { TaskStepRunner } from '../tasks/task-executor.service';
import { buildReadingDraft, draftSummary, type ReadingDraft } from './reading-draft';
import { ReadingDraftService, isReadingDraft } from './reading-draft.service';
import type { MatchedLine, MatchedReading } from './reading.types';

const user = { id: 'u1', companyId: 'c1', shopId: 'shop-1', permissions: ['purchase_order:create', 'product:write'], tenantShopIds: ['shop-1'] } as unknown as RequestUser;
const shop = { id: 'shop-1', number: 'S1', name: 'Main shop' };

const line = (index: number, over: Partial<MatchedLine> = {}): MatchedLine => ({
  index,
  written: `item ${index}`,
  english: `Item ${index}`,
  code: null,
  quantity: 10,
  unit: 'bag',
  rate: 100,
  amount: null,
  mrp: null,
  crossedOut: false,
  note: null,
  unclear: [],
  match: { productId: null, label: null, code: null, uom: null, score: 0, method: 'none', suggestions: [] },
  issues: [],
  ...over,
});
const matched = (lines: MatchedLine[]): MatchedReading => ({
  kind: 'PURCHASE_ORDER',
  language: 'en',
  legibility: 'clear',
  party: { name: 'Ravi Traders', phone: null, gstin: null, role: 'supplier' },
  date: null,
  reference: null,
  total: null,
  lines,
  transcript: '',
  notes: null,
  truncated: false,
  supplier: { id: 'sup-1', label: 'Ravi Traders', score: 1, suggestions: [] },
  customer: null,
});

function build(lines: MatchedLine[] = [line(1, { english: 'Sugar', match: { productId: 'p-sugar', label: 'Sugar 50kg', code: null, uom: 'kg', score: 1, method: 'name', suggestions: [] } }), line(2, { english: 'Tea' })]) {
  const registry = new ToolRegistry();
  const runners = new Map<string, TaskStepRunner>();
  const executor = { registerRunner: jest.fn((r: TaskStepRunner) => runners.set(r.name, r)) };
  const tasks = {
    createDraft: jest.fn(async (input: { payload: Record<string, unknown>; summary: string; steps: string[] }) => ({ id: 't1', taskNumber: 12, status: 'WAITING_APPROVAL', ...input })),
    findPending: jest.fn(),
    updateDraft: jest.fn().mockResolvedValue(true),
  };
  const store = { findByNumber: jest.fn().mockResolvedValue({ id: 'r1', number: 7, userId: 'u1', matched: matched(lines) }) };
  const prisma = {
    product: { findMany: jest.fn().mockResolvedValue([{ id: 'p-sugar', purchasePrice: 42, uom: 'kg' }]) },
    shop: { findFirst: jest.fn().mockResolvedValue({ id: 'shop-1', shopNumber: 'S1', shopName: 'Main shop', address: '12 MG Road', contactPerson: 'Meena', mobile: '9876500000', email: 'shop@example.test' }) },
    // What an order's document is worked out from: the HSN rates, the company's pricing mode and who is asking.
    hsnCode: { findMany: jest.fn().mockResolvedValue([]) },
    companySetting: { findUnique: jest.fn().mockResolvedValue(null) },
    user: { findUnique: jest.fn().mockResolvedValue({ name: 'Asha' }) },
  };
  const products = {
    stockOnHand: jest.fn(async (_shop: string, ids: string[]) => new Map(ids.map((id) => [id, 8]))),
    bulkUpsert: jest.fn(async (_u: unknown, dto: { rows: Array<{ description: string }> }) => ({ results: dto.rows.map((r, i) => ({ productId: `new-${i + 1}`, productCode: `GEN-${i + 1}`, status: 'created', description: r.description })) })),
  };
  const purchaseOrders = { create: jest.fn().mockResolvedValue({ id: 'po1', poNumber: 'PO-1', totalValue: 1400 }) };
  const customers = { create: jest.fn().mockResolvedValue({ id: 'cust-new' }) };
  const salesOrders = { create: jest.fn().mockResolvedValue({ id: 'so1', soNumber: 'SO-1' }) };
  const quotations = { create: jest.fn().mockResolvedValue({ id: 'q1', quoteNumber: 'SQT-1' }) };
  (prisma as Record<string, unknown>).customer = { findFirst: jest.fn().mockResolvedValue(null) };
  const stocktakes = {
    create: jest.fn().mockResolvedValue({ id: 'st1', sessionNumber: 'STC-1' }),
    get: jest.fn().mockResolvedValue({ status: 'DRAFT', items: [{ id: 'i1', productId: 'p-sugar' }] }),
    updateItem: jest.fn(),
    submit: jest.fn(),
    clashes: jest.fn().mockResolvedValue([]),
  };
  const documents = { annotate: jest.fn() };
  const suppliers = { create: jest.fn().mockResolvedValue({ id: 'sup-new' }) };
  (prisma as Record<string, unknown>).supplier = { findFirst: jest.fn().mockResolvedValue(null) };
  const goodsIssueReturns = {
    outstanding: jest.fn().mockResolvedValue(new Map()),
    create: jest.fn().mockResolvedValue({ id: 'gir1', returnNumber: 'GIR-1', status: 'DRAFT' }),
    post: jest.fn().mockResolvedValue({ id: 'gir1', returnNumber: 'GIR-1', status: 'POSTED' }),
  };
  const goodsIssues = {
    create: jest.fn().mockResolvedValue({ id: 'gi1', giNumber: 'GI-1', status: 'DRAFT' }),
    post: jest.fn().mockResolvedValue({ id: 'gi1', giNumber: 'GI-1', status: 'POSTED' }),
  };
  const modules = { assertEnabled: jest.fn().mockResolvedValue(undefined) };
  const subscriptions = { assertTrialDocumentCap: jest.fn().mockResolvedValue(undefined) };
  const service = new ReadingDraftService(registry, executor as never, tasks as never, store as never, prisma as never, products as never, purchaseOrders as never, subscriptions as never, customers as never, salesOrders as never, quotations as never, stocktakes as never, documents as never, modules as never, suppliers as never, undefined, goodsIssues as never, goodsIssueReturns as never);
  service.onModuleInit();
  return { goodsIssueReturns, goodsIssues, service, registry, runners, tasks, store, prisma, products, purchaseOrders, subscriptions, customers, salesOrders, quotations, stocktakes, modules, suppliers };
}

const ctx = { user, companyId: 'c1', conversationId: 'conv-1' };

describe('ReadingDraftService: making a draft from a reading', () => {
  it('registers its tools and step runners', () => {
    const h = build();
    const tools = ['draft_po_from_reading', 'draft_goods_receipt_from_reading', 'draft_products_from_reading', 'draft_sales_order_from_reading', 'draft_quotation_from_reading', 'draft_stocktake_from_reading', 'draft_opening_stock_from_reading', 'draft_price_change_from_reading', 'draft_customer_return_from_reading', 'draft_delivery_note_from_reading', 'draft_supplier_return_from_reading', 'draft_supplier_bill_from_reading', 'edit_draft'];
    expect(tools.map((n) => h.registry.get(n)?.confirmationRequired)).toEqual(tools.map(() => true));
    expect([...h.runners.keys()]).toEqual(['reading.create_products', 'reading.create_supplier', 'reading.create_po', 'reading.create_gr', 'reading.create_stocktake', 'reading.submit_stocktake', 'reading.create_goods_issue', 'reading.create_gi_return', 'reading.receive_goods', 'reading.post_receipt', 'reading.create_customer_return', 'reading.create_delivery_note', 'reading.create_supplier_return', 'reading.create_supplier_bill', 'reading.set_stock', 'reading.set_prices', 'reading.create_customer', 'reading.create_so', 'reading.create_quotation']);
  });

  it('binds each final reading task to its business module, but not draft editing', () => {
    const h = build();
    const expected = {
      'reading.po': 'purchase-orders',
      'reading.so': 'sales',
      'reading.quotation': 'sales-quotations',
      'reading.goods_issue': 'goods-issues',
      'reading.gi_return': 'goods-issues',
      'reading.add_products': 'products',
      'reading.opening_stock': 'products',
      'reading.price_change': 'products',
      'reading.stocktake': 'warehouse',
      'reading.customer_return': 'returns',
      'reading.supplier_return': 'returns',
      'reading.delivery_note': 'dispatch',
      'reading.supplier_bill': 'supplier-bills',
    };
    expect(Object.fromEntries(Object.keys(expected).map((id) => [id, h.registry.get(id)?.requiredModule]))).toEqual(expected);
    expect(h.registry.get('reading.edit_draft')?.requiredModule).toBeUndefined();
  });

  it('adds a new customer first, then makes the sales order for them', async () => {
    const h = build();
    const draft = { reading: true, version: 1, action: 'sales_order', shop: { id: 'shop-1' }, poDate: '2026-12-12', remarks: null, customer: { id: null, name: 'Selvi', phone: '9876543210', gstin: null }, supplier: { id: null, name: null }, lines: [{ index: 1, name: 'Sugar', productId: 'p-sugar', quantity: 2, rate: 55, removed: false, isNew: false, doubts: [] }] };
    const task = { id: 't1' } as never;
    const made = await h.runners.get('reading.create_customer')!.run(user, draft, task, { order: 1 } as never, {});
    expect(h.customers.create).toHaveBeenCalledWith(user, { shopId: 'shop-1', customerName: 'Selvi', phone: '9876543210' });
    await h.runners.get('reading.create_so')!.run(user, draft, task, { order: 2 } as never, { 'reading.create_customer': made });
    expect(h.salesOrders.create.mock.calls[0]![1]).toMatchObject({ customerId: 'cust-new', items: [{ productId: 'p-sugar', quantity: 2, unitPrice: 55 }], idempotencyKey: 'agent-task:t1:2' });
  });

  it('counts only the products on the sheet, then fills them in and sends the count, without posting it', async () => {
    const h = build();
    const draft = { reading: true, version: 2, action: 'stocktake', readingNumber: 7, shop: { id: 'shop-1' }, remarks: null, asks: [{ field: 'approver', chosen: { id: 'u2', label: 'Selvi' } }], lines: [{ index: 1, name: 'Sugar', productId: 'p-sugar', quantity: 0, removed: false, isNew: false, doubts: [] }] };
    const task = { id: 't1' } as never;
    const made = await h.runners.get('reading.create_stocktake')!.run(user, draft, task, { order: 1 } as never, {});
    expect(h.stocktakes.create.mock.calls[0]![1]).toMatchObject({ countType: 'PRODUCT', productIds: ['p-sugar'], approvalAssigneeId: 'u2' });
    await h.runners.get('reading.submit_stocktake')!.run(user, draft, task, { order: 2 } as never, { 'reading.create_stocktake': made });
    expect(h.stocktakes.updateItem).toHaveBeenCalledWith(user, 'st1', 'i1', { countedQty: 0 });
    expect(h.stocktakes.submit).toHaveBeenCalledWith(user, 'st1');
  });

  it('does not send a count twice when the step runs again', async () => {
    const h = build();
    h.stocktakes.get.mockResolvedValue({ status: 'PENDING_APPROVAL', items: [] });
    await h.runners.get('reading.submit_stocktake')!.run(user, { asks: [{ field: 'approver', chosen: { id: 'u2', label: 'Selvi' } }], lines: [] }, { id: 't1' } as never, { order: 2 } as never, { 'reading.create_stocktake': { id: 'st1', sessionNumber: 'STC-1' } });
    expect(h.stocktakes.submit).not.toHaveBeenCalled();
  });

  it('refuses a draft for a module the company switched off', async () => {
    const h = build();
    h.modules.assertEnabled.mockRejectedValue(new Error('MODULE_DISABLED'));
    await expect(h.service.createFromReading(user, 'c1', 'conv-1', 7, 'purchase_order', {})).rejects.toThrow('MODULE_DISABLED');
    expect(h.tasks.createDraft).not.toHaveBeenCalled();
  });

  it('does not let someone without sales permission draft an order', async () => {
    const h = build();
    await expect(h.service.createFromReading({ ...user, permissions: ['purchase_order:create'] } as RequestUser, 'c1', 'conv-1', 7, 'sales_order', {})).rejects.toThrow('may not');
  });

  it('a sales order draft says what the warehouse has, and a stock figure that cannot be read is left unsaid, not guessed', async () => {
    const sale = (lines: MatchedLine[]) => ({ ...matched(lines), kind: 'SALES_ORDER' as const, party: { name: 'Selvi', phone: null, gstin: null, role: 'customer' as const }, supplier: null });
    const sugar = line(1, { english: 'Sugar', quantity: 10, match: { productId: 'p-sugar', label: 'Sugar 50kg', code: null, uom: 'kg', score: 1, method: 'name', suggestions: [] } });
    const h = build([sugar]);
    h.store.findByNumber.mockResolvedValue({ id: 'r1', number: 7, userId: 'u1', matched: sale([sugar]) });
    const seller = { ...user, permissions: [...user.permissions, 'shop:write'] } as RequestUser;
    const task = await h.service.createFromReading(seller, 'c1', 'conv-1', 7, 'sales_order', {});
    expect(h.products.stockOnHand).toHaveBeenCalledWith('shop-1', ['p-sugar']);
    expect(task.summary).toContain('⚠️ only 8 in stock');
    // The same list as a purchase order says nothing about stock, and reads none.
    h.products.stockOnHand.mockClear();
    h.store.findByNumber.mockResolvedValue({ id: 'r1', number: 7, userId: 'u1', matched: matched([sugar]) });
    const po = await h.service.createFromReading(user, 'c1', 'conv-1', 7, 'purchase_order', {});
    expect(h.products.stockOnHand).not.toHaveBeenCalled();
    expect(po.summary).not.toContain('in stock');
    // A failure reading stock does not stop the draft.
    h.store.findByNumber.mockResolvedValue({ id: 'r1', number: 7, userId: 'u1', matched: sale([sugar]) });
    h.products.stockOnHand.mockRejectedValue(new Error('database is down'));
    const unsaid = await h.service.createFromReading(seller, 'c1', 'conv-1', 7, 'sales_order', {});
    expect(unsaid.summary).toContain('Sales order draft');
    expect(unsaid.summary).not.toContain('in stock');
  });

  it('a customer the caller has already checked is on file in the draft, instead of "new"', async () => {
    const sugar = line(1, { english: 'Sugar', quantity: 1, match: { productId: 'p-sugar', label: 'Sugar 50kg', code: null, uom: 'kg', score: 1, method: 'name', suggestions: [] } });
    const h = build([sugar]);
    h.store.findByNumber.mockResolvedValue({ id: 'r1', number: 7, userId: 'u1', matched: { ...matched([sugar]), kind: 'SALES_ORDER', supplier: null } });
    const seller = { ...user, permissions: [...user.permissions, 'shop:write'] } as RequestUser;
    const known = await h.service.createFromReading(seller, 'c1', 'conv-1', 7, 'sales_order', { customer: 'Kumar Stores', customerId: 'cust-9' });
    expect((known.payload as unknown as ReadingDraft).customer).toMatchObject({ id: 'cust-9', name: 'Kumar Stores' });
    expect(known.summary).toContain('Kumar Stores (on file)');
    const typed = await h.service.createFromReading(seller, 'c1', 'conv-1', 7, 'sales_order', { customer: 'New Buyer' });
    expect(typed.summary).toContain('New Buyer (new: added when you approve)');
  });

  it('builds the PO draft in code from the stored reading: the model gives only the number', async () => {
    const h = build();
    const out = (await h.registry.get('draft_po_from_reading')!.handler(ctx, { reading: 7 })) as { task_number: number; summary: string; note: string };
    const input = h.tasks.createDraft.mock.calls[0]![0];
    expect(input).toMatchObject({ companyId: 'c1', conversationId: 'conv-1', requestedById: 'u1', type: 'reading.po', steps: ['reading.create_supplier', 'reading.create_products', 'reading.create_po'] });
    expect(isReadingDraft(input.payload)).toBe(true);
    const draft = input.payload as unknown as ReadingDraft;
    expect(draft.lines.map((l) => [l.productId, l.quantity, l.rate])).toEqual([['p-sugar', 10, 100], [null, 10, 100]]);
    expect(out.summary).toBe(input.summary);
    // Tea is not in the shop: it cannot be approved yet, and the assistant is told to ask one question.
    expect(out.note).toMatch(/cannot be approved yet/);
  });

  it('is refused for a reading that is not this person\u2019s or does not exist', async () => {
    const h = build();
    h.store.findByNumber.mockResolvedValue({ id: 'r1', number: 7, userId: 'someone-else', matched: matched([line(1)]) });
    await expect(h.registry.get('draft_po_from_reading')!.handler(ctx, { reading: 7 })).rejects.toThrow('There is no photo reading #7');
    h.store.findByNumber.mockResolvedValue(null);
    await expect(h.registry.get('draft_po_from_reading')!.handler(ctx, { reading: 7 })).rejects.toThrow('There is no photo reading #7');
    await expect(h.registry.get('draft_po_from_reading')!.handler(ctx, { reading: 'x' })).rejects.toThrow('number of a photo reading');
  });

  it('adds the unknown products with the order only when told to and allowed', async () => {
    const h = build();
    await h.registry.get('draft_po_from_reading')!.handler(ctx, { reading: 7, add_new_products: true });
    const draft = h.tasks.createDraft.mock.calls[0]![0].payload as unknown as ReadingDraft;
    expect(draft.lines[1]!.isNew).toBe(true);
    expect(draft.requires).toEqual(['product:write']);
    const h2 = build();
    await h2.registry.get('draft_po_from_reading')!.handler({ ...ctx, user: { ...user, permissions: ['purchase_order:create'] } as RequestUser }, { reading: 7, add_new_products: true });
    expect((h2.tasks.createDraft.mock.calls[0]![0].payload as unknown as ReadingDraft).lines[1]!.isNew).toBe(false);
  });
});

describe('ReadingDraftService: approval runs the steps', () => {
  const draft = (): ReadingDraft => {
    const h = build();
    void h;
    return buildReadingDraft({
      action: 'purchase_order',
      matched: matched([line(1, { english: 'Sugar', match: { productId: 'p-sugar', label: 'Sugar', code: null, uom: 'kg', score: 1, method: 'name', suggestions: [] } }), line(2, { english: 'Tea', quantity: 20, rate: 70 })]),
      readingNumber: 7,
      shop,
      today: '2026-12-10',
      catalog: new Map(),
      canCreateProducts: true,
      addNewProducts: true,
    });
  };

  it('adds the new products in one all-or-nothing call, then orders with the new ids', async () => {
    const h = build();
    const d = { ...draft(), lines: draft().lines.map((l) => (l.isNew ? { ...l, sellingPrice: 90 } : l)) };
    const task = { id: 'task-9' } as never;
    const made = await h.runners.get('reading.create_products')!.run(user, d as never, task, { order: 1 } as never, {});
    expect(h.products.bulkUpsert).toHaveBeenCalledTimes(1);
    const [, dto, options] = h.products.bulkUpsert.mock.calls[0]! as unknown as [unknown, { rows: Array<Record<string, unknown>> }, { atomic: boolean }];
    expect(options).toEqual({ atomic: true });
    expect(dto.rows).toEqual([expect.objectContaining({ description: 'Tea', category: 'General', uom: 'bag', purchasePrice: 70, sellingPrice: 90, openingStock: 0, shopNumber: 'S1' })]);
    expect(made).toEqual({ created: [{ index: 2, productId: 'new-1', productCode: 'GEN-1' }] });
    expect(h.runners.get('reading.create_products')!.describe(made)).toBe('✅ Added 1 new product: GEN-1.');

    // The products as the database holds them: sugar is taxable at 5%, the new tea has no GST set.
    h.prisma.product.findMany.mockResolvedValueOnce([
      { id: 'p-sugar', description: 'Sugar 1kg', category: 'Grocery', hsnCode: null, gstRate: 5, taxPreference: 'TAXABLE' },
      { id: 'new-1', description: 'Tea', category: 'General', hsnCode: null, gstRate: 0, taxPreference: 'TAXABLE' },
    ]);
    (h.prisma as unknown as { supplier: { findFirst: jest.Mock } }).supplier.findFirst.mockResolvedValueOnce({ paymentTerms: 'Net 45' });
    const po = await h.runners.get('reading.create_po')!.run(user, d as never, task, { order: 2 } as never, { 'reading.create_products': made });
    expect(po).toEqual({ id: 'po1', poNumber: 'PO-1', totalValue: 1400 });
    const sent = h.purchaseOrders.create.mock.calls[0]![1] as { remarks: string };
    expect(h.purchaseOrders.create).toHaveBeenCalledWith(user, {
      shopId: 'shop-1',
      poDate: '2026-12-10',
      supplier: 'Ravi Traders',
      supplierId: 'sup-1',
      remarks: expect.stringContaining('<!--PO_DOCUMENT:'),
      items: [
        { productId: 'p-sugar', orderQty: 10, rate: 100, lineDescription: 'Sugar 1kg', lineCategory: 'Grocery' },
        { productId: 'new-1', orderQty: 20, rate: 70, lineDescription: 'Tea', lineCategory: 'General' },
      ],
      idempotencyKey: 'agent-task:task-9:2',
    });
    // The same document the web writes: the supplier's terms, the plant as ship-to, each line's GST, MRP pricing (on by default).
    expect(parsePoRemarks(sent.remarks).document).toMatchObject({
      requisitioner: 'Asha',
      paymentTerms: 'Net 45',
      pricesIncludeTax: true,
      shipToCompany: 'Main shop',
      shipToAddress: '12 MG Road',
      lineItemTaxes: [{ lineIndex: 0, productId: 'p-sugar', taxPercent: 5 }, { lineIndex: 1, productId: 'new-1', taxPercent: 0 }],
    });
    expect(h.subscriptions.assertTrialDocumentCap).toHaveBeenCalledWith('c1', 'purchase_orders');
  });

  it('puts the payment terms the person chose on the order, over the supplier’s own', async () => {
    const h = build();
    const d = { ...draft(), paymentTerms: 'Net 60' };
    h.prisma.product.findMany.mockResolvedValueOnce([{ id: 'p-sugar', description: 'Sugar 1kg', category: 'Grocery', hsnCode: null, gstRate: 5, taxPreference: 'TAXABLE' }]);
    (h.prisma as unknown as { supplier: { findFirst: jest.Mock } }).supplier.findFirst.mockResolvedValueOnce({ paymentTerms: 'Net 45' });
    await h.runners.get('reading.create_po')!.run(user, d as never, { id: 'task-1' } as never, { order: 2 } as never, { 'reading.create_products': { created: [{ index: 2, productId: 'new-1', productCode: 'GEN-1' }] } });
    const sent = h.purchaseOrders.create.mock.calls[0]![1] as { remarks: string };
    expect(parsePoRemarks(sent.remarks).document.paymentTerms).toBe('Net 60');
  });

  it('says the payment terms on a purchase order draft, and not on any other kind', () => {
    const base = draft();
    expect(draftSummary({ ...base, paymentTerms: 'Net 60' } as never)).toContain('Payment terms: Net 60');
    expect(draftSummary(base as never)).not.toContain('Payment terms');
    expect(draftSummary({ ...base, action: 'sales_order', paymentTerms: 'Net 60' } as never)).not.toContain('Payment terms');
  });

  it('does nothing, and says nothing, for the product step when no product is new', async () => {
    const h = build();
    const d = { ...draft(), lines: draft().lines.map((l) => ({ ...l, isNew: false })) };
    const made = await h.runners.get('reading.create_products')!.run(user, d as never, { id: 't' } as never, { order: 1 } as never, {});
    expect(made).toEqual({ created: [] });
    expect(h.products.bulkUpsert).not.toHaveBeenCalled();
    expect(h.runners.get('reading.create_products')!.describe(made)).toBe('');
  });

  it('writes the company\u2019s own fields held on the draft into every record it makes', async () => {
    const h = build();
    const seller = { ...user, permissions: [...user.permissions, 'supplier:write'] } as RequestUser;
    const d = {
      ...draft(),
      supplier: { id: null, name: 'New Traders', create: true },
      recordFields: {
        suppliers: { values: {}, customFields: { region: 'South' }, hidden: [] },
        products: { values: { brand: 'Own' }, customFields: { shelf: 'A1' }, hidden: [] },
        'purchase-orders': { values: {}, customFields: { project: 'P-1' }, hidden: [] },
      },
    };
    const task = { id: 'task-9' } as never;
    const supplier = await h.runners.get('reading.create_supplier')!.run(seller, d as never, task, { order: 1 } as never, {});
    expect(h.suppliers.create).toHaveBeenCalledWith(seller, expect.objectContaining({ supplierName: 'New Traders', customFields: { region: 'South' } }));

    const made = await h.runners.get('reading.create_products')!.run(seller, d as never, task, { order: 2 } as never, { 'reading.create_supplier': supplier });
    expect(h.products.bulkUpsert).toHaveBeenCalledWith(seller, { rows: [expect.objectContaining({ description: 'Tea', brand: 'Own' })] }, { atomic: true, newCustomFields: { shelf: 'A1' } });

    await h.runners.get('reading.create_po')!.run(seller, d as never, task, { order: 3 } as never, { 'reading.create_supplier': supplier, 'reading.create_products': made });
    expect(h.purchaseOrders.create).toHaveBeenCalledWith(seller, expect.objectContaining({ supplierId: 'sup-new', customFields: { project: 'P-1' } }));
  });

  it('gives each new product the values held for its own line', async () => {
    const h = build();
    const held = { products: { values: { brand: 'Own' }, lines: { 2: { hsnCode: '0902' }, 9: { hsnCode: '1701' } }, hidden: [] } };
    await h.runners.get('reading.create_products')!.run(user, { ...draft(), recordFields: held } as never, { id: 't' } as never, { order: 1 } as never, {});
    expect(h.products.bulkUpsert).toHaveBeenCalledWith(user, { rows: [expect.objectContaining({ description: 'Tea', brand: 'Own', hsnCode: '0902' })] }, { atomic: true });
  });

  it('refuses a line with no product rather than guessing one', async () => {
    const h = build();
    const d = draft();
    await expect(h.runners.get('reading.create_po')!.run(user, d as never, { id: 't' } as never, { order: 2 } as never, {})).rejects.toThrow('Line 2 (Tea) has no product');
    expect(h.purchaseOrders.create).not.toHaveBeenCalled();
  });

  it('reports what blocks approval, once for both steps', () => {
    const h = build();
    const d = draft();
    expect(h.runners.get('reading.create_po')!.blockers!(d as never)).toEqual(h.runners.get('reading.create_products')!.blockers!(d as never));
    expect(h.runners.get('reading.create_po')!.blockers!(d as never).join(' ')).toMatch(/selling price/);
    expect(h.runners.get('reading.create_po')!.blockers!({ supplier: 'x' } as never)).toEqual([]);
  });
});

describe('ReadingDraftService: editing', () => {
  const waiting = () => {
    const d = buildReadingDraft({ action: 'purchase_order', matched: matched([line(1, { match: { productId: 'p-sugar', label: 'Sugar', code: null, uom: 'kg', score: 1, method: 'name', suggestions: [] } })]), readingNumber: 7, shop, today: '2026-12-10', catalog: new Map(), canCreateProducts: true });
    return { id: 't1', taskNumber: 12, status: 'WAITING_APPROVAL', payload: d as never } as never;
  };

  it('applies a change in place, with a new summary, once', async () => {
    const h = build();
    const task = waiting();
    const out = await h.service.edit(user, task, [{ op: 'set', line: 1, field: 'quantity', value: 4 }], 1);
    expect(out.draft.lines[0]!.quantity).toBe(4);
    expect(out.draft.version).toBe(2);
    expect(h.tasks.updateDraft).toHaveBeenCalledWith('t1', 1, expect.objectContaining({ version: 2 }), draftSummary(out.draft));
  });

  it('refuses a list that changed since the person looked, and one decided in the meantime', async () => {
    const h = build();
    await expect(h.service.edit(user, waiting(), [{ op: 'remove', line: 1 }], 5)).rejects.toBeInstanceOf(ConflictException);
    h.tasks.updateDraft.mockResolvedValue(false);
    await expect(h.service.edit(user, waiting(), [{ op: 'remove', line: 1 }], 1)).rejects.toBeInstanceOf(ConflictException);
  });

  it('does not let someone without product rights add new products', async () => {
    const h = build();
    const limited = { ...user, permissions: ['purchase_order:create'] } as RequestUser;
    await expect(h.service.edit(limited, waiting(), [{ op: 'add_new_products' }])).rejects.toBeInstanceOf(ForbiddenException);
    expect(h.tasks.updateDraft).not.toHaveBeenCalled();
  });

  it('edits the waiting draft of the chat for the assistant, and tells it when a change makes no sense', async () => {
    const h = build();
    h.tasks.findPending.mockResolvedValue(waiting());
    const out = (await h.registry.get('edit_draft')!.handler(ctx, { edits: [{ op: 'set', line: 1, field: 'quantity', value: 4 }] })) as { summary: string };
    expect(out.summary).toContain('4 bag');
    expect(await h.registry.get('edit_draft')!.handler(ctx, { edits: [{ op: 'set', line: 9, field: 'quantity', value: 4 }] })).toEqual({ error: 'There is no line 9 in this list.' });
    h.tasks.findPending.mockResolvedValue({ id: 't2', payload: { supplier: 'x' } });
    await expect(h.registry.get('edit_draft')!.handler(ctx, { edits: [{ op: 'confirm' }] })).rejects.toThrow('no draft from a photo reading');
  });
});

describe('ReadingDraftService: a goods issue from a GI slip', () => {
  const giUser = { ...user, permissions: ['goods_issue:create', 'shop:write'] } as unknown as RequestUser;
  const rice = line(1, { english: 'Rice', quantity: 400, unit: 'g', rate: null, match: { productId: 'p-rice', label: 'Rice (RICE)', code: null, uom: 'KG', score: 1, method: 'name', suggestions: [] } });
  const setup = (onHand: number, lines = [rice], template: string | null = 'guest-house') => {
    const h = build(lines);
    h.prisma.product.findMany.mockResolvedValue([{ id: 'p-rice', uom: 'KG', units: [], companyId: 'c1', isActive: true, isSerialised: false, purchasePrice: null, sellingPrice: null, expiryTracking: 'NONE' }]);
    (h.prisma as Record<string, unknown>).companySetting = { findUnique: jest.fn().mockResolvedValue(template ? { value: template } : null) };
    (h.prisma as Record<string, unknown>).uom = { findMany: jest.fn().mockResolvedValue([]), findFirst: jest.fn().mockResolvedValue(null) };
    h.products.stockOnHand.mockImplementation(async () => new Map([['p-rice', onHand]]));
    return h;
  };

  it('shows 400 g as 0.4 KG with 1.6 KG left when 2 kg is on hand, and asks the purpose before it can be approved', async () => {
    const h = setup(2);
    const task = await h.service.createFromReading(giUser, 'c1', 'conv-1', 7, 'goods_issue', {});
    const draft = task.payload as unknown as ReadingDraft;
    expect(draft.lines[0]!.issue).toEqual({ quantity: 0.4, unit: 'KG', left: 1.6 });
    expect(task.summary).toContain('Rice (RICE) — 400 g = 0.4 KG (1.6 KG left)');
    expect(task.summary).toContain('What is this goods issue for?');
    expect(task.steps).toEqual(['reading.create_goods_issue']);
  });

  it('stops a line that is more than the warehouse holds, instead of failing when stock is posted', async () => {
    const h = setup(2, [{ ...rice, quantity: 2500 }]);
    const task = await h.service.createFromReading(giUser, 'c1', 'conv-1', 7, 'goods_issue', {});
    expect(draftSummary(task.payload as unknown as ReadingDraft)).toContain('only 2 KG in stock here, so 2.5 KG cannot be issued');
  });

  it('refuses a unit the product cannot be issued in, and outside Guest house kg and g do not convert by themselves', async () => {
    const h = setup(2, [{ ...rice, quantity: 1, unit: 'L' }]);
    expect((await h.service.createFromReading(giUser, 'c1', 'conv-1', 7, 'goods_issue', {})).summary).toContain('this product is kept in KG, not L');
    const other = setup(2, [rice], null);
    expect((await other.service.createFromReading(giUser, 'c1', 'conv-1', 7, 'goods_issue', {})).summary).toContain('this product is kept in KG, not G');
  });

  it('stops "2 bag" of a product kept in kg instead of taking 2 kg', async () => {
    const h = setup(10, [{ ...rice, quantity: 2, unit: 'bag' }]);
    const task = await h.service.createFromReading(giUser, 'c1', 'conv-1', 7, 'goods_issue', {});
    expect(task.summary).toContain('this product is kept in KG, not BAG');
  });

  it('is not offered to someone who may not issue stock', async () => {
    const h = setup(2);
    await expect(h.service.createFromReading(user, 'c1', 'conv-1', 7, 'goods_issue', {})).rejects.toThrow('may not issue stock');
  });

  it('approval creates and posts the issue in the product’s own unit, with the chosen purpose, keyed to the step', async () => {
    const h = setup(2);
    const task = await h.service.createFromReading(giUser, 'c1', 'conv-1', 7, 'goods_issue', {});
    const draft = task.payload as unknown as ReadingDraft;
    draft.asks![0]!.chosen = { id: 'Production', label: 'Production' };
    const runner = h.runners.get('reading.create_goods_issue')!;
    const out = await runner.run(giUser, draft as never, { id: 't1', taskNumber: 12 } as never, { order: 0 } as never, {});
    expect(h.goodsIssues.create).toHaveBeenCalledWith(giUser, expect.objectContaining({ shopId: 'shop-1', issueType: 'Production', items: [{ productId: 'p-rice', quantity: 0.4, uom: 'KG' }] }), 'agent-task:t1:0');
    expect(h.goodsIssues.post).toHaveBeenCalledWith(giUser, 'gi1', 'agent-task:t1:0');
    expect(() => runner.verify!(out)).not.toThrow();
    expect(() => runner.verify!({ id: 'gi1', status: 'DRAFT' })).toThrow('POSTED');
  });

  it('takes the purpose a form already asked, so the chat does not ask it again, and ignores one that is not a purpose', async () => {
    const h = setup(2);
    const asked = await h.service.createFromReading(giUser, 'c1', 'conv-1', 7, 'goods_issue', { choices: { reason: 'Damage' } });
    expect((asked.payload as unknown as ReadingDraft).asks![0]!.chosen).toEqual({ id: 'Damage', label: 'Damage' });
    const odd = await h.service.createFromReading(giUser, 'c1', 'conv-1', 7, 'goods_issue', { choices: { reason: 'Gift' } });
    expect((odd.payload as unknown as ReadingDraft).asks![0]!.chosen).toBeNull();
    // Usage is one of the purposes, as on the web.
    const usage = await h.service.createFromReading(giUser, 'c1', 'conv-1', 7, 'goods_issue', { choices: { reason: 'Usage' } });
    expect((usage.payload as unknown as ReadingDraft).asks![0]!.options.map((o) => o.id)).toContain('Usage');
  });

  it('approval of a Usage issue sends its reason (what and when) with the issue, as the web does', async () => {
    const h = setup(2);
    const task = await h.service.createFromReading(giUser, 'c1', 'conv-1', 7, 'goods_issue', { remarks: 'Usage of the stock on 18/12/2026 and 10:15 PM', choices: { reason: 'Usage' } });
    await h.runners.get('reading.create_goods_issue')!.run(giUser, task.payload as never, { id: 't1', taskNumber: 12 } as never, { order: 0 } as never, {});
    expect(h.goodsIssues.create).toHaveBeenCalledWith(giUser, expect.objectContaining({ issueType: 'Usage', otherReason: 'Usage of the stock on 18/12/2026 and 10:15 PM', remarks: 'Usage of the stock on 18/12/2026 and 10:15 PM' }), 'agent-task:t1:0');
  });

  it('will not post without a purpose', async () => {
    const h = setup(2);
    const task = await h.service.createFromReading(giUser, 'c1', 'conv-1', 7, 'goods_issue', {});
    await expect(h.runners.get('reading.create_goods_issue')!.run(giUser, task.payload as never, { id: 't1' } as never, { order: 0 } as never, {})).rejects.toThrow('purpose');
    expect(h.goodsIssues.create).not.toHaveBeenCalled();
  });
});

describe('ReadingDraftService: unused stock returned from a slip', () => {
  const giUser = { ...user, permissions: ['goods_issue:create', 'shop:write'] } as unknown as RequestUser;
  const rice = (over: Partial<MatchedLine> = {}) => line(1, { english: 'Rice', quantity: 400, unit: 'g', rate: null, note: 'G | GI-00001', match: { productId: 'p-rice', label: 'Rice (RICE)', code: null, uom: 'KG', score: 1, method: 'name', suggestions: [] }, ...over });
  const issue = (over: Record<string, unknown> = {}) => ({ giItemId: 'gil1', giNumber: 'GI-00001', giDate: '2026-12-18', issueType: 'Production', uom: 'KG', issued: 2, returned: 0, outstanding: 2, ...over });
  const setup = (lines: MatchedLine[], outstanding: Array<Record<string, unknown>>, onHand = 1.6, template: string | null = 'guest-house') => {
    const h = build(lines);
    h.prisma.product.findMany.mockResolvedValue([{ id: 'p-rice', uom: 'KG', units: [], companyId: 'c1', isActive: true, isSerialised: false, purchasePrice: null, sellingPrice: null, expiryTracking: 'NONE' }]);
    (h.prisma as Record<string, unknown>).companySetting = { findUnique: jest.fn().mockResolvedValue(template ? { value: template } : null) };
    (h.prisma as Record<string, unknown>).uom = { findMany: jest.fn().mockResolvedValue([]), findFirst: jest.fn().mockResolvedValue(null) };
    h.products.stockOnHand.mockImplementation(async () => new Map([['p-rice', onHand]]));
    h.goodsIssueReturns.outstanding.mockResolvedValue(new Map([['p-rice', outstanding]]));
    return h;
  };

  it('outside Guest house "400 g" of a kg product is not converted: the line is stopped, not returned as 400 kg', async () => {
    const h = setup([rice()], [issue()], 1.6, null);
    expect((await h.service.createFromReading(giUser, 'c1', 'conv-1', 7, 'gi_return', {})).summary).toContain('this product is kept in KG, not G');
  });

  it('on the Guest house template, 2 kg issued and 1.6 kg on the shelf: 400 g back is 0.4 KG and the shelf becomes 2 KG', async () => {
    const h = setup([rice()], [issue()]);
    const task = await h.service.createFromReading(giUser, 'c1', 'conv-1', 7, 'gi_return', {});
    const draft = task.payload as unknown as ReadingDraft;
    expect(draft.lines[0]!.back).toEqual({ quantity: 0.4, unit: 'KG', outstanding: 2, after: 2 });
    expect(task.summary).toContain('Rice (RICE) — 400 g = 0.4 KG, good (stock becomes 2 KG), on GI-00001');
    expect(task.steps).toEqual(['reading.create_gi_return']);
    expect(draftSummary(draft)).not.toContain('Fix these');
  });

  it('stops a line that is more than issued minus earlier returns, and one for an issue that is not there', async () => {
    const h = setup([rice({ quantity: 500 })], [issue({ issued: 2, returned: 1.7, outstanding: 0.3 })]);
    expect((await h.service.createFromReading(giUser, 'c1', 'conv-1', 7, 'gi_return', {})).summary).toContain('only 0.3 KG of Rice (RICE) is still out');
    const none = setup([rice()], []);
    expect((await none.service.createFromReading(giUser, 'c1', 'conv-1', 7, 'gi_return', {})).summary).toContain('nothing of Rice (RICE) was issued from this warehouse');
  });

  it('a damaged line does not raise the shelf, and a line with no condition waits for one', async () => {
    const h = setup([rice({ note: 'D' }), line(2, { english: 'Rice again', quantity: 100, unit: 'g', rate: null, note: null, match: { productId: 'p-rice', label: 'Rice (RICE)', code: null, uom: 'KG', score: 1, method: 'name', suggestions: [] } })], [issue()]);
    const task = await h.service.createFromReading(giUser, 'c1', 'conv-1', 7, 'gi_return', {});
    expect(task.summary).toContain('damaged (to damaged stock, not sellable)');
    expect(task.summary).toContain('good, opened, damaged or expired');
  });

  it('is only for someone who may issue stock, and approval creates and posts the return with the slip\'s units, keyed to the step', async () => {
    const h = setup([rice()], [issue()]);
    await expect(h.service.createFromReading(user, 'c1', 'conv-1', 7, 'gi_return', {})).rejects.toThrow('may not return stock');
    const task = await h.service.createFromReading(giUser, 'c1', 'conv-1', 7, 'gi_return', {});
    const runner = h.runners.get('reading.create_gi_return')!;
    const out = await runner.run(giUser, task.payload as never, { id: 't1', taskNumber: 12 } as never, { order: 0 } as never, {});
    expect(h.goodsIssueReturns.create).toHaveBeenCalledWith(giUser, expect.objectContaining({ shopId: 'shop-1', source: 'WHATSAPP', items: [{ productId: 'p-rice', quantity: 0.4, uom: 'KG', condition: 'GOOD', giNumber: 'GI-00001' }] }), 'agent-task:t1:0');
    expect(h.goodsIssueReturns.post).toHaveBeenCalledWith(giUser, 'gir1', 'agent-task:t1:0');
    expect(() => runner.verify!(out)).not.toThrow();
    expect(() => runner.verify!({ id: 'gir1', status: 'DRAFT' })).toThrow('POSTED');
  });

  it('posts the quantity as corrected on the draft, not the one first read', async () => {
    const h = setup([rice({ quantity: 5, unit: 'KG' })], [issue({ issued: 5, outstanding: 5 })]);
    const task = await h.service.createFromReading(giUser, 'c1', 'conv-1', 7, 'gi_return', {});
    const out = await h.service.edit(giUser, { ...task, id: 't1', status: 'WAITING_APPROVAL' } as never, [{ op: 'set', line: 1, field: 'quantity', value: 3 }]);
    expect(out.draft.lines[0]!.back).toMatchObject({ quantity: 3, unit: 'KG' });
    await h.runners.get('reading.create_gi_return')!.run(giUser, out.draft as never, { id: 't1', taskNumber: 12 } as never, { order: 0 } as never, {});
    expect(h.goodsIssueReturns.create).toHaveBeenCalledWith(giUser, expect.objectContaining({ items: [expect.objectContaining({ quantity: 3, uom: 'KG' })] }), 'agent-task:t1:0');
  });

  it('drops what a wrong goods issue number raised once the number is cleared', async () => {
    const h = setup([rice({ note: 'G | GI-9' })], [issue()]);
    const task = await h.service.createFromReading(giUser, 'c1', 'conv-1', 7, 'gi_return', {});
    expect((task.payload as unknown as ReadingDraft).lines[0]!.problem).toContain('GI-9');
    const out = await h.service.edit(giUser, { ...task, id: 't1', status: 'WAITING_APPROVAL' } as never, [{ op: 'set', line: 1, field: 'giRef', value: '' }]);
    expect(out.draft.lines[0]!.problem).toBeNull();
    expect(out.blockers).toEqual([]);
  });

  it('a draft whose condition is missing cannot be approved', async () => {
    const h = setup([rice({ note: null })], [issue()]);
    const task = await h.service.createFromReading(giUser, 'c1', 'conv-1', 7, 'gi_return', {});
    expect(task.summary).toContain('Fix these before approving');
    const blockers = (h.runners.get('reading.create_gi_return')!.blockers as (p: unknown) => unknown[])(task.payload);
    expect(blockers.length).toBeGreaterThan(0);
  });
});

describe('ReadingDraftService: the phone app\u2019s fingerprint', () => {
  it('asks for it for opening stock, a price change and a supplier bill only', () => {
    const h = build();
    const marked = ['reading.po', 'reading.gr', 'reading.add_products', 'reading.so', 'reading.quotation', 'reading.stocktake', 'reading.opening_stock', 'reading.price_change', 'reading.customer_return', 'reading.delivery_note', 'reading.supplier_return', 'reading.supplier_bill', 'reading.goods_issue', 'reading.gi_return']
      .filter((id) => h.registry.get(id)?.phoneConfirm === true);
    expect(marked).toEqual(['reading.opening_stock', 'reading.price_change', 'reading.supplier_bill']);
  });
});

describe('the supplier on file a name means', () => {
  it('is the one written exactly so, though another is spelt much like it', async () => {
    const rows = [
      { id: 'a', supplierName: 'Kumar Agency', taxId: null, phone: null },
      { id: 'b', supplierName: 'Kumar Agencies', taxId: null, phone: null },
    ];
    const { supplierNamed } = ReadingDraftService.prototype as unknown as { supplierNamed: (companyId: string, name: string) => Promise<unknown> };

    await expect(supplierNamed.call({ prisma: { supplier: { findMany: jest.fn().mockResolvedValue(rows) } } }, 'c', 'kumar agencies')).resolves.toEqual({ id: 'b', name: 'Kumar Agencies' });
  });
});
