import { AddProductFormService } from './add-product-form.service';
import { AddProductAnswerHandler } from './add-product-answer.handler';
import { FlowAnswerService } from './flow-answer.service';
import { FlowFormRegistry } from './flow-form';
import { parseFlowResponse } from './flow-response';
import { FlowSessionService } from './flow-session.service';

/**
 * The whole path with the real classes and only the database faked: the form is opened (a token goes out with the
 * message), Meta sends the answer back as `response_json`, the session is found by the token's hash and used up, and the
 * answer becomes a draft. Nothing in the middle is stubbed.
 */
const phone = '919800000001';
const link = { id: 'link1', companyId: 'c1', userId: 'u1', phoneNumber: phone } as never;
const conversation = { id: 'conv1' } as never;
const user = { id: 'u1', role: 'OWNER', companyId: 'c1', shopId: 's1', tenantShopIds: ['s1'], permissions: ['product:write'] };

function build() {
  const rows: Array<Record<string, unknown>> = [];
  const sessionsDb = {
    whatsAppFlowSession: {
      updateMany: jest.fn(async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
        const hit = rows.filter((r) => Object.entries(where).every(([k, v]) => (v && typeof v === 'object' && 'gt' in (v as object) ? (r[k] as Date) > (v as { gt: Date }).gt : r[k] === v)));
        hit.forEach((r) => Object.assign(r, data));
        return { count: hit.length };
      }),
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const row = { id: `sess-${rows.length + 1}`, status: 'OPEN', submittedAt: null, createdAt: new Date(), ...data };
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
  const sessions = new FlowSessionService(sessionsDb as never);

  const prisma = {
    uom: { findMany: jest.fn().mockResolvedValue([{ code: 'NOS', name: 'Numbers' }, { code: 'PKT', name: 'Packet' }]) },
    shop: { findMany: jest.fn().mockResolvedValue([{ id: 's1', shopName: 'Main warehouse' }]), findFirst: jest.fn().mockResolvedValue({ shopName: 'Main warehouse' }) },
    storageLocation: { findMany: jest.fn().mockResolvedValue([{ id: 'l1', shopId: 's1', code: 'A', name: 'Rack A' }, { id: 'l2', shopId: 's1', code: 'B', name: 'Rack B' }]) },
  };
  const categories = { list: jest.fn().mockResolvedValue([{ name: 'General' }, { name: 'Rice & Grains' }]) };
  const modules = { isEnabled: jest.fn().mockResolvedValue(true) };
  const registry = { get: jest.fn().mockReturnValue({ requiredPermission: 'product:write' }) };
  const config = { get: (k: string) => ({ WHATSAPP_FLOW_ADD_PRODUCT_ID: '777' })[k] };
  const form = new AddProductFormService(prisma as never, categories as never, sessions, modules as never, registry as never, config as never);
  const catalog = { draftCreateProduct: jest.fn().mockResolvedValue({ task_number: 31, summary: 'draft summary' }) };
  const links = { buildRequestUser: jest.fn().mockResolvedValue(user) };
  const forms = new FlowFormRegistry();
  new AddProductAnswerHandler(prisma as never, modules as never, registry as never, catalog as never, form, forms).onModuleInit();
  const answers = new FlowAnswerService(links as never, forms);
  return { form, sessions, answers, rows, catalog };
}

/** What Meta puts in `response_json` when the person finishes the form: the token and the form's values. */
const metaReply = (token: string, values: Record<string, unknown>) => JSON.stringify({ flow_token: token, ...values });

describe('Add product: from opening the form to the draft', () => {
  const values = { name: 'Premium Basmati Rice 5kg', category: 'Rice & Grains', brand: '', unit: 'PKT', selling_price: '450', purchase_price: '380', gst_rate: '5', hsn_code: '', warehouse: 's1', storage_location: 'l2', opening_stock: '10' };

  it('works end to end, and the token is in the message but only its hash is stored', async () => {
    const h = build();
    const opened = await h.form.open(link, user as never, 'conv1', { name: 'Premium Basmati Rice 5kg' });
    const flow = opened!.flow!;
    expect(flow.token).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(JSON.stringify(h.rows)).not.toContain(flow.token);
    expect(h.rows[0]).toMatchObject({ status: 'OPEN', flowKey: 'add_product', tokenHash: FlowSessionService.hashToken(flow.token) });
    // The form offers a warehouse with two locations, so the person has to choose one.
    expect((flow.data as { storage_required: boolean }).storage_required).toBe(true);

    const response = parseFlowResponse(metaReply(flow.token, values))!;
    const taken = await h.sessions.consume(response.token, phone);
    expect(taken).toMatchObject({ ok: true });
    if (!taken.ok) return;
    const reply = await h.answers.handle(link, conversation, taken.session, response.answer);
    expect(h.catalog.draftCreateProduct.mock.calls[0][1]).toMatchObject({ description: 'Premium Basmati Rice 5kg', storage_location_id: 'l2', shop_id: 's1', opening_stock: 10 });
    expect(reply).toMatchObject({ body: 'draft summary', buttons: [{ id: 'approve #31' }, { id: 'cancel #31' }] });
  });

  it('the same answer delivered twice makes one draft', async () => {
    const h = build();
    const { token } = (await h.form.open(link, user as never, 'conv1'))!.flow!;
    const first = await h.sessions.consume(token, phone);
    const second = await h.sessions.consume(token, phone);
    expect(first.ok).toBe(true);
    expect(second).toEqual({ ok: false, reason: 'used' });
  });

  it('a forged token finds nothing; a real one answered from another number is not taken', async () => {
    const h = build();
    const { token } = (await h.form.open(link, user as never, 'conv1'))!.flow!;
    await expect(h.sessions.consume('forged-token-forged-token-forged-', phone)).resolves.toEqual({ ok: false, reason: 'unknown' });
    await expect(h.sessions.consume(token, '910000000000')).resolves.toEqual({ ok: false, reason: 'other_number' });
    await expect(h.sessions.consume(token, phone)).resolves.toMatchObject({ ok: true });
  });

  it('opening a second form cancels the first: only the newest can be answered', async () => {
    const h = build();
    const first = (await h.form.open(link, user as never, 'conv1'))!.flow!.token;
    const second = (await h.form.open(link, user as never, 'conv1'))!.flow!.token;
    await expect(h.sessions.consume(first, phone)).resolves.toEqual({ ok: false, reason: 'cancelled' });
    await expect(h.sessions.consume(second, phone)).resolves.toMatchObject({ ok: true });
  });

  it('an answer with a value that was never offered makes no draft, and opens the form again with the rest kept', async () => {
    const h = build();
    const { token } = (await h.form.open(link, user as never, 'conv1'))!.flow!;
    const response = parseFlowResponse(metaReply(token, { ...values, category: 'Weapons', warehouse: 'someone-elses' }))!;
    const taken = await h.sessions.consume(response.token, phone);
    if (!taken.ok) throw new Error('should have been taken');
    const reply = await h.answers.handle(link, conversation, taken.session, response.answer);
    expect(h.catalog.draftCreateProduct).not.toHaveBeenCalled();
    expect(reply.body).toContain('Choose a category from the list');
    expect(reply.body).toContain('Choose a warehouse from the list');
    // A new form, with a new token of its own: the used one cannot be used again.
    expect(reply.flow!.token).not.toBe(token);
    expect(reply.flow!.data).toMatchObject({ init_unit: 'PKT', init_gst: '5' });
  });
});
