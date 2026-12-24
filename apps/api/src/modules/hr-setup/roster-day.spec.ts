import { parseDay } from '../payroll/pay-lines';
import { rosterDays, shopOn, workingPeriod, type RosterHoliday, type RosterPerson, type RosterShiftFacts } from './roster-day';

const from = (day: string | null) => (day ? parseDay(day) : null);
const shift = (name: string, ...versions: [string | null, number, number][]): RosterShiftFacts => ({
  id: name.toLowerCase(), name, versions: versions.map(([validFrom, starts, ends]) => ({ validFrom: from(validFrom), starts: starts * 60, ends: ends * 60 })),
});
const MORNING = shift('Morning', [null, 9, 18]);
const NIGHT = shift('Night', [null, 22, 6]);

const usual = (validFrom: string, given: RosterShiftFacts, ...weeklyOffs: number[]) => ({ id: validFrom, validFrom: parseDay(validFrom), shift: given, weeklyOffs });
const own = (date: string, given: RosterShiftFacts | null) => ({ date: parseDay(date), shift: given });
const holiday = (date: string, name: string, ...shopIds: string[]): RosterHoliday => ({ date: parseDay(date), name, allShops: !shopIds.length, shopIds });
const person = (more: Partial<RosterPerson> = {}): RosterPerson => ({
  joiningDate: null, exitDate: null, status: 'ACTIVE', isActive: true, homeShops: [{ validFrom: null, shopId: 'main' }], usual: [usual('2026-01-01', MORNING, 0)], days: [], ...more,
});

const days = (of: RosterPerson, first: string, last = first, holidays: RosterHoliday[] = []) => rosterDays(of, holidays, parseDay(first), parseDay(last));
/** "24 SHIFT Morning 09:00-18:00 (Pongal) changed" */
const short = (...args: Parameters<typeof days>) => days(...args).map(({ date, kind, shift: has, holiday: named, changed }) =>
  [date.slice(8), kind, has && `${has.name} ${has.starts}-${has.ends}`, named && `(${named})`, changed && 'changed'].filter(Boolean).join(' '));

// 24 December 2026 is a Thursday, the 27th a Sunday.
describe('what a day of a person is', () => {
  it('answers every field, and every day of the range', () => {
    expect(days(person(), '2026-12-26', '2026-12-27')).toEqual([
      { date: '2026-12-26', kind: 'SHIFT', shift: { id: 'morning', name: 'Morning', starts: '09:00', ends: '18:00' }, holiday: null, changed: false },
      { date: '2026-12-27', kind: 'OFF', shift: null, holiday: null, changed: false },
    ]);
    expect(short(person(), '2026-12-30', '2027-01-02')).toHaveLength(4);
  });

  describe('the order of the table: the first line that fits counts', () => {
    const everything = person({
      joiningDate: parseDay('2026-12-02'), exitDate: parseDay('2026-12-30'),
      days: [own('2026-12-01', NIGHT), own('2026-12-06', NIGHT), own('2026-12-07', null), own('2026-12-31', null)],
    });
    const holidays = ['01', '06', '07', '13', '14', '31'].map((day) => holiday(`2026-12-${day}`, 'Festival'));

    it.each([
      ['2026-12-01', '01 NOT_WORKING', 'before the joining day, whatever else there is'],
      ['2026-12-31', '31 NOT_WORKING', 'after the last working day'],
      ['2026-12-06', '06 SHIFT Night 22:00-06:00 (Festival) changed', 'a given shift, on a Sunday that is a holiday: work on a holiday'],
      ['2026-12-07', '07 OFF changed', 'a given day off comes before the holiday, which is not named'],
      ['2026-12-13', '13 HOLIDAY (Festival)', 'a holiday comes before the weekly day off'],
      ['2026-12-14', '14 HOLIDAY (Festival)', 'a holiday comes before the usual shift'],
      ['2026-12-20', '20 OFF', 'the weekly day off'],
      ['2026-12-21', '21 SHIFT Morning 09:00-18:00', 'the usual shift'],
      ['2026-12-02', '02 SHIFT Morning 09:00-18:00', 'the joining day itself'],
      ['2026-12-30', '30 SHIFT Morning 09:00-18:00', 'the last working day itself'],
    ])('%s: %s (%s)', (day, expected) => {
      expect(short(everything, day, day, holidays)).toEqual([expected]);
    });

    it('nobody has given a shift', () => {
      const nobody = person({ usual: [], days: [own('2026-12-25', MORNING), own('2026-12-26', null)] });
      expect(short(nobody, '2026-12-23', '2026-12-26', [holiday('2026-12-23', 'Festival')])).toEqual(['23 HOLIDAY (Festival)', '24 NO_SHIFT', '25 SHIFT Morning 09:00-18:00 changed', '26 OFF changed']);
    });
  });

  it('a usual shift holds from its day until the next one, with its own weekly days off', () => {
    const changing = person({ usual: [usual('2026-12-25', NIGHT, 5, 6), usual('2026-12-23', MORNING), usual('2026-12-28', MORNING, 1)] });
    expect(short(changing, '2026-12-22', '2026-12-29')).toEqual([
      '22 NO_SHIFT', '23 SHIFT Morning 09:00-18:00', '24 SHIFT Morning 09:00-18:00', '25 OFF', '26 OFF', '27 SHIFT Night 22:00-06:00', '28 OFF', '29 SHIFT Morning 09:00-18:00',
    ]);
  });

  it('the times are those of the shift version that holds on the day, for the usual shift and for a given one', () => {
    const later = shift('Later', [null, 9, 18], ['2027-01-05', 10, 19], ['2026-12-25', 8, 17]);
    const of = person({ usual: [usual('2026-01-01', later)], days: [own('2027-01-05', later), own('2027-01-06', null)] });
    expect(short(of, '2026-12-24', '2026-12-25')).toEqual(['24 SHIFT Later 09:00-18:00', '25 SHIFT Later 08:00-17:00']);
    expect(short(of, '2027-01-04', '2027-01-07')).toEqual(['04 SHIFT Later 08:00-17:00', '05 SHIFT Later 10:00-19:00 changed', '06 OFF changed', '07 SHIFT Later 10:00-19:00']);
  });

  describe('the shop is the home shop of that day', () => {
    const moved = person({ homeShops: [{ validFrom: parseDay('2026-12-24'), shopId: 'second' }, { validFrom: null, shopId: 'main' }, { validFrom: parseDay('2026-12-26'), shopId: null }] });
    const everyDay = (name: string, ...shopIds: string[]) => ['23', '24', '25', '26'].map((day) => holiday(`2026-12-${day}`, name, ...shopIds));

    it('a move changes the holidays from its day on, and no day before', () => {
      expect(short(moved, '2026-12-23', '2026-12-26', everyDay('Of main', 'main', 'third'))).toEqual(['23 HOLIDAY (Of main)', '24 SHIFT Morning 09:00-18:00', '25 SHIFT Morning 09:00-18:00', '26 SHIFT Morning 09:00-18:00']);
      expect(short(moved, '2026-12-23', '2026-12-26', everyDay('Of second', 'second'))).toEqual(['23 SHIFT Morning 09:00-18:00', '24 HOLIDAY (Of second)', '25 HOLIDAY (Of second)', '26 SHIFT Morning 09:00-18:00']);
      expect(['23', '24', '25', '26'].map((day) => shopOn(moved, parseDay(`2026-12-${day}`)))).toEqual(['main', 'second', 'second', null]);
    });

    it('without a shop only the holidays for all shops count', () => {
      expect(short(moved, '2026-12-26', '2026-12-26', everyDay('For all'))).toEqual(['26 HOLIDAY (For all)']);
    });

    it('work on a holiday names only a holiday of the own shop', () => {
      const working = person({ days: [own('2026-12-24', NIGHT)] });
      expect(short(working, '2026-12-24', '2026-12-24', [holiday('2026-12-24', 'Elsewhere', 'second')])).toEqual(['24 SHIFT Night 22:00-06:00 changed']);
      expect(short(working, '2026-12-24', '2026-12-24', [holiday('2026-12-24', 'Here', 'second', 'main')])).toEqual(['24 SHIFT Night 22:00-06:00 (Here) changed']);
    });
  });

  describe('the days somebody works here', () => {
    const [first, last] = [parseDay('2026-12-10'), parseDay('2026-12-20')];
    const span = (more: Partial<RosterPerson>, to: Date | null = last) => {
      const found = workingPeriod(person(more), first, to);
      return found && [found.first, found.last].map((day) => day?.toISOString().slice(8, 10) ?? 'open').join('-');
    };

    it('without a joining day from any day, without a last day without an end', () => {
      expect(span({})).toBe('10-20');
      expect(span({}, null)).toBe('10-open');
      expect(span({ joiningDate: parseDay('2026-12-15') }, null)).toBe('15-open');
      expect(span({ exitDate: parseDay('2026-12-15') }, null)).toBe('10-15');
      expect(span({ joiningDate: parseDay('2026-12-15'), exitDate: parseDay('2026-12-15') })).toBe('15-15');
      expect(span({ joiningDate: parseDay('2026-12-01'), exitDate: parseDay('2026-12-31') })).toBe('10-20');
    });

    it('none before joining, after leaving, or when somebody left before they joined', () => {
      expect(span({ joiningDate: parseDay('2026-12-21') })).toBeNull();
      expect(span({ exitDate: parseDay('2026-12-09') })).toBeNull();
      expect(span({ joiningDate: parseDay('2026-12-15'), exitDate: parseDay('2026-12-12'), status: 'EXITED' })).toBeNull();
    });

    it('exited or archived people worked until their last day; without one, on no day', () => {
      for (const gone of [{ status: 'EXITED' }, { isActive: false }] as const) {
        expect(span({ ...gone, exitDate: parseDay('2026-12-15') })).toBe('10-15');
        expect(span({ ...gone })).toBeNull();
        expect(short(person({ ...gone, days: [own('2026-12-24', NIGHT)] }), '2026-12-24')).toEqual(['24 NOT_WORKING']);
      }
      expect(span({ status: 'ON_NOTICE' })).toBe('10-20');
    });
  });
});
