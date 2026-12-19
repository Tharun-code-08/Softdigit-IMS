import { FlowAnswerService } from './flow-answer.service';
import { FlowFormRegistry } from './flow-form';
import { parseFlowResponse } from './flow-response';
import { FlowSessionService } from './flow-session.service';
import { LIST_DOCS, type ListDocKind } from './list-document';
import { ListDocumentFormService } from './list-document-form.service';
import { CustomerReturnAnswerHandler, StockCountAnswerHandler, SupplierReturnAnswerHandler } from './list-document-handlers';

/** Each form from opening to the draft, with the real classes and only the database and the drafting faked; the session is stored as JSON. */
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
    shop: { findMany: jest.fn().mockResolvedValue([{ id: 's1', shopName: 'Main' }, { id: 's2', shopName: 'Floor' }]), findFirst: jest.fn(async ({ where }: { where: { id: string } }) => ({ id: where.id })) },
    customer: { findMany: jest.fn().mockResolvedValue([{ id: 'cu-1', customerName: 'Kumar Stores', shop: { shopName: 'Floor' } }]), findFirst: jest.fn().mockResolvedValue({ id: 'cu-1', customerName: 'Kumar Stores', shopId: 's2' }) },
    supplier: { findMany: jest.fn().mockResolvedValue([{ id: 'su-1', supplierName: 'Anand Foods' }]), findFirst: jest.fn().mockResolvedValue({ supplierName: 'Anand Foods' }) },
    $transaction: jest.fn(async (ops: Promise<unknown>[]) => Promise.all(ops)),
  };
  const sessions = new FlowSessionService(db as never);
  const modules = { isEnabled: jest.fn().mockResolvedValue(true) };
  const tools = { get: jest.fn().mockReturnValue({ requiredPermission: 'shop:write' }) };
  jest.spyOn(require('../ai/tools/tool-registry').ToolRegistry, 'missingPermission').mockReturnValue(null);
  const ids = Object.fromEntries(Object.values(LIST_DOCS).map((s, i) => [s.settingKey, `90${i}`]));
  const form = new ListDocumentFormService(db as never, sessions, modules as never, tools as never, { get: (k: string) => ids[k] } as never);
  const typed = { saveTyped: jest.fn().mockResolvedValue(7) };
  const drafts = { createFromReading: jest.fn().mockResolvedValue({ taskNumber: 63, summary: 'draft', payload: { reading: true, lines: [{ index: 1, name: 'Rice', productId: 'p1', quantity: 1, removed: false, isNew: false, doubts: [] }], action: 'stocktake', version: 1, requires: [], shop: { id: 's2' }, supplier: {}, customer: {} } }) };
  const forms = new FlowFormRegistry();
  for (const H of [StockCountAnswerHandler, CustomerReturnAnswerHandler, SupplierReturnAnswerHandler]) new H(db as never, typed as never, drafts as never, form, forms).onModuleInit();
  const answers = new FlowAnswerService({ buildRequestUser: jest.fn().mockResolvedValue(user) } as never, forms);
  return { form, forms, sessions, answers, typed, drafts, rows };
}

async function answer(h: ReturnType<typeof build>, token: string, values: Record<string, unknown>) {
  const response = parseFlowResponse(JSON.stringify({ flow_token: token, ...values }))!;
  const taken = await h.sessions.consume(response.token, phone);
  if (!taken.ok) throw new Error(`not taken: ${taken.reason}`);
  return h.answers.handle(link, conversation, taken.session, response.answer);
}

afterEach(() => jest.restoreAllMocks());

const VALUES: Record<ListDocKind, Record<string, unknown>> = {
  stock_count: { warehouse: 's2', items: 'Rice 5kg, 42', remarks: '' },
  customer_return: { customer: 'cu-1', items: 'Rice 5kg, 3', remarks: '' },
  supplier_return: { supplier: 'su-1', warehouse: 's2', items: 'Rice 5kg, 3', remarks: '' },
};

describe.each(Object.keys(VALUES) as ListDocKind[])('%s: from opening the form to the draft', (kind) => {
  it('works end to end: the menu opens it by key, the session remembers the offer as JSON, and the answer reaches the right handler', async () => {
    const h = build();
    const flow = (await h.forms.open(kind, { link, user: user as never, conversationId: 'conv1' }))!.flow!;
    expect(flow).toMatchObject({ flowKey: kind, flowId: expect.stringMatching(/^90\d$/) });
    expect(h.rows[0]).toMatchObject({ flowKey: kind, status: 'OPEN' });
    const reply = await answer(h, flow.token, VALUES[kind]);
    expect(h.drafts.createFromReading).toHaveBeenCalledWith(expect.anything(), 'c1', 'conv1', 7, LIST_DOCS[kind].action, expect.objectContaining({ shopId: 's2' }));
    expect(reply).toMatchObject({ body: 'draft', buttons: [{ id: 'approve #63' }, { id: 'edit #63' }, { id: 'cancel #63' }] });
  });

  it('an id the form never offered is refused with a new token, and the same answer twice makes one draft', async () => {
    const h = build();
    const { token } = (await h.forms.open(kind, { link, user: user as never, conversationId: 'conv1' }))!.flow!;
    const key = LIST_DOCS[kind].party ?? 'warehouse';
    const bad = await answer(h, token, { ...VALUES[kind], [key]: 'not-offered' });
    expect(bad.flow!.token).not.toBe(token);
    expect(h.drafts.createFromReading).not.toHaveBeenCalled();
    const again = (await h.forms.open(kind, { link, user: user as never, conversationId: 'conv1' }))!.flow!;
    await answer(h, again.token, VALUES[kind]);
    await expect(answer(h, again.token, VALUES[kind])).rejects.toThrow('not taken: used');
    expect(h.drafts.createFromReading).toHaveBeenCalledTimes(1);
  });
});
