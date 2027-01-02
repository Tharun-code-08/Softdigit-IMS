import { describe, expect, it } from 'vitest';
import { eachDay } from '@/lib/kit/dates';
import { DAYS_KINDS, daysOf, inThoseDays, MOST_DAYS, shownDays, shownDaysText, type AskedDays } from './report-days';

const TODAY = '2027-03-01';
const shown = (asked: AskedDays, today = TODAY) => shownDays(asked, 'last-30-days', today);

describe('the days of a report', () => {
  it('count today as one of the last, as on the website', () => {
    expect([daysOf('today', TODAY), daysOf('yesterday', TODAY), daysOf('last-7-days', TODAY)]).toEqual([{ from: TODAY, to: TODAY }, { from: '2027-02-28', to: '2027-02-28' }, { from: '2027-02-23', to: TODAY }]);
    const many = (kind: 'last-7-days' | 'last-30-days' | 'last-90-days') => {
      const { from, to } = daysOf(kind, TODAY);
      return eachDay(from, to).length;
    };
    expect([many('last-7-days'), many('last-30-days'), many('last-90-days')]).toEqual([7, 30, 90]);
  });

  it('end with the month, also in January and in a leap year', () => {
    expect([daysOf('this-month', '2027-01-31'), daysOf('last-month', '2027-01-31'), daysOf('last-month', '2028-03-31')]).toEqual([
      { from: '2027-01-01', to: '2027-01-31' }, { from: '2026-12-01', to: '2026-12-31' }, { from: '2028-02-01', to: '2028-02-29' },
    ]);
  });

  it('are those of the address, and else those that the report begins with', () => {
    expect(shown({})).toEqual({ kind: 'last-30-days', from: '2027-01-31', to: TODAY, isCut: false });
    expect(shown({ days: 'yesterday' })).toMatchObject({ kind: 'yesterday', from: '2027-02-28' });
    expect(shown({ days: 'yesterday', from: '2027-01-01', to: '2027-01-05' })).toEqual({ kind: null, from: '2027-01-01', to: '2027-01-05', isCut: false });
  });

  it('end today where the end is left open, and a link that has them the wrong way round is read the right way', () => {
    expect([shown({ from: '2027-02-20' }), shown({ from: '2027-05-01' }), shown({ from: '2027-01-05', to: '2027-01-01' })]).toEqual([
      { kind: null, from: '2027-02-20', to: TODAY, isCut: false }, { kind: null, from: '2027-05-01', to: '2027-05-01', isCut: false }, { kind: null, from: '2027-01-01', to: '2027-01-05', isCut: false },
    ]);
  });

  it('are never more than the server adds up, and say so when there were more', () => {
    for (const asked of [{ from: '2020-01-01' }, { to: TODAY }, { from: '2026-02-28', to: TODAY }]) {
      const { from, to, isCut } = shown(asked);
      expect([eachDay(from, to).length, to, isCut]).toEqual([MOST_DAYS, TODAY, true]);
    }
    expect(shown({ from: '2026-03-01', to: TODAY }).isCut).toBe(false);
    for (const kind of DAYS_KINDS) expect(eachDay(daysOf(kind, TODAY).from, daysOf(kind, TODAY).to).length).toBeLessThanOrEqual(MOST_DAYS);
  });

  it('have the words of the website, and words for the middle of a sentence', () => {
    expect([shownDaysText(shown({})), shownDaysText(shown({ from: '2027-01-01', to: '2027-01-05' }))]).toEqual(['Last 30 days', '1 Jan 2027 to 5 Jan 2027']);
    expect([{}, { days: 'today' as const }, { days: 'last-month' as const }, { from: '2027-01-01', to: '2027-01-05' }, { from: '2027-01-01', to: '2027-01-01' }].map((asked) => inThoseDays(shown(asked)))).toEqual([
      'in the last 30 days', 'today', 'last month', 'from 1 Jan 2027 to 5 Jan 2027', 'on 1 Jan 2027',
    ]);
  });
});
