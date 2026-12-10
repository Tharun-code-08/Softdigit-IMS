import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsNotEmpty, IsOptional, IsString, Matches } from 'class-validator';

/** The two ways to confirm a sign-in: a code sent to the mobile, or the authenticator app. */
export const MFA_CODE_METHODS = ['sms', 'totp'] as const;
export type MfaCodeMethod = (typeof MFA_CODE_METHODS)[number];

export class MfaLoginVerifyDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  challengeToken!: string;

  @ApiPropertyOptional({ example: '123456' })
  @IsOptional()
  @IsString()
  @Matches(/^\d{6}$/, { message: 'The code must be 6 digits.' })
  code?: string;

  @ApiPropertyOptional({ enum: MFA_CODE_METHODS, description: 'Which way `code` came from. Leave out for the account’s main method (older apps do).' })
  @IsOptional()
  @IsIn(MFA_CODE_METHODS)
  method?: MfaCodeMethod;

  @ApiPropertyOptional({ example: 'ABCD-EFGH' })
  @IsOptional()
  @IsString()
  backupCode?: string;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  rememberDevice?: boolean;
}
