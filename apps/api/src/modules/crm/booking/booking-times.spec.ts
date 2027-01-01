import { bookingDays, freeTimes, type BookingRule } from './booking-times';

const rule = (more: Partial<BookingRule> = {}): BookingRule => ({ hours: { days: [1, 2, 3, 4, 5, 6], from: '09:30', to: '12:00', holidays: ['2027-01-07'] }, timeZone: 'Asia/Kolkata', minutes: 30, gapMinutes: 0, noticeHours: 2, daysAhead: 7, ...more });
const at = (day: string, clock: string) => new Date(`${day}T${clock}:00+05:30`);
/** Saturday the 2nd, ten at night. */
const now = at('2027-01-02', '22:00');
const clocks = (day: string, of: BookingRule, taken: { from: Date; to: Date }[] = [], when = now) => freeTimes(day, of, taken, when).map((one) => new Date(one.getTime() + 5.5 * 3_600_000).toISOString().slice(11, 16));

describe('the free times of a booking page', () => {
  it('has working days only, and no holiday', () => {
    expect(bookingDays(rule(), now)).toEqual(['2027-01-02', '2027-01-04', '2027-01-05', '2027-01-06', '2027-01-08', '2027-01-09']);
    expect(freeTimes('2027-01-03', rule(), [], now)).toEqual([]);
    expect(freeTimes('2027-01-07', rule(), [], now)).toEqual([]);
    expect(freeTimes('2027-01-11', rule(), [], now)).toEqual([]);
    expect(freeTimes('nonsense', rule(), [], now)).toEqual([]);
  });

  it('ends with the working day', () => {
    expect(clocks('2027-01-04', rule())).toEqual(['09:30', '10:00', '10:30', '11:00', '11:30']);
    expect(clocks('2027-01-04', rule({ minutes: 60 }))).toEqual(['09:30', '10:00', '10:30', '11:00']);
    expect(clocks('2027-01-04', rule({ minutes: 20 })).slice(0, 3)).toEqual(['09:30', '09:50', '10:10']);
  });

  it('leaves out what is taken, with the gap on both sides', () => {
    const taken = [{ from: at('2027-01-04', '10:30'), to: at('2027-01-04', '11:00') }];
    expect(clocks('2027-01-04', rule(), taken)).toEqual(['09:30', '10:00', '11:00', '11:30']);
    expect(clocks('2027-01-04', rule({ gapMinutes: 15 }), taken)).toEqual(['09:30', '11:30']);
  });

  it('asks for the notice, and never gives away what is over', () => {
    const morning = at('2027-01-04', '09:40');
    expect(clocks('2027-01-04', rule({ noticeHours: 1 }), [], morning)).toEqual(['11:00', '11:30']);
    expect(clocks('2027-01-04', rule({ noticeHours: 0 }), [], morning)).toEqual(['10:00', '10:30', '11:00', '11:30']);
    expect(clocks('2027-01-02', rule())).toEqual([]);
  });
});
