import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsEmail, IsIn, IsInt, IsOptional, IsString, IsUrl, Matches, Max, MaxLength, Min, MinLength, ValidateNested } from 'class-validator';
import { CAMPAIGN_LIMITS } from '../../../common/mail/platform/marketing-campaign.template';
import { ReasonedChangeDto } from '../../platform/platform-change.dto';
import { MARKETING_MAX_AUDIENCE, MARKETING_SEGMENTS, type MarketingSegment } from '../marketing.constants';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const blankToUndefined = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() || undefined : value);
const trimEach = ({ value }: { value: unknown }) => (Array.isArray(value) ? value.map((v) => (typeof v === 'string' ? v.trim() : v)) : value);

export class CampaignButtonDto {
  @ApiProperty() @Transform(trim) @IsString() @MinLength(1) @MaxLength(CAMPAIGN_LIMITS.buttonLabel) label!: string;

  @ApiProperty({ description: 'A secure (https) link' })
  @Transform(trim)
  @IsUrl({ protocols: ['https'], require_protocol: true, require_tld: true })
  @MaxLength(CAMPAIGN_LIMITS.buttonUrl)
  url!: string;
}

export class CampaignContentDto {
  @ApiProperty() @Transform(trim) @IsString() @MinLength(1) @MaxLength(CAMPAIGN_LIMITS.heading) heading!: string;

  @ApiProperty({ type: [String] })
  @Transform(trimEach)
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(CAMPAIGN_LIMITS.paragraphs)
  @IsString({ each: true })
  @MinLength(1, { each: true })
  @MaxLength(CAMPAIGN_LIMITS.paragraph, { each: true })
  paragraphs!: string[];

  @ApiPropertyOptional({ type: CampaignButtonDto }) @IsOptional() @ValidateNested() @Type(() => CampaignButtonDto) button?: CampaignButtonDto;

  @ApiPropertyOptional() @Transform(blankToUndefined) @IsOptional() @IsString() @MaxLength(CAMPAIGN_LIMITS.closing) closing?: string;
}

/** A subject sits on one line: a line break in it could add headers to the message. */
const ONE_LINE = /^[^\r\n]+$/;

export class CreateCampaignDto {
  @ApiProperty({ description: 'Only for the team: what this campaign is called' })
  @Transform(trim) @IsString() @MinLength(1) @MaxLength(120) name!: string;

  @ApiProperty() @Transform(trim) @IsString() @MinLength(1) @MaxLength(CAMPAIGN_LIMITS.subject) @Matches(ONE_LINE, { message: 'The subject must be on one line.' }) subject!: string;

  @ApiPropertyOptional() @Transform(blankToUndefined) @IsOptional() @IsString() @MaxLength(CAMPAIGN_LIMITS.preheader) @Matches(ONE_LINE, { message: 'The preview text must be on one line.' }) preheader?: string;

  @ApiProperty({ enum: MARKETING_SEGMENTS, description: 'Who gets it: everyone who asked for news, only trial workspaces, or only paid ones' })
  @IsIn(MARKETING_SEGMENTS) segment!: MarketingSegment;

  @ApiProperty({ type: CampaignContentDto }) @ValidateNested() @Type(() => CampaignContentDto) content!: CampaignContentDto;
}

export class UpdateCampaignDto {
  @ApiPropertyOptional() @Transform(trim) @IsOptional() @IsString() @MinLength(1) @MaxLength(120) name?: string;
  @ApiPropertyOptional() @Transform(trim) @IsOptional() @IsString() @MinLength(1) @MaxLength(CAMPAIGN_LIMITS.subject) @Matches(ONE_LINE, { message: 'The subject must be on one line.' }) subject?: string;
  @ApiPropertyOptional({ nullable: true, description: 'Empty clears it' }) @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value)) @IsOptional() @IsString() @MaxLength(CAMPAIGN_LIMITS.preheader) @Matches(/^[^\r\n]*$/, { message: 'The preview text must be on one line.' }) preheader?: string | null;
  @ApiPropertyOptional({ enum: MARKETING_SEGMENTS }) @IsOptional() @IsIn(MARKETING_SEGMENTS) segment?: MarketingSegment;
  @ApiPropertyOptional({ type: CampaignContentDto }) @IsOptional() @ValidateNested() @Type(() => CampaignContentDto) content?: CampaignContentDto;
}

export class TestSendDto {
  @ApiProperty({ description: 'A platform admin address: test emails go to the team only' })
  @Transform(trim) @IsEmail() @MaxLength(254) to!: string;
}

export class StartCampaignDto extends ReasonedChangeDto {
  @ApiProperty({ minimum: 1, maximum: MARKETING_MAX_AUDIENCE, description: 'The number of people the admin read on the screen and typed in; a different current number refuses the send' })
  @Type(() => Number) @IsInt() @Min(1) @Max(MARKETING_MAX_AUDIENCE) confirmCount!: number;
}

export class AudienceQueryDto {
  @ApiPropertyOptional({ enum: MARKETING_SEGMENTS }) @IsOptional() @IsIn(MARKETING_SEGMENTS) segment?: MarketingSegment;
}
