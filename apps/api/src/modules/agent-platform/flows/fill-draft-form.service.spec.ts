import type { MissingField } from '../reading/missing-fields';
import type { ReadingDraft } from '../reading/reading-draft';
import { CHOICE_SLOTS, FIGURE_SLOTS, FILL_DRAFT_FLOW_JSON, TEXT_SLOTS } from './fill-draft.flow';
import { buildFillForm, fieldKey, FillDraftFormService, typedHelp } from './fill-draft-form.service';
import { FLOW_LIMITS } from './flow-json-limits';

const link = { id: 'link1', companyId: 'c1', userId: 'u1' } as never;
const user = { id: 'u1', role: 'OWNER', companyId: 'c1', shopId: 's1', permissions: ['shop:write', 'product:write'] } as never;
const baseDraft = (over: Partial<ReadingDraft> = {}): ReadingDraft => ({
  reading: true, version: 3, action: 'purchase_order', readingNumber: 5, shop: { id: 's1', number: 'S1', name: 'Main' }, poDate: '2026-12-17', supplier: { id: null, name: null }, remarks: null, requires: [],
  lines: [
    { index: 1, name: 'Sugar 50kg', written: 'Sugar', productId: 'p1', label: 'Sugar 50kg', suggestions: [], isNew: false, unit: 'bag', quantity: null, rate: 40, rateFromCatalog: false, sellingPrice: null, removed: false, removedWhy: null, doubts: [] },
    { index: 2, name: 'Rce 5kg', written: 'Rce', productId: null, label: null, suggestions: [{ id: 'p7', label: 'Rice 5kg' }], isNew: false, unit: null, quantity: 3, rate: 50, rateFromCatalog: false, sellingPrice: null, removed: false, removedWhy: null, doubts: [] },
  ],
  ...over,
}) as ReadingDraft;

const figure = (line: number, field: 'quantity' | 'rate' | 'sellingPrice' = 'quantity'): MissingField => ({ kind: 'figure', line, name: `Item ${line}`, field, current: null, allowZero: false, why: 'the quantity is missing' });

describe('buildFillForm: returned stock asks the condition as a pick', () => {
  it('a condition is a choice slot with the four conditions, and the typed help says how to answer', () => {
    const fields: MissingField[] = [{ kind: 'condition', line: 2, name: 'Rice (RICE)', why: 'what condition did it come back in?' }];
    const { data, shown } = buildFillForm(baseDraft({ action: 'gi_return' }), 12, fields, []);
    expect(shown.map((s) => [s.field.kind, s.slot])).toEqual([['condition', 'c1']]);
    expect((data as Record<string, unknown>).c1_options).toEqual(expect.arrayContaining([expect.objectContaining({ id: 'GOOD' }), expect.objectContaining({ id: 'OPENED' }), expect.objectContaining({ id: 'DAMAGED' }), expect.objectContaining({ id: 'EXPIRED' })]));
    expect(typedHelp(12, fields)).toContain('Type *2 good*');
    expect(fieldKey(fields[0]!)).toBe('condition:2');
  });
});

describe('buildFillForm: only what is missing, each in a slot of its kind', () => {
  it('shows the fields asked and hides every other slot', () => {
    const fields: MissingField[] = [
      { kind: 'party', side: 'supplier', current: null, newAllowed: true, why: 'Who is the supplier? The paper does not say.' },
      figure(1),
      { kind: 'product', line: 2, name: 'Rce 5kg', choices: [{ id: 'p7', label: 'Rice 5kg' }], allowNew: true, why: 'not in your products' },
    ];
    const { data, shown, deferred } = buildFillForm(baseDraft(), 12, fields, [{ id: 'sup-1', name: 'Anand Foods' }]);
    expect(deferred).toBe(0);
    expect(shown.map((s) => [s.field.kind, s.slot, s.otherSlot])).toEqual([['party', 'c1', 't1'], ['figure', 'f1', undefined], ['product', 'c2', undefined]]);
    expect(data).toMatchObject({
      intro: '3 details are missing from task #12. Fill them in and save.',
      c1_show: true, c1_options: [{ id: 'sup-1', title: 'Anand Foods' }, { id: '__other__', title: 'New supplier (type below)' }],
      t1_show: true, t1_label: 'New supplier name',
      f1_show: true, f1_label: 'Line 1 quantity', f1_help: 'Item 1: the quantity is missing', f1_init: '',
      c2_show: true, c2_options: [{ id: 'p7', title: 'Rice 5kg' }, { id: '__new__', title: 'Add as a new product' }, { id: '__remove__', title: 'Leave it out' }],
      c3_show: false, t2_show: false, f2_show: false,
    });
    expect(String(data.c2_text)).toContain('Line 2: “Rce 5kg” is not in your products. Pick the right one, add it as a new product, or leave it out.');
    expect(shown[0]!.parties).toEqual({ 'sup-1': 'Anand Foods' });
  });

  it('a value the reading was unsure of starts as what it read, to confirm or correct', () => {
    const { data } = buildFillForm(baseDraft(), 1, [{ ...figure(1), current: 12 } as MissingField], []);
    expect(data.f1_init).toBe('12');
  });

  it('labels a number by what it is on this kind of draft, within Meta’s 20 characters', () => {
    const labels = (action: ReadingDraft['action'], field: 'quantity' | 'rate' | 'sellingPrice') => buildFillForm(baseDraft({ action }), 1, [figure(123, field)], []).data.f1_label;
    expect(labels('purchase_order', 'rate')).toBe('Line 123 rate');
    expect(labels('sales_order', 'rate')).toBe('Line 123 price');
    expect(labels('stocktake', 'quantity')).toBe('Line 123 count');
    expect(labels('price_change', 'sellingPrice')).toBe('Line 123 new price');
    expect(labels('purchase_order', 'sellingPrice')).toBe('Line 123 sell price');
    expect(String(labels('purchase_order', 'sellingPrice')).length).toBeLessThanOrEqual(FLOW_LIMITS.label);
  });

  it('more than the slots hold waits for the next round, and says so', () => {
    const fields = Array.from({ length: FIGURE_SLOTS + 3 }, (_, i) => figure(i + 1));
    const { data, shown, deferred } = buildFillForm(baseDraft(), 4, fields, []);
    expect(shown).toHaveLength(FIGURE_SLOTS);
    expect(deferred).toBe(3);
    expect(data.intro).toBe(`${FIGURE_SLOTS} details are missing from task #4. Fill them in and save. 3 more come after this.`);
  });

  it('a person with no one on file to choose: a name box when a new one may be added, nothing when it may not', () => {
    const party = (newAllowed: boolean): MissingField => ({ kind: 'party', side: 'customer', current: 'Selvi', newAllowed, why: 'Who?' });
    const open = buildFillForm(baseDraft(), 1, [party(true)], []);
    expect(open.shown).toEqual([expect.objectContaining({ slot: 't1', otherSlot: 't1' })]);
    expect(open.data).toMatchObject({ t1_label: 'Customer name', t1_init: 'Selvi', c1_show: false });
    expect(buildFillForm(baseDraft(), 1, [party(false)], []).shown).toEqual([]);
  });

  it('a name read that is on file starts chosen; one that is not starts in the new-name box', () => {
    const party: MissingField = { kind: 'party', side: 'customer', current: 'kumar stores', newAllowed: true, why: 'x' };
    expect(buildFillForm(baseDraft(), 1, [party], [{ id: 'cu-1', name: 'Kumar Stores' }]).data).toMatchObject({ c1_init: 'cu-1', t1_init: '' });
    expect(buildFillForm(baseDraft(), 1, [{ ...party, current: 'Selvi' } as MissingField], [{ id: 'cu-1', name: 'Kumar Stores' }]).data).toMatchObject({ c1_init: '', t1_init: 'Selvi' });
  });

  it('keeps what was typed in the last round, by field, and drops a kept choice that is not offered', () => {
    const fields: MissingField[] = [figure(1), { kind: 'product', line: 2, name: 'Rce', choices: [{ id: 'p7', label: 'Rice' }], allowNew: false, why: '' }];
    const { data } = buildFillForm(baseDraft(), 1, fields, [], { [fieldKey(fields[0]!)]: '7', [fieldKey(fields[1]!)]: 'p-gone' });
    expect(data).toMatchObject({ f1_init: '7', c1_init: '' });
    expect(buildFillForm(baseDraft(), 1, fields, [], { [fieldKey(fields[1]!)]: 'p7' }).data.c1_init).toBe('p7');
  });

  it('declares exactly the data keys the screen declares, and every option list and title fits', () => {
    const many = Array.from({ length: 300 }, (_, i) => ({ id: `s${i}`, name: `A supplier with a long name number ${i}` }));
    const { data } = buildFillForm(baseDraft(), 1, [{ kind: 'party', side: 'supplier', current: null, newAllowed: true, why: 'x' }], many);
    expect(Object.keys(data).sort()).toEqual(Object.keys(FILL_DRAFT_FLOW_JSON.screens[0]!.data).sort());
    const options = data.c1_options as Array<{ title: string }>;
    expect(options.length).toBeLessThanOrEqual(FLOW_LIMITS.options);
    for (const o of options) expect(o.title.length).toBeLessThanOrEqual(FLOW_LIMITS.optionTitle);
    for (let i = 1; i <= TEXT_SLOTS; i += 1) expect(String(data[`t${i}_label`]).length).toBeLessThanOrEqual(FLOW_LIMITS.label);
    expect(CHOICE_SLOTS).toBeGreaterThan(0);
  });
});

describe('typedHelp: the same, as words to type, when the form is not set up', () => {
  it('says each missing thing with the exact words that fix it', () => {
    const text = typedHelp(12, [
      { kind: 'party', side: 'customer', current: null, newAllowed: true, why: 'Who is the customer? The paper does not say.' },
      figure(1),
      { kind: 'figure', line: 3, name: 'Salt', field: 'rate', current: null, allowZero: true, why: 'the price is missing' },
      { kind: 'product', line: 2, name: 'Rce', choices: [], allowNew: false, why: '' },
      { kind: 'leave_out', line: 4, name: 'Tea', why: 'the same product as line 1' },
    ]);
    expect(text).toContain('Task #12 still needs:');
    expect(text).toContain('Type *customer <name>*');
    expect(text).toContain('Line 1 (Item 1): the quantity is missing. Type *1 qty <number>*');
    expect(text).toContain('Type *3 rate <number>*');
    expect(text).toContain('Type *line 2 is <product name>*, or *remove 2*');
    expect(text).toContain('Type *remove 4*');
  });
});

describe('FillDraftFormService.openForPending', () => {
  const task = (draft: unknown, over: Record<string, unknown> = {}) => ({ id: 't1', taskNumber: 12, status: 'WAITING_APPROVAL', payload: draft, ...over });
  function build(options: { pending?: unknown; flowId?: string | null; workspaces?: string } = {}) {
    const prisma = { supplier: { findMany: jest.fn().mockResolvedValue([{ id: 'sup-1', supplierName: 'Anand Foods' }]) }, customer: { findMany: jest.fn().mockResolvedValue([]) } };
    const tasks = { findPending: jest.fn().mockResolvedValue(options.pending === undefined ? task(baseDraft()) : options.pending) };
    const sessions = { open: jest.fn().mockResolvedValue({ token: 'tok-fill' }) };
    const cfg: Record<string, string | undefined> = { WHATSAPP_FLOW_FILL_DRAFT_ID: options.flowId === null ? undefined : (options.flowId ?? '777'), WHATSAPP_FLOWS_COMPANY_IDS: options.workspaces };
    const service = new FillDraftFormService(prisma as never, tasks as never, sessions as never, { get: (k: string) => cfg[k] } as never);
    return { service, prisma, tasks, sessions };
  }

  it('opens a form with only the missing fields, remembering the draft, its version and what each slot means', async () => {
    const h = build();
    const reply = await h.service.openForPending(link, user, 'conv-1');
    expect(reply).toMatchObject({ body: expect.stringContaining('details are missing from task #12'), flow: { flowKey: 'fill_draft', flowId: '777', token: 'tok-fill', screen: 'FILL_DRAFT', cta: 'Fill in details' } });
    const context = h.sessions.open.mock.calls[0][0].context;
    expect(context).toMatchObject({ taskId: 't1', taskNumber: 12, version: 3 });
    expect(context.shown.map((s: { field: MissingField }) => s.field.kind)).toEqual(['party', 'figure', 'product']);
    expect(h.prisma.supplier.findMany.mock.calls[0][0].where).toEqual({ companyId: 'c1', isActive: true });
  });

  it('a new product is offered only to someone who may add products', async () => {
    const h = build();
    await h.service.openForPending(link, { ...(user as object), permissions: ['shop:write'] } as never, 'conv-1');
    const product = h.sessions.open.mock.calls[0][0].context.shown.find((s: { field: MissingField }) => s.field.kind === 'product');
    expect(product.field.allowNew).toBe(false);
  });

  it('says so when nothing is waiting, when another task is, or when nothing can be filled in', async () => {
    expect((await build({ pending: null }).service.openForPending(link, user, 'conv-1')).body).toBe('Nothing is waiting to be filled in.');
    expect((await build({ pending: task({ not: 'a reading draft' }) }).service.openForPending(link, user, 'conv-1')).body).toBe('Nothing is waiting to be filled in.');
    expect((await build().service.openForPending(link, user, 'conv-1', 9)).body).toContain('That list (#9) is not the one waiting now. Task #12 is.');
    const complete = baseDraft({ supplier: { id: 's', name: 'Anand' }, lines: [baseDraft().lines[0]!] });
    complete.lines[0]!.quantity = 5;
    expect((await build({ pending: task(complete) }).service.openForPending(link, user, 'conv-1')).body).toBe('Nothing is missing: task #12 can be approved.');
    const empty = baseDraft({ supplier: { id: 's', name: 'Anand' }, lines: [{ ...baseDraft().lines[0]!, removed: true }] });
    expect((await build({ pending: task(empty) }).service.openForPending(link, user, 'conv-1')).body).toContain('Nothing on task #12 can be filled in here');
  });

  it('a workspace the forms are not offered to is told what to type, like one without the Flow set up', async () => {
    const h = build({ workspaces: 'other-company', pending: task(baseDraft(), { companyId: 'c1' }) });
    const reply = await h.service.openForPending(link, user, 'conv-1');
    expect(reply.body).toContain('Task #12 still needs:');
    expect(h.sessions.open).not.toHaveBeenCalled();
    const listed = build({ workspaces: 'c1, other-company', pending: task(baseDraft(), { companyId: 'c1' }) });
    expect(await listed.service.openForPending(link, user, 'conv-1')).toHaveProperty('flow');
    expect(listed.service.isAvailable('c1')).toBe(true);
    expect(listed.service.isAvailable('c9')).toBe(false);
  });

  it('without the form set up, says what to type instead, and opens no session', async () => {
    const h = build({ flowId: null });
    const reply = await h.service.openForPending(link, user, 'conv-1');
    expect(reply.body).toContain('Task #12 still needs:');
    expect(reply).not.toHaveProperty('flow');
    expect(h.sessions.open).not.toHaveBeenCalled();
  });
});
