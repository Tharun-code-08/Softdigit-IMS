import { FlowAnswerService } from './flow-answer.service';
import { FlowFormRegistry } from './flow-form';
import { parseFlowResponse } from './flow-response';
import { FlowSessionService } from './flow-session.service';
import { ReceiveGoodsAnswerHandler } from './receive-goods-answer.handler';
import { ReceiveGoodsFormService } from './receive-goods-form.service';

/**
 * Receive goods from opening the form to the receipt draft, with the real classes and only the database faked. The session is stored
 * as JSON, as the database does, so what the form remembers (the lines, their numbers, the locations offered) has to survive being saved.
 */
const phone = '919800000001';
const link = { id: 'link1', companyId: 'c1', userId: 'u1', phoneNumber: phone } as never;
const conversation = { id: 'conv1' } as never;
const user = { id: 'u1', role: 'OWNER', companyId: 'c1', shopId: 's1', tenantShopIds: ['s1'], permissions: ['goods_receipt:create'] };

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
    product: { findMany: jest.fn().mockResolvedValue([{ id: 'p1', uom: 'BAG', isSerialised: false, expiryTracking: 'OPTIONAL' }, { id: 'p2', uom: 'KG', isSerialised: false, expiryTracking: 'MANDATORY' }]) },
    storageLocation: { findMany: jest.fn().mockResolvedValue([{ id: 'l1', code: 'A', name: 'Rack A' }, { id: 'l2', code: 'B', name: null }]) },
    $transaction: jest.fn(async (ops: Promise<unknown>[]) => Promise.all(ops)),
  };
  const sessions = new FlowSessionService(db as never);
  const po = {
    id: 'po1', poNumber: 'PO-00042', status: 'CONFIRMED', supplier: 'Anand Foods', shopId: 's1',
    items: [
      { productId: 'p1', orderQty: 10, rate: '100.00', product: { description: 'Basmati rice 5kg', productCode: 'RICE1' } },
      { productId: 'p2', orderQty: 4, rate: '180.00', product: { description: 'Sugar 50kg', productCode: 'SUG1' } },
    ],
    receiptProgress: [{ productId: 'p1', remainingQty: 10 }, { productId: 'p2', remainingQty: 3 }],
  };
  const purchaseOrders = { get: jest.fn().mockResolvedValue(po), list: jest.fn().mockResolvedValue({ data: [] }) };
  const modules = { isEnabled: jest.fn().mockResolvedValue(true) };
  const tools = { get: jest.fn().mockReturnValue({ requiredPermission: 'goods_receipt:create' }) };
  jest.spyOn(require('../ai/tools/tool-registry').ToolRegistry, 'missingPermission').mockReturnValue(null);
  const form = new ReceiveGoodsFormService(db as never, purchaseOrders as never, sessions, modules as never, tools as never, { get: (k: string) => ({ WHATSAPP_FLOW_RECEIVE_GOODS_ID: '777' })[k] } as never);
  const receipts = { draftReceiptFromForm: jest.fn().mockResolvedValue({ task_number: 71, summary: 'receipt draft' }) };
  const forms = new FlowFormRegistry();
  new ReceiveGoodsAnswerHandler(db as never, receipts as never, form, forms).onModuleInit();
  const answers = new FlowAnswerService({ buildRequestUser: jest.fn().mockResolvedValue(user) } as never, forms);
  return { form, sessions, answers, receipts, rows, purchaseOrders };
}

const metaReply = (token: string, values: Record<string, unknown>) => JSON.stringify({ flow_token: token, ...values });
async function answer(h: ReturnType<typeof build>, token: string, values: Record<string, unknown>) {
  const response = parseFlowResponse(metaReply(token, values))!;
  const taken = await h.sessions.consume(response.token, phone);
  if (!taken.ok) throw new Error(`not taken: ${taken.reason}`);
  return h.answers.handle(link, conversation, taken.session, response.answer);
}

afterEach(() => jest.restoreAllMocks());

describe('Receive goods: from opening the form to the receipt draft', () => {
  it('works end to end: the form opens with what is left, and what is typed becomes a draft by line number', async () => {
    const h = build();
    const opened = await h.form.open(link, user as never, 'conv1', 'po1');
    const flow = opened!.flow!;
    expect(flow).toMatchObject({ flowKey: 'receive_goods', flowId: '777' });
    expect(flow.data).toMatchObject({ init_items: '1) Basmati rice 5kg, 10\n2) Sugar 50kg, 3' });
    expect(h.rows[0]).toMatchObject({ flowKey: 'receive_goods', status: 'OPEN' });
    expect(h.rows[0]!.context).toMatchObject({ poId: 'po1', shopId: 's1', lines: [{ n: 1, productId: 'p1', remaining: 10 }, { n: 2, productId: 'p2', remaining: 3, expiry: 'MANDATORY' }] });

    const reply = await answer(h, flow.token, { storage_location: 'l2', supplier_ref: 'INV-9', items: '1) rice, 6\n2) sugar, 3, B7, 31/03/2028', remarks: '' });
    expect(h.receipts.draftReceiptFromForm.mock.calls[0][1]).toEqual({
      po_id: 'po1', storage_location_id: 'l2',
      lines: [{ productId: 'p1', rate: 100, quantity: 6 }, { productId: 'p2', rate: 180, quantity: 3, batchNumber: 'B7', expiryDate: '2028-03-31' }],
      supplier_ref: 'INV-9', full: false,
    });
    expect(reply).toMatchObject({ body: 'receipt draft', buttons: [{ id: 'approve #71' }, { id: 'cancel #71' }] });
  });

  it('a line that needs an expiry date opens the form again with everything typed kept, and a fresh token', async () => {
    const h = build();
    const { token } = (await h.form.open(link, user as never, 'conv1', 'po1'))!.flow!;
    const reply = await answer(h, token, { storage_location: 'l1', supplier_ref: 'INV-9', items: '1) rice, 6\n2) sugar, 3', remarks: 'by van' });
    expect(h.receipts.draftReceiptFromForm).not.toHaveBeenCalled();
    expect(reply.body).toContain('needs an expiry date');
    expect(reply.flow!.token).not.toBe(token);
    expect(reply.flow!.data).toMatchObject({ init_items: '1) rice, 6\n2) sugar, 3', init_supplier_ref: 'INV-9', init_remarks: 'by van', init_storage: 'l1' });
    expect(h.rows[1]!.context).toMatchObject({ poId: 'po1' });
  });

  it('the same answer delivered twice makes one draft', async () => {
    const h = build();
    const { token } = (await h.form.open(link, user as never, 'conv1', 'po1'))!.flow!;
    const values = { storage_location: 'l1', supplier_ref: '', items: '1) rice, 10\n2) sugar, 3, B1, 2028-03-31', remarks: '' };
    await answer(h, token, values);
    await expect(answer(h, token, values)).rejects.toThrow('not taken: used');
    expect(h.receipts.draftReceiptFromForm).toHaveBeenCalledTimes(1);
    expect(h.receipts.draftReceiptFromForm.mock.calls[0][1]).toMatchObject({ full: true });
  });

  it('opening a second receive form for the same chat cancels the first, so the old one can no longer be answered', async () => {
    const h = build();
    const first = (await h.form.open(link, user as never, 'conv1', 'po1'))!.flow!;
    await h.form.open(link, user as never, 'conv1', 'po1');
    await expect(answer(h, first.token, { storage_location: 'l1', items: '1) rice, 1' })).rejects.toThrow(/not taken/);
    expect(h.receipts.draftReceiptFromForm).not.toHaveBeenCalled();
  });
});
