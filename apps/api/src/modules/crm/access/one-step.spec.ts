import type { RequestUser } from '../../../common/types/request-user';
import { holdStep, rememberStep, stepSlot, wasTaken } from './one-step';

const user = { id: 'u1', companyId: 'co-1' } as RequestUser;

/** The keys as the database would keep them. */
function store() {
  const kept = new Map<string, unknown>();
  const idempotencyKey = {
    findUnique: jest.fn(async ({ where }: { where: { key: string } }) => (kept.has(where.key) ? { result: kept.get(where.key), expiresAt: null } : null)),
    upsert: jest.fn(async ({ create }: { create: { key: string; result: unknown } }) => void kept.set(create.key, create.result)),
  };
  return { idempotencyKey, $executeRaw: jest.fn() } as never;
}

describe('a step that is taken once for each key', () => {
  it('is known again by its key, for the same record', async () => {
    const db = store();
    const slot = stepSlot(user, 'k1');
    expect([await wasTaken(db, slot, 'lead-1'), await holdStep(db, slot, 'lead-1')]).toEqual([false, false]);
    await rememberStep(db, slot, 'lead-1');
    expect([await wasTaken(db, slot, 'lead-1'), await holdStep(db, slot, 'lead-1')]).toEqual([true, true]);
    expect(await wasTaken(db, stepSlot(user, 'k2'), 'lead-1')).toBe(false);
    expect(await wasTaken(db, stepSlot({ ...user, id: 'u2' } as RequestUser, 'k1'), 'lead-1')).toBe(false);
  });

  it('is refused for another record, or it would look as if something was done there', async () => {
    const db = store();
    const slot = stepSlot(user, 'k1');
    await rememberStep(db, slot, 'lead-1');
    await expect(wasTaken(db, slot, 'lead-2')).rejects.toThrow('already used');
    await expect(holdStep(db, slot, 'lead-2')).rejects.toThrow('already used');
  });

  it('is taken every time without a key', async () => {
    const db = store();
    await rememberStep(db, stepSlot(user, undefined), 'lead-1');
    expect(await wasTaken(db, stepSlot(user, undefined), 'lead-1')).toBe(false);
  });
});
