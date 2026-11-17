import { maskPhone, toE164 } from './phone';

describe('phone normalisation', () => {
  it.each([
    ['9876543210', '+919876543210'],
    ['98765 43210', '+919876543210'],
    ['09876543210', '+919876543210'],
    ['919876543210', '+919876543210'],
    ['+91 98765-43210', '+919876543210'],
    ['+14155552671', '+14155552671'],
  ])('%s -> %s', (raw, e164) => expect(toE164(raw)).toBe(e164));
  it.each(['12345', '5876543210', '+91 12345 67890', 'abc', '', '+0123456789'])('rejects %s', (raw) => expect(toE164(raw)).toBeNull());
  it('masks all but the country code and last four digits', () => {
    expect(maskPhone('+919876543210')).toBe('+91••••••3210');
  });
});
