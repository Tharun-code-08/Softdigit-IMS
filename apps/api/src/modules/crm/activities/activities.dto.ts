import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsDateString, IsIn, IsOptional, IsString, MaxLength, MinLength, ValidateIf } from 'class-validator';
import { CALL_OUTCOMES, type CallOutcome } from './call-outcomes';

const trimmed = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class RecordCallDto {
  @ApiProperty({ enum: CALL_OUTCOMES }) @IsIn(CALL_OUTCOMES) outcome!: CallOutcome;
  @ApiPropertyOptional() @IsOptional() @Transform(trimmed) @IsString() @MaxLength(4000) note?: string;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsDateString() followUpAt?: string | null;
  @ApiPropertyOptional({ description: 'When the call was made, for a phone that had no signal then. Left out: now' }) @IsOptional() @IsDateString() madeAt?: string;
}
export const VERIFY_RESULTS = ['INTERESTED', 'MISTAKE', 'NO_ANSWER', 'TRY_AGAIN'] as const;
export type VerifyResult = (typeof VERIFY_RESULTS)[number];
/** What the caller of a doubtful lead found. */
export class VerifyLeadDto {
  @ApiProperty({ enum: VERIFY_RESULTS }) @IsIn(VERIFY_RESULTS) result!: VerifyResult;
  @ApiPropertyOptional() @IsOptional() @Transform(trimmed) @IsString() @MaxLength(4000) note?: string;
  @ApiPropertyOptional({ description: 'Needed to try again' }) @ValidateIf((dto: VerifyLeadDto) => dto.result === 'TRY_AGAIN' || dto.followUpAt !== undefined) @IsDateString() followUpAt?: string;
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
