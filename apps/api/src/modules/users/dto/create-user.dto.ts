import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsEmail, IsOptional, IsString, IsUUID, MinLength } from 'class-validator';
import { IsPolicyPassword } from '../../../common/auth/password-policy';

export class CreateUserDto {
  @ApiProperty()
  @IsString()
  @MinLength(2)
  name!: string;

  @ApiProperty()
  @IsEmail()
  email!: string;

  @IsPolicyPassword('Password', { emailField: 'email' })
  password!: string;

  @ApiProperty()
  @IsString()
  @MinLength(2)
  roleId!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  shopId?: string | null;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
