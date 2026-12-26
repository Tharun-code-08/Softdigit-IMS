import { ApiProperty } from '@nestjs/swagger';
import { Matches } from 'class-validator';

export class PushTokenDto {
  @ApiProperty({ description: 'The registration token that Firebase gave the app on this phone', minLength: 10, maxLength: 1024 })
  @Matches(/^[!-~]{10,1024}$/, { message: 'Send the token that Firebase gave the app.' })
  token!: string;
}
