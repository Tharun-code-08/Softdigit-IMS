import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsOptional, IsString } from 'class-validator';
import { IsPolicyPassword } from '../../../common/auth/password-policy';

export class CompletePasswordResetLinkDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  token!: string;

  @IsPolicyPassword('New password')
  newPassword!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  turnstileToken?: string;
}
