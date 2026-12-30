import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsDateString, IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { CALL_OUTCOMES, type CallOutcome } from './call-outcomes';

const trimmed = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class RecordCallDto {
  @ApiProperty({ enum: CALL_OUTCOMES }) @IsIn(CALL_OUTCOMES) outcome!: CallOutcome;
  @ApiPropertyOptional() @IsOptional() @Transform(trimmed) @IsString() @MaxLength(4000) note?: string;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsDateString() followUpAt?: string | null;
}
export class WriteNoteDto {
  @ApiProperty() @Transform(trimmed) @IsString() @MinLength(1) @MaxLength(4000) note!: string;
}
export class PlanFollowUpDto {
  @ApiProperty() @IsDateString() dueAt!: string;
  @ApiPropertyOptional() @IsOptional() @Transform(trimmed) @IsString() @MaxLength(500) note?: string;
}
export class ChangeFollowUpDto {
  @ApiPropertyOptional() @IsOptional() @IsDateString() dueAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() done?: boolean;
}
