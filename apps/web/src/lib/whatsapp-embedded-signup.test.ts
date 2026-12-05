import { describe, expect, it } from 'vitest';
import { isFacebookOrigin, parseSessionMessage } from './whatsapp-embedded-signup';

describe('isFacebookOrigin', () => {
  it('accepts facebook.com and its subdomains only', () => {
    expect(isFacebookOrigin('https://www.facebook.com')).toBe(true);
    expect(isFacebookOrigin('https://facebook.com')).toBe(true);
    expect(isFacebookOrigin('https://evilfacebook.com')).toBe(false);
    expect(isFacebookOrigin('https://facebook.com.evil.test')).toBe(false);
    expect(isFacebookOrigin('not a url')).toBe(false);
  });
});

describe('parseSessionMessage', () => {
  const finish = (event: string) =>
    JSON.stringify({ type: 'WA_EMBEDDED_SIGNUP', event, data: { waba_id: '1000001', phone_number_id: '2000002' } });

  it('reads the chosen account and number', () => {
    expect(parseSessionMessage(finish('FINISH'))).toEqual({ wabaId: '1000001', phoneNumberId: '2000002', coexistence: false });
  });

  it('notices a number that stays in the WhatsApp Business app', () => {
    expect(parseSessionMessage(finish('FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING'))).toMatchObject({ coexistence: true });
  });

  it('reports a cancel and ignores other messages', () => {
    expect(parseSessionMessage(JSON.stringify({ type: 'WA_EMBEDDED_SIGNUP', event: 'CANCEL', data: {} }))).toEqual({ cancelled: true });
    expect(parseSessionMessage('{not json')).toBeNull();
    expect(parseSessionMessage(JSON.stringify({ type: 'OTHER' }))).toBeNull();
    expect(parseSessionMessage(JSON.stringify({ type: 'WA_EMBEDDED_SIGNUP', event: 'FINISH', data: {} }))).toBeNull();
  });
});
