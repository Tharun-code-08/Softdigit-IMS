import { isNight, nextAt, NIGHT_ENDS } from './night';

describe('the night', () => {
  const india = (time: string) => new Date(`2026-12-24T${time}+05:30`);
  it('is from 21:00 to 07:00 by the clocks of the company', () => {
    expect(['06:59:59', '07:00:00', '20:59:59', '21:00:00', '00:00:00'].map((time) => isNight(india(time), 'Asia/Kolkata'))).toEqual([true, false, false, true, true]);
    expect(isNight(india('07:00:00'), 'Europe/London')).toBe(true);
  });

  it('finds the next time the clocks show an hour, today or tomorrow', () => {
    expect(nextAt(NIGHT_ENDS, india('06:00:00'), 'Asia/Kolkata')).toEqual(india('07:00:00'));
    expect(nextAt(NIGHT_ENDS, india('07:00:00'), 'Asia/Kolkata')).toEqual(new Date('2026-12-25T07:00:00+05:30'));
  });
});
