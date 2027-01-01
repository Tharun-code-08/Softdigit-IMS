import { describe, expect, it } from 'vitest';
import { asSent, isSameText } from './as-sent';

type Order = { remarks: string; lines: { id: string; quantity: string }[] };
const sameLines = (one: Order['lines'], other: Order['lines']) => one.length === other.length && one.every(({ quantity }, index) => Number(quantity) === Number(other[index].quantity));
const alike = { remarks: isSameText, lines: sameLines };
const order = (quantity: string, more: Partial<Order> = {}): Order => ({ remarks: '', lines: [{ id: 'a', quantity }], ...more });

describe('a record that is read after it was sent', () => {
  it('is in the writing of the person where it says the same', () => {
    const sent = order('2.50', { remarks: 'Call first ' });
    const now = { remarks: 'Call first', lines: [{ id: 'new', quantity: '2.5' }] };
    expect(asSent(now, sent, alike)).toEqual(sent);
  });

  it('stays as it is where it says something else, and while nothing was sent', () => {
    const now = order('3', { remarks: 'By Meena' });
    expect(asSent(now, order('2'), alike)).toEqual(now);
    expect(asSent(now, null, alike)).toBe(now);
  });
});
