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
  /**
   * The landing page's One Tap (another origin than the app): hand the resolved sign-in to the
   * app's domain instead of continuing here. Sign-in purpose only.
   */
  @IsOptional() @IsBoolean() handoff?: boolean;
}
export class OnboardingLinkDto {
  @IsString() @Length(8, 128) password!: string;
}
export class OnboardingMfaDto {
  @IsString() @Length(10, 512) token!: string;
  @IsOptional() @Matches(/^\d{6}$/) code?: string;
  @IsOptional() @IsString() @Length(4, 64) backupCode?: string;
}

/** base64url without padding: PKCE secrets, hashes and one-time codes. */
const BASE64URL = /^[A-Za-z0-9_-]+$/;

/** Phone app "Continue with Google" (mobile A8): the phone starts the round trip. */
export class MobileGoogleStartDto {
  /**
   * login: the sign-in screen (asks before creating an account); signup: the Create account screen;
   * invite: an invitation (mobile A9), whose email the Google account must use.
   */
  @IsIn(['login', 'signup', 'invite']) purpose!: 'login' | 'signup' | 'invite';
  /** The invitation's token when purpose is invite. */
  @IsOptional() @IsString() @Length(16, 256) inviteToken?: string;
  /** base64url SHA-256 of the secret the phone keeps (PKCE S256). */
  @IsString() @Length(43, 43) @Matches(BASE64URL) codeChallenge!: string;
  /** Where the browser tab returns the code: the app's own address, such as retailims://auth/google or softdigit-hr://auth/google (Expo Go's address outside production). */
  @IsString() @Length(10, 300) returnUrl!: string;
}
/** Connect Google to the signed-in account from the phone app (mobile A11). */
export class MobileGoogleLinkStartDto {
  @IsString() @Length(10, 300) returnUrl!: string;
}
export class MobileGoogleExchangeDto {
  @IsString() @Length(43, 43) @Matches(BASE64URL) code!: string;
  /** The secret whose hash was sent to start. */
  @IsString() @Length(43, 128) @Matches(BASE64URL) verifier!: string;
}
export class MobileGoogleTicketDto {
  @IsString() @Length(43, 43) @Matches(BASE64URL) ticket!: string;
}
export class MobileGoogleLinkDto extends MobileGoogleTicketDto {
  @IsString() @Length(8, 128) password!: string;
}
