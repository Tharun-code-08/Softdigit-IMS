import { MenuService } from './menu.service';
import type { FoundDocument } from './document-finder.service';

const link = { id: 'link1', companyId: 'c1', userId: 'u1' } as never;
const ID = '3f2b8f0e-6c1a-4d3e-9a55-1d2b3c4d5e6f';

const ALL_TOOLS = ['check_stock', 'create_product', 'low_stock', 'create_purchase_order', 'reorder_advice', 'create_goods_receipt', 'create_sales_order', 'top_selling', 'create_invoice', 'list_invoices', 'create_stock_transfer', 'write_off_stock', 'sales_overview'];

const invoiceDoc = (over: Partial<FoundDocument> = {}): FoundDocument => ({ kind: 'invoice', id: ID, number: 'INV-00042', party: 'Kumar Stores', total: 12400, due: 5000, date: new Date('2026-12-10T00:00:00Z'), status: 'ISSUED', ...over });

function build(options: { tools?: string[]; role?: string; permissions?: string[]; canRead?: (kind: string) => boolean; moduleOn?: boolean; user?: unknown; form?: unknown } = {}) {
  const user = options.user === undefined ? { id: 'u1', role: options.role ?? 'OWNER', companyId: 'c1', shopId: 's1', permissions: options.permissions ?? [] } : options.user;
  const links = { buildRequestUser: jest.fn().mockResolvedValue(user) };
  const settings = { forCompany: jest.fn().mockResolvedValue({ featureFlags: { stock: true, sales: true, purchase: true } }) };
  const registry = { listFor: jest.fn().mockReturnValue((options.tools ?? ALL_TOOLS).map((name) => ({ name }))) };
  const pdfs = { canRead: jest.fn((_u: unknown, kind: string) => (options.canRead ? options.canRead(kind) : true)) };
  const modules = { isEnabled: jest.fn().mockResolvedValue(options.moduleOn ?? true) };
  const finder = { find: jest.fn().mockResolvedValue({ items: [invoiceDoc()], total: 1 }), byId: jest.fn().mockResolvedValue(invoiceDoc()) };
  const addProductForm = { open: jest.fn().mockResolvedValue(options.form === undefined ? { body: 'form body', flow: { flowKey: 'add_product', flowId: '1', token: 't', cta: 'Add product', screen: 'ADD_PRODUCT', data: { a: 1 } } } : options.form) };
  const service = new MenuService(links as never, settings as never, registry as never, pdfs as never, modules as never, finder as never, addProductForm as never);
  return { service, links, settings, registry, pdfs, modules, finder, addProductForm };
}

const rowsOf = (outcome: Awaited<ReturnType<MenuService['handle']>>) => {
  if (!outcome || !('reply' in outcome)) throw new Error('expected a reply');
  return outcome.reply.list!.rows;
};

describe('MenuService.recognises', () => {
  it('is true for our ids and clear document requests, with no lookups', () => {
    for (const text of ['m:main', 'a:reports.snapshot', `d:invoice:${ID}`, 'send invoice 42', 'get the last PO']) expect(MenuService.recognises(text)).toBe(true);
    for (const text of ['hi', 'stock of sugar', 'how many invoices are overdue?', 'approve #3', 'snapshot']) expect(MenuService.recognises(text)).toBe(false);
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
    expect(rows.map((r) => r.id)).toEqual(['a:invoices.create', 'a:invoices.last', 'a:invoices.recent', 'a:invoices.outstanding', 'a:invoices.overdue', 'm:main']);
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
    expect(h.addProductForm.open).toHaveBeenCalledWith(link, expect.objectContaining({ id: 'u1' }), 'conv-9');
  });

  it('"Add a product" carries on in chat, as before, when the form cannot be offered (not set up, not allowed, module off)', async () => {
    const h = build({ form: null });
    await expect(h.service.handle(link, 'a:products.add', 'conv-9')).resolves.toEqual({ rewrite: 'I want to add a new product.' });
  });

  it('"Add a product" without a chat to answer in carries on in chat too', async () => {
    const h = build();
    await expect(h.service.handle(link, 'a:products.add')).resolves.toEqual({ rewrite: 'I want to add a new product.' });
    expect(h.addProductForm.open).not.toHaveBeenCalled();
  });

  it('"Add a product" is still hidden from someone who may not add products', async () => {
    const h = build({ role: 'VIEWER', tools: ['check_stock'] });
    await expect(h.service.handle(link, 'a:products.add', 'conv-9')).resolves.toEqual({ reply: { body: expect.stringContaining('nothing in this part') } });
    expect(h.addProductForm.open).not.toHaveBeenCalled();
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
