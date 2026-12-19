import { FlowAnswerService } from './flow-answer.service';
import { FlowFormRegistry } from './flow-form';
import { parseFlowResponse } from './flow-response';
import { FlowSessionService } from './flow-session.service';
import { InvoiceAnswerHandler } from './invoice-answer.handler';
import { InvoiceFormService } from './invoice-form.service';

/** New invoice from opening the form to the draft, with the real classes and only the database and the drafting faked. */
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
      findMany: jest.fn().mockResolvedValue([{ id: 'cu-1', customerName: 'Kumar Stores', shop: { shopName: 'Shop floor' } }]),
      findFirst: jest.fn(async ({ where }: { where: { id?: string } }) => (where.id === 'cu-1' ? { id: 'cu-1', shopId: 's2' } : null)),
    },
    $transaction: jest.fn(async (ops: Promise<unknown>[]) => Promise.all(ops)),
  };
  const sessions = new FlowSessionService(db as never);
  const modules = { isEnabled: jest.fn().mockResolvedValue(true) };
  const tools = { get: jest.fn().mockReturnValue({ requiredPermission: 'shop:write' }) };
  jest.spyOn(require('../ai/tools/tool-registry').ToolRegistry, 'missingPermission').mockReturnValue(null);
  const form = new InvoiceFormService(db as never, sessions, modules as never, tools as never, { get: (k: string) => ({ WHATSAPP_FLOW_INVOICE_ID: '444' })[k] } as never);
  const invoices = { draftInvoiceFromForm: jest.fn().mockResolvedValue({ task_number: 41, summary: 'invoice draft' }) };
  const forms = new FlowFormRegistry();
  new InvoiceAnswerHandler(db as never, invoices as never, form, forms).onModuleInit();
  const answers = new FlowAnswerService({ buildRequestUser: jest.fn().mockResolvedValue(user) } as never, forms);
  return { form, forms, sessions, answers, invoices, rows };
}

const metaReply = (token: string, values: Record<string, unknown>) => JSON.stringify({ flow_token: token, ...values });
async function answer(h: ReturnType<typeof build>, token: string, values: Record<string, unknown>) {
  const response = parseFlowResponse(metaReply(token, values))!;
  const taken = await h.sessions.consume(response.token, phone);
  if (!taken.ok) throw new Error(`not taken: ${taken.reason}`);
  return h.answers.handle(link, conversation, taken.session, response.answer);
}

afterEach(() => jest.restoreAllMocks());

describe('New invoice: from opening the form to the draft', () => {
  it('works end to end: the menu opens it by key, and the answer becomes the draft in the customer’s warehouse', async () => {
    const h = build();
    const flow = (await h.forms.open('invoice', { link, user: user as never, conversationId: 'conv1' }))!.flow!;
    expect(flow).toMatchObject({ flowKey: 'invoice', flowId: '444' });
    expect(h.rows[0]!.context).toEqual({ customers: ['cu-1'] });
    const reply = await answer(h, flow.token, { customer: 'cu-1', total: '12,400', due_date: '', remarks: '' });
    expect(h.invoices.draftInvoiceFromForm).toHaveBeenCalledWith(expect.anything(), { customer_id: 'cu-1', shop_id: 's2', total_value: 12400 });
    expect(reply).toMatchObject({ body: 'invoice draft', buttons: [{ id: 'approve #41' }, { id: 'cancel #41' }] });
  });

  it('a customer the form never offered is refused even if it exists: the form opens again with a new token', async () => {
    const h = build();
    const { token } = (await h.forms.open('invoice', { link, user: user as never, conversationId: 'conv1' }))!.flow!;
    const reply = await answer(h, token, { customer: 'cu-other', total: '500', remarks: 'by van' });
    expect(h.invoices.draftInvoiceFromForm).not.toHaveBeenCalled();
    expect(reply.body).toContain('Choose a customer from the list');
    expect(reply.flow!.token).not.toBe(token);
    expect(reply.flow!.data).toMatchObject({ init_total: '500', init_remarks: 'by van' });
  });

  it('the same answer delivered twice makes one draft', async () => {
    const h = build();
    const { token } = (await h.forms.open('invoice', { link, user: user as never, conversationId: 'conv1' }))!.flow!;
    const values = { customer: 'cu-1', total: '500' };
    await answer(h, token, values);
    await expect(answer(h, token, values)).rejects.toThrow('not taken: used');
    expect(h.invoices.draftInvoiceFromForm).toHaveBeenCalledTimes(1);
  });
});
