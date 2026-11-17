import { IsOptional, IsString } from 'class-validator';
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
