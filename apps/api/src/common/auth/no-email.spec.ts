import { hasRealEmail, noEmailAddress, realEmail } from './no-email';

describe('accounts without an email', () => {
  it('get a different address each time, which counts as no email', () => {
    const address = noEmailAddress();
    expect(address).not.toBe(noEmailAddress());
    expect(hasRealEmail(address)).toBe(false);
    expect(hasRealEmail(` ${address.toUpperCase()} `)).toBe(false);
    expect(realEmail(address)).toBeNull();
  });

  it('leave real addresses alone', () => {
    expect(realEmail('owner@example.com')).toBe('owner@example.com');
    expect(hasRealEmail('no-email.invalid@example.com')).toBe(true);
  });
});
