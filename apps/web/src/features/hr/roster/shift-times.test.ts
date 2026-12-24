import { describe, expect, it } from 'vitest';
import { lengthWhileTyping, NO_TIMES } from './shift-form';
import { shiftLength, typedTime } from './shift-times';

const length = (starts: string, ends: string, restFrom: string | null = null, restTo: string | null = null) => shiftLength({ starts, ends, restFrom, restTo });
const warnings = (...of: Parameters<typeof length>) => length(...of)?.warnings;

// The same border cases as `shift-times.spec.ts` of the server: both sides have to say the same.
describe('the length of a shift', () => {
  it('leaves the rest out of the work', () => {
    expect(length('09:00', '18:00', '13:00', '14:00')).toEqual({ overnight: false, workMinutes: 480, warnings: [] });
  });

  it('goes over midnight, with the rest before, across and after it', () => {
    expect(length('22:00', '06:00', '01:00', '02:00')).toEqual({ overnight: true, workMinutes: 420, warnings: [] });
    expect(length('20:00', '04:00', '23:30', '00:30')).toEqual({ overnight: true, workMinutes: 420, warnings: [] });
    expect(length('18:00', '02:00', '22:00', '23:00')).toEqual({ overnight: true, workMinutes: 420, warnings: [] });
    expect(length('20:00', '00:00')).toEqual({ overnight: true, workMinutes: 240, warnings: [] });
  });

  it('exactly 8 hours of work are fine, a minute more is not', () => {
    expect(warnings('09:00', '18:00', '13:00', '14:00')).toEqual([]);
    expect(warnings('09:00', '18:01', '13:00', '14:00')).toEqual(['WORK_OVER_8_HOURS', 'REST_TOO_SHORT']);
  });

  it('exactly 4 hours without a rest are fine, a minute more is not, on either side of the rest', () => {
    expect(warnings('09:00', '13:00')).toEqual([]);
    expect(warnings('09:00', '13:01')).toEqual(['REST_TOO_SHORT']);
    expect(warnings('09:00', '17:00', '13:01', '14:01')).toEqual(['REST_TOO_SHORT']);
    expect(warnings('09:00', '17:00', '11:00', '12:00')).toEqual(['REST_TOO_SHORT']);
  });

  it('a rest of exactly 60 minutes ends a stretch, one of 59 does not', () => {
    expect(warnings('09:00', '16:00', '12:00', '13:00')).toEqual([]);
    expect(warnings('09:00', '16:00', '12:00', '12:59')).toEqual(['REST_TOO_SHORT']);
  });

  it('a short rest is no work: only what is worked counts for the 4 hours', () => {
    expect(warnings('09:00', '13:15', '11:00', '11:15')).toEqual([]);
    expect(warnings('09:00', '13:16', '11:00', '11:15')).toEqual(['REST_TOO_SHORT']);
  });

  it('exactly 12 hours from start to end are fine, a minute more is not, also over midnight', () => {
    expect(warnings('08:00', '20:00', '12:00', '16:00')).toEqual([]);
    expect(warnings('08:00', '20:01', '12:00', '16:01')).toEqual(['SPAN_OVER_12_HOURS']);
    expect(warnings('20:00', '08:00', '00:00', '04:00')).toEqual([]);
    expect(warnings('19:59', '08:00', '23:59', '04:00')).toEqual(['SPAN_OVER_12_HOURS']);
  });

  it('has none for times that do not make a shift', () => {
    for (const [from, to] of [['08:00', '10:00'], ['17:30', '18:30'], ['14:00', '13:00'], ['13:00', '13:00'], ['09:00', '18:00'], ['18:00', '19:00']]) {
      expect(length('09:00', '18:00', from, to)).toBeNull();
    }
    expect(length('09:00', '09:00')).toBeNull();
  });
});

describe('typed times', () => {
  it('reads 9:00 as 09:00, and nothing else as a time', () => {
    expect(typedTime(' 9:00 ')).toBe('09:00');
    expect(typedTime('23:59')).toBe('23:59');
    for (const text of ['', '9', '9:0', ':30', '24:00', '09:60', '9 am']) expect(typedTime(text)).toBeNull();
  });

  it('waits for the whole rest before it works out the hours', () => {
    const form = { ...NO_TIMES, starts: '9:00', ends: '18:00' };
    expect(lengthWhileTyping(form)?.workMinutes).toBe(540);
    expect(lengthWhileTyping({ ...form, restFrom: '13:00' })).toBeNull();
    expect(lengthWhileTyping({ ...form, restFrom: '13:00', restTo: '14' })).toBeNull();
    expect(lengthWhileTyping({ ...form, restFrom: '13:00', restTo: '14:00' })?.workMinutes).toBe(480);
  });
});
