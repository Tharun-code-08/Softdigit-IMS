import { ConflictException } from '@nestjs/common';
import { DraftEditError } from './reading-draft';
import { ListDraftChatService } from './list-draft-chat.service';

jest.mock('./reading-draft.service', () => ({ ReadingDraftService: class {}, isReadingDraft: (p: unknown) => Boolean(p && (p as { kind?: string }).kind === 'list') }));
jest.mock('./reading-draft', () => {
  const actual = jest.requireActual('./reading-draft');
  return { ...actual, draftBlockers: (d: { blockers?: string[] }) => d.blockers ?? [] };
});

const link = { id: 'link-1', companyId: 'c1' } as never;
const conversation = { id: 'conv-1' } as never;
const user = { id: 'u1', companyId: 'c1', permissions: [] };
const pending = (extra: Record<string, unknown> = {}) => ({ id: 't1', taskNumber: 8, summary: 'S', payload: { kind: 'list', action: 'purchase_order', version: 3, lines: [], blockers: [], ...extra } }) as never;

function harness() {
  const links = { buildRequestUser: jest.fn().mockResolvedValue(user) };
  const tasks = { findStopped: jest.fn().mockResolvedValue(null) };
  const taskFlow = { retryAs: jest.fn().mockResolvedValue({ ok: true, reply: 'Done' }) };
  const drafts = {
    createFromReading: jest.fn().mockResolvedValue({ taskNumber: 9, summary: 'Draft 9', payload: { kind: 'list', blockers: [] } }),
    edit: jest.fn().mockResolvedValue({ summary: 'Updated list', blockers: [] }),
  };
  const prisma = { product: { findMany: jest.fn().mockResolvedValue([]) } };
  const service = new ListDraftChatService(links as never, tasks as never, taskFlow as never, drafts as never, prisma as never);
  return { service, links, tasks, taskFlow, drafts, prisma };
}
const ids = (r: { buttons?: { id: string }[] } | null) => r?.buttons?.map((b) => b.id);

describe('ListDraftChatService', () => {
  it('turns a choice button into the draft, with no AI call, and offers Approve / Edit / Cancel', async () => {
    const h = harness();
    const out = await h.service.handle(link, conversation, 'reading 41 po', null);
    expect(h.drafts.createFromReading).toHaveBeenCalledWith(user, 'c1', 'conv-1', 41, 'purchase_order', {});
    expect(out?.body).toBe('Draft 9');
    expect(ids(out)).toEqual(['approve #9', 'edit #9', 'cancel #9']);
    await h.service.handle(link, conversation, 'reading 41 products', pending());
    expect(h.drafts.createFromReading).toHaveBeenLastCalledWith(user, 'c1', 'conv-1', 41, 'add_products', {});
  });

  it('says plainly when the draft cannot be made', async () => {
    const h = harness();
    h.drafts.createFromReading.mockRejectedValueOnce(new Error('This person may not add products'));
    const out = await h.service.handle(link, conversation, 'reading 41 products', null);
    expect(out?.body).toContain('may not add products');
    expect(out?.buttons).toBeUndefined();
  });

  it('"all good" sets the condition of every line that is still in a returned-stock draft, and a menu tap makes the return', async () => {
    const h = harness();
    await h.service.handle(link, conversation, 'all good', pending({ action: 'gi_return', lines: [{ index: 1, removed: false }, { index: 2, removed: true }, { index: 3, removed: false }] }));
    expect(h.drafts.edit).toHaveBeenCalledWith(user, expect.anything(), [{ op: 'set', line: 1, field: 'condition', value: 'good' }, { op: 'set', line: 3, field: 'condition', value: 'good' }], 3);
    await h.service.handle(link, conversation, 'reading 41 gir', null);
    expect(h.drafts.createFromReading).toHaveBeenLastCalledWith(user, 'c1', 'conv-1', 41, 'gi_return', {});
  });

  it('retries a task that stopped partway, and says so when nothing did', async () => {
    const h = harness();
    expect((await h.service.handle(link, conversation, 'retry', null))?.body).toContain('nothing to retry');
    h.tasks.findStopped.mockResolvedValueOnce({ id: 'f1', taskNumber: 5 });
    expect((await h.service.handle(link, conversation, ' Retry ', null))?.body).toBe('Done');
    expect(h.taskFlow.retryAs).toHaveBeenCalledWith(user, { id: 'f1', taskNumber: 5 });
  });

  it('shows what can be written when Edit is tapped, and blocks approving while something needs fixing', async () => {
    const h = harness();
    const out = await h.service.handle(link, conversation, 'edit #8', pending());
    expect(out?.body).toContain('3 qty 20');
    expect(ids(out)).toEqual(['approve #8', 'edit #8', 'cancel #8']);
    expect(ids(await h.service.handle(link, conversation, 'edit', pending({ blockers: ['x'] })))).toEqual(['fill #8', 'edit #8', 'cancel #8']);
    expect((await h.service.handle(link, conversation, 'edit #3', pending()))?.body).toContain('not the one waiting');
  });

  it('applies a correction in plain words at the version the person was looking at, and shows the new list', async () => {
    const h = harness();
    const task = pending();
    const out = await h.service.handle(link, conversation, '3 qty 20\nremove 5', task);
    expect(h.drafts.edit).toHaveBeenCalledWith(user, task, [{ op: 'set', line: 3, field: 'quantity', value: 20 }, { op: 'remove', line: 5 }], 3);
    expect(out?.body).toBe('Updated list');
    expect(ids(out)).toEqual(['approve #8', 'edit #8', 'cancel #8']);
  });

  it('"line 2 is X" picks the one product that name means, else renames the line and says it is new', async () => {
    const h = harness();
    h.prisma.product.findMany.mockResolvedValueOnce([{ id: 'p9', description: 'Parle-G 100g', productCode: 'PG', uom: 'pcs', barcodes: [] }]);
    await h.service.handle(link, conversation, 'line 2 is Parle-G 100g', pending());
    expect(h.drafts.edit.mock.calls[0]![2]).toEqual([{ op: 'use_product', line: 2, productId: 'p9', label: 'Parle-G 100g (PG)' }]);

    const out = await h.service.handle(link, conversation, 'line 4 is Mystery Biscuit', pending());
    expect(h.drafts.edit.mock.calls[1]![2]).toEqual([{ op: 'set', line: 4, field: 'name', value: 'Mystery Biscuit' }]);
    expect(out?.body).toContain('not in your products yet');
  });

  it('keeps the draft as it was when a change is refused', async () => {
    const h = harness();
    h.drafts.edit.mockRejectedValueOnce(new DraftEditError('There is no line 40.'));
    expect((await h.service.handle(link, conversation, '40 qty 2', pending()))?.body).toBe('There is no line 40. Nothing was changed.');
    h.drafts.edit.mockRejectedValueOnce(new ConflictException('x'));
    expect((await h.service.handle(link, conversation, '3 qty 2', pending()))?.body).toContain('changed in the meantime');
  });

  it('leaves everything else to the assistant: other words, no waiting list, or a draft that is not a list', async () => {
    const h = harness();
    expect(await h.service.handle(link, conversation, 'make it cheaper', pending())).toBeNull();
    expect(await h.service.handle(link, conversation, '3 qty 20', null)).toBeNull();
    expect(await h.service.handle(link, conversation, '3 qty 20', { id: 't', taskNumber: 2, payload: { kind: 'other' } } as never)).toBeNull();
    expect(h.drafts.edit).not.toHaveBeenCalled();
  });
});
