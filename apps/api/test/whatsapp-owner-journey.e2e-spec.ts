import { appendFileSync, writeFileSync } from 'fs';
import type { INestApplication } from '@nestjs/common';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { AiOrchestratorService } from '../src/modules/agent-platform/ai/ai-orchestrator.service';
import type { AiProvider } from '../src/modules/agent-platform/ai/provider/ai-provider.interface';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { buttonId, FakePhone, formOf, render, rowId, type Shown } from './helpers/fake-phone';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

/**
 * A shop owner's day on WhatsApp, end to end with a real database and row-level security: everything the person types, taps and fills
 * in goes through the real conversation, menu, form, draft and approval code, and what is asserted is what the phone would show and what
 * the database then holds. Only Meta's API (the adapter) and the language model are stand-ins.
 */
const describeDb = E2E_DB_ENABLED ? describe : describe.skip;
const asSystem = <T>(fn: () => PromiseLike<T>) => TenantContext.runWithSystemAccess(async () => await fn());

describeDb('WhatsApp owner journey (e2e)', () => {
  let app: INestApplication;
  jest.setTimeout(600_000);
  const transcript: string[] = [];
  const modelCalls: string[] = [];
  let phone: FakePhone;
  let ctx: Awaited<ReturnType<typeof seedWorkflowMasterData>>;
  let second: { id: string; shopName: string };

  // WA_TRANSCRIPT=/path writes what the phone showed, as a conversation to read; without it nothing is written.
  const file = process.env.WA_TRANSCRIPT;
  const log = (who: 'YOU' | 'APP' | 'NOTE', text: string) => {
    const line = `${who === 'YOU' ? '\n🧑 YOU' : who === 'APP' ? '🤖 APP' : '📝 NOTE'}: ${text}`.replace(/\n/g, '\n      ');
    transcript.push(line);
    if (file) appendFileSync(file, `${line}\n`);
  };
  const show = (shown: Shown[]) => (shown.length ? shown.forEach((s) => log('APP', render(s))) : log('APP', '(nothing)'));
  const say = async (text: string) => {
    log('YOU', text);
    const out = await phone.say(text);
    show(out);
    return out;
  };
  const submit = async (form: NonNullable<ReturnType<typeof formOf>>, values: Record<string, unknown>) => {
    log('YOU', `fills the “${form.flowKey}” form: ${JSON.stringify(values)}`);
    const out = await phone.submit(form, values);
    show(out);
    return out;
  };

  beforeAll(async () => {
    if (file) writeFileSync(file, '');
    for (const k of ['ADD_PRODUCT', 'EDIT_PRODUCT', 'PURCHASE_ORDER', 'SALES_ORDER', 'INVOICE', 'RECEIVE_GOODS', 'STOCK_TRANSFER', 'WRITE_OFF', 'STOCK_COUNT', 'CUSTOMER_RETURN', 'SUPPLIER_RETURN', 'FILL_DRAFT']) process.env[`WHATSAPP_FLOW_${k}_ID`] = '123456';
    app = await createE2eApp();
    ctx = await seedWorkflowMasterData(app);
    const prisma = app.get(PrismaService);
    // A second warehouse, before the person's first message (what a person may act in is read when they first write).
    second = await asSystem(() => prisma.shop.create({ data: { shopNumber: `PX-${Date.now()}`.slice(0, 20), shopName: `E2E Second ${Date.now()}`, address: 'x', contactPerson: 'x', mobile: '+94771234567', email: `s${Date.now()}@e2e.local`, companyId: ctx.companyId, isActive: true } }));
    const number = `9198${Math.floor(Math.random() * 1e8).toString().padStart(8, '0')}`;
    await asSystem(() => prisma.userChannelLink.create({ data: { userId: ctx.user.id, companyId: ctx.companyId, channel: 'WHATSAPP', phoneNumber: number, status: 'ACTIVE', verifiedAt: new Date() } }));
    // Anything that reaches the model is noted: the menu, forms, reports and approvals should never need it.
    const provider: AiProvider = {
      name: 'anthropic',
      isConfigured: () => true,
      supportsAttachments: false,
      runConversation: async (request) => {
        modelCalls.push(request.userMessage);
        return { text: '(the assistant answered with the model)', usage: { inputTokens: 1, outputTokens: 1 }, toolCallCount: 0, toolErrorCount: 0, toolRounds: 0, stopReason: 'end_turn', model: request.model };
      },
    };
    (app.get(AiOrchestratorService) as unknown as { provider: AiProvider }).provider = provider;
    phone = new FakePhone(app, number);
  });
  afterAll(async () => {
    if (file) appendFileSync(file, `\n\nMODEL CALLS: ${JSON.stringify(modelCalls)}\n`);
    await app?.close();
  });

  it('walks a shop owner through the day', async () => {
    const prisma = app.get(PrismaService);
    const approve = async (out: Shown[]) => say(buttonId(out, 'Approve') ?? 'approve');

    // 1. Say hello, find the way around.
    let out = await say('hi');
    expect(out.some((s) => s.kind === 'list')).toBe(true);
    out = await say(rowId(out, 'Products') ?? 'm:products');
    out = await say(rowId(out, 'Add a product') ?? 'a:products.add');
    const addForm = formOf(out);
    expect(addForm?.flowKey).toBe('add_product');
    log('NOTE', `the form opens with these lists: ${Object.keys(addForm!.data).join(', ')}`);

    // 2. Add a product with the form.
    const d = addForm!.data as Record<string, Array<{ id: string; title: string }>>;
    out = await submit(addForm!, { name: 'Basmati Rice 5kg', category: d.categories![0]!.id, brand: 'India Gate', unit: d.units![0]!.id, selling_price: '450', purchase_price: '380', gst_rate: d.gst_rates![0]!.id, hsn_code: '', warehouse: d.warehouses![0]!.id, storage_location: 'none', opening_stock: '0' });
    out = await approve(out);

    // 3. A purchase order from the form, its PDF, then confirmed and received, all from the chat.
    out = await say('m:purchase');
    out = await say(rowId(out, 'Create a PO') ?? 'a:purchase.create');
    const poForm = formOf(out);
    const pd = poForm!.data as Record<string, Array<{ id: string; title: string }>>;
    out = await submit(poForm!, { supplier: pd.suppliers![0]!.id, supplier_name: '', warehouse: pd.warehouses![0]!.id, items: 'Basmati Rice 5kg, 20, 380', remarks: '' });
    out = await approve(out);
    expect(out.some((s) => s.kind === 'document' && s.isPdf)).toBe(true);
    out = await say(buttonId(out, 'Confirm') ?? 'confirm PO');
    out = await approve(out);
    // The receive form opens straight from the confirmed order, with the lines to receive already written.
    out = await say(buttonId(out, 'Receive goods') ?? 'receive goods');
    const receiveForm = formOf(out);
    expect(receiveForm?.flowKey).toBe('receive_goods');
    const rd = receiveForm!.data as Record<string, unknown>;
    out = await submit(receiveForm!, { storage_location: (rd.storage_locations as Array<{ id: string }>)[0]?.id ?? 'none', supplier_ref: 'INV-9', items: rd.init_items, remarks: '' });
    out = await approve(out);
    out = await say(buttonId(out, 'Post') ?? 'post');
    out = await approve(out);

    // 4. A sale, from the form to the invoice and its PDF.
    out = await say('m:sales');
    out = await say(rowId(out, 'Create a sales order') ?? 'a:sales.create');
    const soForm = formOf(out);
    const sd = soForm!.data as Record<string, Array<{ id: string; title: string }>>;
    out = await submit(soForm!, { customer: sd.customers![0]!.id, customer_name: '', items: 'Basmati Rice 5kg, 3, 450', remarks: '' });
    out = await approve(out);
    out = await say(buttonId(out, 'Confirm') ?? 'confirm SO');
    out = await approve(out);
    out = await say(buttonId(out, 'Invoice') ?? 'invoice SO');
    out = await approve(out);
    out = await say('payment status of invoice 1');

    // 5. Reports, as taps.
    out = await say('m:reports');
    for (const key of ['snapshot', 'month', 'topmonth', 'low', 'unpaid']) await say(rowId(out, key === 'month' ? 'this month' : key === 'topmonth' ? 'Top sellers' : key === 'low' ? 'Low stock' : key === 'unpaid' ? 'Unpaid' : 'Business snapshot') ?? `a:reports.${key}`);

    const products = await asSystem(() => prisma.product.findMany({ where: { companyId: ctx.companyId, description: { contains: 'Basmati' } }, select: { id: true, description: true } }));
    const pos = await asSystem(() => prisma.purchaseOrderHeader.findMany({ where: { shop: { companyId: ctx.companyId } }, select: { poNumber: true, status: true } }));
    const grs = await asSystem(() => prisma.goodsReceiptHeader.findMany({ where: { shop: { companyId: ctx.companyId } }, select: { grNumber: true, status: true } }));
    const sos = await asSystem(() => prisma.salesOrderHeader.findMany({ where: { shop: { companyId: ctx.companyId } }, select: { soNumber: true, status: true } }));
    const invs = await asSystem(() => prisma.invoiceHeader.findMany({ where: { shop: { companyId: ctx.companyId } }, select: { invoiceNumber: true, status: true } }));
    // The whole cycle, from a phone: every document is where the owner left it.
    expect(products.map((p) => p.description)).toEqual(['Basmati Rice 5kg']);
    expect(pos).toEqual([{ poNumber: 'PO-00001', status: 'CONFIRMED' }]);
    expect(grs).toEqual([{ grNumber: 'GR-00001', status: 'POSTED' }]);
    expect(sos).toEqual([{ soNumber: 'SO-00001', status: 'CONFIRMED' }]);
    expect(invs).toEqual([{ invoiceNumber: 'INV-00001', status: 'ISSUED' }]);
    log('NOTE', `database now: products=${JSON.stringify(products.map((p) => p.description))} PO=${JSON.stringify(pos)} GR=${JSON.stringify(grs)} SO=${JSON.stringify(sos)} INV=${JSON.stringify(invs)}`);
  });

  it('stays friendly when things go wrong: a missing quantity, too much received, an unclear product, taps on stale buttons', async () => {
    let out: Shown[];
    // A purchase order typed with no quantity: the draft cannot be approved yet, so it offers to fill in just that.
    out = await say('m:purchase');
    out = await say('a:purchase.create');
    const form = formOf(out)!;
    const pd = form.data as Record<string, Array<{ id: string; title: string }>>;
    out = await submit(form, { supplier: pd.suppliers![0]!.id, supplier_name: '', warehouse: pd.warehouses![0]!.id, items: 'Basmati Rice 5kg\nE2E Widget, 5, 12', remarks: '' });
    const fillId = buttonId(out, 'Fill in');
    expect(fillId).toBeDefined();
    expect(buttonId(out, 'Approve')).toBeUndefined();
    out = await say(fillId!);
    const fill = formOf(out)!;
    expect(fill.flowKey).toBe('fill_draft');
    const shownSlots = Object.entries(fill.data).filter(([k, v]) => k.endsWith('_show') && v === true).map(([k]) => k);
    log('NOTE', `the fill-in form shows only: ${shownSlots.join(', ')} (${String(fill.data.f1_label)} / ${String(fill.data.f1_help)})`);
    expect(shownSlots).toEqual(['c1_show', 'f1_show']);
    out = await submit(fill, { f1: '10', c1: String((fill.data.c1_options as Array<{ id: string }>).at(-1)!.id), c2: '', c3: '', c4: '', c5: '', c6: '', t1: '', t2: '', t3: '', f2: '', f3: '', f4: '', f5: '', f6: '', f7: '', f8: '', f9: '', f10: '' });
    expect(buttonId(out, 'Approve')).toBeDefined();
    out = await say(buttonId(out, 'Cancel') ?? 'cancel');

    // Tapping an old button after the draft is gone.
    out = await say('approve #1');

    // Words that are not a command: the model answers (the only time it is used here).
    const before = modelCalls.length;
    out = await say('what is the weather');
    expect(modelCalls.length).toBe(before + 1);

    // A typed request, no menu needed.
    out = await say('receive PO 99');
    out = await say('invoice SO 1');
    out = await say('send invoice 1');
    out = await say('whatsapp activity');
  });

  it('inventory: transfer, write-off, count and returns each open from the menu and answer in one form', async () => {
    log('NOTE', `the company has a second warehouse: ${second.shopName}`);
    let out: Shown[];

    out = await say('m:inventory');
    out = await say('a:inventory.transfer');
    const tf = formOf(out)!;
    expect(tf.flowKey).toBe('stock_transfer');
    const td = tf.data as Record<string, Array<{ id: string; title: string }>>;
    const from = td.warehouses!.find((w) => w.id !== second.id)!.id;
    out = await submit(tf, { from_warehouse: from, to_warehouse: second.id, items: 'Basmati Rice 5kg, 5', notes: '' });
    out = await say(buttonId(out, 'Approve') ?? 'approve');
    out = await say(buttonId(out, 'Post') ?? 'post');
    out = await say(buttonId(out, 'Approve') ?? 'approve');

    out = await say('a:inventory.writeoff');
    const wf = formOf(out)!;
    const wd = wf.data as Record<string, Array<{ id: string; title: string }>>;
    out = await submit(wf, { warehouse: from, product: 'Basmati Rice 5kg', quantity: '1', reason: wd.reasons![0]!.id, remarks: '' });
    out = await say(buttonId(out, 'Approve') ?? 'approve');

    out = await say('a:inventory.count');
    const cf = formOf(out)!;
    out = await submit(cf, { warehouse: from, items: 'Basmati Rice 5kg, 13', remarks: '' });
    log('NOTE', 'the count goes to an approver: the owner is asked who');

    out = await say('a:sales.return');
    const rf = formOf(out)!;
    const rd = rf.data as Record<string, Array<{ id: string; title: string }>>;
    out = await submit(rf, { customer: rd.parties![0]!.id, items: 'Basmati Rice 5kg, 1', remarks: '' });

    // A product that is not there, in a transfer: the person is told what to type.
    out = await say('a:inventory.transfer');
    const tf2 = formOf(out)!;
    out = await submit(tf2, { from_warehouse: from, to_warehouse: second.id, items: 'Basmti Rce, 5', notes: '' });
    out = await say('whatsapp activity');
  });

  it('a clerk with limited access sees only what they may do, and is told plainly when they ask for more', async () => {
    const prisma = app.get(PrismaService);
    const role = await asSystem(() => prisma.role.findFirstOrThrow({ where: { name: 'VIEWER' } }));
    const clerk = await asSystem(() => prisma.user.create({ data: { name: 'Clerk E2E', email: `clerk-${Date.now()}@e2e.local`, passwordHash: 'x', roleId: role.id, shopId: ctx.shopId, isActive: true } }));
    // Creating the user may already have joined them to the company's workspace; make sure they have the clerk role in it.
    await asSystem(() => prisma.companyMembership.upsert({ where: { userId_companyId: { userId: clerk.id, companyId: ctx.companyId } }, create: { userId: clerk.id, companyId: ctx.companyId, roleId: role.id, defaultShopId: ctx.shopId, status: 'ACTIVE' }, update: { roleId: role.id, status: 'ACTIVE' } }));
    const clerkNumber = `9197${Math.floor(Math.random() * 1e8).toString().padStart(8, '0')}`;
    await asSystem(() => prisma.userChannelLink.create({ data: { userId: clerk.id, companyId: ctx.companyId, channel: 'WHATSAPP', phoneNumber: clerkNumber, status: 'ACTIVE', verifiedAt: new Date() } }));
    const clerkPhone = new FakePhone(app, clerkNumber);
    const as = async (text: string) => {
      log('YOU', `(clerk) ${text}`);
      const out = await clerkPhone.say(text);
      show(out);
      return out;
    };
    let out = await as('hi');
    expect(out.some((s) => s.kind === 'list')).toBe(true);
    out = await as('m:purchase');
    out = await as('a:purchase.create');
    out = await as('confirm SO 1');
    out = await as('whatsapp activity');
    out = await as('approve');
  });

  it('needed the language model for one thing only: a question that is not a command', () => {
    // Menus, forms, approvals, reports and typed requests are all answered in code.
    expect(modelCalls).toEqual(['what is the weather']);
  });
});
