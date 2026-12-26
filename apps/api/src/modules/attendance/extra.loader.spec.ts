import type { RosterPerson } from '../hr-setup/roster-day';
import { parseDay } from '../payroll/pay-lines';
import { loadExtraFacts, plannedBy } from './extra.loader';
import { full, on } from './extra.testing';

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
