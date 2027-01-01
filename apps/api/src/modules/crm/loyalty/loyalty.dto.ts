import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsInt, IsNotEmpty, IsOptional, IsString, IsUUID, Max, MaxLength, Min, NotEquals } from 'class-validator';

const trimmed = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class UsePointsDto {
  @ApiProperty() @IsInt() @Min(1) @Max(10_000_000) points!: number;
  @ApiPropertyOptional({ description: 'What for' }) @IsOptional() @Transform(trimmed) @IsString() @MaxLength(300) note?: string;
  @ApiProperty({ description: 'Made by the page, so that pressing twice takes them once' }) @IsUUID() key!: string;
}
export class CorrectPointsDto {
  @ApiProperty({ description: 'Added, or taken off when below zero' }) @IsInt() @Min(-10_000_000) @Max(10_000_000) @NotEquals(0) points!: number;
  @ApiProperty({ description: 'Why' }) @Transform(trimmed) @IsString() @IsNotEmpty() @MaxLength(300) note!: string;
  @ApiProperty() @IsUUID() key!: string;
}
