import { ApiProperty } from '@nestjs/swagger';
import { Equals, IsBoolean, IsEmail, IsNotEmpty, IsOptional, IsString, Matches, MaxLength } from 'class-validator';

export class MobileSignupStartDto {
  @ApiProperty({ example: 'Asha Rao' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name!: string;

  @ApiProperty({ example: 'asha@example.com' })
  @IsEmail({}, { message: 'Enter a valid email address.' })
  @MaxLength(254)
  email!: string;

  @ApiProperty({ description: 'The person accepted the terms of service and the privacy policy' })
  @Equals(true, { message: 'Accept the terms and privacy policy to create an account.' })
  agreedToTerms!: true;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsBoolean()
  marketingOptIn?: boolean;
}

export class MobileSignupCodeDto {
  @ApiProperty({ description: 'The sign-up ticket from signup/start' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  ticket!: string;

  @ApiProperty({ example: '123456' })
  @IsString()
  @Matches(/^\d{6}$/, { message: 'The code is 6 digits.' })
  code!: string;
}

export class MobileSignupPhoneStartDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  ticket!: string;

  @ApiProperty({ example: '9876543210' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(20)
  phone!: string;
}

export class MobileSignupPhoneVerifyDto {
  @ApiProperty({ description: 'The sign-up ticket' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  ticket!: string;

  @ApiProperty({ description: 'The ticket returned when the text message was sent' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  phoneTicket!: string;

  @ApiProperty({ example: '123456' })
  @IsString()
  @Matches(/^\d{6}$/, { message: 'The code is 6 digits.' })
  code!: string;
}
