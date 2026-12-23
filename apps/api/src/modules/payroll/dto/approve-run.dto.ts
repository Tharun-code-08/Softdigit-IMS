import { ApiProperty } from '@nestjs/swagger';
import { IsString, Matches } from 'class-validator';

export class ApproveRunDto {
  @ApiProperty({ description: 'The net total the approver was shown, e.g. "6400.00"', example: '6400.00' })
  @IsString()
  @Matches(/^-?\d{1,12}(\.\d{1,2})?$/, { message: 'expectedNetTotal must be an amount such as 6400.00' })
  expectedNetTotal!: string;
}
