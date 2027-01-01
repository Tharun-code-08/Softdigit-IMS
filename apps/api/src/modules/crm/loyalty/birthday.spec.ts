import { birthdayText, birthdaysOn, NO_BIRTHDAY, readBirthday } from './birthday';

describe('a birthday', () => {
  const now = new Date('2027-01-02T00:00:00Z');

  it('is a day and a month; the year may be left out', () => {
    expect(readBirthday('02-29', now)).toEqual({ birthDay: 29, birthMonth: 2, birthYear: null });
    expect(readBirthday('1990-12-05', now)).toEqual({ birthDay: 5, birthMonth: 12, birthYear: 1990 });
    expect(birthdayText(readBirthday('1990-12-05', now))).toBe('1990-12-05');
    expect(birthdayText(readBirthday('02-29', now))).toBe('02-29');
    expect(birthdayText(NO_BIRTHDAY)).toBeNull();
  });

  it.each(['', '13-01', '02-30', '1991-02-29', '2027-01-03', '1800-01-01', '5-5', 'May 5'])('"%s" is none', (text) => {
    expect(() => readBirthday(text, now)).toThrow('This is not a birthday');
  });

  it('of the 29th of February is kept on the 28th in other years', () => {
    expect(birthdaysOn(new Date('2027-02-28'))).toEqual([{ birthMonth: 2, birthDay: 28 }, { birthMonth: 2, birthDay: 29 }]);
    expect(birthdaysOn(new Date('2028-02-28'))).toEqual([{ birthMonth: 2, birthDay: 28 }]);
  });
});
