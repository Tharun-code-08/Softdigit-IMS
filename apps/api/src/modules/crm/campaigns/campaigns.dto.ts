import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import type { CampaignChannel } from './campaign-limits';
import { IsIn, IsInt, IsISO8601, IsNotEmpty, IsObject, IsOptional, IsString, IsUUID, Max, MaxLength, Min, ValidateIf } from 'class-validator';

const CHANNELS: CampaignChannel[] = ['WHATSAPP', 'EMAIL'];
const trimmed = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class SegmentDto {
  @ApiProperty() @Transform(trimmed) @IsString() @IsNotEmpty() @MaxLength(80) name!: string;
  @ApiProperty() @IsUUID() shopId!: string;
  @ApiProperty({ description: 'Who belongs to it: `{ all: [conditions] }`' }) @IsObject() definition!: Record<string, unknown>;
}

export class CountSegmentDto {
  @ApiProperty() @IsUUID() shopId!: string;
  @ApiProperty() @IsObject() definition!: Record<string, unknown>;
  @ApiPropertyOptional({ enum: CHANNELS, default: 'WHATSAPP' }) @IsOptional() @IsIn(CHANNELS) channel?: CampaignChannel;
}

export class ShopDto {
  @ApiProperty() @IsUUID() shopId!: string;
}

export class CampaignDto {
  @ApiProperty() @Transform(trimmed) @IsString() @IsNotEmpty() @MaxLength(80) name!: string;
  @ApiProperty() @IsUUID() shopId!: string;
  @ApiProperty() @IsUUID() segmentId!: string;
  @ApiPropertyOptional({ enum: CHANNELS, default: 'WHATSAPP' }) @IsOptional() @IsIn(CHANNELS) channel?: CampaignChannel;
  @ApiPropertyOptional({ description: 'An approved WhatsApp message' }) @IsOptional() @IsUUID() templateId?: string;
  @ApiPropertyOptional({ description: "One of the company's email texts, for a campaign by email" }) @IsOptional() @IsUUID() emailTemplateId?: string;
  @ApiPropertyOptional({ nullable: true, description: 'When it is to start. Left out: as soon as it is approved' }) @IsOptional() @ValidateIf((_, value) => value !== null) @IsISO8601({ strict: true }) @MaxLength(40) startAt?: string | null;
  @ApiPropertyOptional({ description: 'For how many days after the message a sale counts as its result', default: 30 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(90) windowDays?: number;
}

/** What the person who approves saw. When it has changed since, nothing is sent. */
export class ApproveDto {
  @ApiProperty() @IsInt() @Min(1) people!: number;
  @ApiProperty({ nullable: true }) @ValidateIf((_, value) => value !== null) @IsString() @MaxLength(20) cost!: string | null;
}
