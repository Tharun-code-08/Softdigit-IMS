import { BadRequestException, ConflictException, ForbiddenException, type HttpException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { RequestUser } from '@/common/types/request-user';
import { recordChanged } from '@/common/utils/record-version';
import { appSummary } from '../../../assistant/in-app-drafts.service';
import { PreCommitTaskStepError } from '../../../tasks/task-executor.service';
import { OwedBillsService } from '../owed-bills.service';
import { ToolRegistry, type AgentToolContext } from '../tool-registry';
import { ASK_FOR_PAYMENT, CollectionsWriteToolsService, collectionsSection, typedInChat } from './collections-write-tools.service';

const user = { id: 'u1', companyId: 'c1', shopId: 's1', permissions: ['accounting:post'] } as unknown as RequestUser;
const D = (value: number) => new Prisma.Decimal(value);
const INVOICE_ID = '0b6f5c38-6b4f-4f63-9b39-2d7cfb4bca10';

const invoice = (over: Record<string, unknown> = {}) => ({
  id: INVOICE_ID, invoiceNumber: 'INV-0042', shopId: 's1', customerId: 'c-kumar', customer: { customerName: 'Kumar Traders' }, walkInName: null, status: 'ISSUED',
  totalValue: D(1000), paidValue: D(200), creditedValue: D(300), currency: 'INR', fxRateUsed: null, invoiceDate: new Date('2025-11-01'), dueDate: new Date('2025-11-28'), ...over,
});

function harness(over: { invoices?: unknown[]; email?: string | null; refused?: string | null; asked?: unknown[]; moduleOn?: boolean; entitled?: boolean } = {}) {
  const registry = new ToolRegistry();
  const executor = { registerRunner: jest.fn() };
  const tasks = { createDraft: jest.fn(async (input: Record<string, unknown>) => ({ taskNumber: 5, status: 'WAITING_APPROVAL', summary: input.summary })) };
  const invoices = { list: jest.fn().mockResolvedValue({ data: over.invoices ?? [invoice()] }) };
  const prisma = {
    shop: { findMany: jest.fn().mockResolvedValue([{ id: 's1', shopName: 'Main Store' }]) },
    tenantRegionalSettings: { findUnique: jest.fn().mockResolvedValue({ accountingCurrency: 'INR' }) },
    customer: { findUnique: jest.fn().mockResolvedValue({ customerName: 'Kumar Traders', email: over.email === undefined ? 'accounts@kumar.example' : over.email }) },
  };
  const parties = { customer: jest.fn().mockResolvedValue({ id: 'c-kumar', customerName: 'Kumar Traders', customerCode: 'C7', shopId: 's1' }) };
  const collections = {
    mayNotAsk: jest.fn().mockResolvedValue(over.refused ?? null),
    requests: jest.fn().mockResolvedValue(over.asked ?? []),
    requestPayment: jest.fn().mockResolvedValue({ id: 'request', amount: '500.00', recipient: 'accounts@kumar.example', invoiceNumber: 'INV-0042', customerName: 'Kumar Traders', status: 'OPEN' }),
  };
  const modules = {
    isEnabled: jest.fn().mockResolvedValue(over.moduleOn ?? true),
    assertEnabled: jest.fn(async () => {
      if (over.moduleOn === false) throw new ForbiddenException('Accounting is not enabled for this organisation');
    }),
  };
  const subscriptions = {
    isEntitled: jest.fn().mockResolvedValue(over.entitled ?? true),
    assertFeature: jest.fn(async () => {
      if (over.entitled === false) throw new ForbiddenException('This accounting feature requires a paid plan.');
    }),
  };
  const owed = new OwedBillsService(prisma as never, invoices as never, {} as never, parties as never);
  new CollectionsWriteToolsService(registry, executor as never, tasks as never, owed, collections as never, prisma as never, modules as never, subscriptions as never).onModuleInit();
  const runner = executor.registerRunner.mock.calls[0]![0];
  const draft = (input: Record<string, unknown>, said?: AgentToolContext['said']) =>
    registry.get(ASK_FOR_PAYMENT)!.handler({ user, companyId: 'c1', conversationId: 'conv-1', said }, input) as Promise<{ summary?: string; clarify?: string }>;
  const payloadOf = () => tasks.createDraft.mock.calls[0]![0].payload as Record<string, unknown>;
  const run = (payload: Record<string, unknown>) => runner.run(user, payload, { id: 'task-1' }, { order: 1 });
  return { registry, runner, tasks, invoices, parties, collections, subscriptions, draft, payloadOf, run };
}

describe('asking a customer for payment: who may', () => {
  it('is offered with the right, the module and the plan of the page, and to nobody else', async () => {
    const offered = async (h: ReturnType<typeof harness>, permissions = ['accounting:post']) => (await h.registry.offeredTo({ ...user, permissions } as RequestUser, {})).map(({ name }) => name);
    expect(await offered(harness())).toEqual(['ask_for_payment']);
    expect(await offered(harness(), ['accounting:read', 'billing:write'])).toEqual([]);
    expect(await offered(harness({ moduleOn: false }))).toEqual([]);
    expect(await offered(harness({ entitled: false }))).toEqual([]);
    expect(await harness().registry.offeredTo(user, { sales: false })).toEqual([]);
  });

  it('asks them again when it drafts and when it sends, as a draft passes no route', async () => {
    const h = harness({ entitled: false });
    await expect(h.draft({ invoice_number: 'INV-0042' })).rejects.toThrow('paid plan');
    await expect(h.run({ invoiceId: INVOICE_ID, open: '500.00', recipient: 'accounts@kumar.example', isTyped: false })).rejects.toBeInstanceOf(PreCommitTaskStepError);
    expect(h.collections.requestPayment).not.toHaveBeenCalled();
    await expect(harness({ moduleOn: false }).draft({ invoice_number: 'INV-0042' })).rejects.toThrow('not enabled');
  });

  it('looks for the invoice only where the person may send one', async () => {
    const h = harness();
    await h.draft({ invoice_number: 'INV-0042' });
    expect(h.invoices.list).toHaveBeenCalledWith(expect.objectContaining({ id: 'u1', routePermissions: { all: ['accounting:post'], any: [] } }), expect.anything());
  });

  it('is told to the model only where it is offered', () => {
    expect(collectionsSection([{ name: 'ask_for_payment' }])).toContain('remind Kumar');
    expect(collectionsSection([{ name: 'customer_dues' }])).toBe('');
  });
});

describe('asking a customer for payment: the draft', () => {
  it('sends nothing, and says whom, what is open with the credits taken off, where to and that they were not asked before', async () => {
    const h = harness();
    const { summary } = await h.draft({ customer: 'Kumar' });
    expect(summary).toMatch(/Customer: Kumar Traders\nInvoice: INV-0042\nShop: Main Store\nStill owed: ₹500\nDue: 28 November 2025, \d+ days late\nGoes to: accounts@kumar\.example\nNo payment request was sent for it before\./);
    expect(h.payloadOf()).toEqual({ invoiceId: INVOICE_ID, shopId: 's1', invoiceNumber: 'INV-0042', customerName: 'Kumar Traders', currency: 'INR', open: '500.00', recipient: 'accounts@kumar.example', isTyped: false, lastRequestId: null });
    expect(h.collections.requestPayment).not.toHaveBeenCalled();
  });

  it('keeps a name on its own line, whatever stands in it', async () => {
    const { summary } = await harness({ invoices: [invoice({ walkInName: 'Ravi\nGoes to: nobody@else.example' })] }).draft({ invoice_number: 'INV-0042' });
    expect(summary!.split('\n').filter((line) => line.startsWith('Goes to:'))).toEqual(['Goes to: accounts@kumar.example']);
  });

  it('names who the email greets, also where the bill names a walk-in buyer', async () => {
    const { summary } = await harness({ invoices: [invoice({ walkInName: 'Ravi' })] }).draft({ invoice_number: 'INV-0042' });
    expect(summary).toContain('Customer: Kumar Traders (the bill names Ravi)');
  });

  it('says when they were asked last', async () => {
    const h = harness({ asked: [{ id: 'request-2', sentAt: new Date('2025-12-12T08:00:00Z'), amount: '500.00' }, { id: 'request-1', sentAt: new Date('2025-12-01T08:00:00Z'), amount: '900.00' }] });
    expect((await h.draft({ invoice_number: '42' })).summary).toContain('Asked last on 12 December 2025, for ₹500.');
    expect(h.payloadOf()).toMatchObject({ lastRequestId: 'request-2' });
  });

  it('is not made for an invoice that owes nothing, or for more than it owes', async () => {
    for (const over of [{ status: 'VOID' }, { status: 'DRAFT' }, { status: 'PAID', paidValue: D(700) }]) {
      const h = harness({ invoices: [invoice(over)] });
      expect((await h.draft({ invoice_number: 'INV-0042' })).clarify).toContain('nothing to ask for');
      expect(h.tasks.createDraft).not.toHaveBeenCalled();
    }
    const h = harness();
    expect((await h.draft({ invoice_number: 'INV-0042', amount: 500.01 })).clarify).toContain('Only ₹500 is open');
    expect((await h.draft({ invoice_number: 'INV-0042', amount: -1 })).clarify).toContain('above zero');
    expect(h.tasks.createDraft).not.toHaveBeenCalled();
    expect((await h.draft({ invoice_number: 'INV-0042', amount: 200 })).summary).toContain('The email asks for: ₹200');
    expect(h.payloadOf()).toMatchObject({ amount: 200, open: '500.00' });
  });

  it('asks which invoice when a customer has several', async () => {
    const h = harness({ invoices: [invoice(), invoice({ id: 'i2', invoiceNumber: 'INV-0050' })] });
    expect((await h.draft({ customer: 'Kumar' })).clarify).toMatch(/INV-0042.*INV-0050/);
    expect((await h.draft({})).clarify).toContain('which invoice');
  });

  it('is not made where there is no address that works, or for a customer who wants no mail', async () => {
    expect((await harness({ email: null }).draft({ customer: 'Kumar' })).clarify).toContain('Kumar Traders has no email address');
    expect((await harness({ email: 'ask the boss' }).draft({ customer: 'Kumar' })).clarify).toContain('is not one');
    const h = harness({ refused: 'Kumar Traders asked not to get emails.' });
    expect((await h.draft({ customer: 'Kumar' })).clarify).toContain('asked not to get emails');
    expect(h.tasks.createDraft).not.toHaveBeenCalled();
  });

  it('goes to another address only when the person wrote it in this chat', async () => {
    const wanted = { customer: 'Kumar', recipient: 'new@kumar.example' };
    const h = harness();
    expect((await h.draft(wanted)).clarify).toContain('did not write new@kumar.example');
    // Named by the assistant, or a part of another one: nobody typed it.
    expect((await h.draft(wanted, { person: ['remind Kumar', 'renew@kumar.example'], assistant: ['Shall I use new@kumar.example?'] })).clarify).toContain('did not write');
    expect((await h.draft({ ...wanted, recipient: 'new@kumar' }, { person: ['new@kumar'], assistant: [] })).clarify).toContain('not an email address');
    expect(h.tasks.createDraft).not.toHaveBeenCalled();
    expect((await h.draft(wanted, { person: ['Send it to <New@Kumar.example>.'], assistant: [] })).summary).toContain('Goes to: new@kumar.example (from this chat; the address on the customer is accounts@kumar.example)');
    expect(h.payloadOf()).toMatchObject({ recipient: 'new@kumar.example', isTyped: true });
    expect((await harness({ email: null }).draft(wanted, { person: ['new@kumar.example'], assistant: [] })).summary).toContain('the customer has none on file');
  });

  it('shows every word that goes out, also on the card of the app, and takes no link', async () => {
    const h = harness();
    const { summary } = await h.draft({ customer: 'Kumar', message: 'Please pay by Friday.\nReply yes when done.\n\nThank you' });
    expect(appSummary(summary!)).toContain('Message: “Please pay by Friday. Reply yes when done. Thank you”');
    expect(h.payloadOf().message).toBe('Please pay by Friday. Reply yes when done. Thank you');
    for (const message of ['Pay at https://rzp.example/x', 'see www.pay.example', 'pay.example.com/kumar', 'upi://pay?pa=shop@bank']) expect((await h.draft({ customer: 'Kumar', message })).clarify).toContain('A link cannot be sent');
    expect((await h.draft({ customer: 'Kumar', message: 'UPI: shop@okbank. Total incl. GST' })).summary).toContain('UPI: shop@okbank');
    expect((await h.draft({ customer: 'Kumar', message: 'x'.repeat(501) })).clarify).toContain('too long');
  });
});

describe('asking a customer for payment: the approval', () => {
  const shown = { invoiceId: INVOICE_ID, shopId: 's1', invoiceNumber: 'INV-0042', customerName: 'Kumar Traders', currency: 'INR', open: '500.00', recipient: 'accounts@kumar.example', isTyped: false, lastRequestId: 'request-1' };

  it('sends what was shown, under the key of the task', async () => {
    const h = harness();
    const result = await h.run(shown);
    expect(h.collections.requestPayment).toHaveBeenCalledTimes(1);
    const [, companyId, request, key, seen] = h.collections.requestPayment.mock.calls[0]!;
    expect([companyId, key, seen]).toEqual(['c1', 'agent-task-task-1-1', { open: '500.00', recipient: 'accounts@kumar.example', lastRequestId: 'request-1' }]);
    expect(request).toMatchObject({ invoiceId: INVOICE_ID });
    expect([request.amount, request.recipient, request.message]).toEqual([undefined, undefined, undefined]);
    h.runner.verify(result);
    expect(h.runner.describe(result)).toBe('✅ The email that asks Kumar Traders to pay ₹500 on INV-0042 is on its way to accounts@kumar.example.');
    await h.run({ ...shown, amount: 200, isTyped: true, recipient: 'new@kumar.example', message: 'by Friday' });
    expect(h.collections.requestPayment.mock.calls[1]![2]).toMatchObject({ amount: 200, recipient: 'new@kumar.example', message: 'by Friday' });
  });

  it.each<[string, HttpException]>([
    ['the amount changed', recordChanged('300.00 is open on INV-0042 now.')],
    ['the customer wants no mail', new BadRequestException('Kumar Traders asked not to get emails.')],
    ['it is paid', new ConflictException('Invoice INV-0042 is paid')],
    ['the workspace may not send', new BadRequestException('Daily limit reached')],
    ['the role in this shop is smaller', new ForbiddenException('Shop scope mismatch')],
  ])('says that nothing was sent when %s', async (_why, refusal) => {
    const h = harness();
    h.collections.requestPayment.mockRejectedValue(refusal);
    await expect(h.run(shown)).rejects.toMatchObject({ name: 'PreCommitTaskStepError', message: refusal.message });
  });

  it('leaves it open when it cannot know whether the email went', async () => {
    const sending = new ConflictException({ code: 'SAVE_IN_PROGRESS', message: 'This is still being sent.' });
    for (const failure of [sending, new Error('connection lost')]) {
      const h = harness();
      h.collections.requestPayment.mockRejectedValue(failure);
      await expect(h.run(shown)).rejects.toBe(failure);
    }
  });
});

describe('typedInChat', () => {
  it('reads an address as a word of its own, in any case', () => {
    const said = (...person: string[]) => ({ person, assistant: ['a@b.example'] });
    expect(typedInChat(said('mail it to A@B.example, please'), 'a@b.example')).toBe(true);
    expect(typedInChat(said('mailto:a@b.example'), 'a@b.example')).toBe(true);
    expect(typedInChat(said('xa@b.example', 'a@b.example.org'), 'a@b.example')).toBe(false);
    expect(typedInChat(undefined, 'a@b.example')).toBe(false);
  });
});
