import { Type } from 'class-transformer';
import { Equals, IsBoolean, IsIn, IsObject, IsOptional, IsString, Length, Matches, MaxLength, ValidateNested } from 'class-validator';
import { BillingDetailsDto } from '../../billing/dto/billing.dto';

/** Survey choices. jobRole is marketing data only: it never grants permissions. */
export const JOB_ROLES = ['founder', 'owner', 'admin', 'manager', 'employee', 'accountant', 'other'] as const;
export const BUSINESS_SIZES = ['1-5', '6-20', '21-50', '51-200', '200+'] as const;
export const SOURCES = ['google', 'linkedin', 'youtube', 'referral', 'social', 'advertisement', 'other'] as const;

export class WelcomeProfileDto {
  @IsOptional() @IsBoolean() skip?: boolean;
  @IsOptional() @IsIn(JOB_ROLES) jobRole?: (typeof JOB_ROLES)[number];
  @IsOptional() @IsIn(BUSINESS_SIZES) businessSize?: (typeof BUSINESS_SIZES)[number];
  @IsOptional() @IsIn(SOURCES) source?: (typeof SOURCES)[number];
  @IsOptional() @IsString() @MaxLength(120) sourceOther?: string;
  @IsOptional() @IsObject() attribution?: Record<string, string>;
}

export class TrialStartDto {
  @IsString() @Length(8, 20) mobile!: string;
  @IsOptional() @IsString() @MaxLength(4096) turnstileToken?: string;
}

/** Trial proven by the signed-in user's linked Google account (no SMS provider configured). */
export class TrialGoogleDto {
  @Equals(true) agreedToTerms!: boolean;
  @IsOptional() @IsBoolean() marketingOptIn?: boolean;
  @IsOptional() @IsString() @MaxLength(4096) turnstileToken?: string;
}

/** Free trial with the number the account already verified (phone app sign-up, Settings). */
export class TrialVerifiedPhoneDto {
  /** Needed unless the person already accepted the current terms (at sign-up in the phone app). */
  @IsOptional() @Equals(true) agreedToTerms?: boolean;
  @IsOptional() @IsBoolean() marketingOptIn?: boolean;
}

export class TrialVerifyDto {
  @IsString() @Length(8, 20) mobile!: string;
  @Matches(/^\d{6}$/) code!: string;
  @Equals(true) agreedToTerms!: boolean;
  @IsOptional() @IsBoolean() marketingOptIn?: boolean;
}

/** The price of a sign-up checkout before it is made (the payment page). */
export class WelcomeQuoteDto {
  @IsIn(['pro', 'plus']) plan!: 'pro' | 'plus';
  @IsIn(['monthly', 'yearly']) billing!: 'monthly' | 'yearly';
  @IsOptional() @IsString() @MaxLength(64) couponCode?: string;
}

export class WelcomeCheckoutDto {
  @IsIn(['pro', 'plus']) plan!: 'pro' | 'plus';
  @IsIn(['monthly', 'yearly']) billing!: 'monthly' | 'yearly';
  @Equals(true) agreedToTerms!: boolean;
  @IsOptional() @IsBoolean() marketingOptIn?: boolean;
  /** Coupon code from the Control Center; the price on the order is already discounted. */
  @IsOptional() @IsString() @MaxLength(64) couponCode?: string;
  /** What the buyer confirms for the GST invoice. */
  @IsOptional() @ValidateNested() @Type(() => BillingDetailsDto) billingDetails?: BillingDetailsDto;
}
