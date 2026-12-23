import { buildMessage, ValidateBy, type ValidationOptions } from 'class-validator';
import { isCalendarDate } from '../config/custom-fields';

/**
 * A real calendar date as YYYY-MM-DD. `IsDateString` also takes a time, which a date column would silently drop.
 * `minYear` refuses a date typed with a short year: "12/12/20" reaches us as the year 0020.
 */
export function IsCalendarDay({ minYear = 0, ...options }: ValidationOptions & { minYear?: number } = {}): PropertyDecorator {
  return ValidateBy(
    {
      name: 'isCalendarDay',
      validator: {
        validate: (value: unknown) => typeof value === 'string' && isCalendarDate(value) && Number(value.slice(0, 4)) >= minYear,
        defaultMessage: buildMessage(
          (eachPrefix) => `${eachPrefix}$property must be a real date as YYYY-MM-DD${minYear ? `, in the year ${minYear} or later` : ''}`,
          options,
        ),
      },
    },
    options,
  );
}
