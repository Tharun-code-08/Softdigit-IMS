import { BadRequestException, ConflictException, ValidationPipe, type Type, type ValidationError } from '@nestjs/common';
import { daysInclusive, formatDay, parseDay } from '../payroll/pay-lines';

/** The page puts the sentence beside the field, so a refusal names it as the body does. */
export const refused = (field: string, message: string, more: object = {}) => new BadRequestException({ message, details: { field, ...more } });
export const taken = (field: string, message: string) => new ConflictException({ message, details: { field } });

/** The first day of last month, which is still open for pay. */
export const firstOpenDay = (today: Date) => new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 1, 1));

/** From the first open day, or a later one, to one year ahead. */
export function assertOpenDay(field: string, day: string, today: Date, first = firstOpenDay(today)) {
  const last = new Date(Date.UTC(today.getUTCFullYear() + 1, today.getUTCMonth(), today.getUTCDate()));
  if (day < formatDay(first) || day > formatDay(last)) throw refused(field, `Choose a day from ${inWords(first)} to ${inWords(last)}.`);
}

/** The first and the last day of a period somebody asked for. */
export function period({ from, to }: { from: string; to: string }, most: number): [Date, Date] {
  if (to < from) throw refused('to', 'The last day cannot be before the first one.');
  const [first, last] = [parseDay(from), parseDay(to)];
  if (daysInclusive(first, last) > most) throw refused('to', `Choose at most ${most} days.`);
  return [first, last];
}

/** 1 November 2026 */
export const inWords = (day: Date) => day.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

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
      exceptionFactory: ([error]) => {
        const { property, constraints = {} } = innermost(error);
        return refused(property, 'whitelistValidation' in constraints ? 'This field is not known here.' : (Object.values(constraints)[0] ?? 'This value is not valid.'));
      },
    });
  }
}

/** The field inside a list or an object that is wrong. An entry of a list has only a number, so then the list is named. */
function innermost(error: ValidationError): Pick<ValidationError, 'property' | 'constraints'> {
  const [inner] = error.children ?? [];
  if (!inner) return error;
  const { property, constraints } = innermost(inner);
  return { property: /^\d+$/.test(property) ? error.property : property, constraints };
}
