import { ApiProperty } from '@nestjs/swagger';
import { IsString } from 'class-validator';
import { IsPolicyPassword } from '../../../common/auth/password-policy';

export class UpdatePasswordDto {
  @ApiProperty()
  @IsString()
  currentPassword!: string;

  @IsPolicyPassword('New password')
  newPassword!: string;
}
