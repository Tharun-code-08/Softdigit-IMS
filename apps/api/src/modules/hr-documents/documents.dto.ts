import { applyDecorators } from '@nestjs/common';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { HrDocumentKind, HrDocumentType } from '@prisma/client';
import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, IsUUID, MaxLength, ValidateIf } from 'class-validator';
import { IsCalendarDay } from '../../common/dto/is-calendar-day.decorator';
import { HrSetupAnswer, TidyText } from '../hr-setup/hr-setup.dto';

const DAY = { message: 'Use a day like 2027-01-15.', minYear: 1900 };
const WHY = { message: 'Write why.' };
/** Null: none. */
const IfSet = () => ValidateIf((_, value) => value !== undefined && value !== null);
/** An empty field of the form is none. */
const NullIfEmpty = () => Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') || null : value));
const OpenedVersion = () => applyDecorators(
  ApiPropertyOptional({ type: 'integer', description: 'The version of the document that was opened. Another one now: CHANGED_MEANWHILE' }),
  IsOptional(),
  IsInt({ message: 'Send the version of the document.' }),
);

class TitleAndEnd {
  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 100, example: 'Driving licence' })
  @NullIfEmpty()
  @IfSet()
  @IsString({ message: 'Write a title.' })
  @MaxLength(100, { message: 'The title can have at most 100 letters.' })
  title?: string | null;

  @ApiPropertyOptional({ type: String, format: 'date', nullable: true, description: 'Until when it holds. It can be over already', example: '2031-06-30' })
  @NullIfEmpty()
  @IfSet()
  @IsCalendarDay(DAY)
  endsOn?: string | null;
}

/** The fields beside the file. A form sends all of them as text. */
export class AddDocumentDto extends TitleAndEnd {
  @ApiProperty({ enum: HrDocumentKind })
  @IsIn(Object.values(HrDocumentKind), { message: 'Choose what this document is.' })
  kind!: HrDocumentKind;

  @ApiPropertyOptional({ description: 'Needed for ID_PROOF: the first eight digits of an Aadhaar number are covered on this file' })
  @Transform(({ value }: { value: unknown }) => (value === 'true' ? true : value === 'false' ? false : value))
  @IsOptional()
  @IsBoolean({ message: 'Choose yes or no.' })
  aadhaarCovered?: boolean;

  @ApiProperty({ format: 'uuid', description: 'Made once for each document. The same one again gives the document that is there' })
  @IsUUID(undefined, { message: 'Send a key for this document.' })
  key!: string;
}

/** Left out: it stays as it is. Null: none. */
export class ChangeDocumentDto extends TitleAndEnd {
  @OpenedVersion()
  version?: number;
}

export class DeleteDocumentDto {
  @OpenedVersion()
  version?: number;

  @ApiProperty({ maxLength: 500, example: 'It belonged to somebody else' })
  @TidyText()
  @IsString(WHY)
  @IsNotEmpty(WHY)
  @MaxLength(500, { message: 'The reason can have at most 500 letters.' })
  reason!: string;
}

class DocumentDeletedDto {
  @ApiProperty({ type: String, nullable: true, example: 'Suganya Natarajan' })
  by!: string | null;

  @ApiProperty({ format: 'date-time' })
  at!: string;

  @ApiProperty({ example: 'It belonged to somebody else' })
  reason!: string;
}

export class DocumentDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ type: 'integer', description: 'Goes up with every change. A change sends the one that was opened' })
  version!: number;

  @ApiProperty({ enum: HrDocumentKind })
  kind!: HrDocumentKind;

  @ApiProperty({ type: String, nullable: true, description: 'Empty after deleting, because it can hold a name or a number', example: 'Driving licence' })
  title!: string | null;

  @ApiProperty({ type: String, format: 'date', nullable: true, example: '2031-06-30' })
  endsOn!: string | null;

  @ApiProperty({ enum: HrDocumentType })
  type!: HrDocumentType;

  @ApiProperty({ type: 'integer', description: 'Bytes of the file that is kept' })
  size!: number;

  @ApiProperty({ type: String, nullable: true, example: 'Suganya Natarajan' })
  addedBy!: string | null;

  @ApiProperty({ format: 'date-time' })
  addedAt!: string;

  @ApiProperty({ type: DocumentDeletedDto, nullable: true })
  deleted!: DocumentDeletedDto | null;
}

export class DocumentAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: DocumentDto })
  data!: DocumentDto;
}

export class DocumentsAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: [DocumentDto], description: 'Newest first, deleted ones last' })
  data!: DocumentDto[];
}
