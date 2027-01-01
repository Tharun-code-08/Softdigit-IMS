import { BadRequestException } from '@nestjs/common';

export type Birthday = { birthDay: number | null; birthMonth: number | null; birthYear: number | null };
export const NO_BIRTHDAY: Birthday = { birthDay: null, birthMonth: null, birthYear: null };
const two = (value: number) => String(value).padStart(2, '0');

/** `MM-DD`, or `YYYY-MM-DD` when the year is known too. */
export function readBirthday(text: string, now = new Date()): Birthday {
  const found = /^(?:(\d{4})-)?(\d{2})-(\d{2})$/.exec(text);
  const [year, month, day] = found ? [found[1] ? Number(found[1]) : null, Number(found[2]), Number(found[3])] : [null, 0, 0];
  // Without a year the 29th of February is a birthday.
  const date = new Date(Date.UTC(year ?? 2000, month - 1, day));
  if (!found || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day || (year !== null && (year < 1900 || date > now))) throw new BadRequestException('This is not a birthday');
  return { birthDay: day, birthMonth: month, birthYear: year };
}

export const birthdayText = ({ birthDay, birthMonth, birthYear }: Birthday): string | null =>
  (birthDay && birthMonth ? `${birthYear ? `${birthYear}-` : ''}${two(birthMonth)}-${two(birthDay)}` : null);

/** The birthdays kept on this day: in a year without a 29th of February, that one is on the 28th. */
export function birthdaysOn(today: Date): { birthMonth: number; birthDay: number }[] {
  const [month, day] = [today.getUTCMonth() + 1, today.getUTCDate()];
  const leap = new Date(Date.UTC(today.getUTCFullYear(), 1, 29)).getUTCMonth() === 1;
  return [{ birthMonth: month, birthDay: day }, ...(month === 2 && day === 28 && !leap ? [{ birthMonth: 2, birthDay: 29 }] : [])];
}
