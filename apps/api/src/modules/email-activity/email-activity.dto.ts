import { Type } from 'class-transformer';
import { IsIn, IsInt, IsISO8601, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

export const ACTIVITY_STATUSES = ['queued', 'sent', 'delivered', 'failed', 'bounced', 'suppressed'] as const;
export type ActivityStatusFilter = (typeof ACTIVITY_STATUSES)[number];

export const ACTIVITY_TRIGGERS = ['AUTO', 'MANUAL', 'RESEND'] as const;

/** Filters for the Email Activity list; every one is optional. */
export class EmailActivityQueryDto {
  @IsOptional()
  @IsIn([...ACTIVITY_STATUSES])
  status?: ActivityStatusFilter;

  /** The kind of mail: the document it is about ("invoice", "purchase-order", "statement", ...). */
  @IsOptional()
  @IsString()
  @MaxLength(40)
  type?: string;

  @IsOptional()
  @IsIn([...ACTIVITY_TRIGGERS])
  trigger?: (typeof ACTIVITY_TRIGGERS)[number];

  /** A recipient, a document number or a subject. */
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;

  @IsOptional()
  @IsISO8601({ strict: true })
  from?: string;

  @IsOptional()
  @IsISO8601({ strict: true })
  to?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  cursor?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  take?: number;
}
