import { newestFirst, shiftHours, toMinutes, toTime, versionOn, wrongTime, type ShiftTimes } from './shift-times';

const times = (starts: string, ends: string, restFrom?: string, restTo?: string): ShiftTimes => ({
  starts: toMinutes(starts), ends: toMinutes(ends), restFrom: restFrom ? toMinutes(restFrom) : null, restTo: restTo ? toMinutes(restTo) : null,
});
const hours = (...of: Parameters<typeof times>) => shiftHours(times(...of));
const wrong = (...of: Parameters<typeof times>) => wrongTime(times(...of))?.field;

describe('times of a shift', () => {
  it('turns times into minutes and back', () => {
    for (const [time, minutes] of [['00:00', 0], ['00:01', 1], ['09:30', 570], ['23:59', 1439]] as const) {
      expect(toMinutes(time)).toBe(minutes);
      expect(toTime(minutes)).toBe(time);
    }
  });

  describe('hours of work', () => {
    it('leaves the rest out', () => {
      expect(hours('09:00', '18:00', '13:00', '14:00')).toEqual({ overnight: false, workMinutes: 480, warnings: [] });
      expect(hours('09:00', '13:00')).toEqual({ overnight: false, workMinutes: 240, warnings: [] });
    });

    it('goes over midnight, with the rest before, across and after it', () => {
      expect(hours('22:00', '06:00', '01:00', '02:00')).toEqual({ overnight: true, workMinutes: 420, warnings: [] });
      expect(hours('20:00', '05:00', '23:30', '00:30')).toEqual({ overnight: true, workMinutes: 480, warnings: ['REST_TOO_SHORT'] });
      expect(hours('20:00', '04:00', '23:30', '00:30')).toEqual({ overnight: true, workMinutes: 420, warnings: [] });
      expect(hours('18:00', '02:00', '22:00', '23:00')).toEqual({ overnight: true, workMinutes: 420, warnings: [] });
    });

    it('an end at midnight is on the next day, a start at midnight is not', () => {
      expect(hours('20:00', '00:00')).toEqual({ overnight: true, workMinutes: 240, warnings: [] });
      expect(hours('20:00', '00:00', '23:00', '00:00')).toMatchObject({ workMinutes: 180 });
      expect(hours('00:00', '04:00')).toEqual({ overnight: false, workMinutes: 240, warnings: [] });
    });
  });

  describe('warnings', () => {
    it('8 hours of work are fine, a minute more is not', () => {
      expect(hours('09:00', '18:00', '13:00', '14:00').warnings).toEqual([]);
      expect(hours('08:59', '18:00', '12:59', '14:00').warnings).toEqual([]);
      // 4 hours, a rest of an hour, 4 hours; then a rest of 59 minutes in the same span.
      expect(hours('09:00', '18:00', '13:00', '13:59').warnings).toContain('WORK_OVER_8_HOURS');
      expect(hours('09:00', '19:01', '13:00', '15:00').warnings).toEqual(['WORK_OVER_8_HOURS', 'REST_TOO_SHORT']);
    });

    it('4 hours without a rest are fine, a minute more is not, on either side of the rest', () => {
      expect(hours('09:00', '13:00').warnings).toEqual([]);
      expect(hours('09:00', '13:01').warnings).toEqual(['REST_TOO_SHORT']);
      expect(hours('09:00', '17:00', '13:00', '14:00').warnings).toEqual([]);
      expect(hours('09:00', '17:00', '13:01', '14:01').warnings).toEqual(['REST_TOO_SHORT']);
      expect(hours('09:00', '17:00', '11:00', '12:00').warnings).toEqual(['REST_TOO_SHORT']);
      expect(hours('09:00', '17:00', '12:00', '13:00').warnings).toEqual([]);
    });

    it('a rest of 60 minutes ends a stretch, one of 59 does not', () => {
      expect(hours('09:00', '16:00', '12:00', '13:00').warnings).toEqual([]);
      expect(hours('09:00', '16:00', '12:00', '12:59').warnings).toEqual(['REST_TOO_SHORT']);
    });

    it('a short rest is no work: only what is worked counts for the 4 hours', () => {
      expect(hours('09:00', '13:15', '11:00', '11:15').warnings).toEqual([]);
      expect(hours('09:00', '13:16', '11:00', '11:15').warnings).toEqual(['REST_TOO_SHORT']);
    });

    it('12 hours from start to end are fine, a minute more is not, also over midnight', () => {
      expect(hours('08:00', '20:00', '12:00', '16:00').warnings).toEqual([]);
      expect(hours('08:00', '20:01', '12:00', '16:01').warnings).toEqual(['SPAN_OVER_12_HOURS']);
      expect(hours('20:00', '08:00', '00:00', '04:00').warnings).toEqual([]);
      expect(hours('19:59', '08:00', '23:59', '04:00').warnings).toEqual(['SPAN_OVER_12_HOURS']);
      expect(hours('08:00', '07:59').warnings).toEqual(['WORK_OVER_8_HOURS', 'REST_TOO_SHORT', 'SPAN_OVER_12_HOURS']);
    });
  });

  describe('times that cannot be', () => {
    it('names the field', () => {
      expect(wrong('09:00', '09:00')).toBe('ends');
      expect(wrong('09:00', '18:00', '13:00')).toBe('restTo');
      expect(wrong('09:00', '18:00', undefined, '14:00')).toBe('restFrom');
      expect(wrong('09:00', '18:00', '08:00', '10:00')).toBe('restFrom');
      expect(wrong('09:00', '18:00', '18:00', '19:00')).toBe('restFrom');
      expect(wrong('09:00', '18:00', '17:30', '18:30')).toBe('restTo');
      expect(wrong('09:00', '18:00', '14:00', '13:00')).toBe('restTo');
      expect(wrong('09:00', '18:00', '13:00', '13:00')).toBe('restTo');
      expect(wrong('09:00', '18:00', '09:00', '18:00')).toBe('restTo');
    });

    it('knows what is inside a shift over midnight', () => {
      expect(wrong('22:00', '06:00', '23:30', '00:30')).toBeUndefined();
      expect(wrong('22:00', '06:00', '02:00', '03:00')).toBeUndefined();
      expect(wrong('22:00', '06:00', '12:00', '13:00')).toBe('restFrom');
      expect(wrong('22:00', '06:00', '05:30', '06:30')).toBe('restTo');
      expect(wrong('22:00', '06:00', '00:30', '23:30')).toBe('restTo');
    });

    it('allows a rest at the edge, and no rest', () => {
      expect(wrong('09:00', '18:00', '09:00', '10:00')).toBeUndefined();
      expect(wrong('09:00', '18:00', '17:00', '18:00')).toBeUndefined();
      expect(wrong('09:00', '18:00')).toBeUndefined();
    });
  });

  describe('which version holds on a day', () => {
    const day = (value: string) => new Date(`${value}T00:00:00.000Z`);
    const [first, january, march] = [{ validFrom: null }, { validFrom: day('2027-01-05') }, { validFrom: day('2027-03-01') }];
    const versions = [january, first, march];

    it('changes on the first day of the next version, not a day earlier', () => {
      expect(versionOn(versions, day('1999-01-01'))).toBe(first);
      expect(versionOn(versions, day('2027-01-04'))).toBe(first);
      expect(versionOn(versions, day('2027-01-05'))).toBe(january);
      expect(versionOn(versions, day('2027-02-28'))).toBe(january);
      expect(versionOn(versions, day('2027-03-01'))).toBe(march);
      expect(versionOn(versions, day('2099-01-01'))).toBe(march);
    });

    it('puts the newest first and leaves the list it was given alone', () => {
      expect(newestFirst(versions)).toEqual([march, january, first]);
      expect(versions).toEqual([january, first, march]);
    });
  });
});
