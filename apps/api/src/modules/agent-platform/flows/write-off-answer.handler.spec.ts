import { WriteOffAnswerHandler } from './write-off-answer.handler';

const link = { id: 'link1', companyId: 'c1', userId: 'u1' } as never;
const conversation = { id: 'conv1' } as never;
const user = { id: 'u1', role: 'OWNER', companyId: 'c1', shopId: 's1', tenantShopIds: ['s1', 's2'], permissions: ['damage:create'] } as never;
const session = (ctx: unknown = { warehouses: ['s1', 's2'] }) => ({ id: 'sess1', flowKey: 'write_off', context: ctx }) as never;
const good = { warehouse: 's2', product: 'Basmati rice 5kg', quantity: '2', reason: 'damaged', remarks: 'dropped' };

function build(options: { mayCreate?: boolean; shop?: unknown; draft?: unknown; throws?: Error; reopen?: unknown } = {}) {
  const prisma = { shop: { findFirst: jest.fn().mockResolvedValue(options.shop === undefined ? { id: 's2' } : options.shop) } };
  const inventory = { draftWriteOffFromForm: options.throws ? jest.fn().mockRejectedValue(options.throws) : jest.fn().mockResolvedValue(options.draft ?? { task_number: 55, summary: '🗑️ *Stock write-off draft*\n⚠️ Approving POSTS this write-off' }) };
  const form = {
    mayCreate: jest.fn().mockReturnValue(options.mayCreate ?? true),
    open: jest.fn().mockResolvedValue(options.reopen === undefined ? { body: 'again', flow: { flowKey: 'write_off', flowId: '1', token: 'tok2', cta: 'Write off stock', screen: 'WRITE_OFF', data: { init_product: 'x' } } } : options.reopen),
  };
  const forms = { register: jest.fn(), registerOpener: jest.fn() };
  const handler = new WriteOffAnswerHandler(prisma as never, inventory as never, form as never, forms as never);
  const run = (answer: Record<string, unknown>, sess: unknown = session()) => handler.handle({ link, conversation, session: sess, answer, user } as never);
  return { handler, run, prisma, inventory, form, forms };
}

describe('WriteOffAnswerHandler: a good answer becomes the write-off draft, never a write-off', () => {
  it('drafts it for the product typed, in the chosen warehouse, with the reason, and offers Approve and Cancel', async () => {
    const h = build();
    const reply = await h.run(good);
    expect(h.inventory.draftWriteOffFromForm).toHaveBeenCalledWith(expect.objectContaining({ user, companyId: 'c1', conversationId: 'conv1', linkId: 'link1' }), { shop_id: 's2', product_query: 'Basmati rice 5kg', quantity: 2, reason: 'Damaged', remarks: 'dropped' });
    expect(reply).toMatchObject({ body: expect.stringContaining('Approving POSTS'), buttons: [{ id: 'approve #55' }, { id: 'cancel #55' }] });
  });

  it('"Other" sends the remarks as the reason, once', async () => {
    const h = build();
    await h.run({ ...good, reason: 'other', remarks: 'gift to a school' });
    expect(h.inventory.draftWriteOffFromForm.mock.calls[0][1]).toEqual({ shop_id: 's2', product_query: 'Basmati rice 5kg', quantity: 2, reason: 'gift to a school' });
  });

  it('reads the warehouse again as one this person may act in, active, in their company', async () => {
    const h = build();
    await h.run(good);
    expect(h.prisma.shop.findFirst).toHaveBeenCalledWith({ where: { id: 's2', companyId: 'c1', isActive: true }, select: { id: true } });
    const gone = build({ shop: null });
    const reply = await gone.run(good);
    expect(reply.body).toContain('not available to you');
    expect(gone.inventory.draftWriteOffFromForm).not.toHaveBeenCalled();
    expect(gone.form.open.mock.calls[0][3]).toMatchObject({ product: 'Basmati rice 5kg', quantity: '2', reasonId: 'damaged', remarks: 'dropped' });
    expect(gone.form.open.mock.calls[0][3].warehouseId).toBeUndefined();
  });

  it('an unclear product is said in the person’s terms and the form opens again with the rest kept', async () => {
    const h = build({ draft: { clarify: 'No product matches "rice". Ask the user for the exact product name or code.' } });
    const reply = await h.run(good);
    expect(reply.body).toContain('No product matches "rice".');
    expect(reply.body).not.toContain('Ask the user');
    expect(h.form.open).toHaveBeenCalledWith(link, user, 'conv1', expect.objectContaining({ warehouseId: 's2', product: 'Basmati rice 5kg', quantity: '2' }));
  });

  it('says every problem in the answer, and where to start when the form cannot open again', async () => {
    const reply = await build().run({ warehouse: 'wX', product: '', quantity: '0', reason: 'x', remarks: '' });
    expect(reply.body).toContain('• Choose a warehouse from the list.');
    expect(reply.body).toContain('• Type the product’s name or code.');
    expect((await build({ reopen: null }).run({ ...good, quantity: '' })).body).toContain('Inventory, then Write off stock');
  });
});

describe('WriteOffAnswerHandler: who may, and what goes wrong', () => {
  it('permission is checked now, not when the form was sent', async () => {
    const h = build({ mayCreate: false });
    await expect(h.run(good)).resolves.toEqual({ body: expect.stringContaining('may not write off stock') });
    expect(h.prisma.shop.findFirst).not.toHaveBeenCalled();
  });

  it('a refusal the person can act on is said, any other failure goes to the dispatcher, and an empty result is a line', async () => {
    expect((await build({ throws: new Error('quantity must be a positive number') }).run(good)).body).toContain('I couldn’t make that write-off. quantity must be a positive number');
    await expect(build({ throws: new Error('database is down') }).run(good)).rejects.toThrow('database is down');
    expect((await build({ draft: {} }).run(good)).body).toContain('could not prepare that write-off');
  });

  it('registers itself and its opener under its form key', () => {
    const h = build();
    h.handler.onModuleInit();
    expect(h.forms.register).toHaveBeenCalledWith(h.handler);
    expect(h.forms.registerOpener).toHaveBeenCalledWith('write_off', expect.any(Function));
  });
});
