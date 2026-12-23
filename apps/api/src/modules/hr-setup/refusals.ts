import { BadRequestException, ConflictException, ValidationPipe, type Type } from '@nestjs/common';

/** The page puts the sentence beside the field, so a refusal names it as the body does. */
export const refused = (field: string, message: string) => new BadRequestException({ message, details: { field } });
export const taken = (field: string, message: string) => new ConflictException({ message, details: { field } });

/**
 * A body that NamedFields checks. The pipe of the whole server comes first and does not name the field; it leaves a
 * type alone that is no class when the program runs, and this is one.
 */
export type Checked<T> = T;

/** Checks a body and names the first field that is wrong. Values are taken as sent: "" is no 0 and "false" is no true. */
export class NamedFields extends ValidationPipe {
  constructor(body: Type) {
    super({
      expectedType: body, whitelist: true, forbidNonWhitelisted: true, transform: true, stopAtFirstError: true,
      exceptionFactory: ([{ property, constraints = {} }]) => refused(property, 'whitelistValidation' in constraints ? 'This field is not known here.' : (Object.values(constraints)[0] ?? 'This value is not valid.')),
    });
  }
}
