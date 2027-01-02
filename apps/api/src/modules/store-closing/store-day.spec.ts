import { StoreClosingStatus } from '@prisma/client';
import { assertDayNotCounted, isDayOpen } from './store-day';

const DAY = new Date('2027-01-03T00:00:00.000Z');

function setup(status: StoreClosingStatus | null) {
  const order: string[] = [];
  const tx = {
    $executeRaw: jest.fn(async (_sql: TemplateStringsArray, key: string) => void order.push(`lock ${key}`)),
    storeClosingSession: { findUnique: jest.fn(async () => (order.push('read'), status && { status })) },
  };
  return { order, tx, ask: () => assertDayNotCounted(tx as never, 's1', DAY, 'Choose another day.') };
}

describe('a store day that is counted', () => {
  it('is one that was submitted, approved or completed; a day that was sent back is open again', () => {
    expect(Object.values(StoreClosingStatus).filter(isDayOpen)).toEqual(['DRAFT', 'REJECTED']);
  });

  it.each([null, 'DRAFT', 'REJECTED'] as const)('lets its drawer change while it is %s', async (status) => {
    await expect(setup(status).ask()).resolves.toBeUndefined();
  });

  it.each(['SUBMITTED', 'PENDING_APPROVAL', 'APPROVED', 'COMPLETED'] as const)('refuses it once the day is %s, and names the day', async (status) => {
    await expect(setup(status).ask()).rejects.toMatchObject({
      status: 409,
      response: { code: 'DAY_COUNTED', message: 'The cash of 3 January is already counted. Choose another day.' },
    });
  });

  it('holds the day, by its shop and date, before it looks: a day nobody has started has no row to hold', async () => {
    const { order, ask } = setup(null);
    await ask();
    expect(order).toEqual(['lock store-day:s1:2027-01-03', 'read']);
  });
});
