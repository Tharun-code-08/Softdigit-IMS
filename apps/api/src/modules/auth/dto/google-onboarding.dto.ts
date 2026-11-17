import { IsBoolean, IsIn, IsObject, IsOptional, IsString, Length, Matches } from 'class-validator';

export class SignupIntentDto {
  /** Why the Google round trip starts. `loginOnly` is the older spelling of purpose=login. */
  @IsOptional() @IsIn(['signup', 'login', 'invite']) purpose?: 'signup' | 'login' | 'invite';
  /** Plan preselected on the pricing page; shown first on the plan step. */
  @IsOptional() @IsIn(['pro', 'plus']) plan?: 'pro' | 'plus';
  @IsOptional() @IsIn(['monthly', 'yearly']) billing?: 'monthly' | 'yearly';
  @IsOptional() @IsBoolean() loginOnly?: boolean;
  @IsOptional() @IsString() @Length(16, 256) inviteToken?: string;
  /** utm_* and referrer captured on the landing page; sanitised before storing. */
  @IsOptional() @IsObject() attribution?: Record<string, string>;
}
export class OneTapDto extends SignupIntentDto {
  /** The Google Identity Services credential (an ID token). */
  @IsString() @Length(20, 8192) credential!: string;
}
export class OnboardingLinkDto {
  @IsString() @Length(8, 128) password!: string;
}
export class OnboardingMfaDto {
  @IsString() @Length(10, 512) token!: string;
  @IsOptional() @Matches(/^\d{6}$/) code?: string;
  @IsOptional() @IsString() @Length(4, 64) backupCode?: string;
}
