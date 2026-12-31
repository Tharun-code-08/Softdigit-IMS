import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsInt, IsNotEmpty, IsObject, IsOptional, IsString, IsUUID, Max, MaxLength, Min, ValidateIf } from 'class-validator';

const trimmed = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class SegmentDto {
  @ApiProperty() @Transform(trimmed) @IsString() @IsNotEmpty() @MaxLength(80) name!: string;
  @ApiProperty() @IsUUID() shopId!: string;
  @ApiProperty({ description: 'Who belongs to it: `{ all: [conditions] }`' }) @IsObject() definition!: Record<string, unknown>;
}

export class CountSegmentDto {
  @ApiProperty() @IsUUID() shopId!: string;
  @ApiProperty() @IsObject() definition!: Record<string, unknown>;
}

export class ShopDto {
  @ApiProperty() @IsUUID() shopId!: string;
}

export class CampaignDto {
  @ApiProperty() @Transform(trimmed) @IsString() @IsNotEmpty() @MaxLength(80) name!: string;
  @ApiProperty() @IsUUID() shopId!: string;
  @ApiProperty() @IsUUID() segmentId!: string;
  @ApiProperty({ description: 'An approved WhatsApp message' }) @IsUUID() templateId!: string;
  @ApiPropertyOptional({ description: 'For how many days after the message a sale counts as its result', default: 30 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(90) windowDays?: number;
}

/** What the person who approves saw. When it has changed since, nothing is sent. */
export class ApproveDto {
  @ApiProperty() @IsInt() @Min(1) people!: number;
  @ApiProperty({ nullable: true }) @ValidateIf((_, value) => value !== null) @IsString() @MaxLength(20) cost!: string | null;
}
