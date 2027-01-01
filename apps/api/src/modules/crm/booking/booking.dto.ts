import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';

const trimmed = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const emptyIsNone = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() || null : value);

export class BookingPageDto {
  @ApiProperty() @IsUUID() shopId!: string;
  @ApiProperty({ description: 'What the customer books, such as "Visit our showroom"' }) @Transform(trimmed) @IsString() @MinLength(1) @MaxLength(120) title!: string;
  @ApiPropertyOptional() @IsOptional() @Transform(trimmed) @IsString() @MaxLength(600) intro?: string;
  @ApiProperty({ type: [String], description: 'Whose time it is. Others than oneself only by a manager of the shop' }) @IsArray() @ArrayMinSize(1) @ArrayMaxSize(20) @IsUUID(undefined, { each: true }) hostIds!: string[];
  @ApiProperty() @IsInt() @Min(10) @Max(480) minutes!: number;
  @ApiProperty() @IsInt() @Min(0) @Max(240) gapMinutes!: number;
  @ApiProperty() @IsInt() @Min(0) @Max(336) noticeHours!: number;
  @ApiProperty() @IsInt() @Min(1) @Max(90) daysAhead!: number;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @Transform(emptyIsNone) @IsString() @MaxLength(300) place?: string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @Transform(emptyIsNone) @Matches(/^https?:\/\/\S+$/, { message: 'The link must be a web address that starts with http:// or https://' }) @MaxLength(500) link?: string | null;
  @ApiProperty() @IsBoolean() active!: boolean;
}
