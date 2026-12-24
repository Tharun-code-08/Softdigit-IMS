import { BadRequestException, ConflictException, ValidationPipe, type Type } from '@nestjs/common';
import { formatDay } from '../payroll/pay-lines';

/** The page puts the sentence beside the field, so a refusal names it as the body does. */
export const refused = (field: string, message: string) => new BadRequestException({ message, details: { field } });
export const taken = (field: string, message: string) => new ConflictException({ message, details: { field } });

/** From the first day of last month, which is still open for pay, to one year ahead. */
export function assertOpenDay(field: string, day: string, today: Date) {
  const [year, month] = [today.getUTCFullYear(), today.getUTCMonth()];
  const [first, last] = [new Date(Date.UTC(year, month - 1, 1)), new Date(Date.UTC(year + 1, month, today.getUTCDate()))];
  if (day < formatDay(first) || day > formatDay(last)) throw refused(field, `Choose a day from ${inWords(first)} to ${inWords(last)}.`);
}

/** 1 November 2026 */
const inWords = (day: Date) => day.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

/**
 * A body or a query that NamedFields checks. The pipe of the whole server comes first and does not name the field; it leaves a
 * type alone that is no class when the program runs, and this is one.
 */
export type Checked<T> = T;

/** Checks a body or a query and names the first field that is wrong. Values are taken as sent: "" is no 0 and "false" is no true. */
export class NamedFields extends ValidationPipe {
  constructor(body: Type) {
    super({
      expectedType: body, whitelist: true, forbidNonWhitelisted: true, transform: true, stopAtFirstError: true,
      exceptionFactory: ([{ property, constraints = {} }]) => refused(property, 'whitelistValidation' in constraints ? 'This field is not known here.' : (Object.values(constraints)[0] ?? 'This value is not valid.')),
    });
  }
}
