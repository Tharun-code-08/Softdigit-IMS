import { ConflictException } from '@nestjs/common';
import { applyDraftEdits, draftBlockers, draftSummary, type DraftEdit, type ReadingDraft } from '../reading/reading-draft';
import { FlowAnswerService } from './flow-answer.service';
import { FlowFormRegistry } from './flow-form';
import { parseFlowResponse } from './flow-response';
import { FlowSessionService } from './flow-session.service';
import { FillDraftAnswerHandler } from './fill-draft-answer.handler';
import { FillDraftFormService } from './fill-draft-form.service';

/**
 * A draft read from a photo with things missing, made approvable by filling in only those, with the real form service, handler, session
 * store and draft edits (only the database is faked). The session is stored as JSON, as the database does.
 */
const phone = '919800000001';
const link = { id: 'link1', companyId: 'c1', userId: 'u1', phoneNumber: phone } as never;
const conversation = { id: 'conv1' } as never;
const user = { id: 'u1', role: 'OWNER', companyId: 'c1', shopId: 's1', permissions: ['shop:write', 'product:write'] };
const TODAY = '2026-12-17';

const photoDraft = (): ReadingDraft => ({
  reading: true, version: 1, action: 'purchase_order', readingNumber: 5, shop: { id: 's1', number: 'S1', name: 'Main' }, poDate: TODAY, supplier: { id: null, name: null }, remarks: null, requires: [],
  lines: [
    { index: 1, name: 'Sugar 50kg', written: 'Sugar', productId: 'p1', label: 'Sugar 50kg', suggestions: [], isNew: false, unit: 'bag', quantity: null, rate: 40, rateFromCatalog: false, sellingPrice: null, removed: false, removedWhy: null, doubts: [] },
    { index: 2, name: 'Rce 5kg', written: 'Rce', productId: null, label: null, suggestions: [{ id: 'p7', label: 'Rice 5kg' }], isNew: false, unit: null, quantity: 3, rate: 50, rateFromCatalog: false, sellingPrice: null, removed: false, removedWhy: null, doubts: [] },
    { index: 3, name: 'Salt 1kg', written: 'Salt', productId: 'p3', label: 'Salt 1kg', suggestions: [], isNew: false, unit: null, quantity: 2, rate: null, rateFromCatalog: false, sellingPrice: null, removed: false, removedWhy: null, doubts: [] },
  ],
}) as ReadingDraft;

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
    supplier: { findMany: jest.fn().mockResolvedValue([{ id: 'sup-1', supplierName: 'Anand Foods' }]) },
    customer: { findMany: jest.fn().mockResolvedValue([]) },
    $transaction: jest.fn(async (ops: Promise<unknown>[]) => Promise.all(ops)),
  };
  // The task as the database keeps it: its payload is the draft, changed only through `edit` with the version it was read at.
  const task = { id: 't1', taskNumber: 12, status: 'WAITING_APPROVAL', conversationId: 'conv1', payload: photoDraft() as unknown as Record<string, unknown> };
  const tasks = { findPending: jest.fn(async () => (task.status === 'WAITING_APPROVAL' ? { ...task, payload: JSON.parse(JSON.stringify(task.payload)) } : null)) };
  const drafts = {
    edit: jest.fn(async (_u: unknown, t: { payload: unknown }, edits: DraftEdit[], expectedVersion: number) => {
      const current = task.payload as unknown as ReadingDraft;
      if (current.version !== expectedVersion) throw new ConflictException();
      const next = applyDraftEdits(current, edits, TODAY);
      // What annotateSupplier does with a name on file.
      if (next.supplier.name === 'Anand Foods') next.supplier.id = 'sup-1';
      task.payload = next as unknown as Record<string, unknown>;
      return { draft: next, summary: draftSummary(next), blockers: draftBlockers(next) };
    }),
  };
  const sessions = new FlowSessionService(db as never);
  const form = new FillDraftFormService(db as never, tasks as never, sessions, { get: (k: string) => ({ WHATSAPP_FLOW_FILL_DRAFT_ID: '777' })[k] } as never);
  const forms = new FlowFormRegistry();
  new FillDraftAnswerHandler(tasks as never, drafts as never, form, forms).onModuleInit();
  const answers = new FlowAnswerService({ buildRequestUser: jest.fn().mockResolvedValue(user) } as never, forms);
  return { form, sessions, answers, drafts, task, rows };
}

async function answer(h: ReturnType<typeof build>, token: string, values: Record<string, unknown>) {
  const response = parseFlowResponse(JSON.stringify({ flow_token: token, ...values }))!;
  const taken = await h.sessions.consume(response.token, phone);
  if (!taken.ok) throw new Error(`not taken: ${taken.reason}`);
  return h.answers.handle(link, conversation, taken.session, response.answer);
}

describe('Missing details: from a photo draft that cannot be approved to one that can', () => {
  it('asks only what is missing, and the answers make the draft approvable', async () => {
    const h = build();
    expect(draftBlockers(h.task.payload as unknown as ReadingDraft).length).toBe(4);
    const opened = await h.form.openForPending(link, user as never, 'conv1', 12);
    const flow = opened.flow!;
    const data = flow.data as Record<string, unknown>;
    // Who, the product to pick; a quantity and a rate. Nothing that was already on the paper.
    expect([data.c1_show, data.c2_show, data.c3_show, data.t1_show, data.f1_show, data.f2_show, data.f3_show]).toEqual([true, true, false, true, true, true, false]);
    expect([data.f1_label, data.f2_label]).toEqual(['Line 1 quantity', 'Line 3 rate']);

    // Every slot comes back; hidden ones empty, as Meta sends them.
    const reply = await answer(h, flow.token, { c1: 'sup-1', c2: 'p7', c3: '', c4: '', c5: '', c6: '', t1: '', t2: '', t3: '', f1: '10', f2: '18.5', f3: '' });
    const draft = h.task.payload as unknown as ReadingDraft;
    expect(draftBlockers(draft)).toEqual([]);
    expect(draft.supplier).toEqual({ id: 'sup-1', name: 'Anand Foods' });
    expect(draft.lines.map((l) => [l.quantity, l.productId, l.rate])).toEqual([[10, 'p1', 40], [3, 'p7', 50], [2, 'p3', 18.5]]);
    expect(reply).toMatchObject({ buttons: [{ id: 'approve #12' }, { id: 'edit #12' }, { id: 'cancel #12' }], prompt: 'Task #12: approve it?' });
    expect(reply.body).toContain('Purchase order draft');
  });

  it('a new supplier typed in the box is used when "new" is picked', async () => {
    const h = build();
    const { token } = (await h.form.openForPending(link, user as never, 'conv1')).flow!;
    await answer(h, token, { c1: '__other__', t1: 'Ravi Traders', c2: '__new__', f1: '10', f2: '18' });
    const draft = h.task.payload as unknown as ReadingDraft;
    expect(draft.supplier.name).toBe('Ravi Traders');
    expect(draft.lines[1]!.isNew).toBe(true);
  });

  it('a product added as new then asks its selling price on the next round, and nothing else', async () => {
    const h = build();
    const { token } = (await h.form.openForPending(link, user as never, 'conv1')).flow!;
    const reply = await answer(h, token, { c1: 'sup-1', c2: '__new__', f1: '10', f2: '18' });
    expect(reply.body).toContain('A few details are still missing: tap *Fill in*.');
    expect(reply).toMatchObject({ buttons: [{ id: 'fill #12' }, { id: 'edit #12' }, { id: 'cancel #12' }] });
    const second = (await h.form.openForPending(link, user as never, 'conv1')).flow!;
    const data = second.data as Record<string, unknown>;
    expect(Object.entries(data).filter(([k, v]) => k.endsWith('_show') && v === true).map(([k]) => k)).toEqual(['f1_show']);
    expect(data.f1_label).toBe('Line 2 sell price');
  });

  it('a wrong answer changes nothing and opens the form again with what was typed', async () => {
    const h = build();
    const { token } = (await h.form.openForPending(link, user as never, 'conv1')).flow!;
    const reply = await answer(h, token, { c1: 'sup-1', c2: 'p7', f1: '0', f2: 'lots' });
    expect(h.drafts.edit).not.toHaveBeenCalled();
    expect(reply.body).toContain('Line 1 (Sugar 50kg): give the quantity as a number above zero.');
    expect(reply.body).toContain('Line 3 (Salt 1kg): give the price as a number.');
    expect(reply.flow!.data).toMatchObject({ c1_init: 'sup-1', c2_init: 'p7', f1_init: '0', f2_init: 'lots' });
  });

  it('a form for an older version of the draft changes nothing: a fresh one is sent for what is still missing', async () => {
    const h = build();
    const { token } = (await h.form.openForPending(link, user as never, 'conv1')).flow!;
    // Meanwhile the person typed a correction in the chat.
    await h.drafts.edit(null, h.task, [{ op: 'set', line: 1, field: 'quantity', value: 4 }], 1);
    const reply = await answer(h, token, { c1: 'sup-1', c2: 'p7', f1: '10', f2: '18' });
    expect(reply.body).toContain('The list changed after that form was sent, so nothing was changed.');
    expect((h.task.payload as unknown as ReadingDraft).lines[0]!.quantity).toBe(4);
    expect(reply.flow).toBeDefined();
  });

  it('a task that was approved, cancelled or replaced in the meantime is not touched', async () => {
    const h = build();
    const { token } = (await h.form.openForPending(link, user as never, 'conv1')).flow!;
    h.task.status = 'CANCELLED';
    const reply = await answer(h, token, { c1: 'sup-1', c2: 'p7', f1: '10', f2: '18' });
    expect(reply).toEqual({ body: 'Task #12 is no longer waiting, so nothing was changed.' });
    expect(h.drafts.edit).not.toHaveBeenCalled();
  });

  it('the same answer delivered twice changes the draft once', async () => {
    const h = build();
    const { token } = (await h.form.openForPending(link, user as never, 'conv1')).flow!;
    const values = { c1: 'sup-1', c2: 'p7', f1: '10', f2: '18' };
    await answer(h, token, values);
    await expect(answer(h, token, values)).rejects.toThrow('not taken: used');
    expect(h.drafts.edit).toHaveBeenCalledTimes(1);
  });

  it('a supplier id the form never offered is not taken', async () => {
    const h = build();
    const { token } = (await h.form.openForPending(link, user as never, 'conv1')).flow!;
    const reply = await answer(h, token, { c1: 'sup-from-another-company', c2: 'p7', f1: '10', f2: '18' });
    expect(reply.body).toContain('Choose the supplier.');
    expect(h.drafts.edit).not.toHaveBeenCalled();
  });
});
