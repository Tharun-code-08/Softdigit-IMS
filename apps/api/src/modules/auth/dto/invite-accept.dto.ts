import { IsOptional, IsString, Length } from 'class-validator';
import { IsPolicyPassword } from '../../../common/auth/password-policy';

export class InviteAcceptDto {
  @IsString()
  token!: string;

  @IsPolicyPassword()
  password!: string;

  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsString()
  turnstileToken?: string;
}

/** Somebody who has an account and no workspace any more: the link from the mail and the account's password. */
export class InviteJoinWithPasswordDto {
  @IsString()
  @Length(16, 256)
  token!: string;

  @IsString()
  @Length(1, 200)
  password!: string;
}

/** Phone app (mobile A9): a new person accepts with a password. No captcha: the emailed token is the proof. */
export class MobileInviteAcceptDto {
  @IsString()
  @Length(16, 256)
  token!: string;

  @IsPolicyPassword()
  password!: string;

  @IsOptional()
  @IsString()
  @Length(1, 100)
  name?: string;
}

/** Phone app (mobile A9): signed in as the invited email; joins and switches (tokens in the body). */
export class MobileInviteJoinDto {
  @IsString()
  @Length(16, 256)
  token!: string;

  @IsString()
  @Length(20, 4096)
  refreshToken!: string;
}
