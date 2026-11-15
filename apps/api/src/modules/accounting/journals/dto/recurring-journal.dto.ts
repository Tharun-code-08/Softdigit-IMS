import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { JournalEntryType, RecurringFrequency } from '@prisma/client';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsEnum, IsISO8601, IsNotEmpty, IsOptional, IsString, IsUUID, MaxLength, ValidateNested } from 'class-validator';
import { JournalEntryLineDto } from './journal-entry.dto';

export class SaveRecurringJournalDto {
  @ApiProperty({ example: 'Shop rent' }) @IsString() @IsNotEmpty() @MaxLength(120) name!: string;

  @ApiPropertyOptional({ enum: JournalEntryType, default: JournalEntryType.JOURNAL, description: 'Any type but OPENING' })
  @IsOptional()
  @IsEnum(JournalEntryType)
  entryType?: JournalEntryType;

  @ApiPropertyOptional({ description: 'Copied onto each journal' }) @IsOptional() @IsString() @MaxLength(100) reference?: string;
  @ApiPropertyOptional({ description: 'Copied onto each journal (default: the name)' }) @IsOptional() @IsString() @MaxLength(1000) remarks?: string;

  @ApiProperty({ enum: RecurringFrequency }) @IsEnum(RecurringFrequency) frequency!: RecurringFrequency;

  @ApiProperty({ example: '2026-12-01', description: 'The first date; on or after the day the books start' })
  @IsISO8601({ strict: true })
  startDate!: string;

  @ApiPropertyOptional({ example: '2027-11-30', nullable: true, description: 'The last date it may be made on; none runs on until ended' })
  @IsOptional()
  @IsISO8601({ strict: true })
  endDate?: string | null;

  @ApiPropertyOptional({ description: 'Monthly and longer: always the last day of the month' }) @IsOptional() @IsBoolean() repeatOnLastDay?: boolean;

  @ApiPropertyOptional({ default: true, description: 'Post each journal as it is made (or send it to the approver); otherwise leave it as a draft' })
  @IsOptional()
  @IsBoolean()
  postAutomatically?: boolean;

  @ApiPropertyOptional({ nullable: true, description: 'Approves the journals at or above the approval threshold' })
  @IsOptional()
  @IsUUID()
  approverId?: string | null;

  @ApiProperty({ type: [JournalEntryLineDto] })
  @IsArray()
  @ArrayMinSize(2)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => JournalEntryLineDto)
  lines!: JournalEntryLineDto[];
}
