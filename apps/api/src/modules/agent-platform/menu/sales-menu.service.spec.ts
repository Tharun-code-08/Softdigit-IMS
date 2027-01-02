import { NotFoundException } from '@nestjs/common';
import { SalesMenuService, type SalesViewer } from './sales-menu.service';

const link = { id: 'link1', companyId: 'c1', userId: 'u1' } as never;
const user = { id: 'u1', role: 'OWNER', companyId: 'c1', shopId: 's1', tenantShopIds: ['s1'], permissions: ['shop:write'] } as never;
const SO1 = '3f2b8f0e-6c1a-4d3e-9a55-1d2b3c4d5e91';
const SO2 = '3f2b8f0e-6c1a-4d3e-9a55-1d2b3c4d5e92';
const order = (id: string, soNumber: string, customer = 'Kumar Stores', totalValue = 12400) => ({ id, soNumber, totalValue, orderDate: new Date('2026-12-10T00:00:00Z'), customer: { customerName: customer } });

function build(options: { orders?: unknown[]; tools?: string[]; moduleOn?: boolean; canRead?: boolean; invoice?: unknown; invoiceError?: Error; found?: unknown[]; draft?: unknown; user?: unknown } = {}) {
  const prisma = { salesOrderHeader: { findMany: jest.fn().mockResolvedValue(options.orders ?? []) } };
  const invoices = { get: options.invoiceError ? jest.fn().mockRejectedValue(options.invoiceError) : jest.fn().mockResolvedValue(options.invoice) };
  const finder = { find: jest.fn().mockResolvedValue({ items: options.found ?? [], total: (options.found ?? []).length }) };
  const pdfs = { canRead: jest.fn().mockReturnValue(options.canRead ?? true) };
  const modules = { isEnabled: jest.fn().mockResolvedValue(options.moduleOn ?? true) };
  const draft = options.draft ?? { task_number: 41, summary: '💳 *Invoice draft*' };
  const invoiceTools = { draftInvoiceFromForm: jest.fn().mockResolvedValue(draft) };
  const salesTools = { draftConfirmSalesOrder: jest.fn().mockResolvedValue(options.draft ?? { task_number: 42, summary: '✔️ *Confirm sales order*' }) };
  const service = new SalesMenuService(prisma as never, invoices as never, finder as never, pdfs as never, modules as never, invoiceTools as never, salesTools as never);
  const who = (over: Partial<SalesViewer> = {}): SalesViewer => ({ link, user: (options.user ?? user) as never, tools: new Set(options.tools ?? ['create_invoice', 'confirm_sales_order']), conversationId: 'conv-9', ...over });
  return { service, who, prisma, invoices, finder, pdfs, modules, invoiceTools, salesTools };
}

describe('SalesMenuService: invoicing a sales order', () => {
  it('one confirmed order ready to invoice is drafted at once, as this person, with Approve and Cancel', async () => {
    const h = build({ orders: [order(SO1, 'SO-00042')] });
    const reply = await h.service.invoiceOrders(h.who());
    expect(h.invoiceTools.draftInvoiceFromForm).toHaveBeenCalledWith(expect.objectContaining({ user, companyId: 'c1', conversationId: 'conv-9', linkId: 'link1' }), { sales_order_id: SO1 });
    expect(reply).toMatchObject({ body: '💳 *Invoice draft*', buttons: [{ id: 'approve #41' }, { id: 'cancel #41' }] });
  });

  it('asks only for orders the invoice service would accept, in the person’s own shops', async () => {
    const h = build({ orders: [order(SO1, 'SO-00042')] });
    await h.service.invoiceOrders(h.who());
    const where = h.prisma.salesOrderHeader.findMany.mock.calls[0][0].where;
    expect(where).toMatchObject({ shopId: { in: ['s1'] }, status: { in: ['CONFIRMED', 'FULFILLED', 'CLOSED'] }, invoices: { none: { status: { not: 'VOID' } } }, deliveryNotes: { none: { status: 'POSTED' } } });
  });

  it('several are listed to pick from, newest first, with the way back; a tap drafts the one picked', async () => {
    const h = build({ orders: [order(SO1, 'SO-00042'), order(SO2, 'SO-00041', 'Selvi Mart', 800)] });
    const reply = await h.service.invoiceOrders(h.who());
    expect(h.invoiceTools.draftInvoiceFromForm).not.toHaveBeenCalled();
    expect(reply.list!.rows).toEqual([
      { id: `i:${SO1}`, title: 'SO-00042', description: 'Kumar Stores · ₹12,400 · 10 Dec 2026' },
      { id: `i:${SO2}`, title: 'SO-00041', description: 'Selvi Mart · ₹800 · 10 Dec 2026' },
      expect.objectContaining({ id: 'm:main' }),
    ]);
    h.prisma.salesOrderHeader.findMany.mockResolvedValue([order(SO2, 'SO-00041')]);
    await h.service.draftInvoice(h.who(), SO2);
    expect(h.prisma.salesOrderHeader.findMany.mock.calls[1][0].where).toMatchObject({ id: SO2 });
    expect(h.invoiceTools.draftInvoiceFromForm).toHaveBeenCalledWith(expect.anything(), { sales_order_id: SO2 });
  });

  it('a typed number matches that order, not one that merely contains it', async () => {
    const h = build({ orders: [order(SO1, 'SO-00142'), order(SO2, 'SO-00042')] });
    await h.service.invoiceOrders(h.who(), '42');
    expect(h.invoiceTools.draftInvoiceFromForm).toHaveBeenCalledWith(expect.anything(), { sales_order_id: SO2 });
    const none = build({ orders: [order(SO1, 'SO-00142')] });
    expect((await none.service.invoiceOrders(none.who(), '42')).body).toContain('couldn’t find a confirmed sales order 42');
  });

  it('a typed number finds its order in a series that carries the year, and lists it when two years have it', async () => {
    const one = build({ orders: [order(SO1, 'SO-2026-00142'), order(SO2, 'SO-2026-00042')] });
    await one.service.invoiceOrders(one.who(), '42');
    expect(one.invoiceTools.draftInvoiceFromForm).toHaveBeenCalledWith(expect.anything(), { sales_order_id: SO2 });
    for (const act of ['invoiceOrders', 'confirmOrders'] as const) {
      const two = build({ orders: [order(SO1, 'SO-2027-00042'), order(SO2, 'SO-2026-00042')] });
      const reply = await two.service[act](two.who(), '42');
      expect(reply.list!.rows.map((row) => row.title)).toEqual(expect.arrayContaining(['SO-2027-00042', 'SO-2026-00042']));
      expect(two.invoiceTools.draftInvoiceFromForm).not.toHaveBeenCalled();
      expect(two.salesTools.draftConfirmSalesOrder).not.toHaveBeenCalled();
    }
  });

  it('says when nothing is ready, and an order that stopped being ready between the list and the tap', async () => {
    const h = build();
    expect((await h.service.invoiceOrders(h.who())).body).toContain('No confirmed sales order is waiting');
    expect((await h.service.draftInvoice(h.who(), SO1)).body).toContain('not ready to invoice any more');
    expect(h.invoiceTools.draftInvoiceFromForm).not.toHaveBeenCalled();
  });

  it('a person who may not create invoices, or a workspace with the module off, is told and nothing is read', async () => {
    for (const options of [{ tools: ['check_stock'] }, { moduleOn: false }]) {
      const h = build({ ...options, orders: [order(SO1, 'SO-1')] });
      expect((await h.service.invoiceOrders(h.who())).body).toContain('may not create invoices');
      expect((await h.service.draftInvoice(h.who(), SO1)).body).toContain('may not create invoices');
      expect(h.prisma.salesOrderHeader.findMany).not.toHaveBeenCalled();
      expect(h.invoiceTools.draftInvoiceFromForm).not.toHaveBeenCalled();
    }
  });

  it('the tool’s own refusal is said in a line, and no chat means no draft', async () => {
    const h = build({ orders: [order(SO1, 'SO-1')], draft: { clarify: 'Sales order SO-1 is DRAFT and cannot be invoiced.' } });
    expect(await h.service.draftInvoice(h.who(), SO1)).toEqual({ body: 'Sales order SO-1 is DRAFT and cannot be invoiced.' });
    const bare = build({ orders: [order(SO1, 'SO-1')] });
    expect((await bare.service.draftInvoice(bare.who({ conversationId: undefined }), SO1)).body).toContain('can’t do that here');
    expect(bare.invoiceTools.draftInvoiceFromForm).not.toHaveBeenCalled();
  });

  it('a person with no shops sees nothing', async () => {
    const h = build({ user: { ...(user as object), shopId: undefined, tenantShopIds: [], role: 'VIEWER' } });
    expect((await h.service.invoiceOrders(h.who())).body).toContain('No confirmed sales order');
    expect(h.prisma.salesOrderHeader.findMany).not.toHaveBeenCalled();
  });
});

describe('SalesMenuService: confirming a draft sales order', () => {
  it('drafts the confirmation of the one draft order, as this person', async () => {
    const h = build({ orders: [order(SO1, 'SO-00007')] });
    const reply = await h.service.confirmOrders(h.who());
    expect(h.prisma.salesOrderHeader.findMany.mock.calls[0][0].where).toMatchObject({ shopId: { in: ['s1'] }, status: 'DRAFT' });
    expect(h.salesTools.draftConfirmSalesOrder).toHaveBeenCalledWith(expect.objectContaining({ conversationId: 'conv-9' }), { so_id: SO1 });
    expect(reply).toMatchObject({ buttons: [{ id: 'approve #42' }, { id: 'cancel #42' }] });
  });

  it('lists several drafts with c: ids, and says when none is waiting or the number is not a draft', async () => {
    const h = build({ orders: [order(SO1, 'SO-7'), order(SO2, 'SO-8')] });
    expect((await h.service.confirmOrders(h.who())).list!.rows.map((r) => r.id)).toEqual([`c:${SO1}`, `c:${SO2}`, 'm:main']);
    const none = build();
    expect((await none.service.confirmOrders(none.who())).body).toContain('No sales order is waiting to be confirmed');
    expect((await none.service.confirmOrders(none.who(), '7')).body).toContain('couldn’t find a draft sales order 7');
    expect((await none.service.draftConfirm(none.who(), SO1)).body).toContain('not a draft any more');
  });

  it('a person who may not confirm is told', async () => {
    const h = build({ tools: ['create_invoice'], orders: [order(SO1, 'SO-7')] });
    expect((await h.service.confirmOrders(h.who())).body).toContain('may not confirm sales orders');
    expect((await h.service.draftConfirm(h.who(), SO1)).body).toContain('may not confirm sales orders');
    expect(h.prisma.salesOrderHeader.findMany).not.toHaveBeenCalled();
  });
});

describe('SalesMenuService: payment status (read only)', () => {
  const invoice = (over: Record<string, unknown> = {}) => ({
    id: 'inv-1', invoiceNumber: 'INV-00042', status: 'PARTIALLY_PAID', totalValue: '12400.00', paidValue: '5000.00', creditedValue: '0', dueDate: new Date('2026-12-10T00:00:00Z'), invoiceDate: new Date('2026-11-10T00:00:00Z'), customer: { customerName: 'Kumar Stores' },
    payments: [
      { receiptNumber: 'PR-00011', receiptDate: new Date('2026-11-20T00:00:00Z'), amount: '2000.00', method: 'Cash', reference: null, reversedAt: null },
      { receiptNumber: 'PR-00012', receiptDate: new Date('2026-12-01T00:00:00Z'), amount: '3000.00', method: 'UPI', reference: 'UTR123', reversedAt: null },
      { receiptNumber: 'PR-00013', receiptDate: new Date('2026-12-02T00:00:00Z'), amount: '999.00', method: 'Cash', reference: null, reversedAt: new Date('2026-12-03T00:00:00Z') },
    ],
    ...over,
  });

  it('says what the invoice was, what is paid and due, how late, and the payments newest first, leaving out a reversed one', async () => {
    const h = build({ invoice: invoice() });
    const reply = await h.service.statusOf(h.who(), 'inv-1');
    expect(h.invoices.get).toHaveBeenCalledWith(user, 'inv-1');
    const lines = reply.body.split('\n');
    expect(lines[0]).toBe('🧾 *INV-00042* · Kumar Stores');
    expect(lines).toContain('Status: Partly paid');
    expect(lines).toContain('Total ₹12,400 · Paid ₹5,000 · Due ₹7,400');
    expect(reply.body).toMatch(/Due date: 10 Dec 2026 \(overdue by \d+ days?\)/);
    expect(reply.body).toContain('Payments (2):');
    expect(reply.body.indexOf('PR-00012')).toBeLessThan(reply.body.indexOf('PR-00011'));
    expect(reply.body).toContain('• 1 Dec 2026 · ₹3,000 · UPI · UTR123 · PR-00012');
    expect(reply.body).not.toContain('PR-00013');
  });

  it('statusText: overdue days, due today, not yet due, credits, and a paid invoice has no due date line', () => {
    const h = build();
    const text = (over: Record<string, unknown>, today: string) => h.service.statusText(invoice(over) as never, today);
    expect(text({}, '2026-12-13')).toContain('Due date: 10 Dec 2026 (overdue by 3 days)');
    expect(text({}, '2026-12-11')).toContain('(overdue by 1 day)');
    expect(text({}, '2026-12-10')).toContain('(due today)');
    expect(text({}, '2026-12-01')).toMatch(/Due date: 10 Dec 2026\n/);
    expect(text({ creditedValue: '400.00' }, '2026-12-01')).toContain('Total ₹12,400 · Paid ₹5,000 · Credited ₹400 · Due ₹7,000');
    const paid = text({ status: 'PAID', paidValue: '12400.00' }, '2027-01-01');
    expect(paid).toContain('Status: Paid in full');
    expect(paid).toContain('Due ₹0');
    expect(paid).not.toContain('Due date');
  });

  it('an invoice with no payments says so, and more than five show the latest five', () => {
    const h = build();
    expect(h.service.statusText(invoice({ payments: [], status: 'ISSUED', paidValue: '0' }) as never, '2026-12-01')).toContain('No payment received yet.');
    expect(h.service.statusText(invoice({ payments: [], status: 'VOID' }) as never, '2026-12-01')).toContain('No payments.');
    const many = Array.from({ length: 7 }, (_, i) => ({ receiptNumber: `PR-${i}`, receiptDate: new Date(Date.UTC(2026, 10, i + 1)), amount: '100', method: null, reference: null, reversedAt: null }));
    const out = h.service.statusText(invoice({ payments: many }) as never, '2026-12-01');
    expect(out).toContain('Payments (7):');
    expect(out).toContain('…and 2 earlier.');
    expect(out.match(/• /g)).toHaveLength(5);
  });

  it('read access and the module are checked, and an invoice that is gone is said in a line', async () => {
    const no = build({ canRead: false, invoice: invoice() });
    expect((await no.service.statusOf(no.who(), 'inv-1')).body).toContain('may not open invoices');
    const off = build({ moduleOn: false, invoice: invoice() });
    expect((await off.service.statusOf(off.who(), 'inv-1')).body).toContain('may not open invoices');
    expect(no.invoices.get).not.toHaveBeenCalled();
    const gone = build({ invoiceError: new NotFoundException() });
    expect((await gone.service.statusOf(gone.who(), 'inv-1')).body).toContain('couldn’t find that invoice any more');
    const broken = build({ invoiceError: new Error('database is down') });
    await expect(broken.service.statusOf(broken.who(), 'inv-1')).rejects.toThrow('database is down');
  });

  it('by number: one match is the status, several are listed to pick from, none is said', async () => {
    const found = (n: string, id: string) => ({ kind: 'invoice', id, number: n, party: 'Kumar Stores', total: 1000, due: 1000, date: null, status: 'ISSUED' });
    const one = build({ found: [found('INV-00042', 'inv-1')], invoice: invoice() });
    expect((await one.service.paymentStatusByNumber(one.who(), '42')).body).toContain('INV-00042');
    expect(one.finder.find).toHaveBeenCalledWith(user, { kind: 'invoice', number: '42', latest: false, outstanding: false }, 9);
    const two = build({ found: [found('INV-00042', 'a'), found('INV-A-42', 'b')] });
    expect((await two.service.paymentStatusByNumber(two.who(), '42')).list!.rows.map((r) => r.id)).toEqual(['s:a', 's:b', 'm:main']);
    expect((await build().service.paymentStatusByNumber(build().who(), '42')).body).toContain('couldn’t find invoice 42');
  });
});
