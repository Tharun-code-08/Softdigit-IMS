import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import type { RequestUser } from '@/common/types/request-user';
import { ToolRegistry } from '../ai/tools/tool-registry';
import { DraftEditError, buildReadingDraft } from '../reading/reading-draft';
import type { MatchedLine, MatchedReading } from '../reading/reading.types';
import { InAppDraftsService, STOPPED_DRAFT_VISIBLE_MS } from './in-app-drafts.service';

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
