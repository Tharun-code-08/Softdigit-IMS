import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, Matches, MaxLength } from 'class-validator';

export class PhoneStartDto {
  @ApiProperty({ example: '9876543210', description: 'Indian mobile number; +91 is added to 10-digit numbers' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(20)
  phone!: string;
}

export class PhoneVerifyDto {
  @ApiProperty({ description: 'The ticket returned when the code was sent' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  ticket!: string;

  @ApiProperty({ example: '123456' })
  @IsString()
  @Matches(/^\d{6}$/, { message: 'The code is 6 digits.' })
  code!: string;
}

export class HrCodeDto {
  @ApiProperty({ example: '9876543210', description: 'The mobile number HR invited' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(20)
  phone!: string;

  @ApiProperty({ example: '123456', description: 'The one-time code HR shows' })
  @IsString()
  @Matches(/^\d{6}$/, { message: 'The code is 6 digits.' })
  code!: string;
}
