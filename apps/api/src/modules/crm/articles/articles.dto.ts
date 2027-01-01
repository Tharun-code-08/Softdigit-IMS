import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';

const trimmed = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const words = ({ value }: { value: unknown }) => (Array.isArray(value) ? [...new Set(value.map((one) => (typeof one === 'string' ? one.trim() : one)).filter((one) => one !== ''))] : value);

export class ArticlesQueryDto {
  @ApiPropertyOptional({ description: 'Words that stand in the title, the text or a label' }) @IsOptional() @Transform(trimmed) @IsString() @MaxLength(100) q?: string;
  @ApiPropertyOptional() @IsOptional() @Transform(trimmed) @IsString() @MaxLength(40) label?: string;
}

export class ArticleDto {
  @ApiProperty() @Transform(trimmed) @IsString() @IsNotEmpty() @MaxLength(120) title!: string;
  /** No longer than one message, so that it always fits into an answer. */
  @ApiProperty() @Transform(trimmed) @IsString() @IsNotEmpty() @MaxLength(4000) body!: string;
  @ApiProperty({ type: [String] }) @Transform(words) @IsArray() @ArrayMaxSize(10) @IsString({ each: true }) @MaxLength(40, { each: true }) labels!: string[];
}
