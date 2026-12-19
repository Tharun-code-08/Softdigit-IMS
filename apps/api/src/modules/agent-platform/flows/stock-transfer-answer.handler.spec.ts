import { StockTransferAnswerHandler } from './stock-transfer-answer.handler';

const link = { id: 'link1', companyId: 'c1', userId: 'u1' } as never;
const conversation = { id: 'conv1' } as never;
const user = { id: 'u1', role: 'OWNER', companyId: 'c1', shopId: 's1', tenantShopIds: ['s1', 's2'], permissions: ['stock_transfer:create'] } as never;
const session = (ctx: unknown = { warehouses: ['s1', 's2'] }) => ({ id: 'sess1', flowKey: 'stock_transfer', context: ctx }) as never;
const good = { from_warehouse: 's1', to_warehouse: 's2', items: 'Basmati rice 5kg, 20 bags\nSugar 50kg, 3', notes: 'for the shop' };

function build(options: { mayCreate?: boolean; shop?: (id: string) => unknown; draft?: unknown; throws?: Error; reopen?: unknown } = {}) {
  const prisma = { shop: { findFirst: jest.fn(async ({ where }: { where: { id: string } }) => (options.shop ? options.shop(where.id) : { id: where.id })) } };
  const transfers = { draftTransferFromForm: options.throws ? jest.fn().mockRejectedValue(options.throws) : jest.fn().mockResolvedValue(options.draft ?? { task_number: 51, summary: '🔄 *Stock transfer draft*' }) };
  const form = {
    mayCreate: jest.fn().mockResolvedValue(options.mayCreate ?? true),
    open: jest.fn().mockResolvedValue(options.reopen === undefined ? { body: 'again', flow: { flowKey: 'stock_transfer', flowId: '1', token: 'tok2', cta: 'Stock transfer', screen: 'STOCK_TRANSFER', data: { init_items: 'x' } } } : options.reopen),
  };
  const forms = { register: jest.fn(), registerOpener: jest.fn() };
  const handler = new StockTransferAnswerHandler(prisma as never, transfers as never, form as never, forms as never);
  const run = (answer: Record<string, unknown>, sess: unknown = session()) => handler.handle({ link, conversation, session: sess, answer, user } as never);
  return { handler, run, prisma, transfers, form, forms };
}

describe('StockTransferAnswerHandler: a good answer becomes the transfer draft, never a transfer', () => {
  it('drafts it between the two warehouses with the lines as names and quantities, and offers Approve and Cancel', async () => {
    const h = build();
    const reply = await h.run(good);
    expect(h.transfers.draftTransferFromForm).toHaveBeenCalledWith(expect.objectContaining({ user, companyId: 'c1', conversationId: 'conv1', linkId: 'link1' }), {
      from_shop_id: 's1', to_shop_id: 's2', notes: 'for the shop',
      items: [{ product_query: 'Basmati rice 5kg', quantity: 20, uom: 'bags' }, { product_query: 'Sugar 50kg', quantity: 3 }],
    });
    expect(reply).toMatchObject({ body: '🔄 *Stock transfer draft*', buttons: [{ id: 'approve #51' }, { id: 'cancel #51' }], prompt: 'Task #51: approve it?' });
  });

  it('reads both warehouses again as ones this person may act in, active, in their company', async () => {
    const h = build();
    await h.run(good);
    expect(h.prisma.shop.findFirst).toHaveBeenCalledWith({ where: { id: 's1', companyId: 'c1', isActive: true }, select: { id: true } });
    expect(h.prisma.shop.findFirst).toHaveBeenCalledWith({ where: { id: 's2', companyId: 'c1', isActive: true }, select: { id: true } });
  });

  it('a warehouse the person may no longer use, or that is gone, is refused and the form opens again without it', async () => {
    const outside = build();
    const reply = await outside.run({ ...good, to_warehouse: 's9' }, session({ warehouses: ['s1', 's9'] }));
    expect(reply.body).toContain('not available to you');
    expect(outside.transfers.draftTransferFromForm).not.toHaveBeenCalled();
    expect(outside.form.open).toHaveBeenCalledWith(link, user, 'conv1', expect.objectContaining({ fromId: 's1', items: good.items }));
    expect(outside.form.open.mock.calls[0][3].toId).toBeUndefined();
    const gone = build({ shop: (id) => (id === 's1' ? null : { id }) });
    await gone.run(good);
    expect(gone.form.open.mock.calls[0][3].fromId).toBeUndefined();
  });

  it('an unclear product is said in the person’s terms, naming the candidates, and the form opens again with the items as typed', async () => {
    const h = build({ draft: { clarify: 'Multiple products match "rice". Ask the user which one they mean.', candidates: [{ id: 'p1', productCode: 'R1', description: 'Rice 5kg' }, { id: 'p2', productCode: 'R2', description: 'Rice 1kg' }] } });
    const reply = await h.run(good);
    expect(reply.body).toContain('Multiple products match "rice". Type the exact name or code: R1 Rice 5kg; R2 Rice 1kg.');
    expect(reply.body).not.toContain('Ask the user');
    expect(reply).toMatchObject({ flow: { token: 'tok2' } });
    expect(h.form.open).toHaveBeenCalledWith(link, user, 'conv1', { fromId: 's1', toId: 's2', items: good.items, notes: 'for the shop' });
  });

  it('says every problem in the answer and opens the form again with the rest kept', async () => {
    const h = build();
    const reply = await h.run({ from_warehouse: 's1', to_warehouse: 's1', items: 'Sugar', notes: '' });
    expect(reply.body).toContain('• The two warehouses must be different.');
    expect(reply.body).toContain('• Line 1 (Sugar): give a quantity above zero');
    expect(h.transfers.draftTransferFromForm).not.toHaveBeenCalled();
  });

  it('says where to start when the form cannot be opened again, and says when the list was cut', async () => {
    expect((await build({ reopen: null }).run({ ...good, items: '' })).body).toContain('Inventory, then Transfer stock');
    const many = Array.from({ length: 205 }, (_, i) => `I${i},1`).join('\n').slice(0, 4_900);
    expect((await build().run({ ...good, items: many })).body).toContain('Only the first 200 lines were read');
  });
});

describe('StockTransferAnswerHandler: who may, and what goes wrong', () => {
  it('permission and the module are checked now, not when the form was sent', async () => {
    const h = build({ mayCreate: false });
    await expect(h.run(good)).resolves.toEqual({ body: expect.stringContaining('may not create stock transfers') });
    expect(h.prisma.shop.findFirst).not.toHaveBeenCalled();
  });

  it('a refusal the person can act on is said, any other failure goes to the dispatcher, and an empty result is a line', async () => {
    expect((await build({ throws: new Error('transfer_date cannot be in the future') }).run(good)).body).toContain('I couldn’t make that transfer. transfer_date cannot be in the future');
    await expect(build({ throws: new Error('database is down') }).run(good)).rejects.toThrow('database is down');
    expect((await build({ draft: {} }).run(good)).body).toContain('could not prepare that transfer');
  });

  it('registers itself and its opener under its form key', () => {
    const h = build();
    h.handler.onModuleInit();
    expect(h.forms.register).toHaveBeenCalledWith(h.handler);
    expect(h.forms.registerOpener).toHaveBeenCalledWith('stock_transfer', expect.any(Function));
  });
});
