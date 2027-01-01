import { saysPoint } from './says-point';

describe('whether a form entry holds somebody\'s number or email', () => {
  it.each(['9811000011', '+91 98110 00011', '098110-00011', '(98110) 00011', 'Ring me on 98110 00011, please', 919811000011])('finds the number in %s', (phone) => {
    expect(saysPoint({ answers: [{ phone }] }, ['+919811000011'])).toBe(true);
  });

  it.each(['98110000112', '9811000012', '1298110000', ''])('does not take %s for it', (phone) => {
    expect(saysPoint({ phone }, ['+919811000011'])).toBe(false);
  });

  it('finds an email as a whole, in any letters, also inside a text', () => {
    for (const text of ['kumar@gmail.com', 'Kumar@Gmail.com', 'write to kumar@gmail.com.', 'a\nkumar@gmail.com\nb']) expect(saysPoint({ text }, ['kumar@gmail.com'])).toBe(true);
  });

  it('leaves a longer address that ends or begins the same alone', () => {
    for (const text of ['rajkumar@gmail.com', 'raj.kumar@gmail.com', 'kumar@gmail.com.au', 'kumar@gmail.community']) expect(saysPoint({ text }, ['kumar@gmail.com'])).toBe(false);
  });

  it('does not join two values into one number', () => {
    expect(saysPoint({ a: '98110', b: '00011' }, ['+919811000011'])).toBe(false);
    expect(saysPoint({ a: 'x' }, [])).toBe(false);
  });
});
