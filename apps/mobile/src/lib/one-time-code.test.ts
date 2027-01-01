import { describe, expect, it } from 'vitest';
import { lastWait, NO_WAITS, secondsLeft, sentJustNow, sentText, waitsAfter } from './one-time-code';

const NOW = Date.parse('2027-01-04T04:30:00.000Z');
const refusal = (code: string, { status = 400, details }: { status?: number; details?: object } = {}) => ({ isAxiosError: true, response: { status, data: { success: false, error: { code, message: 'Why.', details } } } });

it('says by which way the code went', () => {
  expect(sentText({ phone: '+91••••••3210', channel: 'sms' })).toBe('We sent a 6-digit code by text message to +91••••••3210.');
  expect(sentText({ phone: '+91••••••3210', channel: 'whatsapp' })).toBe('We sent a 6-digit code on WhatsApp to +91••••••3210.');
});

describe('the wait for the next code', () => {
  const waits = { ...NO_WAITS, sms: sentJustNow(NOW) };

  it('counts for one way of sending, so that WhatsApp goes straight after a text message', () => {
    const after = waitsAfter(waits, refusal('CODE_LIMIT', { status: 429, details: { retryAfterSeconds: 30 } }), NOW, 'whatsapp');
    expect([secondsLeft(after.sms, NOW), secondsLeft(after.whatsapp, NOW)]).toEqual([60, 30]);
    expect(waitsAfter(waits, refusal('CODE_NOT_SENT', { status: 503 }), NOW, 'whatsapp')).toEqual(waits);
  });

  it('stays after a wrong code, and is over for one that has ended', () => {
    expect(waitsAfter(waits, refusal('CODE_WRONG'), NOW)).toEqual(waits);
    for (const code of ['CODE_ENDED', 'CODE_TRIES_USED']) expect(waitsAfter(waits, refusal(code), NOW)).toEqual(NO_WAITS);
  });

  it('is drawn until the last one is over', () => {
    expect(lastWait(NO_WAITS)).toBeNull();
    expect(lastWait({ sms: 10, whatsapp: null })).toBe(10);
    expect(lastWait({ sms: 10, whatsapp: 20 })).toBe(20);
  });
});
