import { ApiPropertyOptional } from '@nestjs/swagger';
import { CrmPeriodState } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsEnum, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, IsUUID, Max, MaxLength, Min, ValidateIf } from 'class-validator';

export class InboxListDto {
  @ApiPropertyOptional({ enum: ['all', 'mine', 'unassigned'] }) @IsOptional() @IsIn(['all', 'mine', 'unassigned']) view?: 'all' | 'mine' | 'unassigned';
  @ApiPropertyOptional({ enum: CrmPeriodState }) @IsOptional() @IsEnum(CrmPeriodState) state?: CrmPeriodState;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) q?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(40) label?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() shopId?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(10_000) page?: number;
  @ApiPropertyOptional({ description: '30 when left out' }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
}

const trimmed = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class SendTextDto {
  @Transform(trimmed) @IsString() @IsNotEmpty() @MaxLength(4096) text!: string;
  /** The browser's key: the same send twice is one message. */
  @IsUUID() key!: string;
}
export class SendFileDto {
  @IsUUID() key!: string;
  @IsOptional() @Transform(trimmed) @IsString() @MaxLength(1024) caption?: string;
}
export class ChatNoteDto {
  @Transform(trimmed) @IsString() @IsNotEmpty() @MaxLength(2000) note!: string;
}
export class ChatOwnerDto {
  @ValidateIf((dto: ChatOwnerDto) => dto.ownerId !== null) @IsUUID() ownerId!: string | null;
}
export class ChatStateDto {
  @IsEnum(CrmPeriodState) state!: CrmPeriodState;
}
export class ChatLabelsDto {
  @IsArray() @ArrayMaxSize(10) @IsString({ each: true }) @MaxLength(40, { each: true }) labels!: string[];
}
export class HandOverDto {
  @IsUUID() shopId!: string;
  /** What the new shop is told about the enquiry; nothing of the chat goes with it. */
  @IsOptional() @Transform(trimmed) @IsString() @MaxLength(500) note?: string;
}
export class ChatAiDto {
  @IsBoolean() on!: boolean;
}
export class ShareEarlierDto {
  @IsBoolean() share!: boolean;
}
export class QuickReplyDto {
  @Transform(trimmed) @IsString() @IsNotEmpty() @MaxLength(60) title!: string;
  @Transform(trimmed) @IsString() @IsNotEmpty() @MaxLength(1000) body!: string;
  @IsOptional() @IsUUID() shopId?: string;
}
/** The languages shops here write in. */
export const TEMPLATE_LANGUAGES = ['en', 'ta', 'hi', 'te', 'kn', 'ml', 'mr', 'bn', 'gu'] as const;
export class TemplateDto {
  @Transform(trimmed) @IsString() @IsNotEmpty() @MaxLength(60) title!: string;
  @IsIn(TEMPLATE_LANGUAGES) language!: (typeof TEMPLATE_LANGUAGES)[number];
  @IsIn(['UTILITY', 'MARKETING']) category!: 'UTILITY' | 'MARKETING';
  /** With blanks as {{name}}. */
  @Transform(trimmed) @IsString() @IsNotEmpty() @MaxLength(1024) body!: string;
}
export class SendTemplateDto {
  @IsUUID() templateId!: string;
  @IsArray() @ArrayMaxSize(10) @IsString({ each: true }) @IsNotEmpty({ each: true }) @MaxLength(200, { each: true }) values!: string[];
  @IsUUID() key!: string;
}
