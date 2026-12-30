import { isEmailAddress } from './email-address';

describe('isEmailAddress', () => {
  it.each(['ravi@example.com', 'a@b.in', 'ravi.kumar+shop@mail.example.co.in'])('takes %s', (text) => expect(isEmailAddress(text)).toBe(true));
  it.each(['', 'none', '@example.com', 'ravi@', 'ravi@example', 'ravi@.com', 'ravi@example.', 'a@b@c.in', 'ra vi@example.com'])('refuses "%s"', (text) => expect(isEmailAddress(text)).toBe(false));

  it('refuses a very long text at once', () => {
    const started = Date.now();
    expect(isEmailAddress(`!@!.${'!.'.repeat(500_000)}`)).toBe(false);
    expect(Date.now() - started).toBeLessThan(200);
  });
});
