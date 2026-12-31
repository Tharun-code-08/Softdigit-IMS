import { BadRequestException } from '@nestjs/common';
import { isPhoneAppRequest } from '../context/phone-app-request';

/** A payment recorded from the phone app says how it was paid. The website may still leave it out. */
export function assertPaymentMethodFromPhone(method: string | null | undefined): void {
  if (!isPhoneAppRequest() || method?.trim()) return;
  const message = 'Choose how it was paid.';
  throw new BadRequestException({ code: 'PAYMENT_METHOD_REQUIRED', message, details: [{ path: 'method', message }] });
}
