import { IsIn, IsOptional, IsString, Matches, MaxLength } from 'class-validator';

export class UpdateRegionalSettingsDto {
  @IsOptional() @IsString() @MaxLength(35)
  locale?: string;

  @IsOptional() @IsString() @MaxLength(64)
  timeZone?: string;

  @IsOptional() @IsString() @Matches(/^[A-Z]{3}$/)
  accountingCurrency?: string;

  @IsOptional() @IsIn(['short', 'medium', 'long', 'full'])
  dateStyle?: 'short' | 'medium' | 'long' | 'full';

  @IsOptional() @IsIn(['decimal', 'percent'])
  numberStyle?: 'decimal' | 'percent';
}
