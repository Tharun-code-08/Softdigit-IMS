import { answer, countingFor } from './contact-permission.service';

const now = new Date('2026-12-30T10:00:00Z');
const days = (n: number) => new Date(now.getTime() - n * 86_400_000);
const row = (more: object) => ({ given: true, basis: 'PERMISSION' as const, shopId: 'a', validUntil: null, createdAt: days(1), ...more });
const enquiry = { channel: 'PHONE' as const, purpose: 'ENQUIRY' as const };
const promotion = { channel: 'WHATSAPP' as const, purpose: 'PROMOTION' as const };

describe('may we contact this person?', () => {
  it('an enquiry alone allows an answer for seven days, and never promotion', () => {
    expect(answer([], enquiry, null, days(6), now).state).toBe('YES');
    expect(answer([], enquiry, null, days(8), now).state).toBe('ENDED');
    expect(answer([], promotion, null, days(1), now).state).toBe('UNKNOWN');
  });
  it('given permission lasts until its end', () => {
    expect(answer([row({ createdAt: days(100) })], enquiry, null, days(100), now).state).toBe('YES');
    expect(answer([row({ createdAt: days(100), validUntil: days(1) })], enquiry, null, days(100), now).state).toBe('ENDED');
  });
  it('the last word counts', () => {
    expect(answer([row({ createdAt: days(5) }), row({ given: false, createdAt: days(2) })], enquiry, null, days(5), now).state).toBe('NO');
    expect(answer([row({ given: false, createdAt: days(5) }), row({ createdAt: days(2) })], enquiry, null, days(5), now).state).toBe('YES');
  });
  it('a stop counts everywhere, a yes only in its own shop', () => {
    const [yes, stop] = [row({ shopId: 'a', createdAt: days(3) }), row({ shopId: 'a', given: false, createdAt: days(1) })];
    expect(countingFor('b', [yes, stop])).toEqual([stop]);
    expect(countingFor('b', [yes])).toEqual([]);
    expect(countingFor('a', [yes])).toEqual([yes]);
  });
  it('a stop from before the CRM counts, until the person agrees again', () => {
    expect(answer([row({ createdAt: days(9) })], promotion, days(3), days(9), now).state).toBe('NO');
    expect(answer([row({ createdAt: days(1) })], promotion, days(3), days(9), now).state).toBe('YES');
  });
});
