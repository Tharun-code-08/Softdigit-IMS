import { newPhoneSignInHtml, newPhoneSignInSubject, newPhoneSignInText } from './phone-sign-in.template';

const about = { userName: 'Asha <b>', deviceName: 'Pixel 9 <i>', when: '2 Jan 2027, 10:40 am' };

describe('the mail about a sign-in that was carried over to a new phone', () => {
  const carried = { ...about, via: 'restore' as const };

  it('names the phone and the time, and says what to do with the old phone and when it was somebody else', () => {
    expect(newPhoneSignInSubject(carried)).toBe('Your SoftdigitIMS sign-in was carried over to a new phone');
    const html = newPhoneSignInHtml(carried);
    for (const part of [newPhoneSignInText(carried), html]) {
      expect(part).toContain('Your sign-in was carried over to');
      expect(part).toContain(about.when);
      expect(part).toContain('open the app there and sign out first');
      expect(part).toContain('Change your password');
    }
    expect(html).toContain('Pixel 9 &lt;i&gt;');
    expect(html).not.toContain('<i>');
  });

  it('is not the one about a number or Google', () => {
    for (const via of ['phone', 'google', undefined] as const) {
      expect(newPhoneSignInSubject({ via })).toBe('New sign-in to your SoftdigitIMS account');
      expect(newPhoneSignInText({ ...about, via })).not.toContain('carried over');
    }
  });
});
