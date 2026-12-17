import { ConflictException, ForbiddenException } from '@nestjs/common';
import { DraftEditError } from '../reading/reading-draft';
import { FillDraftAnswerHandler } from './fill-draft-answer.handler';

const link = { id: 'link1' } as never;
const conversation = { id: 'conv1' } as never;
const user = { id: 'u1', permissions: ['shop:write'] } as never;
const draft = { reading: true, version: 2, action: 'stocktake', shop: { id: 's1' }, supplier: { id: null, name: null }, lines: [{ index: 1, name: 'Sugar', productId: 'p1', quantity: null, removed: false, isNew: false, doubts: [], suggestions: [] }], requires: [] };
const shown = [{ field: { kind: 'figure', line: 1, name: 'Sugar', field: 'quantity', current: null, allowZero: true, why: 'x' }, slot: 'f1' }];
const context = { taskId: 't1', taskNumber: 12, version: 2, shown };

function build(options: { pending?: unknown; edit?: jest.Mock } = {}) {
  const tasks = { findPending: jest.fn().mockResolvedValue(options.pending === undefined ? { id: 't1', taskNumber: 12, payload: draft } : options.pending) };
  const drafts = { edit: options.edit ?? jest.fn().mockResolvedValue({ draft: { ...draft, version: 3, lines: [{ ...draft.lines[0], quantity: 0 }] }, summary: '📝 *Stock count draft*', blockers: [] }) };
  const form = { open: jest.fn().mockResolvedValue({ body: 'form again', flow: { flowKey: 'fill_draft' } }) };
  const forms = { register: jest.fn() };
  const handler = new FillDraftAnswerHandler(tasks as never, drafts as never, form as never, forms as never);
  const run = (answer: Record<string, unknown>, ctx: unknown = context) => handler.handle({ link, conversation, session: { context: ctx }, answer, user } as never);
  return { handler, run, tasks, drafts, form, forms };
}

describe('FillDraftAnswerHandler', () => {
  it('applies the answers to the draft at the version the form was made for, then shows it with Approve', async () => {
    const h = build();
    const reply = await h.run({ f1: '0' });
    expect(h.drafts.edit).toHaveBeenCalledWith(user, expect.objectContaining({ id: 't1' }), [{ op: 'set', line: 1, field: 'quantity', value: 0 }], 2);
    expect(reply).toMatchObject({ body: '📝 *Stock count draft*', buttons: [{ id: 'approve #12' }, { id: 'edit #12' }, { id: 'cancel #12' }] });
  });

  it('a session without its draft makes nothing', async () => {
    const h = build();
    for (const ctx of [null, {}, { taskId: 't1' }]) await expect(h.run({ f1: '1' }, ctx)).resolves.toEqual({ body: expect.stringContaining('could not use that form') });
    expect(h.drafts.edit).not.toHaveBeenCalled();
  });

  it('a draft that is no longer the one waiting, or not a list draft, is not touched', async () => {
    for (const pending of [null, { id: 'other', taskNumber: 13, payload: draft }, { id: 't1', taskNumber: 12, payload: { not: 'a draft' } }]) {
      const h = build({ pending });
      expect((await h.run({ f1: '1' })).body).toBe('Task #12 is no longer waiting, so nothing was changed.');
      expect(h.drafts.edit).not.toHaveBeenCalled();
    }
  });

  it('a refused edit opens the form again with the reason; a concurrent change opens a fresh one; a forbidden one is said', async () => {
    const refused = build({ edit: jest.fn().mockRejectedValue(new DraftEditError('The quantity must be zero or more.')) });
    await refused.run({ f1: '1' });
    expect(refused.form.open).toHaveBeenCalledWith(link, user, 'conv1', expect.anything(), { 'figure:1:quantity': '1' }, 'I couldn’t use the form: The quantity must be zero or more.');
    const raced = build({ edit: jest.fn().mockRejectedValue(new ConflictException()) });
    await raced.run({ f1: '1' });
    expect(raced.form.open).toHaveBeenCalledWith(link, user, 'conv1', expect.anything(), {}, expect.stringContaining('changed in the meantime'));
    const forbidden = build({ edit: jest.fn().mockRejectedValue(new ForbiddenException()) });
    expect(await forbidden.run({ f1: '1' })).toEqual({ body: 'You are not allowed to make that change. Nothing was changed.' });
    const broken = build({ edit: jest.fn().mockRejectedValue(new Error('database is down')) });
    await expect(broken.run({ f1: '1' })).rejects.toThrow('database is down');
  });

  it('when every answer is "keep", nothing is changed and the draft is shown as it is, still with Fill in', async () => {
    const keep = [{ field: { kind: 'leave_out', line: 1, name: 'Sugar', why: 'the same product as line 1' }, slot: 'c1' }];
    const h = build();
    const reply = await h.run({ c1: '__keep__' }, { ...context, shown: keep });
    expect(h.drafts.edit).not.toHaveBeenCalled();
    expect(reply.body).toContain('Nothing was changed.');
    expect(reply).toMatchObject({ buttons: [{ id: 'fill #12' }, { id: 'edit #12' }, { id: 'cancel #12' }] });
  });

  it('registers itself under its form key', () => {
    const h = build();
    h.handler.onModuleInit();
    expect(h.forms.register).toHaveBeenCalledWith(h.handler);
    expect(h.handler.key).toBe('fill_draft');
  });
});
