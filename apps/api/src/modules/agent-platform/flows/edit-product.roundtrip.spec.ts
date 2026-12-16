import { EditProductAnswerHandler } from './edit-product-answer.handler';
import { EditProductFormService } from './edit-product-form.service';
import { FlowAnswerService } from './flow-answer.service';
import { FlowFormRegistry } from './flow-form';
import { parseFlowResponse } from './flow-response';
import { FlowSessionService } from './flow-session.service';

/**
 * Edit product from opening the form to the draft, with the real classes and only the database faked. The session is stored as
 * JSON, as the database does, so what the form remembers has to survive being saved.
 */
const phone = '919800000001';
const link = { id: 'link1', companyId: 'c1', userId: 'u1', phoneNumber: phone } as never;
const conversation = { id: 'conv1' } as never;
const user = { id: 'u1', role: 'OWNER', companyId: 'c1', shopId: 's1', tenantShopIds: ['s1'], permissions: ['product:write'] };

function build(initial = { sellingPrice: '450.00' }) {
  const rows: Array<Record<string, unknown>> = [];
  let live: Record<string, unknown> = { id: 'p1', description: 'Premium Basmati Rice 5kg', productCode: 'RICE0012', category: 'Rice & Grains', brand: 'India Gate', hsnCode: '10063010', sellingPrice: initial.sellingPrice, purchasePrice: '380.00', gstRate: '5.00', isActive: true };
  const db = {
    whatsAppFlowSession: {
      updateMany: jest.fn(async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
        const hit = rows.filter((r) => Object.entries(where).every(([k, v]) => (v && typeof v === 'object' && 'gt' in (v as object) ? (r[k] as Date) > (v as { gt: Date }).gt : r[k] === v)));
        hit.forEach((r) => Object.assign(r, data));
        return { count: hit.length };
      }),
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
        // What the database keeps: JSON, not the object that was passed.
        const row = { id: `sess-${rows.length + 1}`, status: 'OPEN', submittedAt: null, createdAt: new Date(), ...data, context: data.context === undefined ? null : JSON.parse(JSON.stringify(data.context)) };
        rows.push(row);
        return { id: row.id };
      }),
      findUnique: jest.fn(async ({ where }: { where: { tokenHash: string } }) => {
        const row = rows.find((r) => r.tokenHash === where.tokenHash);
        return row ? { ...row, userChannelLink: { phoneNumber: phone } } : null;
      }),
    },
    $transaction: jest.fn(async (ops: Promise<unknown>[]) => Promise.all(ops)),
  };
  const sessions = new FlowSessionService(db as never);
  const products = { get: jest.fn(async () => live) };
  const categories = { list: jest.fn().mockResolvedValue([{ name: 'General' }, { name: 'Rice & Grains' }]) };
  const modules = { isEnabled: jest.fn().mockResolvedValue(true) };
  const tools = { get: jest.fn().mockReturnValue({ requiredPermission: 'product:write' }) };
  jest.spyOn(require('../ai/tools/tool-registry').ToolRegistry, 'missingPermission').mockReturnValue(null);
  const config = { get: (k: string) => ({ WHATSAPP_FLOW_EDIT_PRODUCT_ID: '555' })[k] };
  const form = new EditProductFormService(products as never, categories as never, sessions, modules as never, tools as never, config as never);
  const catalog = { draftUpdateProduct: jest.fn().mockResolvedValue({ task_number: 52, summary: 'update draft' }) };
  const forms = new FlowFormRegistry();
  new EditProductAnswerHandler(products as never, catalog as never, form, forms).onModuleInit();
  const answers = new FlowAnswerService({ buildRequestUser: jest.fn().mockResolvedValue(user) } as never, forms);
  return { form, sessions, answers, catalog, setLive: (over: Record<string, unknown>) => (live = { ...live, ...over }), rows };
}

const unchanged = { name: 'Premium Basmati Rice 5kg', category: 'Rice & Grains', brand: 'India Gate', selling_price: '450', purchase_price: '380', gst_rate: '5', hsn_code: '10063010', status: 'active' };
const metaReply = (token: string, values: Record<string, unknown>) => JSON.stringify({ flow_token: token, ...values });

async function answer(h: ReturnType<typeof build>, token: string, values: Record<string, unknown>) {
  const response = parseFlowResponse(metaReply(token, values))!;
  const taken = await h.sessions.consume(response.token, phone);
  if (!taken.ok) throw new Error(`not taken: ${taken.reason}`);
  return h.answers.handle(link, conversation, taken.session, response.answer);
}

afterEach(() => jest.restoreAllMocks());

describe('Edit product: from opening the form to the update draft', () => {
  it('works end to end: the product and what the person saw survive being saved, and only the change is drafted', async () => {
    const h = build();
    const opened = await h.form.open(link, user as never, 'conv1', 'p1');
    const flow = opened!.flow!;
    expect(h.rows[0]).toMatchObject({ flowKey: 'edit_product', status: 'OPEN' });
    expect(h.rows[0]!.context).toMatchObject({ productId: 'p1', before: { sellingPrice: 450, gstRate: 5, active: true } });

    const reply = await answer(h, flow.token, { ...unchanged, selling_price: '470' });
    expect(h.catalog.draftUpdateProduct.mock.calls[0][1]).toEqual({ product_id: 'p1', selling_price: 470 });
    expect(reply).toMatchObject({ body: 'update draft', buttons: [{ id: 'approve #52' }, { id: 'cancel #52' }] });
  });

  it('a price someone else changed while the form was open is not reverted by an edit to something else', async () => {
    const h = build();
    const { token } = (await h.form.open(link, user as never, 'conv1', 'p1'))!.flow!;
    h.setLive({ sellingPrice: '500.00' }); // someone else, meanwhile
    await answer(h, token, { ...unchanged, name: 'Premium Basmati Rice 5kg (new pack)' });
    expect(h.catalog.draftUpdateProduct.mock.calls[0][1]).toEqual({ product_id: 'p1', description: 'Premium Basmati Rice 5kg (new pack)' });
  });

  it('the same answer delivered twice makes one draft', async () => {
    const h = build();
    const { token } = (await h.form.open(link, user as never, 'conv1', 'p1'))!.flow!;
    await answer(h, token, { ...unchanged, selling_price: '470' });
    await expect(answer(h, token, { ...unchanged, selling_price: '470' })).rejects.toThrow('not taken: used');
    expect(h.catalog.draftUpdateProduct).toHaveBeenCalledTimes(1);
  });

  it('the session knows which kind of form it is for, so its answer goes to the right handler', async () => {
    const h = build();
    const { token } = (await h.form.open(link, user as never, 'conv1', 'p1'))!.flow!;
    const taken = await h.sessions.consume(token, phone);
    expect(taken.ok && taken.session.flowKey).toBe('edit_product');
  });

  it('a wrong answer opens the same product’s form again, with a new token and the person’s other changes kept', async () => {
    const h = build();
    const { token } = (await h.form.open(link, user as never, 'conv1', 'p1'))!.flow!;
    const reply = await answer(h, token, { ...unchanged, selling_price: '470', gst_rate: '13' });
    expect(h.catalog.draftUpdateProduct).not.toHaveBeenCalled();
    expect(reply.body).toContain('Choose a GST rate from the list');
    expect(reply.flow!.token).not.toBe(token);
    expect(reply.flow!.data).toMatchObject({ init_selling: '470', init_name: 'Premium Basmati Rice 5kg' });
    // It is still the same product, and what the person was first shown is still what changes are measured from.
    expect(h.rows[1]!.context).toMatchObject({ productId: 'p1', before: { sellingPrice: 450 } });
  });
});
