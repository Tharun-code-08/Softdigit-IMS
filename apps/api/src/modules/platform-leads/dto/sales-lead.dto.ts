import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsDateString, IsEmail, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';

export const LEAD_SOURCES = ['enterprise_card', 'demo_button', 'contact_page', 'pricing_page'] as const;
export const LEAD_STATUSES = ['new', 'contacted', 'demo_booked', 'quoted', 'won', 'lost'] as const;
export const BUSINESS_TYPES = ['retail', 'wholesale', 'distribution', 'warehouse', 'manufacturing', 'other'] as const;
export const CALL_TIMES = ['morning', 'afternoon', 'evening', 'any'] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const blankToUndefined = ({ value }: { value: unknown }) => (typeof value === 'string' && value.trim() === '' ? undefined : typeof value === 'string' ? value.trim() : value);

/** The "Talk to us" form. */
export class SubmitLeadDto {
  @ApiProperty() @Transform(trim) @IsString() @MinLength(2) @MaxLength(100) name!: string;
  @ApiProperty() @Transform(trim) @IsString() @MinLength(2) @MaxLength(150) businessName!: string;

  @ApiProperty({ description: 'Mobile or landline, with country code if outside India' })
  @Transform(trim)
  @Matches(/^\+?[0-9][0-9 ()-]{6,19}$/, { message: 'Enter a valid phone number.' })
  phone!: string;

  @ApiProperty() @Transform(trim) @IsEmail() @MaxLength(254) email!: string;

  @ApiPropertyOptional() @Transform(blankToUndefined) @IsOptional() @IsString() @MaxLength(100) city?: string;
  @ApiPropertyOptional({ enum: BUSINESS_TYPES }) @Transform(blankToUndefined) @IsOptional() @IsIn(BUSINESS_TYPES) businessType?: (typeof BUSINESS_TYPES)[number];
  @ApiPropertyOptional({ minimum: 0, maximum: 1000 }) @Transform(({ value }) => (value === '' ? undefined : value)) @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(1000) shops?: number;
  @ApiPropertyOptional({ minimum: 0, maximum: 10000 }) @Transform(({ value }) => (value === '' ? undefined : value)) @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(10_000) users?: number;
  @ApiPropertyOptional({ description: 'Software they use today' }) @Transform(blankToUndefined) @IsOptional() @IsString() @MaxLength(100) currentSoftware?: string;
  @ApiPropertyOptional() @Transform(blankToUndefined) @IsOptional() @IsString() @MaxLength(1000) message?: string;
  @ApiPropertyOptional({ enum: CALL_TIMES }) @Transform(blankToUndefined) @IsOptional() @IsIn(CALL_TIMES) preferredCall?: (typeof CALL_TIMES)[number];

  @ApiProperty({ enum: LEAD_SOURCES }) @IsIn(LEAD_SOURCES) source!: (typeof LEAD_SOURCES)[number];

  @ApiPropertyOptional({ description: 'Cloudflare Turnstile token' })
  @IsOptional() @IsString() @MaxLength(4096) turnstileToken?: string;

  /** A trap field people never see: a bot that fills it is dropped without a hint. */
  @ApiPropertyOptional({ description: 'Leave empty' })
  @IsOptional() @IsString() @MaxLength(200) website?: string;
}

export class LeadQueryDto {
  @ApiPropertyOptional({ enum: LEAD_STATUSES }) @IsOptional() @IsIn(LEAD_STATUSES) status?: LeadStatus;
  @ApiPropertyOptional({ description: 'Name, business, email or phone contains' }) @IsOptional() @IsString() @MaxLength(100) q?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(320) owner?: string;
  @ApiPropertyOptional({ minimum: 1, maximum: 200 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) take?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) skip?: number;
}

export class UpdateLeadDto {
  @ApiProperty({ minLength: 3, maxLength: 500, description: 'Why; kept on the audit trail' })
  @IsString() @MinLength(3) @MaxLength(500) reason!: string;

  @ApiProperty({ description: 'One id per dialog' }) @IsUUID() requestId!: string;

  @ApiPropertyOptional({ enum: LEAD_STATUSES }) @IsOptional() @IsIn(LEAD_STATUSES) status?: LeadStatus;
  @ApiPropertyOptional({ description: 'Owner email; empty clears it', nullable: true }) @IsOptional() @IsEmail() @MaxLength(320) ownerEmail?: string | null;
  @ApiPropertyOptional({ description: 'Follow-up day (YYYY-MM-DD); null clears it', nullable: true }) @IsOptional() @IsDateString() followUpOn?: string | null;
}

export class LeadNoteDto {
  @ApiProperty({ maxLength: 2000 }) @Transform(trim) @IsString() @MinLength(1) @MaxLength(2000) body!: string;
}
