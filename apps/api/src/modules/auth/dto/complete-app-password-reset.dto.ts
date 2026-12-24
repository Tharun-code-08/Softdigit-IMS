import { OmitType } from '@nestjs/swagger';
import { CompletePasswordResetOtpDto } from './complete-password-reset-otp.dto';

/** The last step of a password reset in a phone app. */
export class CompleteAppPasswordResetDto extends OmitType(CompletePasswordResetOtpDto, ['turnstileToken'] as const) {}
