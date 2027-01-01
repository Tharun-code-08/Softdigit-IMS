import { assertEntryDecimals } from './entry-decimals';

const db = (template: string | null) => ({ companySetting: { findUnique: jest.fn().mockResolvedValue(template ? { value: template } : null) } });

describe('assertEntryDecimals', () => {
  it('takes four decimals of a quantity and a rate on the Guest house template', async () => {
    await expect(assertEntryDecimals(db('guest-house') as never, 'c1', [{ quantity: 10.1234, rate: 4.6561 }])).resolves.toBeUndefined();
  });

  it('refuses a fourth decimal of a quantity and a third of a rate for everybody else', async () => {
    await expect(assertEntryDecimals(db(null) as never, 'c1', [{ quantity: 10.1234 }])).rejects.toThrow('at most 3 decimals');
    await expect(assertEntryDecimals(db('retail') as never, 'c1', [{ quantity: 1, rate: 4.656 }])).rejects.toThrow('at most 2 decimals');
  });

  it('does not look the company up for ordinary numbers', async () => {
    const plain = db(null);
    await assertEntryDecimals(plain as never, 'c1', [{ quantity: 1.125, rate: 4.65 }, { quantity: null }]);
    expect(plain.companySetting.findUnique).not.toHaveBeenCalled();
  });
});
