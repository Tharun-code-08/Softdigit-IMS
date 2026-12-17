import { MenuService } from './menu.service';
import type { FoundDocument } from './document-finder.service';

const link = { id: 'link1', companyId: 'c1', userId: 'u1' } as never;
const ID = '3f2b8f0e-6c1a-4d3e-9a55-1d2b3c4d5e6f';

const ALL_TOOLS = ['post_stock_transfer', 'draft_stock_change_from_message', 'draft_sales_document_from_message', 'draft_purchase_document_from_message', 'confirm_sales_order', 'post_goods_receipt', 'check_stock', 'create_product', 'update_product', 'low_stock', 'create_purchase_order', 'reorder_advice', 'create_goods_receipt', 'create_sales_order', 'top_selling', 'create_invoice', 'list_invoices', 'create_stock_transfer', 'write_off_stock', 'sales_overview'];

const invoiceDoc = (over: Partial<FoundDocument> = {}): FoundDocument => ({ kind: 'invoice', id: ID, number: 'INV-00042', party: 'Kumar Stores', total: 12400, due: 5000, date: new Date('2026-12-10T00:00:00Z'), status: 'ISSUED', ...over });

function build(options: { tools?: string[]; role?: string; permissions?: string[]; canRead?: (kind: string) => boolean; moduleOn?: boolean; user?: unknown; form?: unknown; edit?: { available?: boolean; mayEdit?: boolean; form?: unknown }; found?: unknown[]; sales?: Partial<Record<'confirmPurchaseOrders' | 'draftConfirmPurchase' | 'invoiceOrders' | 'draftInvoice' | 'draftConfirm' | 'confirmOrders' | 'statusOf' | 'paymentStatusByNumber', unknown>>; receive?: { available?: boolean; mayReceive?: boolean; form?: unknown; orders?: unknown[] }; post?: unknown; postTransfer?: unknown } = {}) {
  const user = options.user === undefined ? { id: 'u1', role: options.role ?? 'OWNER', companyId: 'c1', shopId: 's1', permissions: options.permissions ?? [] } : options.user;
  const links = { buildRequestUser: jest.fn().mockResolvedValue(user) };
  const settings = { forCompany: jest.fn().mockResolvedValue({ featureFlags: { stock: true, sales: true, purchase: true } }) };
  const registry = { listFor: jest.fn().mockReturnValue((options.tools ?? ALL_TOOLS).map((name) => ({ name }))) };
  const pdfs = { canRead: jest.fn((_u: unknown, kind: string) => (options.canRead ? options.canRead(kind) : true)) };
  const modules = { isEnabled: jest.fn().mockResolvedValue(options.moduleOn ?? true) };
  const finder = { find: jest.fn().mockResolvedValue({ items: [invoiceDoc()], total: 1 }), byId: jest.fn().mockResolvedValue(invoiceDoc()) };
  const forms = { open: jest.fn().mockResolvedValue(options.form === undefined ? { body: 'form body', flow: { flowKey: 'add_product', flowId: '1', token: 't', cta: 'Add product', screen: 'ADD_PRODUCT', data: { a: 1 } } } : options.form) };
  const editProductForm = {
    isAvailable: jest.fn().mockReturnValue(options.edit?.available ?? true),
    mayEdit: jest.fn().mockResolvedValue(options.edit?.mayEdit ?? true),
    open: jest.fn().mockResolvedValue(options.edit?.form === undefined ? { body: 'edit form body', flow: { flowKey: 'edit_product', flowId: '2', token: 't2', cta: 'Edit product', screen: 'EDIT_PRODUCT', data: { a: 1 } } } : options.edit.form),
  };
  const products = { list: jest.fn().mockResolvedValue({ data: options.found ?? [] }) };
  const receiveForm = {
    isAvailable: jest.fn().mockReturnValue(options.receive?.available ?? true),
    mayReceive: jest.fn().mockResolvedValue(options.receive?.mayReceive ?? true),
    open: jest.fn().mockResolvedValue(options.receive?.form === undefined ? { body: 'receive form body', flow: { flowKey: 'receive_goods', flowId: '3', token: 't3', cta: 'Receive goods', screen: 'RECEIVE_GOODS', data: { a: 1 } } } : options.receive.form),
    findReceivable: jest.fn().mockResolvedValue(options.receive?.orders ?? []),
  };
  const receipts = { draftPostGoodsReceipt: jest.fn().mockResolvedValue(options.post === undefined ? { task_number: 31, summary: '📦 *Post goods receipt GR-00007*' } : options.post) };
  const transfers = { draftPostStockTransfer: jest.fn().mockResolvedValue(options.postTransfer === undefined ? { task_number: 51, summary: '🔄 *Post stock transfer ST-00001*' } : options.postTransfer) };
  const activity = { summary: jest.fn().mockResolvedValue({ days: 7, since: '2026-12-09T00:00:00.000Z', forms: [{ key: 'purchase_order', label: 'Purchase order', opened: 4, submitted: 3, expired: 1, cancelled: 0, stillOpen: 0 }], drafts: [], failedDrafts: [], messages: [], failedMessages: [] }) };
  const fill = { openForPending: jest.fn().mockResolvedValue({ body: 'fill form' }) };
  const reply = (body: string) => jest.fn().mockResolvedValue({ body });
  const sales = {
    invoiceOrders: options.sales?.invoiceOrders ?? reply('invoice orders'),
    draftInvoice: options.sales?.draftInvoice ?? reply('invoice draft'),
    draftConfirm: options.sales?.draftConfirm ?? reply('confirm draft'),
    confirmOrders: options.sales?.confirmOrders ?? reply('confirm orders'),
    confirmPurchaseOrders: options.sales?.confirmPurchaseOrders ?? reply('confirm purchase orders'),
    draftConfirmPurchase: options.sales?.draftConfirmPurchase ?? reply('confirm purchase draft'),
    statusOf: options.sales?.statusOf ?? reply('status'),
    paymentStatusByNumber: options.sales?.paymentStatusByNumber ?? reply('status by number'),
  };
  const service = new MenuService(links as never, settings as never, registry as never, pdfs as never, modules as never, finder as never, forms as never, editProductForm as never, products as never, receiveForm as never, receipts as never, sales as never, transfers as never, activity as never, fill as never);
  return { service, links, settings, registry, pdfs, modules, finder, forms, editProductForm, products, receiveForm, receipts, sales, transfers, activity, fill };
}

const rowsOf = (outcome: Awaited<ReturnType<MenuService['handle']>>) => {
  if (!outcome || !('reply' in outcome)) throw new Error('expected a reply');
  return outcome.reply.list!.rows;
};

describe('MenuService.recognises', () => {
  it('is true for our ids and clear document requests, with no lookups', () => {
    for (const text of ['m:main', 'a:reports.snapshot', `d:invoice:${ID}`, `e:${ID}`, 'send invoice 42', 'get the last PO', 'edit product basmati rice', `r:${ID}`, `g:${ID}`, 'receive PO 42', 'receive goods', `c:${ID}`, `i:${ID}`, `s:${ID}`, `t:${ID}`, 'invoice SO 42', 'confirm SO 42', 'payment status of invoice 42']) expect(MenuService.recognises(text)).toBe(true);
    for (const text of ['hi', 'stock of sugar', 'how many invoices are overdue?', 'approve #3', 'snapshot', 'change the price of sugar to 50', 'edit #4', 'I want to receive goods against a purchase order.', 'r:123']) expect(MenuService.recognises(text)).toBe(false);
  });
});

describe('MenuService: the main menu', () => {
  it('shows an owner all eight sections as one list, with the body above it', async () => {
    const h = build();
    const reply = await h.service.mainMenu(link, 'Hi! What shall we check today?');
    expect(reply).toMatchObject({ body: 'Hi! What shall we check today?', list: { buttonText: 'Open menu', sectionTitle: 'Softdigit IMS' } });
    expect(reply!.list!.rows.map((r) => r.id)).toEqual(['m:products', 'm:purchase', 'm:receipts', 'm:sales', 'm:invoices', 'm:documents', 'm:inventory', 'm:reports']);
  });

  it('shows a person only the sections their account can use', async () => {
    const h = build({ role: 'VIEWER', tools: ['check_stock', 'low_stock'], canRead: () => false, permissions: [] });
    const reply = await h.service.mainMenu(link);
    // Low stock is something they can use, so Reports stays; they can read no document, so Bills & Documents goes.
    expect(reply!.list!.rows.map((r) => r.id)).toEqual(['m:products', 'm:inventory', 'm:reports']);
  });

  it('hides document rows when the module is switched off for the workspace, and says so when nothing is left', async () => {
    const h = build({ tools: [], moduleOn: false, role: 'VIEWER' });
    const reply = await h.service.mainMenu(link);
    expect(reply!.list).toBeUndefined();
    expect(reply!.body).toContain('nothing in this part');
    const on = build({ tools: [], moduleOn: true, role: 'VIEWER' });
    expect((await on.service.mainMenu(link))!.list!.rows.map((r) => r.id)).toEqual(['m:purchase', 'm:receipts', 'm:sales', 'm:invoices', 'm:documents']);
  });

  it('says so when the account is not active', async () => {
    const h = build({ user: null });
    await expect(h.service.mainMenu(link)).resolves.toBeNull();
    await expect(h.service.handle(link, 'm:main')).resolves.toEqual({ reply: { body: expect.stringContaining('no longer active') } });
  });

  it('is asked nothing for a message that is not the menu’s', async () => {
    const h = build();
    await expect(h.service.handle(link, 'stock of sugar')).resolves.toBeNull();
    expect(h.links.buildRequestUser).not.toHaveBeenCalled();
  });
});

describe('MenuService: submenus and rows', () => {
  it('opens a section with its rows and a way back', async () => {
    const h = build();
    const rows = rowsOf(await h.service.handle(link, 'm:invoices'));
    expect(rows.map((r) => r.id)).toEqual(['a:invoices.fromso', 'a:invoices.create', 'a:invoices.status', 'a:invoices.last', 'a:invoices.recent', 'a:invoices.outstanding', 'a:invoices.overdue', 'm:main']);
  });

  it('never goes past 10 rows with the way back', async () => {
    const h = build();
    for (const key of ['products', 'purchase', 'receipts', 'sales', 'invoices', 'documents', 'inventory', 'reports']) {
      expect(rowsOf(await h.service.handle(link, `m:${key}`)).length).toBeLessThanOrEqual(10);
    }
  });

  it('a report row carries on as if the person had typed it, so the free answers and the assistant take it from there', async () => {
    const h = build();
    await expect(h.service.handle(link, 'a:reports.snapshot')).resolves.toEqual({ rewrite: 'snapshot' });
    await expect(h.service.handle(link, 'a:purchase.create')).resolves.toEqual({ rewrite: 'I want to create a purchase order.' });
  });

  it('"Add a product" opens the form in this chat, as this person', async () => {
    const h = build();
    const out = await h.service.handle(link, 'a:products.add', 'conv-9');
    expect(out).toMatchObject({ reply: { body: 'form body', flow: { flowKey: 'add_product', cta: 'Add product' } } });
    expect(h.forms.open).toHaveBeenCalledWith('add_product', { link, user: expect.objectContaining({ id: 'u1' }), conversationId: 'conv-9' });
  });

  it('"Create a PO" opens the purchase order form the same way, and carries on in chat when it cannot', async () => {
    const h = build();
    await h.service.handle(link, 'a:purchase.create', 'conv-9');
    expect(h.forms.open).toHaveBeenCalledWith('purchase_order', { link, user: expect.objectContaining({ id: 'u1' }), conversationId: 'conv-9' });
    const closed = build({ form: null });
    await expect(closed.service.handle(link, 'a:purchase.create', 'conv-9')).resolves.toEqual({ rewrite: 'I want to create a purchase order.' });
  });

  it('"Add a product" carries on in chat, as before, when the form cannot be offered (not set up, not allowed, module off)', async () => {
    const h = build({ form: null });
    await expect(h.service.handle(link, 'a:products.add', 'conv-9')).resolves.toEqual({ rewrite: 'I want to add a new product.' });
  });

  it('"Add a product" without a chat to answer in carries on in chat too', async () => {
    const h = build();
    await expect(h.service.handle(link, 'a:products.add')).resolves.toEqual({ rewrite: 'I want to add a new product.' });
    expect(h.forms.open).not.toHaveBeenCalled();
  });

  it('"Add a product" is still hidden from someone who may not add products', async () => {
    const h = build({ role: 'VIEWER', tools: ['check_stock'] });
    await expect(h.service.handle(link, 'a:products.add', 'conv-9')).resolves.toEqual({ reply: { body: expect.stringContaining('nothing in this part') } });
    expect(h.forms.open).not.toHaveBeenCalled();
  });

  it('a row that only needs words says what to type, with a way back', async () => {
    const h = build();
    const out = await h.service.handle(link, 'a:products.stock');
    expect(out).toMatchObject({ reply: { body: expect.stringContaining('stock of sugar'), list: { rows: [{ id: 'm:main' }] } } });
  });

  it('a tap on an old menu is checked again: what was taken away is not given back', async () => {
    const h = build({ role: 'VIEWER', tools: [] });
    await expect(h.service.handle(link, 'a:reports.snapshot')).resolves.toEqual({ reply: { body: expect.stringContaining('nothing in this part') } });
    await expect(h.service.handle(link, 'a:purchase.create')).resolves.toEqual({ reply: { body: expect.stringContaining('nothing in this part') } });
  });

  it('a section with nothing the account can use says so and offers the way back', async () => {
    const h = build({ role: 'VIEWER', tools: [], canRead: () => false });
    const out = await h.service.handle(link, 'm:reports');
    expect(out).toMatchObject({ reply: { body: expect.stringContaining('nothing in this part'), list: { rows: [{ id: 'm:main' }] } } });
  });

  it('a permission row (upload a bill) needs the permission unless the person is an owner or admin', async () => {
    const staff = build({ role: 'STAFF', canRead: () => true, permissions: [] });
    expect(rowsOf(await staff.service.handle(link, 'm:documents')).map((r) => r.id)).not.toContain('a:documents.upload');
    const withIt = build({ role: 'STAFF', permissions: ['billing:write'] });
    expect(rowsOf(await withIt.service.handle(link, 'm:documents')).map((r) => r.id)).toContain('a:documents.upload');
    const admin = build({ role: 'ADMIN' });
    expect(rowsOf(await admin.service.handle(link, 'm:documents')).map((r) => r.id)).toContain('a:documents.upload');
  });
});

describe('MenuService: documents', () => {
  it('"last invoice" sends the newest one as a PDF, captioned', async () => {
    const h = build();
    const out = await h.service.handle(link, 'a:invoices.last');
    expect(out).toEqual({ reply: { body: 'Invoice INV-00042 · Kumar Stores · ₹12,400', document: { kind: 'invoice', id: ID, filename: 'Invoice INV-00042.pdf' } } });
    expect(h.finder.find).toHaveBeenCalledWith(expect.anything(), { kind: 'invoice', latest: true, outstanding: false }, 1);
  });

  it('a typed request does the same, with no assistant call', async () => {
    const h = build();
    const out = await h.service.handle(link, 'send invoice 42');
    expect(out).toMatchObject({ reply: { document: { kind: 'invoice', id: ID } } });
    expect(h.finder.find).toHaveBeenCalledWith(expect.anything(), { kind: 'invoice', number: '42', latest: false, outstanding: false }, 9);
  });

  it('several matches become a list to pick from, with the way back', async () => {
    const h = build();
    h.finder.find.mockResolvedValue({ items: [invoiceDoc({ id: 'a1111111-1111-4111-8111-111111111111', number: 'INV-1' }), invoiceDoc({ id: 'b2222222-2222-4222-8222-222222222222', number: 'INV-2' })], total: 2 });
    const out = await h.service.handle(link, 'a:invoices.recent');
    const reply = (out as { reply: { body: string; list: { rows: Array<{ id: string; title: string; description: string }> } } }).reply;
    expect(reply.body).toContain('2 invoices found');
    expect(reply.list.rows.map((r) => r.id)).toEqual(['d:invoice:a1111111-1111-4111-8111-111111111111', 'd:invoice:b2222222-2222-4222-8222-222222222222', 'm:main']);
    expect(reply.list.rows[0]).toMatchObject({ title: 'INV-1', description: 'Kumar Stores · ₹12,400 · 10 Dec 2026' });
  });

  it('outstanding invoices say how much is owed in all, and that only some are shown', async () => {
    const h = build();
    h.finder.find.mockResolvedValue({ items: Array.from({ length: 9 }, (_, i) => invoiceDoc({ id: `a${i}111111-1111-4111-8111-111111111111`, number: `INV-${i}` })), total: 23, dueTotal: 184000 });
    const out = await h.service.handle(link, 'a:invoices.outstanding');
    const reply = (out as { reply: { body: string; list: { rows: unknown[] } } }).reply;
    expect(reply.body).toContain('23 outstanding invoices, ₹1,84,000 due.');
    expect(reply.body).toContain('Showing the oldest 9.');
    expect(reply.list.rows).toHaveLength(10);
  });

  it('nothing found: says what was looked for, and does not guess', async () => {
    const h = build();
    h.finder.find.mockResolvedValue({ items: [], total: 0 });
    await expect(h.service.handle(link, 'send invoice 999 for Kumar')).resolves.toEqual({ reply: { body: 'I couldn’t find invoice number 999 for Kumar.' } });
    await expect(h.service.handle(link, 'a:invoices.outstanding')).resolves.toEqual({ reply: { body: 'I couldn’t find any outstanding invoices.' } });
  });

  it('refuses a kind the person may not read, before looking anything up', async () => {
    const h = build({ role: 'VIEWER', canRead: (kind) => kind !== 'purchase-order' });
    await expect(h.service.handle(link, 'send the last PO')).resolves.toEqual({ reply: { body: expect.stringContaining('may not open purchase orders') } });
    expect(h.finder.find).not.toHaveBeenCalled();
  });

  it('refuses a kind whose module is switched off', async () => {
    const h = build({ moduleOn: false });
    await expect(h.service.handle(link, 'send invoice 42')).resolves.toEqual({ reply: { body: expect.stringContaining('may not open invoices') } });
    expect(h.finder.find).not.toHaveBeenCalled();
  });

  it('a picked row is sent only when it is in the person’s shops', async () => {
    const h = build();
    await expect(h.service.handle(link, `d:invoice:${ID}`)).resolves.toMatchObject({ reply: { document: { kind: 'invoice', id: ID } } });
    expect(h.finder.byId).toHaveBeenCalledWith(expect.anything(), 'invoice', ID);
    h.finder.byId.mockResolvedValue(null);
    await expect(h.service.handle(link, `d:invoice:${ID}`)).resolves.toEqual({ reply: { body: 'I couldn’t find that document any more.' } });
  });

  it('a picked row of a kind that is not a document is refused', async () => {
    const h = build();
    await expect(h.service.handle(link, `d:payroll:${ID}`)).resolves.toEqual({ reply: { body: expect.stringContaining('no longer on the list') } });
    expect(h.finder.byId).not.toHaveBeenCalled();
  });

  it('a failure is answered in a line, never with an error', async () => {
    const h = build();
    h.finder.find.mockRejectedValue(new Error('database is down'));
    await expect(h.service.handle(link, 'send invoice 42')).resolves.toEqual({ reply: { body: expect.stringContaining('could not do that right now') } });
  });
});

describe('MenuService: editing a product', () => {
  const P1 = '3f2b8f0e-6c1a-4d3e-9a55-1d2b3c4d5e61';
  const P2 = '3f2b8f0e-6c1a-4d3e-9a55-1d2b3c4d5e62';
  const rice = { id: P1, description: 'Premium Basmati Rice 5kg', productCode: 'RICE0012', sellingPrice: '450.00', category: 'Rice & Grains' };
  const sona = { id: P2, description: 'Sona Masoori Rice 5kg', productCode: 'RICE0013', sellingPrice: '400.00', category: 'Rice & Grains' };

  it('one match opens its edit form in this chat, as this person', async () => {
    const h = build({ found: [rice] });
    const out = await h.service.handle(link, 'edit product basmati', 'conv-9');
    expect(out).toMatchObject({ reply: { body: 'edit form body', flow: { flowKey: 'edit_product' } } });
    expect(h.products.list).toHaveBeenCalledWith(expect.objectContaining({ id: 'u1' }), { search: 'basmati', limit: 10 });
    expect(h.editProductForm.open).toHaveBeenCalledWith(link, expect.objectContaining({ id: 'u1' }), 'conv-9', P1);
  });

  it('several matches become a list to pick from, with the way back; a code or a name that matches exactly opens straight away', async () => {
    const h = build({ found: [rice, sona] });
    const out = await h.service.handle(link, 'edit product rice', 'conv-9');
    const reply = (out as { reply: { body: string; list: { rows: Array<{ id: string; title: string; description: string }> } } }).reply;
    expect(reply.body).toContain('Several products match “rice”');
    expect(reply.list.rows).toEqual([
      { id: `e:${P1}`, title: 'RICE0012', description: 'Premium Basmati Rice 5kg · ₹450' },
      { id: `e:${P2}`, title: 'RICE0013', description: 'Sona Masoori Rice 5kg · ₹400' },
      expect.objectContaining({ id: 'm:main' }),
    ]);
    expect(h.editProductForm.open).not.toHaveBeenCalled();

    const exact = build({ found: [rice, sona] });
    await exact.service.handle(link, 'edit product RICE0013', 'conv-9');
    expect(exact.editProductForm.open).toHaveBeenCalledWith(link, expect.anything(), 'conv-9', P2);
  });

  it('says to narrow it down when there are more matches than a list holds, and never goes past 10 rows', async () => {
    const many = Array.from({ length: 10 }, (_, i) => ({ id: `3f2b8f0e-6c1a-4d3e-9a55-1d2b3c4d5e${String(i).padStart(2, '0')}`, description: `Rice ${i}`, productCode: `R${i}`, sellingPrice: '10' }));
    const out = await build({ found: many }).service.handle(link, 'edit product rice', 'conv-9');
    const reply = (out as { reply: { body: string; list: { rows: unknown[] } } }).reply;
    expect(reply.body).toContain('type more of the name');
    expect(reply.list.rows).toHaveLength(10);
  });

  it('no match is left to the assistant, as before', async () => {
    const h = build({ found: [] });
    await expect(h.service.handle(link, 'edit product unicorn', 'conv-9')).resolves.toBeNull();
    expect(h.editProductForm.open).not.toHaveBeenCalled();
  });

  it('with no edit form set up, or no chat to answer in, the assistant takes the sentence, and nothing is looked up', async () => {
    const off = build({ edit: { available: false }, found: [rice] });
    await expect(off.service.handle(link, 'edit product basmati', 'conv-9')).resolves.toBeNull();
    expect(off.products.list).not.toHaveBeenCalled();
    expect(off.links.buildRequestUser).not.toHaveBeenCalled();
    const noChat = build({ found: [rice] });
    await expect(noChat.service.handle(link, 'edit product basmati')).resolves.toBeNull();
    expect(noChat.products.list).not.toHaveBeenCalled();
  });

  it('a person who may not edit products is told, and nothing is searched', async () => {
    const h = build({ edit: { mayEdit: false }, found: [rice] });
    await expect(h.service.handle(link, 'edit product basmati', 'conv-9')).resolves.toEqual({ reply: { body: expect.stringContaining('may not edit products') } });
    expect(h.products.list).not.toHaveBeenCalled();
  });

  it('a product picked from the list opens its form', async () => {
    const h = build();
    await expect(h.service.handle(link, `e:${P2}`, 'conv-9')).resolves.toMatchObject({ reply: { flow: { flowKey: 'edit_product' } } });
    expect(h.editProductForm.open).toHaveBeenCalledWith(link, expect.anything(), 'conv-9', P2);
  });

  it('a pick with no chat, or when the form cannot be opened, is said in a line, with what to do instead', async () => {
    const noChat = await build().service.handle(link, `e:${P2}`);
    expect(noChat).toEqual({ reply: { body: expect.stringContaining('edit product') } });
    const closed = await build({ edit: { form: null } }).service.handle(link, `e:${P2}`, 'conv-9');
    expect(closed).toEqual({ reply: { body: expect.stringContaining('change the selling price') } });
  });

  it('the Products menu offers it, and only to someone the assistant would let update products', async () => {
    const yes = build();
    const rows = rowsOf(await yes.service.handle(link, 'm:products'));
    expect(rows.map((r) => r.id)).toContain('a:products.edit');
    const no = build({ role: 'VIEWER', tools: ['check_stock'] });
    expect(rowsOf(await no.service.handle(link, 'm:products')).map((r) => r.id)).not.toContain('a:products.edit');
    const tapped = await yes.service.handle(link, 'a:products.edit');
    expect(tapped).toMatchObject({ reply: { body: expect.stringContaining('edit product basmati rice') } });
  });
});

describe('MenuService: receiving goods', () => {
  const PO1 = '3f2b8f0e-6c1a-4d3e-9a55-1d2b3c4d5e71';
  const PO2 = '3f2b8f0e-6c1a-4d3e-9a55-1d2b3c4d5e72';
  const order = (id: string, poNumber: string, supplier = 'Kumar Traders', linesLeft = 3) => ({ id, poNumber, supplier, linesLeft, date: new Date('2026-12-01T00:00:00Z') });

  it('one order with goods left opens its form in this chat, as this person', async () => {
    const h = build({ receive: { orders: [order(PO1, 'PO-00042')] } });
    const out = await h.service.handle(link, 'a:receipts.receive', 'conv-9');
    expect(out).toMatchObject({ reply: { flow: { flowKey: 'receive_goods' } } });
    expect(h.receiveForm.findReceivable).toHaveBeenCalledWith(expect.objectContaining({ id: 'u1' }), undefined);
    expect(h.receiveForm.open).toHaveBeenCalledWith(link, expect.objectContaining({ id: 'u1' }), 'conv-9', PO1);
  });

  it('several orders are listed to pick from, with the way back, and a tap opens the one picked', async () => {
    const h = build({ receive: { orders: [order(PO1, 'PO-00042', 'Kumar Traders', 3), order(PO2, 'PO-00041', 'Sri Foods', 1)] } });
    const out = await h.service.handle(link, 'a:receipts.receive', 'conv-9');
    const rows = rowsOf(out);
    expect(rows).toEqual([
      { id: `r:${PO1}`, title: 'PO-00042', description: 'Kumar Traders · 3 lines left' },
      { id: `r:${PO2}`, title: 'PO-00041', description: 'Sri Foods · 1 line left' },
      expect.objectContaining({ id: 'm:main' }),
    ]);
    expect(h.receiveForm.open).not.toHaveBeenCalled();
    await h.service.handle(link, `r:${PO2}`, 'conv-9');
    expect(h.receiveForm.open).toHaveBeenCalledWith(link, expect.anything(), 'conv-9', PO2);
  });

  it('a long list never goes past 10 rows with the way back', async () => {
    const many = Array.from({ length: 10 }, (_, i) => order(`3f2b8f0e-6c1a-4d3e-9a55-1d2b3c4d5f${String(i).padStart(2, '0')}`, `PO-${i}`));
    const rows = rowsOf(await build({ receive: { orders: many } }).service.handle(link, 'a:receipts.receive', 'conv-9'));
    expect(rows).toHaveLength(10);
    expect(rows[9]!.id).toBe('m:main');
  });

  it('a typed "receive PO 42" asks for that order number only', async () => {
    const h = build({ receive: { orders: [order(PO1, 'PO-00042')] } });
    const out = await h.service.handle(link, 'receive PO 42', 'conv-9');
    expect(h.receiveForm.findReceivable).toHaveBeenCalledWith(expect.anything(), '42');
    expect(out).toMatchObject({ reply: { flow: { flowKey: 'receive_goods' } } });
  });

  it('says so when there is nothing to receive, or no such order', async () => {
    const none = build();
    // With nothing to receive against, the way forward is offered: the orders still waiting to be confirmed.
    await expect(none.service.handle(link, 'a:receipts.receive', 'conv-9')).resolves.toEqual({ reply: { body: 'confirm purchase orders' } });
    expect(none.sales.confirmPurchaseOrders).toHaveBeenCalledWith(expect.objectContaining({ conversationId: 'conv-9' }), undefined, expect.stringContaining('has to be confirmed before goods can be received'));
    await expect(none.service.handle(link, 'receive PO 42', 'conv-9')).resolves.toEqual({ reply: { body: expect.stringContaining('purchase order 42 with goods left') } });
  });

  it('when the form cannot be offered, the row carries on in chat and a typed request is left to the assistant', async () => {
    const off = build({ receive: { available: false } });
    await expect(off.service.handle(link, 'a:receipts.receive', 'conv-9')).resolves.toEqual({ rewrite: 'I want to receive goods against a purchase order.' });
    await expect(off.service.handle(link, 'receive PO 42', 'conv-9')).resolves.toBeNull();
    const notAllowed = build({ receive: { mayReceive: false } });
    await expect(notAllowed.service.handle(link, 'a:receipts.receive', 'conv-9')).resolves.toEqual({ rewrite: 'I want to receive goods against a purchase order.' });
    await expect(build().service.handle(link, 'receive PO 42')).resolves.toBeNull();
  });

  it('a person who may not receive goods is told when they type it, and nothing is searched', async () => {
    const h = build({ receive: { mayReceive: false } });
    await expect(h.service.handle(link, 'receive PO 42', 'conv-9')).resolves.toEqual({ reply: { body: expect.stringContaining('may not receive goods') } });
    expect(h.receiveForm.findReceivable).not.toHaveBeenCalled();
  });

  it('the Goods Receipt menu offers Receive goods only to someone the assistant would let receive', async () => {
    expect(rowsOf(await build().service.handle(link, 'm:receipts')).map((r) => r.id)).toContain('a:receipts.receive');
    const no = build({ role: 'VIEWER', tools: ['check_stock'] });
    expect(rowsOf(await no.service.handle(link, 'm:receipts')).map((r) => r.id)).not.toContain('a:receipts.receive');
    // A stale menu's tap is checked again.
    await expect(no.service.handle(link, 'a:receipts.receive', 'conv-9')).resolves.toEqual({ reply: { body: expect.stringContaining('nothing in this part') } });
  });

  it('an order the form cannot open is the form service’s line, and an unopenable form says what to do instead', async () => {
    const line = build({ receive: { orders: [order(PO1, 'PO-00042')], form: { body: 'PO-00042 is already fully received' } } });
    await expect(line.service.handle(link, 'a:receipts.receive', 'conv-9')).resolves.toEqual({ reply: { body: 'PO-00042 is already fully received' } });
    const off = build({ receive: { form: null } });
    await expect(off.service.handle(link, `r:${PO1}`, 'conv-9')).resolves.toEqual({ reply: { body: expect.stringContaining('can’t open the receive form') } });
    await expect(off.service.handle(link, `r:${PO1}`)).resolves.toEqual({ reply: { body: expect.stringContaining('can’t open that form here') } });
  });
});

describe('MenuService: posting a goods receipt to stock', () => {
  const GR = '3f2b8f0e-6c1a-4d3e-9a55-1d2b3c4d5e81';

  it('a tap on Post to stock drafts the posting for that receipt, as this person, with Approve and Cancel', async () => {
    const h = build();
    const out = await h.service.handle(link, `g:${GR}`, 'conv-9');
    expect(h.receipts.draftPostGoodsReceipt).toHaveBeenCalledWith(expect.objectContaining({ conversationId: 'conv-9', linkId: 'link1', companyId: 'c1', user: expect.objectContaining({ id: 'u1' }) }), { gr_id: GR });
    expect(out).toMatchObject({ reply: { body: expect.stringContaining('Post goods receipt GR-00007'), buttons: [{ id: 'approve #31' }, { id: 'cancel #31' }] } });
  });

  it('a person who may not post is told, and nothing is drafted; so is a workspace with the module off', async () => {
    const no = build({ tools: ['check_stock'] });
    await expect(no.service.handle(link, `g:${GR}`, 'conv-9')).resolves.toEqual({ reply: { body: expect.stringContaining('may not post goods receipts') } });
    const off = build({ moduleOn: false });
    await expect(off.service.handle(link, `g:${GR}`, 'conv-9')).resolves.toEqual({ reply: { body: expect.stringContaining('may not post goods receipts') } });
    expect(no.receipts.draftPostGoodsReceipt).not.toHaveBeenCalled();
    expect(off.receipts.draftPostGoodsReceipt).not.toHaveBeenCalled();
  });

  it('a receipt that is already posted, or gone, is said in a line', async () => {
    const posted = build({ post: { clarify: 'Goods receipt GR-00007 is already posted: nothing to post.' } });
    await expect(posted.service.handle(link, `g:${GR}`, 'conv-9')).resolves.toEqual({ reply: { body: 'Goods receipt GR-00007 is already posted: nothing to post.' } });
    const gone = build();
    const { NotFoundException } = await import('@nestjs/common');
    gone.receipts.draftPostGoodsReceipt.mockRejectedValue(new NotFoundException());
    await expect(gone.service.handle(link, `g:${GR}`, 'conv-9')).resolves.toEqual({ reply: { body: expect.stringContaining('couldn’t find that goods receipt') } });
  });

  it('another failure is answered in a line, never with an error; no chat means no draft', async () => {
    const h = build();
    h.receipts.draftPostGoodsReceipt.mockRejectedValue(new Error('database is down'));
    await expect(h.service.handle(link, `g:${GR}`, 'conv-9')).resolves.toEqual({ reply: { body: expect.stringContaining('could not do that right now') } });
    const fresh = build();
    await expect(fresh.service.handle(link, `g:${GR}`)).resolves.toEqual({ reply: { body: expect.stringContaining('can’t do that here') } });
    expect(fresh.receipts.draftPostGoodsReceipt).not.toHaveBeenCalled();
  });
});

describe('MenuService: the sales order form', () => {
  it('Create a sales order opens the form by key, as this person, and carries on in chat when it cannot', async () => {
    const h = build();
    expect(rowsOf(await h.service.handle(link, 'm:sales')).map((r) => r.id)).toContain('a:sales.create');
    await h.service.handle(link, 'a:sales.create', 'conv-9');
    expect(h.forms.open).toHaveBeenCalledWith('sales_order', { link, user: expect.objectContaining({ id: 'u1' }), conversationId: 'conv-9' });
    const closed = build({ form: null });
    await expect(closed.service.handle(link, 'a:sales.create', 'conv-9')).resolves.toEqual({ rewrite: 'I want to create a sales order.' });
    await expect(build().service.handle(link, 'a:sales.create')).resolves.toEqual({ rewrite: 'I want to create a sales order.' });
  });

  it('is offered only to someone the assistant would let create sales orders, and a stale tap is checked again', async () => {
    const no = build({ role: 'VIEWER', tools: ['check_stock'], canRead: () => false });
    expect(rowsOf(await no.service.handle(link, 'm:sales')).map((r) => r.id)).not.toContain('a:sales.create');
    await expect(no.service.handle(link, 'a:sales.create', 'conv-9')).resolves.toEqual({ reply: { body: expect.stringContaining('nothing in this part') } });
    expect(no.forms.open).not.toHaveBeenCalled();
  });
});

describe('MenuService: after a sales order', () => {
  const SO = '3f2b8f0e-6c1a-4d3e-9a55-1d2b3c4d5e91';
  const viewerOf = () => expect.objectContaining({ link, user: expect.objectContaining({ id: 'u1' }), tools: expect.any(Set), conversationId: 'conv-9' });

  it('the buttons under an order and a list pick go to the right step, with the id they carry', async () => {
    const h = build();
    await expect(h.service.handle(link, `c:${SO}`, 'conv-9')).resolves.toEqual({ reply: { body: 'confirm draft' } });
    await expect(h.service.handle(link, `i:${SO}`, 'conv-9')).resolves.toEqual({ reply: { body: 'invoice draft' } });
    await expect(h.service.handle(link, `s:${SO}`, 'conv-9')).resolves.toEqual({ reply: { body: 'status' } });
    expect(h.sales.draftConfirm).toHaveBeenCalledWith(viewerOf(), SO);
    expect(h.sales.draftInvoice).toHaveBeenCalledWith(viewerOf(), SO);
    expect(h.sales.statusOf).toHaveBeenCalledWith(viewerOf(), SO);
  });

  it('typed requests go to the same steps: invoice, confirm, payment status', async () => {
    const h = build();
    await expect(h.service.handle(link, 'invoice SO 42', 'conv-9')).resolves.toEqual({ reply: { body: 'invoice orders' } });
    expect(h.sales.invoiceOrders).toHaveBeenCalledWith(viewerOf(), '42');
    await h.service.handle(link, 'invoice a sales order', 'conv-9');
    expect(h.sales.invoiceOrders).toHaveBeenLastCalledWith(viewerOf(), undefined);
    await expect(h.service.handle(link, 'confirm SO 7', 'conv-9')).resolves.toEqual({ reply: { body: 'confirm orders' } });
    expect(h.sales.confirmOrders).toHaveBeenCalledWith(viewerOf(), '7');
    await expect(h.service.handle(link, 'has invoice 42 been paid?', 'conv-9')).resolves.toEqual({ reply: { body: 'status by number' } });
    expect(h.sales.paymentStatusByNumber).toHaveBeenCalledWith(viewerOf(), '42');
  });

  it('without a chat to draft in, a typed invoice or confirm is left to the assistant; a payment status only reads, so it is answered', async () => {
    const h = build();
    await expect(h.service.handle(link, 'invoice SO 42')).resolves.toBeNull();
    await expect(h.service.handle(link, 'confirm SO 42')).resolves.toBeNull();
    await expect(h.service.handle(link, 'payment status of invoice 42')).resolves.toEqual({ reply: { body: 'status by number' } });
    expect(h.sales.invoiceOrders).not.toHaveBeenCalled();
  });

  it('the Sales Orders menu offers Confirm an order, and the Invoices menu offers the order, customer and status rows, each to the right people', async () => {
    const h = build();
    expect(rowsOf(await h.service.handle(link, 'm:sales')).map((r) => r.id)).toContain('a:sales.confirm');
    const invoiceRows = rowsOf(await h.service.handle(link, 'm:invoices')).map((r) => r.id);
    expect(invoiceRows).toEqual(expect.arrayContaining(['a:invoices.fromso', 'a:invoices.create', 'a:invoices.status']));
    const no = build({ role: 'VIEWER', tools: ['check_stock'], canRead: () => false });
    expect(rowsOf(await no.service.handle(link, 'm:sales')).map((r) => r.id)).not.toContain('a:sales.confirm');
    expect(rowsOf(await no.service.handle(link, 'm:invoices')).map((r) => r.id)).toEqual(['m:main']);
  });

  it('the rows run: confirm and invoice go to their lists, Invoice a customer opens the form by key or carries on in chat, and status explains how to ask', async () => {
    const h = build();
    await expect(h.service.handle(link, 'a:sales.confirm', 'conv-9')).resolves.toEqual({ reply: { body: 'confirm orders' } });
    expect(h.sales.confirmOrders).toHaveBeenCalledWith(viewerOf());
    await expect(h.service.handle(link, 'a:invoices.fromso', 'conv-9')).resolves.toEqual({ reply: { body: 'invoice orders' } });
    expect(h.sales.invoiceOrders).toHaveBeenCalledWith(viewerOf());
    await h.service.handle(link, 'a:invoices.create', 'conv-9');
    expect(h.forms.open).toHaveBeenCalledWith('invoice', { link, user: expect.objectContaining({ id: 'u1' }), conversationId: 'conv-9' });
    await expect(build({ form: null }).service.handle(link, 'a:invoices.create', 'conv-9')).resolves.toEqual({ rewrite: 'I want to create an invoice.' });
    await expect(h.service.handle(link, 'a:invoices.status', 'conv-9')).resolves.toMatchObject({ reply: { body: expect.stringContaining('payment status of invoice 42') } });
    await expect(h.service.handle(link, 'a:sales.confirm')).resolves.toEqual({ reply: { body: expect.stringContaining('can’t do that here') } });
  });

  it('a stale tap is checked again: someone who lost the permission is told, and the step is not run', async () => {
    const no = build({ role: 'VIEWER', tools: ['check_stock'], canRead: () => false });
    await expect(no.service.handle(link, 'a:sales.confirm', 'conv-9')).resolves.toEqual({ reply: { body: expect.stringContaining('nothing in this part') } });
    expect(no.sales.confirmOrders).not.toHaveBeenCalled();
  });
});

describe('MenuService: inventory and returns', () => {
  const ST = '3f2b8f0e-6c1a-4d3e-9a55-1d2b3c4d5ea1';

  it('Post transfer drafts the posting for that transfer, as this person, with Approve and Cancel', async () => {
    const h = build();
    const out = await h.service.handle(link, `t:${ST}`, 'conv-9');
    expect(h.transfers.draftPostStockTransfer).toHaveBeenCalledWith(expect.objectContaining({ conversationId: 'conv-9', linkId: 'link1', companyId: 'c1', user: expect.objectContaining({ id: 'u1' }) }), { transfer_id: ST });
    expect(out).toMatchObject({ reply: { body: expect.stringContaining('Post stock transfer ST-00001'), buttons: [{ id: 'approve #51' }, { id: 'cancel #51' }] } });
  });

  it('a person who may not post, a workspace with the module off, no chat, a transfer already posted or gone: each said in a line, nothing drafted', async () => {
    const no = build({ tools: ['check_stock'] });
    await expect(no.service.handle(link, `t:${ST}`, 'conv-9')).resolves.toEqual({ reply: { body: expect.stringContaining('may not post stock transfers') } });
    const off = build({ moduleOn: false });
    await expect(off.service.handle(link, `t:${ST}`, 'conv-9')).resolves.toEqual({ reply: { body: expect.stringContaining('may not post stock transfers') } });
    expect(no.transfers.draftPostStockTransfer).not.toHaveBeenCalled();
    expect(off.transfers.draftPostStockTransfer).not.toHaveBeenCalled();
    await expect(build().service.handle(link, `t:${ST}`)).resolves.toEqual({ reply: { body: expect.stringContaining('can’t do that here') } });
    const posted = build({ postTransfer: { clarify: 'Stock transfer ST-00001 is posted: nothing to post.' } });
    await expect(posted.service.handle(link, `t:${ST}`, 'conv-9')).resolves.toEqual({ reply: { body: 'Stock transfer ST-00001 is posted: nothing to post.' } });
    const gone = build();
    const { NotFoundException } = await import('@nestjs/common');
    gone.transfers.draftPostStockTransfer.mockRejectedValue(new NotFoundException());
    await expect(gone.service.handle(link, `t:${ST}`, 'conv-9')).resolves.toEqual({ reply: { body: expect.stringContaining('couldn’t find that stock transfer') } });
    const odd = build({ postTransfer: {} });
    await expect(odd.service.handle(link, `t:${ST}`, 'conv-9')).resolves.toEqual({ reply: { body: expect.stringContaining('couldn’t prepare') } });
  });

  it.each([
    ['a:inventory.transfer', 'stock_transfer', 'I want to transfer stock between warehouses.'],
    ['a:inventory.writeoff', 'write_off', 'I want to write off damaged stock.'],
    ['a:inventory.count', 'stock_count', 'I want to do a stock count.'],
    ['a:sales.return', 'customer_return', 'I want to record a customer return.'],
    ['a:receipts.return', 'supplier_return', 'I want to return goods to a supplier.'],
  ])('the row %s opens the %s form by key, and carries on in chat when it cannot', async (row, form, fallback) => {
    const h = build();
    await h.service.handle(link, row, 'conv-9');
    expect(h.forms.open).toHaveBeenCalledWith(form, { link, user: expect.objectContaining({ id: 'u1' }), conversationId: 'conv-9' });
    await expect(build({ form: null }).service.handle(link, row, 'conv-9')).resolves.toEqual({ rewrite: fallback });
    await expect(build().service.handle(link, row)).resolves.toEqual({ rewrite: fallback });
  });

  it('the rows are shown only to those the assistant would let make that draft', async () => {
    const h = build();
    expect(rowsOf(await h.service.handle(link, 'm:inventory')).map((r) => r.id)).toEqual(expect.arrayContaining(['a:inventory.transfer', 'a:inventory.writeoff', 'a:inventory.count']));
    expect(rowsOf(await h.service.handle(link, 'm:sales')).map((r) => r.id)).toContain('a:sales.return');
    expect(rowsOf(await h.service.handle(link, 'm:receipts')).map((r) => r.id)).toContain('a:receipts.return');
    const no = build({ tools: ['check_stock'] });
    expect(rowsOf(await no.service.handle(link, 'm:inventory')).map((r) => r.id)).not.toEqual(expect.arrayContaining(['a:inventory.transfer']));
    expect(rowsOf(await no.service.handle(link, 'm:receipts')).map((r) => r.id)).not.toContain('a:receipts.return');
  });
});

describe('MenuService: WhatsApp activity', () => {
  it('an administrator gets the counts, for the company, for a week unless they say otherwise', async () => {
    const h = build();
    const out = await h.service.handle(link, 'whatsapp activity', 'conv-9');
    expect(h.activity.summary).toHaveBeenCalledWith('c1', 7);
    expect(out).toMatchObject({ reply: { body: expect.stringContaining('WhatsApp activity, last 7 days') } });
    await h.service.handle(link, 'whatsapp activity 30 days');
    expect(h.activity.summary).toHaveBeenLastCalledWith('c1', 30);
    await h.service.handle(link, 'whatsapp activity 99 days');
    expect(h.activity.summary).toHaveBeenLastCalledWith('c1', 90);
    await h.service.handle(link, 'whatsapp activity 1 day');
    expect(h.activity.summary).toHaveBeenLastCalledWith('c1', 1);
  });

  it('anyone without the settings permission is told, and nothing is read', async () => {
    const h = build({ role: 'SHOP_USER', permissions: ['shop:write'] });
    await expect(h.service.handle(link, 'whatsapp activity')).resolves.toEqual({ reply: { body: 'Only an administrator can see WhatsApp activity.' } });
    expect(h.activity.summary).not.toHaveBeenCalled();
    const allowed = build({ role: 'SHOP_USER', permissions: ['api:manage'] });
    await allowed.service.handle(link, 'whatsapp activity');
    expect(allowed.activity.summary).toHaveBeenCalled();
  });

  it('is recognised only as the whole message, and a failure is a line', async () => {
    expect(MenuService.recognises('whatsapp activity')).toBe(true);
    expect(MenuService.recognises('how do I use whatsapp?')).toBe(false);
    const h = build();
    h.activity.summary.mockRejectedValue(new Error('database is down'));
    await expect(h.service.handle(link, 'whatsapp activity')).resolves.toEqual({ reply: { body: expect.stringContaining('could not do that right now') } });
  });
});

describe('MenuService: Fill in', () => {
  it('the Fill in button (or the word typed) opens the form for the draft waiting in this chat, the one named when there is a number', async () => {
    const h = build();
    await expect(h.service.handle(link, 'fill #12', 'conv-9')).resolves.toEqual({ reply: { body: 'fill form' } });
    expect(h.fill.openForPending).toHaveBeenCalledWith(link, expect.objectContaining({ id: 'u1' }), 'conv-9', 12);
    await h.service.handle(link, 'Fill in', 'conv-9');
    expect(h.fill.openForPending).toHaveBeenLastCalledWith(link, expect.anything(), 'conv-9', undefined);
  });

  it('is recognised only as the whole message, and needs a chat', async () => {
    expect(MenuService.recognises('fill #12')).toBe(true);
    expect(MenuService.recognises('fill')).toBe(true);
    expect(MenuService.recognises('fill the order with rice')).toBe(false);
    const h = build();
    await expect(h.service.handle(link, 'fill #12')).resolves.toBeNull();
    expect(h.fill.openForPending).not.toHaveBeenCalled();
  });
});

