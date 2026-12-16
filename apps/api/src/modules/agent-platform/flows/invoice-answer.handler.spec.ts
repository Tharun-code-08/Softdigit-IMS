import { InvoiceAnswerHandler } from './invoice-answer.handler';

const link = { id: 'link1', companyId: 'c1', userId: 'u1' } as never;
const conversation = { id: 'conv1' } as never;
const user = { id: 'u1', role: 'OWNER', companyId: 'c1', shopId: 's1', tenantShopIds: ['s1', 's2'], permissions: ['shop:write'] } as never;
const session = (ctx: unknown = { customers: ['cu-1'] }) => ({ id: 'sess1', flowKey: 'invoice', context: ctx }) as never;
const good = { customer: 'cu-1', total: '12400', due_date: '', remarks: 'Net 15' };

function build(options: { mayCreate?: boolean; customer?: unknown; draft?: unknown; throws?: Error; reopen?: unknown } = {}) {
  const prisma = { customer: { findFirst: jest.fn().mockResolvedValue(options.customer === undefined ? { id: 'cu-1', shopId: 's2' } : options.customer) } };
  const invoices = { draftInvoiceFromForm: options.throws ? jest.fn().mockRejectedValue(options.throws) : jest.fn().mockResolvedValue(options.draft ?? { task_number: 41, summary: '💳 *Invoice draft*\n⚠️ Approving ISSUES this invoice' }) };
  const form = {
    mayCreate: jest.fn().mockResolvedValue(options.mayCreate ?? true),
    open: jest.fn().mockResolvedValue(options.reopen === undefined ? { body: 'again', flow: { flowKey: 'invoice', flowId: '1', token: 'tok2', cta: 'New invoice', screen: 'INVOICE', data: { init_total: 'x' } } } : options.reopen),
  };
  const forms = { register: jest.fn(), registerOpener: jest.fn() };
  const handler = new InvoiceAnswerHandler(prisma as never, invoices as never, form as never, forms as never);
  const run = (answer: Record<string, unknown>, sess: unknown = session()) => handler.handle({ link, conversation, session: sess, answer, user } as never);
  return { handler, run, prisma, invoices, form, forms };
}

describe('InvoiceAnswerHandler: a good answer becomes the invoice draft, never an invoice', () => {
  it('drafts it for the stored customer in that customer’s warehouse, with the total and remarks, and offers Approve and Cancel', async () => {
    const h = build();
    const reply = await h.run(good);
    expect(h.invoices.draftInvoiceFromForm).toHaveBeenCalledWith(expect.objectContaining({ user, companyId: 'c1', conversationId: 'conv1', linkId: 'link1' }), { customer_id: 'cu-1', shop_id: 's2', total_value: 12400, remarks: 'Net 15' });
    expect(reply).toMatchObject({ body: expect.stringContaining('Approving ISSUES'), buttons: [{ id: 'approve #41' }, { id: 'cancel #41' }], prompt: 'Task #41: approve it?' });
  });

  it('passes a due date as an ISO date, and leaves it out when blank', async () => {
    const h = build();
    await h.run({ ...good, due_date: '31/12/2099', remarks: '' });
    expect(h.invoices.draftInvoiceFromForm.mock.calls[0][1]).toEqual({ customer_id: 'cu-1', shop_id: 's2', total_value: 12400, due_date: '2099-12-31' });
  });

  it('reads the customer by id as an active customer of a shop this person may act in, in their company', async () => {
    const h = build();
    await h.run(good);
    expect(h.prisma.customer.findFirst).toHaveBeenCalledWith({ where: { id: 'cu-1', isActive: true, shopId: { in: ['s1', 's2'] }, shop: { companyId: 'c1', isActive: true } }, select: { id: true, shopId: true } });
  });

  it('the warehouse is the customer’s, whatever the form said', async () => {
    const h = build();
    await h.run({ ...good, shop_id: 'sX', warehouse: 'sY' });
    expect(h.invoices.draftInvoiceFromForm.mock.calls[0][1]).toMatchObject({ shop_id: 's2' });
    expect(JSON.stringify(h.invoices.draftInvoiceFromForm.mock.calls)).not.toContain('sX');
  });
});

describe('InvoiceAnswerHandler: the database has the last word', () => {
  it('a customer that is gone, inactive, or in a shop the person may not use is refused; the form opens again with the rest kept', async () => {
    const h = build({ customer: null });
    const reply = await h.run(good);
    expect(h.invoices.draftInvoiceFromForm).not.toHaveBeenCalled();
    expect(reply.body).toContain('That customer is not available');
    expect(reply).toMatchObject({ flow: { flowKey: 'invoice', token: 'tok2' } });
    expect(h.form.open).toHaveBeenCalledWith(link, user, 'conv1', { total: '12400', remarks: 'Net 15' });
  });

  it('says every problem and opens the form again with the other answers kept', async () => {
    const h = build();
    const reply = await h.run({ customer: 'zzz', total: 'lots', due_date: '', remarks: 'by van' });
    expect(reply.body).toContain('• Choose a customer from the list.');
    expect(reply.body).toContain('• Type the total as an amount above zero');
    expect(h.form.open).toHaveBeenCalledWith(link, user, 'conv1', expect.objectContaining({ total: 'lots', remarks: 'by van' }));
    expect(h.invoices.draftInvoiceFromForm).not.toHaveBeenCalled();
  });

  it('when the form cannot be opened again it says where to start', async () => {
    const reply = await build({ reopen: null }).run({ ...good, total: '' });
    expect(reply.body).toContain('Invoices, then Invoice a customer');
    expect(reply).not.toHaveProperty('flow');
  });
});

describe('InvoiceAnswerHandler: who may, and what goes wrong', () => {
  it('permission and the module are checked now, not when the form was sent', async () => {
    const h = build({ mayCreate: false });
    await expect(h.run(good)).resolves.toEqual({ body: expect.stringContaining('may not create invoices') });
    expect(h.prisma.customer.findFirst).not.toHaveBeenCalled();
  });

  it('the tool’s own refusal is said in a line, a refusal the person can act on too, and any other failure goes to the dispatcher', async () => {
    expect(await build({ draft: { clarify: 'No customer matches.' } }).run(good)).toEqual({ body: 'No customer matches.' });
    expect((await build({ throws: new Error('due_date cannot be before the invoice date') }).run(good)).body).toContain('I couldn’t make that invoice. due_date cannot be before the invoice date');
    await expect(build({ throws: new Error('database is down') }).run(good)).rejects.toThrow('database is down');
    expect((await build({ draft: {} }).run(good)).body).toContain('could not prepare that invoice');
  });

  it('registers itself and its opener under its form key', () => {
    const h = build();
    h.handler.onModuleInit();
    expect(h.forms.register).toHaveBeenCalledWith(h.handler);
    expect(h.forms.registerOpener).toHaveBeenCalledWith('invoice', expect.any(Function));
    expect(h.handler.key).toBe('invoice');
  });
});
