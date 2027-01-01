import { SavesService } from './saves.service';

const user = { id: 'u1', companyId: 'co-1', shopId: 's1' } as never;
const UUID = '3b241101-e2bb-4255-8caf-4136c566a962';

function make(rows: { key: string; result: unknown }[], comment: { id: string } | null = null) {
  const findMany = jest.fn().mockResolvedValue(rows);
  const findFirst = jest.fn().mockResolvedValue(comment);
  return { service: new SavesService({ idempotencyKey: { findMany }, recordComment: { findFirst } } as never), findMany, findFirst };
}

describe('did a save happen', () => {
  it('asks only for exact keys of this company that this person wrote and that have not ended', async () => {
    const { service, findMany } = make([{ key: 'company:co-1:invoice:create:k1', result: { invoiceId: 'inv-1', fingerprint: 'x' } }]);
    await expect(service.find(user, 'k1')).resolves.toEqual({ saved: true, kind: 'invoice', id: 'inv-1' });
    const { where } = findMany.mock.calls[0][0];
    expect(where.userId).toBe('u1');
    expect(where.key.in.every((key: string) => key.includes('company:co-1') && key.endsWith(':k1'))).toBe(true);
    expect(where.OR).toEqual([{ expiresAt: null }, { expiresAt: { gt: expect.any(Date) } }]);
  });

  it('answers not saved when nothing is found, and looks at comments only for a key that can be one', async () => {
    const none = make([]);
    await expect(none.service.find(user, 'k1')).resolves.toEqual({ saved: false });
    expect(none.findFirst).not.toHaveBeenCalled();
    const comment = make([], { id: 'c-1' });
    await expect(comment.service.find(user, UUID)).resolves.toEqual({ saved: true, kind: 'record-comment', id: 'c-1' });
    expect(comment.findFirst.mock.calls[0][0].where).toEqual({ companyId: 'co-1', key: UUID, authorId: 'u1' });
  });

  it('refuses what is no key', async () => {
    const { service, findMany } = make([]);
    await expect(service.find(user, 'two words')).rejects.toThrow('not an idempotency key');
    await expect(service.find(user, 'x'.repeat(129))).rejects.toThrow('not an idempotency key');
    expect(findMany).not.toHaveBeenCalled();
  });
});
