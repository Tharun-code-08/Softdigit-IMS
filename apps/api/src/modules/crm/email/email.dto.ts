import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

const trimmed = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
/** A subject is one line: a line break in it would be another mail header. */
const oneLine = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : value);

/** Whom a mail is for: a lead's person, or a person. */
export class MailAboutDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() leadId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() contactId?: string;
}

export class StartMailDto extends MailAboutDto {
  @ApiProperty() @Transform(oneLine) @IsString() @IsNotEmpty() @MaxLength(200) subject!: string;
  @ApiProperty() @Transform(trimmed) @IsString() @IsNotEmpty() @MaxLength(10_000) text!: string;
  @ApiProperty({ description: 'Made by the page: the same send twice is one mail' }) @IsUUID() key!: string;
}

export class EmailTemplateDto {
  @ApiProperty() @Transform(oneLine) @IsString() @IsNotEmpty() @MaxLength(60) name!: string;
  @ApiProperty() @Transform(oneLine) @IsString() @IsNotEmpty() @MaxLength(200) subject!: string;
  @ApiProperty() @Transform(trimmed) @IsString() @IsNotEmpty() @MaxLength(10_000) body!: string;
}
export class ChangeEmailTemplateDto extends PartialType(EmailTemplateDto) {}
