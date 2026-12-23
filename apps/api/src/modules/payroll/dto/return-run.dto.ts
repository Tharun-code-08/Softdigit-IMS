import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsString, Length } from 'class-validator';

export class ReturnRunDto {
  @ApiProperty({ description: 'Why the run goes back to draft', minLength: 3, maxLength: 500 })
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Length(3, 500, { message: 'Write a reason of 3 to 500 characters' })
  reason!: string;
}
