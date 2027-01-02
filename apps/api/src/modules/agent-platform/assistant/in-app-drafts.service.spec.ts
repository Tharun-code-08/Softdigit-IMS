import { MOBILE_APP_CLIENT } from '@/common/auth/app-session';
import { RequestContextStore } from '@/common/context/request-context';
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import type { RequestUser } from '@/common/types/request-user';
import { ToolRegistry } from '../ai/tools/tool-registry';
import { DraftEditError, buildReadingDraft } from '../reading/reading-draft';
import type { MatchedLine, MatchedReading } from '../reading/reading.types';
import { InAppDraftsService, STOPPED_DRAFT_VISIBLE_MS, toCard } from './in-app-drafts.service';

const user = { id: 'u1', companyId: 'c1', shopId: 's1', tenantShopIds: ['s1'], permissions: ['purchase_order:create', 'product:write'] } as unknown as RequestUser;

const line: MatchedLine = {
  index: 1, written: 'sugar', english: 'Sugar', code: null, quantity: 10, unit: 'bag', rate: 100, amount: null, mrp: null, crossedOut: false, note: null, unclear: [],
  match: { productId: 'p1', label: 'Sugar 50kg', code: null, uom: 'kg', score: 1, method: 'name', suggestions: [] }, issues: [],
};
const reading: MatchedReading = {
  kind: 'PURCHASE_ORDER', language: 'en', legibility: 'clear', party: { name: 'Ravi', phone: null, gstin: null, role: 'supplier' }, date: null, reference: null, total: null,
  lines: [line], transcript: '', notes: null, truncated: false, supplier: null, customer: null,
};
const payload = () => buildReadingDraft({ action: 'purchase_order', matched: reading, readingNumber: 7, shop: { id: 's1', number: 'S1', name: 'Main' }, today: '2026-12-10', catalog: new Map(), canCreateProducts: true });
const task = (over: Record<string, unknown> = {}) => ({ id: 't1', taskNumber: 12, type: 'reading.po', summary: 'PO draft', status: 'WAITING_APPROVAL', payload: payload(), createdAt: new Date('2026-12-10T00:00:00Z'), steps: [], ...over }) as never;

function build(found: unknown = task()) {
  const prisma = {
    userChannelLink: { findFirst: jest.fn().mockResolvedValue({ id: 'link1' }), create: jest.fn() },
    conversation: { findFirst: jest.fn().mockResolvedValue({ id: 'conv1' }) },
    agentTask: { findFirst: jest.fn().mockResolvedValue(found), findUnique: jest.fn().mockResolvedValue({ status: 'COMPLETED' }) },
  };
  const tasks = { findPending: jest.fn().mockResolvedValue(null), findStopped: jest.fn().mockResolvedValue(null) };
  const flow = { retryAs: jest.fn().mockResolvedValue({ ok: true, reply: 'Done', result: { id: 'po1' } }), approveAs: jest.fn() };
  const registry = new ToolRegistry();
  const drafts = { edit: jest.fn().mockResolvedValue({ draft: payload() }) };
  const config = { get: jest.fn() };
  const service = new InAppDraftsService(prisma as never, tasks as never, flow as never, registry, config as never, drafts as never);
  // The link and conversation lookups are not what these tests are about.
  jest.spyOn(service, 'linkFor').mockResolvedValue('link1');
  jest.spyOn(service, 'conversationFor').mockResolvedValue('conv1');
  return { service, prisma, tasks, flow, drafts, registry };
}

describe('InAppDraftsService: lists read from a photo', () => {
  it('shows a waiting draft with its list', async () => {
    const h = build();
    h.tasks.findPending.mockResolvedValue(task());
    const card = await h.service.pending(user, 'conv1');
    expect(card).toMatchObject({ id: 't1', status: 'WAITING_APPROVAL', list: { version: 1, action: 'purchase_order', lines: [expect.objectContaining({ index: 1 })] } });
  });

  it('keeps a list that stopped partway on screen for a day, but not an ordinary failed draft', async () => {
    const h = build();
    h.tasks.findStopped.mockResolvedValue(task({ status: 'FAILED' }));
    expect(await h.service.pending(user, 'conv1')).toMatchObject({ status: 'FAILED', list: { version: 1 } });
    const since = h.tasks.findStopped.mock.calls[0]![1] as Date;
    expect(Date.now() - since.getTime()).toBeGreaterThan(STOPPED_DRAFT_VISIBLE_MS - 5_000);
    h.tasks.findStopped.mockResolvedValue(task({ status: 'FAILED', type: 'partner.create_supplier', payload: { name: 'x' } }));
    expect(await h.service.pending(user, 'conv1')).toBeNull();
    h.tasks.findStopped.mockResolvedValue(null);
    expect(await h.service.pending(user, 'conv1')).toBeNull();
  });

  it('applies the person\u2019s changes with the version they saw, and returns the card as it now is', async () => {
    const h = build();
    const card = await h.service.editList(user, 't1', 1, [{ op: 'set', line: 1, field: 'quantity', value: 4 }]);
    expect(h.drafts.edit).toHaveBeenCalledWith(user, expect.objectContaining({ id: 't1' }), [{ op: 'set', line: 1, field: 'quantity', value: 4 }], 1);
    expect(card).toMatchObject({ id: 't1', list: expect.anything() });
  });

  it('refuses a change that makes no sense, one that is not a list, and a draft already decided', async () => {
    const h = build();
    await expect(h.service.editList(user, 't1', 1, [{ op: 'explode' }])).rejects.toMatchObject({ response: { code: 'DRAFT_EDIT_INVALID' } });
    h.drafts.edit.mockRejectedValue(new DraftEditError('There is no line 9 in this list.'));
    await expect(h.service.editList(user, 't1', 1, [{ op: 'remove', line: 9 }])).rejects.toMatchObject({ response: { code: 'DRAFT_EDIT_INVALID', message: 'There is no line 9 in this list.' } });
    const decided = build(task({ status: 'COMPLETED' }));
    await expect(decided.service.editList(user, 't1', 1, [{ op: 'confirm' }])).rejects.toMatchObject({ response: { code: 'DRAFT_DECIDED' } });
    expect(decided.drafts.edit).not.toHaveBeenCalled();
    await expect(decided.service.editList(user, 't1', 1, [{ op: 'confirm' }])).rejects.toBeInstanceOf(BadRequestException);
  });

  it('lets only the person who asked for it change it', async () => {
    const h = build(null);
    await expect(h.service.editList(user, 't1', 1, [{ op: 'confirm' }])).rejects.toBeInstanceOf(NotFoundException);
    expect(h.prisma.agentTask.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ requestedById: 'u1', companyId: 'c1' }) }));
    expect(h.drafts.edit).not.toHaveBeenCalled();
  });

  it('carries on a draft that stopped partway, once, and refuses one that is not stopped', async () => {
    const h = build(task({ status: 'FAILED' }));
    expect(await h.service.retry(user, 't1')).toEqual({ status: 'COMPLETED', reply: 'Done', result: { id: 'po1' } });
    expect(h.flow.retryAs).toHaveBeenCalledWith(user, expect.objectContaining({ id: 't1' }));
    const waiting = build();
    expect(await waiting.service.retry(user, 't1')).toMatchObject({ status: 'WAITING_APPROVAL', reply: expect.stringContaining('12') });
    expect(waiting.flow.retryAs).not.toHaveBeenCalled();
  });

  it('does not repeat a draft that moves money', async () => {
    const h = build(task({ status: 'FAILED', type: 'pay.supplier' }));
    h.registry.register({ name: 'pay_supplier', id: 'pay.supplier', description: 'pay', inputSchema: { type: 'object' }, requiredPermission: 'payment:create', featureFlag: 'purchase', confirmationRequired: true, stepUp: true, handler: jest.fn() } as never);
    await expect(h.service.retry(user, 't1')).rejects.toBeInstanceOf(ForbiddenException);
    expect(h.flow.retryAs).not.toHaveBeenCalled();
  });
});

describe('InAppDraftsService: the phone app\u2019s fingerprint', () => {
  const phone = { ...(user as object), appDeviceId: 'device-1' } as unknown as RequestUser;
  const config = { getOrThrow: () => 'secret-secret-secret-secret-secret', get: jest.fn() };

  function marked(over: Record<string, unknown> = {}) {
    const found = task({ type: 'catalog.update_product', payload: { productId: 'p1', changes: { isActive: false } }, ...over });
    const prisma = { agentTask: { findFirst: jest.fn().mockResolvedValue(found), findUnique: jest.fn().mockResolvedValue({ status: 'COMPLETED' }) } };
    const tasks = { findPending: jest.fn().mockResolvedValue(found), findStopped: jest.fn() };
    const flow = { approveAs: jest.fn().mockResolvedValue({ ok: true, reply: 'Done' }), retryAs: jest.fn() };
    const registry = new ToolRegistry();
    registry.register({
      name: 'update_product', id: 'catalog.update_product', description: 'change a product', inputSchema: { type: 'object' }, featureFlag: 'stock', confirmationRequired: true, handler: jest.fn(),
      phoneConfirm: (payload: unknown) => (payload as { changes?: { isActive?: boolean } }).changes?.isActive === false,
    });
    const service = new InAppDraftsService(prisma as never, tasks as never, flow as never, registry, config as never);
    jest.spyOn(service, 'linkFor').mockResolvedValue('link1');
    return { service, flow, tasks };
  }

  it('asks on the phone before a marked draft is approved, and not on the website', async () => {
    const h = marked();
    await expect(h.service.approve(phone, 't1', {})).rejects.toMatchObject({ response: { code: 'STEP_UP_REQUIRED' } });
    expect(h.flow.approveAs).not.toHaveBeenCalled();
    await expect(h.service.approve(user, 't1', {})).resolves.toMatchObject({ status: 'COMPLETED' });
    expect((await h.service.pending(phone, 'conv1'))!.stepUp).toBe(true);
    expect((await h.service.pending(user, 'conv1'))!.stepUp).toBe(false);
  });

  it('asks only for what the draft holds', async () => {
    const h = marked({ payload: { productId: 'p1', changes: { sellingPrice: 90 } } });
    await expect(h.service.approve(phone, 't1', {})).resolves.toMatchObject({ status: 'COMPLETED' });
    expect((await h.service.pending(phone, 'conv1'))!.stepUp).toBe(false);
  });

  it('asks again before a marked draft that stopped is carried on', async () => {
    const h = marked({ status: 'FAILED' });
    await expect(h.service.retry(phone, 't1', {})).rejects.toMatchObject({ response: { code: 'STEP_UP_REQUIRED' } });
    expect(h.flow.retryAs).not.toHaveBeenCalled();
  });
});

describe('InAppDraftsService: what an approval made', () => {
  function built(found: unknown, after: unknown, lines: unknown[] = []) {
    const prisma = {
      agentTask: { findFirst: jest.fn().mockResolvedValue(found), findUnique: jest.fn().mockResolvedValue(after) },
      goodsIssueReturnItem: { findMany: jest.fn().mockResolvedValue(lines) },
    };
    const flow = { approveAs: jest.fn().mockResolvedValue({ ok: true, reply: 'Done', result: { approver: 'Asha' } }) };
    const service = new InAppDraftsService(prisma as never, { findWaitingOnLink: jest.fn() } as never, flow as never, new ToolRegistry(), { get: jest.fn() } as never);
    jest.spyOn(service, 'linkFor').mockResolvedValue('link1');
    return { service, prisma, flow };
  }
  const counted = [
    { name: 'reading.create_stocktake', result: { id: 'count-1', sessionNumber: 'CNT-1' } },
    { name: 'reading.submit_stocktake', result: { sessionNumber: 'CNT-1', approver: 'Asha' } },
  ];

  it('answers with the record of the completed steps, also to an approve sent again', async () => {
    const done = { status: 'COMPLETED', steps: counted };
    const record = { kind: 'stock-count', id: 'count-1', number: 'CNT-1', nextStep: null };
    const first = built(task({ type: 'reading.stocktake', steps: [] }), done);
    expect(await first.service.approve(user, 't1')).toMatchObject({ status: 'COMPLETED', record });
    const again = built(task({ type: 'reading.stocktake', ...done }), null);
    expect(await again.service.approve(user, 't1')).toMatchObject({ status: 'COMPLETED', record });
    expect(again.flow.approveAs).not.toHaveBeenCalled();
  });

  it('sends nobody to confirm a purchase order who may not', async () => {
    const steps = [{ name: 'purchase.create_po', result: { id: 'po-1', poNumber: 'PO-1', status: 'DRAFT' } }];
    const nextFor = async (permissions: string[]) => {
      const { service } = built(task({ type: 'purchase.create_po' }), { status: 'COMPLETED', steps });
      return (await service.approve({ ...user, permissions } as RequestUser, 't1')).record;
    };
    const record = { kind: 'purchase-order', id: 'po-1', number: 'PO-1' };
    expect(await nextFor(['purchase_order:create', 'purchase_order:approve'])).toEqual({ ...record, nextStep: 'CONFIRM_ORDER' });
    expect(await nextFor(['purchase_order:create'])).toEqual({ ...record, nextStep: null });
  });

  it('reads which goods issue an unused stock return came back from', async () => {
    const steps = [{ name: 'reading.create_gi_return', result: { id: 'ret-1' } }];
    const line = (id: string) => ({ giItem: { header: { id, giNumber: `GI-${id}` } } });
    const one = built(task({ type: 'reading.gi_return' }), { status: 'COMPLETED', steps }, [line('1'), line('1')]);
    expect((await one.service.approve(user, 't1')).record).toEqual({ kind: 'goods-issue', id: '1', number: 'GI-1', nextStep: null });
    const two = built(task({ type: 'reading.gi_return' }), { status: 'COMPLETED', steps }, [line('1'), line('2')]);
    expect((await two.service.approve(user, 't1')).record).toEqual({ kind: 'goods-issue', id: null, number: null, nextStep: null });
  });

  it('finds the one waiting draft, with its chat when a saved chat holds it', async () => {
    const h = built(null, null);
    const tasks = (h.service as unknown as { tasks: { findWaitingOnLink: jest.Mock } }).tasks;
    tasks.findWaitingOnLink.mockResolvedValue({ id: 't1', type: 'reading.po', taskNumber: 12, conversationId: 'c-2', conversation: { title: 'Bills' } });
    expect(await h.service.waiting(user)).toEqual({ id: 't1', type: 'reading.po', taskNumber: 12, chatId: 'c-2' });
    tasks.findWaitingOnLink.mockResolvedValue({ id: 't1', type: 'reading.po', taskNumber: 12, conversationId: 'c-1', conversation: { title: null } });
    expect(await h.service.waiting(user)).toMatchObject({ chatId: null });
    expect(tasks.findWaitingOnLink).toHaveBeenCalledWith('link1');
  });
});

describe('InAppDraftsService: required company fields', () => {
  const phoneRequest = <T>(run: () => Promise<T>) => RequestContextStore.run({ requestId: 'r1', client: MOBILE_APP_CLIENT }, run);

  function built(checked: unknown) {
    const found = task({ type: 'partner.create_supplier', payload: { supplierName: 'Acme' } });
    const prisma = { agentTask: { findFirst: jest.fn().mockResolvedValue(found), findUnique: jest.fn().mockResolvedValue({ status: 'COMPLETED' }) } };
    const ran = jest.fn();
    const flow = {
      approveAs: jest.fn(async (_user: unknown, current: unknown, beforeRun?: (t: unknown) => Promise<{ refused?: string }>) => {
        const gate = beforeRun ? await beforeRun(current) : {};
        if (gate.refused) return { ok: false, reply: gate.refused };
        ran();
        return { ok: true, reply: 'Done' };
      }),
    };
    const fieldRules = { check: jest.fn().mockResolvedValue(checked) };
    const service = new InAppDraftsService(prisma as never, {} as never, flow as never, new ToolRegistry(), { get: jest.fn() } as never, null, fieldRules as never);
    jest.spyOn(service, 'linkFor').mockResolvedValue('link1');
    return { service, fieldRules, ran };
  }
  const missing = [{ module: 'suppliers', record: 'Suppliers', records: 1, key: 'zone', label: 'Zone', type: 'text' }];

  it('leaves the draft waiting in the phone app and says what is needed', async () => {
    const h = built({ missing });
    const values = { suppliers: {} };
    expect(await phoneRequest(() => h.service.approve(user, 't1', {}, values))).toEqual({
      status: 'WAITING_APPROVAL', reply: expect.stringContaining('requires Zone (Suppliers).'), missingFields: missing,
    });
    expect(h.fieldRules.check).toHaveBeenCalledWith(user, expect.objectContaining({ id: 't1' }), values);
    expect(h.ran).not.toHaveBeenCalled();
  });

  it('runs once nothing is missing, and never checks an approval from the website', async () => {
    const filled = built({});
    await expect(phoneRequest(() => filled.service.approve(user, 't1'))).resolves.toMatchObject({ status: 'COMPLETED' });
    const web = built({ missing });
    await expect(web.service.approve(user, 't1')).resolves.toMatchObject({ status: 'COMPLETED' });
    expect(web.fieldRules.check).not.toHaveBeenCalled();
  });
});

describe('a list that stopped part way', () => {
  it('says when it is not known what was saved, as it cannot be carried on then', () => {
    expect(toCard(task({ status: 'FAILED', outcomeUnknown: true }))).toMatchObject({ outcomeUnknown: true });
    expect(toCard(task({ status: 'FAILED', outcomeUnknown: false }))).not.toHaveProperty('outcomeUnknown');
  });
});
