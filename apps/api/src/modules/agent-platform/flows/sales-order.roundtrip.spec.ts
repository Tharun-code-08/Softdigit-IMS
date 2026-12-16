import { FlowAnswerService } from './flow-answer.service';
import { FlowFormRegistry } from './flow-form';
import { parseFlowResponse } from './flow-response';
import { FlowSessionService } from './flow-session.service';
import { SalesOrderAnswerHandler } from './sales-order-answer.handler';
import { SalesOrderFormService } from './sales-order-form.service';

/**
 * New sales order from opening the form to the draft, with the real classes and only the database and the drafting faked. The
 * session is stored as JSON, as the database does, so what the form remembers (the customers it offered, the warehouse for a new one)
 * has to survive being saved.
 */
const phone = '919800000001';
const link = { id: 'link1', companyId: 'c1', userId: 'u1', phoneNumber: phone } as never;
const conversation = { id: 'conv1' } as never;
const user = { id: 'u1', role: 'OWNER', companyId: 'c1', shopId: 's1', tenantShopIds: ['s1', 's2'], permissions: ['shop:write'] };

function build() {
  const rows: Array<Record<string, unknown>> = [];
  const db = {
    whatsAppFlowSession: {
      updateMany: jest.fn(async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
        const hit = rows.filter((r) => Object.entries(where).every(([k, v]) => (v && typeof v === 'object' && 'gt' in (v as object) ? (r[k] as Date) > (v as { gt: Date }).gt : r[k] === v)));
        hit.forEach((r) => Object.assign(r, data));
        return { count: hit.length };
      }),
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const row = { id: `sess-${rows.length + 1}`, status: 'OPEN', submittedAt: null, createdAt: new Date(), ...data, context: data.context === undefined ? null : JSON.parse(JSON.stringify(data.context)) };
        rows.push(row);
        return { id: row.id };
      }),
      findUnique: jest.fn(async ({ where }: { where: { tokenHash: string } }) => {
        const row = rows.find((r) => r.tokenHash === where.tokenHash);
        return row ? { ...row, userChannelLink: { phoneNumber: phone } } : null;
      }),
    },
    customer: {
      findMany: jest.fn().mockResolvedValue([{ id: 'cu-1', customerName: 'Kumar Stores', shopId: 's2', shop: { shopName: 'Shop floor' } }]),
      findFirst: jest.fn(async ({ where }: { where: { id?: string } }) => (where.id === 'cu-1' ? { id: 'cu-1', customerName: 'Kumar Stores', shopId: 's2' } : null)),
    },
    shop: { findMany: jest.fn().mockResolvedValue([{ id: 's1' }, { id: 's2' }]), findFirst: jest.fn().mockResolvedValue({ id: 's1' }) },
    $transaction: jest.fn(async (ops: Promise<unknown>[]) => Promise.all(ops)),
  };
  const sessions = new FlowSessionService(db as never);
  const modules = { isEnabled: jest.fn().mockResolvedValue(true) };
  const tools = { get: jest.fn().mockReturnValue({ requiredPermission: 'shop:write' }) };
  jest.spyOn(require('../ai/tools/tool-registry').ToolRegistry, 'missingPermission').mockReturnValue(null);
  const form = new SalesOrderFormService(db as never, sessions, modules as never, tools as never, { get: (k: string) => ({ WHATSAPP_FLOW_SALES_ORDER_ID: '555' })[k] } as never);
  const typed = { saveTyped: jest.fn().mockResolvedValue(7) };
  const line = { index: 1, name: 'Rice', written: 'Rice', productId: 'p1', label: 'Rice', suggestions: [], isNew: false, unit: 'bag', quantity: 10, rate: 450, rateFromCatalog: false, sellingPrice: null, removed: false, removedWhy: null, doubts: [] };
  const drafts = { createFromReading: jest.fn().mockResolvedValue({ taskNumber: 62, summary: 'sales draft', payload: { reading: true, action: 'sales_order', version: 1, readingNumber: 7, shop: { id: 's2', number: '2', name: 'Shop floor' }, poDate: '2026-12-16', customer: { id: 'cu-1', name: 'Kumar Stores' }, supplier: { id: null, name: null }, remarks: null, lines: [line], requires: [] } }) };
  const forms = new FlowFormRegistry();
  new SalesOrderAnswerHandler(db as never, typed as never, drafts as never, form, forms).onModuleInit();
  const answers = new FlowAnswerService({ buildRequestUser: jest.fn().mockResolvedValue(user) } as never, forms);
  return { form, forms, sessions, answers, typed, drafts, rows };
}

const metaReply = (token: string, values: Record<string, unknown>) => JSON.stringify({ flow_token: token, ...values });
async function answer(h: ReturnType<typeof build>, token: string, values: Record<string, unknown>) {
  const response = parseFlowResponse(metaReply(token, values))!;
  const taken = await h.sessions.consume(response.token, phone);
  if (!taken.ok) throw new Error(`not taken: ${taken.reason}`);
  return h.answers.handle(link, conversation, taken.session, response.answer);
}

afterEach(() => jest.restoreAllMocks());

describe('New sales order: from opening the form to the draft', () => {
  it('works end to end: the menu opens it by key, and what is typed becomes a draft in the customer’s warehouse', async () => {
    const h = build();
    const opened = await h.forms.open('sales_order', { link, user: user as never, conversationId: 'conv1' });
    const flow = opened!.flow!;
    expect(flow).toMatchObject({ flowKey: 'sales_order', flowId: '555' });
    expect(h.rows[0]).toMatchObject({ flowKey: 'sales_order', status: 'OPEN' });
    expect(h.rows[0]!.context).toEqual({ customers: ['cu-1'], newCustomerShopId: 's1' });

    const reply = await answer(h, flow.token, { customer: 'cu-1', customer_name: '', items: 'Rice 5kg, 10, 450', remarks: '' });
    expect(h.drafts.createFromReading).toHaveBeenCalledWith(expect.anything(), 'c1', 'conv1', 7, 'sales_order', { customer: 'Kumar Stores', customerId: 'cu-1', shopId: 's2' });
    expect(reply).toMatchObject({ body: 'sales draft', buttons: [{ id: 'approve #62' }, { id: 'edit #62' }, { id: 'cancel #62' }] });
  });

  it('a customer the form never offered cannot be used, even if it exists: the form opens again with a new token', async () => {
    const h = build();
    const { token } = (await h.forms.open('sales_order', { link, user: user as never, conversationId: 'conv1' }))!.flow!;
    const reply = await answer(h, token, { customer: 'cu-other-company', items: 'Rice, 1', remarks: 'by van' });
    expect(h.drafts.createFromReading).not.toHaveBeenCalled();
    expect(reply.body).toContain('Choose a customer from the list');
    expect(reply.flow!.token).not.toBe(token);
    expect(reply.flow!.data).toMatchObject({ init_items: 'Rice, 1', init_remarks: 'by van' });
  });

  it('the same answer delivered twice makes one draft', async () => {
    const h = build();
    const { token } = (await h.forms.open('sales_order', { link, user: user as never, conversationId: 'conv1' }))!.flow!;
    const values = { customer: 'cu-1', items: 'Rice, 1, 450', remarks: '' };
    await answer(h, token, values);
    await expect(answer(h, token, values)).rejects.toThrow('not taken: used');
    expect(h.drafts.createFromReading).toHaveBeenCalledTimes(1);
  });

  it('the session knows which kind of form it is for, so its answer goes to the right handler', async () => {
    const h = build();
    const { token } = (await h.forms.open('sales_order', { link, user: user as never, conversationId: 'conv1' }))!.flow!;
    const taken = await h.sessions.consume(token, phone);
    expect(taken.ok && taken.session.flowKey).toBe('sales_order');
  });
});
