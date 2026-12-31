import { BadRequestException, ValidationPipe, type ValidationError } from '@nestjs/common';
import { isPhoneAppRequest } from '../context/phone-app-request';

export type FieldRefusal = { path: string; message: string };

/** Every broken rule with the path of its field (`items.0.quantity`), as company-made field refusals name theirs. */
export function fieldRefusals(errors: ValidationError[], parent = ''): FieldRefusal[] {
  return errors.flatMap(({ property, constraints, children }) => {
    const path = parent ? `${parent}.${property}` : property;
    return [...Object.values(constraints ?? {}).map((message) => ({ path, message })), ...fieldRefusals(children ?? [], path)];
  });
}

/**
 * The pipe every body and query goes through. Its refusal is Nest's own, with the same message and code; a phone app
 * also gets `details`, to mark each field. Other clients read `details` in their own ways and keep the answer they had.
 */
export class RequestValidationPipe extends ValidationPipe {
  constructor() {
    super({ whitelist: true, forbidNonWhitelisted: true, transform: true, transformOptions: { enableImplicitConversion: true } });
  }

  /** Called by the base class while it is constructed. */
  createExceptionFactory() {
    const standard = super.createExceptionFactory();
    return (errors: ValidationError[] = []) => {
      const refusal = standard(errors);
      if (!isPhoneAppRequest() || !(refusal instanceof BadRequestException)) return refusal;
      return new BadRequestException({ ...(refusal.getResponse() as object), details: fieldRefusals(errors) });
    };
  }
}
