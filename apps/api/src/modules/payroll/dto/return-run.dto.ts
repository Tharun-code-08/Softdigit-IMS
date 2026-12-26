import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsIn, IsOptional, IsString, IsUUID, Length } from 'class-validator';

export class ReturnRunDto {
  @ApiProperty({ description: 'Why the run goes back to draft', minLength: 3, maxLength: 500 })
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Length(3, 500, { message: 'Write a reason of 3 to 500 characters' })
  reason!: string;

  @ApiPropertyOptional({ enum: ['REVIEW', 'APPROVED'], description: 'The status that was shown, for a run of the new payroll. When it has another one now, it is not sent back' })
  @IsOptional()
  @IsIn(['REVIEW', 'APPROVED'])
  status?: 'REVIEW' | 'APPROVED';

  @ApiPropertyOptional({ type: [String], format: 'uuid', description: 'For an approved run of the new payroll: the bank files of which somebody has just said that they did not pay the people of this run, and will not' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @IsUUID(undefined, { each: true })
  notPaidBy?: string[];
}
