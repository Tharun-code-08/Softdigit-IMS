import type { RosterPerson } from '../hr-setup/roster-day';
import { parseDay } from '../payroll/pay-lines';
import { extraViewOf, loadExtraFacts, plannedBy } from './extra.loader';
import { choice, daysOf, full, holiday, LATER, on, PERIOD, usual, worked } from './extra.testing';
import { holidayWorkOf } from './holiday-work';
import type { PersonDays } from './person-days';

const shift = (id: string) => ({ id, name: id, versions: [{ validFrom: null, starts: 540, ends: 1080 }] });
const date = (day: string) => parseDay(full(day));

describe('what the rules on extra time read', () => {
  it('a day as the roster would have it without a day of its own', () => {
    const person: RosterPerson = {
      joiningDate: null, exitDate: null, status: 'ACTIVE', isActive: true, homeShops: [{ validFrom: null, shopId: 'main' }],
      usual: [{ id: 'u1', validFrom: date('01'), shift: shift('general'), weeklyOffs: [0] }],
      days: [{ date: date('12'), shift: null }, { date: date('14'), shift: null }, { date: date('17'), shift: shift('night') }],
    };
    const holiday = (day: string, shopId: string) => ({ date: date(day), name: 'Pongal', allShops: false, shopIds: [shopId] });
    const planned = plannedBy({ person, holidays: [holiday('14', 'main'), holiday('15', 'second')] });
    expect(['12', '14', '15', '17'].map((day) => planned(full(day))).map(({ kind, holiday: name }) => [kind, name])).toEqual([['SHIFT', null], ['HOLIDAY', 'Pongal'], ['SHIFT', null], ['OFF', null]]);
  });

  it('a shift of the roster on a weekly day off counts only as long as the roster has a day of its own there', () => {
    // The 13th is a Wednesday, which is free each week. The roster had a shift for it, which the choice made a day off.
    const problemWith = (days: RosterPerson['days']) => {
      const person: RosterPerson = {
        joiningDate: null, exitDate: null, status: 'ACTIVE', isActive: true, homeShops: [], usual: [{ id: 'u1', validFrom: date('01'), shift: shift('general'), weeklyOffs: [0, 3] }], days,
      };
      const theirs = { person: { person, holidays: [], dateOfBirth: null }, days: daysOf({ days: { 13: usual('13', { kind: 'OFF', shift: null }), 14: holiday('14') }, punches: worked('14', 4) }) } as unknown as PersonDays;
      const facts = { confirmations: [], choices: [choice('14', '13', '20 10:00', true)], jobLines: [], asked: new Set<string>(), answered: new Map<string, Date>() };
      return holidayWorkOf(extraViewOf(theirs, facts, LATER), PERIOD)[0].work.problem;
    };
    expect(problemWith([{ date: date('13'), shift: null }])).toBeNull();
    // HR gave the usual day back: it is free anyway, and the person has nothing for the holiday.
    expect(problemWith([])).toBe('OTHER_DAY');
    expect(problemWith([{ date: date('12'), shift: null }])).toBe('OTHER_DAY');
  });

  it('a request that waits, and when one got a no', async () => {
    const none = { findMany: jest.fn(async () => []) };
    const request = (day: string, status: string, decidedAt: Date | null) => ({ employeeId: 'e1', date: date(day), status, decidedAt });
    const requests = [request('11', 'REJECTED', on('12 10:00')), request('11', 'CANCELLED', on('13 10:00')), request('12', 'WAITING', null)];
    const db = { hrExtraTime: none, hrHolidayWork: none, hrJobLine: none, hrCorrectionRequest: { findMany: jest.fn(async () => requests) } };
    const facts = await loadExtraFacts(db as never, 'c1', ['e1', 'e2'], date('10'), date('16'));
    expect([...facts.get('e1')!.asked]).toEqual([full('12')]);
    expect(facts.get('e1')!.answered.get(full('11'))).toEqual(on('13 10:00'));
    expect(facts.get('e2')).toEqual({ confirmations: [], choices: [], jobLines: [], asked: new Set(), answered: new Map() });
  });
});
