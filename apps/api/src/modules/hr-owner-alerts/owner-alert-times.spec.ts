import { isDue, lastEvening } from './owner-alert-times';

const iso = (at: string, zone = 'Asia/Kolkata') => lastEvening(new Date(at), zone).toISOString();

describe('the last evening', () => {
  it('is 18:00 on the clocks of the company', () => {
    expect(iso('2026-12-24T12:29:59.999Z')).toBe('2026-12-23T12:30:00.000Z');
    expect(iso('2026-12-24T12:30:00.000Z')).toBe('2026-12-24T12:30:00.000Z');
    // After midnight in India, and still the evening before.
    expect(iso('2026-12-24T18:31:00.000Z')).toBe('2026-12-24T12:30:00.000Z');
    expect(iso('2026-12-24T14:00:00.000Z', 'Asia/Dubai')).toBe('2026-12-24T14:00:00.000Z');
  });

  it('stays 18:00 on the day the clocks change', () => {
    expect(iso('2026-03-29T17:00:00.000Z', 'Europe/London')).toBe('2026-03-29T17:00:00.000Z');
    expect(iso('2026-03-29T16:59:00.000Z', 'Europe/London')).toBe('2026-03-28T18:00:00.000Z');
    // Half past midnight after a day of 23 hours.
    expect(iso('2026-03-29T23:30:00.000Z', 'Europe/London')).toBe('2026-03-29T17:00:00.000Z');
  });
});

describe('when a change is told', () => {
  const evening = new Date('2026-12-24T12:30:00.000Z');
  const at = (time: string) => new Date(`2026-12-24T${time}:00.000Z`);
  const due = (kind: 'BANK' | 'PAY', times: string[], now: string) => isDue(times.map((time) => ({ kind, at: at(time) })), at(now), evening);

  it('is at once for bank details', () => {
    expect(due('BANK', ['14:00'], '14:00')).toBe(true);
  });

  it('is at once for pay that waits for the yes of the Owner', () => {
    expect(isDue([{ kind: 'PAY', at: at('14:00'), asks: true }], at('14:00'), evening)).toBe(true);
  });

  it('is after 10 quiet minutes for pay, or when the first change is an hour old', () => {
    expect(due('PAY', ['14:00', '14:05'], '14:14')).toBe(false);
    expect(due('PAY', ['14:00', '14:05'], '14:15')).toBe(true);
    expect(due('PAY', ['14:00', '14:20', '14:40', '14:58'], '14:59')).toBe(false);
    expect(due('PAY', ['14:00', '14:20', '14:40', '14:58'], '15:00')).toBe(true);
  });

  it('is before the email of the evening for pay typed just before it', () => {
    expect(due('PAY', ['12:29'], '12:30')).toBe(true);
    expect(due('PAY', ['12:30'], '12:31')).toBe(false);
  });
});
