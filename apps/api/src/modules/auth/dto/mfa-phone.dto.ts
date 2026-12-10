import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsNotEmpty, IsOptional, IsString, Matches, MaxLength } from 'class-validator';

const CHANNELS = ['sms', 'whatsapp'] as const;
export type MfaCodeChannel = (typeof CHANNELS)[number];

/** Which way a two-step code goes: a text message (default) or WhatsApp. */
export class MfaChannelDto {
  @ApiPropertyOptional({ enum: CHANNELS, default: 'sms' })
  @IsOptional()
  @IsIn(CHANNELS)
  channel?: MfaCodeChannel;
}

export class MfaLoginSendDto extends MfaChannelDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  challengeToken!: string;
}

/** Start two-step by mobile code: the number (or the account's own), and a current code when switching. */
export class MfaPhoneStartDto extends MfaChannelDto {
  @ApiPropertyOptional({ example: '9876543210' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  phone?: string;

  @ApiPropertyOptional({ description: 'When two-step is already on: a code from the current method.' })
  @IsOptional()
  @IsString()
  @Matches(/^\d{6}$/, { message: 'The code must be 6 digits.' })
  currentCode?: string;

  @ApiPropertyOptional({ enum: ['sms', 'totp'], description: 'Which way `currentCode` came from, when both ways are on. Leave out for the account’s main method.' })
  @IsOptional()
  @IsIn(['sms', 'totp'])
  currentMethod?: 'sms' | 'totp';
}

export class MfaPhoneResendDto extends MfaChannelDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  token!: string;

  @ApiPropertyOptional({ description: 'The number typed at the start; leave out when the account’s own number was used.' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  phone?: string;
}

export class MfaPhoneVerifyDto extends MfaPhoneResendDto {
  @ApiProperty({ example: '123456' })
  @IsString()
  @Matches(/^\d{6}$/, { message: 'The code must be 6 digits.' })
  code!: string;
}

/** Start the authenticator app; a current code is needed when switching from mobile codes. */
export class MfaAppStartDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Matches(/^\d{6}$/, { message: 'The code must be 6 digits.' })
  currentCode?: string;
}
