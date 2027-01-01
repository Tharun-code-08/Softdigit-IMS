import { describe, expect, it } from 'vitest';
import {
  changedText, confirmedText, endingKey, mayConfirm, noYearText, overHint, overText, rejectedText, typedOver, whyItWaits, withChange, yearName, yearOptions, yearToShow, yoursText, type CarriedOver, type Ending, type LeaveYear,
} from './leave-year';

const year = (patch: Partial<LeaveYear> = {}): LeaveYear => ({ year: 2026, from: '2026-01-01', to: '2026-12-31', confirmedAt: null, confirmedBy: null, open: 2, whyNot: null, ...patch });
const DONE = { confirmedAt: '2027-01-05T04:56:00Z', confirmedBy: 'Meena', open: 0, whyNot: { code: 'ALREADY_CONFIRMED', text: 'It is confirmed.' } };
const line = (patch: Partial<Ending> = {}): Ending => ({
  person: { employeeId: 'e1', name: 'Asha Rao', employeeCode: 'EMP-1' }, type: { id: 'earned', name: 'Earned leave', kind: 'EARNED' }, left: 50, carriedOver: 45, lapses: 5, least: 45, canChange: true, isOpen: true, rejectedDays: 0, ...patch,
});
const change = (carriedOver: number): CarriedOver => ({ employeeId: 'e1', typeId: 'earned', carriedOver, reason: 'Leave was rejected' });

describe('a leave year', () => {
  it('has the name of its two parts where it does not start in January', () => {
    expect([yearName(year()), yearName({ from: '2026-04-01', to: '2027-03-31' })]).toEqual(['2026', '2026-27']);
  });

  it('the oldest one that waits comes first', () => {
    const years = [year({ year: 2027 }), year(), year({ year: 2025, ...DONE })];
    expect(yearToShow(years, undefined)?.year).toBe(2026);
    expect([yearToShow(years, '2025')?.year, yearToShow(years, '1999')?.year]).toEqual([2025, 2026]);
    expect(yearToShow([year(DONE)], undefined)?.year).toBe(2026);
    expect(yearToShow([], undefined)).toBeUndefined();
    expect(yearOptions([year(), year(DONE), year({ ...DONE, open: 1 })]).map(({ label }) => label)).toEqual(['2026: not confirmed', '2026: confirmed', '2026: changed since it was confirmed']);
  });

  it('says who confirmed it, why it waits, and when the first one ends', () => {
    expect([confirmedText(year()), confirmedText(year(DONE)), confirmedText(year({ ...DONE, confirmedBy: null, open: 2 }))]).toEqual([
      'Not confirmed yet.', 'Confirmed by Meena, 5 Jan 2027, 10:26.', 'Confirmed by a former user, 5 Jan 2027, 10:26. 2 numbers have changed since.',
    ]);
    const waits = year({ whyNot: { code: 'MONTH_OPEN', text: 'December can still change.' } });
    expect([whyItWaits(waits), whyItWaits(year(DONE)), whyItWaits(year())]).toEqual(['December can still change.', null, null]);
    expect([mayConfirm(year(), 0), mayConfirm(waits, 3), mayConfirm(year(DONE), 0), mayConfirm(year(DONE), 1)]).toEqual([true, false, false, true]);
    expect(noYearText('2026-12-31')).toBe('The first one ends on 31 Dec 2026. After that you confirm here what comes over.');
  });
});

describe('what comes over', () => {
  it('is the number by the rules, and the rest lapses', () => {
    expect(overText(line(), undefined)).toEqual({ text: 'Left 50, comes over 45, lapses 5', note: null, isImpossible: false });
    expect(overText(line({ left: 3, carriedOver: 3, least: 0 }), undefined).text).toBe('Left 3, comes over 3');
    // In hundredths, as the server counts them.
    expect(overText(line({ left: 2.3, carriedOver: 2, least: 0 }), undefined).text).toBe('Left 2.3, comes over 2, lapses 0.3');
    expect([rejectedText(line()), rejectedText(line({ rejectedDays: 1 }))]).toEqual([null, '1 day asked for in this year and rejected']);
  });

  it('can be another number, which is marked when the days have changed since', () => {
    expect(overText(line(), change(48))).toEqual({ text: 'Left 50, comes over 48, lapses 2', note: 'Changed from 45', isImpossible: false });
    expect(overText(line({ left: 47 }), change(48))).toEqual({ text: 'Left 47, comes over 48', note: 'Change it again: 45 to 47', isImpossible: true });
  });

  it('is typed between the least and all of it, with a reason', () => {
    for (const days of ['44', '51', '45.005', '', 'x']) expect(typedOver(line(), { days, reason: 'x' }).wrong, days).toEqual({ days: 'Type days from 45 to 50.' });
    expect(typedOver(line(), { days: '48', reason: ' ' })).toEqual({ wrong: { reason: 'Write why.' }, change: { ...change(48), reason: '' } });
    expect(typedOver(line(), { days: '48', reason: ' Leave was rejected ' })).toEqual({ wrong: {}, change: change(48) });
    // The number by the rules is no change, and needs no reason.
    expect(typedOver(line(), { days: '45', reason: '' })).toEqual({ wrong: {}, change: null });
    expect([overHint(line()), overHint(line({ least: 0 }))]).toEqual(['From 45 to 50. The rest lapses. Fewer would take days that the law gives, or that are used already.', 'From 0 to 50. The rest lapses.']);
  });

  it('waits with the others until the year is confirmed', () => {
    const other = line({ type: { id: 'casual', name: 'Casual leave', kind: 'CASUAL' } });
    const one = withChange({}, line(), change(48));
    expect(one).toEqual({ [endingKey(line())]: change(48) });
    expect(Object.keys(withChange(one, other, change(2)))).toHaveLength(2);
    expect(withChange(one, line(), null)).toEqual({});
    expect([changedText(1), changedText(2)]).toEqual(['You have changed 1 number. It counts once you confirm the year.', 'You have changed 2 numbers. They count once you confirm the year.']);
    expect([yoursText(0), yoursText(1)].map((text) => text.split('. If a day')[0])).toEqual(['All numbers are those by the rules', '1 number is yours, all others are those by the rules']);
  });
});
