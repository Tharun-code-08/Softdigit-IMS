import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, Matches } from 'class-validator';
import { MFA_CODE_METHODS, type MfaCodeMethod } from './mfa-login-verify.dto';

export class MfaSettingsVerifyDto {
  @ApiProperty({ example: '123456' })
  @IsString()
  @Matches(/^\d{6}$/, { message: 'The code must be 6 digits.' })
  code!: string;

  @ApiPropertyOptional({ enum: MFA_CODE_METHODS, description: 'Which way `code` came from, when both ways are on. Leave out for the account’s main method.' })
  @IsOptional()
  @IsIn(MFA_CODE_METHODS)
  method?: MfaCodeMethod;
}

/** Stop using one of the two ways while keeping the other. */
export class MfaRemoveMethodDto extends MfaSettingsVerifyDto {
  @ApiProperty({ enum: MFA_CODE_METHODS, description: 'The way to stop using: `sms` (codes to the mobile) or `totp` (the authenticator app).' })
  @IsIn(MFA_CODE_METHODS)
  remove!: MfaCodeMethod;
}
