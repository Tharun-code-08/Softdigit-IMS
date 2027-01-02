import { alertMail, newSince, readMemory, type MailMemory } from './alert-mail';

describe('when staff are emailed about a shop', () => {
  const at = '2027-01-01T02:00:00.000Z';
  const memory: MailMemory = { shops: { main: { lowStock: { day: '2027-01-01', at } } } };

  it('is not at the first check, and not twice on one day', () => {
    expect(newSince(memory, 'new-shop', 'lowStock', '2027-01-02')).toBeNull();
    expect(newSince(memory, 'main', 'lowStock', '2027-01-01')).toBeNull();
    expect(newSince(memory, 'main', 'lowStock', '2027-01-02')).toEqual({ day: '2027-01-01', at });
  });

  it('reads a setting that is missing or broken as a company that was never checked', () => {
    for (const value of [undefined, null, 'x', 7, {}, { shops: 'x' }]) expect(readMemory(value)).toEqual({ shops: {} });
    expect(readMemory(memory)).toEqual(memory);
  });
});

describe('the email', () => {
  const lines = (count: number, isNew = false) => Array.from({ length: count }, (_, i) => ({ text: `Product ${i}`, isNew }));

  it('names everything that is open, what is new first', () => {
    expect(alertMail('lowStock', [...lines(2), { text: 'Rice: 8 BAG, minimum 10', isNew: true }], 'Main shop')).toEqual({
      title: 'Low stock: 3 products in Main shop',
      message: 'Rice: 8 BAG, minimum 10\nProduct 0\nProduct 1',
    });
    expect(alertMail('lowStock', lines(1, true), 'Main shop').title).toBe('Low stock: 1 product in Main shop');
  });

  it('stops after twenty lines and says how many there are beside them', () => {
    const { title, message } = alertMail('invoiceOverdue', [...lines(53), { text: 'New one', isNew: true }], 'Main shop');
    expect(title).toBe('Overdue invoices: 54 in Main shop');
    expect(message.split('\n')).toHaveLength(21);
    expect(message.startsWith('New one\n')).toBe(true);
    expect(message.endsWith('and 34 more')).toBe(true);
    expect(alertMail('rfqDeadline', lines(20), 'Main shop').message).not.toContain('more');
  });
});
